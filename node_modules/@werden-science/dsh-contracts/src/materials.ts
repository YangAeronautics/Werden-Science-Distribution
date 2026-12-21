import type { Context } from '@deepseek-ai/cordis'

export type MaterialViewMode = 'overview' | 'benchmark' | 'custom' | 'compare'

export const PAPER_CATEGORIES = Object.freeze([
  'survey',
  'method',
  'benchmark',
  'system',
  'other',
] as const)

export type PaperCategory = (typeof PAPER_CATEGORIES)[number]

export const FIGURE_TAXONOMIES = Object.freeze([
  'architecture',
  'benchmark_bar',
  'result_table',
  'method_table',
  'ablation_curve',
  'qualitative',
  'evolution_timeline',
  'taxonomy_tree',
  'hardware_setup',
  'dataset_sample',
  'other',
] as const)

export type FigureTaxonomy = (typeof FIGURE_TAXONOMIES)[number]

export function isPaperCategory(value: unknown): value is PaperCategory {
  return typeof value === 'string' && PAPER_CATEGORIES.some(item => item === value)
}

export function isFigureTaxonomy(value: unknown): value is FigureTaxonomy {
  return typeof value === 'string' && FIGURE_TAXONOMIES.some(item => item === value)
}

export function normalizeTermKey(term: string): string {
  return term.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase()
}

export function baiduBaikeItemUrl(term: string): string {
  return `https://baike.baidu.com/item/${encodeURIComponent(term.trim())}`
}

export interface MetricDirection {
  readonly metric: string
  readonly direction: 'higher_better' | 'lower_better' | 'context_dependent'
  readonly symbol: '↑' | '↓' | '—'
  readonly noteZh?: string | undefined
}

export interface OcrBlock {
  readonly id: string
  readonly text: string
  /** Normalized bounding box [x0, y0, x1, y1] in 0..1000 page/crop coordinates. */
  readonly bbox: readonly [number, number, number, number]
}

export interface StructuredTranslationSection {
  readonly label: string
  readonly sourceText: string
  readonly zhText: string
  readonly children?: readonly StructuredTranslationSection[] | undefined
}

export interface StructuredTranslation {
  readonly hasDenseText: boolean
  readonly titleZh?: string | undefined
  readonly sections: readonly StructuredTranslationSection[]
}

export interface TableAbbreviation {
  readonly abbr: string
  readonly expansionEn: string
  readonly expansionZh?: string | undefined
}

export interface TableNotes {
  readonly notesOriginal: string
  readonly notesZh?: string | undefined
  readonly abbreviations?: readonly TableAbbreviation[] | undefined
}

export interface DeepExplanation {
  readonly summaryZh: string
  readonly keyTakeaways?: readonly string[] | undefined
  readonly metricDirections?: readonly MetricDirection[] | undefined
  readonly degraded?: boolean | undefined
  readonly reason?: string | undefined
}

export interface QaInsight {
  readonly id: string
  readonly requestKey: string
  readonly questionSummary: string
  readonly distilledZh: string
  readonly createdAt: number
}

export type GlossarySourceType =
  | 'baidu_baike'
  | 'paper_context'
  | 'table_notes'
  | 'ai_global'
  | 'public_reference'
  | 'user_manual'

export interface GlossaryTermRecord {
  readonly termKey: string
  readonly canonicalTerm: string
  readonly aliases: readonly string[]
  readonly zhShortTitle: string
  readonly zhExplanation: string
  readonly englishFullName?: string | undefined
  readonly formula?: string | undefined
  readonly sourceLabel?: string | undefined
  readonly sourceUrl?: string | undefined
  readonly sourceType: GlossarySourceType
  readonly baiduUrl: string
  readonly sourcePaperId?: string | undefined
  readonly sourcePaperTitle?: string | undefined
  readonly updatedAt: number
}

export const FIGURE_PURPOSE_L1_IDS = Object.freeze([
  'background_problem',
  'method_system',
  'data_setup',
  'results_comparison',
  'validation_analysis',
  'limitations_failure',
] as const)

export type FigurePurposeL1 = (typeof FIGURE_PURPOSE_L1_IDS)[number]
export type PurposeL1Id = FigurePurposeL1

