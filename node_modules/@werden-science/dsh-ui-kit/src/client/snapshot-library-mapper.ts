import type {
  ResearchAutoOrganizeStatus,
  ResearchCustomPurposeTagRecord,
  ResearchExperimentEntry,
  ResearchExperimentLandscape,
  ResearchFigureAnalysisCandidate,
  ResearchFigureAnalysisSourceRef,
  ResearchFigureAnalysisState,
  ResearchFigurePurposeL1,
  ResearchFigurePurposeTag,
  ResearchGlossaryTerm,
  ResearchMaterial,
  ResearchMigrationStatus,
  ResearchPaper,
  ResearchPublicationKind,
  ResearchPublishedPrecision,
  ResearchTextMaterialEntry,
} from './registry/blocks/agent-ui/research-workbench/research-types.ts'

type Json = Record<string, unknown>
const obj = (v: unknown): Json => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {})
const list = (v: unknown): Json[] =>
  Array.isArray(v) ? (v.filter(item => item !== null && typeof item === 'object') as Json[]) : []
const text = (v: unknown): string => (typeof v === 'string' ? v : '')
const strList = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((item): item is string => typeof item === 'string' && item.trim().length > 0) : []

const PAPER_TYPES = new Set<NonNullable<ResearchMaterial['paperType']>>(['survey', 'method', 'benchmark', 'system', 'other'])
const TAXONOMIES = new Set<NonNullable<ResearchMaterial['figureTaxonomy']>>([
  'architecture', 'benchmark_bar', 'result_table', 'method_table', 'ablation_curve',
  'qualitative', 'evolution_timeline', 'taxonomy_tree', 'hardware_setup', 'dataset_sample', 'other',
])
const AUTO_STAGES = new Set<ResearchAutoOrganizeStatus['stage']>(['idle', 'scanning', 'parsing', 'figures', 'texts', 'experiments'])
const PURPOSE_L1S = new Set<ResearchFigurePurposeL1>([
  'background_problem', 'method_system', 'data_setup', 'results_comparison', 'validation_analysis', 'limitations_failure',
])
const PUB_KINDS = new Set<ResearchPublicationKind>(['journal', 'conference', 'workshop', 'preprint', 'unknown'])
const PRECISIONS = new Set<ResearchPublishedPrecision>(['month', 'year', 'unknown'])
const MIGRATION_STATUSES = new Set<ResearchMigrationStatus>(['v3_ready', 'legacy_pending'])
const ANALYSIS_STATES = new Set<ResearchFigureAnalysisState>([
  'idle', 'queued', 'running', 'done', 'done_no_addition', 'failed', 'unconfigured',
])
const GLOSSARY_SOURCES = new Set<ResearchGlossaryTerm['sourceType']>([
  'baidu_baike', 'paper_context', 'table_notes', 'ai_global', 'public_reference', 'user_manual',
])

type StructuredSection = NonNullable<ResearchMaterial['structuredTranslation']>['sections'][number]

function mapSections(raw: unknown): StructuredSection[] {
  return list(raw).flatMap(sec => {
    const sourceText = text(sec.sourceText)
    const zhText = text(sec.zhText)
    if (!sourceText && !zhText) return []
    const children = mapSections(sec.children)
    return [{ label: text(sec.label) || '区域', sourceText, zhText, ...(children.length ? { children } : {}) }]
  })
}

function mapPurposeTag(raw: unknown): ResearchFigurePurposeTag | undefined {
  const rec = obj(raw)
  const l1 = text(rec.l1) as ResearchFigurePurposeL1
  const l2 = text(rec.l2).trim()
  return PURPOSE_L1S.has(l1) && l2 ? { l1, l2 } : undefined
}

