/**
 * Clean-room Protocol v3 sketch scoring, dual-filtered step credit,
 * hollow-leaf credit collapse with `by_contra` vacuum protection (`false_leaf` / `untestable`),
 * deterministic 11-class Lean error classification, and P7 un-audited inference guard.
 *
 * Architectural provenance: inspired by `openmathmodel/open-math-harness@687f2a20`
 * `program-files/lean/src/sketch.rs` + `interfaces/discovery/src/scoring.rs` (Apache-2.0).
 */

import type { AuditedVerdict, EvidenceClass, VerificationTier } from '@werden-science/dsh-contracts'

export const SCORING_PROTOCOL_VERSION = 3 as const
export const SCORE_SOLVED = 1.0
export const SCORE_COMPLETE_UNVERIFIED = 0.9
export const SCORE_SORRIES_BASE = 0.5
export const SCORE_SORRIES_SPAN = 0.4
export const SCORE_ERRORS = 0.05
export const SCORE_INVALID = 0.0
export const MAX_CREDIT_FRACTION = 0.999
export const REPAIRABLE_MAX_ERRORS = 3

export type SketchVerdict = 'invalid' | 'errors' | 'sorries' | 'complete'

/** Context of an open `sorry` leaf used for `by_contra` vacuum protection. */
export type OpenLeafContext = 'normal' | 'false_leaf' | 'untestable'

export interface ClosedStepObservation {
  readonly label?: string
  /** True when baseline automation (`omega`/`linarith`/`simp`/`decide`) closes this step directly. */
  readonly trivialByBaseline: boolean
  /** True when unused-variable linter confirms this step is consumed by subsequent proof steps. */
  readonly consumedByProof: boolean
}

export interface OpenLeafObservation {
  readonly label?: string
  /** True when `H : <leaf> ⊢ <original_goal>` is closed immediately by baseline automation. */
  readonly hollowByBaseline: boolean
  /** `false_leaf` / `untestable` enables `by_contra` vacuum protection so vacuous `False ⊢ Goal` does not false-collapse credit. */
  readonly context?: OpenLeafContext
}

export interface SketchCredit {
  /** Number of non-trivial, consumed closed sub-proofs (`C`). */
  readonly closed: number
  /** Number of remaining open `sorry` leaves (`L`). */
  readonly open: number
  /** True if any testable normal open leaf is hollow (restates/trivially implies the target theorem). */
  readonly hollow: boolean
  /** Optional count of closed steps rejected by the baseline-automation or unused-variable dual filter. */
  readonly filteredSteps?: number
  /** Optional count of leaves protected from false hollow collapse under `by_contra` (`false_leaf` / `untestable`). */
  readonly vacuumProtectedLeaves?: number
}

/**
 * Evaluate Protocol v3 structured step/leaf observations into canonical `SketchCredit`:
 * - Closed step contributes to `C` iff `!trivialByBaseline && consumedByProof`.
 * - Open leaf triggers hollow collapse iff `hollowByBaseline && context === 'normal'`
 *   (`false_leaf` and `untestable` are vacuum-protected against `by_contra` false positives).
 */
export function evaluateSketchCredit(input: {
  readonly steps: readonly ClosedStepObservation[]
  readonly leaves: readonly OpenLeafObservation[]
}): SketchCredit {
  let closed = 0
  let filteredSteps = 0
  for (const step of input.steps) {
    if (!step.trivialByBaseline && step.consumedByProof) closed += 1
    else filteredSteps += 1
  }

  let hollow = false
  let vacuumProtectedLeaves = 0
  for (const leaf of input.leaves) {
    const ctx: OpenLeafContext = leaf.context ?? 'normal'
    if (leaf.hollowByBaseline) {
      if (ctx === 'false_leaf' || ctx === 'untestable') {
        vacuumProtectedLeaves += 1
      } else {
        hollow = true
      }
    }
  }

  return {
    closed,
    open: input.leaves.length,
    hollow,
    filteredSteps,
    vacuumProtectedLeaves,
  }
}

