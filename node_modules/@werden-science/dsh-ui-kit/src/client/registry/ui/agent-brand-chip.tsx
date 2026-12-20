import * as React from "react"

import {
  getAgentBrand,
  type AgentBrand,
  type AgentBrandId,
} from "../lib/agent-brands.ts"
import { cn } from "../lib/utils.ts"
import { AgentMark } from "./agent-mark.tsx"

export type AgentBrandChipVariant = "outline" | "soft" | "ghost"
export type AgentBrandChipSize = "xs" | "sm" | "md"

export interface AgentBrandChipProps
  extends Omit<React.ComponentProps<"span">, "children"> {
  brand: AgentBrandId | AgentBrand | string
  /** 当前模型，跟在名字后面用等宽字显示 */
  model?: string
  variant?: AgentBrandChipVariant
  size?: AgentBrandChipSize
  logoSrc?: string
}

const VARIANT_CLASS: Record<AgentBrandChipVariant, string> = {
  outline: "border bg-transparent",
  soft: "border border-transparent bg-secondary text-secondary-foreground",
  ghost: "border border-transparent text-muted-foreground",
}

const SIZE_CLASS: Record<AgentBrandChipSize, string> = {
  xs: "h-5 gap-1 rounded-md px-1.5 text-xs",
  sm: "h-6 gap-1.5 rounded-md px-2 text-xs",
  md: "h-7 gap-1.5 rounded-lg px-2 text-sm",
}

const MARK_SIZE: Record<AgentBrandChipSize, "xs" | "sm" | "md"> = {
  xs: "xs",
  sm: "xs",
  md: "sm",
}

/**
 * 紧凑客户端胶囊：标记 + 短名 (+ 模型)。
 * 标记本身是装饰，名字已经给出可读文本，读屏不会重复念一遍。
 */
export function AgentBrandChip({
  brand,
  model,
  variant = "outline",
  size = "sm",
  logoSrc,
  title,
  className,
  ...props
}: AgentBrandChipProps) {
  const resolved = getAgentBrand(brand)

  return (
    <span
      {...props}
      data-slot="agent-brand-chip"
      data-brand={resolved.id}
      data-variant={variant}
      title={title ?? `${resolved.name} · ${resolved.vendor}`}
      className={cn(
        "inline-flex max-w-full min-w-0 items-center whitespace-nowrap",
        SIZE_CLASS[size],
        VARIANT_CLASS[variant],
        className
      )}
    >
      <AgentMark brand={resolved} size={MARK_SIZE[size]} logoSrc={logoSrc} decorative />
      <span className="min-w-0 truncate font-medium text-foreground">{resolved.short}</span>
      {model ? (
        <span className="min-w-0 truncate font-mono text-xs text-muted-foreground">
          {model}
        </span>
      ) : null}
    </span>
  )
}
