import type { Context } from '@deepseek-ai/cordis'
import type { InsightInteraction, InsightFeedbackTag, InsightsCaptureSettings, InsightsSettingsPatch, InsightsDiagnosticFile, InsightsDiagnosticFormat, InsightsTraceFilters } from '@werden-science/dsh-contracts'

import type { ContributionSource } from './dossier-metrics.ts'

type TraceSummary = { traceId: string; sessionId: string; rootSessionId: string; totalSteps: number }
interface InsightsBridge extends ContributionSource {
  settings: InsightsCaptureSettings
  updateSettings(patch: InsightsSettingsPatch): InsightsCaptureSettings
  clearTraces(): { deleted: number }
  health(): unknown
  stats(from?: string): { totalTokens: number | null }
  listTraces(filters?: InsightsTraceFilters): TraceSummary[]
  getTrace(id: string, options?: { afterStep?: number; limit?: number; metadataOnly?: boolean }): (TraceSummary & { steps: { turn?: number; stepNo: number }[] }) | undefined
  pinTrace(id: string, pin: boolean): boolean
  deleteTrace(id: string): boolean
  hasTurn(traceId: string, turn: number): boolean
  interaction(row: InsightInteraction): void | boolean | Promise<void | boolean>
  exportDiagnostics(filters: InsightsTraceFilters, format: InsightsDiagnosticFormat): InsightsDiagnosticFile
  readonly analysisEnabled: boolean
  setAnalysisEnabled?(enabled: boolean): Promise<boolean>
  listSuggestions(): unknown
  dismissSuggestion(id: string): boolean
  review(scope: 'micro' | 'macro', root?: string): Promise<unknown>
  exportSuggestion?(id: string): { format: 'markdown'; content: string; truncated: false } | undefined
  suggestionWork?(id: string): { draft: unknown; backtest: unknown; receipt?: unknown; rolledBack?: boolean } | undefined
  prepareSuggestion?(id: string): Promise<unknown>
  adoptSuggestion?(id: string): unknown
  rollbackSuggestion?(id: string): unknown
}

export class InsightsRouteError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message) }
}
const invalid = () => new InsightsRouteError(400, 'INVALID_ARGS', '轨迹查询或反馈参数无效')
const missing = () => new InsightsRouteError(404, 'INSIGHT_TRACE_NOT_FOUND', '未找到轨迹或回合')
export const insightsService = (ctx: Context): InsightsBridge | undefined => ctx.get('werdenInsights' as never)
export const isInsightsRoute = (route: string) => /^insights(?:\/|$)/.test(route)

function integer(value: unknown, min: number, max: number): number {
  const n = typeof value === 'string' && /^\d{1,16}$/.test(value) ? Number(value) : value
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < min || n > max) throw invalid()
  return n
}
function date(value: unknown) {
  if (typeof value !== 'string' || value.length > 40 || !/^\d{4}-\d{2}-\d{2}(?:T.*Z)?$/.test(value) || !Number.isFinite(Date.parse(value))) throw invalid()
  return new Date(value).toISOString()
}
function filters(input: Record<string, unknown>, paginate = false): InsightsTraceFilters {
  const f: InsightsTraceFilters = {}
  for (const key of ['topicId', 'presetId', 'runtime', 'signalKind', 'query'] as const) {
    const value = input[key]
    if (value === undefined) continue
    if (typeof value !== 'string' || !value.trim() || value.length > 240) throw invalid()
    f[key] = value.trim()
  }
  if (input.from !== undefined) f.from = date(input.from)
  if (input.to !== undefined) f.to = date(input.to)
  if (f.from && f.to && f.from > f.to) throw invalid()
  if (input.minFriction !== undefined) f.minFriction = integer(input.minFriction, 0, 1_000_000)
  if (paginate) {
    f.limit = input.limit === undefined ? 50 : integer(input.limit, 1, 100)
    f.offset = input.offset === undefined ? 0 : integer(input.offset, 0, 1_000_000)
  }
  return f
}
const tags = new Set<InsightFeedbackTag>(['citation', 'tool', 'verbosity', 'reusable'])
const TRACE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const reviewStates = new Set(['completed', 'interrupted', 'failed', 'disabled', 'unavailable', 'busy', 'no-evidence', 'paused', 'budget', 'invalid-window', 'no-model'])

