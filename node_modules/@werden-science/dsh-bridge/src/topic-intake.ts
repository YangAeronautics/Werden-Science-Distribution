import type { IncomingMessage } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import type { Orchestrator } from '@werden-science/dsh-agents'
import type { IntakeCapabilities, IntakeModel, IntakeResult } from '@werden-science/dsh-contracts'
import type { WerdenWorkspaceService } from '@werden-science/dsh-workspace'
import { checkOrigin, fail, fields, flag, handles, IntakeRouteError, invalid, key, model, revision, sessionTickets, text, values } from './intake-request.ts'
import { IntakeSources } from './intake-sources.ts'
import { readModelCatalog, type ModelHost } from './models.ts'

export const isIntakeRoute = (route: string) => /^(?:intake|source-catalog|storage\/locations|topics\/[^/]+\/(?:sources|root-question))(?:\/|$)/.test(route)

/** H52: a configured default by itself is not proof that this provider can route it. */
async function defaultModel(host: ModelHost, signal: AbortSignal): Promise<IntakeModel | null> {
  signal.throwIfAborted()
  let abort!: () => void
  const stopped = new Promise<never>((_, reject) => {
    abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
  })
  try {
    const catalog = await Promise.race([readModelCatalog(host), stopped])
    signal.throwIfAborted()
    const selected = catalog.default
    if (!selected || !catalog.routableProviders.includes(selected.provider) ||
        !catalog.groups.some(group => group.id === selected.provider && group.models.some(item => item.id === selected.model))) return null
    return model({ provider: selected.provider, model: selected.model })
  } catch (error) {
    signal.throwIfAborted()
    if (error instanceof Error && error.name === 'AbortError') throw error
    return null
  } finally { signal.removeEventListener('abort', abort) }
}

/** Only the workspace reserves first chat IDs. Replaying the same commit never creates a second chat. */
async function openReserved(agents: Orchestrator, saved: IntakeResult, signal: AbortSignal): Promise<IntakeResult> {
  if (!saved.sessionId || saved.sessionReady) return saved
  try {
    const opened = await agents.ensureSession({ sessionId: saved.sessionId, topicId: saved.topicId }, signal)
    signal.throwIfAborted()
    if (opened.sessionId === saved.sessionId && opened.topicId === saved.topicId && opened.presetId === 'werden-supervisor' &&
        opened.state !== 'pending' && opened.state !== 'archived') return { ...saved, sessionReady: true, reason: null }
  } catch (error) {
    signal.throwIfAborted()
    if (error instanceof Error && error.name === 'AbortError') throw error
    // The commit is durable. An ordinary host failure is not a reason to resubmit it as a new intent.
  }
  return { ...saved, reason: 'SESSION_OPEN_FAILED' }
}

