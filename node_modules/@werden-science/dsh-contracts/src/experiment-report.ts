import type { ObjectDetailFile } from './object-detail.ts'
import type { ExperimentDocument } from './object-docs/experiment.ts'
import { array, count, hash, obj, ObjectDocumentError, text, values, type Value } from './object-docs/schema.ts'

/** Request data is never a locator. The digest identifies an evidence manifest, not just a rendering. */
const reference = {
  kind: values('resultTable', 'figure', 'claim'), objectId: text, itemId: text, sha256: hash,
}
const group = { id: text, heading: text, 'captionOverride?': text, 'interpretation?': text }
const request = obj({
  sessionId: text, expectedRevision: count, layoutHash: hash,
  groups: array(obj({ ...group, refs: array(obj(reference)) })),
})
const layout = obj({
  schemaVersion: values(1), groups: array(obj({ ...group, refs: array(obj({ ...reference, revision: count, captureId: hash })) })),
  // A receipt is recorded only by the decision consumer. Reordering keeps it intact.
  'decision?': obj({ id: text, digest: hash }),
})
export interface ExperimentReportRequest extends Value<typeof request> {}
export type ReportGroupInput = ExperimentReportRequest['groups'][number]
export type ReportRefInput = ReportGroupInput['refs'][number]
export interface ExperimentReportLayout extends Value<typeof layout> {}
export type ReportEvidenceRef = ExperimentReportLayout['groups'][number]['refs'][number]

function checkedGroups<T extends { groups: readonly ReportGroupInput[] }>(value: T): T {
  const fail = (path: string): never => { throw new ObjectDocumentError(`report.${path}`, 'bounded, non-empty, distinct report content') }
  const safe = (s: string, n: number) => s.length <= n && !!s.trim() && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(s)
  const seen = new Set<string>()
  if (!value.groups.length || value.groups.length > 32) fail('groups')
  let total = 0
  for (const row of value.groups) {
    if (!/^[\w-]{1,80}$/.test(row.id) || seen.has(row.id) || !safe(row.heading, 160)) fail('group')
    seen.add(row.id)
    if (row.captionOverride !== undefined && !safe(row.captionOverride, 1200)) fail('captionOverride')
    if (row.interpretation !== undefined && !safe(row.interpretation, 2400)) fail('interpretation')
    if (!row.refs.length || row.refs.length > 8 || (total += row.refs.length) > 48) fail('refs')
    const keys = new Set<string>()
    for (const ref of row.refs) {
      const key = JSON.stringify([ref.kind, ref.objectId, ref.itemId])
      if (keys.has(key) || !safe(ref.itemId, 512) || !/^[\w-]{1,128}$/.test(ref.objectId) || ref.sha256 !== ref.sha256.toLowerCase()) fail('ref')
      keys.add(key)
    }
  }
  return value
}

export function parseExperimentReportRequest(input: unknown): ExperimentReportRequest {
  const parsed = request.read(input, 'report')
  if (!parsed.sessionId.trim() || parsed.sessionId.length > 256) throw new ObjectDocumentError('report.sessionId', 'session identifier')
  return checkedGroups(parsed)
}
export function parseExperimentReportLayout(input: unknown): ExperimentReportLayout {
  return checkedGroups(layout.read(input, 'report'))
}

export interface ReportCandidate extends ReportRefInput {
  readonly title: string
}
export interface ReportEvidenceView extends ReportCandidate {
  readonly revision: number
  readonly available: boolean
  readonly changed: boolean
  readonly reason?: string
  /** These are snapshot-only files; never resolve them through a general workspace reader. */
  readonly file?: ObjectDetailFile
  readonly fileSha256?: string
  readonly script?: ObjectDetailFile
  /** Available-only entries in the selected detail's fileIndex; not raw file digests. */
  readonly fileId?: string
  readonly scriptId?: string
  readonly caption?: string
  readonly claim?: ExperimentDocument['evidenceChain']['claims'][number]
  readonly runs?: ExperimentDocument['runs']
  /** The selected snapshot contains these exact run records, not just their IDs. */
  readonly sameRunIds?: readonly string[]
  readonly table?: ExperimentDocument['resultTables'][number]
  readonly currentSha256?: string
  readonly changeSummary?: string
}
export interface FindingGroupView extends ReportGroupInput {
  readonly refs: readonly ReportEvidenceView[]
  readonly changed: boolean
  readonly reason?: string
}
export interface ExperimentReportView {
  readonly layoutHash: string
  readonly editable: boolean
  readonly groups: readonly FindingGroupView[]
  readonly candidates: readonly ReportCandidate[]
  readonly reason?: string
}
export interface ExperimentReportResult {
  readonly status: 'pending' | 'applied'
  readonly draftRevision: number
  readonly decisionId?: string
}
