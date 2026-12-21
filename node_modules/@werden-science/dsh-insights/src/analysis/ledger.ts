import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { isProxy } from 'node:util/types'
import { storageError } from '../blob-log.ts'
import { redactText } from '../redactor.ts'

export type AnalysisScope = 'micro' | 'macro'
export type AnalysisTarget = 'skill' | 'preset' | 'tool' | 'plugin_design'
export type ReviewStatus = 'running' | 'completed' | 'failed' | 'interrupted'
export type SuggestionStatus = 'pending' | 'drafting' | 'in_review' | 'adopted' | 'exported' | 'dismissed' | 'expired' | 'stale'
export type EvidenceTier = 'reusable_pattern' | 'needs_judgment' | 'one_off_candidate'

/** An immutable grant over committed numbered steps, (afterStep, throughStep]. */
export interface AnalysisWindow { traceId: string; afterStep: number; throughStep: number }
export interface AnalysisEvidence { traceId: string; stepNo: number; note?: string }
export interface AnalysisCandidate {
  targetKind: AnalysisTarget
  targetKey: string
  actionKind: string
  title: string
  summary: string
  rationale: string
  confidence: number
  baseFingerprint?: string
  evidence: readonly AnalysisEvidence[]
}
export interface AnalysisSuggestion extends AnalysisCandidate {
  suggestionId: string
  status: SuggestionStatus
  evidenceTier: EvidenceTier
  dismissedUntil: string | null
  expiresAt: string
  createdAt: string
  updatedAt: string
}
export interface AnalysisReview {
  reviewId: string
  scopeKind: AnalysisScope
  rootSessionId: string | null
  model: string
  windows: AnalysisWindow[]
  status: ReviewStatus
  tokenCost: number | null
  errorCode: string | null
  startedAt: string
  endedAt: string | null
}
export interface BeginReviewInput {
  scopeKind: AnalysisScope
  rootSessionId?: string
  model?: string
  windows: readonly AnalysisWindow[]
  dailyLimit: number
  now?: Date
}
export type BeginReviewResult = { ok: true; review: AnalysisReview } | {
  ok: false; reason: 'busy' | 'paused' | 'budget' | 'invalid-window' | 'no-model'
}
export interface ReviewState {
  consecutiveFailures: number
  paused: boolean
  lastReviewedAt: string | null
  reviewedThrough: Readonly<Record<string, number>>
}

export interface AnalysisPreparedWork { draft: unknown; base: unknown; backtest: unknown }
export interface AnalysisWork extends AnalysisPreparedWork { receipt?: unknown; rolledBack?: boolean }

const DAY = 86_400_000
const WORK_DOCUMENT_BYTES = 512 * 1024
const WORK_DOCUMENT_DEPTH = 32
const WORK_DOCUMENT_NODES = 32_768
const DRAFT_CREDITS = 5
const MAX_WINDOWS = 100
const MAX_CANDIDATES = 32
const MAX_EVIDENCE = 100
const OPEN = `('pending','drafting','in_review')`
const EFFECTIVE_STATUS = `CASE WHEN status IN ${OPEN} AND expires_at<=? THEN 'expired' ELSE status END`

