"use client"

import * as React from "react"
import { LayoutGridIcon, ListIcon, SearchIcon, XIcon } from "lucide-react"

import {
  AGENT_BRANDS,
  AGENT_BRAND_CATEGORIES,
  AGENT_BRAND_CATEGORY_LABEL,
  matchAgentBrand,
  type AgentBrand,
  type AgentBrandCategory,
} from "../../lib/agent-brands.ts"
import { cn } from "../../lib/utils.ts"
import { AgentBrandRow } from "../../ui/agent-brand-row.tsx"
import { AgentLogoGrid } from "../../ui/agent-logo-grid.tsx"
import { Button } from "../../ui/button.tsx"
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../../ui/empty.tsx"
import { Skeleton } from "../../ui/skeleton.tsx"

export type AgentBrandBoardView = "grid" | "list"
type CategoryFilter = AgentBrandCategory | "all"

export interface AgentBrandBoardProps
  extends Omit<React.ComponentProps<"section">, "children" | "title" | "onSelect"> {
  brands?: readonly AgentBrand[]
  /** 受控选中项，与行/网格共享同一个 id */
  selectedId?: string | null
  onSelect?: (brand: AgentBrand) => void
  /** 参与筛选的分类；默认全部四个 */
  categories?: readonly AgentBrandCategory[]
  defaultView?: AgentBrandBoardView
  title?: string
  description?: string
  /** 标题右侧操作槽 */
  actions?: React.ReactNode
  loading?: boolean
  emptyTitle?: string
  emptyDescription?: string
}

/**
 * 客户端品牌板：搜索 + 分类 + 网格/列表切换 + 计数。
 * 分类与检索都在块内完成，网格只负责画已过滤的集合，避免两套筛选口径打架。
 */
