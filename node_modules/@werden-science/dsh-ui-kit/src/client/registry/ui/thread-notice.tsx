"use client"

import { cn } from "../lib/utils.ts"

export type ThreadNoticeKind =
  | "inherited"
  | "compaction"
  | "retry"
  | "quota"
  | "stopped"
  | "max-tokens"

export interface ThreadNoticeProps {
  kind: ThreadNoticeKind
  title: string
  summary: string
  detail?: string | undefined
  className?: string
}

function tone(kind: ThreadNoticeKind): "quiet" | "danger" | "warning" {
  switch (kind) {
    case "quota":
    case "stopped":
      return "danger"
    case "max-tokens":
      return "warning"
    case "inherited":
    case "compaction":
    case "retry":
      return "quiet"
    default: {
      const unhandled: never = kind
      return unhandled
    }
  }
}

export function ThreadNotice({ kind, title, summary, detail, className }: ThreadNoticeProps) {
  const level = tone(kind)

  return (
    <div
      data-slot="thread-notice"
      data-kind={kind}
      className={cn(
        "flex h-6 min-w-0 items-center gap-1.5 text-[13px] text-muted-foreground",
        className
      )}
      title={detail}
    >
      {level === "quiet" ? (
        <span className="shrink-0 text-foreground/80">{title}</span>
      ) : (
        <>
          <span
            aria-hidden
            className={cn(
              "size-2.5 shrink-0 rounded-full",
              level === "danger" ? "bg-destructive" : "bg-warning"
            )}
          />
          <span className={cn("shrink-0 font-medium", level === "danger" ? "text-destructive" : "text-warning")}>
            {title}
          </span>
        </>
      )}
      <span aria-hidden className="size-0.5 shrink-0 rounded-full bg-current" />
      <span className="min-w-0 flex-1 truncate">{summary}</span>
      {detail ? <span className="shrink-0 truncate font-mono text-xs">{detail}</span> : null}
    </div>
  )
}
