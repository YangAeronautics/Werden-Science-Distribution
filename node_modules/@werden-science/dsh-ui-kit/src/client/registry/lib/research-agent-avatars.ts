export const RESEARCH_AGENT_AVATAR_VERSION = "1.0.1"
export const RESEARCH_AGENT_AVATAR_SIZES = [32, 64, 128, 256, 512] as const
export const RESEARCH_AGENT_AVATAR_ASSET_BASE =
  "/assets/research-agent-avatars/png"
export const RESEARCH_AGENT_AVATAR_SOURCE = "Werden 自研头像设计"
export const RESEARCH_AGENT_AVATAR_LICENSE =
  "自有原创设计资产（MIT License；Copyright (c) 2026 Werden Science Contributors）"

export type ResearchAgentAvatarSize =
  (typeof RESEARCH_AGENT_AVATAR_SIZES)[number]

export type ResearchAgentAvatarGroup = "research-agent" | "brand" | "custom"

export const RESEARCH_AGENT_AVATAR_GROUP_LABEL: Record<
  ResearchAgentAvatarGroup,
  string
> = {
  "research-agent": "科研智能体",
  brand: "品牌角色",
  custom: "自定义系列",
}

export interface ResearchAgentAvatarDefinition {
  id: string
  name: string
  group: ResearchAgentAvatarGroup
  aliases: readonly string[]
}

export const RESEARCH_AGENT_AVATARS = [
  { id: "coordinator", name: "课题总控", group: "research-agent", aliases: ["coordinator", "统筹", "规划", "调度"] },
  { id: "literature-search", name: "文献检索", group: "research-agent", aliases: ["literature search", "检索", "文献", "发现"] },
  { id: "paper-reading", name: "论文阅读", group: "research-agent", aliases: ["paper reading", "阅读", "论文", "理解"] },
  { id: "experiment-design", name: "实验设计", group: "research-agent", aliases: ["experiment design", "flask", "实验", "方法", "验证"] },
  { id: "data-analysis", name: "数据分析", group: "research-agent", aliases: ["data analysis", "数据", "统计", "分析"] },
  { id: "academic-writing", name: "学术写作", group: "research-agent", aliases: ["academic writing", "写作", "论文", "表达"] },
  { id: "peer-review", name: "同行评审", group: "research-agent", aliases: ["peer review", "评审", "质疑", "质量"] },
  { id: "ideation", name: "灵感构想", group: "research-agent", aliases: ["ideation", "灵感", "创意", "构想"] },
  { id: "math-reasoning", name: "数学推导", group: "research-agent", aliases: ["math reasoning", "数学", "推导", "证明"] },
  { id: "code-development", name: "代码开发", group: "research-agent", aliases: ["code development", "代码", "开发", "工具"] },
  { id: "evidence-verification", name: "证据核验", group: "research-agent", aliases: ["evidence verification", "证据", "引用", "核验"] },
  { id: "knowledge-curation", name: "知识管理", group: "research-agent", aliases: ["knowledge curation", "知识", "整理", "归档"] },
  { id: "chart-visualization", name: "图表可视化", group: "research-agent", aliases: ["chart visualization", "图表", "可视化", "展示"] },
  { id: "project-planning", name: "项目规划", group: "research-agent", aliases: ["project planning", "项目", "计划", "进度"] },
  { id: "presentation", name: "演示汇报", group: "research-agent", aliases: ["presentation", "演示", "汇报", "表达"] },
  { id: "academic-translation", name: "学术翻译", group: "research-agent", aliases: ["academic translation", "翻译", "语言", "润色"] },
] as const satisfies readonly ResearchAgentAvatarDefinition[]

export type ResearchAgentAvatarId =
  (typeof RESEARCH_AGENT_AVATARS)[number]["id"]

const AVATAR_BY_ID = new Map<string, ResearchAgentAvatarDefinition>(
  RESEARCH_AGENT_AVATARS.map((avatar) => [avatar.id, avatar])
)

