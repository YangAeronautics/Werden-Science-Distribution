import type { ObjectDocumentMap, StructuredObjectKind } from './object-docs.ts'
import type { CitationOccurrence } from './object-citations.ts'
import type { ExperimentReportView } from './experiment-report.ts'
import type { ObjectProvenance, ObjectStaleReason, TopicObjectPlacement } from './objects.ts'

/** Explicit allow-list. Other object kinds retain their own resource readers. */
export type ObjectDetailKind = StructuredObjectKind | 'patent' | 'deck'

export interface ObjectDetailFile {
  readonly fileId?: string
  readonly sha256?: string
  readonly name: string
  readonly format: 'markdown' | 'text' | 'tex' | 'csv' | 'tsv' | 'svg' | 'json' | 'code' | 'pdf' | 'image' | 'office'
  /** An in-memory preview key, not a filesystem path or a general workspace URL. */
  readonly address: string
  readonly size: number
  readonly text?: string
  readonly base64?: string
}

/** An immutable locator, not an assertion that a conclusion was verified. */
export interface ObjectDetailAnchor {
  readonly id: string
  readonly address: string
  readonly paperId: string
  readonly paperTitle: string
  readonly precision: 'bbox' | 'page' | 'text'
  readonly parseId: string
  readonly page: number | null
  readonly quote: string
  readonly readDepth?: 'fulltext' | 'abstract_only' | 'pending_fulltext'
}

/** File identity and scope are always checked server-side; neither key grants access. */
export interface FileDescriptor {
  /** A report-bound file must only be loaded in its matching finding group. */
  readonly archive?: true
  readonly fileId: string
  readonly name: string
  readonly size: number
  readonly format: ObjectDetailFile['format'] | 'unsupported'
  readonly state: 'inline' | 'available' | 'unsupported' | 'over-budget' | 'unavailable' | 'mismatch'
  readonly sha256?: string
  readonly reason?: string
}

export interface DetailIssue {
  readonly code: string
  readonly scope: 'file' | 'document' | 'evidence' | 'source'
  readonly message: string
  readonly fileId?: string
}

export interface PaperReference {
  readonly paperId: string
  readonly title?: string
  readonly authors?: readonly string[]
  readonly year?: number | null
  readonly readDepth?: 'fulltext' | 'abstract_only' | 'pending_fulltext'
  readonly occurrences: readonly CitationOccurrence[]
}

export type ObjectDetailStage = 'working'

export type SurveyAuditState = 'none' | 'unaudited_working' | 'audited_published'

export interface SurveyWorkingState {
  readonly hasDraft: boolean
  readonly draftRevision: number
  readonly updatedAt?: number
  readonly paperCounts?: {
    readonly total: number
    readonly fulltext: number
    readonly abstractOnly: number
    readonly pendingFulltext: number
  }
}

export type ObjectAskActionHint =
  | 'ask'
  | 'add_column'
  | 'confirm_gap'
  | 'reject_gap'
  | 'spawn_fishing'
  | 'spawn_idea'
  | 'spawn_experiment'
  | 'spawn_figure'
  | 'spawn_split'
  | 'fetch_fulltext'
  | 'audit_publish'
  | 'referee_attack'
  | 'referee_review'
  | 'revise_idea'
  | 'draft_hypothesis'
  | 'confirm_criteria'
  | 'update_status'
  | 'novelty_check'
  | 'ask_candidate'
  | 'incubate_refine'
  | 'revisit_candidate'
  | 'commit_winner'
  | 'lock_protocol'
  | 'amend_protocol'
  | 'record_run'
  | 'import_run'
  | 'abort_run'
  | 'diagnose_run'
  | 'derive_artifact'
  | 'cite_claim'
  | 'diverge_candidates'
  | 'refresh_claim'
  | 'rewrite_claim'
  | 'refresh_table'
  | 'derive_figure'
  | 'insert_into_manuscript'
  | 'redraw_figure'
  | 'switch_layout'
  | 'switch_palette'
  | 'compile_manuscript'
  | 'sync_assets'
  | 'clean_dataset'
  | 'repair_dataset'

/** Structured fragment reference handoff into the workbench chat composer. */
export interface ObjectAskRequest {
  readonly topicId: string
  readonly objectId: string
  readonly address: string
  readonly label: string
  readonly kind: 'object' | 'object_fragment' | 'paper'
  readonly source?: DetailSnapshot['source']
  readonly version?: number
  readonly draftRevision?: number
  readonly actionHint?: ObjectAskActionHint
  readonly meta?: Readonly<Record<string, string>>
  readonly suggestedPrompt?: string
}

export interface ObjectPreviewRequest {
  readonly fileId: string
  readonly snapshotKey: string
  readonly version?: number
}

interface DetailSnapshot {
  readonly snapshotKey?: string
  readonly fileIndex?: readonly FileDescriptor[]
  readonly issues?: readonly DetailIssue[]
  readonly paperRefs?: readonly PaperReference[]
  readonly report?: ExperimentReportView
  readonly objectId: string
  readonly topicId: string
  readonly title: string
  readonly address: string
  readonly role: TopicObjectPlacement['role']
  readonly sharedTopicCount: number
  readonly versions: readonly number[]
  readonly currentVersion: number
  /** Optimistic concurrency token, not the revision of a historical snapshot. */
  readonly draftRevision: number
  readonly source: 'draft' | 'version' | 'assets' | 'empty'
  /** Positive for an immutable snapshot only. */
  readonly version: number
  /** Present for `kind === 'survey'` to separate audited reports from working drafts. */
  readonly surveyAuditState?: SurveyAuditState
  /** Lightweight working-draft summary returned only to the primary topic. */
  readonly workingState?: SurveyWorkingState
  readonly documentReason?: string
  readonly summary?: Readonly<Record<string, unknown>>
  readonly provenance?: ObjectProvenance
  readonly files: readonly ObjectDetailFile[]
  /** Metadata for files[0]; previews are never duplicated in the response. */
  readonly primary?: Omit<ObjectDetailFile, 'text' | 'base64'>
  readonly anchors: readonly ObjectDetailAnchor[]
  readonly degraded: boolean
  readonly reason?: string
  /** Absent if this read did not evaluate current upstream state. */
  readonly staleReasons?: readonly ObjectStaleReason[]
  readonly capabilities: { readonly freeze: boolean; readonly rollback: boolean; readonly studioFreeze?: boolean }
}

export type ObjectDetail<K extends ObjectDetailKind = ObjectDetailKind> = {
  [T in K]: DetailSnapshot & {
    readonly kind: T
    readonly document?: T extends StructuredObjectKind ? ObjectDocumentMap[T] : never
  }
}[K]

export type ObjectDetailAction =
  | { readonly action: 'freeze'; readonly expectedRevision: number }
  | { readonly action: 'rollback'; readonly expectedRevision: number; readonly version: number }

export interface ObjectDetailWriteResult {
  readonly objectId: string
  readonly currentVersion: number
  readonly draftRevision: number
}
