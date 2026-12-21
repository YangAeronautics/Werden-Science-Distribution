"use client"

import * as React from "react"
import { ArrowUpRightIcon, DownloadIcon, HistoryIcon } from "lucide-react"

import { cn } from "../lib/utils.ts"
import { Button } from "./button.tsx"
import { Popover, PopoverContent, PopoverTrigger } from "./popover.tsx"

export interface DocumentVersion {
  id: string
  label: string
  note: string
  author?: string
  time?: string
}

export interface DocumentFact {
  label: string
  value: string
}

export interface DocumentHoverCardProps {
  title: string
  pages?: string
  size?: string
  modified?: string
  /** 覆盖页数 / 大小 / 修改。交付物可用类型、版本、核实。 */
  facts?: readonly DocumentFact[]
  versions?: readonly DocumentVersion[]
  notice?: string
  onOpen?: () => void
  openLabel?: string
  onDownload?: () => void
  side?: "top" | "bottom"
  align?: "start" | "center" | "end"
  className?: string
  children: React.ReactNode
}

const PREVIEW_LINES = ["w-full", "w-3/4", "w-5/6", "w-1/2"] as const
const PREVIEW_BARS = ["h-3", "h-5", "h-4", "h-7", "h-6"] as const
const OPEN_DELAY = 200
const CLOSE_DELAY = 150

function nodeInside(target: EventTarget | null, node: HTMLElement | null) {
  return target instanceof Node && node !== null && node.contains(target)
}

function factColumns(count: number) {
  if (count >= 3) return "grid-cols-3"
  if (count === 2) return "grid-cols-2"
  return "grid-cols-1"
}

