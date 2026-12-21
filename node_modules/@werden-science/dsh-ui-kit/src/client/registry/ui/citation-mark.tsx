"use client"

import * as React from "react"

import { cn } from "../lib/utils.ts"
import {
  formatReference,
  splitCitationMarks,
  type CitationDetail,
  type CitationKind,
  type CitationRef,
  type CitationResolution,
  type CitationSourceState,
} from "../lib/citation-marks.ts"
import { Popover, PopoverContent, PopoverTrigger } from "./popover.tsx"
import {
  citationIndexClass,
  ReferenceHoverPanel,
  type ReferenceHoverModel,
} from "./reference-hover-card.tsx"

const UNRESOLVABLE_HINT = "这条引用暂时查不到题录"
const INVALID_LABEL = "来源已失效"

export type CitationTone = "ready" | "warning" | "muted"

export type CitationVerificationState =
  | "located"
  | "verified"
  | "stale"
  | "abstract_only"
  | "unverified"

/** 具体段落。有这段时卡片展示摘录，没有时展示题录。 */
export interface CitationPassageAnchor {
  quote?: string | undefined
  page?: number | undefined
  line?: number | undefined
  lineEnd?: number | undefined
  /** 出现在卡片位置栏，例如「Zhang 2021」。 */
  label?: string | undefined
  /** 没有摘录时的说明。 */
  fallback?: string | undefined
}

export interface CitationProps {
  index: number
  /** 不传时胶囊写成 `[index]`。对不上编号时用来显示原始标记。 */
  label?: string | undefined
  title: string
  authors?: string | undefined
  year?: string | undefined
  venue?: string | undefined
  note?: string | undefined
  badge?: string | undefined
  /** 没有段落时的摘要或说明。 */
  summary?: string | undefined
  tone?: CitationTone | undefined
  passage?: CitationPassageAnchor | undefined
  copyText?: string | undefined
  openLabel?: string | undefined
  /** 灰色胶囊上的提示。 */
  hint?: string | undefined
  onOpen?: (() => void) | undefined
  /** 按下胶囊本身就执行动作。证据锚点会跳到原文；文献编号只从卡片里打开。 */
  onActivate?: (() => void) | undefined
  /** 读屏名称。可见文字仍是 `[n]`，这里补上核验状态和位置。 */
  ariaLabel?: string | undefined
  highlighted?: boolean | undefined
  /** 正文自己展开原文时，胶囊只负责切换，不再叠一张悬浮卡。 */
  disclosure?: { id: string; expanded: boolean } | undefined
  citationKey?: string | undefined
  sourceState?: string | undefined
  verification?: CitationVerificationState | undefined
  className?: string | undefined
}

function nodeInside(node: EventTarget | null, root: HTMLElement | null): boolean {
  return node instanceof Node && root !== null && (root === node || root.contains(node))
}

function citationPillLabel(index: number, passage?: CitationPassageAnchor, label?: string): string {
  if (label !== undefined) return label
  if (passage?.page !== undefined) return `[${index} · P.${passage.page}]`
  return `[${index}]`
}

function passagePlace(passage: CitationPassageAnchor): string | undefined {
  const line =
    passage.line === undefined
      ? undefined
      : passage.lineEnd !== undefined && passage.lineEnd !== passage.line
        ? `第 ${passage.line}–${passage.lineEnd} 行`
        : `第 ${passage.line} 行`
  const page = passage.page !== undefined ? `第 ${passage.page} 页` : undefined
  const place = [page, line].filter(Boolean).join(" · ")
  const named = [passage.label, place].filter(Boolean).join(" · ")
  return named === "" ? undefined : named
}

function citationModel(props: CitationProps): ReferenceHoverModel {
  const passage = props.passage
  if (passage) {
    const quote = passage.quote?.trim() ?? ""
    return {
      kind: "quote",
      title: props.title,
      authors: props.authors,
      year: props.year,
      venue: props.venue,
      note: props.note,
      badge: props.badge ?? "摘录",
      location: passagePlace(passage),
      body: quote !== "" ? quote : passage.fallback,
    }
  }
  return {
    kind: "paper",
    title: props.title,
    authors: props.authors,
    year: props.year,
    venue: props.venue,
    note: props.note,
    badge: props.badge ?? "论文",
    body: props.summary,
  }
}

