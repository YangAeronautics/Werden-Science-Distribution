import type { ReactNode } from "react"

export const libraryViews = [
  { id: "papers", label: "论文库" },
  { id: "materials", label: "图表素材" },
  { id: "sentences", label: "文字原句" },
  { id: "experiments", label: "实验指标" },
] as const
export type LibraryView = (typeof libraryViews)[number]["id"]
export interface SentenceItem {
  id: string
  text: string
  source: string
  section: string
  intent: string
}
export interface MetricItem {
  id: string
  title: string
  value: string
  source: string
}
export type IngestStage =
  | "queued"
  | "parsing"
  | "deriving"
  | "embedding"
  | "condensing"
  | "ready"
  | "degraded"
  | "failed"
  | "paused"
export interface IngestJob {
  sourceId: string
  title: string
  stage: IngestStage
  parseDone: boolean
  deriveDone: boolean
  embedDone: boolean
  /** 领域知识抽取阶段。宿主没有这个阶段时整组省略。 */
  condenseDone?: boolean
  condenseStatus?: CondenseStatus
  condenseReason?: string
  extractor?: string
  errorCode?: string
}
/** `skipped`：插件停用或自动抽取关闭；`degraded`：模型不可用或输出无效。 */
export type CondenseStatus = "pending" | "done" | "skipped" | "degraded"
export interface IngestSnapshot {
  running: boolean
  paused: boolean
  done: number
  total: number
  jobs: IngestJob[]
  mineruChannel?: string
}
export type IngestAction =
  | { action: "scan" | "pause" | "resume" | "retry-failed" }
  | { action: "retry-one" | "prioritize"; sourceId: string }
  /** 重新抽取领域知识；省略 `sourceId` 时补抽全部未完成的论文。 */
  | { action: "requeue-condensing"; sourceId?: string }
export interface LibraryData {
  /** Preserve host-specific readers and editors within the shared view frame. */
  renderView?: (view: LibraryView, query: string) => ReactNode
  sentences?: SentenceItem[]
  experiments?: MetricItem[]
  loading?: boolean
  feedback?: string
  onSearch?: (view: LibraryView, query: string) => void
  onOpenSentence?: (id: string) => void
  onUseSentence?: (id: string) => void
  onOpenExperiment?: (id: string) => void
  onAskAsset?: (kind: "sentence" | "experiment", id: string) => void
  ingest?: IngestSnapshot
  onControl?: (action: IngestAction) => void
}
export type PackageId = "text" | "vision"
export interface PackageStatus {
  status: "missing" | "downloading" | "paused" | "ready" | "failed"
  received?: number
  total?: number
  bytesPerSecond?: number
  verified?: boolean
  reason?: string
}
export interface EnginePrefs {
  autoIngest: boolean
  digupDownloadSource: "huggingface" | "hf-mirror" | "local"
  defaultModel: string
  visionModel: string
  visionEndpoint: string
  pythonCommand: string
  scholarMailto: string
  maxSearchResults: number
}
/** Only the two commands the bridge actually implements; dead buttons stay out of the panel. */
export type EngineCommand = "speed" | "reindex"
export type PackageAction = "download" | "pause" | "resume" | "verify"
export type KeyName = "mineruApiKey" | "visionApiKey"
export interface ModelOption {
  /** Stable provider-scoped value for host model selections; model IDs may repeat across providers. */
  selectionKey?: string
  id: string
  label: string
  provider: string
  providerName: string
  name: string
  description?: string
}
export interface ExternalSourceState {
  id: "openalex" | "crossref" | "arxiv" | "pubmed" | "dblp"
  name: string
  status: "ready" | "missing" | "failed"
  hint: string
}
export interface ModelSettingsData {
  prefs?: Partial<EnginePrefs>
  credentials?: Partial<
    Record<KeyName, {
      configured: boolean
      maskedHint?: string
      source?: "file" | "env" | "project-env" | "user-env"
      writable?: boolean
    }>
  >
  packages?: Partial<Record<PackageId, PackageStatus>>
  runtime?: string
  hardware?: string
  directory?: string
  indexedFigures?: number
  indexedTexts?: number
  models?: ModelOption[]
  /** 未固定默认模型（偏好里为空串）：界面显示「跟随 DSH 宿主默认」。 */
  followsHostDefault?: boolean
  /** 只读提示：宿主当前解析到的模型，例如「当前：DeepSeek · DeepSeek Chat」。 */
  followHint?: string
  /** 当前默认模型声明的推理档位；缺省时不画推理控件。 */
  reasoningEfforts?: Array<{ id: string; name: string }>
  reasoningEffort?: string
  /** 内置免费检索源的最近状态；`missing` 表示宿主未报告、不代表已连通。 */
  sources?: ExternalSourceState[]
  feedback?: string
  degraded?: boolean
  onPreferences?: (patch: Partial<EnginePrefs>) => void
  onCredential?: (name: KeyName, value: string | null) => void
  onPackage?: (id: PackageId, action: PackageAction) => void
  onCommand?: (command: EngineCommand) => void
  /** 写入宿主默认模型的推理档位；返回的 Promise 在写入失败时 reject，界面据此回滚并报错。 */
  onReasoningEffort?: (effort: string) => void | Promise<void>
  onReturnToHost?: () => void
  onRecheck?: () => void
  onTestMineru?: () => void
  onTestModel?: () => void
  /** 省略时不显示「领域知识与强弱模型」卡片。 */
  knowledge?: KnowledgeSettingsData
}
/** 宿主模型目录里的一项；`reasoningEffort` 省略表示使用默认档。 */
export interface KnowledgeModelSelection {
  provider: string
  model: string
  reasoningEffort?: string
}
export interface KnowledgeModelOption {
  /** 下拉框里的稳定键。 */
  id: string
  label: string
  provider: string
  model: string
  efforts?: Array<{ id: string; label: string }>
}
/** 键名与宿主偏好字段一致，`null` 表示跟随宿主默认模型。 */
export interface KnowledgeSettingsPatch {
  domainKnowledgeAutoExtract?: boolean
  domainKnowledgeDefaultInChat?: boolean
  knowledgeWeakModel?: KnowledgeModelSelection | null
  knowledgeStrongModel?: KnowledgeModelSelection | null
}
export interface KnowledgeSettingsData {
  autoExtract?: boolean
  defaultInChat?: boolean
  weakModel?: KnowledgeModelSelection | null
  strongModel?: KnowledgeModelSelection | null
  models?: KnowledgeModelOption[]
  /** 尚未抽取或抽取降级的论文篇数。 */
  pendingPapers?: number
  /** 插件停用、模型不可用等原因，原样展示。 */
  reason?: string
  onChange?: (patch: KnowledgeSettingsPatch) => void
  onRequeue?: () => void
}
