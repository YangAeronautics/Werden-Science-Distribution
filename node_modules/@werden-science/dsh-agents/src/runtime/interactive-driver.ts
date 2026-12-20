import { HarnessError } from '@deepseek-ai/dsh-error'
import type { ExternalTextDriver } from '../external-chat.ts'
import { eachLine, type RuntimeOptions } from './adapters.ts'
import { createClaudeInteractiveCodec, createCodexInteractiveCodec } from './interactive-protocol.ts'
import type { ExternalRuntime } from './protocol.ts'

const failure = (code: string, message: string) => new HarnessError(message, code)

export class InteractiveDriver implements ExternalTextDriver {
  constructor(private readonly runtime: ExternalRuntime, private readonly options: RuntimeOptions) {}

  private async confine(args: string[], signal: AbortSignal) {
    signal.throwIfAborted()
    const { subprocess, sandbox, probeCwd } = this.options
    if (!subprocess || !sandbox) throw failure('RUNTIME_UNAVAILABLE', '宿主未提供受管进程和沙箱')
    const configured = this.options.resolveExecutable?.()?.trim() || this.options.executable?.trim() || (this.runtime === 'codex' ? 'codex' : 'claude')
    const exe = await subprocess.resolveExecutable(configured, undefined, signal)
    if (process.platform === 'win32' && !/^[a-z]:[\\/].*\.exe$/i.test(exe)) {
      throw failure('RUNTIME_SHIM', '请在插件配置中填写本机 CLI 的原生 .exe 路径')
    }
    const confined = await sandbox.confine([exe, ...args], { mode: 'read-only', workspaceRoot: probeCwd }, signal)
    if (confined.enforcement !== 'full' || !confined.argv.length) throw failure('RUNTIME_SANDBOX', '宿主无法完整隔离外部对话的写入操作')
    return { subprocess, argv: confined.argv, cwd: probeCwd }
  }

  async probe(caller?: AbortSignal) {
    const deadline = AbortSignal.timeout(15_000)
    const signal = caller ? AbortSignal.any([caller, deadline]) : deadline
    const args = this.runtime === 'codex' ? ['login', 'status'] : ['auth', 'status', '--json']
    try {
      const { subprocess, argv, cwd } = await this.confine(args, signal)
      const handle = subprocess.spawn({ argv, cwd, signal, graceMs: 1500, stdio: { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' } })
      try {
        let auth = ''
        let codexAuth = false
        const [exit] = await Promise.all([handle.done, eachLine(handle.stdout, line => {
          if (this.runtime === 'claude-code') auth += line
          else codexAuth ||= /^Logged in\b/i.test(line)
        }), eachLine(handle.stderr, line => { if (this.runtime === 'codex') codexAuth ||= /^Logged in\b/i.test(line) })])
        signal.throwIfAborted()
        const loggedIn = this.runtime === 'codex' ? codexAuth : JSON.parse(auth)?.loggedIn === true
        if (exit.exitCode !== 0 || !loggedIn) throw failure('RUNTIME_AUTH', '外部 CLI 未登录或登录状态不可验证')
        return { available: true, degraded: false }
      } finally {
        handle.terminate()
        await handle.waitForExit()
      }
    } catch (cause) {
      caller?.throwIfAborted()
      return { available: false, degraded: true, reason: cause instanceof HarnessError ? cause.message : '无法核对外部 CLI 的登录状态' }
    }
  }

  async turn(input: Parameters<ExternalTextDriver['turn']>[0], events: Parameters<ExternalTextDriver['turn']>[1]) {
    const id = input.providerSessionId
    const codec = this.runtime === 'codex' ? createCodexInteractiveCodec(id ? { resumeThreadId: id } : {})
      : createClaudeInteractiveCodec(id ? { sessionId: id } : {})
    const args = this.runtime === 'codex'
      ? ['app-server', '--listen', 'stdio://', '--disable', 'shell_tool', '--disable', 'unified_exec', '--disable', 'multi_agent', '--disable', 'plugins', '--disable', 'hooks', '-c', 'web_search="disabled"', '-c', 'mcp_servers={}']
      : ['-p', '--strict-mcp-config', '--disable-slash-commands', '--permission-mode', 'dontAsk', '--tools', '', '--input-format', 'stream-json', '--output-format', 'stream-json', '--include-partial-messages', '--verbose', ...(id ? ['--resume', id] : [])]
    const { subprocess, argv, cwd } = await this.confine(args, input.signal)
    input.signal.throwIfAborted()
    const handle = subprocess.spawn({ argv, cwd, signal: input.signal, graceMs: 1500, stdio: { stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' } })
    const stdin = handle.stdin
    const finished = Promise.withResolvers<void>()
    let settled = false
    let streamed = false
    const streamError = () => finished.reject(failure('RUNTIME_STREAM', '外部对话传输已中断'))
    const cancelled = () => finished.reject(input.signal.reason)
    input.signal.addEventListener('abort', cancelled, { once: true })
    stdin?.on('error', streamError)
    // Attach observers before any synchronous codec or transport error.
    const done = handle.done.then(() => undefined, streamError)
    const stderr = eachLine(handle.stderr, () => undefined).catch(streamError)
    const consume = (step: ReturnType<typeof codec.start>) => {
      for (const frame of step.outbound) stdin?.write(frame)
      for (const event of step.events) {
        switch (event.kind) {
          case 'ready': consume(codec.submit(input.text)); break
          case 'session': events.bind(event.sessionId); break
          case 'text-delta': events.text(event.text); streamed = true; break
          case 'result':
            events.bind(event.sessionId)
            if (!streamed && event.text) events.text(event.text)
            settled = true
            finished.resolve()
            break
          case 'error': finished.reject(failure(event.code, event.message)); break
          case 'approval-denied': finished.reject(failure('EXTERNAL_TOOL_DENIED', '纯文本对话已拦截外部工具请求')); break
        }
      }
    }
    const stdout = (async () => {
      if (!stdin) throw failure('RUNTIME_STREAM', '当前宿主未提供双向输入管道')
      consume(codec.start())
      await eachLine(handle.stdout, line => { if (!settled) consume(codec.receive(line)) })
      if (!settled) {
        consume(codec.finish())
        streamError()
      }
    })().catch(cause => finished.reject(cause))
    try {
      if (input.signal.aborted) cancelled()
      await finished.promise
      input.signal.throwIfAborted()
    } finally {
      input.signal.removeEventListener('abort', cancelled)
      handle.terminate()
      try { await handle.waitForExit() } finally {
        stdin?.off('error', streamError)
        await Promise.allSettled([done, stdout, stderr])
      }
    }
  }
}
