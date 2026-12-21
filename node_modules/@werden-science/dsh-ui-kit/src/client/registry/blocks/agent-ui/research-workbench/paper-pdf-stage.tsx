"use client"

import * as React from "react"
import { ArrowLeftIcon, ChevronLeftIcon, ChevronRightIcon, DownloadIcon, FileWarningIcon } from "lucide-react"
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist"

import { Button } from "../../../ui/button.tsx"

import { loadPdfjs } from "./document-pdf.tsx"
import type { ResearchPaper, ResearchPaperPdfPayload, ResearchPaperPdfReason } from "./research-types.ts"

const OVERSCAN = 1

type Phase = "loading" | "ready" | ResearchPaperPdfReason

function fittedScale(pageWidth: number, frameWidth: number) {
  if (frameWidth <= 0 || pageWidth <= 0) return 1
  return Math.min(4, Math.max(0.25, (frameWidth - 24) / pageWidth))
}

function pageScale(scale: number | "fit", pageWidth: number, frameWidth: number) {
  return scale === "fit" ? fittedScale(pageWidth, frameWidth) : scale
}

export function PaperPdfStage({
  paper,
  onBack,
  initialPage = 1,
  backLabel = "返回论文列表",
  onLoad,
}: {
  paper: ResearchPaper
  onBack: () => void
  initialPage?: number
  backLabel?: string
  onLoad?: (paperId: string, signal: AbortSignal) => Promise<ResearchPaperPdfPayload>
}) {
  const [phase, setPhase] = React.useState<Phase>("loading")
  const [message, setMessage] = React.useState("")
  const [payload, setPayload] = React.useState<Extract<ResearchPaperPdfPayload, { ok: true }> | undefined>(undefined)

  React.useEffect(() => {
    const controller = new AbortController()
    let active = true
    setPhase("loading")
    setMessage("")
    setPayload(undefined)
    if (paper.stage === "needs-fulltext") {
      setPhase("missing")
      setMessage("题录已经登记。导入获授权的 PDF 后再看原页。")
      return () => {
        active = false
      }
    }
    if (onLoad === undefined) {
      setPhase("unavailable")
      setMessage("原文 PDF 尚未接通。")
      return () => {
        active = false
      }
    }
    void onLoad(paper.id, controller.signal).then(
      (result) => {
        if (!active) return
        if (result.ok) {
          setPayload(result)
          setPhase("ready")
          return
        }
        setPhase(result.reason)
        setMessage(result.message)
      },
      (error: unknown) => {
        if (!active || controller.signal.aborted) return
        setPhase("unavailable")
        setMessage(error instanceof Error ? error.message : "无法打开 PDF")
      },
    )
    return () => {
      active = false
      controller.abort()
    }
  }, [onLoad, paper.id, paper.stage])

  return (
    <section
      data-slot="paper-pdf-stage"
      data-paper-id={paper.id}
      data-state={phase}
      className="flex min-h-0 flex-1 flex-col gap-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <Button type="button" variant="outline" size="xs" data-slot="paper-pdf-back" onClick={onBack}>
            <ArrowLeftIcon aria-hidden />
            {backLabel}
          </Button>
          <div className="min-w-0">
            <h3 className="truncate text-sm font-semibold text-foreground">{paper.title}</h3>
            <p className="truncate text-xs text-muted-foreground">
              {[paper.authors, paper.venue, paper.year].filter(Boolean).join(" · ")}
            </p>
          </div>
        </div>
        {phase === "ready" && payload?.downloadUrl && /^\/(?![\/\\])[^\\]*$/.test(payload.downloadUrl) ? (
          <Button asChild variant="outline" size="xs">
            <a href={payload.downloadUrl} download><DownloadIcon aria-hidden />下载 PDF</a>
          </Button>
        ) : <p className="text-xs text-muted-foreground">原文版面 · 只读</p>}
      </div>
      {phase === "ready" && payload !== undefined ? (
        <PdfViewport data={payload.data} initialPage={initialPage} />
      ) : phase === "ready" ? null : (
        <StageNotice phase={phase} message={message} />
      )}
    </section>
  )
}