export interface FigurePurposeGroup {
  readonly id: FigurePurposeL1
  readonly labelZh: string
  readonly presets: readonly string[]
}

export const FIGURE_PURPOSE_GROUPS: readonly FigurePurposeGroup[] = Object.freeze([
  Object.freeze({
    id: 'background_problem',
    labelZh: '背景与问题',
    presets: Object.freeze(['研究动机', '问题定义', '现有局限', '相关工作'] as const),
  }),
  Object.freeze({
    id: 'method_system',
    labelZh: '方法与系统',
    presets: Object.freeze(['原理示意', '整体架构', '算法流程', '模块设计'] as const),
  }),
  Object.freeze({
    id: 'data_setup',
    labelZh: '数据与实验设置',
    presets: Object.freeze(['数据样本', '数据分布', '实验装置', '参数配置'] as const),
  }),
  Object.freeze({
    id: 'results_comparison',
    labelZh: '结果与对比',
    presets: Object.freeze(['主结果对比', '定性效果', '效率与成本'] as const),
  }),
  Object.freeze({
    id: 'validation_analysis',
    labelZh: '验证与分析',
    presets: Object.freeze(['消融实验', '参数敏感性', '鲁棒性与泛化', '表征分析', '机理解释'] as const),
  }),
  Object.freeze({
    id: 'limitations_failure',
    labelZh: '局限与失败',
    presets: Object.freeze(['失败案例', '误差分析', '适用边界'] as const),
  }),
])

export function isFigurePurposeL1(value: unknown): value is FigurePurposeL1 {
  return typeof value === 'string' && FIGURE_PURPOSE_L1_IDS.some(item => item === value)
}

export interface FigurePurposeTag {
  readonly l1: FigurePurposeL1
  readonly l2: string
}

export type FigurePurposeStatus = 'confirmed' | 'pending'

export function isFigurePurposeStatus(value: unknown): value is FigurePurposeStatus {
  return value === 'confirmed' || value === 'pending'
}

export function isFigurePurposeTag(value: unknown): value is FigurePurposeTag {
  if (!value || typeof value !== 'object') return false
  const candidate = value as { readonly l1?: unknown; readonly l2?: unknown }
  return isFigurePurposeL1(candidate.l1) && typeof candidate.l2 === 'string' && candidate.l2.trim().length > 0
}

export interface CustomPurposeTagRecord {
  readonly tagId: string
  readonly l1: FigurePurposeL1
  readonly l2: string
  readonly createdAt: number
}

export const PUBLICATION_KINDS = Object.freeze([
  'journal',
  'conference',
  'workshop',
  'preprint',
  'unknown',
] as const)

export type PublicationKind = (typeof PUBLICATION_KINDS)[number]

export function isPublicationKind(value: unknown): value is PublicationKind {
  return typeof value === 'string' && PUBLICATION_KINDS.some(item => item === value)
}

export const PUBLISHED_PRECISIONS = Object.freeze(['month', 'year', 'unknown'] as const)
export type PublishedPrecision = (typeof PUBLISHED_PRECISIONS)[number]

export function isPublishedPrecision(value: unknown): value is PublishedPrecision {
  return typeof value === 'string' && PUBLISHED_PRECISIONS.some(item => item === value)
}

export const MIGRATION_STATUSES = Object.freeze(['v3_ready', 'legacy_pending'] as const)
export type MigrationStatus = (typeof MIGRATION_STATUSES)[number]

export function isMigrationStatus(value: unknown): value is MigrationStatus {
  return typeof value === 'string' && MIGRATION_STATUSES.some(item => item === value)
}

export interface PaperMetadataExt {
  readonly domains: readonly string[]
  readonly venueAbbr?: string | undefined
  readonly venueFull?: string | undefined
  readonly publicationKind: PublicationKind
  readonly publishedYm?: string | undefined
  readonly publishedPrecision: PublishedPrecision
  readonly volumeYm?: string | undefined
  readonly preprintYm?: string | undefined
  readonly migrationStatus: MigrationStatus
  readonly domainsLocked?: boolean | undefined
  readonly updatedAt?: number | undefined
}

