import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { HarnessError } from '@deepseek-ai/dsh-error'
import {
  decisionProvenance, parseExperimentReportLayout, parseExperimentReportRequest, validateObjectDocument, type ObjectDecisionRecord,
  type ExperimentReportLayout, type ExperimentReportRequest, type ObjectDetail, type ObjectPreviewRequest, type FileDescriptor,
  type ObjectDetailFile, type ObjectProvenance, type ReportCandidate, type ReportEvidenceRef,
  type ReportEvidenceView, type ReportGroupInput, type ReportRefInput,
} from '@werden-science/dsh-contracts'
import type { Shell } from './objects.ts'
import { detailBytes, detailText, preview } from './object-detail-files.ts'
import { objectFile, plain } from './object-paths.ts'
import {
  CaptureBudget, MiB, candidate, capturedEvidence, conflict, currentEvidence, limit, retain,
  rethrowAbort, sha, sourceError, type Evidence, type ReportObject,
} from './report-capture.ts'

interface ReportStore {
  serial<T>(id: string, fn: () => T): Promise<T>
  resolve(id: string, topicId: string): ReportObject
  ids(topicId: string): readonly string[]
  decision(id: string, sessionId: string, topicId: string): ObjectDecisionRecord
  publish(id: string, json: string, revision: number, provenance: ObjectProvenance | undefined, verify: () => void): Promise<Shell>
}
const layoutName = 'report-layout.json'
const maxLayout = 96 * 1024
const empty: ExperimentReportLayout = { schemaVersion: 1, groups: [] }
const fingerprint = (value: unknown) => sha(JSON.stringify(value))
const canonical = (groups: readonly ReportGroupInput[]) => [...groups].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
const publicRef = ({ kind, objectId, itemId, sha256 }: ReportRefInput): ReportRefInput => ({ kind, objectId, itemId, sha256 })
const publicGroup = (group: ReportGroupInput) => ({ ...group, refs: group.refs.map(publicRef) })
const evidenceKey = ({ kind, objectId, itemId }: Omit<ReportRefInput, 'sha256'>) => JSON.stringify([kind, objectId, itemId])
const denied = (): never => { throw new HarnessError('只有实验主课题中的有效研究会话可编排报告', 'OBJECT_READ_ONLY') }

function readLayout(root: string): ExperimentReportLayout {
  try {
    if (!plain(root)?.isDirectory() || readdirSync(root).some(name => name.toLowerCase() === layoutName && name !== layoutName)) {
      return sourceError('报告编排文件不可读')
    }
    if (!plain(objectFile(root, layoutName))) return empty
    return parseExperimentReportLayout(JSON.parse(detailText(detailBytes(root, layoutName, maxLayout))))
  } catch (cause) {
    throw new HarnessError('报告编排文件未通过校验', 'INVALID_REPORT_LAYOUT', { cause })
  }
}
export function validateReportSnapshot(root: string): void { readLayout(root) }
export function canRestoreReport(draftRoot: string, versionRoot: string): boolean {
  const current = readLayout(draftRoot), target = readLayout(versionRoot)
  return isDeepStrictEqual(current.decision, target.decision) && isDeepStrictEqual(canonical(current.groups), canonical(target.groups))
}

function figureNeedsRendering(saved: Evidence, current: Evidence) {
  return saved.ref.kind === 'figure' && current.manifest.file?.sha256 === saved.manifest.file?.sha256 &&
    !isDeepStrictEqual(saved.manifest.bindings, current.manifest.bindings)
}

function describeChange(before: Evidence, after: Evidence) {
  const old = before.manifest, next = after.manifest
  const changes: string[] = []
  if (old.file?.sha256 !== next.file?.sha256) changes.push(old.kind === 'figure' ? '成图' : '表格内容')
  if (old.caption !== next.caption) changes.push('原图注')
  if (old.script?.sha256 !== next.script?.sha256) changes.push('生成脚本')
  if (!isDeepStrictEqual(old.bindings, next.bindings)) changes.push('绑定表及输入')
  if (!isDeepStrictEqual(old.runs, next.runs)) changes.push('运行记录或原始输入')
  if (!isDeepStrictEqual(old.claim, next.claim)) changes.push('主张及依据')
  return `${changes.join('、') || '登记信息'}有变动（r${before.ref.revision} → r${after.ref.revision}）`
}

const previewId = (snapshotKey: string, ref: ReportEvidenceRef, key: 'file' | 'script') =>
  fingerprint([snapshotKey, ref.sha256, key])

