import type { Context } from '@deepseek-ai/cordis'

/**
 * 领域知识（Domain Knowledge）的纯契约。L1 底座只认识这些类型，
 * 实现全部在可独立启停的 L2 插件 `@werden-science/dsh-knowledge` 里。
 * 本文件不得引用任何服务实现，浏览器与宿主两侧都可安全引用。
 */

/** 宿主模型目录中的一次精确选择。`provider` 与 `model` 分开保存，避免模型名自带 `/` 时拼接歧义。 */
export interface KnowledgeModelSelection {
  readonly provider: string
  readonly model: string
  readonly reasoningEffort?: string
}

/** 弱模型：单篇贡献卡抽取与立场快筛。强模型：课题脉络与洞察蒸馏。 */
export type KnowledgeModelTier = 'weak' | 'strong'

export const DOMAIN_INSIGHT_KINDS = Object.freeze(['method', 'taste', 'dead_end', 'anomaly', 'tension'] as const)
export type DomainInsightKind = (typeof DOMAIN_INSIGHT_KINDS)[number]

export const DOMAIN_INSIGHT_STATUSES = Object.freeze(['draft', 'reviewed', 'disputed', 'needs_review', 'archived'] as const)
export type DomainInsightStatus = (typeof DOMAIN_INSIGHT_STATUSES)[number]

export const INSIGHT_EVIDENCE_SOURCES = Object.freeze(['paper', 'local-experiment', 'author-claim'] as const)
export type InsightEvidenceSource = (typeof INSIGHT_EVIDENCE_SOURCES)[number]

/** 论文阅读深度：只读摘要、读过正文、读过实验与附录。 */
export type PaperReadDepth = 'abstract' | 'body' | 'full'

/** 单篇论文的贡献卡正文。每条结论都应能回溯到 `anchorIds` 里的原文锚点。 */
export interface PaperCardDoc {
  readonly problem: string
  readonly priorAssumption: string
  readonly authorBet: string
  readonly methodGist: string
  readonly keyResult: string
  readonly ablationSupportsBet: 'yes' | 'partial' | 'no' | 'unknown'
  readonly negativeFindings: readonly string[]
  readonly surprise: string
  readonly enables: string
  readonly obsoletes: string
  /** 只保留在该解析版本里真实存在的锚点。 */
  readonly anchorIds: readonly string[]
  readonly readDepth: PaperReadDepth
}

export interface PaperCard {
  readonly cardId: string
  readonly paperId: string
  readonly parseId: string
  readonly topicIds: readonly string[]
  readonly modelId: string
  readonly doc: PaperCardDoc
  readonly distilled: boolean
  readonly updatedAt: number
}

export interface ThreadPaperRole {
  readonly paperId: string
  readonly role: 'origin' | 'advance' | 'challenge' | 'refine' | 'survey'
  readonly note: string
}

export interface TrendNote {
  readonly whatChanges: string
  readonly whatStays: string
  readonly abandoned: string
  readonly tensions: string
  readonly whatWorks: string
  readonly anomalies: readonly string[]
  readonly nextUnclaimed: readonly string[]
}

export interface ResearchThreadDoc {
  readonly question: string
  readonly paperRoles: readonly ThreadPaperRole[]
  readonly trendNote: TrendNote
  readonly modelId: string
}

export interface ResearchThread {
  readonly threadId: string
  readonly topicId: string
  readonly name: string
  readonly doc: ResearchThreadDoc
  readonly updatedAt: number
}

export interface InsightSearchHooks {
  readonly keywords: readonly string[]
  readonly subClaims: readonly string[]
  readonly negations: readonly string[]
}

export interface InsightHistoryEntry {
  readonly revision: number
  readonly at: number
  readonly actor: 'auto' | 'user'
  readonly action: string
  readonly note?: string
}

/** 反例检索的结论必须明确写出：找到了反例，或在哪个范围内检索过但没有找到。 */
export interface CounterEvidenceStatus {
  readonly state: 'found' | 'none-in-scope' | 'not-searched'
  readonly scope: string
  readonly checkedAt: number
}

