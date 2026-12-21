/**
 * 智能体客户端品牌目录（registry:lib）。
 *
 * 只描述「是谁」——id、显示名、厂牌、形态与单字标记。
 * 图形本身在 `agent-brand-marks.ts`（带归属说明的官方标记）；本文件只保留
 * 未收录 id 的自绘单字所需字段（tone 映射到 var(--chart-1..5)、shape、monogram）。
 */

export type AgentBrandCategory = "cli" | "ide" | "desktop" | "cloud"
export type AgentBrandTone = 1 | 2 | 3 | 4 | 5
export type AgentBrandShape = "circle" | "squircle" | "shield" | "hex"

export interface AgentBrand {
  id: string
  /** 客户端自己的名字 */
  name: string
  /** 窄位（chip、图例）用的短名 */
  short: string
  /** 厂牌：同厂多客户端共享，用于分组与配色稳定性 */
  vendor: string
  category: AgentBrandCategory
  /** 1..5，映射到 --chart-1..5，不代表官方品牌色 */
  tone: AgentBrandTone
  shape: AgentBrandShape
  /** 单字标记，1–2 字符 */
  monogram: string
  /** 搜索用的别名（历史 id、厂牌俗称） */
  aliases?: readonly string[]
}

export const AGENT_BRAND_CATEGORIES: readonly AgentBrandCategory[] = [
  "cli",
  "ide",
  "desktop",
  "cloud",
]

export const AGENT_BRAND_CATEGORY_LABEL: Record<AgentBrandCategory, string> = {
  cli: "命令行",
  ide: "编辑器",
  desktop: "桌面端",
  cloud: "云端",
}

/**
 * 36 个客户端，顺序沿用 Agent HUD `agents/src/agent.rs` 的 ALL 列表，
 * 这样统计页、设置页和本组件库的排序天然一致。
 */
export const AGENT_BRANDS = [
  { id: "claude", name: "Claude Code", short: "Claude", vendor: "Anthropic", category: "cli", tone: 1, shape: "hex", monogram: "CL", aliases: ["claude-code", "anthropic"] },
  { id: "codex", name: "Codex", short: "Codex", vendor: "OpenAI", category: "cli", tone: 2, shape: "hex", monogram: "CX", aliases: ["openai-codex"] },
  { id: "deepseek", name: "DeepSeek", short: "DeepSeek", vendor: "DeepSeek", category: "cli", tone: 5, shape: "hex", monogram: "DS", aliases: ["dsh", "dsh-native"] },
  { id: "antigravity", name: "Antigravity", short: "Antigravity", vendor: "Google", category: "ide", tone: 3, shape: "squircle", monogram: "AG", aliases: ["agy"] },
  { id: "cursor", name: "Cursor", short: "Cursor", vendor: "Anysphere", category: "ide", tone: 4, shape: "squircle", monogram: "CU" },
  { id: "grok-cli", name: "Grok CLI", short: "Grok CLI", vendor: "xAI", category: "cli", tone: 4, shape: "hex", monogram: "GK", aliases: ["grok"] },
  { id: "grok-bot", name: "Grok Bot", short: "Grok Bot", vendor: "xAI", category: "cloud", tone: 4, shape: "shield", monogram: "GB" },
  { id: "copilot", name: "GitHub Copilot", short: "Copilot", vendor: "GitHub", category: "ide", tone: 2, shape: "squircle", monogram: "CP", aliases: ["gh-copilot"] },
  { id: "openclaw", name: "OpenClaw", short: "OpenClaw", vendor: "OpenClaw", category: "desktop", tone: 1, shape: "circle", monogram: "OW" },
  { id: "hermes", name: "Hermes", short: "Hermes", vendor: "Nous Research", category: "cli", tone: 5, shape: "hex", monogram: "HR" },
  { id: "zcode", name: "ZCode", short: "ZCode", vendor: "Z.ai", category: "desktop", tone: 3, shape: "circle", monogram: "ZC" },
  { id: "codebuddy", name: "CodeBuddy", short: "CodeBuddy", vendor: "Tencent", category: "ide", tone: 3, shape: "squircle", monogram: "CB" },
  { id: "codebuddy-cn", name: "CodeBuddy CN", short: "CodeBuddy CN", vendor: "Tencent", category: "ide", tone: 3, shape: "squircle", monogram: "BC" },
  { id: "workbuddy", name: "WorkBuddy", short: "WorkBuddy", vendor: "Tencent", category: "desktop", tone: 3, shape: "circle", monogram: "WB" },
  { id: "qwen", name: "Qwen Code", short: "Qwen", vendor: "Alibaba", category: "cli", tone: 5, shape: "hex", monogram: "QW", aliases: ["qwen-code", "tongyi"] },
  { id: "opencode", name: "OpenCode", short: "OpenCode", vendor: "SST", category: "cli", tone: 1, shape: "hex", monogram: "OC" },
  { id: "kimi", name: "Kimi", short: "Kimi", vendor: "Moonshot", category: "cli", tone: 4, shape: "hex", monogram: "KM", aliases: ["kimi-code", "moonshot"] },
  { id: "pi", name: "Pi", short: "Pi", vendor: "Pi", category: "cli", tone: 2, shape: "hex", monogram: "PI" },
  { id: "qoder", name: "Qoder", short: "Qoder", vendor: "Alibaba", category: "ide", tone: 5, shape: "squircle", monogram: "QD" },
  { id: "qoder-cn", name: "Qoder CN", short: "Qoder CN", vendor: "Alibaba", category: "ide", tone: 5, shape: "squircle", monogram: "QC" },
  { id: "qoder-work", name: "QoderWork", short: "QoderWork", vendor: "Alibaba", category: "desktop", tone: 5, shape: "circle", monogram: "QK", aliases: ["qoderwork"] },
  { id: "trae", name: "TRAE", short: "TRAE", vendor: "ByteDance", category: "ide", tone: 3, shape: "squircle", monogram: "TR" },
  { id: "trae-cn", name: "TRAE CN", short: "TRAE CN", vendor: "ByteDance", category: "ide", tone: 3, shape: "squircle", monogram: "TC" },
  { id: "devin", name: "Devin", short: "Devin", vendor: "Cognition", category: "cloud", tone: 1, shape: "shield", monogram: "DV" },
  { id: "glm", name: "GLM", short: "GLM", vendor: "Z.ai", category: "cli", tone: 3, shape: "hex", monogram: "GL", aliases: ["zhipu", "z-ai"] },
  { id: "minimax", name: "MiniMax", short: "MiniMax", vendor: "MiniMax", category: "cli", tone: 2, shape: "hex", monogram: "MM" },
  { id: "minimax-code", name: "MiniMax Code", short: "MiniMax Code", vendor: "MiniMax", category: "desktop", tone: 2, shape: "circle", monogram: "MC", aliases: ["mcode"] },
  { id: "ark", name: "Volcengine Ark", short: "Ark", vendor: "ByteDance", category: "cli", tone: 4, shape: "hex", monogram: "AK", aliases: ["volcengine", "doubao"] },
  { id: "kilo", name: "Kilo Code", short: "Kilo", vendor: "Kilo", category: "ide", tone: 4, shape: "squircle", monogram: "KL" },
  { id: "mimo-code", name: "MiMo Code", short: "MiMo", vendor: "Xiaomi", category: "ide", tone: 1, shape: "squircle", monogram: "MO", aliases: ["mimocode"] },
  { id: "teleagent", name: "TeleAgent", short: "TeleAgent", vendor: "TeleAI", category: "cloud", tone: 5, shape: "shield", monogram: "TA" },
  { id: "oh-my-pi", name: "Oh My Pi", short: "Oh My Pi", vendor: "Pi", category: "cli", tone: 2, shape: "hex", monogram: "OH", aliases: ["omp"] },
  { id: "droid", name: "Factory Droid", short: "Droid", vendor: "Factory", category: "cli", tone: 2, shape: "hex", monogram: "DR" },
  { id: "cline", name: "Cline", short: "Cline", vendor: "Cline", category: "ide", tone: 1, shape: "squircle", monogram: "CI" },
  { id: "roo-code", name: "Roo Code", short: "Roo", vendor: "Roo Code", category: "ide", tone: 4, shape: "squircle", monogram: "RC", aliases: ["roo"] },
  { id: "goose", name: "Goose", short: "Goose", vendor: "Block", category: "cli", tone: 5, shape: "hex", monogram: "GS" },
] as const satisfies readonly AgentBrand[]

