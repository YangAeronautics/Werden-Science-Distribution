import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "../lib/utils.ts"

/**
 * Status and metadata chip. Colours are semantic tokens so Studio, Caffeine
 * and Mono all keep the same meaning: success, warning, danger, info, glow.
 */
export const CHIP_COLORS = {
  orange: "bg-warning/15 text-warning",
  lime: "bg-success/15 text-success",
  rose: "bg-destructive/10 text-destructive",
  yellow: "bg-warning/15 text-warning",
  cyan: "bg-info/12 text-info",
  blue: "bg-info/12 text-info",
  purple: "bg-glow/15 text-primary",
  neutral: "bg-muted text-muted-foreground",
  gray: "bg-secondary text-secondary-foreground",
  soft: "bg-secondary text-muted-foreground",
} as const

export type ChipColor = keyof typeof CHIP_COLORS

const chipVariants = cva(
  "inline-flex w-fit shrink-0 items-center justify-center rounded-md px-1.5 font-medium whitespace-nowrap tabular-nums transition-[padding,font-size,color,background-color] duration-200 ease-out motion-reduce:transition-none",
  {
    variants: {
      variant: {
        bold: "py-0.5 text-sm",
        subtle: "py-1 text-sm",
        caption: "py-1 text-xs tracking-wide",
      },
      color: CHIP_COLORS,
    },
    defaultVariants: {
      variant: "bold",
      color: "neutral",
    },
  }
)

function Chip({
  className,
  variant = "bold",
  color = "neutral",
  ...props
}: React.ComponentProps<"span"> & VariantProps<typeof chipVariants>) {
  return (
    <span
      data-slot="chip"
      data-variant={variant}
      data-color={color}
      className={cn(chipVariants({ variant, color }), className)}
      {...props}
    />
  )
}

export { Chip, chipVariants }
