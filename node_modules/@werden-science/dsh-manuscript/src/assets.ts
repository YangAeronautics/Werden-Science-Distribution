import { createHash } from 'node:crypto'
import { defineTool, ToolArgsError, type ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { Context } from '@deepseek-ai/cordis'
import { turnProvenance } from '@werden-science/dsh-agents'
import {
  validateObjectDocument,
  type FigureDocument,
  type ManuscriptDocument,
  type ManuscriptManagedAsset,
  type ObjectProvenance,
  type TableDocument,
} from '@werden-science/dsh-contracts'
import type { ObjectBatchWriteEntry, WerdenWorkspaceService } from '@werden-science/dsh-workspace'
import { fail, loadManuscript, requirePrimaryManuscript, scope, type ToolExec } from './common.ts'

const MAX_DRAFT_FILE_BYTES = 2 * 1024 * 1024
const MAX_FIGURE_BYTES = 12 * 1024 * 1024
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const DEVICE_NAME_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i
const PLAIN_NUMBER_RE = /^[+-]?\d+(?:\.\d+)?$/

export interface SyncManagedAssetsOptions {
  readonly topicId?: string
  readonly provenance?: ObjectProvenance
}

export interface SyncManagedAssetsSkipped {
  readonly objectId: string
  readonly kind: 'figure' | 'table'
  readonly reason: string
}

export interface SyncManagedAssetsResult {
  readonly objectId: string
  readonly draftRevision: number
  readonly syncedCount: number
  readonly manifest: readonly (ManuscriptManagedAsset & { readonly stagedAttachmentPath?: string })[]
  readonly writtenPaths: readonly string[]
  readonly skipped: readonly SyncManagedAssetsSkipped[]
}

export function sha256Hex(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex')
}

export function escapeLatex(text: string): string {
  let out = ''
  for (const ch of text) {
    switch (ch) {
      case '\\':
        out += '\\textbackslash{}'
        break
      case '{':
        out += '\\{'
        break
      case '}':
        out += '\\}'
        break
      case '&':
        out += '\\&'
        break
      case '%':
        out += '\\%'
        break
      case '$':
        out += '\\$'
        break
      case '#':
        out += '\\#'
        break
      case '_':
        out += '\\_'
        break
      case '~':
        out += '\\textasciitilde{}'
        break
      case '^':
        out += '\\textasciicircum{}'
        break
      default:
        out += ch
    }
  }
  return out
}

function formatTableCellValue(
  raw: string,
  role: TableDocument['columns'][number]['role'],
  decimals: TableDocument['presentation']['decimals'],
): string {
  const trimmed = raw.trim()
  if (!trimmed) return '—'
  if ((role === 'metric' || role === 'delta') && PLAIN_NUMBER_RE.test(trimmed)) {
    const parsed = Number(trimmed)
    if (Number.isFinite(parsed)) {
      return escapeLatex(parsed.toFixed(decimals))
    }
  }
  return escapeLatex(trimmed)
}

export function formatTableBooktabsTex(
  doc: TableDocument,
  options?: { readonly label?: string; readonly sourceObjectId?: string },
): string {
  const firstCol = doc.columns[0]
  const includeRowLabelCol = !(
    firstCol?.role === 'group' && doc.rows.some(row => row.values[firstCol.key] !== undefined)
  )
  const alignments = [
    ...(includeRowLabelCol ? ['l'] : []),
    ...doc.columns.map(col => (col.role === 'group' || col.role === 'meta' ? 'l' : 'r')),
  ].join('')

  const headers = [
    ...(includeRowLabelCol ? ['Item'] : []),
    ...doc.columns.map(col => {
      const label = escapeLatex(col.label)
      const unit = col.unit?.trim()
      return unit ? `${label} (${escapeLatex(unit)})` : label
    }),
  ]

  const bodyLines = doc.rows.map(row => {
    const isBest = doc.presentation.highlightBest && doc.presentation.bestRowId === row.id
    const cells: string[] = []
    if (includeRowLabelCol) {
      const labelTex = escapeLatex(row.label)
      cells.push(isBest ? `\\textbf{${labelTex}}` : labelTex)
    }
    for (let idx = 0; idx < doc.columns.length; idx++) {
      const col = doc.columns[idx]!
      const raw = row.values[col.key] ?? (idx === 0 && !includeRowLabelCol ? row.label : '')
      const formatted = formatTableCellValue(raw, col.role, doc.presentation.decimals)
      const shouldBold = isBest && (col.role === 'metric' || col.role === 'delta' || (idx === 0 && !includeRowLabelCol))
      cells.push(shouldBold ? `\\textbf{${formatted}}` : formatted)
    }
    return `${cells.join(' & ')} \\\\`
  })

  const caption = doc.captionDraft.title.trim() || doc.headlineFinding.trim() || 'Table'
  const footnotes = doc.captionDraft.footnotes.trim()
  const labelSuffix = options?.label?.trim() ? options.label.trim() : 'managed_table'

  const lines: string[] = [
    ...(options?.sourceObjectId ? [`% Managed by Werden-Science from table/${options.sourceObjectId}`] : []),
    '\\begin{table}[t]',
    '\\centering',
    `\\caption{${escapeLatex(caption)}}`,
    `\\label{tab:${escapeLatex(labelSuffix)}}`,
    `\\begin{tabular}{${alignments || 'l'}}`,
    '\\toprule',
    `${headers.join(' & ')} \\\\`,
    '\\midrule',
    ...bodyLines,
    '\\bottomrule',
    '\\end{tabular}',
    ...(footnotes ? [`\\par\\smallskip\\footnotesize ${escapeLatex(footnotes)}`] : []),
    '\\end{table}',
    '',
  ]
  return lines.join('\n')
}

function toSafeSlug(raw: string | undefined, prefix: 'fig' | 'tab', objectId: string): string {
  const cleaned = (raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^[._-]+|[._-]+$/g, '')
    .replace(/_+/g, '_')
    .slice(0, 72)
  const base = cleaned || `${prefix}_${objectId.slice(0, 8)}`
  const safeStart = /^[a-z0-9_-]/.test(base) ? base : `${prefix}_${base}`
  return DEVICE_NAME_RE.test(safeStart) ? `${prefix}_${safeStart}` : safeStart
}

function allocateUniqueSlug(baseSlug: string, ext: string, usedNames: Set<string>, objectId: string): string {
  const candidate = `${baseSlug}.${ext}`
  if (!usedNames.has(candidate.toLowerCase())) {
    usedNames.add(candidate.toLowerCase())
    return baseSlug
  }
  const withShort = `${baseSlug.slice(0, 60)}_${objectId.slice(0, 8)}`
  if (!usedNames.has(`${withShort}.${ext}`.toLowerCase())) {
    usedNames.add(`${withShort}.${ext}`.toLowerCase())
    return withShort
  }
  let counter = 2
  while (usedNames.has(`${withShort}_${counter}.${ext}`.toLowerCase())) {
    counter++
  }
  const finalSlug = `${withShort}_${counter}`
  usedNames.add(`${finalSlug}.${ext}`.toLowerCase())
  return finalSlug
}

function isValidFigureBytes(ext: 'pdf' | 'svg' | 'png', bytes: Buffer): boolean {
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_FIGURE_BYTES) return false
  if (ext === 'pdf') {
    return bytes.subarray(0, 5).toString('latin1') === '%PDF-'
  }
  if (ext === 'png') {
    return bytes.subarray(0, 8).equals(PNG_MAGIC)
  }
  const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes)
  return !text.includes('\0') && /<svg(?:\s|\/?>)/i.test(text)
}

