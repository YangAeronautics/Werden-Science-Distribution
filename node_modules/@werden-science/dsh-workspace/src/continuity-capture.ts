import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { ContinuityCaptureRead, ContinuityClue, ContinuityTurnPointer } from '@werden-science/dsh-contracts'
import { WorkspaceError, type Facts } from './facts.ts'
import { continuityId } from './continuity-input.ts'
import { BackgroundCache, reasonCode, shortSummary } from './continuity-background.ts'
import { reviewLimit } from './continuity-sources.ts'

type Source = ContinuityTurnPointer & { topicId: string }
type Dismiss = { topicId: string; sourceSessionId: string; clueId: string; expectedRevision: number }

/** One row per observed signal. Closed rows retain only a dedup fence and linkage. */
export class ContinuityCapture extends BackgroundCache {
  constructor(db: DatabaseSync, facts: Facts) {
    super(db, facts)
    db.exec(`CREATE TABLE IF NOT EXISTS continuity_capture_cursor (
        singleton INTEGER PRIMARY KEY CHECK(singleton=1), seq INTEGER NOT NULL);
      INSERT OR IGNORE INTO continuity_capture_cursor(singleton,seq) SELECT 1,coalesce(max(seq),0) FROM events;
      CREATE TABLE IF NOT EXISTS continuity_clues (
        topic TEXT NOT NULL REFERENCES topics(id), session TEXT NOT NULL REFERENCES session_bindings(id),
        host_seq INTEGER NOT NULL, source_seq INTEGER NOT NULL UNIQUE REFERENCES events(seq),
        id TEXT PRIMARY KEY, revision INTEGER NOT NULL, state TEXT NOT NULL, confirmation_id TEXT,
        summary TEXT, reason TEXT, created_at INTEGER NOT NULL, UNIQUE(topic,session,host_seq));
      CREATE INDEX IF NOT EXISTS continuity_clues_recent ON continuity_clues(topic,state,source_seq DESC)`)
  }

  cursor(): number {
    return Number(this.db.prepare('SELECT seq FROM continuity_capture_cursor WHERE singleton=1').get()?.seq ?? 0)
  }

  advance(seq: number): void {
    if (!Number.isSafeInteger(seq) || seq < 0 || seq > this.facts.latestEventSeq()) {
      throw new WorkspaceError('INVALID_CURSOR', 'Invalid capture cursor')
    }
    this.db.prepare(`INSERT INTO continuity_capture_cursor VALUES(1,?)
      ON CONFLICT(singleton) DO UPDATE SET seq=excluded.seq WHERE seq<excluded.seq`).run(seq)
  }

  private lookup(topicId: string, sessionId: string, hostSeq: number) {
    return this.db.prepare('SELECT * FROM continuity_clues WHERE topic=? AND session=? AND host_seq=?').get(topicId,sessionId,hostSeq)
  }

  seen(topicId: string, sessionId: string, hostSeq: number): boolean {
    return !!this.lookup(topicId, sessionId, hostSeq)
  }

  private item(row: NonNullable<ReturnType<ContinuityCapture['lookup']>>): ContinuityClue {
    return {
      topicId: String(row.topic), sessionId: String(row.session), hostSeq: Number(row.host_seq), sourceSeq: Number(row.source_seq),
      clueId: String(row.id), revision: Number(row.revision), summary: String(row.summary ?? ''), createdAt: Number(row.created_at),
      ...(row.reason ? { reason: String(row.reason) } : {}),
    }
  }

  private persist(input: Source, summary: string | null, reason?: string): ContinuityClue {
    return this.facts.transaction(() => {
      const { topicId } = input
      const { sessionId, hostSeq, sourceSeq } = this.turn(topicId, input)
      this.db.prepare(`INSERT INTO continuity_clues(topic,session,host_seq,source_seq,id,revision,state,summary,reason,created_at)
        VALUES(?,?,?,?,?,1,?,?,?,?) ON CONFLICT(topic,session,host_seq) DO NOTHING`)
        .run(topicId, sessionId, hostSeq, sourceSeq, randomUUID(), summary ? 'open' : 'failed', summary, reasonCode(reason) ?? null, Date.now())
      return this.item(this.lookup(topicId, sessionId, hostSeq)!)
    })
  }

  record(input: Source & { summary: string; reason?: string | undefined }): ContinuityClue {
    return this.persist(input, shortSummary(input.summary, 320), input.reason)
  }
  fail(input: Source & { reason: string }): void {
    this.persist(input, null, input.reason)
  }

  read(topicId: string, limit = 5): ContinuityCaptureRead {
    if (!topicId?.trim()) return { clues: [], degraded: true, reason: 'SOURCE_SCOPE_UNKNOWN' }
    if (!this.facts.activeScope(topicId, null)) return { clues: [], degraded: true, reason: 'ARCHIVED_SCOPE' }
    const background = this.cached(topicId)
    const clues = this.db.prepare(`SELECT * FROM continuity_clues WHERE topic=? AND state='open' ORDER BY source_seq DESC LIMIT ?`)
      .all(topicId, reviewLimit(limit)).map(row => this.item(row))
    const failure = this.db.prepare(`SELECT reason FROM continuity_clues WHERE topic=? AND state='failed' ORDER BY source_seq DESC LIMIT 1`).get(topicId)
    const reason = background?.reason ?? clues.find(item => item.reason)?.reason ?? (failure ? String(failure.reason) : undefined)
    return { clues, ...(background ? { background } : {}), degraded: !!reason, ...(reason ? { reason } : {}) }
  }

  dismiss(input: Dismiss): void {
    this.facts.transaction(() => {
      const binding = this.facts.getBinding(continuityId(input.sourceSessionId))
      if (!binding || binding.state === 'pending' || binding.parentSessionId !== undefined ||
          binding.topicId !== input.topicId || binding.presetId !== 'werden-supervisor') {
        throw new WorkspaceError('FORBIDDEN', 'Active topic supervisor required')
      }
      this.close(input.topicId, input.clueId, input.expectedRevision, null)
    })
  }

  /** Internal, only called after the canonical proposal's version checks, in its transaction. */
  close(topicId: string, clueId: string, revision: number, confirmationId: string | null) {
    if (!Number.isSafeInteger(revision) || revision < 1) throw new WorkspaceError('INVALID_ARGS', 'Invalid clue revision')
    const result = this.db.prepare(`UPDATE continuity_clues SET revision=revision+1,state=?,confirmation_id=?,summary=NULL,reason=NULL
      WHERE topic=? AND id=? AND revision=? AND state='open'`)
      .run(confirmationId ? 'linked' : 'dismissed', confirmationId, continuityId(topicId), continuityId(clueId), revision)
    if (result.changes !== 1) throw new WorkspaceError('VERSION_CONFLICT', 'Clue unavailable or changed')
  }
}
