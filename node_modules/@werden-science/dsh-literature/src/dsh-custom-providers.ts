import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export interface DshCustomModelSpec {
  readonly id: string
  readonly supportsVision: boolean
}

export interface DshCustomProviderSpec {
  readonly id: string
  readonly baseURL: string
  readonly apiKeyEnv: string
  readonly api: string
  readonly models: readonly DshCustomModelSpec[]
}

function resolveDshHomeDir(explicitDshHome?: string): string {
  const fromArg = explicitDshHome?.trim()
  if (fromArg) return fromArg
  const fromEnv = process.env.DSH_HOME?.trim()
  if (fromEnv) return fromEnv
  if (Boolean(process.env.VITEST) || ['test'].includes(process.env.NODE_ENV ?? '')) return ''
  const home = homedir()
  return home ? join(home, '.dsh') : ''
}

function unquoteYamlScalar(raw: string): string {
  const trimmed = raw.replace(/\s+#.*$/, '').trim()
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim()
  }
  return trimmed
}

/**
 * Lightweight zero-dependency reader for `llm-pi-ai` providers across both:
 *  - DSH 0.2.2-rc.5+ active profile `cordis.patch.yml` / `cordis.yml` (`- id: llm-pi-ai` -> `config:` -> `providers:`)
 *  - Legacy `<DSH_HOME>/settings.yaml` & migrated `<DSH_HOME>/settings.yaml.imported` (`llm-pi-ai:` -> `providers:`)
 */