export function AgentBrandBoard({
  brands = AGENT_BRANDS,
  selectedId = null,
  onSelect,
  categories = AGENT_BRAND_CATEGORIES,
  defaultView = "grid",
  title = "客户端",
  description = "标记为随库分发的官方图形（归属见 docs/brand-icons-notice.md），未收录的客户端退回自绘单字。",
  actions,
  loading = false,
  emptyTitle = "没有匹配的客户端",
  emptyDescription = "换一个关键词，或把分类切回「全部」。",
  className,
  ...props
}: AgentBrandBoardProps) {
  const [query, setQuery] = React.useState("")
  const [category, setCategory] = React.useState<CategoryFilter>("all")
  const [view, setView] = React.useState<AgentBrandBoardView>(defaultView)
  const inputId = React.useId()

  const filtered = React.useMemo(
    () =>
      brands.filter(
        (brand) =>
          (category === "all" || brand.category === category) &&
          matchAgentBrand(brand, query)
      ),
    [brands, category, query]
  )

  const selected = brands.find((brand) => brand.id === selectedId) ?? null
  const filtering = query.trim().length > 0 || category !== "all"

  return (
    <section
      {...props}
      data-slot="block-agent-brand-board"
      data-view={view}
      aria-label={title}
      className={cn(
        "@container/board flex w-full min-w-0 flex-col gap-3 rounded-xl border bg-card p-3 text-card-foreground shadow-xs",
        className
      )}
    >
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h3 className="truncate text-sm font-semibold text-foreground">{title}</h3>
          <p className="line-clamp-2 text-xs text-muted-foreground">{description}</p>
        </div>
        {actions ? <div className="shrink-0">{actions}</div> : null}
      </div>

      <div className="flex min-w-0 flex-col gap-2 @2xl/board:flex-row @2xl/board:items-center">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <label htmlFor={inputId} className="sr-only">
            搜索客户端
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
              placeholder="搜索客户端、厂牌或别名"
              onChange={(event) => setQuery(event.target.value)}
              className="h-8 w-full min-w-0 rounded-md border border-input bg-transparent pr-2.5 pl-8 text-xs outline-none transition-[color,box-shadow] motion-reduce:transition-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50"
            />
          </div>
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label={view === "grid" ? "切换到列表视图" : "切换到网格视图"}
            onClick={() => setView((next) => (next === "grid" ? "list" : "grid"))}
          >
            {view === "grid" ? (
              <ListIcon aria-hidden="true" />
            ) : (
              <LayoutGridIcon aria-hidden="true" />
            )}
          </Button>
        </div>

        <div className="flex min-w-0 flex-wrap items-center gap-1" role="radiogroup" aria-label="按分类筛选">
          <FilterChip
            label="全部"
            count={brands.filter((brand) => matchAgentBrand(brand, query)).length}
            active={category === "all"}
            onClick={() => setCategory("all")}
          />
          {categories.map((entry) => {
            const count = brands.filter(
              (brand) => brand.category === entry && matchAgentBrand(brand, query)
            ).length
            return (
              <FilterChip
                key={entry}
                label={AGENT_BRAND_CATEGORY_LABEL[entry]}
                count={count}
                active={category === entry}
                onClick={() => setCategory(entry)}
              />
            )
          })}
        </div>
      </div>

      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-t pt-2 text-xs text-muted-foreground">
        <p className="flex min-w-0 items-center gap-1.5">
          <span className="tabular-nums">
            {filtered.length} / {brands.length}
          </span>
          <span className="truncate">个客户端</span>
          {selected ? (
            <span className="truncate text-foreground">· 已选 {selected.name}</span>
          ) : null}
        </p>
        {filtering ? (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            onClick={() => {
              setQuery("")
              setCategory("all")
            }}
          >
            <XIcon aria-hidden="true" />
            清空筛选
          </Button>
        ) : null}
      </div>

      {loading ? (
        <div
          role="status"
          aria-live="polite"
          aria-busy="true"
          className="grid grid-cols-3 gap-2 @xl/board:grid-cols-4 @3xl/board:grid-cols-6"
        >
          <span className="sr-only">正在加载客户端</span>
          {Array.from({ length: 12 }).map((_, index) => (
            <div key={index} className="flex flex-col items-center gap-2 rounded-xl border p-2">
              <Skeleton className="size-8" />
              <Skeleton className="h-3 w-12" />
              <Skeleton className="h-3 w-16" />
            </div>
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <Empty className="rounded-lg border border-dashed py-8">
          <EmptyHeader>
            <EmptyTitle className="text-sm">{emptyTitle}</EmptyTitle>
            <EmptyDescription className="text-xs">{emptyDescription}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : view === "grid" ? (
        <AgentLogoGrid
          brands={filtered}
          selectedId={selectedId}
          onSelect={onSelect}
          columns={6}
          markSize="lg"
        />
      ) : (
        <div className="flex max-h-96 flex-col gap-1.5 overflow-y-auto pr-1">
          {filtered.map((brand) => (
            <AgentBrandRow
              key={brand.id}
              brand={brand}
              selected={brand.id === selectedId}
              onSelect={onSelect}
              meta={AGENT_BRAND_CATEGORY_LABEL[brand.category]}
            />
          ))}
        </div>
      )}
    </section>
  )
}

interface FilterChipProps {
  label: string
  count: number
  active: boolean
  onClick: () => void
}

/** 分类胶囊：同一时刻只有一个生效，所以用 radiogroup + role="radio"/aria-checked */
function FilterChip({ label, count, active, onClick }: FilterChipProps) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      onClick={onClick}
      className={cn(
        "inline-flex h-6 shrink-0 items-center gap-1 rounded-full border px-2 text-xs transition-colors outline-none motion-reduce:transition-none",
        "focus-visible:ring-2 focus-visible:ring-ring/50",
        active
          ? "border-primary/40 bg-primary/10 text-primary"
          : "border-transparent bg-muted text-muted-foreground hover:text-foreground"
      )}
    >
      {label}
      <span className="tabular-nums opacity-70">{count}</span>
    </button>
  )
}
