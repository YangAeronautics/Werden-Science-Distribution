import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

const DIGUP_RELEASE = {
  win32_x64: {
    url: 'https://github.com/ARahim3/DigUp/releases/download/v0.7.0-beta.3/DigUp_0.7.0-beta.3_x64-setup.exe',
    sha256: '013ee9bdc08eb1256cb1b49b0ec11549ae7929f07536e18fbc14fe46d6059fe1',
    filename: 'DigUp_0.7.0-beta.3_x64-setup.exe',
  },
  linux_x64: {
    url: 'https://github.com/ARahim3/DigUp/releases/download/v0.7.0-beta.3/DigUp_0.7.0-beta.3_amd64.AppImage',
    sha256: 'f41d4a54b987371b22e5a26ae6fe4968d0e3c4fd7f63c6580441f257278cdb6f',
    filename: 'DigUp_0.7.0-beta.3_amd64.AppImage',
  },
} as const

function isRegularFile(filePath: string): boolean {
  try {
    return statSync(filePath).isFile()
  } catch (_missing) {
    return false
  }
}

function safeReaddir(dirPath: string): string[] {
  try {
    return readdirSync(dirPath)
  } catch (_unreadable) {
    return []
  }
}

function safeReadLines(filePath: string): string[] {
  try {
    return readFileSync(filePath, 'utf8').split(/\r?\n/)
  } catch (_unreadable) {
    return []
  }
}

export function discoverExecutable(baseName: string, extraDirs: readonly string[] = []): string | null {
  const exts = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : ['']
  const pathDirs = (process.env.PATH ?? '').split(process.platform === 'win32' ? ';' : ':').map(d => d.trim()).filter(Boolean)
  for (const dir of [...extraDirs, ...pathDirs]) {
    for (const ext of exts) {
      const candidate = join(dir, `${baseName}${ext}`)
      if (!candidate.toLowerCase().includes('windowsapps') && isRegularFile(candidate)) return candidate
    }
  }
  return null
}

async function runProcess(
  command: string,
  args: readonly string[],
  options: { signal: AbortSignal; env?: NodeJS.ProcessEnv; timeoutMs?: number; shell?: boolean },
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    options.signal.throwIfAborted()
    const child = spawn(command, [...args], {
      windowsHide: true,
      shell: options.shell ?? false,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: options.env ?? process.env,
    })
    let out = ''
    let err = ''
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      reject(new Error(`命令超时：${command}`))
    }, options.timeoutMs ?? 300_000)
    const onAbort = () => child.kill('SIGKILL')
    options.signal.addEventListener('abort', onAbort, { once: true })
    child.stdout?.on('data', (c: Buffer) => { if (out.length < 32_768) out += c.toString('utf8') })
    child.stderr?.on('data', (c: Buffer) => { if (err.length < 32_768) err += c.toString('utf8') })
    child.once('error', e => {
      clearTimeout(timer)
      options.signal.removeEventListener('abort', onAbort)
      reject(e)
    })
    child.once('close', code => {
      clearTimeout(timer)
      options.signal.removeEventListener('abort', onAbort)
      if (options.signal.aborted) reject(options.signal.reason ?? new DOMException('Aborted', 'AbortError'))
      else if (code === 0) resolve({ stdout: out, stderr: err })
      else reject(new Error(err.trim().slice(0, 240) || `退出码 ${code}`))
    })
  })
}

async function downloadVerifiedBytes(url: string, expectedSha256: string | null, signal: AbortSignal): Promise<Buffer> {
  const res = await fetch(url, { signal, redirect: 'follow' })
  if (!res.ok) throw new Error(`下载失败 HTTP ${res.status}`)
  const buf = Buffer.from(await res.arrayBuffer())
  if (expectedSha256) {
    const actual = createHash('sha256').update(buf).digest('hex')
    if (actual !== expectedSha256) throw new Error('下载产物 SHA-256 校验不匹配')
  }
  return buf
}

