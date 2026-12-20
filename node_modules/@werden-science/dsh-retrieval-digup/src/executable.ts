import { existsSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { posix, win32 } from 'node:path'

export interface ResolveDigupExecutableOptions {
  readonly preference?: string | undefined
  readonly platform?: NodeJS.Platform
  readonly env?: NodeJS.ProcessEnv
  readonly home?: string
  readonly exists?: (path: string) => boolean
}

function defaultExists(filePath: string): boolean {
  try {
    return existsSync(filePath) && statSync(filePath).isFile()
  } catch (cause) {
    const code = (cause as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'EACCES' || code === 'EPERM') return false
    throw cause
  }
}

function existsOnPath(
  command: string,
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
  exists: (path: string) => boolean,
): boolean {
  const pathEnv = env.PATH ?? env.Path ?? ''
  if (!pathEnv) return false
  const pathJoin = platform === 'win32' ? win32.join : posix.join
  const dirs = pathEnv.split(platform === 'win32' ? ';' : ':').filter(Boolean)
  const hasExt = /\.[a-z0-9]+$/i.test(command)
  const exts = platform === 'win32' && !hasExt
    ? (env.PATHEXT ?? '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean)
    : ['']
  const candidates = exts.length > 0 ? exts : ['']
  for (const dir of dirs) {
    for (const ext of candidates) {
      if (exists(pathJoin(dir, `${command}${ext}`))) return true
    }
  }
  return false
}

function standardDigupPaths(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, home: string): string[] {
  const paths: string[] = []
  if (platform === 'win32') {
    const localAppData = env.LOCALAPPDATA?.trim()
    if (localAppData) paths.push(win32.join(localAppData, 'DigUp', 'helper', 'digup.exe'))
    if (home.trim()) paths.push(win32.join(home, 'AppData', 'Local', 'DigUp', 'helper', 'digup.exe'))
  } else if (platform === 'darwin') {
    paths.push('/Applications/DigUp.app/Contents/MacOS/digup')
    if (home.trim()) paths.push(posix.join(home, 'Library', 'Application Support', 'DigUp', 'helper', 'digup'))
  }
  return [...new Set(paths)]
}

/**
 * Resolve the DigUp CLI executable path with strict precedence:
 * 1. Explicit user preference (`ws.preferences.digupCommand`), verbatim.
 * 2. Non-default configured executable (`config.executable !== 'digup'`), verbatim.
 * 3. Bare `'digup'` if resolvable on `PATH`.
 * 4. Standard platform install paths (Windows `%LOCALAPPDATA%\DigUp\helper\digup.exe`, macOS app/helper).
 * 5. Fallback to `'digup'`.
 */
export function resolveDefaultDigupExecutable(
  configured?: string,
  options: ResolveDigupExecutableOptions = {},
): string {
  const pref = options.preference?.trim()
  if (pref) return pref

  const trimmedConfigured = configured?.trim()
  if (trimmedConfigured && trimmedConfigured !== 'digup') return trimmedConfigured

  const platform = options.platform ?? process.platform
  const env = options.env ?? process.env
  const home = options.home ?? homedir()
  const exists = options.exists ?? defaultExists

  if (existsOnPath('digup', platform, env, exists)) return 'digup'

  for (const candidate of standardDigupPaths(platform, env, home)) {
    if (exists(candidate)) return candidate
  }

  return 'digup'
}
