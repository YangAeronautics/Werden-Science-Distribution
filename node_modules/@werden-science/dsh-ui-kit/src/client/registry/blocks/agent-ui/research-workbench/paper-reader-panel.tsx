"use client"

import * as React from "react"
import { ArrowLeftIcon, BookOpenTextIcon, Loader2Icon, SparklesIcon } from "lucide-react"
import { cn } from "../../../lib/utils.ts"
import { Button } from "../../../ui/button.tsx"
import type {
  ResearchPaper,
  ResearchPaperReaderData,
  ResearchPaperSentenceAnchor,
  ResearchSentenceDetailPayload,
  ResearchTextMaterialEntry,
} from "./research-types.ts"

const SCI_ABBR_END_RE = /\b(?:Fig|Figs|Eq|Eqs|Tab|Table|Sec|Ref|Refs|Vol|No|al|vs|etc|e\.g|i\.e|Dr|Prof)\.\s*$/i

function mergeScientificSegments(rawSegments: readonly string[]): string[] {
  const merged: string[] = []
  for (const seg of rawSegments) {
    const trimmed = seg.trim()
    if (!trimmed) continue
    const prev = merged.at(-1)
    if (prev && SCI_ABBR_END_RE.test(prev)) {
      merged[merged.length - 1] = `${prev} ${trimmed}`
    } else {
      merged.push(trimmed)
    }
  }
  return merged
}

function splitDisplaySentences(text: string): string[] {
  const clean = text.trim()
  if (!clean) return []
  if (typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
    const segmenter = new Intl.Segmenter("en", { granularity: "sentence" })
    const parts = [...segmenter.segment(clean)].map((s) => s.segment)
    return mergeScientificSegments(parts)
  }
  const matches = clean.match(/[^.!?\n。！？]+(?:[.!?。！？]+|$)/gu)
  return mergeScientificSegments(matches ?? [clean])
}

interface BlockSegment {
  readonly text: string
  readonly anchor?: ResearchPaperSentenceAnchor
}

function segmentBlockWithAnchors(
  blockText: string,
  blockAnchors: readonly ResearchPaperSentenceAnchor[],
  curatedTexts: readonly ResearchTextMaterialEntry[]
): BlockSegment[] {
  if (blockAnchors.length > 0) {
    const out: BlockSegment[] = []
    let cursor = 0
    for (const anchor of blockAnchors) {
      const idx = blockText.indexOf(anchor.originalText, cursor)
      if (idx < 0) continue
      if (idx > cursor) {
        const gap = blockText.slice(cursor, idx).trim()
        for (const s of splitDisplaySentences(gap)) out.push({ text: s })
      }
      out.push({ text: anchor.originalText, anchor })
      cursor = idx + anchor.originalText.length
    }
    if (cursor < blockText.length) {
      const tail = blockText.slice(cursor).trim()
      for (const s of splitDisplaySentences(tail)) out.push({ text: s })
    }
    if (out.length > 0) return out
  }

  // Fallback when blockAnchors are absent: match verbatim curated originalText spans first
  const matches = curatedTexts
    .map((entry) => ({ entry, idx: blockText.indexOf(entry.originalText) }))
    .filter((m) => m.idx >= 0)
    .sort((a, b) => a.idx - b.idx)
  if (matches.length > 0) {
    const out: BlockSegment[] = []
    let cursor = 0
    for (const m of matches) {
      if (m.idx < cursor) continue
      if (m.idx > cursor) {
        for (const s of splitDisplaySentences(blockText.slice(cursor, m.idx))) out.push({ text: s })
      }
      out.push({ text: m.entry.originalText })
      cursor = m.idx + m.entry.originalText.length
    }
    if (cursor < blockText.length) {
      for (const s of splitDisplaySentences(blockText.slice(cursor))) out.push({ text: s })
    }
    if (out.length > 0) return out
  }

  return splitDisplaySentences(blockText).map((text) => ({ text }))
}