export interface PaperMetadataExtPatch {
  readonly domains?: readonly string[] | undefined
  readonly venueAbbr?: string | null | undefined
  readonly venueFull?: string | null | undefined
  readonly publicationKind?: PublicationKind | undefined
  readonly publishedYm?: string | null | undefined
  readonly publishedPrecision?: PublishedPrecision | undefined
  readonly volumeYm?: string | null | undefined
  readonly preprintYm?: string | null | undefined
  readonly migrationStatus?: MigrationStatus | undefined
  readonly domainsLocked?: boolean | undefined
}

export const FIGURE_ANALYSIS_STATES = Object.freeze([
  'idle',
  'queued',
  'running',
  'done',
  'done_no_addition',
  'failed',
  'unconfigured',
] as const)

export type FigureAnalysisState = (typeof FIGURE_ANALYSIS_STATES)[number]

export function isFigureAnalysisState(value: unknown): value is FigureAnalysisState {
  return typeof value === 'string' && FIGURE_ANALYSIS_STATES.some(item => item === value)
}

export interface FigureAnalysisSourceRef {
  readonly kind: 'caption' | 'sentence' | 'table_notes' | 'table_cell' | 'ocr'
  readonly page?: number | null | undefined
  readonly sentenceId?: string | undefined
  readonly label?: string | undefined
  readonly quote?: string | undefined
}

export interface FigureAnalysisCandidate {
  readonly candidateId: string
  readonly generatedAt: number
  readonly model?: string | undefined
  readonly summaryTitleZh?: string | undefined
  readonly purposePrimary?: FigurePurposeTag | undefined
  readonly purposeSecondary?: readonly FigurePurposeTag[] | undefined
  readonly purposeReasonZh?: string | undefined
  readonly deepExplanation?: DeepExplanation | undefined
  readonly sources?: readonly FigureAnalysisSourceRef[] | undefined
  readonly adoptedSegments?: readonly string[] | undefined
}

export interface FigureAnalysisHistoryEntry {
  readonly historyId: string
  readonly materialId: string
  readonly reason: 'manual_edit' | 'reparse_archive' | 'candidate_adopt' | 'auto_analysis'
  readonly previousExplanation?: DeepExplanation | undefined
  readonly previousSummaryTitleZh?: string | undefined
  readonly previousPurposePrimary?: FigurePurposeTag | undefined
  readonly model?: string | undefined
  readonly createdAt: number
}

export interface PaperFigureDialogueTurn {
  readonly turnId: string
  readonly role: 'user' | 'assistant'
  readonly content: string
  readonly materialId?: string | undefined
  readonly figureLabel?: string | undefined
  readonly model?: string | undefined
  readonly speculative?: boolean | undefined
  readonly createdAt: number
}

export interface PaperFigureDialogueRecord {
  readonly paperId: string
  readonly turns: readonly PaperFigureDialogueTurn[]
  readonly updatedAt: number
}

export interface FigureMaterialRecord {
  readonly materialId: string
  readonly anchorId: string
  readonly paperId: string
  readonly parseId: string
  readonly kind: 'figure' | 'table' | 'method'
  readonly title: string
  readonly caption: string
  readonly captionZh?: string | undefined
  readonly summaryTagZh: string
  readonly paperType: PaperCategory
  readonly figureTaxonomy: FigureTaxonomy
  readonly manualTaxonomyLocked?: boolean | undefined
  readonly starred: boolean
  readonly manualTags: readonly string[]
  readonly page?: number | undefined
  readonly bbox?: readonly number[] | null | undefined
  readonly imageName?: string | undefined
  readonly aspect?: 'tall' | 'wide' | 'square' | 'medium' | undefined
  readonly ocrBlocks?: readonly OcrBlock[] | undefined
  readonly structuredTranslation?: StructuredTranslation | undefined
  readonly tableNotes?: TableNotes | undefined
  readonly deepExplanation?: DeepExplanation | undefined
  readonly qaInsights: readonly QaInsight[]
  readonly paperTitle?: string | undefined
  readonly venue?: string | undefined
  readonly venueAbbr?: string | undefined
  readonly venueFull?: string | undefined
  readonly publicationKind?: PublicationKind | undefined
  readonly publishedYm?: string | undefined
  readonly publishedPrecision?: PublishedPrecision | undefined
  readonly volumeYm?: string | undefined
  readonly preprintYm?: string | undefined
  readonly year?: number | undefined
  readonly topicIds?: readonly string[] | undefined
  readonly summaryTitleZh?: string | undefined
  readonly summaryLocked?: boolean | undefined
  readonly domainOverrides?: readonly string[] | undefined
  readonly domainsLocked?: boolean | undefined
  readonly effectiveDomains?: readonly string[] | undefined
  readonly purposePrimary?: FigurePurposeTag | undefined
  readonly purposeSecondary?: readonly FigurePurposeTag[] | undefined
  readonly purposeStatus?: FigurePurposeStatus | undefined
  readonly purposeLocked?: boolean | undefined
  readonly analysisLocked?: boolean | undefined
  readonly analysisCandidate?: FigureAnalysisCandidate | undefined
  readonly analysisState?: FigureAnalysisState | undefined
  readonly analysisModel?: string | undefined
  readonly analysisSources?: readonly FigureAnalysisSourceRef[] | undefined
  readonly migrationStatus?: MigrationStatus | undefined
  readonly updatedAt: number
}

