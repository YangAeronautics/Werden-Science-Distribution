import { createHash, createHmac } from 'node:crypto'
import { closeSync, constants, fstatSync, lstatSync, openSync, readdirSync, readSync, realpathSync } from 'node:fs'
import { join, relative } from 'node:path'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { isStructuredObjectKind, type DatasetDocument, type DatasetFileTreeIndex, type DetailIssue, type ExperimentDocument, type FileDescriptor,
  type ObjectDetailFile, type ObjectDetailKind, type ObjectPreviewRequest } from '@werden-science/dsh-contracts'
import { primaryFile } from './deliverable-content.ts'
import { objectFile, objectFiles, plain } from './object-paths.ts'

const MiB = 1024 * 1024
const maxFiles = 8
const maxBytes = 4 * MiB
const formats = new Map<string, ObjectDetailFile['format']>([
  ['md', 'markdown'], ['markdown', 'markdown'], ['txt', 'text'], ['tex', 'tex'], ['bib', 'text'], ['csv', 'csv'], ['tsv', 'tsv'],
  ['svg', 'svg'], ['json', 'json'], ['py', 'code'], ['r', 'code'], ['pdf', 'pdf'], ['png', 'image'],
  ['jpg', 'image'], ['jpeg', 'image'], ['webp', 'image'],
])
const digest = (input: Buffer | string) => createHash('sha256').update(input).digest('hex')
const invalidFile = () => new HarnessError('预览文件缺失、不是常规文件或读取期间发生改变', 'OBJECT_FILE_CHANGED')

/** Only a known leaf under the selected ObjectStore directory can enter a snapshot. */
export function detailBytes(root: string, name: string, limit = 2 * MiB) {
  const path = objectFile(root, name)
  const before = plain(path)
  if (!before?.isFile()) throw invalidFile()
  if (before.size > limit) throw new HarnessError('已达到对象预览体积上限', 'PREVIEW_LIMIT')
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile() || stat.nlink !== 1 || stat.dev !== before.dev || stat.ino !== before.ino || stat.size !== before.size ||
        relative(realpathSync(root), realpathSync(path)).replaceAll('\\', '/') !== name) throw invalidFile()
    const data = Buffer.alloc(stat.size)
    let offset = 0
    while (offset < data.byteLength) {
      const read = readSync(fd, data, offset, data.byteLength - offset, offset)
      if (!read) throw invalidFile()
      offset += read
    }
    const after = fstatSync(fd)
    if (stat.size !== after.size || stat.ctimeMs !== after.ctimeMs || stat.mtimeMs !== after.mtimeMs) throw invalidFile()
    return data
  } finally { closeSync(fd) }
}

export function detailText(bytes: Buffer) {
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  if (text.includes('\0')) throw new HarnessError('不是可读的文本文件', 'PREVIEW_UNSUPPORTED')
  return text
}

function priority(kind: ObjectDetailKind, name: string) {
  if (name === primaryFile[kind]) return 0
  if (kind === 'dataset' && /\.(csv|tsv)$/i.test(name)) return 1
  if (kind === 'figure' && /\.(svg|png|pdf)$/i.test(name)) return 1
  if (/\.(md|markdown|tex)$/i.test(name)) return 2
  if (/\.(csv|tsv|pdf)$/i.test(name)) return 3
  if (/\.(?:txt|bib)$/i.test(name)) return 4
  return 5
}

export function preview(name: string, format: ObjectDetailFile['format'], bytes: Buffer, address: string): ObjectDetailFile {
  const meta = { name, format, address, size: bytes.length }
  if (format === 'pdf' || format === 'image') {
    const header = bytes.subarray(0, 12).toString('latin1')
    const valid = format === 'pdf' ? header.startsWith('%PDF-')
      : /\.png$/i.test(name) ? header.startsWith('\x89PNG\r\n\x1a\n')
      : /\.webp$/i.test(name) ? header.startsWith('RIFF') && header.endsWith('WEBP') : header.startsWith('\xff\xd8\xff')
    if (!valid) throw invalidFile()
    return { ...meta, base64: bytes.toString('base64') }
  }
  const text = detailText(bytes)
  if (!text.trim() || (format === 'svg' && !/<svg(?:\s|\/?>)/i.test(text))) throw invalidFile()
  return { ...meta, text }
}