function buildDemoReaderData(
  paper: ResearchPaper,
  textMaterials: readonly ResearchTextMaterialEntry[]
): ResearchPaperReaderData {
  const paperEntries = textMaterials.filter((t) => t.paperId === paper.id)
  if (paper.stage !== "ready") {
    return {
      paper,
      stage: paper.stage,
      parseId: null,
      documentChecksum: null,
      blocks: [],
      sentences: [],
      textMaterials: paperEntries,
    }
  }
  const fallbackBlocks =
    paperEntries.length > 0
      ? paperEntries.map((entry, idx) => ({
          blockId: `demo-block-${idx + 1}`,
          page: entry.page ?? idx + 1,
          kind: "paragraph",
          text: entry.originalText,
        }))
      : [
          {
            blockId: "demo-block-1",
            page: 1,
            kind: "paragraph",
            text: `${paper.title} investigates the core trade-off between thermal protection and aerodynamic efficiency across Mach 6 conditions.`,
          },
          {
            blockId: "demo-block-2",
            page: 2,
            kind: "paragraph",
            text: "Experimental and numerical comparisons demonstrate that modest leading-edge blunting reduces peak stagnation heating while preserving cruise lift-to-drag ratios.",
          },
        ]
  let offset = 0
  const sentences: ResearchPaperSentenceAnchor[] = fallbackBlocks.map((blk, idx) => {
    const start = offset
    const end = start + blk.text.length
    offset = end + 2
    return {
      sentenceId: paperEntries[idx]?.sentenceId ?? `demo-sent-${paper.id}-${idx}`,
      paperId: paper.id,
      parseId: "demo-parse",
      documentChecksum: paperEntries[idx]?.documentChecksum ?? "demo-sha256-0000",
      blockId: blk.blockId,
      page: blk.page,
      rects: null,
      charStart: start,
      charEnd: end,
      originalText: blk.text,
      mappingMethod: "regex-fallback",
    }
  })
  return {
    paper,
    stage: "ready",
    parseId: "demo-parse",
    documentChecksum: sentences[0]?.documentChecksum ?? "demo-sha256-0000",
    blocks: fallbackBlocks,
    sentences,
    textMaterials: paperEntries,
  }
}

export interface PaperReaderPanelProps {
  paper: ResearchPaper
  initialTextMaterials?: readonly ResearchTextMaterialEntry[]
  onBack: () => void
  onLoadReader?: (paperId: string) => Promise<ResearchPaperReaderData>
  onCuratePaperText?: (paperId: string) => Promise<readonly ResearchTextMaterialEntry[]>
  onSelectSentence?: (payload: ResearchSentenceDetailPayload) => void
  onTextMaterialsUpdated?: (paperId: string, entries: readonly ResearchTextMaterialEntry[]) => void
}

