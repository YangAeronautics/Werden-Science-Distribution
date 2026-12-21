"use client"

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type ComponentType,
  type ReactNode,
  type Ref,
} from "react"
import {
  Tab as AriaTab,
  TabList as AriaTabList,
  TabPanel as AriaTabPanel,
  Tabs as AriaTabs,
} from "react-aria-components"
import type {
  TabListProps as AriaTabListProps,
  TabPanelProps as AriaTabPanelProps,
  TabProps as AriaTabProps,
  TabsProps as AriaTabsProps,
} from "react-aria-components"

import { Menubar as MenubarPrimitive } from "radix-ui"

import { useMotionConfig } from "../hooks/use-motion-config.ts"
import { cn } from "../lib/utils.ts"
import { useDirection } from "./direction.tsx"
import { usePortalContainer } from "./portal-container.tsx"

/**
 * Underline tabs with an optional icon and count, and a bar that slides
 * to the selected tab. Built on React Aria for arrow-key navigation.
 *
 * The official `tabs` primitive stays the shadcn / Radix control.
 * This is the BoardUI underline treatment. The active ink and bar use
 * `glow`, so Studio stays indigo and Mono stays silver.
 *
 * The menu exports are the same underline, with each label opening a menu:
 * shortcuts, separators, and disabled items.
 */

const useIsomorphicLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect

type TabIcon = ComponentType<{
  className?: string
  "aria-hidden"?: boolean | "true"
}>

type AriaClassName<T> = string | ((values: T) => string) | undefined

function mergeClass<T extends { defaultClassName?: string | undefined }>(
  className: AriaClassName<T>,
  state: T,
  ...base: Array<string | false | null | undefined>
) {
  return cn(
    state.defaultClassName,
    ...base,
    typeof className === "function" ? className(state) : className,
  )
}

export interface UnderlineTabsProps extends AriaTabsProps {
  ref?: Ref<HTMLDivElement>
}

export function UnderlineTabs({ className, ref, ...props }: UnderlineTabsProps) {
  return (
    <AriaTabs
      ref={ref}
      data-slot="underline-tabs"
      {...props}
      className={(state) =>
        mergeClass(
          className,
          state,
          "flex w-full min-w-0 flex-col gap-4",
          state.orientation === "vertical" && "flex-row",
        )
      }
    />
  )
}

export interface UnderlineTabListProps<T extends object> extends AriaTabListProps<T> {
  ref?: Ref<HTMLDivElement>
}

