import { execFile } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { FigureStudioError } from './errors.ts'

const execFileAsync = promisify(execFile)

/**
 * Official PyPI package, pinned to the release whose `--desktop-sidecar`
 * handshake was verified against this plugin. The wheel stays out of the
 * MIT tree; the first launch installs this unmodified requirement into the
 * user's data directory.
 */
export const PINNED_TAVOTTO_SPEC = 'tavotto[worker]==0.21.3'

const STAMP_NAME = 'install-stamp.json'
const DEFAULT_PROVISION_TIMEOUT_MS = 8 * 60 * 1000
const PYTHON_CANDIDATES = ['python3.12', 'python3.13', 'python3.11', 'python3.14', 'python3.10', 'python3', 'python'] as const

export interface CommandResult {
  stdout: string
  stderr: string
}

export type CommandRunner = (
  file: string,
  args: readonly string[],
  options: { timeout?: number; signal?: AbortSignal; cwd?: string },
) => Promise<CommandResult>

export interface InstallStamp {
  spec: string
  layout: 'venv' | 'target'
  command: string
  python: string
  werdenPlot: string | null
}

export interface ProvisionRuntimeOptions {
  runtimeDir: string
  spec?: string
  werdenPlotDir?: string | null
  signal?: AbortSignal
  timeoutMs?: number
  force?: boolean
  exec?: CommandRunner
  pythonCandidates?: readonly string[]
}

export interface ProvisionRuntimeResult {
  command: string
  python: string
  layout: 'venv' | 'target'
  reused: boolean
  werdenPlot: string | null
}

export function assertTavottoSpec(spec: string): string {
  const trimmed = spec.trim()
  if (!/^tavotto\[worker\]==\d+\.\d+\.\d+$/.test(trimmed)) {
    throw new FigureStudioError(
      `Tavotto 安装规格不合法：${trimmed || '(空)'}。只接受 tavotto[worker]==x.y.z。`,
      'TAVOTTO_SPEC_INVALID',
    )
  }
  return trimmed
}

export function readInstallStamp(runtimeDir: string): InstallStamp | null {
  const path = join(runtimeDir, STAMP_NAME)
  if (!existsSync(path)) return null
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as Partial<InstallStamp>
    if (
      (parsed.layout !== 'venv' && parsed.layout !== 'target') ||
      typeof parsed.command !== 'string' ||
      typeof parsed.python !== 'string' ||
      typeof parsed.spec !== 'string'
    ) {
      return null
    }
    return {
      spec: parsed.spec,
      layout: parsed.layout,
      command: parsed.command,
      python: parsed.python,
      werdenPlot: typeof parsed.werdenPlot === 'string' && parsed.werdenPlot.length > 0 ? parsed.werdenPlot : null,
    }
  } catch (error) {
    void error
    return null
  }
}

export function venvPaths(runtimeDir: string, platform: NodeJS.Platform = process.platform): {
  python: string
  command: string
} {
  if (platform === 'win32') {
    return {
      python: join(runtimeDir, 'venv', 'Scripts', 'python.exe'),
      command: join(runtimeDir, 'venv', 'Scripts', 'tavotto.exe'),
    }
  }
  return {
    python: join(runtimeDir, 'venv', 'bin', 'python'),
    command: join(runtimeDir, 'venv', 'bin', 'tavotto'),
  }
}

export function renderTargetLauncher(
  python: string,
  siteDir: string,
  platform: NodeJS.Platform = process.platform,
): { filename: string; contents: string } {
  if (platform === 'win32') {
    return {
      filename: 'tavotto.cmd',
      // Switch cmd.exe to UTF-8 before expanding non-ASCII paths (e.g. CJK workspaces on CP936 Windows),
      // and prepend %~dp0..\site (pure ASCII, Win32 Unicode resolved) as a codepage-immune fallback.
      contents: [
        '@echo off',
        'setlocal',
        'chcp 65001 >nul 2>&1',
        'set "PYTHONUTF8=1"',
        `set "PYTHONPATH=%~dp0..\\site;${siteDir}"`,
        `"${python}" -m tavotto %*`,
        '',
      ].join('\r\n'),
    }
  }
  const pythonLiteral = JSON.stringify(python)
  const siteLiteral = JSON.stringify(siteDir)
  return {
    filename: 'tavotto',
    contents: `#!/usr/bin/env python3
import json, os, sys
PYTHON = json.loads(${JSON.stringify(pythonLiteral)})
SITE = json.loads(${JSON.stringify(siteLiteral)})
os.environ["PYTHONPATH"] = SITE + os.pathsep + os.environ.get("PYTHONPATH", "")
os.execv(PYTHON, [PYTHON, "-m", "tavotto", *sys.argv[1:]])
`,
  }
}

