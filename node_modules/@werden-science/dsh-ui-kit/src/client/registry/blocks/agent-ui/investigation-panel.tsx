"use client"

import { useId, type ReactNode } from "react"
import { DownloadIcon, ListFilterIcon, PinIcon, SearchIcon, Trash2Icon } from "lucide-react"

import { Button } from "../../ui/button.tsx"
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../../ui/empty.tsx"
import { Input } from "../../ui/input.tsx"
import { Skeleton } from "../../ui/skeleton.tsx"

export interface InvestigationItem {
  id: string
  title: string
  summary?: string
  metadata?: ReactNode
  pinned?: boolean
}

export interface InvestigationMetric {
  label: string
  value: ReactNode
}

export interface InvestigationPanelLabels {
  search: string
  results: string
  details: string
  loading: string
  empty: string
  unselected: string
  pin: string
  delete: string
  export: string
}

export interface InvestigationPanelProps {
  title: string
  description?: ReactNode
  query: string
  onQueryChange: (query: string) => void
  /** Current result page in caller order. Filtering and pagination are caller-owned. */
  items: readonly InvestigationItem[]
  selectedId?: string | undefined
  onSelect: (id: string) => void
  /** Caller-controlled detail body, rendered only when selectedId is present. */
  details?: ReactNode
  metrics?: readonly InvestigationMetric[]
  filters?: ReactNode
  pagination?: ReactNode
  onPinnedChange?: (id: string, pinned: boolean) => void
  /** Intent only: the caller owns confirmation and deletion. */
  onDelete?: (id: string) => void
  confirmation?: ReactNode
  onExport?: () => void
  exportLabel?: string
  loading?: boolean
  error?: ReactNode
  empty?: ReactNode
  labels?: Partial<InvestigationPanelLabels>
}

const DEFAULT_LABELS: InvestigationPanelLabels = {
  search: "搜索记录",
  results: "记录",
  details: "记录详情",
  loading: "正在加载记录…",
  empty: "没有匹配的记录",
  unselected: "选择一条记录查看详情。",
  pin: "置顶",
  delete: "删除",
  export: "导出",
}

