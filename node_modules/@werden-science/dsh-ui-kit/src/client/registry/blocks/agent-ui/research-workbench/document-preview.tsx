"use client"

import * as React from "react"
import { CopyIcon, RefreshCwIcon, TriangleAlertIcon, WrapTextIcon } from "lucide-react"

import { cn } from "../../../lib/utils.ts"
import { Button } from "../../../ui/button.tsx"
import { MarkdownView } from "../../../ui/markdown-view.tsx"

import { PdfPages } from "./document-pdf.tsx"
import { SheetPreview } from "./document-sheet.tsx"
import {
  fileExtension,
  filePath,
  keywordLanguage,
  mediaTypeFor,
  readFrontmatter,
  relativeAssetPaths,
  rendererLabel,
  rendererSupportsWrap,
  renderersFor,
  sanitizeHtml,
  siblingAddress,
  tokenizeLine,
  type DocumentBytes,
  type DocumentFileStat,
  type DocumentFileTransfer,
  type DocumentPreviewReader,
  type DocumentRendererId,
} from "./document-source.ts"

const LINE_FLASH_MS = 2000

const paneTool =
  "inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"

/** 路径尾部保留，目录弱化，左侧被裁切时渐隐。 */
export function DetailPathLabel({ path }: { path: string }) {
  const parts = path.split("/").filter((part) => part.length > 0)
  const name = parts.pop() ?? path
  const directory = parts.length > 0 ? `${parts.join("/")}/` : ""
  return (
    <p
      data-slot="detail-path"
      title={path}
      className="min-w-0 flex-1 overflow-hidden text-right text-xs whitespace-nowrap [mask-image:linear-gradient(90deg,transparent,black_18px)]"
    >
      {directory.length > 0 ? <span className="text-muted-foreground">{directory}</span> : null}
      <span className="text-foreground">{name}</span>
    </p>
  )
}

