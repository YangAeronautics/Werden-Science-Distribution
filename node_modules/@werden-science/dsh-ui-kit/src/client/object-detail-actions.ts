import { createContext } from 'react'
import type {
  DatasetFileTreeIndex,
  ExperimentReportRequest,
  ExperimentReportResult,
  ManuscriptCompileState,
  ManuscriptManagedAsset,
  ManuscriptSelection,
  ObjectDetail,
  ObjectDetailFile,
  ReportGroupInput,
  TableBody,
  TableDocument,
} from '@werden-science/dsh-contracts'
import { request } from './hub-http.ts'
import type { FigureStudioCatalogDto } from './tavotto-panel.tsx'

export interface TableEditPatch {
  readonly headlineFinding?: string
  readonly slotLabel?: string | null
  readonly captionDraft?: { readonly title?: string; readonly footnotes?: string }
  readonly presentation?: {
    readonly decimals?: 1 | 2 | 3
    readonly highlightBest?: boolean
    readonly baselineRowId?: string | null
    readonly bestRowId?: string | null
  }
  readonly rows?: TableDocument['rows']
}

export interface TableEditResult {
  readonly objectId: string
  readonly kind: 'table'
  readonly draftRevision: number
  readonly currentVersion: number
  readonly document: TableDocument
  readonly body: TableBody
}

export interface ManuscriptSyncResult {
  readonly objectId: string
  readonly draftRevision: number
  readonly synced?: readonly ManuscriptManagedAsset[]
  readonly manifest?: readonly ManuscriptManagedAsset[]
}

export interface ManuscriptCompileResult {
  readonly ok: boolean
  readonly degraded?: boolean
  readonly code?: string
  readonly reason?: string
  readonly objectId: string
  readonly draftRevision: number
  readonly mode: 'blind' | 'camera_ready'
  readonly compileState?: ManuscriptCompileState
  readonly diagnostics?: readonly string[]
}

export interface DatasetTreeResult {
  readonly objectId: string
  readonly topicId: string
  readonly kind: 'dataset'
  readonly source: ObjectDetail['source']
  readonly version: number
  readonly draftRevision: number
  readonly storageMode: 'bundled_assets' | 'external_pointer' | null
  readonly fileTreeIndex: DatasetFileTreeIndex | null
  readonly degraded: boolean
  readonly reason?: string
}

export interface FigureRhetoricalRoleDto {
  readonly id: string
  readonly label?: string
  readonly description?: string
}

export interface ExtendedFigureCatalogDto extends FigureStudioCatalogDto {
  readonly counts?: {
    readonly rhetoricalRoles?: number
    readonly templates?: number
    readonly palettes?: number
    readonly journalLayouts?: number
    readonly journals?: number
    readonly repos?: number
  }
  readonly rhetoricalRoles?: readonly FigureRhetoricalRoleDto[]
}

export async function editTableObject(
  detail: ObjectDetail<'table'>,
  patch: TableEditPatch,
  signal: AbortSignal,
): Promise<TableEditResult> {
  if (detail.role !== 'primary' || detail.source !== 'draft') {
    throw new Error('仅允许从主课题当前稿修改表格对象。')
  }
  signal.throwIfAborted()
  const payload = {
    topicId: detail.topicId,
    expectedRevision: detail.draftRevision,
    ...(patch.headlineFinding !== undefined ? { headlineFinding: patch.headlineFinding } : {}),
    ...(patch.slotLabel !== undefined ? { slotLabel: patch.slotLabel } : {}),
    ...(patch.captionDraft !== undefined ? { captionDraft: patch.captionDraft } : {}),
    ...(patch.presentation !== undefined ? { presentation: patch.presentation } : {}),
    ...(patch.rows !== undefined ? { rows: patch.rows } : {}),
  }
  const result = await request<TableEditResult>(
    `objects/${encodeURIComponent(detail.objectId)}/table`,
    payload,
    signal,
    'POST',
  )
  signal.throwIfAborted()
  if (
    result.objectId !== detail.objectId ||
    result.kind !== 'table' ||
    !Number.isSafeInteger(result.draftRevision)
  ) {
    throw new Error('表格更新返回结构无效，请刷新后重试。')
  }
  return result
}

