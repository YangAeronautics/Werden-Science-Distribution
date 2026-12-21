"use client"

import * as React from "react"
import { SearchIcon } from "lucide-react"

import {
  AGENT_BRANDS,
  matchAgentBrand,
  type AgentBrand,
} from "../lib/agent-brands.ts"
import { cn } from "../lib/utils.ts"
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "./empty.tsx"
import { AgentMark, type AgentMarkSize } from "./agent-mark.tsx"

export type AgentLogoGridColumns = 3 | 4 | 6

export interface AgentLogoGridProps
  extends Omit<React.ComponentProps<"div">, "onSelect" | "children"> {
  brands?: readonly AgentBrand[]
  /** 受控选中项；null 表示未选 */
  selectedId?: string | null
  onSelect?: ((brand: AgentBrand) => void) | undefined
  /** 宽容器下的列数；窄容器固定 3 列，不出现横向滚动 */
  columns?: AgentLogoGridColumns
  searchable?: boolean
  searchPlaceholder?: string
  emptyLabel?: string
  markSize?: AgentMarkSize
}

const GRID_CLASS: Record<AgentLogoGridColumns, string> = {
  3: "grid-cols-3",
  4: "grid-cols-3 @xl/logo-grid:grid-cols-4",
  6: "grid-cols-3 @xl/logo-grid:grid-cols-4 @3xl/logo-grid:grid-cols-6",
}

/**
 * 客户端选择网格：标记 + 短名，整块是按钮，选中态由调用方持有。
 * 搜索只在 searchable 时出现——已在小面板里放过的列表不该再吃一次键入焦点。
 */
export function AgentLogoGrid({
  brands = AGENT_BRANDS,
  selectedId = null,
  onSelect,
  columns = 4,
  searchable = false,
  searchPlaceholder = "搜索客户端、厂牌或别名",
  emptyLabel = "没有匹配的客户端",
  markSize = "md",
  className,
  ...props
}: AgentLogoGridProps) {
  const [query, setQuery] = React.useState("")
  const inputId = React.useId()

  const filtered = React.useMemo(
    () => brands.filter((brand) => matchAgentBrand(brand, query)),
    [brands, query]
  )

  return (
    <div
      {...props}
      data-slot="agent-logo-grid"
      data-columns={columns}
      className={cn("@container/logo-grid flex w-full min-w-0 flex-col gap-2", className)}
    >
      {searchable ? (
        <div className="flex min-w-0 items-center gap-2">
          <label htmlFor={inputId} className="sr-only">
            {searchPlaceholder}
          </label>
          <div className="relative min-w-0 flex-1">
            <SearchIcon
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
            />
            <input
              id={inputId}
              type="search"
              value={query}
              placeholder={searchPlaceholder}
              onChange={(event) => setQuery(event.target.value)}
              className="h-8 w-full min-w-0 rounded-md border border-input bg-transparent pr-2.5 pl-8 text-xs outline-none transition-[color,box-shadow] motion-reduce:transition-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50"
            />
          </div>
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
            {filtered.length}/{brands.length}
          </span>
        </div>
      ) : null}

      {filtered.length === 0 ? (
        <Empty className="rounded-lg border border-dashed py-8">
          <EmptyHeader>
            <EmptyTitle className="text-sm">{emptyLabel}</EmptyTitle>
            <EmptyDescription className="text-xs">
              换一个关键词，或清空搜索后重试。
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <div role="radiogroup" aria-label="客户端标记" className={cn("grid gap-2", GRID_CLASS[columns])}>
          {filtered.map((brand) => {
            const selected = brand.id === selectedId
            return (
              <button
                key={brand.id}
                type="button"
                role="radio"
                aria-checked={selected}
                title={`${brand.name} · ${brand.vendor}`}
                onClick={() => onSelect?.(brand)}
                className={cn(
                  "flex min-w-0 flex-col items-center gap-1.5 rounded-xl border bg-card p-2 text-center transition-colors outline-none",
                  "hover:bg-accent focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50",
                  "motion-reduce:transition-none",
                  selected && "border-primary/40 bg-primary/10"
                )}
              >
                <AgentMark brand={brand} size={markSize} decorative />
                <span className="w-full truncate text-xs font-medium text-foreground">
                  {brand.short}
                </span>
                <span className="w-full truncate text-xs text-muted-foreground">
                  {brand.vendor}
                </span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