function mapAnalysisSources(raw: unknown): ResearchFigureAnalysisSourceRef[] {
  return list(raw).flatMap(s => {
    const kind = text(s.kind)
    if (kind !== 'caption' && kind !== 'sentence' && kind !== 'table_notes' && kind !== 'table_cell' && kind !== 'ocr') {
      return []
    }
    return [{
      kind,
      ...(typeof s.page === 'number' || s.page === null ? { page: s.page } : {}),
      ...(text(s.sentenceId) ? { sentenceId: text(s.sentenceId) } : {}),
      ...(text(s.label) ? { label: text(s.label) } : {}),
      ...(text(s.quote) ? { quote: text(s.quote) } : {}),
    }]
  })
}

function mapCandidate(raw: unknown): ResearchFigureAnalysisCandidate | undefined {
  const c = obj(raw)
  const candidateId = text(c.candidateId)
  if (!candidateId) return undefined
  const de = obj(c.deepExplanation)
  const purposePrimary = mapPurposeTag(c.purposePrimary)
  const purposeSecondary = list(c.purposeSecondary).map(mapPurposeTag).filter((x): x is ResearchFigurePurposeTag => x !== undefined)
  const sources = mapAnalysisSources(c.sources)
  const adoptedSegments = strList(c.adoptedSegments)
  const keyTakeaways = strList(de.keyTakeaways)
  return {
    candidateId,
    generatedAt: typeof c.generatedAt === 'number' ? c.generatedAt : 0,
    ...(text(c.model) ? { model: text(c.model) } : {}),
    ...(text(c.summaryTitleZh) ? { summaryTitleZh: text(c.summaryTitleZh) } : {}),
    ...(purposePrimary ? { purposePrimary } : {}),
    ...(purposeSecondary.length > 0 ? { purposeSecondary } : {}),
    ...(text(c.purposeReasonZh) ? { purposeReasonZh: text(c.purposeReasonZh) } : {}),
    ...(text(de.summaryZh) || keyTakeaways.length > 0
      ? { deepExplanation: { summaryZh: text(de.summaryZh), ...(keyTakeaways.length > 0 ? { keyTakeaways } : {}) } }
      : {}),
    ...(sources.length > 0 ? { sources } : {}),
    ...(adoptedSegments.length > 0 ? { adoptedSegments } : {}),
  }
}

