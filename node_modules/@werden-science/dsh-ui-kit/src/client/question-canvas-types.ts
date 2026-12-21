/**
 * Client-side types and pure derivations for the Scientific Question Evolution &
 * Spatial Question DAG Canvas inside `@werden-science/dsh-ui-kit`.
 * Mirrors `@werden-science/dsh-contracts/src/question-canvas.ts` so the client
 * bundle stays completely self-contained.
 */

export type QuestionFocusTier = 'active' | 'horizon' | 'spark' | 'shelved'

export type QuestionRelationKind =
  | 'generalizes'
  | 'decomposes'
  | 'blocks'
  | 'competes'
  | 'trades_off'
  | 'sparks'

export type CanvasObjectKind =
  | 'survey'
  | 'idea'
  | 'dataset'
  | 'experiment'
  | 'figure'
  | 'table'
  | 'proof'
  | 'manuscript'
  | 'deck'
  | 'patent'

export type CanvasObjectSubtype =
  | 'code'
  | 'compute'
  | 'simulation'
  | 'wetlab'
  | 'theorem'
  | 'protocol'

export type ObjectQuestionRelation =
  | 'motivates'
  | 'informs'
  | 'validates'
  | 'refutes'
  | 'synthesizes'
  | 'delivers'

export type ObjectStance = 'supports' | 'challenges' | 'mixed' | 'neutral'
export type ObjectRawStatus = 'running' | 'completed' | 'failed' | 'needs-review'
export type ObjectValidityState = 'fresh' | 'unversioned' | 'needs_retest' | 'historical' | 'failed' | 'orphan'
export type EdgeValidityState = 'fresh' | 'unversioned' | 'needs_retest' | 'historical' | 'failed'
export type ObjectMicroState = 'ok' | 'unversioned' | 'running' | 'warn' | 'error'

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
  readonly placement?: import('@werden-science/dsh-contracts').TopicObjectPlacement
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

export interface QuestionRelationVisualMeta {
  readonly kind: QuestionRelationKind
  readonly labelZh: string
  readonly shortZh: string
  readonly symbol: string
  readonly meaningZh: string
  readonly legendGroup: 'generalizes' | 'decomposes' | 'blocks' | 'tension' | 'sparks'
  readonly strokeVar: string
  readonly dashArray?: string
  readonly strokeWidth: number
  readonly bidirectional: boolean
}

export const QUESTION_RELATION_VISUALS: Readonly<Record<QuestionRelationKind, QuestionRelationVisualMeta>> = Object.freeze({
  generalizes: {
    kind: 'generalizes',
    labelZh: '向上拔高',
    shortZh: '拔高',
    symbol: '↑',
    meaningZh: '归属到上层大视野/北极星科学问题，锚定研究价值',
    legendGroup: 'generalizes',
    strokeVar: 'var(--qc-edge-horizon)',
    dashArray: '7 5',
    strokeWidth: 2,
    bidirectional: false,
  },
  decomposes: {
    kind: 'decomposes',
    labelZh: '向下细分',
    shortZh: '细分',
    symbol: '↳',
    meaningZh: '将父问题拆解为可独立设计验证的子问题',
    legendGroup: 'decomposes',
    strokeVar: 'var(--qc-edge-decompose)',
    strokeWidth: 2,
    bidirectional: false,
  },
  blocks: {
    kind: 'blocks',
    labelZh: '前置阻塞',
    shortZh: '阻塞',
    symbol: '⊘',
    meaningZh: '硬依赖门槛：必须先解决前置问题，下游问题才能推进',
    legendGroup: 'blocks',
    strokeVar: 'var(--qc-edge-blocker)',
    strokeWidth: 2.6,
    bidirectional: false,
  },
  trades_off: {
    kind: 'trades_off',
    labelZh: '指标权衡',
    shortZh: '权衡',
    symbol: '⇄',
    meaningZh: '此消彼长的耦合目标，需联合寻找帕累托前沿',
    legendGroup: 'tension',
    strokeVar: 'var(--qc-edge-tradeoff)',
    dashArray: '9 4 2 4',
    strokeWidth: 2.1,
    bidirectional: true,
  },
  competes: {
    kind: 'competes',
    labelZh: '竞争路线',
    shortZh: '竞争',
    symbol: '⇅',
    meaningZh: '互斥的备选技术路线或假设，消融后可剪枝搁置其一',
    legendGroup: 'tension',
    strokeVar: 'var(--qc-edge-compete)',
    dashArray: '6 4 2 4',
    strokeWidth: 2.1,
    bidirectional: true,
  },
  sparks: {
    kind: 'sparks',
    labelZh: '衍生灵感',
    shortZh: '灵感',
    symbol: '✦',
    meaningZh: '途中触发的新分支联想，默认暂存为轻胶囊，一键可升格主线',
    legendGroup: 'sparks',
    strokeVar: 'var(--qc-edge-spark)',
    dashArray: '10 6',
    strokeWidth: 1.9,
    bidirectional: false,
  },
})

export const CANVAS_OBJECT_LABELS: Readonly<
  Record<CanvasObjectKind, { readonly labelZh: string; readonly shortZh: string; readonly roleGroup: 'upstream' | 'validation' | 'deliverable'; readonly colorVar: string }>
