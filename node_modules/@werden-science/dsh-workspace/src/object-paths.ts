import { lstatSync, mkdirSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { HarnessError } from '@deepseek-ai/dsh-error'

const maxDepth = 4
const segment = /^[\w-][\w.-]{0,127}$/
const device = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i
const valid = (part: string) => segment.test(part) && !part.endsWith('.') && !device.test(part)

/** A portable, forward-slash relative file path, including its leaf in the depth budget. */
export function safeRelPath(name: string): string {
  const parts = typeof name === 'string' ? name.split('/') : []
  if (!parts.length || parts.length > maxDepth || !parts.every(valid)) throw new HarnessError('非法对象文件路径', 'INVALID_NAME')
  return name
}

export function plain(path: string) {
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (stat?.isSymbolicLink() || stat?.isFile() && stat.nlink !== 1) throw new HarnessError('对象内不允许链接', 'OBJECT_LINK')
  return stat
}

export function objectFile(root: string, name: string, makeParents = false) {
  const parts = safeRelPath(name).split('/')
  let parent = root
  plain(root)
  for (const part of parts.slice(0, -1)) {
    parent = join(parent, part)
    const st = plain(parent)
    if (st && !st.isDirectory()) throw new HarnessError('对象路径祖先不是目录', 'INVALID_NAME')
    if (!st && makeParents) mkdirSync(parent)
  }
  const target = join(parent, parts.at(-1)!)
  const stat = plain(target)
  if (stat && !stat.isFile()) throw new HarnessError('对象路径不是常规文件', 'INVALID_NAME')
  return target
}

export interface ObjectFilesOptions {
  readonly allowDeepTruncation?: boolean
  readonly ignoreTopLevelDirs?: readonly string[]
}

const SCRATCH_IGNORED_TOP_LEVEL_DIRS = ['tavottofile', '__pycache__'] as const

/** Per-kind file traversal rules (e.g. skip Tavotto/Python scratch trees on figure and experiment drafts). */
export function objectFileOptions(kind: string): ObjectFilesOptions | undefined {
  if (kind === 'dataset') return { allowDeepTruncation: true }
  if (kind === 'figure' || kind === 'experiment') return { ignoreTopLevelDirs: SCRATCH_IGNORED_TOP_LEVEL_DIRS }
  return undefined
}

/** Listings omit unsafe entries. A snapshot rejects them instead of copying unsafe bytes. */
export function objectFiles(root: string, snapshot = false, options?: ObjectFilesOptions): string[] {
  const allowDeepTruncation = options?.allowDeepTruncation === true
  const ignoreTopLevelDirs = options?.ignoreTopLevelDirs?.length ? new Set(options.ignoreTopLevelDirs) : undefined
  let bytes = 0, count = 0
  const out: string[] = []
  function walk(dir: string, prefix: string, depth: number) {
    const subdirs: { file: string; name: string }[] = []
    const entries = readdirSync(dir, { withFileTypes: true })
    if (allowDeepTruncation && depth === 1) {
      entries.sort((a, b) => (a.name === 'dataset.json' ? -1 : b.name === 'dataset.json' ? 1 : 0))
    }
    for (const entry of entries) {
      const file = join(dir, entry.name)
      const st = lstatSync(file)
      if (st.isDirectory() && (entry.name === '__pycache__' || (depth === 1 && ignoreTopLevelDirs?.has(entry.name)))) {
        continue
      }
      if (++count > 5000) {
        if (allowDeepTruncation) break
        throw new HarnessError('对象条目超过限制', 'PROJECT_LIMIT')
      }
      const name = prefix + entry.name
      if (st.isSymbolicLink() || st.isFile() && st.nlink !== 1) {
        if (snapshot) throw new HarnessError('对象内不允许链接', 'OBJECT_LINK')
        continue
      }
      if (!valid(entry.name) || (!st.isFile() && !st.isDirectory())) {
        if (snapshot) throw new HarnessError('快照含非法路径或特殊文件', 'INVALID_NAME')
        continue
      }
      if (st.isDirectory()) {
        if (depth === maxDepth) {
          if (snapshot && !allowDeepTruncation) throw new HarnessError('快照含非法路径或特殊文件', 'INVALID_NAME')
          continue
        }
        subdirs.push({ file, name })
      } else {
        if (snapshot && !allowDeepTruncation && (bytes += st.size) > 512 * 1024 * 1024) {
          throw new HarnessError('对象工程超过限制', 'PROJECT_LIMIT')
        }
        out.push(name)
      }
    }
    for (const sub of subdirs) {
      if (allowDeepTruncation && count > 5000) break
      walk(sub.file, sub.name + '/', depth + 1)
    }
  }
  plain(root)
  walk(root, '', 1)
  return out.sort()
}
