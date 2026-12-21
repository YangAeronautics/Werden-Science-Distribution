/**
 * Ultramath shared discovery board, bilingual direction deduplication (active + dead-end),
 * 2-strike Rethlas-style structured referee rubric with `finish: true` sibling-halt signal,
 * and <=60-line in-place `STATE.md` store.
 *
 * Stored strictly under `<UserScienceRoot>/topics/<topic-slug>/math/<scope-id>/`.
 * Implements `@werden-science/dsh-contracts` `ResearchBoard` and `CompactStateSheet`.
 */

import { randomUUID } from 'node:crypto'
import { lstatSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { MathWorkingDocAdapter } from './working-doc-adapter.ts'
import { HarnessError } from '@deepseek-ai/dsh-error'
import {
  DEFAULT_MAX_STATE_SHEET_LINES,
  DEFAULT_RESEARCH_BOARD_MAX_BYTES,
  extractInternalRefs,
  scanSecretsLinear,
  validateCompactStateSheet,
  type BoardCapacityPolicy,
  type CompactStateSheet,
  type DirectionRegistrationResult,
  type EvidenceClass,
  type RefereeVerdictInput,
  type RefereeVerdictResult,
  type ResearchBoard,
  type ResearchBoardDocument,
  type ResearchBoardEntry,
  type ResearchBoardEntryKind,
  type ResearchDirectionRecord,
  type StateSheetSnapshot,
} from '@werden-science/dsh-contracts'
import type { WerdenWorkspaceService } from '@werden-science/dsh-workspace'

export const DEFAULT_MAX_BOARD_BYTES = DEFAULT_RESEARCH_BOARD_MAX_BYTES
export const MAX_STATE_LINES = DEFAULT_MAX_STATE_SHEET_LINES

export class MathHarnessError extends HarnessError {
  constructor(code: string, message: string, cause?: unknown) {
    super(message, code, { cause })
  }
}

export function safeScopeSegment(id: string): string {
  const cleaned = id.trim()
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(cleaned) || cleaned.includes('..')) {
    throw new MathHarnessError('INVALID_SCOPE_ID', `无效的数学研究域标识：${id}`)
  }
  return cleaned
}

function assertNotSymlink(path: string): void {
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (stat?.isSymbolicLink()) {
    throw new MathHarnessError('SYMLINK_FORBIDDEN', `数学工作区禁止符号链接：${path}`)
  }
}

export function assertNoSecrets(text: string, label: string): void {
  const scan = scanSecretsLinear(text)
  if (!scan.clean) {
    const summary = scan.findings.map(f => `${f.rule}@L${f.line}`).join(', ')
    throw new MathHarnessError(
      'SECRET_DETECTED',
      `${label} 疑似包含敏感凭据（${summary}），已拦截写入以防泄漏`,
    )
  }
}

function tokenize(text: string): Set<string> {
  const normalized = text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
  if (!normalized) return new Set()
  const tokens = new Set<string>()
  for (const part of normalized.split(/\s+/)) {
    if (!part) continue
    // Split CJK runs into bigrams so Chinese directions deduplicate reliably alongside Latin terms.
    if (/[\p{Script=Han}]/u.test(part) && part.length >= 2) {
      for (let i = 0; i + 1 < part.length; i += 1) {
        tokens.add(part.slice(i, i + 2))
      }
    } else if (part.length >= 2) {
      tokens.add(part)
    }
  }
  return tokens
}

export function textSimilarity(a: string, b: string): number {
  const ta = tokenize(a)
  const tb = tokenize(b)
  if (ta.size === 0 || tb.size === 0) return 0
  let intersect = 0
  for (const token of ta) {
    if (tb.has(token)) intersect += 1
  }
  const union = ta.size + tb.size - intersect
  return union === 0 ? 0 : intersect / union
}

export function writeAtomicPlain(path: string, content: string): void {
  assertNotSymlink(path)
  const tmp = `${path}.${randomUUID()}.tmp`
  try {
    writeFileSync(tmp, content, { encoding: 'utf8', flag: 'wx' })
    renameSync(tmp, path)
  } finally {
    rmSync(tmp, { force: true })
  }
}

export class MathBoardStore implements ResearchBoard, CompactStateSheet {
  readonly capacity: BoardCapacityPolicy
  readonly maxLines = MAX_STATE_LINES
  readonly docs: MathWorkingDocAdapter
  private readonly queues = new Map<string, Promise<unknown>>()

  constructor(
    private readonly ws: WerdenWorkspaceService,
    maxBoardBytes = DEFAULT_MAX_BOARD_BYTES,
  ) {
    this.capacity = Object.freeze({ maxBytes: maxBoardBytes, rejectOnOverflow: true as const })
    this.docs = new MathWorkingDocAdapter(ws)
  }