export async function syncManuscriptAssets(
  detail: ObjectDetail<'manuscript'>,
  signal: AbortSignal,
): Promise<ManuscriptSyncResult> {
  if (detail.role !== 'primary' || detail.source !== 'draft') {
    throw new Error('仅允许从主课题当前稿同步受管图表资源。')
  }
  signal.throwIfAborted()
  return request<ManuscriptSyncResult>(
    `objects/${encodeURIComponent(detail.objectId)}/manuscript/sync-assets`,
    { topicId: detail.topicId, expectedRevision: detail.draftRevision },
    signal,
    'POST',
  )
}

export const ManuscriptEdits = createContext<{
  edits: Record<string, string>
  saved?: Readonly<Record<string, string>>
  busy: boolean
  change: (file: string, text: string | undefined) => void
  save: () => Promise<void>
} | null>(null)

export async function saveManuscriptTex(detail: ObjectDetail<'manuscript'>, edits: Record<string, string>, signal: AbortSignal) {
  if (detail.role !== 'primary' || detail.source !== 'draft' || detail.version !== 0) throw new Error('仅主课题当前稿可保存。')
  signal.throwIfAborted()
  if (!Object.keys(edits).length) return detail.draftRevision
  const receipt = await request<{ objectId: string; draftRevision: number }>(
    `objects/${encodeURIComponent(detail.objectId)}/manuscript/save-tex`,
    { topicId: detail.topicId, expectedRevision: detail.draftRevision, edits }, signal, 'POST',
  )
  if (receipt.objectId !== detail.objectId || receipt.draftRevision !== detail.draftRevision + 1) throw new Error('无法核对保存修订号，已停止编译。')
  return receipt.draftRevision
}

export async function compileManuscriptPdf(
  detail: ObjectDetail<'manuscript'>,
  options: {
    readonly mode: 'blind' | 'camera_ready'
    readonly timeoutMs?: number
    readonly edits?: Record<string, string>
    readonly onSaved?: (revision: number, submitted: Readonly<Record<string, string>>) => void
  },
  signal: AbortSignal,
): Promise<ManuscriptCompileResult> {
  if (detail.role !== 'primary' || detail.source !== 'draft') {
    throw new Error('仅允许从主课题当前稿编译论文 PDF。')
  }
  signal.throwIfAborted()
  const submitted = { ...options.edits }
  const expectedRevision = await saveManuscriptTex(detail, submitted, signal)
  if (expectedRevision !== detail.draftRevision) options.onSaved?.(expectedRevision, submitted)
  signal.throwIfAborted()
  return request<ManuscriptCompileResult>(
    `objects/${encodeURIComponent(detail.objectId)}/manuscript/compile`,
    {
      topicId: detail.topicId,
      expectedRevision,
      mode: options.mode,
      ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
    },
    signal,
    'POST',
  )
}

export async function fetchDatasetTree(
  detail: ObjectDetail<'dataset'>,
  options: { readonly maxEntries?: number } = {},
  signal?: AbortSignal,
): Promise<DatasetTreeResult> {
  const query = new URLSearchParams({ topicId: detail.topicId })
  if (detail.source === 'version' && detail.version > 0) {
    query.set('version', String(detail.version))
  }
  if (options.maxEntries !== undefined) {
    query.set('maxEntries', String(options.maxEntries))
  }
  signal?.throwIfAborted()
  return request<DatasetTreeResult>(
    `objects/${encodeURIComponent(detail.objectId)}/dataset/tree?${query}`,
    undefined,
    signal,
  )
}

