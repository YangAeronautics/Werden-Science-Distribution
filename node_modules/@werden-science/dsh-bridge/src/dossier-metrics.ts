import type { BridgeContributionRow, BridgeDossierMetrics, SessionBinding } from '@werden-science/dsh-contracts'
import type { AgentRun, WerdenWorkspaceService } from '@werden-science/dsh-workspace'

/** The optional Insights plugin projects committed turns only, never tool payloads or chat content. */
type NativeTurn = Pick<BridgeContributionRow, 'startedAt' | 'durationMs' | 'status' | 'model' | 'tokensIn' | 'tokensOut' | 'verifiedAnchors' | 'deliverables' | 'degradedReason'> & {
  sessionId: string; turn: number; objectId: string | null
}
export interface ContributionSource {
  settings?: { captureEnabled: boolean; retentionDays: number }
  contributionTurns?(limit: number): { rows: NativeTurn[]; truncated: boolean }
}

const limit = 5000
const count = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : null
const epoch = (v: unknown) => typeof v === 'number' ? v : typeof v === 'string' ? Date.parse(v) : NaN
const validTime = (v: number) => Number.isSafeInteger(v) && v > 0 && v <= 8.64e15
const safeText = (s: string | undefined | null) => (s ?? '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 160)
const knownStatus = new Set(['completed', 'interrupted', 'failed', 'running', 'pending', 'waiting_approval'])
const status = (v: BridgeContributionRow['status']) => knownStatus.has(v) ? v : 'unknown'

function readTurns(source: ContributionSource | undefined) {
  const empty = { rows: [] as NativeTurn[], truncated: false }
  if (!source?.contributionTurns) return { ...empty, reason: '运行轨迹组件不可用，仅统计已登记的派活。' }
  try {
    const result = source.contributionTurns(limit)
    if (!Array.isArray(result?.rows) || typeof result.truncated !== 'boolean') return { ...empty, reason: '轨迹数据格式不兼容，仅统计已登记的派活。' }
    const paused = source.settings?.captureEnabled === false
    return { ...result, reason: paused ? '轨迹采集已暂停，原生回合仅统计已留存记录。' : null }
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') throw error
    return { ...empty, reason: '暂时无法读取原生回合，仅统计已登记的派活。' }
  }
}

/** One row per captured native turn, plus external tasks and unobserved native delegations.
 * An external run's sessionId refers to its *caller*, not to a new native session. */
export function computeDossierMetrics(ws: WerdenWorkspaceService, source?: ContributionSource): BridgeDossierMetrics {
  const asOf = Date.now()
  const graph = ws.topicObjectSnapshot?.() ?? { topics: ws.snapshot().topics, objects: [] }
  const topics = new Map(graph.topics.map(t => [t.id, t.title]))
  const objects = new Map(graph.objects.map(o => [o.objectId, o]))
  const names = new Map((ws.agents?.list?.(true) ?? []).map(a => [a.id, a.name]))
  const bindings = new Map((ws.listBindings?.() ?? []).filter(b => b.state !== 'archived' && b.state !== 'pending').map(b => [b.sessionId, b]))
  const history = ws.runs?.contributionRuns?.(limit) ?? { rows: ws.runs?.list?.(undefined, 500) ?? [], truncated: false }
  const turns = readTurns(source)
  const byRun = new Map(history.rows.map(row => [row.runId, row]))
  const native = new Map<string, AgentRun>()
  for (const run of history.rows) {
    if (run.runtime === 'dsh-native' && run.sessionId) native.set(run.sessionId, run)
  }
  const rows: BridgeContributionRow[] = []
  const seen = new Set<string>()
  const nameFor = (id: string) => safeText(names.get(id)) || id
  function identity(agentId: string, binding: SessionBinding | undefined, objectId: string | null, parent: string | null) {
    const object = objectId ? objects.get(objectId) : undefined
    // Never allocate a shared object's work to every topic it appears in.
    const topicId = binding?.topicId ?? (object?.placements.length === 1 ? object.placements[0]?.topicId : null) ?? null
    const objectTitle = object && (!topicId || object.placements.some(p => p.topicId === topicId)) ? safeText(object.title) || null : null
    const parentAgentId = parent && parent !== agentId ? parent : null
    return { agentId, agentName: nameFor(agentId), topicId, topicTitle: topicId ? safeText(topics.get(topicId)) || null : null,
      sessionId: binding?.sessionId ?? null, objectTitle, parentAgentId, parentAgentName: parentAgentId ? nameFor(parentAgentId) : null,
      // No tariff table, time-to-first-token or generation-only duration in the authoritative stores.
      costCny: null, ttftMs: null, tokensPerSecond: null }
  }
  function caller(run: AgentRun | undefined, binding?: SessionBinding) {
    const explicit = run?.parentRunId ? byRun.get(run.parentRunId)?.agentId : undefined
    if (explicit) return explicit
    if (run && run.runtime !== 'dsh-native') return binding?.presetId ?? null
    const parent = binding?.parentSessionId ? bindings.get(binding.parentSessionId) : undefined
    return parent && parent.topicId === binding?.topicId ? parent.presetId : null
  }
  // Count a child launch once, not once per follow-up turn in the same session.
  const firstTurn = new Map<string, number>()
  for (const turn of turns.rows) {
    if (bindings.has(turn.sessionId) && validTime(turn.startedAt) && count(turn.turn) !== null) {
      firstTurn.set(turn.sessionId, Math.min(firstTurn.get(turn.sessionId) ?? Infinity, turn.turn))
    }
  }
  for (const turn of turns.rows) {
    const binding = bindings.get(turn.sessionId)
    if (!binding || !validTime(turn.startedAt) || count(turn.turn) === null) continue
    const id = `turn:${turn.sessionId}:${turn.turn}`
    if (seen.has(id)) continue
    seen.add(id)
    const first = firstTurn.get(turn.sessionId) === turn.turn
    const run = first ? native.get(turn.sessionId) : undefined
    const info = identity(binding.presetId, binding, turn.objectId ?? run?.objectId ?? null, first ? caller(run, binding) : null)
    rows.push({ ...info, id, startedAt: turn.startedAt, durationMs: count(turn.durationMs), status: status(turn.status),
      summary: safeText(run?.summary) || safeText(binding.title) || `科研会话 · 回合 ${turn.turn}`,
      model: safeText(turn.model) || null, tokensIn: count(turn.tokensIn), tokensOut: count(turn.tokensOut),
      verifiedAnchors: count(turn.verifiedAnchors), deliverables: count(turn.deliverables),
      degradedReason: turn.degradedReason && /^[A-Z0-9_]{2,64}$/.test(turn.degradedReason) ? turn.degradedReason : null })
  }
  for (const run of history.rows) {
    const binding = run.sessionId ? bindings.get(run.sessionId) : undefined
    if (run.runtime === 'dsh-native' && run.sessionId && firstTurn.has(run.sessionId) && native.get(run.sessionId) === run) continue
    const startedAt = epoch(run.startedAt)
    if (!validTime(startedAt)) continue
    const endedAt = epoch(run.endedAt)
    const info = identity(run.agentId, binding, run.objectId, caller(run, binding))
    rows.push({ ...info, id: `run:${run.runId}`, startedAt, durationMs: validTime(endedAt) ? count(endedAt - startedAt) : null,
      status: status(run.status), summary: safeText(run.summary) || info.objectTitle || info.agentName,
      model: null, tokensIn: count(run.tokensIn), tokensOut: count(run.tokensOut),
      verifiedAnchors: null, deliverables: null, degradedReason: null })
  }
  rows.sort((a, b) => b.startedAt - a.startedAt || a.id.localeCompare(b.id))
  const truncated = history.truncated || turns.truncated || rows.length > limit
  if (rows.length > limit) rows.length = limit
  const daily = new Map<string, number>()
  const breakdown = new Map<string, number>()
  let totalTokens: number | null = null, verifiedAnchorCount = 0, deliverableCount = 0
  for (const row of rows) {
    const d = new Date(row.startedAt)
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    daily.set(day, (daily.get(day) ?? 0) + 1)
    breakdown.set(row.agentId, (breakdown.get(row.agentId) ?? 0) + 1)
    // Match the ledger's partial-coverage sum, never infer an absent direction.
    if (row.tokensIn !== null || row.tokensOut !== null) totalTokens = (totalTokens ?? 0) + (row.tokensIn ?? 0) + (row.tokensOut ?? 0)
    verifiedAnchorCount += row.verifiedAnchors ?? 0
    deliverableCount += row.deliverables ?? 0
  }
  const stats = ws.evidence?.stats?.()
  return {
    paperCount: ws.paperCatalog?.count?.() ?? 0, parsedPaperCount: stats?.parsedPaperCount ?? 0,
    indexedAnchorCount: stats?.anchorCount ?? 0, verifiedAnchorCount, deliverableCount,
    topicCount: topics.size, totalRuns: rows.length, totalTokens,
    agentBreakdown: [...breakdown].map(([agentId, runs]) => ({ agentId, name: nameFor(agentId), runs })).sort((a, b) => b.runs - a.runs),
    dailyActivity: [...daily].map(([date, value]) => ({ date, count: value })).sort((a, b) => a.date.localeCompare(b.date)),
    ledger: { asOf, rows, truncated, degraded: turns.reason !== null || truncated, reason: turns.reason ?? (truncated ? `仅显示最近 ${limit} 条记录。` : null) },
  }
}
