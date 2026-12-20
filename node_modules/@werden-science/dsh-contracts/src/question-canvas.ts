import { WERDEN_OBJECT_KINDS, type ObjectKind, type TopicObjectPlacement } from './objects.ts'

/**
 * Runtime-safe contracts and pure derivation rules for the Werden Science
 * Scientific Question Evolution & Spatial DAG Canvas.
 *
 * Orthogonal two-axis model:
 * - Time axis (intra-question): `versions` (`v1 -> v2 -> v3`), where every
 *   revision (`v >= 2`) must cite at least one triggering object (`triggeredBy`).
 * - Space axis (inter-question): lightweight Question DAG (`questionEdges`) with
 *   visually unmistakable relation semantics and a 3-tier focus guardrail
 *   (`active`, `horizon`/`spark`, `shelved`) so the canvas never degrades into a
 *   tangled hairball.
 *
 * A canvas node is a projection of an Object: the canvas keeps no copy of the
 * object's title, summary or detail. Everything shown on a node comes from
 * `object.json#body` and the object's own facts.
 */

export const QUESTION_FOCUS_TIERS = Object.freeze([
  'active',
  'horizon',
  'spark',
  'shelved',
] as const)
export type QuestionFocusTier = (typeof QUESTION_FOCUS_TIERS)[number]

export const QUESTION_RELATION_KINDS = Object.freeze([
  'generalizes',
  'decomposes',
  'blocks',
  'competes',
  'trades_off',
  'sparks',
] as const)
export type QuestionRelationKind = (typeof QUESTION_RELATION_KINDS)[number]

/** Canvas nodes are Objects; the kind list has a single source of truth. */
export const CANVAS_OBJECT_KINDS = WERDEN_OBJECT_KINDS
export type CanvasObjectKind = ObjectKind

export const CANVAS_OBJECT_SUBTYPES = Object.freeze([
  'code',
  'compute',
  'simulation',
  'wetlab',
  'theorem',
  'protocol',
] as const)
export type CanvasObjectSubtype = (typeof CANVAS_OBJECT_SUBTYPES)[number]

export const OBJECT_QUESTION_RELATIONS = Object.freeze([
  'motivates',
  'informs',
  'validates',
  'refutes',
  'synthesizes',
  'delivers',
] as const)
export type ObjectQuestionRelation = (typeof OBJECT_QUESTION_RELATIONS)[number]

export const OBJECT_STANCES = Object.freeze([
  'supports',
  'challenges',
  'mixed',
  'neutral',
] as const)
export type ObjectStance = (typeof OBJECT_STANCES)[number]

export const OBJECT_RAW_STATUSES = Object.freeze([
  'running',
  'completed',
  'failed',
  'needs-review',
] as const)
export type ObjectRawStatus = (typeof OBJECT_RAW_STATUSES)[number]

export type ObjectValidityState = 'fresh' | 'needs_retest' | 'historical' | 'failed' | 'orphan'
export type EdgeValidityState = 'fresh' | 'needs_retest' | 'historical' | 'failed'
export type ObjectMicroState = 'ok' | 'running' | 'warn' | 'error'

export type QuestionRelationStrokePattern =
  | 'upward-dashed'
  | 'solid-tree'
  | 'bold-blocker'
  | 'dash-dot-bidirectional'
  | 'long-dash-spark'

export type QuestionRelationMarkerKind =
  | 'chevron-up'
  | 'arrow-solid'
  | 'tbar-blocker'
  | 'double-arrow'
  | 'spark-star'

export interface QuestionRelationMeta {
  readonly kind: QuestionRelationKind
  readonly labelZh: string
  readonly badgeZh: string
  readonly symbol: string
  readonly strokePattern: QuestionRelationStrokePattern
  readonly markerKind: QuestionRelationMarkerKind
  readonly bidirectional: boolean
  readonly meaningZh: string
  readonly toneToken: 'horizon' | 'decompose' | 'blocker' | 'compete' | 'tradeoff' | 'spark'
}

