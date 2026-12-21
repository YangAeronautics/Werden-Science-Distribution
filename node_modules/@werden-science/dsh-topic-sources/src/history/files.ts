import { constants, type Stats } from 'node:fs'
import { lstat, open, opendir, realpath } from 'node:fs/promises'
import { isAbsolute, join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { promisify } from 'node:util'
import * as zlib from 'node:zlib'
import { fault, hash } from '../common.ts'
import type { Route } from './registry.ts'

const sensitive = /(?:^|[-_.\s])(?:auth|credentials?|tokens?|secrets?|passwords?|cookies?|settings|config|private|incognito|ephemeral|hidden|deleted|trash|subagents?|snapshots?|accounts?|caches?|logs?|billing|env|tools?|wire|debug|usage|telemetry|compaction|system|payments?|requests?|responses?|events?[_-]raw|api[_-]?keys?|history[_-]index|archives?[_-]index)(?:[-_.\s]|$)/i
const maxBytes = 24 * 1024 * 1024
const maxEntries = 16_000
const maxFiles = 2_000
/** Listing only needs the head of a session; revisions must stay identical to a full read. */
export const headBytes = 128 * 1024
export const tailBytes = 64 * 1024
export type Candidate = { file: string; key: string; position: number }
export type FileContent = { revision: string; updatedAt: number; text: string }
export type HeadContent = FileContent & { clipped: boolean; tailText: string }

function same(a: string, b: string) {
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
}

export async function checked(path: string, directory = false) {
  const stat = await lstat(path)
  if (stat.isSymbolicLink() || (directory ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1)
    || !same(await realpath(path), path)) throw fault('LINKED_LOCATION_UNSUPPORTED')
  return stat
}

export function fingerprint(st: Stats) {
  return [st.dev, st.ino, st.nlink, st.size, st.mtimeMs, st.ctimeMs, st.birthtimeMs].join(':')
}

/** One revision rule for both a prefix read and a full read: the leading block plus the real size. */
function revisionOf(file: string, identity: string, head: Buffer, size: number) {
  return hash(file, identity, createHash('sha256').update(head).digest('hex'), String(size))
}

function headOf(bytes: Buffer) {
  return bytes.subarray(0, Math.min(bytes.length, headBytes))
}

export function missing(error: unknown): boolean {
  return error instanceof Error && 'code' in error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')
}

export function failure(error: unknown): string {
  if (error instanceof Error && 'code' in error && typeof error.code === 'string'
    && /^(?:SOURCE_|LINKED_|UNSUPPORTED_|DAMAGED_|SESSION_|PRIVATE_|DB_|WAL_)/.test(error.code)) return error.code
  return missing(error) ? 'SOURCE_NOT_FOUND' : 'SOURCE_UNREADABLE'
}

/** Discover only declared path shapes; every component is checked before descent. */
export async function discover(home: string, route: Route, signal: AbortSignal) {
  signal.throwIfAborted()
  if (typeof home !== 'string' || !isAbsolute(home) || /^[/\\]{2}/.test(home) || home.split(/[/\\]/).includes('..')
    || (process.platform === 'win32' && !/^[a-z]:[/\\]/i.test(home))) throw fault('SOURCE_UNREADABLE')
  const base = resolve(home)
  await checked(base, true)
  const files: Candidate[] = []
  let found = false
  let issue = ''
  let entries = 0
  async function walk(dir: string, depth: number) {
    signal.throwIfAborted()
    const handle = await opendir(dir)
    for await (const ent of handle) {
      signal.throwIfAborted()
      if (++entries > maxEntries || files.length >= maxFiles) {
        issue = 'SOURCE_SIZE_LIMIT'
        return
      }
      const name = ent.name
      if (name.startsWith('.') || /[\\/:\x00-\x1f]|[. ]$/.test(name) || sensitive.test(name)
        || /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:[. ]|$)/i.test(name)) continue
      const file = join(dir, name)
      if (ent.isSymbolicLink()) {
        issue ||= 'LINKED_LOCATION_UNSUPPORTED'
        continue
      }
      if (ent.isDirectory() && route.folders[depth]?.test(name)) {
        try {
          await checked(file, true)
          await walk(file, depth + 1)
        } catch (error) {
          signal.throwIfAborted()
          issue ||= failure(error)
        }
        if (issue === 'SOURCE_SIZE_LIMIT') return
      } else if (ent.isFile()) {
        const m = route.file.exec(name)
        if (!m || depth < (route.minDepth ?? 0)) continue
        files.push({ file, key: m[1]?.toLowerCase() || file, position: Number(m[2] || 0) })
      }
    }
  }
  for (const relative of route.roots) {
    try {
      let root = base
      for (const component of relative.split('/')) {
        signal.throwIfAborted()
        root = join(root, component)
        await checked(root, true)
      }
      found = true
      await walk(root, 0)
    } catch (error) {
      signal.throwIfAborted()
      if (!missing(error)) issue ||= failure(error)
    }
    if (issue === 'SOURCE_SIZE_LIMIT') break
  }
  return { found, issue, files }
}

