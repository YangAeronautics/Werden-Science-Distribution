import { hasStoredPdf } from './material-paths.ts'
import { lstat, readFile, realpath } from 'node:fs/promises'
import type { ServerResponse } from 'node:http'
import { extname, join, relative } from 'node:path'
import {
  FIGURE_PURPOSE_GROUPS,
  baiduBaikeItemUrl,
  isFigureAnalysisState,
  isFigurePurposeL1,
  isFigurePurposeStatus,
  isFigurePurposeTag,
  isFigureTaxonomy,
  isMigrationStatus,
  isPaperCategory,
  isPublicationKind,
  type AutoOrganizeStatus,
  type FigureMaterialPatch,
  type FigurePurposeL1,
  type FigurePurposeTag,
  type LegacyUpgradeHandler,
  type LegacyUpgradeTriggerResult,
  type LibraryAutoOrganizerProvider,
  type MaterialEnrichmentProvider,
  type MaterialListQuery,
  type MaterialQaAnswer,
  type MaterialQaHistoryTurn,
  type MaterialTermExplanation,
  type MaterialViewMode,
  type PaperCategory,
  type PublicationKind,
} from '@werden-science/dsh-contracts'
import type { AdoptAnalysisCandidateInput, WerdenWorkspaceService } from '@werden-science/dsh-workspace'

export interface MaterialV3QaAnswer extends MaterialQaAnswer {
  readonly activeModel?: string | undefined
  readonly fallbackUsed?: boolean | undefined
  readonly speculative?: boolean | undefined
}

export interface MaterialV3TermExplanation extends MaterialTermExplanation {
  readonly degraded?: boolean | undefined
  readonly reason?: string | undefined
  readonly activeModel?: string | undefined
  readonly fallbackUsed?: boolean | undefined
}

export type { LegacyUpgradeHandler, LegacyUpgradeTriggerResult }

export interface MaterialV3EnrichmentProvider extends MaterialEnrichmentProvider {}

export class MaterialRouteError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message)
  }
}

const MAX_IMAGE_BYTES = 16 * 1024 * 1024
const IMAGE_MIME: Readonly<Record<string, string>> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
}

function inferTitleCategory(title: string): PaperCategory {
  if (/\b(survey|review|overview|taxonomy)\b|综述|进展/i.test(title)) return 'survey'
  if (/\b(benchmark|dataset|leaderboard)\b|基准|数据集/i.test(title)) return 'benchmark'
  if (/\b(system|framework|platform|toolkit)\b/i.test(title) && !/\bnovel\b/i.test(title)) return 'system'
  return 'method'
}

export function deriveFallbackAutoOrganizeStatus(ws: WerdenWorkspaceService): AutoOrganizeStatus {
  let totalPdfPapers = 0
  let completedPapers = 0
  for (const p of ws.paperCatalog?.list?.(null, 500) ?? []) {
    const parsed = ws.evidence?.hasParseForPaper?.(p.paperId) ?? false
    const hasPdf = parsed || hasStoredPdf(ws, p.paperId)
    if (!hasPdf) continue
    totalPdfPapers += 1
    if (parsed) completedPapers += 1
  }
  return {
    enabled: false,
    running: false,
    stage: 'idle',
    totalPdfPapers,
    completedPapers,
    queuedPapers: 0,
    failedPapers: 0,
    currentPaperId: null,
    currentPaperTitle: null,
    lastError: null,
    updatedAt: Date.now(),
  }
}

export function projectSnapshotLibrary(
  ws: WerdenWorkspaceService,
  autoOrganizer?: LibraryAutoOrganizerProvider,
): Record<string, unknown> {
  if (!ws.materialGallery?.list || !ws.glossary?.list || !ws.paperCatalog?.list) return {}
  const materials = ws.materialGallery.list({ limit: 200 })
  const glossaryTerms = ws.glossary.list(200)
  const paperTypeByPaper = new Map<string, PaperCategory>()
  for (const m of materials) {
    if (!paperTypeByPaper.has(m.paperId)) paperTypeByPaper.set(m.paperId, m.paperType)
  }
  const papers = ws.paperCatalog.list(undefined, 200).map(p => {
    const parsed = ws.evidence?.hasParseForPaper?.(p.paperId) ?? false
    const hasPdf = parsed || hasStoredPdf(ws, p.paperId)
    const stage = parsed ? 'ready' : hasPdf ? 'needs-parse' : 'needs-fulltext'
    return {
      paperId: p.paperId,
      title: p.title,
      authors: p.authors,
      venue: p.venueAbbr ?? null,
      venueAbbr: p.venueAbbr ?? null,
      venueFull: p.venueFull ?? null,
      publicationKind: p.publicationKind ?? 'unknown',
      publishedYm: p.publishedYm ?? null,
      publishedPrecision: p.publishedPrecision ?? 'unknown',
      volumeYm: p.volumeYm ?? null,
      preprintYm: p.preprintYm ?? null,
      domains: p.domains ?? [],
      domainsLocked: Boolean(p.domainsLocked),
      migrationStatus: p.migrationStatus ?? 'legacy_pending',
      year: p.year,
      stage,
      // The detail pane can only offer PDF open/download when it knows a stored PDF exists.
      // Reuse the existing path check; do not add a new disk scan.
      hasPdf,
      topicIds: p.topicIds,
      paperType: paperTypeByPaper.get(p.paperId) ?? inferTitleCategory(p.title),
    }
  })
  const customPurposeTags = ws.materialGallery.listCustomPurposeTags?.() ?? []
  const experiments = ws.experimentLibrary?.list?.({ limit: 200 }) ?? []
  const experimentLandscape = ws.experimentLibrary?.landscape?.() ?? { totalEntries: 0, domains: [] }
  const textMaterials = ws.textLibrary?.recall?.({ limit: 200 }) ?? []
  const autoOrganize = autoOrganizer ? autoOrganizer.getStatus() : deriveFallbackAutoOrganizeStatus(ws)
  return {
    materials,
    glossaryTerms,
    customPurposeTags,
    papers,
    experiments,
    experimentLandscape,
    textMaterials,
    autoOrganize,
    retrieval: {
      mode: 'keyword',
      degraded: true,
      reason: '当前使用本地 SQLite FTS5 关键词检索（R0）',
    },
  }
}

