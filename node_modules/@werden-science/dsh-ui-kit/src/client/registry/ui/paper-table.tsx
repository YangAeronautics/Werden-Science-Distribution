"use client"

import * as React from "react"

import {
  citedByText,
  creatorDisplay,
  firstAuthor,
  fullTextHint,
  fullTextWord,
  nextPaperTableSort,
  paperMetaLine,
  sortPaperTable,
  type PaperFullText,
  type PaperTableItem,
  type PaperTableSort,
  type PaperTableSortId,
} from "../lib/paper-list.ts"
import { cn } from "../lib/utils.ts"
import { Button } from "./button.tsx"

export type { PaperFullText, PaperTableItem, PaperTableSort, PaperTableSortId }

export interface PaperTableProps {
  items: readonly PaperTableItem[]
  total?: number
  filtered?: boolean
  /** Layout mode: sortable tabular matrix ("table", default) or grouped scannable dossier ("dossier"). */
  variant?: "table" | "dossier"
  /** Explicit group ordering when variant="dossier" and grouped by role/group. */
  groupOrder?: readonly string[]
  /** Optional initial expanded item id in dossier mode. */
  defaultExpandedId?: string | null
  /** Borderless compact mode for narrow side-rail panels (hides outer frame & index column). */
  compact?: boolean
  /** Optional initial visible row batch size with a load-more button. */
  pageSize?: number
  selectedId?: string | null
  highlight?: string
  fetchingId?: string | null
  onSelect?: (item: PaperTableItem) => void
  onOpenPdf?: (item: PaperTableItem) => void
  onOpenArtifact?: (item: PaperTableItem, kind: "pdf" | "md" | "wiki") => void
  onFetchFullText?: (item: PaperTableItem) => void
  onJumpCitation?: (item: PaperTableItem) => void
  onClearFilters?: () => void
  className?: string
}

const COLUMNS: { id: PaperTableSortId; header: string; className: string; align?: "end" }[] = [
  { id: "title", header: "题名", className: "min-w-0" },
  { id: "creator", header: "第一作者", className: "hidden w-[18%] @md/papers:table-cell" },
  { id: "journal", header: "刊名", className: "hidden w-[22%] @3xl/papers:table-cell" },
  { id: "year", header: "年份", className: "hidden w-16 @3xl/papers:table-cell" },
  { id: "cited", header: "被引", className: "hidden w-16 @4xl/papers:table-cell", align: "end" },
  { id: "fullText", header: "全文", className: "w-[7.5rem]" },
]

function Highlight({ text, query }: { text: string; query: string }) {
  const needle = query.trim()
  if (needle === "") return text
  const lower = text.toLowerCase()
  const target = needle.toLowerCase()
  const nodes: React.ReactNode[] = []
  let cursor = 0
  let at = lower.indexOf(target, cursor)
  let key = 0
  while (at !== -1) {
    if (at > cursor) nodes.push(text.slice(cursor, at))
    const end = at + needle.length
    nodes.push(
      <mark key={key} className="rounded-sm bg-primary/15 text-foreground">
        {text.slice(at, end)}
      </mark>
    )
    key += 1
    cursor = end
    at = lower.indexOf(target, cursor)
  }
  if (cursor < text.length) nodes.push(text.slice(cursor))
  return nodes
}

function toneOf(stage: PaperFullText): "ok" | "missing" | "convert" {
  switch (stage) {
    case "none":
      return "missing"
    case "pdf":
      return "convert"
    case "readable":
    case "md":
    case "wiki":
      return "ok"
    default: {
      const unreachable: never = stage
      return unreachable
    }
  }
}

function FormatMark({
  label,
  state,
  onOpen,
}: {
  label: "PDF" | "MD" | "Wiki"
  state: "on" | "convert"
  onOpen?: (() => void) | undefined
}) {
  const className = cn(
    "inline-flex h-5 min-w-7 items-center justify-center rounded-md px-1 text-xs font-medium",
    state === "convert" ? "bg-warning/15 text-warning" : label === "MD" || label === "Wiki"
      ? "bg-success/15 text-success"
      : "bg-foreground/8 text-muted-foreground",
  )
  if (onOpen === undefined) {
    return <span className={className} data-kind={label.toLowerCase()} data-state={state}>{label}</span>
  }
  return (
    <button
      type="button"
      className={cn(className, "cursor-pointer outline-none hover:bg-foreground/12 focus-visible:ring-2 focus-visible:ring-ring")}
      data-kind={label.toLowerCase()}
      data-state={state}
      title={`打开${label === "Wiki" ? " Wiki 页" : `全文 ${label}`}`}
      onClick={(event) => {
        event.stopPropagation()
        onOpen()
      }}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      {label}
    </button>
  )
}

