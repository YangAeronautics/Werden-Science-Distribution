import type { Context } from '@deepseek-ai/cordis'
import {
  DOMAIN_INSIGHT_KINDS,
  DOMAIN_INSIGHT_STATUSES,
  normalizeKnowledgeModelSelection,
  resolveSessionDomainKnowledge,
  type BridgeSessionContextOptions,
  type DomainInsightKind,
  type DomainInsightStatus,
  type DomainKnowledgeService,
  type InsightReviewAction,
  type KnowledgeModelSelection,
  type KnowledgeSummary,
} from '@werden-science/dsh-contracts'
import type { WerdenWorkspaceService } from '@werden-science/dsh-workspace'
import type { HostModelCatalog } from './models.ts'

type Body = Record<string, unknown>

export class KnowledgeRouteError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message) }
}
const invalid = (message = '领域知识请求参数无效') => new KnowledgeRouteError(400, 'INVALID_ARGS', message)
const unavailable = () => new KnowledgeRouteError(503, 'KNOWLEDGE_UNAVAILABLE', '领域知识组件未启用')

export const isKnowledgeRoute = (route: string) => /^knowledge(?:\/|$)/.test(route)
export const knowledgeService = (ctx: Context): DomainKnowledgeService | undefined => ctx.get('werdenKnowledge')

function topicParam(ws: WerdenWorkspaceService, value: string | null): string | null {
  if (value === null || value === '') return null
  if (value.length > 256 || !ws.snapshot(value).topics.length) throw new KnowledgeRouteError(404, 'UNKNOWN_TOPIC', '课题不存在')
  return value
}

/** Summary when the plugin row is disabled: the chip shows `unavailable` with no counters invented. */
function disabledSummary(topicId: string | null): KnowledgeSummary {
  return {
    ready: false, topicId, cardCount: 0, insightCount: 0, deadEndCount: 0, reviewedCount: 0, pendingPaperCount: 0,
    undistilledCardCount: 0, distilling: false, distillProgress: null, degradedReason: 'KNOWLEDGE_DISABLED', lastDistilledAt: null,
  }
}

function text(value: unknown, label: string, limit = 600): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'string' || value.length > limit) throw invalid(`${label} 需要不超过 ${limit} 字的文本`)
  return value
}

export function parseReviewAction(data: Body): { action: InsightReviewAction; expectedRevision: number } {
  const expectedRevision = data.expectedRevision
  if (typeof expectedRevision !== 'number' || !Number.isSafeInteger(expectedRevision) || expectedRevision < 1) throw invalid('expectedRevision 需要正整数')
  const note = text(data.note, 'note')
  const allowed = (keys: string[]) => { if (Object.keys(data).some(key => !['action', 'expectedRevision', ...keys].includes(key))) throw invalid() }
  switch (data.action) {
    case 'accept':
      allowed([])
      return { action: { action: 'accept' }, expectedRevision }
    case 'dispute':
    case 'archive':
      allowed(['note'])
      return { action: { action: data.action, ...(note !== undefined ? { note } : {}) }, expectedRevision }
    case 'edit': {
      allowed(['statement', 'scope', 'rulesOut', 'note'])
      const statement = text(data.statement, 'statement')
      const scope = text(data.scope, 'scope')
      const rulesOut = text(data.rulesOut, 'rulesOut')
      if (statement === undefined && scope === undefined && rulesOut === undefined) throw invalid('edit 至少修改一个字段')
      return {
        action: { action: 'edit', ...(statement !== undefined ? { statement } : {}), ...(scope !== undefined ? { scope } : {}),
          ...(rulesOut !== undefined ? { rulesOut } : {}), ...(note !== undefined ? { note } : {}) },
        expectedRevision,
      }
    }
    default:
      throw invalid('action 必须是 accept、dispute、archive 或 edit')
  }
}