const AVATAR_ROLE_ALIASES: Record<string, ResearchAgentAvatarId> = {
  auto: "coordinator",
  supervisor: "coordinator",
  "werden-supervisor": "coordinator",
  "research-coordinator": "coordinator",
  literature: "literature-search",
  "werden-literature": "literature-search",
  survey: "literature-search",
  scout: "literature-search",
  reading: "paper-reading",
  reader: "paper-reading",
  "werden-reader": "paper-reading",
  ideation: "ideation",
  "werden-ideation": "ideation",
  idea: "ideation",
  hypothesis: "ideation",
  "werden-ideation-referee": "peer-review",
  experiment: "experiment-design",
  "werden-experiment": "experiment-design",
  lab: "experiment-design",
  runner: "experiment-design",
  "werden-audit-referee": "evidence-verification",
  analysis: "data-analysis",
  data: "data-analysis",
  "werden-data": "data-analysis",
  "werden-lab-l2-analyst": "data-analysis",
  stats: "data-analysis",
  writing: "academic-writing",
  manuscript: "academic-writing",
  "werden-manuscript": "academic-writing",
  "werden-writing": "academic-writing",
  writer: "academic-writing",
  patent: "knowledge-curation",
  "werden-patent": "knowledge-curation",
  review: "peer-review",
  referee: "peer-review",
  "werden-review": "peer-review",
  "werden-math-referee": "peer-review",
  math: "math-reasoning",
  "werden-math": "math-reasoning",
  "werden-math-explorer": "paper-reading",
  proof: "math-reasoning",
  code: "code-development",
  coding: "code-development",
  dev: "code-development",
  "werden-code": "code-development",
  evidence: "evidence-verification",
  audit: "evidence-verification",
  verify: "evidence-verification",
  "fact-check": "evidence-verification",
  knowledge: "knowledge-curation",
  curation: "knowledge-curation",
  "werden-knowledge": "knowledge-curation",
  figure: "chart-visualization",
  figures: "chart-visualization",
  "werden-figures": "chart-visualization",
  chart: "chart-visualization",
  plot: "chart-visualization",
  planning: "project-planning",
  plan: "project-planning",
  project: "project-planning",
  "werden-lab-l1-lead": "project-planning",
  ppt: "presentation",
  slides: "presentation",
  "werden-presentation": "presentation",
  translate: "academic-translation",
  translation: "academic-translation",
}

/** 科研工作台标准工作流排序：总控置顶 -> 文献 -> Idea -> 实验 -> 数理 -> 绘图 -> 写作 -> 专利 -> 演示 -> 其他。 */
export const RESEARCH_AGENT_WORKFLOW_ORDER = [
  "werden-supervisor",
  "auto",
  "werden-literature",
  "literature",
  "werden-ideation",
  "ideation",
  "werden-experiment",
  "experiment",
  "werden-math",
  "math",
  "werden-figures",
  "figures",
  "werden-manuscript",
  "writing",
  "werden-patent",
  "patent",
  "werden-presentation",
  "ppt",
] as const

const WORKFLOW_RANK = new Map<string, number>(
  RESEARCH_AGENT_WORKFLOW_ORDER.map((id, index) => [id, index])
)

export function isSupervisorAgentId(id?: string | null): boolean {
  if (!id) return false
  const key = id.trim().toLowerCase()
  return key === "werden-supervisor" || key === "auto" || key === "supervisor"
}

export function researchAgentWorkflowRank(id?: string | null, kind?: string): number {
  if (!id) return 999
  const key = id.trim().toLowerCase()
  const exact = WORKFLOW_RANK.get(key)
  if (exact !== undefined) return exact
  if (kind === "custom") return 200
  return 100
}

/** 为未命中 16 套角色关键词的自定义分身生成稳定、克制的矢量角色配置（替代简陋单字灰框）。 */
export function customAgentAvatarConfig(seed: string): {
  hue: number
  saturation: number
  lightness: number
  foldShape: "round" | "square" | "cloud" | "shield" | "slender"
  eyes: "neutral" | "happy" | "wide" | "curious"
  face: boolean
} {
  let hash = 2166136261
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  const paletteHues = [212, 168, 258, 32, 336, 192, 145, 282] as const
  const shapes = ["round", "shield", "cloud", "square", "slender"] as const
  const eyeStyles = ["neutral", "happy", "curious", "wide"] as const
  const abs = Math.abs(hash)
  return {
    hue: paletteHues[abs % paletteHues.length] ?? 212,
    saturation: 56,
    lightness: 78,
    foldShape: shapes[(abs >>> 3) % shapes.length] ?? "round",
    eyes: eyeStyles[(abs >>> 6) % eyeStyles.length] ?? "neutral",
    face: true,
  }
}

