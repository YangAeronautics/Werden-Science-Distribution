import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { HarnessError } from '@deepseek-ai/dsh-error'
import {
  validateObjectDocument, type ExperimentDocument, type ObjectDetailFile, type ReportCandidate,
  type ReportEvidenceRef, type ReportRefInput, type TopicObjectPlacement,
} from '@werden-science/dsh-contracts'
import type { Shell } from './objects.ts'
import { detailBytes, detailText, preview } from './object-detail-files.ts'
import { objectFile, objectFileOptions, objectFiles, plain } from './object-paths.ts'

export interface ReportObject { dir: string; shell: Shell; role: TopicObjectPlacement['role'] }
type SourceKey = Omit<ReportRefInput, 'sha256'>
interface FileStamp { name: string; format: ObjectDetailFile['format']; sha256: string }
interface Manifest extends SourceKey {
  title: string
  file?: FileStamp
  script?: FileStamp
  caption?: string
  table?: ExperimentDocument['resultTables'][number]
  claim?: ExperimentDocument['evidenceChain']['claims'][number]
  runs?: ExperimentDocument['runs']
  /** Coverage of a bound table, its inputs and rendered file are independent checks. */
  bindings?: readonly string[]
  figureHash?: string
}
export interface Evidence { manifest: Manifest; blobs: Map<string, Buffer>; ref: ReportEvidenceRef }
export const MiB = 1024 * 1024
export const sha = (v: Buffer | string) => createHash('sha256').update(v).digest('hex')
export const sourceError = (message: string): never => { throw new HarnessError(message, 'REPORT_SOURCE_UNAVAILABLE') }
export const conflict = (): never => { throw new HarnessError('实验或来源已更改，请重新读取并比较差异', 'VERSION_CONFLICT') }
export const limit = (): never => { throw new HarnessError('来源数量或体积超过报告保留上限，请缩小编排范围', 'REPORT_SOURCE_LIMIT') }
export function rethrowAbort(cause: unknown) {
  if (cause instanceof Error && cause.name === 'AbortError') throw cause
}

