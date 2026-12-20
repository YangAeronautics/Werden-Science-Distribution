import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { HostEvent } from '../collector.ts'

export const analystPreset = 'werden-insight-analyst'
interface NativeAgent {
  readonly id: string
  readonly session: { snapshotEvents(): readonly HostEvent[] }
  followup(message: { id: string; role: 'user'; source: { kind: 'user' }; content: { type: 'text'; text: string }[] }): void
  whenIdle(): Promise<void>
  cancel(cause: { kind: 'hook'; reason: string }): void
}
interface Host {
  presets: {
    register(spec: { id: string; plugins: readonly object[] }): Promise<() => Promise<void>>
    mount(ctx: Context, id: string): Promise<unknown>
  }
  agents: { create(options: {
    sessionId: string; meta: { agentPreset: string }; signal: AbortSignal
    agentOptions: { provider: string; model: string; maxTokens: number }
    setup(ctx: Context): Promise<void>
  }): Promise<{ agent: NativeAgent; dispose(): Promise<void> }> }
  workspace: { archiveSession(id: string): Promise<void> }
  models: { modelCatalog(): Promise<{ default: { provider: string; model: string } }> }
}
interface AnalystContext {
  tools?: { restrict(filter: { allow: readonly string[] }): () => void }
  systemPrompt?: { section(section: { name: string; order: number; text: string; interpolate: boolean }): () => void }
}
const fail = (code: string, message: string) => new HarnessError(message, code)
const row = (value: unknown) => value && typeof value === 'object' ? value as Record<string, unknown> : {}

/** The native Agent uses a fresh Preset and receives only the caller's bounded review input. */
export async function createNativeRunner(ctx: Context) {
  const presets = ctx.get('agentPresets' as never) as Host['presets'] | undefined
  const agents = ctx.get('agents' as never) as Host['agents'] | undefined
  const workspace = ctx.get('workspaceRegistry' as never) as Host['workspace'] | undefined
  const models = ctx.get('sessionController' as never) as Host['models'] | undefined
  if (!presets?.register || !presets.mount || !agents?.create || !workspace?.archiveSession || !models?.modelCatalog)
    throw fail('INSIGHT_HOST_UNAVAILABLE', 'Native insight review is unavailable in this host')
  const unregister = await presets.register({ id: analystPreset, plugins: [] })
  const lifetime = new AbortController()
  let active: Promise<{ text: string; tokenCost?: number }> | undefined
  async function route() {
    const model = (await models!.modelCatalog()).default
    if (!model?.provider || !model.model) throw fail('INSIGHT_MODEL_UNAVAILABLE', 'No default model route is available')
    return model
  }
  async function execute(persona: string, prompt: string, signal: AbortSignal, model: Awaited<ReturnType<typeof route>>) {
    signal.throwIfAborted()
    if (Buffer.byteLength(prompt) > 96 * 1024) throw fail('INSIGHT_INPUT_LIMIT', 'Review data exceeds the native runner limit')
    const sessionId = randomUUID()
    let handle: Awaited<ReturnType<Host['agents']['create']>> | undefined
    const cancel = () => {
      try { handle?.agent.cancel({ kind: 'hook', reason: 'Insight review cancelled' }) }
      catch { return }
    }
    try {
      handle = await agents!.create({ sessionId, meta: { agentPreset: analystPreset }, signal,
        agentOptions: { ...model, maxTokens: 4096 },
        async setup(agentCtx) {
          await presets!.mount(agentCtx, analystPreset)
          const capabilities = agentCtx as AnalystContext
          if (!capabilities.tools?.restrict || !capabilities.systemPrompt?.section)
            throw fail('INSIGHT_ISOLATION_UNAVAILABLE', 'The host cannot restrict this analysis session')
          capabilities.tools.restrict({ allow: [] })
          capabilities.systemPrompt.section({ name: 'werden:insight-analyst', order: 900, text: persona, interpolate: false })
        },
      })
      signal.addEventListener('abort', cancel, { once: true })
      signal.throwIfAborted()
      const { agent } = handle
      const start = agent.session.snapshotEvents().length
      agent.followup({ id: randomUUID(), role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: prompt }] })
      await agent.whenIdle()
      signal.throwIfAborted()
      const events = agent.session.snapshotEvents().slice(start)
      const end = events.findLast(event => event.type === 'turn/end')
      if (events.some(event => event.type === 'tool/call')) throw fail('INSIGHT_ISOLATION_UNAVAILABLE', 'The analysis session attempted a tool call')
      if (row(row(end?.data).reason).kind !== 'completed') throw fail('INSIGHT_REVIEW_FAILED', 'Native analysis did not complete a turn')
      let tokenCost: number | undefined
      const text = events.filter(event => event.type === 'assistant/message').flatMap(event => {
        const data = row(event.data)
        const usage = row(data.usage)
        const amount = typeof usage.totalTokens === 'number' ? usage.totalTokens :
          typeof usage.inputTokens === 'number' && typeof usage.outputTokens === 'number' ? usage.inputTokens + usage.outputTokens : undefined
        if (amount !== undefined && Number.isSafeInteger(amount) && amount >= 0) tokenCost = (tokenCost ?? 0) + amount
        const content = row(data.message).content
        return Array.isArray(content) ? content.flatMap(block => {
          const value = row(block)
          return value.type === 'text' && value.private !== true && value.hidden !== true && typeof value.text === 'string' ? [value.text] : []
        }) : []
      }).join('\n')
      if (!text.trim() || Buffer.byteLength(text) > 96 * 1024) throw fail('INSIGHT_OUTPUT_INVALID', 'Native analysis returned no bounded text')
      return { text, ...(tokenCost === undefined ? {} : { tokenCost }) }
    } finally {
      signal.removeEventListener('abort', cancel)
      if (handle) {
        try { await handle.dispose() } finally { await workspace!.archiveSession(sessionId) }
      }
    }
  }
  return {
    route,
    busy: () => Boolean(active),
    run(persona: string, prompt: string, signal: AbortSignal, routeSelection: Awaited<ReturnType<typeof route>>) {
      if (active || lifetime.signal.aborted) throw fail('INSIGHT_RUNNER_BUSY', 'The native analysis runner is unavailable')
      active = execute(persona, prompt, AbortSignal.any([signal, lifetime.signal]), routeSelection).finally(() => { active = undefined })
      return active
    },
    async dispose() {
      lifetime.abort()
      try { await Promise.allSettled([active]) } finally { await unregister() }
    },
  }
}