/** Read through the checked descriptor, not a second path-based read. Revalidate after I/O. */
export async function load(file: string, signal: AbortSignal, limit = maxBytes): Promise<FileContent> {
  signal.throwIfAborted()
  const st = await checked(file)
  if (st.size > limit) throw fault('SOURCE_SIZE_LIMIT')
  const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0))
  const identity = fingerprint(st)
  let bytes: Buffer
  try {
    if (fingerprint(await handle.stat()) !== identity) throw fault('SOURCE_CHANGED')
    bytes = Buffer.alloc(st.size)
    for (let offset = 0; offset < bytes.length;) {
      signal.throwIfAborted()
      const { bytesRead } = await handle.read(bytes, offset, Math.min(bytes.length - offset, 256 * 1024), offset)
      if (!bytesRead) throw fault('SOURCE_CHANGED')
      offset += bytesRead
    }
    if (fingerprint(await handle.stat()) !== identity || fingerprint(await checked(file)) !== identity) throw fault('SOURCE_CHANGED')
  } finally {
    await handle.close()
  }
  signal.throwIfAborted()
  const revision = revisionOf(file, identity, headOf(bytes), bytes.length)
  if (file.endsWith('.zst')) {
    if (typeof zlib.zstdDecompress !== 'function') throw fault('UNSUPPORTED_COMPRESSION')
    try {
      bytes = await promisify(zlib.zstdDecompress)(bytes, { maxOutputLength: limit })
    } catch (error) {
      signal.throwIfAborted()
      if (error instanceof Error && 'code' in error && error.code === 'ERR_BUFFER_TOO_LARGE') throw fault('SOURCE_SIZE_LIMIT', error)
      throw fault('DAMAGED_RECORD', error)
    }
  }
  signal.throwIfAborted()
  return { revision, updatedAt: Math.trunc(st.mtimeMs), text: new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
}

/**
 * Read the leading block (and, when clipped, a small trailing block on the same descriptor) that
 * listing needs for title, directory, privacy and last-activity time. The revision equals what
 * `load` reports, so a record listed from a prefix can later be opened in full without SOURCE_CHANGED.
 */
export async function loadHead(file: string, signal: AbortSignal, limit = headBytes): Promise<HeadContent> {
  signal.throwIfAborted()
  const st = await checked(file)
  if (st.size > maxBytes) throw fault('SOURCE_SIZE_LIMIT')
  const identity = fingerprint(st)
  const size = Math.min(st.size, Math.max(limit, headBytes))
  const clipped = st.size > size
  const tailLen = clipped ? Math.min(tailBytes, st.size - size) : 0
  const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0))
  let bytes: Buffer
  let tailBuf: Buffer = Buffer.alloc(0)
  try {
    if (fingerprint(await handle.stat()) !== identity) throw fault('SOURCE_CHANGED')
    bytes = Buffer.alloc(size)
    for (let offset = 0; offset < size;) {
      signal.throwIfAborted()
      const { bytesRead } = await handle.read(bytes, offset, Math.min(size - offset, 256 * 1024), offset)
      if (!bytesRead) throw fault('SOURCE_CHANGED')
      offset += bytesRead
    }
    if (tailLen > 0) {
      const tailStart = st.size - tailLen
      tailBuf = Buffer.alloc(tailLen)
      for (let offset = 0; offset < tailLen;) {
        signal.throwIfAborted()
        const { bytesRead } = await handle.read(tailBuf, offset, Math.min(tailLen - offset, 256 * 1024), tailStart + offset)
        if (!bytesRead) throw fault('SOURCE_CHANGED')
        offset += bytesRead
      }
    }
    if (fingerprint(await handle.stat()) !== identity || fingerprint(await checked(file)) !== identity) throw fault('SOURCE_CHANGED')
  } finally {
    await handle.close()
  }
  signal.throwIfAborted()
  const revision = revisionOf(file, identity, headOf(bytes), st.size)
  if (clipped) {
    const lf = bytes.lastIndexOf(0x0a)
    bytes = lf < 0 ? Buffer.alloc(0) : bytes.subarray(0, lf)
    if (tailBuf.length) {
      const firstLf = tailBuf.indexOf(0x0a)
      tailBuf = firstLf < 0 ? Buffer.alloc(0) : tailBuf.subarray(firstLf + 1)
    }
  }
  const decoder = new TextDecoder('utf-8')
  return {
    revision, updatedAt: Math.trunc(st.mtimeMs),
    text: decoder.decode(bytes), clipped, tailText: tailBuf.length ? decoder.decode(tailBuf) : '',
  }
}
