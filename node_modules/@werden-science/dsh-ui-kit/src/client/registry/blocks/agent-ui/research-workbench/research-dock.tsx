"use client"

import * as React from "react"
import {
  ChevronDownIcon,
  Maximize2Icon,
  MessageSquareIcon,
} from "lucide-react"

import { cn } from "../../../lib/utils.ts"
import { Button } from "../../../ui/button.tsx"

import { ResearchMiniComposer } from "./research-mini-composer.tsx"
import type { ResearchDockProps } from "./research-types.ts"

function hasContent(node: React.ReactNode) {
  return node !== null && node !== undefined && node !== false && node !== ""
}

/**
 * 沉浸坞：底部居中极简迷你输入框，上方是可收起的毛玻璃对话流。
 * 默认收起，只占一只小巧胶囊；点左上角四点图标或有新消息时展开到约三分之一舞台高。
 */
function ResearchDock({
  thread,
  miniComposer,
  agentName,
  onSubmit,
  onExpand,
  open: openProp,
  onOpenChange,
  activityKey,
  className,
}: ResearchDockProps) {
  const [openState, setOpenState] = React.useState(false)
  const open = openProp ?? openState
  const setOpen = React.useCallback(
    (next: boolean) => {
      if (openProp === undefined) setOpenState(next)
      onOpenChange?.(next)
    },
    [openProp, onOpenChange]
  )

  const lastActivity = React.useRef(activityKey)
  React.useEffect(() => {
    if (activityKey === lastActivity.current) return
    lastActivity.current = activityKey
    if (!open) setOpen(true)
  }, [activityKey, open, setOpen])

  const placeholder = agentName ? `问问${agentName}...` : "Ask anything"

  return (
    <div
      data-slot="research-dock"
      data-state={open ? "open" : "closed"}
      className={cn(
        "pointer-events-none absolute inset-x-0 bottom-0 z-20 flex flex-col items-center gap-2 bg-gradient-to-t from-background/92 via-background/45 to-transparent px-4 pt-6 pb-3",
        className
      )}
    >
      {open ? (
        <div
          data-slot="research-dock-thread"
          className="pointer-events-auto flex h-[32cqh] w-full max-w-2xl min-h-0 flex-col overflow-hidden rounded-2xl border border-border/80 bg-background/85 shadow-lg backdrop-blur-md"
        >
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/50 px-3.5 py-1.5">
            <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <MessageSquareIcon aria-hidden="true" className="size-3.5" />
              对话流
            </span>
            <div className="flex items-center gap-1">
              <Button type="button" variant="ghost" size="xs" onClick={onExpand}>
                <Maximize2Icon aria-hidden />
                回到对话
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label="收起对话流"
                title="收起对话流"
                onClick={() => setOpen(false)}
              >
                <ChevronDownIcon aria-hidden />
              </Button>
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
            {hasContent(thread) ? (
              thread
            ) : (
              <p className="py-4 text-center text-sm text-muted-foreground">
                还没有消息
              </p>
            )}
          </div>
        </div>
      ) : null}

      <div data-slot="research-dock-composer" className="flex w-full justify-center">
        {hasContent(miniComposer) ? (
          miniComposer
        ) : (
          <ResearchMiniComposer
            placeholder={placeholder}
            threadOpen={open}
            onToggleThread={() => setOpen(!open)}
            onExpand={onExpand}
            {...(onSubmit ? { onSubmit } : {})}
          />
        )}
      </div>
    </div>
  )
}

export { ResearchDock }
