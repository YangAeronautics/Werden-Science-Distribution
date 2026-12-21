import { execFile } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

export type TavottoExecutableSource = 'config' | 'path' | 'uv-tool' | 'pipx' | 'desktop-manifest' | 'missing'

export interface TavottoProbeResult {
  readonly installed: boolean
  readonly command: string | null
  readonly source: TavottoExecutableSource
  readonly version: string | null
  readonly desktopApp: string | null
  readonly degraded: boolean
  readonly reason: string
  readonly installHints: readonly string[]
}

const DEFAULT_INSTALL_HINTS: readonly string[] = [
  'uv tool install --python 3.12 "tavotto[worker]"',
  'pipx install "tavotto[worker]"',
  'pipx install "tavotto[worker]" --index-url https://mirrors.aliyun.com/pypi/simple/',
]

interface DesktopInstallManifest {
  readonly cli?: unknown
  readonly desktop?: unknown
}

function readDesktopManifest(platform: NodeJS.Platform = process.platform): {
  cli: string | null
  desktop: string | null
} {
  const candidates: string[] = []
  if (platform === 'win32') {
    const appData = process.env.APPDATA
    if (appData) candidates.push(join(appData, 'Tavotto', 'install.json'))
    candidates.push(join(homedir(), 'AppData', 'Roaming', 'Tavotto', 'install.json'))
  } else if (platform === 'darwin') {
    candidates.push(join(homedir(), 'Library', 'Application Support', 'Tavotto', 'install.json'))
  } else {
    const xdg = process.env.XDG_CONFIG_HOME
    if (xdg) candidates.push(join(xdg, 'Tavotto', 'install.json'))
    candidates.push(join(homedir(), '.config', 'Tavotto', 'install.json'))
  }

  for (const manifestPath of candidates) {
    if (!existsSync(manifestPath)) continue
    try {
      const parsed = JSON.parse(readFileSync(manifestPath, 'utf8')) as DesktopInstallManifest
      const cli = typeof parsed.cli === 'string' && parsed.cli.trim().length > 0 && existsSync(parsed.cli)
        ? parsed.cli
        : null
      const desktop = typeof parsed.desktop === 'string' && parsed.desktop.trim().length > 0 && existsSync(parsed.desktop)
        ? parsed.desktop
        : null
      if (cli || desktop) return { cli, desktop }
    } catch (error) {
      void error
    }
  }
  return { cli: null, desktop: null }
}

function knownUserBinCandidates(platform: NodeJS.Platform = process.platform): Array<{
  command: string
  source: TavottoExecutableSource
}> {
  const home = homedir()
  const exe = platform === 'win32' ? 'tavotto.exe' : 'tavotto'
  const out: Array<{ command: string; source: TavottoExecutableSource }> = [
    { command: join(home, '.local', 'bin', exe), source: 'uv-tool' },
  ]
  if (platform === 'win32') {
    const appData = process.env.APPDATA ?? join(home, 'AppData', 'Roaming')
    out.push(
      { command: join(appData, 'uv', 'tools', 'tavotto', 'Scripts', 'tavotto.exe'), source: 'uv-tool' },
      { command: join(home, '.local', 'pipx', 'venvs', 'tavotto', 'Scripts', 'tavotto.exe'), source: 'pipx' },
    )
  } else {
    out.push({ command: join(home, '.local', 'pipx', 'venvs', 'tavotto', 'bin', 'tavotto'), source: 'pipx' })
  }
  return out
}

function findOnPath(platform: NodeJS.Platform = process.platform): string | null {
  const rawPath = process.env.PATH ?? ''
  const sep = platform === 'win32' ? ';' : ':'
  const names = platform === 'win32' ? ['tavotto.exe', 'tavotto.cmd', 'tavotto'] : ['tavotto']
  for (const dir of rawPath.split(sep)) {
    const trimmed = dir.trim()
    if (!trimmed) continue
    for (const name of names) {
      const full = join(trimmed, name)
      if (existsSync(full)) return full
    }
  }
  return null
}