// TelemetryStore owns the connection and its existing migrations. These additive tables use
// independent names, leave user_version alone, and are created atomically on first use.
const SCHEMA = `
  CREATE TABLE IF NOT EXISTS insight_reviews (
    review_id TEXT PRIMARY KEY, scope_kind TEXT NOT NULL CHECK(scope_kind IN ('micro','macro')),
    root_session_id TEXT, model TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('running','completed','failed','interrupted')),
    token_cost INTEGER, error_code TEXT, started_at TEXT NOT NULL, ended_at TEXT,
    CHECK ((scope_kind='micro' AND root_session_id IS NOT NULL) OR (scope_kind='macro' AND root_session_id IS NULL))
  );
  CREATE UNIQUE INDEX IF NOT EXISTS insight_one_running_review ON insight_reviews(status) WHERE status='running';
  CREATE TABLE IF NOT EXISTS insight_review_windows (
    review_id TEXT NOT NULL REFERENCES insight_reviews ON DELETE CASCADE,
    trace_id TEXT NOT NULL REFERENCES trace_sessions ON DELETE CASCADE,
    after_step INTEGER NOT NULL CHECK(after_step>=0), through_step INTEGER NOT NULL CHECK(through_step>after_step),
    PRIMARY KEY(review_id,trace_id)
  );
  CREATE INDEX IF NOT EXISTS insight_review_windows_trace ON insight_review_windows(trace_id,review_id);
  CREATE TABLE IF NOT EXISTS insight_review_state (
    root_session_id TEXT PRIMARY KEY, consecutive_failures INTEGER NOT NULL, last_reviewed_at TEXT
  );
  CREATE TABLE IF NOT EXISTS insight_review_watermarks (
    root_session_id TEXT NOT NULL, trace_id TEXT NOT NULL REFERENCES trace_sessions ON DELETE CASCADE,
    through_step INTEGER NOT NULL, PRIMARY KEY(root_session_id,trace_id)
  );
  CREATE TABLE IF NOT EXISTS insight_suggestions (
    suggestion_id TEXT PRIMARY KEY, target_kind TEXT NOT NULL CHECK(target_kind IN ('skill','preset','tool','plugin_design')),
    target_key TEXT NOT NULL, action_kind TEXT NOT NULL, title TEXT NOT NULL, summary TEXT NOT NULL,
    rationale TEXT NOT NULL, confidence REAL NOT NULL CHECK(confidence BETWEEN 0 AND 1), base_fingerprint TEXT,
    evidence_tier TEXT NOT NULL CHECK(evidence_tier IN ('reusable_pattern','needs_judgment','one_off_candidate')),
    status TEXT NOT NULL CHECK(status IN ('pending','drafting','in_review','adopted','exported','dismissed','expired','stale')),
    dismissed_until TEXT, expires_at TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS insight_open_target ON insight_suggestions(target_kind,target_key,action_kind) WHERE status IN ${OPEN};
  CREATE INDEX IF NOT EXISTS insight_target_history ON insight_suggestions(target_kind,target_key,action_kind,status,dismissed_until);
  CREATE TABLE IF NOT EXISTS insight_suggestion_reviews (
    suggestion_id TEXT NOT NULL REFERENCES insight_suggestions ON DELETE CASCADE,
    review_id TEXT NOT NULL REFERENCES insight_reviews ON DELETE CASCADE,
    PRIMARY KEY(suggestion_id,review_id)
  );
  CREATE INDEX IF NOT EXISTS insight_suggestion_source ON insight_suggestion_reviews(review_id,suggestion_id);
  CREATE TABLE IF NOT EXISTS insight_evidence_refs (
    suggestion_id TEXT NOT NULL REFERENCES insight_suggestions ON DELETE CASCADE,
    trace_id TEXT NOT NULL, step_no INTEGER NOT NULL, note TEXT,
    window_after INTEGER NOT NULL, window_through INTEGER NOT NULL,
    FOREIGN KEY(trace_id,step_no) REFERENCES trace_steps(trace_id,step_no) ON DELETE CASCADE,
    PRIMARY KEY(suggestion_id,trace_id,step_no)
  );
  CREATE INDEX IF NOT EXISTS insight_evidence_trace ON insight_evidence_refs(trace_id);
  CREATE TABLE IF NOT EXISTS insight_work (
    suggestion_id TEXT PRIMARY KEY NOT NULL REFERENCES insight_suggestions ON DELETE CASCADE,
    draft_json TEXT NOT NULL CHECK (json_valid(draft_json) AND octet_length(draft_json)<=${WORK_DOCUMENT_BYTES}),
    base_json TEXT NOT NULL CHECK (json_valid(base_json) AND octet_length(base_json)<=${WORK_DOCUMENT_BYTES}),
    backtest_json TEXT NOT NULL CHECK (json_valid(backtest_json) AND octet_length(backtest_json)<=${WORK_DOCUMENT_BYTES}),
    receipt_json TEXT CHECK (json_valid(receipt_json) AND octet_length(receipt_json)<=${WORK_DOCUMENT_BYTES}),
    rolled_back INTEGER NOT NULL DEFAULT 0 CHECK (rolled_back IN (0,1) AND (rolled_back=0 OR receipt_json IS NOT NULL))
  );
  CREATE TABLE IF NOT EXISTS insight_budget_ledger (
    utc_day TEXT PRIMARY KEY, calls INTEGER NOT NULL CHECK(calls>0)
  );
`

