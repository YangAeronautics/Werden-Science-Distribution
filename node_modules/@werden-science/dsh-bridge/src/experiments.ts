import type {
  ExpRunKind,
  ExperimentCompareInput,
  ExperimentCompareMetricInput,
  ExperimentEntryRecord,
  ExperimentMetricDirection,
  ExperimentMetricValue,
  ExperimentV2CompareQuery,
  ExperimentV2OursInput,
  ExperimentV2OursMetricInput,
  MaterialRetriever,
  ProvenanceStatus,
} from '@werden-science/dsh-contracts'
import { WorkspaceError, type UpsertExperimentInput, type WerdenWorkspaceService } from '@werden-science/dsh-workspace'
import { ensurePaperSentences, resolveLatestParseForPaper } from './text-library.ts'

export class ExperimentRouteError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message)
  }
}

export interface ExperimentExtractorProvider {
  extractFromPaper(
    paperId: string,
    parseId: string,
    signal: AbortSignal,
  ): Promise<readonly ExperimentEntryRecord[]>
}

const VALID_RUN_KINDS: ReadonlySet<ExpRunKind> = new Set(['main', 'ablation', 'efficiency', 'other'])

function parseV2OursInput(raw: unknown): ExperimentV2OursInput {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ExperimentRouteError(400, 'EXPERIMENT_INVALID', 'ours 必须为对象')
  }
  const obj = raw as Record<string, unknown>
  if (
    typeof obj.methodName !== 'string' || !obj.methodName.trim() ||
    typeof obj.dataset !== 'string' || !obj.dataset.trim() ||
    typeof obj.split !== 'string' ||
    typeof obj.modality !== 'string' ||
    !Array.isArray(obj.metrics) || obj.metrics.length === 0
  ) {
    throw new ExperimentRouteError(400, 'EXPERIMENT_INVALID', 'ours 需包含非空 methodName、dataset、split、modality 与非空 metrics 数组')
  }
  const metrics: ExperimentV2OursMetricInput[] = obj.metrics.map(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new ExperimentRouteError(400, 'EXPERIMENT_INVALID', 'ours.metrics 元素必须为对象')
    }
    const m = item as Record<string, unknown>
    const key = typeof m.metricKey === 'string' ? m.metricKey : typeof m.metricName === 'string' ? m.metricName : ''
    if (!key.trim() || typeof m.value !== 'number' || !Number.isFinite(m.value)) {
      throw new ExperimentRouteError(400, 'EXPERIMENT_INVALID', 'ours.metrics 需包含有效 metricKey 与有限数值 value')
    }
    const direction =
      m.direction === 'higher_better' || m.direction === 'lower_better' || m.direction === 'neutral'
        ? m.direction
        : undefined
    return {
      metricKey: key.trim(),
      value: m.value,
      ...(typeof m.unit === 'string' ? { unit: m.unit } : {}),
      ...(direction ? { direction } : {}),
    }
  })
  return {
    methodName: obj.methodName.trim(),
    dataset: obj.dataset.trim(),
    split: obj.split.trim(),
    modality: obj.modality.trim(),
    ...(typeof obj.hardware === 'string' ? { hardware: obj.hardware.trim() } : {}),
    ...(typeof obj.resolution === 'string' ? { resolution: obj.resolution.trim() } : {}),
    metrics,
  }
}