function useCitationHover(active: boolean) {
  const [open, setOpenState] = React.useState(false)
  const [copied, setCopied] = React.useState(false)
  const openTimer = React.useRef<number | null>(null)
  const closeTimer = React.useRef<number | null>(null)
  const blockOpen = React.useRef(false)
  const releaseOpen = React.useRef<((event: PointerEvent) => void) | null>(null)
  const triggerRef = React.useRef<HTMLButtonElement | null>(null)
  const contentRef = React.useRef<HTMLDivElement | null>(null)
  const activeRef = React.useRef(active)
  activeRef.current = active

  const clearHoverTimers = () => {
    if (openTimer.current !== null) window.clearTimeout(openTimer.current)
    if (closeTimer.current !== null) window.clearTimeout(closeTimer.current)
    openTimer.current = null
    closeTimer.current = null
  }
  const reveal = (mode: "pointer" | "keyboard" = "pointer") => {
    if (!activeRef.current || blockOpen.current) return
    if (closeTimer.current !== null) window.clearTimeout(closeTimer.current)
    closeTimer.current = null
    if (mode === "keyboard" || open) {
      if (openTimer.current !== null) window.clearTimeout(openTimer.current)
      openTimer.current = null
      if (!open) setOpenState(true)
      return
    }
    if (openTimer.current !== null) window.clearTimeout(openTimer.current)
    openTimer.current = window.setTimeout(() => {
      openTimer.current = null
      if (!activeRef.current) return
      setOpenState(true)
    }, 150)
  }
  const conceal = (next?: EventTarget | null) => {
    if (nodeInside(next ?? null, contentRef.current) || nodeInside(next ?? null, triggerRef.current)) return
    clearHoverTimers()
    closeTimer.current = window.setTimeout(() => {
      closeTimer.current = null
      setOpenState(false)
    }, 200)
  }
  const releaseBlock = () => {
    blockOpen.current = false
    if (releaseOpen.current) window.removeEventListener("pointermove", releaseOpen.current)
    releaseOpen.current = null
  }
  const dismiss = () => {
    clearHoverTimers()
    blockOpen.current = true
    setOpenState(false)
    if (releaseOpen.current) window.removeEventListener("pointermove", releaseOpen.current)
    const release = (event: PointerEvent) => {
      const target = event.target
      if (nodeInside(target, triggerRef.current) || nodeInside(target, contentRef.current)) return
      blockOpen.current = false
      window.removeEventListener("pointermove", release)
      if (releaseOpen.current === release) releaseOpen.current = null
    }
    releaseOpen.current = release
    window.addEventListener("pointermove", release)
  }
  React.useEffect(() => () => {
    if (openTimer.current !== null) window.clearTimeout(openTimer.current)
    if (closeTimer.current !== null) window.clearTimeout(closeTimer.current)
    if (releaseOpen.current) window.removeEventListener("pointermove", releaseOpen.current)
  }, [])
  React.useEffect(() => {
    if (active) return
    clearHoverTimers()
    setOpenState(false)
  }, [active])

  return {
    open,
    setOpen: setOpenState,
    copied,
    setCopied,
    reveal,
    conceal,
    dismiss,
    releaseBlock,
    triggerRef,
    contentRef,
    blockOpen,
    clearHoverTimers,
  }
}

