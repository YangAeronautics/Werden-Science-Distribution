import { existsSync } from 'node:fs'
import { open, readdir, readFile, stat } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { isAbsolute, join } from 'node:path'
import { zstdDecompressSync } from 'node:zlib'
import { contained, SESSION_ID } from './boundary.ts'
import { ResumeError } from './errors.ts'
import { redact } from './redact.ts'
import { blockText, jsonLines, tailTurns, type DialogueTurn, type SessionSummary } from './transcript.ts'
import type { ReadLimits } from './claude.ts'

interface Hit { id: string, file: string, updatedAtMs: number, title: string, cwd: string }

const INDEX_COLUMNS = ['id', 'rollout_path', 'cwd', 'title', 'updated_at', 'updated_at_ms', 'archived'] as const

export async function listCodex(root: string, limit: number, signal: AbortSignal): Promise<{ sessions: SessionSummary[], degraded: boolean, reason: string }> {
  signal.throwIfAborted()
  try {
    await stat(root)
  } catch (error) {
    if (isMissing(error)) return { sessions: [], degraded: true, reason: 'SOURCE_ABSENT' }
    throw error
  }
  const indexed = readIndex(root)
  if (indexed.kind === 'rows') {
    const sessions: SessionSummary[] = []
    let degraded = false
    for (const row of indexed.rows) {
      if (sessions.length >= limit) break
      signal.throwIfAborted()
      try {
        await contained(root, row.file)
      } catch (error) {
        if (error instanceof ResumeError && error.code === 'PATH_OUTSIDE_ROOT') {
          degraded = true
          continue
        }
        throw error
      }
      sessions.push({ id: row.id, title: row.title.slice(0, 120), updatedAt: new Date(row.updatedAtMs).toISOString(), cwd: row.cwd })
    }
    return { sessions, degraded, reason: degraded ? 'PATH_OUTSIDE_ROOT' : '' }
  }
  const walked = await walkRollouts(root)
  const sessions = await describeFiles(root, walked.slice(0, limit), signal)
  return { sessions, degraded: indexed.kind === 'error', reason: indexed.kind === 'error' ? indexed.reason : '' }
}

export async function loadCodexDialogue(root: string, sessionId: string, limits: ReadLimits, signal: AbortSignal): Promise<{ turns: DialogueTurn[], truncated: boolean }> {
  signal.throwIfAborted()
  const indexed = readIndex(root)
  const fromIndex = indexed.kind === 'rows' ? indexed.rows.find(row => row.id === sessionId) : undefined
  const file = fromIndex
    ? await contained(root, fromIndex.file)
    : await newestFile(root, sessionId)
  const raw = await loadText(file, limits, signal)
  const turns: DialogueTurn[] = []
  for (const row of jsonLines(raw).rows) {
    const piece = codexMessage(row)
    const role = piece?.role === 'user' || piece?.role === 'assistant' ? piece.role : undefined
    if (!piece || !role) continue
    const hidden = redact(piece.text)
    if (hidden.text.trim() === '') continue
    turns.push({ role, text: hidden.text })
  }
  if (turns.length === 0) throw new ResumeError('会话里没有可读的文本', 'TRANSCRIPT_UNREADABLE')
  return tailTurns(turns, limits.maxTranscriptChars)
}

async function newestFile(root: string, sessionId: string): Promise<string> {
  const matches = (await walkRollouts(root)).filter(hit => hit.id === sessionId)
  const plain = matches.find(hit => hit.file.endsWith('.jsonl')) ?? matches[0]
  if (!plain) throw new ResumeError('没有找到这个 Codex 会话', 'SESSION_NOT_FOUND')
  return contained(root, plain.file)
}

async function describeFiles(root: string, hits: readonly Hit[], signal: AbortSignal): Promise<SessionSummary[]> {
  const sessions: SessionSummary[] = []
  for (const hit of hits) {
    signal.throwIfAborted()
    let file: string
    try {
      file = await contained(root, hit.file)
    } catch (error) {
      if (error instanceof ResumeError && error.code === 'PATH_OUTSIDE_ROOT') continue
      throw error
    }
    let title = hit.id
    let cwd = ''
    if (file.endsWith('.jsonl')) {
      const head = await readHead(file, signal)
      const preview = previewCodex(jsonLines(head).rows)
      title = preview.title || hit.id
      cwd = preview.cwd
    }
    sessions.push({ id: hit.id, title: title.slice(0, 120), updatedAt: new Date(hit.updatedAtMs).toISOString(), cwd })
  }
  return sessions
}

async function walkRollouts(root: string): Promise<Hit[]> {
  const hits: Hit[] = []
  await walk(join(root, 'sessions'), hits, 0)
  await walk(join(root, 'archived_sessions'), hits, 0)
  return hits.sort((left, right) => right.updatedAtMs - left.updatedAtMs)
}

async function walk(dir: string, hits: Hit[], depth: number): Promise<void> {
  if (depth > 6) return
  let children
  try {
    children = await readdir(dir, { withFileTypes: true })
  } catch (error) {
    if (isMissing(error)) return
    throw error
  }
  for (const child of children) {
    if (child.isSymbolicLink()) continue
    const path = join(dir, child.name)
    if (child.isDirectory()) {
      await walk(path, hits, depth + 1)
      continue
    }
    if (!child.isFile() || !child.name.startsWith('rollout-')) continue
    if (!child.name.endsWith('.jsonl') && !child.name.endsWith('.jsonl.zst')) continue
    const id = threadId(child.name)
    if (!id || !SESSION_ID.test(id)) continue
    const info = await stat(path)
    hits.push({ id, file: path, updatedAtMs: info.mtimeMs, title: id, cwd: '' })
  }
}