export interface FigureMaterialPatch {
  readonly summaryTagZh?: string | undefined
  readonly summaryTitleZh?: string | undefined
  readonly summaryLocked?: boolean | undefined
  readonly captionZh?: string | undefined
  readonly paperType?: PaperCategory | undefined
  readonly figureTaxonomy?: FigureTaxonomy | undefined
  readonly starred?: boolean | undefined
  readonly manualTags?: readonly string[] | undefined
  readonly domainOverrides?: readonly string[] | null | undefined
  readonly domainsLocked?: boolean | undefined
  readonly purposePrimary?: FigurePurposeTag | null | undefined
  readonly purposeSecondary?: readonly FigurePurposeTag[] | undefined
  readonly purposeStatus?: FigurePurposeStatus | undefined
  readonly purposeLocked?: boolean | undefined
  readonly analysisLocked?: boolean | undefined
  readonly analysisCandidate?: FigureAnalysisCandidate | null | undefined
  readonly analysisState?: FigureAnalysisState | undefined
  readonly analysisModel?: string | null | undefined
  readonly analysisSources?: readonly FigureAnalysisSourceRef[] | undefined
  readonly migrationStatus?: MigrationStatus | undefined
  readonly ocrBlocks?: readonly OcrBlock[] | undefined
  readonly structuredTranslation?: StructuredTranslation | undefined
  readonly tableNotes?: TableNotes | undefined
  readonly deepExplanation?: DeepExplanation | undefined
}

export interface MaterialListQuery {
  readonly viewMode?: MaterialViewMode | undefined
  readonly kind?: 'all' | 'figure' | 'table' | 'method' | undefined
  readonly paperType?: 'all' | PaperCategory | undefined
  readonly figureTaxonomy?: 'all' | FigureTaxonomy | undefined
  readonly tag?: string | undefined
  readonly topicId?: string | undefined
  readonly starred?: boolean | undefined
  readonly includeSurveys?: boolean | undefined
  readonly domains?: readonly string[] | undefined
  readonly venues?: readonly string[] | undefined
  readonly venueQuery?: string | undefined
  readonly publicationKinds?: readonly PublicationKind[] | undefined
  readonly publishedFromYm?: string | undefined
  readonly publishedToYm?: string | undefined
  readonly includeUnknownMonth?: boolean | undefined
  readonly includePreprints?: boolean | undefined
  readonly purposeL1?: 'all' | FigurePurposeL1 | undefined
  readonly purposeL2?: string | undefined
  readonly purposeTags?: readonly FigurePurposeTag[] | undefined
  readonly migrationStatus?: 'all' | MigrationStatus | undefined
  readonly query?: string | undefined
  readonly ids?: readonly string[] | undefined
  readonly limit?: number | undefined
}

export interface MaterialQaHistoryTurn {
  readonly role: 'user' | 'assistant'
  readonly content: string
}

export interface MaterialQaAnswer {
  readonly answer: string
  readonly degraded: boolean
  readonly reason: string
  readonly activeModel?: string | undefined
  readonly fallbackUsed?: boolean | undefined
  readonly speculative?: boolean | undefined
}