export async function scanOrProvisionPython(
  runtimesDir: string,
  configuredCmd: string | undefined,
  autoDownload: boolean,
  signal: AbortSignal,
): Promise<{ path: string | null; summary: string; detail: string; downloaded: boolean }> {
  const pyExe = (dir: string) => (process.platform === 'win32' ? join(dir, 'python.exe') : join(dir, 'bin', 'python'))
  const venvPy = process.platform === 'win32'
    ? join(runtimesDir, 'python-env', 'Scripts', 'python.exe')
    : join(runtimesDir, 'python-env', 'bin', 'python')
  const home = homedir()
  const candidates: string[] = []
  if (configuredCmd?.trim()) candidates.push(configuredCmd.trim())
  if (isRegularFile(venvPy)) candidates.push(venvPy)
  if (home) {
    const dshHome = process.env.DSH_HOME?.trim() || join(home, '.dsh')
    candidates.push(pyExe(join(dshHome, 'dsh-runtimes', 'dsh-primary-runtime', 'dependencies', 'python')))
    for (const line of safeReadLines(join(home, '.conda', 'environments.txt'))) {
      const d = line.trim()
      if (!d) continue
      candidates.push(pyExe(d))
      for (const sub of safeReaddir(join(d, 'envs'))) candidates.push(pyExe(join(d, 'envs', sub)))
    }
    for (const f of ['miniconda3', 'anaconda3', 'miniforge3']) {
      candidates.push(pyExe(join(home, f)))
      for (const sub of safeReaddir(join(home, f, 'envs'))) candidates.push(pyExe(join(home, f, 'envs', sub)))
    }
  }
  const pathPy = discoverExecutable(process.platform === 'win32' ? 'python' : 'python3')
  if (pathPy) candidates.push(pathPy)

  let base311: string | null = null
  for (const cmd of [...new Set(candidates)]) {
    if (!isRegularFile(cmd)) continue
    try {
      const code = "import sys,importlib.util as u;v=sys.version_info;print(f'PY:{int(v>=(3,11))}:{int(u.find_spec(\"fitz\") is not None)}:{int(u.find_spec(\"playwright\") is not None)}:{v.major}.{v.minor}')"
      const { stdout } = await execFileAsync(cmd, ['-I', '-B', '-c', code], { timeout: 4000, windowsHide: true })
      const m = /PY:(0|1):(0|1):(0|1):(\d+\.\d+)/.exec(stdout)
      if (m?.[1] === '1') {
        if (m[2] === '1' && m[3] === '1') {
          return { path: cmd, summary: `已自动就绪（Python ${m[4]} · 复用系统浏览器）`, detail: cmd, downloaded: false }
        }
        if (!base311) base311 = cmd
      }
    } catch (_probeErr) {
      continue
    }
  }
  if (!base311) return { path: null, summary: '未检测到 Python 3.11+', detail: '请安装 Python 3.11+ 或通过 DSH 桌面端运行。', downloaded: false }
  if (!autoDownload) return { path: base311, summary: '已发现 Python 3.11+（缺少 PDF 裁图或系统浏览器驱动包）', detail: base311, downloaded: false }

  const envDir = join(runtimesDir, 'python-env')
  const pipCache = join(runtimesDir, 'pip-cache')
  mkdirSync(pipCache, { recursive: true })
  if (!isRegularFile(venvPy)) {
    await runProcess(base311, ['-m', 'venv', envDir], { signal, timeoutMs: 120_000 })
  }
  await runProcess(venvPy, ['-m', 'pip', 'install', '--cache-dir', pipCache, 'pymupdf', 'playwright==1.61.0'], { signal, timeoutMs: 360_000 })
  return { path: venvPy, summary: '已自动补齐 Python 3.11+（PDF 裁图 & 系统浏览器驱动）', detail: venvPy, downloaded: true }
}

export async function scanOrProvisionDigupBinary(
  runtimesDir: string,
  configuredCmd: string | undefined,
  autoDownload: boolean,
  signal: AbortSignal,
): Promise<{ path: string | null; downloaded: boolean; detail: string }> {
  if (configuredCmd?.trim() && isRegularFile(configuredCmd.trim())) {
    return { path: configuredCmd.trim(), downloaded: false, detail: configuredCmd.trim() }
  }
  const home = homedir()
  const localApp = process.env.LOCALAPPDATA || (home ? join(home, 'AppData', 'Local') : '')
  const found = discoverExecutable('digup', [
    join(runtimesDir, 'digup', 'app'),
    join(runtimesDir, 'digup'),
    ...(localApp ? [join(localApp, 'Programs', 'DigUp'), join(localApp, 'DigUp')] : []),
    ...(home ? [join(home, '.local', 'bin'), join(home, '.cargo', 'bin')] : []),
  ])
  if (found) return { path: found, downloaded: false, detail: found }
  if (!autoDownload) return { path: null, downloaded: false, detail: '未找到 DigUp 可执行文件' }

  const key = `${process.platform}_${process.arch}` as keyof typeof DIGUP_RELEASE
  const asset = DIGUP_RELEASE[key]
  if (!asset) return { path: null, downloaded: false, detail: `当前平台 ${process.platform}/${process.arch} 暂无预编译包` }

  const stageDir = join(runtimesDir, 'digup')
  mkdirSync(stageDir, { recursive: true })
  const pkgPath = join(stageDir, asset.filename)
  const bytes = await downloadVerifiedBytes(asset.url, asset.sha256, signal)
  writeFileSync(pkgPath, bytes)
  if (process.platform === 'win32') {
    const appDir = join(stageDir, 'app')
    mkdirSync(appDir, { recursive: true })
    await runProcess(pkgPath, ['/S', `/D=${appDir}`], { signal, timeoutMs: 180_000 })
    const exe = discoverExecutable('digup', [appDir]) ?? discoverExecutable('DigUp', [appDir])
    return { path: exe, downloaded: Boolean(exe), detail: exe ?? 'DigUp 安装包已解压但未找到可执行文件' }
  }
  chmodSync(pkgPath, 0o755)
  return { path: pkgPath, downloaded: true, detail: pkgPath }
}

