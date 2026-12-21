"use client"

import { Children, Fragment, isValidElement } from "react"
import type { ComponentType, ReactNode, Ref } from "react"
import { ChevronRightIcon } from "lucide-react"

import { cn } from "../lib/utils.ts"

/**
 * Ancestor trail. Separators are inserted automatically.
 * A crumb is a link when it has `href`, a button when it has `onClick`,
 * and a plain label otherwise. `current` marks the active page.
 *
 * Ported from BoardUI breadcrumb. Private color classes map onto
 * foreground / muted-foreground / accent so every skin stays in sync.
 */

type BreadcrumbIcon = ComponentType<{
  className?: string
  "aria-hidden"?: boolean | "true"
}>

export interface BreadcrumbProps {
  children: ReactNode
  "aria-label"?: string
  /** Tighter gap and no outer horizontal scroll so the final `current` crumb shrinks to fit. */
  compact?: boolean
  className?: string
  ref?: Ref<HTMLElement>
}

export function Breadcrumb({
  children,
  "aria-label": ariaLabel = "面包屑",
  compact = false,
  className,
  ref,
}: BreadcrumbProps) {
  const items = Children.toArray(children).filter(isValidElement)

  return (
    <nav
      ref={ref}
      aria-label={ariaLabel}
      data-slot="breadcrumb"
      className={cn(
        "flex w-full min-w-0 items-center",
        compact ? "overflow-hidden" : "overflow-x-auto",
        className,
      )}
    >
      <ol
        data-slot="breadcrumb-list"
        className={cn(
          "flex w-full min-w-0 items-center",
          compact ? "gap-1" : "gap-2.5 px-1",
        )}
      >
        {items.map((item, index) => (
          <Fragment key={item.key ?? index}>
            {index > 0 ? (
              <li aria-hidden data-slot="breadcrumb-separator" className="flex shrink-0 items-center">
                <ChevronRightIcon className="size-3 shrink-0 text-muted-foreground/50 rtl:-scale-x-100" />
              </li>
            ) : null}
            {item}
          </Fragment>
        ))}
      </ol>
    </nav>
  )
}

export interface BreadcrumbItemProps {
  children?: ReactNode
  /** Optional leading icon. Inherits the crumb color. */
  icon?: BreadcrumbIcon
  /** Optional trailing icon (e.g. a dropdown chevron on a switcher crumb). */
  trailingIcon?: BreadcrumbIcon
  href?: string
  onClick?: () => void
  /** Active page: full foreground; interactive when combined with `onClick`. */
  current?: boolean
  /** Highlight an interactive crumb while its attached menu or switcher is open. */
  active?: boolean
  /** Allow the text label to stretch up to available width instead of capping at `max-w-40`. */
  fluid?: boolean
  /** Native tooltip for truncated titles. */
  title?: string
  "aria-expanded"?: boolean
  "aria-haspopup"?: "menu" | "listbox" | "tree" | "grid" | "dialog" | boolean
  className?: string
}

export function BreadcrumbItem({
  children,
  icon: Icon,
  trailingIcon: TrailingIcon,
  href,
  onClick,
  current = false,
  active = false,
  fluid,
  title,
  "aria-expanded": ariaExpanded,
  "aria-haspopup": ariaHaspopup,
  className,
}: BreadcrumbItemProps) {
  const isFluid = fluid ?? current
  const content = (
    <>
      {Icon ? <Icon className="size-3.5 shrink-0" aria-hidden /> : null}
      <span
        title={title}
        className={cn("min-w-0 truncate", !isFluid && "max-w-40")}
      >
        {children}
      </span>
      {TrailingIcon ? <TrailingIcon className="size-3 shrink-0 opacity-60" aria-hidden /> : null}
    </>
  )

  if (current && onClick) {
    return (
      <li
        aria-current="page"
        data-slot="breadcrumb-page"
        className="flex min-w-0 flex-1 items-center"
      >
        <button
          type="button"
          data-slot="breadcrumb-link"
          onClick={onClick}
          aria-expanded={ariaExpanded}
          aria-haspopup={ariaHaspopup}
          className={cn(
            "inline-flex min-w-0 max-w-full cursor-pointer items-center gap-0.5 rounded-md px-1 py-0.5 text-sm font-semibold whitespace-nowrap text-foreground",
            "outline-none transition-colors duration-150 ease-out motion-reduce:transition-none",
            "hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring",
            active && "bg-accent",
            className,
          )}
        >
          {content}
        </button>
      </li>
    )
  }

  if (current) {
    return (
      <li
        aria-current="page"
        data-slot="breadcrumb-page"
        className={cn(
          "flex min-w-0 flex-1 items-center gap-1.5 text-sm font-semibold whitespace-nowrap text-foreground",
          className,
        )}
      >
        {content}
      </li>
    )
  }

  const labelClass = cn(
    "flex min-w-0 items-center gap-1 text-xs font-medium whitespace-nowrap text-muted-foreground",
    className,
  )
  const interactiveClass = cn(
    labelClass,
    "cursor-pointer rounded-md px-1 py-0.5",
    "outline-none transition-colors duration-150 ease-out motion-reduce:transition-none",
    "hover:bg-accent hover:text-foreground",
    "focus-visible:ring-2 focus-visible:ring-ring",
    active && "bg-accent text-foreground",
  )

  if (href) {
    return (
      <li data-slot="breadcrumb-item" className="flex shrink-0 items-center first:-ml-1">
        <a
          href={href}
          data-slot="breadcrumb-link"
          onClick={onClick}
          aria-expanded={ariaExpanded}
          aria-haspopup={ariaHaspopup}
          className={interactiveClass}
        >
          {content}
        </a>
      </li>
    )
  }

  if (onClick) {
    return (
      <li data-slot="breadcrumb-item" className="flex shrink-0 items-center first:-ml-1">
        <button
          type="button"
          data-slot="breadcrumb-link"
          onClick={onClick}
          aria-expanded={ariaExpanded}
          aria-haspopup={ariaHaspopup}
          className={interactiveClass}
        >
          {content}
        </button>
      </li>
    )
  }

  return (
    <li data-slot="breadcrumb-item" className="flex shrink-0 items-center">
      <span className={labelClass}>{content}</span>
    </li>
  )
}