export function DocumentPreview({
  address,
  line,
  nav = 0,
  reader,
  codeToolsEnabled = false,
  onOpenDirectory,
  onOpenExternal,
  onTransferFile,
}: {
  address: string
  line?: number
  nav?: number
  reader: DocumentPreviewReader
  codeToolsEnabled?: boolean
  onOpenDirectory?: (path: string) => void
  onOpenExternal?: (address: string) => void
  onTransferFile?: (file: DocumentFileTransfer) => void
}) {
  const path = filePath(address) ?? address
  const name = path.split("/").pop() ?? path
  const [stat, setStat] = React.useState<DocumentFileStat | undefined>(undefined)
  const [firstLine, setFirstLine] = React.useState(1)
  const more = React.useRef<AbortController | null>(null)
  const [text, setText] = React.useState("")
  const [textAddress, setTextAddress] = React.useState<string>()
  const [eof, setEof] = React.useState(false)
  const [bytes, setBytes] = React.useState<DocumentBytes | undefined>(undefined)
  const [failure, setFailure] = React.useState<string | undefined>(undefined)
  const [loading, setLoading] = React.useState(true)
  const [reloadKey, setReloadKey] = React.useState(0)
  const navigation = JSON.stringify([address, line, nav])
  const [choice, setChoice] = React.useState<{ key: string; id: DocumentRendererId }>()
  const [wrap, setWrap] = React.useState(true)
  const [fontsOpen, setFontsOpen] = React.useState(false)
  const versionRef = React.useRef<string | undefined>(undefined)
  const directoryRef = React.useRef(onOpenDirectory)
  directoryRef.current = onOpenDirectory
  const options = renderersFor(name)
  const targetLine = line !== undefined && Number.isSafeInteger(line) && line > 0 ? line : undefined
  const renderer = choice?.key === navigation ? choice.id : targetLine && options.includes("code") ? "code" : undefined
  const active = renderer !== undefined && options.includes(renderer) ? renderer : options[0]
  const extension = fileExtension(name)
  const textSheet = active === "sheet" && (extension === "csv" || extension === "tsv")
  const byteSheet = active === "sheet" && !textSheet

  React.useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setFailure(undefined)
    void reader.stat(address, controller.signal).then((next) => {
      if (controller.signal.aborted) return
      setStat(next)
      versionRef.current = next.version
      if (next.kind === "directory") directoryRef.current?.(next.path)
      if (next.kind !== "file") setLoading(false)
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) {
        setFailure(error instanceof Error ? error.message : "无法读取文件")
        setLoading(false)
      }
    })
    return () => controller.abort()
  }, [address, reader, reloadKey])

  React.useEffect(() => {
    if (stat?.kind !== "file" || active === undefined) return
    const controller = new AbortController()
    setLoading(true)
    setFailure(undefined)
    const wantsText = active === "text" || active === "code" || active === "markdown" || textSheet
    const wantsBytes = active === "image" || active === "pdf" || active === "html" || active === "office" || byteSheet
    if (wantsText) {
      void reader.readText(address, (active === "code" || active === "text") && targetLine ? targetLine : 1, controller.signal).then((page) => {
        if (controller.signal.aborted) return
        setFirstLine(page.offset)
        setText(page.text)
        setTextAddress(address)
        setEof(page.eof)
        versionRef.current = page.version
        setLoading(false)
      }).catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setFailure(error instanceof Error ? error.message : "无法读取文本")
          setLoading(false)
        }
      })
    }
    if (wantsBytes) {
      void reader.readBytes(address, controller.signal).then((payload) => {
        if (controller.signal.aborted) return
        setBytes(payload)
        versionRef.current = payload.version
        setLoading(false)
      }).catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setFailure(error instanceof Error ? error.message : "无法读取文件")
          setLoading(false)
        }
      })
    }
    return () => { controller.abort(); more.current?.abort(); more.current = null }
  }, [active, address, byteSheet, reader, reloadKey, stat, textSheet, targetLine, nav])

  React.useEffect(() => {
    if (reader.watch === undefined) return
    return reader.watch(address, (version) => {
      if (version !== versionRef.current) setReloadKey((value) => value + 1)
    })
  }, [address, reader])

  const loadMore = () => {
    if (eof || loading || textAddress !== address || more.current) return
    const offset = firstLine + text.replace(/\n$/, "").split("\n").length
    const controller = new AbortController()
    more.current = controller
    void reader.readText(address, offset, controller.signal).then((page) => {
      if (controller.signal.aborted) return
      if (page.version !== versionRef.current) {
        setReloadKey((value) => value + 1)
        return
      }
      setText((current) => `${current}${current.endsWith("\n") || current.length === 0 ? "" : "\n"}${page.text}`)
      setEof(page.eof)
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setFailure(error instanceof Error ? error.message : String(error))
    }).finally(() => { if (more.current === controller) more.current = null })
  }

  if (stat?.kind === "missing") {
    return <Notice title="找不到这个文件" detail={path} />
  }
  if (stat?.kind === "binary" || (stat?.kind === "file" && options.length === 0)) {
    return (
      <Notice title="这个文件不能预览" detail={name}>
        {onOpenExternal ? (
          <Button type="button" variant="outline" size="sm" onClick={() => onOpenExternal(address)}>
            用系统应用打开
          </Button>
        ) : null}
      </Notice>
    )
  }
  if (failure !== undefined && text.length === 0 && bytes === undefined) {
    return (
      <Notice title="没有读出来" detail={failure}>
        <Button type="button" variant="outline" size="sm" onClick={() => setReloadKey((value) => value + 1)}>重试</Button>
      </Notice>
    )
  }

  return (
    <div data-slot="document-preview" className="flex min-h-0 flex-1 flex-col">
      <header data-slot="document-preview-header" className="flex h-9.5 shrink-0 items-center gap-1 border-b border-border/70 pr-1.5 pl-4">
        <DetailPathLabel path={path} />
        <div className="flex shrink-0 items-center">
          {bytes?.missingFonts !== undefined && bytes.missingFonts.length > 0 ? (
            <div className="relative">
              <button
                type="button"
                aria-label={`缺少 ${bytes.missingFonts.length} 种字体`}
                title={`缺少 ${bytes.missingFonts.length} 种字体`}
                onClick={() => setFontsOpen((open) => !open)}
                className={paneTool}
              >
                <TriangleAlertIcon className="size-3.5 text-warning" aria-hidden />
              </button>
              {fontsOpen ? (
                <ul className="absolute top-8 right-0 z-20 w-48 rounded-md border bg-popover p-2 text-xs text-popover-foreground shadow-md">
                  {bytes.missingFonts.map((font) => <li key={font}>{font}</li>)}
                </ul>
              ) : null}
            </div>
          ) : null}
          {active === "code" || active === "text" ? (
            <button
              type="button"
              aria-label="复制"
              title="复制"
              onClick={() => void navigator.clipboard?.writeText(text)}
              className={paneTool}
            >
              <CopyIcon className="size-3.5" aria-hidden />
            </button>
          ) : null}
          {active !== undefined && rendererSupportsWrap(active) ? (
            <button
              type="button"
              aria-pressed={wrap}
              aria-label={wrap ? "关闭换行" : "打开换行"}
              title={wrap ? "关闭换行" : "打开换行"}
              onClick={() => setWrap((value) => !value)}
              className={cn(paneTool, wrap && "bg-accent text-foreground")}
            >
              <WrapTextIcon className="size-3.5" aria-hidden />
            </button>
          ) : null}
          <button
            type="button"
            aria-label="重新载入"
            title="重新载入"
            onClick={() => setReloadKey((value) => value + 1)}
            className={paneTool}
          >
            <RefreshCwIcon className="size-3.5" aria-hidden />
          </button>
          {options.length > 1 && active !== undefined ? (
            <label className="sr-only" htmlFor={`${address}-renderer`}>渲染器</label>
          ) : null}
          {options.length > 1 && active !== undefined ? (
            <select
              id={`${address}-renderer`}
              value={active}
              aria-label="渲染器"
              onChange={(event) => setChoice({ key: navigation, id: event.target.value as DocumentRendererId })}
              className="h-7 max-w-40 bg-transparent px-1.5 text-xs text-muted-foreground outline-none hover:text-foreground"
            >
              {options.map((id) => (
                <option key={id} value={id}>{rendererLabel(id)}</option>
              ))}
            </select>
          ) : null}
        </div>
      </header>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {loading && text.length === 0 && bytes === undefined ? (
          <p className="p-4 text-sm text-muted-foreground">正在读取…</p>
        ) : null}
        {active === "markdown" && textAddress === address ? (
          <MarkdownBody key={address} address={address} reader={reader} source={text} wrap={wrap} nav={nav}
            {...(line !== undefined ? { line } : {})}
            {...(failure !== undefined ? { failure } : {})}
            {...(!loading && !eof ? { onLoadMore: loadMore } : {})}
          />
        ) : null}
        {active === "code" || active === "text" ? (
          <CodeBody
             firstLine={firstLine}
            source={text}
            wrap={wrap}
            {...(line !== undefined ? { line } : {})}
            nav={nav}
            numbered={active === "code" || active === "text"}
            colored={active === "code" && keywordLanguage(name) === "code"}
            eof={eof}
            onLoadMore={loadMore}
          />
        ) : null}
        {active === "image" && bytes !== undefined ? (
          <ImageBody
            name={name}
            bytes={bytes.data}
            mediaType={mediaTypeFor(name)}
            {...(onTransferFile
              ? {
                  onTransfer: () =>
                    onTransferFile({
                      address,
                      name,
                      bytes: bytes.data,
                      mediaType: mediaTypeFor(name),
                    }),
                }
              : {})}
          />
        ) : null}
        {active === "pdf" && bytes !== undefined ? (
          <ZoomBody>{(scale) => <PdfPages data={bytes.data} scale={scale} />}</ZoomBody>
        ) : null}
        {active === "office" && bytes !== undefined ? (
          <ZoomBody>{(scale) => <PdfPages data={bytes.data} scale={scale} />}</ZoomBody>
        ) : null}
        {active === "html" && bytes !== undefined ? (
          <HtmlBody
            address={address}
            bytes={bytes.data}
            reader={reader}
            interactive={codeToolsEnabled}
          />
        ) : null}
        {active === "sheet" ? (
          <SheetPreview
            title={name}
            {...(fileExtension(name) === "csv" || fileExtension(name) === "tsv"
              ? { text, delimiter: fileExtension(name) === "tsv" ? "\t" as const : "," as const }
              : { ...(bytes?.data !== undefined ? { bytes: bytes.data } : {}), legacy: fileExtension(name) === "xls" })}
            {...(onOpenExternal ? { onOpenExternal: () => onOpenExternal(address) } : {})}
          />
        ) : null}
      </div>
    </div>
  )
}

