import {
  AGENT_BRAND_MARK_META,
  AGENT_BRAND_MARKS,
} from "../lib/agent-brand-marks.ts"
import {
  AGENT_BRAND_CATEGORY_LABEL,
  AGENT_BRANDS,
} from "../lib/agent-brands.ts"
import {
  RESEARCH_AGENT_AVATAR_ASSET_BASE,
  RESEARCH_AGENT_AVATAR_GROUP_LABEL,
  RESEARCH_AGENT_AVATAR_LICENSE,
  RESEARCH_AGENT_AVATAR_SIZES,
  RESEARCH_AGENT_AVATAR_SOURCE,
  RESEARCH_AGENT_AVATAR_VERSION,
  RESEARCH_AGENT_AVATARS,
  researchAgentAvatarUrl,
  type ResearchAgentAvatarSize,
} from "../lib/research-agent-avatars.ts"
import {
  MODEL_PROVIDER_ALIASES,
  MODEL_PROVIDER_CATEGORY,
  MODEL_PROVIDER_CATEGORY_LABEL,
  MODEL_PROVIDER_MARKS,
  modelProviderSvg,
  type ModelProviderId,
} from "./model-providers.ts"

export type VisualAssetKind = "avatar" | "provider" | "client"
export type VisualAssetKindFilter = VisualAssetKind | "all"

export interface VisualAsset {
  /** 全局唯一的命名空间 ID，避免模型、客户端和角色同名冲突。 */
  id: string
  kind: VisualAssetKind
  /** 原事实源中的稳定 ID。 */
  sourceId: string
  name: string
  /** 二级分组键与中文名（如 科研智能体 / 国产模型厂商 / 国际模型厂商 / 命令行）。 */
  category: string
  categoryLabel: string
  /** 对应可单独安装的 shadcn registry 条目名。 */
  registryName: "research-agent-avatar" | "model-provider-mark" | "agent-mark"
  aliases: readonly string[]
  format: "PNG" | "SVG"
  description: string
  version: string
  source: string
  license: string
  sizes: readonly number[]
  supportsMono: boolean
}

export const VISUAL_ASSET_KIND_LABEL: Record<VisualAssetKind, string> = {
  avatar: "自研头像",
  provider: "LLM 与服务商",
  client: "智能体客户端",
}

const AVATAR_ASSETS: VisualAsset[] = RESEARCH_AGENT_AVATARS.map((avatar) => ({
  id: `avatar:${avatar.id}`,
  kind: "avatar",
  sourceId: avatar.id,
  name: avatar.name,
  category: avatar.group,
  categoryLabel: RESEARCH_AGENT_AVATAR_GROUP_LABEL[avatar.group],
  registryName: "research-agent-avatar",
  aliases: avatar.aliases,
  format: "PNG",
  description: "透明背景原创角色头像，支持五档位图尺寸、三种外形和状态点。",
  version: RESEARCH_AGENT_AVATAR_VERSION,
  source: RESEARCH_AGENT_AVATAR_SOURCE,
  license: RESEARCH_AGENT_AVATAR_LICENSE,
  sizes: RESEARCH_AGENT_AVATAR_SIZES,
  supportsMono: true,
}))

const PROVIDER_ASSETS: VisualAsset[] = (Object.entries(
  MODEL_PROVIDER_MARKS
) as Array<[
  ModelProviderId,
  import("./model-providers.ts").ModelProviderMark,
]>).map(([id, mark]) => {
  const category = MODEL_PROVIDER_CATEGORY[id]
  return {
    id: `provider:${id}`,
    kind: "provider",
    sourceId: id,
    name: mark.label,
    category,
    categoryLabel: MODEL_PROVIDER_CATEGORY_LABEL[category],
    registryName: "model-provider-mark",
    aliases: [
      id,
      ...Object.entries(MODEL_PROVIDER_ALIASES)
        .filter(([, target]) => target === id)
        .map(([alias]) => alias),
    ],
    format: "SVG",
    description: mark.color
      ? "官方彩色矢量标记；单色模式切换为单墨路径，不改写品牌原色。"
      : "官方单墨矢量标记，使用 currentColor 适配亮色与暗色背景。",
    version: "随 model-providers.ts 版本分发",
    source: "LobeHub Icons；Xiaomi 为公开可见服务标识，使用自绘通用单字兜底",
    license: "LobeHub MIT；Xiaomi 自绘单字按项目 MIT；商标归各所有者",
    sizes: [],
    supportsMono: true,
  }
})