function timestamp(now = new Date()): string {
  if (!Number.isFinite(now.getTime())) throw storageError('INSIGHTS_INVALID_ANALYSIS_TIME', 'Invalid analysis timestamp')
  return now.toISOString()
}
function offset(now: string, ms: number): string { return new Date(Date.parse(now) + ms).toISOString() }
function count(value: unknown, min = 0): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min
}
function identity(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 256 && value.trim() === value && !/[\u0000-\u001f\u007f]/u.test(value) && redactText(value) === value
}
function prose(value: unknown, limit: number): string | undefined {
  if (typeof value !== 'string' || value.length > limit || !value.trim() || value.includes('\0')) return undefined
  const cleaned = redactText(value.trim())
  return cleaned.length <= limit ? cleaned : undefined
}
function isTarget(value: unknown): value is AnalysisTarget {
  return value === 'skill' || value === 'preset' || value === 'tool' || value === 'plugin_design'
}
function record(value: unknown): Record<string, unknown> | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
  const proto = Object.getPrototypeOf(value)
  if (proto !== Object.prototype && proto !== null) return undefined
  const entries = Object.entries(Object.getOwnPropertyDescriptors(value))
  if (entries.some(([, descriptor]) => !('value' in descriptor))) return undefined
  return Object.fromEntries(entries.map(([key, descriptor]) => [key, descriptor.value]))
}
/** Encode plain JSON without invoking hooks or silently coercing unsupported values. */
function workDocument(value: unknown): string | undefined {
  const parts: string[] = []
  let remainingBytes = WORK_DOCUMENT_BYTES
  let remainingNodes = WORK_DOCUMENT_NODES
  function append(part: string): boolean {
    remainingBytes -= Buffer.byteLength(part)
    if (remainingBytes < 0) return false
    parts.push(part)
    return true
  }
  function write(item: unknown, depth: number): boolean {
    if (--remainingNodes < 0 || depth > WORK_DOCUMENT_DEPTH) return false
    if (item === null || typeof item === 'boolean') return append(String(item))
    if (typeof item === 'number') return Number.isFinite(item) && append(String(item))
    if (typeof item === 'string') return item.length <= remainingBytes && append(JSON.stringify(item))
    if (typeof item !== 'object' || isProxy(item)) return false
    const list = Array.isArray(item)
    const prototype = Object.getPrototypeOf(item)
    if (list ? prototype !== Array.prototype : prototype !== null && prototype !== Object.prototype) return false
    const keys = Reflect.ownKeys(item)
    if (keys.length > remainingNodes + Number(list) || (list && keys.length !== item.length + 1)) return false
    if (!append(list ? '[' : '{')) return false
    let index = 0
    for (const key of keys) {
      if (list && key === 'length') continue
      if (typeof key !== 'string' || (list && key !== String(index))) return false
      const property = Object.getOwnPropertyDescriptor(item, key)
      if (!property?.enumerable || !('value' in property)) return false
      if (index++ > 0 && !append(',')) return false
      if (!list && (key.length > remainingBytes || !append(JSON.stringify(key)) || !append(':'))) return false
      if (!write(property.value, depth + 1)) return false
    }
    return append(list ? ']' : '}')
  }
  return write(value, 0) ? parts.join('') : undefined
}

function validate(value: unknown): AnalysisCandidate | undefined {
  const fields = record(value)
  if (!fields) return undefined
  const { targetKind, targetKey, actionKind, confidence, baseFingerprint } = fields
  if (!isTarget(targetKind) || !identity(targetKey) || !identity(actionKind) || typeof confidence !== 'number' ||
      !Number.isFinite(confidence) || confidence < 0.72 || confidence > 1 ||
      (baseFingerprint !== undefined && !identity(baseFingerprint))) return undefined
  const title = prose(fields.title, 240), summary = prose(fields.summary, 2048), rationale = prose(fields.rationale, 4096)
  if (!title || !summary || !rationale || !Array.isArray(fields.evidence) || !fields.evidence.length || fields.evidence.length > MAX_EVIDENCE) return undefined
  const refs: AnalysisEvidence[] = []
  for (const ref of fields.evidence) {
    const refFields = record(ref)
    if (!refFields || !identity(refFields.traceId) || !count(refFields.stepNo, 1)) return undefined
    const note = prose(refFields.note, 512)
    if (refFields.note !== undefined && note === undefined) return undefined
    refs.push({ traceId: refFields.traceId, stepNo: refFields.stepNo, ...(note === undefined ? {} : { note }) })
  }
  return { targetKind, targetKey, actionKind, title, summary, rationale, confidence,
    ...(baseFingerprint === undefined ? {} : { baseFingerprint }), evidence: refs }
}

/** Pure SQLite storage: no host calls, timers, model selection, or connection ownership. */
export class AnalysisLedger {
  #db: DatabaseSync

  constructor(db: DatabaseSync) {
    this.#db = db
    this.transaction(() => db.exec(`${SCHEMA}\nCREATE TABLE IF NOT EXISTS insight_analysis_controls (id INTEGER PRIMARY KEY CHECK(id=1), enabled INTEGER NOT NULL CHECK(enabled IN (0,1)));`))
  }

  private transaction<T>(body: () => T): T {
    const nested = this.#db.isTransaction
    this.#db.exec(nested ? 'SAVEPOINT insight_ledger' : 'BEGIN IMMEDIATE')
    try {
      const value = body()
      this.#db.exec(nested ? 'RELEASE insight_ledger' : 'COMMIT')
      return value
    } catch (error) {
      if (this.#db.isTransaction) {
        try { this.#db.exec(nested ? 'ROLLBACK TO insight_ledger; RELEASE insight_ledger' : 'ROLLBACK') } catch (rollback) {
          throw new AggregateError([error, rollback], 'Insights analysis rollback failed')
        }
      }
      throw error
    }
  }

