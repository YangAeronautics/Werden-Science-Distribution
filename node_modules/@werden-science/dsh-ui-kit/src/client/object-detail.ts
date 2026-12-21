import {
  OBJECT_KIND_META,
  type ObjectDetail, type ObjectDetailAction, type ObjectDetailKind, type ObjectDetailStage,
} from '@werden-science/dsh-contracts'
import {
  RESEARCH_OBJECT_KINDS, type ResearchDetailTab, type ResearchGraphNode, type ResearchNodeKind,
} from './registry/blocks/agent-ui/research-workbench/research-types.ts'
import type { CanvasObjectProjection } from './question-canvas-types.ts'

export type ResearchDetailObjectKind = ResearchNodeKind | 'table'

export type SurfaceGraphNode = Omit<ResearchGraphNode, 'kind'> & {
  readonly kind: ResearchDetailObjectKind | 'topic'
  readonly subtype?: string
  readonly metaLabel?: string
}

const DETAIL_OBJECT_KINDS: readonly ResearchDetailObjectKind[] = [...RESEARCH_OBJECT_KINDS, 'table']

// A distinct tab kind is intentional: the built-in survey/idea/material readers
// consume those legacy kinds before the host's renderDetailBody callback runs.
export const OBJECT_DETAIL_TAB = 'object-detail'
export const OBJECT_LABELS: Record<ObjectDetailKind, string> = {
  survey: OBJECT_KIND_META.survey.fullLabel,
  idea: OBJECT_KIND_META.idea.fullLabel,
  experiment: OBJECT_KIND_META.experiment.fullLabel,
  dataset: OBJECT_KIND_META.dataset.fullLabel,
  figure: OBJECT_KIND_META.figure.fullLabel,
  table: OBJECT_KIND_META.table.fullLabel,
  manuscript: OBJECT_KIND_META.manuscript.fullLabel,
  patent: OBJECT_KIND_META.patent.fullLabel,
  deck: OBJECT_KIND_META.deck.fullLabel,
}

export function objectAddress(address: string) {
  const [scheme, path] = address.split('/', 2)
  const kind = DETAIL_OBJECT_KINDS.find(item => `werden:${item}` === scheme?.toLowerCase())
  if (!kind) return undefined
  if (!path || !/^[a-zA-Z0-9_-]+$/.test(path) || `${scheme}/${path}` !== address) throw new Error('科研对象地址无效')
  return { address: `werden:${kind}/${path}`, kind, objectId: path }
}

export function projectedNode(obj: CanvasObjectProjection, topicId: string | undefined, nodes: readonly SurfaceGraphNode[]) {
  if (!topicId || obj.topicId !== topicId || obj.state !== 'active' || obj.id !== obj.objectId ||
      obj.address !== `werden:${obj.kind}/${obj.objectId}`) return undefined
  return nodes.find(node => !node.ghost && node.topicId === topicId && node.id === obj.objectId && node.kind === obj.kind)
}

export function objectTab(
  address: string, topicId: string | undefined, nodes: readonly SurfaceGraphNode[], version?: number,
): ResearchDetailTab | undefined {
  const target = objectAddress(address)
  if (!target) return undefined
  if (version !== undefined && (!Number.isSafeInteger(version) || version <= 0)) throw new Error('对象版本号无效')
  const { kind, objectId } = target
  const node = nodes.find(row => row.topicId === topicId && row.kind === kind && row.id === objectId)
  // A conversation link to a ghost must not borrow the real placement from
  // another topic. Match Agent-UI's native ghost identity and preview branch.
  if (node?.ghost) return {
    id: `ghost:${node.topicId}:${node.id}`, kind: kind === 'survey' ? 'survey' : 'idea',
    address: target.address, title: node.title, ghost: node.ghost, previewTopicId: node.topicId,
  }
  return {
    id: `object:${objectId}`, address: target.address, kind: OBJECT_DETAIL_TAB,
    title: node?.title ?? OBJECT_LABELS[kind], ...(topicId ? { previewTopicId: topicId } : {}),
    ...(version === undefined ? {} : { version }),
  }
}

export function objectDetailRoute(
  objectId: string, topicId: string, kind: ObjectDetailKind, version?: number, stage?: ObjectDetailStage,
) {
  const query = new URLSearchParams({ topicId, kind })
  if (version !== undefined) query.set('version', String(version))
  else if (stage !== undefined) query.set('stage', stage)
  return `objects/${encodeURIComponent(objectId)}/detail?${query}`
}

function validSurveyNonVersion(detail: ObjectDetail, requestedVersion?: number) {
  if (detail.source === 'empty') {
    return !detail.document && !detail.files.length && !detail.summary && !detail.anchors.length
  }
  // Scheme B: primary topic may inspect unaudited working draft (card.md / survey.json), never report.md.
  return detail.source === 'draft' &&
    requestedVersion === undefined &&
    detail.role === 'primary' &&
    detail.surveyAuditState === 'unaudited_working' &&
    !detail.files.some(file => file.name === 'report.md')
}

