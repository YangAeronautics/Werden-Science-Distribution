"use client"

import * as React from "react"
import { StarIcon } from "lucide-react"

import {
  getResearchAgentAvatar,
  researchAgentAvatarSrcSet,
  researchAgentAvatarUrl,
  RESEARCH_AGENT_AVATAR_ASSET_BASE,
  type ResearchAgentAvatarId,
} from "../lib/research-agent-avatars.ts"
import { cn } from "../lib/utils.ts"

export type ResearchAgentAvatarShape = "circle" | "rounded" | "none"
export type ResearchAgentAvatarStatus =
  | "none"
  | "online"
  | "offline"
  | "busy"
  | "error"

export interface ResearchAgentAvatarProps
  extends Omit<React.ComponentProps<"span">, "children"> {
  agent: ResearchAgentAvatarId | string
  name?: string | undefined
  size?: number
  shape?: ResearchAgentAvatarShape
  status?: ResearchAgentAvatarStatus
  /** 在头像左上角叠加星标徽标，用于标识「小准 · 课题总控」等核心角色。 */
  featured?: boolean
  tone?: "auto" | "mono"
  assetBaseUrl?: string
  loading?: "eager" | "lazy"
  decorative?: boolean
}

const STATUS_LABEL: Record<
  Exclude<ResearchAgentAvatarStatus, "none">,
  string
> = {
  online: "在线",
  offline: "离线",
  busy: "忙碌",
  error: "异常",
}

const STATUS_CLASS: Record<
  Exclude<ResearchAgentAvatarStatus, "none">,
  string
> = {
  online: "bg-success",
  offline: "bg-muted-foreground/60",
  busy: "bg-warning",
  error: "bg-destructive",
}

const ResearchAgentAvatarBaseUrlContext = React.createContext<string>(
  RESEARCH_AGENT_AVATAR_ASSET_BASE
)

export function ResearchAgentAvatarProvider({
  baseUrl,
  children,
}: {
  baseUrl?: string
  children: React.ReactNode
}) {
  const inherited = React.useContext(ResearchAgentAvatarBaseUrlContext)
  return (
    <ResearchAgentAvatarBaseUrlContext.Provider value={baseUrl ?? inherited}>
      {children}
    </ResearchAgentAvatarBaseUrlContext.Provider>
  )
}

export function useResearchAgentAvatarBaseUrl(): string {
  return React.useContext(ResearchAgentAvatarBaseUrlContext)
}

/**
 * 固定尺寸、多档 srcSet 的科研角色头像；图片缺失或加载失败时明确退回中性首字。
 * CLI 安装后执行 `node scripts/install-research-agent-avatar-assets.mjs` 写入 PNG。
 */
export function ResearchAgentAvatar({
  agent,
  name,
  size = 64,
  shape = "circle",
  status = "none",
  featured = false,
  tone = "auto",
  assetBaseUrl,
  loading,
  decorative = false,
  className,
  style,
  ...props
}: ResearchAgentAvatarProps) {
  const contextBaseUrl = React.useContext(ResearchAgentAvatarBaseUrlContext)
  const resolvedBaseUrl = assetBaseUrl ?? contextBaseUrl
  const resolved = getResearchAgentAvatar(agent)
  const displayName = name ?? resolved?.name ?? agent.trim() ?? "未知角色"
  const pixels = Number.isFinite(size) ? Math.max(16, Math.round(size)) : 64
  const effectiveLoading = loading ?? (pixels <= 64 ? "eager" : "lazy")
  const src = resolved
    ? researchAgentAvatarUrl(resolved.id, 128, resolvedBaseUrl)
    : ""
  const [failedSrc, setFailedSrc] = React.useState<string | null>(null)
  const showFallback = !resolved || failedSrc === src
  const accessibleName =
    status === "none" ? displayName : `${displayName}，${STATUS_LABEL[status]}`

  return (
    <span
      {...props}
      data-slot="research-agent-avatar"
      data-agent={resolved?.id ?? agent}
      data-shape={shape}
      data-status={status}
      data-load-state={showFallback ? "fallback" : "image"}
      role={decorative ? undefined : "img"}
      aria-label={decorative ? undefined : accessibleName}
      aria-hidden={decorative ? true : undefined}
      className={cn(
        "relative inline-flex shrink-0 align-middle",
        tone === "mono" && "grayscale",
        className
      )}
      style={{ width: pixels, height: pixels, ...style }}
    >
      <span
        aria-hidden="true"
        className={cn(
          "flex size-full items-center justify-center overflow-hidden",
          shape === "circle" && "rounded-full",
          shape === "rounded" && "rounded-[28%]",
          shape === "none" && "rounded-none",
          showFallback && "bg-muted text-muted-foreground"
        )}
      >
        {showFallback ? (
          <span
            className="font-medium leading-none"
            style={{ fontSize: Math.max(10, Math.round(pixels * 0.32)) }}
          >
            {displayName.trim().charAt(0).toUpperCase() || "?"}
          </span>
        ) : (
          <img
            src={src}
            srcSet={researchAgentAvatarSrcSet(resolved.id, resolvedBaseUrl)}
            sizes={`${pixels}px`}
            width={pixels}
            height={pixels}
            alt=""
            loading={effectiveLoading}
            decoding="async"
            draggable="false"
            className="size-full object-contain"
            onError={() => setFailedSrc(src)}
          />
        )}
      </span>
      {featured ? (
        <span
          aria-hidden="true"
          data-slot="research-agent-featured-badge"
          className={cn(
            "absolute -top-0.5 -left-0.5 flex items-center justify-center rounded-full bg-warning text-warning-foreground ring-1 ring-background shadow-2xs",
            pixels <= 24 ? "size-3" : "size-3.5"
          )}
        >
          <StarIcon
            className={cn("fill-current stroke-none", pixels <= 24 ? "size-2" : "size-2.5")}
          />
        </span>
      ) : null}
      {status !== "none" ? (
        <span
          aria-hidden="true"
          className={cn(
            "absolute right-0 bottom-0 size-[22%] rounded-full border-2 border-background",
            STATUS_CLASS[status]
          )}
        />
      ) : null}
    </span>
  )
}
