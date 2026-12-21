/** Stage deliverables that can appear on a canvas. Library assets have separate contracts. */
export const WERDEN_OBJECT_KINDS = Object.freeze([
  'survey', 'idea', 'experiment', 'dataset', 'figure', 'table', 'proof', 'manuscript', 'patent', 'deck',
] as const)
export type ObjectKind = (typeof WERDEN_OBJECT_KINDS)[number]

/** Single source of truth for Chinese labels of every ObjectKind (N01). */
export interface ObjectKindMeta {
  readonly shortLabel: string
  readonly fullLabel: string
}

export const OBJECT_KIND_META: Readonly<Record<ObjectKind, ObjectKindMeta>> = Object.freeze({
  survey: { shortLabel: '调研', fullLabel: '文献调研' },
  idea: { shortLabel: '构想', fullLabel: '科研构想' },
  experiment: { shortLabel: '实验', fullLabel: '实验' },
  dataset: { shortLabel: '数据集', fullLabel: '数据集' },
  figure: { shortLabel: '图表', fullLabel: '科研图表' },
  table: { shortLabel: '表格', fullLabel: '表格数据' },
  proof: { shortLabel: '证明', fullLabel: '数学证明' },
  manuscript: { shortLabel: '手稿', fullLabel: '论文手稿' },
  patent: { shortLabel: '专利', fullLabel: '专利' },
  deck: { shortLabel: '演示', fullLabel: '演示文稿' },
})

/** An object's independently positioned placement on one topic canvas. */
export interface TopicObjectPlacement {
  readonly topicId: string
  readonly objectId: string
  readonly role: 'primary' | 'shared'
  readonly x: number
  readonly y: number
  readonly revision: number
}

/** Read-only projection of an external edge endpoint with no placement on this canvas. */
export interface GhostObjectNode {
  readonly objectId: string
  readonly kind: ObjectKind
  readonly title: string
  readonly originTopicId: string
  readonly originTopicTitle: string
}

/** Why an object's dependency baseline no longer matches an upstream object. */
export type ObjectStaleReasonCode = 'untracked' | 'version_changed' | 'content_changed' | 'upstream_stale'

/**
 * One stale dependency path found by the bounded object-store walk.
 * `edgeId` is the first edge from the inspected object, so a topic-scoped caller
 * can keep or hide the whole path without exposing its endpoints.
 */
export interface ObjectStaleReason {
  readonly upstreamObjectId: string
  readonly edgeId: string
  readonly reason: ObjectStaleReasonCode
  /** Number of dependency edges from the inspected object; 1 is direct. */
  readonly depth: number
  /** Object ids from the inspected object through each hop to `upstreamObjectId`. */
  readonly path: readonly string[]
}

/** Bounds and visibility for upstream-stale traversal. */
export interface UpstreamStaleOptions {
  /** Only follow active, same-topic edges whose source is placed on this topic. */
  readonly topicId?: string
  /** Maximum dependency edges to follow; the store caps this at three. */
  readonly maxDepth?: number
}

/** Conversation turn which produced a draft change or immutable version. */
export interface ObjectProvenance {
  readonly topicId: string
  readonly sessionId: string
  readonly turnSeq: number
  readonly agentId: string
  readonly createdAt: number
}