export const QUESTION_RELATION_META: Readonly<Record<QuestionRelationKind, QuestionRelationMeta>> = Object.freeze({
  generalizes: {
    kind: 'generalizes',
    labelZh: '向上拔高',
    badgeZh: '↑ 向上拔高',
    symbol: '↑',
    strokePattern: 'upward-dashed',
    markerKind: 'chevron-up',
    bidirectional: false,
    meaningZh: '抽象归属到上层大视野/北极星科学问题，明确当前工作在领域中的定位',
    toneToken: 'horizon',
  },
  decomposes: {
    kind: 'decomposes',
    labelZh: '向下细分',
    badgeZh: '↳ 向下细分',
    symbol: '↳',
    strokePattern: 'solid-tree',
    markerKind: 'arrow-solid',
    bidirectional: false,
    meaningZh: '将父问题拆解为可独立设计实验、证明或验证的子问题',
    toneToken: 'decompose',
  },
  blocks: {
    kind: 'blocks',
    labelZh: '前置阻塞',
    badgeZh: '⊘ 前置阻塞',
    symbol: '┤',
    strokePattern: 'bold-blocker',
    markerKind: 'tbar-blocker',
    bidirectional: false,
    meaningZh: '硬依赖门槛：必须先解决前置问题，被阻塞的下游问题才能继续推进',
    toneToken: 'blocker',
  },
  competes: {
    kind: 'competes',
    labelZh: '竞争路线',
    badgeZh: '⇅ 竞争路线',
    symbol: '⇅',
    strokePattern: 'dash-dot-bidirectional',
    markerKind: 'double-arrow',
    bidirectional: true,
    meaningZh: '互斥的备选假设或实验路线，通常通过消融对比后保留一条、剪枝搁置另一条',
    toneToken: 'compete',
  },
  trades_off: {
    kind: 'trades_off',
    labelZh: '指标权衡',
    badgeZh: '⇄ 指标权衡',
    symbol: '⇄',
    strokePattern: 'dash-dot-bidirectional',
    markerKind: 'double-arrow',
    bidirectional: true,
    meaningZh: '此消彼长的耦合目标（如精度 vs 显存、升阻比 vs 热流），需联合寻优帕累托前沿',
    toneToken: 'tradeoff',
  },
  sparks: {
    kind: 'sparks',
    labelZh: '衍生灵感',
    badgeZh: '✦ 衍生灵感',
    symbol: '✦',
    strokePattern: 'long-dash-spark',
    markerKind: 'spark-star',
    bidirectional: false,
    meaningZh: '研究中途触发的新联想或未来方向，默认暂存为轻胶囊，一键可升格为攻坚主线',
    toneToken: 'spark',
  },
})

export interface CanvasObjectMeta {
  readonly kind: CanvasObjectKind
  readonly labelZh: string
  readonly shortTagZh: string
  readonly roleGroup: 'upstream' | 'validation' | 'deliverable'
}

export const CANVAS_OBJECT_META: Readonly<Record<CanvasObjectKind, CanvasObjectMeta>> = Object.freeze({
  survey: { kind: 'survey', labelZh: '文献调研', shortTagZh: '调研', roleGroup: 'upstream' },
  idea: { kind: 'idea', labelZh: '科研构想', shortTagZh: '构想', roleGroup: 'upstream' },
  dataset: { kind: 'dataset', labelZh: '数据/基准', shortTagZh: '数据', roleGroup: 'upstream' },
  experiment: { kind: 'experiment', labelZh: '实验验证', shortTagZh: '实验', roleGroup: 'validation' },
  figure: { kind: 'figure', labelZh: '图表/机理图', shortTagZh: '图表', roleGroup: 'validation' },
  table: { kind: 'table', labelZh: '结果表格', shortTagZh: '表格', roleGroup: 'validation' },
  proof: { kind: 'proof', labelZh: '推导/证明', shortTagZh: '推导', roleGroup: 'validation' },
  manuscript: { kind: 'manuscript', labelZh: '论文稿件', shortTagZh: '论文', roleGroup: 'deliverable' },
  deck: { kind: 'deck', labelZh: '组会/答辩 PPT', shortTagZh: 'PPT', roleGroup: 'deliverable' },
  patent: { kind: 'patent', labelZh: '专利交底', shortTagZh: '专利', roleGroup: 'deliverable' },
})

