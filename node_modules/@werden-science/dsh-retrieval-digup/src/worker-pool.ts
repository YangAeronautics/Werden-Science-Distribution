import type { Readable, Writable } from 'node:stream'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { DigupRun } from './commands.ts'

interface Handle {
  stdin: Writable | undefined
  stdout: Readable | undefined
  done: Promise<{exitCode: number | null}>
  terminate(): void
  waitForExit(signal?: AbortSignal): Promise<boolean>
}
interface Provider {
  resolveExecutable(command: string, env?: Record<string,string>, signal?: AbortSignal): Promise<string>
  spawn(spec: {argv: string[]; cwd: string; env?: Record<string,string>; signal: AbortSignal; graceMs: number;
    stdio: {stdin:'pipe'; stdout:'pipe'; stderr:{maxBytes:number}}}): Handle
}
const protocol = (message: string) => new HarnessError(message, 'DIGUP_WORKER_PROTOCOL')

async function* readLines(stdout: Readable) {
  const decoder = new TextDecoder('utf-8', {fatal:true})
  let fragments: Buffer[] = []
  let size = 0
  for await (const chunk of stdout) {
    const bytes: Buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    let start = 0
    while (start < bytes.length) {
      const newline = bytes.indexOf(10, start)
      const end = newline < 0 ? bytes.length : newline
      size += end - start
      if (size > 4 * 1024 * 1024) throw protocol('DigUp worker output line exceeds 4 MiB')
      fragments.push(bytes.subarray(start, end))
      if (newline < 0) break
      const line = decoder.decode(Buffer.concat(fragments, size)).trimEnd()
      fragments = []
      size = 0
      yield line
      start = end + 1
    }
  }
  if (size) throw protocol('Truncated DigUp worker output')
}

/** Interrupt a blocked stream read or write; cleanup of the owned handle follows in the queue. */
function interruptible<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve,reject) => {
    const abort = () => reject(signal.reason)
    if (signal.aborted) abort()
    else signal.addEventListener('abort',abort,{once:true})
    work.then(resolve,reject).finally(() => signal.removeEventListener('abort',abort))
  })
}
interface Session {
  handle: Handle
  key: string
  lines: AsyncGenerator<string> | undefined
  hello: string
  exited: boolean
  fault: AbortController
}
async function nextLine(s: Session, signal: AbortSignal) {
  if (!s.lines) throw protocol('DigUp worker stdout unavailable')
  const next = await interruptible(s.lines.next(), signal)
  if (next.done) throw protocol('DigUp worker closed its output')
  return next.value
}
function writeLine(s: Session, line: string) {
  return new Promise<void>((resolve,reject) => {
    if (!s.handle.stdin) return reject(protocol('DigUp worker stdin unavailable'))
    s.handle.stdin.write(line + '\n', error => error ? reject(error) : resolve())
  })
}