/** Only current datasets with the exact registered bundled manifest can preview asset samples alongside a draft. */
function datasetSamples(storage: DatasetDocument['storage'], assets: string) {
  const paths = storage.bundledPaths ?? []
  if (!paths.length || paths.length > maxFiles) throw invalidFile()
  const samples = new Map<string, Buffer>()
  let budget = maxBytes
  const entries = paths.map(path => {
    if (!path.startsWith('assets/')) throw invalidFile()
    const bytes = detailBytes(assets, path.slice('assets/'.length), budget)
    if (!bytes.length) throw invalidFile()
    budget -= bytes.length
    if (/\.(csv|tsv)$/i.test(path)) samples.set(path, bytes)
    return { path, sha256: digest(bytes) }
  })
  if (digest(JSON.stringify(entries)) !== storage.manifestSha256.toLowerCase()) throw invalidFile()
  return samples
}

interface PreviewInput {
  kind: ObjectDetailKind
  source?: 'draft' | 'version' | 'assets' | 'empty'
  root: string
  names: readonly string[]
  prefix: string
  warnings: Set<string>
  experiment?: ExperimentDocument
  dataset?: DatasetDocument
  currentAssets?: string
  selection: string
  secret: Buffer
  issues: DetailIssue[]
  request?: ObjectPreviewRequest
}

