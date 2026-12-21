"use client"

import * as React from "react"
import katex from "katex"

import { cn } from "../lib/utils.ts"

/**
 * 只读 KaTeX 公式。失败时保留 `$…$` / `$$…$$` 原文，不用 HTML 注入正文。
 * 样式依赖应用入口引入的 `katex/dist/katex.min.css`，颜色跟随当前前景色。
 */
function MathTex({
  tex,
  display = false,
  className,
}: {
  tex: string
  display?: boolean
  className?: string
}) {
  const hostRef = React.useRef<HTMLSpanElement>(null)

  React.useEffect(() => {
    const host = hostRef.current
    if (host === null) return
    try {
      katex.render(tex, host, {
        displayMode: display,
        throwOnError: true,
        strict: "ignore",
        output: "html",
        trust: false,
      })
      delete host.dataset.mathError
    } catch {
      host.textContent = display ? `$$${tex}$$` : `$${tex}$`
      host.dataset.mathError = "1"
    }
  }, [display, tex])

  return (
    <span
      ref={hostRef}
      data-slot="math-tex"
      data-math-display={display ? "1" : "0"}
      aria-label={display ? `块级公式 ${tex}` : `行内公式 ${tex}`}
      className={cn(
        "text-foreground",
        display ? "my-2 block overflow-x-auto text-center" : "inline",
        className
      )}
    />
  )
}

export { MathTex }
