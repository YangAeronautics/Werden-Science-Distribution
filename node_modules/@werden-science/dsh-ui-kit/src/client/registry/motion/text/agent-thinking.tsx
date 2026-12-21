"use client"

import * as React from "react"

import { useMotionConfig } from "../../hooks/use-motion-config.ts"
import { cn } from "../../lib/utils.ts"

export type AgentThinkingVariant = "wave" | "spin" | "stars" | "infinity"
export type AgentThinkingTone =
  | "subtle"
  | "default"
  | "primary"
  | "accent"
  | "success"
  | "warning"

export interface AgentThinkingProps extends React.ComponentProps<"div"> {
  /** 动画变体：对角点阵波浪 | 顺时针点阵 | 星光闪烁 | 莫比乌斯彗星轨 */
  variant?: AgentThinkingVariant
  /** 状态文案，如 "正在深度推理" 或 "正在检索知识库" */
  label?: string
  /** 语义色调，accent 自动绑定当前皮肤的 --glow 微光色 */
  tone?: AgentThinkingTone
  /** 是否开启文案流光扫过效果 */
  shimmer?: boolean
  /** 是否显示挂载以来的实时秒表计时 */
  showTimer?: boolean
}

const TONE_COLORS: Record<AgentThinkingTone, string> = {
  subtle: "color-mix(in oklab, var(--muted-foreground) 72%, transparent)",
  default: "var(--muted-foreground)",
  primary: "var(--foreground)",
  accent: "var(--glow, var(--primary))",
  success: "var(--success)",
  warning: "var(--warning)",
}

const VARIANT_TONE: Record<AgentThinkingVariant, AgentThinkingTone> = {
  wave: "accent",
  spin: "default",
  stars: "accent",
  infinity: "accent",
}

/* ------------------------------------------------------------------- dots */

const DOTS_GRID = 3
const DOTS_SIZE = 4
const DOTS_GAP = 2
const DOTS_TICK_MS = 85
const DOTS_FADE_MS = 220
const DOTS_TRAIL = 0.32
const DOTS_MIN_OPACITY = 0.14
const DOTS_PHASE_STEP = 1 / 8

const DOTS_SEED = [0.55, 0.3, 0.15, 0.85, 0.55, 0.3, 1, 0.85, 0.55]

function dotScalar(variant: "wave" | "spin", col: number, row: number) {
  const m = DOTS_GRID - 1
  if (variant === "wave") {
    return ((col + row) / (2 * m)) * (DOTS_GRID / (DOTS_GRID + 1))
  }
  const center = m / 2
  return (Math.atan2(row - center, col - center) / (2 * Math.PI) + 1) % 1
}

function dotOpacities(variant: "wave" | "spin", phase: number) {
  return Array.from({ length: DOTS_GRID * DOTS_GRID }, (_, i) => {
    const s = dotScalar(variant, i % DOTS_GRID, Math.floor(i / DOTS_GRID))
    const behind = (phase - s + 1) % 1
    const lit = Math.max(0, 1 - behind / DOTS_TRAIL) ** 1.5
    return DOTS_MIN_OPACITY + (1 - DOTS_MIN_OPACITY) * lit
  })
}

function DotsIndicator({
  variant,
  animate,
}: {
  variant: "wave" | "spin"
  animate: boolean
}) {
  const [opacities, setOpacities] = React.useState<number[]>(DOTS_SEED)

  React.useEffect(() => {
    if (!animate) {
      setOpacities(DOTS_SEED)
      return
    }
    let phase = 0
    const id = window.setInterval(() => {
      phase = (phase + DOTS_PHASE_STEP) % 1
      setOpacities(dotOpacities(variant, phase))
    }, DOTS_TICK_MS)
    return () => window.clearInterval(id)
  }, [variant, animate])

  return (
    <span
      aria-hidden="true"
      data-slot="fx-agent-thinking-dots"
      className="grid shrink-0"
      style={{
        gridTemplateColumns: `repeat(${DOTS_GRID}, ${DOTS_SIZE}px)`,
        gap: DOTS_GAP,
      }}
    >
      {opacities.map((opacity, i) => (
        <span
          key={i}
          className="rounded-[1px] bg-current"
          style={{
            width: DOTS_SIZE,
            height: DOTS_SIZE,
            opacity,
            transition: animate ? `opacity ${DOTS_FADE_MS}ms ease` : undefined,
          }}
        />
      ))}
    </span>
  )
}

/* ------------------------------------------------------------------ stars */

const STAR_PERIOD_S = 1.4
const STAR_SIZE = 14
const STAR_LAYOUT = [
  { x: 50, y: 46, scale: 1 },
  { x: 18, y: 22, scale: 0.55 },
  { x: 82, y: 26, scale: 0.45 },
  { x: 78, y: 76, scale: 0.55 },
  { x: 22, y: 78, scale: 0.4 },
]
const STAR_PATH =
  "M12 0C13 7 17 11 24 12C17 13 13 17 12 24C11 17 7 13 0 12C7 11 11 7 12 0Z"