export interface MaterialTermExplanation {
  readonly zhShortTitle: string
  readonly zhExplanation: string
  readonly englishFullName?: string | undefined
  readonly formula?: string | undefined
  readonly sourceLabel?: string | undefined
  readonly sourceUrl?: string | undefined
  readonly degraded?: boolean | undefined
  readonly reason?: string | undefined
  readonly activeModel?: string | undefined
  readonly fallbackUsed?: boolean | undefined
}

export interface LegacyUpgradeTriggerResult {
  readonly queuedCount: number
  readonly paperIds: readonly string[]
  readonly jobId?: string | undefined
  readonly message?: string | undefined
}

export type LegacyUpgradeHandler = (
  request: { readonly paperIds: readonly string[]; readonly preserveManualLocks: true },
  signal: AbortSignal,
) => Promise<LegacyUpgradeTriggerResult>

export function findFigurePurposeGroup(l1: FigurePurposeL1): FigurePurposeGroup {
  return FIGURE_PURPOSE_GROUPS.find(g => g.id === l1) ?? FIGURE_PURPOSE_GROUPS[0]!
}

function normalizeYmBound(raw: string | undefined, edge: 'start' | 'end'): string | null {
  const clean = raw?.trim() ?? ''
  if (!clean) return null
  if (/^\d{4}-(?:0[1-9]|1[0-2])$/.test(clean)) return clean
  if (/^\d{4}$/.test(clean)) return `${clean}-${edge === 'start' ? '01' : '12'}`
  return null
}

/**
 * Evaluate V3 formal publication date range matching:
 * - Pure preprints are excluded unless `includePreprints` is true (using `preprintYm ?? publishedYm`).
 * - Year-only dates auto-match if the requested range covers the entire calendar year; for sub-year ranges they require `includeUnknownMonth`.
 * - Unknown dates require `includeUnknownMonth`.
 */
export function matchesPublishedYmRange(
  meta: {
    readonly publicationKind?: PublicationKind | undefined
    readonly publishedYm?: string | undefined
    readonly publishedPrecision?: PublishedPrecision | undefined
    readonly preprintYm?: string | undefined
  },
  query: {
    readonly publishedFromYm?: string | undefined
    readonly publishedToYm?: string | undefined
    readonly includeUnknownMonth?: boolean | undefined
    readonly includePreprints?: boolean | undefined
  },
): boolean {
  const from = normalizeYmBound(query.publishedFromYm, 'start')
  const to = normalizeYmBound(query.publishedToYm, 'end')
  const hasRange = from !== null || to !== null
  const isPurePreprint = meta.publicationKind === 'preprint'
  if (isPurePreprint) {
    if (query.includePreprints === false) return false
    if (!hasRange) return true
    if (!query.includePreprints) return false
    const preYm = meta.preprintYm?.trim() || meta.publishedYm?.trim() || ''
    if (/^\d{4}-(?:0[1-9]|1[0-2])$/.test(preYm)) {
      return (from === null || preYm >= from) && (to === null || preYm <= to)
    }
    if (/^\d{4}$/.test(preYm)) {
      const coversFullYear = (from === null || from <= `${preYm}-01`) && (to === null || to >= `${preYm}-12`)
      if (coversFullYear) return true
      if (!query.includeUnknownMonth) return false
      return (from === null || `${preYm}-12` >= from) && (to === null || `${preYm}-01` <= to)
    }
    return Boolean(query.includeUnknownMonth)
  }
  if (!hasRange) return true
  const rawYm = meta.publishedYm?.trim() ?? ''
  const precision: PublishedPrecision =
    meta.publishedPrecision ??
    (/^\d{4}-(?:0[1-9]|1[0-2])$/.test(rawYm) ? 'month' : /^\d{4}$/.test(rawYm) ? 'year' : 'unknown')
  if (precision === 'month' && /^\d{4}-(?:0[1-9]|1[0-2])$/.test(rawYm)) {
    return (from === null || rawYm >= from) && (to === null || rawYm <= to)
  }
  if (precision === 'year' && /^\d{4}/.test(rawYm)) {
    const year = rawYm.slice(0, 4)
    const coversFullYear = (from === null || from <= `${year}-01`) && (to === null || to >= `${year}-12`)
    if (coversFullYear) return true
    if (!query.includeUnknownMonth) return false
    return (from === null || `${year}-12` >= from) && (to === null || `${year}-01` <= to)
  }
  return Boolean(query.includeUnknownMonth)
}

