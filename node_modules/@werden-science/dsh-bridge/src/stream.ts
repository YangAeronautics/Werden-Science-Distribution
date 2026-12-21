import type { ServerResponse } from 'node:http'
import { INTAKE_PRESET, type BridgeEvent, type BridgeMessage, type BridgeSessionCapabilities, type SessionBinding } from '@werden-science/dsh-contracts'
import type { ParseRequest, WerdenWorkspaceService } from '@werden-science/dsh-workspace'
import type { HostModelSelection, ModelHost } from './models.ts'
import { buildExternalSessionSnapshot, isExternalSession } from './external-chat.ts'
import { projectComposerState, projectTurns } from './turn-projector.ts'

function parseNotice(job: ParseRequest): BridgeMessage {
  const summary = job.status === 'completed' ? '论文解析已完成' : job.status === 'degraded' ? '论文解析完成（降级）' : '论文解析失败'
  return {
    id: `parse-notice:${job.jobId}`, role: 'tool', text: '', parseNotice: { jobId: job.jobId },
    parts: [{ type: 'context-injection', source: '论文解析', form: 'notice', summary,
      details: [`任务：${job.jobId}`, `论文：${job.sourceId}`,
        ...(job.parseId ? [`解析版本：${job.parseId}`] : []),
        ...(job.extractor ? [`解析器：${job.extractor}`] : []),
        ...(job.quality ? [`质量：${job.quality}`] : []),
        ...(job.reason ? [`原因：${job.errorCode ?? job.reason}`] : [])] }],
  }
}

const parseReasons = new Map([
  ['SOURCE_CHANGED', '源文件标识变化'],
  ['PARSE_LEASE_EXHAUSTED', '解析任务多次中断'],
  ['MINERU_UNAVAILABLE', 'MinerU 暂不可用'],
])

function parseHistorySummary(ws: WerdenWorkspaceService, sessionId: string, jobs: ParseRequest[]): BridgeMessage {
  const count = (status: ParseRequest['status']) => jobs.filter(job => job.status === status).length
  const ids = new Set(jobs.map(job => job.sourceId))
  const sources = new Map([...ids].map(id => [id, ws.materialIngest?.getSource(id)]))
  const available = [...sources.values()].filter(source => source?.activeParseId).length
  const summary = `历史解析记录：成功 ${count('completed')}，降级 ${count('degraded')}，失败 ${count('failed')}。当前素材库有解析版本 ${available}/${sources.size} 篇`
  const details = jobs.map(job => {
    const source = sources.get(job.sourceId)
    const reason = job.errorCode ?? job.reason
    const status = job.status === 'completed' ? '完成' : job.status === 'degraded' ? '降级' : '失败'
    const cause = reason && (parseReasons.get(reason) ?? reason)
    const current = source?.activeParseId ? '已有解析版本' : '未关联素材库解析版本'
    return `${source?.title || job.sourceId} · ${status}${cause ? '（' + cause + '）' : ''} · ${current} · 任务：${job.jobId}`
  })
  return {
    id: `parse-history:${sessionId}`, role: 'tool', text: '',
    parts: [{ type: 'context-injection', source: '论文解析', form: 'notice', summary, details }],
  }
}

function hasMethod(host: object, key: string): boolean {
  return key in host && typeof (host as Record<string, unknown>)[key] === 'function'
}

// SessionPromptRequest.mode is 'steer' | 'queue'. Only advertise these for
// sessions the same prompt route can write, including after an archive.
export function runningInputCapabilities(host: object, writable: boolean) {
  return writable && hasMethod(host, 'prompt')
    ? { runningInputModes: ['steer', 'queue'] as const }
    : {}
}

/** Advertise only verified Host sessionController commands present on this runtime (H60). */
export function sessionCapabilities(host: object, writable: boolean, canBranch = writable): BridgeSessionCapabilities {
  if (!writable) return {}
  return {
    ...(canBranch && hasMethod(host, 'fork') ? { branch: true } : {}),
    ...(hasMethod(host, 'updateQueue') ? { queueEdit: true } : {}),
  }
}

function modelSelectionFromProjections(values: Record<string, unknown> | null | undefined): HostModelSelection | null {
  if (!values) return null
  const fold = values.modelSelection as
    | { next?: HostModelSelection | null; pending?: HostModelSelection | null; lastUsed?: HostModelSelection | null }
    | undefined
  const picked = fold?.next ?? fold?.pending ?? fold?.lastUsed ?? null
  if (!picked || typeof picked.provider !== 'string' || typeof picked.model !== 'string') return null
  return {
    provider: picked.provider,
    model: picked.model,
    ...(typeof picked.reasoningEffort === 'string' && picked.reasoningEffort
      ? { reasoningEffort: picked.reasoningEffort }
      : {}),
  }
}

