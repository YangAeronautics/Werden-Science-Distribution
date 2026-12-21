import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "../lib/utils.ts"

/**
 * 锚点角标。收编自 HeroUI v3 Badge：贴在另一个元素的角落，
 * 显示未读计数、短标签或状态圆点。独立的状态药丸仍使用 badge.tsx
 * （HeroUI 把那种用法称作 Chip）。
 *
 * 颜色名保持上游取值，绘制时映射到本库语义令牌：
 * accent → primary，danger → destructive，default → secondary。
 */
const anchorBadgeVariants = cva(
  "absolute z-10 inline-flex shrink-0 items-center justify-center gap-0.5 border border-background bg-clip-padding font-medium whitespace-nowrap tabular-nums select-none [&_svg]:pointer-events-none [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        primary: "",
        secondary: "",
        soft: "",
      },
      color: {
        default: "",
        accent: "",
        success: "",
        warning: "",
        danger: "",
      },
      size: {
        sm: "min-h-4 min-w-4 rounded-xl text-xs leading-none [&_svg]:size-2.5",
        md: "min-h-7 min-w-7 rounded-3xl text-xs [&_svg]:size-3",
        lg: "min-h-8 min-w-8 rounded-2xl text-sm [&_svg]:size-3.5",
      },
      placement: {
        "top-right": "top-0 right-0 translate-x-1/4 -translate-y-1/4",
        "top-left": "top-0 left-0 -translate-x-1/4 -translate-y-1/4",
        "bottom-right": "right-0 bottom-0 translate-x-1/4 translate-y-1/4",
        "bottom-left": "bottom-0 left-0 -translate-x-1/4 translate-y-1/4",
      },
    },
    compoundVariants: [
      {
        variant: "primary",
        color: "accent",
        className: "bg-primary text-primary-foreground",
      },
      {
        variant: "primary",
        color: "default",
        className: "bg-secondary text-secondary-foreground",
      },
      {
        variant: "primary",
        color: "success",
        className: "bg-success text-success-foreground",
      },
      {
        variant: "primary",
        color: "warning",
        className: "bg-warning text-warning-foreground",
      },
      {
        variant: "primary",
        color: "danger",
        className: "bg-destructive text-destructive-foreground",
      },
      {
        variant: "secondary",
        color: "accent",
        className: "bg-secondary text-primary",
      },
      {
        variant: "secondary",
        color: "default",
        className: "bg-secondary text-secondary-foreground",
      },
      {
        variant: "secondary",
        color: "success",
        className: "bg-secondary text-success",
      },
      {
        variant: "secondary",
        color: "warning",
        className: "bg-secondary text-warning",
      },
      {
        variant: "secondary",
        color: "danger",
        className: "bg-secondary text-destructive",
      },
      {
        variant: "soft",
        color: "accent",
        className: "bg-primary/15 text-primary",
      },
      {
        variant: "soft",
        color: "default",
        className: "bg-muted text-muted-foreground",
      },
      {
        variant: "soft",
        color: "success",
        className: "bg-success/15 text-success",
      },
      {
        variant: "soft",
        color: "warning",
        className: "bg-warning/15 text-warning",
      },
      {
        variant: "soft",
        color: "danger",
        className: "bg-destructive/15 text-destructive",
      },
    ],
    defaultVariants: {
      variant: "primary",
      color: "default",
      size: "md",
      placement: "top-right",
    },
  }
)

function AnchorBadgeAnchor({
  className,
  ...props
}: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="anchor-badge-anchor"
      className={cn("relative inline-flex shrink-0", className)}
      {...props}
    />
  )
}

function AnchorBadgeLabel({
  className,
  ...props
}: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="anchor-badge-label"
      className={cn("px-0.5", className)}
      {...props}
    />
  )
}

function AnchorBadgeRoot({
  className,
  variant = "primary",
  color = "default",
  size = "md",
  placement = "top-right",
  children,
  ...props
}: React.ComponentProps<"span"> & VariantProps<typeof anchorBadgeVariants>) {
  const content =
    typeof children === "string" || typeof children === "number" ? (
      <AnchorBadgeLabel>{children}</AnchorBadgeLabel>
    ) : (
      children
    )

  return (
    <span
      data-slot="anchor-badge"
      data-variant={variant}
      data-color={color}
      data-size={size}
      data-placement={placement}
      className={cn(
        anchorBadgeVariants({ variant, color, size, placement }),
        className
      )}
      {...props}
    >
      {content}
    </span>
  )
}

const AnchorBadge = Object.assign(AnchorBadgeRoot, {
  Anchor: AnchorBadgeAnchor,
  Label: AnchorBadgeLabel,
})

export {
  AnchorBadge,
  AnchorBadgeAnchor,
  AnchorBadgeLabel,
  anchorBadgeVariants,
}