export interface QuestionTriggerRef {
  readonly objectId: string
  readonly objectTitle: string
  readonly objectKind: CanvasObjectKind
  readonly summary?: string | undefined
}

export interface QuestionVersionRecord {
  readonly version: number
  readonly status: 'active' | 'superseded'
  readonly what: string
  readonly why: string
  readonly how: string
  readonly progress: string
  /** Root card metadata is not a substitution for why/how or an evidence Object. */
  readonly researchGoal?: string
  readonly researchSubject?: string
  readonly triggeredBy: readonly QuestionTriggerRef[]
  readonly createdAt: number
}

export interface ScientificQuestionNode {
  readonly id: string
  readonly topicId: string
  readonly code: string
  readonly title: string
  readonly focusTier: QuestionFocusTier
  readonly currentVersion: number
  readonly versions: readonly QuestionVersionRecord[]
  readonly position?: { readonly x: number; readonly y: number } | undefined
  readonly shelvedReason?: string | undefined
  readonly revision?: number | undefined
  readonly updatedAt: number
}

export interface QuestionTopologyEdge {
  readonly id: string
  readonly topicId: string
  readonly fromQuestionId: string
  readonly toQuestionId: string
  readonly relation: QuestionRelationKind
  readonly label?: string | undefined
  readonly rationale?: string | undefined
  readonly createdAt: number
}

/**
 * One Object as the canvas projects it. Derived on read from the object graph and
 * `object.json`; never stored by the canvas.
 */
export interface CanvasObjectProjection {
  /** Same as `objectId`: links and triggers address the Object itself. */
  readonly id: string
  readonly objectId: string
  readonly topicId: string
  readonly kind: CanvasObjectKind
  readonly title: string
  readonly state: 'active' | 'archived'
  /** Derived from live activity and the object's own `body`. */
  readonly status: ObjectRawStatus
  readonly body: Readonly<Record<string, unknown>>
  readonly currentVersion: number
  readonly draftRevision: number
  /** Second line under the node title; see `canvasLine`. */
  readonly metricLine: string
  /** Only the requested topic’s placement. Absent on the global overview. */
  readonly placement?: TopicObjectPlacement
  readonly sharedTopicCount: number
  readonly address: string
  readonly updatedAt: number
}

export interface ObjectQuestionLink {
  readonly id: string
  readonly topicId: string
  readonly objectId: string
  readonly questionId: string
  readonly questionVersion: number
  readonly relation: ObjectQuestionRelation
  readonly stance?: ObjectStance | undefined
  readonly summary?: string | undefined
  readonly resolvedAtVersion?: number | undefined
  readonly createdAt: number
}

export type CanvasProposalLevel = 'L3' | 'L4' | 'L5'
export type CanvasProposalKind =
  | 'create_question'
  | 'revise_question'
  | 'link_questions'
  | 'attach_object'
  | 'shelve_question'
  | 'create_object'

export interface CanvasGhostProposal {
  readonly id: string
  readonly topicId: string
  readonly level: CanvasProposalLevel
  readonly kind: CanvasProposalKind
  readonly status: 'pending' | 'accepted' | 'rejected'
  readonly summary: string
  readonly rationale: string
  readonly targetQuestionId?: string | undefined
  readonly payload: Readonly<Record<string, unknown>>
  readonly createdAt: number
  readonly decidedAt?: number | undefined
}

export interface TopicRuleItem {
  readonly id: string
  readonly text: string
  readonly category: 'goal' | 'constraint' | 'protocol'
}

