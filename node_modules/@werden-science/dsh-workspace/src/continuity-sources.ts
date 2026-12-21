import type { DatabaseSync } from 'node:sqlite'
import type { ContinuityProposal, ContinuityVersionRef } from '@werden-science/dsh-contracts'
import { isDeepStrictEqual } from 'node:util'
import { type Facts, WorkspaceError } from './facts.ts'
import { continuityId } from './continuity-input.ts'

export function reviewLimit(n: number) {
  if (!Number.isSafeInteger(n) || n < 1 || n > 50) throw new WorkspaceError('INVALID_ARGS', 'Expected limit 1..50')
  return n
}

export class ReviewSources {
  constructor(protected readonly db: DatabaseSync, protected readonly facts: Facts) {
    db.exec(`CREATE INDEX IF NOT EXISTS continuity_object_source ON events(json_extract(payload,'$.objectId'),seq DESC)
      WHERE type IN ('object-version-frozen','object-rollback');
      CREATE INDEX IF NOT EXISTS continuity_question_source ON events(json_extract(payload,'$.topicId'),json_extract(payload,'$.id'),seq DESC)
      WHERE type='question-canvas-updated';`)
  }

  verifyObject: (ref: Extract<ContinuityVersionRef, {kind: 'object'}>) => boolean = () => false

  topic(topicId: string): { title: string; summary?: string; phase: string } | undefined {
    if (!this.facts.activeScope(continuityId(topicId), null)) return undefined
    const row = this.db.prepare('SELECT doc FROM topics WHERE id=?').get(topicId)
    const { title, summary, phase } = JSON.parse(String(row?.doc))
    return { title, phase, ...(typeof summary === 'string' ? { summary } : {}) }
  }

  protected assertTopic(topicId: string) {
    if (!this.topic(topicId)) throw new WorkspaceError('UNKNOWN_TOPIC', 'Unknown or archived topic')
  }

  private refs(topicId: string, seq: number): ContinuityVersionRef[] {
    const row = this.db.prepare(`SELECT type,payload FROM events WHERE seq=? AND type IN
      ('question-canvas-updated','object-version-frozen','object-rollback')`).get(seq)
    if (!row) return []
    const p = JSON.parse(String(row.payload))
    if (row.type === 'question-canvas-updated') {
      if (p.topicId !== topicId || typeof p.id !== 'string' || !['question-upserted','question-revised','question-focus-changed'].includes(p.action)) return []
      const question = this.facts.questionCanvas.getQuestion(p.id)
      if (!question || question.topicId !== topicId || (p.revision !== undefined && question.revision !== p.revision)) return []
      if (this.db.prepare(`SELECT 1 FROM events WHERE type='question-canvas-updated' AND json_extract(payload,'$.topicId')=?
        AND json_extract(payload,'$.id')=? AND seq>? AND json_extract(payload,'$.action') IN
        ('question-upserted','question-revised','question-focus-changed') LIMIT 1`).get(topicId, p.id, seq)) return []
      return [{ kind: 'question', questionId: p.id, version: question.currentVersion }]
    }
    if (typeof p.objectId !== 'string' || !Array.isArray(p.topicIds) || !p.topicIds.includes(topicId) ||
        !Array.isArray(p.refs) || !this.facts.isObjectActive(p.objectId) || !this.facts.objectTopicIds(p.objectId).includes(topicId)) return []
    if (this.db.prepare(`SELECT 1 FROM events WHERE type IN ('object-version-frozen','object-rollback')
      AND json_extract(payload,'$.objectId')=? AND seq>? LIMIT 1`).get(p.objectId, seq)) return []
    const kind = this.db.prepare('SELECT kind FROM objects WHERE id=?').get(p.objectId)?.kind
    return p.refs.filter((ref: ContinuityVersionRef) => ref?.kind === 'object' && ref.objectId === p.objectId && ref.version === p.version &&
      (kind !== 'idea' || !!ref.candidateId) && (kind !== 'experiment' || (!!ref.runId && (ref.claimId || ref.resultId))))
  }

  protected current(input: ContinuityProposal) {
    const groups = input.sourceSeqs.map(seq => this.refs(input.topicId, seq))
    const matches = (ref: ContinuityVersionRef, group: ContinuityVersionRef[]) => group.some(item => isDeepStrictEqual(item, ref))
    return groups.every(group => input.refs.some(ref => matches(ref, group))) &&
      input.refs.every(ref => groups.some(group => matches(ref, group)) && (ref.kind === 'question' || this.verifyObject(ref)))
  }

  sources(topicId: string, limit: number) {
    this.assertTopic(topicId)
    const rows = this.db.prepare(`SELECT seq FROM events WHERE
      (type='question-canvas-updated' AND json_extract(payload,'$.topicId')=?) OR
      (type IN ('object-version-frozen','object-rollback') AND EXISTS (SELECT 1 FROM json_each(events.payload,'$.topicIds') WHERE value=?))
      ORDER BY seq DESC LIMIT ?`).all(topicId, topicId, reviewLimit(limit) * 8)
    const result: {seq: number; refs: ContinuityVersionRef[]}[] = []
    for (const row of rows) {
      const seq = Number(row.seq)
      const refs = this.refs(topicId, seq).slice(0, 16).filter(ref => ref.kind === 'question' || this.verifyObject(ref))
      if (refs.length) result.push({ seq, refs: refs.slice(0, 16) })
      if (result.length === limit) break
    }
    return result
  }
}
