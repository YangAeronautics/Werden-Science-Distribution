import { createHash, randomUUID } from 'node:crypto'
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Service, type Context } from '@deepseek-ai/cordis'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import Schema from '@deepseek-ai/schemastery'
import { turnProvenance } from '@werden-science/dsh-agents'
import type {} from '@werden-science/dsh-agents'
import type {} from '@werden-science/dsh-workspace'
import {
  buildScientificConceptPrompt,
  DEFAULT_IMAGE_GEN_ENDPOINT,
  DEFAULT_IMAGE_GEN_MODEL,
  generateConceptImage,
  normalizeImagesBaseUrl,
  resolveMaterialReferenceImage,
  type ResolvedMaterialImage,
} from './ai-concept-gen.ts'
import {
  auditLayeredSvg,
  buildAstraVectorizePrompt,
  buildRenderCompareScript,
  DEFAULT_VECTORIZE_EFFORT,
  DEFAULT_VECTORIZE_MODEL,
  resolveCodexSpawnTarget,
  runCodexSvgVectorize,
  type CodexSpawnRunner,
  type FigureVectorizeEffort,
  type SvgEditabilityAudit,
} from './svg-vectorizer.ts'
import {
  JOURNAL_LAYOUT_PRESETS,
  JOURNAL_SPECS,
  OPEN_SOURCE_PLOT_REPOS,
  PLOT_PALETTES,
  PLOT_TEMPLATES,
  PLOT_TEMPLATE_ALIASES,
  renderStandaloneTemplateScript,
  resolvePlotPalette,
  searchJournalLayouts,
  searchPlotEcosystem,
  searchPlotPalettes,
  searchPlotTemplates,
  type FigureInspirationContext,
  type FigureSourceDataContext,
  type FigureSourceDataFile,
  type JournalThemeId,
} from './plot-catalog.ts'
import { profileData, type ColumnMapping } from './plot-datamap.ts'
import {
  getFigurePlottingCatalog,
  PLOT_RHETORICAL_ROLES,
  searchRhetoricalRoles,
  type FigurePlottingCatalog,
  type PlotRhetoricalRoleId,
  type PlotRhetoricalRoleInfo,
} from './plotting-catalog.ts'
import { locateWerdenPlotSource, PINNED_TAVOTTO_SPEC } from './tavotto-provision.ts'
import {
  FigureStudioError,
  TavottoSidecarManager,
  type TavottoStatusSnapshot,
} from './tavotto-sidecar.ts'
import { createFigureStudioTools } from './tools.ts'

export {
  FigureStudioError,
  JOURNAL_LAYOUT_PRESETS,
  JOURNAL_SPECS,
  OPEN_SOURCE_PLOT_REPOS,
  PLOT_PALETTES,
  PLOT_RHETORICAL_ROLES,
  PLOT_TEMPLATES,
  PLOT_TEMPLATE_ALIASES,
  TavottoSidecarManager,
  getFigurePlottingCatalog,
  renderStandaloneTemplateScript,
  resolvePlotPalette,
  searchJournalLayouts,
  searchPlotEcosystem,
  searchPlotPalettes,
  searchPlotTemplates,
  searchRhetoricalRoles,
}
export type {
  FigurePlottingCatalog,
  PlotRhetoricalRoleId,
  PlotRhetoricalRoleInfo,
}
export { probeTavotto, resolveTavottoCandidate } from './tavotto-detector.ts'
export { rewriteLoopbackSetCookie } from './tavotto-sidecar.ts'
export {
  PINNED_TAVOTTO_SPEC,
  locateWerdenPlotSource,
  provisionTavottoRuntime,
  readInstallStamp,
  renderTargetLauncher,
  venvPaths,
} from './tavotto-provision.ts'
export type {
  EcosystemCategory,
  FigureInspirationContext,
  FigureSourceDataContext,
  FigureSourceDataFile,
  JournalLayoutPreset,
  JournalSpec,
  JournalThemeId,
  LicenseClass,
  OpenSourcePlotRepo,
  PlotPaletteInfo,
  PlotTemplateInfo,
} from './plot-catalog.ts'
export {
  auditLayeredSvg,
  buildAstraVectorizePrompt,
  buildRenderCompareScript,
  buildScientificConceptPrompt,
  DEFAULT_IMAGE_GEN_ENDPOINT,
  DEFAULT_IMAGE_GEN_MODEL,
  DEFAULT_VECTORIZE_EFFORT,
  DEFAULT_VECTORIZE_MODEL,
  generateConceptImage,
  normalizeImagesBaseUrl,
  resolveCodexSpawnTarget,
  resolveMaterialReferenceImage,
  runCodexSvgVectorize,
}
export type {
  CodexSpawnRunner,
  FigureVectorizeEffort,
  ResolvedMaterialImage,
  SvgEditabilityAudit,
}
export type { TavottoExecutableSource, TavottoProbeResult } from './tavotto-detector.ts'
export type { SidecarState, TavottoSidecarConfig, TavottoStartOptions, TavottoStatusSnapshot } from './tavotto-sidecar.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    werdenFigureStudio: WerdenFigureStudioService
  }
}

export type { ColumnMapping } from './plot-datamap.ts'

export interface FigurePreflightReport {
  readonly journal: string
  readonly pass: boolean
  readonly readyForPublication?: boolean
  readonly geometry?: {
    readonly width_mm?: number
    readonly height_mm?: number
    readonly declared_width_mm?: number | null
    readonly declared_height_mm?: number | null
    readonly pass?: boolean
  }
  readonly fonts?: {
    readonly min_pt?: number
    readonly max_pt?: number
    readonly fonttype?: number
    readonly pass?: boolean
  }
  readonly lines?: {
    readonly min_pt?: number
    readonly max_pt?: number
    readonly pass?: boolean
  }
  readonly overlap?: {
    readonly clipped_texts?: readonly string[]
    readonly legend_overlaps?: readonly string[]
    readonly pass?: boolean
  }
  readonly axes?: {
    readonly labels_ok?: boolean
    readonly colorbar_ok?: boolean
    readonly pass?: boolean
  }
  readonly color?: {
    readonly palette?: string
    readonly cvd_status?: string
    readonly grayscale_status?: string
    readonly max_safe_groups?: number
    readonly pass?: boolean
  }
  readonly warnings?: readonly string[]
  readonly errors?: readonly string[]
}

export interface FigureObjectPreviewAsset {
  readonly filename: string
  readonly location: 'assets' | 'draft'
  readonly format: 'svg' | 'png' | 'pdf'
  readonly previewUrl: string
}

export interface FigureObjectScriptEntry {
  readonly filename: string
  readonly content: string
  readonly sizeBytes: number
}

export const FIGURE_RENDER_MODES = [
  'quantitative_py',
  'schematic_svg',
  'hybrid_panels',
  'ai_raster_to_svg',
  'microscopy_panel',
] as const

export type FigureRenderMode = (typeof FIGURE_RENDER_MODES)[number]
export type FigureDataBindingMode = 'live_bound' | 'placeholder_skeleton'

export const FIGURE_SOURCE_KINDS = [
  'experiment_result_table',
  'dataset',
  'table',
  'idea',
  'material_image',
] as const

export type FigureSourceKind = (typeof FIGURE_SOURCE_KINDS)[number]

export interface FigurePanelSpec {
  readonly panelId: string
  readonly label: string
  readonly sourceKind?: FigureSourceKind
  readonly sourceObjectId?: string
  readonly templateId?: string
  readonly stale?: boolean
  readonly scaleBarMicrons?: number
  readonly channelLabels?: readonly string[]
  readonly rawImagePath?: string
}

export interface ImagingComplianceAudit {
  readonly auditedAt: string
  readonly status: 'pass' | 'warning' | 'fail'
  readonly minDpiOk?: boolean
  readonly scaleBarPresent?: boolean
  readonly noNonlinearContrast?: boolean
  readonly rawUneditedAttached?: boolean
  readonly notes?: string
}

export interface FigureDualLaneState {
  readonly isPlaceholderSkeleton: boolean
  readonly readyForPublication: boolean
  readonly degraded: boolean
  readonly reason: string
  readonly lanes: {
    readonly bindDataSource: {
      readonly available: true
      readonly sourceKinds: readonly FigureSourceKind[]
    }
    readonly conceptOrPanelStart: {
      readonly available: true
      readonly renderModes: readonly FigureRenderMode[]
    }
  }
}

export interface FigureObjectInspection {
  readonly objectId: string
  readonly topicId: string
  readonly nodeId: string | null
  readonly kind: 'figure'
  readonly status: 'active' | 'archived'
  readonly draftRevision: number
  readonly currentVersion: number
  readonly versions: readonly number[]
  readonly draftFiles: readonly string[]
  readonly assets: readonly string[]
  readonly previews: readonly FigureObjectPreviewAsset[]
  readonly primaryPreviewUrl: string | null
  readonly preflight: FigurePreflightReport | null
  readonly preflightError: string | null
  readonly scripts: readonly FigureObjectScriptEntry[]
  readonly draftDir: string
  readonly assetsDir: string
  readonly address: string
  readonly renderMode: FigureRenderMode | null
  readonly dataBindingMode: FigureDataBindingMode | null
  readonly panels: readonly FigurePanelSpec[]
  readonly imagingComplianceAudit: ImagingComplianceAudit | null
  readonly readyForPublication: boolean
  readonly degraded: boolean
  readonly reason: string
}

export interface FigureDataBindingRecord {
  readonly bindingId: string
  readonly sourceKind: FigureSourceKind
  readonly sourceObjectId: string
  readonly resultTableId?: string
  readonly boundInputHash: string
}

export interface FigureScaffoldResult {
  readonly path: string
  readonly relativePath: string
  readonly stem: string
  readonly journal: string
  readonly palette: string
  readonly templateId: string
  readonly renderMode: FigureRenderMode
  readonly panelCount: number
  readonly objectId: string | null
  readonly version: number
  readonly draftRevision: number
  readonly address: string
  readonly sourceObjectId: string | null
  readonly sourceDataFiles: readonly string[]
  readonly dataFileLinked: boolean
  readonly autoMapped: boolean
  readonly columnMapping: ColumnMapping
  readonly dataBindingMode: FigureDataBindingMode
  readonly l1InputHash: string | null
  readonly figureDocumentWritten: boolean
  readonly inspirationMaterialId: string | null
  readonly inspirationAnchorId: string | null
  readonly degraded: boolean
  readonly reason: string
}

export interface FigurePanelsSetupResult {
  readonly objectId: string | null
  readonly version: number
  readonly draftRevision: number
  readonly address: string
  readonly renderMode: FigureRenderMode
  readonly dataBindingMode: FigureDataBindingMode
  readonly panelCount: number
  readonly panels: readonly FigurePanelSpec[]
  readonly figureDocumentWritten: boolean
  readonly degraded: boolean
  readonly reason: string
}

export interface FigureAuditResult {
  readonly draftRevision: number
  readonly preflightStatus: string
  readonly visualCheckRecorded: boolean
  readonly imagingComplianceRecorded: boolean
  readonly imagingComplianceStatus?: 'pass' | 'warning' | 'fail'
  readonly degraded: boolean
  readonly reason: string
}

export interface FigureFreezeResult {
  readonly objectId: string
  readonly version: number
  readonly draftRevision: number
  readonly versions: readonly number[]
  readonly draftFiles: readonly string[]
  readonly assets: readonly string[]
  readonly preflightPass: boolean | null
  readonly preflightWarnings: readonly string[]
  readonly syncedManuscriptSlot?: {
    manuscriptObjectId: string
    slotId: string
    status: 'ready' | 'drafting' | 'stale_after_rerun'
    reason: string
  }
  readonly syncWarning: string
  readonly note: string
  readonly address: string
  readonly degraded: boolean
  readonly reason: string
}

export interface FigureMaterialImageResult {
  readonly materialId: string
  readonly anchorId: string
  readonly title: string
  readonly figureTaxonomy: string
  readonly summaryTagZh: string
  readonly caption: string
  readonly paperTitle: string
  readonly paperId: string
  readonly imageName: string
  readonly imagePath: string
  readonly relativePath: string
  readonly mimeType: string
  readonly sizeBytes: number
}

export interface FigureConceptGenerateResult {
  readonly objectId: string | null
  readonly version: number
  readonly draftRevision: number
  readonly address: string
  readonly assetName: string
  readonly assetPath: string
  readonly relativePath: string
  readonly previewUrl: string
  readonly model: string
  readonly endpointUsed: 'images/generations' | 'images/edits' | 'none'
  readonly compiledPrompt: string
  readonly revisedPrompt: string
  readonly referenceMaterialIds: readonly string[]
  readonly figureDocumentWritten: boolean
  readonly awaitingUserConfirmation: boolean
  readonly degraded: boolean
  readonly reason: string
}

export interface FigureVectorizeSvgResult {
  readonly objectId: string | null
  readonly version: number
  readonly draftRevision: number
  readonly address: string
  readonly svgFilename: string
  readonly svgPath: string
  readonly relativePath: string
  readonly previewUrl: string
  readonly compareAssetName: string
  readonly comparePreviewUrl: string
  readonly model: string
  readonly reasoningEffort: FigureVectorizeEffort
  readonly roundsReported: number
  readonly visualComparisonVerified: boolean
  readonly audit: SvgEditabilityAudit
  readonly cliSummary: string
  readonly figureDocumentWritten: boolean
  readonly degraded: boolean
  readonly reason: string
}

export interface Config {
  tavottoCommand: string
  preferredPort: number
  startupTimeoutMs: number
  autoProvision: boolean
  tavottoSpec: string
}

export const Config: Schema<Config> = Schema.object({
  tavottoCommand: Schema.string()
    .default('')
    .description('Optional explicit path to the local Tavotto CLI executable (auto-detected when empty).'),
  preferredPort: Schema.number()
    .min(0)
    .max(65535)
    .default(0)
    .description('Optional preferred loopback port for the Tavotto sidecar (0 lets the OS choose).'),
  startupTimeoutMs: Schema.number()
    .min(2_000)
    .max(120_000)
    .default(25_000)
    .description('Maximum milliseconds to wait for Tavotto desktop-sidecar handshake readiness.'),
  autoProvision: Schema.boolean()
    .default(true)
    .description('Install the pinned official PyPI package into the data-root runtime when no usable Tavotto executable is found.'),
  tavottoSpec: Schema.string()
    .default(PINNED_TAVOTTO_SPEC)
    .description('Pip requirement for the managed runtime. Only tavotto[worker]==x.y.z is accepted.'),
})

type FigureObjectProvenance = NonNullable<Parameters<Context['werdenObjects']['writeDraft']>[4]>

const UUID_RE = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i
const DATA_FILE_EXTS = new Set(['.csv', '.tsv', '.json', '.jsonl'])
const IGNORED_DATA_FILES = new Set(['preflight.json', 'object.json', 'dataset.json', 'experiment.json', 'figure.json', 'table.json'])
const SAFE_ASSET_LEAF_RE = /^[\w-][\w.-]{0,127}$/
const SAFE_ASSET_REL_RE = /^(?:[\w-][\w.-]{0,127}\/){0,3}[\w-][\w.-]{0,127}$/

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

function finitePositive(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined
}

function finiteNonNegative(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}
const ASSET_CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.svg': 'image/svg+xml; charset=utf-8',
  '.png': 'image/png',
  '.pdf': 'application/pdf',
  '.json': 'application/json; charset=utf-8',
  '.py': 'text/x-python; charset=utf-8',
}

function isPlainRegularFile(filePath: string): boolean {
  const stat = lstatSync(filePath, { throwIfNoEntry: false })
  return Boolean(stat && !stat.isSymbolicLink() && stat.isFile() && stat.nlink === 1)
}

export function isFigureRenderMode(value: unknown): value is FigureRenderMode {
  return typeof value === 'string' && (FIGURE_RENDER_MODES as readonly string[]).includes(value)
}

export function isFigureSourceKind(value: unknown): value is FigureSourceKind {
  return typeof value === 'string' && (FIGURE_SOURCE_KINDS as readonly string[]).includes(value)
}