  /** Serialize concurrent mutations per `(topicId, scopeId)` so parallel explorer/referee sessions never clobber disk state. */
  serialized<T>(topicId: string, scopeId: string, fn: () => T | Promise<T>): Promise<T> {
    const key = `${topicId}:${scopeId}`
    const prev = this.queues.get(key) ?? Promise.resolve()
    const next = prev.then(fn, fn)
    this.queues.set(key, next)
    const release = () => {
      if (this.queues.get(key) === next) this.queues.delete(key)
    }
    next.then(release, release)
    return next
  }

  /** Stable compatibility path in working/ used by older tools; document metadata/body stay canonical. */
  scopeDir(topicId: string, scopeId: string): string {
    const topic = this.ws.snapshot(topicId).topics[0]
    if (!topic) throw new MathHarnessError('UNKNOWN_TOPIC', `未找到数学课题：${topicId}`)
    return join(this.ws.pathFor('workingRoot'), topic.id, `math-${safeScopeSegment(scopeId)}`)
  }

  readBoard(topicId: string, scopeId: string): ResearchBoardDocument {
    const raw = this.docs.read(topicId, scopeId, 'derivation')
    if (!raw) return { topicId, scopeId, directions: [], entries: [] }
    try { return JSON.parse(raw) as ResearchBoardDocument }
    catch (cause) { throw new MathHarnessError('BOARD_READ_FAILED', '无法读取数学发现白板', cause) }
  }

  private saveBoard(doc: ResearchBoardDocument): ResearchBoardDocument {
    const encoded = JSON.stringify(doc, null, 2)
    if (Buffer.byteLength(encoded, 'utf8') > this.capacity.maxBytes) {
      throw new MathHarnessError(
        'BOARD_SIZE_LIMIT',
        `发现白板已超过上限（${this.capacity.maxBytes} 字节），不静默丢弃条目，请先将结论浓缩至 STATE.md`,
      )
    }
    this.docs.write(doc.topicId, doc.scopeId, 'derivation', encoded, 'board.json')
    return doc
  }

  private nextRefKey(doc: ResearchBoardDocument): string {
    let maxNum = 0
    for (const entry of doc.entries) {
      const match = /^M-(\d+)$/.exec(entry.refKey ?? '')
      if (match) maxNum = Math.max(maxNum, Number(match[1]))
    }
    return `M-${maxNum + 1}`
  }

  readState(topicId: string, scopeId: string): string {
    return this.docs.read(topicId, scopeId, 'state') ?? ''
  }

  writeState(topicId: string, scopeId: string, markdown: string): StateSheetSnapshot {
    const check = validateCompactStateSheet(markdown, this.maxLines)
    if (!check.ok) throw new MathHarnessError(check.code, check.message)
    assertNoSecrets(check.normalized, 'STATE.md')
    this.docs.write(topicId, scopeId, 'state', `${check.normalized}\n`, 'STATE.md')
    // Keep the public domain contract stable without exposing a physical disk location.
    return { path: `werden:doc/${this.docs.find(topicId, scopeId, 'state')!.docId}`, lineCount: check.lineCount, maxLines: this.maxLines }
  }

  registerDirection(input: {
    topicId: string
    scopeId: string
    title: string
    approach: string
    ownerSessionId?: string
    similarityThreshold?: number
  }): DirectionRegistrationResult {
    const title = input.title.trim()
    const approach = input.approach.trim()
    if (!title || !approach) {
      throw new MathHarnessError('INVALID_DIRECTION', '方向标题与思路描述均不能为空')
    }
    assertNoSecrets(`${title}\n${approach}`, '研究方向')
    const threshold = input.similarityThreshold ?? 0.65
    const board = this.readBoard(input.topicId, input.scopeId)
    if (board.sealed) {
      throw new MathHarnessError('BOARD_SEALED', '该数学节点已有审稿终结方向，白板已封板，不再受理新方向')
    }
    const candidateText = `${title} ${approach}`

    for (const existing of board.directions) {
      const score = textSimilarity(candidateText, `${existing.title} ${existing.approach}`)
      if (score >= threshold) {
        return {
          registered: false,
          duplicateOf: {
            id: existing.id,
            title: existing.title,
            status: existing.status,
            similarity: Math.round(score * 1000) / 1000,
          },
        }
      }
    }

    const now = new Date().toISOString()
    const direction: ResearchDirectionRecord = {
      id: randomUUID(),
      title,
      approach,
      status: 'active',
      rejections: 0,
      createdAt: now,
      updatedAt: now,
      ...(input.ownerSessionId ? { ownerSessionId: input.ownerSessionId } : {}),
    }
    board.directions.push(direction)
    this.saveBoard(board)
    return { registered: true, direction }
  }

