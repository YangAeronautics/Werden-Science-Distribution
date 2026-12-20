"use client"

import * as React from "react"
import { ArrowUpRightIcon, CheckIcon, CopyIcon } from "lucide-react"

import { cn } from "../lib/utils.ts"
import { Badge } from "./badge.tsx"
import { Button } from "./button.tsx"
import { Popover, PopoverContent, PopoverTrigger } from "./popover.tsx"

/** 论文篇目看题录，正文引用看摘录。角标、行内编号和论文卡共用这一块。 */
export type ReferenceHoverKind = "paper" | "quote"

export interface ReferenceHoverModel {
  kind: ReferenceHoverKind
  title: string
  authors?: string | undefined
  year?: string | undefined
  venue?: string | undefined
  /** 论文篇目用摘要，正文引用用原文摘录。 */
  body?: string | undefined
  badge?: string | undefined
  location?: string | undefined
  /** 题录下面的第二行，例如解析引擎或 DOI。不和作者挤在同一行里。 */
  note?: string | undefined
}

/** 行内编号胶囊。ready 是主色，warning 是失效，muted 是还不能点。 */
export function citationIndexClass(tone: "ready" | "warning" | "muted"): string {
  return cn(
    "inline-flex h-5 shrink-0 items-center rounded-md border px-1.5 align-super font-mono text-xs font-medium tabular-nums outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50",
    tone === "ready" && "cursor-pointer border-primary/35 bg-primary/10 text-foreground hover:bg-primary/18",
    tone === "warning" && "cursor-pointer border-warning/40 bg-warning/12 text-foreground hover:bg-warning/20",
    tone === "muted" && "cursor-default border-border bg-muted text-muted-foreground"
  )
}

export function ReferenceHoverPanel({
  model,
  onOpen,
  onCopy,
  copied = false,
  openLabel = "打开",
  notice,
  footer,
  titleStatus = false,
  className,
}: {
  model: ReferenceHoverModel
  onOpen?: (() => void) | undefined
  onCopy?: (() => void) | undefined
  copied?: boolean | undefined
  openLabel?: string | undefined
  notice?: string | undefined
  footer?: React.ReactNode
  titleStatus?: boolean | undefined
  className?: string | undefined
}) {
  const meta = [model.venue, model.year].filter(Boolean).join(" · ")
  const hasFooter = Boolean(model.authors || model.note || notice || onCopy || onOpen || footer)
  return (
    <div
      data-slot="reference-hover-card"
      data-kind={model.kind}
      className={cn("flex w-80 max-w-[min(20rem,calc(100vw-1.5rem))] flex-col", className)}
    >
      <div className="flex flex-col gap-3 p-4">
        <div className="flex items-center justify-between gap-2 text-xs">
          <div className="flex min-w-0 items-center gap-2">
            {model.badge ? (
              <Badge variant="outline" className="shrink-0">
                {model.badge}
              </Badge>
            ) : null}
            {meta ? <span className="truncate text-muted-foreground">{meta}</span> : null}
          </div>
          {model.location ? (
            <span className="shrink-0 font-mono text-muted-foreground tabular-nums">{model.location}</span>
          ) : null}
        </div>
        <p
          className="line-clamp-2 text-sm leading-snug font-medium text-popover-foreground"
          role={titleStatus ? "status" : undefined}
        >
          {model.title}
        </p>
        {model.body ? (
          model.kind === "quote" ? (
            <blockquote className="border-s-2 border-primary/40 ps-3 text-sm text-muted-foreground italic">
              <p className="line-clamp-4">{model.body}</p>
            </blockquote>
          ) : (
            <p className="line-clamp-4 text-sm leading-relaxed text-muted-foreground">{model.body}</p>
          )
        ) : null}
      </div>
      {hasFooter ? (
        <div className="flex items-center justify-between gap-2 border-t bg-muted/50 py-2 pe-2 ps-4">
          <span className="min-w-0">
            {model.authors ? (
              <span className="block truncate text-xs text-muted-foreground">{model.authors}</span>
            ) : null}
            {model.note ? (
              <span className="block truncate text-xs text-muted-foreground">{model.note}</span>
            ) : null}
            {notice ? (
              <span className="block truncate text-xs text-warning" role="status">
                {notice}
              </span>
            ) : null}
          </span>
          <div className="flex shrink-0 items-center">
            {onCopy ? (
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={copied ? "已复制" : "复制引用"}
                onClick={onCopy}
              >
                {copied ? <CheckIcon className="text-primary" /> : <CopyIcon />}
              </Button>
            ) : null}
            {onOpen ? (
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                data-slot="citation-open-detail"
                aria-label={openLabel}
                onClick={onOpen}
              >
                <ArrowUpRightIcon />
              </Button>
            ) : null}
            {footer}
          </div>
        </div>
      ) : null}
    </div>
  )
}

/** 篇名链接上的论文题录。定位引擎那张卡在 paper-hover-card。 */
export function PaperHoverCard({
  model,
  className,
  children,
  onOpen,
}: {
  model: ReferenceHoverModel
  className?: string | undefined
  children?: React.ReactNode
  onOpen?: (() => void) | undefined
}) {
  const [open, setOpen] = React.useState(false)
  const [copied, setCopied] = React.useState(false)
  const paper: ReferenceHoverModel = { ...model, kind: "paper" }
  const citation = [model.authors, model.year, model.title].filter(Boolean).join(". ")
  return (
    <Popover open={open}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-slot="reference-paper-link"
          onMouseEnter={() => setOpen(true)}
          onMouseLeave={() => setOpen(false)}
          className={cn(
            "max-w-full cursor-pointer truncate text-left text-sm font-medium text-foreground underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/50",
            className
          )}
        >
          {children ?? model.title}
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="end"
        sideOffset={6}
        collisionPadding={16}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        onOpenAutoFocus={(event) => event.preventDefault()}
        className="w-auto overflow-hidden p-0"
      >
        <ReferenceHoverPanel
          model={paper}
          copied={copied}
          openLabel="打开论文"
          onCopy={
            citation === ""
              ? undefined
              : () => {
                  const clipboard = typeof navigator === "undefined" ? undefined : navigator.clipboard
                  if (!clipboard) return
                  void clipboard.writeText(citation).then(() => {
                    setCopied(true)
                    window.setTimeout(() => setCopied(false), 1600)
                  })
                }
          }
          onOpen={
            onOpen
              ? () => {
                  setOpen(false)
                  onOpen()
                }
              : undefined
          }
        />
      </PopoverContent>
    </Popover>
  )
}