export async function handleKnowledge(ctx: Context, ws: WerdenWorkspaceService, route: string, method: string, q: URLSearchParams,
  readBody: () => Promise<Body>, signal: AbortSignal): Promise<unknown> {
  const svc = knowledgeService(ctx)
  if (route === 'knowledge/summary') {
    if (method !== 'GET') throw new KnowledgeRouteError(405, 'METHOD_NOT_ALLOWED', '不支持此操作')
    const topicId = topicParam(ws, q.get('topicId'))
    return { summary: svc ? svc.summary(topicId) : disabledSummary(topicId) }
  }
  if (!svc) throw unavailable()
  if (route === 'knowledge/insights' && method === 'GET') {
    const kind = q.get('kind')
    const status = q.get('status')
    const rawLimit = q.get('limit')
    if (kind !== null && !DOMAIN_INSIGHT_KINDS.includes(kind as DomainInsightKind)) throw invalid('kind 无效')
    if (status !== null && !DOMAIN_INSIGHT_STATUSES.includes(status as DomainInsightStatus)) throw invalid('status 无效')
    const limit = rawLimit === null ? 100 : /^\d{1,3}$/.test(rawLimit) ? Number(rawLimit) : NaN
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) throw invalid('limit 需要 1–500')
    const topicId = topicParam(ws, q.get('topicId'))
    if (q.has('q')) {
      const query = q.get('q')!.trim()
      if (!query || query.length > 600) throw invalid('q 需要 1–600 字的文本')
      const filters = { ...(topicId ? { topicId } : {}), ...(kind ? { kind: kind as DomainInsightKind } : {}),
        ...(status ? { status: status as DomainInsightStatus } : {}) }
      const pool = svc.listInsights({ ...filters, limit: 100 }).filter(insight => insight.status !== 'archived')
      const allowed = new Map(pool.map(insight => [insight.insightId, insight]))
      const operation = ctx.get('werdenRetriever')?.searchInsights?.(query, [...allowed.keys()], signal)
      const result = await operation?.catch(error => {
        signal.throwIfAborted()
        if (error instanceof Error && error.name === 'AbortError') throw error
        return undefined // Optional retrieval failure must keep local keyword search usable.
      })
      signal.throwIfAborted()
      if (result && !result.degraded) {
        const resolved = result.hits.flatMap(hit => {
          const prior = allowed.get(hit.insightId)
          const insight = prior && svc.inspectInsight(hit.insightId)?.insight
          return insight && insight.status !== 'archived' && insight.revision === prior.revision && insight.status === hit.status ? [{hit, insight}] : []
        }).slice(0, limit)
        return { ...result, hits: resolved.map(item => item.hit), insights: resolved.map(item => item.insight) }
      }
      const insights = status === 'archived' ? [] : ws.knowledge.searchInsights(query, { ...filters, limit })
      return { insights, tier: 'R0', mode: 'keyword', degraded: true, reason: 'DigUp 洞察检索不可用，已回退关键词检索', hits: [] }
    }
    return {
      insights: svc.listInsights({ ...(topicId ? { topicId } : {}), ...(kind ? { kind: kind as DomainInsightKind } : {}),
        ...(status ? { status: status as DomainInsightStatus } : {}), limit }),
      ...(topicId ? { threads: svc.listThreads(topicId) } : {}),
    }
  }
  const one = /^knowledge\/insights\/([^/]{1,128})(\/review)?$/.exec(route)
  if (one && !one[2] && method === 'GET') {
    const detail = svc.inspectInsight(decodeURIComponent(one[1]!))
    if (!detail) throw new KnowledgeRouteError(404, 'KNOWLEDGE_INSIGHT_NOT_FOUND', '洞察不存在')
    return detail
  }
  if (one?.[2] && method === 'POST') {
    const data = await readBody()
    signal.throwIfAborted()
    const { action, expectedRevision } = parseReviewAction(data)
    return { insight: svc.review(decodeURIComponent(one[1]!), action, expectedRevision) }
  }
  if (route === 'knowledge/distill' && method === 'POST') {
    const data = await readBody()
    signal.throwIfAborted()
    if (Object.keys(data).some(key => key !== 'topicId' && key !== 'force')) throw invalid()
    if (typeof data.topicId !== 'string' || !data.topicId.trim()) throw invalid('topicId 必填')
    if (data.force !== undefined && typeof data.force !== 'boolean') throw invalid('force 需要布尔值')
    const topicId = topicParam(ws, data.topicId.trim())!
    return svc.distill(topicId, { force: data.force === true })
  }
  throw new KnowledgeRouteError(405, 'METHOD_NOT_ALLOWED', '不支持此操作')
}

// ── session context options ───────────────────────────────

export function sessionContextOptions(ws: WerdenWorkspaceService, sessionId: string): BridgeSessionContextOptions {
  const { domainKnowledge } = ws.getSessionContextOptions(sessionId)
  return { domainKnowledge, effective: { domainKnowledge: resolveSessionDomainKnowledge(domainKnowledge, ws.preferences?.getPreferences().domainKnowledgeDefaultInChat) } }
}

export function parseContextOptions(data: Body): { domainKnowledge: boolean | null } {
  if (Object.keys(data).length !== 1 || !Object.hasOwn(data, 'domainKnowledge')) throw invalid('只能设置 domainKnowledge')
  const value = data.domainKnowledge
  if (value !== null && typeof value !== 'boolean') throw invalid('domainKnowledge 需要布尔值或 null（跟随全局默认）')
  return { domainKnowledge: value }
}

// ── engine settings: knowledge switches and weak/strong models ──────────

export const knowledgePreferenceKeys = ['domainKnowledgeAutoExtract', 'domainKnowledgeDefaultInChat', 'knowledgeWeakModel', 'knowledgeStrongModel'] as const

/**
 * Validates a knowledge model pick against the live host catalog (H52) so a stale or mistyped model is refused
 * at save time instead of degrading every background call later. `null` means "follow the host default".
 */
export async function validateKnowledgeModel(value: unknown, catalog: (() => Promise<HostModelCatalog>) | undefined): Promise<KnowledgeModelSelection | null> {
  const selection = normalizeKnowledgeModelSelection(value)
  if (selection === undefined) throw invalid('模型选择需要 { provider, model, reasoningEffort? } 或 null')
  if (selection === null) return null
  if (!catalog) throw new KnowledgeRouteError(503, 'MODEL_CATALOG_UNAVAILABLE', '宿主未提供模型目录，暂不能指定模型')
  const current = await catalog()
  const group = current.groups.find(item => item.id === selection.provider && current.routableProviders.includes(item.id))
  const model = group?.models.find(item => item.id === selection.model)
  if (!group || !model) throw new KnowledgeRouteError(422, 'MODEL_UNAVAILABLE', '模型目录中不存在所选提供方或模型')
  if (selection.reasoningEffort && !model.reasoning?.efforts.some(effort => effort.id === selection.reasoningEffort)) {
    throw new KnowledgeRouteError(400, 'INVALID_REASONING_EFFORT', '所选模型不支持该推理等级')
  }
  return selection
}
