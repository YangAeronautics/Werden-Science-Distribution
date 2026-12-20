"use client"

import * as React from "react"
import { cn } from "../lib/utils.ts"
import { Progress as ProgressPrimitive } from "radix-ui"

export type ProgressSize = "default" | "medium" | "large" | "xl"
export type ProgressOrientation = "horizontal" | "vertical"
export type ProgressFillDirection = "bottom-to-top" | "top-to-bottom"

export interface ProgressProps extends React.ComponentProps<typeof ProgressPrimitive.Root> {
  /** Horizontal bar (default) or vertical pill bar (`@ss-components/progress-12`). */
  readonly orientation?: ProgressOrientation
  /** Thickness scale matching `Default / Medium / Large / Extra Large`. */
  readonly size?: ProgressSize
  /** Fill origin when `orientation="vertical"`: bottom-to-top (default) or top-to-bottom. */
  readonly fillDirection?: ProgressFillDirection
}

const HORIZONTAL_SIZE_CLASS: Record<ProgressSize, string> = {
  default: "h-2",
  medium: "h-2.5",
  large: "h-4",
  xl: "h-6",
}

const VERTICAL_SIZE_CLASS: Record<ProgressSize, string> = {
  default: "w-1.5",
  medium: "w-2.5",
  large: "w-4",
  xl: "w-6",
}

function Progress({
  className,
  value,
  orientation = "horizontal",
  size = "default",
  fillDirection = "bottom-to-top",
  ...props
}: ProgressProps) {
  const clamped = Math.max(0, Math.min(100, value ?? 0))

  if (orientation === "vertical") {
    const topDown = fillDirection === "top-to-bottom"
    return (
      <ProgressPrimitive.Root
        data-slot="progress"
        data-orientation="vertical"
        data-size={size}
        data-fill-direction={fillDirection}
        value={clamped}
        className={cn(
          "relative flex h-full overflow-hidden rounded-full bg-foreground/15",
          topDown ? "flex-col justify-start" : "flex-col justify-end",
          VERTICAL_SIZE_CLASS[size],
          className,
        )}
        {...props}
      >
        <ProgressPrimitive.Indicator
          data-slot="progress-indicator"
          className="w-full rounded-full bg-primary transition-[height] duration-300 ease-out motion-reduce:transition-none"
          style={{ height: `${clamped}%` }}
        />
      </ProgressPrimitive.Root>
    )
  }

  return (
    <ProgressPrimitive.Root
      data-slot="progress"
      data-orientation="horizontal"
      data-size={size}
      value={clamped}
      className={cn(
        "relative w-full overflow-hidden rounded-full bg-primary/20",
        HORIZONTAL_SIZE_CLASS[size],
        className,
      )}
      {...props}
    >
      <ProgressPrimitive.Indicator
        data-slot="progress-indicator"
        className="h-full w-full flex-1 bg-primary transition-all"
        style={{ transform: `translateX(-${100 - clamped}%)` }}
      />
    </ProgressPrimitive.Root>
  )
}

export { Progress }
