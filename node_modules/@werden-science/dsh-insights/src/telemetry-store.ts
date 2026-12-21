import { createHash } from 'node:crypto'
import { closeSync, constants, openSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { AnalysisLedger } from './analysis/ledger.ts'
import { BlobLog, checkedDirectory, checkedFile, storageError, syncDirectory } from './blob-log.ts'
import { validateSettingsPatch, type InsightsSettingsPatch } from './config.ts'
import { CONTRIBUTION_SCHEMA, prepareContributionWriter, readContributionTurns, type ContributionTurn } from './contribution-turns.ts'
import { PAYLOAD_MAX_BYTES, preparePayload, redactText, sanitizePayload } from './redactor.ts'

export interface TraceStepInput {
  hostSeq?: number
  /** Stable namespaced key for non-host steps. */
  key?: string
  turn?: number
  kind: string
  payload?: unknown
  /** Only the host's explicitly public summary, not an inferred raw-provider reasoning field. */
  publicReasoning?: string
  summary?: string
  toolName?: string
  skillName?: string
  status?: string
  errorCode?: string
  degraded?: boolean
  degradedReason?: string
  durationMs?: number
  usage?: { tokensIn?: number; tokensOut?: number; cacheReadTokens?: number }
  createdAt?: string
}

export interface TraceSignalInput {
  kind: string
  severity: string
  scoreDelta: number
  metadata?: unknown
  hostSeq?: number
  key?: string
  createdAt?: string
}

export interface TraceBatch {
  sessionId: string
  topicId: string | null
  rootSessionId: string
  parentSessionId?: string | null
  depth: number
  presetId: string
  agentRevision?: number | null
  runtime?: string
  lastHostSeq?: number
  steps: readonly TraceStepInput[]
  signals?: readonly TraceSignalInput[]
  activityScore?: number
  frictionScore?: number
  createdAt?: string
}

export interface TraceSummary {
  traceId: string
  sessionId: string
  rootSessionId: string
  parentSessionId: string | null
  topicId: string | null
  depth: number
  presetId: string
  agentRevision: number | null
  runtime: string
  startedAt: string
  updatedAt: string
  pinned: boolean
  totalTurns: number
  totalSteps: number
  totalToolCalls: number
  toolErrorCount: number
  degradedCount: number
  guardHitCount: number
  /** Sums of known host readings only; null means no readings for the field. */
  tokensIn: number | null
  tokensOut: number | null
  cacheReadTokens: number | null
  activityScore: number
  frictionScore: number
}
export interface TraceDetail extends TraceSummary {
  steps: (Omit<TraceStepInput, 'publicReasoning' | 'key'> & { stepNo: number })[]
  signals: Omit<TraceSignalInput, 'key'>[]
  totalSignals: number
}
export interface TraceDetailOptions { metadataOnly?: boolean; afterStep?: number; limit?: number }
export interface TraceQuery {
  topicId?: string
  presetId?: string
  runtime?: string
  signalKind?: string
  minFriction?: number
  rootSessionId?: string
  /** Inclusive updatedAt range (ISO intervals). */
  from?: string
  to?: string
  query?: string
  offset?: number
  limit?: number
}
export interface CleanupOptions { retentionDays: number; maxDiskMb: number; now?: Date }
export interface CleanupResult { removed: number; diskBytes: number; overBudget: boolean }

type Row = Record<string, unknown>
interface TraceRow {
  trace_id: string; session_id: string; topic_id: string | null; root_session_id: string; parent_session_id: string | null
  depth: number; preset_id: string; agent_revision: number | null; runtime: string; activity_score: number; friction_score: number
  started_at: string; updated_at: string; pinned: number; total_turns: number; total_steps: number; blob_path: string; blob_end: number
  total_tool_calls: number; tool_error_count: number; degraded_count: number; guard_hit_count: number
  tokens_in: number | null; tokens_out: number | null; cache_read_tokens: number | null
}
interface Ref { offset: number; length: number; digest: string; stepNo: number }

const SCHEMA = `
  CREATE TABLE trace_sessions (
    trace_id TEXT PRIMARY KEY, session_id TEXT NOT NULL UNIQUE, topic_id TEXT, root_session_id TEXT NOT NULL,
    parent_session_id TEXT, depth INTEGER NOT NULL, preset_id TEXT NOT NULL, agent_revision INTEGER, runtime TEXT NOT NULL,
    started_at TEXT NOT NULL, updated_at TEXT NOT NULL, pinned INTEGER NOT NULL DEFAULT 0,
    total_turns INTEGER NOT NULL DEFAULT 0, total_steps INTEGER NOT NULL DEFAULT 0,
    total_tool_calls INTEGER NOT NULL DEFAULT 0, tool_error_count INTEGER NOT NULL DEFAULT 0,
    degraded_count INTEGER NOT NULL DEFAULT 0, guard_hit_count INTEGER NOT NULL DEFAULT 0,
    tokens_in INTEGER, tokens_out INTEGER, cache_read_tokens INTEGER,
    activity_score REAL NOT NULL DEFAULT 0, friction_score REAL NOT NULL DEFAULT 0,
    blob_path TEXT NOT NULL UNIQUE, blob_end INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX trace_recency ON trace_sessions(updated_at, trace_id);
  CREATE INDEX trace_by_topic ON trace_sessions(topic_id);
  CREATE TABLE trace_watermarks (session_id TEXT PRIMARY KEY, last_host_seq INTEGER NOT NULL, updated_at TEXT NOT NULL);
  CREATE TABLE trace_turns (
    trace_id TEXT NOT NULL REFERENCES trace_sessions ON DELETE CASCADE, turn_index INTEGER NOT NULL,
    start_seq INTEGER, end_seq INTEGER, PRIMARY KEY(trace_id, turn_index)
  );
  CREATE TABLE trace_steps (
    row_id INTEGER PRIMARY KEY, trace_id TEXT NOT NULL REFERENCES trace_sessions ON DELETE CASCADE,
    step_no INTEGER NOT NULL, host_seq INTEGER, source_key TEXT, turn_index INTEGER, kind TEXT NOT NULL,
    summary TEXT, tool_name TEXT, skill_name TEXT, status TEXT, error_code TEXT, degraded INTEGER NOT NULL,
    degraded_reason TEXT, duration_ms INTEGER, tokens_in INTEGER, tokens_out INTEGER, cache_read_tokens INTEGER,
    offset INTEGER NOT NULL, length INTEGER NOT NULL, digest TEXT NOT NULL,
    created_at TEXT NOT NULL, UNIQUE(trace_id, step_no), UNIQUE(trace_id, source_key)
  );
  CREATE VIRTUAL TABLE trace_steps_fts USING fts5(summary, tool_name, skill_name, content='trace_steps', content_rowid='row_id');
  INSERT INTO trace_steps_fts(trace_steps_fts, rank) VALUES ('secure-delete', 1);
  CREATE TRIGGER trace_steps_fts_insert AFTER INSERT ON trace_steps BEGIN
    INSERT INTO trace_steps_fts(rowid, summary, tool_name, skill_name) VALUES (new.row_id, new.summary, new.tool_name, new.skill_name);
  END;
  CREATE TRIGGER trace_steps_fts_delete AFTER DELETE ON trace_steps BEGIN
    INSERT INTO trace_steps_fts(trace_steps_fts, rowid, summary, tool_name, skill_name)
      VALUES ('delete', old.row_id, old.summary, old.tool_name, old.skill_name);
  END;
  CREATE TABLE trace_signals (
    signal_id INTEGER PRIMARY KEY, trace_id TEXT NOT NULL REFERENCES trace_sessions ON DELETE CASCADE,
    host_seq INTEGER, source_key TEXT, kind TEXT NOT NULL, severity TEXT NOT NULL, score_delta REAL NOT NULL,
    metadata_json TEXT, created_at TEXT NOT NULL, UNIQUE(trace_id, source_key)
  );
  CREATE INDEX trace_signal_kinds ON trace_signals(kind, trace_id);
  CREATE TABLE trace_pending_deletes (blob_path TEXT PRIMARY KEY);
`
const SETTINGS_SCHEMA = `
  CREATE TABLE trace_controls (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    overrides TEXT NOT NULL DEFAULT '{}',
    live_only INTEGER NOT NULL DEFAULT 0 CHECK (live_only IN (0, 1))
  );
  INSERT INTO trace_controls(id) VALUES (1);
  PRAGMA user_version=2;
`

function invalid(): never { throw storageError('INSIGHTS_INVALID_BATCH', 'Invalid insights batch metadata') }
function corrupt(): never { throw storageError('INSIGHTS_BLOB_CORRUPT', 'Committed insights payload is missing or damaged') }

function identity(value: string): string {
  if (typeof value !== 'string' || !value || value.length > 256 || !/^[\p{L}\p{N}_.:@+-]+$/u.test(value) || redactText(value) !== value) return invalid()
  return value
}
function instant(value?: string): string {
  const date = value === undefined ? new Date() : new Date(value)
  if (!Number.isFinite(date.getTime())) invalid()
  return date.toISOString()
}
function safeInt(value: number, min = 0): number {
  if (!Number.isSafeInteger(value) || value < min) return invalid()
  return value
}
function finite(value = 0): number {
  if (!Number.isFinite(value)) return invalid()
  return value
}
function scalar(value?: string, max = 240): string | null {
  if (typeof value !== 'string') return null
  return Array.from(redactText(value).replace(/\s+/g, ' ')).slice(0, max).join('')
}
function stepSummary(kind: string, payload: unknown): string | null {
  // Event collectors need not duplicate text for search. Use only sanitized projections here.
  const fields = payload && typeof payload === 'object' ? payload as Row : undefined
  if (kind === 'user' || kind === 'assistant_text' || kind === 'external_log')
    return scalar(typeof fields?.text === 'string' ? fields.text : typeof payload === 'string' ? payload : undefined)
  if (kind === 'tool_result') return scalar(typeof fields?.output === 'string' ? fields.output : undefined)
  return null
}
function digest(line: Buffer): string { return createHash('sha256').update(line).digest('hex') }
function keyOf(value?: string): string | null {
  if (value === undefined) return null
  if (typeof value !== 'string' || !value || value.length > 1024) return invalid()
  return createHash('sha256').update(value).digest('hex')
}
function traceSummary(row: TraceRow): TraceSummary {
  return {
    traceId: row.trace_id, sessionId: row.session_id, topicId: row.topic_id, rootSessionId: row.root_session_id,
    parentSessionId: row.parent_session_id, depth: row.depth, presetId: row.preset_id, agentRevision: row.agent_revision,
    runtime: row.runtime, pinned: row.pinned === 1, startedAt: row.started_at, updatedAt: row.updated_at,
    totalTurns: row.total_turns, totalSteps: row.total_steps, activityScore: row.activity_score, frictionScore: row.friction_score,
    totalToolCalls: row.total_tool_calls, toolErrorCount: row.tool_error_count, degradedCount: row.degraded_count, guardHitCount: row.guard_hit_count,
    tokensIn: row.tokens_in, tokensOut: row.tokens_out, cacheReadTokens: row.cache_read_tokens,
  }
}

// Precreate private regular files; SQLite opens its WAL/SHM itself with the same mode.
function localDb(path: string): DatabaseSync {
  for (const suffix of ['', '-wal', '-shm', '-journal']) checkedFile(path + suffix)
  if (!checkedFile(path)) {
    try { closeSync(openSync(path, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | (constants.O_NOFOLLOW ?? 0), 0o600)) } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
    checkedFile(path)
  }
  return new DatabaseSync(path)
}

/** Single writer across processes; SQLite owns and releases the lease on process death. */
export class TelemetryStore {
  private readonly db: DatabaseSync
  private readonly lease: DatabaseSync
  private readonly blob: BlobLog
  private readonly path: string
  private closed = false
  private readonly toolPayloadBytes: () => number

  constructor(root: string, options: { toolPayloadBytes?: number | (() => number) } = {}) {
    const budget = options.toolPayloadBytes
    const clamp = (value: number) => Math.min(safeInt(value, 1), PAYLOAD_MAX_BYTES)
    if (typeof budget === 'function') this.toolPayloadBytes = () => clamp(budget())
    else {
      const fixed = clamp(budget ?? PAYLOAD_MAX_BYTES)
      this.toolPayloadBytes = () => fixed
    }
    this.blob = new BlobLog(root)
    checkedDirectory(root, true)
    this.path = join(root, 'telemetry.db')
    this.lease = localDb(`${this.path}.writer`)
    let db: DatabaseSync | undefined
    try {
      try { this.lease.exec('BEGIN IMMEDIATE') } catch (error) {
        if ((error as { errcode?: number }).errcode !== 5) throw error
        throw storageError('INSIGHTS_WRITER_BUSY', 'Another insights writer owns this root')
      }
      this.db = db = localDb(this.path)
      const version = db.prepare('PRAGMA user_version').get()?.user_version
      if (version !== 0 && version !== 1 && version !== 2) throw storageError('INSIGHTS_UNSUPPORTED_SCHEMA', 'Unsupported insights schema version')
      if (version === 0) db.exec('PRAGMA auto_vacuum=INCREMENTAL')
      db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; PRAGMA secure_delete=ON')
      if (db.prepare('PRAGMA journal_mode').get()?.journal_mode !== 'wal') throw storageError('INSIGHTS_WAL_UNAVAILABLE', 'Insights requires SQLite WAL mode')
      this.transaction(() => {
        if (version === 0) this.db.exec(SCHEMA)
        if (version !== 2) this.db.exec(SETTINGS_SCHEMA)
        this.db.exec(CONTRIBUTION_SCHEMA)
      })
      syncDirectory(root)
      this.recover()
    } catch (error) {
      try { db?.close() } finally { this.lease.close() }
      throw error
    }
  }

  private transaction<T>(body: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = body()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      try { this.db.exec('ROLLBACK') } catch (rollback) {
        // Some I/O failures auto-roll back. Preserve the original error if rollback is already done.
        if (!(rollback instanceof Error && rollback.message.includes('no transaction'))) throw new AggregateError([error, rollback], 'Insights rollback failed')
      }
      throw error
    }
  }

  private recover(): void {
    const live = new Set<string>()
    for (const row of this.db.prepare('SELECT blob_path, blob_end FROM trace_sessions').iterate()) {
      const path = row.blob_path as string
      live.add(path)
      this.blob.reconcile(path, row.blob_end as number)
    }
    this.finishDeletes()
    for (const path of this.blob.knownPaths()) if (!live.has(path)) this.blob.delete(path)
  }

  private finishDeletes(): void {
    const forget = this.db.prepare('DELETE FROM trace_pending_deletes WHERE blob_path = ?')
    for (const row of this.db.prepare('SELECT blob_path FROM trace_pending_deletes').all()) {
      const path = row.blob_path as string
      this.blob.delete(path)
      forget.run(path)
    }
  }

  readControls(): { overrides: InsightsSettingsPatch; liveOnly: boolean } {
    const row = this.db.prepare('SELECT overrides, live_only FROM trace_controls WHERE id=1').get()
    if (!row || typeof row.overrides !== 'string' || row.live_only !== 0 && row.live_only !== 1)
      throw storageError('INSIGHTS_INVALID_SETTINGS', 'Invalid insights capture settings')
    try { return { overrides: validateSettingsPatch(JSON.parse(row.overrides)), liveOnly: row.live_only === 1 } } catch {
      throw storageError('INSIGHTS_INVALID_SETTINGS', 'Invalid insights capture settings')
    }
  }

  writeControls(patch: InsightsSettingsPatch, liveOnly: boolean): void {
    this.db.prepare('UPDATE trace_controls SET overrides=?, live_only=max(live_only, ?) WHERE id=1')
      .run(JSON.stringify(validateSettingsPatch(patch)), Number(liveOnly))
  }

  getWatermark(sessionId: string): number {
    return this.db.prepare('SELECT last_host_seq FROM trace_watermarks WHERE session_id = ?').get(sessionId)?.last_host_seq as number | undefined ?? -1
  }

  persist(batch: TraceBatch): string {
    const session = identity(batch.sessionId)
    const topic = batch.topicId == null ? null : identity(batch.topicId)
    const root = identity(batch.rootSessionId)
    const parent = batch.parentSessionId == null ? null : identity(batch.parentSessionId)
    const preset = identity(batch.presetId)
    const revision = batch.agentRevision == null ? null : safeInt(batch.agentRevision)
    const runtime = identity(batch.runtime ?? 'dsh-native')
    const depth = safeInt(batch.depth)
    if (depth > 2) invalid()
    const when = instant(batch.createdAt)
    const previous = this.getWatermark(session)
    const next = batch.lastHostSeq === undefined ? previous : Math.max(previous, safeInt(batch.lastHostSeq, -1))
    const accepts = (seq?: number) => {
      if (seq === undefined) return true
      safeInt(seq)
      if (seq > next) return invalid()
      return seq > previous
    }

    return this.transaction(() => {
      const existing = this.db.prepare('SELECT * FROM trace_sessions WHERE session_id = ?').get(session) as unknown as TraceRow | undefined
      if (existing && existing.topic_id !== topic) throw storageError('INSIGHTS_SCOPE_CHANGED', 'Insights session changed topic scope')
      const { traceId, path } = existing ? { traceId: existing.trace_id, path: existing.blob_path } : BlobLog.allocate(when)
      const hasStep = this.db.prepare('SELECT 1 FROM trace_steps WHERE trace_id = ? AND source_key = ?')
      const hasSignal = this.db.prepare('SELECT 1 FROM trace_signals WHERE trace_id = ? AND source_key = ?')
      const seenSteps = new Set<string>(), seenSignals = new Set<string>()
      const unseen = (key: string | null, seen: Set<string>, exists: typeof hasStep) => {
        if (key === null) return true
        if (seen.has(key) || exists.get(traceId, key)) return false
        seen.add(key)
        return true
      }
      const steps = batch.steps.filter(step => accepts(step.hostSeq) && unseen(keyOf(step.key), seenSteps, hasStep))
      const signals = (batch.signals ?? []).filter(signal => accepts(signal.hostSeq) && unseen(keyOf(signal.key), seenSignals, hasSignal))
      const changed = steps.length > 0 || signals.length > 0
      // Cursor-only batches do not recreate removed trajectories or create empty traces.
      if (next > previous) this.db.prepare(`INSERT INTO trace_watermarks VALUES (?, ?, ?) ON CONFLICT(session_id)
        DO UPDATE SET last_host_seq=excluded.last_host_seq, updated_at=excluded.updated_at`).run(session, next, when)
      if (!changed) return existing?.trace_id ?? ''

      if (!existing) this.db.prepare(`INSERT INTO trace_sessions(trace_id, session_id, topic_id, root_session_id, parent_session_id,
        depth, preset_id, agent_revision, runtime, started_at, updated_at, blob_path) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(traceId, session, topic, root, parent, depth, preset, revision, runtime, when, when, path)
      let stepNo = existing?.total_steps ?? 0
      let offset = existing?.blob_end ?? 0
      const start = offset
      const lines: Buffer[] = []
      let toolCalls = 0, toolErrors = 0, degradedCount = 0, guardHits = 0
      let tokensIn: number | null = null, tokensOut: number | null = null, cacheReadTokens: number | null = null
      const counter = (sum: number | null, reading?: number) => reading === undefined ? sum : safeInt((sum ?? 0) + safeInt(reading))
      const toolPayloadBytes = this.toolPayloadBytes()
      const recordFact = runtime === 'dsh-native' ? prepareContributionWriter(this.db) : undefined
      const insert = this.db.prepare(`INSERT INTO trace_steps(trace_id, step_no, host_seq, source_key, turn_index, kind,
        summary, tool_name, skill_name, status, error_code, degraded, degraded_reason, duration_ms,
        tokens_in, tokens_out, cache_read_tokens, offset, length, digest, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      const turn = this.db.prepare(`INSERT INTO trace_turns VALUES (?, ?, ?, ?) ON CONFLICT(trace_id, turn_index) DO UPDATE SET
        start_seq=coalesce(trace_turns.start_seq, excluded.start_seq), end_seq=coalesce(excluded.end_seq, trace_turns.end_seq)`)
      for (const step of steps) {
        const kind = identity(step.kind)
        const normalized = kind.toLowerCase().replace(/[^a-z]/g, '')
        const reasoning = kind === 'reasoning'
        if (!reasoning && /hidden|private|internal|replay|encrypted|reasoning|thinking|chainofthought|redacted|^analysis$/.test(normalized)) continue
        if (reasoning && typeof step.publicReasoning !== 'string') continue
        if (kind === 'tool_call' || kind === 'skill_load') toolCalls++
        if (kind === 'tool_result' && (step.status === 'error' || step.errorCode)) toolErrors++
        if (kind === 'tool_result' && step.degraded === true) degradedCount++
        if (kind === 'guard_block') guardHits++
        const usage = kind === 'assistant_text' || kind === 'external_run' ? step.usage : undefined
        if (usage) {
          tokensIn = counter(tokensIn, usage.tokensIn)
          tokensOut = counter(tokensOut, usage.tokensOut)
          cacheReadTokens = counter(cacheReadTokens, usage.cacheReadTokens)
        }
        const { safe, payload } = preparePayload(reasoning ? step.publicReasoning : step.payload,
          kind === 'tool_call' || kind === 'tool_result' || kind === 'skill_load' ? toolPayloadBytes : PAYLOAD_MAX_BYTES)
        const line = Buffer.from(JSON.stringify({ stepNo: ++stepNo, kind, payload }) + '\n')
        lines.push(line)
        const turnIndex = step.turn === undefined ? null : safeInt(step.turn)
        if (turnIndex !== null) turn.run(traceId, turnIndex, kind === 'turn_start' ? step.hostSeq ?? null : null, kind === 'turn_end' ? step.hostSeq ?? null : null)
        const inserted = insert.run(traceId, stepNo, step.hostSeq ?? null, keyOf(step.key), turnIndex, kind,
          reasoning ? scalar(step.publicReasoning) : scalar(step.summary) ?? stepSummary(kind, payload), reasoning ? null : scalar(step.toolName, 128),
          reasoning ? null : scalar(step.skillName, 128), reasoning ? null : scalar(step.status, 64),
          reasoning ? null : scalar(step.errorCode, 128), reasoning ? 0 : Number(step.degraded === true),
          reasoning ? null : scalar(step.degradedReason), reasoning || step.durationMs === undefined ? null : safeInt(step.durationMs),
          usage?.tokensIn ?? null, usage?.tokensOut ?? null, usage?.cacheReadTokens ?? null,
          offset, line.length, digest(line), step.createdAt === undefined ? when : instant(step.createdAt))
        if (turnIndex !== null && step.hostSeq !== undefined) recordFact?.(inserted.lastInsertRowid, step, safe)
        offset += line.length
      }
      const addSignal = this.db.prepare(`INSERT INTO trace_signals(trace_id, host_seq, source_key, kind, severity, score_delta, metadata_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      for (const signal of signals) addSignal.run(traceId, signal.hostSeq ?? null, keyOf(signal.key), identity(signal.kind), identity(signal.severity),
        finite(signal.scoreDelta), signal.metadata === undefined ? null : JSON.stringify(sanitizePayload(signal.metadata)),
        signal.createdAt === undefined ? when : instant(signal.createdAt))
      // Disk bytes precede the database COMMIT. An interrupted COMMIT is resolved by the persisted checkpoint, not by guessing.
      if (lines.length) this.blob.append(path, start, lines)
      this.db.prepare(`UPDATE trace_sessions SET blob_end=?, total_steps=?, total_turns=(SELECT count(*) FROM trace_turns WHERE trace_id=?),
        updated_at=max(updated_at, ?), activity_score=activity_score+?, friction_score=friction_score+?,
        total_tool_calls=total_tool_calls+?, tool_error_count=tool_error_count+?, degraded_count=degraded_count+?, guard_hit_count=guard_hit_count+?,
        tokens_in=coalesce(coalesce(tokens_in,0)+?,tokens_in), tokens_out=coalesce(coalesce(tokens_out,0)+?,tokens_out),
        cache_read_tokens=coalesce(coalesce(cache_read_tokens,0)+?,cache_read_tokens) WHERE trace_id=?`)
        .run(offset, stepNo, traceId, when, finite(batch.activityScore), finite(batch.frictionScore),
          toolCalls, toolErrors, degradedCount, guardHits, tokensIn, tokensOut, cacheReadTokens, traceId)
      return traceId
    })
  }

  listTraces(options: TraceQuery = {}): TraceSummary[] {
    const limit = Math.max(1, Math.min(200, safeInt(options.limit ?? 50)))
    const conditions: string[] = []
    const args: (string | number)[] = []
    for (const [column, value] of [['topic_id', options.topicId], ['preset_id', options.presetId], ['runtime', options.runtime], ['root_session_id', options.rootSessionId]] as const) {
      if (value !== undefined) { conditions.push(`s.${column}=?`); args.push(value) }
    }
    if (options.from !== undefined) { conditions.push('s.updated_at>=?'); args.push(instant(options.from)) }
    if (options.to !== undefined) { conditions.push('s.updated_at<=?'); args.push(instant(options.to)) }
    if (options.minFriction !== undefined) { conditions.push('s.friction_score>=?'); args.push(finite(options.minFriction)) }
    if (options.signalKind !== undefined) {
      conditions.push('EXISTS (SELECT 1 FROM trace_signals i WHERE i.trace_id=s.trace_id AND i.kind=?)'); args.push(options.signalKind)
    }
    if (options.query?.trim()) {
      // Literal words only, not the FTS query language or a wildcard expansion.
      const words = options.query.slice(0, 256).match(/[\p{L}\p{N}_]+/gu)?.slice(0, 20)
      if (!words?.length) return []
      conditions.push(`EXISTS (SELECT 1 FROM trace_steps_fts JOIN trace_steps t ON t.row_id=trace_steps_fts.rowid
        WHERE t.trace_id=s.trace_id AND trace_steps_fts MATCH ?)`)
      args.push(words.map(word => `"${word}"`).join(' AND '))
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''
    return this.db.prepare(`SELECT s.* FROM trace_sessions s ${where} ORDER BY s.updated_at DESC, s.trace_id LIMIT ? OFFSET ?`)
      .all(...args, limit, safeInt(options.offset ?? 0)).map(row => traceSummary(row as unknown as TraceRow))
  }

  getTrace(traceId: string, options: TraceDetailOptions = {}): TraceDetail | undefined {
    const row = this.db.prepare('SELECT * FROM trace_sessions WHERE trace_id=?').get(traceId) as unknown as TraceRow | undefined
    if (!row) return undefined
    const limit = options.limit === undefined ? -1 : Math.min(1000, safeInt(options.limit, 1))
    const rows = this.db.prepare('SELECT * FROM trace_steps WHERE trace_id=? AND step_no>? ORDER BY step_no LIMIT ?')
      .all(traceId, safeInt(options.afterStep ?? 0), limit)
    const steps: TraceDetail['steps'] = rows.map(info => ({
      stepNo: info.step_no as number, kind: info.kind as string,
      hostSeq: info.host_seq as number ?? undefined, turn: info.turn_index as number ?? undefined,
      summary: info.summary as string ?? undefined, toolName: info.tool_name as string ?? undefined,
      skillName: info.skill_name as string ?? undefined, status: info.status as string ?? undefined,
      errorCode: info.error_code as string ?? undefined, degraded: info.degraded === 1,
      degradedReason: info.degraded_reason as string ?? undefined, durationMs: info.duration_ms as number ?? undefined,
      createdAt: info.created_at as string,
    }))
    if (!options.metadataOnly && rows.length) {
      const refs = rows.map(s => ({ offset: s.offset, length: s.length, digest: s.digest, stepNo: s.step_no }) as Ref)
      let ix = 0
      for (const line of this.blob.read(row.blob_path, refs, row.blob_end)) {
        const step = steps[ix], ref = refs[ix++]
        if (!step || !ref || digest(line) !== ref.digest) corrupt()
        let decoded: Row
        try { decoded = JSON.parse(line.toString('utf8')) as Row } catch { return corrupt() }
        if (!decoded || decoded.kind !== step.kind || decoded.stepNo !== step.stepNo) corrupt()
        step.payload = decoded.payload
      }
    }
    const signals = this.db.prepare('SELECT * FROM trace_signals WHERE trace_id=? ORDER BY signal_id LIMIT ?').all(traceId, limit).map(s => ({
      kind: s.kind as string, severity: s.severity as string, scoreDelta: s.score_delta as number,
      hostSeq: s.host_seq as number ?? undefined, createdAt: s.created_at as string,
      ...(!options.metadataOnly && typeof s.metadata_json === 'string' ? { metadata: JSON.parse(s.metadata_json) as unknown } : {}),
    }))
    const totalSignals = this.db.prepare('SELECT count(*) AS total FROM trace_signals WHERE trace_id=?').get(traceId)?.total as number
    return { ...traceSummary(row), steps, signals, totalSignals }
  }

  hasTurn(traceId: string, turn: number): boolean {
    return Boolean(this.db.prepare('SELECT 1 FROM trace_turns WHERE trace_id=? AND turn_index=? AND end_seq IS NOT NULL').get(traceId, turn))
  }

  contributionTurns(limit: number): { rows: ContributionTurn[]; truncated: boolean } {
    return readContributionTurns(this.db, Math.min(safeInt(limit), 5000))
  }

  stats(from?: string) {
    const since = from === undefined ? '' : instant(from)
    const totals = this.db.prepare(`SELECT count(DISTINCT t.trace_id) AS traces,
      sum(t.kind='turn_end') AS turns, sum(t.kind IN ('tool_call','skill_load')) AS calls,
      sum(t.kind='guard_block') AS guardHits, sum(t.tokens_in) AS tokensIn, sum(t.tokens_out) AS tokensOut,
      sum(t.cache_read_tokens) AS cacheReadTokens, sum(t.tokens_in+t.tokens_out) AS totalTokens,
      count(t.tokens_in+t.tokens_out) AS completeUsageSamples
      FROM trace_steps t WHERE t.created_at>=?`).get(since)!
    const tools = this.db.prepare(`SELECT tool_name AS name, count(*) AS results,
      sum(status='error' OR error_code IS NOT NULL) AS errors, sum(degraded) AS degraded
      FROM trace_steps WHERE created_at>=? AND kind='tool_result' AND tool_name IS NOT NULL
      GROUP BY tool_name HAVING errors>0 OR degraded>0 ORDER BY errors+degraded DESC, name LIMIT 20`).all(since)
    const presets = this.db.prepare(`SELECT s.preset_id AS presetId, count(*) AS traces, sum(s.activity_score) AS activityScore,
      sum(s.friction_score) AS frictionScore FROM trace_sessions s WHERE s.updated_at>=?
      GROUP BY s.preset_id ORDER BY traces DESC, presetId LIMIT 100`).all(since)
    const skills = this.db.prepare(`SELECT skill_name AS name, count(*) AS calls FROM trace_steps
      WHERE created_at>=? AND kind='skill_load' AND skill_name IS NOT NULL GROUP BY skill_name ORDER BY calls DESC, name LIMIT 20`).all(since)
    return {
      traces: Number(totals.traces), turns: Number(totals.turns ?? 0), calls: Number(totals.calls ?? 0), guardHits: Number(totals.guardHits ?? 0),
      tokensIn: totals.tokensIn as number | null, tokensOut: totals.tokensOut as number | null,
      cacheReadTokens: totals.cacheReadTokens as number | null, totalTokens: totals.totalTokens as number | null,
      completeUsageSamples: Number(totals.completeUsageSamples), tools, presets, skills,
    }
  }

  pinTrace(traceId: string, pinned: boolean): boolean {
    return this.db.prepare('UPDATE trace_sessions SET pinned=? WHERE trace_id=?').run(Number(pinned), traceId).changes !== 0
  }

  private ledger?: AnalysisLedger

  analysis(): AnalysisLedger { return this.ledger ??= new AnalysisLedger(this.db) }

  deleteTrace(traceId: string): boolean {
    const ledger = this.analysis()
    const removed = this.transaction(() => {
      const path = this.db.prepare('SELECT blob_path FROM trace_sessions WHERE trace_id=?').get(traceId)?.blob_path
      if (typeof path !== 'string') return false
      this.db.prepare('INSERT INTO trace_pending_deletes VALUES (?)').run(path)
      ledger.onTraceDeletion(traceId)
      this.db.prepare('DELETE FROM trace_sessions WHERE trace_id=?').run(traceId)
      // Watermarks survive deletion to prevent cold replay from resurrecting old payloads.
      return true
    })
    this.finishDeletes()
    return removed
  }

  /** Clear all traces (including pins); cutoff, cascade deletes and blob tombstones commit together. */
  clearTraces(): { deleted: number } {
    const ledger = this.analysis()
    const deleted = this.transaction(() => {
      ledger.clearAnalysis()
      this.db.exec(`UPDATE trace_controls SET live_only=1 WHERE id=1;
        INSERT OR IGNORE INTO trace_pending_deletes SELECT blob_path FROM trace_sessions;`)
      // Preserve native/external watermarks independently of the trace row.
      return Number(this.db.prepare('DELETE FROM trace_sessions').run().changes)
    })
    // Complete tombstones and remove any blob orphan left by an earlier failed append.
    this.recover()
    this.checkpointSize(true)
    return { deleted }
  }

  cleanup(options: CleanupOptions): CleanupResult {
    const now = options.now?.getTime() ?? Date.now()
    const cutoff = instant(new Date(now - finite(options.retentionDays) * 86_400_000).toISOString())
    const budget = finite(options.maxDiskMb) * 1024 * 1024
    if (options.retentionDays < 0 || budget < 0) invalid()
    // Also clear a failed append/orphan from an earlier batch in this process, before measuring disk use.
    this.recover()
    let removed = 0
    const ledger = this.analysis()
    const candidates = this.db.prepare('SELECT trace_id, updated_at FROM trace_sessions WHERE pinned=0 ORDER BY updated_at, trace_id').all()
      .filter(item => !ledger.isTraceReferenced(item.trace_id as string))
    for (const item of candidates) if ((item.updated_at as string) < cutoff && this.deleteTrace(item.trace_id as string)) removed++
    let diskBytes = this.checkpointSize(removed > 0)
    for (const item of candidates) {
      if (diskBytes <= budget) break
      if ((item.updated_at as string) >= cutoff && this.deleteTrace(item.trace_id as string)) {
        removed++
        diskBytes = this.checkpointSize(true)
      }
    }
    return { removed, diskBytes, overBudget: diskBytes > budget }
  }

  private checkpointSize(reclaim: boolean): number {
    if (reclaim) {
      // Incremental vacuum may release only one group at a time; cap janitor maintenance work.
      for (let i = 0; i < 64 && Number(this.db.prepare('PRAGMA freelist_count').get()?.freelist_count) > 0; i++)
        this.db.exec('PRAGMA incremental_vacuum(128)')
    }
    this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
    let bytes = 0
    for (const suffix of ['', '-wal', '-shm', '-journal', '.writer', '.writer-journal']) bytes += checkedFile(this.path + suffix)?.size ?? 0
    // Under the lease, recover() removed any preexisting orphan and append() will rewind failed batches on reuse.
    for (const row of this.db.prepare('SELECT blob_end FROM trace_sessions').iterate()) bytes += row.blob_end as number
    return bytes
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    try { this.db.close() } finally { this.lease.close() }
  }
}
