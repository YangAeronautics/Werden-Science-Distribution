import type { SessionBinding } from './index.ts'
import type { AccountSnapshotSummary } from './account.ts'
import type { GhostObjectNode, TopicObjectPlacement } from './objects.ts'
import type { CanvasIntent, QuestionCanvasSnapshot } from './question-canvas.ts'
import type { KnowledgeModelSelection } from './knowledge.ts'

export interface BridgeTopic { id:string; slug:string; title:string; phase:string; updatedAt:number; summary?:string | undefined }
export interface BridgeNode { id:string; topicId:string; kind:string; title:string; status:string; artifactPaths:readonly string[]; position:{readonly x:number;readonly y:number}; updatedAt:number; objectId?:string; sharedTopicCount?:number }
export interface BridgeEdge { id:string; fromNodeId:string; toNodeId:string; relation:string; crossTopic:boolean }
export interface BridgePreset { id:string; enabled:boolean; title:string }
export interface BridgeSnapshot { topics:readonly BridgeTopic[]; nodes:readonly BridgeNode[]; edges:readonly BridgeEdge[]; bindings:readonly SessionBinding[]; presets:readonly BridgePreset[]; runningAgentIds?:readonly string[]; runningSessionIds?:readonly string[]; /** Host-reported last activity per managed session (epoch ms) for the home history cards. */ sessionUpdatedAt?:Readonly<Record<string, number>>; cursor:number; questionCanvas?:QuestionCanvasSnapshot | undefined; account?:AccountSnapshotSummary | null | undefined }
export interface BridgeTopicSnapshot extends BridgeSnapshot {
  topicId: string
  placements: readonly TopicObjectPlacement[]
  ghostObjects: readonly GhostObjectNode[]
}
export interface BridgeCitation {
  /** One paper number can point to multiple independently addressable source anchors. */
  paperId?: string
  id: string; index: number; paperTitle: string; authorsYear?: string; page?: number; quote?: string
  state: 'verified' | 'located' | 'stale' | 'abstract_only' | 'unverified'
  parseEngine?: 'mineru' | 'pdfjs' | 'abstract'; precision?: 'block' | 'page' | 'text-only'; address?: string
}
export interface BridgeDeliverable {
  id: string; kind: 'survey' | 'paper' | 'material' | 'note' | 'file'; title: string; summary?: string
  version?: number; verifiedCount?: number; degradedReason?: string; address?: string; path?: string; topicId?: string
  /** Tier 1 working document id when the card points at `werden:doc/<id>`. */
  docId?: string
  /** Card weight: light process document, formal Object, or a host `present` fallback. */
  origin?: 'doc' | 'object' | 'present'
}
export type BridgeNoticeKind = 'inherited' | 'compaction' | 'retry' | 'quota' | 'stopped' | 'max-tokens'
export type BridgeTurnOutcome = 'worked' | 'took' | 'failed' | 'stopped'
export interface BridgeChildSession {
  parentSessionId: string; childSessionId: string; agentName: string; objectId?: string; nodeTitle?: string; status?: string
}
export interface BridgeToolSearchHit { path: string; line?: number; snippet: string }
export interface BridgeToolWebResult { title: string; url: string; snippet?: string }
export interface BridgeToolQuestion { prompt: string; options?: string[]; answer?: string }
export type BridgeToolDiffLine = { text: string; variant?: 'default' | 'added' | 'removed' | 'highlighted' }

export interface BridgeTodoItem {
  id: string; title: string; status: 'pending' | 'in_progress' | 'completed'
}
export interface BridgeQueueItem {
  id: string; text: string; target?: 'next-turn' | 'next-step'
}
export interface BridgeContextUsage {
  /** 仅当宿主上报了 contextPressure 或 request/context.contextWindow 时才填写，绝不伪造。 */
  systemTokens?: number
  toolsTokens?: number
  messageTokens?: number
  percent?: number
  totalTokens?: number
  windowTokens?: number
  uncachedInput?: number
  output?: number
  cacheRead?: number
  cacheWrite?: number
}
export type BridgePendingTakeover =
  | import('./object-decision.ts').ObjectDecisionTakeover
  | {
      type: 'approval'
      channel: 'dsh-remote' | 'werden-run'
      id: string
      callId?: string
      messageId?: string
      runId?: string
      precedence?: number
      title: string
      summary: string
      detail?: string
    }
  | {
      type: 'question'
      channel: 'dsh-remote'
      id: string
      callId?: string
      precedence?: number
      questions: readonly {
        id?: string
        prompt: string
        options?: readonly { label: string; description?: string }[]
        multiple?: boolean
        placeholder?: string
      }[]
    }
  | {
      type: 'plan'
      channel: 'dsh-remote'
      id: string
      callId?: string
      precedence?: number
      title: string
      description?: string
      header?: string
    }