function Notice({ title, detail, children }: { title: string; detail?: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-1 flex-col items-start gap-2 p-4">
      <h2 className="text-sm font-medium">{title}</h2>
      {detail ? <p className="text-xs text-muted-foreground break-all">{detail}</p> : null}
      {children}
    </div>
  )
}

function MarkdownBody({ address, reader, source, wrap, line, nav, failure, onLoadMore }: {
  address: string; reader: DocumentPreviewReader; source: string; wrap: boolean; line?: number; nav: number
  failure?: string; onLoadMore?: () => void
}) {
  const renderImage = React.useCallback((href: string, alt: string) => {
    let path: string
    try { path = decodeURIComponent(href).replace(/^\.\//, "") } catch { return null }
    // Only a raster image below the document's own directory; no remotes, traversal,
    // SVG, query strings, or inline HTML payloads are sent to the workspace reader.
    if (!/^(?:[\w-][\w .-]*\/)*[\w-][\w .-]*\.(?:png|jpe?g|webp|gif)$/i.test(path)) return null
    const target = siblingAddress(address, path)
    return target === undefined ? null : <MarkdownAsset key={target} address={target} reader={reader} mediaType={mediaTypeFor(path)} alt={alt} />
  }, [address, reader])
  const front = readFrontmatter(source)
  const scroller = React.useRef<HTMLDivElement>(null)
  React.useEffect(() => {
    const node = scroller.current
    if (node === null || line === undefined) return
    const total = Math.max(1, source.split("\n").length)
    node.scrollTop = ((line - 1) / total) * node.scrollHeight
  }, [line, nav, source])
  return (
    <div ref={scroller} className={cn("min-h-0 flex-1 overflow-auto p-4", wrap ? "break-words" : "overflow-x-auto")}>
      {front.fields !== undefined ? (
        <dl data-slot="document-frontmatter" className="mb-4 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-lg border bg-muted/40 p-3 text-xs">
          {front.fields.map((field) => (
            <React.Fragment key={field.key}>
              <dt className="font-medium text-muted-foreground">{field.key}</dt>
              <dd className="whitespace-pre-wrap">{field.value}</dd>
            </React.Fragment>
          ))}
        </dl>
      ) : null}
      {front.raw !== undefined && front.fields === undefined ? (
        <pre className="mb-4 overflow-auto rounded-lg border bg-muted/40 p-3 font-mono text-xs">{front.raw}</pre>
      ) : null}
      <MarkdownView source={front.body} headingOffset={2} allowHtmlTables renderLocalImage={renderImage} />
      {failure !== undefined ? <p role="status" className="text-sm text-muted-foreground">{failure}</p> : null}
      {onLoadMore !== undefined ? (
        <Button type="button" variant="outline" size="sm" className="mt-3" onClick={onLoadMore}>加载更多</Button>
      ) : null}
    </div>
  )
}

function MarkdownAsset({ address, reader, alt, mediaType }: {
  address: string; reader: DocumentPreviewReader; alt: string; mediaType: string
}) {
  const target = React.useRef<HTMLSpanElement>(null)
  const [url, setUrl] = React.useState<string>()
  const [failed, setFailed] = React.useState(false)
  React.useEffect(() => {
    const controller = new AbortController()
    let blob: string | undefined
    const load = () => {
      void reader.readBytes(address, controller.signal).then(({ data }) => {
        if (controller.signal.aborted) return
        blob = URL.createObjectURL(new Blob([Uint8Array.from(data)], { type: mediaType }))
        setUrl(blob)
      }, () => { if (!controller.signal.aborted) setFailed(true) })
    }
    // Wait until the placeholder is near the viewport before fetching paper figures.
    const observer = typeof IntersectionObserver === "function" && target.current
      ? new IntersectionObserver((entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        observer?.disconnect()
        load()
      }, { rootMargin: "160px" })
      : undefined
    if (observer && target.current) observer.observe(target.current)
    else load()
    return () => {
      observer?.disconnect()
      controller.abort()
      if (blob !== undefined) URL.revokeObjectURL(blob)
    }
  }, [address, mediaType, reader])
  return (
    <span ref={target} data-slot="document-markdown-image" className="block">
      {url !== undefined && !failed ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt={alt} className="h-auto max-w-full rounded-lg" onError={() => setFailed(true)} />
      ) : <span className="text-muted-foreground">{alt}{failed ? "（图片不可用）" : null}</span>}
    </span>
  )
}

function CodeBody({
  firstLine,
  source,
  wrap,
  line,
  nav,
  numbered,
  colored,
  eof,
  onLoadMore,
}: {
  source: string
  wrap: boolean
  line?: number
  nav: number
  numbered: boolean
  colored: boolean
  eof: boolean
  firstLine: number
  onLoadMore: () => void
}) {
  const lines = source.split("\n")
  const scroller = React.useRef<HTMLDivElement>(null)
  const [flash, setFlash] = React.useState<number | undefined>(undefined)
  React.useEffect(() => {
    if (line === undefined) return
    const target = scroller.current?.querySelector<HTMLElement>(`[data-line="${line}"]`)
    if (!target) return
    target.scrollIntoView?.({ block: "center" })
    setFlash(line)
    const timer = window.setTimeout(() => setFlash(undefined), LINE_FLASH_MS)
    return () => window.clearTimeout(timer)
  }, [line, nav, firstLine, source])
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div
        ref={scroller}
        className="min-h-0 flex-1 overflow-auto"
        onScroll={(event) => {
          const node = event.currentTarget
          if (!eof && node.scrollTop + node.clientHeight > node.scrollHeight - 48) onLoadMore()
        }}
      >
        <div className={cn("min-w-full py-2 font-mono text-xs leading-6", wrap ? "whitespace-pre-wrap" : "w-max whitespace-pre")}>
          {lines.map((row, index) => {
            const number = firstLine + index
            return (
              <div
                key={number}
                data-slot="document-line"
                data-line={number}
                data-flash={flash === number ? "on" : "off"}
                className={cn(
                  "grid grid-cols-[3rem_minmax(0,1fr)] gap-3 px-2",
                  flash === number && "research-line-flash",
                )}
              >
                {numbered ? (
                  <span className="text-right text-muted-foreground tabular-nums select-none">{number}</span>
                ) : <span />}
                <span>
                  {colored
                    ? tokenizeLine(row).map((token, tokenIndex) => (
                      <span
                        key={`${number}-${tokenIndex}`}
                        className={cn(
                          token.tone === "comment" && "text-muted-foreground",
                          token.tone === "string" && "text-primary",
                          token.tone === "keyword" && "text-foreground font-medium",
                        )}
                      >
                        {token.text}
                      </span>
                    ))
                    : row.length > 0 ? row : " "}
                </span>
              </div>
            )
          })}
        </div>
        {!eof ? (
          <div className="px-3 py-2">
            <Button type="button" variant="outline" size="sm" onClick={onLoadMore}>加载更多</Button>
          </div>
        ) : null}
      </div>
    </div>
  )
}

