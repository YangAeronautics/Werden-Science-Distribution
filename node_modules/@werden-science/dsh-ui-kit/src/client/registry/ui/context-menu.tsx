"use client"

import * as React from "react"
import { createPortal } from "react-dom"
import {
  Header as AriaHeader,
  Menu as AriaMenu,
  MenuItem as AriaMenuItem,
  MenuSection as AriaMenuSection,
  Popover as AriaPopover,
  Separator as AriaSeparator,
  SubmenuTrigger as AriaSubmenuTrigger,
} from "react-aria-components"
import type { Key, MenuItemProps as AriaMenuItemProps, MenuProps as AriaMenuProps, MenuSectionProps as AriaMenuSectionProps } from "react-aria-components"
import { CheckIcon, ChevronRightIcon } from "lucide-react"

import {
  MENU_ITEM,
  MENU_ITEM_ACTIVE,
} from "../lib/menu-styles.ts"
import { useDirection } from "./direction.tsx"
import { Kbd } from "./kbd.tsx"
import { usePortalContainer } from "./portal-container.tsx"
import { ScrollFade, useScrollFade } from "./scroll-fade.tsx"
import { cn } from "../lib/utils.ts"

/**
 * Context menu opened by right-click, a long press, or Shift+F10 / the Menu key.
 * React Aria supplies arrow keys, typeahead, submenus and focus return.
 */

type IconComponent = React.ComponentType<{
  className?: string
  "aria-hidden"?: boolean | "true" | "false"
}>

const LONG_PRESS_MS = 500
const LONG_PRESS_SLOP = 10

const PANEL = [
  "pointer-events-auto z-50 flex min-w-52 max-w-full flex-col overflow-hidden outline-none",
  "rounded-lg border border-border bg-popover text-popover-foreground shadow-md",
  "origin-(--trigger-anchor-point) transition-[opacity,scale,filter] duration-150 ease-out motion-reduce:transition-none",
  "data-[entering]:opacity-0 data-[exiting]:opacity-0",
  "motion-safe:data-[entering]:scale-95 motion-safe:data-[entering]:blur-[2px]",
  "motion-safe:data-[exiting]:scale-95 motion-safe:data-[exiting]:blur-[2px]",
].join(" ")

interface TriggerState {
  id: string
  isOpen: boolean
  openCount: number
  anchorRef: React.RefObject<HTMLDivElement | null>
  autoFocus: "first" | true
  close: () => void
}

const TriggerContext = React.createContext<TriggerState | null>(null)

const RootMenuContext = React.createContext<{
  id: string
  onAction?: (key: Key) => void
  close: () => void
} | null>(null)

function menuOf(target: EventTarget | null) {
  return target instanceof Element
    ? target.closest("[data-context-menu]")?.getAttribute("data-context-menu")
    : undefined
}

export interface ContextMenuTriggerProps {
  /** The target, then its ContextMenu. A function receives whether the menu is open. */
  children: React.ReactNode | ((state: { isOpen: boolean }) => React.ReactNode)
  /** Leave the browser's own menu in place. */
  isDisabled?: boolean
  onOpenChange?: (isOpen: boolean) => void
  className?: string
}