function writeStamp(runtimeDir: string, stamp: InstallStamp): void {
  const path = join(runtimeDir, STAMP_NAME)
  const tmp = `${path}.tmp`
  writeFileSync(tmp, `${JSON.stringify(stamp, null, 2)}\n`, 'utf8')
  renameSync(tmp, path)
}

function tail(text: string): string {
  const trimmed = text.replace(/\s+/g, ' ').trim()
  if (!trimmed) return ''
  return trimmed.length > 400 ? trimmed.slice(-400) : trimmed
}

async function defaultRun(
  file: string,
  args: readonly string[],
  options: { timeout?: number; signal?: AbortSignal; cwd?: string },
): Promise<CommandResult> {
  const result = await execFileAsync(file, [...args], {
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 8 * 1024 * 1024,
    env: { ...process.env, PYTHONUTF8: '1', PIP_DISABLE_PIP_VERSION_CHECK: '1' },
    ...(options.timeout !== undefined ? { timeout: options.timeout } : {}),
    ...(options.signal ? { signal: options.signal } : {}),
    ...(options.cwd ? { cwd: options.cwd } : {}),
  })
  return { stdout: result.stdout, stderr: result.stderr }
}

async function runChecked(
  exec: CommandRunner,
  file: string,
  args: readonly string[],
  options: { timeout?: number; signal?: AbortSignal; cwd?: string },
  failureCode: string,
  failureMessage: string,
): Promise<CommandResult> {
  try {
    options.signal?.throwIfAborted()
    return await exec(file, args, options)
  } catch (error) {
    if (options.signal?.aborted) throw error
    const stderr = error instanceof Error && 'stderr' in error ? String((error as { stderr?: unknown }).stderr ?? '') : ''
    const stdout = error instanceof Error && 'stdout' in error ? String((error as { stdout?: unknown }).stdout ?? '') : ''
    const detail = tail(`${stderr} ${stdout} ${error instanceof Error ? error.message : String(error)}`)
    throw new FigureStudioError(`${failureMessage}${detail ? `：${detail}` : ''}`, failureCode, { cause: error })
  }
}

async function findPython(
  exec: CommandRunner,
  candidates: readonly string[],
  signal: AbortSignal | undefined,
  timeoutMs: number,
): Promise<string> {
  const script = 'import sys; print(sys.executable); raise SystemExit(0 if (3, 10) <= sys.version_info[:2] < (3, 15) else 3)'
  for (const candidate of candidates) {
    signal?.throwIfAborted()
    try {
      const result = await exec(candidate, ['-c', script], {
        timeout: Math.min(timeoutMs, 15_000),
        ...(signal ? { signal } : {}),
      })
      const executable = result.stdout.trim().split(/\r?\n/).at(-1)?.trim() ?? ''
      if (executable.length > 0) return executable
    } catch (error) {
      if (signal?.aborted) throw error
    }
  }
  throw new FigureStudioError(
    '没有找到可用于 Tavotto 的 Python（需要 3.10–3.14）。装好解释器后重新打开这个页签即可。',
    'TAVOTTO_PYTHON_MISSING',
  )
}

function stageWerdenPlot(plotDir: string, runtimeDir: string): string {
  const dest = join(runtimeDir, 'werden-plot-src')
  rmSync(dest, { recursive: true, force: true })
  cpSync(plotDir, dest, {
    recursive: true,
    filter(source) {
      if (source === plotDir) return true
      const name = basename(source)
      return name !== 'previews' && name !== 'tests' && name !== 'build' && name !== '__pycache__' && name !== '.pytest_cache' && !name.endsWith('.egg-info')
    },
  })
  return dest
}

async function pipInstall(
  exec: CommandRunner,
  python: string,
  pipArgs: readonly string[],
  signal: AbortSignal | undefined,
  timeoutMs: number,
): Promise<void> {
  const label = pipArgs.filter(arg => !arg.startsWith('-')).at(-1) ?? 'tavotto'
  await runChecked(
    exec,
    python,
    ['-m', 'pip', 'install', '--disable-pip-version-check', ...pipArgs],
    { timeout: timeoutMs, ...(signal ? { signal } : {}) },
    'TAVOTTO_PROVISION_FAILED',
    `安装 ${label} 失败`,
  )
}

