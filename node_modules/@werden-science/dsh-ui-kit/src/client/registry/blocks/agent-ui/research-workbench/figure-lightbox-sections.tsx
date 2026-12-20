"use client"

import * as React from "react"
import {
  ArrowLeftIcon,
  BookmarkIcon,
  CheckIcon,
  CopyIcon,
  ExternalLinkIcon,
  Loader2Icon,
  LockIcon,
  Maximize2Icon,
  MoreHorizontalIcon,
  PencilIcon,
  PlusIcon,
  PresentationIcon,
  RefreshCwIcon,
  SendIcon,
  SparklesIcon,
  TagIcon,
  UnderlineIcon,
  XIcon,
} from "lucide-react"
import { cn } from "../../../lib/utils.ts"
import { Button } from "../../../ui/button.tsx"
import { MarkdownView } from "../../../ui/markdown-view.tsx"
import {
  FIGURE_PURPOSE_GROUPS_UI,
  formatMaterialCardMeta,
  getSelectionAnchorRect,
  paperTypeLabel,
  purposeL1Label,
  splitCaptionParagraphs,
  tokenizeTextWithGlossary,
} from "./figure-library-helpers.ts"
import {
  OcrAccessibleFallback,
  OcrSelectableOverlay,
} from "./figure-ocr-overlay.tsx"
import type {
  ResearchCustomPurposeTagRecord,
  ResearchFigurePurposeL1,
  ResearchFigurePurposeTag,
  ResearchGlossaryTerm,
  ResearchMaterial,
  ResearchOcrBlock,
  ResearchPaperFigureDialogueTurn,
  ResearchQaInsight,
  ResearchTableNotes,
} from "./research-types.ts"

export interface WordPopoverState {
  readonly rawText: string
  readonly term: ResearchGlossaryTerm | null
  readonly loading: boolean
  readonly error?: string
  readonly left: number
  readonly top: number
  readonly placeAbove: boolean
}

export function GlossaryRichText({
  text,
  terms,
  showUnderlines = true,
  onSelectTerm,
}: {
  text: string
  terms: readonly ResearchGlossaryTerm[]
  showUnderlines?: boolean
  onSelectTerm: (term: ResearchGlossaryTerm, anchorRect: DOMRect) => void
}) {
  const segments = React.useMemo(
    () => tokenizeTextWithGlossary(text, terms),
    [text, terms]
  )
  if (!showUnderlines) return <>{text}</>
  return (
    <>
      {segments.map((seg, idx) =>
        seg.term ? (
          <button
            key={`${seg.term.termKey}-${idx}`}
            type="button"
            data-slot="figure-glossary-hit"
            data-term-key={seg.term.termKey}
            onClick={(e) => onSelectTerm(seg.term!, e.currentTarget.getBoundingClientRect())}
            className="inline cursor-pointer rounded-xs border-b border-dashed border-foreground/35 px-0.5 font-normal text-inherit underline-offset-4 transition-colors hover:border-primary hover:bg-primary/10 hover:text-foreground"
          >
            {seg.text}
          </button>
        ) : (
          <React.Fragment key={`txt-${idx}`}>{seg.text}</React.Fragment>
        )
      )}
    </>
  )
}

function glossarySourceLabel(term: ResearchGlossaryTerm): string {
  if (term.sourceLabel?.trim()) return term.sourceLabel.trim()
  switch (term.sourceType) {
    case "public_reference":
      return "公开科研来源"
    case "ai_global":
      return "全局 AI 定义"
    case "table_notes":
      return "论文表注定义"
    case "baidu_baike":
      return "百科参考"
    case "user_manual":
      return "人工维护"
    default:
      return "术语库"
  }
}

export function WordAnchoredTermPopover({
  state,
  onAskAiExplain,
  onClose,
}: {
  state: WordPopoverState
  onAskAiExplain: (rawTerm: string) => void
  onClose: () => void
}) {
  const [copied, setCopied] = React.useState(false)
  React.useEffect(() => {
    setCopied(false)
  }, [state.rawText, state.term?.termKey])

  const copyTarget = state.term
    ? `${state.term.zhShortTitle}（${state.term.englishFullName ?? state.term.canonicalTerm}）：${state.term.zhExplanation}`
    : state.rawText
  const handleCopy = async () => {
    try {
      await navigator.clipboard?.writeText(copyTarget)
      setCopied(true)
    } catch (clipboardErr) {
      if (clipboardErr !== undefined) setCopied(false)
    }
  }

  const hasExtra = Boolean(
    state.term && (state.term.formula?.trim() || state.term.sourceLabel?.trim() || state.term.sourceUrl?.trim())
  )

  return (
    <div
      role="dialog"
      aria-label={state.term ? `词条解释：${state.term.canonicalTerm}` : `划选词操作：${state.rawText}`}
      data-slot="figure-word-popover"
      style={{
        left: `${state.left}px`,
        top: `${state.top}px`,
        transform: state.placeAbove ? "translateY(-100%)" : undefined,
      }}
      onPointerDown={(e) => e.stopPropagation()}
      className="absolute z-50 flex w-80 max-w-sm flex-col gap-2 rounded-xl border border-border bg-popover p-3 text-popover-foreground shadow-lg"
    >
      {state.term ? (
        <div data-slot="figure-glossary-card" data-term-key={state.term.termKey} className="flex flex-col gap-2">
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 flex-col gap-0.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <span data-slot="figure-glossary-zh-title" className="text-sm font-semibold text-foreground">
                  {state.term.zhShortTitle || state.term.canonicalTerm}
                </span>
                <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] font-normal text-muted-foreground">
                  {glossarySourceLabel(state.term)}
                </span>
              </div>
              <span data-slot="figure-glossary-en-name" className="text-xs font-normal text-muted-foreground">
                {state.term.englishFullName?.trim() || state.term.canonicalTerm}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                aria-label="复制词条释义"
                data-slot="figure-selection-copy"
                onClick={() => void handleCopy()}
                className="cursor-pointer rounded-md p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                {copied ? <CheckIcon className="size-3.5 text-primary" aria-hidden /> : <CopyIcon className="size-3.5" aria-hidden />}
              </button>
              <button
                type="button"
                aria-label="关闭词条小卡片"
                onClick={onClose}
                className="cursor-pointer rounded-md p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <XIcon className="size-3.5" aria-hidden />
              </button>
            </div>
          </div>
          <p className="text-xs/relaxed text-foreground">{state.term.zhExplanation}</p>
          {hasExtra ? (
            <details data-slot="figure-glossary-extra" className="rounded-lg border border-border/60 bg-muted/25 px-2.5 py-1.5 text-xs">
              <summary className="cursor-pointer font-medium text-muted-foreground hover:text-foreground">
                公式与出处
              </summary>
              <div className="mt-1.5 flex flex-col gap-1.5 text-xs text-foreground/85">
                {state.term.formula?.trim() ? (
                  <code data-slot="figure-glossary-formula" className="block rounded bg-background/80 px-2 py-1 font-mono text-[11px]">
                    {state.term.formula.trim()}
                  </code>
                ) : null}
                <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-muted-foreground">
                  <span>来源：{glossarySourceLabel(state.term)}</span>
                  {state.term.sourceUrl && /^https?:\/\//i.test(state.term.sourceUrl) ? (
                    <a
                      href={state.term.sourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-slot="figure-glossary-source-link"
                      className="inline-flex items-center gap-0.5 text-primary underline-offset-2 hover:underline"
                    >
                      查看出处
                      <ExternalLinkIcon className="size-3" aria-hidden />
                    </a>
                  ) : null}
                </div>
              </div>
            </details>
          ) : null}
        </div>
      ) : state.loading ? (
        <div role="status" data-slot="figure-term-loading" className="flex items-center gap-2 py-1 text-xs text-muted-foreground">
          <Loader2Icon className="size-3.5 shrink-0 animate-spin text-primary" aria-hidden />
          <span className="truncate">正在为「{state.rawText}」生成通用科研释义…</span>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="min-w-0 truncate text-xs font-medium text-foreground">「{state.rawText}」</span>
            <div className="flex shrink-0 items-center gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="xs"
                data-slot="figure-selection-copy"
                onClick={() => void handleCopy()}
              >
                <CopyIcon aria-hidden />
                {copied ? "已复制" : "复制"}
              </Button>
              <Button
                type="button"
                variant="default"
                size="xs"
                data-slot="figure-selection-lookup"
                onClick={() => onAskAiExplain(state.rawText)}
              >
                <SparklesIcon aria-hidden />
                补充到术语库
              </Button>
            </div>
          </div>
          {state.error ? (
            <p role="alert" data-slot="figure-term-error" className="rounded-md bg-destructive/10 px-2 py-1 text-xs text-destructive">
              {state.error}
            </p>
          ) : null}
        </div>
      )}
    </div>
  )
}

