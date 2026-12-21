import type { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import type {
  ContinuityReference,
  ContinuityBrief,
  ContinuityCheckpoint,
  ContinuityConfirmation,
  ContinuityDegradedReason,
} from '@werden-science/dsh-contracts'
import type { WorkspaceEvent } from './facts.ts'

interface ScopeRow { topicId: string; sessionId?: string }
interface EventPayload {
  topicId?: string; sessionId?: string; objectId?: string; questionId?: string; runId?: string
  status?: string; revision?: number; confirmationId?: string; kind?: string; reason?: ContinuityDegradedReason
}

const scoped = (payload: EventPayload, scope: ScopeRow) => payload.topicId === scope.topicId

export interface ContinuityRead {
  readonly topicId: string
  readonly brief?: ContinuityBrief
  readonly checkpoint?: ContinuityCheckpoint
  readonly degraded: boolean
  readonly reason?: ContinuityDegradedReason
}

export class ContinuityProjectionStore {
  readonly #db: DatabaseSync
  constructor(db: DatabaseSync, private readonly transaction: <T>(body: () => T) => T = body => {
    db.exec('BEGIN IMMEDIATE')
    try { const result = body(); db.exec('COMMIT'); return result }
    catch (cause) { db.exec('ROLLBACK'); throw cause }
  }) {
    this.#db = db
    db.exec(`
      CREATE TABLE IF NOT EXISTS continuity_checkpoints (
        projection TEXT NOT NULL, topic_id TEXT NOT NULL, last_seq INTEGER NOT NULL,
        projection_version INTEGER NOT NULL, updated_at INTEGER NOT NULL,
        PRIMARY KEY (projection, topic_id)
      );
      CREATE TABLE IF NOT EXISTS continuity_briefs (
        brief_id TEXT PRIMARY KEY, topic_id TEXT NOT NULL, as_of_seq INTEGER NOT NULL,
        generated_at INTEGER NOT NULL, dto_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS continuity_briefs_topic ON continuity_briefs(topic_id, as_of_seq DESC);
      CREATE TABLE IF NOT EXISTS continuity_confirmations (
        confirmation_id TEXT PRIMARY KEY, topic_id TEXT NOT NULL, kind TEXT NOT NULL,
        target_id TEXT, status TEXT NOT NULL, request_json TEXT NOT NULL,
        result_json TEXT, revision INTEGER NOT NULL, requested_at INTEGER NOT NULL, resolved_at INTEGER
      );
      CREATE UNIQUE INDEX IF NOT EXISTS continuity_confirmation_request
        ON continuity_confirmations(topic_id, kind, target_id, revision);
      CREATE UNIQUE INDEX IF NOT EXISTS continuity_confirmation_no_target
        ON continuity_confirmations(topic_id, kind, revision) WHERE target_id IS NULL;
    `)
  }

  apply(scope: ScopeRow, events: readonly WorkspaceEvent[], now = Date.now()): ContinuityBrief {
    return this.transaction(() => this.project(scope, events, now))
  }

  private project(scope: ScopeRow, events: readonly WorkspaceEvent[], now: number): ContinuityBrief {
    const projection = 'continuity-v1'
    const cut = this.read(scope.topicId)
    const previous = cut.brief
    let lastSeq = previous?.asOfSeq ?? 0
    const degraded = new Set<ContinuityDegradedReason>()
    const transient = (reason: ContinuityDegradedReason): ContinuityBrief => ({
      briefId: '', topicId: cut.topicId, generatedAt: now, asOfSeq: lastSeq, questions: [], objects: [],
      runs: [], blockers: [], nextActions: [], pendingConfirmations: [], degraded: [reason],
    })
    if (!previous && cut.reason) return transient(cut.reason)
    const questions = new Map((previous?.questions ?? []).map(item => [item.id, item]))
    const objects = new Map((previous?.objects ?? []).map(item => [item.id, item]))
    const runs = new Map((previous?.runs ?? []).map(item => [item.id, item]))
    const blockers = new Map(previous?.blockers.map(item => [item.id, item]))
    const pending = new Map(previous?.pendingConfirmations.map(item => [item.confirmationId, item]))
    const put = (map: Map<string, ContinuityReference>, id: string | undefined, kind: string, revision?: number, status?: string) => {
      if (!id || typeof id !== 'string') { degraded.add('SOURCE_SCOPE_UNKNOWN'); return }
      const prior = map.get(id)?.revision
      if (revision !== undefined && (!Number.isSafeInteger(revision) || revision < (prior ?? 0))) {
        degraded.add('UNKNOWN_EVENT_TYPE'); return
      }
      const next = revision ?? prior
      map.set(id, { id, kind, ...(next !== undefined ? { revision: next } : {}), ...(status ? { status } : {}) })
    }
    for (const event of events) {
      if (!Number.isSafeInteger(event.seq) || event.seq < 1) return transient('SEQ_GAP')
      if (event.seq <= (previous?.asOfSeq ?? 0)) continue
      if (event.seq !== lastSeq + 1) degraded.add('SEQ_GAP')
      const payload = event.payload as EventPayload
      if (!scoped(payload, scope)) {
        if (!payload.topicId) degraded.add('SOURCE_SCOPE_UNKNOWN')
        lastSeq = event.seq
        continue
      }
      const { status, revision, confirmationId, sessionId, objectId } = payload
      if (event.type === 'continuity-degraded') {
        const reason = payload.reason
        degraded.add(reason && ['SOURCE_SCOPE_UNKNOWN','SEQ_GAP','PLUGIN_ABSENT','ARCHIVED_SCOPE'].includes(reason) ? reason : 'UNKNOWN_EVENT_TYPE')
      } else if (event.type === 'continuity-review' && confirmationId) {
        if (status === 'pending_confirmation') pending.set(confirmationId, { confirmationId, kind: payload.kind ?? 'review', status: 'pending' })
        else if (status === 'confirmed' || status === 'rejected' || status === 'superseded') pending.delete(confirmationId)
      } else if (event.type === 'topic-object-removed' && objectId) {
        objects.delete(objectId)
      } else if (['object-ready','object-archived','object-deleted','object-version-frozen','object-rollback','object-draft-updated','topic-object-shared'].includes(event.type)) {
        const state = event.type === 'object-deleted' ? 'deleted' : event.type === 'object-archived' ? 'archived' : 'active'
        put(objects, objectId, 'object', revision, state)
        if (state !== 'active') degraded.add('ARCHIVED_SCOPE')
      } else if (['question-upserted','question-revised','question-focus-changed'].includes(event.type)) {
        put(questions, payload.questionId, 'question', revision, status)
      } else if (event.type === 'agent-activity') {
        put(runs, payload.runId, 'agent_run', revision, status)
      } else if (event.type === 'session-status' && status && sessionId) {
        const id = `session:${sessionId}`
        if (['waiting_approval','blocked','failed','interrupted','error'].includes(status)) {
          blockers.set(id, { id, kind: 'session', sourceId: sessionId, summary: status, requiresConfirmation: status === 'waiting_approval' })
        } else if (['completed','idle','running','active','archived'].includes(status)) blockers.delete(id)
      } else if (!['continuity-ignore','topic-upserted','node-upserted','session-context-options','knowledge-updated','ingest-updated'].includes(event.type)) {
        degraded.add('UNKNOWN_EVENT_TYPE')
      }
      lastSeq = event.seq
    }
    if (degraded.has('SEQ_GAP')) return transient('SEQ_GAP')
    if (previous && previous.asOfSeq === lastSeq) return previous
    for (const item of this.listConfirmations(scope.topicId)) if (item.status === 'pending') pending.set(item.confirmationId, item)
    const brief: ContinuityBrief = {
      briefId: randomUUID(), topicId: scope.topicId, generatedAt: now, asOfSeq: lastSeq,
      questions: [...questions.values()], objects: [...objects.values()], runs: [...runs.values()],
      blockers: [...blockers.values()], nextActions: previous?.nextActions ?? [], pendingConfirmations: [...pending.values()],
      ...(degraded.size ? { degraded: [...degraded] } : {}),
    }
    this.#db.prepare(`INSERT INTO continuity_checkpoints VALUES (?,?,?,?,?) ON CONFLICT(projection,topic_id)
      DO UPDATE SET last_seq=excluded.last_seq,projection_version=excluded.projection_version,updated_at=excluded.updated_at`)
      .run(projection, scope.topicId, lastSeq, 1, now)
    this.#db.prepare('INSERT INTO continuity_briefs VALUES (?,?,?,?,?)').run(brief.briefId, scope.topicId, lastSeq, now, JSON.stringify(brief))
    this.#db.prepare('DELETE FROM continuity_briefs WHERE topic_id=? AND as_of_seq<?').run(scope.topicId, lastSeq)
    return brief
  }

  /** Read one committed projection cut, without flushing events or moving the cursor. */
  read(topicId?: string | null): ContinuityRead {
    if (typeof topicId !== 'string' || !topicId.trim()) {
      return { topicId: '', degraded: true, reason: 'SOURCE_SCOPE_UNKNOWN' }
    }
    const row = this.#db.prepare(`
      SELECT c.last_seq, c.projection_version, c.updated_at, b.as_of_seq, b.dto_json
      FROM (SELECT ? AS topic_id) AS scope
      LEFT JOIN continuity_checkpoints c ON c.topic_id=scope.topic_id AND c.projection='continuity-v1'
      LEFT JOIN continuity_briefs b ON b.rowid=(
        SELECT rowid FROM continuity_briefs WHERE topic_id=scope.topic_id
        ORDER BY as_of_seq DESC, rowid DESC LIMIT 1
      )
    `).get(topicId)!
    if (row.last_seq === null && row.as_of_seq === null) return { topicId, degraded: false }
    const gap = { topicId, degraded: true, reason: 'SEQ_GAP' } as const
    if (row.last_seq !== row.as_of_seq || row.projection_version !== 1) return gap
    let brief: ContinuityBrief
    try { brief = JSON.parse(String(row.dto_json)) as ContinuityBrief }
    catch (error) { if (error instanceof SyntaxError) return gap; throw error }
    if (brief?.topicId !== topicId || brief.asOfSeq !== row.last_seq ||
        ![brief.questions, brief.objects, brief.runs, brief.blockers, brief.nextActions, brief.pendingConfirmations].every(Array.isArray)) return gap
    const checkpoint: ContinuityCheckpoint = {
      topicId, projection: 'continuity-v1', projectionVersion: 1,
      lastSeq: brief.asOfSeq, updatedAt: Number(row.updated_at),
    }
    const reason = brief.degraded?.[0]
    return { topicId, brief, checkpoint, degraded: !!reason, ...(reason ? { reason } : {}) }
  }

  latest(topicId: string, maxSeq = Number.MAX_SAFE_INTEGER): ContinuityBrief | undefined {
    const brief = this.read(topicId).brief
    return brief && brief.asOfSeq <= maxSeq ? brief : undefined
  }

  requestConfirmation(input: { topicId: string; kind: string; targetId?: string; revision?: number; request: Record<string, unknown>; now?: number }): ContinuityConfirmation {
    const revision = input.revision ?? 1
    const existing = this.#db.prepare('SELECT confirmation_id,status FROM continuity_confirmations WHERE topic_id=? AND kind=? AND target_id IS ? AND revision=?').get(input.topicId, input.kind, input.targetId ?? null, revision) as { confirmation_id?: string; status?: ContinuityConfirmation['status'] } | undefined
    if (existing?.confirmation_id) return { confirmationId: existing.confirmation_id, kind: input.kind, ...(input.targetId ? { targetId: input.targetId } : {}), status: existing.status ?? 'pending' }
    const id = randomUUID(); const now = input.now ?? Date.now()
    this.#db.prepare('INSERT INTO continuity_confirmations VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING').run(id, input.topicId, input.kind, input.targetId ?? null, 'pending', JSON.stringify(input.request), null, revision, now, null)
    const row = this.#db.prepare('SELECT confirmation_id,status FROM continuity_confirmations WHERE topic_id=? AND kind=? AND target_id IS ? AND revision=?').get(input.topicId, input.kind, input.targetId ?? null, revision) as { confirmation_id: string; status: ContinuityConfirmation['status'] }
    return { confirmationId: row.confirmation_id, kind: input.kind, ...(input.targetId ? { targetId: input.targetId } : {}), status: row.status }
  }

  listConfirmations(topicId: string): ContinuityConfirmation[] {
    return (this.#db.prepare('SELECT confirmation_id,kind,target_id,status FROM continuity_confirmations WHERE topic_id=? ORDER BY requested_at').all(topicId) as Array<{ confirmation_id: string; kind: string; target_id: string | null; status: ContinuityConfirmation['status'] }>).map(row => ({ confirmationId: row.confirmation_id, kind: row.kind, ...(row.target_id ? { targetId: row.target_id } : {}), status: row.status }))
  }
}