export function ContextMenuTrigger({
  children,
  isDisabled = false,
  onOpenChange,
  className,
}: ContextMenuTriggerProps) {
  const id = React.useId()
  const direction = useDirection()
  const portalContainer = usePortalContainer()
  const anchorRef = React.useRef<HTMLDivElement>(null)
  const openRef = React.useRef(false)
  const press = React.useRef<{ x: number; y: number; timer: number } | null>(null)
  const [isOpen, setIsOpen] = React.useState(false)
  const [point, setPoint] = React.useState<{ x: number; y: number } | null>(null)
  const [openCount, setOpenCount] = React.useState(0)
  const [autoFocus, setAutoFocus] = React.useState<"first" | true>(true)

  const setOpen = React.useCallback(
    (next: boolean) => {
      if (openRef.current === next) return
      openRef.current = next
      setIsOpen(next)
      onOpenChange?.(next)
    },
    [onOpenChange]
  )
  const close = React.useCallback(() => setOpen(false), [setOpen])

  const openAt = (x: number, y: number, focus: "first" | true) => {
    setPoint({ x, y })
    setAutoFocus(focus)
    setOpenCount((count) => count + 1)
    setOpen(true)
  }

  const openFrom = (element: Element) => {
    const rect = element.getBoundingClientRect()
    const inset = Math.min(24, rect.width / 2)
    openAt(
      direction === "rtl" ? rect.right - inset : rect.left + inset,
      rect.top + Math.min(rect.height, 40),
      "first"
    )
  }

  const cancelPress = () => {
    if (!press.current) return
    window.clearTimeout(press.current.timer)
    press.current = null
  }

  React.useEffect(
    () => () => {
      if (press.current) window.clearTimeout(press.current.timer)
    },
    []
  )

  React.useEffect(() => {
    if (!isOpen) return
    const onOutside = (event: Event) => {
      if (menuOf(event.target) !== id) close()
    }
    document.addEventListener("pointerdown", onOutside, true)
    document.addEventListener("scroll", onOutside, true)
    return () => {
      document.removeEventListener("pointerdown", onOutside, true)
      document.removeEventListener("scroll", onOutside, true)
    }
  }, [isOpen, id, close])

  const onContextMenu = (event: React.MouseEvent<HTMLDivElement>) => {
    if (menuOf(event.target) === id) {
      event.preventDefault()
      return
    }
    if (isDisabled || event.defaultPrevented || !event.currentTarget.contains(event.target as Node)) return
    event.preventDefault()
    if (openRef.current) return
    if (event.clientX === 0 && event.clientY === 0) openFrom(event.target as Element)
    else openAt(event.clientX, event.clientY, true)
  }

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (isDisabled || event.defaultPrevented || !event.currentTarget.contains(event.target as Node)) return
    if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return
    event.preventDefault()
    openFrom(event.target as Element)
  }

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== "touch" || isDisabled || !event.currentTarget.contains(event.target as Node)) return
    cancelPress()
    const { clientX: x, clientY: y } = event
    press.current = {
      x,
      y,
      timer: window.setTimeout(() => {
        press.current = null
        if (!openRef.current) openAt(x, y, true)
      }, LONG_PRESS_MS),
    }
  }

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (press.current && Math.hypot(event.clientX - press.current.x, event.clientY - press.current.y) > LONG_PRESS_SLOP) {
      cancelPress()
    }
  }

  const content = typeof children === "function" ? children({ isOpen }) : children

  return (
    <TriggerContext.Provider value={{ id, isOpen, openCount, anchorRef, autoFocus, close }}>
      <div
        data-slot="context-menu-trigger"
        data-open={isOpen || undefined}
        className={cn("contents [-webkit-touch-callout:none]", className)}
        onContextMenu={onContextMenu}
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={cancelPress}
        onPointerCancel={cancelPress}
      >
        {content}
      </div>
      {point
        ? createPortal(
            <div
              ref={anchorRef}
              aria-hidden
              data-slot="context-menu-anchor"
              className="pointer-events-none fixed size-px"
              style={{
                position: "fixed",
                width: 1,
                height: 1,
                pointerEvents: "none",
                left: point.x,
                top: point.y,
              }}
            />,
            portalContainer ?? document.body
          )
        : null}
    </TriggerContext.Provider>
  )
}

function MenuList<T extends object>({ children, ...props }: Omit<AriaMenuProps<T>, "className">) {
  const fade = useScrollFade()
  return (
    <div className="relative flex min-h-0 flex-col">
      <AriaMenu
        {...props}
        onScroll={fade.onScroll}
        className="flex max-h-80 min-h-0 flex-col gap-1 overflow-y-auto overscroll-contain p-1 outline-none [scrollbar-width:thin]"
      >
        {children}
      </AriaMenu>
      <ScrollFade nodeRef={fade.nodeRef} />
    </div>
  )
}

export interface ContextMenuProps<T extends object> extends Omit<AriaMenuProps<T>, "className" | "autoFocus" | "onClose"> {
  /** Names the menu for screen readers. */
  "aria-label"?: string
  className?: string
}

export function ContextMenu<T extends object>({
  "aria-label": ariaLabel = "操作",
  onAction,
  className,
  ...props
}: ContextMenuProps<T>) {
  const trigger = React.useContext(TriggerContext)
  const direction = useDirection()
  const portalContainer = usePortalContainer()
  if (!trigger) throw new Error("ContextMenu 必须放在 ContextMenuTrigger 内。")
  const { id, isOpen, openCount, anchorRef, autoFocus, close } = trigger

  return (
    <RootMenuContext.Provider
      value={{ id, ...(onAction ? { onAction: onAction as (key: Key) => void } : {}), close }}
    >
      <AriaPopover
        key={openCount}
        triggerRef={anchorRef}
        isOpen={isOpen}
        onOpenChange={(open) => {
          if (!open) close()
        }}
        {...(portalContainer ? { UNSTABLE_portalContainer: portalContainer } : {})}
        isNonModal
        placement="bottom start"
        offset={2}
        dir={direction}
        data-context-menu={id}
        data-slot="context-menu"
        className={cn(PANEL, className)}
      >
        <MenuList {...props} aria-label={ariaLabel} autoFocus={autoFocus} {...(onAction ? { onAction } : {})} onClose={close} />
      </AriaPopover>
    </RootMenuContext.Provider>
  )
}