export const LEAN_ERROR_CLASSES = Object.freeze([
  'timeout',
  'syntax',
  'unsolved_goals',
  'unknown_name',
  'no_goals',
  'synth_failed',
  'rewrite_failed',
  'automation_failed',
  'type_mismatch',
  'tactic_misapplied',
  'other',
] as const)

export type LeanErrorClass = (typeof LEAN_ERROR_CLASSES)[number]

export interface AuditedMathVerdict extends AuditedVerdict {
  readonly protocolVersion: typeof SCORING_PROTOCOL_VERSION
  readonly tier: VerificationTier
  readonly evidenceClass: EvidenceClass
  readonly verdict: SketchVerdict
  readonly credit?: SketchCredit
  readonly errorClasses?: readonly LeanErrorClass[]
  readonly repairable?: boolean
}

export function creditFraction(credit: SketchCredit): number {
  const closed = Math.max(0, Math.trunc(credit.closed))
  const open = Math.max(0, Math.trunc(credit.open))
  if (credit.hollow || closed + open === 0) return 0
  return closed / (closed + open)
}

/**
 * Deterministic Protocol v3 score rounded to 4 decimals:
 * - `complete` + `verified === true` => 1.0
 * - `complete` + unverified => 0.9 (never reaches 1.0 without kernel verification)
 * - `sorries` => 0.5 + 0.4 * min(0.999, C/(C+L)); collapses to 0.5 if `hollow === true`
 * - `errors` => 0.05
 * - `invalid` => 0.0
 */
export function scoreSketch(verdict: SketchVerdict, verified: boolean, credit?: SketchCredit): number {
  let raw: number
  switch (verdict) {
    case 'complete':
      raw = verified ? SCORE_SOLVED : SCORE_COMPLETE_UNVERIFIED
      break
    case 'sorries': {
      const frac = credit ? Math.min(MAX_CREDIT_FRACTION, creditFraction(credit)) : 0
      raw = SCORE_SORRIES_BASE + SCORE_SORRIES_SPAN * frac
      break
    }
    case 'errors':
      raw = SCORE_ERRORS
      break
    case 'invalid':
      raw = SCORE_INVALID
      break
  }
  return Math.round(raw * 10_000) / 10_000
}

/**
 * P7 Un-Audited Inference Redline:
 * Guarantees that Tier 1 (static + LLM referee) and Tier 2 (symbolic/calc) NEVER report
 * `verified: true`, `degraded: false`, `evidenceClass: 'formal_verified'`, or score `1.0`.
 */
export function buildAuditedVerdict(input: {
  readonly tier: VerificationTier
  readonly verdict: SketchVerdict
  readonly kernelAccepted: boolean
  readonly reason: string | null
  readonly credit?: SketchCredit
  readonly errorClasses?: readonly LeanErrorClass[]
  readonly errorCount?: number
}): AuditedMathVerdict {
  const verified = input.tier === 'tier3_lean_kernel' && input.verdict === 'complete' && input.kernelAccepted
  const degraded = input.tier !== 'tier3_lean_kernel'
  const evidenceClass: EvidenceClass = verified
    ? 'formal_verified'
    : input.tier === 'tier2_symbolic'
      ? 'symbolic_checked'
      : 'informal_unaudited'
  const reason =
    input.reason ??
    (input.tier === 'tier1_static_referee'
      ? 'LEAN_UNAVAILABLE_STATIC_AND_REFEREE_ONLY'
      : input.tier === 'tier2_symbolic'
        ? 'SYMBOLIC_VERIFIED_NO_LEAN_KERNEL'
        : null)
  const score = scoreSketch(input.verdict, verified, input.credit)
  const errorClasses = input.errorClasses
  const repairable =
    input.verdict === 'errors' && typeof input.errorCount === 'number'
      ? input.errorCount <= REPAIRABLE_MAX_ERRORS || Boolean(errorClasses?.length && errorClasses.every(c => c === 'timeout'))
      : undefined
  return {
    protocolVersion: SCORING_PROTOCOL_VERSION,
    tier: input.tier,
    evidenceClass,
    verdict: input.verdict,
    verified,
    degraded,
    reason,
    score,
    ...(input.credit ? { credit: input.credit } : {}),
    ...(errorClasses && errorClasses.length > 0 ? { errorClasses } : {}),
    ...(repairable !== undefined ? { repairable } : {}),
  }
}

