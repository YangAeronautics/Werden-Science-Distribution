import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { criteriaBlocker, isStructuredObjectKind, protectedObjectState, validateObjectDocument,
  type DatasetDocument, type ObjectDecisionRecord, type ObjectKind, type TableDocument } from '@werden-science/dsh-contracts'
import { detailBytes, detailText } from './object-detail-files.ts'
import { objectFile, plain } from './object-paths.ts'

const digest = (data: Buffer | string) => createHash('sha256').update(data).digest('hex')
const deny = (): never => { throw new HarnessError('此修改需要对应领域的受管操作', 'OBJECT_DOMAIN_TOOL_REQUIRED') }

/** A historical snapshot cannot authenticate assets/ from the present. No external pointer is dereferenced. */
export function currentScan(doc: DatasetDocument, draft: string, assets?: string): boolean {
  const scan = doc.splitManifest?.scan
  if (!scan) return false
  let budget = 16 * 1024 * 1024
  function fileDigest(path: string) {
    const directory = path.startsWith('draft/') ? draft : path.startsWith('assets/') ? assets : undefined
    if (!directory) return undefined
    const bytes = detailBytes(directory, path.slice(path.indexOf('/') + 1), budget)
    budget -= bytes.length
    return digest(bytes)
  }
  try {
    if (fileDigest(scan.indexPath) !== scan.indexSha256.toLowerCase()) return false
    if (doc.storage.mode !== 'bundled_assets') return true
    const paths = doc.storage.bundledPaths
    if (!assets || !paths?.length || paths.length > 128) return false
    const entries = paths.map(path => ({ path, sha256: fileDigest(path) }))
    return entries.every(row => row.sha256 && row.path.startsWith('assets/')) &&
      digest(JSON.stringify(entries)) === doc.storage.manifestSha256.toLowerCase()
  } catch (cause) {
    if (cause instanceof Error && cause.name === 'AbortError') throw cause
    return false
  }
}

/** Read-side correction only: opening an old workspace must not migrate a cached verdict to disk. */
export function safeDatasetBody(dir: string, body: Record<string, unknown>) {
  if (body.leakageCheckStatus !== 'pass') return body
  const draft = join(dir, 'draft')
  try {
    const doc = validateObjectDocument('dataset', JSON.parse(detailText(detailBytes(draft, 'dataset.json'))))
    if (doc.splitManifest && doc.splitManifest.crossSplitOverlapCount > 0) return { ...body, leakageCheckStatus: 'fail' }
    if (currentScan(doc, draft, join(dir, 'assets'))) return body
  } catch (cause) {
    if (cause instanceof Error && cause.name === 'AbortError') throw cause
  }
  return { ...body, leakageCheckStatus: 'pending' }
}