export interface MaterialEnrichmentProvider {
  enrichMaterial(materialId: string, signal: AbortSignal): Promise<FigureMaterialRecord>
  answerMaterialQuestion(
    materialId: string,
    question: string,
    signal: AbortSignal,
    history?: readonly MaterialQaHistoryTurn[],
  ): Promise<MaterialQaAnswer>
  answerPaperDialogue?(
    paperId: string,
    question: string,
    signal: AbortSignal,
    context: {
      readonly materialId?: string | undefined
      readonly figureLabel?: string | undefined
      readonly history: readonly PaperFigureDialogueTurn[]
    },
  ): Promise<MaterialQaAnswer>
  explainMaterialTerm?(
    term: string,
    materialId: string | undefined,
    signal: AbortSignal,
  ): Promise<MaterialTermExplanation>
  upgradeLegacyPapers?: LegacyUpgradeHandler | undefined
}

export type AutoOrganizeStage = 'idle' | 'scanning' | 'parsing' | 'figures' | 'texts' | 'experiments'

export interface AutoOrganizeStatus {
  readonly enabled: boolean
  readonly running: boolean
  readonly stage: AutoOrganizeStage
  readonly totalPdfPapers: number
  readonly completedPapers: number
  readonly queuedPapers: number
  readonly failedPapers: number
  readonly currentPaperId: string | null
  readonly currentPaperTitle: string | null
  readonly lastError: string | null
  readonly updatedAt: number
}

export interface LibraryAutoOrganizerProvider {
  getStatus(): AutoOrganizeStatus
  triggerScan(paperId?: string, signal?: AbortSignal): Promise<AutoOrganizeStatus>
}

export interface PaperImportFilePayload {
  readonly filename: string
  readonly pdfBase64: string
  readonly title?: string | undefined
  readonly authors?: readonly string[] | undefined
  readonly year?: number | null | undefined
  readonly doi?: string | null | undefined
  readonly arxiv?: string | null | undefined
}

export interface PaperImportRequest {
  readonly topicId?: string | undefined
  readonly files?: readonly PaperImportFilePayload[] | undefined
  readonly identifiers?: readonly string[] | undefined
}

export interface PaperImportItemResult {
  readonly input: string
  readonly ok: boolean
  readonly paperId?: string | undefined
  readonly title?: string | undefined
  readonly hasPdf: boolean
  readonly error?: string | undefined
}

export interface PaperImportResponse {
  readonly importedCount: number
  readonly pdfSavedCount: number
  readonly results: readonly PaperImportItemResult[]
  readonly autoOrganize?: AutoOrganizeStatus | undefined
}

export interface PaperImportProvider {
  importPapers(request: PaperImportRequest, signal: AbortSignal): Promise<PaperImportResponse>
}

export type MaterialEnrichmentContext = Context

declare module '@deepseek-ai/cordis' {
  interface Context {
    werdenMaterialEnrich?: MaterialEnrichmentProvider | undefined
    werdenAutoOrganizer?: LibraryAutoOrganizerProvider | undefined
    werdenPaperImport?: PaperImportProvider | undefined
  }
}


export type ProvenanceStatus = 'live' | 'stale' | 'unanchored'
export type SentenceMappingMethod = 'intl-segmenter' | 'regex-fallback'

export const TEXT_SECTION_TAGS = Object.freeze([
  'Introduction',
  'Related Work',
  'Method',
  'Experiment Setup',
  'Results',
  'Limitation',
] as const)

export type TextSectionTag = (typeof TEXT_SECTION_TAGS)[number]

export const TEXT_INTENT_TAGS = Object.freeze([
  '背景立意',
  '痛点批判',
  '方法引出',
  '机理解释',
  '实验涨点归因',
  '局限与折中',
] as const)

export type TextIntentTag = (typeof TEXT_INTENT_TAGS)[number]

export function isTextSectionTag(value: unknown): value is TextSectionTag {
  return typeof value === 'string' && TEXT_SECTION_TAGS.some(item => item === value)
}

