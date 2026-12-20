"use client"

import { cn } from "../lib/utils.ts"
import { Button } from "./button.tsx"

export interface PlanReviewPanelProps {
  title: string
  description?: string
  header?: string
  discussLabel?: string
  approveLabel?: string
  onDiscuss?: () => void
  onApprove?: () => void
  className?: string
}

export function PlanReviewPanel({
  title,
  description,
  header = "计划待确认",
  discussLabel = "先讨论",
  approveLabel = "批准计划",
  onDiscuss,
  onApprove,
  className,
}: PlanReviewPanelProps) {
  return (
    <section
      data-slot="plan-review-panel"
      aria-label={title}
      className={cn(
        "w-full overflow-hidden rounded-xl bg-card text-card-foreground shadow-md",
        className
      )}
    >
      <div className="flex items-center gap-2 bg-warning/15 px-4 py-3 text-sm text-warning">
        <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-warning" />
        {header}
      </div>
      <div className="px-4 pt-3.5 pb-3">
        <h2 className="truncate text-[15px] leading-[22px] font-medium text-foreground">{title}</h2>
        {description ? (
          <p className="mt-2 line-clamp-2 text-sm leading-6 text-muted-foreground">{description}</p>
        ) : null}
      </div>
      <div className="flex items-center justify-end gap-2 px-4 pt-2 pb-3">
        <Button type="button" variant="outline" size="sm" onClick={onDiscuss}>
          {discussLabel}
        </Button>
        <Button type="button" size="sm" onClick={onApprove}>
          {approveLabel}
        </Button>
      </div>
    </section>
  )
}