/** A valid decision stamp cannot be transferred to unrelated data, even by another registered writer. */
export function verifyDecisionChange(dir: string, row: ObjectDecisionRecord, next: unknown) {
  const kind = row.action === 'idea-winner' || row.action === 'idea-criteria' ? 'idea' : row.action === 'survey-gap' ? 'survey' : 'manuscript'
  const previous = detailBytes(join(dir, 'draft'), `${kind}.json`)
  if (row.documentHash !== digest(previous)) throw new HarnessError('原始文档已发生变化', 'VERSION_CONFLICT')
  const value: unknown = JSON.parse(detailText(previous))
  const payload = row.payload as { winners?: unknown; candidateId?: unknown; verificationCriteria?: unknown; gapId?: unknown; decision?: unknown; decisions?: unknown }
  if (row.action === 'idea-winner') {
    const old = validateObjectDocument('idea', value), changed = validateObjectDocument('idea', next)
    const winners = changed.selected.map(w => {
      const complete = criteriaBlocker({ ...w.hypothesisContract, criteriaConfirmed: true }) === null
      if ((w.hypothesisContract.criteriaConfirmed === true) !== complete) deny()
      const { criteriaConfirmed: _confirmed, ...contract } = w.hypothesisContract
      return { ...w, l1ResearcherSignoff: { ...w.l1ResearcherSignoff, confirmedByUser: false }, hypothesisContract: contract }
    })
    const ids = new Set(winners.map(w => w.candidateId))
    const candidates = old.candidates.map(candidate => ids.has(candidate.id) ? { ...candidate, status: 'selected' } : candidate)
    if (old.context.stage !== 'iterating' || old.selected.length || !winners.length ||
        changed.selected.some(w => !w.l1ResearcherSignoff.confirmedByUser) || !isDeepStrictEqual(winners, payload.winners) ||
        !isDeepStrictEqual(changed, { ...old, candidates, context: { ...old.context, stage: 'committed' }, selected: changed.selected })) deny()
  } else if (row.action === 'idea-criteria') {
    const old = validateObjectDocument('idea', value), changed = validateObjectDocument('idea', next)
    const candidateId = typeof payload.candidateId === 'string' ? payload.candidateId : ''
    const criteria = payload.verificationCriteria
    const matches = old.selected.filter(w => w.candidateId === candidateId && w.l1ResearcherSignoff.confirmedByUser)
    if (matches.length !== 1 || !criteria || typeof criteria !== 'object') deny()
    const expectedSelected = old.selected.map(w => w.candidateId === candidateId
      ? { ...w, hypothesisContract: { ...w.hypothesisContract, verificationCriteria: criteria, criteriaConfirmed: true } }
      : w)
    const target = changed.selected.find(w => w.candidateId === candidateId)
    if (!target || criteriaBlocker(target.hypothesisContract) !== null || !isDeepStrictEqual(changed, { ...old, selected: expectedSelected })) deny()
  } else if (kind === 'survey') {
    const old = validateObjectDocument(kind, value), changed = validateObjectDocument(kind, next)
    const insights = old.cognition.insights, affected = insights.opportunities.filter(item => item.id === payload.gapId)
    const decision = payload.decision === undefined ? 'user_confirmed' : payload.decision
    if ((decision !== 'user_confirmed' && decision !== 'rejected') || affected.length !== 1 ||
        affected[0]?.ownership !== 'ai_suggested' ||
        (affected[0]?.kind !== 'validated_gap' && affected[0]?.kind !== 'sub_question')) deny()
    const opportunities = insights.opportunities.map(item => item.id === payload.gapId ? { ...item, ownership: decision } : item)
    const { citationAudit: _oldAudit, ...draft } = old
    if (!isDeepStrictEqual(changed, { ...draft, cognition: { ...old.cognition, insights: { ...insights, opportunities } } })) deny()
  } else {
    const old = validateObjectDocument('manuscript', value), changed = validateObjectDocument('manuscript', next)
    const decisions = changed.meaningRiskDiffs.filter((item, index) => item.decision !== old.meaningRiskDiffs[index]?.decision)
      .map(({ diffId, decision }) => ({ diffId, decision }))
    if (!Array.isArray(payload.decisions) || !decisions.length || payload.decisions.length !== decisions.length ||
        !decisions.every(item => (payload.decisions as unknown[]).some(choice => isDeepStrictEqual(item, choice)))) deny()
  }
}

/** A pending suggestion, caption or record of a check does not refresh underlying inputs. */
export function preservesInputBaseline(kind: 'manuscript' | 'figure', previous: string, next: string) {
  const input = (text: string) => {
    const doc = validateObjectDocument(kind, JSON.parse(text))
    if ('dataBindings' in doc) return doc.dataBindings
    return { evidenceMap: doc.evidenceMap, figureTableStoryboard: doc.figureTableStoryboard }
  }
  return isDeepStrictEqual(input(previous), input(next))
}

export interface WritableFileOptions {
  readonly allowTableValues?: boolean
}

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

