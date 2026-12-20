"use client"

import * as React from "react"
import { CalendarIcon, CheckIcon, ChevronDownIcon } from "lucide-react"

import { cn } from "../lib/utils.ts"
import { Chip } from "./chip.tsx"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./dropdown-menu.tsx"
import { useCountUp } from "../hooks/use-count-up.ts"

/**
 * 图表卡片的共享外壳（registry:ui）。
 * 为 block 层提供统一的取色、卡片容器、标题计数头与周期切换胶囊，
 * 使各类图表块无需互相依赖即可复用同一套 token 化 chrome。
 */

/* ---------------------------------------------------------------- palette */

export type ChartTone = { color: string; activeColor: string }

/** 仅使用主题 chart-1..5 token，亮暗主题与三套皮肤自动切换。 */
export const CHART_TONES: ChartTone[] = [
  { color: "var(--chart-1)", activeColor: "var(--chart-1)" },
  { color: "var(--chart-2)", activeColor: "var(--chart-2)" },
  { color: "var(--chart-3)", activeColor: "var(--chart-3)" },
  { color: "var(--chart-4)", activeColor: "var(--chart-4)" },
  { color: "var(--chart-5)", activeColor: "var(--chart-5)" },
]

/** 显式颜色优先，否则按索引循环图表 token。 */
export function resolveTone(index: number, color?: string, activeColor?: string): ChartTone {
  if (color) {
    return {
      color,
      activeColor: activeColor ?? `color-mix(in oklab, ${color} 82%, var(--foreground))`,
    }
  }
  const tones = CHART_TONES
  return (
    tones[((index % tones.length) + tones.length) % tones.length] ?? {
      color: "var(--chart-1)",
      activeColor: "var(--chart-1)",
    }
  )
}

/**
 * 单色（mono）观感：亮色用中灰、暗色用近白，跟随色板自动反转，
 * 由 `--muted-foreground` / `--foreground` 两组语义令牌承担。
 */
export const MONO_TONE: ChartTone = {
  color: "var(--muted-foreground)",
  activeColor: "var(--foreground)",
}

export type DeltaColor = "lime" | "rose" | "neutral"

/** 把涨跌比例（`0.052` → `+5.2%`）格式化为文案并选定状态色。 */
export function describeDelta(delta: number): { label: string; color: DeltaColor } {
  const pct = Math.round(Math.abs(delta) * 1000) / 10
  if (pct === 0) return { label: "0.0%", color: "neutral" }
  return { label: `${delta > 0 ? "+" : "-"}${pct}%`, color: delta > 0 ? "lime" : "rose" }
}

export const formatNumber = (n: number) => n.toLocaleString("en-US")

/** 数值自身的小数位（最多两位），让计数动画保留 "48.8" 这类精度。 */
function decimalsOf(n: number) {
  if (Number.isInteger(n)) return 0
  return Math.abs(n * 10 - Math.round(n * 10)) < 1e-6 ? 1 : 2
}

/** 以最小单位为步长滚动，再缩放回来，从而保住小数。 */
function useCountUpPrecise(value: number) {
  const scale = 10 ** decimalsOf(value)
  return useCountUp(Math.round(value * scale)) / scale
}

/* ------------------------------------------------------------------ shell */

/** 图表卡外壳：支持标准与紧凑密度、次级/卡片/无框嵌入式三种底面，避免嵌套双边框。 */
export function ChartCard({
  density = "default",
  surface = "secondary",
  className,
  children,
  ...props
}: React.ComponentProps<"section"> & {
  density?: "default" | "compact"
  surface?: "secondary" | "card" | "bare"
}) {
  return (
    <section
      data-slot="chart-card"
      data-density={density}
      className={cn(
        "@container/chart flex w-full min-w-0 flex-col",
        surface === "bare"
          ? "bg-transparent px-0 py-0"
          : surface === "card"
            ? "rounded-xl border border-border/80 bg-card"
            : "rounded-xl border border-border/70 bg-secondary",
        density === "compact"
          ? surface === "bare"
            ? "h-auto min-h-0 gap-3"
            : "h-auto min-h-0 gap-3 px-3.5 pt-3 pb-3"
          : "h-full gap-4 px-4 pt-4 pb-3",
        className,
      )}
      {...props}
    >
      {children}
    </section>
  )
}

/* ----------------------------------------------------------------- header */