  postEntry(input: {
    topicId: string
    scopeId: string
    kind: ResearchBoardEntryKind
    title: string
    body: string
    authorSessionId: string
    directionId?: string
    evidenceClass?: EvidenceClass
  }): ResearchBoardEntry {
    const title = input.title.trim()
    const body = input.body.trim()
    if (!title || !body) {
      throw new MathHarnessError('INVALID_BOARD_ENTRY', '白板条目标题与正文不能为空')
    }
    assertNoSecrets(`${title}\n${body}`, '白板发现条目')
    const board = this.readBoard(input.topicId, input.scopeId)
    const refKey = this.nextRefKey(board)
    const citedRefs = extractInternalRefs(body).filter(ref => ref !== refKey)
    const entry: ResearchBoardEntry = {
      id: randomUUID(),
      refKey,
      kind: input.kind,
      ...(input.directionId ? { directionId: input.directionId } : {}),
      title,
      body,
      authorSessionId: input.authorSessionId,
      createdAt: new Date().toISOString(),
      ...(citedRefs.length > 0 ? { citedRefs } : {}),
      evidenceClass: input.evidenceClass ?? 'informal_unaudited',
    }
    board.entries.push(entry)
    this.saveBoard(board)
    return entry
  }

  /**
   * Apply the 2-strike Rethlas + Ultramath referee rubric:
   * - `complete` => marks direction `accepted`; when `finish: true`, seals board and returns active sibling sessions to halt.
   * - `minor_gap` | `fatal_gap` | `unverified_claim` => 1st rejection => `needs_revision` (1 in-place repair allowed),
   *   2nd rejection => `abandoned` + automatic `dead_end` board entry.
   */
  recordRefereeVerdict(
    input: RefereeVerdictInput & { topicId: string; scopeId: string },
  ): RefereeVerdictResult {
    const critique = input.critique.trim()
    if (!critique) {
      throw new MathHarnessError('INVALID_CRITIQUE', '审稿意见 critique 不能为空')
    }
    assertNoSecrets(
      [critique, ...(input.gaps ?? []).map(g => `${g.location}: ${g.detail}`)].join('\n'),
      '审稿意见',
    )
    const board = this.readBoard(input.topicId, input.scopeId)
    const idx = board.directions.findIndex(d => d.id === input.directionId)
    if (idx === -1) {
      throw new MathHarnessError('DIRECTION_NOT_FOUND', `未找到研究方向：${input.directionId}`)
    }
    const current = board.directions[idx]!
    if (current.status === 'abandoned' || current.status === 'accepted') {
      throw new MathHarnessError('DIRECTION_CLOSED', `方向「${current.title}」已结束（${current.status}），不可重复裁决`)
    }

    const now = new Date().toISOString()
    let nextStatus: ResearchDirectionRecord['status']
    let rejections = current.rejections
    let deadEndRecorded = false
    let finished = false
    const siblingSessionIdsToStop: string[] = []

    if (input.verdict === 'complete') {
      nextStatus = 'accepted'
      if (input.finish === true) {
        finished = true
        for (const other of board.directions) {
          if (other.id === current.id) continue
          if (other.status === 'active' || other.status === 'needs_revision') {
            if (
              other.ownerSessionId &&
              other.ownerSessionId !== current.ownerSessionId &&
              !siblingSessionIdsToStop.includes(other.ownerSessionId)
            ) {
              siblingSessionIdsToStop.push(other.ownerSessionId)
            }
          }
        }
      }
    } else {
      rejections += 1
      nextStatus = rejections >= 2 ? 'abandoned' : 'needs_revision'
      if (nextStatus === 'abandoned') deadEndRecorded = true
    }

    const updated: ResearchDirectionRecord = {
      ...current,
      status: nextStatus,
      rejections,
      updatedAt: now,
      lastNote: critique,
    }
    board.directions[idx] = updated

    const gapSummary = input.gaps?.length
      ? `\n漏洞定位：\n${input.gaps.map(g => `- [${g.severity}] ${g.location}: ${g.detail}`).join('\n')}`
      : ''
    const refKey = this.nextRefKey(board)
    const body = `${critique}${gapSummary}`
    const citedRefs = extractInternalRefs(body).filter(ref => ref !== refKey)

    board.entries.push({
      id: randomUUID(),
      refKey,
      kind: deadEndRecorded ? 'dead_end' : 'referee',
      directionId: updated.id,
      title: deadEndRecorded
        ? `死胡同淘汰：${updated.title}`
        : finished
          ? `审稿终结通过：${updated.title}`
          : `审稿裁决（${input.verdict}）：${updated.title}`,
      body,
      authorSessionId: input.authorSessionId,
      createdAt: now,
      ...(citedRefs.length > 0 ? { citedRefs } : {}),
      evidenceClass: 'informal_unaudited',
    })

    const nextDoc: ResearchBoardDocument = finished
      ? { ...board, sealed: true, winningDirectionId: updated.id }
      : board
    this.saveBoard(nextDoc)
    return { direction: updated, deadEndRecorded, finished, siblingSessionIdsToStop }
  }
}