function checkTableDoc(
  previous: TableDocument | undefined,
  input: string | Uint8Array,
  generic: boolean,
  allowTableValues: boolean,
) {
  let parsed: unknown
  try {
    parsed = JSON.parse(typeof input === 'string' ? input : detailText(Buffer.from(input)))
  } catch (cause) {
    throw new HarnessError('结构化对象文档不是有效的 UTF-8 JSON', 'INVALID_OBJECT_DOCUMENT', { cause })
  }
  if (isPlainRecord(parsed)) {
    if (previous?.sourceMode === 'script_generated' && !allowTableValues &&
        'sourceMode' in parsed && parsed.sourceMode !== 'script_generated') {
      throw new HarnessError('脚本生成表的数值由 L1 脚本产出，只读不可手改', 'TABLE_VALUES_READONLY')
    }
    if (parsed.sourceMode === 'manual_entry' && isPlainRecord(parsed.provenance) &&
        (parsed.provenance.scriptSha256 !== undefined || parsed.provenance.l1InputHash !== undefined)) {
      throw new HarnessError('手动录入表禁止伪造脚本指纹', 'TABLE_PROVENANCE_FORBIDDEN')
    }
  }
  const next = validateObjectDocument('table', parsed)
  if (next.sourceMode === 'manual_entry' &&
      (next.provenance.scriptSha256 !== undefined || next.provenance.l1InputHash !== undefined)) {
    throw new HarnessError('手动录入表禁止伪造脚本指纹', 'TABLE_PROVENANCE_FORBIDDEN')
  }
  if (!allowTableValues && next.sourceMode === 'script_generated' && previous?.sourceMode !== 'script_generated') {
    throw new HarnessError('脚本生成表的数值由 L1 脚本产出，只读不可手改', 'TABLE_VALUES_READONLY')
  }
  if (previous?.sourceMode === 'script_generated' && !allowTableValues) {
    if (next.sourceMode !== 'script_generated' ||
        !isDeepStrictEqual(previous.provenance, next.provenance) ||
        !isDeepStrictEqual(previous.columns, next.columns) ||
        !isDeepStrictEqual(previous.rows, next.rows)) {
      throw new HarnessError('脚本生成表的数值由 L1 脚本产出，只读不可手改', 'TABLE_VALUES_READONLY')
    }
  }
  if (generic && !isDeepStrictEqual(protectedObjectState('table', previous), protectedObjectState('table', next))) {
    deny()
  }
}

/** Called with a checked leaf inside the object's writer queue. */
export function assertWritableFile(dir: string, kind: ObjectKind, folder: 'draft' | 'assets', name: string,
  content: string | Uint8Array, generic: boolean, options?: WritableFileOptions) {
  if (!isStructuredObjectKind(kind)) return
  const root = join(dir, 'draft'), canonical = `${kind}.json`, lower = name.toLowerCase()
  const key = `${folder}/${lower}`
  if (generic && kind === 'survey' && [canonical, 'report.md', 'card.md'].includes(lower)) deny()
  if (generic && kind === 'manuscript' && /\.(md|markdown|tex|txt)$/i.test(name) && plain(objectFile(join(dir, folder), name))) deny()
  if (!plain(objectFile(root, canonical))) {
    if (kind === 'table' && folder === 'draft' && lower === canonical) {
      checkTableDoc(undefined, content, generic, options?.allowTableValues === true)
    } else if (generic && lower === canonical) {
      checkGenericDoc(kind, undefined, content)
    }
    return
  }
  if (!generic && kind !== 'dataset' && kind !== 'table') return
  const previous = validateObjectDocument(kind, JSON.parse(detailText(detailBytes(root, canonical))))
  if (kind === 'table' && folder === 'draft' && lower === canonical) {
    checkTableDoc(previous as TableDocument, content, generic, options?.allowTableValues === true)
    return
  }
  if (generic && lower === canonical) checkGenericDoc(kind, previous, content)
  if (kind === 'dataset') {
    const { splitManifest, storage } = previous as DatasetDocument
    if (splitManifest?.scan && [splitManifest.scan.indexPath, splitManifest.preparedByScriptPath, ...(storage.bundledPaths ?? [])]
      .some(item => item.toLowerCase() === key)) deny()
  }
  if (generic && kind === 'experiment' && 'resultTables' in previous) {
    if (previous.resultTables.some(row => row.filePath.toLowerCase() === key || row.generatedByScriptPath?.toLowerCase() === key) ||
        previous.runs.some(run => run.rawArtifacts.some(row => row.pathOrDatasetId.toLowerCase() === key)) ||
        previous.evidenceChain.claims.some(claim => claim.l2Derived.scriptPath?.toLowerCase() === key ||
          claim.l2Derived.manualLabLogEvidence?.notebookScanAssetPath.toLowerCase() === key)) deny()
  }
}

function checkGenericDoc(kind: ObjectKind, previous: unknown, input: string | Uint8Array) {
  if (!isStructuredObjectKind(kind)) return
  const next = validateObjectDocument(kind, JSON.parse(typeof input === 'string' ? input : detailText(Buffer.from(input))))
  if (!isDeepStrictEqual(protectedObjectState(kind, previous), protectedObjectState(kind, next))) deny()
}
