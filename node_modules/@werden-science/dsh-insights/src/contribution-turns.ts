import type { DatabaseSync } from 'node:sqlite'
import type { TraceStepInput } from './telemetry-store.ts'

/** Local owner metadata only. Native capture never invents a live state from an unclosed turn. */
export interface ContributionTurn {
  sessionId: string
  turn: number
  startedAt: number
  durationMs: number | null
  status: 'completed' | 'failed' | 'interrupted' | 'unknown'
  model: string | null
  tokensIn: number | null
  tokensOut: number | null
  verifiedAnchors: number | null
  deliverables: number | null
  objectId: string | null
  degradedReason: string | null
}

// Like the analysis ledger, this is additive to v2. Pre-existing steps remain readable without
// reopening JSONL, backfilling through the host or claiming their unindexed outcome was success.
export const CONTRIBUTION_SCHEMA = `
  CREATE TABLE IF NOT EXISTS trace_contribution_facts (
    row_id INTEGER PRIMARY KEY REFERENCES trace_steps(row_id) ON DELETE CASCADE,
    outcome TEXT CHECK(outcome IN ('completed','failed','interrupted')),
    model TEXT, object_id TEXT, verified INTEGER CHECK(verified > 0), published INTEGER CHECK(published IN (0,1))
  );
  CREATE INDEX IF NOT EXISTS trace_contribution_latest ON trace_steps(created_at DESC, row_id DESC) WHERE kind='turn_start';
  CREATE INDEX IF NOT EXISTS trace_contribution_events ON trace_steps(trace_id, host_seq);
`

const fields = (data: unknown): Record<string, unknown> =>
  data && typeof data === 'object' && !Array.isArray(data) ? data as Record<string, unknown> : {}
const modelId = (value: unknown): value is string => typeof value === 'string' &&
  /^[\p{L}\p{N}_.@+-][\p{L}\p{N}_.:@+-]{0,127}(?:\/[\p{L}\p{N}_.:@+-]+)*$/u.test(value) && value.length <= 256
const positive = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0

function terminal(outcome: unknown): ContributionTurn['status'] | null {
  switch (outcome) {
    case 'completed': return 'completed'
    case 'error': case 'blocked': return 'failed'
    case 'aborted': case 'interrupted': case 'max-tokens': return 'interrupted'
    default: return null
  }
}

/** Called only for admitted host steps in the same transaction as their cursor and trace_steps row. */
export function prepareContributionWriter(db: DatabaseSync) {
  const insert = db.prepare(`INSERT INTO trace_contribution_facts(row_id,outcome,model,object_id,verified,published)
    VALUES (?,?,?,?,?,?)`)
  return (rowId: number | bigint, step: TraceStepInput, sanitized: unknown) => {
    const data = fields(sanitized)
    if (step.kind === 'turn_end') {
      const status = terminal(data.outcome)
      if (status) insert.run(rowId, status, null, null, null, null)
    } else if (step.kind === 'assistant_text') {
      if (!modelId(data.model) || data.provider != null && !modelId(data.provider)) return
      const model = data.provider ? `${data.provider}/${data.model}` : data.model
      insert.run(rowId, null, model, null, null, null)
    } else if (step.kind === 'tool_result' && step.status === 'ok' && !step.errorCode && !step.degraded) {
      // The collector attaches toolName only after consuming the same-turn tool/call by callId.
      // Only the producing tools' presentationMeta contracts attest to an audit; not output text,
      // a citation in a message, a draft, an anchor inventory or a generic artifact card.
      const meta = fields(data.presentationMeta)
      const id = meta.objectId
      if (typeof id !== 'string' || !/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(id) || meta.degraded === true) return
      if (step.toolName === 'werden_survey_report_write' && meta.kind === 'artifact' && meta.artifactType === 'survey-report' &&
        meta.deliverableKind === 'survey' && meta.address === `werden:survey/${id}` && positive(meta.version) &&
        positive(meta.verifiedCount) && meta.verifiedCount === meta.checked && !meta.degradedReason)
        insert.run(rowId, null, null, id, meta.verifiedCount, 1)
      if (step.toolName === 'werden_evidence_audit' && meta.variant === 'audit' && positive(meta.passedClaims) &&
        meta.passedClaims === meta.checkedClaims && meta.checked === meta.passedClaims)
        insert.run(rowId, null, null, id, meta.passedClaims, 0)
    }
  }
}