export function InvestigationPanel({
  title,
  description,
  query,
  onQueryChange,
  items,
  selectedId,
  onSelect,
  details,
  metrics = [],
  filters,
  pagination,
  onPinnedChange,
  onDelete,
  confirmation,
  onExport,
  exportLabel,
  loading = false,
  error,
  empty,
  labels,
}: InvestigationPanelProps) {
  const label = { ...DEFAULT_LABELS, ...labels }
  const id = useId()
  const hasError = error != null && error !== false && error !== ""

  return (
    <section
      aria-labelledby={`${id}-title`}
      data-slot="investigation-panel"
      className="@container/investigation flex min-h-full min-w-0 flex-col bg-background text-foreground"
    >
      <header className="border-b border-border px-4 py-5 @lg/investigation:px-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1 basis-48">
            <h2 id={`${id}-title`} className="break-words text-xl font-semibold tracking-tight">{title}</h2>
            {description != null ? (
              <div className="mt-1 break-words text-sm text-muted-foreground">{description}</div>
            ) : null}
          </div>
          {onExport ? (
            <Button type="button" variant="outline" size="sm" onClick={onExport}>
              <DownloadIcon aria-hidden />
              {exportLabel ?? label.export}
            </Button>
          ) : null}
        </div>
        {metrics.length ? (
          <dl data-slot="investigation-metrics" className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 rounded-lg bg-muted/50 px-4 py-3 @xl/investigation:grid-cols-[repeat(auto-fit,minmax(8rem,1fr))]">
            {metrics.map((metric, index) => (
              <div key={index} className="min-w-0">
                <dt className="break-words text-xs font-medium text-muted-foreground">{metric.label}</dt>
                <dd className="mt-0.5 break-words text-base font-semibold tabular-nums">{metric.value}</dd>
              </div>
            ))}
          </dl>
        ) : null}
      </header>

      <div className="flex flex-wrap gap-2 border-b border-border px-4 py-3 @lg/investigation:px-6">
        <div className="relative min-w-0 flex-1 basis-48">
          <SearchIcon aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input type="search" aria-label={label.search} placeholder={label.search} value={query} onChange={(event) => onQueryChange(event.currentTarget.value)} className="pl-9" />
        </div>
        {filters != null ? <div data-slot="investigation-filters" className="flex min-w-0 flex-wrap items-center gap-2">{filters}</div> : null}
      </div>

      <div className="grid flex-1 grid-cols-1 @3xl/investigation:grid-cols-[minmax(16rem,2fr)_minmax(0,3fr)]">
        <section aria-labelledby={`${id}-results`} className="min-w-0 @3xl/investigation:border-r @3xl/investigation:border-border">
          <h3 id={`${id}-results`} className="border-b border-border px-4 py-3 text-xs font-medium text-muted-foreground @lg/investigation:px-6">
            {label.results}
          </h3>
          {hasError ? (
            <div role="alert" className="break-words px-4 py-4 text-sm text-destructive @lg/investigation:px-6">{error}</div>
          ) : loading ? (
            <div role="status" className="space-y-3 px-4 py-4 @lg/investigation:px-6">
              <span className="sr-only">{label.loading}</span>
              <Skeleton aria-hidden className="h-12 w-full motion-reduce:animate-none" />
              <Skeleton aria-hidden className="h-12 w-full motion-reduce:animate-none" />
            </div>
          ) : items.length === 0 ? (
            <Empty>
              <EmptyHeader>
                <ListFilterIcon aria-hidden className="size-5 text-muted-foreground" />
                <EmptyTitle>{label.empty}</EmptyTitle>
                {empty != null ? <EmptyDescription>{empty}</EmptyDescription> : null}
              </EmptyHeader>
            </Empty>
          ) : (
            <ul data-slot="investigation-items" className="divide-y divide-border">
              {items.map((item) => (
                <li key={item.id}>
                  <div className="flex min-w-0 items-start gap-1 px-2 py-1 @lg/investigation:px-4">
                  <button
                    type="button"
                    aria-current={selectedId === item.id ? "true" : undefined}
                    onClick={() => onSelect(item.id)}
                    className="min-w-0 flex-1 cursor-pointer rounded-md px-2 py-2 text-left hover:bg-accent aria-[current=true]:bg-accent aria-[current=true]:text-accent-foreground focus-visible:outline focus-visible:outline-ring"
                  >
                    <span className="flex min-w-0 items-center gap-1.5">
                      {item.pinned ? <PinIcon aria-hidden className="size-3.5 shrink-0 text-primary" /> : null}
                      <span className="truncate text-sm font-medium" title={item.title}>{item.title}</span>
                    </span>
                    {item.summary ? <span className="mt-0.5 line-clamp-2 break-words text-xs text-muted-foreground">{item.summary}</span> : null}
                  </button>
                  {onPinnedChange ? (
                    <Button type="button" variant="ghost" size="icon-sm" aria-label={`${label.pin}：${item.title}`} aria-pressed={Boolean(item.pinned)} title={label.pin} onClick={() => onPinnedChange(item.id, !item.pinned)}>
                      <PinIcon aria-hidden />
                    </Button>
                  ) : null}
                  {onDelete ? (
                    <Button type="button" variant="ghost" size="icon-sm" aria-label={`${label.delete}：${item.title}`} title={label.delete} onClick={() => onDelete(item.id)}>
                      <Trash2Icon aria-hidden />
                    </Button>
                  ) : null}
                  </div>
                  {item.metadata != null ? (
                    <div className="break-words px-4 pb-2 text-xs text-muted-foreground tabular-nums @lg/investigation:px-6">{item.metadata}</div>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          {!loading && !hasError && pagination != null ? (
            <div data-slot="investigation-pagination" className="border-t border-border px-4 py-3 @lg/investigation:px-6">{pagination}</div>
          ) : null}
        </section>
        <section aria-labelledby={`${id}-details`} className="min-w-0 border-t border-border @3xl/investigation:border-t-0">
          <h3 id={`${id}-details`} className="border-b border-border px-4 py-3 text-xs font-medium text-muted-foreground @lg/investigation:px-6">{label.details}</h3>
          <div data-slot="investigation-details" className="min-w-0 break-words px-4 py-4 @lg/investigation:px-6">
            {selectedId !== undefined && details != null ? details : (
              <p className="text-sm text-muted-foreground">{label.unselected}</p>
            )}
          </div>
        </section>
      </div>
      {confirmation}
    </section>
  )
}