  analysisOptIn(): boolean | undefined {
    const value = this.#db.prepare('SELECT enabled FROM insight_analysis_controls WHERE id=1').get()?.enabled
    return value === undefined ? undefined : value === 1
  }

  setAnalysisOptIn(enabled: boolean): void {
    this.#db.prepare('INSERT INTO insight_analysis_controls VALUES (1,?) ON CONFLICT(id) DO UPDATE SET enabled=excluded.enabled').run(Number(enabled))
  }

  beginReview(input: BeginReviewInput): BeginReviewResult {
    const { model, scopeKind, windows, rootSessionId, dailyLimit } = input
    if (!identity(model)) return { ok: false, reason: 'no-model' }
    if (!count(dailyLimit) || dailyLimit === 0) return { ok: false, reason: 'budget' }
    if ((scopeKind === 'micro' ? !identity(rootSessionId) : scopeKind !== 'macro' || rootSessionId !== undefined) ||
        !Array.isArray(windows) || !windows.length || windows.length > MAX_WINDOWS) return { ok: false, reason: 'invalid-window' }
    const now = timestamp(input.now)
    return this.transaction(() => {
      if (this.#db.prepare(`SELECT 1 FROM insight_reviews WHERE status='running'`).get()) return { ok: false, reason: 'busy' }
      const root = rootSessionId ?? null
      const state = root === null ? undefined : this.getReviewState(root)
      if (state?.paused) return { ok: false, reason: 'paused' }
      const traceQuery = this.#db.prepare(`SELECT s.root_session_id FROM trace_steps t JOIN trace_sessions s USING(trace_id)
        WHERE t.trace_id=? AND t.step_no=?`)
      const seen = new Set<string>()
      for (const window of windows) {
        if (!window || !identity(window.traceId) || seen.has(window.traceId) || !count(window.afterStep) ||
            !count(window.throughStep, window.afterStep + 1)) return { ok: false, reason: 'invalid-window' }
        const trace = traceQuery.get(window.traceId, window.throughStep)
        if (!trace || (root !== null && (trace.root_session_id !== root || window.afterStep < (state?.reviewedThrough[window.traceId] ?? 0))))
          return { ok: false, reason: 'invalid-window' }
        seen.add(window.traceId)
      }
      // Consume a call at admission; restarts and failures never replenish quota.
      if (!this.reserveBudget(dailyLimit, 1, now)) return { ok: false, reason: 'budget' }
      const reviewId = randomUUID()
      this.#db.prepare(`INSERT INTO insight_reviews (review_id,scope_kind,root_session_id,model,status,started_at)
        VALUES (?,?,?,?,'running',?)`).run(reviewId, scopeKind, root, model, now)
      const saveWindow = this.#db.prepare(`INSERT INTO insight_review_windows (review_id,trace_id,after_step,through_step) VALUES (?,?,?,?)`)
      for (const window of windows) saveWindow.run(reviewId, window.traceId, window.afterStep, window.throughStep)
      return { ok: true, review: this.getReview(reviewId)! }
    })
  }

  getReview(reviewId: string): AnalysisReview | undefined {
    const row = this.#db.prepare(`SELECT review_id AS reviewId, scope_kind AS scopeKind, root_session_id AS rootSessionId,
      model, status, token_cost AS tokenCost, error_code AS errorCode, started_at AS startedAt, ended_at AS endedAt
      FROM insight_reviews WHERE review_id=?`).get(reviewId)
    if (!row) return undefined
    const windows = this.#db.prepare(`SELECT trace_id AS traceId, after_step AS afterStep, through_step AS throughStep
      FROM insight_review_windows WHERE review_id=? ORDER BY trace_id`).all(reviewId) as unknown as AnalysisWindow[]
    return { ...row, windows } as unknown as AnalysisReview
  }

  private reserveBudget(dailyLimit: number, credits: number, at: string): boolean {
    if (!count(dailyLimit, credits)) return false
    const reserved = this.#db.prepare(`INSERT INTO insight_budget_ledger (utc_day,calls) VALUES (?,?)
      ON CONFLICT(utc_day) DO UPDATE SET calls=calls+excluded.calls WHERE calls<=?`)
      .run(at.slice(0, 10), credits, dailyLimit - credits)
    return Number(reserved.changes) > 0
  }

  /** Reserve one drafting call plus the four calls of a paired evaluation. */
  reserveDraftBudget(dailyLimit: number, now?: Date): boolean {
    return this.reserveBudget(dailyLimit, DRAFT_CREDITS, timestamp(now))
  }

  getDailyBudget(now?: Date): { utcDay: string; calls: number } {
    const utcDay = timestamp(now).slice(0, 10)
    const calls = this.#db.prepare('SELECT calls FROM insight_budget_ledger WHERE utc_day=?').get(utcDay)?.calls
    return { utcDay, calls: Number(calls ?? 0) }
  }

  getReviewState(rootSessionId: string): ReviewState {
    const row = this.#db.prepare('SELECT consecutive_failures, last_reviewed_at FROM insight_review_state WHERE root_session_id=?').get(rootSessionId)
    const marks = this.#db.prepare('SELECT trace_id, through_step FROM insight_review_watermarks WHERE root_session_id=?').all(rootSessionId)
    const consecutiveFailures = Number(row?.consecutive_failures ?? 0)
    return { consecutiveFailures, paused: consecutiveFailures >= 3, lastReviewedAt: (row?.last_reviewed_at ?? null) as string | null,
      reviewedThrough: Object.assign(Object.create(null) as Record<string, number>,
        Object.fromEntries(marks.map(mark => [mark.trace_id, mark.through_step]))) }
  }

  resetReviewFailures(rootSessionId: string): boolean {
    return Number(this.#db.prepare(`UPDATE insight_review_state SET consecutive_failures=0
      WHERE root_session_id=? AND consecutive_failures>0`).run(rootSessionId).changes) > 0
  }

  completeReview(reviewId: string, candidates: readonly unknown[], options: { tokenCost?: number; now?: Date } = {}):
  { accepted: AnalysisSuggestion[]; rejected: number } | null {
    const now = timestamp(options.now)
    if (!Array.isArray(candidates) || (options.tokenCost !== undefined && !count(options.tokenCost)))
      throw storageError('INSIGHTS_INVALID_ANALYSIS_RESULT', 'Invalid review completion metadata')
    return this.transaction(() => {
      const review = this.getReview(reviewId)
      if (review?.status !== 'running') return null
      this.expire(now)
      const accepted = new Set<string>()
      let rejected = Math.max(0, candidates.length - MAX_CANDIDATES)
      for (const item of candidates.slice(0, MAX_CANDIDATES)) {
        const candidate = validate(item)
        const id = candidate && this.admit(review, candidate, now)
        if (id) accepted.add(id)
        else rejected++
      }
      this.#db.prepare(`UPDATE insight_reviews SET status='completed', ended_at=?, token_cost=? WHERE review_id=?`).run(now, options.tokenCost ?? null, reviewId)
      if (review.rootSessionId !== null) {
        this.#db.prepare(`INSERT INTO insight_review_state VALUES (?,0,?)
          ON CONFLICT(root_session_id) DO UPDATE SET consecutive_failures=0, last_reviewed_at=excluded.last_reviewed_at`).run(review.rootSessionId, now)
        const mark = this.#db.prepare(`INSERT INTO insight_review_watermarks VALUES (?,?,?)
          ON CONFLICT(root_session_id,trace_id) DO UPDATE SET through_step=max(through_step,excluded.through_step)`)
        for (const window of review.windows) mark.run(review.rootSessionId, window.traceId, window.throughStep)
      }
      return { accepted: [...accepted].map(id => this.getSuggestion(id, options.now)!), rejected }
    })
  }

  failReview(reviewId: string, errorCode: string, now?: Date): boolean {
    const ended = timestamp(now)
    // Store a code, never arbitrary exception/LLM text.
    const safeCode = identity(errorCode) && /^[A-Z][A-Z0-9_]{0,95}$/.test(errorCode) ? errorCode : 'INSIGHTS_ANALYSIS_FAILED'
    return this.transaction(() => {
      const review = this.getReview(reviewId)
      if (review?.status !== 'running') return false
      this.#db.prepare(`UPDATE insight_reviews SET status='failed', ended_at=?, error_code=? WHERE review_id=?`).run(ended, safeCode, reviewId)
      if (review.rootSessionId !== null) this.#db.prepare(`INSERT INTO insight_review_state VALUES (?,1,?)
        ON CONFLICT(root_session_id) DO UPDATE SET consecutive_failures=consecutive_failures+1, last_reviewed_at=excluded.last_reviewed_at`).run(review.rootSessionId, ended)
      return true
    })
  }

  interruptReview(reviewId: string, now?: Date): boolean {
    return Number(this.#db.prepare(`UPDATE insight_reviews SET status='interrupted', ended_at=?
      WHERE review_id=? AND status='running'`).run(timestamp(now), reviewId).changes) > 0
  }

  interruptRunningReviews(now?: Date): number {
    return Number(this.#db.prepare(`UPDATE insight_reviews SET status='interrupted', ended_at=? WHERE status='running'`).run(timestamp(now)).changes)
  }

  private admit(review: AnalysisReview, candidate: AnalysisCandidate, now: string): string | undefined {
    // Both existence and the per-run grant are required. A real step from a different or later
    // trace window is no more admissible than an invented step.
    const windows = new Map(review.windows.map(window => [window.traceId, window]))
    const exists = this.#db.prepare('SELECT 1 FROM trace_steps WHERE trace_id=? AND step_no=?')
    for (const ref of candidate.evidence) {
      const window = windows.get(ref.traceId)
      if (!window || ref.stepNo <= window.afterStep || ref.stepNo > window.throughStep || !exists.get(ref.traceId, ref.stepNo)) return undefined
    }
    const { targetKind, targetKey, actionKind, title, summary, rationale, confidence, baseFingerprint } = candidate
    const key = [targetKind, targetKey, actionKind] as const
    const dismissed = this.#db.prepare(`SELECT 1 FROM insight_suggestions s
      WHERE target_kind=? AND target_key=? AND action_kind=? AND status='dismissed' AND dismissed_until>?
        AND (updated_at>? OR NOT EXISTS (
          SELECT 1 FROM insight_suggestion_reviews sr JOIN insight_reviews r USING(review_id)
          WHERE sr.suggestion_id=s.suggestion_id AND r.root_session_id=?
        )) LIMIT 1`).get(...key, now, offset(now, -DAY), review.rootSessionId)
    if (dismissed) return undefined
    const open = this.#db.prepare(`SELECT suggestion_id, confidence, status FROM insight_suggestions
      WHERE target_kind=? AND target_key=? AND action_kind=? AND status IN ${OPEN}`).get(...key)
    const id = (open?.suggestion_id ?? randomUUID()) as string
    if (review.rootSessionId !== null) {
      const inScope = this.#db.prepare(`SELECT DISTINCT sr.suggestion_id FROM insight_suggestion_reviews sr
        JOIN insight_reviews r USING(review_id) JOIN insight_suggestions s USING(suggestion_id)
        WHERE r.root_session_id=? AND s.status IN ${OPEN}`).all(review.rootSessionId)
      if (inScope.length >= 3 && !inScope.some(item => item.suggestion_id === id)) return undefined
    }
    if (!open) {
      this.#db.prepare(`INSERT INTO insight_suggestions (suggestion_id,target_kind,target_key,action_kind,title,summary,rationale,
        confidence,base_fingerprint,evidence_tier,status,expires_at,created_at,updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,'one_off_candidate','pending',?,?,?)`).run(id, ...key, title, summary, rationale,
        confidence, baseFingerprint ?? null, offset(now, 30 * DAY), now, now)
    } else if (open.status === 'pending' && confidence >= Number(open.confidence)) {
      this.#db.prepare(`UPDATE insight_suggestions SET title=?,summary=?,rationale=?,confidence=?,base_fingerprint=coalesce(?,base_fingerprint)
        WHERE suggestion_id=?`).run(title, summary, rationale, confidence, baseFingerprint ?? null, id)
    }
    this.#db.prepare('INSERT OR IGNORE INTO insight_suggestion_reviews VALUES (?,?)').run(id, review.reviewId)
    const add = this.#db.prepare(`INSERT OR IGNORE INTO insight_evidence_refs
      (suggestion_id,trace_id,step_no,note,window_after,window_through) VALUES (?,?,?,?,?,?)`)
    for (const ref of candidate.evidence) {
      const window = windows.get(ref.traceId)!
      add.run(id, ref.traceId, ref.stepNo, ref.note ?? null, window.afterStep, window.throughStep)
    }
    this.retier(id, now)
    return id
  }

  private retier(id: string, now: string): void {
    const rows = this.#db.prepare(`SELECT e.trace_id,e.window_after,e.window_through,s.topic_id
      FROM insight_evidence_refs e JOIN trace_sessions s USING(trace_id) WHERE e.suggestion_id=?
      ORDER BY e.trace_id,e.window_through,e.window_after`).all(id)
    const topics = new Set(rows.map(row => row.topic_id).filter(topic => topic !== null))
    // Greedy interval scheduling counts nonoverlapping grants without inflating the number
    // of independent windows when macro runs sample overlapping ranges from the same trace.
    const lastEnd = new Map<string, number>()
    let independent = 0
    for (const row of rows) {
      const traceId = row.trace_id as string
      if (Number(row.window_after) >= (lastEnd.get(traceId) ?? 0)) {
        independent++
        lastEnd.set(traceId, Number(row.window_through))
      }
    }
    const confidence = Number(this.#db.prepare('SELECT confidence FROM insight_suggestions WHERE suggestion_id=?').get(id)?.confidence)
    const tier: EvidenceTier = rows.length >= 15 && confidence >= 0.8 && (independent >= 3 || topics.size >= 2)
      ? 'reusable_pattern' : independent === 1 && rows.length < 15 ? 'one_off_candidate' : 'needs_judgment'
    this.#db.prepare('UPDATE insight_suggestions SET evidence_tier=?,updated_at=? WHERE suggestion_id=?').run(tier, now, id)
  }

  private expire(now: string): void {
    this.#db.prepare(`UPDATE insight_suggestions SET status='expired',updated_at=? WHERE status IN ${OPEN} AND expires_at<=?`).run(now, now)
  }

  getSuggestion(suggestionId: string, now?: Date): AnalysisSuggestion | undefined {
    const row = this.#db.prepare(`SELECT *,${EFFECTIVE_STATUS} AS effective_status FROM insight_suggestions WHERE suggestion_id=?`)
      .get(timestamp(now), suggestionId)
    if (!row) return undefined
    const evidence = this.#db.prepare(`SELECT trace_id,step_no,note FROM insight_evidence_refs WHERE suggestion_id=? ORDER BY trace_id,step_no`)
      .all(suggestionId).map(ref => ({ traceId: ref.trace_id as string, stepNo: ref.step_no as number,
        ...(typeof ref.note === 'string' ? { note: ref.note } : {}) }))
    return { suggestionId, evidence, status: row.effective_status as SuggestionStatus, evidenceTier: row.evidence_tier as EvidenceTier,
      targetKind: row.target_kind as AnalysisTarget, targetKey: row.target_key as string, actionKind: row.action_kind as string,
      title: row.title as string, summary: row.summary as string, rationale: row.rationale as string, confidence: row.confidence as number,
      ...(typeof row.base_fingerprint === 'string' ? { baseFingerprint: row.base_fingerprint } : {}),
      expiresAt: row.expires_at as string, dismissedUntil: row.dismissed_until as string | null,
      createdAt: row.created_at as string, updatedAt: row.updated_at as string }
  }

  listOpenSuggestions(limit = 20, now?: Date): AnalysisSuggestion[] {
    return this.selectSuggestions(`status IN ${OPEN}`, limit, now)
  }

  listSuggestions(options: { status?: SuggestionStatus; limit?: number; now?: Date } = {}): AnalysisSuggestion[] {
    return this.selectSuggestions('(? IS NULL OR status=?)', options.limit ?? 20, options.now, options.status ?? null, options.status ?? null)
  }

  private selectSuggestions(where: string, limit: number, now?: Date, ...args: (string | null)[]): AnalysisSuggestion[] {
    const at = new Date(timestamp(now))
    return this.#db.prepare(`SELECT suggestion_id FROM (
        SELECT suggestion_id, ${EFFECTIVE_STATUS} AS status, evidence_tier, updated_at FROM insight_suggestions
      ) WHERE ${where}
      ORDER BY (evidence_tier='reusable_pattern') DESC,updated_at DESC,suggestion_id LIMIT ?`)
      .all(at.toISOString(), ...args, count(limit, 1) ? Math.min(limit, 100) : 20).map(row => this.getSuggestion(row.suggestion_id as string, at)!)
  }

  dismissSuggestion(suggestionId: string, now?: Date): boolean {
    const at = timestamp(now)
    return Number(this.#db.prepare(`UPDATE insight_suggestions SET status='dismissed',dismissed_until=?,updated_at=?
      WHERE suggestion_id=? AND status IN ${OPEN} AND expires_at>?`).run(offset(at, 7 * DAY), at, suggestionId, at).changes) > 0
  }

  getWork(id: string): AnalysisWork | undefined {
    const row = this.#db.prepare(`SELECT draft_json,base_json,backtest_json,receipt_json,rolled_back
      FROM insight_work WHERE suggestion_id=?`).get(id)
    if (!row) return undefined
    return {
      draft: JSON.parse(row.draft_json as string) as unknown,
      base: JSON.parse(row.base_json as string) as unknown,
      backtest: JSON.parse(row.backtest_json as string) as unknown,
      ...(typeof row.receipt_json === 'string' ? { receipt: JSON.parse(row.receipt_json) as unknown } : {}),
      ...(row.rolled_back === 1 ? { rolledBack: true } : {}),
    }
  }

  /** Domain validation belongs to the caller. Persist its prepared documents and transition together. */
  savePrepared(id: string, data: AnalysisPreparedWork, now?: Date): boolean {
    if (!data || isProxy(data)) return false
    const fields = ['draft', 'base', 'backtest'].map(key => Object.getOwnPropertyDescriptor(data, key))
    const [draft, base, backtest] = fields.map(field => field && 'value' in field ? workDocument(field.value) : undefined)
    if (draft === undefined || base === undefined || backtest === undefined) return false
    const at = timestamp(now)
    return this.transaction(() => {
      const updated = this.#db.prepare(`UPDATE insight_suggestions SET status='in_review',updated_at=?
        WHERE suggestion_id=? AND status='pending' AND expires_at>?`).run(at, id, at)
      if (Number(updated.changes) === 0) return false
      this.#db.prepare(`INSERT INTO insight_work (suggestion_id,draft_json,base_json,backtest_json) VALUES (?,?,?,?)`)
        .run(id, draft, base, backtest)
      return true
    })
  }

  saveReceipt(id: string, receipt: unknown, now?: Date): boolean {
    const document = workDocument(receipt)
    if (document === undefined) return false
    const at = timestamp(now)
    return this.transaction(() => {
      const updated = this.#db.prepare(`UPDATE insight_suggestions SET status='adopted',updated_at=?
        WHERE suggestion_id=? AND status='in_review' AND expires_at>?
        AND EXISTS (SELECT 1 FROM insight_work WHERE suggestion_id=? AND receipt_json IS NULL)`).run(at, id, at, id)
      if (Number(updated.changes) === 0) return false
      this.#db.prepare(`UPDATE insight_work SET receipt_json=? WHERE suggestion_id=?`).run(document, id)
      return true
    })
  }

  /** The adopted receipt remains available after a successful rollback. */
  markRolledBack(id: string, now?: Date): boolean {
    return this.transaction(() => {
      const updated = this.#db.prepare(`UPDATE insight_work SET rolled_back=1
        WHERE suggestion_id=? AND receipt_json IS NOT NULL AND rolled_back=0
        AND EXISTS (SELECT 1 FROM insight_suggestions WHERE suggestion_id=? AND status='adopted')`).run(id, id)
      if (Number(updated.changes) === 0) return false
      this.#db.prepare(`UPDATE insight_suggestions SET updated_at=? WHERE suggestion_id=?`).run(timestamp(now), id)
      return true
    })
  }

  markSuggestion(suggestionId: string, expectedStatus: SuggestionStatus, nextStatus: SuggestionStatus, now?: Date): boolean {
    if (!['pending', 'drafting', 'in_review'].includes(expectedStatus) ||
        (!['stale', 'exported'].includes(nextStatus) &&
         !(expectedStatus === 'pending' && nextStatus === 'drafting') && !(expectedStatus === 'drafting' && nextStatus === 'in_review'))) return false
    const at = timestamp(now)
    return Number(this.#db.prepare(`UPDATE insight_suggestions SET status=?,updated_at=?
      WHERE suggestion_id=? AND status=? AND expires_at>?`).run(nextStatus, at, suggestionId, expectedStatus, at).changes) > 0
  }

  markStale(targetKind: AnalysisTarget, targetKey: string, currentFingerprint: string, now?: Date): number {
    const at = timestamp(now)
    return Number(this.#db.prepare(`UPDATE insight_suggestions SET status='stale',updated_at=?
      WHERE target_kind=? AND target_key=? AND base_fingerprint IS NOT NULL AND base_fingerprint<>?
      AND status IN ${OPEN} AND expires_at>?`).run(at, targetKind, targetKey, currentFingerprint, at).changes)
  }

  isTraceReferenced(traceId: string): boolean {
    return Boolean(this.#db.prepare(`SELECT 1 FROM insight_evidence_refs WHERE trace_id=?
      UNION ALL SELECT 1 FROM insight_review_windows w JOIN insight_reviews r USING(review_id)
      WHERE w.trace_id=? AND (r.status='running' OR EXISTS (
        SELECT 1 FROM insight_suggestion_reviews sr WHERE sr.review_id=w.review_id
      )) LIMIT 1`).get(traceId, traceId))
  }

  /** Call inside the same transaction as an explicit trace deletion. The review could have used
   * uncited window data in its free text, so revoke every suggestion it produced or merged. */
  onTraceDeletion(traceId: string): void {
    this.transaction(() => {
      this.#db.prepare(`DELETE FROM insight_suggestions WHERE suggestion_id IN (
        SELECT suggestion_id FROM insight_evidence_refs WHERE trace_id=?
        UNION SELECT sr.suggestion_id FROM insight_suggestion_reviews sr JOIN insight_review_windows w USING(review_id) WHERE w.trace_id=?
      )`).run(traceId, traceId)
      this.#db.prepare(`DELETE FROM insight_reviews WHERE review_id IN (SELECT review_id FROM insight_review_windows WHERE trace_id=?)`).run(traceId)
    })
  }

  /** Purge derived text/links without resetting the cost guard. Joins the telemetry transaction. */
  clearAnalysis(): void {
    this.transaction(() => this.#db.exec(`DELETE FROM insight_suggestions; DELETE FROM insight_reviews;
      DELETE FROM insight_review_state; DELETE FROM insight_review_watermarks;`))
  }
}
