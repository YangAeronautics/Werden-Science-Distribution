import { createHash, randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { ObjectDecisionAnswer, ObjectDecisionRecord, ObjectDecisionStatus } from '@werden-science/dsh-contracts'

/** Journal, not an outbox: neither a worker nor a reconnect may issue a decision. */
export const objectDecisionSchema = `
CREATE TABLE IF NOT EXISTS object_decisions (
  id TEXT PRIMARY KEY, session_id TEXT NOT NULL, topic_id TEXT NOT NULL, object_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending','declined','accepted','applying','applied','failed','conflict','unknown','expired')),
  digest TEXT NOT NULL, expires_at INTEGER NOT NULL, doc TEXT NOT NULL CHECK(json_valid(doc))
);
CREATE INDEX IF NOT EXISTS object_decisions_session ON object_decisions(session_id,topic_id,status);
CREATE UNIQUE INDEX IF NOT EXISTS object_decisions_once ON object_decisions(session_id,digest)
  WHERE status IN ('pending','accepted','applying');
`

type Proposal = Omit<ObjectDecisionRecord, 'id' | 'digest' | 'createdAt' | 'expiresAt' | 'status' | 'decidedAt' | 'decision' | 'decidedBy' | 'settledAt' | 'draftRevision' | 'reason'>
type ReceiptStamp = { id: string; digest: string; revision: number }
type Outcome = { status: 'applied'; draftRevision: number; reason?: string } | { status: 'conflict' | 'failed' | 'unknown'; reason: string }
const lifetime = 24 * 60 * 60 * 1000
function fail(code: string, message: string): never { throw new HarnessError(message, code) }

/** Hash every immutable, authority-bearing field, never acceptance state or a user-supplied hash. */
function hash(row: Proposal) {
  return createHash('sha256').update(JSON.stringify([
    row.sessionId, row.displaySessionId, row.topicId, row.objectId, row.action, row.expectedRevision,
    row.presetId, row.agentRevision, row.headRevision, row.origin, row.toolName, row.toolCall,
    row.authorization, row.version, row.documentHash, row.summary, row.payload,
  ])).digest('hex')
}
function decode(row: Record<string, unknown>): ObjectDecisionRecord {
  const value = JSON.parse(String(row.doc)) as ObjectDecisionRecord
  if (value.id !== row.id || value.displaySessionId !== row.session_id || value.sessionId !== value.displaySessionId ||
      value.topicId !== row.topic_id || value.objectId !== row.object_id || value.status !== row.status ||
      value.expiresAt !== row.expires_at || value.digest !== row.digest || hash(value) !== value.digest) {
    fail('DECISION_CORRUPT', '研究者决定记录校验失败，请核对数据根')
  }
  return value
}

export class SqlObjectDecisionStore {
  constructor(private readonly db: DatabaseSync, private readonly transact: <T>(fn: () => T) => T,
    private readonly invalidate: (sessionId: string, topicId: string) => void) {}

  private change(row: ObjectDecisionRecord, prior: ObjectDecisionStatus) {
    const result = this.db.prepare('UPDATE object_decisions SET doc=?,status=? WHERE id=? AND digest=? AND status=?')
      .run(JSON.stringify(row), row.status, row.id, row.digest, prior)
    if (result.changes !== 1) fail('DECISION_CONFLICT', '该建议状态已变化，请重新读取')
    this.invalidate(row.displaySessionId, row.topicId)
    return row
  }

  private expire(row: ObjectDecisionRecord) {
    if (row.status !== 'pending' || row.expiresAt > Date.now()) return row
    return this.transact(() => this.change({ ...row, status: 'expired', settledAt: Date.now(), reason: '建议已过期，需重新提议' }, 'pending'))
  }

  create(input: Proposal): ObjectDecisionRecord {
    if (!input.summary?.trim() || input.summary.length > 6000 || !input.payload || typeof input.payload !== 'object' ||
        Buffer.byteLength(JSON.stringify(input.payload)) > 128 * 1024 || input.sessionId !== input.displaySessionId ||
        !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0) fail('DECISION_INVALID', '建议缺少完整内容或超过大小限制')
    const digest = hash(input)
    return this.transact(() => {
      const prior = this.db.prepare(`SELECT * FROM object_decisions WHERE session_id=? AND digest=?
        AND status IN ('pending','accepted','applying')`).get(input.sessionId, digest)
      if (prior) {
        const found = this.expire(decode(prior))
        if (found.status !== 'expired') return found
      }
      const createdAt = Date.now()
      const row: ObjectDecisionRecord = { ...input, id: randomUUID(), digest, status: 'pending', createdAt, expiresAt: createdAt + lifetime }
      this.db.prepare('INSERT INTO object_decisions(id,session_id,topic_id,object_id,status,digest,expires_at,doc) VALUES (?,?,?,?,?,?,?,?)')
        .run(row.id, row.displaySessionId, row.topicId, row.objectId, row.status, digest, row.expiresAt, JSON.stringify(row))
      this.invalidate(row.displaySessionId, row.topicId)
      return row
    })
  }

  get(id: string, sessionId: string, topicId: string): ObjectDecisionRecord {
    const row = this.db.prepare('SELECT * FROM object_decisions WHERE id=? AND session_id=? AND topic_id=?').get(id, sessionId, topicId)
    if (!row) fail('DECISION_NOT_FOUND', '当前会话无此建议')
    return this.expire(decode(row))
  }

  pending(sessionId: string, topicId: string) {
    return this.db.prepare("SELECT * FROM object_decisions WHERE session_id=? AND topic_id=? AND status='pending' ORDER BY rowid")
      .all(sessionId, topicId).map(row => this.expire(decode(row))).filter(row => row.status === 'pending')
  }

  /** Revoke the target or any archived former/new report source even after remount. */
  revokeObject(objectId: string, topicId?: string) {
    const rows = this.db.prepare(`SELECT * FROM object_decisions WHERE status='pending' AND (? IS NULL OR topic_id=?)
      AND (object_id=? OR EXISTS (SELECT 1 FROM json_each(doc, '$.payload.sourceIds') refs WHERE refs.value=?))`)
      .all(topicId ?? null, topicId ?? null, objectId, objectId)
    for (const row of rows) this.change({ ...decode(row), status: 'expired', reason: '来源或对象的访问权限已撤销，需重新提议', settledAt: Date.now() }, 'pending')
  }

  /** Plugin disable (not host shutdown) invalidates old work, including across process restarts. */
  revoke(action: ObjectDecisionRecord['action']) {
    this.transact(() => {
      const pending = this.db.prepare("SELECT * FROM object_decisions WHERE status='pending' AND json_extract(doc,'$.action')=?").all(action)
      for (const item of pending) this.change({ ...decode(item), status: 'expired', reason: '处理能力已停用，需重新提议', settledAt: Date.now() }, 'pending')
    })
  }

  recent(sessionId: string, topicId: string) {
    return this.db.prepare("SELECT * FROM object_decisions WHERE session_id=? AND topic_id=? AND status!='pending' ORDER BY rowid DESC LIMIT 10")
      .all(sessionId, topicId).map(decode).reverse()
  }

  /** One synchronous admission point. Persist the owner's answer before any domain write. */
  admit(row: ObjectDecisionRecord, answer: ObjectDecisionAnswer) {
    const current = this.get(row.id, row.displaySessionId, row.topicId)
    if (current.digest !== answer.digest || current.expectedRevision !== answer.expectedRevision ||
        !['accept', 'decline'].includes(answer.decision) || (current.decision && current.decision !== answer.decision)) {
      fail('DECISION_CONFLICT', '建议内容或决定不一致，请重新核对')
    }
    if (current.status === 'expired') fail('DECISION_EXPIRED', '建议已过期，需重新提议')
    if (current.status !== 'pending') return { first: false, record: current }
    const declined = answer.decision === 'decline'
    const decidedAt = Date.now()
    const record = this.transact(() => this.change({ ...current, decision: answer.decision, decidedAt, decidedBy: 'owner',
      status: declined ? 'declined' : 'accepted', ...(declined ? { settledAt: decidedAt } : {}) }, 'pending'))
    return { first: true, record }
  }

  begin(row: ObjectDecisionRecord) {
    if (row.status !== 'accepted' || row.decision !== 'accept' || row.decidedBy !== 'owner') fail('DECISION_CONFLICT', '缺少研究者决定')
    return this.transact(() => this.change({ ...row, status: 'applying' }, 'accepted'))
  }

  settle(row: ObjectDecisionRecord, outcome: Outcome) {
    if (row.status !== 'applying' && row.status !== 'accepted') fail('DECISION_CONFLICT', '决定不在执行中')
    return this.transact(() => this.change({ ...row, ...outcome, settledAt: Date.now() }, row.status))
  }

  /** Called once on root open, after the object writer was constructed. No transaction spans file I/O. */
  recover(readStamp: (id: string) => ReceiptStamp | undefined) {
    const rows = this.db.prepare("SELECT * FROM object_decisions WHERE status IN ('accepted','applying') OR (status='pending' AND expires_at<=?)").all(Date.now())
    for (const raw of rows) {
      const row = decode(raw)
      if (row.status === 'pending') { this.expire(row); continue }
      if (row.status === 'accepted') { this.settle(row, { status: 'failed', reason: '写入前中断，请重新核对并提议' }); continue }
      let stamp: ReceiptStamp | undefined
      try { stamp = readStamp(row.objectId) } catch (cause) {
        if (cause instanceof Error && cause.name === 'AbortError') throw cause
        this.settle(row, { status: 'unknown', reason: '对象收据无法读取，请核对原稿；不会自动重试' })
        continue
      }
      if (stamp && stamp.id === row.id && stamp.digest === row.digest && stamp.revision === row.expectedRevision + 1) {
        this.settle(row, { status: 'applied', draftRevision: stamp.revision, reason: '已核对原稿写入，附加提案状态请另行核对' })
      } else this.settle(row, { status: 'unknown', reason: '写入中断且缺少对应收据，请核对原稿；不会自动重试' })
    }
  }
}