export type AgentBrandId = (typeof AGENT_BRANDS)[number]["id"]

/** 未知 id 的兜底：依然是合法的标记，只是中性色、无厂牌 */
export const UNKNOWN_AGENT_BRAND: AgentBrand = {
  id: "unknown",
  name: "未知客户端",
  short: "未知",
  vendor: "—",
  category: "cli",
  tone: 1,
  shape: "hex",
  monogram: "?",
}

const BRAND_BY_ID = new Map<string, AgentBrand>()
for (const brand of AGENT_BRANDS) {
  BRAND_BY_ID.set(brand.id.toLowerCase(), brand as AgentBrand)
  for (const alias of ("aliases" in brand ? brand.aliases : [])) {
    const key = alias.trim().toLowerCase()
    if (key && !BRAND_BY_ID.has(key)) BRAND_BY_ID.set(key, brand as AgentBrand)
  }
}

/** id 字符串或完整 brand 都接受：调用方常常只拿到 session.client（自动兼容别名如 claude-code / dsh-native） */
export function getAgentBrand(brand: AgentBrandId | AgentBrand | string): AgentBrand {
  if (typeof brand !== "string") return brand
  const normalized = brand.trim().toLowerCase()
  return BRAND_BY_ID.get(normalized) ?? { ...UNKNOWN_AGENT_BRAND, id: brand }
}

const BRAND_TONES = [
  "var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)", "var(--chart-5)",
] as const

/** 限定在主题的五档图表色阶，不引入品牌色。 */
export function agentBrandTone(tone: AgentBrandTone | number): string {
  const index = Math.min(5, Math.max(1, Math.round(tone)))
  return BRAND_TONES[index - 1] ?? BRAND_TONES[0]
}

/** 名称 / 短名 / 厂牌 / 别名 的全小写匹配，供检索框使用 */
export function matchAgentBrand(brand: AgentBrand, query: string): boolean {
  const needle = query.trim().toLowerCase()
  if (!needle) return true
  const haystack = [brand.name, brand.short, brand.vendor, brand.id, ...(brand.aliases ?? [])]
  return haystack.some((entry) => entry.toLowerCase().includes(needle))
}