/**
 * How one finished turn touched the canvas, decided by rules from the turn's tool calls.
 * `0` did not touch it, `1` only referenced existing nodes, `3`–`5` staged proposals.
 * Every write to the canvas is a proposal, so there is no level that commits directly.
 */
export type CanvasIntentLevel = 0 | 1 | 3 | 4 | 5

export interface CanvasIntentAction {
  readonly kind: 'proposal' | 'focus'
  readonly id: string
  readonly tool: string
  readonly proposalKind?: string | undefined
  readonly level?: 3 | 4 | 5 | undefined
  readonly summary?: string | undefined
}

export interface CanvasIntent {
  readonly level: CanvasIntentLevel
  readonly mode: 'none' | 'focus' | 'ghost'
  readonly actions: readonly CanvasIntentAction[]
  readonly rationale: string
}

/** The canvas's own records. Objects are not among them. */
export interface QuestionCanvasGraph {
  readonly topicId?: string | undefined
  readonly rules: readonly TopicRuleItem[]
  readonly questions: readonly ScientificQuestionNode[]
  readonly questionEdges: readonly QuestionTopologyEdge[]
  readonly objectLinks: readonly ObjectQuestionLink[]
  readonly proposals: readonly CanvasGhostProposal[]
}

export interface QuestionCanvasSnapshot extends QuestionCanvasGraph {
  readonly objects: readonly CanvasObjectProjection[]
}

export interface QuestionHeadStats {
  readonly questionId: string
  readonly currentVersion: number
  readonly currentTotal: number
  readonly currentFresh: number
  readonly currentRunning: number
  readonly currentFailed: number
  readonly needsRetestCount: number
  readonly historicalCount: number
  readonly byKind: Readonly<Partial<Record<CanvasObjectKind, number>>>
}

export function isQuestionFocusTier(value: unknown): value is QuestionFocusTier {
  return typeof value === 'string' && (QUESTION_FOCUS_TIERS as readonly string[]).includes(value)
}

export function isQuestionRelationKind(value: unknown): value is QuestionRelationKind {
  return typeof value === 'string' && (QUESTION_RELATION_KINDS as readonly string[]).includes(value)
}

export function isCanvasObjectKind(value: unknown): value is CanvasObjectKind {
  return typeof value === 'string' && (CANVAS_OBJECT_KINDS as readonly string[]).includes(value)
}

export function isObjectQuestionRelation(value: unknown): value is ObjectQuestionRelation {
  return typeof value === 'string' && (OBJECT_QUESTION_RELATIONS as readonly string[]).includes(value)
}

/** Return the active head version record of a scientific question. */
export function getHeadQuestionVersion(question: ScientificQuestionNode): QuestionVersionRecord | undefined {
  return (
    question.versions.find(v => v.version === question.currentVersion) ??
    question.versions[question.versions.length - 1]
  )
}

const CANVAS_LINE_MAX = 24

function record(value: unknown): Readonly<Record<string, unknown>> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}
function count(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
}
function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}
function joinLine(parts: readonly (string | number | undefined)[]): string {
  const line = parts.filter((part): part is string | number => part !== undefined && part !== '').join(' · ')
  return [...line].slice(0, CANVAS_LINE_MAX).join('')
}

/**
 * Second line under a canvas node, derived only from `object.json#body`.
 * File-only kinds without a body return an empty string; the node then shows the title alone.
 */
