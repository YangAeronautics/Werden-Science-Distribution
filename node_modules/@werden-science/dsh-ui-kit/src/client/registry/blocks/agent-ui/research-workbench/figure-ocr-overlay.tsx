"use client"

import * as React from "react"
import { cn } from "../../../lib/utils.ts"
import { tokenizeTextWithGlossary } from "./figure-library-helpers.ts"
import type {
  ResearchGlossaryTerm,
  ResearchOcrBlock,
} from "./research-types.ts"

export type OcrInteractionMode = "select" | "pan"

export interface OcrSelectableOverlayProps {
  ocrBlocks: readonly ResearchOcrBlock[]
  terms: readonly ResearchGlossaryTerm[]
  interactionMode: OcrInteractionMode
  showBoxes: boolean
  showTermUnderlines?: boolean
  boxSize: { readonly width: number; readonly height: number }
  onSelectTerm: (term: ResearchGlossaryTerm, anchorRect: DOMRect) => void
  onSelectBlockText: (text: string, anchorRect: DOMRect) => void
}

export function OcrSelectableOverlay({
  ocrBlocks,
  terms,
  interactionMode,
  showBoxes,
  showTermUnderlines = true,
  boxSize,
  onSelectTerm,
  onSelectBlockText,
}: OcrSelectableOverlayProps) {
  if (ocrBlocks.length === 0) return null
  const isSelectMode = interactionMode === "select"

  return (
    <div
      data-slot="figure-ocr-layer"
      data-interaction-mode={interactionMode}
      {...(isSelectMode ? { onMouseDown: (e: React.MouseEvent) => e.stopPropagation() } : {})}
      className={cn(
        "absolute inset-0",
        isSelectMode ? "select-text" : "pointer-events-none select-none"
      )}
      style={{
        userSelect: isSelectMode ? "text" : "none",
        WebkitUserSelect: isSelectMode ? "text" : "none",
      }}
    >
      {ocrBlocks.map((blk) => {
        const [x0, y0, x1, y1] = blk.bbox
        const leftPct = Math.max(0, Math.min(99, x0 / 10))
        const topPct = Math.max(0, Math.min(99, y0 / 10))
        const widthPct = Math.max(1, Math.min(100 - leftPct, (x1 - x0) / 10))
        const heightPct = Math.max(1.2, Math.min(100 - topPct, (y1 - y0) / 10))
        const pxW = (widthPct / 100) * boxSize.width
        const pxH = (heightPct / 100) * boxSize.height
        const charUnits = [...blk.text].reduce(
          (acc, ch) => acc + (ch.charCodeAt(0) > 127 ? 1 : 0.56),
          0
        )
        const fontSize = Math.max(
          8,
          Math.min(28, Math.round(Math.min(pxH * 0.84, (pxW / Math.max(1, charUnits)) * 1.15)))
        )
        const matchedTerm = tokenizeTextWithGlossary(blk.text, terms).find((s) => s.term)?.term
        return (
          <React.Fragment key={blk.id}>
            <span
              data-slot="figure-ocr-block"
              data-ocr-id={blk.id}
              data-has-term={matchedTerm ? "true" : undefined}
              data-term-underline={matchedTerm && showTermUnderlines ? "true" : undefined}
              {...(matchedTerm ? { title: `点击查看词条：${matchedTerm.canonicalTerm}` } : {})}
              {...(isSelectMode ? { onMouseDown: (e: React.MouseEvent) => e.stopPropagation() } : {})}
              onClick={(e) => {
                if (!isSelectMode) return
                const sel = window.getSelection?.()?.toString().trim() ?? ""
                if (!sel) { const rect = e.currentTarget.getBoundingClientRect(); if (matchedTerm) onSelectTerm(matchedTerm, rect); else onSelectBlockText(blk.text, rect) }
              }}
              onDoubleClick={(e) => {
                if (isSelectMode) onSelectBlockText(blk.text, e.currentTarget.getBoundingClientRect())
              }}
              className={cn(
                "absolute flex items-center whitespace-nowrap text-transparent selection:bg-primary/30 selection:text-transparent",
                matchedTerm && showTermUnderlines
                  ? "cursor-pointer border-b border-dashed border-primary/75 hover:bg-primary/15"
                  : matchedTerm
                    ? "cursor-pointer hover:bg-primary/10"
                    : "cursor-text",
                showBoxes && "rounded-xs bg-primary/10 ring-1 ring-primary/40"
              )}
              style={{
                left: `${leftPct.toFixed(2)}%`,
                top: `${topPct.toFixed(2)}%`,
                width: `${widthPct.toFixed(2)}%`,
                height: `${heightPct.toFixed(2)}%`,
                fontSize: `${fontSize}px`,
                lineHeight: 1,
                color: "transparent",
                userSelect: isSelectMode ? "text" : "none",
                WebkitUserSelect: isSelectMode ? "text" : "none",
              }}
            >
              {blk.text}
            </span>{" "}
          </React.Fragment>
        )
      })}
    </div>
  )
}

export function OcrAccessibleFallback({
  ocrBlocks,
  onSelectBlock,
}: {
  ocrBlocks: readonly ResearchOcrBlock[]
  onSelectBlock: (text: string, anchorRect: DOMRect) => void
}) {
  if (ocrBlocks.length === 0) return null
  return (
    <div
      data-slot="figure-ocr-accessible-fallback"
      className="flex shrink-0 flex-wrap items-center gap-1.5 border-t border-border/60 bg-muted/25 px-3.5 py-2.5 text-xs"
    >
      <span className="font-medium text-muted-foreground">图内 OCR 词条快捷选取：</span>
      {ocrBlocks.slice(0, 10).map((blk) => (
        <button
          key={blk.id}
          type="button"
          data-slot="figure-ocr-fallback-btn"
          onClick={(e) => onSelectBlock(blk.text, e.currentTarget.getBoundingClientRect())}
          className="cursor-pointer rounded-md border border-border/80 bg-card px-2 py-0.5 text-xs text-foreground transition-colors hover:border-primary/40 hover:bg-accent"
        >
          {blk.text}
        </button>
      ))}
    </div>
  )
}