export interface BridgeSessionCapabilities {
  manuscriptSelection?: boolean
  objectDecisions?: boolean
  approve?: boolean
  question?: boolean
  plan?: boolean
  branch?: boolean
  queueEdit?: boolean
}

export type BridgePart = { key?: string } & (
  | {
      type: 'context-injection'
      kind?: string
      source: string
      form: string
      producer?: string
      senderSessionId?: string
      /** 仅来自经过操作记录核验的分身回执。 */
      reportStatus?: string
      reportResources?: string[]
      stopReason?: string
      summary: string
      details: string[]
      /** 这条来源消息叫醒了下一轮回复，渲染为通栏 TurnTrigger 卡片。 */
      waking?: boolean
      /** 右侧时钟，如 11:33。 */
      time?: string
      provider?: string
      /** 空的 retry 续跑回执：一行小字，不画卡片。 */
      compact?: boolean
    }
  | { type: 'attachment'; id: string; kind: 'image' | 'file'; name: string; bytes?: number; mediaType?: string }
  | { type: 'notice'; id: string; kind: BridgeNoticeKind; title: string; summary: string; detail?: string }
  | { type: 'text'; text: string }
  | { type: 'reasoning'; text: string; status?: 'streaming' | 'done'; durationMs?: number }
  | {
      type: 'tool'
      name: string
      callId: string
      parentCallId?: string
      status: 'preparing' | 'called' | 'running' | 'waiting_approval' | 'completed' | 'denied' | 'failed'
      input?: unknown
      output?: unknown
      meta?: Record<string, unknown>
      isError?: boolean
      errorMessage?: string
      durationMs?: number
      approvalId?: string
      filePath?: string
      startLine?: number
      readEndLine?: number
      readExcerpt?: string
      searchQuery?: string
      searchHits?: BridgeToolSearchHit[]
      webQuery?: string
      webResults?: BridgeToolWebResult[]
      questions?: BridgeToolQuestion[]
      command?: string
      terminalOutput?: string
      exitCode?: number
      diffLines?: BridgeToolDiffLine[]
      /** 这次工具打开或通信的子会话。行尾渲染「进入子会话」，不再画独立身份卡。 */
      childSession?: BridgeChildSession
    }
  | { type: 'artifact'; path: string; topicId: string; address?: string; version?: number }
)
export interface BridgeMessage {
  /** Durable parse UUID; nativeJobId is the distinct owner-scoped DSH job_output key. */
  parseNotice?: { jobId: string; nativeJobId?: string }
  turn?: number; step?: number; endSeq?: number
  id: string; role: 'user' | 'assistant' | 'tool'; text: string; parts: BridgePart[]; mode?: 'normal' | 'steer' | 'queue'
  outcome?: BridgeTurnOutcome
  citations?: BridgeCitation[]; deliverables?: BridgeDeliverable[]
  stats?: { model?: string; durationMs?: number; tokensIn?: number; tokensOut?: number; cacheReadTokens?: number; cacheWriteTokens?: number }
  error?: { code?: string; message: string }
  /** What this turn did to the canvas, decided by rules from its tool calls. */
  canvasIntent?: CanvasIntent
}
export interface BridgeSession {
  binding: SessionBinding
  messages: BridgeMessage[]
  running: boolean
  runningAgentIds?: readonly string[]
  hasMore: boolean
  beforeSeq: number | null
  cursor?: number
  activeDeltas?: BridgeDelta[]
  runningInputModes?: readonly ('steer' | 'queue')[]
  todos?: readonly BridgeTodoItem[]
  queue?: readonly BridgeQueueItem[]
  pendingTakeovers?: readonly BridgePendingTakeover[]
  objectDecisionReceipts?: readonly import('./object-decision.ts').ObjectDecisionReceipt[]
  contextUsage?: BridgeContextUsage
  capabilities?: BridgeSessionCapabilities
  /** Current host permission preset (`read-only` / `workspace-write` / `danger-full-access`, or a deployment preset). */
  permission?: string
}
export interface BridgePreferences {
  skin: 'studio' | 'caffeine' | 'mono'; colorMode: 'system' | 'light' | 'dark'; density: 'compact' | 'default' | 'comfortable'
  autoIngest?: boolean
  allowCloudUpload?: boolean
  mineruChannel?: 'auto' | 'local' | 'cloud' | 'text-only'
  digupDownloadSource?: 'huggingface' | 'hf-mirror' | 'local'
  visionModel?: string
  /** OpenAI-compatible multimodal endpoint override for figure reading (literature `visionEndpoint`). */
  visionEndpoint?: string
  /** OpenAI-compatible image generation model (e.g. `gpt-image-2.5-sunburst`, `gpt-image-2.5-flare`). */
  imageGenModel?: string
  /** OpenAI-compatible image generation endpoint (e.g. `https://ip2.hackstart.org/v1` or CPA pool `/v1`). */
  imageGenEndpoint?: string
  /** Codex CLI model used to decompose generated concept rasters into Tavotto-editable layered SVG (e.g. `auto/gpt-6.3-astra`). */
  figureVectorizeModel?: string
  /** Reasoning effort passed to Codex CLI when vectorizing figures into layered SVG. */
  figureVectorizeEffort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'ultra'
  /** Administrator-usable CLI overrides surfaced as advanced engine settings. */
  localMineruCommand?: string
  pythonCommand?: string
  /** Polite-pool contact address handed to OpenAlex / Crossref. */
  scholarMailto?: string
  /** Per-source default result cap (`maxSearchResults`, 1-100). */
  maxSearchResults?: number
  autoAuditEvidence: boolean; defaultPageCitations: boolean; notifyLongTasks: boolean; defaultModel?: string; reasoningModel?: string; fastModel?: string
  notifyApprovals?: boolean; notifySound?: boolean; reducedMotion?: boolean
  readingScale?: 'small' | 'normal' | 'large'
  canvasCreatePolicy?: 'propose' | 'draft-only'
  defaultStartAgentId?: string
  defaultJournalPreset?: string; defaultPlotPalette?: string
  citationStyle?: 'apa' | 'ieee' | 'gbt7714' | 'bibtex'
  leanCommand?: string; lakeProjectDir?: string; tavottoCommand?: string
  latexToolchain?: 'auto' | 'tectonic' | 'xelatex' | 'pdflatex' | 'none'
  latexCommand?: string
  /** Optional native CLI executables for external agent runtimes and local DigUp retrieval. */
  claudeExecutable?: string; codexExecutable?: string; digupCommand?: string
  /** 入库队列是否为论文自动抽取贡献卡。缺省开启；没有可用模型时静默降级。 */
  domainKnowledgeAutoExtract?: boolean
  /** 新会话是否默认带入领域知识索引。缺省开启；没有洞察时零注入。 */
  domainKnowledgeDefaultInChat?: boolean
  /** 弱模型（贡献卡抽取与立场快筛）。`null` 或缺省表示跟随宿主并自动选最低推理档。 */
  knowledgeWeakModel?: KnowledgeModelSelection | null
  /** 强模型（脉络归纳与洞察蒸馏）。`null` 或缺省表示跟随宿主默认模型。 */
  knowledgeStrongModel?: KnowledgeModelSelection | null
  /** 是否允许文献情报分身拉起单篇前台可见浏览器完成学校/机构登录与 PDF 确认（默认关闭）。 */
  institutionAllowInteractive?: boolean
  /** 学校/机构文献授权接入方式。 */
  institutionMethod?: 'carsi' | 'webvpn' | 'ezproxy'
  /** 内置 140 所高校 WebVPN 目录中选定的完整学校名（例如 `清华大学`）。 */
  institutionSchoolId?: string
  /** 自定义学校/图书馆 HTTPS 登录入口（严禁包含查询参数、口令或会话凭据）。 */
  institutionEntry?: string
}