/** Never merge an older bridge response or an unscoped fallback into this read. */
export function checkSnapshot(detail: ObjectDetail, tab: ResearchDetailTab, topicId: string): ObjectDetail {
  const target = objectAddress(tab.address ?? '')
  if (!target || !detail || detail.objectId !== target.objectId || detail.address !== target.address ||
      detail.kind !== target.kind || detail.topicId !== topicId || tab.previewTopicId !== topicId || tab.ghost ||
      (detail.role !== 'primary' && detail.role !== 'shared') ||
      !Number.isSafeInteger(detail.draftRevision) || detail.draftRevision < 0 ||
      !Number.isSafeInteger(detail.currentVersion) || detail.currentVersion < 0 ||
      typeof detail.title !== 'string' || !Number.isSafeInteger(detail.sharedTopicCount) || detail.sharedTopicCount < 1 ||
      !Array.isArray(detail.versions) || !detail.versions.every(n => Number.isSafeInteger(n) && n > 0 && n <= detail.currentVersion) ||
      !Array.isArray(detail.files) || !Array.isArray(detail.anchors) ||
      !['draft', 'version', 'assets', 'empty'].includes(detail.source) ||
      (detail.source === 'version' ? !detail.versions.includes(detail.version) : detail.version !== 0) ||
      (tab.version === undefined && detail.source === 'version' && detail.version !== detail.currentVersion) ||
      (detail.kind === 'figure' && tab.version === undefined && detail.source === 'version') ||
      (tab.version !== undefined && (detail.version !== tab.version || detail.source !== 'version')) ||
      (detail.kind === 'survey' && detail.source !== 'version' && !validSurveyNonVersion(detail, tab.version))) {
    throw new Error('对象、课题或所选版本不匹配，未展示内容。')
  }
  return detail
}

export function availableAction(detail: ObjectDetail, version?: number): ObjectDetailAction | undefined {
  if (detail.role !== 'primary' || detail.kind === 'survey' || detail.kind === 'figure' ||
      (!detail.document && !detail.files.length)) return undefined
  const expectedRevision = detail.draftRevision
  if (version === undefined && detail.source === 'draft' && detail.capabilities?.freeze === true) {
    return { action: 'freeze', expectedRevision }
  }
  if (version !== undefined && detail.source === 'version' && detail.version === version && detail.capabilities?.rollback === true) {
    return { action: 'rollback', version, expectedRevision }
  }
  return undefined
}

export function confirmObjectChange(title: string, sharedTopicCount: number, revision: number, version?: number) {
  const change = version === undefined
    ? `把「${title}」的当前稿（修订 ${revision}）冻结为新的不可变版本？`
    : `用「${title}」v${version} 覆盖当前稿（修订 ${revision}）并生成新版本？未冻结的修改会丢失，原快照不变。`
  return typeof window.confirm === 'function' && window.confirm(`${change}\n仅处理当前稿，不包含附件。` +
    (sharedTopicCount > 1 ? `\n这会影响共享此对象的全部 ${sharedTopicCount} 个课题。` : '')) === true
}

export function isRevisionConflict(error: unknown): boolean {
  const failure = error as { code?: string; status?: number } | null
  return failure?.code === 'VERSION_CONFLICT' || (!failure?.code && failure?.status === 409)
}

/** Ephemeral reading hints only; no document bytes, permissions, or pending edits. */
export interface ObjectReadingState {
  stageId?: string | undefined
  requestedStageId?: string | undefined
  fileAddress?: string | undefined
  expandedIds?: readonly string[] | undefined
  scrollTop?: number | undefined
  visible?: number | undefined
}

export interface ObjectReadingPosition {
  readonly snapshot: string
  readonly state: ObjectReadingState
}

export type ObjectReadingMemory = Map<string, ObjectReadingPosition>

export function readingPosition(detail: ObjectDetail, sessionId?: string) {
  const tab = JSON.stringify([sessionId, detail.topicId, detail.address])
  const snapshot = JSON.stringify([detail.role, detail.source, detail.version || detail.draftRevision, detail.snapshotKey])
  return { tab, snapshot }
}

// A version change carries only a stage preference into the next projection.
// Even on return to an older version never reuse a different edition's file or expansion.
export function resumeReading(memory: ObjectReadingMemory, key: ReturnType<typeof readingPosition>): ObjectReadingState {
  const position = memory.get(key.tab)
  if (!position) return {}
  if (position.snapshot === key.snapshot) return position.state
  return position.state.stageId ? { stageId: position.state.stageId } : {}
}

export function rememberReading(memory: ObjectReadingMemory, key: ReturnType<typeof readingPosition>, patch: Partial<ObjectReadingState>) {
  const state = { ...resumeReading(memory, key), ...patch }
  memory.delete(key.tab)
  memory.set(key.tab, { snapshot: key.snapshot, state })
  if (memory.size > 48) memory.delete(memory.keys().next().value!)
  return state
}
