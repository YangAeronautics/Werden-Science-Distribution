import { homedir } from 'node:os'
import { lstat } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { SourceRecord } from '@werden-science/dsh-contracts'
import { check, fault, hash } from './common.ts'
import { checked, discover, failure, fingerprint, load, loadHead, type Candidate, type FileContent } from './history/files.ts'
import { parseLines, parseTailMeta } from './history/lines.ts'
import { authorizeDocument, parseDocument } from './history/documents.ts'
import { routes, unsupported } from './history/registry.ts'
import { sessions } from './history/sqlite.ts'
import { directory, empty, label, type Message, type Transcript } from './history/text.ts'

export { historySources } from './history/registry.ts'

interface HistoryList { items: SourceRecord[]; state: string; reason?: string }
interface Body { messages: Message[]; reason?: string }
interface Budget { remaining: number }

/** The host keeps a commitment to a logical session, never an input path, even in its private locator. */
function identity(source: string, home: string, key: string) {
  const locator = hash('history-v1', resolve(home), source, key)
  return { locator, id: hash('source-session', locator) }
}

function merge(target: Message[], next: Message[]) {
  if (!next.length) return
  // A rotated rollout may repeat either the whole prefix or a trailing run of the prior segment.
  if (!target.length) { target.push(...next); return }
  const match = (a: Message | undefined, b: Message | undefined) => a?.role === b?.role && a?.text === b?.text
  if (next.length <= target.length && next.every((v, i) => match(v, target[i]))) return
  const prefix = [0]
  let n = 0
  for (let i = 1; i < next.length; i++) {
    while (n && !match(next[i], next[n])) n = prefix[n - 1]!
    if (match(next[i], next[n])) n++
    prefix.push(n)
  }
  n = 0
  for (const v of target.slice(-next.length)) {
    while (n && !match(v, next[n])) n = prefix[n - 1]!
    if (match(v, next[n])) n++
  }
  target.push(...next.slice(n))
}

const experimental = (source: string) => !['codex', 'claude', 'pi'].includes(source)

function recordFor(source: string, home: string, key: string, revision: string, data: Transcript): SourceRecord {
  const { locator, id } = identity(source, home, key)
  const readable = data.messages.length > 0
  const reason = data.reason || (!readable ? 'NO_TEXT' : experimental(source) ? 'EXPERIMENTAL_FORMAT' : '')
  const folder = directory(data.directory)
  return { locator, ref: {
    id, source, kind: 'session', revision, readable,
    title: label(data.title || data.messages.find(m => m.role === 'user')?.text || '') || '未命名会话',
    ...(folder && { directory: folder }), ...(data.updatedAt && { updatedAt: data.updatedAt }), ...(reason && { reason }),
  } }
}

async function group(source: string, home: string, files: Candidate[], signal: AbortSignal, budget: Budget, mode: 'full' | 'head' = 'full') {
  const data = empty()
  const versions: string[] = []
  files.sort((a, b) => a.position - b.position || a.file.localeCompare(b.file))
  let consumed = 0
  for (const { file, key } of files) {
    signal.throwIfAborted()
    const needsManifest = source === 'cline' || source === 'roo-code'
    const manifest = needsManifest ? await authorizeDocument(file, signal) : undefined
    if (needsManifest && !manifest) return undefined
    const stat = await checked(file)
    if (stat.size > 24 * 1024 * 1024) {
      data.reason = 'SOURCE_SIZE_LIMIT'
      data.updatedAt = Math.trunc(stat.mtimeMs)
      versions.push(hash(file, fingerprint(stat)))
      data.messages.length = 0
      break
    }
    // A listing reads a bounded prefix (zstd frames still need the whole file); the text budget
    // is only charged for what was actually read.
    const prefix = mode === 'head' && !file.endsWith('.zst')
    let head = prefix ? await loadHead(file, signal) : undefined
    let entry: FileContent = head ?? await load(file, signal)
    let cost = Math.max(entry.text.length, prefix ? 1 : stat.size)
    if (cost > budget.remaining || consumed + cost > 64 * 1024 * 1024) throw fault('SOURCE_SIZE_LIMIT')
    const decode = async (input: FileContent) => file.endsWith('.json')
      ? parseDocument(source, input, signal, manifest)
      : { revision: input.revision, data: await parseLines(source, input.text, signal, key) }
    let parsed = await decode(entry)
    // A first turn can sit beyond 128 KiB (huge system prompts or session_meta headers); escalate
    // once whenever the initial prefix yielded no readable messages yet.
    if (head?.clipped && !parsed.data.messages.length) {
      head = await loadHead(file, signal, 2 * 1024 * 1024)
      entry = head
      cost = Math.max(entry.text.length, 1)
      if (cost > budget.remaining || consumed + cost > 64 * 1024 * 1024) throw fault('SOURCE_SIZE_LIMIT')
      parsed = await decode(entry)
    }
    const tail = head?.clipped && !file.endsWith('.json')
      ? await parseTailMeta(source, head.tailText, signal)
      : undefined
    budget.remaining -= cost
    consumed += cost
    const result = parsed.data
    if (result.reason === 'PRIVATE_RECORD' || tail?.privateRecord) return undefined
    versions.push(parsed.revision)
    if (tail?.customTitle) data.title = tail.customTitle
    else data.title ||= tail?.title || result.title
    data.directory ||= result.directory || tail?.directory || ''
    // A clipped head only sees early creation timestamps; combine tail events and file mtime so
    // recently-active long sessions sort to their real last activity time.
    const latest = head?.clipped
      ? Math.max(result.updatedAt, tail?.updatedAt ?? 0, entry.updatedAt)
      : (result.updatedAt || entry.updatedAt)
    data.updatedAt = Math.max(data.updatedAt, latest)
    data.reason ||= result.reason
    if (source === 'codex') merge(data.messages, result.messages)
    else if (!data.messages.length) data.messages = result.messages
    if (data.messages.length > 10_000) {
      data.messages.length = 10_000
      data.reason = 'SESSION_SIZE_LIMIT'
    }
  }
  const revision = hash('history-format-1', ...versions)
  return { record: recordFor(source, home, files[0]!.key, revision, data), messages: data.messages }
}