export async function serveMaterialImage(
  ws: WerdenWorkspaceService,
  materialId: string,
  res: ServerResponse,
  signal: AbortSignal,
): Promise<void> {
  if (!ws.materialGallery?.get || typeof ws.pathFor !== 'function') {
    throw new MaterialRouteError(503, 'GALLERY_UNAVAILABLE', '图表存储未就绪')
  }
  if (!/^[\w.-]{1,128}$/.test(materialId)) {
    throw new MaterialRouteError(400, 'INVALID_MATERIAL_ID', '无效的图表素材标识')
  }
  const item = ws.materialGallery.get(materialId)
  if (!item || !item.imageName) {
    throw new MaterialRouteError(404, 'IMAGE_NOT_FOUND', '该图表素材无切图文件')
  }
  if (!/^[\w-]+\.(?:png|jpe?g|webp)$/i.test(item.imageName) || !/^[\w-]+$/.test(item.paperId) || !/^[\w-]+$/.test(item.parseId)) {
    throw new MaterialRouteError(400, 'INVALID_IMAGE_PATH', '切图文件名不合法')
  }
  const mime = IMAGE_MIME[extname(item.imageName).toLowerCase()]
  if (!mime) throw new MaterialRouteError(415, 'UNSUPPORTED_IMAGE_TYPE', '不支持的图片格式')

  let bytes: Buffer
  try {
    const root = await realpath(ws.dataRoot)
    let target = join(ws.pathFor('libraryDerived'), item.paperId, 'parse', item.parseId, 'figures', item.imageName)
    try { await lstat(target) } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      target = join(ws.pathFor('libraryPapers'), item.paperId, 'parse', item.parseId, 'images', item.imageName)
    }
    const rel = relative(root, target)
    if (!rel || rel.startsWith('..') || relative(target, await realpath(target)) !== '') {
      throw new MaterialRouteError(400, 'INVALID_IMAGE_PATH', '切图路径越界或包含符号链接')
    }
    const st = await lstat(target)
    if (!st.isFile()) throw new MaterialRouteError(404, 'IMAGE_NOT_FOUND', '切图文件不存在')
    if (st.size > MAX_IMAGE_BYTES) throw new MaterialRouteError(413, 'IMAGE_TOO_LARGE', '切图超过体积上限')
    bytes = await readFile(target, { signal })
  } catch (err) {
    signal.throwIfAborted()
    if (err instanceof MaterialRouteError) throw err
    throw new MaterialRouteError(404, 'IMAGE_NOT_FOUND', '切图文件无法读取')
  }

  if (!res.destroyed && !res.writableEnded) {
    res
      .writeHead(200, {
        'Content-Type': mime,
        'Content-Length': String(bytes.byteLength),
        'Cache-Control': 'private, max-age=3600',
        'X-Content-Type-Options': 'nosniff',
      })
      .end(bytes)
  }
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()
}