function normalizePanels(raw: unknown): FigurePanelSpec[] {
  if (!Array.isArray(raw)) return []
  const panels: FigurePanelSpec[] = []
  for (const item of raw) {
    if (!isRecord(item) || typeof item.panelId !== 'string' || !item.panelId.trim() || typeof item.label !== 'string') {
      continue
    }
    const sourceKind = isFigureSourceKind(item.sourceKind) ? item.sourceKind : undefined
    const sourceObjectId = typeof item.sourceObjectId === 'string' && item.sourceObjectId.trim() ? item.sourceObjectId.trim() : undefined
    const templateId = typeof item.templateId === 'string' && item.templateId.trim() ? item.templateId.trim() : undefined
    const stale = typeof item.stale === 'boolean' ? item.stale : undefined
    const scaleBarMicrons = typeof item.scaleBarMicrons === 'number' && Number.isFinite(item.scaleBarMicrons)
      ? item.scaleBarMicrons
      : undefined
    const channelLabels = Array.isArray(item.channelLabels)
      ? item.channelLabels.filter((c): c is string => typeof c === 'string' && Boolean(c.trim())).map(c => c.trim())
      : undefined
    const rawImagePath = typeof item.rawImagePath === 'string' && item.rawImagePath.trim() ? item.rawImagePath.trim() : undefined
    panels.push({
      panelId: item.panelId.trim(),
      label: item.label.trim(),
      ...(sourceKind !== undefined ? { sourceKind } : {}),
      ...(sourceObjectId !== undefined ? { sourceObjectId } : {}),
      ...(templateId !== undefined ? { templateId } : {}),
      ...(stale !== undefined ? { stale } : {}),
      ...(scaleBarMicrons !== undefined ? { scaleBarMicrons } : {}),
      ...(channelLabels !== undefined ? { channelLabels } : {}),
      ...(rawImagePath !== undefined ? { rawImagePath } : {}),
    })
  }
  return panels
}

function parseImagingComplianceAudit(raw: unknown): ImagingComplianceAudit | null {
  if (!isRecord(raw) || typeof raw.auditedAt !== 'string') return null
  if (raw.status !== 'pass' && raw.status !== 'warning' && raw.status !== 'fail') return null
  return {
    auditedAt: raw.auditedAt,
    status: raw.status,
    ...(typeof raw.minDpiOk === 'boolean' ? { minDpiOk: raw.minDpiOk } : {}),
    ...(typeof raw.scaleBarPresent === 'boolean' ? { scaleBarPresent: raw.scaleBarPresent } : {}),
    ...(typeof raw.noNonlinearContrast === 'boolean' ? { noNonlinearContrast: raw.noNonlinearContrast } : {}),
    ...(typeof raw.rawUneditedAttached === 'boolean' ? { rawUneditedAttached: raw.rawUneditedAttached } : {}),
    ...(typeof raw.notes === 'string' ? { notes: raw.notes } : {}),
  }
}

function isSafeRelativeRawImagePath(rawPath: string): boolean {
  const trimmed = rawPath.trim()
  if (!trimmed || trimmed.startsWith('/') || trimmed.includes('\\') || trimmed.includes('\0')) return false
  if (/^[a-z]+:/i.test(trimmed)) return false
  const parts = trimmed.split('/')
  return parts.every(part => part !== '' && part !== '.' && part !== '..')
}

export function assessFigureDocumentReadiness(options: {
  readonly hasFigureDocument: boolean
  readonly documentInvalid?: boolean
  readonly renderMode: FigureRenderMode | null
  readonly dataBindingMode: FigureDataBindingMode | null
  readonly dataBindingCount: number
  readonly panels: readonly FigurePanelSpec[]
  readonly previewCount: number
  readonly preflight: FigurePreflightReport | null
  readonly preflightError: string | null
  readonly imagingComplianceAudit: ImagingComplianceAudit | null
}): FigureDualLaneState {
  const lanes: FigureDualLaneState['lanes'] = {
    bindDataSource: {
      available: true,
      sourceKinds: FIGURE_SOURCE_KINDS,
    },
    conceptOrPanelStart: {
      available: true,
      renderModes: FIGURE_RENDER_MODES,
    },
  }
  if (!options.hasFigureDocument) {
    return {
      isPlaceholderSkeleton: true,
      readyForPublication: false,
      degraded: true,
      reason: '缺少 figure.json 结构化文档，当前图表尚未初始化',
      lanes,
    }
  }
  if (options.documentInvalid) {
    return {
      isPlaceholderSkeleton: true,
      readyForPublication: false,
      degraded: true,
      reason: 'figure.json 结构无效，无法核验图表状态',
      lanes,
    }
  }
  if (options.dataBindingMode === 'placeholder_skeleton') {
    if (options.renderMode === 'quantitative_py' || options.renderMode === 'hybrid_panels') {
      return {
        isPlaceholderSkeleton: true,
        readyForPublication: false,
        degraded: true,
        reason: '当前图表处于 placeholder_skeleton 未绑定实测数据状态，不能通过定量预检或直接定稿',
        lanes,
      }
    }
    if (options.renderMode === 'microscopy_panel') {
      return {
        isPlaceholderSkeleton: true,
        readyForPublication: false,
        degraded: true,
        reason: options.panels.length === 0
          ? '实拍图像拼版处于 placeholder_skeleton 状态，尚未配置子板与原始影像'
          : '实拍图像拼版处于 placeholder_skeleton 状态，尚未绑定可校验原图文件',
        lanes,
      }
    }
    if (options.previewCount === 0) {
      return {
        isPlaceholderSkeleton: true,
        readyForPublication: false,
        degraded: true,
        reason: '概念示意图尚未生成可预览的矢量或底稿图件',
        lanes,
      }
    }
    if (options.preflightError) {
      return {
        isPlaceholderSkeleton: true,
        readyForPublication: false,
        degraded: true,
        reason: options.preflightError,
        lanes,
      }
    }
    return {
      isPlaceholderSkeleton: true,
      readyForPublication: options.preflight?.pass === true,
      degraded: false,
      reason: '',
      lanes,
    }
  }
  if (options.dataBindingCount === 0) {
    return {
      isPlaceholderSkeleton: true,
      readyForPublication: false,
      degraded: true,
      reason: 'live_bound 图表缺少有效的数据绑定记录',
      lanes,
    }
  }
  if (options.preflightError) {
    return {
      isPlaceholderSkeleton: false,
      readyForPublication: false,
      degraded: true,
      reason: options.preflightError,
      lanes,
    }
  }
  if (options.renderMode === 'microscopy_panel') {
    const status = options.imagingComplianceAudit?.status
    const failed = status === 'fail'
    return {
      isPlaceholderSkeleton: false,
      readyForPublication: status === 'pass' && options.previewCount > 0,
      degraded: failed,
      reason: failed ? (options.imagingComplianceAudit?.notes || '实拍图像合规审计未通过') : '',
      lanes,
    }
  }
  return {
    isPlaceholderSkeleton: false,
    readyForPublication: options.preflight?.pass === true,
    degraded: false,
    reason: '',
    lanes,
  }
}

function isPlainContainedFile(rootDir: string, relPath: string): string | null {
  const parts = relPath.split('/')
  let current = rootDir
  for (const part of parts.slice(0, -1)) {
    current = join(current, part)
    const st = lstatSync(current, { throwIfNoEntry: false })
    if (!st || st.isSymbolicLink() || !st.isDirectory()) return null
  }
  const candidate = join(current, parts.at(-1)!)
  return isPlainRegularFile(candidate) ? candidate : null
}

interface ResolvedFigureTarget {
  readonly mode: 'object' | 'fallback'
  readonly objectId: string | null
  readonly topicId: string | null
  readonly nodeId: string | null
  readonly draftRevision: number
  readonly currentVersion: number
  readonly draftDir: string
  readonly assetsDir: string
}

const IMAGE_GEN_API_KEY_REF = credentialRef('IMAGE_GEN_API_KEY')

const FIGURES_PROMPT_SECTION = [
  '你是科研修辞制图与视觉规范专责智能体（werden-figures），严格遵守三层图本体边界：',
  '1) werden_plot 图库（58 套图型、32 套 OKLab/CVD 调色板、15 套期刊预设）是只读能力目录，定量数据图先调用 werden_plot_catalog 选型；',
  '2) library/ 下从论文拆解的图表素材（material）仅作证据与修辞构图参考（可用 werden_figure_list 检索、werden_material_image_resolve 获取参考切图路径供 read_image 查看或传给生图参考），绝不直接当作自产画布节点，也不搬运原图文字或实测数据；',
  '3) 自产图表写入 figure 对象 objects/<objectId>/：脚本、预检报告与可编辑 SVG 存入 draft/，对照图、PDF 和 PNG 存入 assets/。有稿件时按 figureTableStoryboard 对齐槽位，冻结后检查回执。',
  '定量图只用 Python/matplotlib 读实测数据，不用 AI 生图。可用 sourceObjectId 或 sourceExperimentId + resultTableId，核对 autoMapped 和 columnMapping。概念图可直接用 SVG/Tavotto 组装，也可参考素材后用 werden_figure_generate_concept、werden_figure_vectorize_svg 和 werden_tavotto_open 精修，没做视觉对照就明确标注。',
].join('\n')

const EXPERIMENT_FIGURE_PROMPT_SECTION = [
  '实验结果可视化可用 werden_plot_catalog / werden_plot_scaffold，脚本存入 objects/<objectId>/draft/。传入 objectId 或 topicId，以及承载实测 CSV、TSV、JSON、JSONL 的 sourceObjectId 或实验结果表。核对列映射，必要时传 columnMapping。',
  '未降级且已映射的脚本运行后输出预检报告、SVG、PDF 和 300 dpi PNG；可用 werden_tavotto_open 精修、werden_figure_freeze 冻结。',
].join('\n')

export const name = 'werden-figure-studio'
export const inject = ['werdenWorkspace', 'werdenObjects', 'werdenAgents']

export class WerdenFigureStudioService extends Service {
  static inject = inject
  readonly sidecar: TavottoSidecarManager

  constructor(ctx: Context, config: Config) {
    super(ctx, 'werdenFigureStudio')
    const workspace = ctx.werdenWorkspace
    const plotDir = locateWerdenPlotSource()
    this.sidecar = new TavottoSidecarManager({
      ...(config.tavottoCommand.trim() ? { tavottoCommand: config.tavottoCommand.trim() } : {}),
      resolveTavottoCommand: () => workspace.preferences?.getPreferences().tavottoCommand?.trim() || config.tavottoCommand.trim() || undefined,
      resolvePythonCommand: () => workspace.preferences?.getPreferences().pythonCommand?.trim() || undefined,
      ...(config.preferredPort >= 1024 ? { preferredPort: config.preferredPort } : {}),
      startupTimeoutMs: config.startupTimeoutMs,
      autoProvision: config.autoProvision !== false,
      runtimeDir: join(workspace.pathFor('controlRoot'), 'runtimes', 'tavotto'),
      tavottoSpec: config.tavottoSpec?.trim() || PINNED_TAVOTTO_SPEC,
      ...(plotDir ? { werdenPlotDir: plotDir } : {}),
    })

    const tools = createFigureStudioTools(this, exec => {
      const sessionId = exec.agent?.id
      if (!sessionId) return undefined
      const binding = ctx.werdenWorkspace.getBinding(sessionId)
      return binding ? turnProvenance(binding, exec) : undefined
    })
    const quantitativeTools = tools.slice(0, 6)

    ctx.effect(() =>
      ctx.werdenAgents.registerSpecialistDomain({
        presetId: 'werden-figures',
        nodeKind: 'figure',
        promptSection: FIGURES_PROMPT_SECTION,
        skills: [],
        tools: [...tools],
      }),
    )

    ctx.effect(() =>
      ctx.werdenAgents.registerSpecialistDomain({
        presetId: 'werden-experiment-figures',
        extendsPreset: 'werden-experiment',
        nodeKind: 'experiment',
        promptSection: EXPERIMENT_FIGURE_PROMPT_SECTION,
        skills: [],
        tools: [...quantitativeTools],
      }),
    )

    ctx.effect(() => async () => {
      await this.sidecar.dispose()
    })
  }

  private assertUuid(id: string, code = 'INVALID_OBJECT_ID'): string {
    const trimmed = id.trim()
    if (!UUID_RE.test(trimmed)) {
      throw new FigureStudioError(`无效的对象编号：${id}`, code)
    }
    return trimmed
  }

  private resolveTopicId(topicRef?: string): string | null {
    if (!topicRef || !topicRef.trim()) return null
    const needle = topicRef.trim()
    const topic = this.ctx.werdenWorkspace.snapshot().topics.find(t => t.id === needle || t.slug === needle)
    return topic ? topic.id : null
  }

  private async readExistingFigureDocument(objectId: string): Promise<Record<string, unknown> | undefined> {
    try {
      const parsed: unknown = JSON.parse(await this.ctx.werdenObjects.read(objectId, 'figure.json'))
      if (!isRecord(parsed)) {
        throw new FigureStudioError('现有 figure.json 顶层必须为 JSON 对象', 'INVALID_FIGURE_DOCUMENT')
      }
      return parsed
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : ''
      if (code === 'ENOENT' || code === 'OBJECT_FILE_NOT_FOUND') return undefined
      throw error
    }
  }

  /** Idempotently mount a figure object onto a scientific question on the topic's Question Evolution Canvas. */
  private ensureQuestionLink(topicId: string | null, objectId: string | null, targetQuestionId?: string): void {
    const qRef = targetQuestionId?.trim()
    if (!topicId || !objectId || !qRef) return
    const qc = this.ctx.werdenWorkspace.questionCanvas
    if (!qc) return
    const resolved = qc.resolveQuestionRef(topicId, qRef)
    if (!resolved) return
    qc.linkObjectToQuestion({
      topicId,
      objectId,
      questionId: resolved.id,
      relation: 'validates',
    })
  }

  /** Idempotently connect a live-bound source object to this figure so standalone charts track upstream staleness. */
  private ensureDerivesEdge(topicId: string, sourceObjectId: string, figureObjectId: string): void {
    if (sourceObjectId === figureObjectId) return
    const snapshot = this.ctx.werdenWorkspace.topicObjectSnapshot(topicId)
    const activeIds = new Set(snapshot.objects.filter(row => row.state === 'active').map(row => row.objectId))
    if (!activeIds.has(sourceObjectId) || !activeIds.has(figureObjectId)) return
    const exists = snapshot.objectEdges.some(
      edge =>
        !edge.crossTopic &&
        edge.fromObjectId === sourceObjectId &&
        edge.toObjectId === figureObjectId &&
        edge.relation === 'derives',
    )
    if (exists) return
    this.ctx.werdenWorkspace.upsertObjectEdge({
      id: randomUUID(),
      fromObjectId: sourceObjectId,
      toObjectId: figureObjectId,
      relation: 'derives',
      createdInTopicId: topicId,
    })
  }

  private objectDirs(objectId: string): { draftDir: string; assetsDir: string } {
    const root = join(this.ctx.werdenWorkspace.pathFor('objectsRoot'), objectId)
    return {
      draftDir: join(root, 'draft'),
      assetsDir: join(root, 'assets'),
    }
  }

  async resolveFigureTarget(options: {
    readonly objectId?: string
    readonly topicId?: string
    readonly nodeId?: string
    readonly title?: string
    readonly createIfMissing?: boolean
  }): Promise<ResolvedFigureTarget> {
    const objects = this.ctx.werdenObjects
    if (options.objectId && options.objectId.trim()) {
      const id = this.assertUuid(options.objectId)
      const inspected = await objects.inspect(id)
      if (inspected.kind !== 'figure') {
        throw new FigureStudioError(`目标对象 ${id} 类型为 ${inspected.kind}，仅支持 kind="figure" 对象`, 'OBJECT_KIND_MISMATCH')
      }
      if (inspected.status === 'archived') {
        throw new FigureStudioError(`图表对象 ${id} 已归档，无法写入`, 'OBJECT_ARCHIVED')
      }
      const { draftDir, assetsDir } = this.objectDirs(id)
      return {
        mode: 'object',
        objectId: id,
        topicId: inspected.topicId,
        nodeId: inspected.nodeId,
        draftRevision: inspected.draftRevision,
        currentVersion: inspected.currentVersion,
        draftDir,
        assetsDir,
      }
    }

    const resolvedTopicId = this.resolveTopicId(options.topicId)
    const nodeId = options.nodeId?.trim() || null

    if (nodeId) {
      const existingId = objects.objectForNode(nodeId)
      if (existingId) {
        const inspected = await objects.inspect(existingId)
        if (inspected.kind !== 'figure') {
          throw new FigureStudioError(`画布节点 ${nodeId} 绑定的是 ${inspected.kind} 对象，而非 figure 对象`, 'OBJECT_KIND_MISMATCH')
        }
        if (inspected.status !== 'archived') {
          const { draftDir, assetsDir } = this.objectDirs(existingId)
          return {
            mode: 'object',
            objectId: existingId,
            topicId: inspected.topicId,
            nodeId: inspected.nodeId,
            draftRevision: inspected.draftRevision,
            currentVersion: inspected.currentVersion,
            draftDir,
            assetsDir,
          }
        }
      }
      if (resolvedTopicId && options.createIfMissing !== false) {
        const created = await objects.create('figure', resolvedTopicId, nodeId, options.title ? { title: options.title } : undefined)
        const { draftDir, assetsDir } = this.objectDirs(created.id)
        return {
          mode: 'object',
          objectId: created.id,
          topicId: resolvedTopicId,
          nodeId,
          draftRevision: created.draftRevision,
          currentVersion: created.currentVersion,
          draftDir,
          assetsDir,
        }
      }
    }

    if (resolvedTopicId) {
      if (options.createIfMissing !== false) {
        const created = await objects.create('figure', resolvedTopicId, null, options.title ? { title: options.title } : undefined)
        const { draftDir, assetsDir } = this.objectDirs(created.id)
        return {
          mode: 'object',
          objectId: created.id,
          topicId: resolvedTopicId,
          nodeId: null,
          draftRevision: created.draftRevision,
          currentVersion: created.currentVersion,
          draftDir,
          assetsDir,
        }
      }
      const existing = (await objects.list(resolvedTopicId)).filter(row => row.kind === 'figure')
      const latest = existing.at(-1)
      if (latest) {
        const { draftDir, assetsDir } = this.objectDirs(latest.id)
        return {
          mode: 'object',
          objectId: latest.id,
          topicId: latest.topicId,
          nodeId: latest.nodeId,
          draftRevision: latest.draftRevision,
          currentVersion: latest.currentVersion,
          draftDir,
          assetsDir,
        }
      }
    }

    const fallbackDir = join(this.ctx.werdenWorkspace.pathFor('libraryMaterials'), 'figures')
    return {
      mode: 'fallback',
      objectId: null,
      topicId: resolvedTopicId,
      nodeId: null,
      draftRevision: 0,
      currentVersion: 0,
      draftDir: fallbackDir,
      assetsDir: fallbackDir,
    }
  }

