import { addAbortSignal, type Readable } from 'node:stream'
import { HarnessError } from '@deepseek-ai/dsh-error'

interface ManagedProcess {
  resolveExecutable(command:string, env?: Readonly<Record<string,string>>, signal?:AbortSignal): Promise<string>
  spawn(spec: { argv:readonly string[]; cwd:string; graceMs:number; signal:AbortSignal; env?:Record<string,string>; stdio:{stdin:'ignore'|{data:string};stdout:'pipe'|{maxBytes:number};stderr:{maxBytes:number}} }): {
    done:Promise<{exitCode:number|null}>
    stdout?:Readable | undefined
    collected:{stdout?:{readFrom(offset:number):{text:string;lossy:boolean}}}
    terminate():void
    waitForExit(signal?:AbortSignal):Promise<boolean>
  }
}

/** Frame UTF-8 NDJSON before decoding so that split characters survive chunk boundaries. */
async function streamLines(stdout: Readable | undefined, signal: AbortSignal, onLine: (line: string) => void) {
  if (!stdout) throw new HarnessError('DigUp 输出流缺失', 'DIGUP_OUTPUT_INCOMPLETE')
  const pending = Buffer.allocUnsafe(64 * 1024)
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let length = 0
  let last: string | undefined
  function deliver() {
    signal.throwIfAborted()
    const end = length && pending[length - 1] === 13 ? length - 1 : length
    last = decoder.decode(pending.subarray(0, end))
    onLine(last)
    length = 0
  }
  for await (const chunk of addAbortSignal(signal, stdout)) {
    const bytes: Buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    let start = 0
    while (start < bytes.length) {
      const newline = bytes.indexOf(10, start)
      const end = newline < 0 ? bytes.length : newline
      if (length + end - start > pending.length) throw new HarnessError('DigUp 单行输出超限', 'DIGUP_OUTPUT_INCOMPLETE')
      length += bytes.copy(pending, length, start, end)
      if (newline < 0) break
      deliver()
      start = newline + 1
    }
  }
  if (length) deliver()
  if (last === undefined) throw new HarnessError('DigUp 输出为空', 'DIGUP_OUTPUT_INCOMPLETE')
  return last
}

/** The provider owns executable resolution, stdio and process-tree termination. */
export function managedRunner(provider:()=>ManagedProcess|undefined, executable:string | (() => string), cwd:()=>string) {
  const lifetime = new AbortController()
  const active = new Set<Promise<string>>()
  async function invoke(args:readonly string[], input:string|undefined, caller:AbortSignal, env?:Record<string,string>, onLine?: (line:string)=>void) {
    const timeout = AbortSignal.timeout(args.includes('download-model') ? 3_600_000 : 60_000)
    const signal = AbortSignal.any([lifetime.signal, caller, timeout])
    signal.throwIfAborted()
    const service = provider()
    if (!service) throw new HarnessError('宿主缺少 subprocess 服务', 'DIGUP_SUBPROCESS_MISSING')
    const resolvedCmd = typeof executable === 'function' ? executable() : executable
    const binary = await service.resolveExecutable(resolvedCmd, undefined, signal)
    signal.throwIfAborted()
    const child = service.spawn({argv:[binary,...args], cwd:cwd(), graceMs:1500, signal,
      ...(env ? {env} : {}), stdio:{stdin:input===undefined?'ignore':{data:input},stdout:onLine?'pipe':{maxBytes:4*1024*1024},stderr:{maxBytes:8192}}})
    try {
      const success = child.done.then(outcome => {
        if (outcome.exitCode !== 0) throw new HarnessError(`DigUp 退出码 ${outcome.exitCode}`, 'DIGUP_COMMAND_FAILED')
      })
      const [, terminalLine] = await Promise.all([success, onLine && streamLines(child.stdout,signal,onLine)])
      signal.throwIfAborted()
      if (terminalLine !== undefined) return terminalLine
      const output = child.collected.stdout?.readFrom(0)
      if (!output || output.lossy) throw new HarnessError('DigUp 输出缺失或超限', 'DIGUP_OUTPUT_INCOMPLETE')
      return output.text
    } catch (cause) {
      child.stdout?.destroy()
      child.terminate()
      await child.waitForExit()
      signal.throwIfAborted()
      throw cause
    }
  }
  return {
    async run(args:readonly string[], input:string|undefined, signal:AbortSignal, env?:Record<string,string>, onLine?: (line:string)=>void) {
      const pending = invoke(args,input,signal,env,onLine)
      active.add(pending)
      try { return await pending } finally { active.delete(pending) }
    },
    async dispose() { lifetime.abort(); await Promise.allSettled(active) },
  }
}