/** Inline small, typed previews; never issue an address usable by the generic filesystem API. */
export function detailFiles({ kind, source, root, names, prefix, warnings, experiment, dataset, currentAssets,
  selection, secret, issues, request }: PreviewInput) {
  const files: ObjectDetailFile[] = [], fileIndex: FileDescriptor[] = []
  const keyed = (value: string) => createHmac('sha256', secret).update(value).digest('hex')
  const results = new Map(experiment?.resultTables.map(table => [table.filePath, table.sha256.toLowerCase()]))
  const candidates = names.filter(name => (!isStructuredObjectKind(kind) || name.toLowerCase() !== `${kind}.json`) &&
    (kind !== 'experiment' || name.toLowerCase() !== 'report-layout.json') &&
    (kind !== 'survey' || (source === 'draft' ? name === 'card.md' : name === primaryFile.survey)))
  const attachments = new Map<string, string>()
  let samples = new Map<string, Buffer>()
  if (currentAssets && (kind === 'manuscript' || kind === 'deck' || kind === 'patent')) {
    for (const name of objectFiles(currentAssets)) {
      const label = `assets/${name}`
      if (!/\.(pdf|docx?|pptx?)$/i.test(name)) continue
      if (names.includes(label)) { warnings.add('同名附件与工作稿文件冲突，仅展示工作稿文件'); continue }
      attachments.set(label, name)
    }
  }
  if (currentAssets && kind === 'figure') {
    for (const name of objectFiles(currentAssets)) {
      if (/\.(svg|png|pdf)$/i.test(name) && !names.includes(`assets/${name}`)) attachments.set(`assets/${name}`, name)
    }
  }
  if (dataset?.storage.mode === 'bundled_assets' && dataset.storage.bundledPaths?.length) {
    if (!currentAssets) warnings.add('历史快照不含当前数据附件')
    else {
      try {
        samples = datasetSamples(dataset.storage, currentAssets)
        for (const name of samples.keys()) {
          if (names.includes(name)) {
            warnings.add('同名样本附件与工作稿文件冲突，未载入该样本')
            samples.delete(name)
            candidates.splice(candidates.indexOf(name), 1)
          } else candidates.push(name)
        }
      } catch (cause) {
        samples.clear()
        if ((cause as NodeJS.ErrnoException).code === 'PREVIEW_LIMIT') warnings.add('数据附件超过预览体积上限，未载入样本')
        else warnings.add('无法核对数据附件与已登记清单，未载入样本')
      }
    }
  }
  candidates.sort((a, b) => priority(kind, a) - priority(kind, b))
  // These current-revision attachments are explicitly labelled and never frozen with the draft.
  candidates.push(...attachments.keys())
  const indexed = isStructuredObjectKind(kind)
  const identity = candidates.map(name => {
    const attachment = attachments.get(name), sample = samples.get(name)
    const directory = attachment && currentAssets ? currentAssets : root
    const stat = sample ? undefined : plain(objectFile(directory, attachment ?? name))
    const size = sample?.length ?? stat?.size ?? 0
    const fingerprint = sample ? digest(sample) : [stat?.ino, size, stat?.mtimeMs, stat?.ctimeMs]
    return { name, size, directory, leaf: attachment ?? name, sample, fingerprint }
  })
  const snapshotKey = keyed(JSON.stringify([selection, identity.map(entry => [entry.name, entry.fingerprint])]))
  if (request && (!indexed || request.snapshotKey !== snapshotKey)) {
    throw new HarnessError('预览对应的对象、版本或内容已变化，请重新读取', 'VERSION_CONFLICT')
  }
  let budget = maxBytes
  for (const entry of identity) {
    const { name, size, directory, leaf, sample } = entry
    const fileId = keyed(JSON.stringify([snapshotKey, name]))
    if (request && request.fileId !== fileId) continue
    const format = name.includes('.') ? formats.get(name.split('.').at(-1)!.toLowerCase()) : undefined
    const meta = { name, size, fileId, format: format ?? 'unsupported' as const }
    const omit = (state: FileDescriptor['state'], code: string, message: string) => {
      if (request) throw new HarnessError(message, code)
      fileIndex.push({ ...meta, state, reason: message })
      issues.push({ scope: 'file', fileId, code, message })
      warnings.add(message)
    }
    if (!format) {
      omit('unsupported', 'PREVIEW_UNSUPPORTED', /\.(?:pptx?|docx?)$/i.test(name) ? 'Office 文件尚无可用的 PDF 转换结果，暂不支持在线预览' : '部分文件格式不支持在线预览')
      continue
    }
    const binary = format === 'pdf' || format === 'image'
    const maximum = binary && indexed ? 8 * MiB : binary ? maxBytes : 2 * MiB
    if (size > maximum) { omit('over-budget', 'PREVIEW_LIMIT', '部分文件超过预览体积上限'); continue }
    if (!request && (files.length >= maxFiles || size > budget)) {
      omit('available', 'PREVIEW_DEFERRED', '已达到预览数量或体积上限，部分文件未载入')
      continue
    }
    try {
      const bytes = sample ?? detailBytes(directory, leaf, maximum)
      if (bytes.length !== size) throw invalidFile()
      budget -= bytes.length
      const sha256 = digest(bytes), expected = results.get(`draft/${name}`)
      if (expected && expected !== sha256) {
        omit('mismatch', 'PREVIEW_MISMATCH', '实验结果文件与登记指纹不符，未载入该文件')
        continue
      }
      const file = preview(name, format, bytes, `${prefix}/${name}`)
      files.push(indexed ? { ...file, fileId, sha256 } : file)
      fileIndex.push({ ...meta, state: 'inline', sha256 })
    } catch (cause) {
      if (request && (cause as NodeJS.ErrnoException).code === 'PREVIEW_MISMATCH') throw cause
      omit('unavailable', 'PREVIEW_UNAVAILABLE', '部分文件为空、损坏或无法安全读取')
    }
  }
  if (request && !files.length) throw new HarnessError('未找到此版可预览的文件', 'PREVIEW_NOT_FOUND')
  if (!request && results.size && [...results.keys()].some(path => !fileIndex.some(file =>
    `draft/${file.name}` === path && (file.state === 'inline' || file.state === 'available')))) {
    warnings.add('部分登记的实验结果表没有可核对的同版预览')
  }
  return { files, ...(indexed ? { fileIndex, snapshotKey } : {}) }
}

