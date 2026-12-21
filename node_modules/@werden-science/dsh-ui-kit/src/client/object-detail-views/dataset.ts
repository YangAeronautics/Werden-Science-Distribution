import type { DatasetDocument, DatasetFileTreeIndex, DatasetOriginKind, ObjectDetailFile, ObjectStaleReason } from '@werden-science/dsh-contracts'
import type { ReadingStage } from './records.ts'

export const DATASET_ORIGIN_LABELS: Record<DatasetOriginKind, string> = {
  user_uploaded: '本地上传',
  self_collected: '本地上传',
  self_annotated: '本地上传',
  agent_built: 'Agent 构建',
  derived_from_public: 'Agent 构建',
  synthetic: 'Agent 构建',
  external_benchmark: '外部引用',
}

export const DATASET_ROLE_LABELS: Record<'raw' | 'script' | 'derived' | 'other', string> = {
  raw: '原始',
  script: '清洗脚本',
  derived: '整理产物',
  other: '说明',
}

export function formatDatasetBytes(bytes?: number): string {
  if (bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return '—'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

export interface DatasetTreeNode {
  readonly id: string
  readonly name: string
  readonly path: string
  readonly kind: 'folder' | 'file'
  readonly sizeBytes: number
  readonly sizeLabel: string
  readonly usagePct?: number
  readonly roleLabel?: string
  readonly integrity: 'ok' | 'missing' | 'mismatch'
  readonly ext: string
  readonly children: DatasetTreeNode[]
}

function cleanRelPath(raw: string): string {
  return raw.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
}

export function buildDatasetTreeNodes(index: DatasetFileTreeIndex | undefined): {
  roots: DatasetTreeNode[]
  folderIds: string[]
  firstFileId: string | null
} {
  if (!index || !index.entries.length) {
    return { roots: [], folderIds: [], firstFileId: null }
  }
  const totalBytes = Math.max(1, index.totalSizeBytes)
  const folderMap = new Map<string, DatasetTreeNode>()
  const roots: DatasetTreeNode[] = []
  const folderIds: string[] = []
  let firstFileId: string | null = null

  const ensureFolder = (relPath: string): DatasetTreeNode => {
    const existing = folderMap.get(relPath)
    if (existing) return existing
    const parts = relPath.split('/')
    const name = parts[parts.length - 1] ?? relPath
    const node: DatasetTreeNode = {
      id: `dir:${relPath}`,
      name,
      path: `${relPath}/`,
      kind: 'folder',
      sizeBytes: 0,
      sizeLabel: '—',
      integrity: 'ok',
      ext: '',
      children: [],
    }
    folderMap.set(relPath, node)
    folderIds.push(node.id)
    if (parts.length > 1) {
      const parent = ensureFolder(parts.slice(0, -1).join('/'))
      parent.children.push(node)
    } else {
      roots.push(node)
    }
    return node
  }

  for (const entry of index.entries) {
    const clean = cleanRelPath(entry.path)
    if (!clean) continue
    if (entry.kind === 'folder') {
      const folder = ensureFolder(clean)
      if (entry.integrity !== 'ok') {
        folderMap.set(clean, { ...folder, integrity: entry.integrity })
      }
      continue
    }
    const parts = clean.split('/')
    const name = parts[parts.length - 1] ?? clean
    const dot = name.lastIndexOf('.')
    const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
    const sizeBytes = entry.sizeBytes ?? 0
    const usagePct = entry.integrity === 'ok' && index.totalSizeBytes > 0
      ? Math.max(1, Math.round((sizeBytes / totalBytes) * 100))
      : undefined
    const roleLabel =
      entry.integrity === 'missing'
        ? '缺失'
        : entry.integrity === 'mismatch'
          ? '失配'
          : entry.role && entry.role !== 'other'
            ? DATASET_ROLE_LABELS[entry.role]
            : undefined
    const fileNode: DatasetTreeNode = {
      id: `file:${clean}`,
      name,
      path: clean,
      kind: 'file',
      sizeBytes,
      sizeLabel: entry.integrity === 'ok' ? formatDatasetBytes(sizeBytes) : '—',
      ...(usagePct !== undefined ? { usagePct } : {}),
      ...(roleLabel !== undefined ? { roleLabel } : {}),
      integrity: entry.integrity,
      ext,
      children: [],
    }
    if (!firstFileId) firstFileId = fileNode.id
    if (parts.length > 1) {
      const parent = ensureFolder(parts.slice(0, -1).join('/'))
      parent.children.push(fileNode)
    } else {
      roots.push(fileNode)
    }
  }

  const rollup = (node: DatasetTreeNode): number => {
    if (node.kind === 'file') return node.sizeBytes
    let sum = 0
    for (const child of node.children) sum += rollup(child)
    const mutable = node as { sizeBytes: number; sizeLabel: string; usagePct?: number }
    mutable.sizeBytes = sum
    mutable.sizeLabel = sum > 0 ? formatDatasetBytes(sum) : '—'
    if (sum > 0 && index.totalSizeBytes > 0) {
      mutable.usagePct = Math.max(1, Math.round((sum / totalBytes) * 100))
    }
    return sum
  }
  for (const root of roots) rollup(root)

  return { roots, folderIds, firstFileId }
}

export function datasetStages(
  doc: DatasetDocument,
  _files: readonly ObjectDetailFile[],
  sourceIssues = false,
  staleReasons?: readonly ObjectStaleReason[],
): ReadingStage[] {
  const index = doc.storage.fileTreeIndex
  const hasTreeError = Boolean(index?.entries.some(e => e.integrity !== 'ok'))
  const hasIssue = Boolean(sourceIssues || hasTreeError || staleReasons?.length)
  const fileCount = index?.totalFiles ?? doc.storage.bundledPaths?.length ?? 0

  return [
    {
      id: 'overview',
      label: '概览',
      ...(hasIssue ? { indicator: 'warn' as const } : {}),
    },
    {
      id: 'files',
      label: '文件',
      ...(fileCount > 0 ? { count: fileCount } : {}),
    },
  ]
}