/** One exclusive model slot. The public stdout remains compatible with the one-shot worker CLI. */
export function createWorkerPool(provider: () => Provider | undefined, executable: string | (() => string), cwd: () => string,
  fallbackRun: DigupRun, options: {idleMs?:number; requestMs?:number; quitMs?:number} = {}) {
  const lifetime = new AbortController()
  let tail = Promise.resolve()
  let session: Session | undefined
  let idle: NodeJS.Timeout | undefined

  function enqueue<T>(fn: () => Promise<T>) {
    const result = tail.then(fn)
    tail = result.then(() => {}, () => {})
    return result
  }
  function cancelIdle() { clearTimeout(idle); idle = undefined }
  async function close(graceful: boolean) {
    const s = session
    cancelIdle()
    if (!s) return
    try {
      if (graceful && !s.exited && !s.fault.signal.aborted) {
        const deadline = AbortSignal.timeout(options.quitMs ?? 1500)
        // WorkerService emits an acknowledgement and closes the embedder before exiting.
        await interruptible(writeLine(s, '{"id":0,"op":"quit"}'), deadline)
        const ack = JSON.parse(await nextLine(s,deadline))
        if (ack?.id !== 0 || ack.ok !== true) throw protocol('Invalid DigUp quit acknowledgement')
        await interruptible(s.handle.done, deadline)
      } else if (!s.exited) s.handle.terminate()
    } catch {
      s.handle.terminate()
    } finally {
      s.handle.stdout?.destroy()
      // Retain the slot if quiescence cannot be confirmed. Future calls must retry cleanup.
      s.fault.abort(protocol('DigUp worker closing'))
      if (!await s.handle.waitForExit()) throw protocol('DigUp worker exit could not be confirmed')
      session = undefined
    }
  }
  function armIdle(s: Session) {
    cancelIdle()
    const timer = setTimeout(() => {
      void enqueue(async () => { if (idle === timer && session === s) await close(true) }).catch(error => s.fault.abort(error))
    }, options.idleMs ?? 60_000)
    idle = timer
    timer.unref()
  }
  async function start(key: string, resolvedExecutable: string, args: readonly string[], env: Record<string,string> | undefined, dir: string, signal: AbortSignal) {
    const service = provider()
    if (!service) throw new HarnessError('宿主缺少 subprocess 服务','DIGUP_SUBPROCESS_MISSING')
    const binary = await service.resolveExecutable(resolvedExecutable,env,signal)
    signal.throwIfAborted()
    const handle = service.spawn({argv:[binary,...args],cwd:dir,...(env ? {env} : {}),signal:lifetime.signal,
      graceMs:1500,stdio:{stdin:'pipe',stdout:'pipe',stderr:{maxBytes:8192}}})
    const s: Session = {handle,key,lines:handle.stdout && readLines(handle.stdout),hello:'',exited:false,fault:new AbortController()}
    session = s
    handle.stdin?.on('error', error => s.fault.abort(error))
    handle.done.then(() => { s.exited = true }, error => { s.exited = true; s.fault.abort(error) })
    s.hello = await nextLine(s,AbortSignal.any([signal,s.fault.signal]))
    const hello = JSON.parse(s.hello)
    const info = hello?.info
    if (hello?.ready !== true || !info || info.dim !== 768 || info.text_only !== args.includes('--text-only') ||
        ![info.model,info.revision,info.dtype,info.runtime].every(value => typeof value === 'string' && value.trim())) {
      throw protocol(typeof hello?.error === 'string' ? hello.error : 'Invalid DigUp worker handshake')
    }
    return s
  }

  const run: DigupRun = async (args,input,caller,env,onLine) => {
    const signal = AbortSignal.any([caller,lifetime.signal])
    signal.throwIfAborted()
    // speed --model loads the model as well, and shares the exclusive slot.
    if (args[0] !== 'worker' && args[0] !== 'speed') return fallbackRun(args,input,signal,env,onLine)
    const previous = tail
    const result = enqueue(async () => {
      signal.throwIfAborted()
      cancelIdle()
      if (args[0] === 'speed') { await close(true); return fallbackRun(args,input,signal,env,onLine) }
      const deadline = AbortSignal.any([signal,AbortSignal.timeout(options.requestMs ?? 60_000)])
      try {
        const dir = cwd()
        const resolvedExecutable = typeof executable === 'function' ? executable() : executable
        const key = JSON.stringify([resolvedExecutable,dir,args,Object.entries(env ?? {}).sort(([a],[b]) => a.localeCompare(b))])
        if (session && (session.key !== key || session.exited || session.fault.signal.aborted)) await close(true)
        deadline.throwIfAborted()
        const s = session ?? await start(key,resolvedExecutable,args,env,dir,deadline)
        const activeSignal = AbortSignal.any([deadline,s.fault.signal])
        const request = input?.trim()
        let output = s.hello
        if (request) {
          const parsed = JSON.parse(request)
          if (!['info','text','image','audio'].includes(parsed?.op) || /[\r\n]/.test(request)) throw protocol('Invalid DigUp worker request')
          await interruptible(writeLine(s, request),activeSignal)
          const line = await nextLine(s,activeSignal)
          const reply = JSON.parse(line)
          if (reply?.id !== (parsed.id ?? null) || typeof reply?.ok !== 'boolean') throw protocol('Invalid DigUp worker correlation')
          output += '\n' + line
        }
        activeSignal.throwIfAborted()
        armIdle(s)
        return output
      } catch (error) {
        await close(false)
        deadline.throwIfAborted()
        throw error
      }
    })
    // Queued cancellation is prompt and never tears down another request's handle.
    // Once admitted, cancellation returns only after cleanup in the exclusive section.
    await interruptible(previous,signal)
    return result
  }
  return {run, async dispose() { lifetime.abort(); cancelIdle(); await enqueue(() => close(false)) }}
}