export function mapMaterialRecord(raw: unknown, fallbackTopicId = ''): ResearchMaterial | undefined {
  const m = obj(raw)
  const id = text(m.materialId) || text(m.id)
  if (!id) return undefined
  const kindRaw = text(m.kind)
  const kind: ResearchMaterial['kind'] = kindRaw === 'table' || kindRaw === 'method' ? kindRaw : 'figure'
  const pType = text(m.paperType) as NonNullable<ResearchMaterial['paperType']>
  const fTax = (text(m.figureTaxonomy) || text(m.figureType)) as NonNullable<ResearchMaterial['figureTaxonomy']>
  const pubKind = text(m.publicationKind) as ResearchPublicationKind
  const precision = text(m.publishedPrecision) as ResearchPublishedPrecision
  const migStatus = text(m.migrationStatus) as ResearchMigrationStatus
  const analysisState = text(m.analysisState) as ResearchFigureAnalysisState
  const aspectRaw = text(m.aspect)
  const aspect: ResearchMaterial['aspect'] =
    aspectRaw === 'tall' || aspectRaw === 'wide' || aspectRaw === 'square' || aspectRaw === 'medium' ? aspectRaw : undefined
  const topicIds = strList(m.topicIds)
  const imageName = text(m.imageName)
  const imageSrc = imageName ? `/werden/api/materials/${encodeURIComponent(id)}/image` : text(m.imageSrc)
  const ocrBlocks = list(m.ocrBlocks).flatMap(b => {
    const bbox = Array.isArray(b.bbox) && b.bbox.length === 4 && b.bbox.every(n => typeof n === 'number')
      ? (b.bbox as [number, number, number, number]) : null
    const blockText = text(b.text)
    return bbox && blockText ? [{ id: text(b.id) || blockText, text: blockText, bbox }] : []
  })
  const stObj = obj(m.structuredTranslation)
  const stSections = mapSections(stObj.sections)
  const tnObj = obj(m.tableNotes)
  const notesOriginal = text(tnObj.notesOriginal)
  const notesZh = text(tnObj.notesZh)
  const abbreviations = list(tnObj.abbreviations).flatMap(a => {
    const abbr = text(a.abbr)
    const expansionEn = text(a.expansionEn)
    return abbr && expansionEn ? [{ abbr, expansionEn, ...(text(a.expansionZh) ? { expansionZh: text(a.expansionZh) } : {}) }] : []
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
  const keyTakeaways = strList(deObj.keyTakeaways)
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
  const purposePrimary =
    mapPurposeTag(m.purposePrimary) ??
    mapPurposeTag({ l1: m.purposeL1, l2: m.purposeL2 })
  const purposeSecondary = list(m.purposeSecondary).map(mapPurposeTag).filter((x): x is ResearchFigurePurposeTag => x !== undefined)
  const analysisCandidate = mapCandidate(m.analysisCandidate)
  const analysisSources = mapAnalysisSources(m.analysisSources)
  const summaryTitleZh = text(m.summaryTitleZh).trim() || text(m.summaryTagZh).trim()
  const manualTags = strList(m.manualTags)
  const effectiveDomains = strList(m.effectiveDomains)
  const domainOverrides = strList(m.domainOverrides)
  const caption = text(m.caption) || text(m.captionEn)

  return {
    id,
    ...(text(m.paperId) ? { paperId: text(m.paperId) } : {}),
    title: summaryTitleZh || text(m.title) || id,
    kind,
    caption,
    ...(text(m.captionZh) ? { captionZh: text(m.captionZh) } : {}),
    ...(text(m.summaryTagZh) ? { summaryTagZh: text(m.summaryTagZh) } : {}),
    ...(summaryTitleZh ? { summaryTitleZh } : {}),
    ...(m.summaryLocked === true ? { summaryLocked: true } : {}),
    ...(PAPER_TYPES.has(pType) ? { paperType: pType } : {}),
    ...(TAXONOMIES.has(fTax) ? { figureTaxonomy: fTax } : {}),
    ...(text(m.venueAbbr) ? { venueAbbr: text(m.venueAbbr) } : {}),
    ...(text(m.venueFull) ? { venueFull: text(m.venueFull) } : {}),
    ...(text(m.venueAbbr) || text(m.venue) ? { venue: text(m.venueAbbr) || text(m.venue) } : {}),
    ...(PUB_KINDS.has(pubKind) ? { publicationKind: pubKind } : {}),
    ...(text(m.publishedYm) ? { publishedYm: text(m.publishedYm) } : {}),
    ...(PRECISIONS.has(precision) ? { publishedPrecision: precision } : {}),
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
    ...(analysisCandidate ? { analysisCandidate } : {}),
    ...(ANALYSIS_STATES.has(analysisState) ? { analysisState } : {}),
    ...(text(m.analysisModel) ? { analysisModel: text(m.analysisModel) } : {}),
    ...(analysisSources.length > 0 ? { analysisSources } : {}),
    ...(MIGRATION_STATUSES.has(migStatus) ? { migrationStatus: migStatus } : {}),
    ...(typeof m.starred === 'boolean' ? { starred: m.starred } : {}),
    ...(manualTags.length > 0 ? { manualTags } : {}),
    topicId: topicIds[0] ?? (text(m.topicId) || fallbackTopicId),
    ...(typeof m.page === 'number' ? { page: m.page } : {}),
    ...(text(m.paperTitle) ? { paperTitle: text(m.paperTitle) } : {}),
    ...(aspect ? { aspect } : {}),
    ...(imageSrc ? { imageSrc } : {}),
    ...(ocrBlocks.length > 0 ? { ocrBlocks } : {}),
    ...(stSections.length > 0 ? { structuredTranslation: { hasDenseText: Boolean(stObj.hasDenseText), ...(text(stObj.titleZh) ? { titleZh: text(stObj.titleZh) } : {}), sections: stSections } } : {}),
    ...(notesOriginal || notesZh || abbreviations.length > 0
      ? { tableNotes: { notesOriginal, ...(notesZh ? { notesZh } : {}), ...(abbreviations.length > 0 ? { abbreviations } : {}) } }
      : {}),
    ...(summaryZh || metricDirections.length > 0 || keyTakeaways.length > 0 || deObj.degraded === true
      ? {
          deepExplanation: {
            summaryZh,
            ...(keyTakeaways.length > 0 ? { keyTakeaways } : {}),
            ...(metricDirections.length > 0 ? { metricDirections } : {}),
            ...(deObj.degraded === true ? { degraded: true } : {}),
            ...(degradedReason ? { reason: degradedReason } : {}),
          },
        }
      : {}),
    ...(qaInsights.length > 0 ? { qaInsights } : {}),
  }
}

export interface LiveLibrarySnapshotSlice {
  papers?: ResearchPaper[]
  materials?: ResearchMaterial[]
  glossaryTerms?: ResearchGlossaryTerm[]
  customPurposeTags?: ResearchCustomPurposeTagRecord[]
  experiments?: ResearchExperimentEntry[]
  experimentLandscape?: ResearchExperimentLandscape
  textMaterials?: ResearchTextMaterialEntry[]
  autoOrganize?: ResearchAutoOrganizeStatus
}

export function mapLiveLibrarySnapshot(raw: unknown, fallbackTopicId = 'topic-default'): LiveLibrarySnapshotSlice {
  const root = obj(raw)
  const out: LiveLibrarySnapshotSlice = {}

  if (Array.isArray(root.papers)) {
    out.papers = list(root.papers).flatMap(p => {
      const id = text(p.paperId) || text(p.id)
      const title = text(p.title)
      if (!id || !title) return []
      const authors = Array.isArray(p.authors)
        ? p.authors.filter((a): a is string => typeof a === 'string').join(', ')
        : text(p.authors)
      const stageRaw = text(p.stage)
      const stage: ResearchPaper['stage'] = stageRaw === 'ready' || stageRaw === 'needs-parse' ? stageRaw : 'needs-fulltext'
      const pType = text(p.paperType) as NonNullable<ResearchPaper['paperType']>
      const pubKind = text(p.publicationKind) as ResearchPublicationKind
      const precision = text(p.publishedPrecision) as ResearchPublishedPrecision
      const migStatus = text(p.migrationStatus) as ResearchMigrationStatus
      const domains = strList(p.domains)
      const venueAbbr = text(p.venueAbbr).trim()
      const venueRaw = text(p.venue).trim()
      return [{
        id,
        title,
        authors: authors || '作者待补充',
        venue: venueAbbr || venueRaw,
        ...(venueAbbr ? { venueAbbr } : {}),
        ...(text(p.venueFull) ? { venueFull: text(p.venueFull) } : {}),
        ...(PUB_KINDS.has(pubKind) ? { publicationKind: pubKind } : {}),
        ...(text(p.publishedYm) ? { publishedYm: text(p.publishedYm) } : {}),
        ...(PRECISIONS.has(precision) ? { publishedPrecision: precision } : {}),
        ...(text(p.volumeYm) ? { volumeYm: text(p.volumeYm) } : {}),
        ...(text(p.preprintYm) ? { preprintYm: text(p.preprintYm) } : {}),
        ...(domains.length > 0 ? { domains } : {}),
        ...(p.domainsLocked === true ? { domainsLocked: true } : {}),
        ...(MIGRATION_STATUSES.has(migStatus) ? { migrationStatus: migStatus } : {}),
        ...(typeof p.year === 'number' ? { year: p.year } : {}),
        stage,
        // Pass bridge projection through; never infer from `stage`.
        hasPdf: p.hasPdf === true,
        topicIds: strList(p.topicIds),
        ...(PAPER_TYPES.has(pType) ? { paperType: pType } : {}),
      } as ResearchPaper]
    })
  }

  if (Array.isArray(root.materials)) {
    out.materials = list(root.materials).flatMap(m => {
      const mapped = mapMaterialRecord(m, fallbackTopicId)
      return mapped ? [mapped] : []
    })
  }

  if (Array.isArray(root.glossaryTerms)) {
    out.glossaryTerms = list(root.glossaryTerms).flatMap(t => {
      const termKey = text(t.termKey)
      const canonicalTerm = text(t.canonicalTerm)
      const zhExplanation = text(t.zhExplanation)
      if (!termKey || !canonicalTerm || !zhExplanation) return []
      const srcRaw = text(t.sourceType) as ResearchGlossaryTerm['sourceType']
      return [{
        termKey,
        canonicalTerm,
        ...(strList(t.aliases).length > 0 ? { aliases: strList(t.aliases) } : {}),
        zhShortTitle: text(t.zhShortTitle) || canonicalTerm,
        zhExplanation,
        ...(text(t.englishFullName) ? { englishFullName: text(t.englishFullName) } : {}),
        ...(text(t.formula) ? { formula: text(t.formula) } : {}),
        ...(text(t.sourceLabel) ? { sourceLabel: text(t.sourceLabel) } : {}),
        ...(text(t.sourceUrl) ? { sourceUrl: text(t.sourceUrl) } : {}),
        sourceType: GLOSSARY_SOURCES.has(srcRaw) ? srcRaw : 'paper_context',
        baiduUrl: text(t.baiduUrl) || `https://baike.baidu.com/item/${encodeURIComponent(canonicalTerm)}`,
        ...(text(t.sourcePaperTitle) ? { sourcePaperTitle: text(t.sourcePaperTitle) } : {}),
      }]
    })
  }

  if (Array.isArray(root.customPurposeTags)) {
    out.customPurposeTags = list(root.customPurposeTags).flatMap(tag => {
      const tagId = text(tag.tagId)
      const l1 = text(tag.l1) as ResearchFigurePurposeL1
      const l2 = text(tag.l2).trim()
      return tagId && PURPOSE_L1S.has(l1) && l2 ? [{ tagId, l1, l2, createdAt: typeof tag.createdAt === 'number' ? tag.createdAt : 0 }] : []
    })
  }

  if (Array.isArray(root.experiments)) out.experiments = root.experiments as ResearchExperimentEntry[]
  if (root.experimentLandscape && typeof root.experimentLandscape === 'object') {
    out.experimentLandscape = root.experimentLandscape as ResearchExperimentLandscape
  }
  if (Array.isArray(root.textMaterials)) out.textMaterials = root.textMaterials as ResearchTextMaterialEntry[]
  if (root.autoOrganize && typeof root.autoOrganize === 'object') {
    const ao = obj(root.autoOrganize)
    const st = text(ao.stage) as ResearchAutoOrganizeStatus['stage']
    out.autoOrganize = {
      enabled: ao.enabled !== false,
      running: Boolean(ao.running),
      stage: AUTO_STAGES.has(st) ? st : 'idle',
      totalPdfPapers: typeof ao.totalPdfPapers === 'number' ? Math.max(0, Math.trunc(ao.totalPdfPapers)) : 0,
      completedPapers: typeof ao.completedPapers === 'number' ? Math.max(0, Math.trunc(ao.completedPapers)) : 0,
      queuedPapers: typeof ao.queuedPapers === 'number' ? Math.max(0, Math.trunc(ao.queuedPapers)) : 0,
      failedPapers: typeof ao.failedPapers === 'number' ? Math.max(0, Math.trunc(ao.failedPapers)) : 0,
      currentPaperId: text(ao.currentPaperId) || null,
      currentPaperTitle: text(ao.currentPaperTitle) || null,
      lastError: text(ao.lastError) || null,
      updatedAt: typeof ao.updatedAt === 'number' ? ao.updatedAt : 0,
    }
  }
  return out
}