// Limit by turn before aggregating, not by trace, tool or timestamp bucket. The durable host
// sequence bounds also work across persists. Feedback steps and external runs have no such pair.
const QUERY = `
  WITH latest AS MATERIALIZED (
    SELECT a.row_id, a.trace_id, a.turn_index, a.created_at, s.session_id, t.start_seq, t.end_seq,
      e.duration_ms, e.created_at AS ended_at, coalesce(f.outcome, CASE WHEN e.error_code IS NOT NULL THEN 'failed' ELSE 'unknown' END) AS status
    FROM trace_steps a
    JOIN trace_turns t ON t.trace_id=a.trace_id AND t.turn_index=a.turn_index AND t.start_seq=a.host_seq
    JOIN trace_sessions s ON s.trace_id=t.trace_id AND s.runtime='dsh-native'
    JOIN trace_steps e ON e.trace_id=t.trace_id AND e.host_seq=t.end_seq AND e.turn_index=t.turn_index AND e.kind='turn_end'
    LEFT JOIN trace_contribution_facts f ON f.row_id=e.row_id
    WHERE a.kind='turn_start' AND t.start_seq<t.end_seq AND NOT EXISTS (
      SELECT 1 FROM trace_steps b WHERE b.trace_id=t.trace_id AND b.host_seq>t.start_seq AND b.host_seq<t.end_seq
        AND b.kind IN ('turn_start','turn_end'))
    ORDER BY a.created_at DESC, a.row_id DESC LIMIT ?
  ), observed AS (
    SELECT l.row_id, p.kind, p.host_seq, p.degraded, p.tokens_in, p.tokens_out, f.model, f.object_id, f.verified, f.published
    FROM latest l JOIN trace_steps p ON p.trace_id=l.trace_id AND p.turn_index=l.turn_index
      AND p.host_seq>l.start_seq AND p.host_seq<l.end_seq AND p.kind IN ('assistant_text','tool_result')
    LEFT JOIN trace_contribution_facts f ON f.row_id=p.row_id
  ), readings AS (
    SELECT row_id, max(degraded) AS degraded,
      CASE WHEN count(model)=sum(kind='assistant_text') AND min(model)=max(model) THEN min(model) END AS model,
      CASE WHEN count(tokens_in+tokens_out)=sum(kind='assistant_text') THEN sum(tokens_in) END AS tokens_in,
      CASE WHEN count(tokens_in+tokens_out)=sum(kind='assistant_text') THEN sum(tokens_out) END AS tokens_out
    FROM observed GROUP BY row_id
  ), ranked AS (
    SELECT *, row_number() OVER (PARTITION BY row_id,object_id ORDER BY published DESC,host_seq DESC) AS priority
    FROM observed WHERE object_id IS NOT NULL
  ), audited AS (
    SELECT row_id, sum(verified) AS verified, nullif(sum(published),0) AS published,
      CASE WHEN count(*)=1 THEN min(object_id) END AS object_id
    FROM ranked WHERE priority=1 GROUP BY row_id
  )
  SELECT l.session_id, l.turn_index, l.created_at, l.ended_at, l.duration_ms, l.status,
    r.model, r.tokens_in, r.tokens_out, r.degraded, a.verified, a.published, a.object_id
  FROM latest l LEFT JOIN readings r USING(row_id) LEFT JOIN audited a USING(row_id)
  ORDER BY l.created_at DESC, l.row_id DESC
`

export function readContributionTurns(db: DatabaseSync, limit: number): {rows: ContributionTurn[]; truncated: boolean} {
  const result = db.prepare(QUERY).all(limit + 1)
  const rows = result.slice(0, limit).map((row): ContributionTurn => {
    const startedAt = Date.parse(row.created_at as string)
    const elapsed = Date.parse(row.ended_at as string) - startedAt
    return {
      sessionId: row.session_id as string, turn: row.turn_index as number, startedAt,
      durationMs: (row.duration_ms as number | null) ?? (elapsed >= 0 ? elapsed : null),
      status: row.status as ContributionTurn['status'], model: row.model as string | null,
      tokensIn: row.tokens_in as number | null, tokensOut: row.tokens_out as number | null,
      verifiedAnchors: row.verified as number | null, deliverables: row.published as number | null,
      objectId: row.object_id as string | null,
      degradedReason: row.status === 'unknown' ? 'TURN_OUTCOME_UNAVAILABLE' : row.degraded ? 'TOOL_DEGRADED' : null,
    }
  })
  return {rows, truncated: result.length > limit}
}
