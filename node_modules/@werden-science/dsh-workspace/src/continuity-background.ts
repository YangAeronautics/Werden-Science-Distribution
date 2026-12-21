import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { ContinuityBackground, ContinuityTurnPointer } from '@werden-science/dsh-contracts'
import { WorkspaceError, type Facts } from './facts.ts'
import { continuityId } from './continuity-input.ts'

type Seed = ContinuityTurnPointer & { summary: string }
type Save = { topicId: string; fingerprint: string; summary: string; reason?: string | undefined; seed?: Seed | undefined }

export function shortSummary(value: string, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\u0000-\u001f]/.test(value)) {
    throw new WorkspaceError('INVALID_ARGS', 'Expected a short, single-line summary')
  }
  return value.trim()
}
export function reasonCode(value: string | undefined) {
  if (value !== undefined && !/^[A-Z][A-Z0-9_]{1,80}$/.test(value)) throw new WorkspaceError('INVALID_ARGS', 'Invalid degradation code')
  return value
}

/** Derived digest only. No raw prompts or turn excerpts survive a call. */
export class BackgroundCache {
  constructor(protected readonly db: DatabaseSync, protected readonly facts: Facts) {
    db.exec(`CREATE TABLE IF NOT EXISTS continuity_background(
      topic TEXT PRIMARY KEY REFERENCES topics(id), doc TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS continuity_decision_sources ON continuity_reviews(topic,source_seq DESC)
        WHERE status='confirmed' AND json_extract(doc,'$.kind')='decision'`)
  }

  protected turn(topicId: string, source: ContinuityTurnPointer): ContinuityTurnPointer {
    const { sessionId, hostSeq, sourceSeq } = source
    const binding = this.facts.getBinding(continuityId(sessionId))
    if (!binding || binding.state === 'pending' || binding.topicId !== continuityId(topicId) || binding.parentSessionId !== undefined ||
        binding.presetId !== 'werden-supervisor') throw new WorkspaceError('FORBIDDEN', 'Active topic supervisor required')
    if (!Number.isSafeInteger(hostSeq) || hostSeq < 0 || !Number.isSafeInteger(sourceSeq) || sourceSeq < 1 ||
        !this.db.prepare(`SELECT 1 FROM events WHERE seq=? AND type='session-message' AND json_extract(payload,'$.sessionId')=?
          AND json_extract(payload,'$.hostSeq')=? AND json_extract(payload,'$.eventType')='turn/end'`).get(sourceSeq, sessionId, hostSeq)) {
      throw new WorkspaceError('INVALID_ARGS', 'Expected a committed end-of-turn pointer')
    }
    return { sessionId, hostSeq, sourceSeq }
  }

  private definition(topicId: string) {
    const topic = this.facts.continuityReview.topic(topicId)
    if (!topic) return
    const decision = this.db.prepare(`SELECT source_seq FROM continuity_reviews WHERE topic=? AND status='confirmed'
      AND json_extract(doc,'$.kind')='decision' ORDER BY source_seq DESC LIMIT 1`).get(topicId)
    const key = JSON.stringify([topic.title, topic.summary ?? '', topic.phase, decision?.source_seq ?? 0])
    const fingerprint = createHash('sha256').update(key).digest('hex')
    return { topic, fingerprint, decision: !!decision }
  }

  protected cached(topicId: string): ContinuityBackground | undefined {
    const row = this.db.prepare('SELECT doc FROM continuity_background WHERE topic=?').get(topicId)
    if (!row) return
    const item = JSON.parse(String(row.doc)) as ContinuityBackground
    if (item.topicId === topicId && item.fingerprint === this.definition(topicId)?.fingerprint) return item
  }

  backgroundInput(topicId: string, seed?: Seed) {
    const definition = this.definition(topicId)
    if (!definition) return
    const cached = this.cached(topicId)
    if (cached) {
      // A failed oral digest may be retried only on a newer explicit introduction.
      // Neither a repeated host turn nor an ordinary read schedules a retry.
      if (!cached.reason || !cached.source || !seed || seed.sourceSeq <= cached.source.sourceSeq ||
          (seed.sessionId === cached.source.sessionId && seed.hostSeq <= cached.source.hostSeq)) return
    }
    const { topic, fingerprint, decision } = definition
    const parts = [topic.title.slice(0, 160)]
    if (topic.summary?.trim()) parts.push(topic.summary.trim().slice(0, 800))
    else if (seed) {
      this.turn(topicId, seed)
      parts.push(shortSummary(seed.summary, 1200))
    }
    if (decision) {
      for (const item of this.facts.continuityReview.recent(topicId, 8)) {
        if (item.kind === 'decision' && item.status === 'confirmed' && !item.needsReview) parts.push(item.after.slice(0, 240))
      }
    }
    if (parts.length === 1) return
    return { fingerprint, text: parts.join('；').slice(0, 1600) }
  }

  saveBackground(input: Save): boolean {
    return this.facts.transaction(() => {
      const { topicId, fingerprint, seed } = input
      const current = this.backgroundInput(topicId, seed)
      if (!current || current.fingerprint !== fingerprint) return false
      const source = seed && !this.facts.continuityReview.topic(topicId)?.summary?.trim() ? this.turn(topicId, seed) : undefined
      const reason = reasonCode(input.reason)
      const item: ContinuityBackground = {
        topicId, fingerprint, summary: shortSummary(input.summary, 800), updatedAt: Date.now(),
        provisional: !!source, ...(source ? { source } : {}), ...(reason ? { reason } : {}),
      }
      this.db.prepare(`INSERT INTO continuity_background VALUES(?,?) ON CONFLICT(topic) DO UPDATE SET doc=excluded.doc`)
        .run(topicId, JSON.stringify(item))
      return true
    })
  }
}