/** Current permission preset from the `permissions` Session projection (`{ currentValue }`). */
function permissionFromProjections(values: Record<string, unknown> | null | undefined): string | null {
  const fold = values?.permissions as { currentValue?: unknown } | undefined
  return typeof fold?.currentValue === 'string' && fold.currentValue.length > 0 ? fold.currentValue : null
}

export interface StreamHost extends ModelHost {
  state(req: { sessionId: string }, signal: AbortSignal): Promise<{ running: boolean }>
  events(
    req: { address: { kind: 'session'; sessionId: string }; beforeSeq?: number; maxMessages: number },
    signal: AbortSignal,
  ): Promise<{ records: readonly { event?: { seq?: number } }[]; hasMore: boolean }>
}

type ActiveRuns = ReturnType<WerdenWorkspaceService['runs']['listActive']>

/** Session history and the timeline must expose exactly the same pending external operations. */
export function pendingRunApprovals(ws: WerdenWorkspaceService, sessionId: string, runs: ActiveRuns, writable: boolean) {
  const waiting = writable ? runs.filter(r => r.sessionId === sessionId && r.runtime !== 'dsh-native' && r.status === 'waiting_approval') : []
  return waiting.map(run => ({
    type: 'approval' as const, channel: 'werden-run' as const, id: run.runId, runId: run.runId,
    title: `批准外部底座运行 · ${ws.agents?.get?.(run.agentId)?.name ?? run.agentId}`, summary: run.summary,
  }))
}
/** Documented host agent registry: `agents.list()` enumerates loaded agents; `get(id)` is a live lookup. */
export type LiveAgentLookup = {
  get?(id: never): { readonly status: string } | undefined
  list?(): readonly { readonly id: string; readonly status: string }[]
}

/** Only a loaded native agent can be running. Do not scan, load, or resume cold sessions. */
export function sessionActivity(bindings: readonly SessionBinding[], live: LiveAgentLookup | undefined, runs: ActiveRuns, current?: { sessionId: string; running: boolean }) {
  const presets = new Map(bindings.filter(row => row.presetId !== INTAKE_PRESET && row.state !== 'pending' && row.state !== 'archived').map(row => [row.sessionId, row.presetId]))
  // Only bindings can be reported. `agents.list()` is the documented registry read;
  // a bare `get(id)` lookup is kept for narrow test doubles.
  const running = new Set<string>()
  if (typeof live?.list === 'function') {
    for (const row of live.list()) if (row.status === 'running') running.add(row.id)
  } else if (typeof live?.get === 'function') {
    for (const id of presets.keys()) if (live.get(id as never)?.status === 'running') running.add(id)
  }
  const agentIds = new Set<string>()
  const waiting = new Set(runs.filter(run => run.runtime === 'dsh-native' && run.status === 'waiting_approval').map(run => run.sessionId))
  const sessionIds = new Set<string>()
  for (const [id, presetId] of presets) {
    if (waiting.has(id)) continue
    if (id === current?.sessionId ? current.running : running.has(id)) {
      agentIds.add(presetId)
      sessionIds.add(id)
    }
  }
  for (const run of runs) {
    if (!run.sessionId || run.status !== 'running' || run.runtime === 'dsh-native') continue
    const presetId = presets.get(run.sessionId)
    if (!presetId) continue
    sessionIds.add(run.sessionId)
    agentIds.add(run.agentId)
  }
  return { runningAgentIds: [...agentIds].sort(), runningSessionIds: [...sessionIds].sort() }
}