export function UnderlineTabList<T extends object>({
  className,
  ref,
  ...props
}: UnderlineTabListProps<T>) {
  const direction = useDirection()
  const { ref: motionRef, shouldAnimate } = useMotionConfig<HTMLDivElement>()
  const wrapperRef = useRef<HTMLDivElement | null>(null)
  const barRef = useRef<HTMLSpanElement | null>(null)
  const shownRef = useRef(false)

  const setWrapperRef = useCallback(
    (node: HTMLDivElement | null) => {
      wrapperRef.current = node
      motionRef(node)
    },
    [motionRef],
  )

  useIsomorphicLayoutEffect(() => {
    const el = wrapperRef.current
    const bar = barRef.current
    if (!el || !bar) return

    const place = () => {
      const selected = el.querySelector<HTMLElement>('[role="tab"][data-selected]')
      const list = el.querySelector<HTMLElement>('[role="tablist"]')
      if (!selected || selected.offsetWidth === 0) {
        bar.style.opacity = "0"
        shownRef.current = false
        return
      }
      const vertical = list?.getAttribute("aria-orientation") === "vertical"
      const rtl = getComputedStyle(el).direction === "rtl"
      const instant = !shouldAnimate || !shownRef.current
      bar.style.transition = instant ? "none" : ""
      bar.style.opacity = "1"
      if (vertical) {
        // Same edge as border-e: the inline end, which is left in RTL.
        bar.style.left = rtl ? "0" : "auto"
        bar.style.right = rtl ? "auto" : "0"
        bar.style.top = "0"
        bar.style.bottom = "auto"
        bar.style.width = "2px"
        bar.style.height = `${selected.offsetHeight}px`
        bar.style.transform = `translateY(${selected.offsetTop}px)`
      } else {
        bar.style.left = "0"
        bar.style.right = "auto"
        bar.style.top = "auto"
        bar.style.bottom = "0"
        bar.style.height = "2px"
        bar.style.width = `${selected.offsetWidth}px`
        bar.style.transform = `translateX(${selected.offsetLeft}px)`
      }
      if (instant) void bar.offsetHeight
      bar.style.transition = shouldAnimate ? "" : "none"
      shownRef.current = true
    }

    place()
    const ro = new ResizeObserver(place)
    ro.observe(el)
    const observeTabs = () => {
      el.querySelectorAll('[role="tab"]').forEach((tab) => ro.observe(tab))
    }
    observeTabs()
    const mo = new MutationObserver(() => {
      observeTabs()
      place()
    })
    mo.observe(el, {
      attributes: true,
      childList: true,
      characterData: true,
      subtree: true,
      attributeFilter: ["data-selected", "aria-orientation"],
    })
    const onDir = new MutationObserver(place)
    const dirRoot = el.ownerDocument?.documentElement
    if (dirRoot) {
      try {
        onDir.observe(dirRoot, {
          attributes: true,
          attributeFilter: ["dir"],
        })
      } catch {
        onDir.disconnect()
      }
    }
    return () => {
      mo.disconnect()
      onDir.disconnect()
      ro.disconnect()
    }
  }, [direction, shouldAnimate])

  return (
    <div
      ref={setWrapperRef}
      data-slot="underline-tab-list"
      className="relative w-full min-w-0 overflow-x-auto overscroll-x-contain"
    >
      <AriaTabList
        ref={ref}
        {...props}
        className={(state) =>
          mergeClass(
            className,
            state,
            "flex w-full items-center gap-1",
            state.orientation === "vertical"
              ? "h-fit flex-col items-stretch border-e border-border"
              : "border-b border-border",
          )
        }
      />
      <span
        ref={barRef}
        aria-hidden
        data-slot="underline-tab-indicator"
        className="pointer-events-none absolute bg-glow opacity-0 transition-[transform,width,height] duration-200 ease-out motion-reduce:transition-none"
      />
    </div>
  )
}

export interface UnderlineTabProps extends Omit<AriaTabProps, "children"> {
  children?: ReactNode
  /** Leading icon. Inherits the label color. */
  icon?: TabIcon
  /** Trailing count. */
  count?: ReactNode
  ref?: Ref<HTMLDivElement>
}

export function UnderlineTab({
  className,
  children,
  icon: Icon,
  count,
  ref,
  ...props
}: UnderlineTabProps) {
  return (
    <AriaTab
      ref={ref}
      data-slot="underline-tab"
      {...props}
      className={(state) =>
        mergeClass(
          className,
          state,
          "relative inline-flex cursor-pointer items-center gap-2.5 px-2.5 py-2 whitespace-nowrap",
          "outline-none transition-colors duration-150 ease-out motion-reduce:transition-none",
          "focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-ring",
          state.isDisabled && "cursor-not-allowed opacity-50",
        )
      }
    >
      {({ isSelected }) => (
        <>
          <span
            className={cn(
              "inline-flex min-w-0 items-center gap-1.5",
              isSelected ? "text-sm font-medium text-glow" : "text-sm text-foreground",
            )}
          >
            {Icon ? <Icon className="size-4 shrink-0" aria-hidden /> : null}
            <span className="truncate">{children}</span>
          </span>
          {count != null ? (
            <span
              className={cn(
                "inline-flex shrink-0 items-center justify-center rounded-sm px-1 py-px text-xs font-medium whitespace-nowrap tabular-nums",
                isSelected ? "bg-glow/15 text-glow" : "bg-foreground/10 text-foreground",
              )}
            >
              {count}
            </span>
          ) : null}
        </>
      )}
    </AriaTab>
  )
}

export interface UnderlineTabPanelProps extends AriaTabPanelProps {
  ref?: Ref<HTMLDivElement>
}

export function UnderlineTabPanel({ className, ref, ...props }: UnderlineTabPanelProps) {
  return (
    <AriaTabPanel
      ref={ref}
      data-slot="underline-tab-panel"
      {...props}
      className={(state) =>
        mergeClass(
          className,
          state,
          "min-w-0 outline-none focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-ring",
        )
      }
    />
  )
}

interface UnderlineMenuBarContextValue {
  size: "default" | "compact"
  tone: "glow" | "foreground"
  activeValue?: string
  openValue: string
  openOnHover: boolean
  onHoverTrigger: (menuValue: string) => void
  onLeaveRegion: (relatedTarget?: EventTarget | null) => void
  onEnterContent: () => void
}

