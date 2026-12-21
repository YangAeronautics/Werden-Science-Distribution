import type { WerdenWorkspaceService, WorkspaceEvent } from '@werden-science/dsh-workspace'
import { hidden } from './turn-projector.ts'

type Scope = Pick<WerdenWorkspaceService, 'getBinding' | 'objectTopicIds'>
type Fields = Record<string, unknown>
export interface ContinuitySafeEvent {
  readonly sourceSeq: number
  readonly type: string
  readonly payload: Fields
}
export type ContinuityEventMapping =
  | { kind: 'project'; event: ContinuitySafeEvent }
  | { kind: 'ignored'; reason: 'SESSION_STREAM_DELTA' | 'PRIVATE_EVENT' | 'OUT_OF_SCOPE' | 'NO_CHANGE' }
  | { kind: 'degraded'; reason: 'UNKNOWN_EVENT_TYPE' | 'SOURCE_SCOPE_UNKNOWN' }

const unknown = { kind: 'degraded', reason: 'UNKNOWN_EVENT_TYPE' } as const
const missing = { kind: 'degraded', reason: 'SOURCE_SCOPE_UNKNOWN' } as const
const skip = { kind: 'ignored', reason: 'NO_CHANGE' } as const
const foreign = { kind: 'ignored', reason: 'OUT_OF_SCOPE' } as const
const id = (value: unknown) => typeof value === 'string' && /^[\p{L}\p{N}_:.@-]{1,256}$/u.test(value) ? value : undefined
const natural = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0
const lifecycle = new Set(['object-ready', 'object-archived', 'object-deleted', 'object-version-frozen', 'object-rollback', 'object-draft-updated'])
const questionActions = new Set(['question-upserted', 'question-revised', 'question-focus-changed'])
const statuses = new Set(['pending', 'running', 'completed', 'failed', 'interrupted', 'waiting_approval', 'blocked', 'idle', 'cancelled'])

function versionRefs(input: unknown, objectId: string, version: number) {
  if (!Array.isArray(input)) return []
  return input.flatMap(ref => {
    if (!ref || typeof ref !== 'object' || hidden(ref) || ref.kind !== 'object' || ref.objectId !== objectId || ref.version !== version) return []
    const safe: Fields = { kind: 'object', objectId, version }
    for (const field of ['candidateId', 'runId', 'claimId', 'resultId']) {
      if (ref[field] === undefined) continue
      const value = id(ref[field])
      if (!value) return []
      safe[field] = value
    }
    return [safe]
  })
}

/** Each producer has a separate allowlist. Never copy free text, even a short summary. */
export function mapContinuityEvent(input: WorkspaceEvent, target?: string, ws?: Scope): ContinuityEventMapping {
  const { type, payload: p, seq: sourceSeq } = input
  if (type === 'session-delta') return { kind: 'ignored', reason: 'SESSION_STREAM_DELTA' }
  if (!p || typeof p !== 'object' || Array.isArray(p)) return unknown
  if (hidden(p) || type === 'developer/message' || p.eventType === 'developer/message' || p.eventType === 'request/context') {
    return { kind: 'ignored', reason: 'PRIVATE_EVENT' }
  }
  const declared = id(p.topicId)
  if (p.topicId != null && !declared) return missing
  if (target && declared && target !== declared) return foreign
  const topicId = target ?? declared
  const revision = natural(p.revision) ? { revision: p.revision } : {}
  const project = (fields: Fields, name = type): ContinuityEventMapping => ({
    kind: 'project', event: { sourceSeq, type: name, payload: { topicId, ...fields } },
  })
  if (type === 'session-message' || type === 'session-stream-start' || type === 'session-stream-end') return skip
  if (type === 'session-status' || type === 'agent-activity') {
    const sessionId = id(p.sessionId)
    if (!sessionId || !ws) return missing
    const binding = ws.getBinding(sessionId)
    if (!binding || binding.state === 'pending' || binding.state === 'archived' || !binding.topicId) return missing
    if (binding.topicId !== topicId) return foreign
    if (typeof p.status !== 'string' || !statuses.has(p.status)) return unknown
    if (type === 'session-status') return project({ sessionId, status: p.status })
    const runId = id(p.runId)
    return runId ? project({ sessionId, runId, status: p.status, ...(natural(p.agentRevision) ? { revision: p.agentRevision } : {}) }) : missing
  }
  if (type === 'question-canvas-updated') {
    if (!declared) return missing
    if (typeof p.action !== 'string') return unknown
    if (!questionActions.has(p.action)) {
      return ['rules-updated', 'question-edge-upserted', 'object-upserted', 'object-linked', 'object-link-resolved', 'proposal-created', 'proposal-accepted', 'proposal-rejected'].includes(p.action) ? skip : unknown
    }
    const questionId = id(p.id)
    return questionId ? project({ questionId, ...revision }, p.action) : missing
  }
  if (type === 'topic-object-removed' || type === 'topic-object-shared') {
    const objectId = id(p.objectId)
    if (!objectId || !declared) return missing
    if (type === 'topic-object-shared' && ws && !ws.objectTopicIds(objectId).includes(declared)) return foreign
    return project({ objectId })
  }
  if (lifecycle.has(type)) {
    const objectId = id(p.objectId)
    if (!objectId || !topicId || (!declared && !ws)) return missing
    if (p.topicIds !== undefined) {
      if (!Array.isArray(p.topicIds)) return missing
      if (!p.topicIds.includes(topicId)) return foreign
    }
    if (ws) {
      const topics = ws.objectTopicIds(objectId)
      if (!topics.length) return missing
      if (!topics.includes(topicId)) return foreign
    }
    const version = p.version ?? p.currentVersion
    return project({ objectId, ...revision,
      ...(natural(version) ? { version, refs: versionRefs(p.refs, objectId, version) } : {}),
      ...(natural(p.targetVersion) ? { targetVersion: p.targetVersion } : {}),
    })
  }
  if (type === 'continuity-review') {
    if (!declared || !id(p.confirmationId)) return missing
    if ((p.kind !== 'milestone' && p.kind !== 'decision') || typeof p.status !== 'string' ||
        !['pending_confirmation', 'confirmed', 'superseded', 'rejected'].includes(p.status)) return unknown
    return project({ confirmationId: p.confirmationId, kind: p.kind, status: p.status, ...revision })
  }
  if (['topic-object-moved', 'topic-upserted', 'node-upserted',
    'session-context-options', 'ingest-updated', 'knowledge-updated', 'external-chat-updated', 'digup-status-updated',
    'experiment-upserted', 'experiment-updated'].includes(type)) return skip
  return unknown
}