> = Object.freeze({
  survey: { labelZh: '文献调研', shortZh: '调研', roleGroup: 'upstream', colorVar: 'var(--qc-obj-survey)' },
  idea: { labelZh: '科研构想', shortZh: '构想', roleGroup: 'upstream', colorVar: 'var(--qc-obj-idea)' },
  dataset: { labelZh: '数据/基准', shortZh: '数据', roleGroup: 'upstream', colorVar: 'var(--qc-obj-dataset)' },
  experiment: { labelZh: '实验验证', shortZh: '实验', roleGroup: 'validation', colorVar: 'var(--qc-obj-experiment)' },
  figure: { labelZh: '图表/机理图', shortZh: '图表', roleGroup: 'validation', colorVar: 'var(--qc-obj-figure)' },
  table: { labelZh: '结果表格', shortZh: '表格', roleGroup: 'validation', colorVar: 'var(--qc-obj-table, var(--qc-obj-experiment))' },
  proof: { labelZh: '推导/证明', shortZh: '推导', roleGroup: 'validation', colorVar: 'var(--qc-obj-proof)' },
  manuscript: { labelZh: '论文稿件', shortZh: '论文', roleGroup: 'deliverable', colorVar: 'var(--qc-obj-manuscript)' },
  deck: { labelZh: '组会 PPT', shortZh: 'PPT', roleGroup: 'deliverable', colorVar: 'var(--qc-obj-deck)' },
  patent: { labelZh: '专利交底', shortZh: '专利', roleGroup: 'deliverable', colorVar: 'var(--qc-obj-patent)' },
})

export const FOCUS_TIER_META: Readonly<
  Record<QuestionFocusTier, { readonly labelZh: string; readonly shortZh: string; readonly hintZh: string }>
> = Object.freeze({
  active: { labelZh: '攻坚主线', shortZh: '主攻', hintZh: '当前聚焦攻克的科学问题，完全展开时呈现关联对象' },
  horizon: { labelZh: '北极星视野', shortZh: '大视野', hintZh: '上层宏大科学问题，始终以轻顶棚提示课题定位' },
  spark: { labelZh: '灵感种子', shortZh: '灵感', hintZh: '衍生支线轻胶囊，不抢主视线，一键可升格为主线' },
  shelved: { labelZh: '搁置路线', shortZh: '已剪枝', hintZh: '消融淘汰或暂缓路线，保留全部历史证据便于回复审稿' },
})

export const OBJECT_RELATION_LABELS: Readonly<Record<ObjectQuestionRelation, string>> = Object.freeze({
  motivates: '动机来源',
  informs: '理论参考',
  validates: '实验验证',
  refutes: '反证推翻',
  synthesizes: '综合提炼',
  delivers: '最终交付',
})

const RETEST_RELATIONS: ReadonlySet<ObjectQuestionRelation> = new Set(['validates', 'refutes', 'delivers'])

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

export function deriveEdgeValidity(
  link: ObjectQuestionLink,
  question: ScientificQuestionNode | undefined,
  object: CanvasObjectProjection,
): EdgeValidityState {
  if (object.status === 'failed') return 'failed'
  if (!question) return 'historical'
  if (link.questionVersion === question.currentVersion) return object.currentVersion > 0 ? 'fresh' : 'unversioned'
  if (link.resolvedAtVersion !== undefined && link.resolvedAtVersion >= question.currentVersion) {
    return 'historical'
  }
  if (link.questionVersion < question.currentVersion && RETEST_RELATIONS.has(link.relation)) {
    return 'needs_retest'
  }
  return 'historical'
}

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
    if (state === 'failed' || state === 'unversioned') return state
    if (state === 'needs_retest') hasNeedsRetest = true
    if (state === 'fresh') hasFresh = true
  }
  if (hasNeedsRetest) return 'needs_retest'
  if (hasFresh) return 'fresh'
  return 'historical'
}

export function deriveObjectMicroState(
  object: CanvasObjectProjection,
  validity: ObjectValidityState,
): ObjectMicroState {
  if (object.status === 'failed' || validity === 'failed') return 'error'
  if (object.status === 'running') return 'running'
  if (object.status === 'needs-review' || validity === 'needs_retest' || validity === 'orphan') {
    return 'warn'
  }
  if (!(object.currentVersion > 0)) return 'unversioned'
  return 'ok'
}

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

  const seenCurrent = new Set<string>()
  const seenRetest = new Set<string>()
  const seenHistorical = new Set<string>()

  for (const link of qLinks) {
    const obj = objectById.get(link.objectId)
    if (!obj) continue
    const validity = deriveEdgeValidity(link, question, obj)
    if (link.questionVersion === question.currentVersion) {
      if (!seenCurrent.has(obj.id)) {
        seenCurrent.add(obj.id)
        currentTotal += 1
        byKind[obj.kind] = (byKind[obj.kind] ?? 0) + 1
        if (obj.status === 'running') currentRunning += 1
        else if (obj.status === 'failed') currentFailed += 1
        else if (obj.status === 'completed' && validity === 'fresh') currentFresh += 1
      }
    } else if (validity === 'needs_retest') {
      if (!seenRetest.has(obj.id)) {
        seenRetest.add(obj.id)
        needsRetestCount += 1
      }
    } else if (!seenHistorical.has(obj.id)) {
      seenHistorical.add(obj.id)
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