function renderFile(evidence: Evidence, key: 'file' | 'script', address: string) {
  const { ref, manifest, blobs } = evidence, stamp = manifest[key]!
  const bytes = blobs.get(stamp.sha256)!
  return { ...preview(stamp.name, stamp.format, bytes, `${address}/report/${ref.sha256}/${key}/${stamp.name}`), sha256: stamp.sha256 }
}

class PreviewBudget {
  private count: number
  private remaining: number
  private readonly deferred = new Map<string, FileDescriptor>()
  constructor(private readonly detail: ObjectDetail) {
    this.count = 8 - detail.files.length
    this.remaining = 4 * MiB - detail.files.reduce((sum, f) => sum + f.size, 0)
  }
  descriptors(groups: readonly { refs: readonly ReportEvidenceView[] }[]) {
    // Do not emit a descriptor for any hidden or revoked finding.
    const allowed = new Set(groups.flatMap(group => group.refs.flatMap(ref => [ref.fileId, ref.scriptId])))
    return [...this.deferred.values()].filter(entry => allowed.has(entry.fileId))
  }
  project(evidence: Evidence) {
    const { ref, manifest, blobs } = evidence
    const result: {file?: ObjectDetailFile; script?: ObjectDetailFile; fileId?: string; scriptId?: string; reason?: string} = {}
    for (const key of ['file', 'script'] as const) {
      const stamp = manifest[key]
      if (!stamp) continue
      const bytes = blobs.get(stamp.sha256)!
      if (this.count <= 0 || this.remaining < bytes.length) {
        result.reason = '同版来源已保留，超过本次预览上限'
        if (this.detail.snapshotKey) {
          const fileId = previewId(this.detail.snapshotKey, ref, key)
          this.deferred.set(fileId, { ...stamp, fileId, state: 'available', size: bytes.length, archive: true })
          result[key === 'file' ? 'fileId' : 'scriptId'] = fileId
        }
        continue
      }
      --this.count
      this.remaining -= bytes.length
      result[key] = renderFile(evidence, key, this.detail.address)
    }
    return result
  }
}

function blocked(reason: string): never { throw new HarnessError(reason, 'INVALID_REPORT_LAYOUT') }
function checkedRequest(input: unknown): ExperimentReportRequest {
  try {
    if (Buffer.byteLength(JSON.stringify(input)) > maxLayout) limit()
    return parseExperimentReportRequest(input)
  } catch (cause) {
    if (cause instanceof HarnessError) throw cause
    throw new HarnessError('报告只接受受限的发现组、文字和已签发的来源标识', 'INVALID_REPORT_LAYOUT', { cause })
  }
}

/** Only these two operations cross the plugin boundary: a read and preparation of a checked change.
 * publish re-checks everything in the target's synchronous write-intent section. */
export class ReportSources {
  constructor(private readonly store: ReportStore) {}

  private source(id: string, topicId: string, key: Omit<ReportRefInput, 'sha256'>) {
    if (key.kind !== 'figure' && key.objectId !== id) return sourceError('不能将其他实验记录配入本实验报告')
    const object = this.store.resolve(key.objectId, topicId)
    if (object.shell.status !== 'active' || object.shell.kind !== (key.kind === 'figure' ? 'figure' : 'experiment')) return sourceError('来源已不可访问')
    return object
  }