function reviewReceipt(result: unknown) {
  const { state, accepted } = (result ?? {}) as { state?: unknown; accepted?: unknown }
  if (typeof state !== 'string' || !reviewStates.has(state)) return { state: 'failed' }
  return { state, ...(state === 'completed' && typeof accepted === 'number' && Number.isSafeInteger(accepted) && accepted >= 0 ? { accepted } : {}) }
}

export async function handleInsights(ctx: Context, route: string, method: string, q: URLSearchParams,
  readBody: () => Promise<Record<string, unknown>>, signal: AbortSignal): Promise<unknown> {
  const svc = insightsService(ctx)
  if (!svc) throw new InsightsRouteError(503, 'INSIGHTS_UNAVAILABLE', '轨迹与洞察未启用或暂不可用')
  const path = /^insights\/traces\/([^/]+)(\/pin)?$/.exec(route)
  if (method === 'PUT' && route === 'insights/analysis-settings') {
    const data = await readBody()
    signal.throwIfAborted()
    if (typeof data.enabled !== 'boolean' || Object.keys(data).length !== 1) throw invalid()
    if (!svc.setAnalysisEnabled) throw new InsightsRouteError(503, 'INSIGHTS_ANALYSIS_SETTINGS_UNAVAILABLE', '分析设置暂不可用，请联系应用管理员')
    return { enabled: await svc.setAnalysisEnabled(data.enabled) }
  }
  if (method === 'GET' && route === 'insights/suggestions') {
    const enabled = svc.analysisEnabled === true
    return { enabled, items: enabled ? svc.listSuggestions() : [] }
  }
  const suggestion = /^insights\/suggestions\/([^/]+)\/(dismiss|export|prepare|adopt|rollback)$/.exec(route)
  const work = /^insights\/suggestions\/([^/]+)$/.exec(route)
  if (method === 'GET' && work) {
    if (!TRACE_ID.test(work[1]!)) throw invalid()
    signal.throwIfAborted()
    const details = svc.analysisEnabled === true ? svc.suggestionWork?.(work[1]!) : undefined
    return { work: details ? {
      state: details.rolledBack ? 'rolled_back' : details.receipt ? 'adopted' : 'in_review',
      draft: details.draft, backtest: details.backtest,
    } : null }
  }
  if (method === 'POST' && (route === 'insights/review' || suggestion)) {
    if (svc.analysisEnabled !== true) throw new InsightsRouteError(409, 'INSIGHTS_ANALYSIS_DISABLED', '科研洞察分析未启用')
    if (suggestion) {
      const id = suggestion[1]!
      if (!TRACE_ID.test(id)) throw invalid()
      signal.throwIfAborted()
      const operation = suggestion[2]
      if (operation === 'prepare' || operation === 'adopt' || operation === 'rollback') {
        const data = await readBody()
        signal.throwIfAborted()
        if (data.confirm !== true || Object.keys(data).length !== 1) throw invalid()
        const result = await (operation === 'prepare' ? svc.prepareSuggestion?.(id) :
          operation === 'adopt' ? svc.adoptSuggestion?.(id) : svc.rollbackSuggestion?.(id))
        return result ?? { state: 'unavailable' }
      }
      if (operation === 'dismiss' && svc.dismissSuggestion(id)) return { dismissed: true }
      if (operation === 'export') {
        const file = svc.exportSuggestion?.(id)
        if (file) return { format: file.format, content: file.content, truncated: file.truncated }
      }
      throw new InsightsRouteError(404, 'INSIGHT_SUGGESTION_NOT_AVAILABLE', '该建议不存在、已失效或不支持此操作')
    }
    const data = await readBody()
    signal.throwIfAborted()
    if (data.scope === 'macro' && Object.keys(data).every(k => k === 'scope')) return reviewReceipt(await svc.review('macro'))
    if (data.scope !== 'micro' || typeof data.traceId !== 'string' || !TRACE_ID.test(data.traceId) ||
      !Object.keys(data).every(k => k === 'scope' || k === 'traceId')) throw invalid()
    const trace = svc.getTrace(data.traceId, { metadataOnly: true, limit: 1 })
    if (!trace) throw missing()
    return reviewReceipt(await svc.review('micro', trace.rootSessionId))
  }
  if (method === 'GET' && route === 'insights/settings') return { settings: svc.settings, health: svc.health() }
  if (method === 'PUT' && route === 'insights/settings') {
    const data = await readBody()
    signal.throwIfAborted()
    const patch: { -readonly [K in keyof InsightsSettingsPatch]: InsightsSettingsPatch[K] } = {}
    for (const [key, value] of Object.entries(data)) {
      if ((key === 'captureEnabled' || key === 'captureReasoning') && typeof value === 'boolean') patch[key] = value
      else if (key === 'toolPayloadBytes') patch[key] = integer(value, 1024, 16 * 1024)
      else if (key === 'retentionDays') patch[key] = integer(value, 1, 3650)
      else if (key === 'maxDiskMb') patch[key] = integer(value, 1, 32768)
      else throw invalid()
    }
    return { settings: svc.updateSettings(patch), health: svc.health() }
  }
  if (method === 'POST' && route === 'insights/clear') {
    const data = await readBody()
    signal.throwIfAborted()
    if (data.confirm !== true) throw invalid()
    return svc.clearTraces()
  }
  if (method === 'GET' && route === 'insights/stats') {
    const days = integer(q.get('days') ?? 30, 1, 3650)
    return { ...svc.stats(new Date(Date.now() - 86400000 * days).toISOString()), days, health: svc.health() }
  }
  if (method === 'GET' && route === 'insights/traces') {
    const f = filters(Object.fromEntries(q), true)
    const rows = svc.listTraces({ ...f, limit: (f.limit ?? 50) + 1 })
    const limit = f.limit ?? 50
    return { items: rows.slice(0, limit), nextOffset: rows.length > limit ? (f.offset ?? 0) + limit : null }
  }
  if (path) {
    const id = path[1]!
    if (!TRACE_ID.test(id)) throw invalid()
    if (method === 'POST' && path[2]) {
      const data = await readBody()
      signal.throwIfAborted()
      if (typeof data.pinned !== 'boolean') throw invalid()
      if (!svc.pinTrace(id, data.pinned)) throw missing()
      return { pinned: data.pinned }
    }
    if (!path[2] && method === 'DELETE') {
      if (!svc.deleteTrace(id)) throw missing()
      return { deleted: true }
    }
    if (!path[2] && method === 'GET') {
      const afterStep = integer(q.get('afterStep') ?? 0, 0, Number.MAX_SAFE_INTEGER)
      const limit = integer(q.get('limit') ?? 40, 1, 100)
      const trace = svc.getTrace(id, { limit, afterStep })
      if (!trace) throw missing()
      const last = trace.steps.at(-1)?.stepNo ?? afterStep
      return { trace, nextStep: last < trace.totalSteps ? last : null, tree: svc.listTraces({ rootSessionId: trace.rootSessionId, limit: 100 }) }
    }
  }
  if (method === 'POST' && route === 'insights/feedback') {
    const data = await readBody()
    signal.throwIfAborted()
    const { traceId, rating, tag } = data
    if (typeof traceId !== 'string' || !TRACE_ID.test(traceId) || (rating !== 'up' && rating !== 'down') ||
      (tag !== undefined && !tags.has(tag as InsightFeedbackTag))) throw invalid()
    const turn = integer(data.turn, 1, Number.MAX_SAFE_INTEGER)
    const trace = svc.getTrace(traceId, { limit: 1, metadataOnly: true })
    if (!trace || !svc.hasTurn(traceId, turn)) throw missing()
    const accepted = await svc.interaction({ sessionId: trace.sessionId, turn, at: Date.now(), kind: rating === 'up' ? 'feedback-up' : 'feedback-down',
      key: `${traceId}:${turn}:${rating}:${tag ?? 'none'}`, ...(tag === undefined ? {} : { tag: tag as InsightFeedbackTag }) })
    if (accepted !== true) throw new InsightsRouteError(503, 'INSIGHTS_QUEUE_UNAVAILABLE', '轨迹记录队列暂不可用，请稍后重试')
    return { accepted: true }
  }
  if (method === 'POST' && route === 'insights/export') {
    const data = await readBody()
    signal.throwIfAborted()
    const format = data.format ?? 'jsonl'
    if ((format !== 'jsonl' && format !== 'markdown') || (data.mode !== undefined && data.mode !== 'anonymous')) throw invalid()
    return svc.exportDiagnostics(filters(data), format)
  }
  throw new InsightsRouteError(404, 'INSIGHTS_ROUTE_NOT_FOUND', '未找到轨迹洞察接口')
}

/** Derived observations must never change a successful user action's response. */
export function noteInsightInteraction(ctx: Context, sessionId: string, kind: InsightInteraction['kind']) {
  try {
    void Promise.resolve(insightsService(ctx)?.interaction({ sessionId, kind, at: Date.now() })).catch(() => {
      // The optional observer owns its failure counters; this operation already succeeded.
      return undefined
    })
  } catch {
    return undefined
  }
}
