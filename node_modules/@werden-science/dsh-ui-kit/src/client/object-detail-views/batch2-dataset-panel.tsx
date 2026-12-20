import { useEffect, useMemo, useState } from 'react'
import {
  AlertCircleIcon,
  ArrowUpRightIcon,
  CheckCircle2Icon,
  CheckIcon,
  CopyIcon,
  FileCode2Icon,
  FileImageIcon,
  FileSpreadsheetIcon,
  FileTextIcon,
  FolderPlusIcon,
  HardDriveIcon,
  RefreshCwIcon,
  SparklesIcon,
  UploadIcon,
} from 'lucide-react'
import type { DatasetDocument, DatasetFileTreeIndex, ObjectAskRequest, ObjectDetail } from '@werden-science/dsh-contracts'
import type { DatasetTreeResult } from '../object-detail-actions.ts'
import { Badge } from '../registry/ui/badge.tsx'
import { Button } from '../registry/ui/button.tsx'
import {
  ContextMenu,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '../registry/ui/context-menu.tsx'
import { FileTree, FileTreeFile, FileTreeFolder } from '../registry/ui/file-tree.tsx'
import {
  ProportionBar,
  type ProportionSegment,
} from '../registry/blocks/agent-ui/research-workbench/research-surface.tsx'
import {
  DATASET_ORIGIN_LABELS,
  buildDatasetTreeNodes,
  formatDatasetBytes,
  type DatasetTreeNode,
} from './dataset.ts'

export interface DatasetLinkedTarget {
  readonly id: string
  readonly address: string
  readonly title: string
}

export interface Batch2DatasetPanelProps {
  detail: ObjectDetail<'dataset'>
  stageId: string
  onSelectStage: (stageId: string) => void
  onOpenAddress: (address: string, opts?: { newTab?: boolean }) => void
  onAskFragment?: (request: ObjectAskRequest) => void
  onFetchDatasetTree?: (opts?: { maxDepth?: number; limit?: number }) => Promise<DatasetTreeResult>
  linkedExperiments?: readonly DatasetLinkedTarget[]
}

const CODE_EXTS = new Set(['py', 'sh', 'r', 'jl', 'm', 'js', 'ts', 'sql'])
const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'tif', 'tiff', 'svg', 'bmp', 'webp'])
const TABLE_EXTS = new Set(['csv', 'tsv', 'xlsx', 'xls', 'parquet', 'feather', 'h5', 'hdf5', 'nc'])

function treeEntryIcon(ext: string) {
  if (TABLE_EXTS.has(ext)) {
    return <FileSpreadsheetIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
  }
  if (IMAGE_EXTS.has(ext)) {
    return <FileImageIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
  }
  if (CODE_EXTS.has(ext)) {
    return <FileCode2Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
  }
  return <FileTextIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
}

function UsageMeter({ pct }: { pct: number }) {
  const clamped = Math.max(4, Math.min(100, pct))
  return (
    <span aria-hidden className="inline-flex h-1 w-10 shrink-0 overflow-hidden rounded-full bg-muted">
      <span style={{ width: `${clamped}%` }} className="block h-full rounded-full bg-foreground/70" />
    </span>
  )
}

function findNodeById(nodes: readonly DatasetTreeNode[], id: string | null): DatasetTreeNode | null {
  if (!id) return null
  for (const node of nodes) {
    if (node.id === id) return node
    if (node.children.length > 0) {
      const found = findNodeById(node.children, id)
      if (found) return found
    }
  }
  return null
}