const AVATAR_KEYWORD_RULES: readonly (readonly [RegExp, ResearchAgentAvatarId])[] = [
  [/evidence|audit|证据链|投稿审计|审计官|核验/, "evidence-verification"],
  [/critic|referee|verifier|review|blind|盲审|评审|审稿/, "peer-review"],
  [/patent|专利/, "knowledge-curation"],
  [/l1[-_]?lead|自定义研究总控|项目规划|plan|project/, "project-planning"],
  [/analyst|data|stat|数据|分析/, "data-analysis"],
  [/explorer|证明探索/, "paper-reading"],
  [/prover|math|proof|theorem|数学|证明|推导/, "math-reasoning"],
  [/ideation|idea|hypothesis|构想|选题/, "ideation"],
  [/writing|manuscript|draft|写作|论文/, "academic-writing"],
  [/supervisor|coord|总控|统筹/, "coordinator"],
  [/literature|survey|scout|文献|情报/, "literature-search"],
  [/reader|reading|阅读/, "paper-reading"],
  [/experiment|ablation|runner|实验/, "experiment-design"],
  [/figure|chart|plot|visual|绘图|图表/, "chart-visualization"],
  [/ppt|slide|present|deck|演示|汇报/, "presentation"],
  [/code|coding|dev|代码/, "code-development"],
  [/knowledge|curat|知识/, "knowledge-curation"],
  [/translat|翻译/, "academic-translation"],
]

/** 将分身/预设 id（如 `werden-literature`、`werden-audit-referee`、`auto`、`ppt`）映射到 16 套科研智能体头像 id。 */
export function resolveResearchAgentAvatarId(
  id?: string | null
): ResearchAgentAvatarId | undefined {
  if (!id) return undefined
  const key = id.trim().toLowerCase()
  if (!key) return undefined
  if (AVATAR_BY_ID.has(key)) return key as ResearchAgentAvatarId
  if (Object.prototype.hasOwnProperty.call(AVATAR_ROLE_ALIASES, key)) {
    return AVATAR_ROLE_ALIASES[key]
  }
  const stripped = key.replace(/^werden[-_]/, "")
  if (AVATAR_BY_ID.has(stripped)) return stripped as ResearchAgentAvatarId
  if (Object.prototype.hasOwnProperty.call(AVATAR_ROLE_ALIASES, stripped)) {
    return AVATAR_ROLE_ALIASES[stripped]
  }
  for (const [pattern, target] of AVATAR_KEYWORD_RULES) {
    if (pattern.test(stripped)) return target
  }
  return undefined
}

export function getResearchAgentAvatar(
  id: string
): ResearchAgentAvatarDefinition | undefined {
  const resolved = resolveResearchAgentAvatarId(id)
  return resolved ? AVATAR_BY_ID.get(resolved) : undefined
}

export function researchAgentAvatarUrl(
  id: string,
  size: ResearchAgentAvatarSize = 128,
  assetBaseUrl = RESEARCH_AGENT_AVATAR_ASSET_BASE
): string {
  return `${assetBaseUrl.replace(/\/+$/, "")}/${size}/${id}.png`
}

export function researchAgentAvatarSrcSet(
  id: string,
  assetBaseUrl = RESEARCH_AGENT_AVATAR_ASSET_BASE
): string {
  return RESEARCH_AGENT_AVATAR_SIZES.map(
    (size) => `${researchAgentAvatarUrl(id, size, assetBaseUrl)} ${size}w`
  ).join(", ")
}

export function matchResearchAgentAvatar(
  avatar: ResearchAgentAvatarDefinition,
  query: string
): boolean {
  const needle = query.trim().toLowerCase()
  if (!needle) return true
  return [avatar.id, avatar.name, ...avatar.aliases].some((entry) =>
    entry.toLowerCase().includes(needle)
  )
}
