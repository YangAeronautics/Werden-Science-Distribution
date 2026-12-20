import type { ContinuityProposal, ContinuityResolution, ContinuityVersionRef } from '@werden-science/dsh-contracts'
import { WorkspaceError } from './facts.ts'

function invalid(): never { throw new WorkspaceError('INVALID_ARGS', 'Invalid continuity review input') }
export function continuityId(value: unknown): string {
  if (typeof value !== 'string' || !/^[\p{L}\p{N}_.:@-]{1,160}$/u.test(value)) invalid()
  return value
}
function text(value: unknown, limit = 600) {
  if (typeof value !== 'string' || !value.trim() || value.length > limit || /[\u0000-\u001f]/.test(value)) invalid()
  return value.trim()
}
function positive(value: number) {
  if (!Number.isSafeInteger(value) || value <= 0) invalid()
  return value
}
function reference(ref: ContinuityVersionRef): ContinuityVersionRef {
  if (!ref) invalid()
  const version = positive(ref.version)
  if (ref.kind === 'question') return { kind: ref.kind, questionId: continuityId(ref.questionId), version }
  if (ref.kind !== 'object') invalid()
  return {
    kind: ref.kind, objectId: continuityId(ref.objectId), version,
    ...(ref.candidateId !== undefined ? { candidateId: continuityId(ref.candidateId) } : {}),
    ...(ref.runId !== undefined ? { runId: continuityId(ref.runId) } : {}),
    ...(ref.claimId !== undefined ? { claimId: continuityId(ref.claimId) } : {}),
    ...(ref.resultId !== undefined ? { resultId: continuityId(ref.resultId) } : {}),
  }
}

// Construct a fresh allow-listed command; never serialize caller-supplied role, status or model fields.
export function proposal(input: ContinuityProposal): ContinuityProposal {
  if (!input || !['decision', 'milestone'].includes(input.kind) ||
      !Array.isArray(input.refs) || !input.refs.length || input.refs.length > 16 ||
      !Array.isArray(input.sourceSeqs) || !input.sourceSeqs.length || input.sourceSeqs.length > 32 ||
      (input.excluded !== undefined && (!Array.isArray(input.excluded) || input.excluded.length > 8))) invalid()
  return {
    topicId: continuityId(input.topicId), sourceSessionId: continuityId(input.sourceSessionId), opId: continuityId(input.opId),
    kind: input.kind, title: text(input.title, 160), before: text(input.before), after: text(input.after),
    rationale: text(input.rationale), next: text(input.next),
    refs: Array.from(input.refs, reference), sourceSeqs: Array.from(input.sourceSeqs, positive),
    ...(input.excluded ? { excluded: Array.from(input.excluded, item => text(item)) } : {}),
    ...(input.supersedesId !== undefined ? { supersedesId: continuityId(input.supersedesId) } : {}),
    ...(input.clueId !== undefined ? { clueId: continuityId(input.clueId) } : {}),
  }
}
export function resolution(input: ContinuityResolution): ContinuityResolution {
  if (!input || !['approve', 'reject'].includes(input.decision)) invalid()
  return {
    topicId: continuityId(input.topicId), confirmationId: continuityId(input.confirmationId),
    expectedRevision: positive(input.expectedRevision), opId: continuityId(input.opId), decision: input.decision,
  }
}
