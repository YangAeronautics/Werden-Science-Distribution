import { createHash } from 'node:crypto'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { ToolArgsError } from '@deepseek-ai/dsh-tools'
import { decisionProvenance, isManuscriptSourceRange, manuscriptSectionPaths, validateObjectDocument,
  type ManuscriptDocument, type ObjectDecisionRecord, type ObjectProvenance } from '@werden-science/dsh-contracts'
import type { WerdenWorkspaceService } from '@werden-science/dsh-workspace'
import { fail, loadManuscript } from './common.ts'

export const meaningTool = 'werden_manuscript_resolve_meaning_diffs'
type Diff = ManuscriptDocument['meaningRiskDiffs'][number]
export type MeaningInput = Pick<Diff, 'diffId' | 'section' | 'before' | 'after' | 'reason' | 'riskNote'>
export interface MeaningDecision { readonly diffId: string; readonly decision: 'accepted' | 'rejected' }
interface Source { readonly file: string; readonly text: string; readonly sha256: string }
interface Replacement { readonly start: number; readonly end: number; readonly after: string }

export function resolveSectionPath(doc: ManuscriptDocument, section: string, files?: readonly string[]) {
  const paths = manuscriptSectionPaths(doc, section)
  return paths.find(path => !files || files.includes(path)) ?? fail('稿件章节不存在，请重新定位', 'DRAFT_SECTION_MISSING')
}

/** Source bytes are read once per section; substitutions never become the input of later matches. */
function sourceReader(ws: WerdenWorkspaceService, objectId: string, doc: ManuscriptDocument, draftFiles: readonly string[], signal: AbortSignal) {
  const sources = new Map<string, Source>()
  return async (section: string): Promise<Source> => {
    signal.throwIfAborted()
    const file = resolveSectionPath(doc, section, draftFiles)
    const known = sources.get(file)
    if (known) return known
    let bytes: Buffer
    try { bytes = await ws.objects.readBytes(objectId, file) }
    catch (cause) {
      if (['ENOENT', 'OBJECT_FILE_NOT_FOUND'].includes(String((cause as { code?: unknown })?.code))) {
        throw new HarnessError('稿件章节不存在，请重新定位', 'DRAFT_SECTION_MISSING', { cause })
      }
      throw cause
    }
    signal.throwIfAborted()
    const text = bytes.toString('utf8')
    if (!Buffer.from(text).equals(bytes) || text.includes('\0') || text.startsWith('\uFEFF')) fail('章节不是可精确映射的 UTF-8 源稿', 'DIFF_TEXT_CONFLICT')
    const source = { file, text, sha256: createHash('sha256').update(bytes).digest('hex') }
    sources.set(file, source)
    return source
  }
}

function locate(source: Source, diff: MeaningInput) {
  const { before, after } = diff
  if (![diff.diffId, diff.section, before, after, diff.reason, diff.riskNote].every(value => typeof value === 'string' && value.trim())
    || before === after || after.length > 2000 || /[\r\n\u0000\u2028\u2029\ud800-\udfff]/u.test(after)) {
    throw new ToolArgsError(['修改须包含唯一 ID、章节、不同的单行原文与建议稿、理由和风险'])
  }
  const start = source.text.indexOf(before), end = start + before.length
  if (start < 0 || source.text.indexOf(before, start + 1) !== -1 || !isManuscriptSourceRange(source.text, start, end)) {
    fail('无法唯一定位连续的普通原文，请重新选段；不自动替换公式、代码或跨段内容', 'DIFF_TEXT_CONFLICT')
  }
  return { sourceStart: start, sourceEnd: end, sourceSha256: source.sha256 }
}

/** Register only unsigned suggestions; neither caller offsets nor an accept flag are trusted. */
export async function registerMeaningDiffs(ws: WerdenWorkspaceService, objectId: string, revision: number,
  inputs: readonly MeaningInput[], signal: AbortSignal, provenance: ObjectProvenance, verify: () => void) {
  signal.throwIfAborted()
  if (!inputs.length || inputs.length > 24) throw new ToolArgsError(['每次登记 1–24 条修改建议'])
  const { doc, shell: original } = await loadManuscript(ws, objectId, revision)
  const ids = new Set(doc.meaningRiskDiffs.map(d => d.diffId))
  const read = sourceReader(ws, objectId, doc, original.draftFiles, signal), additions: Diff[] = []
  for (const input of inputs) {
    if (ids.has(input.diffId)) fail('差异 ID 已登记', 'DUPLICATE_DECISION')
    ids.add(input.diffId)
    const { diffId, section, before, after, reason, riskNote } = input
    const source = await read(section)
    additions.push({ diffId, section, before, after, reason, riskNote, decision: 'pending', ...locate(source, input) })
  }
  const next = validateObjectDocument('manuscript', { ...doc, meaningRiskDiffs: [...doc.meaningRiskDiffs, ...additions] })
  signal.throwIfAborted()
  const shell = await ws.objects.writeStructuredDoc(objectId, 'manuscript', next, revision, provenance, verify)
  return { draftRevision: shell.draftRevision, registered: additions.map(d => d.diffId) }
}

