"use client"

import * as React from "react"

import { AGENT_BRAND_MARKS, AGENT_BRAND_MARK_META } from "../lib/agent-brand-marks.ts"
import {
  agentBrandTone,
  getAgentBrand,
  type AgentBrand,
  type AgentBrandId,
  type AgentBrandShape,
} from "../lib/agent-brands.ts"
import { cn } from "../lib/utils.ts"

export type AgentMarkSize = "xs" | "sm" | "md" | "lg" | "xl"

export interface AgentMarkProps
  extends Omit<React.ComponentProps<"span">, "children"> {
  /** id 或完整 brand 对象；未知 id 会退化为自绘单字标记 */
  brand: AgentBrandId | AgentBrand | string
  size?: AgentMarkSize
  /** 覆盖内置标记；给 data: URI 或图片地址即可换成调用方自己的图形 */
  logoSrc?: string | undefined
  /** auto 使用主题化矢量标记或原始位图，mono 整体转灰（用于单色工具条）。 */
  tone?: "auto" | "mono"
  /** 只影响未知 id 的自绘回退轮廓；内置标记保持官方外形 */
  shape?: AgentBrandShape
  /** 无障碍名称；缺省用 brand.name */
  label?: string
  /** 旁边已有可读名字时设 true：标记降为纯装饰，不再占用读屏 */
  decorative?: boolean
}

const SIZE_PX: Record<AgentMarkSize, number> = {
  xs: 20,
  sm: 24,
  md: 32,
  lg: 40,
  xl: 56,
}

/** 未知 id 的自绘轮廓：形状编码分类，颜色取图表色阶 */
const SHAPE_PATHS: Record<AgentBrandShape, string> = {
  circle: "M20 2a18 18 0 1 1 0 36 18 18 0 0 1 0-36Z",
  squircle: "M12 3h16a9 9 0 0 1 9 9v16a9 9 0 0 1-9 9H12a9 9 0 0 1-9-9V12a9 9 0 0 1 9-9Z",
  shield: "M20 2l15 6v12c0 10-7 15.5-15 18C12 35.5 5 30 5 20V8l15-6Z",
  hex: "M20 2l15 9v18l-15 9-15-9V11l15-9Z",
}

/**
 * 智能体标记：默认渲染随库分发、带归属说明的官方标记（见 docs/brand-icons-notice.md），
 * 只对未收录的 id 退回自绘几何单字，这样统计页里既有真实品牌识别，也没有凭空发明新品牌。
 *
 * 颜色规则：官方彩色版标记自带十六进制原色，**不跟随主题**——换皮肤、切亮暗都不会改色；
 * 官方只有单色墨的标记用 currentColor 跟随所在文字的颜色（这也是它在深色底上仍然可见的原因）。
 * 需要整条工具栏统一转灰时用 tone="mono"，那是显式的降级，不是默认行为。
 */
export function AgentMark({
  brand,
  size = "md",
  logoSrc,
  tone = "auto",
  shape,
  label,
  decorative = false,
  className,
  style,
  ...props
}: AgentMarkProps) {
  const resolved = getAgentBrand(brand)
  const bundled = AGENT_BRAND_MARKS[resolved.id]
  const meta = AGENT_BRAND_MARK_META[resolved.id]
  const px = SIZE_PX[size]

  // 位图（含 PNG data URI）走 <img>；矢量标记内联，才能跟着尺寸无损缩放
  const imageSrc = logoSrc ?? (bundled?.startsWith("data:") ? bundled : undefined)
  const inlineSvg = logoSrc ? null : bundled && !bundled.startsWith("data:") ? bundled : null
  // 同一页里同一品牌可能出现多次（网格 + 行 + 胶囊），渐变 id 必须按实例再区分一次，
  // 否则后来注入的标记会复用别人的 defs
  const uid = React.useId().replace(/[^a-zA-Z0-9]/g, "")
  const inlineHtml = React.useMemo(
    () => (inlineSvg ? inlineSvg.replace(/abm-[a-zA-Z0-9]+-/g, `abm-${uid}-`) : null),
    [inlineSvg, uid]
  )
  const outline = shape ?? resolved.shape
  const glyph = resolved.monogram.slice(0, 2)
  const accessibleName = label ?? resolved.name

  return (
    <span
      {...props}
      data-slot="agent-mark"
      data-brand={resolved.id}
      data-shape={outline}
      data-bundled={Boolean(bundled) || undefined}
      data-ink={bundled ? (meta?.ink ?? "color") : undefined}
      data-tile={meta?.tile ? "true" : undefined}
      role={decorative ? undefined : "img"}
      aria-label={decorative ? undefined : accessibleName}
      aria-hidden={decorative ? true : undefined}
      className={cn(
        "inline-flex shrink-0 items-center justify-center",
        tone === "mono" && "grayscale opacity-80",
        className
      )}
      style={{
        width: px,
        height: px,
        color: bundled || tone === "mono" ? undefined : agentBrandTone(resolved.tone),
        ...style,
      }}
    >
      {imageSrc ? (
        <img
          src={imageSrc}
          alt=""
          aria-hidden="true"
          className={cn(
            "object-contain p-0.5",
            meta?.tile ? "size-[82%]" : "size-full"
          )}
        />
      ) : inlineHtml ? (
        <span
          aria-hidden="true"
          className={cn(
            "flex size-full items-center justify-center p-0.5 [&>svg]:block",
            // 铺满型徽标（圆角方块、实心块）画到盒子边缘会显得比线性标大一圈，按 82% 绘制
            meta?.tile ? "[&>svg]:size-[82%]" : "[&>svg]:size-full"
          )}
          // 生成脚本已去掉 script/style/on*/外部 href，并给渐变与裁剪 id 加了品牌前缀
          dangerouslySetInnerHTML={{ __html: inlineHtml }}
        />
      ) : (
        <svg
          viewBox="0 0 40 40"
          width={px}
          height={px}
          aria-hidden="true"
          focusable="false"
          className="block"
        >
          <path
            d={SHAPE_PATHS[outline]}
            fill="currentColor"
            fillOpacity={0.14}
            stroke="currentColor"
            strokeOpacity={0.45}
            strokeWidth={1.5}
          />
          <text
            x={20}
            y={20}
            dy="0.35em"
            textAnchor="middle"
            fill="currentColor"
            fontSize={glyph.length > 1 ? 13 : 17}
            fontWeight={600}
            letterSpacing={glyph.length > 1 ? "-0.03em" : "0"}
          >
            {glyph}
          </text>
        </svg>
      )}
    </span>
  )
}
