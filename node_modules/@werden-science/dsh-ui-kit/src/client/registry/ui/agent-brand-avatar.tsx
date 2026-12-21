import * as React from "react"

import {
  getAgentBrand,
  type AgentBrand,
  type AgentBrandId,
} from "../lib/agent-brands.ts"
import { cn } from "../lib/utils.ts"
import { AgentMark, type AgentMarkSize } from "./agent-mark.tsx"

export type AgentPresenceStatus = "running" | "waiting" | "idle" | "offline" | "error"

export interface AgentBrandAvatarProps
  extends Omit<React.ComponentProps<"div">, "children"> {
  brand: AgentBrandId | AgentBrand | string
  status?: AgentPresenceStatus
  /** 覆盖 brand.name */
  name?: string
  /** 副行，例如当前模型或项目 */
  meta?: string
  size?: AgentMarkSize
  logoSrc?: string
  /** stacked：标记在上、名字在下；inline：标记与文字同行 */
  layout?: "stacked" | "inline"
}

const STATUS_LABEL: Record<AgentPresenceStatus, string> = {
  running: "正在运行",
  waiting: "等待回复",
  idle: "空闲",
  offline: "离线",
  error: "出错",
}

/** 状态点靠颜色 + 位置双编码；只有 running 会呼吸，且尊重减少动效 */
const STATUS_DOT: Record<AgentPresenceStatus, string> = {
  running: "bg-success animate-pulse motion-reduce:animate-none",
  waiting: "bg-warning",
  idle: "bg-muted-foreground",
  offline: "bg-muted-foreground/40",
  error: "bg-destructive",
}

const DOT_SIZE: Record<AgentMarkSize, string> = {
  xs: "size-1.5",
  sm: "size-2",
  md: "size-2.5",
  lg: "size-3",
  xl: "size-3",
}

/**
 * 带在场状态的品牌头像：标记是身份，右下角状态点是在场证明。
 * 名字与副行都可省略——在外面已经写过名字的列表里只留标记也成立。
 */
export function AgentBrandAvatar({
  brand,
  status = "idle",
  name,
  meta,
  size = "md",
  logoSrc,
  layout = "inline",
  className,
  ...props
}: AgentBrandAvatarProps) {
  const resolved = getAgentBrand(brand)
  const displayName = name ?? resolved.name
  const stacked = layout === "stacked"

  return (
    <div
      {...props}
      data-slot="agent-brand-avatar"
      data-brand={resolved.id}
      data-status={status}
      className={cn(
        "flex min-w-0 items-center gap-2",
        stacked && "flex-col items-start gap-1.5",
        className
      )}
    >
      <span className="relative inline-flex shrink-0">
        <AgentMark brand={resolved} size={size} logoSrc={logoSrc} decorative />
        <span
          aria-hidden="true"
          className={cn(
            "absolute -right-0.5 -bottom-0.5 rounded-full border-2 border-card",
            DOT_SIZE[size],
            STATUS_DOT[status]
          )}
        />
      </span>

      {!stacked || name || meta ? (
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="truncate text-sm font-medium text-foreground">
            {displayName}
          </span>
          {meta ? (
            <span className="truncate text-xs text-muted-foreground">{meta}</span>
          ) : (
            <span className="truncate text-xs text-muted-foreground">
              {resolved.vendor}
            </span>
          )}
        </span>
      ) : null}

      <span className="sr-only">{STATUS_LABEL[status]}</span>
    </div>
  )
}
