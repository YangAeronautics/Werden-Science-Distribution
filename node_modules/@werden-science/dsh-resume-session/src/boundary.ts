import { realpath } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { ResumeError } from './errors.ts'

export const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{7,127}$/

export function assertSessionId(sessionId: string): void {
  if (!SESSION_ID.test(sessionId) || sessionId.includes('..')) {
    throw new ResumeError('会话编号只能包含字母、数字、下划线和连字符', 'SESSION_NOT_FOUND')
  }
}

/** Resolved path of `target` when it stays inside `root` after symlink resolution. */
export async function contained(root: string, target: string): Promise<string> {
  const rootReal = await realpath(root)
  const fileReal = await realpath(resolve(rootReal, target))
  const rel = relative(rootReal, fileReal)
  if (rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new ResumeError('会话文件超出配置的根目录', 'PATH_OUTSIDE_ROOT')
  }
  return fileReal
}