function renderTreeNodes(nodes: readonly DatasetTreeNode[]): React.ReactNode {
  return nodes.map((entry) => {
    if (entry.kind === 'folder') {
      return (
        <FileTreeFolder
          key={entry.id}
          id={entry.id}
          name={entry.name}
          suffix={
            <span className="inline-flex shrink-0 items-center gap-2 font-mono text-xs text-muted-foreground tabular-nums">
              {entry.usagePct !== undefined ? <UsageMeter pct={entry.usagePct} /> : null}
              {entry.usagePct !== undefined ? (
                <span className="w-7 text-right">{entry.usagePct}%</span>
              ) : null}
              <span className="w-14 text-right">{entry.sizeLabel}</span>
            </span>
          }
        >
          {entry.children.length > 0 ? renderTreeNodes(entry.children) : null}
        </FileTreeFolder>
      )
    }

    const broken = entry.integrity !== 'ok'
    return (
      <FileTreeFile
        key={entry.id}
        id={entry.id}
        name={entry.name}
        icon={treeEntryIcon(entry.ext)}
        suffix={
          <span className="inline-flex shrink-0 items-center gap-1.5 font-mono text-xs tabular-nums">
            {entry.roleLabel ? (
              <span
                className={
                  broken
                    ? 'rounded-sm bg-destructive/15 px-1.5 py-0.5 text-destructive'
                    : 'rounded-sm bg-muted px-1.5 py-0.5 text-muted-foreground'
                }
              >
                {entry.roleLabel}
              </span>
            ) : null}
            {entry.usagePct !== undefined && !broken ? <UsageMeter pct={entry.usagePct} /> : null}
            <span className="w-14 text-right text-muted-foreground">{entry.sizeLabel}</span>
          </span>
        }
      />
    )
  })
}

function deriveCompositionSegments(
  doc: DatasetDocument,
  index: DatasetFileTreeIndex | undefined,
): ProportionSegment[] {
  if (!index || index.entries.length === 0) {
    const fallbackCount = doc.storage.bundledPaths?.length ?? 0
    if (fallbackCount <= 0) return []
    return [{ id: 'bundled', label: '材料文件', count: fallbackCount, tone: 'primary' }]
  }
  const counts = { raw: 0, script: 0, derived: 0, other: 0, broken: 0 }
  for (const entry of index.entries) {
    if (entry.kind !== 'file') continue
    if (entry.integrity !== 'ok') {
      counts.broken += 1
    } else if (entry.role === 'script') {
      counts.script += 1
    } else if (entry.role === 'derived') {
      counts.derived += 1
    } else if (entry.role === 'other') {
      counts.other += 1
    } else {
      counts.raw += 1
    }
  }
  const segments: ProportionSegment[] = []
  if (counts.raw > 0) segments.push({ id: 'raw', label: '原始材料', count: counts.raw, tone: 'primary' })
  if (counts.derived > 0) segments.push({ id: 'derived', label: '整理产物', count: counts.derived, tone: 'secondary' })
  if (counts.script > 0) segments.push({ id: 'script', label: '处理脚本', count: counts.script, tone: 'muted' })
  if (counts.other > 0) segments.push({ id: 'other', label: '说明文件', count: counts.other, tone: 'muted' })
  if (counts.broken > 0) segments.push({ id: 'broken', label: '缺失或失配', count: counts.broken, tone: 'destructive' })
  return segments
}

function summarizePrimaryFormats(doc: DatasetDocument, index: DatasetFileTreeIndex | undefined): string {
  if (index?.primaryFormats.length) {
    return index.primaryFormats.slice(0, 3).map(f => f.toUpperCase()).join(' · ')
  }
  const paths = doc.storage.bundledPaths ?? []
  const exts = new Set<string>()
  for (const p of paths) {
    const dot = p.lastIndexOf('.')
    if (dot > 0 && dot < p.length - 1) exts.add(p.slice(dot + 1).toUpperCase())
  }
  return exts.size > 0 ? [...exts].slice(0, 3).join(' · ') : '未登记'
}