function parseV2CompareQueryFromParams(q: URLSearchParams): ExperimentV2CompareQuery {
  const rawRunKind = q.get('runKind')?.trim() ?? ''
  if (rawRunKind && !VALID_RUN_KINDS.has(rawRunKind as ExpRunKind)) {
    throw new ExperimentRouteError(400, 'EXPERIMENT_INVALID', `无效的 runKind：${rawRunKind}`)
  }
  const rawMetrics = q.get('metricKeys')?.trim() || q.get('metrics')?.trim() || ''
  const metricKeys = rawMetrics ? rawMetrics.split(',').map(s => s.trim()).filter(Boolean) : undefined
  const limit = q.has('limit') && Number.isFinite(Number(q.get('limit'))) ? Number(q.get('limit')) : undefined
  const taskDomain = q.get('taskDomain')?.trim() || q.get('task')?.trim() || undefined
  return {
    ...(taskDomain ? { taskDomain } : {}),
    ...(q.get('dataset')?.trim() ? { dataset: q.get('dataset')!.trim() } : {}),
    ...(q.get('split')?.trim() ? { split: q.get('split')!.trim() } : {}),
    ...(q.get('modality')?.trim() ? { modality: q.get('modality')!.trim() } : {}),
    ...(q.get('hardware')?.trim() ? { hardware: q.get('hardware')!.trim() } : {}),
    ...(rawRunKind ? { runKind: rawRunKind as ExpRunKind } : {}),
    ...(metricKeys?.length ? { metricKeys } : {}),
    ...(q.get('paperId')?.trim() ? { paperId: q.get('paperId')!.trim() } : {}),
    ...(limit !== undefined ? { limit } : {}),
  }
}

function parseV2CompareQueryFromBody(data: Record<string, unknown>): ExperimentV2CompareQuery {
  const rawRunKind = typeof data.runKind === 'string' ? data.runKind.trim() : ''
  if (rawRunKind && !VALID_RUN_KINDS.has(rawRunKind as ExpRunKind)) {
    throw new ExperimentRouteError(400, 'EXPERIMENT_INVALID', `无效的 runKind：${rawRunKind}`)
  }
  const rawMetricKeys = data.metricKeys ?? data.metrics
  let metricKeys: string[] | undefined
  if (Array.isArray(rawMetricKeys)) {
    metricKeys = rawMetricKeys.filter((k): k is string => typeof k === 'string' && k.trim().length > 0).map(k => k.trim())
  } else if (typeof rawMetricKeys === 'string' && rawMetricKeys.trim()) {
    metricKeys = rawMetricKeys.split(',').map(s => s.trim()).filter(Boolean)
  }
  const taskDomain =
    typeof data.taskDomain === 'string' && data.taskDomain.trim()
      ? data.taskDomain.trim()
      : typeof data.task === 'string' && data.task.trim()
        ? data.task.trim()
        : undefined
  const cond = data.conditions && typeof data.conditions === 'object' && !Array.isArray(data.conditions)
    ? (data.conditions as Record<string, unknown>)
    : undefined
  const pickStr = (primary: unknown, fallback?: unknown): string | undefined =>
    typeof primary === 'string' && primary.trim()
      ? primary.trim()
      : typeof fallback === 'string' && fallback.trim()
        ? fallback.trim()
        : undefined
  const split = pickStr(data.split, cond?.split)
  const modality = pickStr(data.modality, cond?.modality)
  const hardware = pickStr(data.hardware, cond?.hardware)
  const dataset = pickStr(data.dataset)
  const paperId = pickStr(data.paperId)
  const limit = typeof data.limit === 'number' && Number.isFinite(data.limit) ? data.limit : undefined
  const ours = data.ours !== undefined ? parseV2OursInput(data.ours) : undefined
  return {
    ...(taskDomain ? { taskDomain } : {}),
    ...(dataset ? { dataset } : {}),
    ...(split ? { split } : {}),
    ...(modality ? { modality } : {}),
    ...(hardware ? { hardware } : {}),
    ...(rawRunKind ? { runKind: rawRunKind as ExpRunKind } : {}),
    ...(metricKeys?.length ? { metricKeys } : {}),
    ...(paperId ? { paperId } : {}),
    ...(ours ? { ours } : {}),
    ...(limit !== undefined ? { limit } : {}),
  }
}