function StageNotice({ phase, message }: { phase: Exclude<Phase, "ready">; message: string }) {
  if (phase === "loading") {
    return (
      <p role="status" className="rounded-xl border border-border bg-card px-4 py-6 text-xs text-muted-foreground">
        正在打开原文 PDF…
      </p>
    )
  }
  const title = noticeTitle(phase)
  return (
    <div
      role="status"
      data-slot="paper-pdf-notice"
      className="flex flex-col gap-2 rounded-xl border border-warning/40 bg-warning/10 p-5 text-sm text-foreground"
    >
      <div className="flex items-center gap-2 font-semibold">
        <FileWarningIcon className="size-4" aria-hidden />
        <span>{title}</span>
      </div>
      <p className="text-xs/relaxed text-muted-foreground">{message}</p>
    </div>
  )
}

function noticeTitle(phase: Exclude<Phase, "loading" | "ready">) {
  switch (phase) {
    case "missing":
      return "这篇论文还没有全文 PDF"
    case "too-large":
      return "这份 PDF 超过预览体积上限"
    case "unavailable":
      return "原文 PDF 打不开"
    default: {
      const unreachable: never = phase
      return unreachable
    }
  }
}

function PdfViewport({ data, initialPage }: { data: Uint8Array; initialPage: number }) {
  const scrollerRef = React.useRef<HTMLDivElement>(null)
  const [document, setDocument] = React.useState<PDFDocumentProxy | undefined>(undefined)
  const [error, setError] = React.useState<string | undefined>(undefined)
  const [scale, setScale] = React.useState<number | "fit">("fit")
  const [frameWidth, setFrameWidth] = React.useState(0)
  const [heights, setHeights] = React.useState<number[]>([])
  const [pageWidths, setPageWidths] = React.useState<number[]>([])
  const [page, setPage] = React.useState(1)
  const [range, setRange] = React.useState({ start: 1, end: 2 })
  const bytes = React.useMemo(() => data.slice(), [data])

  React.useEffect(() => {
    const node = scrollerRef.current
    if (node === null) return
    const measure = () => setFrameWidth(node.clientWidth)
    measure()
    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  React.useEffect(() => {
    let cancelled = false
    let loaded: PDFDocumentProxy | undefined
    setError(undefined)
    setDocument(undefined)
    void (async () => {
      try {
        const pdfjs = await loadPdfjs()
        if (cancelled) return
        loaded = await pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false }).promise
        if (cancelled) {
          await loaded.destroy()
          return
        }
        setDocument(loaded)
      } catch (caught) {
        if (!cancelled) setError(caught instanceof Error ? caught.message : "PDF 无法打开")
      }
    })()
    return () => {
      cancelled = true
      const current = loaded
      loaded = undefined
      void current?.destroy()
    }
  }, [bytes])

  React.useEffect(() => {
    const pdf = document
    if (pdf === undefined || frameWidth <= 0) return
    let cancelled = false
    void (async () => {
      const next: number[] = []
      const widths: number[] = []
      for (let index = 1; index <= pdf.numPages; index += 1) {
        const pdfPage = await pdf.getPage(index)
        if (cancelled) return
        const base = pdfPage.getViewport({ scale: 1 })
        widths.push(base.width)
        next.push(Math.ceil(base.height * pageScale(scale, base.width, frameWidth)))
      }
      if (!cancelled) {
        setPageWidths(widths)
        setHeights(next)
      }
    })().catch((error: unknown) => { if (!cancelled) setError(error instanceof Error ? error.message : "无法读取 PDF 页面") })
    return () => {
      cancelled = true
    }
  }, [document, frameWidth, scale])

  const publishScroll = React.useCallback(() => {
    const scroller = scrollerRef.current
    if (scroller === null || heights.length === 0) return
    const metrics = readListMetrics(scroller)
    const nextPage = pageAt(scroller.scrollTop, heights, metrics)
    const visible = visibleRange(scroller.scrollTop, scroller.clientHeight, heights, metrics)
    setPage(nextPage)
    setRange(visible)
  }, [heights])

  const openedPage = React.useRef<number | null>(null)
  React.useLayoutEffect(() => {
    const scroller = scrollerRef.current
    if (!scroller || !heights.length || openedPage.current === initialPage) return
    openedPage.current = initialPage
    if (Number.isInteger(initialPage) && initialPage > 1 && initialPage <= heights.length) {
      scroller.scrollTop = offsetOf(initialPage, heights, readListMetrics(scroller))
    }
  }, [initialPage, heights])

  React.useEffect(() => {
    publishScroll()
  }, [publishScroll])

  const jump = (target: number) => {
    const scroller = scrollerRef.current
    if (scroller === null || heights.length === 0) return
    const pageNumber = Math.min(heights.length, Math.max(1, target))
    const metrics = readListMetrics(scroller)
    scroller.scrollTo({ top: offsetOf(pageNumber, heights, metrics) })
    setPage(pageNumber)
  }

  const stepZoom = (direction: -1 | 1) => {
    const current = pageScale(scale, pageWidths[page - 1] ?? 0, frameWidth)
    setScale(Math.min(4, Math.max(0.25, Math.round((current + direction * 0.25) * 100) / 100)))
  }

  if (error !== undefined) {
    return <StageNotice phase="unavailable" message={error} />
  }

  const percent = pageWidths.length ? `${Math.round(pageScale(scale, pageWidths[page - 1] ?? 0, frameWidth) * 100)}%` : "—"
  const pageCount = document?.numPages ?? 0

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-border bg-muted/40">
      <div
        ref={scrollerRef}
        data-slot="paper-pdf-viewport"
        className="min-h-0 flex-1 overflow-auto"
        onScroll={publishScroll}
      >
        <div className="flex flex-col gap-3 p-3">
          {!heights.length && <p role="status" className="p-6 text-center text-sm text-muted-foreground">正在读取 PDF 页面…</p>}
          {heights.map((height, index) => {
            const pageNumber = index + 1
            const shown = document !== undefined && pageNumber >= range.start && pageNumber <= range.end
            return (
              <div
                key={pageNumber}
                data-slot="paper-pdf-page"
                data-page={pageNumber}
                style={{ height }}
                className="mx-auto w-fit"
              >
                {shown ? (
                  <PdfPageCanvas document={document} pageNumber={pageNumber} frameWidth={frameWidth} scale={scale} />
                ) : null}
              </div>
            )
          })}
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-card px-3 py-2">
        <div className="flex items-center gap-1">
          <Button type="button" variant="outline" size="icon-xs" aria-label="上一页" disabled={page <= 1} onClick={() => jump(page - 1)}>
            <ChevronLeftIcon aria-hidden />
          </Button>
          <span className="min-w-16 text-center text-xs text-muted-foreground tabular-nums" data-slot="paper-pdf-page-label">
            {pageCount === 0 ? "—" : `${page} / ${pageCount}`}
          </span>
          <Button type="button" variant="outline" size="icon-xs" aria-label="下一页" disabled={pageCount === 0 || page >= pageCount} onClick={() => jump(page + 1)}>
            <ChevronRightIcon aria-hidden />
          </Button>
        </div>
        <div className="flex items-center gap-1">
          <Button type="button" variant={scale === "fit" ? "secondary" : "outline"} size="xs" onClick={() => setScale("fit")}>
            适应宽度
          </Button>
          <Button type="button" variant="outline" size="icon-xs" aria-label="缩小" onClick={() => stepZoom(-1)}>
            −
          </Button>
          <span className="w-14 text-center text-xs text-muted-foreground tabular-nums">{percent}</span>
          <Button type="button" variant="outline" size="icon-xs" aria-label="放大" onClick={() => stepZoom(1)}>
            +
          </Button>
        </div>
      </div>
    </div>
  )
}