/** 一颗引用。有页码时写成 `[n · P.页]`，摘录在卡片里；没有段落时写成 `[n]`，卡片给题录。 */
function Citation({
  index,
  label,
  title,
  tone = "ready",
  passage,
  copyText,
  openLabel,
  hint,
  onOpen,
  onActivate,
  ariaLabel,
  highlighted = false,
  disclosure,
  citationKey,
  sourceState,
  verification,
  className,
  ...modelProps
}: CitationProps) {
  const interactive = tone !== "muted"
  const hover = useCitationHover(interactive && disclosure === undefined)
  const visible = citationPillLabel(index, passage, label)
  const model = citationModel({ index, label, title, tone, passage, ...modelProps })
  const pillClass = cn("mx-0.5", citationIndexClass(tone), highlighted && "ring-2 ring-primary/50", className)
  const passageFlag = passage ? "true" : "false"
  const shared = {
    "data-slot": "citation",
    "data-tone": tone,
    "data-passage": passageFlag,
    "data-citation-key": citationKey,
    "data-citation-state": sourceState,
    "data-state-verification": verification,
    "data-line": passage?.line,
  }

  if (!interactive) {
    return (
      <span {...shared} title={hint ?? title} className={pillClass}>
        {visible}
      </span>
    )
  }

  const button = (
    <button
      ref={hover.triggerRef}
      type="button"
      {...shared}
      aria-label={ariaLabel ?? `文献引用 ${visible}：${title}`}
      aria-expanded={disclosure?.expanded}
      aria-controls={disclosure?.expanded ? disclosure.id : undefined}
      className={pillClass}
      onMouseEnter={disclosure ? undefined : () => hover.reveal()}
      onMouseLeave={disclosure ? undefined : (event) => hover.conceal(event.relatedTarget)}
      onFocus={disclosure ? undefined : () => hover.reveal("keyboard")}
      onBlur={
        disclosure
          ? undefined
          : (event) => {
              const next = event.relatedTarget
              if (nodeInside(next, hover.contentRef.current) || next === hover.triggerRef.current) return
              hover.releaseBlock()
              hover.conceal(next)
            }
      }
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault()
          hover.dismiss()
          return
        }
        if (disclosure || event.key !== "Tab" || event.shiftKey || !hover.open) return
        const action = hover.contentRef.current?.querySelector("button")
        if (!(action instanceof HTMLElement)) return
        event.preventDefault()
        action.focus()
      }}
      onClick={(event) => {
        if (!disclosure) event.preventDefault()
        if (!disclosure && !onActivate) return
        if (!disclosure) hover.dismiss()
        onActivate?.()
      }}
    >
      {visible}
    </button>
  )

  if (disclosure) return button

  const resolvedOpenLabel = openLabel ?? (passage ? "对照原文" : "打开")
  return (
    <Popover
      open={hover.open}
      onOpenChange={(next) => {
        if (next && hover.blockOpen.current) return
        if (!next) hover.clearHoverTimers()
        hover.setOpen(next)
      }}
    >
      <PopoverTrigger asChild>{button}</PopoverTrigger>
      <PopoverContent
        side="top"
        align="start"
        sideOffset={6}
        collisionPadding={16}
        data-slot="citation-popover"
        className="pointer-events-auto w-auto overflow-hidden p-0"
        onMouseEnter={() => hover.reveal()}
        onMouseLeave={(event) => hover.conceal(event.relatedTarget)}
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        <div
          ref={hover.contentRef}
          data-slot="citation-card"
          onKeyDown={(event) => {
            if (event.key !== "Escape") return
            hover.dismiss()
            hover.triggerRef.current?.focus()
          }}
        >
          <ReferenceHoverPanel
            model={model}
            copied={hover.copied}
            openLabel={resolvedOpenLabel}
            onOpen={
              onOpen
                ? () => {
                    hover.dismiss()
                    onOpen()
                  }
                : undefined
            }
            onCopy={
              copyText
                ? () => {
                    const clipboard = typeof navigator === "undefined" ? undefined : navigator.clipboard
                    if (!clipboard) return
                    void clipboard.writeText(copyText).then(() => {
                      hover.setCopied(true)
                      window.setTimeout(() => hover.setCopied(false), 1600)
                    })
                  }
                : undefined
            }
          />
        </div>
      </PopoverContent>
    </Popover>
  )
}

function authorLine(detail: CitationDetail | null | undefined): string {
  if (!detail) return ""
  if (Array.isArray(detail.authors)) return detail.authors.filter(Boolean).join(", ")
  return typeof detail.creators === "string" ? detail.creators : ""
}

function sourceTone(state: CitationSourceState | "loading"): CitationTone {
  switch (state) {
    case "ready":
      return "ready"
    case "invalid-source":
      return "warning"
    case "unresolvable":
    case "loading":
      return "muted"
    default: {
      const unreachable: never = state
      return unreachable
    }
  }
}

export interface CitationMarkProps {
  index: number
  kind?: CitationKind | undefined
  citationKey?: string | undefined
  /** 论文 id 或 DOI。查不到题录时用作提示。 */
  value?: string | undefined
  /** 标记里写的年份。题录没有年份时，卡片和复制都用它。 */
  year?: string | undefined
  state?: CitationSourceState | "loading" | undefined
  detail?: CitationDetail | null | undefined
  onOpen?: (() => void) | undefined
  highlighted?: boolean | undefined
  className?: string | undefined
}

