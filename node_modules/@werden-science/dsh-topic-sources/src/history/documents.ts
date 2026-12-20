import { basename } from 'node:path'
import { check, fault, hash } from '../common.ts'
import { load, type FileContent } from './files.ts'
import { empty, hidden, milliseconds, row, string, visible, type Row } from './text.ts'

interface Manifest { path: string; revision: string; metadata: Row; cut: number }

/** A messages file has no independent visibility. Missing, private or ambiguous companions fail closed. */
export async function authorizeDocument(file: string, signal: AbortSignal): Promise<Manifest | undefined> {
  const path = file.replace(/\.messages\.json$/, '.json')
  if (path === file) throw fault('UNSUPPORTED_MANIFEST')
  let manifest: FileContent, info: Row
  try {
    manifest = await load(path, signal, 256 * 1024)
    info = row(JSON.parse(manifest.text))
  } catch (error) {
    check(error, signal)
    throw fault('UNSUPPORTED_MANIFEST', error)
  }
  const metadata = row(info.metadata)
  if (hidden(info) || hidden(metadata)) return undefined
  if (metadata.session_id !== basename(path, '.json') || info.fork != null || !isVisibleFlagValid(info) ||
      !isVisibleFlagValid(metadata)) throw fault('UNSUPPORTED_MANIFEST')
  let cut = 0
  if (metadata.fork !== undefined) {
    const fork = row(metadata.fork)
    if (hidden(fork) || !isVisibleFlagValid(fork)) return undefined
    const at = fork.forkedAt
    if (typeof at !== 'number' && (typeof at !== 'string' || !/^\d+(?:\.\d+)?$|^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(at))) {
      throw fault('UNSUPPORTED_MANIFEST')
    }
    cut = milliseconds(at)
    if (!cut) throw fault('UNSUPPORTED_MANIFEST')
  }
  return { path, revision: manifest.revision, metadata, cut }
}

function isVisibleFlagValid(value: Row) {
  return ['visible', 'isVisible', 'is_visible'].every(key => !(key in value) || value[key] === true)
}

/** Cline/Roo v4 paired manifest + messages, or Gemini CLI chat document. No API history or UI event logs. */
export async function parseDocument(source: string, entry: FileContent, signal: AbortSignal, manifest?: Manifest) {
  const data = empty()
  let revision = entry.revision
  if (source !== 'gemini') {
    if (!manifest) throw fault('UNSUPPORTED_MANIFEST')
    const current = await load(manifest.path, signal, 256 * 1024)
    if (manifest.revision !== current.revision) throw fault('SOURCE_CHANGED')
    revision = hash(revision, manifest.revision)
  }
  const meta = manifest?.metadata ?? {}
  let doc: Row
  try {
    doc = row(JSON.parse(entry.text))
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
    return { revision, data: empty('DAMAGED_RECORD') }
  }
  signal.throwIfAborted()
  if (hidden(doc) || hidden(row(doc.metadata))) return { revision, data: empty('PRIVATE_RECORD') }
  if (!Array.isArray(doc.messages)) return { revision, data: empty('UNSUPPORTED_FORMAT') }
  if (doc.messages.length > 50_000) return { revision, data: empty('SESSION_SIZE_LIMIT') }
  const cut = manifest?.cut ?? 0
  data.title = string(meta.title)
  data.directory = string(meta.cwd ?? meta.workspace)
  data.updatedAt = milliseconds(doc.lastUpdated ?? doc.startTime ?? meta.started_at)
  for (const raw of doc.messages) {
    signal.throwIfAborted()
    const m = row(raw)
    if (hidden(m)) continue
    const ts = milliseconds(m.ts ?? m.timestamp)
    if (cut && ts <= cut) continue
    let role = m.role
    if (source === 'gemini') {
      role = m.type === 'gemini' || m.type === 'model' ? 'assistant' : m.type
      if (m.role && m.role !== role) continue
    } else if (m.type != null && m.type !== 'message') continue
    const message = visible(role, m.content, source === 'gemini')
    if (!message) continue
    data.messages.push(message)
    data.updatedAt = Math.max(data.updatedAt, ts)
  }
  return { revision, data }
}
