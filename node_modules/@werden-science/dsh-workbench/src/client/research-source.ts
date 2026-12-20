import type { ResearchSurfaceData } from '@werden-science/dsh-ui-kit/client'

/**
 * Same-origin snapshot route served by `@werden-science/dsh-bridge`
 * (`packages/core/bridge/src/index.ts`). Keeping it relative means the browser
 * sends the host's own session; the bridge admits only an owner peer.
 */
export const SNAPSHOT_ROUTE = '/werden/api/snapshot'

/** Give a local HTTP round trip a bounded wait; on timeout the surface stays on demo data. */
export const SNAPSHOT_TIMEOUT_MS = 10_000

type Json = Record<string, unknown>
const obj = (value: unknown): Json => (value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Json : {})
const list = (value: unknown): Json[] => (Array.isArray(value) ? value.filter(item => item !== null && typeof item === 'object') as Json[] : [])
const text = (value: unknown): string => (typeof value === 'string' ? value : '')
const epoch = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined)

/**
 * Render one managed session's last activity for the home history card.
 * The binding's own `updatedAt` wins; `sessionUpdatedAt` remains a fallback map.
 * A session with neither says so instead of leaving a short dash in the meta line.
 */
export function formatSessionUpdatedLabel(updatedAt: number | undefined, now = Date.now()): string {
  if (updatedAt === undefined || !Number.isFinite(updatedAt) || updatedAt <= 0) return '暂无活动'
  const delta = now - updatedAt
  if (delta < 60_000) return '刚刚'
  if (delta < 3_600_000) return `${Math.floor(delta / 60_000)} 分钟前`
  const at = new Date(updatedAt)
  const today = new Date(now)
  const sameDay = (left: Date, right: Date): boolean =>
    left.getFullYear() === right.getFullYear() && left.getMonth() === right.getMonth() && left.getDate() === right.getDate()
  const clock = `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`
  if (sameDay(at, today)) return `今天 ${clock}`
  const yesterday = new Date(now)
  yesterday.setDate(today.getDate() - 1)
  if (sameDay(at, yesterday)) return `昨天 ${clock}`
  const monthDay = `${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`
  return at.getFullYear() === today.getFullYear() ? monthDay : `${at.getFullYear()}-${monthDay}`
}

type GraphNode = NonNullable<ResearchSurfaceData['graphNodes']>[number]
type TopicNode = NonNullable<NonNullable<ResearchSurfaceData['topics']>[number]['nodes']>[number]
type MaterialRow = NonNullable<ResearchSurfaceData['materials']>[number]
type GlossaryRow = NonNullable<ResearchSurfaceData['glossaryTerms']>[number]
type PaperRow = NonNullable<ResearchSurfaceData['papers']>[number]
type StructuredSection = NonNullable<MaterialRow['structuredTranslation']>['sections'][number]
type ExperimentRow = NonNullable<ResearchSurfaceData['experiments']>[number]
type ExperimentLandscape = NonNullable<ResearchSurfaceData['experimentLandscape']>
type TextMaterialRow = NonNullable<ResearchSurfaceData['textMaterials']>[number]
type AutoOrganizeDto = NonNullable<ResearchSurfaceData['autoOrganize']>
type AccountDto = NonNullable<ResearchSurfaceData['account']>

