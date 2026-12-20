"use client"

import * as React from "react"
import {
  AlertTriangleIcon,
  ArrowDownToLineIcon,
  Loader2Icon,
  TerminalIcon,
  XIcon,
} from "lucide-react"

import { cn } from "../../../lib/utils.ts"
import { Button } from "../../../ui/button.tsx"

/** One line of a run's stdout/stderr stream, as the host records it. */
export interface ResearchRunLogEvent {
  stream?: "stdout" | "stderr"
  kind?: string
  text: string
  toolName?: string
  at?: string
}

export interface ResearchRunLogProps {
  /** The run whose output is shown; used as the panel's identity only. */
  runId: string
  events: readonly ResearchRunLogEvent[]
  loading?: boolean
  /** Non-empty when the host cannot provide the stream (missing file, rotated away, unsupported runtime). */
  degraded?: string
  onClose?: () => void
  className?: string
}

const DEFAULT_VISIBLE = 400

function ResearchRunLog({
  runId,
  events,
  loading,
  degraded,
  onClose,
  className,
}: ResearchRunLogProps) {
  const scroller = React.useRef<HTMLDivElement | null>(null)
  const [following, setFollowing] = React.useState(true)
  const shown = events.slice(-DEFAULT_VISIBLE)
  const dropped = events.length - shown.length

  React.useEffect(() => {
    const node = scroller.current
    if (!node || !following) return
    node.scrollTop = node.scrollHeight
  }, [events.length, following])

  return (
    <section
      data-slot="research-run-log"
      aria-label="运行日志"
      className={cn(
        "flex min-h-0 flex-col overflow-hidden rounded-xl border border-border/80 bg-card text-card-foreground shadow-xs",
        className
      )}
    >
      <header className="flex items-center justify-between gap-2 border-b border-border/60 bg-muted/40 px-3.5 py-2">
        <span className="flex min-w-0 items-center gap-2 text-xs">
          <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-card text-muted-foreground shadow-2xs">
            <TerminalIcon aria-hidden="true" className="size-3.5" />
          </span>
          <span className="font-medium text-card-foreground">运行日志</span>
          <code
            className="truncate rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-muted-foreground"
            title={runId}
          >
            {runId}
          </code>
        </span>

        <span className="flex shrink-0 items-center gap-1.5">
          {loading ? (
            <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
              <Loader2Icon aria-hidden="true" className="size-3.5 animate-spin" />
              实时同步中
            </span>
          ) : null}
          {!following && shown.length > 0 ? (
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => {
                setFollowing(true)
                const node = scroller.current
                if (node) node.scrollTop = node.scrollHeight
              }}
            >
              <ArrowDownToLineIcon aria-hidden="true" />
              追尾最新
            </Button>
          ) : null}
          {onClose ? (
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              onClick={onClose}
              aria-label="关闭运行日志"
            >
              <XIcon aria-hidden="true" />
            </Button>
          ) : null}
        </span>
      </header>

      {degraded ? (
        <p
          role="status"
          className="flex items-start gap-2 border-b border-warning/30 bg-warning/10 px-3.5 py-2 text-xs text-foreground"
        >
          <AlertTriangleIcon
            aria-hidden="true"
            className="mt-0.5 size-3.5 shrink-0 text-warning"
          />
          <span className="min-w-0 break-words">日志降级提示：{degraded}</span>
        </p>
      ) : null}

      {dropped > 0 ? (
        <p className="border-b border-border/50 bg-muted/25 px-3.5 py-1.5 text-xs tabular-nums text-muted-foreground">
          仅保留最近 {DEFAULT_VISIBLE} 行，较早的 {dropped} 行已省略。
        </p>
      ) : null}

      <div
        ref={scroller}
        role="log"
        aria-live="polite"
        tabIndex={0}
        onScroll={(event) => {
          const node = event.currentTarget
          setFollowing(
            node.scrollHeight - node.scrollTop - node.clientHeight < 24
          )
        }}
        className="min-h-0 flex-1 overflow-auto bg-muted/20 px-3.5 py-2.5 font-mono text-xs leading-5"
      >
        {shown.length === 0 ? (
          <p className="py-4 text-center font-sans text-xs text-muted-foreground">
            {loading ? "正在读取运行流输出…" : "该运行暂未产生标准输出日志。"}
          </p>
        ) : (
          <div className="flex flex-col gap-1">
            {shown.map((event, index) => (
              <div
                key={`${index}-${event.at ?? ""}`}
                className={cn(
                  "flex flex-wrap items-baseline gap-2 rounded px-1.5 py-0.5 whitespace-pre-wrap break-words hover:bg-muted/60",
                  event.stream === "stderr"
                    ? "bg-destructive/10 text-destructive"
                    : "text-foreground"
                )}
              >
                {event.at ? (
                  <span className="shrink-0 tabular-nums text-muted-foreground">
                    {event.at}
                  </span>
                ) : null}
                {event.toolName ? (
                  <span className="shrink-0 rounded bg-secondary px-1.5 py-0.5 text-xs text-secondary-foreground">
                    {event.toolName}
                  </span>
                ) : null}
                <span className="min-w-0 flex-1">{event.text}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  )
}

export { ResearchRunLog }
