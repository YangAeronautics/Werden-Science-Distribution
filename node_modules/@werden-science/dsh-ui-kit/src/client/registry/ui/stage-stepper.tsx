"use client"

import * as React from "react"
import { CheckIcon } from "lucide-react"

import { cn } from "../lib/utils.ts"

export interface StageStepperItem {
  readonly id: string
  readonly title: string
  readonly description?: string
  readonly badge?: string
}

export interface StageStepperProps extends Omit<React.HTMLAttributes<HTMLElement>, "onChange"> {
  readonly steps: readonly StageStepperItem[]
  readonly activeIndex: number
  readonly completedIndices?: ReadonlySet<number>
  readonly onStepSelect?: (index: number) => void
  readonly ariaLabel?: string
}

/**
 * Horizontal rounded-square numbered stepper matching `@ss-components/stepper-11`:
 * numbered rounded-square badges connected by horizontal lines, an outer double-frame
 * halo on the active step, checkmarks on completed steps, and centered titles below.
 */
export function StageStepper({
  steps,
  activeIndex,
  completedIndices,
  onStepSelect,
  ariaLabel = "引导阶段",
  className,
  ...props
}: StageStepperProps) {
  return (
    <nav
      data-slot="stage-stepper"
      aria-label={ariaLabel}
      className={cn("w-full min-w-0", className)}
      {...props}
    >
      <ol className="flex w-full min-w-0 items-start">
        {steps.map((step, index) => {
          const active = index === activeIndex
          const completed =
            index < activeIndex || Boolean(completedIndices && completedIndices.has(index))
          const isLast = index === steps.length - 1
          const lineDone = completed
          const interactive = Boolean(onStepSelect)

          const badgeNode = (
            <span
              data-slot="stage-stepper-indicator"
              data-state={active ? "active" : completed ? "completed" : "upcoming"}
              className={cn(
                "inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-sm font-semibold tabular-nums transition-all duration-200",
                active
                  ? "bg-primary text-primary-foreground ring-2 ring-primary/45 ring-offset-2 ring-offset-background"
                  : completed
                    ? "bg-primary text-primary-foreground"
                    : "border border-border/80 bg-card/85 text-foreground/85 backdrop-blur-xs",
              )}
            >
              {completed && !active ? <CheckIcon className="size-4" /> : index + 1}
            </span>
          )

          const labelNode = (
            <span
              className={cn(
                "max-w-32 truncate text-center text-xs transition-colors drop-shadow-sm",
                active
                  ? "font-semibold text-foreground"
                  : completed
                    ? "font-medium text-foreground/90"
                    : "font-medium text-foreground/75",
              )}
            >
              {step.title}
            </span>
          )

          const stepTrigger = interactive ? (
            <button
              type="button"
              aria-current={active ? "step" : undefined}
              onClick={() => onStepSelect?.(index)}
              className="group flex shrink-0 cursor-pointer flex-col items-center gap-2 rounded-lg px-1 py-0.5 outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {badgeNode}
              {labelNode}
            </button>
          ) : (
            <div
              aria-current={active ? "step" : undefined}
              className="flex shrink-0 flex-col items-center gap-2 px-1 py-0.5"
            >
              {badgeNode}
              {labelNode}
            </div>
          )

          return (
            <li
              key={step.id}
              data-slot="stage-stepper-item"
              data-state={active ? "active" : completed ? "completed" : "upcoming"}
              className={cn("flex min-w-0 items-start", isLast ? "shrink-0" : "flex-1")}
            >
              {stepTrigger}
              {!isLast ? (
                <div
                  aria-hidden="true"
                  className="mx-3 mt-4.5 h-0.5 min-w-6 flex-1 rounded-full bg-foreground/20"
                >
                  <div
                    className={cn(
                      "h-full rounded-full bg-primary transition-all duration-300",
                      lineDone ? "w-full" : "w-0",
                    )}
                  />
                </div>
              ) : null}
            </li>
          )
        })}
      </ol>
    </nav>
  )
}
