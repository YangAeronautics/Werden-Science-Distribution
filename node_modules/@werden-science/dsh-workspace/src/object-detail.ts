import { createHash } from 'node:crypto'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { HarnessError } from '@deepseek-ai/dsh-error'
import {
  isStructuredObjectKind, manuscriptSubmission, projectObjectDocument, protectedObjectState,
  type DatasetDocument, type DetailIssue, type ObjectDetail, type ObjectDetailKind, type ObjectDetailStage,
  type ObjectPreviewRequest, type ObjectStaleReason, type SurveyAuditState, type SurveyDocument, type SurveyWorkingState,
  type TableDocument,
} from '@werden-science/dsh-contracts'
import type { Facts } from './facts.ts'
import type { Shell } from './objects.ts'
import { objectFileOptions, objectFiles, plain } from './object-paths.ts'
import { buildDatasetFileTreeIndex, detailBytes, detailFiles, detailText } from './object-detail-files.ts'
import { detailAnchors } from './object-detail-anchors.ts'
import { canRestoreReport } from './report-sources.ts'
import { currentScan } from './object-detail-protection.ts'

export interface ObjectDetailScope {
  readonly topicId: string
  readonly kind: ObjectDetailKind
}

type DetailFacts = Pick<Facts, 'objectDetailPlacement' | 'objectTopicIds' | 'paperCatalog' | 'evidence'>

/** Must run inside the ObjectStore queue, even for previously authorized requests. */
export function detailPlacement(facts: DetailFacts, id: string, scope: ObjectDetailScope) {
  const placement = facts.objectDetailPlacement(id, scope.topicId)
  if (!placement || placement.kind !== scope.kind ||
      !(isStructuredObjectKind(scope.kind) || scope.kind === 'deck' || scope.kind === 'patent')) {
    throw new HarnessError('对象未挂载在当前课题、类型不匹配或已归档', 'OBJECT_NOT_FOUND')
  }
  return placement
}

function surveyWorkingFiles(dir: string) {
  const root = join(dir, 'draft')
  const names = objectFiles(root, true).filter(name => name === 'survey.json' || name === 'card.md')
  return { root, names }
}

function buildSurveyWorkingState(dir: string, shell: Shell): SurveyWorkingState | undefined {
  const { root, names } = surveyWorkingFiles(dir)
  if (!names.length) return undefined
  let paperCounts: SurveyWorkingState['paperCounts']
  if (names.includes('survey.json')) {
    try {
      const checked = readDocument('survey', root, names)
      const doc = checked?.kind === 'survey' ? (checked.document as SurveyDocument) : undefined
      if (doc) {
        paperCounts = {
          total: doc.papers.length,
          fulltext: doc.papers.filter(p => p.readDepth === 'fulltext').length,
          abstractOnly: doc.papers.filter(p => p.readDepth === 'abstract_only').length,
          pendingFulltext: doc.papers.filter(p => p.readDepth === 'pending_fulltext').length,
        }
      }
    } catch (cause) {
      if (cause instanceof Error && cause.name === 'AbortError') throw cause
      paperCounts = undefined
    }
  }
  return {
    hasDraft: true,
    draftRevision: shell.draftRevision,
    ...(shell.provenance?.createdAt !== undefined ? { updatedAt: shell.provenance.createdAt } : {}),
    ...(paperCounts ? { paperCounts } : {}),
  }
}

