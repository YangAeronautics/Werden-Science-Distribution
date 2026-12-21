import { constants, type BigIntStats } from 'node:fs'
import { lstat, open, opendir, realpath } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path'
import type { IntakeFile, SourceRecord } from '@werden-science/dsh-contracts'
import { check, fault, hash, sanitize } from './common.ts'

interface FileEntry { file: IntakeFile; path: string; size: number }
export interface Inventory { record: SourceRecord; files: FileEntry[]; reason?: string }
export interface Roots { home: string; dsh: string; workspace: string }
const MAX_FILE_BYTES = 8 * 1024 * 1024
const MAX_ENTRIES = 1600
const MAX_FILES = 500
const MAX_DEPTH = 6
const formats = new Set(['.txt', '.md', '.markdown', '.csv', '.tsv', '.pdf'])
const reserved = /^(?:node_modules|vendor|__pycache__|AppData|\.git|private|keys?|keychains?|profile|system volume information|windows|program files(?: \(x86\))?|programdata|etc|proc|sys|dev|boot|root|auth|config|settings|cookies?|downloads?\.ini)$/i
const sensitive = /(?:credential|password|passwd|secret|private[_ -]?key|access[_ -]?key|api[_ -]?key|tokens?|id_rsa|id_ed25519|ssh[_ -]?key|\.pem\b|\.pfx\b|\.key\b|^auth\.|^config\.|^settings\.|^cookie|^env\.|密钥|密码|凭据|令牌)/i

function unsafe(name: string) {
  return !name || name.startsWith('.') || /[\u0000-\u001f\u007f/\\:]|[. ]$/.test(name) || sensitive.test(name) ||
    reserved.test(name) || /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:[. ]|$)/i.test(name)
}
function same(a: string, b: string) { return relative(a, b) === '' }
function contains(base: string, child: string) {
  const rel = relative(base, child)
  return !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep)
}
function local(path: string) {
  return typeof path === 'string' && isAbsolute(path) && !/^[\\/]{2}/.test(path) && !path.includes('\0') &&
    (process.platform !== 'win32' || /^[a-z]:\\/i.test(path)) && !path.split(/[\\/]/).some(n => n === '..' || n === '.')
}
function versions(stat: BigIntStats) {
  return hash(...[stat.dev, stat.ino, stat.birthtimeNs, stat.ctimeNs, stat.mtimeNs, stat.size].map(String))
}

/** Check every ancestor, including Windows junctions. No wire path ever enters this function. */
async function verify(path: string, directory: boolean, signal: AbortSignal) {
  signal.throwIfAborted()
  if (!local(path)) throw fault('SOURCE_FORBIDDEN')
  const stat = await lstat(path, { bigint: true })
  if (stat.isSymbolicLink() || (directory ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1n)) throw fault('SOURCE_FORBIDDEN')
  const actual = await realpath(path)
  if (!same(actual, path)) throw fault('SOURCE_FORBIDDEN')
  signal.throwIfAborted()
  return stat
}

/** Source roots are selected independently from the managed science workspace. */
export class Boundary {
  private protected: string[]
  constructor(readonly roots: Roots) {
    if (!local(roots.home) || !local(roots.dsh) || !local(roots.workspace)) throw fault('PICKER_UNAVAILABLE')
    this.protected = [roots.dsh, roots.workspace, join(roots.home, '.dsh'), join(roots.home, 'WerdenScience')]
  }

