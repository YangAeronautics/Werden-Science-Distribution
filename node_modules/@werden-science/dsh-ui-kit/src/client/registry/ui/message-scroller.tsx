"use client"

import * as React from "react"
import { ArrowDownIcon } from "lucide-react"

import { cn } from "../lib/utils.ts"
import { Button } from "./button.tsx"

interface MessageScrollerContextValue {
  viewportRef: React.RefObject<HTMLDivElement | null>
  contentRef: React.RefObject<HTMLDivElement | null>
  isAtBottom: boolean
  isAtTop: boolean
  isOverflowing: boolean
  scrollToBottom: (behavior?: ScrollBehavior) => void
  scrollToTop: (behavior?: ScrollBehavior) => void
}

const MessageScrollerContext =
  React.createContext<MessageScrollerContextValue | null>(null)

function useMessageScroller() {
  const ctx = React.useContext(MessageScrollerContext)
  if (!ctx) {
    throw new Error("useMessageScroller must be used within <MessageScroller>")
  }
  return ctx
}

function MessageScrollerProvider({
  children,
}: {
  children: React.ReactNode
}) {
  const viewportRef = React.useRef<HTMLDivElement | null>(null)
  const contentRef = React.useRef<HTMLDivElement | null>(null)
  const [isAtBottom, setIsAtBottom] = React.useState(true)
  const [isAtTop, setIsAtTop] = React.useState(true)
  const [isOverflowing, setIsOverflowing] = React.useState(false)
  const stickToBottomRef = React.useRef(true)

  const syncScrollState = React.useCallback((updateIntent: boolean) => {
    const el = viewportRef.current
    if (!el) return
    const threshold = 24
    const overflowing = el.scrollHeight - el.clientHeight > 4
    const atBottom =
      !overflowing ||
      el.scrollHeight - el.scrollTop - el.clientHeight <= threshold
    const atTop = el.scrollTop <= threshold

    if (updateIntent) stickToBottomRef.current = atBottom
    setIsOverflowing(overflowing)
    setIsAtBottom(atBottom)
    setIsAtTop(atTop)
  }, [])

  const scrollToBottom = React.useCallback(
    (behavior: ScrollBehavior = "smooth") => {
      const el = viewportRef.current
      if (!el) return
      stickToBottomRef.current = true
      el.scrollTo({ top: el.scrollHeight, behavior })
    },
    []
  )

  const scrollToTop = React.useCallback(
    (behavior: ScrollBehavior = "smooth") => {
      const el = viewportRef.current
      if (!el) return
      el.scrollTo({ top: 0, behavior })
    },
    []
  )

  React.useEffect(() => {
    const viewport = viewportRef.current
    const content = contentRef.current
    if (!viewport) return

    if (stickToBottomRef.current) {
      viewport.scrollTop = viewport.scrollHeight
    }
    syncScrollState(true)
    let lastHeight = viewport.scrollHeight
    let lastClientHeight = viewport.clientHeight
    let lastTop = viewport.scrollTop
    const geometryChanged = () =>
      viewport.scrollHeight !== lastHeight || viewport.clientHeight !== lastClientHeight
    const onScroll = () => {
      // Layout may change before ResizeObserver runs. A scroll event with
      // unchanged or browser-adjusted offset must not discard follow intent.
      syncScrollState(!geometryChanged() || viewport.scrollTop < lastTop)
      lastTop = viewport.scrollTop
    }
    viewport.addEventListener("scroll", onScroll, { passive: true })

    const observer = new ResizeObserver(() => {
      if (geometryChanged() && stickToBottomRef.current) {
        viewport.scrollTop = viewport.scrollHeight
      }
      lastHeight = viewport.scrollHeight
      lastClientHeight = viewport.clientHeight
      lastTop = viewport.scrollTop
      syncScrollState(false)
    })
    observer.observe(viewport)
    if (content) observer.observe(content)

    return () => {
      viewport.removeEventListener("scroll", onScroll)
      observer.disconnect()
    }
  }, [syncScrollState])

  const value = React.useMemo(
    () => ({
      viewportRef,
      contentRef,
      isAtBottom,
      isAtTop,
      isOverflowing,
      scrollToBottom,
      scrollToTop,
    }),
    [isAtBottom, isAtTop, isOverflowing, scrollToBottom, scrollToTop]
  )

  return (
    <MessageScrollerContext.Provider value={value}>
      {children}
    </MessageScrollerContext.Provider>
  )
}

