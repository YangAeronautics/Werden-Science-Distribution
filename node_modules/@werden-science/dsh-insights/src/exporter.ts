import type { TraceDetail } from './telemetry-store.ts'

const knownTools = new Set([
  'bash', 'pwsh', 'read', 'write', 'edit', 'glob', 'grep', 'skill', 'load_skill', 'job_output',
  'werden_library_search', 'werden_paper_import', 'werden_report_to_supervisor', 'werden_domain_dispatch',
])
const knownErrors = new Set([
  'INVALID_ARGS', 'NO_WAIT', 'MANAGED_WRITE_DENIED', 'TOOL_PERMISSION_RESTRICT', 'TOOL_PERMISSION_DENY',
  'TOOL_PERMISSION_ASK', 'TOOL_APPROVAL_DENIED', 'TOOL_APPROVAL_CANCELLED', 'TOOL_APPROVAL_UNAVAILABLE',
  'ABORTED', 'TIMEOUT', 'FULLTEXT_UNAVAILABLE', 'TOOL_NOT_FOUND',
])
const knownSignals = new Set([
  'TOOL_ARG_ERROR_REPEAT', 'TOOL_RETRY_LOOP', 'GUARD_BLOCKED', 'TOOL_DEGRADED', 'CITATION_AUDIT_GAP',
  'SUBAGENT_UNREPORTED', 'SHELL_WORKAROUND', 'USER_STEER_OR_ABORT', 'USER_CORRECTION_CUE', 'PROPOSAL_REJECTED',
  'WORKFLOW_SUCCEEDED', 'MODEL_SWITCHED', 'USER_FEEDBACK',
])
const stepKinds = new Set(['tool_call', 'tool_result', 'guard_block', 'skill_load'])
const statuses = new Set(['ok', 'error', 'denied', 'restricted', 'degraded', 'aborted', 'cancelled'])

/** Deliberate allowlist, not free-text masking. Aliases correlate only inside this export. */
export function anonymousDiagnostics(traces: readonly TraceDetail[], truncated: boolean) {
  const aliases = new Map<string, string>()
  const mapTool = (tool?: string) => {
    if (!tool) return undefined
    if (knownTools.has(tool)) return tool
    if (!aliases.has(tool)) aliases.set(tool, `custom-tool-${aliases.size + 1}`)
    return aliases.get(tool)
  }
  return {
    version: 1, mode: 'anonymous' as const, truncated,
    traces: traces.map((trace, index) => ({
      trace: index + 1,
      steps: trace.steps.filter(step => stepKinds.has(step.kind)).map(step => ({
        kind: step.kind,
        tool: mapTool(step.toolName),
        status: step.status && statuses.has(step.status) ? step.status : undefined,
        code: step.errorCode ? knownErrors.has(step.errorCode) ? step.errorCode : 'OTHER_ERROR' : undefined,
        elapsedMs: typeof step.durationMs === 'number' && Number.isFinite(step.durationMs)
          ? Math.min(86_400_000, Math.max(0, Math.round(step.durationMs / 10) * 10)) : undefined,
        degraded: step.degraded === true,
      })),
      signals: trace.signals.flatMap(signal => knownSignals.has(signal.kind) ? [signal.kind] : []),
    })),
  }
}

export function renderAnonymousDiagnostics(data: ReturnType<typeof anonymousDiagnostics>, format: 'jsonl' | 'markdown'): string {
  if (format === 'jsonl') {
    const { traces, ...header } = data
    return [JSON.stringify(header), ...traces.map(trace => JSON.stringify(trace))].join('\n') + '\n'
  }
  return ['# Werden anonymous diagnostics', `Truncated: ${data.truncated ? 'yes' : 'no'}`, '',
    ...data.traces.flatMap(trace => [
      `## Trace ${trace.trace}`, '',
      ...trace.steps.map(step => `- ${step.kind}: ${step.tool ?? 'unknown'}${step.code ? ` · ${step.code}` : ''}${step.elapsedMs === undefined ? '' : ` · ${step.elapsedMs} ms`}${step.degraded ? ' · degraded' : ''}`),
      '', `Signals: ${trace.signals.join(', ') || 'none'}`, '',
    ]),
  ].join('\n')
}
