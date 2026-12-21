/** Internal observation only. Never include arguments, approval text, or file paths. */
export type InsightToolPolicyCode =
  | 'NO_WAIT'
  | 'MANAGED_WRITE_DENIED'
  | 'TOOL_PERMISSION_RESTRICT'
  | 'TOOL_PERMISSION_DENY'
  | 'TOOL_PERMISSION_ASK'

export interface InsightsCaptureSettings {
  readonly enabled: boolean
  readonly captureEnabled: boolean
  readonly captureReasoning: boolean
  readonly toolPayloadBytes: number
  readonly retentionDays: number
  readonly maxDiskMb: number
}
export type InsightsSettingsPatch = Partial<Omit<InsightsCaptureSettings, 'enabled'>>
export interface InsightsTraceRow {
  readonly traceId: string; readonly sessionId: string; readonly rootSessionId: string; readonly parentSessionId: string | null
  readonly topicId: string | null; readonly presetId: string; readonly runtime: string; readonly depth: number
  readonly pinned: boolean; readonly startedAt: string; readonly updatedAt: string
  readonly totalTurns: number; readonly totalSteps: number; readonly frictionScore: number
  readonly totalToolCalls: number; readonly toolErrorCount: number; readonly degradedCount: number
}
export interface InsightsStepRow {
  readonly stepNo: number; readonly kind: string; readonly turn?: number
  readonly toolName?: string; readonly errorCode?: string; readonly durationMs?: number
  readonly status?: string; readonly summary?: string; readonly payload?: unknown
}
export interface InsightsTracePage { readonly items: readonly InsightsTraceRow[]; readonly nextOffset: number | null }
export interface InsightsTraceView {
  readonly trace: InsightsTraceRow & { readonly steps: readonly InsightsStepRow[] }
  readonly tree: readonly InsightsTraceRow[]
  readonly nextStep: number | null
}
export interface InsightsStats {
  readonly traces: number; readonly turns: number; readonly calls: number; readonly guardHits: number
  readonly totalTokens: number | null; readonly tokensIn: number | null; readonly tokensOut: number | null
  readonly cacheReadTokens: number | null; readonly completeUsageSamples: number
  readonly tools: readonly { name: string; results: number; errors: number; degraded: number }[]
  readonly health: { lastIssue: string | null; issueCount: number }
}
export interface InsightsSettingsView {
  readonly settings: InsightsCaptureSettings
  readonly health: { lastIssue: string | null; issueCount: number }
}

export type InsightsDiagnosticFormat = 'jsonl' | 'markdown'

export interface InsightsTraceFilters {
  topicId?: string
  presetId?: string
  runtime?: string
  signalKind?: string
  minFriction?: number
  rootSessionId?: string
  from?: string
  to?: string
  query?: string
  offset?: number
  limit?: number
}

export interface InsightsDiagnosticFile {
  readonly format: InsightsDiagnosticFormat
  readonly content: string
  readonly truncated: boolean
}

export type InsightFeedbackTag = 'citation' | 'tool' | 'verbosity' | 'reusable'
export interface InsightInteraction {
  readonly sessionId: string
  readonly at: number
  readonly key?: string
  readonly turn?: number
  readonly tag?: InsightFeedbackTag
  readonly kind: 'steer' | 'abort' | 'branch' | 'model-switch' | 'proposal-accepted' | 'proposal-rejected' |
    'feedback-up' | 'feedback-down' | 'object-version-frozen' | 'tier-3-verified'
}

export interface InsightToolPolicyEvent {
  readonly sessionId: string
  readonly toolName: string
  readonly code: InsightToolPolicyCode
  readonly at: number
}
