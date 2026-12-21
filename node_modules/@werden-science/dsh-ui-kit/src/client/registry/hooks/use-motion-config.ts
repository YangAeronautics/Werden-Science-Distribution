"use client"

import { useCallback, useEffect, useState, type Ref } from "react"

export type MotionQuality = "high" | "medium" | "low"

interface NavigatorHints extends Navigator {
  deviceMemory?: number
  connection?: {
    saveData?: boolean
    addEventListener?: (type: string, listener: () => void) => void
    removeEventListener?: (type: string, listener: () => void) => void
  }
}

export function useMotionConfig<T extends HTMLElement = HTMLDivElement>(
  forwardedRef?: Ref<T>
) {
  const [node, setNode] = useState<T | null>(null)
  const [reducedMotion, setReducedMotion] = useState(false)
  const [isIntersecting, setIntersecting] = useState(true)
  const [isDocumentVisible, setDocumentVisible] = useState(true)
  const [quality, setQuality] = useState<MotionQuality>("high")
  const [saveData, setSaveData] = useState(false)

  const ref = useCallback(
    (instance: T | null) => {
      setNode(instance)
      if (!forwardedRef) return
      if (typeof forwardedRef === "function") {
        forwardedRef(instance)
      } else {
        ;(forwardedRef as { current: T | null }).current = instance
      }
    },
    [forwardedRef]
  )

  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)")
    const coarse = window.matchMedia("(pointer: coarse)")
    const nav = navigator as NavigatorHints

    function syncEnvironment() {
      const cores = nav.hardwareConcurrency || 4
      const memory = nav.deviceMemory ?? 8
      setReducedMotion(reduced.matches)
      setSaveData(Boolean(nav.connection?.saveData))
      setQuality(
        cores <= 2 || memory <= 2
          ? "low"
          : coarse.matches || cores <= 4 || memory <= 4
            ? "medium"
            : "high"
      )
    }

    syncEnvironment()
    reduced.addEventListener("change", syncEnvironment)
    coarse.addEventListener("change", syncEnvironment)
    nav.connection?.addEventListener?.("change", syncEnvironment)
    return () => {
      reduced.removeEventListener("change", syncEnvironment)
      coarse.removeEventListener("change", syncEnvironment)
      nav.connection?.removeEventListener?.("change", syncEnvironment)
    }
  }, [])

  useEffect(() => {
    if (!node) return
    if (!("IntersectionObserver" in window)) {
      setIntersecting(true)
      return
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry) setIntersecting(entry.isIntersecting)
      },
      { rootMargin: "160px 0px", threshold: 0.01 }
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [node])

  useEffect(() => {
    const syncVisibility = () =>
      setDocumentVisible(document.visibilityState === "visible")
    syncVisibility()
    document.addEventListener("visibilitychange", syncVisibility)
    return () => document.removeEventListener("visibilitychange", syncVisibility)
  }, [])

  const shouldAnimate = !reducedMotion && isIntersecting && isDocumentVisible
  const fps = quality === "high" ? 60 : quality === "medium" ? 30 : 15
  const dprCap = quality === "high" ? 2 : quality === "medium" ? 1.5 : 1

  return {
    ref,
    reducedMotion,
    isIntersecting,
    isDocumentVisible,
    shouldAnimate,
    quality,
    saveData,
    fps,
    dprCap,
    allowWebGL: shouldAnimate && quality !== "low" && !saveData,
  }
}
