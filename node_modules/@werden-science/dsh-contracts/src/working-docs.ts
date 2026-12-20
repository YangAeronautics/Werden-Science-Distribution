/**
 * Tier 1 process documents: durable working material (derivations, notes, logs,
 * live STATE, conclusion cards and registered files) that must survive context
 * compaction without becoming canvas Objects.
 *
 * Pure types and pure functions only: both host and browser import this module,
 * so it must never reach for a service.
 */

/** Kinds a working document can take. `state` is the one live sheet per topic scope. */
export const WORKING_DOC_KINDS = Object.freeze([
  'derivation', // 推导长文（数学证明、公式化简）
  'note', // 调研笔记、比对草表
  'log', // 实验/运行排错日志
  'state', // 活页 STATE（≤60 行，课题内每 scope 唯一活跃）
  'card', // 结论卡（PROOF-CARD 等）
  'file', // 登记的已有文件（图/表/代码/二进制）
] as const)
export type WorkingDocKind = (typeof WORKING_DOC_KINDS)[number]

/** Where a document came from. Provenance is recorded, never rewritten on promotion. */
export interface WorkingDocOrigin {
  readonly sessionId: string
  readonly presetId: string
  readonly turn?: number
  readonly objectId?: string
}

/** Metadata stored in the database; the body lives in `working/<topicId>/<docId>/<filename>`. */
export interface WorkingDocMeta {
  readonly docId: string
  readonly topicId: string
  readonly kind: WorkingDocKind
  readonly title: string
  readonly filename: string
  /** Optimistic lock, starting at 1. */
  readonly revision: number
  readonly state: 'active' | 'archived'
  readonly pinned: boolean
  /** Promotion link to a formal Object; never a copy of its content. */
  readonly linkedObjectId?: string
  readonly origin: WorkingDocOrigin
  readonly bytes: number
  readonly lineCount: number
  readonly updatedAt: number
  /** Only for `state`: the scope key whose single active sheet this document is. */
  readonly scope?: string
}

export interface WorkingDoc extends WorkingDocMeta {
  /** Empty for binary `file` documents; read bytes through the resource route. */
  readonly text: string
}

export interface WorkingDocHit {
  readonly meta: WorkingDocMeta
  readonly excerpt: string
}

export interface WorkingDocSearchResult {
  readonly hits: readonly WorkingDocHit[]
  readonly degraded: boolean
  /** Present when search fell back from the FTS index to substring scanning. */
  readonly reason?: string
}

/** Resource address shared by deliverable cards, the resource route and the detail pane. */
export const WORKING_DOC_ADDRESS_RE =
  /^werden:doc\/([a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12})$/i

export function workingDocAddress(docId: string): string {
  return `werden:doc/${docId}`
}

export function parseWorkingDocAddress(address: string): string | undefined {
  const match = WORKING_DOC_ADDRESS_RE.exec(address)
  return match?.[1]?.toLowerCase()
}

export function isWorkingDocKind(value: unknown): value is WorkingDocKind {
  return typeof value === 'string' && (WORKING_DOC_KINDS as readonly string[]).includes(value)
}

/** Display label used by tools, prompts and the detail pane. */
export function workingDocKindLabel(kind: WorkingDocKind): string {
  switch (kind) {
    case 'derivation': return '推导'
    case 'note': return '笔记'
    case 'log': return '日志'
    case 'state': return '状态活页'
    case 'card': return '结论卡'
    case 'file': return '文件'
  }
}