function MessageScroller({
  className,
  children,
  ...props
}: React.ComponentProps<"div">) {
  const existingCtx = React.useContext(MessageScrollerContext)
  const inner = (
    <div
      data-slot="message-scroller"
      className={cn(
        "group/message-scroller relative flex size-full min-h-0 flex-col overflow-hidden",
        className
      )}
      {...props}
    >
      {children}
    </div>
  )

  if (existingCtx) return inner
  return <MessageScrollerProvider>{inner}</MessageScrollerProvider>
}

function MessageScrollerViewport({
  className,
  ref,
  ...props
}: React.ComponentProps<"div">) {
  const { viewportRef } = useMessageScroller()
  return (
    <div
      ref={(node) => {
        viewportRef.current = node
        if (typeof ref === "function") ref(node)
        else if (ref) ref.current = node
      }}
      data-slot="message-scroller-viewport"
      className={cn(
        "size-full min-h-0 min-w-0 overflow-y-auto overscroll-contain",
        className
      )}
      {...props}
    />
  )
}

function MessageScrollerContent({
  className,
  ref,
  ...props
}: React.ComponentProps<"div">) {
  const { contentRef } = useMessageScroller()
  return (
    <div
      ref={(node) => {
        contentRef.current = node
        if (typeof ref === "function") ref(node)
        else if (ref) ref.current = node
      }}
      data-slot="message-scroller-content"
      className={cn("flex h-max min-h-full flex-col gap-6", className)}
      {...props}
    />
  )
}

function MessageScrollerItem({
  className,
  scrollAnchor = false,
  ...props
}: React.ComponentProps<"div"> & { scrollAnchor?: boolean }) {
  return (
    <div
      data-slot="message-scroller-item"
      data-scroll-anchor={scrollAnchor || undefined}
      className={cn("min-w-0 shrink-0", className)}
      {...props}
    />
  )
}

function MessageScrollerButton({
  direction = "end",
  className,
  children,
  variant = "secondary",
  size = "icon-sm",
  onClick,
  ...props
}: React.ComponentProps<typeof Button> & {
  direction?: "start" | "end"
}) {
  const { isAtBottom, isAtTop, isOverflowing, scrollToBottom, scrollToTop } =
    useMessageScroller()
  const active =
    isOverflowing && (direction === "end" ? !isAtBottom : !isAtTop)

  return (
    <Button
      type="button"
      variant={variant}
      size={size}
      data-slot="message-scroller-button"
      data-direction={direction}
      data-active={active}
      onClick={(e) => {
        onClick?.(e)
        if (!e.defaultPrevented) {
          if (direction === "end") scrollToBottom("smooth")
          else scrollToTop("smooth")
        }
      }}
      className={cn(
        "absolute left-1/2 z-10 -translate-x-1/2 rounded-full border border-border bg-background text-foreground shadow-sm transition-all duration-200 hover:bg-muted hover:text-foreground data-[active=false]:pointer-events-none data-[active=false]:scale-95 data-[active=false]:opacity-0 data-[active=true]:translate-y-0 data-[active=true]:scale-100 data-[active=true]:opacity-100 data-[direction=end]:bottom-4 data-[direction=end]:data-[active=false]:translate-y-2 data-[direction=start]:top-4 data-[direction=start]:data-[active=false]:-translate-y-2 data-[direction=start]:[&_svg]:rotate-180",
        className
      )}
      {...props}
    >
      {children ?? (
        <>
          <ArrowDownIcon />
          <span className="sr-only">
            {direction === "end" ? "滚动至最新消息" : "滚动至顶部"}
          </span>
        </>
      )}
    </Button>
  )
}

export {
  MessageScrollerProvider,
  MessageScroller,
  MessageScrollerViewport,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerButton,
  useMessageScroller,
}