const UnderlineMenuBarContext = createContext<UnderlineMenuBarContextValue>({
  size: "default",
  tone: "glow",
  openValue: "",
  openOnHover: false,
  onHoverTrigger: () => {},
  onLeaveRegion: () => {},
  onEnterContent: () => {},
})

const UnderlineMenuValueContext = createContext<string | undefined>(undefined)

export interface UnderlineMenuBarProps extends ComponentProps<typeof MenubarPrimitive.Root> {
  /** Compact size matches 36px / 12px dense header tabs (`StageTabs`). */
  size?: "default" | "compact"
  /** Omit bottom hairline when embedded inside a header that owns its own bottom border. */
  borderless?: boolean
  /** Active ink & sliding indicator color. `foreground` matches monochrome workbench tabs. */
  tone?: "glow" | "foreground"
  /** Keeps the active underline anchored on the current section even after the dropdown closes. */
  activeValue?: string
  /** Open and switch dropdown menus on pointer hover (desktop), with a gentle close grace delay. */
  openOnHover?: boolean
  ref?: Ref<HTMLDivElement>
}

export function UnderlineMenuBar({
  className,
  size = "default",
  borderless = false,
  tone = "glow",
  activeValue,
  openOnHover = false,
  ref,
  value,
  defaultValue,
  onValueChange,
  ...props
}: UnderlineMenuBarProps) {
  const direction = useDirection()
  const { ref: motionRef, shouldAnimate } = useMotionConfig<HTMLDivElement>()
  const wrapperRef = useRef<HTMLDivElement | null>(null)
  const barRef = useRef<HTMLSpanElement | null>(null)
  const shownRef = useRef(false)
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [openMenu, setOpenMenu] = useState(value ?? defaultValue ?? "")
  const isControlled = value !== undefined
  const currentMenu = isControlled ? value : openMenu

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current !== null) {
      clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
  }, [])

  useEffect(() => () => clearCloseTimer(), [clearCloseTimer])

  const changeMenu = useCallback(
    (next: string, { focusFirst = true }: { focusFirst?: boolean } = {}) => {
      clearCloseTimer()
      if (next && focusFirst) {
        // Arrowing to the next menu focuses its content, not the first item.
        requestAnimationFrame(() => {
          const trigger = wrapperRef.current?.querySelector<HTMLElement>(
            '[data-slot="underline-menu-trigger"][data-state="open"]',
          )
          const contentId = trigger?.getAttribute("aria-controls")
          const root = contentId
            ? wrapperRef.current?.ownerDocument.getElementById(contentId)
            : wrapperRef.current?.ownerDocument.querySelector<HTMLElement>(
                '[data-slot="underline-menu-content"][data-state="open"]',
              )
          const active = root?.ownerDocument.activeElement
          const itemInside =
            active instanceof HTMLElement &&
            active.getAttribute("role") === "menuitem" &&
            root?.contains(active)
          if (root && !itemInside) focusFirstMenuItem(root)
        })
      }
      if (!isControlled) setOpenMenu(next)
      onValueChange?.(next)
    },
    [clearCloseTimer, isControlled, onValueChange],
  )

  const onHoverTrigger = useCallback(
    (menuValue: string) => {
      if (!openOnHover) return
      clearCloseTimer()
      changeMenu(menuValue, { focusFirst: false })
    },
    [changeMenu, clearCloseTimer, openOnHover],
  )

  const onEnterContent = useCallback(() => {
    if (!openOnHover) return
    clearCloseTimer()
  }, [clearCloseTimer, openOnHover])

  const onLeaveRegion = useCallback(
    (relatedTarget?: EventTarget | null) => {
      if (!openOnHover) return
      if (
        relatedTarget instanceof Element &&
        relatedTarget.closest("[data-slot='underline-menu-bar'], [data-slot='underline-menu-content']")
      ) {
        clearCloseTimer()
        return
      }
      clearCloseTimer()
      closeTimerRef.current = setTimeout(() => {
        closeTimerRef.current = null
        changeMenu("", { focusFirst: false })
      }, 280)
    },
    [changeMenu, clearCloseTimer, openOnHover],
  )

  const setWrapperRef = useCallback(
    (node: HTMLDivElement | null) => {
      wrapperRef.current = node
      motionRef(node)
    },
    [motionRef],
  )

  useIsomorphicLayoutEffect(() => {
    const el = wrapperRef.current
    const bar = barRef.current
    if (!el || !bar) return

    const place = () => {
      const target =
        el.querySelector<HTMLElement>('[data-slot="underline-menu-trigger"][data-state="open"]') ??
        el.querySelector<HTMLElement>('[data-slot="underline-menu-trigger"][data-active="true"]')
      if (!target || target.offsetWidth === 0) {
        bar.style.opacity = "0"
        shownRef.current = false
        return
      }
      const instant = !shouldAnimate || !shownRef.current
      bar.style.transition = instant ? "none" : ""
      bar.style.opacity = "1"
      bar.style.width = `${target.offsetWidth}px`
      bar.style.transform = `translateX(${target.offsetLeft}px)`
      if (instant) void bar.offsetHeight
      bar.style.transition = shouldAnimate ? "" : "none"
      shownRef.current = true
    }

    place()
    const ro = new ResizeObserver(place)
    ro.observe(el)
    el.querySelectorAll('[data-slot="underline-menu-trigger"]').forEach((trigger) => {
      ro.observe(trigger)
    })
    const mo = new MutationObserver(place)
    mo.observe(el, {
      attributes: true,
      childList: true,
      subtree: true,
      attributeFilter: ["data-state", "data-active"],
    })
    return () => {
      mo.disconnect()
      ro.disconnect()
    }
  }, [activeValue, direction, shouldAnimate])

  return (
    <UnderlineMenuBarContext.Provider
      value={{
        size,
        tone,
        ...(activeValue !== undefined ? { activeValue } : {}),
        openValue: currentMenu,
        openOnHover,
        onHoverTrigger,
        onLeaveRegion,
        onEnterContent,
      }}
    >
      <div ref={setWrapperRef} className="relative w-full min-w-0">
        <MenubarPrimitive.Root
          ref={ref}
          data-slot="underline-menu-bar"
          dir={direction}
          {...props}
          value={currentMenu}
          onValueChange={(next) => changeMenu(next)}
          className={cn(
            "flex h-auto w-full items-center rounded-none border-0 bg-transparent p-0 shadow-none",
            size === "compact" ? "gap-4" : "gap-1",
            !borderless && "border-b border-border",
            className,
          )}
        />
        <span
          ref={barRef}
          aria-hidden
          data-slot="underline-menu-indicator"
          className={cn(
            "pointer-events-none absolute bottom-0 left-0 h-0.5 opacity-0 transition-[transform,width] duration-200 ease-out motion-reduce:transition-none",
            tone === "foreground" ? "bg-foreground" : "bg-glow",
          )}
        />
      </div>
    </UnderlineMenuBarContext.Provider>
  )
}