export function PaperReaderPanel({
  paper,
  initialTextMaterials = [],
  onBack,
  onLoadReader,
  onCuratePaperText,
  onSelectSentence,
  onTextMaterialsUpdated,
}: PaperReaderPanelProps) {
  const [data, setData] = React.useState<ResearchPaperReaderData>(() =>
    buildDemoReaderData(paper, initialTextMaterials)
  )
  const [loading, setLoading] = React.useState(Boolean(onLoadReader))
  const [curating, setCurating] = React.useState(false)
  const [error, setError] = React.useState("")
  const [activeEntryId, setActiveEntryId] = React.useState<string | undefined>(undefined)

  React.useEffect(() => {
    let cancelled = false
    setError("")
    setActiveEntryId(undefined)
    if (!onLoadReader) {
      setData(buildDemoReaderData(paper, initialTextMaterials))
      setLoading(false)
      return
    }
    setLoading(true)
    void onLoadReader(paper.id)
      .then((res) => {
        if (!cancelled) setData(res)
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [paper.id, onLoadReader])

  const handleCurate = async () => {
    setError("")
    setCurating(true)
    try {
      if (onCuratePaperText) {
        const entries = await onCuratePaperText(paper.id)
        setData((prev) => ({ ...prev, textMaterials: entries }))
        onTextMaterialsUpdated?.(paper.id, entries)
      } else {
        const generated: ResearchTextMaterialEntry[] = data.sentences.slice(0, 35).map((s, idx) => ({
          entryId: `demo-curated-${paper.id}-${idx}`,
          paperId: paper.id,
          paperTitle: paper.title,
          year: paper.year,
          parseId: data.parseId ?? "demo-parse",
          sentenceId: s.sentenceId,
          documentChecksum: s.documentChecksum,
          originalText: s.originalText,
          zhTranslation: `[精读提炼] ${s.originalText}`,
          sectionTag: idx === 0 ? "Introduction" : "Results",
          intentTag: idx === 0 ? "背景立意" : "实验涨点归因",
          topicTags: ["精读提炼", paper.venue || "核心表达"],
          page: s.page,
          charStart: s.charStart,
          charEnd: s.charEnd,
          rects: s.rects,
          provenanceStatus: "live",
          createdAt: Date.now(),
          updatedAt: Date.now(),
        }))
        setData((prev) => ({ ...prev, textMaterials: generated }))
        onTextMaterialsUpdated?.(paper.id, generated)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setCurating(false)
    }
  }

  const entryBySentenceId = React.useMemo(() => {
    const map = new Map<string, ResearchTextMaterialEntry>()
    for (const entry of data.textMaterials) map.set(entry.sentenceId, entry)
    return map
  }, [data.textMaterials])

  const entryByOriginalText = React.useMemo(() => {
    const map = new Map<string, ResearchTextMaterialEntry>()
    for (const entry of data.textMaterials) map.set(entry.originalText.trim(), entry)
    return map
  }, [data.textMaterials])

  const anchorByText = React.useMemo(() => {
    const map = new Map<string, ResearchPaperSentenceAnchor>()
    for (const s of data.sentences) map.set(s.originalText.trim(), s)
    return map
  }, [data.sentences])

  const openSentence = (entry: ResearchTextMaterialEntry, anchor?: ResearchPaperSentenceAnchor) => {
    setActiveEntryId(entry.entryId)
    onSelectSentence?.({
      title: paper.title,
      entries: [
        {
          ...entry,
          paperTitle: entry.paperTitle ?? paper.title,
          ...(anchor ? { charStart: anchor.charStart, charEnd: anchor.charEnd } : {}),
        },
      ],
      activeEntryId: entry.entryId,
      ...(anchor ? { charStart: anchor.charStart, charEnd: anchor.charEnd } : {}),
    })
  }

  return (
    <div data-slot="paper-reader-panel" data-paper-id={paper.id} data-stage={data.stage} className="flex min-h-0 flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <Button type="button" variant="outline" size="xs" data-slot="paper-reader-back" onClick={onBack}>
            <ArrowLeftIcon aria-hidden />
            返回论文列表
          </Button>
          <div className="min-w-0">
            <h3 className="truncate text-sm font-semibold text-foreground">{paper.title}</h3>
            <p className="truncate text-xs text-muted-foreground">
              {paper.authors} · {paper.venue} · {paper.year} · 已收录 {data.textMaterials.length} 句学术表达
            </p>
          </div>
        </div>
        {data.stage === "ready" ? (
          <Button
            type="button"
            variant="default"
            size="xs"
            disabled={curating || loading}
            data-slot="paper-reader-curate"
            onClick={() => void handleCurate()}
          >
            {curating ? <Loader2Icon className="animate-spin" aria-hidden /> : <SparklesIcon aria-hidden />}
            一键提炼 15–35 句学术表达
          </Button>
        ) : null}
      </div>

      {error ? (
        <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-foreground">
          {error}
        </p>
      ) : null}

      {loading ? (
        <div className="flex items-center gap-2 rounded-xl border border-border bg-card p-6 text-xs text-muted-foreground">
          <Loader2Icon className="size-4 animate-spin" aria-hidden />
          正在载入论文全文与句级锚点…
        </div>
      ) : data.stage !== "ready" ? (
        <div
          data-slot="paper-reader-degraded"
          className="flex flex-col gap-2 rounded-xl border border-warning/40 bg-warning/10 p-5 text-sm text-foreground"
        >
          <div className="flex items-center gap-2 font-semibold">
            <BookOpenTextIcon className="size-4" aria-hidden />
            <span>{data.stage === "needs-parse" ? "该论文尚未完成解析" : "该论文缺省全文 PDF"}</span>
          </div>
          <p className="text-xs/relaxed text-muted-foreground">
            该论文尚未完成解析 / 缺省全文，无法启用句级虚线标注，请先在对话中导入或解析 PDF。
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-5">
          <p className="text-xs text-muted-foreground">
            带有虚线下划线的句子已沉淀至课题文字素材，点击任意虚线句即可在右侧详情栏对照原句、中文译文、三层标签与 SHA-256 溯源。
          </p>
          <div className="flex flex-col gap-3 text-sm/relaxed text-foreground">
            {data.blocks
              .filter((blk) => blk.kind !== "image" && blk.text.trim().length > 0)
              .map((blk) => {
                const blockAnchors = data.sentences
                  .filter((s) => s.blockId === blk.blockId)
                  .sort((a, b) => a.charStart - b.charStart)
                const segments = segmentBlockWithAnchors(blk.text, blockAnchors, data.textMaterials)
                return (
                  <p key={blk.blockId} data-slot="paper-reader-block" className="leading-relaxed">
                    {blk.page !== null ? (
                      <span className="mr-2 rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-muted-foreground">
                        P.{blk.page}
                      </span>
                    ) : null}
                    {segments.map((seg, sIdx) => {
                      const anchor = seg.anchor ?? anchorByText.get(seg.text)
                      const entry =
                        (anchor ? entryBySentenceId.get(anchor.sentenceId) : undefined) ??
                        entryByOriginalText.get(seg.text)
                      if (!entry) {
                        return <React.Fragment key={`${blk.blockId}-${sIdx}`}>{seg.text} </React.Fragment>
                      }
                      const isActive = activeEntryId === entry.entryId
                      return (
                        <React.Fragment key={`${blk.blockId}-${sIdx}`}>
                          <button
                            type="button"
                            data-slot="paper-reader-curated-sentence"
                            data-entry-id={entry.entryId}
                            onClick={() => openSentence(entry, anchor)}
                            className={cn(
                              "inline cursor-pointer rounded-xs border-b border-dashed border-primary/70 px-0.5 text-left transition-colors hover:bg-primary/10 focus-visible:ring-2 focus-visible:ring-ring/50",
                              isActive && "bg-primary/15 font-medium"
                            )}
                          >
                            {seg.text}
                          </button>{" "}
                        </React.Fragment>
                      )
                    })}
                  </p>
                )
              })}
          </div>
        </div>
      )}
    </div>
  )
}
