/**
 * 独立 Logo 组件库聚合入口（registry:ui）。
 *
 * 一次安装即可同时获得：
 * - 自研头像：ResearchAgentAvatar + 多档 PNG 二进制安装器
 * - LLM 与服务商 Logo：ModelProviderMark + 66 个官方矢量标记
 * - 智能体客户端 Logo：AgentMark + 36 个客户端品牌（33 个官方标记与 3 个自绘单字回退）
 * - 统一编目、预览与代码/原图导出工具：VisualAssetPreview / VisualAssetCard / VISUAL_ASSETS
 */

export {
  AGENT_BRANDS,
  AGENT_BRAND_CATEGORIES,
  AGENT_BRAND_CATEGORY_LABEL,
  getAgentBrand,
  type AgentBrand,
  type AgentBrandCategory,
  type AgentBrandId,
  type AgentBrandShape,
} from "../lib/agent-brands.ts"
export {
  AGENT_BRAND_MARKS,
  AGENT_BRAND_MARK_META,
  type AgentBrandMarkMeta,
} from "../lib/agent-brand-marks.ts"
export {
  RESEARCH_AGENT_AVATARS,
  RESEARCH_AGENT_AVATAR_ASSET_BASE,
  RESEARCH_AGENT_AVATAR_GROUP_LABEL,
  RESEARCH_AGENT_AVATAR_LICENSE,
  RESEARCH_AGENT_AVATAR_SIZES,
  RESEARCH_AGENT_AVATAR_SOURCE,
  RESEARCH_AGENT_AVATAR_VERSION,
  getResearchAgentAvatar,
  matchResearchAgentAvatar,
  researchAgentAvatarSrcSet,
  researchAgentAvatarUrl,
  type ResearchAgentAvatarDefinition,
  type ResearchAgentAvatarGroup,
  type ResearchAgentAvatarId,
  type ResearchAgentAvatarSize,
} from "../lib/research-agent-avatars.ts"
export {
  AgentMark,
  type AgentMarkProps,
  type AgentMarkSize,
} from "./agent-mark.tsx"
export {
  ModelProviderMark,
  type ModelProviderMarkProps,
} from "./model-provider-mark.tsx"
export {
  MODEL_PROVIDER_ALIASES,
  MODEL_PROVIDER_CATEGORY,
  MODEL_PROVIDER_CATEGORY_LABEL,
  MODEL_PROVIDER_MARKS,
  modelProviderCategory,
  modelProviderMark,
  modelProviderSvg,
  resolveModelProviderId,
  type ModelProviderCategory,
  type ModelProviderId,
  type ModelProviderMark as ModelProviderMarkData,
} from "./model-providers.ts"
export {
  ResearchAgentAvatar,
  type ResearchAgentAvatarProps,
  type ResearchAgentAvatarShape,
  type ResearchAgentAvatarStatus,
} from "./research-agent-avatar.tsx"
export {
  VisualAssetCard,
  type VisualAssetCardProps,
} from "./visual-asset-card.tsx"
export {
  VisualAssetPreview,
  type VisualAssetPreviewProps,
} from "./visual-asset-preview.tsx"
export {
  VISUAL_ASSETS,
  VISUAL_ASSET_KIND_LABEL,
  getVisualAsset,
  getVisualAssetJsx,
  getVisualAssetPngUrl,
  getVisualAssetSvg,
  matchVisualAsset,
  type VisualAsset,
  type VisualAssetKind,
  type VisualAssetKindFilter,
  type VisualAssetSnippetOptions,
} from "./visual-assets.ts"
