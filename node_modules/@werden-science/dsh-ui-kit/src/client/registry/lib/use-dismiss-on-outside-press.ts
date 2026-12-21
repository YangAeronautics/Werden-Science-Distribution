"use client"

import { useEffect, type RefObject } from "react"

/**
 * A non-modal React Aria popover does not close on an outside press.
 * This closes it when the pointer lands outside every given element.
 */
export function useDismissOnOutsidePress(
  isOpen: boolean,
  onDismiss: () => void,
  refs: RefObject<HTMLElement | null>[]
) {
  useEffect(() => {
    if (!isOpen) return

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target
      if (!(target instanceof Node)) return
      if (refs.some((ref) => ref.current?.contains(target))) return
      onDismiss()
    }

    document.addEventListener("pointerdown", handlePointerDown, true)
    return () => document.removeEventListener("pointerdown", handlePointerDown, true)
  }, [isOpen, onDismiss, refs])
}