export function TableNotesSection({
  notes,
  terms,
  showUnderlines = true,
  onSelectTerm,
}: {
  notes: ResearchTableNotes
  terms: readonly ResearchGlossaryTerm[]
  showUnderlines?: boolean
  onSelectTerm: (term: ResearchGlossaryTerm, anchorRect: DOMRect) => void
}) {
  const hasZh = Boolean(notes.notesZh?.trim())
  const hasEn = Boolean(notes.notesOriginal.trim())
  const [lang, setLang] = React.useState<"zh" | "en">("zh")
  const effectiveLang = lang === "en" && hasEn ? "en" : hasZh ? "zh" : "en"
  const noteText =
    effectiveLang === "zh"
      ? (notes.notesZh?.trim() ? notes.notesZh : notes.notesOriginal)
      : (notes.notesOriginal.trim() ? notes.notesOriginal : (notes.notesZh ?? ""))

  return (
    <section
      data-slot="figure-table-notes"
      className="flex flex-col gap-3 rounded-xl border border-border/80 bg-muted/30 p-4"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-foreground">
          表格底部 Notes 表注摘录
        </span>
        {hasZh && hasEn ? (
          <div
            role="group"
            aria-label="表注语言切换"
            className="inline-flex items-center rounded-full border border-border bg-muted p-0.5 text-xs"
          >
            {(["zh", "en"] as const).map((item) => (
              <button
                key={item}
                type="button"
                aria-pressed={effectiveLang === item}
                data-notes-lang-btn={item}
                onClick={() => setLang(item)}
                className={cn(
                  "cursor-pointer rounded-full px-2.5 py-0.5 text-xs transition-colors",
                  effectiveLang === item
                    ? "bg-card font-medium text-card-foreground shadow-2xs"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {item === "zh" ? "中文" : "英文"}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      <div
        data-slot={effectiveLang === "zh" ? "figure-table-notes-zh" : "figure-table-notes-en"}
        className="space-y-2"
      >
        {splitCaptionParagraphs(noteText).map((para, idx) => (
          <p
            key={`note-p-${idx}`}
            className="text-justify text-sm/7 font-normal text-foreground/85 [text-justify:inter-ideograph]"
          >
            <GlossaryRichText
              text={para}
              terms={terms}
              showUnderlines={showUnderlines}
              onSelectTerm={onSelectTerm}
            />
          </p>
        ))}
      </div>
      {notes.abbreviations && notes.abbreviations.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {notes.abbreviations.map((abbr) => (
            <span
              key={abbr.abbr}
              data-slot="figure-table-abbr"
              className="inline-flex items-center gap-1.5 rounded-lg border border-border/80 bg-card px-2.5 py-1 text-xs font-normal"
            >
              <strong className="font-mono font-semibold text-foreground">{abbr.abbr}</strong>
              <span className="text-muted-foreground">
                {abbr.expansionZh ? `${abbr.expansionZh} · ${abbr.expansionEn}` : abbr.expansionEn}
              </span>
            </span>
          ))}
        </div>
      ) : null}
    </section>
  )
}

export function FigureMetaHeader({
  material,
  tags,
  customPurposeTags = [],
  reEnriching,
  hasReEnrich,
  onSaveSummaryTitle,
  onSavePurpose,
  onCreateCustomPurposeTag,
  onSaveDomains,
  onAddTag,
  onRemoveTag,
  onReEnrich,
  onOpenFavoriteModal,
  onOpenPptModal,
  onEditingChange,
  onOpenOrigin,
}: {
  material: ResearchMaterial
  tags: readonly string[]
  customPurposeTags?: readonly ResearchCustomPurposeTagRecord[]
  reEnriching: boolean
  hasReEnrich: boolean
  onSaveSummaryTitle: (title: string) => void
  onSavePurpose: (primary: ResearchFigurePurposeTag, secondary: ResearchFigurePurposeTag[]) => void
  onCreateCustomPurposeTag?: (l1: ResearchFigurePurposeL1, l2: string) => void
  onSaveDomains: (domains: string[]) => void
  onAddTag: (tag: string) => void
  onRemoveTag: (tag: string) => void
  onReEnrich: () => void
  onOpenFavoriteModal: () => void
  onOpenPptModal: () => void
  onEditingChange?: (editing: boolean) => void
  onOpenOrigin: () => void
}) {
  const [openPanel, setOpenPanel] = React.useState<"purpose" | "domains" | "tag" | "actions" | null>(null)
  const [editingTitle, setEditingTitle] = React.useState(false)
  const [titleDraft, setTitleDraft] = React.useState("")
  const [selectedL1, setSelectedL1] = React.useState<ResearchFigurePurposeL1>(
    material.purposePrimary?.l1 ?? "method_system"
  )
  const [customL2Draft, setCustomL2Draft] = React.useState("")
  const [domainDraft, setDomainDraft] = React.useState("")
  const [tagDraft, setTagDraft] = React.useState("")
  const barRef = React.useRef<HTMLDivElement | null>(null)

  React.useEffect(() => {
    setOpenPanel(null)
    setEditingTitle(false)
    setCustomL2Draft("")
    setDomainDraft("")
    setTagDraft("")
  }, [material.id])
  React.useEffect(() => {
    setSelectedL1(material.purposePrimary?.l1 ?? "method_system")
  }, [material.id, material.purposePrimary?.l1])

  React.useLayoutEffect(() => {
    onEditingChange?.(editingTitle || Boolean(openPanel))
  }, [editingTitle, openPanel, onEditingChange])
  React.useEffect(() => {
    if (!openPanel && !editingTitle) return
    const dismiss = (event: KeyboardEvent) => {
      if (event.isComposing || event.defaultPrevented) return
      const dialog = barRef.current?.closest('[role="dialog"]')
      if (event.target instanceof Element && event.target !== document.body && !dialog?.contains(event.target)) return
      if (dialog?.querySelector('[data-slot="figure-tag-modal"], [data-slot="figure-word-popover"]')) return
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        if (!event.target || !(event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement)) event.stopPropagation()
        return
      }
      if (event.key !== "Escape" || event.repeat) return
      if (editingTitle && !openPanel && event.target instanceof Element && !barRef.current?.contains(event.target)) return
      event.stopPropagation()
      event.preventDefault()
      if (openPanel) setOpenPanel(null)
      else setEditingTitle(false)
      dialog?.querySelector<HTMLElement>('[data-slot="figure-meta-header"] [aria-expanded="true"]')?.focus()
      if (!openPanel && dialog instanceof HTMLElement) dialog.focus()
    }
    document.addEventListener("keydown", dismiss, true)
    return () => document.removeEventListener("keydown", dismiss, true)
  }, [openPanel, editingTitle])

  React.useEffect(() => {
    if (!openPanel) return
    const onPointerDown = (e: PointerEvent) => {
      if (e.target instanceof Node && barRef.current?.contains(e.target)) return
      setOpenPanel(null)
    }
    document.addEventListener("pointerdown", onPointerDown)
    return () => document.removeEventListener("pointerdown", onPointerDown)
  }, [openPanel])

  const displayTitle = material.summaryTitleZh?.trim() || material.summaryTagZh?.trim() || material.title
  const domains = material.domainsLocked
    ? (material.domainOverrides ?? [])
    : (material.effectiveDomains ?? material.domainOverrides ?? [])
  const secondaryPurposes = material.purposeSecondary ?? []
  const metaLine = formatMaterialCardMeta(material)

  const presetsForL1 = React.useMemo(() => {
    const group = FIGURE_PURPOSE_GROUPS_UI.find((g) => g.id === selectedL1)
    const custom = customPurposeTags.filter((t) => t.l1 === selectedL1).map((t) => t.l2)
    return [...new Set([...(group?.presets ?? []), ...custom])]
  }, [selectedL1, customPurposeTags])

  const saveTitle = () => {
    const clean = titleDraft.trim()
    if (clean && clean !== displayTitle) onSaveSummaryTitle(clean)
    setEditingTitle(false)
  }

  const pickPrimary = (l1: ResearchFigurePurposeL1, l2: string) => {
    const nextSec = secondaryPurposes.filter((s) => !(s.l1 === l1 && s.l2 === l2))
    onSavePurpose({ l1, l2 }, nextSec)
  }

  const toggleSecondary = (l1: ResearchFigurePurposeL1, l2: string) => {
    const primary = material.purposePrimary ?? { l1, l2 }
    if (primary.l1 === l1 && primary.l2 === l2) return
    const exists = secondaryPurposes.some((s) => s.l1 === l1 && s.l2 === l2)
    const nextSec = exists
      ? secondaryPurposes.filter((s) => !(s.l1 === l1 && s.l2 === l2))
      : [...secondaryPurposes, { l1, l2 }]
    onSavePurpose(primary, nextSec)
  }

  const submitCustomPurpose = () => {
    const clean = customL2Draft.trim()
    if (!clean) return
    onCreateCustomPurposeTag?.(selectedL1, clean)
    pickPrimary(selectedL1, clean)
    setCustomL2Draft("")
  }

  const submitDomain = () => {
    const clean = domainDraft.trim()
    if (!clean || domains.includes(clean)) return
    onSaveDomains([...domains, clean])
    setDomainDraft("")
  }

  const submitTag = () => {
    const clean = tagDraft.trim()
    if (!clean) return
    onAddTag(clean)
    setTagDraft("")
  }

  return (
    <header ref={barRef} data-slot="figure-meta-header" className="relative flex shrink-0 flex-col gap-2.5 border-b border-border/60 pb-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          {editingTitle ? (
            <div data-slot="figure-title-editor" className="flex flex-col gap-1.5">
              <textarea
                rows={2}
                aria-label="编辑图表中文总概括"
                data-slot="figure-title-input"
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (!e.nativeEvent.isComposing && e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault()
                    saveTitle()
                  }
                }}
                className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-sm/6 font-semibold text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
              />
              <div className="flex justify-end gap-1.5">
                <Button type="button" variant="ghost" size="xs" onClick={() => setEditingTitle(false)}>取消</Button>
                <Button type="button" variant="default" size="xs" data-slot="figure-title-save" onClick={saveTitle}>保存标题</Button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              data-slot="figure-summary-title"
              onClick={() => {
                setTitleDraft(displayTitle)
                setEditingTitle(true)
              }}
              className="group flex w-full cursor-pointer items-start gap-1.5 rounded-md text-left transition-colors hover:bg-muted/40"
              title="点击编辑图表中文总概括"
            >
              <h3 className="min-w-0 flex-1 whitespace-normal break-words text-sm/6 font-semibold text-foreground">
                {displayTitle}
              </h3>
              {material.summaryLocked ? (
                <LockIcon className="mt-1 size-3 shrink-0 text-muted-foreground" aria-label="已人工锁定标题" />
              ) : (
                <PencilIcon className="mt-1 size-3 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" aria-hidden />
              )}
            </button>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          <Button
            type="button"
            variant={material.starred ? "secondary" : "ghost"}
            size="icon-xs"
            data-slot="figure-fav-topic"
            title={material.starred ? "已收藏至课题" : "收藏给当前课题"}
            aria-label={material.starred ? "已收藏至课题" : "收藏给当前课题"}
            onClick={onOpenFavoriteModal}
          >
            <BookmarkIcon className={cn("size-3.5", material.starred ? "fill-current text-primary" : "")} aria-hidden />
            <span className="sr-only">{material.starred ? "已收藏至课题" : "收藏给当前课题"}</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            data-slot="figure-actions-trigger"
            title="更多操作（重解析、添加到 PPT、跳回原文）"
            aria-label="更多图表操作"
            aria-expanded={openPanel === "actions"}
            onClick={() => setOpenPanel((cur) => (cur === "actions" ? null : "actions"))}
          >
            <MoreHorizontalIcon className="size-3.5" aria-hidden />
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        <button
          type="button"
          data-slot="figure-purpose-trigger"
          aria-expanded={openPanel === "purpose"}
          onClick={() => setOpenPanel((cur) => (cur === "purpose" ? null : "purpose"))}
          className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-full border border-border/80 bg-primary/10 px-2.5 text-xs font-medium text-foreground transition-colors hover:border-primary/50"
        >
          <span>
            {material.purposePrimary
              ? `${purposeL1Label(material.purposePrimary.l1)} · ${material.purposePrimary.l2}`
              : "研究用途：待确认"}
          </span>
          {material.purposePrimary && material.purposeStatus === "pending" ? <span className="text-muted-foreground">(待确认)</span> : null}
          {material.purposeLocked ? <LockIcon className="size-2.5 text-muted-foreground" aria-hidden /> : null}
        </button>
        {secondaryPurposes.map((sec) => (
          <span
            key={`${sec.l1}-${sec.l2}`}
            data-slot="figure-purpose-secondary"
            className="inline-flex h-6 items-center rounded-full border border-border/70 bg-muted/50 px-2 text-xs text-muted-foreground"
          >
            {sec.l2}
          </span>
        ))}
        <button
          type="button"
          data-slot="figure-domains-trigger"
          aria-expanded={openPanel === "domains"}
          onClick={() => setOpenPanel((cur) => (cur === "domains" ? null : "domains"))}
          className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-full border border-border/70 bg-background px-2 text-xs text-muted-foreground transition-colors hover:text-foreground"
        >
          <span>{domains.length > 0 ? `领域：${domains.join(" / ")}` : "+ 领域"}</span>
          {material.domainsLocked ? <LockIcon className="size-2.5" aria-hidden /> : null}
        </button>
        <button
          type="button"
          data-slot="figure-tag-popover-trigger"
          aria-expanded={openPanel === "tag"}
          onClick={() => setOpenPanel((cur) => (cur === "tag" ? null : "tag"))}
          className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-full border border-border/70 bg-muted/40 px-2 text-xs text-muted-foreground transition-colors hover:text-foreground"
        >
          <TagIcon className="size-3" aria-hidden />
          <span>{tags.length > 0 ? `标签 ${tags.length}` : "+ 标签"}</span>
        </button>
      </div>

      <div data-slot="figure-source-meta" className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="truncate">{metaLine}{material.paperTitle ? ` · ${material.paperTitle}` : ""}</span>
          <button
            type="button"
            data-slot="figure-header-open-origin"
            onClick={onOpenOrigin}
            className="shrink-0 cursor-pointer text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
          >
            查看来源{material.page ? ` · P.${material.page}` : ""} ↗
          </button>
      </div>

      {openPanel === "purpose" ? (
        <div data-slot="figure-purpose-popover" className="absolute top-full left-0 z-40 mt-1 flex w-84 max-w-full flex-col gap-2.5 rounded-xl border border-border bg-popover p-3 text-xs text-popover-foreground shadow-lg">
          <div className="flex flex-wrap gap-1">
            {FIGURE_PURPOSE_GROUPS_UI.map((g) => (
              <button
                key={g.id}
                type="button"
                data-purpose-l1={g.id}
                aria-pressed={selectedL1 === g.id}
                onClick={() => setSelectedL1(g.id)}
                className={cn(
                  "cursor-pointer rounded-full border px-2 py-0.5 text-xs transition-colors",
                  selectedL1 === g.id ? "border-primary bg-primary/15 font-medium text-foreground" : "border-border bg-background text-muted-foreground hover:text-foreground"
                )}
              >
                {g.labelZh}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {presetsForL1.map((l2) => {
              const isPrimary = material.purposePrimary?.l1 === selectedL1 && material.purposePrimary?.l2 === l2
              const isSec = secondaryPurposes.some((s) => s.l1 === selectedL1 && s.l2 === l2)
              return (
                <div key={l2} className="inline-flex items-center overflow-hidden rounded-full border border-border bg-background">
                  <button
                    type="button"
                    data-purpose-l2={l2}
                    onClick={() => pickPrimary(selectedL1, l2)}
                    className={cn(
                      "cursor-pointer px-2 py-0.5 text-xs transition-colors",
                      isPrimary ? "bg-primary text-primary-foreground font-medium" : "text-foreground hover:bg-accent"
                    )}
                  >
                    {l2}
                  </button>
                  {!isPrimary ? (
                    <button
                      type="button"
                      title={isSec ? "移出次要用途" : "设为次要用途"}
                      aria-label={`次要用途 ${l2}`}
                      data-purpose-secondary-toggle={l2}
                      onClick={() => toggleSecondary(selectedL1, l2)}
                      className={cn(
                        "cursor-pointer border-l border-border px-1.5 py-0.5 text-[11px]",
                        isSec ? "bg-secondary text-secondary-foreground font-medium" : "text-muted-foreground hover:text-foreground"
                      )}
                    >
                      {isSec ? "次✓" : "+次"}
                    </button>
                  ) : null}
                </div>
              )
            })}
          </div>
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={customL2Draft}
              onChange={(e) => setCustomL2Draft(e.target.value)}
              onKeyDown={(e) => { if (!e.nativeEvent.isComposing && e.key === "Enter") { e.preventDefault(); submitCustomPurpose() } }}
              placeholder="新增自定义二级用途…"
              aria-label="新增自定义二级用途"
              data-slot="figure-custom-purpose-input"
              className="h-7 min-w-0 flex-1 rounded-md border border-border bg-background px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            />
            <Button type="button" variant="outline" size="xs" data-slot="figure-custom-purpose-add" onClick={submitCustomPurpose}>
              <PlusIcon className="size-3" aria-hidden />
              添加
            </Button>
          </div>
        </div>
      ) : null}

      {openPanel === "domains" ? (
        <div data-slot="figure-domains-popover" className="absolute top-full left-0 z-40 mt-1 flex w-72 max-w-full flex-col gap-2 rounded-xl border border-border bg-popover p-3 text-xs text-popover-foreground shadow-lg">
          <span className="font-medium text-muted-foreground">单图领域标签（保存后自动人工锁定）</span>
          {domains.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {domains.map((d) => (
                <span key={d} data-slot="figure-domain-chip" className="inline-flex items-center gap-1 rounded-full bg-secondary px-2 py-0.5 text-xs text-secondary-foreground">
                  {d}
                  <button type="button" aria-label={`移除领域 ${d}`} onClick={() => onSaveDomains(domains.filter((x) => x !== d))} className="cursor-pointer text-muted-foreground hover:text-foreground">×</button>
                </span>
              ))}
            </div>
          ) : null}
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={domainDraft}
              onChange={(e) => setDomainDraft(e.target.value)}
              onKeyDown={(e) => { if (!e.nativeEvent.isComposing && e.key === "Enter") { e.preventDefault(); submitDomain() } }}
              placeholder="输入领域如 3D Vision…"
              aria-label="新增单图领域"
              data-slot="figure-domain-input"
              className="h-7 min-w-0 flex-1 rounded-md border border-border bg-background px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            />
            <Button type="button" variant="outline" size="xs" data-slot="figure-domain-add" onClick={submitDomain}>添加</Button>
          </div>
        </div>
      ) : null}

      {openPanel === "tag" ? (
        <div data-slot="figure-tag-popover" className="absolute top-full left-0 z-40 mt-1 flex w-72 max-w-full flex-col gap-2 rounded-xl border border-border bg-popover p-3 text-xs text-popover-foreground shadow-lg">
          {tags.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {tags.map((t) => (
                <span key={t} data-slot="figure-manual-tag" className="inline-flex items-center gap-1 rounded-full bg-secondary px-2 py-0.5 text-xs font-normal text-secondary-foreground">
                  #{t}
                  <button type="button" aria-label={`移除标签 ${t}`} onClick={() => onRemoveTag(t)} className="cursor-pointer text-muted-foreground hover:text-foreground">×</button>
                </span>
              ))}
            </div>
          ) : null}
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={tagDraft}
              onChange={(e) => setTagDraft(e.target.value)}
              onKeyDown={(e) => { if (!e.nativeEvent.isComposing && e.key === "Enter") { e.preventDefault(); submitTag() } }}
              placeholder="+ 自定义标签"
              aria-label="添加自定义标签"
              data-slot="figure-tag-input"
              className="h-7 min-w-0 flex-1 rounded-md border border-border bg-background px-2 text-xs font-normal outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            />
            <Button type="button" variant="outline" size="xs" data-slot="figure-tag-add" onClick={submitTag}>打标</Button>
          </div>
        </div>
      ) : null}

      {openPanel === "actions" ? (
        <div data-slot="figure-actions-menu" className="absolute top-10 right-0 z-40 flex w-56 flex-col gap-1 rounded-xl border border-border bg-popover p-1.5 text-xs text-popover-foreground shadow-lg">
          <div className="border-b border-border/50 px-2.5 py-1.5 text-xs font-normal text-muted-foreground">
            <span className="font-medium text-foreground">{paperTypeLabel(material.paperType)}</span>
            {material.paperTitle ? (
              <p className="mt-0.5 line-clamp-2 text-xs/snug text-muted-foreground">
                {material.paperTitle}{material.page !== undefined ? ` · P.${material.page}` : ""}
              </p>
            ) : null}
          </div>
          {hasReEnrich ? (
            <button
              type="button"
              data-slot="figure-re-enrich"
              disabled={reEnriching}
              onClick={() => { setOpenPanel(null); onReEnrich() }}
              className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-normal text-foreground transition-colors hover:bg-accent disabled:opacity-50"
            >
              <RefreshCwIcon className={cn("size-3.5 shrink-0 text-muted-foreground", reEnriching ? "animate-spin" : "")} aria-hidden />
              <span>{reEnriching ? "重新解析中…" : "重新解析图表"}</span>
            </button>
          ) : null}
          <button
            type="button"
            data-slot="figure-add-ppt"
            onClick={() => { setOpenPanel(null); onOpenPptModal() }}
            className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-normal text-foreground transition-colors hover:bg-accent"
          >
            <PresentationIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            <span>添加到 PPT 素材队列</span>
          </button>
          <button
            type="button"
            data-slot="figure-open-origin"
            onClick={() => { setOpenPanel(null); onOpenOrigin() }}
            className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-normal text-foreground transition-colors hover:bg-accent"
          >
            <ExternalLinkIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            <span>查看论文来源</span>
          </button>
        </div>
      ) : null}
    </header>
  )
}

export function StructuredTranslationSection({
  translation,
}: {
  translation: import("./research-types.ts").ResearchStructuredTranslation
}) {
  if (!translation.hasDenseText || translation.sections.length === 0) return null
  return (
    <section
      data-slot="figure-structured-translation"
      className="flex flex-col gap-2 rounded-xl border bg-muted/30 p-3"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-foreground">
          图内密集英文结构化翻译
        </span>
        {translation.titleZh ? (
          <span className="truncate text-xs text-muted-foreground">{translation.titleZh}</span>
        ) : null}
      </div>
      <div className="flex flex-col gap-1.5">
        {translation.sections.map((sec, idx) => {
          const hasZh = Boolean(sec.zhText.trim())
          return (
            <div key={`${sec.label}-${idx}`} className="rounded-lg border bg-card px-2.5 py-2 text-xs">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="font-semibold text-foreground">
                  {sec.label} · {hasZh ? sec.zhText : sec.sourceText}
                  {!hasZh ? (
                    <span className="ml-1.5 rounded-full bg-warning/15 px-1.5 py-0.5 text-xs font-normal text-foreground">
                      待视觉翻译
                    </span>
                  ) : null}
                </span>
                {hasZh ? <span className="text-muted-foreground">{sec.sourceText}</span> : null}
              </div>
              {sec.children && sec.children.length > 0 ? (
                <ul className="mt-1.5 flex flex-col gap-1 border-l-2 border-border pl-2.5">
                  {sec.children.map((child, cIdx) => {
                    const childHasZh = Boolean(child.zhText.trim())
                    return (
                      <li key={`${child.label}-${cIdx}`} className="flex flex-wrap justify-between gap-2">
                        <span className="text-foreground">
                          {child.label}：{childHasZh ? child.zhText : child.sourceText}
                          {!childHasZh ? (
                            <span className="ml-1 rounded-full bg-warning/15 px-1.5 py-0.5 text-xs text-foreground">
                              待视觉翻译
                            </span>
                          ) : null}
                        </span>
                        {childHasZh ? <span className="text-muted-foreground">{child.sourceText}</span> : null}
                      </li>
                    )
                  })}
                </ul>
              ) : null}
            </div>
          )
        })}
      </div>
    </section>
  )
}

export function OcrImageStage({
  material,
  ocrBlocks,
  terms,
  showTermUnderlines = true,
  onToggleTermUnderlines,
  onClose,
  onPrev,
  onNext,
  position,
  total,
  onDerive,
  renderFallbackPreview,
  onSelectTextWithRect,
  onSelectTerm,
}: {
  material: ResearchMaterial
  ocrBlocks: readonly ResearchOcrBlock[]
  terms: readonly ResearchGlossaryTerm[]
  showTermUnderlines?: boolean
  onToggleTermUnderlines?: () => void
  onClose?: () => void
  position?: number
  total?: number
  onDerive?: () => void
  onPrev?: () => void
  onNext?: () => void
  renderFallbackPreview: (item: ResearchMaterial, failed?: boolean) => React.ReactNode
  onSelectTextWithRect: (text: string, anchorRect: DOMRect) => void
  onSelectTerm: (term: ResearchGlossaryTerm, anchorRect: DOMRect) => void
}) {
  const [imageState, setImageState] = React.useState<{ src: string; failed: boolean }>()
  const currentImage = imageState?.src === material.imageSrc ? imageState : undefined
  const [boxSize, setBoxSize] = React.useState({ width: 640, height: 400 })
  const hasImage = Boolean(material.imageSrc?.trim() && !currentImage?.failed)
  const [zoom, setZoom] = React.useState(1)
  const pan = React.useRef({ x: 0, y: 0 })
  const [spacePanning, setSpacePanning] = React.useState(false)
  const [isDragging, setIsDragging] = React.useState(false)
  const spacePressedRef = React.useRef(false)
  const dragPanRef = React.useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null)
  const lastWheelSwitchRef = React.useRef(0)
  const viewportRef = React.useRef<HTMLDivElement | null>(null)
  const wrapperRef = React.useRef<HTMLDivElement | null>(null)

  const moveImage = (x: number, y: number) => {
    pan.current = { x, y }
    wrapperRef.current?.style.setProperty("--pan-x", x + "px")
    wrapperRef.current?.style.setProperty("--pan-y", y + "px")
  }

  React.useEffect(() => {
    setZoom(1)
    moveImage(0, 0)
    setIsDragging(false)
    dragPanRef.current = null
  }, [material.id])

  React.useEffect(() => {
    if (!hasImage || typeof window === "undefined") return
    const isEditable = (target: EventTarget | null) =>
      target instanceof HTMLElement &&
      (target.isContentEditable || Boolean(target.closest("input, textarea, select, button, summary, a, [role=button]")))
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.code !== "Space" || isEditable(e.target)) return
      const dialog = wrapperRef.current?.closest('[role="dialog"]')
      if (e.target instanceof Element && e.target !== document.body && !dialog?.contains(e.target)) return
      if (dialog?.querySelector('[data-slot="figure-tag-modal"], [data-slot="figure-word-popover"]')) return
      if (e.target instanceof Element && e.target.closest('[data-slot="figure-reader-sidebar"]')) return
      if (!spacePressedRef.current) {
        spacePressedRef.current = true
        setSpacePanning(true)
      }
      e.preventDefault()
    }
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code !== "Space") return
      spacePressedRef.current = false
      setSpacePanning(false)
      if (dragPanRef.current) {
        dragPanRef.current = null
        setIsDragging(false)
      }
    }
    const onBlur = () => {
      spacePressedRef.current = false
      setSpacePanning(false)
      dragPanRef.current = null
      setIsDragging(false)
    }
    window.addEventListener("keydown", onKeyDown)
    window.addEventListener("keyup", onKeyUp)
    window.addEventListener("blur", onBlur)
    return () => {
      window.removeEventListener("keydown", onKeyDown)
      window.removeEventListener("keyup", onKeyUp)
      window.removeEventListener("blur", onBlur)
    }
  }, [hasImage])

  React.useEffect(() => {
    const el = wrapperRef.current
    if (!el || typeof ResizeObserver === "undefined") return
    const sync = () => {
      const rect = { width: el.clientWidth, height: el.clientHeight }
      if (rect.width > 10 && rect.height > 10) setBoxSize({ width: rect.width, height: rect.height })
    }
    sync()
    const obs = new ResizeObserver(sync)
    obs.observe(el)
    return () => obs.disconnect()
  }, [material.id, material.imageSrc])

  const triggerThrottledSwitch = (dir: "prev" | "next") => {
    const now = Date.now()
    if (now - lastWheelSwitchRef.current < 260) return
    lastWheelSwitchRef.current = now
    if (dir === "next") onNext?.()
    else onPrev?.()
  }

  const handleCanvasWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY) && Math.abs(e.deltaX) >= 24) {
      e.preventDefault()
      triggerThrottledSwitch(e.deltaX > 0 ? "next" : "prev")
      return
    }
    const onFigure =
      e.target instanceof Element && Boolean(e.target.closest('[data-slot="figure-ocr-stage"]'))
    if (onFigure) {
      e.preventDefault()
      const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15
      const nextZoom = Math.max(0.5, Math.min(4, Number((zoom * factor).toFixed(3))))
      if (nextZoom === zoom) return
      const vp = viewportRef.current?.getBoundingClientRect()
      if (vp && vp.width > 0 && vp.height > 0) {
        const cx = e.clientX - (vp.left + vp.width / 2)
        const cy = e.clientY - (vp.top + vp.height / 2)
        const ratio = nextZoom / zoom
        moveImage(
          Math.round(cx - (cx - pan.current.x) * ratio),
          Math.round(cy - (cy - pan.current.y) * ratio)
        )
      }
      setZoom(nextZoom)
      return
    }
    if (Math.abs(e.deltaY) >= 8) {
      e.preventDefault()
      triggerThrottledSwitch(e.deltaY > 0 ? "next" : "prev")
    }
  }

  const captureSelection = (e: React.MouseEvent<HTMLElement>) => {
    if (spacePressedRef.current || isDragging) return
    if (typeof window === "undefined" || typeof window.getSelection !== "function") return
    const sel = window.getSelection()
    const raw = sel?.toString().replace(/\s+/g, " ").trim() ?? ""
    if (raw.length >= 1 && raw.length <= 96) {
      onSelectTextWithRect(raw, getSelectionAnchorRect(sel, e.clientX, e.clientY))
    }
  }

  const topbar = (
    <div data-slot="figure-stage-topbar" className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border/50 bg-muted/20 px-3 py-1.5 text-xs">
      <div className="flex flex-wrap items-center gap-1.5">
        {onClose ? (
          <Button type="button" variant="ghost" size="xs" aria-label="返回，关闭图表详情" data-slot="figure-lightbox-close" onClick={onClose}>
            <ArrowLeftIcon className="size-3.5" aria-hidden />
            返回
          </Button>
        ) : null}
        {position && total && total > 1 ? (
          <div className="flex items-center gap-1 tabular-nums">
            <Button type="button" size="xs" variant="ghost" data-slot="figure-prev" disabled={!onPrev} onClick={onPrev}>上一幅</Button>
            <span aria-live="polite">{position} / {total}</span>
            <Button type="button" size="xs" variant="ghost" data-slot="figure-next" disabled={!onNext} onClick={onNext}>下一幅</Button>
          </div>
        ) : null}
        {onToggleTermUnderlines ? (
          <button
            type="button"
            aria-pressed={showTermUnderlines}
            data-slot="figure-underline-toggle"
            onClick={onToggleTermUnderlines}
            className={cn(
              "inline-flex h-6 cursor-pointer items-center gap-1 rounded-full border px-2.5 text-xs transition-colors",
              showTermUnderlines
                ? "border-primary/50 bg-primary/10 font-medium text-foreground"
                : "border-border bg-card text-muted-foreground hover:text-foreground"
            )}
          >
            <UnderlineIcon className="size-3" aria-hidden />
            术语下划线
          </button>
        ) : null}
      </div>
      <div className="flex items-center gap-2">
        {hasImage && onDerive && <Button type="button" variant="outline" size="xs" data-slot="figure-derive-new" onClick={onDerive}>参考构图开新图</Button>}
        {hasImage && <Button type="button" size="xs" variant="ghost" aria-label="缩小原图" disabled={zoom <= 0.5} onClick={() => setZoom(value => Math.max(0.5, value - 0.25))}>−</Button>}
        {hasImage && <span data-slot="figure-zoom-badge" className="rounded-full border border-border/70 bg-card px-2 py-0.5 font-mono text-[11px] text-muted-foreground tabular-nums">
          {Math.round(zoom * 100)}%
        </span>}
        {hasImage && <Button type="button" size="xs" variant="ghost" aria-label="放大原图" disabled={zoom >= 4} onClick={() => setZoom(value => Math.min(4, value + 0.25))}>+</Button>}
        {hasImage ? (
          <a
            href={material.imageSrc}
            target="_blank"
            rel="noopener noreferrer"
            data-slot="figure-open-raw-image"
            title="新窗口查看原图"
            aria-label="查看原图"
            className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <Maximize2Icon className="size-3.5" aria-hidden />
          </a>
        ) : null}
      </div>
    </div>
  )

  if (!hasImage) {
    return (
      <div className="flex min-h-48 flex-1 flex-col overflow-hidden rounded-xl border border-border bg-card">
        {topbar}
        <div
          data-slot="figure-canvas-viewport"
          onWheel={handleCanvasWheel}
          className="flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto p-4"
        >
          {renderFallbackPreview(material, Boolean(currentImage?.failed))}
        </div>
        {currentImage?.failed && material.kind !== "table" && ocrBlocks.length > 0 && (
          <OcrAccessibleFallback ocrBlocks={ocrBlocks} onSelectBlock={onSelectTextWithRect} />
        )}
      </div>
    )
  }

  return (
    <div className="@container/ocr relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-border bg-card">
      {topbar}
      <div
        ref={viewportRef}
        data-slot="figure-canvas-viewport"
        data-panning={isDragging ? "true" : undefined}
        className={cn(
          "flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-muted/20 p-4 [container-type:size]",
          spacePanning || isDragging ? "cursor-grab active:cursor-grabbing" : ""
        )}
        onWheel={handleCanvasWheel}
        onDoubleClick={(e) => {
          if (e.target instanceof Element && e.target.closest('[data-slot="figure-ocr-block"]')) return
          setZoom(1)
          moveImage(0, 0)
        }}
        onMouseDown={(e) => {
          const startPan = e.button === 1 || (e.button === 0 && spacePressedRef.current)
          if (!startPan) return
          e.preventDefault()
          setIsDragging(true)
          dragPanRef.current = { startX: e.clientX, startY: e.clientY, origX: pan.current.x, origY: pan.current.y }
        }}
        onMouseMove={(e) => {
          const drag = dragPanRef.current
          if (!drag) return
          moveImage(drag.origX + e.clientX - drag.startX, drag.origY + e.clientY - drag.startY)
        }}
        onMouseUp={() => {
          if (!dragPanRef.current) return
          dragPanRef.current = null
          setIsDragging(false)
        }}
        onMouseLeave={() => {
          if (!dragPanRef.current) return
          dragPanRef.current = null
          setIsDragging(false)
        }}
      >
        <div
          ref={wrapperRef}
          data-slot="figure-ocr-stage"
          onMouseUp={captureSelection}
          style={{
            transform: `translate(var(--pan-x, 0px), var(--pan-y, 0px)) scale(${zoom})`,
            transformOrigin: "center center",
            ...(material.imageSrc ? { width: "min(100cqw, var(--fit-width, 100cqw))" } : {}),
          }}
          className={cn(
            "relative",
            spacePanning || isDragging ? "select-none" : "select-text",
            material.imageSrc ? "inline-block max-w-full" : "w-full max-w-xl"
          )}
        >
          {material.imageSrc && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={material.imageSrc}
              src={material.imageSrc}
              alt={material.title}
              draggable={false}
              onError={() => {
                setImageState({ src: material.imageSrc!, failed: true })
              }}
              onLoad={(e) => {
                setImageState({ src: material.imageSrc!, failed: false })
                const el = e.currentTarget
                if (el.naturalHeight > 0 && el.naturalWidth > 0 && el.clientWidth > 10 && el.clientHeight > 10) {
                  wrapperRef.current?.style.setProperty("--fit-width", `${100 * el.naturalWidth / el.naturalHeight}cqh`)
                  setBoxSize({ width: el.clientWidth, height: el.clientHeight })
                }
              }}
              className="pointer-events-none block h-auto w-full rounded-lg object-contain shadow-xs select-none"
            />
          )}

          <OcrSelectableOverlay
            ocrBlocks={material.kind === "table" && !currentImage ? [] : ocrBlocks}
            terms={terms}
            interactionMode={spacePanning || isDragging ? "pan" : "select"}
            showBoxes={false}
            showTermUnderlines={showTermUnderlines}
            boxSize={boxSize}
            onSelectTerm={onSelectTerm}
            onSelectBlockText={onSelectTextWithRect}
          />
        </div>
      </div>
      {zoom > 1 && <span data-slot="figure-pan-hint" className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-md bg-card/95 px-2 py-1 text-xs text-muted-foreground shadow-sm">按住鼠标中键拖动平移</span>}
    </div>
  )
}