/** 文献标记上的 `[n]`。没有具体段落，卡片给题录。 */
function CitationMark({
  index,
  kind = "paper",
  citationKey,
  value,
  year,
  state = "loading",
  detail = null,
  onOpen,
  highlighted = false,
  className,
}: CitationMarkProps) {
  const tone = sourceTone(state)
  const invalid = state === "invalid-source"
  const authors = authorLine(detail)
  const venue = detail?.journal ?? detail?.venue
  const fromDetail = detail?.year !== undefined && String(detail.year).trim() !== "" ? String(detail.year) : undefined
  const fromMarker = year !== undefined && year.trim() !== "" ? year.trim() : undefined
  const resolvedYear = fromDetail ?? fromMarker
  const doi = detail?.doi ?? (kind === "doi" ? value : "")
  const title = invalid
    ? INVALID_LABEL
    : detail
      ? detail.title || "（无标题）"
      : "查无此文"
  const summary = invalid
    ? `这篇论文已不在课题文献库中，引用编号 [${index}] 保留供对照。`
    : !detail
      ? kind === "paper"
        ? (value ?? "")
        : `DOI ${value ?? ""}`
      : undefined
  const badge = invalid ? "失效" : !detail ? "查无" : kind === "doi" ? "DOI" : "论文"
  const citationText = detail
    ? formatReference({ key: citationKey ?? "", index, kind, value: value ?? "", year }, detail)
    : ""
  const hint = state === "unresolvable" && kind === "paper" ? UNRESOLVABLE_HINT : value
  const known = !invalid && detail !== null
  return (
    <Citation
      index={index}
      title={title}
      authors={known && authors !== "" ? authors : undefined}
      year={known ? resolvedYear : undefined}
      venue={known && venue !== undefined && venue.trim() !== "" ? venue : undefined}
      note={known && doi !== undefined && doi !== "" ? `DOI ${doi}` : undefined}
      badge={badge}
      summary={summary}
      tone={tone}
      copyText={citationText === "" ? undefined : citationText}
      hint={hint}
      highlighted={highlighted}
      citationKey={citationKey}
      sourceState={kind === "doi" && state !== "ready" && state !== "invalid-source" ? "doi" : state}
      className={className}
      onOpen={state === "ready" && kind === "paper" && onOpen ? onOpen : undefined}
    />
  )
}

export interface CitationPassageProps {
  text: string
  numbering: ReadonlyMap<string, number>
  resolutions?: ReadonlyMap<string, CitationResolution> | undefined
  onOpen?: ((ref: CitationRef) => void) | undefined
  highlightedKey?: string | undefined
  className?: string | undefined
}

/** 把一段正文里的引用标记换成行内编号。题录由调用方传入。 */
function CitationPassage({
  text,
  numbering,
  resolutions,
  onOpen,
  highlightedKey,
  className,
}: CitationPassageProps) {
  const parts = splitCitationMarks(text, numbering)
  return (
    <span data-slot="citation-passage" className={className}>
      {parts.map((part, index) => {
        if (part.type === "text") return <React.Fragment key={`t-${index}`}>{part.text}</React.Fragment>
        const resolution = resolutions?.get(part.key)
        const state = part.kind === "doi" ? "unresolvable" : (resolution?.state ?? "loading")
        return (
          <CitationMark
            key={`c-${index}`}
            index={part.index}
            kind={part.kind}
            citationKey={part.key}
            value={part.value}
            year={part.year}
            state={state}
            detail={resolution?.detail ?? null}
            highlighted={highlightedKey === part.key}
            onOpen={onOpen ? () => onOpen(part) : undefined}
          />
        )
      })}
    </span>
  )
}

export interface CitationAnchorItem {
  /** 锚点唯一标识，对应正文中的 `[[cite:anchorId]]` */
  id: string
  /** 正文展示序号（如 1、2） */
  index: number
  /** 论文或来源短标题 */
  paperTitle: string
  /** 作者与年份摘要，如 "Anderson et al., 2024" */
  authorsYear?: string
  /** 页码（页级或块级锚点具备） */
  page?: number
  /** 原文摘录片段 */
  quote?: string
  /** 核验状态 */
  state: CitationVerificationState
  /** 解析引擎来源 */
  parseEngine?: "mineru" | "pdfjs" | "abstract"
  /** 定位精度 */
  precision?: "block" | "page" | "text-only"
  /** 点击跳转详情栏的资源地址。带行号时写成 `werden:paper/<id>#L86`。 */
  address?: string
  /** 短名出现在悬浮卡的位置栏。 */
  shortName?: string
  /** 解析稿行号，从 1 起。 */
  line?: number
  lineEnd?: number
}