export function isTextIntentTag(value: unknown): value is TextIntentTag {
  return typeof value === 'string' && TEXT_INTENT_TAGS.some(item => item === value)
}

export const TEXT_PLACEHOLDER_TAG_FORBIDDEN = 'TEXT_PLACEHOLDER_TAG_FORBIDDEN' as const

const PLACEHOLDER_TAG_SET = new Set([
  'todo',
  'tbd',
  'placeholder',
  'tag',
  'topic',
  'default',
  'general',
  'misc',
  'other',
  'none',
  'na',
  'n/a',
  'unknown',
  'test',
  'sample',
  'example',
  '占位',
  '占位符',
  '待定',
  '待补充',
  '待填',
  '测试',
  '测试标签',
  '默认',
  '默认标签',
  '标签',
  '通用',
  '其他',
  '其它',
  '无',
])

const PLACEHOLDER_TAG_RE = /^(?:tag|topic|placeholder|todo|tbd|test|sample)[-_ ]?\d*$/i
const PLACEHOLDER_ZH_RE = /^(?:占位|待定|待补充|待填|测试|默认|标签)\d*$/

export function isPlaceholderTopicTag(tag: string): boolean {
  const normalized = tag.normalize('NFKC').trim().toLowerCase()
  if (!normalized) return true
  if (PLACEHOLDER_TAG_SET.has(normalized)) return true
  if (PLACEHOLDER_TAG_RE.test(normalized)) return true
  if (PLACEHOLDER_ZH_RE.test(normalized)) return true
  return false
}

export type TopicTagValidationResult =
  | { readonly ok: true; readonly tags: readonly string[] }
  | { readonly ok: false; readonly code: typeof TEXT_PLACEHOLDER_TAG_FORBIDDEN | 'TEXT_TOPIC_TAGS_INVALID'; readonly message: string }

export function validateTextTopicTags(tags: readonly string[]): TopicTagValidationResult {
  const cleaned = [...new Set(tags.map(t => t.normalize('NFKC').trim()).filter(Boolean))]
  for (const tag of cleaned) {
    if (isPlaceholderTopicTag(tag)) {
      return {
        ok: false,
        code: TEXT_PLACEHOLDER_TAG_FORBIDDEN,
        message: `禁止使用占位语义标签：${tag}`,
      }
    }
  }
  if (cleaned.length < 2 || cleaned.length > 4) {
    return {
      ok: false,
      code: 'TEXT_TOPIC_TAGS_INVALID',
      message: `主题语义标签需为 2–4 个，当前为 ${cleaned.length} 个`,
    }
  }
  return { ok: true, tags: cleaned }
}

export interface PaperSentenceAnchor {
  readonly sentenceId: string
  readonly paperId: string
  readonly parseId: string
  readonly documentChecksum: string
  readonly blockId: string
  readonly page: number | null
  readonly rects: readonly (readonly [number, number, number, number])[] | null
  readonly charStart: number
  readonly charEnd: number
  readonly originalText: string
  readonly mappingMethod: SentenceMappingMethod
}

export interface TextMaterialEntry {
  readonly entryId: string
  readonly paperId: string
  readonly paperTitle?: string | undefined
  readonly year?: number | undefined
  readonly parseId: string
  readonly sentenceId: string
  readonly documentChecksum: string
  readonly originalText: string
  readonly zhTranslation: string
  readonly sectionTag: TextSectionTag
  readonly intentTag: TextIntentTag
  readonly topicTags: readonly string[]
  readonly page: number | null
  readonly rects: readonly (readonly [number, number, number, number])[] | null
  readonly provenanceStatus: ProvenanceStatus
  readonly createdAt: number
  readonly updatedAt: number
}

export interface DraftSentenceProvenance {
  readonly index: number
  readonly draftSentence: string
  readonly matchedEntries: readonly TextMaterialEntry[]
}

export interface ManuscriptDraftRecord {
  readonly draftId: string
  readonly topicId?: string | undefined
  readonly title: string
  readonly content: string
  readonly sentenceProvenance?: readonly DraftSentenceProvenance[] | undefined
  readonly updatedAt: number
}

