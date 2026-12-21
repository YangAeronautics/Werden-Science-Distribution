/** Fixed relative paths only. Never treat an adapter id, environment setting, or stored locator as a path. */
export const historySources: readonly { id: string; name: string }[] = [
  ['claude', 'Claude Code'], ['codex', 'Codex'], ['deepseek', 'DeepSeek'],
  ['antigravity', 'Antigravity'], ['agy', 'Antigravity CLI (agy)'], ['gemini', 'Gemini CLI'],
  ['cursor', 'Cursor'], ['grok', 'Grok CLI'], ['grok-bot', 'Grok Bot'], ['copilot', 'GitHub Copilot'],
  ['openclaw', 'OpenClaw'], ['hermes', 'Hermes'], ['zcode', 'ZCode'], ['codebuddy', 'CodeBuddy'],
  ['codebuddy-cn', 'CodeBuddy CN'], ['workbuddy', 'WorkBuddy'], ['qwen', 'Qwen'], ['opencode', 'OpenCode'],
  ['kimi', 'Kimi'], ['pi', 'Pi'], ['qoder', 'Qoder'], ['qoder-cn', 'Qoder CN'], ['qoder-work', 'Qoder Work'],
  ['trae', 'Trae'], ['trae-cn', 'Trae CN'], ['devin', 'Devin'], ['glm', 'GLM'], ['minimax', 'MiniMax'],
  ['minimax-code', 'MiniMax Code'], ['ark', 'Ark'], ['kilo-code', 'Kilo Code'], ['mimocode', 'MiMo Code'],
  ['teleagent', 'TeleAgent'], ['omp', 'Oh My Pi'], ['droid', 'Droid'], ['cline', 'Cline'],
  ['roo-code', 'Roo Code'], ['goose', 'Goose'], ['workbuddy-ai', 'WorkBuddy AI'], ['openmausbot', 'OpenMausBot'],
].map(([id, name]) => ({ id: id!, name: name! }))

const uuid = '[a-fA-F0-9]{8}-(?:[a-fA-F0-9]{4}-){3}[a-fA-F0-9]{12}'
const rollout = new RegExp(`^rollout-.+?-(${uuid})(?:_([0-9]+))?\\.jsonl(?:\\.zst)?$`)
const claude = new RegExp(`^(${uuid})\\.jsonl$`)
const pi = new RegExp(`^.+_(${uuid})\\.jsonl$`)

export type Route = { roots: string[]; folders: RegExp[]; file: RegExp; minDepth?: number; database?: boolean }
const folder = /^(?!\.)[^\\/:]+$/
const year = /^\d{4}$/
const twoDigits = /^\d{2}$/
const jsonl = /^[\w-]+\.(?:jsonl|ndjson)$/
const projects = (...roots: string[]): Route => ({ roots, folders: [folder, folder], file: jsonl })
const cline = (...roots: string[]): Route => ({ roots, folders: [folder, folder], file: /^[\w-]+\.messages\.json$/ })
const db = (file: RegExp, ...roots: string[]): Route => ({ roots, folders: [], file, database: true })
export const routes = new Map<string, Route>([
  ['codex', { roots: ['.codex/sessions', '.codex/archived_sessions'], folders: [year, twoDigits, twoDigits], file: rollout }],
  ['claude', { roots: ['.claude/projects', '.config/claude/projects'], folders: [folder], file: claude, minDepth: 1 }],
  ['pi', { roots: ['.pi/agent/sessions'], folders: [folder], file: pi }],
  ['qoder', projects('.qoder/projects', 'AppData/Roaming/Qoder/projects', 'Library/Application Support/Qoder/projects')],
  ['qoder-cn', projects('.qoder-cn/projects', 'AppData/Roaming/QoderCN/projects', 'AppData/Roaming/Qoder CN/projects')],
  ['qoder-work', projects('.qoder-work/projects', 'AppData/Roaming/QoderWork/projects')],
  ['qwen', projects('.qwen/projects', 'AppData/Roaming/Qwen/projects', 'Library/Application Support/Qwen/projects')],
  ['workbuddy', projects('.workbuddy/projects', 'AppData/Roaming/WorkBuddy/projects')],
  ['workbuddy-ai', projects('.workbuddy-ai/projects', 'AppData/Roaming/WorkBuddy AI/projects')],
  ['codebuddy', projects('.codebuddy/projects', 'AppData/Roaming/CodeBuddy/projects')],
  ['codebuddy-cn', projects('.codebuddy-cn/projects', 'AppData/Roaming/CodeBuddyCN/projects')],
  ['grok', { roots: ['.grok/sessions', 'AppData/Roaming/Grok/sessions'], folders: [folder, folder], file: /^updates\.jsonl$/ }],
  ['copilot', { roots: ['.copilot/session-state'], folders: [folder], minDepth: 1, file: /^events\.jsonl$/ }],
  ['openclaw', { roots: ['.openclaw/agents', 'AppData/Roaming/openclaw/agents'], folders: [folder, /^sessions$/], file: jsonl, minDepth: 2 }],
  ['omp', projects('.omp/sessions', '.oh-my-pi/sessions')],
  ['droid', projects('.factory/sessions')],
  ['kimi', projects('.kimi/sessions')],
  ['cline', cline('.cline/data/sessions', '.cline/sessions', 'AppData/Roaming/Cline/sessions', 'Library/Application Support/Cline/sessions')],
  ['roo-code', cline('.roo-code/sessions', '.roocode/sessions', '.roo/sessions', 'AppData/Roaming/Roo Code/sessions')],
  ['gemini', { roots: ['.gemini/tmp'], folders: [folder, /^chats$/], minDepth: 2, file: /^session-[\w.-]+\.json$/ }],
  ['opencode', db(/^opencode\.db$/, '.local/share/opencode')],
  ['mimocode', db(/^opencode\.db$/, '.mimocode', '.local/share/mimocode')],
  ['teleagent', db(/^opencode\.db$/, '.teleagent', 'AppData/Roaming/TeleAgent')],
  ['zcode', db(/^db\.sqlite$/, '.zcode/cli/db')],
  ['hermes', db(/^state\.db$/, '.hermes', 'AppData/Local/hermes')],
  ['openmausbot', db(/^messages\.db$/, '.openmausbot')],
  ['goose', db(/^sessions\.db$/, '.local/share/goose/sessions', 'AppData/Roaming/Block/goose/sessions')],
])

export function unsupported(source: string): string {
  if (source === 'antigravity' || source === 'agy') return 'PRIVATE_LOG_UNSUPPORTED'
  if (source === 'cursor') return 'UNSUPPORTED_STORAGE'
  if (source === 'deepseek' || source === 'kilo-code') return 'UNVERIFIED_FORMAT'
  return historySources.some(item => item.id === source) ? 'NO_TRANSCRIPT' : 'SOURCE_UNSUPPORTED'
}
