"use client"

import * as React from "react"
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist"

import { cn } from "../../../lib/utils.ts"

/**
 * pdfjs-dist 在加载时会读 DOMMatrix，服务端渲染不能顶层 import。
 * 预览挂载后再加载，并把 worker 指到静态资源。
 */
export async function loadPdfjs() {
  const pdfjs = await import("pdfjs-dist")
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env
  const base = (env?.NEXT_PUBLIC_BASE_PATH ?? "").replace(/\/$/, "")
  pdfjs.GlobalWorkerOptions.workerSrc = `${base}/pdf.worker.min.mjs`
  return pdfjs
}

export function PdfPages({
  data,
  scale,
  className,
}: {
  data: Uint8Array
  scale: number | "fit"
  className?: string
}) {
  const frameRef = React.useRef<HTMLDivElement>(null)
  const [pages, setPages] = React.useState<number>(0)
  const [error, setError] = React.useState<string | undefined>(undefined)
  const documentRef = React.useRef<PDFDocumentProxy | null>(null)
  const bytes = React.useMemo(() => data.slice(), [data])

  React.useEffect(() => {
    const frame = frameRef.current
    if (frame === null) return
    const controller = new AbortController()
    let cancelled = false
    const tasks: RenderTask[] = []
    void (async () => {
      try {
        const pdfjs = await loadPdfjs()
        if (cancelled) return
        const loaded = await pdfjs.getDocument({ data: bytes.slice() }).promise
        if (cancelled) {
          await loaded.destroy()
          return
        }
        documentRef.current = loaded
        setPages(loaded.numPages)
        frame.replaceChildren()
        const width = frame.clientWidth
        for (let index = 1; index <= loaded.numPages; index += 1) {
          if (controller.signal.aborted) return
          const page = await loaded.getPage(index)
          const base = page.getViewport({ scale: 1 })
          const fitted = Math.min(4, Math.max(0.25, (width - 24) / base.width))
          const nextScale = scale === "fit" ? fitted : scale
          const viewport = page.getViewport({ scale: nextScale })
          const ratio = window.devicePixelRatio || 1
          const canvas = document.createElement("canvas")
          canvas.width = Math.floor(viewport.width * ratio)
          canvas.height = Math.floor(viewport.height * ratio)
          canvas.style.width = `${viewport.width}px`
          canvas.style.height = `${viewport.height}px`
          const context = canvas.getContext("2d")
          if (context === null) continue
          const wrap = document.createElement("div")
          wrap.dataset.slot = "research-pdf-page"
          wrap.className = "relative mx-auto shadow-xs"
          wrap.style.width = `${viewport.width}px`
          wrap.style.height = `${viewport.height}px`
          const textLayer = document.createElement("div")
          textLayer.dataset.slot = "research-pdf-text"
          wrap.append(canvas, textLayer)
          frame.append(wrap)
          const task = page.render({ canvasContext: context, viewport, transform: [ratio, 0, 0, ratio, 0, 0] })
          tasks.push(task)
          await task.promise
          const content = await page.getTextContent()
          const layer = new pdfjs.TextLayer({ textContentSource: content, container: textLayer, viewport })
          await layer.render()
        }
      } catch (caught) {
        if (!cancelled) setError(caught instanceof Error ? caught.message : "PDF 无法打开")
      }
    })()
    return () => {
      cancelled = true
      controller.abort()
      for (const task of tasks) task.cancel()
      const current = documentRef.current
      documentRef.current = null
      void current?.destroy()
    }
  }, [bytes, scale])

  if (error !== undefined) {
    return <p className="p-4 text-sm text-muted-foreground">{error}</p>
  }
  return (
    <div
      ref={frameRef}
      data-slot="research-pdf-pages"
      data-pages={pages}
      className={cn("flex min-h-full flex-col gap-3 bg-muted/40 p-3", className)}
    />
  )
}
