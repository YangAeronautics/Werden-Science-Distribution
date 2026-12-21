import type { ObjectKind } from './objects.ts'

type Fields = Record<string, unknown>
const fields = (v: unknown): Fields => v && typeof v === 'object' && !Array.isArray(v) ? v as Fields : {}
const rows = (v: unknown): Fields[] => Array.isArray(v) ? v.map(fields) : []
const na = { status: 'na', note: '' }
const pendingAudit = { auditorAgentId: 'werden-audit-referee', overallStatus: 'pending', checks: {
  dataLeakage: na, metricSemantics: na, alignmentAndEdgeCases: na, formulaVsCode: na, conversionPenaltyChecks: [],
} }

/** Generic changes may preserve, but never issue, replace or delete a domain decision.
 * Compare projections from BOTH sides, including versions without a document. */
export function protectedObjectState(kind: ObjectKind, value: unknown) {
  const d = fields(value)
  switch (kind) {
    case 'figure': return d.qualityAudit ?? {}
    case 'table':
      return {
        sourceMode: d.sourceMode ?? null,
        provenance: fields(d.provenance),
        columns: rows(d.columns),
        rows: d.sourceMode === 'script_generated' ? rows(d.rows) : [],
      }
    case 'dataset': return { splitManifest:d.splitManifest ?? null, qualityAudit:d.qualityAudit ?? {duplicateCount:0,warnings:[]},
      ...(fields(d.splitManifest).scan ? { storage: d.storage } : {}) }
    case 'survey': {
      const insights = fields(fields(d.cognition).insights)
      const decisions = (list:unknown) => rows(list).filter(r=>r.ownership !== 'ai_suggested')
      return { citationAudit:d.citationAudit ?? null, contradictions:decisions(insights.contradictions), opportunities:decisions(insights.opportunities) }
    }
    case 'idea': {
      const stage = fields(d.context).stage
      return { scorecards: rows(d.scorecards), iterations: rows(d.iterations), selected: rows(d.selected),
        stage: stage && stage !== 'diverging' ? stage : null,
        adjudicatedCandidates: rows(d.candidates).filter(r => r.status !== 'raw') }
    }
    case 'experiment': {
      const p = fields(d.protocol), lock = fields(p.lock), chain = fields(d.evidenceChain)
      return { protocol: lock.locked === true ? p : null, lock: lock.locked || lock.lockedAt || lock.protocolHash || rows(lock.postLockAmendments).length ? lock : null,
        runs: rows(d.runs), resultTables: rows(d.resultTables), claims: rows(chain.claims), audit: chain.evalIntegrityAudit ?? pendingAudit,
        verdict: chain.finalVerdict ?? { status: 'pending', summary: '' } }
    }
    case 'manuscript':
      return { audit: d.preSubmissionAudit ?? null, auditOutdated: d.auditOutdated ?? false, decisions: rows(d.meaningRiskDiffs),
        spawned: rows(d.rebuttalRounds).flatMap(round => rows(round.reviewers).flatMap(reviewer => rows(reviewer.concerns).filter(c => c.spawnedExperimentObjectId).map(c => [round.roundId, reviewer.reviewerId, c.id, c.spawnedExperimentObjectId]))) }
    default: return null
  }
}