export function UnderlineMenu({
  value,
  ...props
}: ComponentProps<typeof MenubarPrimitive.Menu>) {
  return (
    <UnderlineMenuValueContext.Provider value={value}>
      <MenubarPrimitive.Menu value={value} {...props} />
    </UnderlineMenuValueContext.Provider>
  )
}

export function UnderlineMenuTrigger({
  className,
  onPointerDown,
  onPointerEnter,
  onPointerLeave,
  ...props
}: ComponentProps<typeof MenubarPrimitive.Trigger>) {
  const { size, tone, activeValue, openValue, openOnHover, onHoverTrigger, onLeaveRegion } =
    useContext(UnderlineMenuBarContext)
  const menuValue = useContext(UnderlineMenuValueContext)
  const isActive = Boolean(activeValue && menuValue && activeValue === menuValue)
  const isOpen = Boolean(menuValue && openValue === menuValue)

  return (
    <MenubarPrimitive.Trigger
      data-slot="underline-menu-trigger"
      data-active={isActive ? "true" : undefined}
      onPointerDown={(event) => {
        onPointerDown?.(event)
        if (openOnHover && isOpen && event.pointerType !== "touch") {
          event.preventDefault()
        }
      }}
      onPointerEnter={(event) => {
        onPointerEnter?.(event)
        if (openOnHover && event.pointerType !== "touch" && menuValue) {
          onHoverTrigger(menuValue)
        }
      }}
      onPointerLeave={(event) => {
        onPointerLeave?.(event)
        if (openOnHover && event.pointerType !== "touch") {
          onLeaveRegion(event.relatedTarget)
        }
      }}
      className={cn(
        "relative inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap outline-none",
        "transition-colors duration-150 ease-out motion-reduce:transition-none",
        "focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-ring",
        size === "compact"
          ? "h-9 px-0 text-xs font-medium"
          : "px-2.5 py-2 text-sm",
        tone === "foreground"
          ? "text-muted-foreground hover:text-foreground data-[active=true]:text-foreground data-[state=open]:text-foreground"
          : "text-foreground data-[state=open]:font-medium data-[state=open]:text-glow",
        "data-disabled:cursor-not-allowed data-disabled:opacity-50",
        className,
      )}
      {...props}
    />
  )
}

