export type ContinuityDegradedReason =
  | 'UNKNOWN_EVENT_TYPE'
  | 'SOURCE_SCOPE_UNKNOWN'
  | 'SEQ_GAP'
  | 'PLUGIN_ABSENT'
  | 'ARCHIVED_SCOPE'

export interface ContinuityReference {
  readonly id: string
  readonly kind: string
  readonly revision?: number
  readonly status?: string
}

export interface ContinuityBlocker {
  readonly id: string
  readonly kind: string
  readonly sourceId?: string
  readonly summary: string
  readonly requiresConfirmation: boolean
}

export interface ContinuityAction {
  readonly id: string
  readonly kind: string
  readonly targetId?: string
  readonly label: string
  readonly reason?: string
}

export interface ContinuityConfirmation {
  readonly confirmationId: string
  readonly kind: string
  readonly targetId?: string
  readonly status: 'pending' | 'approved' | 'rejected' | 'expired'
}

export interface ContinuityBrief {
  readonly briefId: string
  readonly topicId: string
  readonly generatedAt: number
  readonly asOfSeq: number
  readonly questions: readonly ContinuityReference[]
  readonly objects: readonly ContinuityReference[]
  readonly runs: readonly ContinuityReference[]
  readonly blockers: readonly ContinuityBlocker[]
  readonly nextActions: readonly ContinuityAction[]
  readonly pendingConfirmations: readonly ContinuityConfirmation[]
  readonly degraded?: readonly ContinuityDegradedReason[]
}

export interface ContinuityCheckpoint {
  readonly projection: string
  readonly topicId: string
  readonly lastSeq: number
  readonly projectionVersion: number
  readonly updatedAt: number
}

/** Immutable research references, never canvas node ids or live draft revisions. */
export type ContinuityVersionRef =
  | { readonly kind: 'question'; readonly questionId: string; readonly version: number }
  | { readonly kind: 'object'; readonly objectId: string; readonly version: number
      readonly candidateId?: string; readonly runId?: string; readonly claimId?: string; readonly resultId?: string }

export interface ContinuityTurnPointer {
  readonly sessionId: string
  readonly hostSeq: number
  readonly sourceSeq: number
}

export interface ContinuityClue extends ContinuityTurnPointer {
  readonly topicId: string
  readonly clueId: string
  readonly revision: number
  readonly summary: string
  readonly createdAt: number
  readonly reason?: string
}

export interface ContinuityBackground {
  readonly topicId: string
  readonly fingerprint: string
  readonly summary: string
  readonly updatedAt: number
  readonly provisional: boolean
  readonly source?: ContinuityTurnPointer
  readonly reason?: string
}

export interface ContinuityCaptureRead {
  readonly background?: ContinuityBackground
  readonly clues: readonly ContinuityClue[]
  readonly degraded: boolean
  readonly reason?: string
}

export interface ContinuityProposal {
  readonly clueId?: string
  readonly topicId: string
  readonly sourceSessionId: string
  readonly opId: string
  readonly kind: 'milestone' | 'decision'
  readonly title: string
  readonly before: string
  readonly after: string
  readonly rationale: string
  readonly next: string
  readonly excluded?: readonly string[]
  readonly sourceSeqs: readonly number[]
  readonly refs: readonly ContinuityVersionRef[]
  readonly supersedesId?: string
}

export interface ContinuityResolution {
  readonly topicId: string
  readonly confirmationId: string
  readonly expectedRevision: number
  readonly opId: string
  readonly decision: 'approve' | 'reject'
}

export interface ContinuityReviewItem extends ContinuityProposal {
  readonly confirmationId: string
  readonly revision: number
  readonly status: 'pending_confirmation' | 'confirmed' | 'rejected' | 'superseded'
  readonly createdAt: number
  readonly expiresAt: number
  readonly confirmedAt?: number
  readonly confirmedBy?: 'owner'
  readonly needsReview: boolean
}