function selectSource(
  dir: string,
  shell: Shell,
  kind: ObjectDetailKind,
  role: 'primary' | 'shared',
  versions: readonly number[],
  requested?: number,
  stage?: ObjectDetailStage,
) {
  const empty = { source: 'empty', version: 0, root: '', names: [] as readonly string[] } as const
  const fileOpts = objectFileOptions(kind)
  const frozen = (version: number) => {
    if (!versions.includes(version)) throw new HarnessError('所选版本不存在或快照不可读', 'VERSION_NOT_FOUND')
    const root = join(dir, 'versions', String(version))
    if (!plain(root)?.isDirectory()) throw new HarnessError('找不到冻结快照', 'VERSION_NOT_FOUND')
    return { source: 'version', version, root, names: objectFiles(root, true, fileOpts) } as const
  }
  if (stage !== undefined) {
    if (kind !== 'survey') throw new HarnessError('仅文献调研支持工作态读取', 'INVALID_ARGS')
    if (requested !== undefined) throw new HarnessError('版本参数与工作态参数互斥', 'INVALID_ARGS')
    if (role !== 'primary') throw new HarnessError('共享只读课题不能读取主课题未审计工作稿', 'OBJECT_READ_ONLY')
    const working = surveyWorkingFiles(dir)
    return working.names.length ? { source: 'draft', version: 0, root: working.root, names: working.names } as const : empty
  }
  if (requested !== undefined) return frozen(requested)
  if (kind === 'survey') {
    if (shell.currentVersion) return frozen(shell.currentVersion)
    if (role === 'primary') {
      const working = surveyWorkingFiles(dir)
      if (working.names.length) return { source: 'draft', version: 0, root: working.root, names: working.names } as const
    }
    return empty
  }
  const root = join(dir, 'draft'), names = objectFiles(root, true, fileOpts)
  if (names.length) return { source: 'draft', version: 0, root, names } as const
  // A missing current figure must never revive a historical rendering.
  if (kind !== 'figure' && shell.currentVersion) return frozen(shell.currentVersion)
  const assets = join(dir, 'assets'), assetNames = objectFiles(assets, true, fileOpts)
  return assetNames.length ? { source: 'assets', version: 0, root: assets, names: assetNames } as const : empty
}

function readDocument(kind: ObjectDetailKind, root: string, names: readonly string[]) {
  if (!isStructuredObjectKind(kind)) return undefined
  const canonical = `${kind}.json`
  if (names.some(name => name !== canonical && name.toLowerCase() === canonical)) {
    throw new HarnessError('结构化文档文件名不规范', 'INVALID_OBJECT_DOCUMENT')
  }
  if (!names.includes(canonical)) return undefined
  return projectObjectDocument(kind, JSON.parse(detailText(detailBytes(root, canonical))))
}

/** Do not borrow a current summary for history or treat an arbitrary body as a document. */
function legacySummary(source: ObjectDetail['source'], shell: Shell, version: number) {
  const body = source === 'version' ? shell.versionBodies?.[version] : shell.body
  if (!body || !isStructuredObjectKind(shell.kind) || shell.kind === 'survey') return undefined
  const summary: Record<string, string> = {}
  for (const key of ['headline', 'summary', 'description', 'singleClaim', 'primaryCountLabel']) {
    const text = body[key]
    if (typeof text === 'string' && text.trim()) summary[key] = text.slice(0, 2048)
  }
  return Object.keys(summary).length ? summary : undefined
}

export function canRestoreDetail(dir: string, kind: ObjectDetailKind, versionRoot: string) {
  if (!isStructuredObjectKind(kind)) return true
  const root = join(dir, 'draft')
  if (kind === 'experiment' && !canRestoreReport(root, versionRoot)) return false
  const fileOpts = objectFileOptions(kind)
  const target = readDocument(kind, versionRoot, objectFiles(versionRoot, true, fileOpts))?.document
  if (kind === 'dataset' && target && 'splitManifest' in target && target.splitManifest?.scan &&
      !currentScan(target, versionRoot, join(dir, 'assets'))) return false
  // This comparison is internal only: never send the working document with history.
  const current = readDocument(kind, root, objectFiles(root, true, fileOpts))?.document
  if (kind === 'table') {
    const curr = current as TableDocument | undefined
    const targ = target as TableDocument | undefined
    if (!curr || !targ) {
      return isDeepStrictEqual(protectedObjectState(kind, current), protectedObjectState(kind, target))
    }
    if (curr.sourceMode !== targ.sourceMode) return false
    if ((curr.provenance.scriptSha256 !== undefined && targ.provenance.scriptSha256 !== curr.provenance.scriptSha256) ||
        (curr.provenance.l1InputHash !== undefined && targ.provenance.l1InputHash !== curr.provenance.l1InputHash)) {
      return false
    }
    if (targ.sourceMode === 'manual_entry') return true
    return isDeepStrictEqual(protectedObjectState(kind, current), protectedObjectState(kind, target))
  }
  return isDeepStrictEqual(protectedObjectState(kind, current), protectedObjectState(kind, target))
}