export interface ContextMenuItemProps extends Omit<AriaMenuItemProps, "children" | "className"> {
  icon?: IconComponent
  shortcut?: string
  variant?: "default" | "danger"
  className?: string
  children: React.ReactNode
}

export function ContextMenuItem({
  icon: Icon,
  shortcut,
  variant = "default",
  className,
  children,
  textValue,
  ...props
}: ContextMenuItemProps) {
  const resolvedTextValue = textValue ?? (typeof children === "string" ? children : undefined)
  return (
    <AriaMenuItem
      {...props}
      data-slot="context-menu-item"
      data-variant={variant}
      {...(resolvedTextValue !== undefined ? { textValue: resolvedTextValue } : {})}
      className={({ isFocused, isOpen, isDisabled }) =>
        cn(
          MENU_ITEM,
          "px-2 py-1.5 text-sm",
          variant === "danger" && "text-destructive",
          (isFocused || isOpen) &&
            (variant === "danger" ? "bg-destructive/10 text-destructive" : MENU_ITEM_ACTIVE),
          isDisabled && "cursor-not-allowed text-muted-foreground",
          className
        )
      }
    >
      {({ isSelected, hasSubmenu, isDisabled }) => (
        <>
          {Icon ? (
            <Icon
              aria-hidden
              className={cn(
                "size-4 shrink-0",
                variant === "danger" || isDisabled ? "text-current" : "text-muted-foreground"
              )}
            />
          ) : null}
          <span className="min-w-0 flex-1 truncate">{children}</span>
          {isSelected ? <CheckIcon aria-hidden className="size-4 shrink-0 text-primary" /> : null}
          {shortcut ? <Kbd className="ms-3">{shortcut}</Kbd> : null}
          {hasSubmenu ? (
            <ChevronRightIcon aria-hidden className="-me-1 size-4 shrink-0 text-muted-foreground rtl:-scale-x-100" />
          ) : null}
        </>
      )}
    </AriaMenuItem>
  )
}

export interface ContextMenuSubmenuProps {
  label: React.ReactNode
  icon?: IconComponent
  textValue?: string
  isDisabled?: boolean
  className?: string
  children: React.ReactNode
}

export function ContextMenuSubmenu({
  label,
  icon,
  textValue,
  isDisabled,
  className,
  children,
}: ContextMenuSubmenuProps) {
  const root = React.useContext(RootMenuContext)
  const direction = useDirection()
  const portalContainer = usePortalContainer()
  return (
    <AriaSubmenuTrigger>
      <ContextMenuItem
        {...(icon !== undefined ? { icon } : {})}
        {...(textValue !== undefined ? { textValue } : {})}
        {...(isDisabled !== undefined ? { isDisabled } : {})}
      >
        {label}
      </ContextMenuItem>
      <AriaPopover
        dir={direction}
        {...(portalContainer ? { UNSTABLE_portalContainer: portalContainer } : {})}
        offset={9}
        crossOffset={-5}
        data-context-menu={root?.id}
        data-slot="context-menu-submenu"
        className={cn(PANEL, className)}
      >
        <MenuList
          {...(root?.onAction ? { onAction: root.onAction } : {})}
          {...(root?.close ? { onClose: root.close } : {})}
        >
          {children}
        </MenuList>
      </AriaPopover>
    </AriaSubmenuTrigger>
  )
}

export interface ContextMenuSectionProps extends Omit<AriaMenuSectionProps<object>, "children" | "className"> {
  title?: React.ReactNode
  className?: string
  children: React.ReactNode
}

export function ContextMenuSection({ title, className, children, ...props }: ContextMenuSectionProps) {
  return (
    <AriaMenuSection {...props} data-slot="context-menu-section" className={cn("flex flex-col gap-1", className)}>
      {title ? (
        <AriaHeader className="px-2 pt-1 pb-0.5 text-xs font-medium text-muted-foreground">{title}</AriaHeader>
      ) : null}
      {children}
    </AriaMenuSection>
  )
}

export function ContextMenuSeparator({ className }: { className?: string }) {
  return (
    <AriaSeparator
      data-slot="context-menu-separator"
      className={cn("-mx-1 my-0.5 h-px shrink-0 bg-border", className)}
    />
  )
}
