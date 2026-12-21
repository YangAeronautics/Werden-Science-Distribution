/** Portable intake contracts. External session references are never DSH chat bindings. */
export const INTAKE_PRESET = 'werden-topic-intake' as const
export const INTAKE_FIELDS = ['title', 'coreQuestion', 'goal', 'subject'] as const
export type IntakeField = typeof INTAKE_FIELDS[number]
export type IntakeValues = Record<IntakeField, string>
export type SourceRef = {
  id: string
  kind: 'session' | 'folder'
  source: string
  title: string
  revision: string
  readable: boolean
  reason?: string
  directory?: string
  updatedAt?: number
  /** Selection-only capability on a catalog row. Never persist or emit in topic or agent data. */
  ticket?: string
}
/** Host-private locator, never return to a browser, model or public event stream. */
export interface SourceRecord { ref: SourceRef; locator: string }
export interface IntakeFile { id: string; name: string; revision: string; readable: boolean; reason?: string }
export interface IntakeFragment {
  id: string
  sourceId: string
  revision: string
  label: string
  text: string
  role?: 'user' | 'assistant'
  fileId?: string
  page?: number
  line?: number
  turnId?: string
}
export type IntakeCitation = Omit<IntakeFragment, 'text'>
export type IntakeReferences = Partial<Record<IntakeField, IntakeCitation[]>>
export interface IntakePreview {
  fragments: IntakeFragment[]
  files?: IntakeFile[]
  next?: string
  /** Present when the caller asked for a turn window; `partial` means the head was not read. */
  window?: IntakeWindow
  degraded: boolean
  reason: string | null
}
export interface IntakeWindow {
  mode: 'head' | 'tail' | 'range' | 'outline'
  from: number
  to: number
  /** Total turns, only when the head of the session was read. */
  of?: number
  partial: boolean
}
export interface SourceStatus {
  id: string; name: string; state: string; count: number | null; reason?: string
}
export interface CatalogPage {
  /** Private provider → bridge envelope. Bridge projects each ticket onto its own row. */
  tickets?: Record<string, string>
  items: SourceRef[]; sources: SourceStatus[]; next?: string; degraded: boolean; reason: string | null
}
export interface FolderChoice { token: string; name: string }
export interface FolderPick {
  kind: 'native' | 'browse' | 'cancelled'
  folder?: SourceRef
  entries?: FolderChoice[]
  crumbs?: FolderChoice[]
  current?: FolderChoice
  truncated?: boolean
}
export interface IntakeCapabilities {
  enabled: boolean; consent: boolean; picker: 'native' | 'browse' | null
  model: IntakeModel | null; degraded: boolean; reason: string | null
}
export interface IntakeModel { provider: string; model: string }
/** Optional provider. consent is checked on every session access, even an old catalog id. */
export interface TopicSources {
  picker(): 'native' | 'browse' | null
  clear(): void
  search(query: { query?: string; source?: string; cursor?: string; refresh?: boolean; fullText?: boolean }, signal: AbortSignal): Promise<CatalogPage>
  pick(input: { token?: string; confirm?: boolean }, signal: AbortSignal): Promise<FolderPick>
  resolve(id: string, signal: AbortSignal, ticket?: string): Promise<SourceRecord>
  preview(record: SourceRecord, input: {
    fileId?: string; cursor?: string; fragmentId?: string
    mode?: 'all' | 'head' | 'tail' | 'range'; turns?: number; fromTurn?: number; toTurn?: number
  }, signal: AbortSignal): Promise<IntakePreview>
  collect(records: readonly SourceRecord[], excluded: readonly string[], signal: AbortSignal): Promise<IntakePreview>
}
export type IntakeStage = 'editing' | 'queued' | 'reading' | 'organizing' | 'review' | 'blocked' | 'failed' | 'cancelled' | 'stale' | 'committed' | 'discarded'
export interface IntakeRun {
  id: string; intakeId: string; topicId: string; sessionId: string; model: IntakeModel
  stage: IntakeStage; reason: string | null; revision: number; createdAt: number
  count: number; skipped: number; degraded: boolean
}
export interface IntakeDraft {
  id: string; topicId: string | null; isNew: boolean; revision: number; stage: IntakeStage
  values: IntakeValues; sources: SourceRef[]; excluded: string[]; refs: IntakeReferences
  run: IntakeRun | null; updatedAt: number; rootId: string | null
  suggestions?: IntakeValues
}
export interface IntakeResult { topicId: string; rootId: string | null; sessionId: string | null; sessionReady: boolean; reason: string | null }
export interface IntakeRoot {
  id: string; topicId: string; revision: number; version: number; values: IntakeValues; refs: IntakeReferences
  history: { revision: number; version: number; values: IntakeValues; refs: IntakeReferences; at: number }[]
}
export interface IntakeSubmission { values: IntakeValues; refs: Partial<Record<IntakeField, string[]>> }
export interface IntakeRunInput { run: IntakeRun; sources: SourceRecord[]; excluded: string[]; title: string }
export interface IntakeWorker {
  start(runId: string): void
  cancel(runId: string): void
}
