"use client"

import { ArrowUpIcon, PencilIcon, XIcon } from "lucide-react"

import { cn } from "../lib/utils.ts"
import { Button } from "./button.tsx"

export interface QueueDockItem {
  id: string
  text: string
  status: "sending" | "queued"
}

export interface QueueDockProps {
  items: readonly QueueDockItem[]
  onEdit?: (id: string) => void
  onRemove?: (id: string) => void
  onSteer?: (id: string) => void
  className?: string
}

export function QueueDock({ items, onEdit, onRemove, onSteer, className }: QueueDockProps) {
  if (items.length === 0) return null

  return (
    <div
      data-slot="queue-dock"
      className={cn(
        "flex w-full min-w-0 flex-col rounded-xl border bg-card/95 text-card-foreground shadow-sm backdrop-blur-sm",
        className
      )}
    >
      <ul className="flex flex-col">
        {items.map((item) => {
          const sending = item.status === "sending"
          return (
            <li
              key={item.id}
              className="flex h-7 min-w-0 items-center gap-2 px-2"
            >
              <span
                className={cn(
                  "shrink-0 rounded-full px-2 py-0.5 text-xs",
                  sending
                    ? "bg-info/15 text-info"
                    : "bg-muted text-muted-foreground"
                )}
              >
                {sending ? "发送中" : "排队"}
              </span>
              <p className="min-w-0 flex-1 truncate text-xs text-foreground">{item.text}</p>
              <div className="flex shrink-0 items-center gap-0.5">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label="插话发送"
                  disabled={sending || !onSteer}
                  onClick={() => onSteer?.(item.id)}
                >
                  <ArrowUpIcon />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label="编辑排队消息"
                  disabled={sending || !onEdit}
                  onClick={() => onEdit?.(item.id)}
                >
                  <PencilIcon />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label="移除排队消息"
                  disabled={sending || !onRemove}
                  onClick={() => onRemove?.(item.id)}
                >
                  <XIcon />
                </Button>
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