function threadId(name: string): string | undefined {
  return /^rollout-.+-([0-9a-fA-F-]{36})(?:_[0-9a-fA-F-]+)?\.jsonl(?:\.zst)?$/.exec(name)?.[1]
}

function readIndex(root: string): { kind: 'missing' } | { kind: 'error', reason: string } | { kind: 'rows', rows: Hit[] } {
  const dbPath = join(root, 'state_5.sqlite')
  if (!existsSync(dbPath)) return { kind: 'missing' }
  let db: DatabaseSync
  try {
    db = new DatabaseSync(dbPath, { readOnly: true })
  } catch (error) {
    if (error instanceof ResumeError) throw error
    return { kind: 'error', reason: 'CODEX_INDEX_UNAVAILABLE' }
  }
  try {
    const tables = records(db, "SELECT name FROM sqlite_master WHERE type = 'table'")
    if (!tables.some(row => row.name === 'threads')) return { kind: 'error', reason: 'CODEX_INDEX_SCHEMA' }
    const present = new Set(records(db, 'PRAGMA table_info(threads)').map(row => String(row.name)))
    const columns = INDEX_COLUMNS.filter(column => present.has(column))
    if (!columns.includes('id') || !columns.includes('rollout_path')) return { kind: 'error', reason: 'CODEX_INDEX_SCHEMA' }
    const rows: Hit[] = []
    for (const row of records(db, `SELECT ${columns.join(', ')} FROM threads`)) {
      if (row.archived === 1 || row.archived === true) continue
      const id = typeof row.id === 'string' ? row.id : ''
      const rollout = typeof row.rollout_path === 'string' ? row.rollout_path : ''
      if (!SESSION_ID.test(id) || rollout === '') continue
      rows.push({
        id,
        file: isAbsolute(rollout) ? rollout : join(root, rollout),
        updatedAtMs: stamp(row),
        title: typeof row.title === 'string' && row.title.trim() !== '' ? row.title : id,
        cwd: typeof row.cwd === 'string' ? row.cwd : '',
      })
    }
    rows.sort((left, right) => right.updatedAtMs - left.updatedAtMs)
    return { kind: 'rows', rows }
  } catch (error) {
    if (error instanceof ResumeError) throw error
    return { kind: 'error', reason: 'CODEX_INDEX_UNAVAILABLE' }
  } finally {
    db.close()
  }
}

function records(db: DatabaseSync, sql: string): Array<Record<string, unknown>> {
  return db.prepare(sql).all().flatMap(row => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) return []
    return [row as Record<string, unknown>]
  })
}

function stamp(row: Record<string, unknown>): number {
  if (typeof row.updated_at_ms === 'number' && Number.isFinite(row.updated_at_ms)) return row.updated_at_ms
  if (typeof row.updated_at === 'number' && Number.isFinite(row.updated_at)) {
    return Math.abs(row.updated_at) < 1e11 ? row.updated_at * 1000 : row.updated_at
  }
  if (typeof row.updated_at === 'string') {
    const parsed = Date.parse(row.updated_at)
    if (!Number.isNaN(parsed)) return parsed
  }
  return 0
}

async function loadText(file: string, limits: ReadLimits, signal: AbortSignal): Promise<string> {
  const info = await stat(file)
  if (info.size > limits.maxReadBytes) throw new ResumeError('会话文件超过读取上限', 'TRANSCRIPT_TOO_LARGE')
  const bytes = await readFile(file, { signal })
  const plain = file.endsWith('.zst') ? decompress(bytes) : bytes
  if (plain.byteLength > limits.maxReadBytes * 2) throw new ResumeError('会话文件超过读取上限', 'TRANSCRIPT_TOO_LARGE')
  return plain.toString('utf8')
}

function decompress(bytes: Buffer): Buffer {
  if (typeof zstdDecompressSync !== 'function') throw new ResumeError('当前 Node 不能解压 zstd 会话', 'NODE_ZSTD_UNAVAILABLE')
  return Buffer.from(zstdDecompressSync(bytes))
}

function previewCodex(rows: readonly unknown[]): { title: string, cwd: string } {
  let cwd = ''
  let title = ''
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue
    const record = row as Record<string, unknown>
    const payload = record.payload
    if (record.type === 'session_meta' && payload && typeof payload === 'object') {
      const value = (payload as Record<string, unknown>).cwd
      if (typeof value === 'string') cwd = value
    }
    const message = codexMessage(row)
    if (!title && message?.role === 'user') title = message.text
  }
  return { title, cwd }
}

function codexMessage(row: unknown): { role: string, text: string } | undefined {
  if (!row || typeof row !== 'object') return undefined
  const record = row as Record<string, unknown>
  if (record.type !== 'response_item' || !record.payload || typeof record.payload !== 'object') return undefined
  const payload = record.payload as Record<string, unknown>
  if (payload.type !== 'message' || (payload.role !== 'user' && payload.role !== 'assistant')) return undefined
  const text = blockText(payload.content)
  if (text === '') return undefined
  return { role: payload.role, text }
}

async function readHead(file: string, signal: AbortSignal): Promise<string> {
  const handle = await open(file, 'r')
  try {
    const buffer = Buffer.alloc(65_536)
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
    signal.throwIfAborted()
    return buffer.subarray(0, bytesRead).toString('utf8')
  } finally {
    await handle.close()
  }
}

function isMissing(error: unknown): boolean {
  const code = error && typeof error === 'object' && 'code' in error ? (error as { code?: string }).code : ''
  return code === 'ENOENT' || code === 'ENOTDIR'
}
