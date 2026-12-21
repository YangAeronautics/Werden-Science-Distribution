"use client"

import { cn } from "../lib/utils.ts"

export interface TurnRailItem {
  id: string
  /** 用户问题，预览卡第一行 */
  label: string
  /** 回答摘要，预览卡最多三行 */
  excerpt?: string | undefined
}

export interface TurnRailProps {
  items: readonly TurnRailItem[]
  activeId?: string | undefined
  onSelect?: (id: string) => void
  className?: string
}

export function TurnRail({ items, activeId, onSelect, className }: TurnRailProps) {
  if (items.length < 2) return null

  return (
    <nav
      data-slot="turn-rail"
      aria-label="回合"
      className={cn("flex h-full min-h-0 w-7 flex-col items-center overflow-y-auto py-2", className)}
    >
      {items.map((item) => {
        const active = item.id === activeId
        return (
          <span key={item.id} className="group/tick relative flex h-2.5 w-7 shrink-0 items-center justify-center">
            <button
              type="button"
              aria-label={item.label}
              aria-current={active ? "true" : undefined}
              onClick={() => onSelect?.(item.id)}
              className="flex h-2.5 w-full cursor-pointer items-center justify-center outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span
                aria-hidden
                className={cn(
                  "h-0.5 w-5 rounded-full bg-muted-foreground/70 transition-transform duration-150",
                  active
                    ? "scale-100 bg-foreground"
                    : "scale-[0.6] group-hover/tick:scale-90"
                )}
              />
            </button>
            <span
              className="pointer-events-none absolute top-1/2 right-full z-30 hidden h-[100px] w-[300px] -translate-y-1/2 flex-col justify-center rounded-xl border bg-popover p-3 text-left text-popover-foreground shadow-md group-hover/tick:flex group-focus-within/tick:flex"
            >
              <span className="line-clamp-1 text-sm text-foreground">{item.label}</span>
              {item.excerpt ? (
                <span className="mt-1 line-clamp-3 text-xs text-muted-foreground">{item.excerpt}</span>
              ) : null}
            </span>
          </span>
        )
      })}
    </nav>
  )
}