function lineStartsWith(message: string, heads: readonly string[]): boolean {
  return message.split(/\r?\n/).some(line => heads.some(head => line.startsWith(head)))
}

function containsAny(message: string, needles: readonly string[]): boolean {
  return needles.some(needle => message.includes(needle))
}

export function classifyLeanError(message: string): LeanErrorClass {
  if (containsAny(message, ['deterministic) timeout', 'maximum recursion depth', 'heartbeats'])) {
    return 'timeout'
  }
  if (
    lineStartsWith(message, [
      'unexpected token',
      'unexpected end of input',
      'expected token',
      'unexpected identifier',
      "expected '",
      'unexpected;',
    ])
  ) {
    return 'syntax'
  }
  if (lineStartsWith(message, ['unsolved goals'])) return 'unsolved_goals'
  if (
    lineStartsWith(message, ['Unknown constant', 'Unknown identifier', 'unknown constant', 'unknown identifier']) ||
    message.includes('The environment does not contain')
  ) {
    return 'unknown_name'
  }
  if (lineStartsWith(message, ['No goals to be solved', 'no goals'])) return 'no_goals'
  if (lineStartsWith(message, ['failed to synthesize']) || message.includes('typeclass instance problem is stuck')) {
    return 'synth_failed'
  }
  if (
    containsAny(message, [
      'Did not find an occurrence of the pattern',
      'tactic failed, pattern',
      'Invalid rewrite argument',
      'motive is not type correct',
      'equality or iff proof',
    ])
  ) {
    return 'rewrite_failed'
  }
  if (
    lineStartsWith(message, ['omega could not prove', 'linarith failed', 'ring failed', 'decide failed']) ||
    containsAny(message, [
      'ring_nf made no progress',
      'made no progress',
      'exhaustive search',
      'interval_cases failed',
      'failed to prove',
      'positivity failed',
      'nlinarith failed',
      'norm_num failed',
      'could not close the goal',
    ])
  ) {
    return 'automation_failed'
  }
  if (
    lineStartsWith(message, [
      'Type mismatch',
      'Application type mismatch',
      'Function expected',
      'Failed to infer type',
      'Invalid `',
      'Invalid projection',
      'Invalid argument name',
      'overloaded',
      'Ambiguous term',
      'Invalid field notation',
      'Invalid field',
      'unnecessary',
    ]) ||
    containsAny(message, [
      'mod_cast has type',
      'expression has type',
      'must not contain metavariables',
      'Insufficient number of fields',
      'expected result type of cast',
    ])
  ) {
    return 'type_mismatch'
  }
  if (
    lineStartsWith(message, ['Tactic `', 'Alternative', 'invalid ', 'Invalid target', 'Invalid alternative']) ||
    containsAny(message, ['tactic failed', 'no applicable', 'expected a term'])
  ) {
    return 'tactic_misapplied'
  }
  return 'other'
}

/** Detect unused-variable linter warnings emitted by Lean 4 to support Protocol v3 step consumption auditing. */
export function extractUnusedVariableWarnings(output: string): string[] {
  const names: string[] = []
  const re = /unused variable `([^`]+)`/g
  for (const match of output.matchAll(re)) {
    const name = match[1]?.trim()
    if (name && !names.includes(name)) names.push(name)
  }
  return names
}