  /** A configured root may itself be a link. Protect both its spelling and its destination. */
  async protect(signal: AbortSignal) {
    for (const path of [...this.protected]) {
      signal.throwIfAborted()
      try { this.protected.push(await realpath(path)) } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw fault('PICKER_UNAVAILABLE', error)
      }
    }
  }

  canBrowse(path: string) {
    if (!local(path) || this.protected.some(root => contains(root, path))) return false
    const from = contains(this.roots.home, path) ? this.roots.home : parse(path).root
    return relative(from, path).split(sep).filter(Boolean).every(name => !unsafe(name))
  }
  async directory(path: string, signal: AbortSignal, select = false) {
    if (!this.canBrowse(path)) throw fault('SOURCE_FORBIDDEN')
    const absolute = resolve(path)
    if (select && (contains(absolute, this.roots.home) || same(absolute, parse(absolute).root) ||
      this.protected.some(root => contains(absolute, root)))) throw fault('SOURCE_FORBIDDEN')
    // realpath alone cannot catch a link that resolves back to the same spelling on a case-folding volume.
    for (let parent = dirname(absolute); parent !== dirname(parent); parent = dirname(parent)) {
      signal.throwIfAborted()
      if ((await lstat(parent)).isSymbolicLink()) throw fault('SOURCE_FORBIDDEN')
    }
    return verify(absolute, true, signal)
  }

  async inventory(path: string, signal: AbortSignal, expected?: SourceRecord): Promise<Inventory> {
    try {
      const stat = await this.directory(path, signal, true)
      const root = resolve(path)
      const id = hash('folder', process.platform === 'win32' ? root.toLowerCase() : root)
      if (expected && expected.ref.id !== id) throw fault('SOURCE_CHANGED')
      const files: FileEntry[] = []
      let visited = 0
      let issue: string | undefined
      const walk = async (folder: string, depth: number): Promise<void> => {
        const dir = await opendir(folder)
        for await (const entry of dir) {
          signal.throwIfAborted()
          if (++visited > MAX_ENTRIES || files.length >= MAX_FILES) { issue = 'SOURCE_TRUNCATED'; break }
          if (entry.isSymbolicLink() || unsafe(entry.name)) { issue ||= 'SOURCE_FORBIDDEN'; continue }
          const filePath = join(folder, entry.name)
          try {
            if (entry.isDirectory()) {
              if (depth >= MAX_DEPTH) { issue = 'SOURCE_TRUNCATED'; continue }
              await verify(filePath, true, signal)
              await walk(filePath, depth + 1)
            } else if (entry.isFile()) {
              const info = await verify(filePath, false, signal)
              const name = relative(root, filePath).split(sep).join('/')
              const reason = !formats.has(extname(name).toLowerCase()) ? 'UNSUPPORTED_FILE' :
                info.size > MAX_FILE_BYTES ? 'SOURCE_SIZE_LIMIT' : info.size === 0n ? 'NO_TEXT' : undefined
              const file: IntakeFile = {
                id: hash(id, name), name: sanitize(name), revision: versions(info), readable: !reason,
                ...(reason ? { reason } : {}),
              }
              files.push({ file, path: filePath, size: Number(info.size) })
            } else issue ||= 'UNSUPPORTED_FILE'
          } catch (error) {
            check(error, signal)
            issue ||= 'SOURCE_INCOMPLETE'
          }
        }
      }
      await walk(root, 0)
      // Stable across readdir order. Bind directory and every relative entry to the granted revision.
      files.sort((a, b) => a.file.name < b.file.name ? -1 : a.file.name > b.file.name ? 1 : 0)
      const rootVersion = versions(stat)
      const revision = hash(id, rootVersion, ...files.map(({ file }) => file.id + file.revision))
      if (versions(await verify(root, true, signal)) !== rootVersion || (expected && expected.ref.revision !== revision)) {
        throw fault('SOURCE_CHANGED')
      }
      const readable = files.some(({ file }) => file.readable)
      const problem = issue ?? (!readable ? (files[0]?.file.reason ?? 'NO_TEXT') : undefined)
      return {
        record: {
          locator: root,
          ref: {
            id, source: 'folder', kind: 'folder', title: sanitize(basename(root)), revision, readable,
            ...(problem ? { reason: problem } : {}),
          },
        },
        files, ...(problem ? { reason: problem } : {}),
      }
    } catch (error) {
      check(error, signal)
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'ENOENT' || code === 'ENOTDIR') throw fault('SOURCE_OFFLINE', error)
      throw error
    }
  }
}

/** Read only the previously inventoried bytes; never follow a replaced file, device or growing stream. */
export async function readBytes(entry: FileEntry, signal: AbortSignal): Promise<Uint8Array> {
  const { file, path, size } = entry
  if (!file.readable || size > MAX_FILE_BYTES) throw fault(file.reason ?? 'SOURCE_FORBIDDEN')
  const match = (stat: BigIntStats) => {
    signal.throwIfAborted()
    if (!stat.isFile() || stat.nlink !== 1n || file.revision !== versions(stat)) throw fault('SOURCE_CHANGED')
  }
  match(await verify(path, false, signal))
  const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0))
  try {
    match(await handle.stat({ bigint: true }))
    const bytes = new Uint8Array(size)
    let offset = 0
    while (offset < size) {
      signal.throwIfAborted()
      const { bytesRead } = await handle.read(bytes, offset, Math.min(64 * 1024, size - offset), offset)
      if (!bytesRead) throw fault('SOURCE_CHANGED')
      offset += bytesRead
    }
    match(await handle.stat({ bigint: true }))
    match(await verify(path, false, signal))
    return bytes
  } finally { await handle.close() }
}