function ImageBody({
  name,
  bytes,
  mediaType,
  onTransfer,
}: {
  name: string
  bytes: Uint8Array
  mediaType: string
  onTransfer?: () => void
}) {
  const [url, setUrl] = React.useState<string | undefined>(undefined)
  const [natural, setNatural] = React.useState(0)
  React.useEffect(() => {
    const next = URL.createObjectURL(new Blob([Uint8Array.from(bytes)], { type: mediaType }))
    setUrl(next)
    return () => URL.revokeObjectURL(next)
  }, [bytes, mediaType])
  return (
    <ZoomBody>
      {(scale) => url === undefined ? null : (
        <img
          src={url}
          alt={name}
          draggable
          onLoad={(event) => setNatural(event.currentTarget.naturalWidth)}
          onDragStart={(event) => {
            const frame = event.currentTarget.parentElement
            const overflows = frame !== null && (frame.scrollWidth > frame.clientWidth + 2 || frame.scrollHeight > frame.clientHeight + 2)
            if (overflows) {
              event.preventDefault()
              return
            }
            const file = new File([Uint8Array.from(bytes)], name, { type: mediaType })
            event.dataTransfer.effectAllowed = "copy"
            event.dataTransfer.items.add(file)
            onTransfer?.()
          }}
          style={scale === "fit" || natural === 0
            ? { maxWidth: "100%", height: "auto" }
            : { width: natural * scale, maxWidth: "none", height: "auto" }}
          className="mx-auto"
        />
      )}
    </ZoomBody>
  )
}