export async function buildSessionSnapshot(options: {
  host: StreamHost
  live?: LiveAgentLookup | undefined
  ws: WerdenWorkspaceService
  binding: SessionBinding
  sessionId: string
  beforeSeq?: number | undefined
  decisionBrowser?: boolean | undefined
  cursor: number
  signal: AbortSignal
  activeDeltas?: readonly Record<string, unknown>[] | undefined
}) {
  const { host, ws, binding, sessionId, beforeSeq, cursor, signal, activeDeltas } = options
  const [state, page, projectionSnap] = await Promise.all([
    host.state({ sessionId }, signal),
    host.events(
      { address: { kind: 'session', sessionId }, ...(beforeSeq !== undefined ? { beforeSeq } : {}), maxMessages: 100 },
      signal,
    ),
    host.projections ? host.projections({ sessionId }, signal) : Promise.resolve(null),
  ])
  const current = ws.getBinding(sessionId, true) ?? binding
  const writable = Boolean(ws.getBinding(sessionId))
  const projValues =
    projectionSnap && projectionSnap.kind === 'sequenced' && projectionSnap.values && typeof projectionSnap.values === 'object'
      ? (projectionSnap.values as Record<string, unknown>)
      : null
  const messages = projectTurns(page.records, current.topicId, { sessionId, workspace: ws })
  const composerState = projectComposerState(page.records, messages, projValues)
  const nativeParseNotices = new Set(messages.flatMap(row => row.parseNotice?.nativeJobId ? [row.parseNotice.jobId] : []))
  // Workbench notices have no host sequence. Never place them on a host history page.
  if (beforeSeq === undefined && current.sessionId === sessionId && current.topicId) {
    const jobs = (ws.parseRequests?.listSettled({ sessionId, topicId: current.topicId }) ?? [])
      .filter(job => !nativeParseNotices.has(job.jobId))
    if (jobs.length >= 3) {
      messages.push(parseHistorySummary(ws, sessionId, jobs))
    } else {
      messages.push(...jobs.map(parseNotice))
    }
  }
  const runs = ws.runs?.listActive?.() ?? []
  const pendingTakeovers = [...(composerState.pendingTakeovers ?? []), ...pendingRunApprovals(ws, sessionId, runs, writable)]
  const capabilities = sessionCapabilities(host, writable, writable && current.presetId !== 'werden-supervisor')
  const permission = permissionFromProjections(projValues)
  if (writable && beforeSeq === undefined && current.runtime === 'dsh-native' && current.state !== 'pending') {
    if (hasMethod(host, 'prompt') && typeof ws.objects?.readDetailPreview === 'function') capabilities.manuscriptSelection = true
    if (options.decisionBrowser) capabilities.objectDecisions = true
  }
  return {
    binding: current,
    running: state.running,
    modelSelection: modelSelectionFromProjections(projValues),
    ...(permission ? { permission } : {}),
    ...runningInputCapabilities(host, writable),
    ...(Object.keys(capabilities).length > 0 ? { capabilities } : {}),
    messages,
    ...composerState,
    ...(pendingTakeovers.length ? { pendingTakeovers } : {}),
    runningAgentIds: sessionActivity(ws.listBindings().filter(row => row.topicId === current.topicId), options.live, runs, { sessionId, running: state.running }).runningAgentIds,
    hasMore: page.hasMore,
    beforeSeq: page.records[0]?.event?.seq ?? null,
    cursor,
    ...(activeDeltas ? { activeDeltas } : {}),
  }
}

export interface SessionStreamOptions {
  res: ServerResponse
  sessionId: string
  afterSeq?: number | undefined
  decisionBrowser?: boolean | undefined
  signal: AbortSignal
  ws: WerdenWorkspaceService
  host: StreamHost
  live?: LiveAgentLookup | undefined
  subscribeWorkspace: (listener: () => void) => () => void
  activeDeltas?: (sessionId: string) => readonly Record<string, unknown>[]
  heartbeatMs?: number
}