export async function fetchFigureCatalog(
  options: { readonly q?: string; readonly category?: string } = {},
  signal?: AbortSignal,
): Promise<ExtendedFigureCatalogDto> {
  const query = new URLSearchParams()
  if (options.q?.trim()) query.set('q', options.q.trim())
  if (options.category?.trim()) query.set('category', options.category.trim())
  const suffix = query.toString()
  signal?.throwIfAborted()
  return request<ExtendedFigureCatalogDto>(
    `figure-studio/catalog${suffix ? `?${suffix}` : ''}`,
    undefined,
    signal,
  )
}

export async function loadSnapshotFile(detail: ObjectDetail, fileId: string, signal: AbortSignal): Promise<ObjectDetailFile> {
  const descriptor = detail.fileIndex?.find(row => row.fileId === fileId)
  if (!detail.snapshotKey || !descriptor || descriptor.state !== 'available') {
    throw new Error('文件不在当前可读清单内。')
  }
  const query = new URLSearchParams({ topicId: detail.topicId, kind: detail.kind, snapshotKey: detail.snapshotKey, fileId })
  if (detail.source === 'version') query.set('version', String(detail.version))
  signal.throwIfAborted()
  const file = await request<ObjectDetailFile>(`objects/${encodeURIComponent(detail.objectId)}/preview?${query}`, undefined, signal)
  signal.throwIfAborted()
  if (file.fileId !== descriptor.fileId || file.name !== descriptor.name || file.format !== descriptor.format ||
      file.size !== descriptor.size || !file.sha256 || (descriptor.sha256 && file.sha256 !== descriptor.sha256)) {
    throw new Error('文件与所选版本不匹配。')
  }
  return file
}

export async function saveFindingGroups(detail: ObjectDetail, sessionId: string, groups: readonly ReportGroupInput[], signal: AbortSignal) {
  if (detail.kind !== 'experiment' || !detail.report?.editable || detail.role !== 'primary' || detail.source !== 'draft' || !sessionId) {
    throw new Error('当前会话或实验版本不允许调整编排。')
  }
  const payload: ExperimentReportRequest = { sessionId, expectedRevision: detail.draftRevision, layoutHash: detail.report.layoutHash, groups }
  signal.throwIfAborted()
  const result = await request<ExperimentReportResult>(`objects/${encodeURIComponent(detail.objectId)}/report-layout?${new URLSearchParams({ topicId: detail.topicId })}`,
    payload, signal)
  signal.throwIfAborted()
  if (!Number.isSafeInteger(result.draftRevision) || !(
    (result.status === 'applied' && result.draftRevision > detail.draftRevision) ||
    (result.status === 'pending' && result.decisionId && result.draftRevision === detail.draftRevision)
  )) throw new Error('无法核实编排结果，请重新读取后核对。')
  return result
}

/** The composer passes the scoped locator separately, never as a command or a path. */
export function matchesManuscript(detail: ObjectDetail, selection: ManuscriptSelection): boolean {
  if (detail.kind !== 'manuscript' || !detail.snapshotKey || selection.snapshotKey !== detail.snapshotKey ||
      selection.objectId !== detail.objectId || selection.topicId !== detail.topicId || selection.source !== detail.source ||
      selection.version !== detail.version || selection.draftRevision !== detail.draftRevision ||
      !Number.isSafeInteger(selection.start) || !Number.isSafeInteger(selection.end) || selection.start < 0 ||
      selection.end - selection.start !== selection.quote.length || !selection.quote.trim() || selection.quote.length > 2000) return false
  const descriptor = detail.fileIndex?.find(file => file.fileId === selection.fileId)
  if (!descriptor || !['available', 'inline'].includes(descriptor.state) || !['markdown', 'text', 'tex'].includes(descriptor.format) ||
      !selection.sha256 || (descriptor.sha256 && descriptor.sha256 !== selection.sha256)) return false
  const inline = detail.files.find(file => file.fileId === selection.fileId)
  return descriptor.state === 'available' || (!!inline && inline.text?.slice(selection.start, selection.end) === selection.quote)
}
