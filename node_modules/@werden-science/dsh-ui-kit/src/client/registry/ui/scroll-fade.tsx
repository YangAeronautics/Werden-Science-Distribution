"use client"

import * as React from "react"

import { cn } from "../lib/utils.ts"

/**
 * Progressive top fade for a scrolling menu. Opacity is written on the node
 * so a scroll never re-renders the list.
 */
export function useScrollFade() {
  const nodeRef = React.useRef<HTMLDivElement>(null)

  const onScroll = React.useCallback((event: React.UIEvent<HTMLElement>) => {
    const progress = Math.max(0, Math.min(1, event.currentTarget.scrollTop / 24))
    if (nodeRef.current) nodeRef.current.style.opacity = String(progress)
  }, [])

  const reset = React.useCallback(() => {
    if (nodeRef.current) nodeRef.current.style.opacity = "0"
  }, [])

  return { nodeRef, onScroll, reset }
}

export function ScrollFade({
  nodeRef,
  className,
}: {
  nodeRef: React.RefObject<HTMLDivElement | null>
  className?: string
}) {
  return (
    <div
      ref={nodeRef}
      aria-hidden
      data-slot="scroll-fade"
      className={cn(
        "pointer-events-none absolute inset-x-0 top-0 z-10 h-6 bg-linear-to-b from-popover to-transparent opacity-0",
        className
      )}
    />
  )
}
