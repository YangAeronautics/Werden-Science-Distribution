/**
 * Universal domain-agent primitives shared across vertical scientific plugins
 * (starting with `@werden-science/dsh-math`, reusable by aero/bio/ML domains).
 *
 * Runtime-safe for both Node hosts and browsers: never import Node builtins or Cordis services here.
 */

export const DEFAULT_RESEARCH_BOARD_MAX_BYTES = 44 * 1024
export const DEFAULT_MAX_STATE_SHEET_LINES = 60

export const RESEARCH_DIRECTION_STATUSES = Object.freeze([
  'active',
  'needs_revision',
  'accepted',
  'abandoned',
] as const)
export type ResearchDirectionStatus = (typeof RESEARCH_DIRECTION_STATUSES)[number]

export const RESEARCH_BOARD_ENTRY_KINDS = Object.freeze([
  'lemma',
  'counterexample',
  'dead_end',
  'question',
  'referee',
  'finding',
] as const)
export type ResearchBoardEntryKind = (typeof RESEARCH_BOARD_ENTRY_KINDS)[number]

export const REFEREE_VERDICT_KINDS = Object.freeze([
  'complete',
  'minor_gap',
  'fatal_gap',
  'unverified_claim',
] as const)
export type RefereeVerdictKind = (typeof REFEREE_VERDICT_KINDS)[number]

export const VERIFICATION_TIERS = Object.freeze([
  'tier1_static_referee',
  'tier2_symbolic',
  'tier3_lean_kernel',
] as const)
export type VerificationTier = (typeof VERIFICATION_TIERS)[number]

export const EVIDENCE_CLASSES = Object.freeze([
  'formal_verified',
  'symbolic_checked',
  'informal_unaudited',
] as const)
export type EvidenceClass = (typeof EVIDENCE_CLASSES)[number]

// ---------------------------------------------------------------------------
// 1. ResearchBoard (direction registration, dedup, shared discovery board)
// ---------------------------------------------------------------------------

export interface ResearchDirectionRecord {
  readonly id: string
  readonly title: string
  readonly approach: string
  readonly status: ResearchDirectionStatus
  readonly rejections: number
  readonly createdAt: string
  readonly updatedAt: string
  readonly lastNote?: string
  readonly ownerSessionId?: string
}

export interface ResearchBoardEntry {
  readonly id: string
  /** Stable short citation key on the board (e.g. `M-1`, `M-2`) for frequency-ranked memory. */
  readonly refKey: string
  readonly kind: ResearchBoardEntryKind
  readonly directionId?: string
  readonly title: string
  readonly body: string
  readonly authorSessionId: string
  readonly createdAt: string
  /** Internal board refKeys referenced by this entry (e.g. `['M-1']`). */
  readonly citedRefs?: readonly string[]
  readonly evidenceClass?: EvidenceClass
}

export interface DirectionDedupMatch {
  readonly id: string
  readonly title: string
  readonly status: ResearchDirectionStatus
  readonly similarity: number
}

export interface DirectionRegistrationResult {
  readonly registered: boolean
  readonly direction?: ResearchDirectionRecord
  readonly duplicateOf?: DirectionDedupMatch
}

export interface RefereeGapLocation {
  readonly location: string
  readonly severity: 'minor' | 'fatal' | 'unverified'
  readonly detail: string
}

export interface RefereeVerdictInput {
  readonly directionId: string
  readonly verdict: RefereeVerdictKind
  readonly critique: string
  readonly gaps?: readonly RefereeGapLocation[]
  /** When true with `verdict === 'complete'`, seals the board and signals sibling branches to stop. */
  readonly finish?: boolean
  readonly authorSessionId: string
}

export interface RefereeVerdictResult {
  readonly direction: ResearchDirectionRecord
  readonly deadEndRecorded: boolean
  readonly finished: boolean
  readonly siblingSessionIdsToStop: readonly string[]
}

export interface BoardCapacityPolicy {
  readonly maxBytes: number
  /** Never drop entries silently when full; callers must compact into STATE.md. */
  readonly rejectOnOverflow: true
}

