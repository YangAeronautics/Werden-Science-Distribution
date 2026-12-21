import { execFile } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

export interface Python311Probe {
  command: string
  ok311: boolean
  hasPlaywright: boolean
}

let cachedAutoPython: { command: string; hasPlaywright: boolean } | null = null

export function resetScansciPythonCache(): void {
  cachedAutoPython = null
}

function exeInEnvDir(envDir: string): string {
  return process.platform === 'win32' ? join(envDir, 'python.exe') : join(envDir, 'bin', 'python')
}

function safeReadLines(filePath: string): string[] {
  try {
    return readFileSync(filePath, 'utf8').split(/\r?\n/)
  } catch (_unreadable) {
    return []
  }
}

function safeReaddir(dirPath: string): string[] {
  try {
    return readdirSync(dirPath)
  } catch (_unreadable) {
    return []
  }
}

/** Discover candidate Python executables dynamically without hardcoding any machine-specific paths. */
export function discoverPython311Candidates(): string[] {
  const seen = new Set<string>()
  const pushIfFile = (candidate: string | undefined) => {
    const clean = candidate?.trim()
    if (!clean || seen.has(clean)) return
    if (clean.toLowerCase().includes('windowsapps')) return
    if (existsSync(clean)) seen.add(clean)
  }

  const envOverride = process.env.WERDEN_PYTHON?.trim()
  if (envOverride) pushIfFile(envOverride)

  const home = homedir()
  if (home) {
    // 1. Standard Conda environments registry (~/.conda/environments.txt)
    const envTxt = join(home, '.conda', 'environments.txt')
    if (existsSync(envTxt)) {
      for (const line of safeReadLines(envTxt)) {
        const dir = line.trim()
        if (!dir) continue
        pushIfFile(exeInEnvDir(dir))
        const subEnvs = join(dir, 'envs')
        if (existsSync(subEnvs)) {
          for (const sub of safeReaddir(subEnvs)) pushIfFile(exeInEnvDir(join(subEnvs, sub)))
        }
      }
    }

    // 2. DSH Desktop bundled Python 3.12 runtime (~/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/python)
    const dshHome = process.env.DSH_HOME?.trim() || join(home, '.dsh')
    pushIfFile(exeInEnvDir(join(dshHome, 'dsh-runtimes', 'dsh-primary-runtime', 'dependencies', 'python')))

    // 3. Common user-home Conda roots and their sub-environments
    for (const folder of ['miniconda3', 'anaconda3', 'miniforge3']) {
      const root = join(home, folder)
      pushIfFile(exeInEnvDir(root))
      const subEnvs = join(root, 'envs')
      if (existsSync(subEnvs)) {
        for (const sub of safeReaddir(subEnvs)) pushIfFile(exeInEnvDir(join(subEnvs, sub)))
      }
    }
  }

  // 4. Entries on PATH (including active Conda/venv directories)
  for (const entry of (process.env.PATH ?? '').split(process.platform === 'win32' ? ';' : ':')) {
    const dir = entry.trim()
    if (!dir) continue
    pushIfFile(join(dir, process.platform === 'win32' ? 'python.exe' : 'python3'))
    pushIfFile(join(dir, process.platform === 'win32' ? 'python.exe' : 'python'))
    if (dir.toLowerCase().endsWith('condabin') || dir.toLowerCase().endsWith('scripts')) {
      const base = dirname(dir)
      const subEnvs = join(base, 'envs')
      if (existsSync(subEnvs)) {
        for (const sub of safeReaddir(subEnvs)) pushIfFile(exeInEnvDir(join(subEnvs, sub)))
      }
    }
  }

  const list = [...seen]
  for (const bare of process.platform === 'win32' ? ['python'] : ['python3', 'python']) {
    if (!list.includes(bare)) list.push(bare)
  }
  return list
}

export async function probePython311(command: string): Promise<Python311Probe> {
  try {
    const code =
      "import sys, importlib.util as u; ok = int(sys.version_info >= (3, 11)); pw = int(u.find_spec('playwright') is not None); print(f'WERDEN_SCANSCI_PY:{ok}:{pw}')"
    const { stdout } = await execFileAsync(command, ['-I', '-B', '-c', code], {
      timeout: 3500,
      maxBuffer: 16 * 1024,
      windowsHide: true,
      shell: false,
    })
    const m = /WERDEN_SCANSCI_PY:(0|1):(0|1)/.exec(stdout)
    return { command, ok311: m?.[1] === '1', hasPlaywright: m?.[1] === '1' && m?.[2] === '1' }
  } catch (_probeFailed) {
    return { command, ok311: false, hasPlaywright: false }
  }
}

export async function resolveScansciPython(
  preferenceCommand: string | undefined,
  configuredCommand: string,
  requirePlaywright = false,
): Promise<string> {
  const pref = preferenceCommand?.trim()
  if (pref) return pref
  const cfg = configuredCommand.trim()
  if (cfg && cfg !== 'python') return cfg

  if (cachedAutoPython && (!requirePlaywright || cachedAutoPython.hasPlaywright)) {
    return cachedAutoPython.command
  }

  let first311: string | null = null
  for (const candidate of discoverPython311Candidates()) {
    const res = await probePython311(candidate)
    if (res.hasPlaywright) {
      cachedAutoPython = { command: candidate, hasPlaywright: true }
      return candidate
    }
    if (res.ok311 && !first311) first311 = candidate
  }

  if (first311) {
    cachedAutoPython = { command: first311, hasPlaywright: false }
    return first311
  }
  return cfg || 'python'
}