export interface BridgeInstitutionSchool {
  schoolId: string
  entryUrl: string
}

export interface BridgeInstitutionSchoolsResponse {
  available: boolean
  degraded: boolean
  reason: string
  schools: BridgeInstitutionSchool[]
  total: number
  offset: number
  nextOffset: number
}

export type BridgeInstitutionMethod = 'carsi' | 'webvpn' | 'ezproxy'

export type BridgeInstitutionLoginState =
  | 'idle'
  | 'launching'
  | 'waiting_user'
  | 'verifying'
  | 'authenticated'
  | 'cancelled'
  | 'timed_out'
  | 'failed'

export type BridgeChannelProbeState =
  | 'ready'
  | 'auth_required'
  | 'expired'
  | 'degraded'
  | 'unconfigured'
  | 'failed'

export interface BridgeInstitutionChannelProbe {
  id: string
  category: 'runtime' | 'institutional' | 'oa'
  label: string
  status: BridgeChannelProbeState
  latencyMs: number
  code: string
  summary: string
  detail: string
}

export interface BridgeInstitutionRuntimeStatus {
  pythonOk: boolean
  pythonVersion: string | null
  playwrightInstalled: boolean
  browserAvailable: boolean
  detectedBrowser: string | null
  ready: boolean
}

export interface BridgeInstitutionProbeResponse {
  available: boolean
  degraded: boolean
  reason: string
  probedAt: number
  method: BridgeInstitutionMethod
  schoolId: string | null
  entryUrl: string | null
  sessionAuthenticated: boolean
  runtime: BridgeInstitutionRuntimeStatus
  channels: BridgeInstitutionChannelProbe[]
}

