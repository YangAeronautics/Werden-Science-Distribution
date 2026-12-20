"use client"

import * as React from "react"
import { BookmarkIcon, PresentationIcon, TagIcon, XIcon } from "lucide-react"
import { cn } from "../../../lib/utils.ts"
import { Button } from "../../../ui/button.tsx"
import type { ResearchMaterial } from "./research-types.ts"

const PRESET_TAGS = [
  "开题主图",
  "方法架构",
  "实验基准",
  "消融对照",
  "答辩核心图",
  "PPT 待用",
] as const

export function useFigureDialogFocus(ref: React.RefObject<HTMLDivElement | null>, open: boolean) {
  React.useLayoutEffect(() => {
    const dialog = ref.current
    if (!open || !dialog) return
    const previous = document.activeElement
    dialog.focus({ preventScroll: true })
    const containTab = (event: KeyboardEvent) => {
      if (event.key !== "Tab" || event.defaultPrevented || dialog.querySelector('[aria-modal="true"]')) return
      if (event.target instanceof Element && event.target !== document.body && !dialog.contains(event.target)) return
      const controls = Array.from(dialog.querySelectorAll<HTMLElement>(
        'button:enabled, input:enabled, textarea:enabled, select:enabled, a[href], summary, [tabindex="0"]'
      )).filter(node => node.getClientRects().length && node.tabIndex >= 0)
      const first = controls[0] ?? dialog
      const last = controls.at(-1) ?? dialog
      const current = document.activeElement
      if (current === dialog || !dialog.contains(current) || current === (event.shiftKey ? first : last)) {
        event.preventDefault()
        ;(event.shiftKey ? last : first).focus()
      }
    }
    document.addEventListener("keydown", containTab)
    return () => {
      document.removeEventListener("keydown", containTab)
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true })
    }
  }, [open, ref])
}

export interface TagAssignModalProps {
  open: boolean
  mode: "favorite" | "ppt"
  material: ResearchMaterial
  topicTitle?: string | undefined
  onConfirm: (tags: string[]) => void
  onClose: () => void
}

export function TagAssignModal({
  open,
  mode,
  material,
  topicTitle,
  onConfirm,
  onClose,
}: TagAssignModalProps) {
  const [selectedTags, setSelectedTags] = React.useState<string[]>([])
  const [customTag, setCustomTag] = React.useState("")

  React.useEffect(() => {
    if (!open) return
    const base = [...(material.manualTags ?? [])]
    if (mode === "ppt" && !base.includes("PPT 待用")) {
      base.push("PPT 待用")
    }
    setSelectedTags(base)
    setCustomTag("")
  }, [open, mode, material.id])

  const dialogRef = React.useRef<HTMLDivElement>(null)
  useFigureDialogFocus(dialogRef, open)
  React.useEffect(() => {
    if (!open || typeof window === "undefined") return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.repeat || event.defaultPrevented || event.key !== "Escape") return
      if (event.target instanceof Element && event.target !== document.body && !dialogRef.current?.contains(event.target)) return
      event.preventDefault()
      event.stopPropagation()
      onClose()
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [open, onClose])

  if (!open) return null

  const availableTags = [...new Set([...PRESET_TAGS, ...selectedTags])]

  const toggleTag = (tag: string) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag]
    )
  }

  const addCustomTag = () => {
    const clean = customTag.trim()
    if (!clean) return
    setSelectedTags((prev) => (prev.includes(clean) ? prev : [...prev, clean]))
    setCustomTag("")
  }

  const isFavorite = mode === "favorite"

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label={isFavorite ? "收藏给当前课题并打标" : "添加到 PPT 并打标"}
      data-slot="figure-tag-modal"
      data-modal-mode={mode}
      className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/30 p-4 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="flex w-full max-w-md flex-col gap-4 rounded-2xl border border-border bg-card p-5 text-card-foreground shadow-lg">
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary">
              {isFavorite ? (
                <BookmarkIcon className="size-4" aria-hidden />
              ) : (
                <PresentationIcon className="size-4" aria-hidden />
              )}
            </span>
            <div className="min-w-0">
              <h4 className="truncate text-sm font-semibold">
                {isFavorite ? "收藏给当前课题" : "添加到 PPT 待用队列"}
              </h4>
              <p className="line-clamp-2 text-xs text-muted-foreground">
                {material.summaryTitleZh ?? material.summaryTagZh ?? material.title}
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="关闭打标弹窗"
            data-slot="figure-tag-modal-close"
            onClick={onClose}
            className="cursor-pointer rounded-md p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <XIcon className="size-4" aria-hidden />
          </button>
        </div>

        {isFavorite && topicTitle ? (
          <div className="rounded-lg border border-border/70 bg-muted/40 px-3 py-2 text-xs">
            <span className="text-muted-foreground">目标课题：</span>
            <span className="font-medium text-foreground">{topicTitle}</span>
          </div>
        ) : null}

        <div className="flex flex-col gap-2.5">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <TagIcon className="size-3.5" aria-hidden />
            选择或补充自定义标签（同步至自定义扫图）
          </span>
          <div className="flex flex-wrap gap-1.5">
            {availableTags.map((tag) => {
              const active = selectedTags.includes(tag)
              return (
                <button
                  key={tag}
                  type="button"
                  aria-pressed={active}
                  data-slot="figure-tag-modal-chip"
                  data-tag-value={tag}
                  onClick={() => toggleTag(tag)}
                  className={cn(
                    "cursor-pointer rounded-full border px-2.5 py-1 text-xs transition-colors",
                    active
                      ? "border-primary bg-primary/15 font-medium text-foreground"
                      : "border-border bg-background text-muted-foreground hover:text-foreground"
                  )}
                >
                  #{tag}
                </button>
              )
            })}
          </div>
          <div className="flex items-center gap-1.5 pt-1">
            <input
              type="text"
              value={customTag}
              onChange={(e) => setCustomTag(e.target.value)}
              onKeyDown={(e) => {
                if (!e.nativeEvent.isComposing && e.key === "Enter") {
                  e.preventDefault()
                  addCustomTag()
                }
              }}
              placeholder="输入新标签后回车…"
              aria-label="新增自定义标签"
              data-slot="figure-tag-modal-input"
              className="h-8 min-w-0 flex-1 rounded-md border border-border bg-background px-2.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-slot="figure-tag-modal-add"
              onClick={addCustomTag}
            >
              添加
            </Button>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-border/60 pt-3">
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            取消
          </Button>
          <Button
            type="button"
            variant="default"
            size="sm"
            data-slot="figure-tag-modal-confirm"
            onClick={() => onConfirm([...new Set([...selectedTags, customTag.trim()].filter(Boolean))])}
          >
            {isFavorite ? "确认收藏并打标" : "确认加入 PPT 队列"}
          </Button>
        </div>
      </div>
    </div>
  )
}