export function resolveTavottoCandidate(
  configuredCommand?: string,
  platform: NodeJS.Platform = process.platform,
): { command: string | null; source: TavottoExecutableSource; desktopApp: string | null } {
  const desktop = readDesktopManifest(platform)
  const trimmedConfig = configuredCommand?.trim() ?? ''
  if (trimmedConfig.length > 0) {
    return { command: trimmedConfig, source: 'config', desktopApp: desktop.desktop }
  }
  const onPath = findOnPath(platform)
  if (onPath) {
    return { command: onPath, source: 'path', desktopApp: desktop.desktop }
  }
  for (const candidate of knownUserBinCandidates(platform)) {
    if (existsSync(candidate.command)) {
      return { command: candidate.command, source: candidate.source, desktopApp: desktop.desktop }
    }
  }
  if (desktop.cli) {
    return { command: desktop.cli, source: 'desktop-manifest', desktopApp: desktop.desktop }
  }
  return { command: null, source: 'missing', desktopApp: desktop.desktop }
}

/**
 * Probe the local Tavotto installation by running `tavotto doctor --json`.
 * Never masks a missing or broken runtime as ready.
 */
export async function probeTavotto(
  options: {
    configuredCommand?: string
    signal?: AbortSignal
    timeoutMs?: number
    runDoctor?: (command: string, signal?: AbortSignal) => Promise<string>
  } = {},
): Promise<TavottoProbeResult> {
  options.signal?.throwIfAborted()
  const candidate = resolveTavottoCandidate(options.configuredCommand)
  if (!candidate.command) {
    return {
      installed: false,
      command: null,
      source: 'missing',
      version: null,
      desktopApp: candidate.desktopApp,
      degraded: true,
      reason: '本机尚未检测到 tavotto 可执行程序，请通过 uv 或 pipx 安装 tavotto[worker] 后重试。',
      installHints: DEFAULT_INSTALL_HINTS,
    }
  }

  const runDoctor =
    options.runDoctor ??
    (async (command: string, signal?: AbortSignal) => {
      const args = ['doctor', '--json']
      const isWinBatch = process.platform === 'win32' && /\.(?:cmd|bat)$/i.test(command)
      if (isWinBatch) {
        const quotedWinLine = `"${[command, ...args].map(part => `"${part.replace(/"/g, '""')}"`).join(' ')}"`
        const result = await execFileAsync(process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', quotedWinLine], {
          timeout: options.timeoutMs ?? 12_000,
          windowsHide: true,
          windowsVerbatimArguments: true,
          ...(signal ? { signal } : {}),
        })
        return result.stdout
      }
      const result = await execFileAsync(command, args, {
        timeout: options.timeoutMs ?? 12_000,
        windowsHide: true,
        ...(signal ? { signal } : {}),
      })
      return result.stdout
    })

  try {
    const stdout = await runDoctor(candidate.command, options.signal)
    const parsed = JSON.parse(stdout) as {
      ok?: unknown
      version?: unknown
      problems?: unknown
      manifest?: { desktop?: unknown }
    }
    const version = typeof parsed.version === 'string' && parsed.version.trim().length > 0 ? parsed.version : null
    const desktopApp =
      typeof parsed.manifest?.desktop === 'string' ? parsed.manifest.desktop : candidate.desktopApp
    const problems = Array.isArray(parsed.problems) ? parsed.problems.map(String) : []
    if (parsed.ok === false) {
      return {
        installed: true,
        command: candidate.command,
        source: candidate.source,
        version,
        desktopApp,
        degraded: true,
        reason: problems.length > 0 ? `Tavotto 体检发现问题：${problems.join('；')}` : 'Tavotto 体检未通过',
        installHints: DEFAULT_INSTALL_HINTS,
      }
    }
    return {
      installed: true,
      command: candidate.command,
      source: candidate.source,
      version,
      desktopApp,
      degraded: false,
      reason: '',
      installHints: DEFAULT_INSTALL_HINTS,
    }
  } catch (error) {
    if (options.signal?.aborted) throw error
    const rawMsg = error instanceof Error ? error.message : String(error)
    const stderr = error && typeof error === 'object' && 'stderr' in error && typeof (error as { stderr?: unknown }).stderr === 'string'
      ? (error as { stderr: string }).stderr.trim()
      : ''
    const detail = stderr || rawMsg
    const reason = /No module named ['"]?tavotto/i.test(detail)
      ? 'Tavotto 精修引擎尚未就绪（运行时缺少 tavotto 模块），静态成图预览不受影响；可点「精修」自动安装。'
      : `无法执行 Tavotto（${candidate.command}）：${detail.split(/\r?\n/).find(line => line.trim()) ?? rawMsg}`
    return {
      installed: false,
      command: candidate.command,
      source: candidate.source,
      version: null,
      desktopApp: candidate.desktopApp,
      degraded: true,
      reason,
      installHints: DEFAULT_INSTALL_HINTS,
    }
  }
}
