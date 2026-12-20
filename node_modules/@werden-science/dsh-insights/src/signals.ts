import type { TraceSignalInput } from './telemetry-store.ts'

export interface SignalStep {
  kind: string
  hostSeq?: number
  key?: string
  text?: string
  toolName?: string
  callId?: string
  status?: string
  errorCode?: string
  degraded?: boolean
  /** Internal correlation inputs only; never copied into signal metadata. */
  resultFingerprint?: string
  shellFamily?: string
  citationGap?: number
  action?: string
}

const correction = /^(?:不对|错了|不是这样|以后都|以后请|不要再|请不要再|that(?:'s| is) (?:wrong|not right)\b|from now on\b|do not (?:do that|use .*?) again\b|don['’]t do that again\b)/i
const argumentErrors = new Set(['INVALID_ARGS', 'TOOL_INVALID_ARGS', 'TOOL_ARGS_INVALID', 'INVALID_TOOL_ARGUMENTS', 'TOOL_ARGUMENTS_INVALID'])
const failures = new Set(['error', 'denied', 'restricted', 'aborted'])
const frictionActions = new Set(['steer', 'abort', 'branch', 'feedback-down'])
const positiveActions = new Set(['proposal-accepted', 'object-version-frozen', 'tier-3-verified', 'feedback-up'])

/** Score chronological, non-overlapping capture windows; all multi-step thresholds reset at turn boundaries. */
export function scoreSignals(steps: readonly SignalStep[]) {
  const signals: TraceSignalInput[] = []
  const tools = new Set<string>()
  const args = new Map<string, number>()
  const shell = new Map<string, number>()
  let streak: {name: string; count: number; failure: boolean; emitted: boolean; results: Map<string,number>} | undefined
  const callStreaks = new Map<string, NonNullable<typeof streak>>()
  let turns = 0
  let calls = 0
  let userChars = 0
  let frictionScore = 0
  let positive = 0
  function add(s: SignalStep, kind: string, scoreDelta: number, severity: 'info'|'warn'|'high', metadata?: Record<string, string|number>) {
    if (severity === 'info') positive += scoreDelta
    else frictionScore += scoreDelta
    signals.push({ kind, severity, scoreDelta, ...(metadata ? {metadata} : {}),
      ...(s.hostSeq === undefined ? (s.key ? {key:`${s.key}:${kind}`} : {}) : {hostSeq:s.hostSeq}) })
  }

  for (const s of steps) {
    if (s.kind === 'turn_start' || s.kind === 'turn_end') {
      if (s.kind === 'turn_end') turns++
      args.clear(); shell.clear(); streak = undefined; callStreaks.clear()
    }
    if (s.kind === 'user' && s.text) {
      userChars += s.text.length
      if (correction.test(s.text.trimStart().slice(0, 512))) add(s, 'USER_CORRECTION_CUE', 2, 'warn')
    }
    if ((s.kind === 'tool_call' || s.kind === 'skill_load') && s.toolName) {
      calls++; tools.add(s.toolName)
      if (streak?.name !== s.toolName) streak = {name:s.toolName,count:0,failure:false,emitted:false,results:new Map()}
      streak.count++
      if (s.callId) callStreaks.set(s.callId, streak)
      if (s.shellFamily) {
        const count = (shell.get(s.shellFamily) ?? 0) + 1
        shell.set(s.shellFamily, count)
        if (count === 3) add(s, 'SHELL_WORKAROUND', 2, 'warn', {family:s.shellFamily})
      }
    }
    if (s.kind === 'tool_result') {
      if (s.toolName && s.errorCode && argumentErrors.has(s.errorCode)) {
        const count = (args.get(s.toolName) ?? 0) + 1
        args.set(s.toolName, count)
        if (count === 2) add(s, 'TOOL_ARG_ERROR_REPEAT', 3, 'high', {toolName:s.toolName})
      }
      const matched = s.callId ? callStreaks.get(s.callId) : streak?.name === s.toolName ? streak : undefined
      if (s.callId) callStreaks.delete(s.callId)
      if (matched) {
        if (s.status && failures.has(s.status)) matched.failure = true
        let repeated = false
        if (s.resultFingerprint) {
          const count = (matched.results.get(s.resultFingerprint) ?? 0) + 1
          matched.results.set(s.resultFingerprint, count)
          repeated = count >= 3
        }
        if (matched.count >= 3 && !matched.emitted && (matched.failure || repeated)) {
          matched.emitted = true
          add(s, 'TOOL_RETRY_LOOP', 2, 'warn', {toolName:matched.name})
        }
      }
      if (s.degraded === true) add(s, 'TOOL_DEGRADED', 1, 'warn', s.toolName ? {toolName:s.toolName} : undefined)
    }
    if (s.kind === 'guard_block') add(s, 'GUARD_BLOCKED', 2, 'warn', s.errorCode ? {code:s.errorCode} : undefined)
    if (s.citationGap && s.citationGap > 0) add(s, 'CITATION_AUDIT_GAP', 2, 'warn', {count:s.citationGap})
    if (s.action === 'specialist-unreported') add(s, 'SUBAGENT_UNREPORTED', 2, 'warn')
    if (s.action && frictionActions.has(s.action)) add(s, 'USER_STEER_OR_ABORT', 2, 'warn', {action:s.action})
    if (s.action === 'proposal-rejected') add(s, 'PROPOSAL_REJECTED', 1, 'warn')
    if (s.action && positiveActions.has(s.action)) add(s, 'WORKFLOW_SUCCEEDED', 1, 'info', {action:s.action})
  }

  const activityScore = turns + Math.min(3, Math.floor(userChars / 200)) +
    Math.min(4, calls) / 4 + Math.min(4, tools.size) / 4 + positive
  return { signals, activityScore, frictionScore }
}