export function parseMetricsArray(raw: unknown): ExperimentMetricValue[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new ExperimentRouteError(400, 'EXPERIMENT_INVALID', '实验记录至少需要 1 项结构化指标')
  }
  return raw.map(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new ExperimentRouteError(400, 'EXPERIMENT_INVALID', '指标项必须为对象')
    }
    const m = item as Record<string, unknown>
    if (typeof m.metricName !== 'string' || typeof m.value !== 'number' || typeof m.direction !== 'string') {
      throw new ExperimentRouteError(400, 'EXPERIMENT_INVALID', '指标项需包含 metricName、value 与 direction')
    }
    return {
      metricName: m.metricName,
      value: m.value,
      ...(typeof m.unit === 'string' ? { unit: m.unit } : {}),
      direction: m.direction as ExperimentMetricDirection,
      ...(typeof m.baselineName === 'string' ? { baselineName: m.baselineName } : {}),
      ...(typeof m.baselineValue === 'number' ? { baselineValue: m.baselineValue } : {}),
    }
  })
}

export function buildUpsertInput(data: Record<string, unknown>, existing?: ExperimentEntryRecord): UpsertExperimentInput {
  const methodName = data.methodName !== undefined ? data.methodName : existing?.methodName
  const dataset = data.dataset !== undefined ? data.dataset : existing?.dataset
  const publishedYm = data.publishedYm !== undefined ? data.publishedYm : existing?.publishedYm
  const sentenceQuote = data.sentenceQuote !== undefined ? data.sentenceQuote : existing?.sentenceQuote
  if (typeof methodName !== 'string' || typeof dataset !== 'string' || typeof publishedYm !== 'string' || typeof sentenceQuote !== 'string') {
    throw new ExperimentRouteError(400, 'EXPERIMENT_INVALID', 'methodName、dataset、publishedYm 与 sentenceQuote 须为字符串')
  }
  let provenanceStatus: ProvenanceStatus
  if (data.provenanceStatus !== undefined) {
    if (data.provenanceStatus !== 'live' && data.provenanceStatus !== 'unanchored' && data.provenanceStatus !== 'stale') {
      throw new ExperimentRouteError(400, 'EXPERIMENT_INVALID', `无效的 provenanceStatus：${String(data.provenanceStatus)}`)
    }
    provenanceStatus = data.provenanceStatus
  } else if (existing) {
    provenanceStatus = existing.provenanceStatus
  } else if (typeof data.paperId === 'string' && typeof data.parseId === 'string' && typeof data.sentenceId === 'string') {
    provenanceStatus = 'live'
  } else {
    provenanceStatus = 'unanchored'
  }
  const metrics = data.metrics !== undefined ? parseMetricsArray(data.metrics) : existing?.metrics ?? parseMetricsArray(undefined)
  const tags =
    data.tags !== undefined
      ? Array.isArray(data.tags)
        ? data.tags.filter((t): t is string => typeof t === 'string')
        : (() => { throw new ExperimentRouteError(400, 'EXPERIMENT_INVALID', 'tags 必须为字符串数组') })()
      : existing?.tags
  const optStr = (val: unknown, fallback?: string) => (typeof val === 'string' ? val : val === undefined ? fallback : undefined)
  return {
    ...(existing?.entryId ? { entryId: existing.entryId } : typeof data.entryId === 'string' ? { entryId: data.entryId } : {}),
    ...(optStr(data.paperId, existing?.paperId) !== undefined ? { paperId: optStr(data.paperId, existing?.paperId) } : {}),
    ...(optStr(data.paperTitle, existing?.paperTitle) !== undefined ? { paperTitle: optStr(data.paperTitle, existing?.paperTitle) } : {}),
    ...(optStr(data.parseId, existing?.parseId) !== undefined ? { parseId: optStr(data.parseId, existing?.parseId) } : {}),
    ...(optStr(data.sentenceId, existing?.sentenceId) !== undefined ? { sentenceId: optStr(data.sentenceId, existing?.sentenceId) } : {}),
    sentenceQuote,
    page: typeof data.page === 'number' || data.page === null ? data.page : existing?.page ?? null,
    ...(optStr(data.documentChecksum, existing?.documentChecksum) !== undefined
      ? { documentChecksum: optStr(data.documentChecksum, existing?.documentChecksum) }
      : {}),
    provenanceStatus,
    ...(optStr(data.sourceCitation, existing?.sourceCitation) !== undefined
      ? { sourceCitation: optStr(data.sourceCitation, existing?.sourceCitation) }
      : {}),
    ...(optStr(data.sourceUrl, existing?.sourceUrl) !== undefined ? { sourceUrl: optStr(data.sourceUrl, existing?.sourceUrl) } : {}),
    ...(optStr(data.unanchoredReason, existing?.unanchoredReason) !== undefined
      ? { unanchoredReason: optStr(data.unanchoredReason, existing?.unanchoredReason) }
      : {}),
    publishedYm,
    ...(optStr(data.taskDomain, existing?.taskDomain) !== undefined ? { taskDomain: optStr(data.taskDomain, existing?.taskDomain) } : {}),
    methodName,
    dataset,
    ...(optStr(data.setting, existing?.setting) !== undefined ? { setting: optStr(data.setting, existing?.setting) } : {}),
    metrics,
    ...(tags !== undefined ? { tags } : {}),
    ...(optStr(data.conclusionZh, existing?.conclusionZh) !== undefined
      ? { conclusionZh: optStr(data.conclusionZh, existing?.conclusionZh) }
      : {}),
  }
}

