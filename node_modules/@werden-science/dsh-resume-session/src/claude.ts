import { open, readdir, readFile, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { contained, SESSION_ID } from './boundary.ts'
import { ResumeError } from './errors.ts'
import { blockText, jsonLines, tailTurns, type DialogueTurn, type SessionSummary } from './transcript.ts'
import { redact } from './redact.ts'

export interface ReadLimits {
  readonly maxReadBytes: number
  readonly maxTranscriptChars: number
}

interface Hit { readonly id: string, readonly file: string, readonly updatedAtMs: number }

async function projects(root: string): Promise<Hit[]> {
  const base = join(root, 'projects')
  let projectDirs
  try {
    projectDirs = await readdir(base, { withFileTypes: true })
  } catch (error) {
    if (isMissing(error)) return []
    throw error
  }
  const hits: Hit[] = []
  for (const project of projectDirs) {
    if (!project.isDirectory() || project.isSymbolicLink()) continue
    const children = await readdir(join(base, project.name), { withFileTypes: true })
    for (const child of children) {
      if (!child.isFile() || child.isSymbolicLink() || !child.name.endsWith('.jsonl')) continue
      const id = basename(child.name, '.jsonl')
      if (!SESSION_ID.test(id)) continue
      const file = join(base, project.name, child.name)
      const info = await stat(file)
      hits.push({ id, file, updatedAtMs: info.mtimeMs })
    }
  }
  return hits.sort((left, right) => right.updatedAtMs - left.updatedAtMs)
}

export async function listClaude(root: string, limit: number, signal: AbortSignal): Promise<{ sessions: SessionSummary[], degraded: boolean, reason: string }> {
  signal.throwIfAborted()
  let hits: Hit[]
  try {
    hits = await projects(root)
  } catch (error) {
    if (isMissing(error)) return { sessions: [], degraded: true, reason: 'SOURCE_ABSENT' }
    throw error
  }
  if (hits.length === 0) {
    try {
      await stat(root)
    } catch (error) {
      if (isMissing(error)) return { sessions: [], degraded: true, reason: 'SOURCE_ABSENT' }
      throw error
    }
  }
  const sessions: SessionSummary[] = []
  let degraded = false
  let reason = ''
  for (const hit of hits.slice(0, limit)) {
    signal.throwIfAborted()
    let file: string
    try {
      file = await contained(root, hit.file)
    } catch (error) {
      if (error instanceof ResumeError && error.code === 'PATH_OUTSIDE_ROOT') {
        degraded = true
        reason = 'PATH_OUTSIDE_ROOT'
        continue
      }
      throw error
    }
    const head = await readHead(file, signal)
    const first = jsonLines(head).rows
    const cwd = stringField(first, 'cwd')
    const summary = first.map(claudeText).find(piece => piece !== '')
    sessions.push({
      id: hit.id,
      title: (summary ?? hit.id).slice(0, 120),
      updatedAt: new Date(hit.updatedAtMs).toISOString(),
      cwd,
    })
  }
  return { sessions, degraded, reason }
}

export async function loadClaudeDialogue(root: string, sessionId: string, limits: ReadLimits, signal: AbortSignal): Promise<{ turns: DialogueTurn[], truncated: boolean }> {
  signal.throwIfAborted()
  const matches = (await projects(root)).filter(hit => hit.id === sessionId)
  const hit = matches[0]
  if (!hit) throw new ResumeError('没有找到这个 Claude Code 会话', 'SESSION_NOT_FOUND')
  const file = await contained(root, hit.file)
  const info = await stat(file)
  if (info.size > limits.maxReadBytes) throw new ResumeError('会话文件超过读取上限', 'TRANSCRIPT_TOO_LARGE')
  const raw = await readFile(file, { signal })
  const turns: DialogueTurn[] = []
  for (const row of jsonLines(raw.toString('utf8')).rows) {
    const role = roleOf(row)
    if (role !== 'user' && role !== 'assistant') continue
    const hidden = redact(claudeText(row))
    if (hidden.text.trim() === '') continue
    turns.push({ role, text: hidden.text })
  }
  if (turns.length === 0) throw new ResumeError('会话里没有可读的文本', 'TRANSCRIPT_UNREADABLE')
  return tailTurns(turns, limits.maxTranscriptChars)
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

function claudeText(row: unknown): string {
  if (!row || typeof row !== 'object') return ''
  const record = row as Record<string, unknown>
  if (record.type === 'summary' && typeof record.summary === 'string') return record.summary
  if (record.type !== 'user' && record.type !== 'assistant') return ''
  const message = record.message
  if (!message || typeof message !== 'object') return ''
  return blockText((message as Record<string, unknown>).content)
}

function roleOf(row: unknown): 'user' | 'assistant' | 'summary' | 'note' {
  if (!row || typeof row !== 'object') return 'note'
  const type = (row as Record<string, unknown>).type
  if (type === 'user' || type === 'assistant' || type === 'summary') return type
  return 'note'
}

function stringField(rows: readonly unknown[], key: string): string {
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue
    const value = (row as Record<string, unknown>)[key]
    if (typeof value === 'string') return value
  }
  return ''
}

function isMissing(error: unknown): boolean {
  const code = error && typeof error === 'object' && 'code' in error ? (error as { code?: string }).code : ''
  return code === 'ENOENT' || code === 'ENOTDIR'
}