function writeSse(res: ServerResponse, event: string, data: unknown, id?: number): void {
  if (res.destroyed || res.writableEnded) return
  res.write(`${id === undefined ? '' : `id: ${id}\n`}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
}

/**
 * A burst of host events (a step's tool calls, context injections, turn end) needs
 * one authoritative snapshot, not one per event. Coalescing keeps the deltas flowing
 * because the single ordered writer is not stuck rebuilding the whole thread.
 */
const REFRESH_COALESCE_MS = 60

/** Workspace sequence numbers are SSE ids. Host session sequences are history cursors only. */
export async function serveSessionStream(options: SessionStreamOptions): Promise<void> {
  const { res, sessionId, signal, ws, host, subscribeWorkspace, heartbeatMs = 15_000 } = options
  const binding = ws.getBinding(sessionId, true)
  if (!binding || binding.presetId === INTAKE_PRESET || signal.aborted) { res.end(); return }
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
    'X-Content-Type-Options': 'nosniff',
  })

  const closed = () => signal.aborted || res.destroyed || res.writableEnded
  const external = isExternalSession(binding)
  const openingCut = ws.latestEventSeq()
  // A future id (e.g. a restored workspace) must not starve live delivery.
  let cursor = Math.min(options.afterSeq ?? openingCut, openingCut)
  const forward = ({ type, seq, payload }: BridgeEvent): boolean => {
    if (external) {
      return payload.sessionId === sessionId &&
        (type === 'external-chat-updated' || type === 'session-archived' || type === 'session-renamed')
    }
    // An authenticated browser refetches its private projection. Never forward approval data, even on replay.
    if (options.decisionBrowser && (
      (type === 'object-decision-changed' && payload.sessionId === sessionId && payload.topicId === binding.topicId) ||
      (type === 'session-message' && payload.sessionId === sessionId && payload.eventType === 'tool/result') ||
      (type === 'session-archived' && (payload.sessionId === sessionId || payload.sessionId === binding.parentSessionId)) ||
      (type === 'topic-archived' && payload.id === binding.topicId) ||
      (type === 'agent-revised' && payload.id === binding.presetId)
    )) writeSse(res, 'object-decision-changed', { sessionId, topicId: binding.topicId }, seq)
    if (type === 'agent-activity' || type === 'session-status' && payload.sessionId !== sessionId) {
      // Only the same topic can change this session’s activity indicators. Never forward their payload.
      return typeof payload.sessionId === 'string' && ws.getBinding(payload.sessionId)?.topicId === binding.topicId
    }
    if (payload.sessionId !== sessionId) return false
    const data = { ...payload, cursor: seq }
    switch (type) {
      case 'session-stream-start': writeSse(res, 'stream-start', data, seq); break
      case 'session-delta': writeSse(res, 'delta', data, seq); break
      case 'session-stream-end': writeSse(res, 'stream-end', data, seq); return true
      case 'session-status': writeSse(res, 'status', data, seq); return true
      case 'session-message': case 'specialist-report': return true
      case 'parse-request-settled': return payload.topicId === binding.topicId
    }
    return false
  }
  const drain = (through: number) => {
    let refresh = false
    while (cursor < through && !closed()) {
      const batch = ws.eventsSince(cursor, 250)
      if (!batch.length) break
      for (const event of batch) {
        if (event.seq > through) break
        cursor = event.seq // includes unrelated rows: the next page must make progress
        refresh = forward(event) || refresh
      }
      if (batch.at(-1)!.seq >= through) break
    }
    return refresh
  }
  const snapshot = async (name: 'snapshot' | 'update') => {
    // Capture live text at the same synchronous cut as the scan, never after an await.
    const cut = cursor
    const activeDeltas = external ? undefined : options.activeDeltas?.(sessionId).slice()
    const payload = external
      ? buildExternalSessionSnapshot(ws, binding, cut)
      : await buildSessionSnapshot({ host, live: options.live, ws, binding, sessionId, cursor: cut, signal, decisionBrowser: options.decisionBrowser, ...(activeDeltas ? { activeDeltas } : {}) })
    if (closed()) return
    writeSse(res, name, payload, cut)
  }

  // One ordered writer: a slow host snapshot cannot overtake newer SSE ids.
  let opening = true
  let busy = false
  let pending = true
  let finish!: () => void
  const done = new Promise<void>(resolve => { finish = resolve })
  const pump = async () => {
    pending = true
    if (busy || closed()) return
    busy = true
    try {
      while (pending && !closed()) {
        pending = false
        let refresh = drain(ws.latestEventSeq())
        if (opening) {
          await snapshot('snapshot')
          opening = false
          continue
        }
        if (!refresh) continue
        // Let the rest of the burst land, forward its deltas first, then rebuild once.
        await new Promise<void>(resolve => { setTimeout(resolve, REFRESH_COALESCE_MS) })
        if (closed()) break
        refresh = drain(ws.latestEventSeq()) || refresh
        if (refresh) await snapshot('update')
      }
    } catch (error) {
      if (!closed()) writeSse(res, 'stream-error', { code: 'STREAM_REFRESH_FAILED', message: error instanceof Error ? error.message : String(error) })
      finish() // close; EventSource reconnects and receives a fresh authoritative baseline
    } finally { busy = false }
  }
  const unsubscribe = subscribeWorkspace(() => { void pump() })
  const timer = setInterval(() => { if (!closed()) res.write(': keepalive\n\n') }, heartbeatMs)
  timer.unref?.()
  signal.addEventListener('abort', finish, { once: true })
  res.once('close', finish)
  try {
    if (closed()) return
    void pump()
    await done
  } finally {
    clearInterval(timer)
    unsubscribe()
    signal.removeEventListener('abort', finish)
    res.off('close', finish)
    if (!res.destroyed && !res.writableEnded) res.end()
  }
}