  resolveFiguresDir(topicId?: string, objectId?: string): string {
    if (objectId && UUID_RE.test(objectId.trim())) {
      return this.objectDirs(objectId.trim()).draftDir
    }
    if (topicId && topicId.trim()) {
      const resolvedTopicId = this.resolveTopicId(topicId)
      if (resolvedTopicId) {
        const bound = this.ctx.werdenWorkspace
          .snapshot(resolvedTopicId)
          .nodes.filter(n => n.kind === 'figure')
          .map(n => this.ctx.werdenObjects.objectForNode(n.id))
          .find((id): id is string => Boolean(id))
        if (bound) return this.objectDirs(bound).draftDir
      }
    }
    return join(this.ctx.werdenWorkspace.pathFor('libraryMaterials'), 'figures')
  }

  async resolveSourceData(sourceObjectId: string, targetDraftDir: string): Promise<FigureSourceDataContext> {
    const id = this.assertUuid(sourceObjectId, 'INVALID_SOURCE_OBJECT_ID')
    let inspected: Awaited<ReturnType<Context['werdenObjects']['inspect']>>
    try {
      inspected = await this.ctx.werdenObjects.inspect(id)
    } catch (error) {
      throw new FigureStudioError(`未找到数据源对象：${id}`, 'SOURCE_OBJECT_NOT_FOUND', { cause: error })
    }
    if (inspected.status === 'archived') {
      throw new FigureStudioError(`数据源对象 ${id} 已归档`, 'SOURCE_OBJECT_ARCHIVED')
    }
    const { draftDir, assetsDir } = this.objectDirs(id)
    const files: FigureSourceDataFile[] = []
    const scanFolder = (folder: 'assets' | 'draft', names: readonly string[], baseDir: string) => {
      for (const filename of names) {
        if (IGNORED_DATA_FILES.has(filename.toLowerCase()) && (folder === 'draft' || filename === 'object.json')) continue
        const ext = extname(filename).toLowerCase()
        if (!DATA_FILE_EXTS.has(ext)) continue
        const absPath = join(baseDir, filename)
        if (!isPlainRegularFile(absPath)) continue
        const format = ext.slice(1) as FigureSourceDataFile['format']
        const relPath = relative(targetDraftDir, absPath).split(sep).join('/')
        const bytes = readFileSync(absPath)
        files.push({
          filename,
          relativePath: relPath,
          location: folder,
          format,
          ...profileData(bytes, format),
          sha256: sha256(bytes),
        })
      }
    }
    scanFolder('assets', inspected.assets, assetsDir)
    scanFolder('draft', inspected.draftFiles, draftDir)
    return {
      sourceObjectId: id,
      sourceKind: inspected.kind,
      files,
    }
  }

  /**
   * Resolve one registered experiment result table into a live data binding context.
   * The table is read through the ObjectStore (no direct path escape) and its sha256 is
   * verified against the experiment document before a figure may claim `live_bound`.
   */
  async resolveExperimentResultTable(
    experimentId: string,
    resultTableId: string,
    targetDraftDir: string,
  ): Promise<FigureSourceDataContext> {
    const id = this.assertUuid(experimentId)
    const tableId = resultTableId.trim()
    if (!tableId) {
      throw new FigureStudioError('resultTableId 不能为空', 'INVALID_RESULT_TABLE_ID')
    }
    let inspected: Awaited<ReturnType<typeof this.ctx.werdenObjects.inspect>>
    try {
      inspected = await this.ctx.werdenObjects.inspect(id)
    } catch (error) {
      throw new FigureStudioError(`未找到实验对象：${id}`, 'SOURCE_OBJECT_NOT_FOUND', { cause: error })
    }
    if (inspected.kind !== 'experiment') {
      throw new FigureStudioError(`数据源对象 ${id} 类型为 ${inspected.kind}，resultTableId 只能绑定 experiment 对象`, 'SOURCE_OBJECT_KIND_MISMATCH')
    }
    if (inspected.status === 'archived') {
      throw new FigureStudioError(`实验对象 ${id} 已归档`, 'SOURCE_OBJECT_ARCHIVED')
    }
    let rawDocument: string
    try {
      rawDocument = (await this.ctx.werdenObjects.readBytes(id, 'experiment.json')).toString('utf8')
    } catch (error) {
      throw new FigureStudioError(`实验对象 ${id} 缺少可读的 experiment.json 结构化文档`, 'SOURCE_DOCUMENT_NOT_FOUND', { cause: error })
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(rawDocument)
    } catch (error) {
      if (error instanceof SyntaxError) {
        throw new FigureStudioError(`实验对象 ${id} 的 experiment.json 不是合法 JSON`, 'SOURCE_DOCUMENT_INVALID')
      }
      throw error
    }
    if (!isRecord(parsed) || !Array.isArray(parsed.resultTables)) {
      throw new FigureStudioError(`实验对象 ${id} 缺少 resultTables 列表`, 'SOURCE_DOCUMENT_INVALID')
    }
    const table = parsed.resultTables.find((row): row is Record<string, unknown> => isRecord(row) && row.tableId === tableId)
    if (!table) {
      const known = parsed.resultTables
        .filter(isRecord)
        .map(row => (typeof row.tableId === 'string' ? row.tableId : ''))
        .filter(Boolean)
      throw new FigureStudioError(
        `实验对象 ${id} 中不存在结果表 ${tableId}${known.length ? `；可选：${known.join(', ')}` : ''}`,
        'RESULT_TABLE_NOT_FOUND',
      )
    }
    if (table.format === 'parquet') {
      throw new FigureStudioError(`结果表 ${tableId} 为 parquet 格式，绘图绑定暂不支持二进制 parquet`, 'RESULT_TABLE_FORMAT_UNSUPPORTED')
    }
    const filePath = typeof table.filePath === 'string' ? table.filePath : ''
    const draftPrefix = 'draft/'
    if (!filePath.startsWith(draftPrefix)) {
      throw new FigureStudioError(`结果表 ${tableId} 的 filePath 必须位于 draft/ 下，实际为 "${filePath}"`, 'RESULT_TABLE_PATH_UNSUPPORTED')
    }
    const draftRelPath = filePath.slice(draftPrefix.length)
    const ext = extname(draftRelPath).toLowerCase()
    if (!DATA_FILE_EXTS.has(ext)) {
      throw new FigureStudioError(`结果表 ${tableId} 的文件类型 ${ext || '(无后缀)'} 不是可解析的 .csv/.tsv/.json/.jsonl`, 'RESULT_TABLE_FORMAT_UNSUPPORTED')
    }
    let bytes: Uint8Array
    try {
      bytes = await this.ctx.werdenObjects.readBytes(id, draftRelPath)
    } catch (error) {
      throw new FigureStudioError(`结果表 ${tableId} 的文件不存在：${filePath}`, 'RESULT_TABLE_FILE_MISSING', { cause: error })
    }
    const actual = sha256(bytes)
    const declared = typeof table.sha256 === 'string' ? table.sha256.toLowerCase() : ''
    if (!/^[a-f\d]{64}$/i.test(declared)) {
      throw new FigureStudioError(`结果表 ${tableId} 缺少有效 sha256，请先用 experiment_register_result_table 重新登记`, 'RESULT_TABLE_HASH_MISSING')
    }
    if (declared !== actual) {
      throw new FigureStudioError(`结果表 ${tableId} 的内容哈希与实验登记不一致（登记 ${declared}，实际 ${actual}）`, 'RESULT_TABLE_HASH_MISMATCH')
    }
    const l1InputHash = typeof table.l1InputHash === 'string' && /^[a-f\d]{64}$/i.test(table.l1InputHash) ? table.l1InputHash.toLowerCase() : ''
    if (!l1InputHash) {
      throw new FigureStudioError(`结果表 ${tableId} 缺少 l1InputHash，请先用 experiment_register_result_table 重新登记`, 'RESULT_TABLE_L1_HASH_MISSING')
    }
    const format = ext.slice(1) as FigureSourceDataFile['format']
    const sourceDraftDir = join(this.ctx.werdenWorkspace.pathFor('objectsRoot'), id, 'draft')
    const relativePath = relative(targetDraftDir, join(sourceDraftDir, draftRelPath)).split(sep).join('/')
    return {
      sourceObjectId: id,
      sourceKind: 'experiment',
      files: [{
        filename: basename(draftRelPath),
        relativePath,
        location: 'draft',
        format,
        ...profileData(bytes, format),
        sha256: actual,
      }],
      resultTableId: tableId,
      l1InputHash,
    }
  }

  resolveInspirationMaterial(inspirationMaterialId: string): FigureInspirationContext {
    const id = inspirationMaterialId.trim()
    if (!id) {
      throw new FigureStudioError('inspirationMaterialId 不能为空', 'INVALID_INSPIRATION_ID')
    }
    const rec = this.ctx.werdenWorkspace.materialGallery.get(id)
    if (!rec) {
      throw new FigureStudioError(`未在素材库中找到参考图表素材：${id}`, 'INSPIRATION_MATERIAL_NOT_FOUND')
    }
    return {
      materialId: rec.materialId,
      title: rec.title,
      figureTaxonomy: rec.figureTaxonomy,
      summaryTagZh: rec.summaryTagZh,
      ...(rec.captionZh || rec.caption ? { caption: rec.captionZh || rec.caption } : {}),
      ...(rec.paperTitle ? { paperTitle: rec.paperTitle } : {}),
      ...(rec.paperId ? { paperId: rec.paperId } : {}),
      anchorId: rec.anchorId,
    }
  }

  async status(signal?: AbortSignal): Promise<TavottoStatusSnapshot> {
    return this.sidecar.status(signal)
  }

  async provision(signal?: AbortSignal): Promise<TavottoStatusSnapshot> {
    return this.sidecar.provision(signal)
  }