export function Batch2DatasetPanel({
  detail,
  stageId,
  onSelectStage,
  onOpenAddress,
  onAskFragment,
  onFetchDatasetTree,
  linkedExperiments = [],
}: Batch2DatasetPanelProps) {
  const doc = detail.document
  const [liveTree, setLiveTree] = useState<DatasetFileTreeIndex | undefined>(doc?.storage.fileTreeIndex)
  const [loadingTree, setLoadingTree] = useState(false)
  const [treeError, setTreeError] = useState<string | null>(null)
  const [copiedPath, setCopiedPath] = useState(false)

  useEffect(() => {
    setLiveTree(doc?.storage.fileTreeIndex)
    setTreeError(null)
    setCopiedPath(false)
  }, [detail.objectId, detail.version, detail.draftRevision, doc?.storage.fileTreeIndex])

  const effectiveTree: DatasetFileTreeIndex | undefined = useMemo(() => {
    if (liveTree && liveTree.entries.length > 0) return liveTree
    if (!doc) return undefined
    const paths = doc.storage.bundledPaths ?? []
    if (paths.length === 0) return liveTree
    return {
      totalFiles: paths.length,
      totalFolders: 0,
      totalSizeBytes: 0,
      primaryFormats: [],
      entries: paths.map(p => ({ path: p, kind: 'file' as const, integrity: 'ok' as const })),
    }
  }, [doc, liveTree])

  const treeModel = useMemo(() => buildDatasetTreeNodes(effectiveTree), [effectiveTree])
  const [expanded, setExpanded] = useState<string[]>(() => treeModel.folderIds)
  const [selectedId, setSelectedId] = useState<string | null>(() => treeModel.firstFileId)

  useEffect(() => {
    setExpanded(treeModel.folderIds)
    setSelectedId(treeModel.firstFileId)
  }, [detail.objectId, detail.version, treeModel.folderIds, treeModel.firstFileId])

  const selectedEntry = useMemo(
    () => findNodeById(treeModel.roots, selectedId),
    [treeModel.roots, selectedId],
  )

  if (!doc) {
    return (
      <div className="flex flex-col gap-2 py-4 text-xs text-muted-foreground">
        <span>该数据集暂无结构化说明文档。</span>
        {detail.reason ? <span className="text-destructive">{detail.reason}</span> : null}
      </div>
    )
  }

  const originKind = doc.datasheet.originKind
  const originLabel = DATASET_ORIGIN_LABELS[originKind]
  const isUploaded = originKind === 'user_uploaded' || originKind === 'self_collected' || originKind === 'self_annotated'
  const isExternal = originKind === 'external_benchmark' || doc.storage.mode === 'external_pointer'
  const storageLabel = doc.storage.mode === 'bundled_assets'
    ? '仓内托管'
    : `外部引用 · ${doc.storage.externalPointer?.uriOrPath ?? '未记录路径'}`

  const integrityIssues = (effectiveTree?.entries ?? []).filter(e => e.integrity !== 'ok')
  const hasStale = Boolean(detail.staleReasons?.length)
  const isBroken = integrityIssues.length > 0 || hasStale
  const brokenSummary = integrityIssues.length > 0
    ? `检测到 ${integrityIssues.length} 个文件缺失或校验失配（${integrityIssues[0]?.path ?? ''}）`
    : detail.staleReasons?.[0]
      ? '上游依赖已变更，建议检查并刷新数据索引。'
      : undefined

  const fileCount = effectiveTree?.totalFiles ?? doc.storage.bundledPaths?.length ?? 0
  const folderCount = Math.max(effectiveTree?.totalFolders ?? 0, treeModel.folderIds.length)
  const totalSize = effectiveTree && effectiveTree.totalSizeBytes > 0
    ? formatDatasetBytes(effectiveTree.totalSizeBytes)
    : doc.storage.externalPointer?.totalSizeHuman ?? '—'
  const primaryFormat = summarizePrimaryFormats(doc, effectiveTree)
  const composition = deriveCompositionSegments(doc, effectiveTree)

  const buildSummaryParts: string[] = []
  if (doc.datasheet.builtByScriptPath) buildSummaryParts.push(doc.datasheet.builtByScriptPath)
  if (doc.datasheet.sourceDatasetId) buildSummaryParts.push(`基于 ${doc.datasheet.sourceDatasetId}`)
  if (!buildSummaryParts.length) {
    buildSummaryParts.push(isUploaded ? '本地文件上传' : isExternal ? '外部基准引用' : doc.datasheet.collectionProtocolSummary || '已登记材料')
  }
  const buildSummary = buildSummaryParts.join(' · ')
  const shortChecksum = doc.storage.manifestSha256
    ? `sha ${doc.storage.manifestSha256.slice(0, 4)}…${doc.storage.manifestSha256.slice(-4)}`
    : '未校验'

  const sendAsk = (
    labelSuffix: string,
    suggestedPrompt: string,
    actionHint: ObjectAskRequest['actionHint'] = 'ask',
  ) => {
    onAskFragment?.({
      topicId: detail.topicId,
      objectId: detail.objectId,
      address: detail.address,
      label: `${detail.title} · ${labelSuffix}`,
      kind: 'object_fragment',
      source: detail.source,
      ...(detail.version > 0 ? { version: detail.version } : {}),
      draftRevision: detail.draftRevision,
      actionHint,
      suggestedPrompt,
    })
  }

  const copySelectedPath = (relPath: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(relPath)
    }
    setCopiedPath(true)
    window.setTimeout(() => setCopiedPath(false), 1600)
  }

  const refreshFullTree = async () => {
    if (!onFetchDatasetTree || loadingTree) return
    setLoadingTree(true)
    setTreeError(null)
    try {
      const result = await onFetchDatasetTree({ maxDepth: 8, limit: 1000 })
      setLiveTree(result.fileTreeIndex ?? undefined)
    } catch (err) {
      setTreeError(err instanceof Error ? err.message : '读取目录索引失败')
    } finally {
      setLoadingTree(false)
    }
  }

  /* ------------------------------ Tab 2: 文件 ------------------------------ */
  if (stageId === 'files') {
    const isAllExpanded = treeModel.folderIds.length > 0 && expanded.length >= treeModel.folderIds.length
    const truncatedCount = effectiveTree?.truncatedCount ?? 0

    return (
      <div className="flex min-w-0 flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-mono text-muted-foreground tabular-nums">
            {folderCount} 目录 · {fileCount} 文件 · {totalSize}
          </span>
          <div className="flex shrink-0 items-center gap-1">
            {treeModel.folderIds.length > 0 ? (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => setExpanded(isAllExpanded ? [] : treeModel.folderIds)}
              >
                {isAllExpanded ? '全部收起' : '全部展开'}
              </Button>
            ) : null}
            {onFetchDatasetTree ? (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                disabled={loadingTree}
                onClick={() => void refreshFullTree()}
              >
                <RefreshCwIcon className={loadingTree ? 'animate-spin' : undefined} aria-hidden />
                {loadingTree ? '扫描中' : '刷新索引'}
              </Button>
            ) : null}
            {onAskFragment ? (
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={() =>
                  sendAsk(
                    '追加文件',
                    `向数据集「${detail.title}」追加本地新文件，并生成新的只读版本快照（不覆盖当前版本）。`,
                    'clean_dataset',
                  )
                }
              >
                <FolderPlusIcon aria-hidden />
                追加文件
              </Button>
            ) : null}
          </div>
        </div>

        {treeError ? (
          <div role="alert" className="flex items-center justify-between gap-2 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive">
            <span className="truncate">{treeError}</span>
          </div>
        ) : null}

        {truncatedCount > 0 ? (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground">
            <span className="tabular-nums">目录条目过多，当前已折叠其余 {truncatedCount} 项以保持流畅。</span>
            {onFetchDatasetTree ? (
              <Button type="button" variant="ghost" size="xs" disabled={loadingTree} onClick={() => void refreshFullTree()}>
                展开更多
              </Button>
            ) : null}
          </div>
        ) : null}

        {treeModel.roots.length > 0 ? (
          <ContextMenuTrigger>
            <div
              className="max-h-72 overflow-y-auto border-y border-border bg-background"
              onContextMenu={(event) => {
                const node = event.target instanceof Element ? event.target : null
                const id = node?.closest('[data-id]')?.getAttribute('data-id')
                if (id) setSelectedId(id)
              }}
            >
              <FileTree
                stickyFolders
                expanded={expanded}
                onExpandedChange={setExpanded}
                selected={selectedId}
                onSelectedChange={setSelectedId}
                aria-label={`${detail.title} 文件目录`}
              >
                {renderTreeNodes(treeModel.roots)}
              </FileTree>
            </div>
            <ContextMenu
              aria-label="数据集文件操作"
              onAction={(key) => {
                if (!selectedEntry) return
                if (key === 'copy') copySelectedPath(selectedEntry.path)
                if (key === 'ask') {
                  sendAsk(
                    selectedEntry.name,
                    `结合数据集「${detail.title}」中的 ${selectedEntry.path} 进行检查或预处理。`,
                    'clean_dataset',
                  )
                }
                if (key === 'append') {
                  sendAsk(
                    '追加文件',
                    `向数据集「${detail.title}」的 ${selectedEntry.path} 追加新文件并生成新版只读快照。`,
                    'clean_dataset',
                  )
                }
              }}
            >
              <ContextMenuItem id="copy" icon={CopyIcon}>
                复制相对路径
              </ContextMenuItem>
              <ContextMenuItem id="ask" icon={SparklesIcon}>
                @ 引用到对话
              </ContextMenuItem>
              <ContextMenuSeparator />
              <ContextMenuItem id="append" icon={FolderPlusIcon}>
                追加文件（新版快照）
              </ContextMenuItem>
            </ContextMenu>
          </ContextMenuTrigger>
        ) : (
          <div className="flex flex-col items-center justify-center gap-2 border-y border-border py-8 text-xs text-muted-foreground">
            <span>暂未索引到文件目录。</span>
            {onFetchDatasetTree ? (
              <Button type="button" variant="outline" size="xs" disabled={loadingTree} onClick={() => void refreshFullTree()}>
                立即扫描目录
              </Button>
            ) : null}
          </div>
        )}

        {selectedEntry ? (
          <div className="flex items-center justify-between gap-2 rounded-lg bg-muted/40 px-3 py-2 text-xs">
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="truncate font-mono font-medium text-foreground" title={selectedEntry.path}>
                {selectedEntry.path}
              </span>
              <span className="text-muted-foreground tabular-nums">
                {selectedEntry.kind === 'folder' ? '目录资产' : '原材料文件（只读，不展开正文）'} ·{' '}
                {selectedEntry.sizeLabel}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => copySelectedPath(selectedEntry.path)}
              >
                {copiedPath ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}
                {copiedPath ? '已复制' : '路径'}
              </Button>
              {onAskFragment ? (
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  onClick={() =>
                    sendAsk(
                      selectedEntry.name,
                      `结合数据集「${detail.title}」中的 ${selectedEntry.path} 进行检查或预处理。`,
                      'clean_dataset',
                    )
                  }
                >
                  @ 引用
                </Button>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
    )
  }

  /* ------------------------------ Tab 1: 概览 ------------------------------ */
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {/* Zone 1: 来源身份与简介 */}
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex min-w-0 items-center gap-1.5">
            <Badge variant={isBroken ? 'destructive' : 'secondary'}>
              {isUploaded ? (
                <UploadIcon aria-hidden />
              ) : isBroken ? (
                <AlertCircleIcon aria-hidden />
              ) : (
                <SparklesIcon aria-hidden />
              )}
              {originLabel}
            </Badge>
            <span className="inline-flex min-w-0 items-center gap-1 text-muted-foreground">
              <HardDriveIcon className="size-3 shrink-0" aria-hidden />
              <span className="truncate">{storageLabel}</span>
            </span>
          </div>
          <span className={isBroken ? 'font-mono font-medium text-destructive tabular-nums' : 'font-mono text-muted-foreground tabular-nums'}>
            {isBroken ? '校验异常' : '只读快照'}
          </span>
        </div>

        <p className="text-xs leading-relaxed text-foreground">
          {doc.datasheet.description || '未填写数据集简介。'}
        </p>

        {isBroken && brokenSummary ? (
          <div className="flex items-center justify-between gap-2 rounded-lg bg-destructive/10 px-3 py-2 text-xs">
            <span className="inline-flex min-w-0 items-center gap-1.5 text-destructive">
              <AlertCircleIcon className="size-3.5 shrink-0" aria-hidden />
              <span className="truncate">{brokenSummary}</span>
            </span>
            <Button type="button" variant="outline" size="xs" onClick={() => onSelectStage('files')}>
              定位文件
            </Button>
          </div>
        ) : null}
      </div>

      {/* Zone 2: 通用 3 栏硬指标（100% 全学科普适） */}
      <div className="grid grid-cols-3 divide-x divide-border border-y border-border text-xs">
        <div className="flex flex-col gap-0.5 py-2.5 pr-3">
          <span className="text-muted-foreground">文件数</span>
          <span className="font-mono font-semibold text-foreground tabular-nums">{fileCount}</span>
        </div>
        <div className="flex flex-col gap-0.5 px-3 py-2.5">
          <span className="text-muted-foreground">总大小</span>
          <span className="font-mono font-semibold text-foreground tabular-nums">{totalSize}</span>
        </div>
        <div className="flex flex-col gap-0.5 py-2.5 pl-3">
          <span className="text-muted-foreground">主要格式</span>
          <span className="truncate font-semibold text-foreground">{primaryFormat}</span>
        </div>
      </div>

      {/* Zone 3: 资产构成比例条 */}
      {composition.length > 0 ? (
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-medium text-foreground">目录构成</span>
            <Button type="button" variant="ghost" size="xs" onClick={() => onSelectStage('files')}>
              查看目录
              <ArrowUpRightIcon aria-hidden />
            </Button>
          </div>
          <ProportionBar label="目录构成" segments={composition} />
        </div>
      ) : null}

      {/* Zone 4: 通用资产元信息与去向 */}
      <div className="flex flex-col divide-y divide-border text-xs">
        <div className="flex items-center justify-between gap-3 py-2.5">
          <span className="shrink-0 text-muted-foreground">来源与构建</span>
          <span className="min-w-0 truncate text-right font-medium text-foreground" title={buildSummary}>
            {buildSummary}
          </span>
        </div>
        <div className="flex items-center justify-between gap-3 py-2.5">
          <span className="inline-flex shrink-0 items-center gap-1.5 text-muted-foreground">
            {isBroken ? (
              <AlertCircleIcon className="size-3.5 text-destructive" aria-hidden />
            ) : (
              <CheckCircle2Icon className="size-3.5 text-foreground/75" aria-hidden />
            )}
            <span>完整性校验</span>
          </span>
          <span
            className={
              isBroken
                ? 'font-mono font-medium text-destructive tabular-nums'
                : 'rounded-sm bg-muted px-1.5 py-0.5 font-mono text-foreground tabular-nums'
            }
          >
            {shortChecksum}
          </span>
        </div>
        <div className="flex items-center justify-between gap-3 py-2.5">
          <span className="shrink-0 text-muted-foreground">关联实验</span>
          {linkedExperiments.length > 0 ? (
            <div className="flex flex-wrap justify-end gap-1">
              {linkedExperiments.slice(0, 3).map((exp) => (
                <Button
                  key={exp.id}
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={() => onOpenAddress(exp.address, { newTab: true })}
                >
                  {exp.title}
                  <ArrowUpRightIcon aria-hidden />
                </Button>
              ))}
            </div>
          ) : (
            <span className="text-muted-foreground">暂未被实验引用</span>
          )}
        </div>
      </div>

      {/* Zone 5: 通用底栏动作 */}
      <div className="grid grid-cols-2 gap-2 border-t border-border pt-3">
        {isBroken ? (
          <>
            <Button
              type="button"
              size="xs"
              disabled={!onAskFragment}
              onClick={() =>
                sendAsk(
                  '修复校验异常',
                  `重新扫描「${detail.title}」目录索引，核对并修复缺失或校验失配的文件分片。`,
                  'repair_dataset',
                )
              }
            >
              检查并修复资产
            </Button>
            <Button type="button" variant="outline" size="xs" onClick={() => onSelectStage('files')}>
              查看文件 ({fileCount})
            </Button>
          </>
        ) : isUploaded ? (
          <>
            <Button
              type="button"
              size="xs"
              disabled={!onAskFragment}
              onClick={() =>
                sendAsk(
                  '清洗整理',
                  `基于本地上传材料「${detail.title}」，编写预处理脚本清洗整理并生成新版数据集快照。`,
                  'clean_dataset',
                )
              }
            >
              <SparklesIcon aria-hidden />
              让 Agent 清洗 / 整理
            </Button>
            <Button type="button" variant="outline" size="xs" onClick={() => onSelectStage('files')}>
              查看文件 ({fileCount})
            </Button>
          </>
        ) : (
          <>
            <Button
              type="button"
              size="xs"
              disabled={!onAskFragment}
              onClick={() =>
                sendAsk(
                  '发起实验',
                  `以只读数据集「${detail.title}」为输入，设计并创建一个新的实验方案。`,
                  'spawn_experiment',
                )
              }
            >
              基于此数据发起实验
              <ArrowUpRightIcon aria-hidden />
            </Button>
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={!onAskFragment}
              onClick={() =>
                sendAsk(
                  '继续加工',
                  `对数据集「${detail.title}」执行补充清洗或格式整理，并输出新版本快照。`,
                  'clean_dataset',
                )
              }
            >
              让 Agent 整理 / 加工
            </Button>
          </>
        )}
      </div>
    </div>
  )
}