  project(detail: ObjectDetail, signal?: AbortSignal): ObjectDetail {
    if (detail.kind !== 'experiment' || !detail.document || !['draft', 'version'].includes(detail.source)) return detail
    signal?.throwIfAborted()
    const { objectId: id, topicId, document: doc } = detail
    const target = this.store.resolve(id, topicId)
    const draft = detail.source === 'draft'
    let layout: ExperimentReportLayout
    try { layout = readLayout(draft ? join(target.dir, 'draft') : join(target.dir, 'versions', String(detail.version))) }
    catch (cause) {
      rethrowAbort(cause)
      const reason = '报告编排损坏，无法恢复此版发现组'
      return { ...detail, degraded: true, reason: [detail.reason, reason].filter(Boolean).join('；'),
        capabilities: { ...detail.capabilities, freeze: false, rollback: false },
        report: { layoutHash: '', groups: [], candidates: [], editable: false, reason } }
    }
    const errors = new Set<string>()
    const previewBudget = new PreviewBudget(detail), history = new CaptureBudget(signal), current = new CaptureBudget(signal)
    const candidates = new Map<string, ReportCandidate>(), staleFigures = new Set<string>()
    let editable = draft && target.role === 'primary'
    let recordBytes = MiB
    const inspect = (key: Omit<ReportRefInput, 'sha256'>, obj: ReportObject) => {
      const entry = currentEvidence(obj, target, doc, key, current)
      if (obj.role === 'primary') candidates.set(evidenceKey(key), candidate(entry))
      return entry
    }
    const groups = layout.groups.map(group => {
      let revoked = false
      const refs = group.refs.map((ref): ReportEvidenceView => {
        signal?.throwIfAborted()
        let obj: ReportObject
        try { obj = this.source(id, topicId, ref) }
        catch (cause) {
          rethrowAbort(cause)
          revoked = true
          return { kind: ref.kind, objectId: '', itemId: '', sha256: '', title: '受限来源', revision: 0, available: false, changed: false, reason: '当前课题没有此来源的访问权' }
        }
        let latest: Evidence | undefined
        // History never resolves a present-day attachment, even for change detection.
        if (draft) {
          try { latest = inspect(ref, obj) }
          catch (cause) { rethrowAbort(cause) }
        }
        const changed = draft && ref.sha256 !== latest?.ref.sha256
        try {
          const saved = capturedEvidence(obj, ref, history)
          if (latest && figureNeedsRendering(saved, latest)) staleFigures.add(evidenceKey(ref))
          const { manifest } = saved
          recordBytes -= Buffer.byteLength(JSON.stringify(manifest))
          if (recordBytes < 0) limit()
          return { ...candidate(saved), revision: ref.revision, changed, available: true,
            ...(manifest.file ? { fileSha256: manifest.file.sha256 } : {}),
            ...(manifest.caption ? { caption: manifest.caption } : {}), ...(manifest.claim ? { claim: manifest.claim } : {}),
            ...(manifest.runs ? {
              runs: manifest.runs, sameRunIds: manifest.runs.filter(savedRun => {
                const matches = doc.runs.filter(r => r.runId === savedRun.runId)
                return matches.length === 1 && isDeepStrictEqual(matches[0], savedRun)
              }).map(r => r.runId),
            } : {}), ...(manifest.table ? { table: manifest.table } : {}),
            ...(changed && latest ? { currentSha256: latest.ref.sha256, changeSummary: describeChange(saved, latest) } : {}),
            ...(changed && !latest ? { reason: '现有来源无法核对，保留下方旧版' } : {}),
            ...previewBudget.project(saved) }
        } catch (cause) {
          rethrowAbort(cause)
          return { ...publicRef(ref), title: '缺失来源', revision: ref.revision, available: false, changed, reason: '此版来源不可取回' }
        }
      })
      if (revoked) {
        editable = false
        errors.add('部分发现组已失去来源访问权')
        return { id: group.id, heading: '此发现组的来源不可访问', refs: refs.filter(ref => !ref.objectId), changed: false, reason: '当前课题没有访问权' }
      }
      const changed = refs.some(r => r.changed), missing = refs.some(r => !r.available)
      if (missing) { editable = false; errors.add('部分发现组的同版来源缺失或损坏') }
      return { ...group, refs, changed, ...(changed ? { reason: '来源已更新或无法核对，仍显示原记录' } : {}) }
    })
    if (editable) {
      const keys: Omit<ReportRefInput, 'sha256'>[] = [
        ...doc.resultTables.map(t => ({ kind: 'resultTable' as const, objectId: id, itemId: t.tableId })),
        ...doc.evidenceChain.claims.map(c => ({ kind: 'claim' as const, objectId: id, itemId: c.claimId })),
      ]
      const others = doc.resultTables.length ? this.store.ids(topicId).filter(key => key !== id) : []
      if (keys.length > 64 || others.length > 64) errors.add('仅核对前 64 个实验结果和前 64 个同课题对象')
      for (const key of [...keys.slice(0, 64), ...others.slice(0, 64).map(objectId => ({ kind: 'figure' as const, objectId, itemId: objectId }))]) {
        signal?.throwIfAborted()
        if (candidates.has(evidenceKey(key))) continue
        try {
          const obj = this.source(id, topicId, key)
          if (obj.role === 'primary') inspect(key, obj)
        } catch (cause) {
          rethrowAbort(cause)
          const code = (cause as {code?: string}).code
          if (code === 'PREVIEW_LIMIT' || code === 'REPORT_SOURCE_LIMIT') errors.add('部分来源超过报告保留上限')
          else if (key.kind !== 'figure') errors.add('部分结果缺少可核验的输入或来源，不能编入报告')
        }
      }
    }
    signal?.throwIfAborted()
    if (staleFigures.size) errors.add('绑定表已变化但图稿仍为原图，重绘后才能更新整组来源')
    for (const key of staleFigures) candidates.delete(key)
    const deferred = previewBudget.descriptors(groups)
    return { ...detail, ...(deferred.length ? { fileIndex: [...(detail.fileIndex ?? []), ...deferred] } : {}),
      report: { layoutHash: fingerprint(layout), groups,
      candidates: editable ? [...candidates.values()] : [], editable: editable && candidates.size + groups.length > 0,
      ...(errors.size ? { reason: [...errors].join('；') } : {}) } }
  }

