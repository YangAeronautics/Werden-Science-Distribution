"use client"

import * as React from "react"
import { CitationBadge, type CitationAnchorItem } from "../../../ui/citation-mark.tsx"
import { cn } from "../../../lib/utils.ts"
import type { ResearchAnchorVerificationState, ResearchCite } from "./research-types.ts"

const CITE_PATTERN = /\[\[cite:([A-Za-z0-9_-]+)\]\]/g

function citeAddress(cite: ResearchCite): string {
  return cite.line !== undefined ? `${cite.address}#L${cite.line}` : cite.address
}

function citationNumbers(text: string, cites: Record<string, ResearchCite>, into = new Map<string, number>()) {
  for (const match of text.matchAll(CITE_PATTERN)) {
    const id = match[1]
    if (id === undefined || cites[id] === undefined || into.has(id)) continue
    into.set(id, into.size + 1)
  }
  return into
}

export function toCitationAnchor(cite: ResearchCite, index = 1): CitationAnchorItem {
  const precision =
    cite.line !== undefined ? "block" : cite.page !== undefined ? "page" : "text-only"
  const state: ResearchAnchorVerificationState = cite.state ?? "unverified"
  return {
    id: cite.id,
    index,
    paperTitle: cite.shortName,
    shortName: cite.shortName,
    state,
    precision,
    address: citeAddress(cite),
    ...(cite.line !== undefined ? { line: cite.line } : {}),
    ...(cite.lineEnd !== undefined ? { lineEnd: cite.lineEnd } : {}),
    ...(cite.page !== undefined ? { page: cite.page } : {}),
    ...(cite.quote !== undefined ? { quote: cite.quote } : {}),
  }
}

/** 把 `[[cite:id]]` 渲染成行级胶囊。点一下把地址交给外层。 */
export function RichText({
  text,
  cites,
  onOpen,
  numbering,
}: {
  text: string
  cites: Record<string, ResearchCite>
  onOpen: (address: string) => void
  /** 多段共用一套编号时由外层传入。同一篇在这一段里只占一个号。 */
  numbering?: ReadonlyMap<string, number>
}) {
  const numbers = numbering ?? citationNumbers(text, cites)
  const nodes: React.ReactNode[] = []
  let cursor = 0
  for (const match of text.matchAll(CITE_PATTERN)) {
    const start = match.index ?? 0
    const id = match[1]
    if (start > cursor) nodes.push(text.slice(cursor, start))
    const cite = id !== undefined ? cites[id] : undefined
    if (cite !== undefined) {
      nodes.push(
        <CitationBadge
          key={`${id}-${start}`}
          citation={toCitationAnchor(cite, numbers.get(cite.id) ?? 1)}
          onOpenDetail={(item) => {
            if (item.address !== undefined) onOpen(item.address)
          }}
        />
      )
    } else if (match[0] !== undefined) {
      nodes.push(match[0])
    }
    cursor = start + match[0].length
  }
  if (cursor < text.length) nodes.push(text.slice(cursor))
  return <>{nodes}</>
}

export interface StageTabOption<T extends string = string> {
  readonly id: T
  readonly label: string
  readonly count?: number | string
  readonly indicator?: "live" | "warn"
}

export function StageTabs<T extends string>({
  label,
  value,
  options,
  onChange,
  panelId,
}: {
  label: string
  value: T
  options: readonly StageTabOption<T>[]
  onChange: (id: T) => void
  /** 活动内容区的 id，支持复用一个动态切换的 RecordBody。 */
  panelId?: string
}) {
  const list = React.useRef<HTMLDivElement>(null)
  const selectedIndex = Math.max(0, options.findIndex((option) => option.id === value))
  React.useEffect(() => {
    const row = list.current
    const active = row?.children[selectedIndex]
    if (!row || !active) return
    // 只移动标签条，不能把正文、工作台或外层宿主一起滚走。
    const reveal = () => {
      if (row.scrollWidth <= row.clientWidth) return
      const bounds = row.getBoundingClientRect()
      const item = active.getBoundingClientRect()
      if (item.left < bounds.left) row.scrollLeft += item.left - bounds.left
      else if (item.right > bounds.right) row.scrollLeft += item.right - bounds.right
    }
    reveal()
    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(reveal)
    observer.observe(row)
    return () => observer.disconnect()
  }, [selectedIndex, value])

  function navigate(event: React.KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.altKey || event.ctrlKey || event.metaKey) return
    let target: number
    switch (event.key) {
      case "ArrowLeft": target = (index + options.length - 1) % options.length; break
      case "ArrowRight": target = (index + 1) % options.length; break
      case "Home": target = 0; break
      case "End": target = options.length - 1; break
      default: return
    }
    event.preventDefault()
    event.stopPropagation()
    const option = options[target]
    if (!option) return
    list.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[target]?.focus({ preventScroll: true })
    if (option.id !== value) onChange(option.id)
  }

  if (!options.length) return null
  return (
    <div
      ref={list}
      role="tablist"
      aria-label={label}
      data-slot="research-stage-tabs"
      data-hide-scrollbar=""
      className="flex min-w-0 max-w-full items-center gap-4 overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {options.map((option, index) => {
        const selected = index === selectedIndex
        return (
          <button
            key={option.id}
            type="button"
            role="tab"
            id={panelId && selected ? `${panelId}-tab` : undefined}
            aria-controls={selected ? panelId : undefined}
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            data-state={selected ? "active" : "inactive"}
            onClick={() => onChange(option.id)}
            onKeyDown={(event) => navigate(event, index)}
            className={cn(
              "inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 border-b-2 text-xs font-medium whitespace-nowrap outline-none focus-visible:inset-ring-2 focus-visible:inset-ring-ring",
              selected
                ? "border-foreground text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground"
            )}
          >
            <span>{option.label}</span>
            {option.indicator ? (
              <span
                aria-hidden
                className={cn(
                  "size-1.5 shrink-0 rounded-full",
                  option.indicator === "live"
                    ? "bg-primary animate-pulse motion-reduce:animate-none"
                    : "bg-destructive"
                )}
              />
            ) : null}
            {option.count !== undefined ? (
              <span className="font-mono text-xs font-normal text-muted-foreground tabular-nums">
                {option.count}
              </span>
            ) : null}
          </button>
        )
      })}
    </div>
  )
}

export function ProseBlock({
  paragraphs,
  cites,
  onOpen,
}: {
  paragraphs: string[]
  cites: Record<string, ResearchCite>
  onOpen: (address: string) => void
}) {
  if (paragraphs.length === 0) {
    return <p className="text-sm text-muted-foreground">还没有正文。</p>
  }
  const numbering = paragraphs.reduce((map, paragraph) => citationNumbers(paragraph, cites, map), new Map<string, number>())
  return (
    <div className="flex flex-col gap-4 text-sm/7 break-words">
      {paragraphs.map((paragraph, index) => (
        <p key={index}>
          <RichText text={paragraph} cites={cites} onOpen={onOpen} numbering={numbering} />
        </p>
      ))}
    </div>
  )
}