export interface TextRecallQuery {
  readonly sectionTag?: TextSectionTag | 'all' | undefined
  readonly intentTag?: TextIntentTag | 'all' | undefined
  readonly topicTags?: readonly string[] | undefined
  readonly topicTag?: string | undefined
  readonly query?: string | undefined
  readonly paperId?: string | undefined
  readonly topicId?: string | undefined
  readonly provenanceStatus?: ProvenanceStatus | 'all' | undefined
  readonly limit?: number | undefined
}

export type ExperimentMetricDirection = 'higher_better' | 'lower_better' | 'neutral'

export interface ExperimentMetricValue {
  readonly metricName: string
  readonly value: number
  readonly unit?: string | undefined
  readonly direction: ExperimentMetricDirection
  readonly baselineName?: string | undefined
  readonly baselineValue?: number | undefined
}

export interface ExperimentEntryRecord {
  readonly entryId: string
  readonly paperId: string
  readonly paperTitle: string
  readonly parseId: string
  readonly sentenceId: string
  readonly sentenceQuote: string
  readonly page: number | null
  readonly documentChecksum: string
  readonly provenanceStatus: ProvenanceStatus
  readonly sourceCitation?: string | undefined
  readonly sourceUrl?: string | undefined
  readonly unanchoredReason?: string | undefined
  readonly publishedYm: string
  readonly updatedAt: number
  readonly taskDomain: string
  readonly methodName: string
  readonly dataset: string
  readonly setting: string
  readonly metrics: readonly ExperimentMetricValue[]
  readonly tags: readonly string[]
  readonly conclusionZh: string
  readonly topicIds?: readonly string[] | undefined
}

export interface ExperimentListQuery {
  readonly taskDomain?: string | undefined
  readonly dataset?: string | undefined
  readonly metricName?: string | undefined
  readonly tag?: string | undefined
  readonly publishedYm?: string | undefined
  readonly topicId?: string | undefined
  readonly paperId?: string | undefined
  readonly provenanceStatus?: ProvenanceStatus | 'all' | undefined
  readonly query?: string | undefined
  readonly limit?: number | undefined
}

export interface ExperimentLandscapeDatasetSummary {
  readonly dataset: string
  readonly entryCount: number
  readonly latestYm: string
  readonly representativeMethods: readonly ExperimentEntryRecord[]
  readonly topMetrics: readonly {
    readonly metricName: string
    readonly bestValue: number
    readonly unit?: string | undefined
    readonly direction: ExperimentMetricDirection
    readonly methodName: string
    readonly publishedYm: string
  }[]
}

export interface ExperimentLandscapeSummary {
  readonly totalEntries: number
  readonly domains: readonly {
    readonly taskDomain: string
    readonly datasets: readonly ExperimentLandscapeDatasetSummary[]
  }[]
}

export interface ExperimentCompareMetricInput {
  readonly metricName: string
  readonly value: number
  readonly unit?: string | undefined
  readonly direction?: ExperimentMetricDirection | undefined
}

export interface ExperimentCompareInput {
  readonly myMethodName: string
  readonly dataset: string
  readonly setting?: string | undefined
  readonly taskDomain?: string | undefined
  readonly topicId?: string | undefined
  readonly myMetrics: readonly ExperimentCompareMetricInput[]
  readonly baselineEntryIds?: readonly string[] | undefined
  readonly limit?: number | undefined
}

export interface ExperimentCompareMetricDelta {
  readonly metricName: string
  readonly myValue: number
  readonly baselineValue: number
  readonly delta: number
  readonly formattedDelta: string
  readonly unit?: string | undefined
  readonly direction: ExperimentMetricDirection
  readonly outcome: 'win' | 'loss' | 'tie' | 'neutral'
  readonly badge: '↑' | '↓' | '—'
}

export interface ExperimentCompareRow {
  readonly entryId: string
  readonly paperId: string
  readonly paperTitle: string
  readonly methodName: string
  readonly dataset: string
  readonly setting: string
  readonly publishedYm: string
  readonly sentenceId: string
  readonly sentenceQuote: string
  readonly page: number | null
  readonly provenanceStatus: ProvenanceStatus
  readonly metrics: readonly ExperimentMetricValue[]
  readonly deltas: readonly ExperimentCompareMetricDelta[]
}
