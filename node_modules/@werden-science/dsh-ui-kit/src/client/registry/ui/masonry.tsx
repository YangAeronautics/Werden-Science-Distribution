"use client"

import * as React from "react"

import { useMotionConfig } from "../hooks/use-motion-config.ts"
import { cn } from "../lib/utils.ts"

const BREAKPOINTS = [
  ["xs", 0],
  ["sm", 576],
  ["md", 768],
  ["lg", 992],
  ["xl", 1200],
  ["xxl", 1600],
] as const

type Breakpoint = (typeof BREAKPOINTS)[number][0]

export type MasonryGap = number | Partial<Record<Breakpoint, number>>

export interface MasonryItem<T = unknown> {
  key: React.Key
  data?: T
  children?: React.ReactNode
  column?: number
  height?: number
}

function responsiveNumber(value: MasonryGap | undefined, width: number, fallback: number) {
  if (typeof value === "number") return value
  if (value == null) return fallback
  let chosen = fallback
  for (const [name, min] of BREAKPOINTS) {
    const next = value[name]
    if (width >= min && next != null) chosen = next
  }
  return chosen
}

function resolveColumns(
  columns: number | Partial<Record<Breakpoint, number>>,
  width: number
) {
  const count =
    typeof columns === "number" ? columns : responsiveNumber(columns, width, 1)
  return Math.max(1, Math.round(count))
}

function resolveGutter(gutter: MasonryGap | [MasonryGap, MasonryGap] | undefined, width: number) {
  if (Array.isArray(gutter)) {
    return [responsiveNumber(gutter[0], width, 0), responsiveNumber(gutter[1], width, 0)] as const
  }
  const gap = responsiveNumber(gutter, width, 0)
  return [gap, gap] as const
}

export function Masonry<T>({
  columns = 3,
  gutter = 0,
  items,
  itemRender,
  fresh = false,
  onLayoutChange,
  className,
  ref,
}: {
  columns?: number | Partial<Record<Breakpoint, number>>
  gutter?: MasonryGap | [MasonryGap, MasonryGap]
  items: MasonryItem<T>[]
  itemRender?: (item: MasonryItem<T>) => React.ReactNode
  fresh?: boolean
  onLayoutChange?: (layout: { key: React.Key; column: number }[]) => void
  className?: string
  ref?: React.Ref<HTMLDivElement>
}) {
  const { ref: motionRef, shouldAnimate } = useMotionConfig<HTMLDivElement>(ref)
  const [node, setNode] = React.useState<HTMLDivElement | null>(null)
  const [width, setWidth] = React.useState(0)
  const heightsRef = React.useRef<Record<string, number>>({})
  const [tick, setTick] = React.useState(0)
  const onLayoutChangeRef = React.useRef(onLayoutChange)
  onLayoutChangeRef.current = onLayoutChange

  const setRoot = React.useCallback(
    (element: HTMLDivElement | null) => {
      setNode(element)
      motionRef(element)
    },
    [motionRef]
  )

  React.useLayoutEffect(() => {
    if (!node) return
    const observer = new ResizeObserver(([entry]) => {
      const next = Math.round(entry?.contentRect.width ?? 0)
      setWidth((previous) => (previous === next ? previous : next))
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [node])

  const columnCount = resolveColumns(columns, width)
  const [gapX, gapY] = resolveGutter(gutter, width)
  const columnWidth =
    width > 0 ? Math.max(0, (width - gapX * (columnCount - 1)) / columnCount) : 0

  const itemKey = items.map((item) => String(item.key)).join("|")

  React.useLayoutEffect(() => {
    if (!node) return
    const elements = [...node.querySelectorAll<HTMLElement>("[data-masonry-key]")]
    const observer = new ResizeObserver((entries) => {
      let changed = false
      for (const entry of entries) {
        const key = entry.target.getAttribute("data-masonry-key")
        const height = Math.round(entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height)
        if (!key || height <= 0 || heightsRef.current[key] === height) continue
        heightsRef.current[key] = height
        changed = true
        if (!fresh) observer.unobserve(entry.target)
      }
      if (changed) setTick((value) => value + 1)
    })
    for (const element of elements) observer.observe(element)
    return () => observer.disconnect()
  }, [node, itemKey, columnWidth, fresh])

  const heights = heightsRef.current
  const columnsTop = Array.from({ length: columnCount }, () => 0)
  const placed = items.map((item) => {
    const pinned = item.column
    const column =
      pinned != null && pinned >= 0 && pinned < columnCount
        ? pinned
        : columnsTop.indexOf(Math.min(...columnsTop))
    const top = columnsTop[column] ?? 0
    const height = item.height ?? heights[String(item.key)] ?? 0
    columnsTop[column] = top + height + (height > 0 ? gapY : 0)
    return { item, column, top }
  })
  const totalHeight = Math.max(0, ...columnsTop.map((value, index) => {
    const columnItems = placed.filter((entry) => entry.column === index && (entry.item.height ?? heights[String(entry.item.key)] ?? 0) > 0)
    if (columnItems.length === 0) return 0
    return value - gapY
  }))

  const layoutKey = placed.map((entry) => `${String(entry.item.key)}:${entry.column}`).join("|")
  React.useEffect(() => {
    onLayoutChangeRef.current?.(placed.map((entry) => ({ key: entry.item.key, column: entry.column })))
  }, [layoutKey])

  void tick

  return (
    <div
      ref={setRoot}
      data-slot="masonry"
      className={cn("relative w-full", className)}
      style={{ height: width > 0 ? totalHeight : undefined }}
    >
      {placed.map(({ item, column, top }) => (
        <div
          key={item.key}
          data-slot="masonry-item"
          data-masonry-key={String(item.key)}
          className={cn(
            "absolute top-0 left-0",
            shouldAnimate && "transition-transform duration-300 motion-reduce:transition-none"
          )}
          style={{
            width: columnWidth || undefined,
            transform: `translate3d(${column * (columnWidth + gapX)}px, ${top}px, 0)`,
          }}
        >
          {item.children ?? itemRender?.(item)}
        </div>
      ))}
    </div>
  )
}