export interface BridgeInstitutionSessionInfo {
  authenticated: boolean
  method: BridgeInstitutionMethod
  schoolId: string | null
  entryUrl: string | null
  savedAt: number | null
  lastVerifiedAt: number | null
  detectedBrowser: string | null
  loginState: BridgeInstitutionLoginState
  cookieCount: number
  lastErrorCode: string | null
  lastErrorSummary: string | null
}

export interface BridgeInstitutionStatusResponse {
  available: boolean
  degraded: boolean
  reason: string
  session: BridgeInstitutionSessionInfo
  runtime: BridgeInstitutionRuntimeStatus
  lastProbe: BridgeInstitutionProbeResponse | null
}

/** Official MinerU API token management portal for one-click key application. */
export const MINERU_OFFICIAL_API_KEY_URL = 'https://mineru.net/apiManage'

export type BridgeRuntimeItemId = 'python' | 'digup' | 'tavotto' | 'claude' | 'codex' | 'lean' | 'institution'
export type BridgeRuntimeItemState = 'idle' | 'scanning' | 'downloading' | 'ready' | 'degraded' | 'failed'

export interface BridgeRuntimeBootstrapItem {
  id: BridgeRuntimeItemId
  label: string
  state: BridgeRuntimeItemState
  summary: string
  detail?: string
  resolvedPath?: string
}

