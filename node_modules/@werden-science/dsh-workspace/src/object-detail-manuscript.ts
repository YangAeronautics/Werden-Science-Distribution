import { createHash, randomUUID } from 'node:crypto'
import { cpSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { deriveBodyFromDoc, manuscriptSectionPaths, validateObjectDocument, type ManuscriptDocument, type ObjectProvenance } from '@werden-science/dsh-contracts'
import { objectFile, objectFiles, plain } from './object-paths.ts'
import { detailBytes, detailText } from './object-detail-files.ts'
import type { Shell } from './objects.ts'

export interface DecisionStamp { id: string; digest: string; revision: number }
export type VerifyWrite = (() => void) & { readonly decision?: DecisionStamp; readonly preserveInputs?: true }
export interface ManuscriptEdit { readonly file: string; readonly before: string; readonly after: string }
const fail = (message: string, code = 'OBJECT_RECOVERY_REQUIRED'): never => { throw new HarnessError(message, code) }
const digest = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex')
const maxBytes = 2 * 1024 * 1024
const journalName = '.manuscript.json'

export function checkedStamp(stamp: DecisionStamp | undefined, revision: number) {
  if (!stamp) return undefined
  if (!/^[\w.-]{1,128}$/.test(stamp.id) || !/^[\da-f]{64}$/.test(stamp.digest) || stamp.revision !== revision + 1) {
    fail('科研决定回执与目标修订不匹配', 'INVALID_DECISION_STAMP')
  }
  return { id: stamp.id, digest: stamp.digest, revision: stamp.revision }
}

interface Intent {
  token: string
  revision: number
  hashes: Record<string, string>
  provenance?: ObjectProvenance
  decision?: DecisionStamp
}

/** The only durable switch is the intent. Stage and validate *all* files before publishing it. */
export function stageManuscript(dir: string, shell: Shell, document: ManuscriptDocument, edits: readonly ManuscriptEdit[],
  provenance: ObjectProvenance | undefined, verify: VerifyWrite) {
  if (shell.kind !== 'manuscript' || typeof verify !== 'function') fail('仅允许经复核的稿件修订', 'OBJECT_READ_ONLY')
  const draft = join(dir, 'draft'), canonical = 'manuscript.json'
  const checked = validateObjectDocument('manuscript', document)
  const previous = validateObjectDocument('manuscript', JSON.parse(detailText(detailBytes(draft, canonical))))
  const changed = previous.meaningRiskDiffs.filter((old, index) => old.decision !== checked.meaningRiskDiffs[index]?.decision)
  const expectedMetadata = edits.length ? { ...previous, ...(previous.preSubmissionAudit && { auditOutdated: true }),
    ...(previous.compileState && { compileState: { status: 'idle' } }) } : previous
  if (!isDeepStrictEqual(expectedMetadata, { ...checked, meaningRiskDiffs: previous.meaningRiskDiffs }) ||
      checked.meaningRiskDiffs.length !== previous.meaningRiskDiffs.length || !changed.length ||
      previous.meaningRiskDiffs.some((old, index) => {
        const next = checked.meaningRiskDiffs[index]!
        return !isDeepStrictEqual(old, { ...next, decision: old.decision }) || (old.decision !== next.decision && old.decision !== 'pending')
      })) fail('稿件决定只能处理已登记的待决差异', 'DIFF_TEXT_CONFLICT')
  const accepted = new Map<string, typeof changed>()
  for (const [index, next] of checked.meaningRiskDiffs.entries()) {
    if (next.decision !== 'accepted' || previous.meaningRiskDiffs[index]!.decision !== 'pending') continue
    const path = manuscriptSectionPaths(previous, next.section).find(name => plain(objectFile(draft, name)))
      ?? fail('稿件章节不存在', 'DIFF_TEXT_CONFLICT')
    const group = accepted.get(path) ?? []
    group.push(next)
    accepted.set(path, group)
  }
  const updates = new Map([[canonical, JSON.stringify(checked)]])
  for (const { file, before, after } of edits) {
    const group = accepted.get(file)
    if (!group || updates.has(file) || detailText(detailBytes(draft, file)) !== before) {
      fail('稿件原文已变化或章节不在决定范围', 'DIFF_TEXT_CONFLICT')
    }
    const ranges = group!.map(diff => {
      const start = before.indexOf(diff.before)
      if (!diff.before || start < 0 || before.indexOf(diff.before, start + 1) !== -1) fail('原文无法唯一定位', 'DIFF_TEXT_CONFLICT')
      if ((diff.sourceSha256 !== undefined || diff.sourceStart !== undefined || diff.sourceEnd !== undefined) &&
        (digest(before) !== diff.sourceSha256 || diff.sourceStart !== start || diff.sourceEnd !== start + diff.before.length)) {
        fail('原文章节、指纹或位置已变化，请重新提议', 'DIFF_TEXT_CONFLICT')
      }
      return { start, end: start + diff.before.length, text: diff.after }
    }).sort((a, b) => b.start - a.start)
    let limit = before.length, expected = before
    for (const range of ranges) {
      if (range.end > limit) fail('稿件修订位置重叠', 'DIFF_TEXT_CONFLICT')
      expected = expected.slice(0, range.start) + range.text + expected.slice(range.end)
      limit = range.start
    }
    if (after !== expected) fail('修订超出获准的差异范围', 'DIFF_TEXT_CONFLICT')
    updates.set(file, after)
  }
  if (updates.size !== accepted.size + 1) fail('已确认的修订缺少章节', 'DIFF_TEXT_CONFLICT')
  if ([...updates.values()].some(text => Buffer.byteLength(text) > maxBytes || text.includes('\0'))) fail('稿件内容超过限制', 'DRAFT_LIMIT')
  objectFiles(draft, true)
  const token = randomUUID(), stage = join(dir, `.manuscript-next-${token}`), temp = join(dir, `.intent-${token}`)
  verify()
  try {
    cpSync(draft, stage, { recursive: true, force: false, errorOnExist: true })
    for (const [name, content] of updates) writeFileSync(objectFile(stage, name), content)
    objectFiles(stage, true)
    const hashes = Object.fromEntries([...updates].map(([name, content]) => [name, digest(content)]))
    const revision = shell.draftRevision
    verify()
    writeFileSync(temp, JSON.stringify({ token, revision, hashes, provenance, decision: checkedStamp(verify.decision, revision) }), { flag: 'wx' })
    renameSync(temp, join(dir, journalName))
  } catch (cause) {
    rmSync(temp, { force: true })
    rmSync(stage, { recursive: true, force: true })
    throw cause
  }
}

/** Recover before exposing the shell. The original is retained until the new bytes and revision agree. */
export function recoverManuscript(dir: string, shell: Shell, publish: () => void) {
  const path = join(dir, journalName)
  if (!plain(path)) return
  const j = JSON.parse(readFileSync(path, 'utf8')) as Intent
  if (shell.kind !== 'manuscript' || !/^[a-f\d-]{36}$/.test(j.token) || !Number.isSafeInteger(j.revision) ||
      !j.hashes?.['manuscript.json'] || ![j.revision, j.revision + 1].includes(shell.draftRevision)) fail('稿件修订记录无效')
  const stage = join(dir, `.manuscript-next-${j.token}`), backup = join(dir, `.manuscript-old-${j.token}`), draft = join(dir, 'draft')
  const staged = plain(stage), original = plain(backup), current = plain(draft)
  if (staged && (!staged.isDirectory() || shell.draftRevision !== j.revision || !!original === !!current)) fail('稿件目录状态不明确')
  const candidate = staged ? stage : draft
  if (!plain(candidate)?.isDirectory() || (original && !original.isDirectory())) fail('目标稿件缺失')
  for (const [name, hash] of Object.entries(j.hashes)) {
    if (digest(detailBytes(candidate, name)) !== hash) fail('稿件修订内容校验失败')
  }
  const body = deriveBodyFromDoc('manuscript', JSON.parse(detailText(detailBytes(candidate, 'manuscript.json'))))
  const decision = checkedStamp(j.decision, j.revision)
  if (shell.draftRevision === j.revision) {
    if (!original) {
      if (!current?.isDirectory() || !staged) fail('稿件缺少原文备份')
      renameSync(draft, backup)
    }
    if (staged) renameSync(stage, draft)
    shell.body = { ...body }
    shell.draftRevision++
    if (j.provenance) shell.provenance = j.provenance
    if (decision) shell.decision = decision
    publish()
  }
  rmSync(backup, { recursive: true, force: true })
  rmSync(path)
}