const CLIENT_ASSETS: VisualAsset[] = AGENT_BRANDS.map((brand) => ({
  id: `client:${brand.id}`,
  kind: "client",
  sourceId: brand.id,
  name: brand.name,
  category: brand.category,
  categoryLabel: AGENT_BRAND_CATEGORY_LABEL[brand.category],
  registryName: "agent-mark",
  aliases: [
    brand.short,
    brand.vendor,
    ...("aliases" in brand ? brand.aliases : []),
  ],
  format: AGENT_BRAND_MARKS[brand.id]?.startsWith("data:") ? "PNG" : "SVG",
  description: !AGENT_BRAND_MARKS[brand.id]
    ? "B 类公开可见服务标识（权利人/负责人确认 2026-12-21）使用自绘通用单字兜底并保留可读名称。"
    : AGENT_BRAND_MARK_META[brand.id]?.ink === "mono"
      ? "客户端官方单墨标记；未知 ID 不回填到本资源目录。"
      : "客户端官方彩色或内嵌位图标记；单色模式为显式灰阶预览。",
  version: "随 agent-brand-marks.ts 版本分发",
  source: "LobeHub Icons 与 Simple Icons；B 类服务标识（Xiaomi、zcode、teleagent、mimo-code）当前使用自绘单字兜底",
  license: "LobeHub MIT；B 类公开可见服务标识自绘兜底按项目 MIT；商标归各所有者",
  sizes: [],
  supportsMono: true,
}))

/** 只统一编目与检索，不复制任何 SVG 路径或 PNG 二进制。 */
export const VISUAL_ASSETS: readonly VisualAsset[] = [
  ...AVATAR_ASSETS,
  ...PROVIDER_ASSETS,
  ...CLIENT_ASSETS,
]

const VISUAL_ASSET_BY_ID = new Map(VISUAL_ASSETS.map((asset) => [asset.id, asset]))

export function getVisualAsset(id: string): VisualAsset | undefined {
  return VISUAL_ASSET_BY_ID.get(id.trim().toLowerCase())
}

export function matchVisualAsset(asset: VisualAsset, query: string): boolean {
  const needle = query.trim().toLowerCase()
  if (!needle) return true
  return [
    asset.id,
    asset.sourceId,
    asset.name,
    asset.category,
    asset.categoryLabel,
    VISUAL_ASSET_KIND_LABEL[asset.kind],
    asset.format,
    asset.description,
    ...asset.aliases,
  ].some((entry) => entry.toLowerCase().includes(needle))
}

export interface VisualAssetSnippetOptions {
  size?: number
  tone?: "auto" | "mono"
  avatarShape?: "circle" | "rounded" | "none"
  avatarStatus?: "none" | "online" | "offline" | "busy" | "error"
}

/** 生成可直接粘贴到业务代码的 JSX 调用片段。 */
export function getVisualAssetJsx(
  asset: VisualAsset,
  options: VisualAssetSnippetOptions = {}
): string {
  const { size = 32, tone = "auto", avatarShape = "circle", avatarStatus = "none" } =
    options
  if (asset.kind === "avatar") {
    const props = [`agent="${asset.sourceId}"`, `size={${size}}`]
    if (avatarShape !== "circle") props.push(`shape="${avatarShape}"`)
    if (avatarStatus !== "none") props.push(`status="${avatarStatus}"`)
    if (tone === "mono") props.push(`tone="mono"`)
    return `<ResearchAgentAvatar ${props.join(" ")} />`
  }
  if (asset.kind === "provider") {
    const props = [`providerId="${asset.sourceId}"`, `size={${size}}`]
    if (tone === "mono") props.push(`tone="mono"`)
    return `<ModelProviderMark ${props.join(" ")} />`
  }
  const sizeToken =
    size <= 20 ? "xs" : size <= 24 ? "sm" : size <= 32 ? "md" : size <= 44 ? "lg" : "xl"
  const props = [`brand="${asset.sourceId}"`, `size="${sizeToken}"`]
  if (tone === "mono") props.push(`tone="mono"`)
  return `<AgentMark ${props.join(" ")} />`
}

/** 返回矢量资源的纯净独立 SVG 源码；位图资源返回 undefined。 */
export function getVisualAssetSvg(
  asset: VisualAsset,
  tone: "auto" | "mono" = "auto"
): string | undefined {
  if (asset.kind === "provider") {
    return modelProviderSvg(asset.sourceId, tone)
  }
  if (asset.kind === "client") {
    const bundled = AGENT_BRAND_MARKS[asset.sourceId]
    if (bundled && !bundled.startsWith("data:")) {
      return bundled
    }
  }
  return undefined
}

/** 返回位图资源的下载链接或 data URI；矢量资源请使用 getVisualAssetSvg。 */
export function getVisualAssetPngUrl(
  asset: VisualAsset,
  size: ResearchAgentAvatarSize = 256,
  assetBaseUrl = RESEARCH_AGENT_AVATAR_ASSET_BASE
): string | undefined {
  if (asset.kind === "avatar") {
    return researchAgentAvatarUrl(asset.sourceId, size, assetBaseUrl)
  }
  if (asset.kind === "client") {
    const bundled = AGENT_BRAND_MARKS[asset.sourceId]
    if (bundled?.startsWith("data:")) return bundled
  }
  return undefined
}