async function fetchBaiduSummary(term: string, fetchImpl: typeof fetch, signal: AbortSignal): Promise<string | null> {
  const timer = AbortSignal.timeout(3500)
  const combined = AbortSignal.any([signal, timer])
  try {
    const res = await fetchImpl(baiduBaikeItemUrl(term), {
      method: 'GET',
      signal: combined,
      headers: { Accept: 'text/html', 'User-Agent': 'Mozilla/5.0 WerdenScience/0.1' },
    })
    if (!res.ok) return null
    const html = await res.text()
    const meta =
      /<meta\s+name=["']description["']\s+content=["']([^"']+)["']/iu.exec(html)?.[1] ??
      /<meta\s+content=["']([^"']+)["']\s+name=["']description["']/iu.exec(html)?.[1]
    if (!meta) return null
    const cleaned = decodeHtmlEntities(meta).replace(/^百度百科是一部.*$/u, '').trim()
    return cleaned.length >= 8 ? cleaned.slice(0, 260) : null
  } catch (_baiduUnavailable) {
    signal.throwIfAborted()
    return null
  }
}

function rethrowMaterialServiceError(error: unknown): never {
  if (error instanceof Error && 'code' in error) {
    const code = String((error as { code?: unknown }).code ?? '')
    if (
      code === 'MATERIAL_LLM_UNAVAILABLE' ||
      code === 'ENRICHMENT_UNAVAILABLE' ||
      code === 'NO_MODEL_CONFIGURED'
    ) {
      throw new MaterialRouteError(503, code, error.message)
    }
    if (
      code === 'MATERIAL_NOT_FOUND' ||
      code === 'MATERIAL_CANDIDATE_NOT_FOUND' ||
      code === 'PAPER_NOT_FOUND'
    ) {
      throw new MaterialRouteError(404, code, error.message)
    }
    if (
      code === 'MATERIAL_PURPOSE_INVALID' ||
      code === 'MATERIAL_TAXONOMY_INVALID' ||
      code === 'MATERIAL_PAPER_TYPE_INVALID' ||
      code === 'MATERIAL_ANALYSIS_INVALID' ||
      code === 'MATERIAL_MIGRATION_INVALID' ||
      code === 'MATERIAL_DIALOGUE_INVALID'
    ) {
      throw new MaterialRouteError(400, code, error.message)
    }
  }
  throw error
}

function parseMultiParam(q: URLSearchParams, key: string): string[] {
  const values = [...q.getAll(key), ...q.getAll(`${key}[]`)]
  const out: string[] = []
  for (const raw of values) {
    for (const part of raw.split(',')) {
      const clean = part.trim()
      if (clean && !out.includes(clean)) out.push(clean)
    }
  }
  return out
}

function isLegacyPlaceholderExplanation(text: string): boolean {
  return text.startsWith('百度百科未收录精确摘要')
}

function parseQaHistory(raw: unknown): MaterialQaHistoryTurn[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const out: MaterialQaHistoryTurn[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const rec = item as { role?: unknown; content?: unknown }
    if ((rec.role === 'user' || rec.role === 'assistant') && typeof rec.content === 'string' && rec.content.trim()) {
      out.push({ role: rec.role, content: rec.content.trim() })
    }
  }
  return out.length > 0 ? out : undefined
}

export async function handleMaterialsAndGlossary(
  ws: WerdenWorkspaceService,
  route: string,
  method: string,
  q: URLSearchParams,
  readBody: () => Promise<Record<string, unknown>>,
  signal: AbortSignal,
  fetchImpl: typeof fetch = fetch,
  enrichmentProvider?: MaterialV3EnrichmentProvider,
  retriever?: import('@werden-science/dsh-contracts').MaterialRetriever,
  upgradeLegacy?: LegacyUpgradeHandler,
): Promise<unknown> {
  if (!ws.materialGallery || !ws.glossary) {
    throw new MaterialRouteError(503, 'GALLERY_UNAVAILABLE', '图表与词条存储未启用')
  }
  if (route === 'materials' && method === 'GET') {
    const viewRaw = q.get('viewMode')
    const viewMode: MaterialViewMode | undefined =
      viewRaw === 'overview' || viewRaw === 'benchmark' || viewRaw === 'custom' || viewRaw === 'compare'
        ? viewRaw
        : undefined
    const kindRaw = q.get('kind')
    const kind = kindRaw === 'all' || kindRaw === 'figure' || kindRaw === 'table' || kindRaw === 'method' ? kindRaw : undefined
    const pType = q.get('paperType')
    const fTax = q.get('figureTaxonomy')
    const ids = q.get('ids')?.split(',').map(s => s.trim()).filter(Boolean)
    const domains = parseMultiParam(q, 'domains')
    const venues = parseMultiParam(q, 'venues')
    const venueQuery = q.get('venueQuery')?.trim() || undefined
    const pubKindsRaw = parseMultiParam(q, 'publicationKinds')
    const publicationKinds: PublicationKind[] = []
    for (const raw of pubKindsRaw) {
      if (!isPublicationKind(raw)) {
        throw new MaterialRouteError(400, 'INVALID_QUERY', `无效的发表类型筛选：${raw}`)
      }
      publicationKinds.push(raw)
    }
    const publishedFromYm = (q.get('publishedFromYm') ?? q.get('publishedFrom'))?.trim() || undefined
    const publishedToYm = (q.get('publishedToYm') ?? q.get('publishedTo'))?.trim() || undefined
    const purposeL1Raw = q.get('purposeL1')?.trim()
    if (purposeL1Raw && purposeL1Raw !== 'all' && !isFigurePurposeL1(purposeL1Raw)) {
      throw new MaterialRouteError(400, 'INVALID_QUERY', `无效的研究用途一级分组：${purposeL1Raw}`)
    }
    const purposeL1: 'all' | FigurePurposeL1 | undefined =
      purposeL1Raw === 'all' ? 'all' : isFigurePurposeL1(purposeL1Raw) ? purposeL1Raw : undefined
    const purposeL2 = q.get('purposeL2')?.trim() || undefined
    const migrationRaw = q.get('migrationStatus')?.trim()
    if (migrationRaw && migrationRaw !== 'all' && !isMigrationStatus(migrationRaw)) {
      throw new MaterialRouteError(400, 'INVALID_QUERY', `无效的迁移状态筛选：${migrationRaw}`)
    }
    const queryObj: MaterialListQuery = {
      ...(viewMode ? { viewMode } : {}),
      ...(q.get('q') ? { query: q.get('q')! } : {}),
      ...(kind ? { kind } : {}),
      ...(pType === 'all' || isPaperCategory(pType) ? { paperType: pType } : {}),
      ...(fTax === 'all' || isFigureTaxonomy(fTax) ? { figureTaxonomy: fTax } : {}),
      ...(q.get('tag') ? { tag: q.get('tag')! } : {}),
      ...(q.get('topicId') ? { topicId: q.get('topicId')! } : {}),
      ...(q.has('starred') ? { starred: q.get('starred') === 'true' } : {}),
      ...(q.has('includeSurveys') ? { includeSurveys: q.get('includeSurveys') === 'true' } : {}),
      ...(domains.length > 0 ? { domains } : {}),
      ...(venues.length > 0 ? { venues } : {}),
      ...(venueQuery ? { venueQuery } : {}),
      ...(publicationKinds.length > 0 ? { publicationKinds } : {}),
      ...(publishedFromYm ? { publishedFromYm } : {}),
      ...(publishedToYm ? { publishedToYm } : {}),
      ...(q.has('includeUnknownMonth') ? { includeUnknownMonth: q.get('includeUnknownMonth') === 'true' } : {}),
      ...(q.has('includePreprints') ? { includePreprints: q.get('includePreprints') === 'true' } : {}),
      ...(purposeL1 ? { purposeL1 } : {}),
      ...(purposeL2 ? { purposeL2 } : {}),
      ...(migrationRaw === 'all' || isMigrationStatus(migrationRaw) ? { migrationStatus: migrationRaw } : {}),
      ...(ids?.length ? { ids } : {}),
      ...(q.has('limit') ? { limit: Number(q.get('limit')) } : {}),
    }
    const query = queryObj.query?.trim()
    if (!query) return { materials: ws.materialGallery.list(queryObj) }
    if (query.length > 2000) throw new MaterialRouteError(400, 'INVALID_QUERY', '检索词最多 2000 字')
    const {query: _needle, limit, ...filters} = queryObj
    signal.throwIfAborted()
    if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 1)) throw new MaterialRouteError(400, 'INVALID_QUERY', 'limit 必须为正整数')
    const cap = Math.min(limit ?? 200, 300)
    const pool = ws.materialGallery.listForRetrieval(filters)
    const rows = new Map(pool.map(m => [m.materialId, m]))
    const metadata = new Map(pool.map(m => [m.materialId, [m.title, m.captionZh, m.caption, m.summaryTitleZh, m.summaryTagZh,
      m.paperTitle, m.venueAbbr, m.venueFull, ...(m.effectiveDomains ?? []), m.purposePrimary?.l2,
      ...(m.purposeSecondary ?? []).map(p => p.l2), ...m.manualTags, ...(m.ocrBlocks ?? []).map(b => b.text),
      m.tableNotes?.notesOriginal, m.tableNotes?.notesZh,
      ...(m.qaInsights ?? []).flatMap(item => [item.questionSummary, item.distilledZh]),
    ].join(' ').normalize('NFKC').toLowerCase()]))
    const candidates = ws.evidence.searchCandidates(query, new Set(rows.keys()), metadata)
    let reason = 'DigUp 未启用，使用本地关键词检索'
    if (retriever) {
      try {
        const result = await retriever.search(query, candidates, signal)
        signal.throwIfAborted()
        const materials = [...new Set(result.hits.map(hit => hit.id))].flatMap(id => rows.get(id) ?? []).slice(0, cap)
        return { materials, tier: result.tier, mode: result.mode, degraded: result.degraded, reason: result.reason }
      } catch (error) {
        signal.throwIfAborted()
        if (error instanceof Error && error.name === 'AbortError') throw error
        reason = 'DigUp 不可用，使用本地关键词检索'
      }
    }
    const materials = candidates.filter(c => c.coverage > 0).sort((a, b) => b.coverage - a.coverage || a.id.localeCompare(b.id)).slice(0, cap).map(c => rows.get(c.id)!)
    return { materials, tier: 'R0', mode: 'keyword', degraded: true, reason }
  }

  // Custom L2 research purpose tag CRUD
  if (route === 'materials/purpose-tags') {
    if (method === 'GET') {
      const l1Raw = q.get('l1')?.trim()
      if (l1Raw && !isFigurePurposeL1(l1Raw)) {
        throw new MaterialRouteError(400, 'MATERIAL_PURPOSE_INVALID', `无效的研究用途一级分组：${l1Raw}`)
      }
      const l1 = isFigurePurposeL1(l1Raw) ? l1Raw : undefined
      return {
        groups: FIGURE_PURPOSE_GROUPS,
        customTags: ws.materialGallery.listCustomPurposeTags(l1),
      }
    }
    if (method === 'POST') {
      const data = await readBody()
      if (!isFigurePurposeL1(data.l1)) {
        throw new MaterialRouteError(400, 'MATERIAL_PURPOSE_INVALID', `无效的研究用途一级分组：${String(data.l1)}`)
      }
      const l2 = typeof data.l2 === 'string' ? data.l2.trim() : ''
      if (!l2 || l2.length > 40) {
        throw new MaterialRouteError(400, 'MATERIAL_PURPOSE_INVALID', '自定义二级研究用途长度需为 1–40 字符')
      }
      const tag = ws.materialGallery.addCustomPurposeTag(data.l1, l2)
      return { tag }
    }
    throw new MaterialRouteError(405, 'METHOD_NOT_ALLOWED', '不支持此用途标签操作')
  }
  const purposeDeleteMatch = /^materials\/purpose-tags\/([^/]+)$/.exec(route)
  if (purposeDeleteMatch) {
    if (method !== 'DELETE') throw new MaterialRouteError(405, 'METHOD_NOT_ALLOWED', '仅支持 DELETE 删除自定义用途标签')
    const tagId = decodeURIComponent(purposeDeleteMatch[1]!)
    const deleted = ws.materialGallery.removeCustomPurposeTag(tagId)
    if (!deleted) throw new MaterialRouteError(404, 'PURPOSE_TAG_NOT_FOUND', `未找到自定义用途标签：${tagId}`)
    return { deleted: true, tagId }
  }

  // Legacy upgrade status & trigger endpoints
  const listUpgradableLegacyPapers = () => {
    const legacyFigures = ws.materialGallery.listLegacyPending(500)
    const expSummary = ws.experimentV2?.getLegacyMigrationSummary?.() ?? {
      legacyEntryCount: 0,
      legacyPendingPaperIds: [],
      v2ReadyPaperIds: [],
    }
    const figPaperIds = new Set(legacyFigures.map(f => f.paperId))
    const expPaperIds = new Set(expSummary.legacyPendingPaperIds)
    const legacyPapers = ws.paperCatalog.listLegacyPending(500).filter(
      p =>
        figPaperIds.has(p.paperId) ||
        expPaperIds.has(p.paperId) ||
        Boolean(ws.materialIngest?.getSource?.(p.paperId)?.activeParseId) ||
        hasStoredPdf(ws, p.paperId),
    )
    return { legacyPapers, legacyFigures, expSummary }
  }
  if (route === 'materials/upgrade-status' && method === 'GET') {
    const { legacyPapers, legacyFigures, expSummary } = listUpgradableLegacyPapers()
    const pendingPaperIds = [
      ...new Set([
        ...legacyPapers.map(p => p.paperId),
        ...legacyFigures.map(f => f.paperId),
        ...expSummary.legacyPendingPaperIds,
      ]),
    ]
    return {
      legacyPaperCount: legacyPapers.length,
      legacyFigureCount: legacyFigures.length,
      legacyExperimentCount: expSummary.legacyEntryCount,
      pendingPaperIds,
      papers: legacyPapers.map(p => ({
        paperId: p.paperId,
        title: p.title,
        migrationStatus: p.migrationStatus ?? 'legacy_pending',
      })),
      figures: legacyFigures.map(f => ({
        materialId: f.materialId,
        paperId: f.paperId,
        migrationStatus: f.migrationStatus ?? 'legacy_pending',
      })),
    }
  }
  if (route === 'materials/upgrade-legacy' && method === 'POST') {
    const handler = upgradeLegacy ?? enrichmentProvider?.upgradeLegacyPapers
    if (!handler) {
      throw new MaterialRouteError(503, 'UPGRADE_PROVIDER_UNAVAILABLE', '后台存量论文批量升级服务未挂载')
    }
    let data: Record<string, unknown> = {}
    try {
      data = await readBody()
    } catch (err) {
      signal.throwIfAborted()
      if (err instanceof Error && err.name === 'AbortError') throw err
      const status = typeof (err as { status?: unknown })?.status === 'number' ? Number((err as { status: number }).status) : 0
      if (status !== 400 && status !== 415 && !(err instanceof SyntaxError)) throw err
      data = {}
    }
    const explicitIds = Array.isArray(data.paperIds)
      ? [...new Set(data.paperIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0).map(id => id.trim()))]
      : undefined
    const defaultTargets = () => {
      const { legacyPapers, legacyFigures, expSummary } = listUpgradableLegacyPapers()
      return [
        ...new Set([
          ...legacyPapers.map(p => p.paperId),
          ...legacyFigures.map(f => f.paperId),
          ...expSummary.legacyPendingPaperIds,
        ]),
      ]
    }
    const targetPaperIds =
      explicitIds && explicitIds.length > 0
        ? explicitIds
        : defaultTargets()
    if (targetPaperIds.length === 0) {
      return { queuedCount: 0, paperIds: [], preserveManualLocks: true }
    }
    const result = await handler({ paperIds: targetPaperIds, preserveManualLocks: true }, signal).catch(rethrowMaterialServiceError)
    return { ...result, preserveManualLocks: true }
  }

  // Same-paper cross-figure continuous dialogue endpoints
  const paperDialogueMatch = /^materials\/papers\/([^/]+)\/dialogue$/.exec(route)
  if (paperDialogueMatch) {
    const paperId = decodeURIComponent(paperDialogueMatch[1]!)
    if (!ws.paperCatalog.get(paperId)) {
      throw new MaterialRouteError(404, 'PAPER_NOT_FOUND', `未找到论文：${paperId}`)
    }
    if (method === 'GET') {
      return ws.materialGallery.getPaperDialogue(paperId)
    }
    if (method === 'DELETE') {
      ws.materialGallery.clearPaperDialogue(paperId)
      return { cleared: true, paperId }
    }
    if (method === 'POST') {
      const data = await readBody()
      const question = typeof data.question === 'string' ? data.question.trim() : ''
      if (!question) throw new MaterialRouteError(400, 'INVALID_ARGS', '提问内容不能为空')
      const materialId = typeof data.materialId === 'string' && data.materialId.trim() ? data.materialId.trim() : undefined
      const figureLabel = typeof data.figureLabel === 'string' && data.figureLabel.trim() ? data.figureLabel.trim() : undefined
      if (materialId) {
        const mat = ws.materialGallery.get(materialId)
        if (!mat || mat.paperId !== paperId) {
          throw new MaterialRouteError(404, 'MATERIAL_NOT_FOUND', '指定的图表素材不属于当前论文')
        }
      }
      if (!enrichmentProvider) {
        throw new MaterialRouteError(503, 'NO_MODEL_CONFIGURED', '全局图表对话模型服务未挂载，请先配置可用模型后再提问。')
      }
      const existing = ws.materialGallery.getPaperDialogue(paperId)
      let res: MaterialV3QaAnswer
      if (enrichmentProvider.answerPaperDialogue) {
        res = await enrichmentProvider
          .answerPaperDialogue(paperId, question, signal, { materialId, figureLabel, history: existing.turns })
          .catch(rethrowMaterialServiceError)
      } else {
        const fallbackMatId = materialId ?? ws.materialGallery.list({ limit: 300 }).find(m => m.paperId === paperId)?.materialId
        if (!fallbackMatId) {
          throw new MaterialRouteError(404, 'MATERIAL_NOT_FOUND', '该论文暂无已解析图表')
        }
        const historyTurns: MaterialQaHistoryTurn[] = existing.turns.map(t => ({
          role: t.role,
          content: t.figureLabel ? `[${t.figureLabel}] ${t.content}` : t.content,
        }))
        const contextualQ = figureLabel ? `[当前图表: ${figureLabel}] ${question}` : question
        res = await enrichmentProvider
          .answerMaterialQuestion(fallbackMatId, contextualQ, signal, historyTurns)
          .catch(rethrowMaterialServiceError)
      }
      const persistableDegradedReasons = new Set(['TEXT_ONLY_QA', 'NON_VISION_MODEL_FALLBACK'])
      const isPersistableAnswer =
        Boolean(res.answer.trim()) && (!res.degraded || (typeof res.reason === 'string' && persistableDegradedReasons.has(res.reason)))
      if (!isPersistableAnswer) {
        return {
          dialogue: existing,
          answer: res.answer,
          degraded: true,
          reason: res.reason || 'NO_MODEL_CONFIGURED',
          ...(res.activeModel !== undefined ? { activeModel: res.activeModel } : {}),
          ...(res.fallbackUsed !== undefined ? { fallbackUsed: res.fallbackUsed } : {}),
        }
      }
      ws.materialGallery.appendPaperDialogueTurn(paperId, {
        role: 'user',
        content: question,
        ...(materialId ? { materialId } : {}),
        ...(figureLabel ? { figureLabel } : {}),
      })
      const dialogue = ws.materialGallery.appendPaperDialogueTurn(paperId, {
        role: 'assistant',
        content: res.answer,
        ...(materialId ? { materialId } : {}),
        ...(figureLabel ? { figureLabel } : {}),
        ...(res.activeModel ? { model: res.activeModel } : {}),
        ...(res.speculative ? { speculative: true } : {}),
      })
      return {
        dialogue,
        answer: res.answer,
        degraded: Boolean(res.degraded),
        reason: res.reason,
        ...(res.activeModel !== undefined ? { activeModel: res.activeModel } : {}),
        ...(res.fallbackUsed !== undefined ? { fallbackUsed: res.fallbackUsed } : {}),
        ...(res.speculative !== undefined ? { speculative: res.speculative } : {}),
      }
    }
    throw new MaterialRouteError(405, 'METHOD_NOT_ALLOWED', '不支持此论文对话操作')
  }

  if ((route === 'materials/glossary/define' || route === 'glossary/define' || route === 'glossary/resolve') && method === 'POST') {
    const isDefineEndpoint = route === 'materials/glossary/define' || route === 'glossary/define'
    const data = await readBody()
    const rawTerm = typeof data.term === 'string' ? data.term.trim() : ''
    if (!rawTerm || rawTerm.length > 80) throw new MaterialRouteError(400, 'INVALID_ARGS', '词条长度需为 1–80 字符')
    const forceRefresh = data.forceRefresh === true
    const compactKey = rawTerm.toLowerCase().replace(/[\s_-]+/g, '')
    const directCached = ws.glossary.get(rawTerm)
    const fuzzyCached =
      directCached ??
      (compactKey.length >= 2
        ? ws.glossary
            .list(200)
            .find(item =>
              [item.canonicalTerm, ...(item.englishFullName ? [item.englishFullName] : []), ...(item.aliases ?? [])].some(
                alias => alias.toLowerCase().replace(/[\s_-]+/g, '') === compactKey,
              ),
            )
        : undefined)
    const isStalePlaceholder = Boolean(fuzzyCached && isLegacyPlaceholderExplanation(fuzzyCached.zhExplanation))
    if (fuzzyCached && !isStalePlaceholder && !forceRefresh) {
      return { term: fuzzyCached, cached: true, degraded: false, reason: '' }
    }

    const matId = typeof data.materialId === 'string' ? data.materialId : ''
    const mat = matId ? ws.materialGallery.get(matId) : undefined
    const abbrHit = mat?.tableNotes?.abbreviations?.find(a => a.abbr.toLowerCase() === rawTerm.toLowerCase())
    if (abbrHit && !forceRefresh) {
      const saved = ws.glossary.upsert({
        canonicalTerm: abbrHit.abbr,
        aliases: [abbrHit.expansionEn],
        englishFullName: abbrHit.expansionEn,
        zhShortTitle: abbrHit.expansionZh?.trim() || abbrHit.expansionEn,
        zhExplanation: abbrHit.expansionZh
          ? `${abbrHit.expansionEn}（${abbrHit.expansionZh}），源自本表底部注释缩写说明。`
          : `英文全称 ${abbrHit.expansionEn}，摘自当前表格底部 Notes 缩写定义。`,
        sourceLabel: mat?.paperTitle ? `${mat.paperTitle} · 表注` : '论文表格 Notes',
        sourceType: 'table_notes',
        ...(mat?.paperId ? { sourcePaperId: mat.paperId } : {}),
        ...(mat?.paperTitle ? { sourcePaperTitle: mat.paperTitle } : {}),
      })
      return { term: saved, cached: false, degraded: false, reason: '' }
    }

    if (enrichmentProvider?.explainMaterialTerm) {
      let explained: MaterialV3TermExplanation
      try {
        explained = await enrichmentProvider.explainMaterialTerm(rawTerm, matId || undefined, signal)
      } catch (err) {
        signal.throwIfAborted()
        if (err instanceof Error && err.name === 'AbortError') throw err
        const code =
          err instanceof Error && 'code' in err && typeof (err as { code?: unknown }).code === 'string'
            ? String((err as { code: string }).code)
            : 'GLOSSARY_AI_FAILED'
        const message = err instanceof Error ? err.message : String(err)
        return { term: null, cached: false, degraded: true, reason: code, message }
      }
      if (explained.degraded || !explained.zhExplanation?.trim()) {
        return {
          term: null,
          cached: false,
          degraded: true,
          reason: explained.reason || 'GLOSSARY_NO_RELIABLE_DEFINITION',
          ...(explained.activeModel !== undefined ? { activeModel: explained.activeModel } : {}),
          ...(explained.fallbackUsed !== undefined ? { fallbackUsed: explained.fallbackUsed } : {}),
        }
      }
      const saved = ws.glossary.upsert({
        canonicalTerm: rawTerm,
        ...(explained.englishFullName?.trim() ? { englishFullName: explained.englishFullName.trim() } : {}),
        zhShortTitle: explained.zhShortTitle.trim() || rawTerm,
        zhExplanation: explained.zhExplanation.trim(),
        ...(explained.formula?.trim() ? { formula: explained.formula.trim() } : {}),
        ...(explained.sourceLabel?.trim() ? { sourceLabel: explained.sourceLabel.trim() } : {}),
        ...(explained.sourceUrl?.trim() ? { sourceUrl: explained.sourceUrl.trim() } : {}),
        sourceType: explained.sourceUrl?.trim() ? 'public_reference' : 'ai_global',
        ...(mat?.paperId ? { sourcePaperId: mat.paperId } : {}),
        ...(mat?.paperTitle ? { sourcePaperTitle: mat.paperTitle } : {}),
      })
      return {
        term: saved,
        cached: false,
        degraded: false,
        reason: '',
        ...(explained.activeModel !== undefined ? { activeModel: explained.activeModel } : {}),
        ...(explained.fallbackUsed !== undefined ? { fallbackUsed: explained.fallbackUsed } : {}),
      }
    }

    if (!isDefineEndpoint || data.allowPublicFallback === true) {
      const baike = await fetchBaiduSummary(rawTerm, fetchImpl, signal)
      if (baike) {
        const saved = ws.glossary.upsert({
          canonicalTerm: rawTerm,
          zhShortTitle: rawTerm,
          zhExplanation: baike,
          sourceLabel: '百度百科',
          sourceUrl: baiduBaikeItemUrl(rawTerm),
          sourceType: 'baidu_baike',
          ...(mat?.paperId ? { sourcePaperId: mat.paperId } : {}),
          ...(mat?.paperTitle ? { sourcePaperTitle: mat.paperTitle } : {}),
        })
        return { term: saved, cached: false, degraded: false, reason: '' }
      }
    }

    return {
      term: null,
      cached: false,
      degraded: true,
      reason: 'NO_MODEL_CONFIGURED',
      message: '未找到可靠公开术语来源且全局 AI 释义模型未配置，请在模型设置中配置后重试。',
    }
  }

  const matMatch = /^materials\/([^/]+)(?:\/(qa|qa-distill|enrich|history|analysis-history|candidate\/adopt|adopt-candidate))?$/.exec(route)
  if (matMatch) {
    const id = decodeURIComponent(matMatch[1]!)
    const action = matMatch[2]
    if (!action && method === 'GET') {
      const found = ws.materialGallery.get(id)
      if (!found) throw new MaterialRouteError(404, 'MATERIAL_NOT_FOUND', '未找到该图表素材')
      return found
    }
    if ((action === 'history' || action === 'analysis-history') && method === 'GET') {
      const found = ws.materialGallery.get(id)
      if (!found) throw new MaterialRouteError(404, 'MATERIAL_NOT_FOUND', '未找到该图表素材')
      const limit = q.has('limit') ? Number(q.get('limit')) : 20
      return { materialId: id, history: ws.materialGallery.listAnalysisHistory(id, limit) }
    }
    if ((action === 'candidate/adopt' || action === 'adopt-candidate') && method === 'POST') {
      const data = await readBody()
      const indices = Array.isArray(data.adoptParagraphIndices)
        ? data.adoptParagraphIndices.filter((n): n is number => typeof n === 'number' && Number.isInteger(n))
        : undefined
      const selection: AdoptAnalysisCandidateInput = {
        ...(typeof data.adoptAll === 'boolean' ? { adoptAll: data.adoptAll } : {}),
        ...(typeof data.adoptSummary === 'boolean' ? { adoptSummary: data.adoptSummary } : {}),
        ...(indices !== undefined ? { adoptParagraphIndices: indices } : {}),
        ...(typeof data.adoptTakeaways === 'boolean' ? { adoptTakeaways: data.adoptTakeaways } : {}),
        ...(typeof data.adoptMetrics === 'boolean' ? { adoptMetrics: data.adoptMetrics } : {}),
        ...(typeof data.adoptTitle === 'boolean' ? { adoptTitle: data.adoptTitle } : {}),
        ...(typeof data.adoptPurpose === 'boolean' ? { adoptPurpose: data.adoptPurpose } : {}),
        ...(typeof data.dismissCandidate === 'boolean' ? { dismissCandidate: data.dismissCandidate } : {}),
      }
      try {
        return ws.materialGallery.adoptAnalysisCandidate(id, selection)
      } catch (err) {
        rethrowMaterialServiceError(err)
      }
    }
    if (!action && method === 'PATCH') {
      const data = await readBody()
      if (data.paperType !== undefined && !isPaperCategory(data.paperType)) {
        throw new MaterialRouteError(400, 'MATERIAL_PAPER_TYPE_INVALID', `无效的论文分类：${String(data.paperType)}`)
      }
      if (data.figureTaxonomy !== undefined && !isFigureTaxonomy(data.figureTaxonomy)) {
        throw new MaterialRouteError(400, 'MATERIAL_TAXONOMY_INVALID', `无效的图表分类：${String(data.figureTaxonomy)}`)
      }
      if (data.purposePrimary !== undefined && data.purposePrimary !== null && !isFigurePurposeTag(data.purposePrimary)) {
        throw new MaterialRouteError(400, 'MATERIAL_PURPOSE_INVALID', '无效的图表主要研究用途')
      }
      if (data.purposeSecondary !== undefined) {
        if (!Array.isArray(data.purposeSecondary) || data.purposeSecondary.some(tag => !isFigurePurposeTag(tag))) {
          throw new MaterialRouteError(400, 'MATERIAL_PURPOSE_INVALID', '无效的图表次要研究用途列表')
        }
      }
      if (data.purposeStatus !== undefined && !isFigurePurposeStatus(data.purposeStatus)) {
        throw new MaterialRouteError(400, 'MATERIAL_PURPOSE_INVALID', `无效的用途确认状态：${String(data.purposeStatus)}`)
      }
      if (data.analysisState !== undefined && !isFigureAnalysisState(data.analysisState)) {
        throw new MaterialRouteError(400, 'MATERIAL_ANALYSIS_INVALID', `无效的解读状态：${String(data.analysisState)}`)
      }
      if (data.migrationStatus !== undefined && !isMigrationStatus(data.migrationStatus)) {
        throw new MaterialRouteError(400, 'MATERIAL_MIGRATION_INVALID', `无效的迁移状态：${String(data.migrationStatus)}`)
      }
      if (
        data.domainOverrides !== undefined &&
        data.domainOverrides !== null &&
        (!Array.isArray(data.domainOverrides) || data.domainOverrides.some(d => typeof d !== 'string'))
      ) {
        throw new MaterialRouteError(400, 'INVALID_ARGS', 'domainOverrides 必须为字符串数组或 null')
      }
      let linkTopicId: string | undefined
      if (data.topicId !== undefined) {
        if (typeof data.topicId !== 'string' || !data.topicId.trim()) {
          throw new MaterialRouteError(400, 'INVALID_ARGS', 'topicId 必须为非空字符串')
        }
        linkTopicId = data.topicId.trim()
      }
      let nextDeepExplanation: FigureMaterialPatch['deepExplanation']
      if (data.deepExplanation !== undefined) {
        if (!data.deepExplanation || typeof data.deepExplanation !== 'object' || Array.isArray(data.deepExplanation)) {
          throw new MaterialRouteError(400, 'INVALID_ARGS', 'deepExplanation 必须为对象')
        }
        const deRaw = data.deepExplanation as Record<string, unknown>
        const existing = ws.materialGallery.get(id)?.deepExplanation
        const summaryZh =
          typeof deRaw.summaryZh === 'string' ? deRaw.summaryZh.trim() : (existing?.summaryZh ?? '')
        const keyTakeaways = Array.isArray(deRaw.keyTakeaways)
          ? deRaw.keyTakeaways.filter((k): k is string => typeof k === 'string').map(k => k.trim()).filter(Boolean)
          : existing?.keyTakeaways
        nextDeepExplanation = {
          ...(existing ?? {}),
          summaryZh,
          ...(keyTakeaways !== undefined ? { keyTakeaways } : {}),
        }
      }
      const patch: FigureMaterialPatch = {
        ...(typeof data.summaryTagZh === 'string' ? { summaryTagZh: data.summaryTagZh } : {}),
        ...(typeof data.summaryTitleZh === 'string' ? { summaryTitleZh: data.summaryTitleZh } : {}),
        ...(typeof data.summaryLocked === 'boolean' ? { summaryLocked: data.summaryLocked } : {}),
        ...(typeof data.captionZh === 'string' ? { captionZh: data.captionZh } : {}),
        ...(data.paperType !== undefined ? { paperType: data.paperType } : {}),
        ...(data.figureTaxonomy !== undefined ? { figureTaxonomy: data.figureTaxonomy } : {}),
        ...(typeof data.starred === 'boolean' ? { starred: data.starred } : {}),
        ...(Array.isArray(data.manualTags)
          ? { manualTags: data.manualTags.filter((t): t is string => typeof t === 'string') }
          : {}),
        ...(data.domainOverrides === null
          ? { domainOverrides: null }
          : Array.isArray(data.domainOverrides)
            ? { domainOverrides: data.domainOverrides as string[] }
            : {}),
        ...(typeof data.domainsLocked === 'boolean' ? { domainsLocked: data.domainsLocked } : {}),
        ...(data.purposePrimary === null
          ? { purposePrimary: null }
          : data.purposePrimary !== undefined
            ? { purposePrimary: data.purposePrimary as FigurePurposeTag }
            : {}),
        ...(Array.isArray(data.purposeSecondary)
          ? { purposeSecondary: data.purposeSecondary as FigurePurposeTag[] }
          : {}),
        ...(data.purposeStatus !== undefined ? { purposeStatus: data.purposeStatus } : {}),
        ...(typeof data.purposeLocked === 'boolean' ? { purposeLocked: data.purposeLocked } : {}),
        ...(typeof data.analysisLocked === 'boolean' ? { analysisLocked: data.analysisLocked } : {}),
        ...(data.analysisState !== undefined ? { analysisState: data.analysisState } : {}),
        ...(data.analysisModel === null || typeof data.analysisModel === 'string'
          ? { analysisModel: data.analysisModel }
          : {}),
        ...(data.migrationStatus !== undefined ? { migrationStatus: data.migrationStatus } : {}),
        ...(nextDeepExplanation !== undefined ? { deepExplanation: nextDeepExplanation } : {}),
      }
      const editSource = data.source === 'auto' ? 'auto' : 'manual'
      try {
        return ws.transaction(() => {
          const updated = ws.materialGallery.updateMeta(id, patch, { source: editSource })
          if (patch.starred === true && linkTopicId && ws.paperCatalog?.linkTopic) {
            ws.paperCatalog.linkTopic(updated.paperId, linkTopicId)
            return ws.materialGallery.get(id) ?? updated
          }
          return updated
        })
      } catch (err) {
        rethrowMaterialServiceError(err)
      }
    }
    if (action === 'enrich' && method === 'POST') {
      if (!enrichmentProvider) {
        throw new MaterialRouteError(503, 'ENRICHMENT_UNAVAILABLE', '多模态图表解析服务未挂载')
      }
      const item = ws.materialGallery.get(id)
      if (!item) throw new MaterialRouteError(404, 'MATERIAL_NOT_FOUND', '未找到该图表素材')
      return await enrichmentProvider.enrichMaterial(id, signal).catch(rethrowMaterialServiceError)
    }
    if (action === 'qa' && method === 'POST') {
      const data = await readBody()
      const question = typeof data.question === 'string' ? data.question.trim() : ''
      if (!question) throw new MaterialRouteError(400, 'INVALID_ARGS', '提问内容不能为空')
      const item = ws.materialGallery.get(id)
      if (!item) throw new MaterialRouteError(404, 'MATERIAL_NOT_FOUND', '未找到该图表素材')
      if (!enrichmentProvider) {
        throw new MaterialRouteError(
          503,
          'MATERIAL_LLM_UNAVAILABLE',
          '看图问答大模型服务未挂载，请先在模型设置中配置可用网关后再提问。',
        )
      }
      const history = parseQaHistory(data.history)
      return await enrichmentProvider.answerMaterialQuestion(id, question, signal, history)
        .catch(rethrowMaterialServiceError)
    }
    if (action === 'qa-distill' && method === 'POST') {
      const data = await readBody()
      const requestKey = typeof data.requestKey === 'string' ? data.requestKey.trim() : ''
      const distilledZh = typeof data.distilledZh === 'string' ? data.distilledZh.trim() : ''
      const questionSummary = typeof data.questionSummary === 'string' ? data.questionSummary.trim() : '看图追问'
      if (!requestKey || !distilledZh) throw new MaterialRouteError(400, 'INVALID_ARGS', 'requestKey 与 distilledZh 不能为空')
      const res = ws.materialGallery.appendQaInsight(id, { requestKey, questionSummary, distilledZh })
      // QA text is already searchable lexically. Refresh the active parse's anchored semantic vectors too.
      if (!res.deduplicated && ws.materialIngest.getSource(res.record.paperId)?.activeParseId === res.record.parseId) {
        await retriever?.indexSource(res.record.paperId, signal).catch(error => { signal.throwIfAborted(); if (error instanceof Error && error.name === 'AbortError') throw error })
      }
      return { material: res.record, deduplicated: res.deduplicated }
    }
    throw new MaterialRouteError(405, 'METHOD_NOT_ALLOWED', '不支持此图表操作')
  }

  if (route === 'glossary' && method === 'GET') {
    const limit = q.has('limit') ? Number(q.get('limit')) : 100
    const queryText = q.get('q')?.trim() ?? ''
    return { terms: queryText ? ws.glossary.search(queryText, limit) : ws.glossary.list(limit) }
  }

  throw new MaterialRouteError(404, 'NOT_FOUND', '未找到图表或词条路由')
}