export interface DomainInsightDoc {
  readonly statement: string
  readonly priorBelief?: string
  readonly worksWhen?: string
  readonly cost?: string
  readonly expectation?: string
  readonly discrepancy?: string
  readonly attribution?: string
  readonly rulesOut?: string
  readonly revivalCondition?: string
  readonly scope: string
  readonly implies: readonly string[]
  readonly searchHooks: InsightSearchHooks
  readonly counterEvidenceStatus: CounterEvidenceStatus
  readonly spawnedIdeaIds: readonly string[]
  readonly spawnedVetoIds: readonly string[]
  readonly history: readonly InsightHistoryEntry[]
  readonly modelId?: string
}

export interface DomainInsight {
  readonly insightId: string
  /** `null` 表示跨课题通用洞察。 */
  readonly topicId: string | null
  readonly kind: DomainInsightKind
  readonly status: DomainInsightStatus
  readonly confidence: number
  readonly validAsOf: string
  readonly revision: number
  readonly doc: DomainInsightDoc
  readonly supportCount: number
  readonly contradictCount: number
  readonly updatedAt: number
}

export interface InsightEvidence {
  readonly evidenceId: string
  readonly insightId: string
  readonly stance: 'support' | 'contradict'
  readonly sourceKind: InsightEvidenceSource
  readonly paperId: string | null
  readonly anchorId: string | null
  readonly readDepth: PaperReadDepth | null
  readonly claim: string
  readonly excerpt: string
  readonly condition: string
  readonly createdAt: number
}

/** 人工确认动作：只有这些动作可以改写结论文本、范围或状态。 */
export type InsightReviewAction =
  | { readonly action: 'accept' }
  | { readonly action: 'dispute'; readonly note?: string }
  | { readonly action: 'archive'; readonly note?: string }
  | { readonly action: 'edit'; readonly statement?: string; readonly scope?: string; readonly rulesOut?: string; readonly note?: string }

/** 后台抽取的显式降级原因。界面按原因告诉用户去哪里修复。 */
export type KnowledgeDegradedReason =
  | 'KNOWLEDGE_LLM_UNAVAILABLE'
  | 'KNOWLEDGE_DISABLED'
  | 'KNOWLEDGE_PARSE_MISSING'
  | 'KNOWLEDGE_OUTPUT_INVALID'
  | 'NO_ADAPTER'
  | 'MISSING_CREDENTIAL'
  | 'INVALID_CREDENTIAL'
  | 'AUTH'
  | 'RATE_LIMIT'
  | 'QUOTA'
  | 'ACCOUNT_QUOTA'
  | 'CONTEXT_WINDOW_EXCEEDED'
  | (string & {})

export type CondenseStatus = 'pending' | 'done' | 'skipped' | 'degraded'

export interface CondensePaperResult {
  readonly status: Exclude<CondenseStatus, 'pending'>
  readonly topicIds: readonly string[]
  readonly reason?: KnowledgeDegradedReason
  readonly cardId?: string
}

/**
 * 文献入库队列在 `condensing` 阶段零导入探测的服务。
 * 未安装或被禁用时 `ctx.get('werdenKnowledgeIngest')` 为 `undefined`，队列把该阶段记为 `skipped`。
 */
export interface DomainKnowledgeIngestProvider {
  /** 是否应当为这篇论文跑抽取：读取用户的入库自动抽取开关。 */
  autoExtractEnabled(): boolean
  condensePaper(request: { readonly paperId: string; readonly parseId: string; readonly signal: AbortSignal }): Promise<CondensePaperResult>
  /** 单篇队列清空后回调；插件内部决定是否用强模型做课题级蒸馏。必须很快返回。 */
  onQueueIdle(touchedTopicIds: readonly string[]): void
}

/** 输入舱胶囊四态。 */
export type KnowledgeChipState = 'on' | 'off' | 'pending' | 'unavailable'

/** 后台课题级蒸馏的三个阶段。 */
export type KnowledgeDistillStage = 'preparing' | 'distilling' | 'checking'

