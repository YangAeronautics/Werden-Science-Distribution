"use client"

import * as React from "react"
import {
  ArrowUpIcon,
  LayoutGridIcon,
  Maximize2Icon,
} from "lucide-react"

import { cn } from "../../../lib/utils.ts"

import type { ResearchMiniComposerProps } from "./research-types.ts"

/**
 * 极简悬浮迷你输入框：画布与全宽详情态下的轻量输入胶囊。
 * 严格控宽、剥离模型/分支/上下文等重型控件，只留四点展开键、单行输入与发送键。
 */
function ResearchMiniComposer({
  placeholder = "Ask anything",
  threadOpen,
  onToggleThread,
  onExpand,
  onSubmit,
  className,
}: ResearchMiniComposerProps) {
  const [value, setValue] = React.useState("")
  const canSend = value.trim().length > 0

  function submit() {
    const trimmed = value.trim()
    if (trimmed.length === 0) return
    onSubmit?.(trimmed)
    setValue("")
  }

  return (
    <div
      data-slot="research-mini-composer"
      className={cn(
        "pointer-events-auto flex h-11 w-full max-w-md items-center gap-1.5 rounded-full border border-border/80 bg-card/95 pr-1.5 pl-2 text-card-foreground shadow-lg backdrop-blur-md transition-colors focus-within:border-ring/60 focus-within:ring-2 focus-within:ring-ring/25",
        className
      )}
    >
      <button
        type="button"
        aria-label={threadOpen ? "收起对话浮层" : "展开对话浮层"}
        title={threadOpen ? "收起对话浮层" : "展开对话浮层"}
        aria-expanded={threadOpen}
        data-slot="research-dock-toggle"
        onClick={onToggleThread}
        className={cn(
          "inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 motion-reduce:transition-none",
          threadOpen && "bg-accent text-foreground"
        )}
      >
        <LayoutGridIcon aria-hidden strokeWidth={1.5} className="size-3.5" />
      </button>

      {threadOpen && onExpand ? (
        <button
          type="button"
          aria-label="展开全屏对话"
          title="展开全屏对话"
          onClick={onExpand}
          className="inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 motion-reduce:transition-none"
        >
          <Maximize2Icon aria-hidden strokeWidth={1.5} className="size-3.5" />
        </button>
      ) : null}

      <span aria-hidden className="h-4 w-px shrink-0 bg-border/75" />

      <input
        type="text"
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault()
            submit()
          }
        }}
        placeholder={placeholder}
        aria-label={placeholder}
        data-slot="research-mini-input"
        className="min-w-0 flex-1 bg-transparent px-1.5 text-sm text-foreground outline-none placeholder:text-muted-foreground/80"
      />

      <button
        type="button"
        aria-label="发送消息"
        title="发送"
        data-slot="research-mini-send"
        disabled={!canSend}
        onClick={submit}
        className={cn(
          "inline-flex size-7 shrink-0 items-center justify-center rounded-full outline-none transition-all focus-visible:ring-2 focus-visible:ring-ring/50 motion-reduce:transition-none",
          canSend
            ? "cursor-pointer bg-primary text-primary-foreground hover:opacity-90"
            : "cursor-default bg-muted text-muted-foreground/60"
        )}
      >
        <ArrowUpIcon aria-hidden strokeWidth={1.75} className="size-3.5" />
      </button>
    </div>
  )
}

export { ResearchMiniComposer }