function StarsIndicator({ animate }: { animate: boolean }) {
  const box = STAR_SIZE * 1.5
  return (
    <span
      aria-hidden="true"
      data-slot="fx-agent-thinking-stars"
      className="relative block shrink-0"
      style={{ width: box, height: box }}
    >
      {STAR_LAYOUT.map((star, i) => {
        const size = STAR_SIZE * star.scale
        return (
          <svg
            key={i}
            viewBox="0 0 24 24"
            className={cn("absolute", animate && "fx-thinking-star")}
            style={{
              width: size,
              height: size,
              left: `${star.x}%`,
              top: `${star.y}%`,
              marginLeft: -size / 2,
              marginTop: -size / 2,
              animationDuration: `${STAR_PERIOD_S}s`,
              animationDelay: `${(i * STAR_PERIOD_S * 0.7) / STAR_LAYOUT.length}s`,
            }}
          >
            <path d={STAR_PATH} fill="currentColor" />
          </svg>
        )
      })}
    </span>
  )
}

/* --------------------------------------------------------------- infinity */

const INFINITY_WIDTH = 32
const INFINITY_TRAIL = 14
const INFINITY_STROKE = 2.75
const INFINITY_DURATION_S = 1.25
const INFINITY_PATH =
  "M28 14C33 5 47 5 47 14C47 23 33 23 28 14C23 5 9 5 9 14C9 23 23 23 28 14Z"

function InfinityIndicator({ animate }: { animate: boolean }) {
  return (
    <svg
      aria-hidden="true"
      data-slot="fx-agent-thinking-infinity"
      viewBox="0 0 56 28"
      className="shrink-0"
      style={{
        width: INFINITY_WIDTH,
        height: INFINITY_WIDTH / 2,
        margin: "0 -4px",
      }}
    >
      <path
        d={INFINITY_PATH}
        fill="none"
        stroke="currentColor"
        strokeWidth={INFINITY_STROKE}
        opacity={0.18}
      />
      <path
        d={INFINITY_PATH}
        pathLength={100}
        fill="none"
        stroke="currentColor"
        strokeWidth={INFINITY_STROKE}
        strokeLinecap="round"
        strokeDasharray={`${INFINITY_TRAIL} ${100 - INFINITY_TRAIL}`}
        className={cn(animate && "fx-thinking-comet")}
        style={{ animationDuration: `${INFINITY_DURATION_S}s` }}
      />
    </svg>
  )
}

/* ------------------------------------------------------------------ timer */

function ElapsedTimer({ active }: { active: boolean }) {
  const [elapsed, setElapsed] = React.useState(0)

  React.useEffect(() => {
    if (!active) return
    const started = performance.now()
    const id = window.setInterval(
      () => setElapsed((performance.now() - started) / 1000),
      100
    )
    return () => window.clearInterval(id)
  }, [active])

  return (
    <span
      data-slot="fx-agent-thinking-timer"
      className="font-mono text-xs text-muted-foreground/80 tabular-nums"
    >
      {elapsed.toFixed(1)}s
    </span>
  )
}

/* ----------------------------------------------------------------- root */

export function AgentThinking({
  variant = "wave",
  label = "正在思考",
  tone,
  shimmer = true,
  showTimer = true,
  className,
  ref: forwardedRef,
  ...props
}: AgentThinkingProps) {
  const { ref, shouldAnimate, isDocumentVisible } =
    useMotionConfig<HTMLDivElement>(forwardedRef)
  const resolvedColor = TONE_COLORS[tone ?? VARIANT_TONE[variant]]

  return (
    <div
      {...props}
      ref={ref}
      role="status"
      data-slot="fx-agent-thinking"
      data-variant={variant}
      className={cn("inline-flex items-center gap-2.5 text-sm", className)}
      style={
        {
          color: resolvedColor,
          "--fx-thinking-color": resolvedColor,
          ...props.style,
        } as React.CSSProperties
      }
    >
      {(variant === "wave" || variant === "spin") && (
        <DotsIndicator variant={variant} animate={shouldAnimate} />
      )}
      {variant === "stars" && <StarsIndicator animate={shouldAnimate} />}
      {variant === "infinity" && <InfinityIndicator animate={shouldAnimate} />}
      <span
        data-slot="fx-agent-thinking-label"
        className={cn(
          "font-medium text-foreground/90",
          shimmer && shouldAnimate && "fx-thinking-shimmer"
        )}
      >
        {label}
      </span>
      {showTimer && <ElapsedTimer active={isDocumentVisible} />}
    </div>
  )
}