export async function handleExperiments(
  ws: WerdenWorkspaceService,
  route: string,
  method: string,
  q: URLSearchParams,
  readBody: () => Promise<Record<string, unknown>>,
  readOptionalBody: () => Promise<Record<string, unknown>>,
  signal: AbortSignal,
  extractorProvider?: ExperimentExtractorProvider,
  retriever?: MaterialRetriever,
): Promise<unknown> {
  if (!ws.experimentLibrary || !ws.paperCatalog) {
    throw new ExperimentRouteError(503, 'EXPERIMENT_LIBRARY_UNAVAILABLE', '实验库存储未就绪')
  }

  if (route === 'experiments') {
    if (method === 'GET') {
      const ymFrom = q.get('ymFrom')?.trim() ?? ''
      if (ymFrom && !/^\d{4}(?:-(?:0[1-9]|1[0-2]))?$/.test(ymFrom)) {
        throw new ExperimentRouteError(400, 'EXPERIMENT_INVALID', `ymFrom 格式无效：${ymFrom}`)
      }
      const rawProv = q.get('provenanceStatus')?.trim()
      const provenanceStatus: ProvenanceStatus | 'all' | undefined =
        rawProv === 'all' || rawProv === 'live' || rawProv === 'stale' || rawProv === 'unanchored'
          ? rawProv
          : undefined
      const limit = q.has('limit') && Number.isFinite(Number(q.get('limit'))) ? Number(q.get('limit')) : 100
      const cap = Math.max(1, Math.min(300, Math.trunc(limit)))
      const topicId = q.get('topicId')?.trim() || undefined
      const taskDomain = q.get('taskDomain')?.trim() || undefined
      const query = q.get('q')?.trim() || undefined
      const filters = {
        ...(topicId ? { topicId } : {}),
        ...(taskDomain ? { taskDomain } : {}),
        ...(q.get('dataset')?.trim() ? { dataset: q.get('dataset')!.trim() } : {}),
        ...(q.get('metricName')?.trim() ? { metricName: q.get('metricName')!.trim() } : {}),
        ...(q.get('tag')?.trim() ? { tag: q.get('tag')!.trim() } : {}),
        ...(q.get('publishedYm')?.trim() ? { publishedYm: q.get('publishedYm')!.trim() } : {}),
        ...(q.get('paperId')?.trim() ? { paperId: q.get('paperId')!.trim() } : {}),
        ...(provenanceStatus ? { provenanceStatus } : {}),
      }
      if (!query) {
        let entries = ws.experimentLibrary.list({
          ...filters,
          limit: ymFrom ? 300 : cap,
        })
        if (ymFrom) {
          entries = entries.filter(e => e.publishedYm >= ymFrom).slice(0, cap)
        }
        const landscape = ws.experimentLibrary.landscape({
          ...(topicId ? { topicId } : {}),
          ...(taskDomain ? { taskDomain } : {}),
        })
        return { entries, landscape }
      }
      if (query.length > 2000) {
        throw new ExperimentRouteError(400, 'EXPERIMENT_INVALID', '检索词最多 2000 字')
      }
      signal.throwIfAborted()
      const landscape = ws.experimentLibrary.landscape({
        ...(topicId ? { topicId } : {}),
        ...(taskDomain ? { taskDomain } : {}),
        query,
      })
      let pool = ws.experimentLibrary.listForRetrieval(filters)
      if (ymFrom) {
        pool = pool.filter(e => e.publishedYm >= ymFrom)
      }
      const rows = new Map(pool.map(entry => [entry.entryId, entry]))
      const words = [...new Set(query.normalize('NFKC').toLowerCase().split(/\s+/u).filter(Boolean))]
      const candidates = pool.map(entry => {
        const hay = [
          entry.methodName,
          entry.dataset,
          entry.taskDomain,
          entry.setting,
          entry.paperTitle,
          entry.sentenceQuote,
          entry.conclusionZh,
          ...entry.tags,
          ...entry.metrics.map(m => m.metricName),
        ]
          .join(' ')
          .normalize('NFKC')
          .toLowerCase()
        return { id: entry.entryId, coverage: words.length ? words.filter(word => hay.includes(word)).length / words.length : 0 }
      })
      const keywordOrdered = candidates
        .filter(c => c.coverage > 0)
        .sort((a, b) => b.coverage - a.coverage || a.id.localeCompare(b.id))
      let reason = 'DigUp 未启用，使用本地关键词检索'
      if (retriever) {
        try {
          const result = await retriever.search(query, candidates, signal)
          signal.throwIfAborted()
          const hitIds = new Set<string>()
          const fused: ExperimentEntryRecord[] = []
          for (const hit of result.hits) {
            if (hitIds.has(hit.id)) continue
            const entry = rows.get(hit.id)
            if (entry) {
              hitIds.add(hit.id)
              fused.push(entry)
            }
          }
          for (const c of keywordOrdered) {
            if (hitIds.has(c.id)) continue
            const entry = rows.get(c.id)
            if (entry) {
              hitIds.add(c.id)
              fused.push(entry)
            }
          }
          return {
            entries: fused.slice(0, cap),
            landscape,
            tier: result.tier,
            mode: result.mode,
            degraded: result.degraded,
            reason: result.reason,
          }
        } catch (error) {
          signal.throwIfAborted()
          if (error instanceof Error && error.name === 'AbortError') throw error
          reason = 'DigUp 不可用，使用本地关键词检索'
        }
      }
      const entries = keywordOrdered.slice(0, cap).map(c => rows.get(c.id)!)
      return { entries, landscape, tier: 'R0', mode: 'keyword', degraded: true, reason }
    }
    if (method === 'POST') {
      const data = await readBody()
      const input = buildUpsertInput(data)
      return ws.experimentLibrary.upsert(input)
    }
    throw new ExperimentRouteError(405, 'METHOD_NOT_ALLOWED', '不支持此实验库操作')
  }

  if (route === 'experiments/compare') {
    if (method !== 'POST') throw new ExperimentRouteError(405, 'METHOD_NOT_ALLOWED', '不支持此对比操作')
    const data = await readBody()
    if (typeof data.myMethodName !== 'string' || typeof data.dataset !== 'string' || !Array.isArray(data.myMetrics)) {
      throw new ExperimentRouteError(400, 'EXPERIMENT_INVALID', '对比分析需提供 myMethodName、dataset 与 myMetrics 数组')
    }
    const myMetrics: ExperimentCompareMetricInput[] = data.myMetrics.map(raw => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new ExperimentRouteError(400, 'EXPERIMENT_INVALID', 'myMetrics 元素必须为对象')
      }
      const m = raw as Record<string, unknown>
      if (typeof m.metricName !== 'string' || typeof m.value !== 'number') {
        throw new ExperimentRouteError(400, 'EXPERIMENT_INVALID', '对比指标需包含 metricName 与数值 value')
      }
      return {
        metricName: m.metricName,
        value: m.value,
        ...(typeof m.unit === 'string' ? { unit: m.unit } : {}),
        ...(m.direction === 'higher_better' || m.direction === 'lower_better' || m.direction === 'neutral'
          ? { direction: m.direction }
          : {}),
      }
    })
    const compareInput: ExperimentCompareInput = {
      myMethodName: data.myMethodName,
      dataset: data.dataset,
      ...(typeof data.setting === 'string' ? { setting: data.setting } : {}),
      ...(typeof data.taskDomain === 'string' ? { taskDomain: data.taskDomain } : {}),
      ...(typeof data.topicId === 'string' ? { topicId: data.topicId } : {}),
      myMetrics,
      ...(Array.isArray(data.baselineEntryIds)
        ? { baselineEntryIds: data.baselineEntryIds.filter((id): id is string => typeof id === 'string') }
        : {}),
      ...(typeof data.limit === 'number' && Number.isFinite(data.limit) ? { limit: data.limit } : {}),
    }
    return { rows: ws.experimentLibrary.compare(compareInput) }
  }

  if (route === 'experiments/v2/compare') {
    if (!ws.experimentV2) {
      throw new ExperimentRouteError(503, 'EXPERIMENT_V2_UNAVAILABLE', '实验库 V2 存储未就绪')
    }
    if (method !== 'GET' && method !== 'POST') {
      throw new ExperimentRouteError(405, 'METHOD_NOT_ALLOWED', '不支持此实验库 V2 对比操作')
    }
    const query =
      method === 'GET'
        ? parseV2CompareQueryFromParams(q)
        : parseV2CompareQueryFromBody(await readOptionalBody())
    try {
      const result = ws.experimentV2.compareCrossPaper(query)
      return {
        ...result,
        registry: ws.experimentV2.listMetricRegistry(),
      }
    } catch (err) {
      if (err instanceof WorkspaceError) {
        throw new ExperimentRouteError(400, err.code, err.message)
      }
      throw err
    }
  }

  if (route === 'experiments/v2/methods') {
    if (!ws.experimentV2) {
      throw new ExperimentRouteError(503, 'EXPERIMENT_V2_UNAVAILABLE', '实验库 V2 存储未就绪')
    }
    if (method !== 'GET') {
      throw new ExperimentRouteError(405, 'METHOD_NOT_ALLOWED', '不支持此方法配方查询')
    }
    const paperId = q.get('paperId')?.trim() || undefined
    const methods = ws.experimentV2.listMethodRecipes(paperId)
    return { methods, count: methods.length }
  }

  const v2MethodMatch = /^experiments\/v2\/methods\/([^/]+)$/.exec(route)
  if (v2MethodMatch) {
    if (!ws.experimentV2) {
      throw new ExperimentRouteError(503, 'EXPERIMENT_V2_UNAVAILABLE', '实验库 V2 存储未就绪')
    }
    if (method !== 'GET') {
      throw new ExperimentRouteError(405, 'METHOD_NOT_ALLOWED', '不支持此方法配方详情操作')
    }
    const methodId = decodeURIComponent(v2MethodMatch[1]!)
    const recipe = ws.experimentV2.getMethodRecipe(methodId)
    if (!recipe) {
      throw new ExperimentRouteError(404, 'EXPERIMENT_METHOD_NOT_FOUND', `未找到方法配方：${methodId}`)
    }
    return recipe
  }

  if (route === 'experiments/v2/migration-status') {
    if (!ws.experimentV2) {
      throw new ExperimentRouteError(503, 'EXPERIMENT_V2_UNAVAILABLE', '实验库 V2 存储未就绪')
    }
    if (method !== 'GET') {
      throw new ExperimentRouteError(405, 'METHOD_NOT_ALLOWED', '不支持此迁移状态查询')
    }
    return ws.experimentV2.getLegacyMigrationSummary()
  }

  const extractMatch = /^experiments\/extract\/([^/]+)$/.exec(route)
  if (extractMatch) {
    if (method !== 'POST') throw new ExperimentRouteError(405, 'METHOD_NOT_ALLOWED', '不支持此抽取操作')
    const paperId = decodeURIComponent(extractMatch[1]!)
    const paper = ws.paperCatalog.get(paperId)
    if (!paper) throw new ExperimentRouteError(404, 'PAPER_NOT_FOUND', `未找到论文：${paperId}`)
    const data = await readOptionalBody()
    const requestedParseId = typeof data.parseId === 'string' && data.parseId.trim() ? data.parseId.trim() : undefined
    const parseId = requestedParseId ?? resolveLatestParseForPaper(ws, paperId)
    if (!parseId) {
      throw new ExperimentRouteError(409, 'PAPER_NEEDS_PARSE', '论文尚未完成解析，无法抽取实验指标')
    }
    const ensured = ensurePaperSentences(ws, paperId, parseId)
    if (!ensured) {
      throw new ExperimentRouteError(404, 'TEXT_PARSE_NOT_FOUND', `未找到解析记录：${parseId}`)
    }
    if (!extractorProvider) {
      throw new ExperimentRouteError(
        503,
        'EXPERIMENT_EXTRACTOR_UNAVAILABLE',
        '实验抽取提供方未就绪（Bridge 不再执行本地重复正则抽取，请启用文献插件抽取管线）',
      )
    }
    const entries = await extractorProvider.extractFromPaper(paperId, parseId, signal)
    return { paperId, parseId, entries, extractedCount: entries.length, degraded: false, reason: '' }
  }

  const itemMatch = /^experiments\/([^/]+)$/.exec(route)
  if (itemMatch) {
    const id = decodeURIComponent(itemMatch[1]!)
    if (method === 'GET') {
      const found = ws.experimentLibrary.get(id)
      if (!found) throw new ExperimentRouteError(404, 'EXPERIMENT_NOT_FOUND', `未找到实验条目：${id}`)
      return found
    }
    if (method === 'PATCH') {
      const existing = ws.experimentLibrary.get(id)
      if (!existing) throw new ExperimentRouteError(404, 'EXPERIMENT_NOT_FOUND', `未找到实验条目：${id}`)
      const data = await readBody()
      const keys = Object.keys(data)
      if (keys.length === 1 && keys[0] === 'tags') {
        if (!Array.isArray(data.tags)) {
          throw new ExperimentRouteError(400, 'EXPERIMENT_INVALID', 'tags 必须为字符串数组')
        }
        return ws.experimentLibrary.updateTags(
          id,
          data.tags.filter((t): t is string => typeof t === 'string'),
        )
      }
      if (existing.provenanceStatus === 'stale' && data.provenanceStatus === undefined) {
        throw new ExperimentRouteError(409, 'EXPERIMENT_STALE', '实验条目处于 stale 状态，请先重新解析重锚或仅更新标签')
      }
      const merged = buildUpsertInput(data, existing)
      return ws.experimentLibrary.upsert(merged)
    }
    throw new ExperimentRouteError(405, 'METHOD_NOT_ALLOWED', '不支持此实验条目操作')
  }

  throw new ExperimentRouteError(404, 'NOT_FOUND', '未找到实验库路由')
}