export interface BuildDatasetFileTreeOptions {
  readonly draftDir?: string
  readonly assetsDir?: string | null
}

type TreeEntry = DatasetFileTreeIndex['entries'][number]
type TreeRole = NonNullable<TreeEntry['role']>

const treeMaxDepth = 4
const treeFormatDisplay: Readonly<Record<string, string>> = {
  parquet: 'Parquet',
  tif: 'TIFF',
  tiff: 'TIFF',
  h5: 'HDF5',
  hdf5: 'HDF5',
}

function formatExtensionLabel(name: string): string | undefined {
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase()
  if (!ext) return undefined
  return treeFormatDisplay[ext] ?? ext.toUpperCase()
}

/**
 * Stat-only, read-time projection of a Dataset's directory tree.
 * Never opens or reads raw file bodies and never dereferences symlinks or external pointers.
 */
export function buildDatasetFileTreeIndex(
  dir: string,
  doc: DatasetDocument,
  maxEntries = 500,
  options?: BuildDatasetFileTreeOptions,
): DatasetFileTreeIndex {
  const limit = Number.isFinite(maxEntries) ? Math.max(0, Math.trunc(maxEntries)) : 500
  if (doc.storage.mode === 'external_pointer') {
    const recorded = doc.storage.fileTreeIndex
    if (recorded) {
      if (recorded.entries.length <= limit) return recorded
      const kept = recorded.entries.slice(0, limit)
      const extra = recorded.entries.length - kept.length
      return {
        ...recorded,
        entries: kept,
        truncatedCount: (recorded.truncatedCount ?? 0) + extra,
      }
    }
    const pointerPath = doc.storage.externalPointer?.uriOrPath || 'external'
    const samplePath = doc.storage.externalPointer?.samplePreviewPath
    const entries: TreeEntry[] = [
      { path: pointerPath, kind: 'file', role: 'raw', integrity: 'missing' },
    ]
    if (samplePath && samplePath !== pointerPath) {
      entries.push({ path: samplePath, kind: 'file', role: 'derived', integrity: 'missing' })
    }
    const sliced = entries.slice(0, limit)
    const truncatedCount = entries.length - sliced.length
    return {
      totalFiles: entries.length,
      totalFolders: 0,
      totalSizeBytes: 0,
      primaryFormats: [],
      entries: sliced,
      ...(truncatedCount > 0 ? { truncatedCount } : {}),
    }
  }

  const scriptPaths = new Set<string>(
    [
      doc.datasheet.builtByScriptPath,
      doc.splitManifest?.preparedByScriptPath,
      ...doc.cohortCounts.map(c => c.computedByScriptPath),
    ]
      .filter((p): p is string => typeof p === 'string' && p.length > 0)
      .map(p => p.replaceAll('\\', '/').toLowerCase()),
  )
  const scanIndexPath = doc.splitManifest?.scan?.indexPath.replaceAll('\\', '/').toLowerCase()
  const bundledPaths = doc.storage.bundledPaths ?? []
  const bundledLower = new Set(bundledPaths.map(p => p.replaceAll('\\', '/').toLowerCase()))
  const recordedByPath = new Map<string, TreeEntry>(
    (doc.storage.fileTreeIndex?.entries ?? []).map(entry => [entry.path.replaceAll('\\', '/').toLowerCase(), entry]),
  )

  const classifyRole = (relPath: string): TreeRole => {
    const lower = relPath.toLowerCase()
    if (
      scriptPaths.has(lower) ||
      /^(?:draft|assets)\/scripts\//.test(lower) ||
      /\.(?:py|r|sh|bash|jl|m|sql|ipynb)$/i.test(lower)
    ) {
      return 'script'
    }
    if (
      lower === 'draft/dataset.json' ||
      (scanIndexPath !== undefined && lower === scanIndexPath) ||
      /^(?:draft|assets)\/(?:derived|processed|results)\//.test(lower)
    ) {
      return 'derived'
    }
    if (
      bundledLower.has(lower) ||
      lower.startsWith('assets/') ||
      /^draft\/raw\//.test(lower) ||
      /\.(?:csv|tsv|parquet|jsonl|ndjson|feather|arrow|h5|hdf5|npy|npz|mat|nii|dcm|fastq|fasta|vcf|bam|tiff?|png|jpe?g|webp|xlsx?|zip|gz|tar|bin|dat)$/i.test(lower)
    ) {
      return 'raw'
    }
    return 'other'
  }

  const entries: TreeEntry[] = []
  const formatCounts = new Map<string, number>()
  const visitedLower = new Set<string>()
  let totalFiles = 0
  let totalFolders = 0
  let totalSizeBytes = 0
  let truncatedCount = 0

  const pushEntry = (entry: TreeEntry) => {
    if (entries.length < limit) entries.push(entry)
    else truncatedCount++
  }

  const walk = (currentDir: string, relPrefix: string, depth: number) => {
    const dirents = readdirSync(currentDir, { withFileTypes: true }).sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
    )
    for (const dirent of dirents) {
      const fullPath = join(currentDir, dirent.name)
      const st = lstatSync(fullPath)
      if (st.isSymbolicLink() || (st.isFile() && st.nlink !== 1)) {
        throw new HarnessError('对象内不允许链接', 'OBJECT_LINK')
      }
      const relPath = `${relPrefix}${dirent.name}`
      if (st.isDirectory()) {
        totalFolders++
        visitedLower.add(relPath.toLowerCase())
        pushEntry({ path: relPath, kind: 'folder', integrity: 'ok' })
        if (depth < treeMaxDepth) walk(fullPath, `${relPath}/`, depth + 1)
      } else if (st.isFile()) {
        totalFiles++
        totalSizeBytes += st.size
        const lower = relPath.toLowerCase()
        visitedLower.add(lower)
        if (lower !== 'draft/dataset.json') {
          const fmt = formatExtensionLabel(dirent.name)
          if (fmt) formatCounts.set(fmt, (formatCounts.get(fmt) ?? 0) + 1)
        }
        const recorded = recordedByPath.get(lower)
        const mismatch =
          (bundledLower.has(lower) && st.size === 0) ||
          (recorded !== undefined && recorded.kind === 'file' && recorded.sizeBytes !== undefined && recorded.sizeBytes !== st.size)
        pushEntry({
          path: relPath,
          kind: 'file',
          sizeBytes: st.size,
          role: classifyRole(relPath),
          integrity: mismatch ? 'mismatch' : 'ok',
        })
      }
    }
  }

  const roots: Array<readonly [string, string]> = [
    ['draft', options?.draftDir ?? join(dir, 'draft')],
    ...(options?.assetsDir === null ? [] : [['assets', options?.assetsDir ?? join(dir, 'assets')] as const]),
  ]

  for (const [label, rootPath] of roots) {
    const rootStat = plain(rootPath)
    if (!rootStat) continue
    if (!rootStat.isDirectory()) throw new HarnessError('对象目录无效', 'INVALID_NAME')
    walk(rootPath, `${label}/`, 1)
  }

  for (const rawPath of bundledPaths) {
    const normalized = rawPath.replaceAll('\\', '/')
    const lower = normalized.toLowerCase()
    if (visitedLower.has(lower)) continue
    visitedLower.add(lower)
    totalFiles++
    const fmt = formatExtensionLabel(normalized)
    if (fmt) formatCounts.set(fmt, (formatCounts.get(fmt) ?? 0) + 1)
    pushEntry({
      path: normalized,
      kind: 'file',
      role: classifyRole(normalized),
      integrity: 'missing',
    })
  }

  const primaryFormats = [...formatCounts.entries()]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .slice(0, 3)
    .map(([fmt]) => fmt)

  return {
    totalFiles,
    totalFolders,
    totalSizeBytes,
    primaryFormats,
    entries,
    ...(truncatedCount > 0 ? { truncatedCount } : {}),
  }
}
