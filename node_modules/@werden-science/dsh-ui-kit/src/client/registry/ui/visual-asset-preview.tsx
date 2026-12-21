"use client"

import * as React from "react"
import { ImageOffIcon } from "lucide-react"

import { cn } from "../lib/utils.ts"
import { AgentMark } from "./agent-mark.tsx"
import { ModelProviderMark } from "./model-provider-mark.tsx"
import {
  ResearchAgentAvatar,
  type ResearchAgentAvatarShape,
  type ResearchAgentAvatarStatus,
} from "./research-agent-avatar.tsx"
import {
  getVisualAsset,
  type VisualAsset,
} from "./visual-assets.ts"

export interface VisualAssetPreviewProps
  extends Omit<React.ComponentProps<"span">, "children"> {
  asset: VisualAsset | string
  size?: number
  tone?: "auto" | "mono"
  avatarShape?: ResearchAgentAvatarShape
  avatarStatus?: ResearchAgentAvatarStatus
  /** light/dark 使用局部 Studio 令牌，便于在任意全局皮肤下并排检查对比度。 */
  surface?: "none" | "light" | "dark"
  decorative?: boolean
}

/** 按资源类型分派到各自事实源的渲染器，不尝试把 SVG 与 PNG 强行统一为同一接口。 */
export function VisualAssetPreview({
  asset,
  size = 56,
  tone = "auto",
  avatarShape = "circle",
  avatarStatus = "none",
  surface = "none",
  decorative = false,
  className,
  style,
  ...props
}: VisualAssetPreviewProps) {
  const resolved = typeof asset === "string" ? getVisualAsset(asset) : asset
  const pixels = Number.isFinite(size) ? Math.max(16, Math.round(size)) : 56

  return (
    <span
      {...props}
      data-slot="visual-asset-preview"
      data-asset={resolved?.id}
      data-surface={surface}
      data-theme={surface === "none" ? undefined : "studio"}
      className={cn(
        "inline-flex shrink-0 items-center justify-center overflow-hidden",
        surface !== "none" && "rounded-lg bg-background text-foreground",
        surface === "dark" && "dark",
        className
      )}
      style={{ width: pixels, height: pixels, ...style }}
    >
      {resolved?.kind === "avatar" ? (
        <ResearchAgentAvatar
          agent={resolved.sourceId}
          size={pixels}
          shape={avatarShape}
          status={avatarStatus}
          tone={tone}
          decorative={decorative}
        />
      ) : resolved?.kind === "provider" ? (
        <ModelProviderMark
          providerId={resolved.sourceId}
          size={pixels}
          tone={tone}
          decorative={decorative}
        />
      ) : resolved?.kind === "client" ? (
        <AgentMark
          brand={resolved.sourceId}
          size="xl"
          tone={tone}
          decorative={decorative}
          className="[&>svg]:size-full"
          style={{ width: pixels, height: pixels }}
        />
      ) : (
        <span
          role={decorative ? undefined : "img"}
          aria-label={decorative ? undefined : "未知图像资源"}
          aria-hidden={decorative ? true : undefined}
          className="flex size-full items-center justify-center bg-muted text-muted-foreground"
        >
          <ImageOffIcon className="size-1/2" aria-hidden="true" />
        </span>
      )}
    </span>
  )
}