/** 后台蒸馏实时进度，仅在 `distilling === true` 时提供。 */
export interface KnowledgeDistillProgress {
  readonly stage: KnowledgeDistillStage
  readonly step: number
  readonly totalSteps: number
  readonly cardCount: number
  readonly checkedCount?: number
  readonly checkTotal?: number
  readonly label: string
  readonly startedAt: number
}

export interface KnowledgeSummary {
  readonly ready: boolean
  readonly topicId: string | null
  readonly cardCount: number
  readonly insightCount: number
  readonly deadEndCount: number
  readonly reviewedCount: number
  readonly pendingPaperCount: number
  readonly undistilledCardCount: number
  readonly distilling: boolean
  readonly distillProgress?: KnowledgeDistillProgress | null
  readonly degradedReason: KnowledgeDegradedReason | null
  readonly lastDistilledAt: number | null
}

export interface KnowledgeDistillResult {
  readonly status: 'started' | 'running' | 'idle' | 'degraded'
  readonly reason?: KnowledgeDegradedReason
  readonly topicId: string
}

/** Bridge 与 `dsh-agents` 共同读取的全局知识服务。 */
export interface DomainKnowledgeService {
  summary(topicId: string | null): KnowledgeSummary
  listInsights(query: { readonly topicId?: string | null; readonly kind?: DomainInsightKind; readonly status?: DomainInsightStatus; readonly limit?: number }): readonly DomainInsight[]
  inspectInsight(insightId: string): { readonly insight: DomainInsight; readonly evidence: readonly InsightEvidence[] } | null
  review(insightId: string, action: InsightReviewAction, expectedRevision: number): DomainInsight
  distill(topicId: string, options?: { readonly force?: boolean }): KnowledgeDistillResult
  listThreads(topicId: string): readonly ResearchThread[]
}

/**
 * 会话上下文贡献者：由可选插件经 `ctx.werdenAgents.registerContextContributor` 注册，
 * `dsh-agents` 在每个 Werden 会话里挂上它的动态上下文与受控工具，并在关闭时拦截工具调用。
 */
export interface SessionContextBinding {
  readonly sessionId: string
  readonly topicId: string
  readonly presetId: string
}

export interface SessionContextContributor<Tool = unknown> {
  /** 唯一稳定 ID，例如 `werden-knowledge`。 */
  readonly id: string
  /** 系统提示词 context 的排序，越小越靠前。 */
  readonly order: number
  /** 关闭态下工具守卫返回给模型的可读名称。 */
  readonly label: string
  /** 当前会话是否启用。每轮与每次工具调用都会重新求值。 */
  isEnabled(binding: SessionContextBinding): boolean
  /** 每轮动态求值的上下文文本。返回空串表示零注入。 */
  render(binding: SessionContextBinding): string
  /** 为该会话构造的受控工具。 */
  tools(binding: SessionContextBinding): readonly Tool[]
}


/** 会话覆盖位优先，`null` 时跟随全局默认；全局默认缺省为开启。 */
export function resolveSessionDomainKnowledge(override: boolean | null | undefined, defaultInChat: boolean | undefined): boolean {
  return typeof override === 'boolean' ? override : defaultInChat !== false
}

const MAX_SELECTION_FIELD = 256

/** 校验模型选择的形状；`null` 表示跟随宿主。返回规范化后的值，非法输入返回 `undefined`。 */
export function normalizeKnowledgeModelSelection(value: unknown): KnowledgeModelSelection | null | undefined {
  if (value === null) return null
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const record = value as Record<string, unknown>
  if (Object.keys(record).some(key => key !== 'provider' && key !== 'model' && key !== 'reasoningEffort')) return undefined
  const text = (raw: unknown) => typeof raw === 'string' && raw.trim().length > 0 && raw.length <= MAX_SELECTION_FIELD ? raw.trim() : undefined
  const provider = text(record.provider)
  const model = text(record.model)
  if (!provider || !model) return undefined
  if (record.reasoningEffort === undefined || record.reasoningEffort === null || record.reasoningEffort === '') return { provider, model }
  const reasoningEffort = text(record.reasoningEffort)
  return reasoningEffort ? { provider, model, reasoningEffort } : undefined
}