  /** Re-authorize the entire finding, and look up a selected manifest member, never an arbitrary digest. */
  preview(detail: ObjectDetail, request: ObjectPreviewRequest, signal?: AbortSignal): ObjectDetailFile | undefined {
    signal?.throwIfAborted()
    if (detail.kind !== 'experiment' || !detail.document || !['draft', 'version'].includes(detail.source)) return undefined
    if (request.snapshotKey !== detail.snapshotKey || (request.version ?? 0) !== detail.version) return conflict()
    const { objectId, topicId } = detail
    const target = this.store.resolve(objectId, topicId)
    const root = detail.version ? join(target.dir, 'versions', String(detail.version)) : join(target.dir, 'draft')
    const { groups } = readLayout(root)
    for (const group of groups) for (const ref of group.refs) for (const key of ['file', 'script'] as const) {
      if (previewId(detail.snapshotKey, ref, key) !== request.fileId) continue
      for (const check of group.refs) this.source(objectId, topicId, check)
      const saved = capturedEvidence(this.source(objectId, topicId, ref), ref, new CaptureBudget(signal))
      if (!saved.manifest[key]) return sourceError('此版来源不可取回')
      signal?.throwIfAborted()
      return { ...renderFile(saved, key, detail.address), fileId: request.fileId }
    }
    return undefined
  }

  private active(id: string, topicId: string, request: ExperimentReportRequest, verify: () => void, signal: AbortSignal) {
    signal.throwIfAborted()
    verify()
    const target = this.store.resolve(id, topicId)
    if (target.role !== 'primary' || target.shell.status !== 'active' || target.shell.kind !== 'experiment') return denied()
    const root = join(target.dir, 'draft'), layout = readLayout(root)
    if (target.shell.draftRevision !== request.expectedRevision || request.layoutHash !== fingerprint(layout)) conflict()
    const doc = validateObjectDocument('experiment', JSON.parse(detailText(detailBytes(root, 'experiment.json'))))
    return { target, layout, doc }
  }