/** A bounded cache lives for one synchronous validation only; it is never reused across awaits. */
export class CaptureBudget {
  private remaining = 24 * MiB
  private cache = new Map<string, Buffer>()
  constructor(readonly signal: AbortSignal | undefined) {}
  bytes(root: string, name: string, max = 2 * MiB) {
    this.signal?.throwIfAborted()
    const key = JSON.stringify([root, name])
    const existing = this.cache.get(key)
    if (existing) return existing.length <= max ? existing : limit()
    if (this.cache.size >= 128) limit()
    const bytes = detailBytes(root, name, Math.min(this.remaining, max))
    this.signal?.throwIfAborted()
    this.cache.set(key, bytes)
    this.remaining -= bytes.length
    return bytes
  }
}
function check(actual: string, expected: string) {
  if (actual !== expected.toLowerCase()) sourceError('登记指纹与来源文件不一致，请重新登记')
}
function unique<T>(items: readonly T[]): T {
  if (items.length !== 1) return sourceError('来源不存在或标识不唯一')
  return items[0]!
}
function media(name: string): ObjectDetailFile['format'] {
  if (/\.svg$/i.test(name)) return 'svg'
  if (/\.png$/i.test(name)) return 'image'
  if (/\.pdf$/i.test(name)) return 'pdf'
  return sourceError('无法读取该成图格式')
}
function storedBytes(obj: ReportObject, path: string, budget: CaptureBudget, max?: number) {
  if (!/^(?:draft|assets)\//.test(path) || /(?:^|\/)report-layout\.json$/i.test(path)) return sourceError('实验来源不是受管文件')
  const slash = path.indexOf('/')
  return budget.bytes(join(obj.dir, path.slice(0, slash)), path.slice(slash + 1), max)
}
function file(obj: ReportObject, path: string, format: FileStamp['format'], budget: CaptureBudget, blobs: Map<string, Buffer>, expected?: string): FileStamp {
  const bytes = storedBytes(obj, path, budget, format === 'image' || format === 'pdf' ? 4 * MiB : 2 * MiB)
  const digest = sha(bytes), name = path.slice(path.indexOf('/') + 1)
  if (expected) check(digest, expected)
  preview(name, format, bytes, '') // the same header, text and SVG checks as a normal inline preview
  blobs.set(digest, bytes)
  return { name, format, sha256: digest }
}
function script(obj: ReportObject, path: string, budget: CaptureBudget, blobs: Map<string, Buffer>, expected?: string) {
  if (!/^draft\/.+\.(?:py|r|m|jl|js|ts|sh)$/i.test(path)) return sourceError('无法安全读取所登记脚本')
  return file(obj, path, 'code', budget, blobs, expected)
}
function runs(obj: ReportObject, doc: ExperimentDocument, ids: readonly string[], hash: string, budget: CaptureBudget) {
  if (ids.length !== new Set(ids).size) sourceError('来源运行重复')
  const rows = ids.map(id => unique(doc.runs.filter(row => row.runId === id)))
  const digests = rows.flatMap(row => {
    if (row.status !== 'completed') sourceError('结果不能绑定未完成或已作废的运行')
    return row.rawArtifacts.map(a => {
      check(sha(storedBytes(obj, a.pathOrDatasetId, budget)), a.sha256)
      return a.sha256
    })
  })
  check(sha(digests.sort().join(':')), hash)
  return rows
}
function experiment(obj: ReportObject, doc: ExperimentDocument, key: SourceKey, budget: CaptureBudget, blobs: Map<string, Buffer>): Manifest {
  if (obj.shell.id !== key.objectId || obj.shell.kind !== 'experiment') return sourceError('仅可引用当前实验的记录')
  if (key.kind === 'resultTable') {
    const table = unique(doc.resultTables.filter(t => t.tableId === key.itemId))
    if (!table.rowCount || !table.filePath.startsWith('draft/results/') || table.format === 'parquet' || !table.filePath.toLowerCase().endsWith(`.${table.format}`)) {
      return sourceError('无实测数据或格式不可核对')
    }
    if (table.generatedByScriptPath && !table.scriptSha256) return sourceError('旧登记未记录脚本摘要，请重新登记结果表')
    return { ...key, title: table.title, table,
      file: file(obj, table.filePath, table.format, budget, blobs, table.sha256),
      ...(table.generatedByScriptPath ? { script: script(obj, table.generatedByScriptPath, budget, blobs, table.scriptSha256) } : {}),
      runs: runs(obj, doc, table.sourceRunIds, table.l1InputHash, budget) }
  }
  const claim = unique(doc.evidenceChain.claims.filter(c => c.claimId === key.itemId))
  const l2 = claim.l2Derived
  if (!claim.l3Statement.text.trim() || claim.chainStatus !== 'verified' || !claim.l1Sources.runIds.length ||
      l2.generationMode !== 'script_generated' || !l2.scriptPath || !l2.scriptSha256 || l2.computedAgainstL1Hash !== claim.l1Sources.l1CombinedHash) {
    return sourceError('主张缺少可核验的同版运行或脚本')
  }
  const sourceRuns = runs(obj, doc, claim.l1Sources.runIds, claim.l1Sources.l1CombinedHash, budget)
  if (sourceRuns.some(row => !row.rawArtifacts.length)) return sourceError('缺失原始运行产物')
  return { ...key, title: claim.title, claim, runs: sourceRuns, script: script(obj, l2.scriptPath, budget, blobs, l2.scriptSha256) }
}

function figure(obj: ReportObject, target: ReportObject, doc: ExperimentDocument, key: SourceKey, budget: CaptureBudget, blobs: Map<string, Buffer>): Manifest {
  if (obj.shell.kind !== 'figure' || key.itemId !== obj.shell.id) return sourceError('图稿对象与引用不符')
  const draft = join(obj.dir, 'draft')
  const raw = budget.bytes(draft, 'figure.json')
  const figure = validateObjectDocument('figure', JSON.parse(detailText(raw)))
  if (figure.dataBindingMode !== 'live_bound' || figure.upstreamStale || figure.dataBindings.length > 8) return sourceError('图稿尚未绑定或上游待复核')
  // Never infer correspondence from names. Require explicit, locally verifiable bindings.
  const bindings = figure.dataBindings.map(binding => {
    if (binding.sourceKind !== 'experiment_result_table' || binding.sourceObjectId !== target.shell.id || !binding.resultTableId) {
      return sourceError('图稿的全部输入须可由本实验核对')
    }
    const bound = experiment(target, doc, { kind: 'resultTable', objectId: target.shell.id, itemId: binding.resultTableId }, budget, new Map())
    check(bound.table!.l1InputHash, binding.boundInputHash)
    return sha(JSON.stringify(bound))
  })
  const images = (['assets', 'draft'] as const).flatMap(folder => objectFiles(join(obj.dir, folder), false, objectFileOptions('figure'))
    .filter(name => /^[\w-][\w.-]{0,127}\.(?:svg|png|pdf)$/i.test(name) && !name.includes('..')).map(name => `${folder}/${name}`))
  // No defaulting to another file when a specific preview disappeared.
  const path = figure.previewAssetPath
    ? unique(images.filter(name => name === figure.previewAssetPath || name.slice(name.indexOf('/') + 1) === figure.previewAssetPath))
    : unique(images)
  return { ...key, title: figure.slotLabel || figure.brief.singleClaim, bindings, figureHash: sha(raw),
    caption: [figure.captionDraft.firstSentenceFinding, figure.captionDraft.detailsAndStats].filter(Boolean).join('\n'),
    file: file(obj, path, media(path), budget, blobs) }
}

export function currentEvidence(obj: ReportObject, target: ReportObject, doc: ExperimentDocument, input: SourceKey, budget: CaptureBudget): Evidence {
  const { kind, objectId, itemId } = input, key = { kind, objectId, itemId }
  if (obj.shell.id !== objectId || obj.shell.status !== 'active') return sourceError('来源不可访问')
  const blobs = new Map<string, Buffer>()
  const manifest = kind === 'figure' ? figure(obj, target, doc, key, budget, blobs) : experiment(target, doc, key, budget, blobs)
  const bytes = Buffer.from(JSON.stringify(manifest))
  if (bytes.length > 128 * 1024) limit()
  const sha256 = sha(bytes), captureId = sha(`report:${objectId}:${sha256}`)
  blobs.set(captureId, bytes)
  return { manifest, blobs, ref: { ...key, sha256, captureId, revision: obj.shell.draftRevision } }
}
export function candidate({ ref, manifest }: Evidence): ReportCandidate {
  return { kind: ref.kind, objectId: ref.objectId, itemId: ref.itemId, sha256: ref.sha256, title: manifest.title }
}

/** Immutable leaves are staged, checked and reused. A partial staging file is never a reference. */
export function retain(obj: ReportObject, evidence: Evidence, signal?: AbortSignal) {
  if (obj.role !== 'primary') return sourceError('不能向共享对象创建来源归档')
  const root = join(obj.dir, '.report-sources')
  signal?.throwIfAborted()
  if (!plain(root)) mkdirSync(root)
  for (const [name, bytes] of evidence.blobs) {
    signal?.throwIfAborted()
    const path = objectFile(root, name)
    if (!plain(path)) {
      const temp = join(root, `.capture-${randomUUID()}`)
      writeFileSync(temp, bytes, { flag: 'wx' })
      renameSync(temp, path)
    }
    if (!detailBytes(root, name, bytes.length).equals(bytes)) sourceError('不可变来源已损坏，拒绝覆盖')
  }
}

/** No fallback to draft, assets, network, or other versions — not even for an identical logical ID. */
export function capturedEvidence(obj: ReportObject, ref: ReportEvidenceRef, budget: CaptureBudget): Evidence {
  if (obj.shell.id !== ref.objectId || obj.shell.status !== 'active' || obj.shell.kind !== (ref.kind === 'figure' ? 'figure' : 'experiment') ||
      ref.captureId !== sha(`report:${ref.objectId}:${ref.sha256}`)) return sourceError('来源签发记录不一致')
  const root = join(obj.dir, '.report-sources')
  const raw = budget.bytes(root, ref.captureId, 128 * 1024)
  check(sha(raw), ref.sha256)
  const manifest = JSON.parse(detailText(raw)) as Manifest
  if (manifest.kind !== ref.kind || manifest.itemId !== ref.itemId || manifest.objectId !== ref.objectId) return sourceError('来源记录不匹配')
  const blobs = new Map<string, Buffer>()
  for (const stamp of [manifest.file, manifest.script]) {
    if (!stamp) continue
    if (!/^[a-f0-9]{64}$/.test(stamp.sha256)) return sourceError('来源指纹无效')
    const bytes = budget.bytes(root, stamp.sha256, 4 * MiB)
    check(sha(bytes), stamp.sha256)
    blobs.set(stamp.sha256, bytes)
  }
  return { ref, manifest, blobs }
}
