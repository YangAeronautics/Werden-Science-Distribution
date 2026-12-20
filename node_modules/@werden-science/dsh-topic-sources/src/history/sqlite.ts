import { constants } from 'node:fs'
import { lstat, open } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { setImmediate } from 'node:timers/promises'
import { fault, hash } from '../common.ts'
import { checked, fingerprint, missing } from './files.ts'
import { empty, hidden, milliseconds, row, string, visible, type Row, type Transcript } from './text.ts'

/** Static snapshots only. Even SQLite's read-only WAL mode can need shared-memory sidecars. */
async function snapshot(file: string, signal: AbortSignal) {
  signal.throwIfAborted()
  const stat = await checked(file)
  if (stat.size > 64 * 1024 * 1024) throw fault('SOURCE_SIZE_LIMIT')
  for (const suffix of ['-journal', '-wal', '-shm']) {
    try {
      await lstat(file + suffix)
      throw fault('DB_ACTIVE')
    } catch (error) {
      if (!missing(error)) throw error
    }
  }
  const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0))
  try {
    if (fingerprint(await handle.stat()) !== fingerprint(stat)) throw fault('SOURCE_CHANGED')
    const header = Buffer.alloc(20)
    const { bytesRead } = await handle.read(header, 0, header.length, 0)
    if (bytesRead !== header.length || header.toString('ascii', 0, 16) !== 'SQLite format 3\0') throw fault('UNSUPPORTED_STORAGE')
    if (header[18] !== 1 || header[19] !== 1) throw fault('DB_WAL_UNSUPPORTED')
  } finally {
    await handle.close()
  }
  signal.throwIfAborted()
  return stat
}

type Session = { key: string; revision: string; data: Transcript }
type Schema = Set<string>
type Table = 'session' | 'session_v2' | 'message' | 'part' | 'session_message' | 'sessions' | 'messages'
interface Layout { roots: string; turns: string; kind: 'parts' | 'v2' | 'plain' | 'json' }
const maxSessions = 600
const maxTurns = 4_000
const maxField = 256 * 1024

/** A view with plausible column names must never become a way to read some other table. */
function schema(db: DatabaseSync, table: Table, required: string[]): Schema {
  const info = db.prepare('SELECT type, rootpage FROM sqlite_schema WHERE name = ?').get(table)
  if (info?.type !== 'table' || Number(info.rootpage) <= 0) throw fault('UNSUPPORTED_STORAGE')
  const columns = new Set<string>()
  for (const col of db.prepare(`PRAGMA table_xinfo("${table}")`).iterate()) {
    const name = string(col.name)
    const handledDelete = name === 'time_deleted' && ['session', 'session_v2', 'sessions'].includes(table)
    if (col.hidden || (!handledDelete && /private|incognito|encrypted|ephemeral|hidden|visib|deleted|synthetic|is_meta|internal|tool_?result|tool_?call_?id/i.test(name))) {
      throw fault('UNSUPPORTED_STORAGE')
    }
    columns.add(name)
  }
  if (!required.every(name => columns.has(name))) throw fault('UNSUPPORTED_STORAGE')
  return columns
}

const column = (columns: Schema, name: string) => columns.has(name) ? `"${name}"` : 'NULL'
const field = (name: string) => `substr(${name}, 1, ${maxField + 1})`

function roots(table: Table, columns: Schema, directory: string, time: string) {
  const checks = ['parent_id', 'parentID', 'parent_session_id', 'time_deleted'].filter(name => columns.has(name))
  const where = checks.map(name => ` AND "${name}" IS NULL`).join('')
  return `SELECT id AS sid, substr(${column(columns, 'title')},1,1024) AS title,
    substr(${column(columns, directory)},1,2048) AS dir, ${column(columns, time)} AS stamp
    FROM ${table} WHERE length(id) BETWEEN 1 AND 200${where} ORDER BY stamp DESC, rowid DESC`
}

/** All table and column identifiers below are constants; only the session ID comes from a query result. */
function layout(db: DatabaseSync, source: string): Layout {
  if (source === 'openmausbot') {
    schema(db, 'messages', ['thread_id', 'id', 'at', 'role', 'kind', 'text'])
    const filter = "kind='text' AND role IN ('user','bot') AND length(thread_id) BETWEEN 1 AND 200"
    return {
      kind: 'plain',
      roots: `SELECT thread_id AS sid, MAX(at) AS stamp FROM messages WHERE ${filter} GROUP BY thread_id ORDER BY stamp DESC`,
      turns: `SELECT role, ${field('text')} AS body FROM messages WHERE thread_id=? AND ${filter} ORDER BY at, rowid`,
    }
  }
  if (source === 'hermes' || source === 'goose') {
    const sessions = schema(db, 'sessions', ['id'])
    const messages = schema(db, 'messages', ['session_id', 'role'])
    const json = source === 'goose' && messages.has('content_json')
    if (!json && !messages.has('content')) throw fault('UNSUPPORTED_STORAGE')
    const active = messages.has('active') ? ' AND (active IS NULL OR active=1)' : ''
    return {
      kind: json ? 'json' : 'plain',
      roots: source === 'goose' ? roots('sessions', sessions, 'working_dir', 'created_at') : roots('sessions', sessions, 'cwd', 'started_at'),
      turns: `SELECT role, ${field(json ? 'content_json' : 'content')} AS body FROM messages
        WHERE session_id=? AND role IN ('user','assistant')${active} ORDER BY rowid`,
    }
  }
  if (source !== 'zcode' && db.prepare("SELECT 1 FROM sqlite_schema WHERE name='session_v2'").get()) {
    const sessions = schema(db, 'session_v2', ['id'])
    schema(db, 'session_message', ['session_id', 'type', 'seq', 'data'])
    return {
      kind: 'v2', roots: roots('session_v2', sessions, 'directory', 'time_updated'),
      turns: `SELECT type AS role, ${field('data')} AS body FROM session_message
        WHERE session_id=? AND type IN ('user','assistant') ORDER BY seq, rowid`,
    }
  }
  const sessions = schema(db, 'session', ['id'])
  const messages = schema(db, 'message', ['id', 'data'])
  const parts = schema(db, 'part', ['data'])
  const legacy = messages.has('sessionID') && parts.has('messageID') && messages.has('role')
  if (!legacy && (!messages.has('session_id') || !parts.has('message_id'))) throw fault('UNSUPPORTED_STORAGE')
  const role = messages.has('role') ? 'm.role' : 'NULL'
  return {
    kind: 'parts', roots: roots('session', sessions, 'directory', 'time_updated'),
    turns: `SELECT ${role} AS role, ${field('m.data')} AS meta, ${field('p.data')} AS body
      FROM message m JOIN part p ON p.${legacy ? 'messageID' : 'message_id'}=m.id
      WHERE m.${legacy ? 'sessionID' : 'session_id'}=?
      ORDER BY m.${messages.has('sequence') ? 'sequence' : 'rowid'}, p.${parts.has('sequence') ? 'sequence' : 'rowid'}`,
  }
}