export function canvasLine(kind: CanvasObjectKind, body: Readonly<Record<string, unknown>>): string {
  const b = record(body)
  switch (kind) {
    case 'survey': {
      const papers = count(b.paperCount), branches = count(b.branchCount), gaps = count(b.confirmedGapCount)
      return b.mode === 'fishing'
        ? joinLine(['钓鱼', papers === undefined ? undefined : `${papers} 篇`, gaps === undefined ? undefined : `${gaps} 空白`])
        : joinLine([papers === undefined ? undefined : `${papers} 篇`, branches === undefined ? undefined : `${branches} 流派`, gaps === undefined ? undefined : `${gaps} 空白`])
    }
    case 'idea': {
      const candidates = count(b.candidateCount), selected = count(b.selectedCount)
      // A selected hypothesis states in words whether an experiment may be dispatched, so the
      // constraint never depends on colour alone. Only a selected hypothesis has criteria to lock.
      const blocker = selected === undefined || selected === 0 ? undefined : text(b.criteriaBlocker)
      const gate =
        blocker === 'missing-criteria' || blocker === 'incomplete-criteria'
          ? '标准未定'
          : blocker === 'unconfirmed-criteria'
            ? '标准待确认'
            : undefined
      return joinLine([
        candidates === undefined ? undefined : `${candidates} 候选`,
        selected === undefined ? undefined : `${selected} 胜出`,
        gate,
      ])
    }
    case 'experiment': {
      const claims = record(b.claimSummary), total = count(claims.total), verified = count(claims.verified), level = count(claims.maxEvidenceLevel)
      return joinLine([level === undefined ? undefined : `Lv.${level}`, total === undefined ? undefined : `${verified ?? 0}/${total} 主张`])
    }
    case 'manuscript': {
      const audit = record(b.auditSummary), critical = count(audit.critical)
      return joinLine([text(b.primaryVenueName) ?? text(b.stage) ?? '未定刊', critical ? `${critical} 项待解` : undefined])
    }
    case 'figure':
      return joinLine([text(b.slotLabel) ?? '未定图位', text(b.preflightStatus)])
    case 'table': {
      const rowCount = count(b.rowCount), colCount = count(b.colCount)
      return joinLine([text(b.slotLabel), rowCount !== undefined && colCount !== undefined ? `${rowCount}×${colCount}` : undefined])
    }
    case 'dataset':
      return joinLine([text(b.primaryCountLabel), text(b.leakageCheckStatus) ? `防泄漏 ${text(b.leakageCheckStatus)}` : undefined])
    case 'proof': {
      const lemmas = count(b.lemmaCount)
      return joinLine([lemmas === undefined ? undefined : `${lemmas} 引理`, text(b.tool)])
    }
    default:
      return ''
  }
}

/** Whether the object's own body asks for a human look. Derived, never stored. */
export function deriveCanvasAttention(kind: CanvasObjectKind, body: Readonly<Record<string, unknown>>): 'none' | 'needs-review' {
  const b = record(body)
  switch (kind) {
    case 'manuscript': {
      const audit = record(b.auditSummary)
      return (count(audit.critical) ?? 0) > 0 || ((count(audit.major) ?? 0) > 0 && audit.readyToSubmit === false) ? 'needs-review' : 'none'
    }
    case 'experiment':
      return (count(record(b.claimSummary).staleOrBroken) ?? 0) > 0 ? 'needs-review' : 'none'
    case 'survey':
      return (count(b.unverifiedCiteCount) ?? 0) > 0 ? 'needs-review' : 'none'
    case 'figure':
      return b.upstreamStale === true ? 'needs-review' : 'none'
    case 'table':
      return b.upstreamStale === true ? 'needs-review' : 'none'
    case 'dataset':
      return b.leakageCheckStatus === 'fail' ? 'needs-review' : 'none'
    case 'proof':
      return b.status === 'needs-review' ? 'needs-review' : 'none'
    default:
      return 'none'
  }
}

const RETEST_SENSITIVE_RELATIONS: ReadonlySet<ObjectQuestionRelation> = new Set([
  'validates',
  'refutes',
  'delivers',
])

/**
 * Derive validity of one object-to-question link against the question's current head version.
 * Historical validation/deliverable links on an older version become `needs_retest` unless
 * explicitly resolved at the current version — preventing false green lights after a revision.
 */