function groups(files: Candidate[]) {
  const all = new Map<string, Candidate[]>()
  const names = new Set(files.map(f => f.file))
  for (const file of files.sort((a, b) => b.file.localeCompare(a.file))) {
    if (file.file.endsWith('.zst') && names.has(file.file.slice(0, -4))) continue
    const current = all.get(file.key)
    if (current) current.push(file)
    else all.set(file.key, [file])
  }
  return all
}

/** Newest session first, so a truncated listing keeps recent work rather than old archives. */
async function recent(all: Map<string, Candidate[]>) {
  const rows = await Promise.all([...all.values()].map(async files => {
    let at = 0
    for (const { file } of files) {
      try {
        at = Math.max(at, (await lstat(file)).mtimeMs || 0)
      } catch (_vanishedSegment) {
        // Vanished segments are reported by the group reader; ordering treats them as oldest.
      }
    }
    return { files, at }
  }))
  return rows.sort((a, b) => b.at - a.at).map(row => row.files)
}

/** Budget exhaustion outranks a skipped link: it explains what the operator actually lost. */
function worst(current: string, next: string | undefined) {
  if (!next) return current
  if (!current) return next
  if (next === 'SOURCE_SIZE_LIMIT' && current !== 'SOURCE_SIZE_LIMIT') return next
  return current
}

export async function listHistory(source: string, signal: AbortSignal, home = homedir(), options: { listingBudget?: number } = {}): Promise<HistoryList> {
  signal.throwIfAborted()
  const route = routes.get(source)
  const items: SourceRecord[] = []
  if (!route) return { items, state: 'unsupported', reason: unsupported(source) }
  try {
    const scan = await discover(home, route, signal)
    // A listing that cannot read everything must keep the newest sessions, so order by recent
    // activity before spending the (prefix) budget.
    const ordered = await recent(groups(scan.files))
    let issue = scan.issue
    const budget = { remaining: options.listingBudget ?? 512 * 1024 * 1024 }
    for (const files of ordered) {
      try {
        if (route.database) {
          const result = await sessions(files[0]!.file, source, signal)
          issue = worst(issue, result.issue)
          for (const { key, revision, data } of result.items) items.push(recordFor(source, home, key, revision, data))
          continue
        }
        const entry = await group(source, home, files, signal, budget, 'head')
        if (entry) {
          items.push(entry.record)
          const reason = entry.record.ref.reason
          if (reason && !['NO_TEXT', 'EXPERIMENTAL_FORMAT'].includes(reason)) issue = worst(issue, reason)
        }
      } catch (error) {
        check(error, signal)
        issue = worst(issue, failure(error))
        if (failure(error) === 'SOURCE_SIZE_LIMIT') break
      }
    }
    signal.throwIfAborted()
    items.sort((a, b) => (b.ref.updatedAt || 0) - (a.ref.updatedAt || 0) || a.ref.id.localeCompare(b.ref.id))
    if (issue) return { items, state: !items.length && issue === 'UNSUPPORTED_STORAGE' ? 'unsupported' : 'degraded', reason: issue }
    if (!scan.found) return { items, state: 'not-installed', reason: 'SOURCE_NOT_FOUND' }
    return { items, state: items.length ? 'has-sessions' : 'configured-empty', ...(experimental(source) && { reason: 'EXPERIMENTAL_FORMAT' }) }
  } catch (error) {
    check(error, signal)
    return { items, state: 'degraded', reason: failure(error) }
  }
}

export async function readHistory(record: SourceRecord, signal: AbortSignal, home = homedir()): Promise<Body> {
  signal.throwIfAborted()
  const { ref, locator } = record
  const route = routes.get(ref.source)
  if (!route || ref.kind !== 'session' || typeof locator !== 'string' || ref.id !== hash('source-session', locator)) throw fault('SOURCE_CHANGED')
  try {
    // Rediscovery catches additions/removals, including archive moves and newly rotated segments.
    const scan = await discover(home, route, signal)
    for (const [key, files] of groups(scan.files)) {
      if (route.database) {
        const result = await sessions(files[0]!.file, ref.source, signal, candidate => identity(ref.source, home, candidate).locator === locator)
        const match = result.items[0]
        if (!match) continue
        if (match.revision !== ref.revision) throw fault('SOURCE_CHANGED')
        const reason = match.data.reason || (match.data.messages.length ? 'EXPERIMENTAL_FORMAT' : 'NO_TEXT')
        return { messages: match.data.messages, ...(reason && { reason }) }
      }
      if (identity(ref.source, home, key).locator !== locator) continue
      const entry = await group(ref.source, home, files, signal, { remaining: 64 * 1024 * 1024 })
      signal.throwIfAborted()
      if (!entry || entry.record.ref.revision !== ref.revision) throw fault('SOURCE_CHANGED')
      const reason = entry.record.ref.reason
      return { messages: entry.messages, ...(reason && { reason }) }
    }
  } catch (error) {
    check(error, signal)
    throw fault('SOURCE_CHANGED', error)
  }
  throw fault('SOURCE_CHANGED')
}