export async function scanOrProvisionNpmCli(
  runtimesDir: string,
  binaryName: 'claude' | 'codex',
  pkgSpec: string,
  configuredCmd: string | undefined,
  autoDownload: boolean,
  signal: AbortSignal,
): Promise<{ path: string | null; downloaded: boolean; detail: string }> {
  if (configuredCmd?.trim() && isRegularFile(configuredCmd.trim())) {
    return { path: configuredCmd.trim(), downloaded: false, detail: configuredCmd.trim() }
  }
  const home = homedir()
  const appData = process.env.APPDATA || (home ? join(home, 'AppData', 'Roaming') : '')
  const managedBin = join(runtimesDir, 'npm-cli', 'node_modules', '.bin')
  const found = discoverExecutable(binaryName, [
    managedBin,
    ...(appData ? [join(appData, 'npm')] : []),
    ...(home ? [join(home, '.npm-global', 'bin'), join(home, '.local', 'bin')] : []),
  ])
  if (found) return { path: found, downloaded: false, detail: found }
  if (!autoDownload) return { path: null, downloaded: false, detail: `未检测到 ${binaryName}` }

  const prefixDir = join(runtimesDir, 'npm-cli')
  const cacheDir = join(runtimesDir, 'npm-cache')
  mkdirSync(prefixDir, { recursive: true })
  mkdirSync(cacheDir, { recursive: true })
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm'
  await runProcess(npmCmd, ['install', '--prefix', prefixDir, '--cache', cacheDir, '--no-audit', '--no-fund', pkgSpec], {
    signal,
    timeoutMs: 240_000,
    shell: process.platform === 'win32',
    env: { ...process.env, npm_config_cache: cacheDir },
  })
  const installed = discoverExecutable(binaryName, [managedBin, prefixDir])
  return { path: installed, downloaded: Boolean(installed), detail: installed ?? `${pkgSpec} 安装后未找到可执行入口` }
}

export async function scanOrProvisionLean(
  runtimesDir: string,
  configuredCmd: string | undefined,
  autoDownload: boolean,
  signal: AbortSignal,
): Promise<{ path: string | null; downloaded: boolean; detail: string }> {
  if (configuredCmd?.trim() && isRegularFile(configuredCmd.trim())) {
    return { path: configuredCmd.trim(), downloaded: false, detail: configuredCmd.trim() }
  }
  const home = homedir()
  const managedElan = join(runtimesDir, 'elan')
  const elanBins = [
    join(managedElan, 'bin'),
    ...(home ? [join(home, '.elan', 'bin')] : []),
  ]
  const found = discoverExecutable('lean', elanBins) ?? discoverExecutable('lake', elanBins)
  if (found) return { path: found, downloaded: false, detail: found }
  if (!autoDownload) return { path: null, downloaded: false, detail: '未检测到 Lean 4 / Lake' }

  mkdirSync(managedElan, { recursive: true })
  if (process.platform !== 'win32') {
    const scriptPath = join(managedElan, 'elan-init.sh')
    writeFileSync(scriptPath, await downloadVerifiedBytes('https://raw.githubusercontent.com/leanprover/elan/master/elan-init.sh', null, signal))
    chmodSync(scriptPath, 0o755)
    await runProcess(scriptPath, ['-y', '--no-modify-path', '--default-toolchain', 'stable'], {
      signal,
      timeoutMs: 360_000,
      env: { ...process.env, ELAN_HOME: managedElan },
    })
  } else {
    const ps = `$ErrorActionPreference='Stop'; $zip='${join(managedElan, 'elan.zip').replace(/'/g, "''")}'; Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/leanprover/elan/releases/latest/download/elan-x86_64-pc-windows-msvc.zip' -OutFile $zip; Expand-Archive -Force -Path $zip -DestinationPath '${join(managedElan, 'init').replace(/'/g, "''")}'`
    const pwsh = discoverExecutable('powershell', [join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0')]) ?? 'powershell.exe'
    await runProcess(pwsh, ['-NoProfile', '-Command', ps], { signal, timeoutMs: 240_000 })
    const elanInit = join(managedElan, 'init', 'elan-init.exe')
    await runProcess(elanInit, ['-y', '--no-modify-path', '--default-toolchain', 'stable'], {
      signal,
      timeoutMs: 360_000,
      env: { ...process.env, ELAN_HOME: managedElan },
    })
  }
  const installed =
    discoverExecutable('lean', [join(managedElan, 'bin')]) ??
    discoverExecutable('lake', [join(managedElan, 'bin')])
  return { path: installed, downloaded: Boolean(installed), detail: installed ?? 'Elan 安装完成但未找到 lean' }
}
