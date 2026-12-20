import { randomUUID } from 'node:crypto'
import { closeSync, constants, fstatSync, fsyncSync, ftruncateSync, lstatSync, mkdirSync, openSync, readSync, readdirSync, realpathSync, unlinkSync, writeSync } from 'node:fs'
import { dirname, isAbsolute, join, normalize, parse, sep } from 'node:path'
import { HarnessError } from '@deepseek-ai/dsh-error'

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}'
const MONTH = '[0-9]{4}-(?:0[1-9]|1[0-2])'
const RELATIVE = new RegExp(`^trajectories/(${MONTH})/(${UUID})\\.jsonl$`)
const MONTH_NAME = new RegExp(`^${MONTH}$`)
const FILE_NAME = new RegExp(`^${UUID}\\.jsonl$`)
const SAFE_COMPONENT = /^(?!\.{1,2}$)(?![^.]*[ .]\.)(?!(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]|conin\$|conout\$)(?:\.|$))[^\x00-\x1f<>:"/\\|?*]+(?<![ .])$/iu

export function storageError(code: string, message: string): HarnessError { return new HarnessError(message, code) }
function unsafe(): never { throw storageError('INSIGHTS_UNSAFE_PATH', 'Unsafe insights storage path') }
function corrupt(): never { throw storageError('INSIGHTS_BLOB_CORRUPT', 'Committed insights payload is missing or damaged') }

export function validateRoot(root: string): void {
  if (!isAbsolute(root) || normalize(root) !== root) unsafe()
  // Device paths, drive-relative paths and remote UNC roots cannot use this durability protocol.
  if (process.platform === 'win32' && !/^[a-z]:\\$/i.test(parse(root).root)) unsafe()
  if (root.slice(parse(root).root.length).split(sep).some(component => !SAFE_COMPONENT.test(component))) unsafe()
}

/** No symlink/junction/reparse traversal through any ancestor. */
export function checkedDirectory(path: string, create: boolean): boolean {
  const parent = dirname(path)
  if (parent !== path && !checkedDirectory(parent, create)) return false
  let stat = lstatSync(path, { throwIfNoEntry: false })
  if (!stat && create) {
    try { mkdirSync(path, { mode: 0o700 }) } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
    stat = lstatSync(path, { throwIfNoEntry: false })
    syncDirectory(parent)
  }
  if (!stat) return false
  if (!stat.isDirectory() || stat.isSymbolicLink()) unsafe()
  const resolved = realpathSync.native(path)
  if (process.platform === 'win32' ? resolved.toLowerCase() !== path.toLowerCase() : resolved !== path) unsafe()
  return true
}

export function checkedFile(path: string) {
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (stat && (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1)) unsafe()
  return stat
}

export function syncDirectory(path: string): void {
  // Windows doesn't support opening a directory with Node's fs flags. File fsync still applies.
  if (process.platform === 'win32') return
  const fd = openSync(path, constants.O_RDONLY | (constants.O_DIRECTORY ?? 0) | (constants.O_NOFOLLOW ?? 0))
  try { fsyncSync(fd) } finally { closeSync(fd) }
}

function openChecked(path: string, writable: boolean, create: boolean): number | undefined {
  const before = checkedFile(path)
  if (!before && !create) return undefined
  const fd = openSync(path, (writable ? constants.O_RDWR : constants.O_RDONLY) | (constants.O_NOFOLLOW ?? 0) |
    (before ? 0 : constants.O_CREAT | constants.O_EXCL), 0o600)
  try {
    const current = fstatSync(fd)
    const named = checkedFile(path)
    if (!current.isFile() || current.nlink !== 1 || !named || current.dev !== named.dev || current.ino !== named.ino ||
        (before && (current.dev !== before.dev || current.ino !== before.ino))) unsafe()
    return fd
  } catch (error) {
    closeSync(fd)
    throw error
  }
}

function readExact(fd: number, buffer: Buffer, offset: number) {
  let read = 0
  while (read < buffer.length) {
    const count = readSync(fd, buffer, read, buffer.length - read, offset + read)
    if (count <= 0) corrupt()
    read += count
  }
}

export class BlobLog {
  constructor(private readonly root: string) { validateRoot(root) }

  static allocate(iso: string) {
    const traceId = randomUUID()
    const path = `trajectories/${iso.slice(0, 7)}/${traceId}.jsonl`
    if (!RELATIVE.test(path)) unsafe()
    return { traceId, path }
  }

  private resolve(relative: string) {
    const match = RELATIVE.exec(relative)
    if (!match || match[0] !== relative || !match[1] || !match[2]) return unsafe()
    return join(this.root, 'trajectories', match[1], `${match[2]}.jsonl`)
  }

  /** Sync the entire batch before SQLite may refer to any of these bytes. */
  append(relative: string, checkpoint: number, lines: readonly Buffer[]): number {
    const path = this.resolve(relative)
    checkedDirectory(dirname(path), true)
    const fd = openChecked(path, true, checkpoint === 0)
    if (fd === undefined) return corrupt()
    try {
      const size = fstatSync(fd).size
      if (size < checkpoint) corrupt()
      if (size > checkpoint) ftruncateSync(fd, checkpoint)
      let end = checkpoint
      for (const line of lines) {
        let written = 0
        while (written < line.length) {
          const count = writeSync(fd, line, written, line.length - written, end + written)
          if (count <= 0) throw storageError('INSIGHTS_BLOB_WRITE_FAILED', 'Could not write insights payload')
          written += count
        }
        end += line.length
      }
      fsyncSync(fd)
      // Retry the directory barrier too if a prior uncommitted creation made this same file visible.
      if (checkpoint === 0) syncDirectory(dirname(path))
      return end
    } finally { closeSync(fd) }
  }

  /** SQLite's committed end is authoritative; discard uncommitted bytes, never committed bytes. */
  reconcile(relative: string, checkpoint: number): void {
    const path = this.resolve(relative)
    const fd = checkedDirectory(dirname(path), false) ? openChecked(path, true, false) : undefined
    if (fd === undefined) {
      if (checkpoint > 0) corrupt()
      return
    }
    try {
      const size = fstatSync(fd).size
      if (size < checkpoint) corrupt()
      if (checkpoint > 0) {
        const newline = Buffer.alloc(1)
        readExact(fd, newline, checkpoint - 1)
        if (newline[0] !== 10) corrupt()
      }
      if (size > checkpoint) {
        ftruncateSync(fd, checkpoint)
        fsyncSync(fd)
      }
    } finally { closeSync(fd) }
  }

  *read(relative: string, references: readonly { offset: number; length: number }[], checkpoint: number): Generator<Buffer> {
    const path = this.resolve(relative)
    const fd = checkedDirectory(dirname(path), false) ? openChecked(path, false, false) : undefined
    if (fd === undefined) return corrupt()
    try {
      const size = fstatSync(fd).size
      if (size < checkpoint) corrupt()
      for (const { offset, length } of references) {
        if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || length < 2 || length > 128 * 1024 || offset < 0 || offset + length > checkpoint) corrupt()
        const line = Buffer.alloc(length)
        readExact(fd, line, offset)
        if (line[line.length - 1] !== 10) corrupt()
        yield line
      }
    } finally { closeSync(fd) }
  }

  delete(relative: string): void {
    const path = this.resolve(relative)
    if (checkedDirectory(dirname(path), false)) {
      if (checkedFile(path)) unlinkSync(path)
      // If a prior unlink succeeded but its fsync failed, do not clear the deletion tombstone early.
      syncDirectory(dirname(path))
    }
  }

  *knownPaths(): Generator<string> {
    const directory = join(this.root, 'trajectories')
    if (!checkedDirectory(directory, false)) return
    for (const month of readdirSync(directory)) {
      if (!MONTH_NAME.test(month) || !checkedDirectory(join(directory, month), false)) continue
      for (const filename of readdirSync(join(directory, month))) {
        if (FILE_NAME.test(filename)) yield `trajectories/${month}/${filename}`
      }
    }
  }
}
