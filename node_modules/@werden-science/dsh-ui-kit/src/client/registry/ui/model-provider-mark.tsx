"use client"

import * as React from "react"
import { BotIcon } from "lucide-react"

import { cn } from "../lib/utils.ts"
import { modelProviderMark } from "./model-providers.ts"

export interface ModelProviderMarkProps
  extends Omit<React.ComponentProps<"span">, "children"> {
  providerId: string
  /** 自定义网关只有显示名时，也尝试按显示名解析已知厂商。 */
  providerName?: string | undefined
  size?: number
  /** auto 保留官方彩色版；mono 显式使用单墨路径。 */
  tone?: "auto" | "mono"
  label?: string | undefined
  decorative?: boolean
}

/**
 * LLM 与服务商公共标记。SVG 路径和官方配色只从 model-providers.ts 读取，
 * 不在这里维护第二份品牌数据；未知服务商退回中性首字或通用机器人图标。
 */
export function ModelProviderMark({
  providerId,
  providerName,
  size = 16,
  tone = "auto",
  label,
  decorative = false,
  className,
  style,
  ...props
}: ModelProviderMarkProps) {
  const mark =
    modelProviderMark(providerId) ??
    (providerName ? modelProviderMark(providerName) : undefined)
  const pixels = Number.isFinite(size) ? Math.max(12, Math.round(size)) : 16
  const uid = React.useId().replace(/[^a-zA-Z0-9]/g, "")
  const useColor = tone === "auto" && mark?.color != null
  const markup = mark ? (useColor ? mark.color : mark.body) : null
  const inlineHtml = React.useMemo(
    () =>
      markup
        ? markup.replace(/mp-[a-zA-Z0-9]+-/g, `mp-${uid}-`)
        : null,
    [markup, uid]
  )
  const accessibleName = label ?? mark?.label ?? providerName ?? providerId

  return (
    <span
      {...props}
      data-slot="model-provider-mark"
      data-provider={providerId.trim().toLowerCase() || undefined}
      data-tone={tone}
      role={decorative ? undefined : "img"}
      aria-label={decorative ? undefined : accessibleName}
      aria-hidden={decorative ? true : undefined}
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center",
        className
      )}
      style={{ width: pixels, height: pixels, ...style }}
    >
      {mark && inlineHtml ? (
        <svg
          viewBox={mark.viewBox}
          className="size-full shrink-0"
          fill={useColor ? "none" : "currentColor"}
          aria-hidden="true"
          focusable="false"
          // Build-time marks from this repository, never caller-supplied SVG.
          dangerouslySetInnerHTML={{ __html: inlineHtml }}
        />
      ) : (providerName ?? providerId).trim() ? (
        <span
          aria-hidden="true"
          className="inline-flex size-full items-center justify-center rounded-sm bg-foreground/10 font-mono text-[0.625em] leading-none font-semibold text-current"
        >
          {(providerName ?? providerId).trim().charAt(0).toUpperCase()}
        </span>
      ) : (
        <BotIcon className="size-full" aria-hidden="true" />
      )}
      {providerId.trim().toLowerCase() === "deepseek-account" ? (
        <span
          aria-hidden="true"
          className="absolute -right-0.5 -bottom-0.5 size-1.5 rounded-full bg-primary ring-1 ring-background"
        />
      ) : null}
    </span>
  )
}