interface DetailInput {
  dir: string
  shell: Shell
  scope: ObjectDetailScope
  placement: ReturnType<typeof detailPlacement>
  facts: DetailFacts
  stale: () => ObjectStaleReason[]
  version: number | undefined
  stage?: ObjectDetailStage
  secret: Buffer
  request?: ObjectPreviewRequest
}

/** Synchronous projection: no other mutation can interleave shell, files, document and access checks. */
export function projectDetail({ dir, shell, scope, placement, facts, stale, version: requested, stage, secret, request }: DetailInput): ObjectDetail {
  const { id, draftRevision, currentVersion } = shell
  const { kind, topicId } = scope
  if (shell.status !== 'active' || shell.kind !== kind) throw new HarnessError('对象已归档或类型不匹配', 'OBJECT_NOT_FOUND')
  if (![draftRevision, currentVersion].every(n => Number.isSafeInteger(n) && n >= 0)) {
    throw new HarnessError('对象版本信息无效', 'INVALID_OBJECT')
  }
  const history = join(dir, 'versions')
  if (!plain(history)?.isDirectory()) throw new HarnessError('对象快照目录不可读', 'OBJECT_RECOVERY_REQUIRED')
  const versions = readdirSync(history, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && !entry.isSymbolicLink() && /^[1-9]\d*$/.test(entry.name))
    .map(entry => Number(entry.name)).filter(n => n <= currentVersion).sort((a, b) => a - b)
  const { source, version, root, names } = selectSource(dir, shell, kind, placement.role, versions, requested, stage)
  const warnings = new Set<string>(), issues: DetailIssue[] = []
  const canReadDocument = source === 'draft' || source === 'version'
  let checked: ReturnType<typeof readDocument>, documentReason: string | undefined
  let invalidDocument = false
  if (canReadDocument && isStructuredObjectKind(kind)) {
    try {
      checked = readDocument(kind, root, names)
      if (!checked && !(kind === 'dataset' && names.some(name => /\.(?:csv|tsv)$/i.test(name)))) documentReason = '此版本未记录结构化文档'
    } catch (cause) {
      invalidDocument = true
      documentReason = (cause as NodeJS.ErrnoException).code === 'PREVIEW_LIMIT' ? '此版本的结构化文档过大' : '此版本的结构化文档未通过校验'
      issues.push({ code: 'INVALID_OBJECT_DOCUMENT', scope: 'document', message: documentReason })
      warnings.add(documentReason)
    }
  }
  if (checked?.kind === 'dataset' && 'splitManifest' in checked.document) {
    const doc = checked.document
    if (doc.splitManifest?.scan && !currentScan(doc, root, source === 'draft' ? join(dir, 'assets') : undefined)) {
      const { scan: _unconfirmed, ...splitManifest } = doc.splitManifest
      checked = projectObjectDocument('dataset', { ...doc, splitManifest })
      issues.push({ scope: 'evidence', code: 'SPLIT_SOURCE_UNAVAILABLE', message: '切分记录与同版索引或附件无法核对，不作通过判断' })
    }
  }
  if (checked?.kind === 'dataset' && 'storage' in checked.document) {
    const doc = checked.document as DatasetDocument
    const fileTreeIndex = source === 'version' && doc.storage.fileTreeIndex
      ? doc.storage.fileTreeIndex
      : buildDatasetFileTreeIndex(dir, doc, 500, source === 'draft' ? undefined : { draftDir: root, assetsDir: null })
    checked = {
      ...checked,
      document: {
        ...doc,
        storage: {
          ...doc.storage,
          fileTreeIndex,
        },
      },
    }
  }
  const prefix = `werden:file/object-preview/${id}/${source}-${version || draftRevision}`
  const selection = createHash('sha256').update(JSON.stringify([topicId, kind, id, placement.role, source,
    version || draftRevision, checked?.document])).digest('hex')
  const { files, fileIndex, snapshotKey } = detailFiles({ kind, source, root, names, prefix, warnings, issues, selection, secret,
    ...(request ? { request } : {}),
    ...(checked?.kind === 'experiment' ? { experiment: checked.document as NonNullable<ObjectDetail<'experiment'>['document']> } : {}),
    ...(checked?.kind === 'dataset' ? { dataset: checked.document as NonNullable<ObjectDetail<'dataset'>['document']> } : {}),
    ...(source === 'draft' ? { currentAssets: join(dir, 'assets') } : {}),
  })
  if (kind === 'survey' && version && !files.length) throw new HarnessError('此版本没有可读的已发布报告', 'REPORT_NOT_FOUND')
  if (source === 'version' && !files.length && !checked) warnings.add('此快照没有可预览的同版文件或结构化文档')
  let summary = checked?.summary ?? (!invalidDocument ? legacySummary(source, shell, version) : undefined)
  const provenance = source === 'draft' ? shell.provenance : source === 'version' ? shell.versionProvenance?.[version] : undefined
  let staleReasons: ObjectStaleReason[] | undefined
  if (source === 'draft') {
    try { staleReasons = stale() } catch (cause) {
      if (cause instanceof Error && cause.name === 'AbortError') throw cause
      warnings.add('无法核对当前课题的上游变化')
    }
    if (checked?.kind === 'manuscript' && 'auditSummary' in checked.summary && 'venueSelection' in checked.document) {
      const { readyToSubmit } = manuscriptSubmission(checked.document, staleReasons?.length !== 0)
      summary = { ...checked.summary, auditSummary: { ...checked.summary.auditSummary, readyToSubmit } }
    }
  }
  const hasSource = !!checked || files.some(file => names.includes(file.name))
  const writable = placement.role === 'primary' && kind !== 'survey' && kind !== 'figure' && !invalidDocument && hasSource
  let rollback = false
  if (writable && requested !== undefined) {
    try { rollback = canRestoreDetail(dir, kind, root) } catch (cause) {
      if (cause instanceof Error && cause.name === 'AbortError') throw cause
      warnings.add('无法核对受保护的领域记录，不能恢复此版本')
    }
  }
  const surveyAuditState: SurveyAuditState | undefined = kind === 'survey'
    ? (source === 'version' ? 'audited_published' : source === 'draft' ? 'unaudited_working' : 'none')
    : undefined
  const workingState: SurveyWorkingState | undefined = kind === 'survey' && placement.role === 'primary' && requested === undefined
    ? buildSurveyWorkingState(dir, shell)
    : undefined
  const first = files[0]
  const detail = {
    objectId: id, kind, topicId, title: placement.title, address: `werden:${kind}/${id}`,
    role: placement.role, sharedTopicCount: facts.objectTopicIds(id).length,
    versions, currentVersion, draftRevision, source, version, files, anchors: [], degraded: false,
    ...(surveyAuditState !== undefined ? { surveyAuditState } : {}),
    ...(workingState !== undefined ? { workingState } : {}),
    ...(snapshotKey && fileIndex ? { snapshotKey, fileIndex } : {}),
    ...(first ? { primary: { name: first.name, address: first.address, format: first.format, size: first.size } } : {}),
    ...(checked ? { document: checked.document } : {}), ...(documentReason ? { documentReason } : {}),
    ...(summary ? { summary } : {}), ...(provenance ? { provenance } : {}), ...(staleReasons ? { staleReasons } : {}),
    capabilities: {
      freeze: writable && source === 'draft', rollback,
      ...(kind === 'figure' && placement.role === 'primary' && requested === undefined
        ? { studioFreeze: source === 'draft' && !invalidDocument && hasSource } : {}),
    },
  } as ObjectDetail // readDocument validates the discriminant against the same canonical file.
  if (request) return detail
  const references = detailAnchors(detail, facts, issues)
  for (const warning of warnings) {
    if (!issues.some(issue => issue.message === warning)) issues.push({ code: 'SOURCE_UNAVAILABLE', scope: 'source', message: warning })
  }
  for (const issue of issues) warnings.add(issue.message)
  return { ...detail, ...references, ...(fileIndex ? { issues } : {}),
    ...(warnings.size ? { degraded: true, reason: [...warnings].join('；') } : {}) }
}