  async start(
    options: {
      objectId?: string
      topicId?: string
      nodeId?: string
      openStem?: string
      restart?: boolean
      signal?: AbortSignal
    } = {},
  ): Promise<TavottoStatusSnapshot & { objectId: string | null; address: string }> {
    const target = await this.resolveFigureTarget({
      ...(options.objectId ? { objectId: options.objectId } : {}),
      ...(options.topicId ? { topicId: options.topicId } : {}),
      ...(options.nodeId ? { nodeId: options.nodeId } : {}),
      createIfMissing: false,
    })
    const snap = await this.sidecar.start({
      figuresDir: target.draftDir,
      ...(options.openStem ? { openStem: options.openStem } : {}),
      ...(options.restart === true ? { restart: true } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
    })
    const address = target.objectId
      ? `werden:figure/${encodeURIComponent(target.objectId)}`
      : options.openStem
        ? `werden:tavotto/${encodeURIComponent(options.openStem)}`
        : 'werden:tavotto/workspace'
    return {
      ...snap,
      objectId: target.objectId,
      address,
    }
  }

  async stop(): Promise<void> {
    await this.sidecar.stop()
  }

  catalog(query = '', category?: string): FigurePlottingCatalog {
    return getFigurePlottingCatalog(query, category)
  }

  getFigurePlottingCatalog(query = '', category?: string): FigurePlottingCatalog {
    return getFigurePlottingCatalog(query, category)
  }

  resolvePreviewImage(templateId: string): string | null {
    const raw = templateId.replace(/\.png$/i, '').trim()
    if (!raw || raw.includes('..') || !/^[a-z0-9_-]+(?:\.[a-z0-9_-]+)?$/i.test(raw)) return null
    const canonical = PLOT_TEMPLATE_ALIASES[raw] ?? raw
    const here = dirname(fileURLToPath(import.meta.url))
    for (const stem of canonical === raw ? [raw] : [canonical, raw]) {
      const candidates = [
        resolve(here, '../python/werden_plot/previews', `${stem}.png`),
        resolve(process.cwd(), 'packages/experiment/figure-studio/python/werden_plot/previews', `${stem}.png`),
      ]
      for (const candidate of candidates) {
        if (existsSync(candidate)) return candidate
      }
    }
    return null
  }

  async resolveFigureObjectAsset(
    objectId: string,
    filename: string,
  ): Promise<{ readonly filePath: string; readonly contentType: string } | null> {
    const cleanId = objectId.trim()
    const cleanFile = filename.trim()
    if (!UUID_RE.test(cleanId) || !SAFE_ASSET_REL_RE.test(cleanFile) || cleanFile.includes('..')) {
      return null
    }
    const ext = extname(cleanFile).toLowerCase()
    const contentType = ASSET_CONTENT_TYPES[ext]
    if (!contentType) return null

    let inspected: Awaited<ReturnType<Context['werdenObjects']['inspect']>>
    try {
      inspected = await this.ctx.werdenObjects.inspect(cleanId)
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : ''
      if (code === 'OBJECT_NOT_FOUND' || code === 'INVALID_OBJECT_ID') return null
      throw error
    }
    if (inspected.kind !== 'figure' || inspected.status !== 'active') return null

    const { draftDir, assetsDir } = this.objectDirs(cleanId)
    const searchOrder = ext === '.py' || ext === '.json' ? [draftDir, assetsDir] : [assetsDir, draftDir]
    for (const dir of searchOrder) {
      const candidate = isPlainContainedFile(dir, cleanFile)
      if (candidate) {
        return { filePath: candidate, contentType }
      }
    }
    return null
  }

  async inspectFigureObject(objectId: string): Promise<FigureObjectInspection> {
    const id = this.assertUuid(objectId)
    const inspected = await this.ctx.werdenObjects.inspect(id)
    if (inspected.kind !== 'figure') {
      throw new FigureStudioError(`对象 ${id} 类型为 ${inspected.kind}，非科研图表对象`, 'OBJECT_KIND_MISMATCH')
    }
    const { draftDir, assetsDir } = this.objectDirs(id)

    const previews: FigureObjectPreviewAsset[] = []
    const seenPreviewNames = new Set<string>()
    const collectPreviews = (location: 'assets' | 'draft', names: readonly string[]) => {
      for (const file of names) {
        const ext = extname(file).toLowerCase()
        if (ext !== '.svg' && ext !== '.png' && ext !== '.pdf') continue
        // Allow safe nested relative paths (e.g. figures/fig1.png); assets win over draft.
        if (!SAFE_ASSET_REL_RE.test(file) || file.includes('..') || seenPreviewNames.has(file)) continue
        seenPreviewNames.add(file)
        previews.push({
          filename: file,
          location,
          format: ext.slice(1) as 'svg' | 'png' | 'pdf',
          previewUrl: `/werden/api/figure-studio/object/${encodeURIComponent(id)}/preview/${encodeURIComponent(file)}`,
        })
      }
    }
    collectPreviews('assets', inspected.assets)
    collectPreviews('draft', inspected.draftFiles)

    let preferredPreviewPath = ''
    let hasFigureDocument = false
    let documentInvalid = false
    let renderMode: FigureRenderMode | null = null
    let dataBindingMode: FigureDataBindingMode | null = null
    let dataBindingCount = 0
    let panels: FigurePanelSpec[] = []
    let imagingComplianceAudit: ImagingComplianceAudit | null = null
    if (inspected.draftFiles.includes('figure.json')) {
      hasFigureDocument = true
      try {
        const doc = await this.readExistingFigureDocument(id)
        if (typeof doc?.previewAssetPath === 'string' && doc.previewAssetPath.trim()) {
          preferredPreviewPath = doc.previewAssetPath.trim()
        }
        renderMode = isFigureRenderMode(doc?.renderMode) ? doc.renderMode : null
        dataBindingMode =
          doc?.dataBindingMode === 'live_bound' || doc?.dataBindingMode === 'placeholder_skeleton'
            ? doc.dataBindingMode
            : null
        dataBindingCount = Array.isArray(doc?.dataBindings) ? doc.dataBindings.length : 0
        panels = normalizePanels(doc?.panels)
        if (isRecord(doc?.qualityAudit)) {
          imagingComplianceAudit = parseImagingComplianceAudit(doc.qualityAudit.imagingComplianceAudit)
        }
      } catch (err) {
        if (err instanceof FigureStudioError && err.code === 'INVALID_FIGURE_DOCUMENT') {
          documentInvalid = true
        } else {
          throw err
        }
      }
    }

    const preferredPreview = preferredPreviewPath
      ? previews.find(p => `${p.location}/${p.filename}` === preferredPreviewPath)
      : undefined

    const primaryPreview =
      preferredPreview ??
      previews.find(p => p.location === 'assets' && p.format === 'png') ??
      previews.find(p => p.location === 'draft' && p.format === 'svg') ??
      previews.find(p => p.format === 'png' || p.format === 'svg') ??
      null

    let preflight: FigurePreflightReport | null = null
    let preflightError: string | null = null
    if (inspected.draftFiles.includes('preflight.json')) {
      try {
        const text = await this.ctx.werdenObjects.read(id, 'preflight.json')
        const parsed: unknown = JSON.parse(text)
        if (isRecord(parsed)) {
          if (typeof parsed.journal === 'string' && typeof parsed.pass === 'boolean' &&
              ['geometry', 'fonts', 'lines', 'overlap', 'axes', 'color'].every(key => parsed[key] === undefined ||
                (isRecord(parsed[key]) && (parsed[key].pass === undefined || typeof parsed[key].pass === 'boolean'))) &&
              ['warnings', 'errors'].every(key => parsed[key] === undefined ||
                (Array.isArray(parsed[key]) && parsed[key].every(item => typeof item === 'string')))) {
            preflight = { ...parsed, pass: parsed.pass && parsed.readyForPublication !== false } as FigurePreflightReport
          } else preflightError = '预检报告缺少真实的期刊、检查结果或告警记录格式无效'
        } else {
          preflightError = 'preflight.json 格式无效（需要 JSON 对象）'
        }
      } catch (error) {
        preflightError = error instanceof SyntaxError ? '预检报告不是有效 JSON' : '预检报告无法安全读取'
      }
    }

    const scripts: FigureObjectScriptEntry[] = []
    for (const file of inspected.draftFiles) {
      if (extname(file).toLowerCase() !== '.py') continue
      const abs = join(draftDir, file)
      const stat = lstatSync(abs, { throwIfNoEntry: false })
      if (!stat || stat.isSymbolicLink() || !stat.isFile() || stat.size > 256 * 1024) continue
      const content = await this.ctx.werdenObjects.read(id, file)
      scripts.push({ filename: file, content, sizeBytes: stat.size })
    }

    const latest = await this.ctx.werdenObjects.inspect(id)
    if (latest.status !== 'active' || latest.draftRevision !== inspected.draftRevision) {
      throw new FigureStudioError('图表在读取期间已更新或已归档，请刷新', 'VERSION_CONFLICT')
    }
    const readiness = assessFigureDocumentReadiness({
      hasFigureDocument,
      documentInvalid,
      renderMode,
      dataBindingMode,
      dataBindingCount,
      panels,
      previewCount: previews.length,
      preflight,
      preflightError,
      imagingComplianceAudit,
    })
    return {
      objectId: id,
      topicId: inspected.topicId,
      nodeId: inspected.nodeId,
      kind: 'figure',
      status: inspected.status,
      draftRevision: inspected.draftRevision,
      currentVersion: inspected.currentVersion,
      versions: inspected.versions,
      draftFiles: inspected.draftFiles,
      assets: inspected.assets,
      previews,
      primaryPreviewUrl: primaryPreview?.previewUrl ?? null,
      preflight,
      preflightError,
      scripts,
      draftDir,
      assetsDir,
      address: `werden:figure/${encodeURIComponent(id)}`,
      renderMode,
      dataBindingMode,
      panels,
      imagingComplianceAudit,
      readyForPublication: readiness.readyForPublication,
      degraded: readiness.degraded,
      reason: readiness.reason,
    }
  }

  private resolveSafeRawImageCandidate(objectId: string, rawImagePath: string): string | null {
    if (!isSafeRelativeRawImagePath(rawImagePath)) return null
    const clean = rawImagePath.trim()
    const { draftDir, assetsDir } = this.objectDirs(objectId)
    const objectRoot = dirname(draftDir)
    const dataRoot = this.ctx.werdenWorkspace.dataRoot
    const tryInside = (baseDir: string, relPath: string): string | null => {
      if (!existsSync(baseDir)) return null
      const candidate = join(baseDir, relPath)
      if (!isPlainRegularFile(candidate)) return null
      const realBase = realpathSync(baseDir)
      const realCandidate = realpathSync(candidate)
      const rel = relative(realBase, realCandidate)
      if (!rel || rel.startsWith('..')) return null
      return realCandidate
    }
    if (clean.startsWith('assets/')) {
      return tryInside(assetsDir, clean.slice('assets/'.length))
    }
    if (clean.startsWith('draft/')) {
      return tryInside(draftDir, clean.slice('draft/'.length))
    }
    if (clean.startsWith('library/')) {
      const libraryRoot = join(dataRoot, 'library')
      return tryInside(libraryRoot, clean.slice('library/'.length))
    }
    return tryInside(assetsDir, clean) ?? tryInside(objectRoot, clean)
  }

  private async verifyMicroscopyAttachments(
    objectId: string,
    inspected: Awaited<ReturnType<Context['werdenObjects']['inspect']>>,
    panels: readonly FigurePanelSpec[],
    dataBindings: readonly Record<string, unknown>[],
    signal?: AbortSignal,
  ): Promise<{ readonly verifiedCount: number; readonly issues: readonly string[] }> {
    const issues: string[] = []
    let verifiedCount = 0
    const bindingBySource = new Map<string, string>()
    for (const binding of dataBindings) {
      if (
        isRecord(binding) &&
        typeof binding.sourceObjectId === 'string' &&
        typeof binding.boundInputHash === 'string' &&
        /^[a-f\d]{64}$/i.test(binding.boundInputHash)
      ) {
        bindingBySource.set(binding.sourceObjectId, binding.boundInputHash.toLowerCase())
      }
    }

    const verifiedLocalSources = new Set<string>()
    for (const panel of panels) {
      if (panel.rawImagePath) {
        const localFallbackId = `${objectId}:${panel.panelId}`
        const bindingSourceId = panel.sourceObjectId ?? localFallbackId
        verifiedLocalSources.add(bindingSourceId)
        verifiedLocalSources.add(localFallbackId)
        const resolved = this.resolveSafeRawImageCandidate(objectId, panel.rawImagePath)
        if (!resolved) {
          issues.push(`子板 ${panel.panelId} 声明的原图路径无效或不存在：${panel.rawImagePath}`)
          continue
        }
        const actualHash = sha256(readFileSync(resolved))
        const expectedHash = bindingBySource.get(bindingSourceId) ?? bindingBySource.get(localFallbackId)
        if (expectedHash && expectedHash !== actualHash) {
          issues.push(`子板 ${panel.panelId} 原图 SHA-256 与已绑定摘要不一致`)
          continue
        }
        verifiedCount++
      } else if (panel.sourceKind === 'material_image' && panel.sourceObjectId) {
        try {
          const mat = await resolveMaterialReferenceImage(this.ctx.werdenWorkspace, panel.sourceObjectId, signal)
          const actualHash = sha256(mat.bytes)
          const expectedHash = bindingBySource.get(panel.sourceObjectId)
          if (expectedHash && expectedHash !== actualHash) {
            issues.push(`子板 ${panel.panelId} 素材原图 ${panel.sourceObjectId} SHA-256 与绑定摘要不一致`)
            continue
          }
          verifiedCount++
        } catch (error) {
          if (signal?.aborted) throw error
          issues.push(`子板 ${panel.panelId} 关联素材原图 ${panel.sourceObjectId} 无法核验：${error instanceof Error ? error.message : String(error)}`)
        }
      }
    }

    for (const binding of dataBindings) {
      if (
        isRecord(binding) &&
        binding.sourceKind === 'material_image' &&
        typeof binding.sourceObjectId === 'string' &&
        binding.sourceObjectId.trim()
      ) {
        const sourceId = binding.sourceObjectId.trim()
        if (sourceId.startsWith(`${objectId}:`) || verifiedLocalSources.has(sourceId)) {
          continue
        }
        const declaredHash = typeof binding.boundInputHash === 'string' ? binding.boundInputHash.toLowerCase() : ''
        try {
          const mat = await resolveMaterialReferenceImage(this.ctx.werdenWorkspace, sourceId, signal)
          const actualHash = sha256(mat.bytes)
          if (/^[a-f\d]{64}$/i.test(declaredHash) && declaredHash !== actualHash) {
            issues.push(`素材原图 ${sourceId} SHA-256 与绑定记录不一致`)
          } else if (verifiedCount === 0) {
            verifiedCount++
          }
        } catch (error) {
          if (signal?.aborted) throw error
          issues.push(`素材原图 ${sourceId} 无法核验：${error instanceof Error ? error.message : String(error)}`)
        }
      }
    }

    if (verifiedCount === 0 && issues.length === 0) {
      const { assetsDir } = this.objectDirs(objectId)
      for (const file of inspected.assets) {
        if (!/\.(?:png|jpe?g|tiff?|webp)$/i.test(file) || file.startsWith('compare_') || file.startsWith('rendered_')) {
          continue
        }
        const candidate = join(assetsDir, file)
        if (isPlainRegularFile(candidate)) {
          verifiedCount++
        }
      }
    }

    return { verifiedCount, issues }
  }

  async assessFigureDualLaneState(objectId: string): Promise<FigureDualLaneState> {
    const inspected = await this.inspectFigureObject(objectId)
    return {
      isPlaceholderSkeleton: inspected.dataBindingMode !== 'live_bound',
      readyForPublication: inspected.readyForPublication,
      degraded: inspected.degraded,
      reason: inspected.reason,
      lanes: {
        bindDataSource: {
          available: true,
          sourceKinds: FIGURE_SOURCE_KINDS,
        },
        conceptOrPanelStart: {
          available: true,
          renderModes: FIGURE_RENDER_MODES,
        },
      },
    }
  }

  async recordFigureAudit(
    objectId: string,
    options: {
      readonly visualSelfCheck?: {
        readonly noTextOverlap: boolean
        readonly honestAxisRange: boolean
        readonly noChartjunk: boolean
        readonly notes: string
      }
      readonly imagingCompliance?: {
        readonly status?: 'pass' | 'warning' | 'fail'
        readonly minDpiOk?: boolean
        readonly scaleBarPresent?: boolean
        readonly noNonlinearContrast?: boolean
        readonly rawUneditedAttached?: boolean
        readonly notes?: string
      }
      readonly provenance?: FigureObjectProvenance
      readonly signal?: AbortSignal
    } = {},
  ): Promise<FigureAuditResult> {
    options.signal?.throwIfAborted()
    const id = this.assertUuid(objectId)
    const inspected = await this.ctx.werdenObjects.inspect(id)
    if (inspected.kind !== 'figure') throw new FigureStudioError(`对象 ${id} 类型为 ${inspected.kind}，非科研图表对象`, 'OBJECT_KIND_MISMATCH')
    if (inspected.status === 'archived') throw new FigureStudioError(`图表对象 ${id} 已归档`, 'OBJECT_ARCHIVED')
    if (!inspected.draftFiles.includes('figure.json')) {
      throw new FigureStudioError(`图表对象 ${id} 缺少 figure.json，请先调用 werden_plot_scaffold`, 'FIGURE_DOCUMENT_MISSING')
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(await this.ctx.werdenObjects.read(id, 'figure.json'))
    } catch (error) {
      throw new FigureStudioError(`图表对象 ${id} 的 figure.json 不是有效 JSON`, 'FIGURE_DOCUMENT_INVALID', { cause: error })
    }
    if (!isRecord(parsed) || !isRecord(parsed.declaredSizeMm) || !isRecord(parsed.qualityAudit)) {
      throw new FigureStudioError(`图表对象 ${id} 的 figure.json 结构无效`, 'FIGURE_DOCUMENT_INVALID')
    }
    const declaredWidth = finitePositive(parsed.declaredSizeMm.width)
    const declaredHeight = finitePositive(parsed.declaredSizeMm.height)
    if (!declaredWidth || !declaredHeight) throw new FigureStudioError(`figure.json 缺少有效 declaredSizeMm`, 'FIGURE_DOCUMENT_INVALID')

    const preflightInspection = await this.inspectFigureObject(id)
    const report = preflightInspection.preflight
    const renderMode = isFigureRenderMode(parsed.renderMode) ? parsed.renderMode : 'quantitative_py'
    const dataBindingMode = parsed.dataBindingMode === 'live_bound' ? 'live_bound' : 'placeholder_skeleton'
    const isPlaceholderQuant =
      dataBindingMode === 'placeholder_skeleton' &&
      (renderMode === 'quantitative_py' || renderMode === 'hybrid_panels')

    const reasons: string[] = []
    let nextPreflight: Record<string, unknown> | undefined = isRecord(parsed.qualityAudit.preflight)
      ? parsed.qualityAudit.preflight
      : undefined
    let preflightStatus: string =
      nextPreflight && typeof nextPreflight.status === 'string' ? nextPreflight.status : 'pending'

    if (report) {
      const width = finitePositive(report.geometry?.width_mm) ?? declaredWidth
      const height = finitePositive(report.geometry?.height_mm) ?? declaredHeight
      const minFontPt = finiteNonNegative(report.fonts?.min_pt) ?? finiteNonNegative(report.lines?.min_pt) ?? 0
      const fontType42 = report.fonts?.fonttype === 42
      const colorStatus = (report.color?.cvd_status ?? '').toLowerCase()
      const cvdGrade: 'pass' | 'warning' | 'fail' = /pass|safe|ok/.test(colorStatus)
        ? 'pass'
        : /fail|unsafe/.test(colorStatus)
          ? 'fail'
          : 'warning'
      let status: 'pass' | 'warning' | 'fail' = report.pass === true ? 'pass' : report.pass === false ? 'fail' : 'warning'
      if (isPlaceholderQuant && status === 'pass') {
        status = 'warning'
        reasons.push('图表仍为 placeholder_skeleton 未绑定实测数据，不可标记定量预检通过')
      }
      preflightStatus = status
      nextPreflight = {
        ranAt: new Date().toISOString(),
        actualWidthMm: width,
        actualHeightMm: height,
        sizeErrorMm: Math.max(Math.abs(width - declaredWidth), Math.abs(height - declaredHeight)),
        minFontPt,
        fontType42,
        cvdGrade,
        status,
      }
    } else if (isPlaceholderQuant) {
      if (nextPreflight && nextPreflight.status === 'pass') {
        nextPreflight = { ...nextPreflight, status: 'warning' }
        preflightStatus = 'warning'
      }
      reasons.push('缺少 draft/preflight.json 且处于 placeholder_skeleton 未绑定实测数据状态，未写入预检指标')
    } else if (renderMode === 'quantitative_py' || renderMode === 'hybrid_panels') {
      reasons.push(preflightInspection.preflightError ?? '缺少 draft/preflight.json，未写入预检指标')
    } else if (!options.imagingCompliance && !options.visualSelfCheck) {
      reasons.push(preflightInspection.preflightError ?? '缺少 draft/preflight.json，未写入预检指标')
    }

    let nextImagingCompliance: ImagingComplianceAudit | undefined
    if (options.imagingCompliance) {
      const panels = normalizePanels(parsed.panels)
      const dataBindings = Array.isArray(parsed.dataBindings) ? parsed.dataBindings.filter(isRecord) : []
      const attachmentCheck = await this.verifyMicroscopyAttachments(
        id,
        inspected,
        panels,
        dataBindings,
        options.signal,
      )
      const complianceNotes: string[] = []
      if (options.imagingCompliance.notes?.trim()) {
        complianceNotes.push(options.imagingCompliance.notes.trim())
      }
      let rawUneditedAttached = options.imagingCompliance.rawUneditedAttached
      if (rawUneditedAttached === true && (attachmentCheck.verifiedCount === 0 || attachmentCheck.issues.length > 0)) {
        rawUneditedAttached = false
        complianceNotes.push(
          attachmentCheck.issues.length > 0
            ? attachmentCheck.issues.join('；')
            : '未在对象 assets/ 或 library/ 中核验到原始未编辑图像附件',
        )
      } else if (attachmentCheck.issues.length > 0) {
        complianceNotes.push(attachmentCheck.issues.join('；'))
      }

      let scaleBarPresent = options.imagingCompliance.scaleBarPresent
      if (scaleBarPresent === true && panels.length > 0) {
        const hasScaleBar = panels.some(p => typeof p.scaleBarMicrons === 'number' && p.scaleBarMicrons > 0)
        if (!hasScaleBar) {
          scaleBarPresent = false
          complianceNotes.push('已声明包含比例尺，但 panels[] 中缺少有效的正数 scaleBarMicrons')
        }
      }

      const minDpiOk = options.imagingCompliance.minDpiOk
      const noNonlinearContrast = options.imagingCompliance.noNonlinearContrast
      const checks = [minDpiOk, scaleBarPresent, noNonlinearContrast, rawUneditedAttached]
      const anyFailed = checks.some(v => v === false) || attachmentCheck.issues.length > 0
      const allPassed = checks.every(v => v === true) && attachmentCheck.issues.length === 0
      let computedStatus: 'pass' | 'warning' | 'fail'
      if (anyFailed || options.imagingCompliance.status === 'fail') {
        computedStatus = 'fail'
      } else if (allPassed && options.imagingCompliance.status !== 'warning') {
        computedStatus = 'pass'
      } else {
        computedStatus = 'warning'
      }
      if (computedStatus !== 'pass') {
        reasons.push(complianceNotes.join('；') || `实拍图像合规审计状态为 ${computedStatus}`)
      }
      const notesStr = complianceNotes.join('；')
      nextImagingCompliance = {
        auditedAt: new Date().toISOString(),
        status: computedStatus,
        ...(minDpiOk !== undefined ? { minDpiOk } : {}),
        ...(scaleBarPresent !== undefined ? { scaleBarPresent } : {}),
        ...(noNonlinearContrast !== undefined ? { noNonlinearContrast } : {}),
        ...(rawUneditedAttached !== undefined ? { rawUneditedAttached } : {}),
        ...(notesStr ? { notes: notesStr } : {}),
      }
    }

    const qualityAudit: Record<string, unknown> = {
      ...parsed.qualityAudit,
      ...(nextPreflight ? { preflight: nextPreflight } : {}),
      ...(options.visualSelfCheck ? {
        visualSelfCheck: {
          checkedAt: new Date().toISOString(),
          ...options.visualSelfCheck,
        },
      } : {}),
      ...(nextImagingCompliance ? { imagingComplianceAudit: nextImagingCompliance } : {}),
    }
    if (!nextPreflight && 'preflight' in qualityAudit) {
      delete qualityAudit.preflight
    }
    options.signal?.throwIfAborted()
    const written = await this.ctx.werdenObjects.writeStructuredDoc(
      id,
      'figure',
      { ...parsed, qualityAudit },
      inspected.draftRevision,
      options.provenance,
    )
    const reason = [...new Set(reasons.filter(Boolean))].join('；')
    return {
      draftRevision: written.draftRevision,
      preflightStatus,
      visualCheckRecorded: Boolean(options.visualSelfCheck),
      imagingComplianceRecorded: Boolean(nextImagingCompliance),
      ...(nextImagingCompliance ? { imagingComplianceStatus: nextImagingCompliance.status } : {}),
      degraded: Boolean(reason),
      reason,
    }
  }

  private async hasFrozenArtifact(snapshot: FigureObjectInspection, figure: Record<string, unknown>, signal?: AbortSignal) {
    const preferred = typeof figure.previewAssetPath === 'string' ? figure.previewAssetPath.trim() : ''
    const intermediate = /(?:^|\/)(?:compare|comparison|rendered|preview|thumbnail|thumb)(?:[_./-]|$)/i
    for (const location of ['draft', 'assets'] as const) {
      for (const name of location === 'draft' ? snapshot.draftFiles : snapshot.assets) {
        if (!/\.(svg|png|pdf)$/i.test(name) || intermediate.test(name)) continue
        if (preferred && preferred !== name && preferred !== `${location}/${name}`) continue
        signal?.throwIfAborted()
        const bytes = location === 'draft'
          ? await this.ctx.werdenObjects.readBytes(snapshot.objectId, name, snapshot.currentVersion)
          : await this.ctx.werdenObjects.readAssetBytes(snapshot.objectId, name)
        // Keep the same file formats and size ceiling as manuscript asset collection.
        if (bytes.length > 12 * 1024 * 1024) continue
        if (/\.svg$/i.test(name) && !bytes.includes(0) && /<svg(?:\s|\/?>)/i.test(bytes.toString('utf8'))) return true
        if (/\.png$/i.test(name) && bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return true
        if (/\.pdf$/i.test(name) && bytes.subarray(0, 5).toString() === '%PDF-') return true
      }
    }
    return false
  }

  private async syncFrozenSlot(snapshot: FigureObjectInspection, figure: Record<string, unknown>, preflightPass: boolean | null,
    provenance?: FigureObjectProvenance, signal?: AbortSignal): Promise<Pick<FigureFreezeResult, 'syncedManuscriptSlot' | 'syncWarning'>> {
    const { objectId: figureId, topicId } = snapshot
    const objects = this.ctx.werdenObjects
    const linked = isRecord(figure.brief) && typeof figure.brief.linkedManuscriptObjectId === 'string'
      ? figure.brief.linkedManuscriptObjectId.trim() : ''
    const label = typeof figure.slotLabel === 'string' ? figure.slotLabel.trim() : ''
    const candidates = this.ctx.werdenWorkspace.topicObjectSnapshot(topicId).objects.filter(row =>
      row.kind === 'manuscript' && row.state === 'active' && row.originTopicId === topicId &&
      row.placements.some(place => place.topicId === topicId && place.role === 'primary') && (!linked || row.objectId === linked))
    const matches = []
    for (const { objectId } of candidates) {
      signal?.throwIfAborted()
      const shell = await objects.inspect(objectId)
      if (!shell.draftFiles.includes('manuscript.json')) continue
      const doc: unknown = JSON.parse(await objects.read(objectId, 'manuscript.json'))
      if (!isRecord(doc) || !Array.isArray(doc.figureTableStoryboard)) continue
      const slots: unknown[] = doc.figureTableStoryboard
      for (const slot of slots) {
        if (!isRecord(slot) || slot.kind !== 'figure' || typeof slot.slotId !== 'string') continue
        const direct = slot.linkedFigureObjectId === figureId
        if (direct || (!slot.linkedFigureObjectId && label && slot.slotId === label)) {
          matches.push({ objectId, doc, slot, direct, revision: shell.draftRevision })
        }
      }
    }
    const preferred = matches.some(match => match.direct) ? matches.filter(match => match.direct) : matches
    const [match] = preferred
    if (!match || preferred.length > 1) {
      return { syncWarning: preferred.length > 1 ? '手稿图表槽位匹配不唯一，未写回。' : linked || label ? '未找到可写且匹配的手稿图表槽位。' : '' }
    }
    const { objectId, doc, slot, revision } = match
    const stale = slot.status === 'stale_after_rerun' || figure.upstreamStale === true || snapshot.panels.some(panel => panel.stale) ||
      (await objects.computeUpstreamStale(figureId, { topicId, maxDepth: 1 })).length > 0
    const audit = isRecord(figure.qualityAudit) ? figure.qualityAudit.preflight : undefined
    const reasons: string[] = []
    if (stale) reasons.push('上游数据已变化，须先核对重跑结果')
    if (snapshot.degraded) reasons.push(snapshot.reason)
    if ((snapshot.renderMode === 'quantitative_py' || snapshot.renderMode === 'hybrid_panels') && figure.autoMapped === false) {
      reasons.push('定量图尚未完成列映射')
    }
    if (preflightPass === false || (isRecord(audit) && audit.status === 'fail')) reasons.push('出版预检未通过')
    if (!reasons.length && !await this.hasFrozenArtifact(snapshot, figure, signal)) reasons.push('缺少可用的最终图件')
    const status = stale ? 'stale_after_rerun' : reasons.length ? 'drafting' : 'ready'
    // A new frozen version can invalidate an audit even if the slot was already ready.
    const invalidateAudit = Boolean(doc.preSubmissionAudit) && !doc.auditOutdated
    if (!match.direct || slot.status !== status || invalidateAudit) {
      slot.linkedFigureObjectId = figureId
      slot.status = status
      if (invalidateAudit) doc.auditOutdated = true
      signal?.throwIfAborted()
      const guard = Object.assign(() => {
        signal?.throwIfAborted()
        const placement = this.ctx.werdenWorkspace.objectDetailPlacement(objectId, topicId)
        if (placement?.kind !== 'manuscript' || placement.role !== 'primary') {
          throw new FigureStudioError('手稿不在可写主课题中', 'OBJECT_READ_ONLY')
        }
      }, { preserveInputs: true as const })
      await objects.writeStructuredDoc(objectId, 'manuscript', doc, revision, provenance, guard)
    }
    return { syncedManuscriptSlot: { manuscriptObjectId: objectId, slotId: String(slot.slotId), status, reason: reasons.join('；') }, syncWarning: '' }
  }

  async freezeFigureObject(
    objectId: string,
    options: {
      readonly note?: string
      readonly force?: boolean
      readonly topicId?: string
      readonly expectedDraftRevision?: number
      readonly provenance?: FigureObjectProvenance
      readonly signal?: AbortSignal
    } = {},
  ): Promise<FigureFreezeResult> {
    options.signal?.throwIfAborted()
    const id = this.assertUuid(objectId)
    if (
      options.expectedDraftRevision !== undefined &&
      (!Number.isSafeInteger(options.expectedDraftRevision) || options.expectedDraftRevision < 0)
    ) {
      throw new FigureStudioError('expectedDraftRevision 必须是非负安全整数', 'INVALID_DRAFT_REVISION')
    }
    const inspected = await this.ctx.werdenObjects.inspect(id)
    if (inspected.kind !== 'figure') {
      throw new FigureStudioError(`对象 ${id} 类型为 ${inspected.kind}，仅支持冻结 figure 对象`, 'OBJECT_KIND_MISMATCH')
    }
    if (inspected.status === 'archived') {
      throw new FigureStudioError(`图表对象 ${id} 已归档，无法冻结版本`, 'OBJECT_ARCHIVED')
    }
    if (inspected.draftFiles.length === 0) {
      throw new FigureStudioError('当前图表对象 draft/ 目录为空，请先生成绘图脚本或矢量稿后再冻结版本', 'EMPTY_FIGURE_DRAFT')
    }

    options.signal?.throwIfAborted()
    if (options.topicId !== undefined && options.expectedDraftRevision === undefined) {
      throw new FigureStudioError('图表版本操作需要当前草稿修订号', 'INVALID_DRAFT_REVISION')
    }
    const preflightWarnings: string[] = []
    let preflightFailed = false
    if (inspected.draftFiles.includes('preflight.json')) {
      try {
        const report: unknown = JSON.parse(await this.ctx.werdenObjects.read(id, 'preflight.json'))
        if (isRecord(report) && (report.readyForPublication === false || report.pass === false)) {
          preflightFailed = true
          const details = [report.errors, report.warnings].flatMap(items => Array.isArray(items) ? items.filter(item => typeof item === 'string') : [])
          preflightWarnings.push(`出版预检未通过${options.force ? '（已明确接受告警）' : '，冻结版本不代表可投稿'}。`, ...details)
        }
      } catch (error) {
        if (options.signal?.aborted) throw error
        preflightWarnings.push('无法读取预检报告，出版就绪状态未验证。')
      }
    }
    options.signal?.throwIfAborted()
    const frozen = await this.ctx.werdenObjects.saveVersion(
      id,
      options.expectedDraftRevision ?? inspected.draftRevision,
      options.provenance,
      options.topicId === undefined ? undefined : { topicId: options.topicId, ...(options.signal ? { signal: options.signal } : {}) },
    )
    const after = await this.inspectFigureObject(id)
    const note = options.note?.trim() ?? ''
    this.ctx.werdenWorkspace.appendEvent('figure-version-frozen', {
      objectId: id,
      version: frozen.currentVersion,
      draftFiles: [...inspected.draftFiles],
      ...(note ? { note } : {}),
    })
    const retriever = this.ctx.get('werdenRetriever' as never) as
      | { indexObject?: (objectId: string) => Promise<unknown> }
      | undefined
    void retriever?.indexObject?.(id)?.catch(() => undefined)

    const placeholderQuant =
      after.dataBindingMode === 'placeholder_skeleton' &&
      (after.renderMode === 'quantitative_py' || after.renderMode === 'hybrid_panels')
    const preflightPass = preflightFailed ? false : placeholderQuant
      ? after.preflight?.pass === false
        ? false
        : null
      : after.preflight
        ? Boolean(after.preflight.pass)
        : null

    let sync: Pick<FigureFreezeResult, 'syncedManuscriptSlot' | 'syncWarning'> = { syncWarning: '' }
    try {
      const figure = inspected.draftFiles.includes('figure.json')
        ? JSON.parse(await this.ctx.werdenObjects.read(id, 'figure.json', frozen.currentVersion)) : {}
      if (after.draftRevision !== frozen.draftRevision) {
        throw new FigureStudioError('冻结后图稿已变化，请核对最新版本', 'VERSION_CONFLICT')
      }
      sync = await this.syncFrozenSlot(after, figure, preflightPass, options.provenance, options.signal)
    } catch (error) {
      if (options.signal?.aborted || (error instanceof Error && error.name === 'AbortError')) throw error
      sync = { syncWarning: `图表已冻结，手稿槽位写回失败：${error instanceof Error ? error.message : String(error)}` }
    }
    return {
      ...sync,
      preflightWarnings,
      objectId: id,
      version: frozen.currentVersion,
      draftRevision: frozen.draftRevision,
      versions: after.versions,
      draftFiles: inspected.draftFiles,
      assets: after.assets,
      preflightPass,
      note,
      address: after.address,
      degraded: Boolean(sync.syncWarning),
      reason: sync.syncWarning,
    }
  }

  async rollbackFigureObject(objectId: string, version: number,
    options?: { readonly topicId: string; readonly expectedDraftRevision: number; readonly signal?: AbortSignal },
  ): Promise<FigureObjectInspection> {
    options?.signal?.throwIfAborted()
    if (options && (!Number.isSafeInteger(options.expectedDraftRevision) || options.expectedDraftRevision < 0)) {
      throw new FigureStudioError('图表版本操作需要当前草稿修订号', 'INVALID_DRAFT_REVISION')
    }
    const id = this.assertUuid(objectId)
    const inspected = await this.ctx.werdenObjects.inspect(id)
    if (inspected.kind !== 'figure') {
      throw new FigureStudioError(`对象 ${id} 类型为 ${inspected.kind}，非科研图表对象`, 'OBJECT_KIND_MISMATCH')
    }
    await this.ctx.werdenObjects.rollback(id, version, options?.expectedDraftRevision ?? inspected.draftRevision, options)
    return this.inspectFigureObject(id)
  }

  async scaffoldTemplate(options: {
    templateId: string
    columnMapping?: ColumnMapping
    filename: string
    expectedDraftRevision?: number
    renderMode?: FigureRenderMode
    panels?: readonly FigurePanelSpec[]
    journal?: JournalThemeId
    palette?: string
    topicId?: string
    nodeId?: string
    objectId?: string
    targetQuestionId?: string
    sourceObjectId?: string
    sourceDatasetId?: string
    sourceExperimentId?: string
    resultTableId?: string
    inheritedSemanticColorCharterRef?: string
    singleClaim?: string
    inspirationMaterialId?: string
    widthMm?: number
    heightMm?: number
    provenance?: FigureObjectProvenance
    signal?: AbortSignal
  }): Promise<FigureScaffoldResult> {
    options.signal?.throwIfAborted()
    if (options.renderMode !== undefined && !isFigureRenderMode(options.renderMode)) {
      throw new FigureStudioError(`不支持的渲染模式：${String(options.renderMode)}`, 'INVALID_RENDER_MODE')
    }
    const cleanStem = basename(options.filename.trim()).replace(/\.py$/i, '').replace(/[^a-zA-Z0-9_-]+/g, '_')
    if (!cleanStem || cleanStem === '_' || cleanStem.startsWith('.')) {
      throw new FigureStudioError('文件名不合法', 'INVALID_FILENAME')
    }
    const cleanFilename = `${cleanStem}.py`

    const studio = options.expectedDraftRevision !== undefined && options.topicId
      ? { topicId: options.topicId, ...(options.signal ? { signal: options.signal } : {}) } : undefined
    if (options.expectedDraftRevision !== undefined && (!studio || !options.objectId)) {
      throw new FigureStudioError('套用模板需要当前图表和课题', 'INVALID_ARGS')
    }
    const derivedTitle = (options.singleClaim?.trim() || cleanStem).replace(/\s+/g, ' ').slice(0, 48)
    const target = await this.resolveFigureTarget({
      ...(options.objectId ? { objectId: options.objectId } : {}),
      ...(options.topicId ? { topicId: options.topicId } : {}),
      ...(options.nodeId ? { nodeId: options.nodeId } : {}),
      ...(derivedTitle ? { title: derivedTitle } : {}),
      createIfMissing: true,
    })
    if (studio && target.topicId !== studio.topicId) throw new FigureStudioError('请在图表的主课题套用模板', 'OBJECT_READ_ONLY')
    if (studio && target.draftRevision !== options.expectedDraftRevision) throw new FigureStudioError('图表已更新，请重新读取', 'VERSION_CONFLICT')

    const datasetRef = options.sourceDatasetId?.trim() || options.sourceObjectId?.trim() || ''
    const experimentRef = options.sourceExperimentId?.trim() || ''
    const tableId = options.resultTableId?.trim() || ''
    if (experimentRef && datasetRef) {
      throw new FigureStudioError('sourceExperimentId 与 sourceDatasetId/sourceObjectId 不能同时指定，请只绑定一个数据源', 'SOURCE_REF_CONFLICT')
    }
    if (tableId && !experimentRef) {
      throw new FigureStudioError('传入 resultTableId 时必须同时传入 sourceExperimentId', 'INVALID_RESULT_TABLE_ID')
    }
    if (experimentRef && !tableId) {
      throw new FigureStudioError('绑定实验对象时必须指定 resultTableId（实验登记的结果表 ID）', 'INVALID_RESULT_TABLE_ID')
    }

    const sourceData = experimentRef
      ? await this.resolveExperimentResultTable(experimentRef, tableId, target.draftDir)
      : datasetRef
        ? await this.resolveSourceData(datasetRef, target.draftDir)
        : undefined
    const inspiration =
      options.inspirationMaterialId && options.inspirationMaterialId.trim()
        ? this.resolveInspirationMaterial(options.inspirationMaterialId)
        : undefined

    const bindings: FigureDataBindingRecord[] = []
    if (sourceData?.files.length) {
      if (sourceData.l1InputHash) {
        bindings.push({
          bindingId: 'binding-1',
          sourceKind: 'experiment_result_table',
          sourceObjectId: sourceData.sourceObjectId,
          resultTableId: sourceData.resultTableId ?? '',
          boundInputHash: sourceData.l1InputHash,
        })
      } else {
        const fingerprints = sourceData.files
          .map(file => `${file.relativePath}:${file.sha256 ?? ''}`)
          .sort()
          .join(':')
        const bindingSourceKind: FigureSourceKind =
          sourceData.sourceKind === 'table'
            ? 'table'
            : sourceData.sourceKind === 'idea'
              ? 'idea'
              : 'dataset'
        bindings.push({
          bindingId: 'binding-1',
          sourceKind: bindingSourceKind,
          sourceObjectId: sourceData.sourceObjectId,
          boundInputHash: sha256(Buffer.from(fingerprints, 'utf8')),
        })
      }
    }

    const rendered = renderStandaloneTemplateScript({
      templateId: options.templateId,
      ...(options.columnMapping ? { columnMapping: options.columnMapping } : {}),
      ...(options.journal ? { journal: options.journal } : {}),
      ...(options.palette ? { palette: options.palette } : {}),
      ...(options.widthMm !== undefined ? { widthMm: options.widthMm } : {}),
      ...(options.heightMm !== undefined ? { heightMm: options.heightMm } : {}),
      ...(target.objectId ? { objectId: target.objectId } : {}),
      ...(sourceData ? { sourceData } : {}),
      ...(inspiration ? { inspiration } : {}),
    })

    options.signal?.throwIfAborted()
    let fullPath: string
    let draftRevision = target.draftRevision
    let currentVersion = target.currentVersion

    if (target.mode === 'object' && target.objectId) {
      const updated = await this.ctx.werdenObjects.writeDraft(
        target.objectId,
        cleanFilename,
        rendered.script,
        target.draftRevision,
        options.provenance,
        studio,
      )
      draftRevision = updated.draftRevision
      currentVersion = updated.currentVersion
      fullPath = join(target.draftDir, cleanFilename)
    } else {
      await mkdir(target.draftDir, { recursive: true })
      fullPath = join(target.draftDir, cleanFilename)
      await writeFile(fullPath, rendered.script, {
        encoding: 'utf8',
        ...(options.signal ? { signal: options.signal } : {}),
      })
    }

    const relativePath = relative(this.ctx.werdenWorkspace.dataRoot, fullPath).split(sep).join('/')

    let figureDocumentWritten = false
    let figureDocumentError = ''
    let resolvedRenderMode: FigureRenderMode = options.renderMode ?? 'quantitative_py'
    let resolvedPanelCount = 0
    if (target.mode === 'object' && target.objectId) {
      const charter = options.inheritedSemanticColorCharterRef?.trim()
      const existing =
        existsSync(join(target.draftDir, 'figure.json'))
          ? await this.readExistingFigureDocument(target.objectId)
          : undefined
      const existingBrief = isRecord(existing?.brief) ? existing.brief : {}
      const existingStyling = isRecord(existing?.styling) ? existing.styling : {}
      const existingSingleClaim =
        typeof existingBrief.singleClaim === 'string' && existingBrief.singleClaim.trim()
          ? existingBrief.singleClaim.trim()
          : undefined
      const existingRole =
        typeof existingBrief.rhetoricalRole === 'string' && existingBrief.rhetoricalRole.trim()
          ? existingBrief.rhetoricalRole.trim()
          : undefined
      const existingLane =
        existingBrief.lane === 'slow_design' || existingBrief.lane === 'fast_direct'
          ? existingBrief.lane
          : undefined
      const claim = options.singleClaim?.trim() || existingSingleClaim || `${rendered.template.name}：${rendered.template.summary}`
      const existingClaimIds = Array.isArray(existingBrief.linkedClaimIds)
        ? existingBrief.linkedClaimIds.filter((value): value is string => typeof value === 'string')
        : []
      const existingReferenceIds = Array.isArray(existingBrief.referenceMaterialIds)
        ? existingBrief.referenceMaterialIds.filter((value): value is string => typeof value === 'string')
        : []
      if (!options.renderMode && existing?.renderMode === 'hybrid_panels') {
        resolvedRenderMode = 'hybrid_panels'
      }
      const nextPanels = options.panels !== undefined ? normalizePanels(options.panels) : normalizePanels(existing?.panels)
      resolvedPanelCount = nextPanels.length
      if (target.topicId && bindings.length > 0 && sourceData?.sourceObjectId) {
        this.ensureDerivesEdge(target.topicId, sourceData.sourceObjectId, target.objectId)
      }
      this.ensureQuestionLink(target.topicId, target.objectId, options.targetQuestionId)
      const existingQualityAudit = isRecord(existing?.qualityAudit) ? { ...existing.qualityAudit } : {}
      if (!rendered.autoMapped && (resolvedRenderMode === 'quantitative_py' || resolvedRenderMode === 'hybrid_panels')) {
        delete existingQualityAudit.preflight
      }
      const figureDocument = {
        ...existing,
        schemaVersion: 1,
        renderMode: resolvedRenderMode,
        dataBindingMode: rendered.autoMapped ? 'live_bound' : 'placeholder_skeleton',
        declaredSizeMm: {
          width: options.widthMm ?? rendered.template.defaultWidthMm,
          height: options.heightMm ?? rendered.template.defaultHeightMm,
        },
        brief: {
          ...existingBrief,
          singleClaim: claim,
          rhetoricalRole: existingRole ?? `${rendered.template.category} · ${rendered.template.name}`,
          lane: existingLane ?? 'fast_direct',
          linkedClaimIds: existingClaimIds,
          referenceMaterialIds: inspiration
            ? [...new Set([...existingReferenceIds, inspiration.materialId])]
            : existingReferenceIds,
        },
        dataBindings: bindings,
        ...(nextPanels.length > 0 || options.panels !== undefined ? { panels: nextPanels } : {}),
        styling: {
          ...existingStyling,
          journalPresetId: rendered.journal.id,
          paletteId: rendered.palette.id,
          templateIds: [rendered.template.id],
          ...(charter ? { inheritedSemanticColorCharterRef: charter } : {}),
          dualEncodingVerified: rendered.palette.cvdSafe === 'yes',
        },
        qualityAudit: existingQualityAudit,
        captionDraft: isRecord(existing?.captionDraft)
          ? existing.captionDraft
          : { firstSentenceFinding: '', detailsAndStats: '' },
      }
      try {
        const written = await this.ctx.werdenObjects.writeStructuredDoc(
          target.objectId,
          'figure',
          figureDocument,
          draftRevision,
          options.provenance,
          studio,
        )
        draftRevision = written.draftRevision
        currentVersion = written.currentVersion
        figureDocumentWritten = true
      } catch (error) {
        if (options.signal?.aborted) throw error
        const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : ''
        if (code === 'VERSION_CONFLICT') throw error
        figureDocumentError = `figure.json 写入失败：${error instanceof Error ? error.message : String(error)}`
      }
    }

    const reason = [rendered.bindingReason, figureDocumentError].filter(Boolean).join('；')
    return {
      path: fullPath,
      relativePath,
      stem: cleanStem,
      journal: rendered.journal.label,
      palette: rendered.palette.id,
      templateId: rendered.template.id,
      renderMode: resolvedRenderMode,
      panelCount: resolvedPanelCount,
      objectId: target.objectId,
      version: currentVersion,
      draftRevision,
      address: target.objectId
        ? `werden:figure/${encodeURIComponent(target.objectId)}`
        : `werden:tavotto/${encodeURIComponent(cleanStem)}`,
      sourceObjectId: sourceData?.sourceObjectId ?? null,
      sourceDataFiles: sourceData ? sourceData.files.map(f => f.relativePath) : [],
      dataFileLinked: rendered.dataFileLinked,
      autoMapped: rendered.autoMapped,
      columnMapping: rendered.columnMapping,
      dataBindingMode: rendered.autoMapped && !reason ? 'live_bound' : 'placeholder_skeleton',
      l1InputHash: sourceData?.l1InputHash ?? null,
      figureDocumentWritten,
      inspirationMaterialId: inspiration?.materialId ?? null,
      inspirationAnchorId: inspiration?.anchorId ?? null,
      degraded: Boolean(reason),
      reason,
    }
  }

  async setupFigurePanels(options: {
    readonly objectId?: string
    readonly topicId?: string
    readonly nodeId?: string
    readonly targetQuestionId?: string
    readonly renderMode?: FigureRenderMode
    readonly singleClaim?: string
    readonly rhetoricalRole?: string
    readonly lane?: 'slow_design' | 'fast_direct'
    readonly journal?: JournalThemeId
    readonly palette?: string
    readonly widthMm?: number
    readonly heightMm?: number
    readonly previewAssetPath?: string
    readonly panels: readonly FigurePanelSpec[]
    readonly expectedDraftRevision?: number
    readonly provenance?: FigureObjectProvenance
    readonly signal?: AbortSignal
  }): Promise<FigurePanelsSetupResult> {
    options.signal?.throwIfAborted()
    if (!Array.isArray(options.panels) || options.panels.length === 0) {
      throw new FigureStudioError('至少需要提供一个有效子板（panels）定义', 'INVALID_PANELS')
    }
    if (options.renderMode !== undefined && !isFigureRenderMode(options.renderMode)) {
      throw new FigureStudioError(`不支持的渲染模式：${String(options.renderMode)}`, 'INVALID_RENDER_MODE')
    }

    const seenPanelIds = new Set<string>()
    const normalizedPanels: FigurePanelSpec[] = []
    for (const rawPanel of options.panels) {
      const panelId = rawPanel.panelId?.trim() ?? ''
      const label = rawPanel.label?.trim() ?? ''
      if (!panelId || !label) {
        throw new FigureStudioError('每个子板必须提供非空 panelId 与 label', 'INVALID_PANELS')
      }
      if (seenPanelIds.has(panelId)) {
        throw new FigureStudioError(`存在重复的子板编号：${panelId}`, 'INVALID_PANELS')
      }
      seenPanelIds.add(panelId)
      if (rawPanel.sourceKind !== undefined && !isFigureSourceKind(rawPanel.sourceKind)) {
        throw new FigureStudioError(`子板 ${panelId} 的 sourceKind 不受支持：${String(rawPanel.sourceKind)}`, 'INVALID_SOURCE_KIND')
      }
      if (rawPanel.rawImagePath !== undefined && !isSafeRelativeRawImagePath(rawPanel.rawImagePath)) {
        throw new FigureStudioError(`子板 ${panelId} 的 rawImagePath 路径不合法：${rawPanel.rawImagePath}`, 'INVALID_RAW_IMAGE_PATH')
      }
      normalizedPanels.push({
        panelId,
        label,
        ...(rawPanel.sourceKind !== undefined ? { sourceKind: rawPanel.sourceKind } : {}),
        ...(rawPanel.sourceObjectId?.trim() ? { sourceObjectId: rawPanel.sourceObjectId.trim() } : {}),
        ...(rawPanel.templateId?.trim() ? { templateId: rawPanel.templateId.trim() } : {}),
        ...(rawPanel.stale !== undefined ? { stale: rawPanel.stale } : {}),
        ...(typeof rawPanel.scaleBarMicrons === 'number' && Number.isFinite(rawPanel.scaleBarMicrons)
          ? { scaleBarMicrons: rawPanel.scaleBarMicrons }
          : {}),
        ...(rawPanel.channelLabels?.length
          ? { channelLabels: rawPanel.channelLabels.map((c: string) => c.trim()).filter(Boolean) }
          : {}),
        ...(rawPanel.rawImagePath?.trim() ? { rawImagePath: rawPanel.rawImagePath.trim() } : {}),
      })
    }

    const inferredMicroscopy = normalizedPanels.some(
      p =>
        p.scaleBarMicrons !== undefined ||
        (p.channelLabels && p.channelLabels.length > 0) ||
        p.rawImagePath !== undefined ||
        p.sourceKind === 'material_image',
    )

    const studio =
      options.expectedDraftRevision !== undefined && options.topicId
        ? { topicId: options.topicId, ...(options.signal ? { signal: options.signal } : {}) }
        : undefined
    if (options.expectedDraftRevision !== undefined && (!studio || !options.objectId)) {
      throw new FigureStudioError('配置子板需要当前图表和课题', 'INVALID_ARGS')
    }

    const derivedTitle = (options.singleClaim?.trim() || normalizedPanels[0]?.label || '科研组合图').replace(/\s+/g, ' ').slice(0, 48)
    const target = await this.resolveFigureTarget({
      ...(options.objectId ? { objectId: options.objectId } : {}),
      ...(options.topicId ? { topicId: options.topicId } : {}),
      ...(options.nodeId ? { nodeId: options.nodeId } : {}),
      ...(derivedTitle ? { title: derivedTitle } : {}),
      createIfMissing: true,
    })
    if (studio && target.topicId !== studio.topicId) {
      throw new FigureStudioError('请在图表的主课题配置子板', 'OBJECT_READ_ONLY')
    }
    if (studio && target.draftRevision !== options.expectedDraftRevision) {
      throw new FigureStudioError('图表已更新，请重新读取', 'VERSION_CONFLICT')
    }
    if (target.mode !== 'object' || !target.objectId) {
      throw new FigureStudioError('配置子板需要有效的课题或图表对象', 'INVALID_FIGURE_TARGET')
    }

    const existing = existsSync(join(target.draftDir, 'figure.json'))
      ? await this.readExistingFigureDocument(target.objectId)
      : undefined
    const existingRenderMode = isFigureRenderMode(existing?.renderMode) ? existing.renderMode : undefined
    const renderMode: FigureRenderMode =
      options.renderMode ??
      (inferredMicroscopy ? 'microscopy_panel' : existingRenderMode ?? 'hybrid_panels')

    const bindings: FigureDataBindingRecord[] = []
    const bindingIssues: string[] = []
    let bindingIndex = 0
    for (const panel of normalizedPanels) {
      if (panel.rawImagePath) {
        const resolvedPath = this.resolveSafeRawImageCandidate(target.objectId, panel.rawImagePath)
        if (!resolvedPath) {
          bindingIssues.push(`子板 ${panel.panelId} 原图文件不存在或不在安全路径内：${panel.rawImagePath}`)
          continue
        }
        const fileHash = sha256(readFileSync(resolvedPath))
        bindingIndex++
        bindings.push({
          bindingId: `panel-${panel.panelId}-${bindingIndex}`,
          sourceKind: panel.sourceKind ?? 'material_image',
          sourceObjectId: panel.sourceObjectId ?? `${target.objectId}:${panel.panelId}`,
          boundInputHash: fileHash,
        })
      } else if (panel.sourceKind === 'material_image' && panel.sourceObjectId) {
        try {
          const mat = await resolveMaterialReferenceImage(this.ctx.werdenWorkspace, panel.sourceObjectId, options.signal)
          bindingIndex++
          bindings.push({
            bindingId: `panel-${panel.panelId}-${bindingIndex}`,
            sourceKind: 'material_image',
            sourceObjectId: mat.materialId,
            boundInputHash: sha256(mat.bytes),
          })
        } catch (error) {
          if (options.signal?.aborted) throw error
          bindingIssues.push(`子板 ${panel.panelId} 素材原图无法解析：${error instanceof Error ? error.message : String(error)}`)
        }
      } else if (
        panel.sourceObjectId &&
        UUID_RE.test(panel.sourceObjectId) &&
        (panel.sourceKind === 'dataset' || panel.sourceKind === 'table' || panel.sourceKind === 'idea')
      ) {
        try {
          const sourceInspected = await this.ctx.werdenObjects.inspect(panel.sourceObjectId)
          const sourceDir = this.objectDirs(panel.sourceObjectId).draftDir
          const canonicalFile = `${sourceInspected.kind}.json`
          const bytes = existsSync(join(sourceDir, canonicalFile))
            ? await this.ctx.werdenObjects.readBytes(panel.sourceObjectId, canonicalFile)
            : undefined
          const sourceHash = bytes
            ? sha256(bytes)
            : sha256(Buffer.from(`${panel.sourceObjectId}:${sourceInspected.draftRevision}`, 'utf8'))
          bindingIndex++
          bindings.push({
            bindingId: `panel-${panel.panelId}-${bindingIndex}`,
            sourceKind: panel.sourceKind,
            sourceObjectId: panel.sourceObjectId,
            boundInputHash: sourceHash,
          })
          if (target.topicId) {
            this.ensureDerivesEdge(target.topicId, panel.sourceObjectId, target.objectId)
          }
        } catch (error) {
          if (options.signal?.aborted) throw error
          bindingIssues.push(`子板 ${panel.panelId} 上游对象 ${panel.sourceObjectId} 无法核验：${error instanceof Error ? error.message : String(error)}`)
        }
      }
    }

    const journalKey: JournalThemeId = options.journal && JOURNAL_SPECS[options.journal] ? options.journal : 'nature'
    const journalSpec = JOURNAL_SPECS[journalKey]
    const paletteInfo = resolvePlotPalette(options.palette, journalSpec.defaultPalette ?? 'werden_editorial')
    const existingBrief = isRecord(existing?.brief) ? existing.brief : {}
    const existingStyling = isRecord(existing?.styling) ? existing.styling : {}
    const existingDeclared = isRecord(existing?.declaredSizeMm) ? existing.declaredSizeMm : {}
    const widthMm = options.widthMm ?? finitePositive(existingDeclared.width) ?? journalSpec.doubleColMm
    const heightMm = options.heightMm ?? finitePositive(existingDeclared.height) ?? Math.round(widthMm * 0.56)
    const existingClaimIds = Array.isArray(existingBrief.linkedClaimIds)
      ? existingBrief.linkedClaimIds.filter((v): v is string => typeof v === 'string')
      : []
    const existingReferenceIds = Array.isArray(existingBrief.referenceMaterialIds)
      ? existingBrief.referenceMaterialIds.filter((v): v is string => typeof v === 'string')
      : []
    const materialIdsFromPanels = normalizedPanels
      .filter(p => p.sourceKind === 'material_image' && p.sourceObjectId)
      .map(p => p.sourceObjectId!)

    const dataBindingMode: FigureDataBindingMode = bindings.length > 0 ? 'live_bound' : 'placeholder_skeleton'
    const templateIdsFromPanels = normalizedPanels
      .map(p => p.templateId)
      .filter((t): t is string => Boolean(t))

    this.ensureQuestionLink(target.topicId, target.objectId, options.targetQuestionId)
    const figureDocument = {
      ...existing,
      schemaVersion: 1,
      renderMode,
      dataBindingMode,
      declaredSizeMm: { width: widthMm, height: heightMm },
      ...(options.previewAssetPath?.trim() ? { previewAssetPath: options.previewAssetPath.trim() } : {}),
      brief: {
        ...existingBrief,
        singleClaim:
          options.singleClaim?.trim() ||
          (typeof existingBrief.singleClaim === 'string' && existingBrief.singleClaim.trim()) ||
          normalizedPanels.map(p => p.label).join(' · '),
        rhetoricalRole:
          options.rhetoricalRole?.trim() ||
          (typeof existingBrief.rhetoricalRole === 'string' && existingBrief.rhetoricalRole.trim()) ||
          (renderMode === 'microscopy_panel' ? 'before-after' : 'overview-framework'),
        lane:
          options.lane ??
          (existingBrief.lane === 'slow_design' || existingBrief.lane === 'fast_direct'
            ? existingBrief.lane
            : 'slow_design'),
        linkedClaimIds: existingClaimIds,
        referenceMaterialIds: [...new Set([...existingReferenceIds, ...materialIdsFromPanels])],
      },
      dataBindings: bindings,
      panels: normalizedPanels,
      styling: {
        ...existingStyling,
        journalPresetId: journalSpec.id,
        paletteId: paletteInfo.id,
        templateIds:
          templateIdsFromPanels.length > 0
            ? templateIdsFromPanels
            : Array.isArray(existingStyling.templateIds)
              ? existingStyling.templateIds
              : [],
        dualEncodingVerified: paletteInfo.cvdSafe === 'yes',
      },
      qualityAudit: isRecord(existing?.qualityAudit) ? existing.qualityAudit : {},
      captionDraft: isRecord(existing?.captionDraft)
        ? existing.captionDraft
        : { firstSentenceFinding: '', detailsAndStats: '' },
    }

    let draftRevision = target.draftRevision
    let currentVersion = target.currentVersion
    let figureDocumentWritten = false
    let docError = ''
    try {
      const written = await this.ctx.werdenObjects.writeStructuredDoc(
        target.objectId,
        'figure',
        figureDocument,
        draftRevision,
        options.provenance,
        studio,
      )
      draftRevision = written.draftRevision
      currentVersion = written.currentVersion
      figureDocumentWritten = true
    } catch (error) {
      if (options.signal?.aborted) throw error
      const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : ''
      if (code === 'VERSION_CONFLICT') throw error
      docError = `figure.json 写入失败：${error instanceof Error ? error.message : String(error)}`
    }

    const skeletonReason =
      dataBindingMode === 'placeholder_skeleton' && bindingIssues.length === 0
        ? '尚未绑定可校验的原始影像或上游对象，当前处于 placeholder_skeleton 状态'
        : ''
    const reason = [...bindingIssues, skeletonReason, docError].filter(Boolean).join('；')
    return {
      objectId: target.objectId,
      version: currentVersion,
      draftRevision,
      address: `werden:figure/${encodeURIComponent(target.objectId)}`,
      renderMode,
      dataBindingMode,
      panelCount: normalizedPanels.length,
      panels: normalizedPanels,
      figureDocumentWritten,
      degraded: Boolean(reason),
      reason,
    }
  }

  /** Optional test hooks for deterministic offline tests of image-gen and Codex/Astra vectorization. */
  fetchImpl?: typeof fetch
  codexSpawnRunner?: CodexSpawnRunner

  async resolveMaterialImage(materialId: string, signal?: AbortSignal): Promise<FigureMaterialImageResult> {
    const resolved = await resolveMaterialReferenceImage(this.ctx.werdenWorkspace, materialId, signal)
    return {
      materialId: resolved.materialId,
      anchorId: resolved.anchorId,
      title: resolved.title,
      figureTaxonomy: resolved.figureTaxonomy,
      summaryTagZh: resolved.summaryTagZh,
      caption: resolved.caption,
      paperTitle: resolved.paperTitle,
      paperId: resolved.paperId,
      imageName: resolved.imageName,
      imagePath: resolved.imagePath,
      relativePath: resolved.relativePath,
      mimeType: resolved.mimeType,
      sizeBytes: resolved.sizeBytes,
    }
  }

  private async resolveImageGenConfig(): Promise<{
    readonly endpoint: string
    readonly model: string
    readonly apiKey: string
  }> {
    const prefs = this.ctx.werdenWorkspace.preferences?.getPreferences()
    const endpoint = normalizeImagesBaseUrl(prefs?.imageGenEndpoint)
    const model = prefs?.imageGenModel?.trim() || DEFAULT_IMAGE_GEN_MODEL
    const credentials = this.ctx.get('credentials') as
      | { resolve(ref: unknown): Promise<{ readonly value?: string } | string | undefined> }
      | undefined
    let apiKey = ''
    if (credentials) {
      try {
        const resolved = await credentials.resolve(IMAGE_GEN_API_KEY_REF)
        apiKey =
          typeof resolved === 'string'
            ? resolved.trim()
            : typeof resolved?.value === 'string'
              ? resolved.value.trim()
              : ''
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') throw err
        apiKey = ''
      }
    }
    if (!apiKey) {
      apiKey = process.env.IMAGE_GEN_API_KEY?.trim() ?? ''
    }
    return { endpoint, model, apiKey }
  }

  async generateConceptFigure(options: {
    readonly prompt: string
    readonly userConfirmed?: boolean
    readonly filename?: string
    readonly singleClaim?: string
    readonly rhetoricalRole?: string
    readonly lane?: 'slow_design' | 'fast_direct'
    readonly journal?: JournalThemeId
    readonly palette?: string
    readonly aspectRatio?: string
    readonly widthMm?: number
    readonly heightMm?: number
    readonly size?: string
    readonly quality?: string
    readonly model?: string
    readonly referenceMaterialIds?: readonly string[]
    readonly objectId?: string
    readonly topicId?: string
    readonly nodeId?: string
    readonly targetQuestionId?: string
    readonly provenance?: FigureObjectProvenance
    readonly signal?: AbortSignal
  }): Promise<FigureConceptGenerateResult> {
    options.signal?.throwIfAborted()
    const rawPrompt = options.prompt.trim()
    if (!rawPrompt) {
      throw new FigureStudioError('prompt 不能为空', 'INVALID_PROMPT')
    }
    const cleanStem = basename((options.filename?.trim() || 'concept_v1').replace(/\.(?:png|jpe?g|webp)$/i, ''))
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
    if (!cleanStem || cleanStem === '_' || cleanStem.startsWith('.')) {
      throw new FigureStudioError('文件名不合法', 'INVALID_FILENAME')
    }

    const derivedTitle = (options.singleClaim?.trim() || rawPrompt).replace(/\s+/g, ' ').slice(0, 48)
    const target = await this.resolveFigureTarget({
      ...(options.objectId ? { objectId: options.objectId } : {}),
      ...(options.topicId ? { topicId: options.topicId } : {}),
      ...(options.nodeId ? { nodeId: options.nodeId } : {}),
      ...(derivedTitle ? { title: derivedTitle } : {}),
      createIfMissing: true,
    })
    this.ensureQuestionLink(target.topicId, target.objectId, options.targetQuestionId)

    const refIds = [...new Set((options.referenceMaterialIds ?? []).map(id => id.trim()).filter(Boolean))]
    const resolvedRefs: ResolvedMaterialImage[] = []
    for (const refId of refIds) {
      resolvedRefs.push(await resolveMaterialReferenceImage(this.ctx.werdenWorkspace, refId, options.signal))
    }

    const journalKey: JournalThemeId = options.journal && JOURNAL_SPECS[options.journal] ? options.journal : 'nature'
    const journalSpec = JOURNAL_SPECS[journalKey]
    const paletteInfo = resolvePlotPalette(options.palette)
    const widthMm = options.widthMm ?? journalSpec.doubleColMm
    const heightMm = options.heightMm ?? Math.round(widthMm * 0.56)
    const compiledPrompt = buildScientificConceptPrompt({
      prompt: rawPrompt,
      ...(options.singleClaim?.trim() ? { singleClaim: options.singleClaim.trim() } : {}),
      ...(options.aspectRatio?.trim() ? { aspectRatio: options.aspectRatio.trim() } : {}),
      journalLabel: journalSpec.label,
      paletteName: paletteInfo.nameZh,
      ...(resolvedRefs.length > 0
        ? {
            referenceSummaries: resolvedRefs.map(ref => ({
              materialId: ref.materialId,
              figureTaxonomy: ref.figureTaxonomy,
              summary: ref.summaryTagZh || ref.caption || ref.title,
            })),
          }
        : {}),
    })

    const config = await this.resolveImageGenConfig()
    const model = options.model?.trim() || config.model
    const address = target.objectId
      ? `werden:figure/${encodeURIComponent(target.objectId)}`
      : `werden:tavotto/${encodeURIComponent(cleanStem)}`

    if (!config.apiKey) {
      return {
        objectId: target.objectId,
        version: target.currentVersion,
        draftRevision: target.draftRevision,
        address,
        assetName: '',
        assetPath: '',
        relativePath: '',
        previewUrl: '',
        model,
        endpointUsed: 'none',
        compiledPrompt,
        revisedPrompt: '',
        referenceMaterialIds: refIds,
        figureDocumentWritten: false,
        awaitingUserConfirmation: false,
        degraded: true,
        reason: '未配置图像生成密钥（IMAGE_GEN_API_KEY），请在右侧图表详情栏「AI 生图与拆解」页签填写生图接口与密钥；已返回结构化生图简报。',
      }
    }

    const generated = await generateConceptImage({
      endpoint: config.endpoint,
      apiKey: config.apiKey,
      model,
      prompt: compiledPrompt,
      ...(options.size?.trim() ? { size: options.size.trim() } : {}),
      ...(options.quality?.trim() ? { quality: options.quality.trim() } : {}),
      ...(resolvedRefs.length > 0
        ? {
            referenceImages: resolvedRefs.map(ref => ({
              filename: ref.imageName,
              mimeType: ref.mimeType,
              bytes: ref.bytes,
            })),
          }
        : {}),
      ...(options.signal ? { signal: options.signal } : {}),
      ...(this.fetchImpl ? { fetchImpl: this.fetchImpl } : {}),
    })

    const ext = generated.mimeType === 'image/jpeg' ? '.jpg' : generated.mimeType === 'image/webp' ? '.webp' : '.png'
    const assetName = `${cleanStem}${ext}`
    const metaName = `${cleanStem}.meta.json`
    const metaPayload = Buffer.from(
      JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          ...(options.userConfirmed !== undefined ? { userConfirmed: options.userConfirmed } : {}),
          visualComparisonVerified: false,
          model: generated.model,
          endpointUsed: generated.endpointUsed,
          referenceMaterialIds: refIds,
          prompt: rawPrompt,
          compiledPrompt,
          revisedPrompt: generated.revisedPrompt,
          widthMm,
          heightMm,
        },
        null,
        2,
      ),
      'utf8',
    )

    let draftRevision = target.draftRevision
    let currentVersion = target.currentVersion
    let assetPath: string
    if (target.mode === 'object' && target.objectId) {
      const afterImg = await this.ctx.werdenObjects.writeAsset(
        target.objectId,
        assetName,
        generated.bytes,
        draftRevision,
      )
      draftRevision = afterImg.draftRevision
      currentVersion = afterImg.currentVersion
      const afterMeta = await this.ctx.werdenObjects.writeAsset(
        target.objectId,
        metaName,
        metaPayload,
        draftRevision,
      )
      draftRevision = afterMeta.draftRevision
      currentVersion = afterMeta.currentVersion
      assetPath = join(target.assetsDir, assetName)
    } else {
      await mkdir(target.assetsDir, { recursive: true })
      assetPath = join(target.assetsDir, assetName)
      await writeFile(assetPath, generated.bytes)
      await writeFile(join(target.assetsDir, metaName), metaPayload)
    }

    let figureDocumentWritten = false
    let docError = ''
    if (target.mode === 'object' && target.objectId) {
      const existing = existsSync(join(target.draftDir, 'figure.json'))
        ? await this.readExistingFigureDocument(target.objectId)
        : undefined
      const existingBrief = isRecord(existing?.brief) ? existing.brief : {}
      const existingStyling = isRecord(existing?.styling) ? existing.styling : {}
      const existingRefs = Array.isArray(existingBrief.referenceMaterialIds)
        ? existingBrief.referenceMaterialIds.filter((v): v is string => typeof v === 'string')
        : []
      const existingClaimIds = Array.isArray(existingBrief.linkedClaimIds)
        ? existingBrief.linkedClaimIds.filter((v): v is string => typeof v === 'string')
        : []
      const figureDocument = {
        ...existing,
        schemaVersion: 1,
        renderMode: 'ai_raster_to_svg',
        dataBindingMode: 'placeholder_skeleton',
        declaredSizeMm: { width: widthMm, height: heightMm },
        previewAssetPath: `assets/${assetName}`,
        brief: {
          ...existingBrief,
          singleClaim:
            options.singleClaim?.trim() ||
            (typeof existingBrief.singleClaim === 'string' && existingBrief.singleClaim.trim()) ||
            rawPrompt.slice(0, 120),
          rhetoricalRole:
            options.rhetoricalRole?.trim() ||
            (typeof existingBrief.rhetoricalRole === 'string' && existingBrief.rhetoricalRole.trim()) ||
            'concept-schematic',
          lane: options.lane ?? 'slow_design',
          linkedClaimIds: existingClaimIds,
          referenceMaterialIds: [...new Set([...existingRefs, ...refIds])],
        },
        dataBindings: Array.isArray(existing?.dataBindings) ? existing.dataBindings : [],
        styling: {
          ...existingStyling,
          journalPresetId: journalSpec.id,
          paletteId: paletteInfo.id,
          templateIds: Array.isArray(existingStyling.templateIds) ? existingStyling.templateIds : [],
          dualEncodingVerified: paletteInfo.cvdSafe === 'yes',
        },
        qualityAudit: isRecord(existing?.qualityAudit) ? existing.qualityAudit : {},
        captionDraft: isRecord(existing?.captionDraft)
          ? existing.captionDraft
          : { firstSentenceFinding: '', detailsAndStats: '' },
      }
      try {
        const written = await this.ctx.werdenObjects.writeStructuredDoc(
          target.objectId,
          'figure',
          figureDocument,
          draftRevision,
          options.provenance,
        )
        draftRevision = written.draftRevision
        currentVersion = written.currentVersion
        figureDocumentWritten = true
      } catch (error) {
        if (options.signal?.aborted) throw error
        const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : ''
        if (code === 'VERSION_CONFLICT') throw error
        docError = `figure.json 写入失败：${error instanceof Error ? error.message : String(error)}`
      }
    }

    const relativePath = relative(this.ctx.werdenWorkspace.dataRoot, assetPath).split(sep).join('/')
    const previewUrl = target.objectId
      ? `/werden/api/figure-studio/object/${encodeURIComponent(target.objectId)}/preview/${encodeURIComponent(assetName)}`
      : ''

    return {
      objectId: target.objectId,
      version: currentVersion,
      draftRevision,
      address,
      assetName,
      assetPath,
      relativePath,
      previewUrl,
      model: generated.model,
      endpointUsed: generated.endpointUsed,
      compiledPrompt,
      revisedPrompt: generated.revisedPrompt,
      referenceMaterialIds: refIds,
      figureDocumentWritten,
      awaitingUserConfirmation: options.userConfirmed !== true && (options.lane ?? 'slow_design') === 'slow_design',
      degraded: Boolean(docError),
      reason: docError,
    }
  }