function FullTextCell({
  item,
  fetching,
  onOpenArtifact,
  onFetchFullText,
}: {
  item: PaperTableItem
  fetching: boolean
  onOpenArtifact?: PaperTableProps["onOpenArtifact"]
  onFetchFullText?: PaperTableProps["onFetchFullText"]
}) {
  const tone = toneOf(item.fullText)
  const canFetch = item.fullText === "none" && onFetchFullText !== undefined
  return (
    <span
      className="relative inline-flex items-center gap-1"
      data-slot="paper-table-fulltext"
      data-stage={item.fullText}
      data-tone={tone}
      title={fullTextHint(item.fullText)}
    >
      <span className="sr-only">{fullTextWord(item.fullText)}。{fullTextHint(item.fullText)}</span>
      <span
        aria-hidden
        className={cn(
          "size-1.5 shrink-0 rounded-full",
          tone === "ok" && "bg-success",
          tone === "convert" && "bg-warning",
          tone === "missing" && "bg-muted-foreground/55",
        )}
      />
      {item.hasPdf ? (
        <FormatMark
          label="PDF"
          state={item.fullText === "pdf" ? "convert" : "on"}
          onOpen={onOpenArtifact === undefined ? undefined : () => onOpenArtifact(item, "pdf")}
        />
      ) : null}
      {item.hasMd ? (
        <FormatMark
          label="MD"
          state="on"
          onOpen={onOpenArtifact === undefined ? undefined : () => onOpenArtifact(item, "md")}
        />
      ) : null}
      {item.hasWiki ? (
        <FormatMark
          label="Wiki"
          state="on"
          onOpen={onOpenArtifact === undefined ? undefined : () => onOpenArtifact(item, "wiki")}
        />
      ) : null}
      {item.fullText === "none" ? (
        <span className="relative inline-flex min-h-6 items-center">
          <span
            className={cn(
              "text-xs whitespace-nowrap text-muted-foreground",
              canFetch &&
                "hidden [@media(hover:hover)_and_(pointer:fine)]:inline [@media(hover:hover)_and_(pointer:fine)]:group-hover/paper:opacity-0 [@media(hover:hover)_and_(pointer:fine)]:group-focus-within/paper:opacity-0",
            )}
          >
            {item.fullTextLabel ?? "待补"}
          </span>
          {canFetch ? (
            <span className="inline-flex [@media(hover:hover)_and_(pointer:fine)]:absolute [@media(hover:hover)_and_(pointer:fine)]:top-1/2 [@media(hover:hover)_and_(pointer:fine)]:left-0 [@media(hover:hover)_and_(pointer:fine)]:hidden [@media(hover:hover)_and_(pointer:fine)]:-translate-y-1/2 [@media(hover:hover)_and_(pointer:fine)]:group-hover/paper:inline-flex [@media(hover:hover)_and_(pointer:fine)]:group-focus-within/paper:inline-flex">
              <Button
                type="button"
                variant="outline"
                size="xs"
                disabled={fetching}
                onClick={(event) => {
                  event.stopPropagation()
                  onFetchFullText(item)
                }}
                onDoubleClick={(event) => event.stopPropagation()}
              >
                {fetching ? "获取中…" : "获取全文"}
              </Button>
            </span>
          ) : null}
        </span>
      ) : !item.hasPdf && !item.hasMd && !item.hasWiki && item.fullTextLabel ? (
        <span className="text-xs whitespace-nowrap text-muted-foreground">{item.fullTextLabel}</span>
      ) : null}
    </span>
  )
}

function dotToneOf(item: PaperTableItem): "ok" | "warn" | "muted" {
  if (item.depthTone) return item.depthTone
  const base = toneOf(item.fullText)
  if (base === "ok") return "ok"
  if (base === "convert") return "warn"
  return "muted"
}