function extRank(name: string): number {
  const lower = name.toLowerCase()
  if (lower.endsWith('.pdf')) return 0
  if (lower.endsWith('.png')) return 1
  if (lower.endsWith('.svg')) return 2
  return 9
}

// The strict document codec stores the physical attachment in targetRelPath.
// Dots cannot occur in generated slugs, so legacy unhashed paths stay intact.
export function manuscriptAssetPath(asset: ManuscriptManagedAsset): string {
  const path = asset.targetRelPath.replace(/^(?:assets|draft)\//, '')
  return asset.targetRelPath.startsWith('assets/figures/')
    ? path.replace(/\.[a-f0-9]{32}(?=\.(?:pdf|png|svg)$)/, '') : path
}

function figureNameRank(name: string): number {
  const lower = name.toLowerCase()
  const base = lower.split('/').at(-1) ?? lower
  const isConcept = base.startsWith('concept_') ? 1 : 0
  const isDefault = base.startsWith('figure.') ? 0 : 1
  return extRank(lower) * 10 + isConcept * 4 + isDefault
}

async function readStructuredJson<T>(
  ws: WerdenWorkspaceService,
  objectId: string,
  filename: string,
  preferredVersion: number,
  parse: (raw: unknown) => T,
): Promise<T | undefined> {
  const attempts: Array<number | undefined> = preferredVersion >= 1 ? [preferredVersion, undefined] : [undefined]
  for (const version of attempts) {
    try {
      const bytes = await ws.objects.readBytes(objectId, filename, version)
      return parse(JSON.parse(bytes.toString('utf8')))
    } catch (cause) {
      const code = (cause as { code?: string }).code
      if (code === 'ENOENT' || code === 'OBJECT_FILE_NOT_FOUND' || code === 'VERSION_NOT_FOUND') continue
      throw cause
    }
  }
  return undefined
}

async function collectFigureAsset(
  ws: WerdenWorkspaceService,
  figureId: string,
  shell: Awaited<ReturnType<WerdenWorkspaceService['objects']['inspect']>>,
  figureDoc: FigureDocument | undefined,
): Promise<{ readonly ext: 'pdf' | 'svg' | 'png'; readonly bytes: Buffer; sourceSvgPath?: string } | { readonly reason: string }> {
  type Candidate = { readonly source: 'assets' | 'draft' | 'version'; readonly relPath: string }
  const candidates: Candidate[] = []
  const seen = new Set<string>()
  const intermediate = /(?:^|\/)(?:compare|comparison|rendered|preview|thumbnail|thumb)(?:[_./-]|$)/i
  const stem = (name: string) => name.replace(/\.(pdf|svg|png)$/i, '').toLowerCase()
  const push = (source: Candidate['source'], relPath: string) => {
    if (intermediate.test(relPath)) return
    const key = `${source}:${relPath.toLowerCase()}`
    if (seen.has(key)) return
    seen.add(key)
    candidates.push({ source, relPath })
  }

  const previewPath = figureDoc?.previewAssetPath?.trim()
  if (previewPath && /\.(pdf|svg|png)$/i.test(previewPath)) {
    if (previewPath.startsWith('assets/')) {
      push('assets', previewPath.slice('assets/'.length))
    } else if (previewPath.startsWith('draft/')) {
      const rel = previewPath.slice('draft/'.length)
      if (shell.currentVersion >= 1) push('version', rel)
      push('draft', rel)
    } else {
      push('assets', previewPath)
      if (shell.currentVersion >= 1) push('version', previewPath)
      push('draft', previewPath)
    }
  }

  const assetImgs = shell.assets.filter(name => /\.(pdf|svg|png)$/i.test(name)).sort((a, b) => figureNameRank(a) - figureNameRank(b) || a.localeCompare(b))
  const draftImgs = shell.draftFiles.filter(name => /\.(pdf|svg|png)$/i.test(name)).sort((a, b) => figureNameRank(a) - figureNameRank(b) || a.localeCompare(b))

  for (const name of assetImgs) push('assets', name)
  if (shell.currentVersion >= 1) {
    for (const name of draftImgs) push('version', name)
  }
  for (const name of draftImgs) push('draft', name)

  const designated = previewPath && /\.(pdf|svg|png)$/i.test(previewPath) && !intermediate.test(previewPath)
    ? previewPath.replace(/^(assets|draft)\//, '')
    : draftImgs.find(name => !intermediate.test(name) && !/(?:^|\/)concept_/i.test(name))
  const finals = candidates.filter(item => !designated || stem(item.relPath) === stem(designated))
  const svg = finals.find(item => /\.svg$/i.test(item.relPath))
  finals.sort((left, right) => figureNameRank(left.relPath) - figureNameRank(right.relPath))
  let tooLarge = false
  for (const item of finals) {
    const ext = item.relPath.split('.').at(-1)?.toLowerCase() as 'pdf' | 'svg' | 'png' | undefined
    if (!ext || (ext !== 'pdf' && ext !== 'svg' && ext !== 'png')) continue
    try {
      const bytes = item.source === 'assets'
        ? await ws.objects.readAssetBytes(figureId, item.relPath)
        : await ws.objects.readBytes(figureId, item.relPath, item.source === 'version' ? shell.currentVersion : undefined)
      if (bytes.byteLength > MAX_FIGURE_BYTES) {
        tooLarge = true
        continue
      }
      if (isValidFigureBytes(ext, bytes)) {
        return { ext, bytes, ...(svg && { sourceSvgPath: `${svg.source}/${svg.relPath}` }) }
      }
    } catch (cause) {
      const code = (cause as { code?: string }).code
      if (code === 'ENOENT' || code === 'OBJECT_FILE_NOT_FOUND' || code === 'VERSION_NOT_FOUND' || code === 'DRAFT_LIMIT' || code === 'ASSET_LIMIT') {
        if (code === 'DRAFT_LIMIT' || code === 'ASSET_LIMIT') tooLarge = true
        continue
      }
      throw cause
    }
  }

  return {
    reason: tooLarge
      ? '图表成品文件超过单文件 12 MiB 体积上限'
      : '图表尚无可用的 .pdf / .svg / .png 成品文件',
  }
}

interface DiscoveredTarget {
  readonly objectId: string
  readonly hintedKind: 'figure' | 'table'
  readonly slotId?: string
}

function collectCandidateTargets(ws: WerdenWorkspaceService, objectId: string, topicId: string, doc: ManuscriptDocument): DiscoveredTarget[] {
  const targets = new Map<string, DiscoveredTarget>()
  const add = (target: DiscoveredTarget) => {
    const existing = targets.get(target.objectId)
    if (!existing) {
      targets.set(target.objectId, target)
    } else if (!existing.slotId && target.slotId) {
      targets.set(target.objectId, target)
    }
  }

  for (const slot of doc.figureTableStoryboard) {
    if (slot.linkedFigureObjectId) {
      add({ objectId: slot.linkedFigureObjectId, hintedKind: 'figure', slotId: slot.slotId })
    }
    if (slot.linkedTableObjectId) {
      add({ objectId: slot.linkedTableObjectId, hintedKind: 'table', slotId: slot.slotId })
    }
  }

  const snap = ws.topicObjectSnapshot(topicId)
  const activeById = new Map(
    snap.objects
      .filter(row => row.state === 'active' && (row.kind === 'figure' || row.kind === 'table'))
      .map(row => [row.objectId, row.kind as 'figure' | 'table']),
  )

  for (const edge of snap.objectEdges) {
    if (edge.toObjectId !== objectId || edge.crossTopic) continue
    const kind = activeById.get(edge.fromObjectId)
    if (kind) add({ objectId: edge.fromObjectId, hintedKind: kind })
  }

  for (const entry of doc.evidenceMap) {
    for (const witness of entry.witnesses) {
      if (witness.kind !== 'figure' && (witness.kind as string) !== 'table') continue
      const kind = activeById.get(witness.refId)
      if (kind) add({ objectId: witness.refId, hintedKind: kind })
    }
  }

  return [...targets.values()]
}

/**
 * Sync linked figures (draft/figures/<slug>.(pdf|svg|png)) and tables (draft/tables/<slug>.tex)
 * into the manuscript draft directory and update managedAssetsManifest atomically.
 */
export async function syncManagedAssets(
  ws: WerdenWorkspaceService,
  objectId: string,
  expectedRevision: number,
  signal?: AbortSignal,
  options?: SyncManagedAssetsOptions,
): Promise<SyncManagedAssetsResult> {
  signal?.throwIfAborted()
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
    fail('expectedRevision 必须是非负安全整数', 'INVALID_ARGS')
  }
  const { shell, doc } = await loadManuscript(ws, objectId, expectedRevision)
  const topicId = options?.topicId ?? shell.topicId
  requirePrimaryManuscript(ws, objectId, topicId)

  const candidates = collectCandidateTargets(ws, objectId, topicId, doc)
  const entries: ObjectBatchWriteEntry[] = []
  const manifest: ManuscriptManagedAsset[] = []
  const skipped: SyncManagedAssetsSkipped[] = []
  const usedFigureNames = new Set<string>()
  const usedTableNames = new Set<string>()
  const nowIso = new Date().toISOString()

  for (const target of candidates) {
    signal?.throwIfAborted()
    const placement = ws.objectDetailPlacement(target.objectId, topicId)
    if (!placement || (placement.kind !== 'figure' && placement.kind !== 'table')) {
      skipped.push({
        objectId: target.objectId,
        kind: target.hintedKind,
        reason: '关联对象在当前课题不可见、已归档或类型不匹配',
      })
      continue
    }

    let sourceShell: Awaited<ReturnType<WerdenWorkspaceService['objects']['inspect']>>
    try {
      sourceShell = await ws.objects.inspect(target.objectId)
    } catch (cause) {
      if (cause instanceof Error && cause.name === 'AbortError') throw cause
      skipped.push({
        objectId: target.objectId,
        kind: placement.kind,
        reason: '无法读取关联对象状态',
      })
      continue
    }

    if (sourceShell.status !== 'active' || (sourceShell.kind !== 'figure' && sourceShell.kind !== 'table')) {
      skipped.push({
        objectId: target.objectId,
        kind: placement.kind,
        reason: '关联对象已归档或类型不匹配',
      })
      continue
    }

    if (sourceShell.kind === 'figure') {
      const figDoc = await readStructuredJson(ws, target.objectId, 'figure.json', sourceShell.currentVersion, raw =>
        validateObjectDocument('figure', raw),
      )
      const collected = await collectFigureAsset(ws, target.objectId, sourceShell, figDoc)
      if ('reason' in collected) {
        skipped.push({
          objectId: target.objectId,
          kind: 'figure',
          reason: collected.reason,
        })
        continue
      }
      const rawSlug = target.slotId ?? figDoc?.slotLabel ?? placement.title
      const slug = allocateUniqueSlug(toSafeSlug(rawSlug, 'fig', target.objectId), collected.ext, usedFigureNames, target.objectId)
      const sourceSha256 = sha256Hex(collected.bytes)
      const folder = collected.bytes.length > MAX_DRAFT_FILE_BYTES ? 'assets' : 'draft'
      const suffix = folder === 'assets' ? `.${sourceSha256.slice(0, 32)}` : ''
      const name = `figures/${slug}${suffix}.${collected.ext}`
      const targetRelPath = `${folder}/${name}`
      const upstreamStale = Boolean(figDoc?.upstreamStale) || (await ws.objects.computeUpstreamStale(target.objectId, { topicId })).length > 0

      entries.push({
        folder,
        name,
        content: collected.bytes,
      })
      manifest.push({
        kind: 'figure',
        objectId: target.objectId,
        targetRelPath,
        sourceVersion: sourceShell.currentVersion,
        sourceSha256,
        ...(collected.sourceSvgPath && { sourceSvgPath: collected.sourceSvgPath }),
        ...(collected.ext === 'svg' && { warning: '仅有 SVG，pdflatex 需要先转换为 PDF 或 PNG 再同步。' }),
        stale: upstreamStale,
        syncedAt: nowIso,
      })
      continue
    }

    const tableDoc = await readStructuredJson(ws, target.objectId, 'table.json', sourceShell.currentVersion, raw =>
      validateObjectDocument('table', raw),
    )
    if (!tableDoc) {
      skipped.push({
        objectId: target.objectId,
        kind: 'table',
        reason: '表格对象缺少 table.json',
      })
      continue
    }

    const rawSlug = target.slotId ?? tableDoc.slotLabel ?? placement.title
    const slug = allocateUniqueSlug(toSafeSlug(rawSlug, 'tab', target.objectId), 'tex', usedTableNames, target.objectId)
    const texContent = formatTableBooktabsTex(tableDoc, { label: slug, sourceObjectId: target.objectId })
    const texBytes = Buffer.from(texContent, 'utf8')
    if (texBytes.byteLength > MAX_DRAFT_FILE_BYTES) {
      skipped.push({
        objectId: target.objectId,
        kind: 'table',
        reason: '生成的 LaTeX 表格片段超过 draft/ 单文件 2 MiB 上限',
      })
      continue
    }

    const relInDraft = `tables/${slug}.tex`
    const targetRelPath = `draft/${relInDraft}`
    const upstreamStale =
      Boolean(tableDoc.upstreamStale)
      || tableDoc.rows.some(row => row.stale === true)
      || (await ws.objects.computeUpstreamStale(target.objectId, { topicId })).length > 0

    entries.push({
      folder: 'draft',
      name: relInDraft,
      content: texContent,
    })
    manifest.push({
      kind: 'table',
      objectId: target.objectId,
      targetRelPath,
      sourceVersion: sourceShell.currentVersion,
      sourceSha256: sha256Hex(texBytes),
      stale: upstreamStale,
      syncedAt: nowIso,
    })
  }

  signal?.throwIfAborted()
  const previous = doc.managedAssetsManifest ?? []
  const unavailable = previous.filter(asset => skipped.some(item => item.objectId === asset.objectId)).map(asset => ({ ...asset, stale: true }))
  const changed = previous.length !== manifest.length || manifest.some(asset => !previous.some(old =>
    old.objectId === asset.objectId && old.targetRelPath === asset.targetRelPath && old.sourceSha256 === asset.sourceSha256))
  const nextDoc = validateObjectDocument('manuscript', {
    ...doc,
    ...(changed && doc.preSubmissionAudit && { auditOutdated: true }),
    ...(changed && doc.compileState && { compileState: { status: 'idle' } }),
    managedAssetsManifest: [...manifest, ...unavailable],
  })
  entries.push({
    folder: 'draft',
    name: 'manuscript.json',
    content: JSON.stringify(nextDoc),
    expectedKind: 'manuscript',
  })

  const updatedShell = await ws.objects.writeBatch(
    objectId,
    entries,
    expectedRevision,
    options?.provenance,
    () => {
      signal?.throwIfAborted()
      requirePrimaryManuscript(ws, objectId, topicId)
    },
  )

  return {
    objectId,
    draftRevision: updatedShell.draftRevision,
    syncedCount: manifest.length,
    manifest: manifest.map(asset => asset.targetRelPath.startsWith('assets/')
      ? { ...asset, stagedAttachmentPath: asset.targetRelPath } : asset),
    writtenPaths: manifest.map(item => item.targetRelPath),
    skipped,
  }
}

export function createSyncAssetsTool(ctx: Context) {
  return defineTool({
    name: 'werden_manuscript_sync_assets',
    description: '读取本课题关联的 figure（.pdf/.svg/.png）与 table（生成 booktabs .tex）对象，原子同步至 draft/figures/ 与 draft/tables/ 并更新 manuscript.json 的 managedAssetsManifest。',
    parameters: {
      objectId: { type: 'string', required: true, description: 'manuscript 对象 UUID。' },
      expectedDraftRevision: { type: 'integer', required: true, description: '读写前核验的草稿修订号。' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          objectId: { type: 'string', required: true },
          draftRevision: { type: 'integer', required: true },
          result: { type: 'object', additionalProperties: true, required: true },
        },
      },
      render: (_args, value) => [{ type: 'text' as const, text: JSON.stringify(value) }],
      presentationMeta: (_args, value) => ({
        werdenCard: 'domain-summary',
        domain: 'manuscript',
        title: '手稿受管图表与三线表同步',
        objectId: value.objectId,
      }),
    },
    async execute(args, exec) {
      if (!Number.isSafeInteger(args.expectedDraftRevision) || args.expectedDraftRevision < 0) {
        throw new ToolArgsError(['expectedDraftRevision 必须是非负安全整数'])
      }
      const { ws, topicId, binding } = scope(ctx, args.objectId, exec as ToolExec)
      const provenance = turnProvenance(binding, exec as ToolRunContext)
      const result = await syncManagedAssets(ws, args.objectId, args.expectedDraftRevision, exec.signal, {
        topicId,
        provenance,
      })
      return {
        objectId: args.objectId,
        draftRevision: result.draftRevision,
        result: {
          objectId: result.objectId,
          draftRevision: result.draftRevision,
          syncedCount: result.syncedCount,
          manifest: result.manifest.map(item => ({ ...item })),
          writtenPaths: [...result.writtenPaths],
          skipped: result.skipped.map(item => ({ ...item })),
        },
      }
    },
  })
}
