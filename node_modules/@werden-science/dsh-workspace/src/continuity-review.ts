import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { ContinuityProposal, ContinuityResolution, ContinuityReviewItem } from '@werden-science/dsh-contracts'
import { WorkspaceError, type Facts } from './facts.ts'
import { proposal, resolution } from './continuity-input.ts'
import { ReviewSources, reviewLimit } from './continuity-sources.ts'

const lifetime = 7 * 24 * 60 * 60 * 1000
const stale = (): never => { throw new WorkspaceError('PROPOSAL_STALE', 'Review source is no longer current') }

/** Topic-local version records, not a second event stream. The host bridge admits owner resolutions. */
export class ContinuityReviewStore extends ReviewSources {
  constructor(db: DatabaseSync, facts: Facts) {
    super(db, facts)
    db.exec(`CREATE TABLE IF NOT EXISTS continuity_reviews (
      topic TEXT NOT NULL REFERENCES topics(id), id TEXT NOT NULL, revision INTEGER NOT NULL,
      status TEXT NOT NULL, doc TEXT NOT NULL, source_seq INTEGER NOT NULL REFERENCES events(seq),
      PRIMARY KEY(topic,id,revision));
      CREATE INDEX IF NOT EXISTS continuity_recent ON continuity_reviews(topic,status,source_seq DESC);
      CREATE TABLE IF NOT EXISTS continuity_receipts (
        topic TEXT NOT NULL, op_id TEXT NOT NULL, input TEXT NOT NULL, id TEXT NOT NULL, revision INTEGER NOT NULL,
        PRIMARY KEY(topic,op_id), FOREIGN KEY(topic,id,revision) REFERENCES continuity_reviews(topic,id,revision));`)
  }

  private execute(input: ContinuityProposal | ContinuityResolution, body: () => ContinuityReviewItem) {
    return this.facts.transaction(() => {
      this.assertTopic(input.topicId)
      const canonical = JSON.stringify(input)
      const prior = this.db.prepare(`SELECT r.input,v.doc FROM continuity_receipts r JOIN continuity_reviews v
        USING(topic,id,revision) WHERE r.topic=? AND r.op_id=?`).get(input.topicId, input.opId)
      if (prior) {
        if (prior.input !== canonical) throw new WorkspaceError('IDEMPOTENCY_CONFLICT', 'Review key already used')
        return JSON.parse(String(prior.doc)) as ContinuityReviewItem
      }
      const result = body()
      this.record(result)
      this.db.prepare('INSERT INTO continuity_receipts VALUES(?,?,?,?,?)')
        .run(input.topicId, input.opId, canonical, result.confirmationId, result.revision)
      return result
    })
  }

  private record(item: ContinuityReviewItem) {
    const { topicId, confirmationId, status, revision, kind } = item
    const { seq } = this.facts.appendEvent('continuity-review', { topicId, confirmationId, status, revision, kind })
    this.db.prepare('INSERT INTO continuity_reviews VALUES(?,?,?,?,?,?)')
      .run(topicId, confirmationId, revision, status, JSON.stringify(item), seq)
  }

  private head(topicId: string, id: string): ContinuityReviewItem {
    const row = this.db.prepare('SELECT doc FROM continuity_reviews WHERE topic=? AND id=? ORDER BY revision DESC LIMIT 1').get(topicId, id)
    if (!row) throw new WorkspaceError('PROPOSAL_NOT_FOUND', 'Review not found')
    return JSON.parse(String(row.doc))
  }

  private predecessor(input: ContinuityProposal) {
    if (!input.supersedesId) return
    const old = this.head(input.topicId, input.supersedesId)
    if (old.kind !== input.kind || old.status !== 'confirmed') return stale()
    return old
  }

  propose(raw: ContinuityProposal): ContinuityReviewItem {
    const input = proposal(raw)
    const binding = this.facts.getBinding(input.sourceSessionId)
    if (!binding || binding.state === 'pending' || binding.parentSessionId !== undefined ||
        binding.topicId !== input.topicId || binding.presetId !== 'werden-supervisor') {
      throw new WorkspaceError('FORBIDDEN', 'Active topic supervisor required')
    }
    return this.execute(input, () => {
      this.predecessor(input)
      if (!this.current(input)) return stale()
      const createdAt = Date.now(), confirmationId = randomUUID()
      if (input.clueId) this.facts.continuityCapture.close(input.topicId, input.clueId, 1, confirmationId)
      return { ...input, confirmationId, revision: 1, status: 'pending_confirmation',
        createdAt, expiresAt: createdAt + lifetime, needsReview: false }
    })
  }

  resolveOwner(raw: ContinuityResolution): ContinuityReviewItem {
    const input = resolution(raw)
    return this.execute(input, () => {
      const old = this.head(input.topicId, input.confirmationId)
      if (old.revision !== input.expectedRevision || old.status !== 'pending_confirmation') {
        throw new WorkspaceError('VERSION_CONFLICT', 'Review already decided or revision changed')
      }
      const now = Date.now()
      if (old.expiresAt <= now) throw new WorkspaceError('PROPOSAL_EXPIRED', 'Review expired')
      const revision = old.revision + 1
      if (input.decision === 'reject') return { ...old, revision, status: 'rejected' }
      if (!this.current(old)) return stale()
      const prior = this.predecessor(old)
      if (prior) this.record({ ...prior, revision: prior.revision + 1, status: 'superseded' })
      return { ...old, revision, status: 'confirmed', confirmedBy: 'owner', confirmedAt: now }
    })
  }

  private select(topicId: string, status?: string, limit = 0): ContinuityReviewItem[] {
    this.assertTopic(topicId)
    const sql = `SELECT v.doc FROM continuity_reviews v WHERE v.topic=? ${status ? 'AND v.status=?' : ''}
      AND NOT EXISTS (SELECT 1 FROM continuity_reviews n WHERE n.topic=v.topic AND n.id=v.id AND n.revision>v.revision)
      ORDER BY v.source_seq DESC ${status ? 'LIMIT ?' : ''}`
    return this.db.prepare(sql).all(...(status ? [topicId,status,reviewLimit(limit)] : [topicId])).map(row => {
      const item = JSON.parse(String(row.doc)) as ContinuityReviewItem
      return { ...item, needsReview: !this.current(item) || (item.status === 'pending_confirmation' && item.expiresAt <= Date.now()) }
    })
  }

  list(topicId: string) { return this.select(topicId) }
  recent(topicId: string, limit: number) {
    return [...this.select(topicId, 'confirmed', limit), ...this.select(topicId, 'pending_confirmation', limit)]
      .sort((a,b) => (b.confirmedAt ?? b.createdAt) - (a.confirmedAt ?? a.createdAt))
  }
}