export async function planMeaningDiffs(ws: WerdenWorkspaceService, objectId: string, revision: number,
  decisions: readonly MeaningDecision[], signal: AbortSignal) {
  signal.throwIfAborted()
  const { doc, shell } = await loadManuscript(ws, objectId, revision)
  if (!Array.isArray(decisions) || !decisions.length || decisions.length > 24) throw new ToolArgsError(['每次选择 1–24 条已登记的差异'])
  const chosen = new Map<string, MeaningDecision['decision']>()
  for (const item of decisions) {
    if (!item || !['accepted', 'rejected'].includes(item.decision) || typeof item.diffId !== 'string') throw new ToolArgsError(['无效的修改建议'])
    if (chosen.has(item.diffId)) fail('同一差异只能处理一次', 'DUPLICATE_DECISION')
    chosen.set(item.diffId, item.decision)
  }
  const diffs = doc.meaningRiskDiffs.filter(d => chosen.has(d.diffId))
  if (diffs.length !== chosen.size) fail('未登记的稿件差异', 'DIFF_NOT_FOUND')
  const read = sourceReader(ws, objectId, doc, shell.draftFiles, signal)
  const files = new Map<Source, Replacement[]>()
  const lines = ['确认对以下手稿差异的处理？接受项将修改正文，拒绝项只记录处理结果。']
  for (const diff of diffs) {
    if (diff.decision !== 'pending') fail('差异已处理', 'DIFF_ALREADY_RESOLVED')
    const source = await read(diff.section)
    const { sourceStart: start, sourceEnd: end } = locate(source, diff)
    if (source.sha256 !== diff.sourceSha256 || diff.sourceStart !== start || diff.sourceEnd !== end) {
      fail('源稿已变更或旧差异未绑定原文，请重新登记', 'DIFF_TEXT_CONFLICT')
    }
    const accepted = chosen.get(diff.diffId) === 'accepted'
    lines.push(`${accepted ? '接受并改写' : '拒绝并保留原文'} · ${diff.diffId} · ${source.file} [${start}, ${end})`,
      `原文：${diff.before}`, `建议：${diff.after}`, `理由：${diff.reason}；风险：${diff.riskNote}`)
    if (accepted) {
      const group = files.get(source) ?? []
      group.push({ start, end, after: diff.after })
      files.set(source, group)
    }
  }
  const edits = [...files].map(([source, ranges]) => {
    let after = source.text, limit = after.length
    for (const range of ranges.sort((a, b) => b.start - a.start)) {
      if (range.end > limit) fail('接受项重叠，请重新提议', 'DIFF_TEXT_CONFLICT')
      after = after.slice(0, range.start) + range.after + after.slice(range.end)
      limit = range.start
    }
    return { file: source.file, before: source.text, after }
  })
  const invalidate = edits.length > 0 && !!doc.preSubmissionAudit
  if (invalidate) lines.push('此次修改将使既有投稿前审计过期，需重新审查。')
  const next: ManuscriptDocument = { ...doc, ...(invalidate && { auditOutdated: true }),
    ...(edits.length && doc.compileState && { compileState: { status: 'idle' as const } }),
    meaningRiskDiffs: doc.meaningRiskDiffs.map(diff => ({ ...diff, decision: chosen.get(diff.diffId) ?? diff.decision })) }
  signal.throwIfAborted()
  return { summary: lines.join('\n'), next, edits }
}

/** Called by the decision service only. Re-read the saved proposal and the exact draft, then commit once. */
export async function resolveMeaningDiffs(ws: WerdenWorkspaceService, record: ObjectDecisionRecord, signal: AbortSignal, verify: () => void) {
  signal.throwIfAborted()
  const provenance = decisionProvenance(record, 'manuscript-meaning', meaningTool)
  const { decisions } = record.payload as { decisions: readonly MeaningDecision[] }
  const plan = await planMeaningDiffs(ws, record.objectId, record.expectedRevision, decisions, signal)
  if (plan.summary !== record.summary) fail('手稿建议与已核准内容不一致', 'DIFF_TEXT_CONFLICT')
  const shell = await ws.objects.writeManuscriptRevision(record.objectId, plan.next, plan.edits, record.expectedRevision, provenance, verify)
  return { draftRevision: shell.draftRevision }
}