export function parseDshPiAiProvidersYaml(yamlContent: string): DshCustomProviderSpec[] {
  // DSH also writes JSON arrays to cordis.patch.yml (JSON is valid YAML).
  const raw = yamlContent.trim()
  if (raw.startsWith('[') || raw.startsWith('{')) {
    let data: unknown
    try { data = JSON.parse(raw) } catch (error) {
      if (error instanceof SyntaxError) return []
      throw error
    }
    const rows = Array.isArray(data) ? data : []
    const providers: DshCustomProviderSpec[] = []
    for (const row of rows) {
      if (row?.disabled || (row?.id !== 'llm-pi-ai' && row?.name !== '@deepseek-ai/dsh-llm-pi-ai')) continue
      for (const [id, spec] of Object.entries(row.config?.providers ?? {})) {
        if (!spec || typeof spec !== 'object' || !('baseURL' in spec) || typeof spec.baseURL !== 'string') continue
        const api = 'api' in spec ? spec.api : 'openai-completions'
        const apiKeyEnv = 'apiKeyEnv' in spec ? spec.apiKeyEnv : ''
        if (typeof api !== 'string' || typeof apiKeyEnv !== 'string' || !spec.baseURL.trim()) continue
        const models: DshCustomModelSpec[] = []
        if ('models' in spec && Array.isArray(spec.models)) {
          for (const model of spec.models) {
            if (typeof model?.id === 'string' && model.id.trim()) {
              models.push({ id: model.id.trim(), supportsVision: Array.isArray(model.input) && model.input.includes('image') })
            }
          }
        }
        providers.push({ id, api, apiKeyEnv, baseURL: spec.baseURL.trim().replace(/\/+$/, ''), models })
      }
    }
    return providers
  }
  const lines = yamlContent.split(/\r?\n/)
  const out: DshCustomProviderSpec[] = []
  let inPiAi = false
  let pendingListEntry = false
  let providersIndent: number | null = null
  let current: {
    id: string
    baseURL: string
    apiKeyEnv: string
    api: string
    models: { id: string; supportsVision: boolean }[]
  } | null = null
  let activeModel: { id: string; supportsVision: boolean } | null = null

  const flushProvider = () => {
    if (activeModel && current) {
      current.models.push(activeModel)
      activeModel = null
    }
    if (current && current.id && current.baseURL) {
      out.push({
        id: current.id,
        baseURL: current.baseURL.replace(/\/+$/, ''),
        apiKeyEnv: current.apiKeyEnv,
        api: current.api || 'openai-completions',
        models: current.models,
      })
    }
    current = null
  }

  for (const rawLine of lines) {
    if (!rawLine.trim() || /^\s*#/.test(rawLine)) continue
    const indent = rawLine.match(/^ */)?.[0].length ?? 0
    const trimmed = rawLine.replace(/\s+#.*$/, '').trim()
    if (!trimmed) continue

    if (indent === 0) {
      flushProvider()
      providersIndent = null
      if (
        trimmed === 'llm-pi-ai:' ||
        /^-\s*(?:id|insert|name)\s*:\s*["']?(?:@deepseek-ai\/dsh-)?llm-pi-ai["']?$/.test(trimmed)
      ) {
        inPiAi = true
        pendingListEntry = false
      } else if (trimmed.startsWith('- ')) {
        inPiAi = false
        pendingListEntry = true
      } else {
        inPiAi = false
        pendingListEntry = false
      }
      continue
    }

    if (pendingListEntry && indent === 2 && /^(?:id|insert|name)\s*:\s*["']?(?:@deepseek-ai\/dsh-)?llm-pi-ai["']?$/.test(trimmed)) {
      inPiAi = true
      pendingListEntry = false
      continue
    }
    if (!inPiAi) continue

    if (providersIndent !== null && indent <= providersIndent) {
      flushProvider()
      providersIndent = null
    }

    if ((indent === 2 || indent === 4) && trimmed === 'providers:') {
      flushProvider()
      providersIndent = indent
      continue
    }
    if (providersIndent === null) continue

    if (indent === providersIndent + 2 && trimmed.endsWith(':')) {
      flushProvider()
      current = {
        id: unquoteYamlScalar(trimmed.slice(0, -1)),
        baseURL: '',
        apiKeyEnv: '',
        api: 'openai-completions',
        models: [],
      }
      continue
    }
    if (!current) continue

    if (indent === providersIndent + 4) {
      if (activeModel) {
        current.models.push(activeModel)
        activeModel = null
      }
      const kv = /^([A-Za-z0-9_-]+)\s*:\s*(.+)$/.exec(trimmed)
      if (kv) {
        const key = kv[1]!
        const val = unquoteYamlScalar(kv[2]!)
        if (key === 'baseURL') current.baseURL = val
        else if (key === 'apiKeyEnv') current.apiKeyEnv = val
        else if (key === 'api') current.api = val
      }
      continue
    }

    if (indent >= providersIndent + 6) {
      const modelStart = /^-\s*id\s*:\s*(.+)$/.exec(trimmed)
      if (modelStart) {
        if (activeModel) current.models.push(activeModel)
        activeModel = { id: unquoteYamlScalar(modelStart[1]!), supportsVision: false }
        continue
      }
      if (activeModel) {
        const inputMatch = /^input\s*:\s*\[([^\]]*)\]/.exec(trimmed)
        if (inputMatch && /\bimage\b/i.test(inputMatch[1]!)) {
          activeModel.supportsVision = true
        }
      }
    }
  }
  flushProvider()
  return out
}

function isIgnorableFsError(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | null)?.code
  return code === 'ENOENT' || code === 'ENOTDIR' || code === 'EACCES' || code === 'EPERM'
}

function readOptionalUtf8(filePath: string): string | null {
  if (!existsSync(filePath)) return null
  try {
    return readFileSync(filePath, 'utf8')
  } catch (err) {
    if (isIgnorableFsError(err)) return null
    throw err
  }
}

function listOptionalDir(dirPath: string): string[] {
  if (!existsSync(dirPath)) return []
  try {
    return readdirSync(dirPath)
  } catch (err) {
    if (isIgnorableFsError(err)) return []
    throw err
  }
}

function collectCandidateConfigFiles(dshHome: string, explicitProfileDir?: string): string[] {
  const candidates: string[] = []
  if (explicitProfileDir?.trim()) {
    candidates.push(join(explicitProfileDir.trim(), 'cordis.patch.yml'), join(explicitProfileDir.trim(), 'cordis.yml'))
  }
  const profilesRoot = join(dshHome, 'profiles')
  const names = listOptionalDir(profilesRoot)
  if (names.length > 0) {
    const rank = (name: string) => (name === 'desktop' ? 0 : name === 'default' ? 1 : 2)
    names.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
    for (const name of names) {
      candidates.push(join(profilesRoot, name, 'cordis.patch.yml'), join(profilesRoot, name, 'cordis.yml'))
    }
  }
  candidates.push(
    join(dshHome, 'settings.yaml'),
    join(dshHome, 'settings.yml'),
    join(dshHome, 'settings.yaml.imported'),
    join(dshHome, 'settings.yaml.imported.kept'),
  )
  return candidates
}

export function loadDshCustomProviders(explicitDshHome?: string, explicitProfileDir?: string): DshCustomProviderSpec[] {
  const dir = resolveDshHomeDir(explicitDshHome)
  if (!dir) return []
  const merged = new Map<string, DshCustomProviderSpec>()
  for (const filePath of collectCandidateConfigFiles(dir, explicitProfileDir)) {
    const raw = readOptionalUtf8(filePath)
    if (raw === null) continue
    for (const provider of parseDshPiAiProvidersYaml(raw)) {
      if ((!provider.api || provider.api === 'openai-completions') && !merged.has(provider.id)) {
        merged.set(provider.id, provider)
      }
    }
  }
  return [...merged.values()]
}

export function readDshDotEnvVar(varName: string, explicitDshHome?: string): string | undefined {
  const cleanName = varName.trim()
  if (!cleanName) return undefined
  const fromProcess = process.env[cleanName]?.trim()
  if (fromProcess) return fromProcess
  const dir = resolveDshHomeDir(explicitDshHome)
  if (!dir) return undefined
  const raw = readOptionalUtf8(join(dir, '.env'))
  if (raw === null) return undefined
  for (const line of raw.split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line)
    if (m?.[1] === cleanName) {
      const val = unquoteYamlScalar(m[2]!)
      if (val) return val
    }
  }
  return undefined
}