function ZoomBody({ children }: { children: React.ReactNode | ((scale: number | "fit") => React.ReactNode) }) {
  const [scale, setScale] = React.useState<number | "fit">("fit")
  const scroller = React.useRef<HTMLDivElement>(null)
  const drag = React.useRef<{ x: number; y: number; left: number; top: number } | null>(null)
  const percent = scale === "fit" ? "适应宽度" : `${Math.round(scale * 100)}%`
  const step = (direction: -1 | 1) => {
    const current = scale === "fit" ? 1 : scale
    const next = Math.min(4, Math.max(0.25, Math.round((current + direction * 0.25) * 100) / 100))
    setScale(next)
  }
  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={scroller}
        className="absolute inset-0 overflow-auto p-3"
        onPointerDown={(event) => {
          if (event.button !== 0) return
          const node = event.currentTarget
          const overflows = node.scrollWidth > node.clientWidth + 2 || node.scrollHeight > node.clientHeight + 2
          if (!overflows) return
          drag.current = { x: event.clientX, y: event.clientY, left: node.scrollLeft, top: node.scrollTop }
          node.setPointerCapture(event.pointerId)
        }}
        onPointerMove={(event) => {
          const state = drag.current
          const node = scroller.current
          if (state === null || node === null) return
          node.scrollLeft = state.left - (event.clientX - state.x)
          node.scrollTop = state.top - (event.clientY - state.y)
        }}
        onPointerUp={() => {
          drag.current = null
        }}
      >
        {typeof children === "function" ? children(scale) : (
          <div style={scale === "fit" ? undefined : { width: `${scale * 100}%` }}>{children}</div>
        )}
      </div>
      <div className="absolute bottom-3 left-1/2 z-10 flex -translate-x-1/2 items-center gap-0.5 rounded-full border bg-background/95 px-1 py-0.5 shadow-sm">
        <button type="button" onClick={() => setScale("fit")} className={cn(paneTool, "w-auto px-2 text-xs", scale === "fit" && "bg-accent text-foreground")}>
          适应宽度
        </button>
        <button type="button" aria-label="缩小" onClick={() => step(-1)} className={paneTool}>−</button>
        <span className="w-12 text-center text-xs tabular-nums text-muted-foreground">{percent}</span>
        <button type="button" aria-label="放大" onClick={() => step(1)} className={paneTool}>+</button>
      </div>
    </div>
  )
}

