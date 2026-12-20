"use client"

import type {
  AnchorHTMLAttributes,
  ButtonHTMLAttributes,
  ReactNode,
  Ref,
} from "react"
import { cn } from "../lib/utils.ts"

/**
 * Square icon-only button, sized to sit beside the shadcn Button without a
 * half-step in the rhythm:
 *
 *            container   icon
 *   medium   36×36       20×20
 *   small    32×32       16×16
 *
 * The icon is passed as a rendered node (e.g. `<ChevronLeft />` from
 * lucide-react) rather than a component reference, so any icon works and no
 * icon-package-specific typing leaks into this primitive. Directional icons
 * mirror automatically in RTL through the wrapper's `rtl:-scale-x-100`.
 */

type IconButtonSize = "medium" | "small"

export interface IconButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  /** Rendered icon node. Usually a lucide-react icon element. */
  icon: ReactNode
  size?: IconButtonSize
  /** Accessible name — required since there is no visible label. */
  "aria-label": string
  ref?: Ref<HTMLButtonElement>
}

export interface IconLinkButtonProps
  extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "children"> {
  icon: ReactNode
  size?: IconButtonSize
  /** Accessible name — required since there is no visible label. */
  "aria-label": string
  ref?: Ref<HTMLAnchorElement>
}

const styles = {
  base: [
    "relative inline-flex shrink-0 items-center justify-center overflow-visible rounded-lg",
    "bg-background text-foreground",
    "border border-input shadow-sm",
    "select-none cursor-pointer",
    "transition-[background-color,border-color,box-shadow,color,transform] duration-150 ease-out motion-reduce:transition-none",
    "outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-ring",
    "hover:bg-accent hover:border-ring",
    "active:bg-accent active:border-ring active:scale-[0.98] motion-reduce:transform-none",
    "disabled:cursor-not-allowed disabled:bg-muted disabled:border-input disabled:text-muted-foreground disabled:opacity-60 disabled:shadow-none",
  ].join(" "),
  size: {
    medium: "size-9",
    small: "size-8",
  },
  icon: {
    medium: "inline-flex shrink-0 items-center justify-center [&_svg]:size-5",
    small: "inline-flex shrink-0 items-center justify-center [&_svg]:size-4",
  },
}

function IconGlyph({ icon, size }: { icon: ReactNode; size: IconButtonSize }) {
  return (
    <span aria-hidden className={cn(styles.icon[size], "rtl:-scale-x-100")}>
      {icon}
    </span>
  )
}

export function IconButton({
  icon,
  size = "medium",
  className,
  type = "button",
  ref,
  ...props
}: IconButtonProps) {
  return (
    <button
      ref={ref}
      type={type}
      data-slot="icon-button"
      className={cn(styles.base, styles.size[size], className)}
      {...props}
    >
      <IconGlyph icon={icon} size={size} />
    </button>
  )
}

/** Anchor counterpart to IconButton for external and navigational actions. */
export function IconLinkButton({
  icon,
  size = "medium",
  className,
  ref,
  ...props
}: IconLinkButtonProps) {
  return (
    <a
      ref={ref}
      data-slot="icon-link-button"
      className={cn(styles.base, styles.size[size], className)}
      {...props}
    >
      <IconGlyph icon={icon} size={size} />
    </a>
  )
}