  /** Prepare independently on each source queue, never awaiting another queue inside it.
   * A pending decision keeps only a digest and client identifiers, never an editable disk path. */
  async prepare(id: string, topicId: string, input: unknown, signal: AbortSignal, verify: () => void, replay = false) {
    signal.throwIfAborted()
    const request = checkedRequest(input)
    const active = () => this.active(id, topicId, request, verify, signal)
    const { target, layout, doc } = await this.store.serial(id, active)
    const before = new Map(layout.groups.map(g => [g.id, g]))
    // A replacement must not turn a revoked origin into an oracle via the approval diff.
    const sourceIds = [...new Set([...layout.groups, ...request.groups].flatMap(g => g.refs.map(r => r.objectId)))]
    const archivedFigures = new Map<string, Evidence[]>()
    const checkOld = (retained: CaptureBudget) => {
      archivedFigures.clear()
      for (const group of layout.groups) for (const ref of group.refs) {
        const obj = this.source(id, topicId, ref)
        const saved = capturedEvidence(obj, ref, retained)
        if (ref.kind === 'figure') archivedFigures.set(ref.objectId, [...(archivedFigures.get(ref.objectId) ?? []), saved])
      }
    }
    if (layout.groups.some(g => !request.groups.some(next => next.id === g.id))) blocked('不允许移除已有发现组')
    checkOld(new CaptureBudget(signal))
    const move = isDeepStrictEqual(canonical(request.groups), canonical(layout.groups.map(publicGroup)))
    if (move && isDeepStrictEqual(request.groups, layout.groups.map(publicGroup))) blocked('编排没有更改')
    const groups: ExperimentReportLayout['groups'][number][] = []
    const refresh = new Set<string>()
    const explain: string[] = []
    let total = 0
    for (const group of request.groups) {
      const old = before.get(group.id)
      const same = old && isDeepStrictEqual(old.refs.map(publicRef), group.refs)
      const refs: ReportEvidenceRef[] = []
      for (const [index, key] of group.refs.entries()) {
        const evidence = await this.store.serial(key.objectId, () => {
          signal.throwIfAborted()
          verify()
          const obj = this.source(id, topicId, key)
          // Keep each source segment small. The initial document and its revision are
          // re-read in full in validate(), synchronously with the target write intent.
          if (key.objectId !== id) {
            const latest = this.store.resolve(id, topicId)
            if (latest.role !== 'primary' || latest.shell.draftRevision !== request.expectedRevision) conflict()
          } else if (obj.role !== 'primary' || obj.shell.draftRevision !== request.expectedRevision) conflict()
          const budget = new CaptureBudget(signal)
          if (same) return capturedEvidence(obj, old!.refs[index]!, budget)
          if (obj.role !== 'primary') return denied()
          const current = currentEvidence(obj, target, doc, key, budget)
          if (current.ref.sha256 !== key.sha256) return conflict()
          if (archivedFigures.get(key.objectId)?.some(old => figureNeedsRendering(old, current))) {
            return sourceError('不能将新表与旧图重新配对，请先核对并重绘图稿')
          }
          if (!replay) retain(obj, current, signal)
          const checked = capturedEvidence(obj, current.ref, budget)
          refresh.add(group.id)
          return checked
        })
        total += Buffer.byteLength(JSON.stringify(evidence.manifest))
        if (total > MiB) limit()
        refs.push(evidence.ref)
      }
      const next = { ...group, refs }
      groups.push(next)
      if (!isDeepStrictEqual(old, next)) {
        const describe = (v: ReportGroupInput) => JSON.stringify({ heading: v.heading, caption: v.captionOverride ?? null,
          interpretation: v.interpretation ?? null, refs: v.refs.map(publicRef) })
        explain.push(`原：${old ? describe(old) : '无'}\n拟：${describe(next)}`)
      }
    }
    const proposed: ExperimentReportLayout = { ...layout, groups }
    if (Buffer.byteLength(JSON.stringify(proposed)) > maxLayout - 512) limit()
    const summary = `实验报告编排；仅更改本报告，不改测量、公共图注或论文。发现顺序：${groups.map(g => g.heading).join(' → ')}\n${explain.join('\n')}`
    if (!move && summary.length > 6000) blocked('变更过多，请分组提交，以便核对完整差异')
    const validate = () => {
      const { target, doc: latest } = active(), budget = new CaptureBudget(signal)
      checkOld(new CaptureBudget(signal))
      for (const group of groups) for (const key of group.refs) {
        const obj = this.source(id, topicId, key)
        capturedEvidence(obj, key, budget)
        if (refresh.has(group.id)) {
          if (obj.role !== 'primary' || !isDeepStrictEqual(currentEvidence(obj, target, latest, key, budget).ref, key)) conflict()
        }
      }
      signal.throwIfAborted()
      return target
    }
    await this.store.serial(id, validate)
    const digest = fingerprint(proposed)
    return { request, digest, summary, move, sourceIds,
      publish: (provenance?: ObjectProvenance) => {
        const receipt = (verify as { decision?: {id: string; digest: string; revision: number} }).decision
        if (move ? !!receipt : (!replay || !receipt || receipt.revision !== request.expectedRevision + 1)) return denied()
        const next = parseExperimentReportLayout(receipt ? { ...proposed, decision: { id: receipt.id, digest: receipt.digest } } : proposed)
        const check = () => {
          const target = validate()
          if (!receipt) return
          const row = this.store.decision(receipt.id, request.sessionId, topicId)
          const payload = row.payload as {request?: unknown; digest?: unknown; sourceIds?: unknown} | null
          if (row.action !== 'experiment-report' || row.objectId !== id || row.sessionId !== request.sessionId || row.topicId !== topicId ||
              row.version !== target.shell.currentVersion || row.documentHash !== sha(detailBytes(join(target.dir, 'draft'), 'experiment.json')) ||
              row.toolName !== 'werden_experiment_propose_report' || row.digest !== receipt.digest || row.expectedRevision !== request.expectedRevision ||
              row.decision !== 'accept' || row.decidedBy !== 'owner' || row.status !== 'applying' || !row.decidedAt ||
              row.decidedAt < row.createdAt || row.expiresAt <= Date.now() || row.summary !== summary || payload?.digest !== digest ||
              !isDeepStrictEqual(payload.request, request) || !isDeepStrictEqual(payload.sourceIds, sourceIds)) denied()
          if (row.origin === 'tool') {
            if (!isDeepStrictEqual(provenance, decisionProvenance(row, 'experiment-report', 'werden_experiment_propose_report'))) denied()
          } else if (row.origin !== 'report-editor' || provenance) denied()
        }
        return this.store.publish(id, JSON.stringify(next), request.expectedRevision, provenance, Object.assign(check, verify))
      } }
  }
}