function HtmlBody({
  address,
  bytes,
  reader,
  interactive,
}: {
  address: string
  bytes: Uint8Array
  reader: DocumentPreviewReader
  interactive: boolean
}) {
  const [html, setHtml] = React.useState<string>("")
  const [url, setUrl] = React.useState<string | undefined>(undefined)
  React.useEffect(() => {
    const source = new TextDecoder().decode(bytes)
    const controller = new AbortController()
    if (!interactive) {
      setHtml(sanitizeHtml(source))
      return () => controller.abort()
    }
    void inlineAssets(address, source, reader, controller.signal).then((next) => {
      if (!controller.signal.aborted) setHtml(next)
    })
    return () => controller.abort()
  }, [address, bytes, interactive, reader])
  React.useEffect(() => {
    const document = `<!doctype html><html><head><meta charset="utf-8"></head><body>${html}</body></html>`
    const next = URL.createObjectURL(new Blob([document], { type: "text/html;charset=utf-8" }))
    setUrl(next)
    return () => URL.revokeObjectURL(next)
  }, [html])
  if (url === undefined) return null
  return (
    <iframe
      title="HTML 预览"
      sandbox={interactive ? "allow-scripts" : ""}
      src={url}
      className="min-h-0 w-full flex-1 bg-background"
    />
  )
}

async function inlineAssets(address: string, source: string, reader: DocumentPreviewReader, signal: AbortSignal): Promise<string> {
  let next = source
    .replace(/<script\b[^>]*\bsrc\s*=\s*["'][^"']+["'][^>]*>\s*<\/script>/gi, "")
    .replace(/<link\b[^>]*\bhref\s*=\s*["'][^"']+["'][^>]*>/gi, "")
  const paths = relativeAssetPaths(source).slice(0, 64)
  let total = 0
  for (const relative of paths) {
    const target = siblingAddress(address, relative)
    if (target === undefined) continue
    const payload = await reader.readBytes(target, signal)
    if (payload.data.byteLength > 4 * 1024 * 1024) throw new Error("关联文件太大")
    total += payload.data.byteLength
    if (total > 32 * 1024 * 1024) throw new Error("关联文件总量太大")
    const text = new TextDecoder().decode(payload.data)
    if (relative.endsWith(".css")) next = `${next}<style>${text}</style>`
    if (relative.endsWith(".js")) next = `${next}<script>${text}</script>`
  }
  return next
}
