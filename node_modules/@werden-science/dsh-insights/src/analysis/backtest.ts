import { checkScientificDraft, isScannablePublicText, type ScientificGateContext, type ScientificIssue } from './static-gate.ts'

export interface BacktestEvidenceRef { traceId: string; stepNo: number }
export interface BacktestCase {
  id: string
  task: string
  context: string
  sourceRefs: readonly BacktestEvidenceRef[]
  requiresVision: boolean
  must: readonly string[]
  should: readonly string[]
}

/** The caller supplies already-sanitized failure/correction slices and authored rubrics. */
export interface BacktestFixture extends Omit<BacktestCase, 'sourceRefs'> { source: BacktestEvidenceRef }
export function makeBacktestCase({ source, ...fixture }: BacktestFixture): BacktestCase {
  return { ...fixture, sourceRefs: [source] }
}

/** Trusted simulation driver. Implementations must isolate each call and grant no tools or ambient workspace access. */
export interface IsolatedBacktestExecutor {
  plan(request: { task: string; context: string; configuration: string }, signal?: AbortSignal): Promise<unknown>
  judge(request: { task: string; context: string; plan: string; must: readonly string[]; should: readonly string[] }, signal?: AbortSignal): Promise<unknown>
}
export interface PairedBacktestRequest {
  draft: unknown
  gateContext?: ScientificGateContext
  baseline: string
  cases: readonly BacktestCase[]
  /** Resolve exact trace/step pairs against the trusted ledger or its pinned snapshot. */
  evidenceExists(ref: BacktestEvidenceRef): boolean
  model: IsolatedBacktestExecutor
  signal?: AbortSignal
}
export interface BacktestGrade {
  must: readonly boolean[]
  should: readonly boolean[]
  score: number
  passed: boolean
}
export type BacktestCaseResult =
  | { id: string; status: 'measured'; baseline: BacktestGrade; candidate: BacktestGrade; delta: number }
  | { id: string; status: 'unmeasured'; reason: 'REQUIRES_VISION' }
  | { id: string; status: 'failed'; reason: 'MODEL_FAILED' | 'INVALID_PLAN' | 'INVALID_JUDGMENT' }
export type PairedBacktestResult =
  | { status: 'blocked'; reason: 'STATIC_GATE' | 'INVALID_BASELINE' | 'INVALID_CASES' | 'UNVERIFIED_EVIDENCE'; issues?: readonly ScientificIssue[] }
  | { status: 'complete' | 'unmeasured' | 'degraded'; degraded: boolean; reason: 'REQUIRES_VISION' | 'PAIR_FAILED' | null;
    cases: readonly BacktestCaseResult[]; means: { baseline: number; candidate: number; delta: number; count: number } | null }

function isText(value: unknown, required = true): value is string {
  return isScannablePublicText(value) && (!required || value.trim().length > 0)
}
function validCase(item: BacktestCase) {
  return !!item && typeof item.id === 'string' && /^[a-z0-9][a-z0-9_-]{0,63}$/i.test(item.id) && isText(item.id) &&
    typeof item.requiresVision === 'boolean' && isText(item.task) && isText(item.context, false) &&
    Array.isArray(item.sourceRefs) && item.sourceRefs.length > 0 && item.sourceRefs.length <= 32 &&
    Array.from(item.sourceRefs).every(ref => !!ref && typeof ref.traceId === 'string' && /^[a-z0-9_-]{1,128}$/i.test(ref.traceId) &&
      Number.isSafeInteger(ref.stepNo) && ref.stepNo >= 1) &&
    Array.isArray(item.must) && item.must.length > 0 && item.must.length <= 32 &&
    Array.isArray(item.should) && item.should.length <= 32 &&
    [...item.must, ...item.should].every(check => isText(check)) &&
    new Set([...item.must, ...item.should]).size === item.must.length + item.should.length
}

function parseGrade(value: unknown, item: BacktestCase): BacktestGrade | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const fields = Object.getOwnPropertyDescriptors(value)
  if (Reflect.ownKeys(fields).length !== 2 || !fields.must || !fields.should || !('value' in fields.must) || !('value' in fields.should)) return undefined
  const validate = (input: unknown, count: number): input is boolean[] => Array.isArray(input) && input.length === count &&
    Array.from(input).every(result => typeof result === 'boolean')
  const { must, should } = { must: fields.must.value, should: fields.should.value }
  if (!validate(must, item.must.length) || !validate(should, item.should.length)) return undefined
  return {
    must: [...must], should: [...should], passed: must.every(Boolean),
    score: (2 * must.filter(Boolean).length + should.filter(Boolean).length) / (2 * must.length + should.length),
  }
}