function PdfPageCanvas({
  document,
  pageNumber,
  frameWidth,
  scale,
}: {
  document: PDFDocumentProxy
  pageNumber: number
  frameWidth: number
  scale: number | "fit"
}) {
  const canvasRef = React.useRef<HTMLCanvasElement>(null)
  const textRef = React.useRef<HTMLDivElement>(null)
  const [phase, setPhase] = React.useState<"loading" | "ready" | "failed" | "text-failed">("loading")
  const [attempt, setAttempt] = React.useState(0)

  React.useEffect(() => {
    const canvas = canvasRef.current
    const textHost = textRef.current
    if (canvas === null || textHost === null || frameWidth <= 0) return
    setPhase("loading")
    textHost.replaceChildren()
    let painted = false
    let cancelled = false
    let task: RenderTask | undefined
    void (async () => {
      const pdfjs = await loadPdfjs()
      if (cancelled) return
      const pdfPage = await document.getPage(pageNumber)
      if (cancelled) return
      const base = pdfPage.getViewport({ scale: 1 })
      const viewport = pdfPage.getViewport({ scale: pageScale(scale, base.width, frameWidth) })
      const ratio = window.devicePixelRatio || 1
      canvas.width = Math.floor(viewport.width * ratio)
      canvas.height = Math.floor(viewport.height * ratio)
      canvas.style.width = `${viewport.width}px`
      canvas.style.height = `${viewport.height}px`
      const context = canvas.getContext("2d")
      if (context === null) throw new Error("无法创建 PDF 画布")
      task = pdfPage.render({ canvasContext: context, viewport, transform: [ratio, 0, 0, ratio, 0, 0] })
      await task.promise
      if (cancelled) return
      painted = true
      setPhase("ready")
      const content = await pdfPage.getTextContent()
      if (cancelled) return
      const layer = new pdfjs.TextLayer({ textContentSource: content, container: textHost, viewport })
      await layer.render()
    })().catch(() => {
      if (!cancelled) setPhase(painted ? "text-failed" : "failed")
    })
    return () => {
      cancelled = true
      task?.cancel()
    }
  }, [document, frameWidth, pageNumber, scale, attempt])

  return (
    <div className="relative h-full bg-card shadow-xs" data-render-state={phase}>
      <canvas ref={canvasRef} className="block" />
      <div
        ref={textRef}
        data-slot="paper-pdf-text"
        className="absolute inset-0 overflow-hidden leading-none select-text [&_span]:absolute [&_span]:cursor-text [&_span]:whitespace-pre [&_span]:text-transparent"
      />
      {phase !== "ready" && (
        <div className="absolute inset-x-0 top-4 flex justify-center">
          {phase === "loading" ? (
            <span role="status" className="rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground">正在绘制第 {pageNumber} 页…</span>
          ) : (
            <div role="alert" className="flex items-center gap-2 rounded-lg border bg-card px-3 py-2 text-sm">
              {phase === "failed" ? "第 " + pageNumber + " 页加载失败" : "本页文字暂时无法选取"}
              <Button type="button" size="xs" variant="outline" onClick={() => setAttempt(value => value + 1)}>重试</Button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function readListMetrics(scroller: HTMLElement) {
  const list = scroller.firstElementChild
  if (!(list instanceof HTMLElement)) return { gap: 12, pad: 0 }
  const style = window.getComputedStyle(list)
  const gap = Number.parseFloat(style.rowGap)
  const pad = Number.parseFloat(style.paddingTop)
  return {
    gap: Number.isFinite(gap) ? gap : 12,
    pad: Number.isFinite(pad) ? pad : 0,
  }
}

function offsetOf(pageNumber: number, heights: readonly number[], metrics: { gap: number; pad: number }) {
  let top = metrics.pad
  for (let index = 0; index < pageNumber - 1; index += 1) top += (heights[index] ?? 0) + metrics.gap
  return top
}

function pageAt(scrollTop: number, heights: readonly number[], metrics: { gap: number; pad: number }) {
  let cursor = metrics.pad
  for (let index = 0; index < heights.length; index += 1) {
    const bottom = cursor + (heights[index] ?? 0)
    if (scrollTop < bottom) return index + 1
    cursor = bottom + metrics.gap
  }
  return heights.length
}

function visibleRange(
  scrollTop: number,
  clientHeight: number,
  heights: readonly number[],
  metrics: { gap: number; pad: number },
) {
  const viewTop = Math.max(0, scrollTop - 480)
  const viewBottom = scrollTop + Math.max(clientHeight, 1) + 480
  let cursor = metrics.pad
  let start = 1
  let end = 1
  let seen = false
  for (let index = 0; index < heights.length; index += 1) {
    const height = heights[index] ?? 0
    const top = cursor
    const bottom = cursor + height
    if (bottom >= viewTop && top <= viewBottom) {
      if (!seen) start = index + 1
      end = index + 1
      seen = true
    }
    cursor = bottom + metrics.gap
  }
  return {
    start: Math.max(1, start - OVERSCAN),
    end: Math.min(heights.length, end + OVERSCAN),
  }
}