function focusFirstMenuItem(root: HTMLElement) {
  const item = root.querySelector<HTMLElement>('[role="menuitem"]:not([data-disabled])')
  item?.focus()
}

export function UnderlineMenuContent({
  className,
  container,
  sideOffset,
  onKeyDown,
  onFocusOutside,
  onPointerEnter,
  onPointerMove,
  onPointerLeave,
  ...props
}: ComponentProps<typeof MenubarPrimitive.Content> & {
  container?: HTMLElement | null
}) {
  const { size, openOnHover, onEnterContent, onLeaveRegion } = useContext(UnderlineMenuBarContext)
  const fromContext = usePortalContainer()
  const target = container === undefined ? fromContext : container
  const portal = target === null ? {} : { container: target }
  return (
    <MenubarPrimitive.Portal {...portal}>
      <MenubarPrimitive.Content
        data-slot="underline-menu-content"
        align="start"
        sideOffset={sideOffset ?? (openOnHover ? 0 : size === "compact" ? 4 : 6)}
        onPointerEnter={(event) => {
          onPointerEnter?.(event)
          if (openOnHover && event.pointerType !== "touch") onEnterContent()
        }}
        onPointerMove={(event) => {
          onPointerMove?.(event)
          if (openOnHover && event.pointerType !== "touch") onEnterContent()
        }}
        onPointerLeave={(event) => {
          onPointerLeave?.(event)
          if (openOnHover && event.pointerType !== "touch") {
            onLeaveRegion(event.relatedTarget)
          }
        }}
        className={cn(
          "pointer-events-auto z-50 min-w-44 origin-(--radix-menubar-content-transform-origin) overflow-hidden rounded-md border bg-popover p-1 text-popover-foreground shadow-md",
          "data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2",
          "data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95",
          "data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95",
          className,
        )}
        {...props}
        onFocusOutside={(event) => {
          onFocusOutside?.(event)
          // Switching menus focuses the next menu. That focus is outside the
          // menu being left, and dismissing it would close the one just opened.
          const target = event.target
          if (!(target instanceof Element)) return
          if (target.closest("[data-slot='underline-menu-bar'], [data-slot='underline-menu-content']")) {
            event.preventDefault()
          }
        }}
        onKeyDown={(event) => {
          onKeyDown?.(event)
          if (event.key === "ArrowLeft" || event.key === "ArrowRight") event.stopPropagation()
        }}
      />
    </MenubarPrimitive.Portal>
  )
}

export function UnderlineMenuItem({
  className,
  shortcut,
  children,
  ...props
}: ComponentProps<typeof MenubarPrimitive.Item> & {
  shortcut?: ReactNode
}) {
  const { size } = useContext(UnderlineMenuBarContext)
  return (
    <MenubarPrimitive.Item
      data-slot="underline-menu-item"
      className={cn(
        "relative flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 outline-none select-none",
        "transition-colors duration-100 motion-reduce:transition-none",
        size === "compact" ? "text-xs" : "text-sm",
        "hover:bg-accent hover:text-accent-foreground focus:bg-accent focus:text-accent-foreground data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground",
        "data-disabled:pointer-events-none data-disabled:opacity-50",
        className,
      )}
      {...props}
    >
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {shortcut != null ? (
        <span className="shrink-0 text-xs tracking-wide text-muted-foreground">{shortcut}</span>
      ) : null}
    </MenubarPrimitive.Item>
  )
}

export function UnderlineMenuSeparator({
  className,
  ...props
}: ComponentProps<typeof MenubarPrimitive.Separator>) {
  return (
    <MenubarPrimitive.Separator
      data-slot="underline-menu-separator"
      className={cn("-mx-1 my-1 h-px bg-border", className)}
      {...props}
    />
  )
}