export interface BridgeRuntimeBootstrapStatus {
  running: boolean
  autoDownload: boolean
  lastRunAt: number | null
  items: BridgeRuntimeBootstrapItem[]
}
/** 会话级上下文开关。`null` 表示跟随全局默认。 */
export interface BridgeSessionContextOptions {
  domainKnowledge: boolean | null
  /** 当前实际生效的值（覆盖位或全局默认）。 */
  effective: { domainKnowledge: boolean }
}
export interface BridgeProfile { name: string; role: string; headline: string; interests: string[]; institution?: string; updatedAt: number; revision?: number }
export type BridgeFirstRunStage = 'showcase' | 'setup' | 'profile' | 'topic'
export interface BridgeFirstRunProfileAnswers {
  background?: string
  fields?: string
  skills?: string
  knowledge?: string
  collaboration?: string
  rhythm?: string
  goals?: string
  boundaries?: string
}
export interface BridgeFirstRunProfileExtras {
  followups?: Record<string, string>
  summary?: string
}
export interface BridgeFirstRunSummary {
  completed: boolean
  deferred: boolean
  lastStage: BridgeFirstRunStage
  completedAt: number | null
  deferredAt: number | null
  profileConfirmed: boolean
}
export interface BridgeFirstRunRecord extends BridgeFirstRunSummary {
  profileStep: string
  draftAnswers: BridgeFirstRunProfileAnswers
  draftExtras: BridgeFirstRunProfileExtras
  confirmedAnswers: BridgeFirstRunProfileAnswers
  confirmedExtras: BridgeFirstRunProfileExtras
  updatedAt: number
}
export interface BridgeToolProbeResult {
  ready: boolean
  degraded?: boolean
  code?: string
  detail: string
  latencyMs?: number
  metadata?: Record<string, unknown>
}
/** One row of the aggregated environment self-check behind `GET /werden/api/diagnostics`. */
export interface BridgeDiagnosticCheck {
  id: string
  label: string
  status: 'ready' | 'missing' | 'failed'
  /** One-line state for the collapsed accordion row. */
  summary: string
  /** What the researcher loses when this row is not ready; never a fake success. */
  detail: string
  details?: readonly string[]
  /** Only present when the bridge can actually perform the fix. */
  action?: { readonly id: 'return-dsh' | 'open-engines' | 'open-models'; readonly label: string }
}
/**
 * Aggregated, read-only runtime truth for settings: the resolved data root's display label (not a filesystem argument), the SQLite schema
 * version, which Werden sub-components are loaded, and the honest health of every engine.
 * Services that are not loaded are omitted instead of being reported as healthy.
 */
export interface BridgeDiagnostics {
  storageRoot: string
  schemaVersion: number
  layoutVersion: number
  components: readonly string[]
  checks: readonly BridgeDiagnosticCheck[]
  index: { readonly figures: number; readonly texts: number }
  degraded: boolean
  reason: string | null
  generatedAt: number
}
/** A bound native turn or one delegated run. Never include raw messages or trace payloads. */
export interface BridgeContributionRow {
  id: string
  startedAt: number
  durationMs: number | null
  agentId: string
  agentName: string
  model: string | null
  topicId: string | null
  topicTitle: string | null
  sessionId: string | null
  objectTitle: string | null
  parentAgentId: string | null
  parentAgentName: string | null
  status: 'pending' | 'running' | 'waiting_approval' | 'completed' | 'failed' | 'interrupted' | 'unknown'
  summary: string
  tokensIn: number | null
  tokensOut: number | null
  costCny: number | null
  ttftMs: number | null
  tokensPerSecond: number | null
  verifiedAnchors: number | null
  deliverables: number | null
  degradedReason: string | null
}
export interface BridgeContributionLedger {
  asOf: number
  rows: BridgeContributionRow[]
  truncated: boolean
  degraded: boolean
  reason: string | null
}
export interface BridgeDossierMetrics {
  paperCount: number; parsedPaperCount: number; verifiedAnchorCount: number; topicCount: number; totalRuns: number; totalTokens: number | null
  agentBreakdown: { agentId: string; name: string; runs: number }[]; dailyActivity: { date: string; count: number }[]
  /** Library anchors are locators, not evidence that an audit passed. */
  indexedAnchorCount: number
  deliverableCount: number
  ledger: BridgeContributionLedger
}
export interface BridgeEvent { seq:number; type:string; payload:Record<string,unknown> }
export interface BridgeEvents { cursor:number; events:BridgeEvent[] }
/** `session-delta` payload; clear attempt on session-stream-end and reconcile from snapshot. */
export type BridgeDelta = { sessionId:string; attemptId:string; index?:number; blockIndex?:number; revision?:number; turn?:number; step?:number; truncated?:boolean } & (
  | { type:'text'|'reasoning'; text:string; replace?:boolean }
  | { type:'tool'; callId:string; name?:string; input?:unknown }
)
export type BridgeOpen =
  | { topicId: string; presetId: string; sessionId?: never; fresh?: boolean }
  | { sessionId: string; topicId?: string; presetId?: string; fresh?: false }
export type BridgePrompt = ({ text:string; receiptIds?:string[] } | { text?:string; receiptIds:string[] }) & {
  mode?:'steer'|'queue'
  /** 发送前原子写入本会话的领域知识覆盖位，确保这一轮与输入舱开关一致。 */
  domainKnowledge?: boolean
}
export interface BridgeFailure { code:string; message:string }