function mapSnapshotAccount(raw: unknown): AccountDto | null | undefined {
  if (raw === null) return null
  if (raw === undefined || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const o = obj(raw)
  const status = o.status === 'authenticated' || o.status === 'offline_degraded' ? o.status : 'unauthenticated'
  const u = o.user !== null && typeof o.user === 'object' && !Array.isArray(o.user) ? obj(o.user) : null
  const w = o.wallet !== null && typeof o.wallet === 'object' && !Array.isArray(o.wallet) ? obj(o.wallet) : null
  const pc = o.paymentCapabilities !== null && typeof o.paymentCapabilities === 'object' && !Array.isArray(o.paymentCapabilities)
    ? obj(o.paymentCapabilities)
    : null
  const mapOrg = (entry: Json): NonNullable<AccountDto['activeOrg']> | null => {
    const id = text(entry.id)
    const name = text(entry.name)
    if (!id || !name) return null
    const role = entry.role === 'owner' || entry.role === 'admin' ? entry.role : 'member'
    return {
      id,
      name,
      kind: entry.kind === 'lab' ? 'lab' : 'personal',
      role,
      ...(typeof entry.monthlyCapMicroCny === 'number' || entry.monthlyCapMicroCny === null
        ? { monthlyCapMicroCny: entry.monthlyCapMicroCny as number | null }
        : {}),
      ...(typeof entry.monthSpentMicroCny === 'number' ? { monthSpentMicroCny: entry.monthSpentMicroCny } : {}),
    }
  }
  const activeOrg =
    o.activeOrg !== null && typeof o.activeOrg === 'object' && !Array.isArray(o.activeOrg)
      ? mapOrg(obj(o.activeOrg))
      : null
  const orgs = Array.isArray(o.orgs)
    ? list(o.orgs).map(mapOrg).filter((item): item is NonNullable<AccountDto['activeOrg']> => item !== null)
    : undefined
  const tierRaw = u ? text(u.accountTier) : ''
  const accountTier: NonNullable<AccountDto['user']>['accountTier'] =
    tierRaw === 'edu' || tierRaw === 'go' || tierRaw === 'plus' || tierRaw === 'pro' ? tierRaw : 'regular'
  return {
    status,
    apiConfigured: Boolean(o.apiConfigured),
    providerId: text(o.providerId) || 'werden-cloud',
    ...(u && text(u.id) && text(u.email)
      ? {
          user: {
            id: text(u.id),
            email: text(u.email),
            username: typeof u.username === 'string' ? u.username : null,
            accountTier,
            emailVerified: Boolean(u.emailVerified),
          },
        }
      : {}),
    ...(activeOrg ? { activeOrg } : {}),
    ...(orgs ? { orgs } : {}),
    ...(w
      ? {
          wallet: {
            promoMicroCny: Number(w.promoMicroCny ?? 0),
            planMicroCny: Number(w.planMicroCny ?? 0),
            cashMicroCny: Number(w.cashMicroCny ?? 0),
            totalMicroCny: Number(w.totalMicroCny ?? 0),
            invoiceableMicroCny: Number(w.invoiceableMicroCny ?? 0),
          },
        }
      : {}),
    ...(typeof o.usageSyncedAt === 'string' || o.usageSyncedAt === null
      ? { usageSyncedAt: o.usageSyncedAt as string | null }
      : {}),
    ...(pc
      ? {
          paymentCapabilities: {
            redeemCode: Boolean(pc.redeemCode),
            offlineTransfer: Boolean(pc.offlineTransfer),
            wechatPay: Boolean(pc.wechatPay),
            alipay: Boolean(pc.alipay),
          },
        }
      : {}),
    ...(typeof o.degradedReason === 'string' || o.degradedReason === null
      ? { degradedReason: o.degradedReason as string | null }
      : {}),
  }
}

const AUTO_STAGES = new Set<AutoOrganizeDto['stage']>([
  'idle', 'scanning', 'parsing', 'figures', 'texts', 'experiments',
])

function mapSnapshotAutoOrganize(raw: unknown): AutoOrganizeDto | undefined {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const o = obj(raw)
  const st = text(o.stage) as AutoOrganizeDto['stage']
  return {
    enabled: o.enabled !== false,
    running: Boolean(o.running),
    stage: AUTO_STAGES.has(st) ? st : 'idle',
    totalPdfPapers: typeof o.totalPdfPapers === 'number' && Number.isFinite(o.totalPdfPapers) ? Math.max(0, Math.trunc(o.totalPdfPapers)) : 0,
    completedPapers: typeof o.completedPapers === 'number' && Number.isFinite(o.completedPapers) ? Math.max(0, Math.trunc(o.completedPapers)) : 0,
    queuedPapers: typeof o.queuedPapers === 'number' && Number.isFinite(o.queuedPapers) ? Math.max(0, Math.trunc(o.queuedPapers)) : 0,
    failedPapers: typeof o.failedPapers === 'number' && Number.isFinite(o.failedPapers) ? Math.max(0, Math.trunc(o.failedPapers)) : 0,
    currentPaperId: text(o.currentPaperId) || null,
    currentPaperTitle: text(o.currentPaperTitle) || null,
    lastError: text(o.lastError) || null,
    updatedAt: typeof o.updatedAt === 'number' && Number.isFinite(o.updatedAt) ? o.updatedAt : 0,
  }
}

const PAPER_TYPES = new Set<NonNullable<MaterialRow['paperType']>>([
  'survey', 'method', 'benchmark', 'system', 'other',
])
const TAXONOMIES = new Set<NonNullable<MaterialRow['figureTaxonomy']>>([
  'architecture', 'benchmark_bar', 'result_table', 'method_table', 'ablation_curve',
  'qualitative', 'evolution_timeline', 'taxonomy_tree', 'hardware_setup', 'dataset_sample', 'other',
])
const PURPOSE_L1S = new Set([
  'background_problem', 'method_system', 'data_setup', 'results_comparison', 'validation_analysis', 'limitations_failure',
])
const PUB_KINDS = new Set(['journal', 'conference', 'workshop', 'preprint', 'unknown'])
const PRECISIONS = new Set(['month', 'year', 'unknown'])
const MIGRATION_STATUSES = new Set(['v3_ready', 'legacy_pending'])
const ANALYSIS_STATES = new Set(['idle', 'queued', 'running', 'done', 'done_no_addition', 'failed', 'unconfigured'])
const GLOSSARY_SOURCES = new Set<GlossaryRow['sourceType']>([
  'baidu_baike', 'paper_context', 'table_notes', 'ai_global', 'public_reference', 'user_manual',
])
const strList = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((item): item is string => typeof item === 'string' && item.trim().length > 0) : []

function mapPurposeTag(raw: unknown): NonNullable<MaterialRow['purposePrimary']> | undefined {
  const rec = obj(raw)
  const l1 = text(rec.l1)
  const l2 = text(rec.l2).trim()
  return PURPOSE_L1S.has(l1) && l2
    ? { l1: l1 as NonNullable<MaterialRow['purposePrimary']>['l1'], l2 }
    : undefined
}

function mapStructuredSections(raw: unknown): StructuredSection[] {
  return list(raw).flatMap(sec => {
    const label = text(sec.label)
    const sourceText = text(sec.sourceText)
    const zhText = text(sec.zhText)
    if (!sourceText && !zhText) return []
    const children = mapStructuredSections(sec.children)
    return [{ label: label || '区域', sourceText, zhText, ...(children.length ? { children } : {}) }]
  })
}

function mapSnapshotMaterials(rawMaterials: unknown, fallbackTopicId: string): MaterialRow[] | undefined {
  if (!Array.isArray(rawMaterials)) return undefined
  return list(rawMaterials).flatMap(m => {
    const id = text(m.materialId) || text(m.id)
    if (!id) return []
    const kindRaw = text(m.kind)
    const kind: MaterialRow['kind'] = kindRaw === 'table' || kindRaw === 'method' ? kindRaw : 'figure'
    const pType = text(m.paperType) as NonNullable<MaterialRow['paperType']>
    const fTax = text(m.figureTaxonomy) as NonNullable<MaterialRow['figureTaxonomy']>
    const aspectRaw = text(m.aspect)
    const aspect: MaterialRow['aspect'] =
      aspectRaw === 'tall' || aspectRaw === 'wide' || aspectRaw === 'square' || aspectRaw === 'medium'
        ? aspectRaw
        : undefined
    const topicIds = Array.isArray(m.topicIds) ? m.topicIds.filter((t): t is string => typeof t === 'string') : []
    const topicId = topicIds[0] ?? (text(m.topicId) || fallbackTopicId)
    const imageName = text(m.imageName)
    const ocrBlocks = list(m.ocrBlocks).flatMap(b => {
      const bbox = Array.isArray(b.bbox) && b.bbox.length === 4 && b.bbox.every(n => typeof n === 'number')
        ? (b.bbox as [number, number, number, number])
        : null
      const blockText = text(b.text)
      return bbox && blockText ? [{ id: text(b.id) || blockText, text: blockText, bbox }] : []
    })
    const stObj = obj(m.structuredTranslation)
    const stSections = mapStructuredSections(stObj.sections)
    const tnObj = obj(m.tableNotes)
    const notesOriginal = text(tnObj.notesOriginal)
    const abbreviations = list(tnObj.abbreviations).flatMap(a => {
      const abbr = text(a.abbr)
      const expansionEn = text(a.expansionEn)
      return abbr && expansionEn
        ? [{ abbr, expansionEn, ...(text(a.expansionZh) ? { expansionZh: text(a.expansionZh) } : {}) }]
        : []
    })
    const deObj = obj(m.deepExplanation)
    const metricDirections = list(deObj.metricDirections).flatMap(md => {
      const metric = text(md.metric)
      const dir = text(md.direction)
      const sym = text(md.symbol)
      if (!metric) return []
      const direction: 'higher_better' | 'lower_better' | 'context_dependent' =
        dir === 'lower_better' || dir === 'context_dependent' ? dir : 'higher_better'
      const symbol: '↑' | '↓' | '—' = sym === '↓' || sym === '—' ? sym : '↑'
      return [{ metric, direction, symbol, ...(text(md.noteZh) ? { noteZh: text(md.noteZh) } : {}) }]
    })
    const keyTakeaways = Array.isArray(deObj.keyTakeaways)
      ? deObj.keyTakeaways.filter((k): k is string => typeof k === 'string' && k.trim().length > 0)
      : []
    const rawSummaryZh = text(deObj.summaryZh)
    const degradedReason = text(deObj.reason)
    const summaryZh =
      rawSummaryZh ||
      (deObj.degraded === true && degradedReason
        ? `尚未执行多模态视觉深度解读（${degradedReason}）`
        : '')
    const qaInsights = list(m.qaInsights).flatMap(qi => {
      const qId = text(qi.id)
      const distilledZh = text(qi.distilledZh)
      if (!qId || !distilledZh) return []
      const createdAt =
        typeof qi.createdAt === 'number'
          ? new Date(qi.createdAt).toISOString().slice(0, 10)
          : text(qi.createdAt)
      return [{
        id: qId,
        questionSummary: text(qi.questionSummary) || '图表追问',
        distilledZh,
        ...(createdAt ? { createdAt } : {}),
      }]
    })
    const manualTags = Array.isArray(m.manualTags)
      ? m.manualTags.filter((t): t is string => typeof t === 'string')
      : []
    const summaryTitleZh = text(m.summaryTitleZh).trim() || text(m.summaryTagZh).trim()
    const pubKind = text(m.publicationKind)
    const precision = text(m.publishedPrecision)
    const migStatus = text(m.migrationStatus)
    const analysisState = text(m.analysisState)
    const effectiveDomains = strList(m.effectiveDomains)
    const domainOverrides = strList(m.domainOverrides)
    const purposePrimary = mapPurposeTag(m.purposePrimary)
    const purposeSecondary = list(m.purposeSecondary).map(mapPurposeTag).filter((x): x is NonNullable<MaterialRow['purposePrimary']> => x !== undefined)

    return [{
      id,
      ...(text(m.paperId) ? { paperId: text(m.paperId) } : {}),
      title: summaryTitleZh || text(m.title) || id,
      kind,
      caption: text(m.caption),
      ...(text(m.captionZh) ? { captionZh: text(m.captionZh) } : {}),
      ...(text(m.summaryTagZh) ? { summaryTagZh: text(m.summaryTagZh) } : {}),
      ...(summaryTitleZh ? { summaryTitleZh } : {}),
      ...(m.summaryLocked === true ? { summaryLocked: true } : {}),
      ...(PAPER_TYPES.has(pType) ? { paperType: pType } : {}),
      ...(TAXONOMIES.has(fTax) ? { figureTaxonomy: fTax } : {}),
      ...(text(m.venueAbbr) ? { venueAbbr: text(m.venueAbbr) } : {}),
      ...(text(m.venueFull) ? { venueFull: text(m.venueFull) } : {}),
      ...(text(m.venueAbbr) || text(m.venue) ? { venue: text(m.venueAbbr) || text(m.venue) } : {}),
      ...(PUB_KINDS.has(pubKind) ? { publicationKind: pubKind as NonNullable<MaterialRow['publicationKind']> } : {}),
      ...(text(m.publishedYm) ? { publishedYm: text(m.publishedYm) } : {}),
      ...(PRECISIONS.has(precision) ? { publishedPrecision: precision as NonNullable<MaterialRow['publishedPrecision']> } : {}),
      ...(text(m.volumeYm) ? { volumeYm: text(m.volumeYm) } : {}),
      ...(text(m.preprintYm) ? { preprintYm: text(m.preprintYm) } : {}),
      ...(typeof m.year === 'number' ? { year: m.year } : {}),
      ...(effectiveDomains.length > 0 ? { effectiveDomains } : {}),
      ...(domainOverrides.length > 0 ? { domainOverrides } : {}),
      ...(m.domainsLocked === true ? { domainsLocked: true } : {}),
      ...(purposePrimary ? { purposePrimary } : {}),
      ...(purposeSecondary.length > 0 ? { purposeSecondary } : {}),
      ...(m.purposeStatus === 'confirmed' || m.purposeStatus === 'pending' ? { purposeStatus: m.purposeStatus } : {}),
      ...(m.purposeLocked === true ? { purposeLocked: true } : {}),
      ...(m.analysisLocked === true ? { analysisLocked: true } : {}),
      ...(m.analysisCandidate && typeof m.analysisCandidate === 'object' ? { analysisCandidate: m.analysisCandidate as NonNullable<MaterialRow['analysisCandidate']> } : {}),
      ...(ANALYSIS_STATES.has(analysisState) ? { analysisState: analysisState as NonNullable<MaterialRow['analysisState']> } : {}),
      ...(text(m.analysisModel) ? { analysisModel: text(m.analysisModel) } : {}),
      ...(Array.isArray(m.analysisSources) ? { analysisSources: m.analysisSources as NonNullable<MaterialRow['analysisSources']> } : {}),
      ...(MIGRATION_STATUSES.has(migStatus) ? { migrationStatus: migStatus as NonNullable<MaterialRow['migrationStatus']> } : {}),
      ...(typeof m.starred === 'boolean' ? { starred: m.starred } : {}),
      ...(manualTags.length > 0 ? { manualTags } : {}),
      topicId,
      ...(typeof m.page === 'number' ? { page: m.page } : {}),
      ...(text(m.paperTitle) ? { paperTitle: text(m.paperTitle) } : {}),
      ...(aspect ? { aspect } : {}),
      ...(imageName ? { imageSrc: `/werden/api/materials/${encodeURIComponent(id)}/image` } : {}),
      ...(ocrBlocks.length > 0 ? { ocrBlocks } : {}),
      ...(stSections.length > 0
        ? {
            structuredTranslation: {
              hasDenseText: Boolean(stObj.hasDenseText),
              ...(text(stObj.titleZh) ? { titleZh: text(stObj.titleZh) } : {}),
              sections: stSections,
            },
          }
        : {}),
      ...(notesOriginal
        ? {
            tableNotes: {
              notesOriginal,
              ...(text(tnObj.notesZh) ? { notesZh: text(tnObj.notesZh) } : {}),
              ...(abbreviations.length > 0 ? { abbreviations } : {}),
            },
          }
        : {}),
      ...(summaryZh || metricDirections.length > 0 || keyTakeaways.length > 0 || deObj.degraded === true
        ? {
            deepExplanation: {
              summaryZh,
              ...(keyTakeaways.length > 0 ? { keyTakeaways } : {}),
              ...(metricDirections.length > 0 ? { metricDirections } : {}),
              ...(deObj.degraded === true ? { degraded: true } : {}),
              ...(text(deObj.reason) ? { reason: text(deObj.reason) } : {}),
            },
          }
        : {}),
      ...(qaInsights.length > 0 ? { qaInsights } : {}),
    }]
  })
}

function mapSnapshotGlossary(rawTerms: unknown): GlossaryRow[] | undefined {
  if (!Array.isArray(rawTerms)) return undefined
  return list(rawTerms).flatMap(t => {
    const termKey = text(t.termKey)
    const canonicalTerm = text(t.canonicalTerm)
    const zhExplanation = text(t.zhExplanation)
    if (!termKey || !canonicalTerm || !zhExplanation) return []
    const srcRaw = text(t.sourceType) as GlossaryRow['sourceType']
    const sourceType: GlossaryRow['sourceType'] = GLOSSARY_SOURCES.has(srcRaw) ? srcRaw : 'paper_context'
    const aliases = Array.isArray(t.aliases) ? t.aliases.filter((a): a is string => typeof a === 'string') : []
    return [{
      termKey,
      canonicalTerm,
      ...(aliases.length > 0 ? { aliases } : {}),
      zhShortTitle: text(t.zhShortTitle) || canonicalTerm,
      zhExplanation,
      ...(text(t.englishFullName) ? { englishFullName: text(t.englishFullName) } : {}),
      ...(text(t.formula) ? { formula: text(t.formula) } : {}),
      ...(text(t.sourceLabel) ? { sourceLabel: text(t.sourceLabel) } : {}),
      ...(text(t.sourceUrl) ? { sourceUrl: text(t.sourceUrl) } : {}),
      sourceType,
      baiduUrl: text(t.baiduUrl) || `https://baike.baidu.com/item/${encodeURIComponent(canonicalTerm)}`,
      ...(text(t.sourcePaperTitle) ? { sourcePaperTitle: text(t.sourcePaperTitle) } : {}),
    }]
  })
}

function mapSnapshotPapers(rawPapers: unknown): PaperRow[] | undefined {
  if (!Array.isArray(rawPapers)) return undefined
  return list(rawPapers).flatMap(p => {
    const id = text(p.paperId) || text(p.id)
    const title = text(p.title)
    if (!id || !title) return []
    const authors = Array.isArray(p.authors)
      ? p.authors.filter((a): a is string => typeof a === 'string').join(', ')
      : text(p.authors)
    const stageRaw = text(p.stage)
    const stage: PaperRow['stage'] =
      stageRaw === 'ready' || stageRaw === 'needs-parse' ? stageRaw : 'needs-fulltext'
    const pType = text(p.paperType) as NonNullable<PaperRow['paperType']>
    const pubKind = text(p.publicationKind)
    const precision = text(p.publishedPrecision)
    const migStatus = text(p.migrationStatus)
    const domains = strList(p.domains)
    const venueAbbr = text(p.venueAbbr).trim()
    const venueRaw = text(p.venue).trim()
    const topicIds = Array.isArray(p.topicIds) ? p.topicIds.filter((t): t is string => typeof t === 'string') : []
    return [{
      id,
      title,
      authors: authors || '作者待补充',
      venue: venueAbbr || venueRaw,
      ...(venueAbbr ? { venueAbbr } : {}),
      ...(text(p.venueFull) ? { venueFull: text(p.venueFull) } : {}),
      ...(PUB_KINDS.has(pubKind) ? { publicationKind: pubKind as NonNullable<PaperRow['publicationKind']> } : {}),
      ...(text(p.publishedYm) ? { publishedYm: text(p.publishedYm) } : {}),
      ...(PRECISIONS.has(precision) ? { publishedPrecision: precision as NonNullable<PaperRow['publishedPrecision']> } : {}),
      ...(text(p.volumeYm) ? { volumeYm: text(p.volumeYm) } : {}),
      ...(text(p.preprintYm) ? { preprintYm: text(p.preprintYm) } : {}),
      ...(domains.length > 0 ? { domains } : {}),
      ...(p.domainsLocked === true ? { domainsLocked: true } : {}),
      ...(MIGRATION_STATUSES.has(migStatus) ? { migrationStatus: migStatus as NonNullable<PaperRow['migrationStatus']> } : {}),
      ...(typeof p.year === 'number' ? { year: p.year } : {}),
      stage,
      // Pass the bridge projection through; the detail pane must not infer a stored PDF.
      hasPdf: p.hasPdf === true,
      topicIds,
      ...(PAPER_TYPES.has(pType) ? { paperType: pType } : {}),
    } as PaperRow]
  })
}

function mapSnapshotTextMaterials(raw: unknown): TextMaterialRow[] | undefined {
  if (!Array.isArray(raw)) return undefined
  return list(raw).flatMap(t => {
    const entryId = text(t.entryId)
    const paperId = text(t.paperId)
    const originalText = text(t.originalText)
    if (!entryId || !originalText) return []
    const provRaw = text(t.provenanceStatus)
    const provenanceStatus: TextMaterialRow['provenanceStatus'] =
      provRaw === 'stale' || provRaw === 'unanchored' ? provRaw : 'live'
    return [{
      entryId,
      paperId,
      ...(text(t.paperTitle) ? { paperTitle: text(t.paperTitle) } : {}),
      ...(typeof t.year === 'number' ? { year: t.year } : {}),
      parseId: text(t.parseId),
      sentenceId: text(t.sentenceId),
      documentChecksum: text(t.documentChecksum),
      originalText,
      zhTranslation: text(t.zhTranslation),
      sectionTag: (text(t.sectionTag) || 'Results') as TextMaterialRow['sectionTag'],
      intentTag: (text(t.intentTag) || '背景立意') as TextMaterialRow['intentTag'],
      topicTags: Array.isArray(t.topicTags) ? t.topicTags.filter((x): x is string => typeof x === 'string') : [],
      page: typeof t.page === 'number' ? t.page : null,
      rects: Array.isArray(t.rects) ? (t.rects as TextMaterialRow['rects']) : null,
      provenanceStatus,
      createdAt: typeof t.createdAt === 'number' ? t.createdAt : 0,
      updatedAt: typeof t.updatedAt === 'number' ? t.updatedAt : 0,
    }]
  })
}

function mapSnapshotExperiments(raw: unknown): ExperimentRow[] | undefined {
  if (!Array.isArray(raw)) return undefined
  return list(raw).flatMap(e => {
    const entryId = text(e.entryId)
    const methodName = text(e.methodName)
    const dataset = text(e.dataset)
    if (!entryId || !methodName || !dataset) return []
    const provRaw = text(e.provenanceStatus)
    const provenanceStatus: ExperimentRow['provenanceStatus'] =
      provRaw === 'stale' || provRaw === 'unanchored' ? provRaw : 'live'
    const metrics = list(e.metrics).flatMap(m => {
      const metricName = text(m.metricName)
      if (!metricName || typeof m.value !== 'number') return []
      const dirRaw = text(m.direction)
      const direction: ExperimentRow['metrics'][number]['direction'] =
        dirRaw === 'lower_better' || dirRaw === 'neutral' ? dirRaw : 'higher_better'
      return [{
        metricName,
        value: m.value,
        ...(text(m.unit) ? { unit: text(m.unit) } : {}),
        direction,
        ...(text(m.baselineName) ? { baselineName: text(m.baselineName) } : {}),
        ...(typeof m.baselineValue === 'number' ? { baselineValue: m.baselineValue } : {}),
      }]
    })
    return [{
      entryId,
      paperId: text(e.paperId),
      paperTitle: text(e.paperTitle),
      parseId: text(e.parseId),
      sentenceId: text(e.sentenceId),
      sentenceQuote: text(e.sentenceQuote),
      page: typeof e.page === 'number' ? e.page : null,
      documentChecksum: text(e.documentChecksum),
      provenanceStatus,
      ...(text(e.sourceCitation) ? { sourceCitation: text(e.sourceCitation) } : {}),
      ...(text(e.sourceUrl) ? { sourceUrl: text(e.sourceUrl) } : {}),
      ...(text(e.unanchoredReason) ? { unanchoredReason: text(e.unanchoredReason) } : {}),
      publishedYm: text(e.publishedYm),
      updatedAt: typeof e.updatedAt === 'number' ? e.updatedAt : 0,
      taskDomain: text(e.taskDomain) || 'General',
      methodName,
      dataset,
      setting: text(e.setting),
      metrics,
      tags: Array.isArray(e.tags) ? e.tags.filter((x): x is string => typeof x === 'string') : [],
      conclusionZh: text(e.conclusionZh),
      ...(Array.isArray(e.topicIds) ? { topicIds: e.topicIds.filter((x): x is string => typeof x === 'string') } : {}),
    }]
  })
}

const NODE_KIND: Record<string, GraphNode['kind']> = {
  literature: 'survey', survey: 'survey', idea: 'idea', experiment: 'experiment', deck: 'deck',
  manuscript: 'manuscript', patent: 'patent', presentation: 'deck',
  dataset: 'dataset', figure: 'figure', table: 'table',
}

const NODE_STATE: Record<string, GraphNode['state']> = {
  idle: 'idle', updating: 'running', running: 'running', 'needs-review': 'attention', completed: 'done',
}

const EDGE_KIND: Record<string, NonNullable<ResearchSurfaceData['edges']>[number]['kind']> = {
  derives: 'derives', evidences: 'evidences', tests: 'tests',
  questions: 'questions', inspires: 'inspires', cites: 'cites',
}

/** Built-in presets are static bundle rows, so their wording is known here. */
const BUILTIN_AGENTS: Record<string, { role: string; description: string }> = {
  'werden-supervisor': { role: 'Auto', description: '统筹派活。不确定找谁时，先跟小准说。' },
  'werden-literature': { role: '文献情报', description: '检索、阅读和给结论标出处。' },
  'werden-figures': { role: '科研图表', description: '从真实数据制图，检查可读性并交付图表与脚本。' },
}

/**
 * Turn the bridge snapshot into the workbench data seam.
 * Returns `undefined` when the snapshot carries no topics, so the caller keeps
 * the labelled demo data instead of rendering an empty shell.
 */
export function surfaceDataFromSnapshot(value: unknown): ResearchSurfaceData | undefined {
  const snapshot = obj(value)
  const topics = list(snapshot.topics)
  if (!Array.isArray(snapshot.topics) || !Array.isArray(snapshot.presets)) return undefined

  const runningSessions = new Set(
    (Array.isArray(snapshot.runningSessionIds) ? snapshot.runningSessionIds : []).filter((id): id is string => typeof id === 'string' && id.length > 0),
  )
  const sessionUpdatedAt = obj(snapshot.sessionUpdatedAt)
  const bindings = list(snapshot.bindings).filter(b => b.state !== 'archived' && b.state !== 'pending').map(binding => {
    const id = text(binding.sessionId)
    const updatedAt = epoch(binding.updatedAt) ?? epoch(sessionUpdatedAt[id])
    const runtime = text(binding.runtime)
    const model = text(binding.model)
    return {
      id, preset: text(binding.presetId),
      title: text(binding.title), topicId: text(binding.topicId),
      running: runningSessions.has(id),
      ...(runtime && runtime !== 'dsh-native' ? { agentBrand: runtime } : {}),
      ...(model ? { model } : {}),
      ...(updatedAt !== undefined ? { updatedAt } : {}),
    }
  })
  const nodes = list(snapshot.nodes)
  const researchTopics = topics.map(topic => {
    const topicId = text(topic.id)
    return {
      id: topicId, title: text(topic.title), summary: text(topic.summary),
      nodes: nodes.filter(node => text(node.topicId) === topicId).flatMap(node => {
        const kind = NODE_KIND[text(node.kind)]
        if (!kind || kind === 'table') return []
        return [{ id: text(node.id), topicId, title: text(node.title), kind: kind as TopicNode['kind'],
          state: NODE_STATE[text(node.status)] ?? 'idle' }]
      }),
      sessions: bindings.filter(binding => binding.topicId === topicId)
        .sort((left, right) => (right.updatedAt ?? 0) - (left.updatedAt ?? 0))
        .map(binding => ({
          id: binding.id,
          title: binding.title,
          updatedLabel: formatSessionUpdatedLabel(binding.updatedAt),
          ...(binding.updatedAt !== undefined ? { updatedAt: binding.updatedAt } : {}),
          ...(binding.preset ? { agentId: binding.preset } : {}),
          ...(binding.agentBrand ? { agentBrand: binding.agentBrand } : {}),
          ...(binding.model ? { model: binding.model } : {}),
          ...(binding.running ? { running: true } : {}),
        })),
    }
  })

  const graphNodes: GraphNode[] = nodes.flatMap(node => {
    const kind = NODE_KIND[text(node.kind)]
    if (!kind) return []
    const position = obj(node.position)
    const subtype = text(node.subtype)
    const metaLabel = text(node.metaLabel)
    return [{ id: text(node.id), topicId: text(node.topicId), title: text(node.title), kind,
      state: NODE_STATE[text(node.status)] ?? 'idle',
      ...(subtype ? { subtype } : {}),
      ...(metaLabel ? { metaLabel } : {}),
      sharedTopics: list(node.sharedTopics).map(topic => ({ id: text(topic.id), title: text(topic.title) })),
      ...(typeof node.placementRevision === 'number' ? { placementRevision: node.placementRevision } : {}),
      x: typeof position.x === 'number' ? position.x : 0, y: typeof position.y === 'number' ? position.y : 0 }]
  })
  const canvases = list(snapshot.topicCanvases)
  if (typeof snapshot.topicId === 'string') canvases.push(snapshot)
  const edges: NonNullable<ResearchSurfaceData['edges']> = []
  for (const canvas of canvases) {
    const topicId = text(canvas.topicId)
    const placed = graphNodes.filter(node => node.topicId === topicId)
    const left = placed.length ? Math.min(...placed.map(node => node.x)) : 0
    const top = placed.length ? Math.min(...placed.map(node => node.y)) : 0
    for (const [index, ghost] of list(canvas.ghostObjects).entries()) {
      const kind = NODE_KIND[text(ghost.kind)]
      if (!kind) continue
      graphNodes.push({ id: text(ghost.objectId), topicId, title: text(ghost.title), kind, state: 'idle',
        x: left - 290, y: top + index * 130,
        ghost: { topicId: text(ghost.originTopicId), topicTitle: text(ghost.originTopicTitle) } } as GraphNode)
    }
    for (const edge of list(canvas.edges)) {
      const kind = EDGE_KIND[text(edge.relation)]
      if (!kind) continue
      edges.push({ id: text(edge.id), source: text(edge.fromNodeId), target: text(edge.toNodeId), kind,
        topicId, crossTopic: edge.crossTopic === true } as NonNullable<ResearchSurfaceData['edges']>[number])
    }
  }
  if (!canvases.length) {
    const keys = new Set(graphNodes.map(node => node.id))
    for (const edge of list(snapshot.edges)) {
      const kind = EDGE_KIND[text(edge.relation)], source = text(edge.fromNodeId), target = text(edge.toNodeId)
      if (kind && keys.has(source) && keys.has(target)) edges.push({ id: text(edge.id), source, target, kind })
    }
  }
  for (const edge of list(snapshot.topicEdges)) {
    const shared = Array.isArray(edge.sharedObjectIds) ? edge.sharedObjectIds.filter((id): id is string => typeof id === 'string') : []
    const crossCount = Array.isArray(edge.crossEdgeIds) ? edge.crossEdgeIds.length : 0
    const label = [shared.length ? `共享 ${shared.length} 项` : '', crossCount ? `跨课题关系 ${crossCount} 条` : ''].filter(Boolean).join(' · ')
    edges.push({ id: text(edge.id), source: text(edge.fromTopicId), target: text(edge.toTopicId), kind: 'inspires', label,
      objectIds: [...new Set([...shared, ...(Array.isArray(edge.crossObjectIds) ? edge.crossObjectIds.filter((id): id is string => typeof id === 'string') : [])])] } as NonNullable<ResearchSurfaceData['edges']>[number])
  }
  const agents = list(snapshot.presets)
    .filter(preset => preset.enabled !== false)
    .map(preset => {
      const id = text(preset.id)
      const builtin = BUILTIN_AGENTS[id]
      return {
        id,
        name: text(preset.title) || id,
        role: builtin?.role ?? '',
        kind: id === 'werden-supervisor' ? ('auto' as const) : builtin ? ('specialist' as const) : ('custom' as const),
        description: builtin?.description ?? '',
      }
    })

  const materials = mapSnapshotMaterials(snapshot.materials, researchTopics[0]?.id ?? '')
  const glossaryTerms = mapSnapshotGlossary(snapshot.glossaryTerms)
  const papers = mapSnapshotPapers(snapshot.papers)
  const experiments = mapSnapshotExperiments(snapshot.experiments)
  const textMaterials = mapSnapshotTextMaterials(snapshot.textMaterials)
  const autoOrganize = mapSnapshotAutoOrganize(snapshot.autoOrganize)
  const rawLandscape = snapshot.experimentLandscape !== null && typeof snapshot.experimentLandscape === 'object'
    ? (snapshot.experimentLandscape as ExperimentLandscape)
    : undefined
  const rawRet = snapshot.retrieval !== null && typeof snapshot.retrieval === 'object' ? obj(snapshot.retrieval) : null
  const retrieval: ResearchSurfaceData['retrieval'] = rawRet
    ? {
        mode: rawRet.mode === 'semantic' || rawRet.mode === 'image' ? rawRet.mode : 'keyword',
        degraded: Boolean(rawRet.degraded),
        ...(text(rawRet.reason) ? { reason: text(rawRet.reason) } : {}),
      }
    : undefined
  const rawQc =
    snapshot.questionCanvas !== null && typeof snapshot.questionCanvas === 'object' && !Array.isArray(snapshot.questionCanvas)
      ? (snapshot.questionCanvas as NonNullable<ResearchSurfaceData['questionCanvas']>)
      : undefined

  const runningAgentIds = Array.isArray(snapshot.runningAgentIds)
    ? snapshot.runningAgentIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
    : undefined
  const account = mapSnapshotAccount(snapshot.account)
  const firstRunObj = snapshot.firstRun && typeof snapshot.firstRun === 'object' && !Array.isArray(snapshot.firstRun)
    ? obj(snapshot.firstRun)
    : null
  const rawFirstRun: ResearchSurfaceData['firstRunState'] =
    firstRunObj &&
    typeof firstRunObj.completed === 'boolean' &&
    typeof firstRunObj.deferred === 'boolean' &&
    (firstRunObj.lastStage === 'showcase' ||
      firstRunObj.lastStage === 'setup' ||
      firstRunObj.lastStage === 'profile' ||
      firstRunObj.lastStage === 'topic') &&
    typeof firstRunObj.profileConfirmed === 'boolean'
      ? {
          completed: firstRunObj.completed,
          deferred: firstRunObj.deferred,
          lastStage: firstRunObj.lastStage,
          completedAt: typeof firstRunObj.completedAt === 'number' ? firstRunObj.completedAt : null,
          deferredAt: typeof firstRunObj.deferredAt === 'number' ? firstRunObj.deferredAt : null,
          profileConfirmed: firstRunObj.profileConfirmed,
        }
      : undefined

  return {
    ...(Number.isSafeInteger(snapshot.cursor) && Number(snapshot.cursor) >= 0 ? { eventCursor: Number(snapshot.cursor) } : {}),
    ...(account !== undefined ? { account } : {}),
    ...(rawFirstRun !== undefined ? { firstRunState: rawFirstRun } : {}),
    topics: researchTopics,
    sessionPresets: Object.fromEntries(bindings.map(b=>[b.id,b.preset])),
    ...(runningAgentIds !== undefined ? { runningAgentIds } : {}),
    graphNodes,
    edges,
    ...(agents.length > 0 ? { agents } : {}),
    ...(materials !== undefined ? { materials } : {}),
    ...(glossaryTerms !== undefined ? { glossaryTerms } : {}),
    ...(papers !== undefined ? { papers } : {}),
    ...(experiments !== undefined ? { experiments } : {}),
    ...(rawLandscape !== undefined ? { experimentLandscape: rawLandscape } : {}),
    ...(textMaterials !== undefined ? { textMaterials } : {}),
    ...(autoOrganize !== undefined ? { autoOrganize } : {}),
    ...(retrieval !== undefined ? { retrieval } : {}),
    ...(rawQc !== undefined ? { questionCanvas: rawQc } : {}),
    // Demo inspirations point at demo topic ids; with real topics they would
    // open nothing. Skills and checks stay on demo until their host routes exist.
    inspirations: [],
  }
}

/**
 * Read the owner snapshot. Any failure (offline bridge row, non-owner request,
 * non-JSON body, timeout) resolves to `undefined`; the caller then keeps the
 * visible demo degradation instead of pretending the data arrived.
 */
export async function loadSurfaceData(fetchImpl: typeof fetch | undefined = globalThis.fetch, signal?: AbortSignal): Promise<ResearchSurfaceData | undefined> {
  if (fetchImpl === undefined || signal?.aborted) return undefined
  const controller = new AbortController()
  const abort = () => controller.abort()
  signal?.addEventListener('abort', abort, { once: true })
  const timer = setTimeout(abort, SNAPSHOT_TIMEOUT_MS)
  try {
    const response = await fetchImpl(SNAPSHOT_ROUTE, {
      method: 'GET',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    })
    if (!response.ok) return undefined
    return surfaceDataFromSnapshot(await response.json())
  } catch (_unavailable) {
    // Offline bridge row, refused owner, timeout and non-JSON bodies all mean
    // "no real data"; the workbench keeps its labelled demo modules.
    return undefined
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
  }
}

async function apiJson<T>(
  route: string,
  options: { method?: 'GET' | 'POST' | 'PUT' | 'PATCH'; body?: unknown; signal?: AbortSignal; fetchImpl?: typeof fetch } = {},
): Promise<T> {
  const fetchFn = options.fetchImpl ?? globalThis.fetch
  const hasBody = options.body !== undefined && options.method !== 'GET'
  const res = await fetchFn(`/werden/api/${route}`, {
    method: options.method ?? (hasBody ? 'POST' : 'GET'),
    credentials: 'same-origin',
    headers: { Accept: 'application/json', ...(hasBody ? { 'Content-Type': 'application/json' } : {}) },
    ...(hasBody ? { body: JSON.stringify(options.body) } : {}),
    ...(options.signal ? { signal: options.signal } : {}),
  })
  if (!res.ok) {
    const err = (await res.json().catch(() => null)) as { message?: string; code?: string } | null
    throw new Error(err?.message ?? `Bridge HTTP ${res.status}`)
  }
  return (await res.json()) as T
}

export const SNAPSHOT_REFRESH_EVENT_RE =
  /^(?:account-|ingest-updated|digup-|topic-|node-|object-|placement-|edge-|canvas-|question-canvas-|material-|paper-|figure-|text-materials-|experiment-|experiment\.v2\.|knowledge-|parse-request-settled|binding-|run-|agent-activity$|specialist-report$|turn\/(?:end|error)$|session-(?:status|retitled|bound|activated|renamed|archived)$)/

export async function watchLibraryUpdates(cursor: number, signal: AbortSignal, refresh: (progress?: ResearchSurfaceData['downloadProgress']) => Promise<void>, fetchImpl: typeof fetch = globalThis.fetch): Promise<void> {
  let after = cursor
  while (!signal.aborted) {
    try {
      const batch = await apiJson<{cursor: number; events: {type: string; payload?: unknown}[]}>(`events?after=${after}&waitMs=20000`, { fetchImpl, signal })
      if (!Number.isSafeInteger(batch.cursor) || batch.cursor < after || !Array.isArray(batch.events)) throw new Error('INVALID_EVENT_BATCH')
      if (!signal.aborted && batch.events.some(e => SNAPSHOT_REFRESH_EVENT_RE.test(e.type) ||
        (e.type === 'session-message' && ['todo/write', 'turn/end', 'turn/error', 'specialist-report'].includes(text(obj(e.payload).eventType))))) {
        const p = obj(batch.events.filter(e => e.type === 'digup-model-progress').at(-1)?.payload)
        const bytes = p.bytes
        const total = p.total
        await refresh(typeof p.name === 'string' && typeof bytes === 'number' && typeof total === 'number'
          && Number.isSafeInteger(bytes) && Number.isSafeInteger(total) && bytes >= 0 && bytes <= total
          ? {name:p.name, bytes, total} : undefined)
      }
      after = batch.cursor
    } catch (error) {
      if (signal.aborted) return
      await new Promise<void>(resolve => {
        const finish = () => { clearTimeout(timer); signal.removeEventListener('abort', finish); resolve() }
        const timer = setTimeout(finish, 2000)
        signal.addEventListener('abort', finish, { once: true })
      })
    }
  }
}

export function createWerdenApiClient(fetchImpl: typeof fetch = globalThis.fetch) {
  return {
    enrichMaterial: (materialId: string, signal?: AbortSignal) =>
      apiJson<Record<string, unknown>>(`materials/${encodeURIComponent(materialId)}/enrich`, { method: 'POST', body: {}, fetchImpl, ...(signal ? { signal } : {}) }),
    askMaterialQuestion: (
      materialId: string,
      question: string,
      signal?: AbortSignal,
      history?: readonly { role: 'user' | 'assistant'; content: string }[],
    ) =>
      apiJson<{ answer: string; degraded?: boolean; reason?: string }>(
        `materials/${encodeURIComponent(materialId)}/qa`,
        {
          method: 'POST',
          body: { question, ...(history && history.length > 0 ? { history } : {}) },
          fetchImpl,
          ...(signal ? { signal } : {}),
        },
      ),
    distillMaterialQa: (materialId: string, payload: { requestKey: string; questionSummary: string; distilledZh: string }, signal?: AbortSignal) =>
      apiJson<{ material: Record<string, unknown>; deduplicated: boolean }>(`materials/${encodeURIComponent(materialId)}/qa-distill`, { method: 'POST', body: payload, fetchImpl, ...(signal ? { signal } : {}) }),
    patchMaterial: (materialId: string, patch: Record<string, unknown>, signal?: AbortSignal) =>
      apiJson<Record<string, unknown>>(`materials/${encodeURIComponent(materialId)}`, { method: 'PATCH', body: patch, fetchImpl, ...(signal ? { signal } : {}) }),
    fetchPaperReader: (paperId: string, signal?: AbortSignal) =>
      apiJson<Record<string, unknown>>(`papers/${encodeURIComponent(paperId)}/reader`, { method: 'GET', fetchImpl, ...(signal ? { signal } : {}) }),
    curatePaperText: (paperId: string, body: Record<string, unknown> = {}, signal?: AbortSignal) =>
      apiJson<{ paperId: string; parseId: string; entries: TextMaterialRow[] }>(`papers/${encodeURIComponent(paperId)}/text-materials/curate`, { method: 'POST', body, fetchImpl, ...(signal ? { signal } : {}) }),
    recallTextMaterials: (query: { sectionTag?: string; intentTag?: string; topicTag?: string; q?: string; paperId?: string; limit?: number } = {}, signal?: AbortSignal) => {
      const params = new URLSearchParams()
      if (query.sectionTag) params.set('sectionTag', query.sectionTag)
      if (query.intentTag) params.set('intentTag', query.intentTag)
      if (query.topicTag) params.set('topicTag', query.topicTag)
      if (query.q) params.set('q', query.q)
      if (query.paperId) params.set('paperId', query.paperId)
      if (query.limit !== undefined) params.set('limit', String(query.limit))
      const qs = params.toString()
      return apiJson<{ entries: TextMaterialRow[] }>(qs ? `text-materials/recall?${qs}` : 'text-materials/recall', { method: 'GET', fetchImpl, ...(signal ? { signal } : {}) })
    },
    fetchWritingDraft: (draftId: string, signal?: AbortSignal) =>
      apiJson<Record<string, unknown>>(`writing/drafts/${encodeURIComponent(draftId)}`, { method: 'GET', fetchImpl, ...(signal ? { signal } : {}) }),
    saveWritingDraft: (draftId: string, payload: { title?: string; content: string; topicId?: string }, signal?: AbortSignal) =>
      apiJson<Record<string, unknown>>(`writing/drafts/${encodeURIComponent(draftId)}`, { method: 'PUT', body: payload, fetchImpl, ...(signal ? { signal } : {}) }),
    recallWriting: (payload: { draftText: string; sectionTag?: string; intentTag?: string; topicTags?: readonly string[]; limit?: number }, signal?: AbortSignal) =>
      apiJson<{ sentenceProvenance: Array<{ index: number; draftSentence: string; matchedEntries: TextMaterialRow[] }> }>('writing/recall', { method: 'POST', body: payload, fetchImpl, ...(signal ? { signal } : {}) }),
    listExperiments: (query: { dataset?: string; metricName?: string; tag?: string; publishedYm?: string; q?: string } = {}, signal?: AbortSignal) => {
      const params = new URLSearchParams()
      if (query.dataset) params.set('dataset', query.dataset)
      if (query.metricName) params.set('metricName', query.metricName)
      if (query.tag) params.set('tag', query.tag)
      if (query.publishedYm) params.set('publishedYm', query.publishedYm)
      if (query.q) params.set('q', query.q)
      const qs = params.toString()
      return apiJson<{ entries: ExperimentRow[]; landscape: ExperimentLandscape }>(qs ? `experiments?${qs}` : 'experiments', { method: 'GET', fetchImpl, ...(signal ? { signal } : {}) })
    },
    createExperiment: (payload: Record<string, unknown>, signal?: AbortSignal) =>
      apiJson<ExperimentRow>('experiments', { method: 'POST', body: payload, fetchImpl, ...(signal ? { signal } : {}) }),
    updateExperimentTags: (entryId: string, tags: readonly string[], signal?: AbortSignal) =>
      apiJson<ExperimentRow>(`experiments/${encodeURIComponent(entryId)}`, { method: 'PATCH', body: { tags }, fetchImpl, ...(signal ? { signal } : {}) }),
    compareExperiments: (payload: Record<string, unknown>, signal?: AbortSignal) =>
      apiJson<{ rows: Record<string, unknown>[] }>('experiments/compare', { method: 'POST', body: payload, fetchImpl, ...(signal ? { signal } : {}) }),
    fetchAutoOrganizeStatus: (signal?: AbortSignal) =>
      apiJson<{ status: AutoOrganizeDto }>('auto-organize/status', { method: 'GET', fetchImpl, ...(signal ? { signal } : {}) }),
    triggerAutoOrganizeScan: (paperId?: string, signal?: AbortSignal) =>
      apiJson<{ status: AutoOrganizeDto }>('auto-organize/scan', { method: 'POST', body: paperId ? { paperId } : {}, fetchImpl, ...(signal ? { signal } : {}) }),
    importPapers: (
      payload: {
        topicId?: string
        files?: readonly { filename: string; pdfBase64: string; title?: string }[]
        identifiers?: readonly string[]
      },
      signal?: AbortSignal,
    ) =>
      apiJson<{
        importedCount: number
        pdfSavedCount: number
        results: readonly { input: string; ok: boolean; paperId?: string; title?: string; hasPdf: boolean; error?: string }[]
        autoOrganize?: AutoOrganizeDto
      }>('papers/import', { method: 'POST', body: payload, fetchImpl, ...(signal ? { signal } : {}) }),
    fetchQuestionCanvas: (topicId?: string, signal?: AbortSignal) => {
      const qs = topicId ? `?topicId=${encodeURIComponent(topicId)}` : ''
      return apiJson<NonNullable<ResearchSurfaceData['questionCanvas']>>(`question-canvas${qs}`, { method: 'GET', fetchImpl, ...(signal ? { signal } : {}) })
    },
    acceptQuestionProposal: (proposalId: string, payload: { focusTier?: string; resolveStale?: boolean } = {}, signal?: AbortSignal) =>
      apiJson<Record<string, unknown>>(`question-canvas/proposals/${encodeURIComponent(proposalId)}/accept`, { method: 'POST', body: payload, fetchImpl, ...(signal ? { signal } : {}) }),
    rejectQuestionProposal: (proposalId: string, signal?: AbortSignal) =>
      apiJson<Record<string, unknown>>(`question-canvas/proposals/${encodeURIComponent(proposalId)}/reject`, { method: 'POST', body: {}, fetchImpl, ...(signal ? { signal } : {}) }),
    setQuestionFocusTier: (questionId: string, focusTier: string, shelvedReason?: string, signal?: AbortSignal) =>
      apiJson<Record<string, unknown>>(`question-canvas/questions/${encodeURIComponent(questionId)}/focus`, { method: 'PATCH', body: { focusTier, ...(shelvedReason ? { shelvedReason } : {}) }, fetchImpl, ...(signal ? { signal } : {}) }),
  }
}