/** Called exclusively inside the owner-admitted /werden/api prefix, before generic topics/:id. */
export function intakeRoutes(ctx: Context, ws: WerdenWorkspaceService, agents: Orchestrator, host: ModelHost) {
  const sources = new IntakeSources(ctx, ws)
  const capabilities = async (signal: AbortSignal): Promise<IntakeCapabilities> => {
    const model = await defaultModel(host, signal)
    signal.throwIfAborted()
    const service = sources.current
    const picker = service?.picker() ?? null
    const reason = !service ? 'PLUGIN_ABSENT' : !model ? 'MODEL_UNAVAILABLE' : !agents.intake ? 'AGENT_UNAVAILABLE' : !picker ? 'PICKER_UNAVAILABLE' : null
    return { enabled: Boolean(service), consent: ws.intake.consent(), picker, model, degraded: !!reason, reason }
  }
  const stop = (runIds: string[]) => { for (const id of runIds) agents.intake?.cancel(id) }

  return async (route: string, req: IncomingMessage, query: URLSearchParams, body: () => Promise<unknown>, signal: AbortSignal) => {
    checkOrigin(req.headers)
    if (query.size) invalid()
    signal.throwIfAborted()
    const store = ws.intake
    const method = (expected: string) => {
      if (req.method !== expected) throw new IntakeRouteError(405, 'METHOD_NOT_ALLOWED', '不支持此操作')
    }
    const read = async (allowed: string[], verb = 'POST') => {
      method(verb)
      const data = fields(await body(), allowed)
      signal.throwIfAborted()
      return data
    }
    const preview = () => read(['sourceId', 'fileId', 'cursor', 'fragmentId'])
    const match = /^(topics|intake\/drafts|intake\/runs)\/([^/]+)(\/.*)?$/.exec(route)
    const id = match ? key(match[2]) : ''
    const resource = match ? `${match[1]}/:id${match[3] ?? ''}` : route
    switch (resource) {
      case 'storage/locations': {
        method('GET')
        const { origin, workspace, user, history, degraded, reason } = ws.locations
        return { origin, workspace, user, history, degraded, reason }
      }
      case 'intake/overview': method('GET'); return store.overview()
      case 'intake/capabilities': method('GET'); return capabilities(signal)
      case 'source-catalog/consent': {
        const enabled = flag((await read(['enabled'])).enabled)
        if (enabled && !sources.current) fail('PLUGIN_ABSENT')
        stop(store.setConsent(enabled))
        if (!enabled) sources.clear()
        return capabilities(signal)
      }
      case 'source-catalog/clear':
        await read([])
        sources.clear()
        return capabilities(signal)
      case 'source-catalog/search': return sources.search(await read(['query', 'source', 'cursor', 'refresh', 'fullText']), signal)
      case 'source-catalog/preview': return sources.preview(undefined, await read(['sourceId', 'ticket', 'cursor', 'fragmentId']), signal)
      case 'topics/:id/root-question': method('GET'); return store.rootInfo(id)
      case 'topics/:id/sources/preview': return sources.preview({ kind: 'topic', id }, await preview(), signal)
      case 'topics/:id/sources': {
        if (req.method === 'GET') return store.links(id)
        const data = await read(['expectedRevision', 'ids', 'draftId', 'tickets'], 'PATCH')
        const expectedRevision = revision(data.expectedRevision)
        const ids = handles(data.ids)
        const tickets = sessionTickets(data.tickets, ids)
        const draftId = data.draftId === undefined ? undefined : key(data.draftId)
        if (store.links(id).revision !== expectedRevision) fail('VERSION_CONFLICT')
        const records = await sources.selection({ kind: 'topic', id }, ids, tickets, signal, draftId)
        signal.throwIfAborted()
        stop(store.replaceLinks(id, expectedRevision, records))
        if (draftId) sources.release(draftId)
        return store.links(id)
      }
      case 'intake/drafts': {
        const data = await read(['topicId', 'title'])
        return store.create({ ...(data.topicId !== undefined ? { topicId: key(data.topicId) } : {}),
          ...(data.title !== undefined ? { title: text(data.title, 120) } : {}) })
      }
      case 'intake/drafts/:id': {
        if (req.method === 'GET') return store.draft(id)
        if (req.method === 'DELETE') {
          const expected = revision((await read(['expectedRevision'], 'DELETE')).expectedRevision)
          const runId = store.discard(id, expected)
          sources.release(id)
          if (runId) stop([runId])
          return { discarded: true }
        }
        const data = await read(['expectedRevision', 'sourceIds', 'excluded', 'values', 'rootId', 'rootRevision', 'manualReset', 'tickets'], 'PATCH')
        const input = {
          expectedRevision: revision(data.expectedRevision), values: values(data.values), excluded: handles(data.excluded, 2000),
          ...(data.rootId !== undefined ? { rootId: data.rootId === null ? null : key(data.rootId) } : {}),
          ...(data.rootRevision !== undefined ? { rootRevision: revision(data.rootRevision) } : {}),
          ...(data.manualReset !== undefined ? { manualReset: flag(data.manualReset) } : {}),
        }
        const ids = handles(data.sourceIds)
        if (input.manualReset && (ids.length || input.excluded.length)) fail('DRAFT_INVALID')
        const tickets = sessionTickets(data.tickets, ids)
        if (store.draft(id).revision !== input.expectedRevision) fail('VERSION_CONFLICT')
        const records = await sources.selection({ kind: 'draft', id }, ids, tickets, signal)
        signal.throwIfAborted()
        const draft = store.patch(id, { ...input, records })
        sources.release(id)
        return draft
      }
      case 'intake/drafts/:id/folders/pick': return sources.pick(id, await read(['token', 'confirm']), signal)
      case 'intake/drafts/:id/preview': return sources.preview({ kind: 'draft', id }, await preview(), signal)
      case 'intake/drafts/:id/organize': {
        const data = await read(['expectedRevision', 'requestId', 'model'])
        const input = { requestId: key(data.requestId), expectedRevision: revision(data.expectedRevision), model: model(data.model) }
        if (!sources.current) fail('PLUGIN_ABSENT')
        if (!agents.intake) fail('AGENT_UNAVAILABLE')
        const selected = await defaultModel(host, signal)
        signal.throwIfAborted()
        if (!sources.current) fail('PLUGIN_ABSENT')
        if (!selected || selected.provider !== input.model.provider || selected.model !== input.model.model) fail('MODEL_UNAVAILABLE')
        const before = store.draft(id)
        const draft = store.organize(id, input)
        if (draft.run?.stage === 'queued' && draft.run.id !== before.run?.id) agents.intake.start(draft.run.id)
        return draft
      }
      case 'intake/runs/:id': method('GET'); return store.run(id)
      case 'intake/runs/:id/cancel': {
        await read([])
        const draft = store.cancel(id)
        stop([id])
        return draft
      }
      case 'intake/drafts/:id/commit': {
        const data = await read(['expectedRevision', 'requestId', 'values', 'confirmQuestion', 'startChat', 'triggerObjectId'])
        const input = {
          expectedRevision: revision(data.expectedRevision), requestId: key(data.requestId), values: values(data.values),
          confirmQuestion: flag(data.confirmQuestion), startChat: flag(data.startChat),
          ...(data.triggerObjectId !== undefined ? { triggerObjectId: key(data.triggerObjectId) } : {}),
        }
        const prior = store.receiptFor(id, input)
        if (prior) return openReserved(agents, prior, signal)
        if (input.confirmQuestion) {
          await sources.verifyAccepted(id, input.expectedRevision, input.values, signal)
          signal.throwIfAborted()
        }
        // Recheck the request key, revision, scope and consent atomically after the async reads.
        const saved = store.commit(id, input)
        sources.release(id)
        return openReserved(agents, saved, signal)
      }
      default: throw new IntakeRouteError(404, 'NOT_FOUND', '未找到课题导入操作')
    }
  }
}