export interface ResearchBoardDocument {
  readonly topicId: string
  readonly scopeId: string
  readonly sealed?: boolean
  readonly winningDirectionId?: string
  readonly directions: ResearchDirectionRecord[]
  readonly entries: ResearchBoardEntry[]
}

export interface ResearchBoard {
  readonly capacity: BoardCapacityPolicy
  readBoard(topicId: string, scopeId: string): ResearchBoardDocument
  registerDirection(input: {
    topicId: string
    scopeId: string
    title: string
    approach: string
    ownerSessionId?: string
    similarityThreshold?: number
  }): DirectionRegistrationResult
  postEntry(input: {
    topicId: string
    scopeId: string
    kind: ResearchBoardEntryKind
    title: string
    body: string
    authorSessionId: string
    directionId?: string
    evidenceClass?: EvidenceClass
  }): ResearchBoardEntry
  recordRefereeVerdict(input: RefereeVerdictInput & {
    topicId: string
    scopeId: string
  }): RefereeVerdictResult
}

// ---------------------------------------------------------------------------
// 2. CompactStateSheet (`STATE.md` <= 60 lines in-place snapshot)
// ---------------------------------------------------------------------------

export interface StateSheetSnapshot {
  readonly path: string
  readonly lineCount: number
  readonly maxLines: number
}

export type StateSheetValidationResult =
  | { readonly ok: true; readonly normalized: string; readonly lineCount: number }
  | { readonly ok: false; readonly code: 'INVALID_STATE' | 'STATE_TOO_LONG'; readonly lineCount: number; readonly message: string }

export interface CompactStateSheet {
  readonly maxLines: number
  readState(topicId: string, scopeId: string): string
  writeState(topicId: string, scopeId: string, markdown: string): StateSheetSnapshot
}

export function validateCompactStateSheet(
  markdown: string,
  maxLines = DEFAULT_MAX_STATE_SHEET_LINES,
): StateSheetValidationResult {
  const normalized = markdown.trim()
  if (!normalized) {
    return { ok: false, code: 'INVALID_STATE', lineCount: 0, message: 'STATE.md 内容不能为空' }
  }
  const lines = normalized.split(/\r?\n/)
  if (lines.length > maxLines) {
    return {
      ok: false,
      code: 'STATE_TOO_LONG',
      lineCount: lines.length,
      message: `STATE.md 超过 ${maxLines} 行上限（当前 ${lines.length} 行），请压缩为紧凑活页快照`,
    }
  }
  return { ok: true, normalized, lineCount: lines.length }
}

// ---------------------------------------------------------------------------
// 3. StaticGate (zero-execution lexical / structural anti-gaming gate)
// ---------------------------------------------------------------------------

export type StaticGateMode = 'partial' | 'full'

export interface StaticGateResult {
  readonly ok: boolean
  readonly objection: string | null
  readonly forbiddenToken: string | null
  readonly statementPreserved: boolean | null
  readonly preamblePreserved: boolean | null
  readonly mode: StaticGateMode
}

export interface StaticGate<TOptions = { readonly mode?: StaticGateMode }> {
  check(candidate: string, options?: TOptions): StaticGateResult
}

// ---------------------------------------------------------------------------
// 4. TieredVerifier (explicit degradation ladder & P7 evidence redline)
// ---------------------------------------------------------------------------

export interface AuditedVerdict {
  readonly protocolVersion: number
  readonly tier: VerificationTier
  readonly evidenceClass: EvidenceClass
  /** Strictly true ONLY when a real formal kernel (Tier 3) accepted a complete proof. */
  readonly verified: boolean
  readonly degraded: boolean
  readonly reason: string | null
  readonly score: number
}

export interface TieredVerifier<TInput, TResult extends { readonly audit: AuditedVerdict }> {
  verify(input: TInput): Promise<TResult>
}

/**
 * P7 Un-Audited Inference Redline:
 * Only a Tier 3 formal kernel acceptance (`degraded === false`, `verified === true`,
 * `evidenceClass === 'formal_verified'`) qualifies as formally verified evidence.
 * Informal or symbolic derivations must never fabricate literature `SourceAnchor`s.
 */