export function ChartHeader({
  label,
  value,
  format = formatNumber,
  delta,
  hovering = false,
  fadeKey,
  range,
  ranges,
  rangeId,
  onRangeChange,
  trailing,
  compact = false,
  className,
}: {
  /** 顶部次级标题；悬浮时切换为当前项的 name。 */
  label: string
  /** 主数字，随计数动画滚动；省略则只渲染单行标题（环形图用）。 */
  value?: number | undefined
  format?: ((n: number) => string) | undefined
  /** 主数字旁的涨跌胶囊，悬浮时隐藏，让当前值独立呈现。 */
  delta?: { label: string; color: DeltaColor } | undefined
  hovering?: boolean | undefined
  /** 改变该 key 会重播数字的淡入（如 `String(activeIndex)`）。 */
  fadeKey?: string | undefined
  /** 右侧静态周期胶囊（"近 30 天"）。存在 `ranges` 时忽略。 */
  range?: string | undefined
  /** 可选周期列表 —— 胶囊变为下拉。 */
  ranges?: ChartRangeOption[] | undefined
  rangeId?: string | undefined
  onRangeChange?: ((id: string) => void) | undefined
  /** 其它尾部控件，渲染在周期胶囊之前。 */
  trailing?: React.ReactNode
  /** 紧凑排布，适配窄侧栏。 */
  compact?: boolean | undefined
  className?: string | undefined
}) {
  const display = useCountUpPrecise(value ?? 0)

  return (
    <div className={cn("flex w-full items-start justify-between gap-3", className)}>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p className={cn("w-full truncate text-muted-foreground", compact ? "text-xs" : "text-sm")}>
          {label}
        </p>
        {value !== undefined && (
          <div className="flex w-full items-center gap-2">
            <p
              key={fadeKey}
              className={cn(
                "animate-in truncate leading-tight font-medium text-foreground tabular-nums fade-in-0 duration-200 motion-reduce:animate-none",
                compact ? "text-xl" : "text-2xl",
              )}
            >
              {format(display)}
            </p>
            {delta && (
              <Chip
                variant="bold"
                color={delta.color}
                className={cn("shrink-0", hovering && "invisible")}
              >
                {delta.label}
              </Chip>
            )}
          </div>
        )}
      </div>
      {trailing}
      {ranges && ranges.length > 0 ? (
        <ChartRangeSelect ranges={ranges} value={rangeId} onChange={onRangeChange} />
      ) : (
        range && <ChartRangePill label={range} />
      )}
    </div>
  )
}

/** 周期胶囊的共用 chrome：32px 高、跟随 --radius 的圆角 + 发丝边框。 */
const RANGE_PILL =
  "flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-border bg-background ps-2 pe-2.5 text-sm text-foreground"

/** 静态周期胶囊（不可点）。 */
export function ChartRangePill({ label, className }: { label: string; className?: string }) {
  return (
    <div className={cn(RANGE_PILL, className)}>
      <CalendarIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <span className="whitespace-nowrap">{label}</span>
    </div>
  )
}

/* ------------------------------------------------------------------ ranges */

export type ChartRangeOption = { id: string; label: string }

/**
 * 卡片的可选周期：胶囊文案 + 该周期覆盖的任意数据字段
 * （stages / delta / value …）。未覆盖的字段回退到卡片顶层 props。
 */
export type ChartRange<T extends object = object> = ChartRangeOption & Partial<T>

/**
 * `ranges` 的选择状态。非受控（首个周期或 `defaultId`），
 * `onChange` 回报选择，便于宿主按新周期拉取真实数据。
 */
export function useChartRange<T extends object>(
  ranges: ChartRange<T>[] | undefined,
  defaultId?: string,
  onChange?: (id: string) => void,
) {
  const [selectedId, setSelectedId] = React.useState<string | undefined>(defaultId)
  const selected = ranges?.find((r) => r.id === selectedId) ?? ranges?.[0]
  const select = (id: string) => {
    setSelectedId(id)
    onChange?.(id)
  }
  return { selected, selectedId: selected?.id, select }
}

/** 周期胶囊的下拉形态：chevron 随展开翻转，当前项带勾选。 */
export function ChartRangeSelect({
  ranges,
  value,
  onChange,
  className,
}: {
  ranges: ChartRangeOption[]
  value?: string | undefined
  onChange?: ((id: string) => void) | undefined
  className?: string | undefined
}) {
  const current = ranges.find((r) => r.id === value) ?? ranges[0]

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="切换统计周期"
        className={cn(
          RANGE_PILL,
          "pe-1.5 transition-colors duration-150 ease-out hover:bg-muted data-[state=open]:bg-muted motion-reduce:transition-none",
          className,
        )}
      >
        <CalendarIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="whitespace-nowrap">{current?.label}</span>
        <ChevronDownIcon
          className="size-4 shrink-0 text-muted-foreground transition-transform duration-200 ease-out data-[state=open]:rotate-180 motion-reduce:transition-none"
          aria-hidden
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        {ranges.map((item) => {
          const selected = item.id === current?.id
          return (
            <DropdownMenuItem
              key={item.id}
              onSelect={() => onChange?.(item.id)}
              className="gap-2 text-sm"
            >
              <span className="flex-1">{item.label}</span>
              {selected && <CheckIcon className="size-4 shrink-0 text-muted-foreground" />}
            </DropdownMenuItem>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
