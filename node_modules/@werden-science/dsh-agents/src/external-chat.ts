import { HarnessError } from '@deepseek-ai/dsh-error'
import type { AgentRevision, SessionBinding } from '@werden-science/dsh-contracts'
import type { WerdenWorkspaceService } from '@werden-science/dsh-workspace'

export interface ExternalTextDriver {
  probe(signal?: AbortSignal): Promise<{ available: boolean; degraded: boolean; reason?: string }>
  turn(input: { text: string; providerSessionId?: string; signal: AbortSignal }, events: {
    bind(id: string): void
    text(delta: string): void
  }): Promise<void>
}

type Runtime = 'claude-code' | 'codex'
type Active = { abort: AbortController; done: Promise<void> }

export class ExternalChat {
  private drivers = new Map<Runtime, ExternalTextDriver>()
  private active = new Map<string, Active>()
  private closed = false
  constructor(private readonly ws: WerdenWorkspaceService) {}

  register(id: Runtime, driver: ExternalTextDriver) {
    if (this.closed || this.drivers.has(id)) throw new HarnessError('外部对话底座不可注册', 'RUNTIME_UNAVAILABLE')
    this.drivers.set(id, driver)
    return () => { if (this.drivers.get(id) === driver) this.drivers.delete(id) }
  }

  supports(runtime: AgentRevision['runtime']) {
    return runtime !== 'dsh-native' && this.drivers.has(runtime) && !this.closed
  }

  async require(spec: Pick<AgentRevision, 'runtime'>, signal?: AbortSignal) {
    const driver = spec.runtime === 'dsh-native' ? undefined : this.drivers.get(spec.runtime)
    if (this.closed || !driver) throw new HarnessError('外部纯文本对话尚未启用', 'EXTERNAL_CHAT_UNAVAILABLE')
    const result = await driver.probe(signal)
    if (!result.available) throw new HarnessError(result.reason ?? '外部对话底座不可用', 'EXTERNAL_CHAT_UNAVAILABLE')
    if (this.closed || this.drivers.get(spec.runtime as Runtime) !== driver) throw new HarnessError('外部对话已卸载', 'EXTERNAL_CHAT_UNAVAILABLE')
    return driver
  }

  async prompt(binding: SessionBinding, spec: AgentRevision, text: string, signal: AbortSignal) {
    if (spec.permissions.default === 'deny') throw new HarnessError('此成员不允许调用外部底座', 'EXTERNAL_CHAT_FORBIDDEN')
    if (spec.runtimeConfig?.allowNetwork || spec.runtimeConfig?.enableOrchBridge ||
        spec.runtimeConfig && spec.runtimeConfig.isolation !== 'workspace-scoped') {
      throw new HarnessError('当前外部直聊仅支持纯文本配置', 'EXTERNAL_CHAT_UNSUPPORTED')
    }
    const driver = await this.require(spec, signal)
    signal.throwIfAborted()
    if (this.active.has(binding.sessionId)) throw new HarnessError('外部会话已有回合在运行', 'EXTERNAL_CHAT_BUSY')
    const history = this.ws.externalChat.get(binding.sessionId)
    const role = [spec.role, spec.systemPrompt].filter(Boolean).join('\n')
    const input = `${role}\n\n请用纯文本回答以下研究问题。\n\n${text}`
    if (Buffer.byteLength(input) > 128 * 1024) throw new HarnessError('外部对话上下文过长', 'RUNTIME_LIMIT')
    const fence = this.ws.externalChat.begin(binding.sessionId, text)
    this.ws.noteSessionActivity(binding.sessionId)
    const abort = new AbortController()
    const timeout = AbortSignal.timeout(spec.runtimeConfig?.turnTimeoutMs ?? 300_000)
    const turnSignal = AbortSignal.any([abort.signal, timeout])
    const done = Promise.resolve().then(async () => {
      let pending = ''
      let lastWrite = 0
      const flush = () => {
        if (!pending) return
        const delta = pending
        pending = ''
        lastWrite = Date.now()
        if (!this.ws.externalChat.appendAssistant(fence, delta)) abort.abort()
      }
      let timer: NodeJS.Timeout | undefined
      let outcome: 'completed' | 'cancelled' | 'failed' = 'failed'
      try {
        await driver.turn({ text: input, ...(history?.providerSessionId && spec.runtimeConfig?.keepOpen !== false ? { providerSessionId: history.providerSessionId } : {}), signal: turnSignal }, {
          bind: id => {
            if (spec.runtimeConfig?.keepOpen !== false && !this.ws.externalChat.assignProviderSession(fence, id)) abort.abort()
          },
          text: delta => {
            turnSignal.throwIfAborted()
            pending += delta
            if (Date.now() - lastWrite >= 80) flush()
            else if (!timer) timer = setTimeout(() => {
              timer = undefined
              try { flush() } catch (cause) { abort.abort(cause) }
            }, 80)
          },
        })
        turnSignal.throwIfAborted()
        outcome = 'completed'
      } catch (cause) {
        outcome = abort.signal.aborted && abort.signal.reason instanceof DOMException ? 'cancelled' : 'failed'
      } finally {
        clearTimeout(timer)
        try { flush() } finally {
          this.ws.externalChat.finish(fence, { status: outcome })
          this.ws.noteSessionActivity(binding.sessionId)
        }
      }
    }).finally(() => this.active.delete(binding.sessionId))
    this.active.set(binding.sessionId, { abort, done })
    void done.catch(() => process.emitWarning('无法保存外部对话终态'))
    return { accepted: true as const }
  }

  cancel(sessionId: string) {
    this.active.get(sessionId)?.abort.abort()
    return { accepted: true as const }
  }

  async dispose() {
    this.closed = true
    const running = [...this.active.values()]
    for (const item of running) item.abort.abort()
    await Promise.allSettled(running.map(item => item.done))
    this.drivers.clear()
  }
}