export function isFormallyAuditedEvidence(
  verdict: Pick<AuditedVerdict, 'tier' | 'verified' | 'degraded' | 'evidenceClass'>,
): boolean {
  return (
    verdict.tier === 'tier3_lean_kernel' &&
    verdict.verified === true &&
    verdict.degraded === false &&
    verdict.evidenceClass === 'formal_verified'
  )
}

// ---------------------------------------------------------------------------
// 5. CitedMemory (internal citation-frequency distillation) + Linear Secret Scanner
// ---------------------------------------------------------------------------

export interface CitedMemoryFact {
  readonly refKey: string
  readonly entryId: string
  readonly kind: ResearchBoardEntryKind
  readonly title: string
  readonly excerpt: string
  readonly citationCount: number
  readonly evidenceClass: EvidenceClass
}

export interface CitedMemoryDigest {
  readonly topicId: string
  readonly scopeId: string
  readonly generatedAt: string
  /** Always explicit about whether facts are formal kernel proofs or unaudited derivations. */
  readonly containsUnauditedInference: boolean
  readonly facts: readonly CitedMemoryFact[]
}

export interface CitedMemory {
  distill(topicId: string, scopeId: string, options?: { readonly maxFacts?: number }): CitedMemoryDigest
}

const INTERNAL_REF_RE = /\[([A-Z]{1,4}-[1-9]\d{0,4})\]/g

/** Extract deduplicated internal discovery-board reference keys such as `[M-1]` in appearance order. */
export function extractInternalRefs(text: string): string[] {
  const seen = new Set<string>()
  const refs: string[] = []
  for (const match of text.matchAll(INTERNAL_REF_RE)) {
    const key = match[1]
    if (key && !seen.has(key)) {
      seen.add(key)
      refs.push(key)
    }
  }
  return refs
}

export interface SecretFinding {
  readonly rule: string
  readonly line: number
  readonly preview: string
}

export interface SecretScanResult {
  readonly clean: boolean
  readonly findings: readonly SecretFinding[]
}

const LINEAR_SECRET_RULES: readonly { readonly rule: string; readonly pattern: RegExp }[] = Object.freeze([
  { rule: 'OPENAI_OR_DEEPSEEK_KEY', pattern: /\bsk-(?:proj-|live-|test-)?[A-Za-z0-9_-]{20,}\b/ },
  { rule: 'GITHUB_TOKEN', pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{24,}|github_pat_[A-Za-z0-9_]{24,})\b/ },
  { rule: 'AWS_ACCESS_KEY', pattern: /\bAKIA[0-9A-Z]{16}\b/ },
  { rule: 'PEM_PRIVATE_KEY', pattern: /-----BEGIN [A-Z0-9 ]{0,24}PRIVATE KEY-----/ },
  { rule: 'JWT_TOKEN', pattern: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/ },
  { rule: 'BEARER_CREDENTIAL', pattern: /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}\b/i },
  {
    rule: 'INLINE_CREDENTIAL_ASSIGNMENT',
    pattern: /\b(?:api_?key|access_?token|refresh_?token|client_?secret|private_?key|password|passwd)\s*[:=]\s*['"]?[A-Za-z0-9._~+/=-]{12,}['"]?/i,
  },
  { rule: 'URL_EMBEDDED_CREDENTIALS', pattern: /:\/\/[^\s/@:]{1,64}:[^\s/@]{6,128}@[^\s/]+/ },
])

/**
 * Linear-time line-by-line secret scanner preventing accidental credential leakage
 * into discovery boards, STATE.md snapshots, or distilled topic memory.
 */
export function scanSecretsLinear(text: string): SecretScanResult {
  const findings: SecretFinding[] = []
  const lines = text.split(/\r?\n/)
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? ''
    if (line.length === 0) continue
    // Cap per-line scan window in bounded chunks so pathological multi-megabyte lines remain strictly linear.
    const segment = line.length > 16_384 ? line.slice(0, 16_384) : line
    for (const { rule, pattern } of LINEAR_SECRET_RULES) {
      const match = pattern.exec(segment)
      if (match) {
        const raw = match[0]
        const preview = raw.length <= 10 ? '[REDACTED]' : `${raw.slice(0, 4)}…${raw.slice(-2)}`
        findings.push({ rule, line: i + 1, preview })
      }
    }
  }
  return { clean: findings.length === 0, findings }
}