function dotBgClass(tone: "ok" | "warn" | "muted"): string {
  if (tone === "ok") return "bg-success"
  if (tone === "warn") return "bg-warning"
  return "bg-muted-foreground/55"
}

function buildDossierGroups(
  items: readonly PaperTableItem[],
  mode: "role" | "depth",
  groupOrder?: readonly string[],
): { label: string; items: PaperTableItem[] }[] {
  const buckets = new Map<string, PaperTableItem[]>()
  for (const item of items) {
    const key = mode === "role"
      ? (item.group || item.tag || "其他文献")
      : (item.fullTextLabel || fullTextWord(item.fullText))
    const list = buckets.get(key)
    if (list) list.push(item)
    else buckets.set(key, [item])
  }
  const preferred = mode === "role" ? (groupOrder ?? []) : ["全文精读", "仅据摘要", "待补全文"]
  const ordered: { label: string; items: PaperTableItem[] }[] = []
  const seen = new Set<string>()
  for (const key of preferred) {
    const list = buckets.get(key)
    if (list && list.length > 0) {
      ordered.push({ label: key, items: list })
      seen.add(key)
    }
  }
  for (const [key, list] of buckets.entries()) {
    if (!seen.has(key) && list.length > 0) ordered.push({ label: key, items: list })
  }
  return ordered
}

function DossierItemRow({
  item,
  isOpen,
  highlight,
  fetching,
  onToggle,
  onOpenPdf,
  onOpenArtifact,
  onFetchFullText,
  onJumpCitation,
}: {
  item: PaperTableItem
  isOpen: boolean
  highlight: string
  fetching: boolean
  onToggle: () => void
  onOpenPdf?: PaperTableProps["onOpenPdf"] | undefined
  onOpenArtifact?: PaperTableProps["onOpenArtifact"] | undefined
  onFetchFullText?: PaperTableProps["onFetchFullText"] | undefined
  onJumpCitation?: PaperTableProps["onJumpCitation"] | undefined
}) {
  const dotTone = dotToneOf(item)
  const depthText = item.fullTextLabel ?? fullTextWord(item.fullText)
  const authorsText = creatorDisplay(item.authors)
  const canOpen = onOpenPdf !== undefined || (onOpenArtifact !== undefined && item.hasPdf)
  const canFetch = item.fullText === "none" && onFetchFullText !== undefined

  return (
    <article
      data-slot="paper-dossier-item"
      data-state={isOpen ? "open" : "closed"}
      className={cn(
        "transition-colors",
        isOpen
          ? "my-1 rounded-lg bg-muted/50 px-2.5 py-2"
          : "border-b last:border-b-0",
      )}
    >
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={onToggle}
        className={cn(
          "flex w-full cursor-pointer flex-col gap-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring",
          isOpen ? "rounded-md py-0.5" : "rounded-md px-1 py-2 hover:bg-muted/40",
        )}
      >
        <div className="flex w-full items-start justify-between gap-2">
          <span className="flex min-w-0 items-start gap-2">
            <span aria-hidden className={cn("mt-1.5 size-1.5 shrink-0 rounded-full", dotBgClass(dotTone))} />
            <span className="sr-only">{depthText}</span>
            <span className="min-w-0 text-[13px] leading-snug font-medium break-words text-foreground">
              <Highlight text={item.title || "（无题名）"} query={highlight} />
            </span>
          </span>
          <span className="flex shrink-0 items-center gap-1.5 pt-0.5 font-mono text-xs tabular-nums">
            {String(item.year).trim() !== "" ? (
              <span className="text-muted-foreground">{item.year}</span>
            ) : null}
            {item.citationCount != null && item.citationCount > 0 ? (
              <span className="text-primary">↗{item.citationCount}</span>
            ) : null}
          </span>
        </div>
        {item.summary ? (
          <p className={cn(
            "pl-3.5 text-xs",
            isOpen ? "leading-relaxed text-foreground/85" : "truncate text-muted-foreground",
          )}>
            {item.summary}
          </p>
        ) : null}
        {item.warning ? (
          <span className="mt-0.5 ml-3.5 inline-flex w-fit items-center gap-1 rounded-sm bg-warning/15 px-1.5 py-0.5 text-xs text-warning">
            {item.warning}
          </span>
        ) : null}
      </button>

      {isOpen ? (
        <div className="mt-2 flex flex-col gap-2 border-t pt-2 pl-3.5 text-xs text-muted-foreground">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="min-w-0 break-words">{authorsText || "作者暂不可用"}</span>
            <span className="shrink-0">{depthText}</span>
          </div>
          {item.citationExcerpt ? (
            <div className="rounded-md border-l-2 border-border bg-background/50 px-2.5 py-1.5 text-xs leading-relaxed text-foreground/85">
              {item.citationExcerpt}
            </div>
          ) : null}
          <div className="flex flex-wrap items-center justify-between gap-2">
            {item.citationCount != null && item.citationCount > 0 && onJumpCitation ? (
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation()
                  onJumpCitation(item)
                }}
                className="cursor-pointer font-medium text-primary underline-offset-2 hover:underline focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                跳至综述正文引用处 →
              </button>
            ) : (
              <span className="text-muted-foreground/80">
                {item.citationCount != null && item.citationCount > 0
                  ? `正文引用 ${item.citationCount} 处`
                  : "正文暂未直接引用"}
              </span>
            )}
            <div className="flex items-center gap-3">
              {canFetch ? (
                <button
                  type="button"
                  disabled={fetching}
                  onClick={(event) => {
                    event.stopPropagation()
                    onFetchFullText(item)
                  }}
                  className="cursor-pointer font-medium text-foreground underline-offset-2 hover:underline disabled:opacity-50 focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {fetching ? "获取中…" : "补齐全文"}
                </button>
              ) : null}
              {canOpen ? (
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation()
                    if (onOpenPdf) onOpenPdf(item)
                    else onOpenArtifact?.(item, "pdf")
                  }}
                  className="cursor-pointer font-medium text-foreground underline-offset-2 hover:underline focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  打开全文
                </button>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </article>
  )
}