export interface CitationBadgeProps {
  citation: CitationAnchorItem
  onOpenDetail?: ((citation: CitationAnchorItem) => void) | undefined
  /** 由正文承载原文时仅作可展开按钮，不额外叠加悬浮卡。 */
  disclosure?: { id: string; expanded: boolean } | undefined
  className?: string | undefined
}

const VERIFICATION_BADGE: Record<CitationVerificationState, string> = {
  located: "原文已定位",
  verified: "结论已核实",
  stale: "解析版次已更新",
  abstract_only: "仅题录摘要",
  unverified: "待核实原文",
}

function verificationTone(state: CitationVerificationState): CitationTone {
  switch (state) {
    case "located":
    case "verified":
    case "stale":
      return "ready"
    case "abstract_only":
    case "unverified":
      return "warning"
    default: {
      const unreachable: never = state
      return unreachable
    }
  }
}

const ENGINE_LABEL: Record<NonNullable<CitationAnchorItem["parseEngine"]>, string> = {
  mineru: "MinerU 坐标级解析",
  pdfjs: "PDF.js 页级提取",
  abstract: "公开题录摘要",
}

function anchorNote(citation: CitationAnchorItem): string {
  if (citation.parseEngine) return ENGINE_LABEL[citation.parseEngine]
  switch (citation.precision) {
    case "block":
      return "块级坐标锚点"
    case "page":
      return "页级锚点"
    case "text-only":
    case undefined:
      return "文本锚点"
    default: {
      const unreachable: never = citation.precision
      return unreachable
    }
  }
}

function anchorPassage(citation: CitationAnchorItem): CitationPassageAnchor | undefined {
  const quote = citation.quote?.trim() ?? ""
  const label = citation.shortName?.trim() ?? ""
  const hasPlace = citation.page !== undefined || citation.line !== undefined || quote !== ""
  if (!hasPlace) return undefined
  return {
    quote: quote === "" ? undefined : quote,
    page: citation.page,
    line: citation.line,
    lineEnd: citation.lineEnd,
    label: label === "" ? undefined : label,
    fallback:
      citation.state === "abstract_only"
        ? "未获取开放 PDF 全文，当前仅能核对公开摘要，不可作为全文实验细节定论。"
        : "暂无原文片段摘录，请前往右侧详情栏复核。",
  }
}

function badgeName(citation: CitationAnchorItem, passage: CitationPassageAnchor | undefined): string {
  const place = passage === undefined ? undefined : passagePlace(passage)
  const detail = [VERIFICATION_BADGE[citation.state], place].filter((part) => part !== undefined && part !== "").join("，")
  return `文献引用 ${citationPillLabel(citation.index, passage)}：${citation.paperTitle}（${detail}）`
}

/** 证据锚点。有页码时胶囊写成 `[n · P.页]`，摘录仍在卡片里。 */
function CitationBadge({ citation, onOpenDetail, disclosure, className }: CitationBadgeProps) {
  const passage = anchorPassage(citation)
  const copyText = [citation.authorsYear, citation.paperTitle].filter(Boolean).join(". ")
  return (
    <Citation
      index={citation.index}
      title={citation.paperTitle}
      authors={citation.authorsYear}
      badge={VERIFICATION_BADGE[citation.state]}
      note={anchorNote(citation)}
      tone={verificationTone(citation.state)}
      passage={passage}
      copyText={copyText === "" ? undefined : copyText}
      verification={citation.state}
      ariaLabel={badgeName(citation, passage)}
      disclosure={disclosure}
      className={className}
      onActivate={onOpenDetail ? () => onOpenDetail(citation) : undefined}
      onOpen={disclosure || !onOpenDetail ? undefined : () => onOpenDetail(citation)}
    />
  )
}

export { Citation, CitationBadge, CitationMark, CitationPassage }