/** 一条洞察在写入前需要满足的字段。`counterEvidenceStatus` 由反例检索阶段补齐。 */
export type DomainInsightDraft = Omit<DomainInsightDoc, 'history' | 'spawnedIdeaIds' | 'spawnedVetoIds' | 'counterEvidenceStatus'> & {
  readonly counterEvidenceStatus?: CounterEvidenceStatus
}

export const INSIGHT_TEXT_LIMIT = 600

function filled(value: string | undefined): boolean {
  return typeof value === 'string' && value.trim().length > 0
}

/**
 * 洞察的代码级准入：各类型必须携带能被证伪或复用的字段，
 * 不能只有一句泛泛的结论。返回全部缺陷，空数组表示通过。
 */
export function insightDraftDefects(kind: DomainInsightKind, draft: DomainInsightDraft, options: { requireCounterEvidence?: boolean } = {}): string[] {
  const defects: string[] = []
  if (!DOMAIN_INSIGHT_KINDS.includes(kind)) defects.push(`未知洞察类型 ${String(kind)}`)
  if (!filled(draft.statement)) defects.push('statement 不能为空')
  if (!filled(draft.scope)) defects.push('scope 不能为空')
  const textFields = ['statement', 'priorBelief', 'worksWhen', 'cost', 'expectation', 'discrepancy', 'attribution', 'rulesOut', 'revivalCondition', 'scope'] as const
  for (const key of textFields) {
    const value = draft[key]
    if (value !== undefined && (typeof value !== 'string' || value.length > INSIGHT_TEXT_LIMIT)) defects.push(`${key} 必须是不超过 ${INSIGHT_TEXT_LIMIT} 字的文本`)
  }
  if (kind === 'method' && !(filled(draft.worksWhen) && filled(draft.cost))) defects.push('method 必须写明 worksWhen 与 cost')
  if ((kind === 'taste' || kind === 'tension') && !(filled(draft.priorBelief) && filled(draft.rulesOut))) defects.push(`${kind} 必须写明 priorBelief 与 rulesOut`)
  if (kind === 'dead_end' && !filled(draft.revivalCondition)) defects.push('dead_end 必须写明 revivalCondition')
  if (kind === 'anomaly' && !(filled(draft.expectation) && filled(draft.discrepancy))) defects.push('anomaly 必须写明 expectation 与 discrepancy')
  const hooks = draft.searchHooks
  const stringList = (list: unknown) => Array.isArray(list) && list.length <= 8 && list.every(item => typeof item === 'string' && item.length <= 200)
  if (!hooks || !stringList(hooks.keywords) || !stringList(hooks.subClaims) || !stringList(hooks.negations)) defects.push('searchHooks 需要 keywords / subClaims / negations 三个不超过 8 条的文本列表')
  if (!Array.isArray(draft.implies) || !draft.implies.every(item => typeof item === 'string')) defects.push('implies 必须是文本列表')
  const status = draft.counterEvidenceStatus
  if (status !== undefined) {
    if (!['found', 'none-in-scope', 'not-searched'].includes(status.state) || !filled(status.scope)) defects.push('counterEvidenceStatus 需要明确状态与检索范围')
  } else if (options.requireCounterEvidence !== false) {
    defects.push('counterEvidenceStatus 不能为空：须写明找到的反例，或已检索的范围')
  }
  return defects
}

const CJK_RE = /[⺀-鿿豈-﫿＀-￯]/g

/** 粗略 token 估算：中日韩字符按 1 token，其余按 4 字符 1 token。仅用于上下文预算截断。 */
export function estimateTokens(text: string): number {
  const cjk = text.match(CJK_RE)?.length ?? 0
  return cjk + Math.ceil((text.length - cjk) / 4)
}

/** 保留对 cordis 的真实类型引用，确保产物 `.d.ts` 里下面的声明是增补而不是新的环境模块。 */
export type KnowledgeContext = Context

declare module '@deepseek-ai/cordis' {
  interface Context {
    werdenKnowledgeIngest?: DomainKnowledgeIngestProvider | undefined
    werdenKnowledge?: DomainKnowledgeService | undefined
  }
}
