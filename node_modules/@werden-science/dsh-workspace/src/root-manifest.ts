import { randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { WorkspaceError } from './facts.ts'

/** Check the manifest before selecting a root and again under the writer lease. */
export function readRootId(path: string, layoutVersion: number, schemaVersion: number): string | undefined {
  const file = lstatSync(path, { throwIfNoEntry: false })
  if (!file) return undefined
  if (!file.isFile() || file.nlink !== 1 || file.size > 64 * 1024) {
    throw new WorkspaceError('INVALID_MANIFEST', '数据根清单不是有效的普通文件。')
  }
  let old: Record<string, unknown>
  try {
    old = JSON.parse(readFileSync(path, 'utf8'))
  } catch (cause) {
    throw new WorkspaceError('INVALID_MANIFEST', '无法读取数据根清单，请先检查原库。', cause)
  }
  if (!old || old.layoutVersion !== layoutVersion || typeof old.schemaVersion !== 'number'
    || !Number.isSafeInteger(old.schemaVersion) || old.schemaVersion < 1 || old.schemaVersion > schemaVersion
    || typeof old.rootId !== 'string' || !/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(old.rootId)) {
    throw new WorkspaceError('INVALID_MANIFEST', '未知的数据根清单，请先迁移。')
  }
  return old.rootId
}

/** Called under the SQLite writer lease. Unknown layouts are never overwritten. */
export function initializeRoot(control: string, layoutVersion: number, schemaVersion: number) {
  const path = join(control, 'manifest.json')
  const rootId = readRootId(path, layoutVersion, schemaVersion) ?? randomUUID()
  for (const name of ['dossier', 'indexes', 'cache']) {
    const dir = join(control, name)
    mkdirSync(dir, { recursive: true })
    if (!lstatSync(dir).isDirectory()) throw new WorkspaceError('INVALID_LAYOUT', '控制目录不允许链接')
  }
  const temp = join(control, `.manifest-${randomUUID()}`)
  writeFileSync(temp, JSON.stringify({ rootId, layoutVersion, schemaVersion }), { flag: 'wx' })
  renameSync(temp, path)
  return rootId
}
