"use client"

import { useEffect, useState } from "react"

export type RgbTuple = [number, number, number]

/**
 * 将任意 CSS 颜色变量（含 OKLCH）在浏览器端实时光栅化解析为 WebGL 可用的 [0..1, 0..1, 0..1] RGB 浮点元组，
 * 并自动监听 html 上的 class (.dark) 与 data-theme 多皮肤切换热更新。
 */
export function useTokenRgb(token: string): RgbTuple | null {
  const [rgb, setRgb] = useState<RgbTuple | null>(null)

  useEffect(() => {
    const root = document.documentElement
    const canvas = document.createElement("canvas")
    canvas.width = 1
    canvas.height = 1
    const context = canvas.getContext("2d", { willReadFrequently: true })
    if (!context) return
    let frame = 0

    function readColor() {
      frame = 0
      const name = token.startsWith("--") ? token : `--${token}`
      const value = getComputedStyle(root).getPropertyValue(name).trim()
      if (!value || !CSS.supports("color", value)) return
      context!.clearRect(0, 0, 1, 1)
      context!.fillStyle = value
      context!.fillRect(0, 0, 1, 1)
      const [r = 0, g = 0, b = 0, a = 0] = context!.getImageData(0, 0, 1, 1).data
      if (a === 0) return
      setRgb([r / 255, g / 255, b / 255])
    }

    function scheduleRead() {
      if (!frame) frame = window.requestAnimationFrame(readColor)
    }

    readColor()
    const observer = new MutationObserver(scheduleRead)
    observer.observe(root, {
      attributes: true,
      attributeFilter: ["class", "style", "data-theme"],
    })
    window.addEventListener("my-ui:theme-change", scheduleRead)

    return () => {
      if (frame) window.cancelAnimationFrame(frame)
      observer.disconnect()
      window.removeEventListener("my-ui:theme-change", scheduleRead)
    }
  }, [token])

  return rgb
}