export function deriveEdgeValidity(
  link: ObjectQuestionLink,
  question: ScientificQuestionNode | undefined,
  object: CanvasObjectProjection,
): EdgeValidityState {
  if (object.status === 'failed') return 'failed'
  if (!question) return 'historical'
  if (link.questionVersion === question.currentVersion) return 'fresh'
  if (link.resolvedAtVersion !== undefined && link.resolvedAtVersion >= question.currentVersion) {
    return 'historical'
  }
  if (link.questionVersion < question.currentVersion && RETEST_SENSITIVE_RELATIONS.has(link.relation)) {
    return 'needs_retest'
  }
  return 'historical'
}

/**
 * Derive aggregate validity for an object across all its question links.
 * Strict rule: if ANY link requires retest, the object never presents a false green light.
 */
export function deriveObjectValidity(
  object: CanvasObjectProjection,
  links: readonly ObjectQuestionLink[],
  questionById: ReadonlyMap<string, ScientificQuestionNode>,
): ObjectValidityState {
  const mine = links.filter(l => l.objectId === object.id)
  if (mine.length === 0) return 'orphan'
  if (object.status === 'failed') return 'failed'

  let hasFresh = false
  let hasNeedsRetest = false
  for (const link of mine) {
    const state = deriveEdgeValidity(link, questionById.get(link.questionId), object)
    if (state === 'failed') return 'failed'
    if (state === 'needs_retest') hasNeedsRetest = true
    if (state === 'fresh') hasFresh = true
  }
  if (hasNeedsRetest) return 'needs_retest'
  if (hasFresh) return 'fresh'
  return 'historical'
}

/** Map raw execution status + derived validity into the 4-state micro-badge. */
export function deriveObjectMicroState(
  object: CanvasObjectProjection,
  validity: ObjectValidityState,
): ObjectMicroState {
  if (object.status === 'failed' || validity === 'failed') return 'error'
  if (object.status === 'running') return 'running'
  if (object.status === 'needs-review' || validity === 'needs_retest' || validity === 'orphan') {
    return 'warn'
  }
  return 'ok'
}

/**
 * Compute head-version-only progress statistics for a question node.
 * Old-version objects are tallied separately under `needsRetestCount` / `historicalCount`
 * so a newly revised question (e.g. v2) never displays stale green checkmarks from v1.
 */
export function computeQuestionHeadStats(
  question: ScientificQuestionNode,
  objects: readonly CanvasObjectProjection[],
  links: readonly ObjectQuestionLink[],
): QuestionHeadStats {
  const objectById = new Map(objects.map(o => [o.id, o]))
  const qLinks = links.filter(l => l.questionId === question.id)

  let currentTotal = 0
  let currentFresh = 0
  let currentRunning = 0
  let currentFailed = 0
  let needsRetestCount = 0
  let historicalCount = 0
  const byKind: Partial<Record<CanvasObjectKind, number>> = {}

  const seenCurrentObjects = new Set<string>()
  const seenRetestObjects = new Set<string>()
  const seenHistoricalObjects = new Set<string>()

  for (const link of qLinks) {
    const obj = objectById.get(link.objectId)
    if (!obj) continue
    const validity = deriveEdgeValidity(link, question, obj)
    if (link.questionVersion === question.currentVersion) {
      if (!seenCurrentObjects.has(obj.id)) {
        seenCurrentObjects.add(obj.id)
        currentTotal += 1
        byKind[obj.kind] = (byKind[obj.kind] ?? 0) + 1
        if (obj.status === 'running') currentRunning += 1
        else if (obj.status === 'failed') currentFailed += 1
        else if (obj.status === 'completed') currentFresh += 1
      }
    } else if (validity === 'needs_retest') {
      if (!seenRetestObjects.has(obj.id)) {
        seenRetestObjects.add(obj.id)
        needsRetestCount += 1
      }
    } else if (!seenHistoricalObjects.has(obj.id)) {
      seenHistoricalObjects.add(obj.id)
      historicalCount += 1
    }
  }

  return {
    questionId: question.id,
    currentVersion: question.currentVersion,
    currentTotal,
    currentFresh,
    currentRunning,
    currentFailed,
    needsRetestCount,
    historicalCount,
    byKind,
  }
}