  async vectorizeFigureToSvg(options: {
    readonly objectId?: string
    readonly topicId?: string
    readonly nodeId?: string
    readonly targetQuestionId?: string
    readonly sourceAssetName?: string
    readonly sourceMaterialId?: string
    readonly outputFilename?: string
    readonly journal?: JournalThemeId
    readonly widthMm?: number
    readonly heightMm?: number
    readonly minReviewRounds?: number
    readonly extraInstructions?: string
    readonly allowEmbeddedRaster?: boolean
    readonly model?: string
    readonly reasoningEffort?: FigureVectorizeEffort
    readonly timeoutMs?: number
    readonly provenance?: FigureObjectProvenance
    readonly signal?: AbortSignal
  }): Promise<FigureVectorizeSvgResult> {
    options.signal?.throwIfAborted()
    const derivedTitle = (options.outputFilename?.trim() || options.sourceAssetName?.trim() || '分层矢量科研图').replace(/\s+/g, ' ').slice(0, 48)
    const target = await this.resolveFigureTarget({
      ...(options.objectId ? { objectId: options.objectId } : {}),
      ...(options.topicId ? { topicId: options.topicId } : {}),
      ...(options.nodeId ? { nodeId: options.nodeId } : {}),
      ...(derivedTitle ? { title: derivedTitle } : {}),
      createIfMissing: true,
    })
    this.ensureQuestionLink(target.topicId, target.objectId, options.targetQuestionId)

    let sourceImagePath = ''
    let sourceMaterialRefId = ''
    if (options.sourceMaterialId?.trim()) {
      const mat = await resolveMaterialReferenceImage(this.ctx.werdenWorkspace, options.sourceMaterialId, options.signal)
      sourceImagePath = mat.imagePath
      sourceMaterialRefId = mat.materialId
    } else if (options.sourceAssetName?.trim()) {
      const cleanAsset = basename(options.sourceAssetName.trim())
      if (!SAFE_ASSET_LEAF_RE.test(cleanAsset) || cleanAsset.includes('..')) {
        throw new FigureStudioError(`无效的源图片文件名：${options.sourceAssetName}`, 'INVALID_FILENAME')
      }
      const inAssets = join(target.assetsDir, cleanAsset)
      const inDraft = join(target.draftDir, cleanAsset)
      sourceImagePath = isPlainRegularFile(inAssets) ? inAssets : isPlainRegularFile(inDraft) ? inDraft : ''
    } else if (target.mode === 'object' && target.objectId) {
      const inspected = await this.ctx.werdenObjects.inspect(target.objectId)
      const latestRaster = [...inspected.assets]
        .reverse()
        .find(name => /\.(?:png|jpe?g|webp)$/i.test(name) && !name.startsWith('compare_') && !name.startsWith('rendered_'))
      if (latestRaster) {
        const candidate = join(target.assetsDir, latestRaster)
        if (isPlainRegularFile(candidate)) sourceImagePath = candidate
      }
    }

    if (!sourceImagePath) {
      throw new FigureStudioError(
        '未找到待拆解的源图片：请先调用 werden_figure_generate_concept 生成底稿，或显式传入 sourceAssetName / sourceMaterialId。',
        'VECTORIZE_SOURCE_MISSING',
      )
    }

    const rawOut = options.outputFilename?.trim() || `${basename(sourceImagePath).replace(/\.[a-z0-9]+$/i, '')}.svg`
    const cleanStem = basename(rawOut).replace(/\.svg$/i, '').replace(/[^a-zA-Z0-9_-]+/g, '_')
    if (!cleanStem || cleanStem === '_' || cleanStem.startsWith('.')) {
      throw new FigureStudioError('输出 SVG 文件名不合法', 'INVALID_FILENAME')
    }
    const svgFilename = `${cleanStem}.svg`

    const prefs = this.ctx.werdenWorkspace.preferences?.getPreferences()
    const journalKey: JournalThemeId = options.journal && JOURNAL_SPECS[options.journal] ? options.journal : 'nature'
    const journalSpec = JOURNAL_SPECS[journalKey]
    const widthMm = options.widthMm ?? journalSpec.doubleColMm
    const heightMm = options.heightMm ?? Math.round(widthMm * 0.56)
    const model = options.model?.trim() || prefs?.figureVectorizeModel?.trim() || DEFAULT_VECTORIZE_MODEL
    const reasoningEffort: FigureVectorizeEffort =
      options.reasoningEffort ?? prefs?.figureVectorizeEffort ?? DEFAULT_VECTORIZE_EFFORT
    const codexCommand = prefs?.codexExecutable?.trim() || 'codex'
    const pythonCommand = prefs?.pythonCommand?.trim() || 'python'

    const workRootDir = join(this.ctx.werdenWorkspace.pathFor('controlRoot'), 'tmp-vectorize')
    const vectorized = await runCodexSvgVectorize({
      sourceImagePath,
      outputSvgName: svgFilename,
      workRootDir,
      widthMm,
      heightMm,
      journalLabel: journalSpec.label,
      fontFamily: journalSpec.fontFamily,
      minFontPt: journalSpec.minFontPt,
      ...(options.minReviewRounds !== undefined ? { minReviewRounds: options.minReviewRounds } : {}),
      ...(options.extraInstructions ? { extraInstructions: options.extraInstructions } : {}),
      allowEmbeddedRaster: options.allowEmbeddedRaster === true,
      codexCommand,
      pythonCommand,
      model,
      reasoningEffort,
      ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
      ...(this.codexSpawnRunner ? { spawnRunner: this.codexSpawnRunner } : {}),
    })

    const auditReportPayload = JSON.stringify(
      {
        vectorizedAt: new Date().toISOString(),
        model: vectorized.model,
        reasoningEffort: vectorized.reasoningEffort,
        roundsReported: vectorized.roundsReported,
        visualComparisonVerified: vectorized.visualComparisonVerified,
        sourceImage: basename(sourceImagePath),
        outputSvg: svgFilename,
        staticAudit: vectorized.audit,
        astraAudit: vectorized.astraAuditJson,
        cliSummary: vectorized.cliSummary,
      },
      null,
      2,
    )

    let draftRevision = target.draftRevision
    let currentVersion = target.currentVersion
    let svgPath: string
    let compareAssetName = ''

    if (target.mode === 'object' && target.objectId) {
      const afterSvg = await this.ctx.werdenObjects.writeDraft(
        target.objectId,
        svgFilename,
        vectorized.svgContent,
        draftRevision,
        options.provenance,
      )
      draftRevision = afterSvg.draftRevision
      currentVersion = afterSvg.currentVersion
      const afterAudit = await this.ctx.werdenObjects.writeDraft(
        target.objectId,
        'vectorize_audit.json',
        auditReportPayload,
        draftRevision,
        options.provenance,
      )
      draftRevision = afterAudit.draftRevision
      currentVersion = afterAudit.currentVersion
      if (vectorized.compareImageBytes) {
        compareAssetName = `compare_${cleanStem}.png`
        const afterCmp = await this.ctx.werdenObjects.writeAsset(
          target.objectId,
          compareAssetName,
          vectorized.compareImageBytes,
          draftRevision,
        )
        draftRevision = afterCmp.draftRevision
        currentVersion = afterCmp.currentVersion
      }
      if (vectorized.renderedSvgPngBytes) {
        const afterRen = await this.ctx.werdenObjects.writeAsset(
          target.objectId,
          `rendered_${cleanStem}.png`,
          vectorized.renderedSvgPngBytes,
          draftRevision,
        )
        draftRevision = afterRen.draftRevision
        currentVersion = afterRen.currentVersion
      }
      svgPath = join(target.draftDir, svgFilename)
    } else {
      await mkdir(target.draftDir, { recursive: true })
      svgPath = join(target.draftDir, svgFilename)
      await writeFile(svgPath, vectorized.svgContent, 'utf8')
      await writeFile(join(target.draftDir, 'vectorize_audit.json'), auditReportPayload, 'utf8')
      if (vectorized.compareImageBytes) {
        compareAssetName = `compare_${cleanStem}.png`
        await mkdir(target.assetsDir, { recursive: true })
        await writeFile(join(target.assetsDir, compareAssetName), vectorized.compareImageBytes)
      }
    }

    let figureDocumentWritten = false
    let docError = ''
    if (target.mode === 'object' && target.objectId) {
      const existing = existsSync(join(target.draftDir, 'figure.json'))
        ? await this.readExistingFigureDocument(target.objectId)
        : undefined
      const existingBrief = isRecord(existing?.brief) ? existing.brief : {}
      const existingStyling = isRecord(existing?.styling) ? existing.styling : {}
      const existingRefs = Array.isArray(existingBrief.referenceMaterialIds)
        ? existingBrief.referenceMaterialIds.filter((v): v is string => typeof v === 'string')
        : []
      const existingClaimIds = Array.isArray(existingBrief.linkedClaimIds)
        ? existingBrief.linkedClaimIds.filter((v): v is string => typeof v === 'string')
        : []
      const figureDocument = {
        ...existing,
        schemaVersion: 1,
        renderMode: 'ai_raster_to_svg',
        dataBindingMode:
          existing?.dataBindingMode === 'live_bound' ? 'live_bound' : 'placeholder_skeleton',
        declaredSizeMm: {
          width: vectorized.audit.widthMm ?? widthMm,
          height: vectorized.audit.heightMm ?? heightMm,
        },
        previewAssetPath: `draft/${svgFilename}`,
        brief: {
          ...existingBrief,
          singleClaim:
            (typeof existingBrief.singleClaim === 'string' && existingBrief.singleClaim.trim()) ||
            `Layered vector reconstruction (${svgFilename})`,
          rhetoricalRole:
            (typeof existingBrief.rhetoricalRole === 'string' && existingBrief.rhetoricalRole.trim()) ||
            'concept-schematic',
          lane:
            existingBrief.lane === 'slow_design' || existingBrief.lane === 'fast_direct'
              ? existingBrief.lane
              : 'slow_design',
          linkedClaimIds: existingClaimIds,
          referenceMaterialIds: sourceMaterialRefId
            ? [...new Set([...existingRefs, sourceMaterialRefId])]
            : existingRefs,
        },
        dataBindings: Array.isArray(existing?.dataBindings) ? existing.dataBindings : [],
        styling: {
          ...existingStyling,
          journalPresetId:
            (typeof existingStyling.journalPresetId === 'string' && existingStyling.journalPresetId.trim()) ||
            journalSpec.id,
          paletteId:
            (typeof existingStyling.paletteId === 'string' && existingStyling.paletteId.trim()) ||
            'okabe_ito',
          templateIds: Array.isArray(existingStyling.templateIds) ? existingStyling.templateIds : [],
          dualEncodingVerified:
            typeof existingStyling.dualEncodingVerified === 'boolean' ? existingStyling.dualEncodingVerified : true,
        },
        qualityAudit: isRecord(existing?.qualityAudit) ? existing.qualityAudit : {},
        captionDraft: isRecord(existing?.captionDraft)
          ? existing.captionDraft
          : { firstSentenceFinding: '', detailsAndStats: '' },
      }
      try {
        const written = await this.ctx.werdenObjects.writeStructuredDoc(
          target.objectId,
          'figure',
          figureDocument,
          draftRevision,
          options.provenance,
        )
        draftRevision = written.draftRevision
        currentVersion = written.currentVersion
        figureDocumentWritten = true
      } catch (error) {
        if (options.signal?.aborted) throw error
        const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : ''
        if (code === 'VERSION_CONFLICT') throw error
        docError = `figure.json 写入失败：${error instanceof Error ? error.message : String(error)}`
      }
    }

    const relativePath = relative(this.ctx.werdenWorkspace.dataRoot, svgPath).split(sep).join('/')
    const address = target.objectId
      ? `werden:figure/${encodeURIComponent(target.objectId)}`
      : `werden:tavotto/${encodeURIComponent(cleanStem)}`
    const previewUrl = target.objectId
      ? `/werden/api/figure-studio/object/${encodeURIComponent(target.objectId)}/preview/${encodeURIComponent(svgFilename)}`
      : ''
    const comparePreviewUrl =
      target.objectId && compareAssetName
        ? `/werden/api/figure-studio/object/${encodeURIComponent(target.objectId)}/preview/${encodeURIComponent(compareAssetName)}`
        : ''
    const auditReason = vectorized.audit.pass ? '' : `静态可编辑校验未完全通过：${vectorized.audit.issues.join('；')}`
    const reason = [auditReason, docError].filter(Boolean).join('；')

    return {
      objectId: target.objectId,
      version: currentVersion,
      draftRevision,
      address,
      svgFilename,
      svgPath,
      relativePath,
      previewUrl,
      compareAssetName,
      comparePreviewUrl,
      model: vectorized.model,
      reasoningEffort: vectorized.reasoningEffort,
      roundsReported: vectorized.roundsReported,
      visualComparisonVerified: vectorized.visualComparisonVerified,
      audit: vectorized.audit,
      cliSummary: vectorized.cliSummary,
      figureDocumentWritten,
      degraded: Boolean(reason),
      reason,
    }
  }
}

export async function apply(ctx: Context, config: Config): Promise<void> {
  await ctx.plugin(WerdenFigureStudioService, config).await()
}