/** 文件芯片悬停后的文稿预览：页脊、题录、版本和打开 / 下载。 */
export function DocumentHoverCard({
  title,
  pages,
  size,
  modified,
  facts,
  versions = [],
  notice,
  onOpen,
  openLabel = "打开",
  onDownload,
  side = "bottom",
  align = "end",
  className,
  children,
}: DocumentHoverCardProps) {
  const [open, setOpen] = React.useState(false)
  const openTimer = React.useRef<number | null>(null)
  const closeTimer = React.useRef<number | null>(null)
  const triggerRef = React.useRef<HTMLSpanElement | null>(null)
  const contentRef = React.useRef<HTMLDivElement | null>(null)
  const resolvedFacts =
    facts ??
    [
      pages ? { label: "页数", value: pages } : null,
      size ? { label: "大小", value: size } : null,
      modified ? { label: "修改", value: modified } : null,
    ].filter((item): item is DocumentFact => item !== null)
  const hasActions = onOpen !== undefined || onDownload !== undefined

  const clearHoverTimers = React.useCallback(() => {
    if (openTimer.current !== null) window.clearTimeout(openTimer.current)
    if (closeTimer.current !== null) window.clearTimeout(closeTimer.current)
    openTimer.current = null
    closeTimer.current = null
  }, [])

  const dismiss = React.useCallback(() => {
    clearHoverTimers()
    setOpen(false)
  }, [clearHoverTimers])

  const showCard = React.useCallback(() => {
    if (closeTimer.current !== null) window.clearTimeout(closeTimer.current)
    closeTimer.current = null
    if (open) {
      if (openTimer.current !== null) window.clearTimeout(openTimer.current)
      openTimer.current = null
      return
    }
    if (openTimer.current !== null) window.clearTimeout(openTimer.current)
    openTimer.current = window.setTimeout(() => {
      openTimer.current = null
      setOpen(true)
    }, OPEN_DELAY)
  }, [open])

  const hideCard = React.useCallback((next?: EventTarget | null) => {
    if (nodeInside(next ?? null, contentRef.current) || nodeInside(next ?? null, triggerRef.current)) return
    clearHoverTimers()
    closeTimer.current = window.setTimeout(() => {
      closeTimer.current = null
      setOpen(false)
    }, CLOSE_DELAY)
  }, [clearHoverTimers])

  React.useEffect(() => () => clearHoverTimers(), [clearHoverTimers])

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (!next) dismiss()
      }}
    >
      <PopoverTrigger asChild>
        <span
          ref={triggerRef}
          data-slot="document-hover-card"
          className={cn("inline-flex max-w-full", className)}
          onMouseEnter={showCard}
          onMouseLeave={(event) => hideCard(event.relatedTarget)}
          onFocusCapture={(event) => {
            const target = event.target
            if (!(target instanceof HTMLElement) || !target.matches(":focus-visible")) return
            clearHoverTimers()
            setOpen(true)
          }}
          onBlurCapture={(event) => hideCard(event.relatedTarget)}
          onKeyDown={(event) => {
            if (event.key === "Escape") dismiss()
          }}
          onClick={dismiss}
        >
          {children}
        </span>
      </PopoverTrigger>
      <PopoverContent
        side={side}
        align={align}
        sideOffset={6}
        collisionPadding={{ top: 112, right: 16, bottom: 16, left: 16 }}
        onMouseEnter={showCard}
        onMouseLeave={(event) => hideCard(event.relatedTarget)}
        onOpenAutoFocus={(event) => event.preventDefault()}
        aria-label={title}
        className="flex max-h-(--radix-popover-content-available-height) w-80 max-w-[min(20rem,calc(100vw-1.5rem))] flex-col overflow-hidden p-0"
      >
        <div
          ref={contentRef}
          className="flex min-h-0 flex-1 flex-col overflow-y-auto"
          data-slot="document-hover-panel"
        >
          <div className="flex justify-center bg-muted pt-5" aria-hidden>
            <div className="w-36 space-y-2 rounded-t-md bg-background p-3 shadow-sm">
              <div className="h-1.5 w-2/3 rounded-full bg-foreground/80" />
              {PREVIEW_LINES.map((width) => (
                <div key={width} className={cn("h-1 rounded-full bg-muted-foreground/20", width)} />
              ))}
              <div className="flex h-8 items-end gap-1 pt-1">
                {PREVIEW_BARS.map((height, index) => (
                  <div key={index} className={cn("flex-1 rounded-xs bg-primary/60", height)} />
                ))}
              </div>
            </div>
          </div>
          {resolvedFacts.length > 0 ? (
            <dl className={cn("grid divide-x border-y", factColumns(resolvedFacts.length))}>
              {resolvedFacts.map((item) => (
                <div key={item.label} className="min-w-0 px-3 py-2.5">
                  <dt className="truncate text-xs text-muted-foreground">{item.label}</dt>
                  <dd className="truncate text-sm font-medium tabular-nums">{item.value}</dd>
                </div>
              ))}
            </dl>
          ) : null}
          {versions.length > 0 ? (
            <div className="space-y-3 p-4">
              <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <HistoryIcon aria-hidden className="size-3.5" />
                版本
              </span>
              <ol>
                {versions.map((item, index) => (
                  <li key={item.id} className="flex gap-3">
                    <div className="flex flex-col items-center pt-1.5">
                      <span
                        className={cn(
                          "size-2 rounded-full",
                          index === 0 ? "bg-primary" : "bg-muted-foreground/40"
                        )}
                      />
                      {index < versions.length - 1 ? <span className="w-px flex-1 bg-border" /> : null}
                    </div>
                    <div className="flex min-w-0 flex-1 items-start justify-between gap-2 pb-3">
                      <div className="min-w-0">
                        <p className="line-clamp-2 text-sm leading-snug font-medium">
                          <span className="tabular-nums">{item.label}</span>
                          <span className="font-normal text-muted-foreground"> · {item.note}</span>
                        </p>
                        {item.author ? (
                          <p className="truncate text-xs text-muted-foreground">{item.author}</p>
                        ) : null}
                      </div>
                      {item.time ? (
                        <span className="shrink-0 text-xs text-muted-foreground">{item.time}</span>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          ) : null}
          {notice || hasActions ? (
            <div className="border-t bg-popover">
              {notice ? (
                <p className="px-3 pt-3 text-xs text-warning" role="status">
                  {notice}
                </p>
              ) : null}
              {hasActions ? (
                <div className="flex gap-2 p-3">
                  {onOpen ? (
                    <Button
                      type="button"
                      size="sm"
                      className="min-w-0 flex-1"
                      onClick={() => {
                        dismiss()
                        onOpen()
                      }}
                    >
                      <ArrowUpRightIcon />
                      {openLabel}
                    </Button>
                  ) : null}
                  {onDownload ? (
                    <Button
                      type="button"
                      size="sm"
                      variant={onOpen ? "outline" : "default"}
                      className="min-w-0 flex-1"
                      onClick={() => {
                        dismiss()
                        onDownload()
                      }}
                    >
                      <DownloadIcon />
                      下载
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  )
}
