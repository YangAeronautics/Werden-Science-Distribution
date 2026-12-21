import type { InsightsDiagnosticFile, InsightsSettingsPatch, InsightsSettingsView, InsightsStats, InsightsTraceFilters, InsightsTracePage, InsightsTraceView } from '@werden-science/dsh-contracts'
import { request } from './hub-http.ts'

export interface InsightSuggestion {
  suggestionId: string
  targetKind: 'skill' | 'preset' | 'tool' | 'plugin_design'
  targetKey: string
  actionKind: string
  title: string
  summary: string
  rationale: string
  confidence: number
  evidence: readonly { traceId: string; stepNo: number; note?: string }[]
  status: 'pending' | 'drafting' | 'in_review' | 'adopted' | 'exported' | 'dismissed' | 'expired' | 'stale'
  evidenceTier: 'reusable_pattern' | 'needs_judgment' | 'one_off_candidate'
}

export type InsightReviewRequest = { scope: 'macro' } | { scope: 'micro'; traceId: string }
export interface InsightReviewReceipt {
  state: 'completed' | 'interrupted' | 'failed' | 'disabled' | 'unavailable' | 'busy' | 'no-evidence' | 'paused' | 'budget' | 'invalid-window' | 'no-model'
  accepted?: number
}

function traceRoute(id: string) { return `insights/traces/${encodeURIComponent(id)}` }
function suggestionRoute(id: string) { return `insights/suggestions/${encodeURIComponent(id)}` }
function query(filters: InsightsTraceFilters) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(filters)) if (value !== undefined && value !== '') params.set(key, String(value))
  return params.toString()
}

export type InsightSuggestionOperation = 'prepare' | 'adopt' | 'rollback'
export interface InsightSuggestionReceipt { state: string; draft?: unknown; backtest?: unknown }

export const insightsClient = {
  suggestions: (signal: AbortSignal) => request<{ enabled: boolean; items: InsightSuggestion[] }>('insights/suggestions', undefined, signal),
  setAnalysisEnabled: (enabled: boolean, signal: AbortSignal) => request<{ enabled: boolean }>('insights/analysis-settings', { enabled }, signal, 'PUT'),
  review: (input: InsightReviewRequest, signal: AbortSignal) => request<InsightReviewReceipt>('insights/review', input, signal),
  dismissSuggestion: (id: string, signal: AbortSignal) => request<{ dismissed: true }>(`${suggestionRoute(id)}/dismiss`, undefined, signal, 'POST'),
  exportSuggestion: (id: string, signal: AbortSignal) => request<InsightsDiagnosticFile>(`${suggestionRoute(id)}/export`, undefined, signal, 'POST'),
  suggestionWork: (id: string, signal: AbortSignal) => request<{ work: InsightSuggestionReceipt | null }>(suggestionRoute(id), undefined, signal),
  changeSuggestion: (id: string, operation: InsightSuggestionOperation, signal: AbortSignal) =>
    request<InsightSuggestionReceipt>(`${suggestionRoute(id)}/${operation}`, { confirm: true }, signal),
  settings: (signal: AbortSignal) => request<InsightsSettingsView>('insights/settings', undefined, signal),
  updateSettings: (patch: InsightsSettingsPatch, signal: AbortSignal) => request<InsightsSettingsView>('insights/settings', patch, signal, 'PUT'),
  clear: (signal: AbortSignal) => request<{ deleted: number }>('insights/clear', { confirm: true }, signal),
  stats: (signal: AbortSignal) => request<InsightsStats>('insights/stats?days=30', undefined, signal),
  list: (filters: InsightsTraceFilters, signal: AbortSignal) => request<InsightsTracePage>(`insights/traces?${query(filters)}`, undefined, signal),
  trace: (id: string, afterStep: number, signal: AbortSignal) => request<InsightsTraceView>(`${traceRoute(id)}?afterStep=${afterStep}`, undefined, signal),
  pin: (id: string, pinned: boolean, signal: AbortSignal) => request<{ pinned: boolean }>(`${traceRoute(id)}/pin`, { pinned }, signal),
  remove: (id: string, signal: AbortSignal) => request<{ deleted: true }>(traceRoute(id), undefined, signal, 'DELETE'),
  export: (filters: InsightsTraceFilters, signal: AbortSignal) => request<InsightsDiagnosticFile>('insights/export', {
    ...(filters.topicId ? { topicId: filters.topicId } : {}), ...(filters.presetId ? { presetId: filters.presetId } : {}),
    ...(filters.signalKind ? { signalKind: filters.signalKind } : {}), ...(filters.query ? { query: filters.query } : {}),
    ...(filters.runtime ? { runtime: filters.runtime } : {}), mode: 'anonymous', format: 'jsonl',
  }, signal),
  feedback: (id: string, turn: number, rating: 'up' | 'down', signal: AbortSignal) => request<{ accepted: true }>('insights/feedback', { traceId: id, turn, rating }, signal),
}

export function downloadDiagnostics(file: InsightsDiagnosticFile) {
  downloadFile(file, `werden-anonymous-diagnostics.${file.format === 'jsonl' ? 'jsonl' : 'md'}`)
}

export function downloadSuggestion(file: InsightsDiagnosticFile) {
  downloadFile(file, 'werden-insight-rfc.md')
}

function downloadFile(file: InsightsDiagnosticFile, filename: string) {
  const url = URL.createObjectURL(new Blob([file.content], { type: file.format === 'jsonl' ? 'application/x-ndjson' : 'text/markdown' }))
  try {
    const link = document.createElement('a')
    link.href = url
    link.download = filename
    link.click()
  } finally { setTimeout(() => URL.revokeObjectURL(url), 0) }
}