function PaperDossier({
  items,
  groupOrder,
  defaultExpandedId = null,
  pageSize,
  selectedId,
  highlight = "",
  fetchingId = null,
  onSelect,
  onOpenPdf,
  onOpenArtifact,
  onFetchFullText,
  onJumpCitation,
  className,
}: PaperTableProps) {
  const hasRoles = items.some((item) => Boolean(item.group || item.tag))
  const [groupMode, setGroupMode] = React.useState<"role" | "depth">(hasRoles ? "role" : "depth")
  const [citedOnly, setCitedOnly] = React.useState(false)
  const [localExpandedId, setLocalExpandedId] = React.useState<string | null>(defaultExpandedId)
  const [visibleLimit, setVisibleLimit] = React.useState(pageSize ?? Number.POSITIVE_INFINITY)

  React.useEffect(() => {
    setVisibleLimit(pageSize ?? Number.POSITIVE_INFINITY)
  }, [pageSize, items])

  const effectiveMode = hasRoles ? groupMode : "depth"
  const activeExpandedId = onSelect !== undefined && selectedId !== undefined ? selectedId : localExpandedId

  const hasCited = items.some((item) => (item.citationCount ?? 0) > 0)
  const filteredItems = citedOnly ? items.filter((item) => (item.citationCount ?? 0) > 0) : items
  const shownItems = pageSize ? filteredItems.slice(0, visibleLimit) : filteredItems
  const groups = React.useMemo(
    () => buildDossierGroups(shownItems, effectiveMode, groupOrder),
    [shownItems, effectiveMode, groupOrder],
  )

  const okCount = items.filter((item) => dotToneOf(item) === "ok").length
  const warnCount = items.filter((item) => dotToneOf(item) === "warn").length
  const mutedCount = items.filter((item) => dotToneOf(item) === "muted").length

  const toggleItem = (item: PaperTableItem) => {
    if (onSelect !== undefined && selectedId !== undefined) {
      onSelect(item)
      return
    }
    setLocalExpandedId((prev) => (prev === item.id ? null : item.id))
    onSelect?.(item)
  }

  return (
    <div data-slot="paper-table" data-variant="dossier" className={cn("flex min-w-0 flex-col gap-3.5", className)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {hasRoles ? (
          <div className="inline-flex rounded-lg border bg-muted/40 p-0.5" role="group" aria-label="分组方式">
            <button
              type="button"
              aria-pressed={effectiveMode === "role"}
              onClick={() => setGroupMode("role")}
              className={cn(
                "cursor-pointer rounded-md px-2.5 py-0.5 text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                effectiveMode === "role"
                  ? "bg-accent font-medium text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              按角色
            </button>
            <button
              type="button"
              aria-pressed={effectiveMode === "depth"}
              onClick={() => setGroupMode("depth")}
              className={cn(
                "cursor-pointer rounded-md px-2.5 py-0.5 text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                effectiveMode === "depth"
                  ? "bg-accent font-medium text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              按深度
            </button>
          </div>
        ) : (
          <span className="text-xs font-medium text-muted-foreground">共 {items.length} 篇文献</span>
        )}

        <div className="flex items-center gap-2.5">
          <span
            className="inline-flex items-center gap-2 font-mono text-xs text-muted-foreground tabular-nums"
            title={`全文精读 ${okCount} · 仅据摘要 ${warnCount} · 待补全文 ${mutedCount}`}
          >
            {okCount > 0 ? (
              <span className="inline-flex items-center gap-1">
                <span aria-hidden className="size-1.5 rounded-full bg-success" />
                {okCount}
              </span>
            ) : null}
            {warnCount > 0 ? (
              <span className="inline-flex items-center gap-1">
                <span aria-hidden className="size-1.5 rounded-full bg-warning" />
                {warnCount}
              </span>
            ) : null}
            {mutedCount > 0 ? (
              <span className="inline-flex items-center gap-1">
                <span aria-hidden className="size-1.5 rounded-full bg-muted-foreground/55" />
                {mutedCount}
              </span>
            ) : null}
          </span>
          {hasCited ? (
            <button
              type="button"
              aria-pressed={citedOnly}
              onClick={() => setCitedOnly((prev) => !prev)}
              className={cn(
                "cursor-pointer rounded-md border px-2 py-0.5 text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                citedOnly
                  ? "border-primary/40 bg-primary/10 font-medium text-primary"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              仅已引用
            </button>
          ) : null}
        </div>
      </div>

      <div className="flex min-w-0 flex-col gap-4">
        {groups.map((group) => (
          <section key={group.label} data-slot="paper-dossier-group" className="flex min-w-0 flex-col">
            <div className="flex items-center justify-between gap-2 border-b pb-1.5">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
                {group.label}
                <span className="font-mono font-normal text-muted-foreground/75 tabular-nums">{group.items.length}</span>
              </span>
              <span className="inline-flex items-center gap-1" aria-hidden>
                {group.items.map((item) => (
                  <span key={item.id} className={cn("size-1.5 rounded-full", dotBgClass(dotToneOf(item)))} />
                ))}
              </span>
            </div>
            {group.items.map((item) => (
              <DossierItemRow
                key={item.id}
                item={item}
                isOpen={activeExpandedId === item.id}
                highlight={highlight}
                fetching={fetchingId === item.id}
                onToggle={() => toggleItem(item)}
                onOpenPdf={onOpenPdf}
                onOpenArtifact={onOpenArtifact}
                onFetchFullText={onFetchFullText}
                onJumpCitation={onJumpCitation}
              />
            ))}
          </section>
        ))}
      </div>

      {pageSize && shownItems.length < filteredItems.length ? (
        <div>
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={() => setVisibleLimit((limit) => limit + pageSize)}
          >
            显示更多（{shownItems.length}/{filteredItems.length}）
          </Button>
        </div>
      ) : null}
    </div>
  )
}

function PaperTable(props: PaperTableProps) {
  if (props.variant === "dossier" && props.items.length > 0) {
    return <PaperDossier {...props} />
  }
  const {
    items,
    total,
    filtered = false,
    compact = false,
    pageSize,
    selectedId = null,
    highlight = "",
    fetchingId = null,
    onSelect,
    onOpenPdf,
    onOpenArtifact,
    onFetchFullText,
    onJumpCitation,
    onClearFilters,
    className,
  } = props
  const [sort, setSort] = React.useState<PaperTableSort | null>(null)
  const [visibleLimit, setVisibleLimit] = React.useState(pageSize ?? Number.POSITIVE_INFINITY)
  const selectTimer = React.useRef<number | null>(null)
  React.useEffect(() => () => {
    if (selectTimer.current !== null) window.clearTimeout(selectTimer.current)
  }, [])
  React.useEffect(() => {
    setVisibleLimit(pageSize ?? Number.POSITIVE_INFINITY)
  }, [pageSize, items])
  const rows = React.useMemo(() => sortPaperTable(items, sort), [items, sort])
  const shownRows = pageSize ? rows.slice(0, visibleLimit) : rows
  const shownTotal = total ?? items.length
  const showCited = items.some((item) => item.citedBy !== undefined)
  const queueSelect = (item: PaperTableItem) => {
    if (onSelect === undefined) return
    if (onOpenPdf === undefined) {
      onSelect(item)
      return
    }
    if (selectTimer.current !== null) window.clearTimeout(selectTimer.current)
    selectTimer.current = window.setTimeout(() => {
      selectTimer.current = null
      onSelect(item)
    }, 500)
  }
  const openPdfNow = (item: PaperTableItem) => {
    if (selectTimer.current !== null) {
      window.clearTimeout(selectTimer.current)
      selectTimer.current = null
    }
    onOpenPdf?.(item)
  }
  const footer = (
    <div className="flex items-center gap-2 px-1 pt-2 text-xs text-muted-foreground">
      <span className="tabular-nums">
        {filtered ? `显示 ${rows.length} / ${shownTotal} 篇` : `共 ${shownTotal} 篇`}
      </span>
      {filtered && onClearFilters ? (
        <Button type="button" variant="link" size="xs" className="h-auto px-0" onClick={onClearFilters}>
          清除筛选
        </Button>
      ) : null}
    </div>
  )
  if (items.length === 0) {
    if (!filtered || onClearFilters === undefined) return null
    return (
      <div data-slot="paper-table" className={cn("@container/papers flex min-w-0 flex-col", className)}>
        {footer}
      </div>
    )
  }

  return (
    <div data-slot="paper-table" className={cn("@container/papers flex min-w-0 flex-col", className)}>
      <div className={cn("overflow-x-auto", !compact && "rounded-xl border")}>
        <table className={cn("w-full table-fixed border-collapse text-left", compact ? "text-xs" : "text-sm")}>
          <caption className="sr-only">论文列表</caption>
          <thead className={cn("text-xs text-muted-foreground", compact ? "border-b" : "bg-muted/50")}>
            <tr>
              {!compact ? (
                <th scope="col" className="w-11 px-1 py-2 text-center font-medium whitespace-nowrap">序号</th>
              ) : null}
              {COLUMNS.map((column) => {
                if (column.id === "cited" && !showCited) return null
                const active = sort?.id === column.id
                return (
                  <th
                    key={column.id}
                    scope="col"
                    aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}
                    className={cn(
                      compact ? "px-1.5 py-1.5 font-medium first:pl-0 last:pr-0" : "px-2 py-2 font-medium",
                      column.align === "end" && "text-right",
                      column.className,
                    )}
                  >
                    <button
                      type="button"
                      className={cn(
                        "inline-flex cursor-pointer items-center gap-1 bg-transparent p-0 text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
                        column.align === "end" && "ml-auto",
                      )}
                      onClick={() => setSort((current) => nextPaperTableSort(current, column.id))}
                    >
                      {column.header}
                      {active ? <span aria-hidden>{sort.dir === "asc" ? "↑" : "↓"}</span> : null}
                    </button>
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody>
            {shownRows.map((item, index) => {
              const meta = paperMetaLine(item)
              return (
                <tr
                  key={item.id}
                  data-slot="paper-table-row"
                  data-state={selectedId === item.id ? "selected" : "idle"}
                  aria-selected={selectedId === item.id}
                  className={cn(
                    "group/paper border-t align-top outline-none focus-visible:bg-accent/40",
                    compact && "first:border-t-0",
                    selectedId === item.id ? "bg-accent/50" : "hover:bg-muted/40",
                    onSelect !== undefined && "cursor-pointer",
                  )}
                  tabIndex={onSelect === undefined ? undefined : 0}
                  onClick={() => queueSelect(item)}
                  onDoubleClick={() => openPdfNow(item)}
                  onKeyDown={(event) => {
                    if (onSelect === undefined) return
                    if (event.key !== "Enter" && event.key !== " ") return
                    event.preventDefault()
                    onSelect(item)
                  }}
                >
                  {!compact ? (
                    <td className="w-11 px-1 py-2 text-center text-xs text-muted-foreground tabular-nums">
                      {String(index + 1).padStart(2, "0")}
                    </td>
                  ) : null}
                  <td className={cn("min-w-0", compact ? "py-2.5 pr-2 pl-0" : "px-2 py-2")}>
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <span className="line-clamp-2 font-medium break-words text-foreground">
                        <Highlight text={item.title || "（无题名）"} query={highlight} />
                      </span>
                      {meta !== "" || item.tag || (item.citationCount != null && item.citationCount > 0) ? (
                        <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground">
                          {item.tag ? (
                            <span className="shrink-0 rounded-sm bg-muted px-1 py-px text-xs font-medium text-foreground">
                              {item.tag}
                            </span>
                          ) : null}
                          {meta !== "" ? (
                            <span className="min-w-0 truncate @3xl/papers:hidden">{meta}</span>
                          ) : null}
                          {item.jcr ? (
                            <span className="shrink-0 rounded-full border px-1.5 text-xs text-muted-foreground @3xl/papers:hidden">
                              JCR {item.jcr}
                            </span>
                          ) : null}
                          {item.citationCount != null && item.citationCount > 0 ? (
                            onJumpCitation ? (
                              <button
                                type="button"
                                onClick={(event) => {
                                  event.stopPropagation()
                                  onJumpCitation(item)
                                }}
                                onDoubleClick={(event) => event.stopPropagation()}
                                className="shrink-0 cursor-pointer font-mono text-xs text-primary underline-offset-2 hover:underline focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring tabular-nums"
                              >
                                引用 {item.citationCount} 处
                              </button>
                            ) : (
                              <span className="shrink-0 font-mono text-xs tabular-nums">
                                引用 {item.citationCount} 处
                              </span>
                            )
                          ) : null}
                        </span>
                      ) : null}
                      {item.summary ? (
                        <span className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">{item.summary}</span>
                      ) : null}
                    </div>
                  </td>
                  <td className={cn("px-2 py-2 text-muted-foreground", COLUMNS[1]?.className)}>
                    <span className="truncate" title={item.authors}>{firstAuthor(item.authors)}</span>
                  </td>
                  <td className={cn("px-2 py-2", COLUMNS[2]?.className)}>
                    <span className="flex min-w-0 items-center gap-1">
                      <span className="min-w-0 truncate text-muted-foreground" title={item.journal}>{item.journal}</span>
                      {item.jcr ? <span className="shrink-0 rounded-full border px-1.5 text-xs text-muted-foreground">JCR {item.jcr}</span> : null}
                      {item.cas ? <span className="shrink-0 rounded-full border px-1.5 text-xs text-muted-foreground">CAS {item.cas}</span> : null}
                    </span>
                  </td>
                  <td className={cn("px-2 py-2 text-muted-foreground tabular-nums", COLUMNS[3]?.className)}>
                    {item.year}
                  </td>
                  {showCited ? (
                    <td
                      className={cn("px-2 py-2 text-right text-muted-foreground tabular-nums", COLUMNS[4]?.className)}
                      title={item.citedBy == null ? "库里还没有被引次数" : `被引 ${item.citedBy} 次`}
                    >
                      {citedByText(item.citedBy)}
                    </td>
                  ) : null}
                  <td className={cn("w-24", compact ? "py-2.5 pr-0 pl-2" : "px-2 py-2")}>
                    <FullTextCell
                      item={item}
                      fetching={fetchingId === item.id}
                      onOpenArtifact={onOpenArtifact}
                      onFetchFullText={onFetchFullText}
                    />
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {pageSize && shownRows.length < rows.length ? (
        <div className="pt-2">
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={() => setVisibleLimit((limit) => limit + pageSize)}
          >
            显示更多（{shownRows.length}/{rows.length}）
          </Button>
        </div>
      ) : null}
      {!compact ? footer : null}
    </div>
  )
}

export { PaperTable }