export async function provisionTavottoRuntime(options: ProvisionRuntimeOptions): Promise<ProvisionRuntimeResult> {
  options.signal?.throwIfAborted()
  const spec = assertTavottoSpec(options.spec ?? PINNED_TAVOTTO_SPEC)
  const requestedPlot = options.werdenPlotDir ? resolve(options.werdenPlotDir) : null
  const plotDir =
    requestedPlot && existsSync(join(requestedPlot, 'pyproject.toml')) ? requestedPlot : null
  const exec = options.exec ?? defaultRun
  const timeoutMs = options.timeoutMs ?? DEFAULT_PROVISION_TIMEOUT_MS
  mkdirSync(options.runtimeDir, { recursive: true })

  const existing = readInstallStamp(options.runtimeDir)
  if (
    !options.force &&
    existing &&
    existing.spec === spec &&
    existing.werdenPlot === plotDir &&
    existsSync(existing.command)
  ) {
    return { ...existing, reused: true }
  }

  if (
    !options.force &&
    existing &&
    existing.spec === spec &&
    existsSync(existing.command) &&
    plotDir &&
    existing.werdenPlot !== plotDir
  ) {
    const stagedPlot = stageWerdenPlot(plotDir, options.runtimeDir)
    const pipArgs = existing.layout === 'target' ? ['--target', join(options.runtimeDir, 'site'), stagedPlot] : [stagedPlot]
    await pipInstall(exec, existing.python, pipArgs, options.signal, timeoutMs)
    const stamp: InstallStamp = { ...existing, werdenPlot: plotDir }
    writeStamp(options.runtimeDir, stamp)
    return { ...stamp, reused: false }
  }

  const python = await findPython(
    exec,
    options.pythonCandidates ?? PYTHON_CANDIDATES,
    options.signal,
    timeoutMs,
  )
  const venv = venvPaths(options.runtimeDir)
  let layout: InstallStamp['layout'] = 'venv'
  let command = venv.command
  let runtimePython = venv.python

  try {
    await runChecked(
      exec,
      python,
      ['-m', 'venv', join(options.runtimeDir, 'venv')],
      { timeout: timeoutMs, ...(options.signal ? { signal: options.signal } : {}) },
      'TAVOTTO_PROVISION_FAILED',
      '创建 Tavotto 虚拟环境失败',
    )
    await runChecked(
      exec,
      venv.python,
      ['-m', 'pip', 'install', '--disable-pip-version-check', '--upgrade', 'pip'],
      { timeout: timeoutMs, ...(options.signal ? { signal: options.signal } : {}) },
      'TAVOTTO_PROVISION_FAILED',
      '升级虚拟环境中的 pip 失败',
    )
    await pipInstall(exec, venv.python, [spec], options.signal, timeoutMs)
    if (plotDir) await pipInstall(exec, venv.python, [stageWerdenPlot(plotDir, options.runtimeDir)], options.signal, timeoutMs)
  } catch (venvError) {
    if (options.signal?.aborted) throw venvError
    if (venvError instanceof FigureStudioError && venvError.code === 'TAVOTTO_PYTHON_MISSING') throw venvError
    layout = 'target'
    const siteDir = join(options.runtimeDir, 'site')
    mkdirSync(siteDir, { recursive: true })
    try {
      await pipInstall(exec, python, ['--target', siteDir, spec], options.signal, timeoutMs)
      if (plotDir) await pipInstall(exec, python, ['--target', siteDir, stageWerdenPlot(plotDir, options.runtimeDir)], options.signal, timeoutMs)
    } catch (targetError) {
      if (options.signal?.aborted) throw targetError
      const first = venvError instanceof Error ? venvError.message : String(venvError)
      const second = targetError instanceof Error ? targetError.message : String(targetError)
      throw new FigureStudioError(`${second}（虚拟环境路径也失败了：${first}）`, 'TAVOTTO_PROVISION_FAILED', {
        cause: targetError,
      })
    }
    const launcher = renderTargetLauncher(python, siteDir)
    const launcherPath = join(options.runtimeDir, 'bin', launcher.filename)
    mkdirSync(dirname(launcherPath), { recursive: true })
    writeFileSync(launcherPath, launcher.contents, 'utf8')
    if (process.platform !== 'win32') chmodSync(launcherPath, 0o755)
    command = launcherPath
    runtimePython = python
  }

  if (!existsSync(command)) {
    throw new FigureStudioError(
      `Tavotto 安装过程结束，但没有找到可执行文件：${command}`,
      'TAVOTTO_PROVISION_FAILED',
    )
  }

  const stamp: InstallStamp = {
    spec,
    layout,
    command,
    python: runtimePython,
    werdenPlot: plotDir,
  }
  writeStamp(options.runtimeDir, stamp)
  return { ...stamp, reused: false }
}

export function locateWerdenPlotSource(moduleUrl: string = import.meta.url): string | null {
  const here = dirname(fileURLToPath(moduleUrl))
  const candidates = [
    resolve(here, '..', 'python', 'werden_plot'),
    resolve(process.cwd(), 'packages', 'experiment', 'figure-studio', 'python', 'werden_plot'),
  ]
  for (const dir of candidates) {
    if (existsSync(join(dir, 'pyproject.toml')) && existsSync(join(dir, 'src', 'werden_plot', '__init__.py'))) {
      return dir
    }
  }
  return null
}
