"use client"

import * as React from "react"

import {
  getAgentBrand,
  type AgentBrand,
  type AgentBrandId,
} from "../lib/agent-brands.ts"
import { cn } from "../lib/utils.ts"
import { AgentMark } from "./agent-mark.tsx"
import type { AgentPresenceStatus } from "./agent-brand-avatar.tsx"

export interface AgentBrandRowProps
  extends Omit<React.ComponentProps<"div">, "onSelect" | "children"> {
  brand: AgentBrandId | AgentBrand | string
  /** 当前模型，例如 "claude-4.5-sonnet" */
  model?: string
  status?: AgentPresenceStatus
  /** 副行补充，例如「12 个会话 · 3 小时前」 */
  meta?: string
  selected?: boolean
  onSelect?: ((brand: AgentBrand) => void) | undefined
  /** 右侧操作槽：给了就不再把身份区做成按钮 */
  actions?: React.ReactNode
  logoSrc?: string | undefined
}

const STATUS_LABEL: Record<AgentPresenceStatus, string> = {
  running: "运行中",
  waiting: "等待",
  idle: "空闲",
  offline: "离线",
  error: "出错",
}

const STATUS_CLASS: Record<AgentPresenceStatus, string> = {
  running: "bg-success/10 text-success",
  waiting: "bg-warning/15 text-warning",
  idle: "bg-muted text-muted-foreground",
  offline: "bg-muted text-muted-foreground",
  error: "bg-destructive/10 text-destructive",
}

/**
 * 客户端行：标记、名字、厂牌与模型、状态，右侧留操作槽。
 * 没有操作槽时整块身份区是按钮（受控选中），有操作槽时只让按钮点中间，避免按钮里套按钮。
 */
export function AgentBrandRow({
  brand,
  model,
  status,
  meta,
  selected = false,
  onSelect,
  actions,
  logoSrc,
  className,
  ...props
}: AgentBrandRowProps) {
  const resolved = getAgentBrand(brand)

  const identity = (
    <>
      <AgentMark brand={resolved} size="md" logoSrc={logoSrc} decorative />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5 text-left">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="truncate text-sm font-medium text-foreground">{resolved.name}</span>
          {status ? (
            <span
              className={cn(
                "shrink-0 rounded-full px-1.5 py-0.5 text-xs font-medium",
                STATUS_CLASS[status]
              )}
            >
              {STATUS_LABEL[status]}
            </span>
          ) : null}
        </span>
        <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          <span className="shrink-0 truncate">{resolved.vendor}</span>
          {model ? (
            <span className="min-w-0 truncate font-mono" title={model}>
              {model}
            </span>
          ) : null}
        </span>
        {meta ? <span className="truncate text-xs text-muted-foreground/80">{meta}</span> : null}
      </span>
    </>
  )

  return (
    <div
      {...props}
      data-slot="agent-brand-row"
      data-brand={resolved.id}
      data-selected={selected || undefined}
      className={cn(
        "flex w-full min-w-0 items-center gap-2 rounded-xl border bg-card p-2.5 text-card-foreground transition-colors motion-reduce:transition-none",
        selected && "border-primary/40 bg-primary/10",
        className
      )}
    >
      {onSelect && !actions ? (
        <button
          type="button"
          aria-pressed={selected}
          onClick={() => onSelect(resolved)}
          className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          {identity}
        </button>
      ) : (
        <div className="flex min-w-0 flex-1 items-center gap-2.5">{identity}</div>
      )}

      {actions ? <div className="shrink-0">{actions}</div> : null}
    </div>
  )
}
