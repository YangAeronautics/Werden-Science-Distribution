import { randomBytes } from 'node:crypto'
import { basename, dirname, relative } from 'node:path'
import type { FolderChoice, FolderPick, SourceRecord } from '@werden-science/dsh-contracts'
import { check, fault, Handles, sanitize } from './common.ts'
import { Boundary, type Roots } from './inventory.ts'

interface Entry { path: string; hidden: boolean }
interface Listing { path: string; home: string; entries: Entry[]; crumbs: Entry[]; truncated: boolean }
// H68: hide unknown capability kinds. In particular, never offer createDirectory through this service.
export type Picker =
  | { kind: 'native'; pick(signal: AbortSignal): Promise<string | null> }
  | { kind: 'browse'; list(path?: string, signal?: AbortSignal): Promise<Listing> }

interface Candidate { path: string; dev: bigint; ino: bigint; birthtimeNs: bigint }
function matches(a: Candidate, b: Omit<Candidate, 'path'>) {
  return a.dev === b.dev && a.ino === b.ino && a.birthtimeNs === b.birthtimeNs
}

export class DirectoryPicker {
  private tokens = new Handles<Candidate>(2000, 5 * 60_000)
  constructor(private capability: () => Picker | undefined, private roots: () => Roots) {}

  clear() { this.tokens.clear() }
  kind() {
    try {
      const cap = this.capability()
      if ((cap?.kind === 'native' && typeof cap.pick === 'function') ||
          (cap?.kind === 'browse' && typeof cap.list === 'function')) {
        new Boundary(this.roots())
        return cap.kind
      }
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') throw error
    }
    return null
  }

  async pick(input: { token?: string; confirm?: boolean }, signal: AbortSignal, save: (record: SourceRecord) => void): Promise<FolderPick> {
    const cap = this.capability()
    if (!cap || !this.kind()) throw fault('PICKER_UNAVAILABLE')
    const boundary = new Boundary(this.roots())
    await boundary.protect(signal)
    const selected = async (path: string, candidate?: Candidate): Promise<FolderPick> => {
      const { record } = await boundary.inventory(path, signal)
      if (candidate && !matches(candidate, await boundary.directory(path, signal, true))) throw fault('SOURCE_CHANGED')
      signal.throwIfAborted()
      save(record)
      return { kind: cap.kind, folder: { ...record.ref } }
    }
    if (cap.kind === 'native') {
      if (input.token !== undefined || input.confirm) throw fault('SOURCE_PERMISSION_REQUIRED')
      const path = await cap.pick(signal)
      signal.throwIfAborted()
      return path === null ? { kind: 'cancelled' } : selected(path)
    }
    const candidate = input.token !== undefined ? this.tokens.get(input.token) : undefined
    if ((input.confirm || input.token !== undefined) && !candidate) throw fault('SOURCE_PERMISSION_REQUIRED')
    if (candidate) {
      const stat = await boundary.directory(candidate.path, signal)
      if (!matches(candidate, stat)) throw fault('SOURCE_CHANGED')
      if (input.confirm) return selected(candidate.path, candidate)
    }
    const listing = await cap.list(candidate?.path, signal)
    signal.throwIfAborted()
    if (relative(listing.path, candidate?.path ?? listing.home) !== '') throw fault('SOURCE_FORBIDDEN')
    const issue = async (path: string): Promise<FolderChoice> => {
      const { dev, ino, birthtimeNs } = await boundary.directory(path, signal)
      const token = randomBytes(24).toString('base64url')
      this.tokens.put(token, { path, dev, ino, birthtimeNs })
      const name = relative(listing.home, path) === '' ? '主目录' : sanitize(basename(path)) || '根目录'
      return { token, name }
    }
    const current = await issue(listing.path)
    const entries: FolderChoice[] = [], crumbs: FolderChoice[] = []
    const add = async (entry: Entry, out: FolderChoice[]) => {
      if (entry.hidden || !boundary.canBrowse(entry.path)) return
      try { out.push(await issue(entry.path)) } catch (error) {
        check(error, signal) // A linked or unreadable sibling must not break the whole picker.
      }
    }
    for (const crumb of listing.crumbs.slice(0, 64)) {
      // Only the actual host-provided breadcrumb chain can be followed, never a submitted parent path.
      let p = listing.path
      while (p !== dirname(p) && relative(p, crumb.path)) p = dirname(p)
      if (!relative(p, crumb.path)) await add(crumb, crumbs)
    }
    for (const entry of listing.entries.slice(0, 500)) {
      if (!relative(dirname(entry.path), listing.path) && relative(entry.path, listing.path)) await add(entry, entries)
    }
    return { kind: 'browse', current, entries, crumbs, truncated: listing.truncated || listing.entries.length > 500 }
  }
}