function project(kind: Layout['kind'], turn: Row) {
  const body = string(turn.body)
  const role = turn.role === 'bot' ? 'assistant' : turn.role
  if (kind === 'plain' && !/^\s*[\[{]/.test(body)) return visible(role, body)
  const decoded: unknown = JSON.parse(body)
  const value = row(decoded)
  if (hidden(value)) return
  if (kind === 'parts') {
    const meta = row(JSON.parse(string(turn.meta)))
    if (hidden(meta) || value.type !== 'text' || (meta.type != null && meta.type !== 'message' && meta.type !== meta.role)) return
    const sem = row(meta.semantics)
    if (sem.transcriptVisibility != null && sem.transcriptVisibility !== 'visible') return
    const selected = sem.kind === 'user_prompt' ? 'user' : sem.kind === 'assistant_response' ? 'assistant'
      : sem.kind == null ? meta.role ?? role : null
    if ((role != null && role !== selected) || (meta.role != null && meta.role !== selected)
      || (value.role != null && value.role !== selected)) return
    return visible(selected, value.text)
  }
  if (kind !== 'v2' && (Array.isArray(decoded) || typeof decoded === 'string')) return visible(role, decoded)
  if ((value.role != null && value.role !== role) || (value.type != null && !['message', 'text', role].includes(value.type))) return
  return visible(role, value.content ?? value.text)
}

/** Bounded SELECTs over recognized physical tables. No attach, extensions, WAL replay, or database creation. */
export async function sessions(file: string, source: string, signal: AbortSignal, wanted?: (key: string) => boolean) {
  const before = await snapshot(file, signal)
  const db = new DatabaseSync(file, { readOnly: true, allowExtension: false, enableDoubleQuotedStringLiterals: false })
  const items: Session[] = []
  let issue = ''
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY; PRAGMA query_only=ON')
    const shape = layout(db, source)
    const turns = db.prepare(`${shape.turns} LIMIT ${maxTurns + 1}`)
    const roots = db.prepare(`${shape.roots} LIMIT ${maxSessions + 1}`).all()
    if (roots.length > maxSessions) issue = 'SOURCE_SIZE_LIMIT'
    let bytes = 0
    let count = 0
    const seen = new Set<string>()
    for (const root of roots.slice(0, maxSessions)) {
      signal.throwIfAborted()
      if (++count % 16 === 0) await setImmediate(undefined, { signal })
      const sid = string(root.sid)
      if (!/^[^\s/\\\x00-\x1f]{1,200}$/.test(sid) || seen.has(sid)) throw fault('UNSUPPORTED_STORAGE')
      seen.add(sid)
      const key = hash(file, sid)
      if (wanted && !wanted(key)) continue
      const data = empty()
      data.title = string(root.title)
      data.directory = string(root.dir)
      data.updatedAt = milliseconds(root.stamp) || Math.trunc(before.mtimeMs)
      let index = 0
      for (const turn of turns.iterate(sid)) {
        signal.throwIfAborted()
        if (++index % 128 === 0) await setImmediate(undefined, { signal })
        bytes += string(turn.body).length + string(turn.meta).length
        if (bytes > 16 * 1024 * 1024 || index > maxTurns || string(turn.body).length > maxField || string(turn.meta).length > maxField) {
          data.reason = 'SESSION_SIZE_LIMIT'
          break
        }
        try {
          const message = project(shape.kind, turn)
          if (message) data.messages.push(message)
        } catch (error) {
          if (!(error instanceof SyntaxError)) throw error
          data.reason ||= 'DAMAGED_RECORD'
        }
      }
      if (bytes > 16 * 1024 * 1024) { issue = 'SOURCE_SIZE_LIMIT'; break }
      issue ||= data.reason
      const revision = hash('history-static-db-1', fingerprint(before), key, JSON.stringify(data))
      items.push({ key, revision, data })
    }
  } finally {
    db.close()
  }
  if (fingerprint(before) !== fingerprint(await snapshot(file, signal))) throw fault('SOURCE_CHANGED')
  return { items, issue }
}