export function FigureQaSection({
  qaInsights,
  qaMessages,
  dialogueTurns,
  draftKey,
  currentMaterialId,
  activeModel,
  fallbackUsed = false,
  qaPending = false,
  onSendQuestion,
  onDistillQa,
}: {
  qaInsights: readonly ResearchQaInsight[]
  qaMessages: readonly { role: "user" | "assistant"; content: string }[]
  dialogueTurns?: readonly ResearchPaperFigureDialogueTurn[]
  draftKey?: string
  currentMaterialId?: string
  activeModel?: string
  fallbackUsed?: boolean
  qaPending?: boolean
  onSendQuestion: (question: string) => void
  onDistillQa: () => void
}) {
  const [drafts, setDrafts] = React.useState<Record<string, string>>({})
  const key = draftKey ?? currentMaterialId ?? ""
  const question = drafts[key] ?? ""
  const setQuestion = (value: string) => setDrafts(previous => ({ ...previous, [key]: value }))
  const endRef = React.useRef<HTMLDivElement | null>(null)

  const displayTurns: readonly ResearchPaperFigureDialogueTurn[] = React.useMemo(() => {
    if (dialogueTurns && dialogueTurns.length > 0) return dialogueTurns
    return qaMessages.map((m, idx) => ({
      turnId: `msg-${idx}`,
      role: m.role,
      content: m.content,
      createdAt: idx,
    }))
  }, [dialogueTurns, qaMessages])

  React.useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" })
  }, [displayTurns.length, qaPending])

  const submitQuestion = () => {
    if (qaPending || !question.trim()) return
    onSendQuestion(question.trim())
    setQuestion("")
  }
  const hasCompletedAnswer = displayTurns.some(
    (m) => m.role === "assistant" && !m.content.startsWith("提问失败：")
  )

  return (
    <section data-slot="figure-qa-section" className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="text-xs font-semibold text-foreground">03 · 图表对话</span>
          <span className="text-[11px] text-muted-foreground">同篇论文共享连续上下文</span>
        </div>
        <div className="flex items-center gap-1.5">
          {activeModel ? (
            <span data-slot="figure-dialogue-model" className="rounded-full border border-border/70 bg-muted/40 px-2 py-0.5 font-mono text-[11px] text-muted-foreground">
              {activeModel}{fallbackUsed ? " · 视觉回退" : ""}
            </span>
          ) : null}
          {hasCompletedAnswer && !qaPending ? (
            <Button type="button" variant="secondary" size="xs" data-slot="figure-qa-distill" onClick={onDistillQa}>
              <SparklesIcon aria-hidden />
              沉淀结论
            </Button>
          ) : null}
        </div>
      </div>
      {qaInsights.length > 0 ? (
        <ul data-slot="figure-qa-insights" className="flex flex-col gap-2">
          {qaInsights.map((ins) => (
            <li key={ins.id} className="list-none rounded-lg border border-success/30 bg-success/10 px-3 py-2 text-xs/relaxed">
              <strong className="mb-1 block text-foreground">已沉淀（{ins.questionSummary}）：</strong>
              <MarkdownView
                source={ins.distilledZh}
                headingOffset={3}
                className="gap-1.5 [&_article]:gap-1.5 [&_article]:text-xs/relaxed"
              />
            </li>
          ))}
        </ul>
      ) : null}
      {displayTurns.length > 0 || qaPending ? (
        <div data-slot="figure-dialogue-turns" className="flex flex-col gap-2.5">
          {displayTurns.map((msg) => {
            const isOtherFigure = Boolean(msg.materialId && currentMaterialId && msg.materialId !== currentMaterialId)
            return (
              <div
                key={msg.turnId}
                data-slot="figure-qa-message"
                data-role={msg.role}
                data-material-id={msg.materialId}
                className={cn(
                  "rounded-xl px-3.5 py-2.5 text-xs/relaxed",
                  msg.role === "user"
                    ? "ml-6 border border-primary/25 bg-primary/10 text-foreground"
                    : msg.content.startsWith("提问失败：")
                      ? "mr-6 border border-destructive/40 bg-destructive/10 text-destructive"
                      : "mr-4 border border-border/60 bg-muted/50 text-foreground"
                )}
              >
                {(msg.figureLabel || msg.speculative || msg.model) ? (
                  <div className="mb-1 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                    {msg.figureLabel ? (
                      <span className={cn("rounded px-1.5 py-0.25", isOtherFigure ? "bg-muted text-muted-foreground" : "bg-primary/10 text-foreground")}>
                        {isOtherFigure ? `前图 · ${msg.figureLabel}` : msg.figureLabel}
                      </span>
                    ) : null}
                    {msg.speculative ? (
                      <span data-slot="figure-qa-speculative" className="rounded bg-warning/15 px-1.5 py-0.25 font-medium text-foreground">
                        假设 / 待验证
                      </span>
                    ) : null}
                    {msg.model ? <span className="font-mono">{msg.model}</span> : null}
                  </div>
                ) : null}
                {msg.role === "assistant" && !msg.content.startsWith("提问失败：") ? (
                  <MarkdownView
                    source={msg.content}
                    headingOffset={3}
                    className="gap-2 [&_article]:gap-2 [&_article]:text-xs/relaxed"
                  />
                ) : (
                  msg.content
                )}
              </div>
            )
          })}
          {qaPending ? (
            <div
              role="status"
              aria-live="polite"
              data-slot="figure-qa-loading"
              className="mr-4 flex items-center gap-2 rounded-xl border border-border/60 bg-muted/50 px-3.5 py-2.5 text-xs text-muted-foreground"
            >
              <Loader2Icon className="size-3.5 shrink-0 animate-spin text-primary" aria-hidden />
              <span>AI 正在结合当前图表与同篇对话上下文作答…</span>
            </div>
          ) : null}
          <div ref={endRef} />
        </div>
      ) : null}
      <div className="flex items-center gap-2">
        <input
          type="text"
          value={question}
          disabled={qaPending}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(e) => {
            if (!e.nativeEvent.isComposing && e.key === "Enter") {
              e.preventDefault()
              submitQuestion()
            }
          }}
          placeholder={qaPending ? "AI 正在作答中，请稍候…" : "针对当前图表继续提问（切图保留本篇对话）…"}
          aria-label="对当前图表提问"
          data-slot="figure-qa-input"
          className="h-8 min-w-0 flex-1 rounded-lg border border-border bg-background px-3 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-60"
        />
        <Button
          type="button"
          variant="default"
          size="sm"
          disabled={qaPending || !question.trim()}
          data-slot="figure-qa-send"
          onClick={submitQuestion}
        >
          {qaPending ? <Loader2Icon className="animate-spin" aria-hidden /> : <SendIcon aria-hidden />}
          {qaPending ? "思考中…" : "提问"}
        </Button>
      </div>
    </section>
  )
}