/** Pair execution and scoring are deterministic for a fixed executor. Only matched pairs contribute to means. */
export async function runPairedBacktest(request: PairedBacktestRequest): Promise<PairedBacktestResult> {
  const { signal, model } = request
  signal?.throwIfAborted()
  const gate = checkScientificDraft(request.draft, request.gateContext)
  if (!gate.ok) return { status: 'blocked', reason: 'STATIC_GATE', issues: gate.issues }
  if (!isText(request.baseline)) return { status: 'blocked', reason: 'INVALID_BASELINE' }
  const draft = request.draft as { content?: string }
  const candidate = gate.nextPreset ? JSON.stringify(gate.nextPreset, null, 2) : draft.content
  if (!isText(candidate)) return { status: 'blocked', reason: 'STATIC_GATE', issues: ['SECRET_OR_UNSCANNABLE_TEXT'] }
  const baseline = request.baseline
  if (!Array.isArray(request.cases) || !request.cases.length || request.cases.length > 64 ||
      !Array.from(request.cases as readonly BacktestCase[]).every(validCase) ||
      new Set(request.cases.map(item => item.id)).size !== request.cases.length) return { status: 'blocked', reason: 'INVALID_CASES' }
  const cases: BacktestCase[] = request.cases.map(item => ({
    id: item.id, task: item.task, context: item.context, requiresVision: item.requiresVision,
    sourceRefs: item.sourceRefs.map((ref: BacktestEvidenceRef) => ({ traceId: ref.traceId, stepNo: ref.stepNo })),
    must: [...item.must], should: [...item.should],
  }))
  for (const item of cases) for (const ref of item.sourceRefs) {
    try {
      if (request.evidenceExists({ ...ref }) !== true) return { status: 'blocked', reason: 'UNVERIFIED_EVIDENCE' }
    } catch (cause) {
      signal?.throwIfAborted()
      if (cause instanceof Error && cause.name === 'AbortError') throw cause
      return { status: 'blocked', reason: 'UNVERIFIED_EVIDENCE' }
    }
  }

  const results: BacktestCaseResult[] = []
  const pairs: Extract<BacktestCaseResult, { status: 'measured' }>[] = []
  for (const item of cases) {
    signal?.throwIfAborted()
    const id = item.id
    if (item.requiresVision) {
      results.push({ id, status: 'unmeasured', reason: 'REQUIRES_VISION' })
      continue
    }
    const { task, context } = item
    try {
      const baselinePlan = await model.plan({ task, context, configuration: baseline }, signal)
      signal?.throwIfAborted()
      const candidatePlan = await model.plan({ task, context, configuration: candidate }, signal)
      signal?.throwIfAborted()
      if (!isText(baselinePlan) || !isText(candidatePlan)) {
        results.push({ id, status: 'failed', reason: 'INVALID_PLAN' })
        continue
      }
      const judge = async (plan: string) => {
        const grade = await model.judge({ task, context, plan, must: [...item.must], should: [...item.should] }, signal)
        signal?.throwIfAborted()
        return parseGrade(grade, item)
      }
      const before = await judge(baselinePlan)
      const after = await judge(candidatePlan)
      if (!before || !after) {
        results.push({ id, status: 'failed', reason: 'INVALID_JUDGMENT' })
        continue
      }
      const pair = { id, status: 'measured', baseline: before, candidate: after, delta: after.score - before.score } as const
      results.push(pair)
      pairs.push(pair)
    } catch (cause) {
      signal?.throwIfAborted()
      if (cause instanceof Error && cause.name === 'AbortError') throw cause
      results.push({ id, status: 'failed', reason: 'MODEL_FAILED' })
    }
  }
  const failed = results.some(result => result.status === 'failed')
  const unmeasured = results.some(result => result.status === 'unmeasured')
  const baselineMean = pairs.reduce((total, item) => total + item.baseline.score, 0) / pairs.length
  const candidateMean = pairs.reduce((total, item) => total + item.candidate.score, 0) / pairs.length
  return {
    status: failed ? 'degraded' : pairs.length ? 'complete' : 'unmeasured',
    degraded: failed || unmeasured,
    reason: failed ? 'PAIR_FAILED' : unmeasured ? 'REQUIRES_VISION' : null,
    cases: results,
    means: pairs.length ? { baseline: baselineMean, candidate: candidateMean, delta: candidateMean - baselineMean, count: pairs.length } : null,
  }
}
