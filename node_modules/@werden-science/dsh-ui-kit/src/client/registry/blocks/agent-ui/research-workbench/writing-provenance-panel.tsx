"use client"

import * as React from "react"
import { BookMarkedIcon, SaveIcon, SearchIcon, SparklesIcon } from "lucide-react"
import { cn } from "../../../lib/utils.ts"
import { Button } from "../../../ui/button.tsx"
import { SentenceDetailCard } from "./sentence-detail-view.tsx"
import type {
  ResearchDraftSentenceProvenance,
  ResearchManuscriptDraft,
  ResearchSentenceDetailPayload,
  ResearchTextIntentTag,
  ResearchTextMaterialEntry,
  ResearchTextSectionTag,
} from "./research-types.ts"

const SECTION_TAGS: readonly ResearchTextSectionTag[] = [
  "Introduction",
  "Related Work",
  "Method",
  "Experiment Setup",
  "Results",
  "Limitation",
]

const INTENT_TAGS: readonly ResearchTextIntentTag[] = [
  "背景立意",
  "痛点批判",
  "方法引出",
  "机理解释",
  "实验涨点归因",
  "局限与折中",
]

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

function splitDraftSentences(text: string | undefined): string[] {
  if (typeof text !== "string" || !text.trim()) return []
  const clean = text.trim()
  if (typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
    const segmenter = new Intl.Segmenter("en", { granularity: "sentence" })
    const parts = [...segmenter.segment(clean)].map((s) => s.segment)
    return mergeScientificSegments(parts)
  }
  return mergeScientificSegments(clean.match(/[^.!?\n。！？]+(?:[.!?。！？]+|$)/gu) ?? [clean])
}

function localRecallEntries(
  pool: readonly ResearchTextMaterialEntry[],
  query: {
    sectionTag: ResearchTextSectionTag | "all"
    intentTag: ResearchTextIntentTag | "all"
    topicTag: string
    q: string
  }
): ResearchTextMaterialEntry[] {
  const tagNeedle = query.topicTag.trim().toLowerCase()
  const qNeedle = query.q.trim().toLowerCase()
  return pool.filter((item) => {
    if (query.sectionTag !== "all" && item.sectionTag !== query.sectionTag) return false
    if (query.intentTag !== "all" && item.intentTag !== query.intentTag) return false
    if (tagNeedle && !item.topicTags.some((t) => t.toLowerCase().includes(tagNeedle))) return false
    if (qNeedle) {
      const hay = `${item.originalText} ${item.zhTranslation} ${item.topicTags.join(" ")}`.toLowerCase()
      if (!hay.includes(qNeedle)) return false
    }
    return true
  })
}

export interface WritingProvenancePanelProps {
  draftId?: string
  topicId?: string
  initialTextMaterials?: readonly ResearchTextMaterialEntry[]
  onLoadDraft?: (draftId: string) => Promise<ResearchManuscriptDraft | null>
  onSaveDraft?: (draftId: string, data: { title?: string; content: string; topicId?: string }) => Promise<ResearchManuscriptDraft>
  onRecallTextMaterials?: (query: {
    sectionTag?: ResearchTextSectionTag | "all"
    intentTag?: ResearchTextIntentTag | "all"
    topicTag?: string
    q?: string
  }) => Promise<readonly ResearchTextMaterialEntry[]>
  onRecallWriting?: (data: {
    draftText: string
    sectionTag?: ResearchTextSectionTag | "all"
    intentTag?: ResearchTextIntentTag | "all"
    topicTags?: readonly string[]
  }) => Promise<readonly ResearchDraftSentenceProvenance[]>
  onOpenSentenceDetail?: (payload: ResearchSentenceDetailPayload) => void
}

export function WritingProvenancePanel({
  draftId = "default-draft",
  topicId,
  initialTextMaterials = [],
  onLoadDraft,
  onSaveDraft,
  onRecallTextMaterials,
  onRecallWriting,
  onOpenSentenceDetail,
}: WritingProvenancePanelProps) {
  const [title, setTitle] = React.useState("论文写作工作草稿")
  const [draftText, setDraftText] = React.useState(
    "Leading-edge blunting reduces peak stagnation heat flux at Mach 6. However, excessive nose radius degrades lift-to-drag efficiency."
  )
  const [sectionTag, setSectionTag] = React.useState<ResearchTextSectionTag | "all">("all")
  const [intentTag, setIntentTag] = React.useState<ResearchTextIntentTag | "all">("all")
  const [topicTag, setTopicTag] = React.useState("")
  const [queryText, setQueryText] = React.useState("")
  const [selectedSentenceIdx, setSelectedSentenceIdx] = React.useState<number | null>(null)
  const [recalledEntries, setRecalledEntries] = React.useState<readonly ResearchTextMaterialEntry[]>(
    initialTextMaterials
  )
  const [activeDraftSentence, setActiveDraftSentence] = React.useState<string | undefined>(undefined)
  const [saving, setSaving] = React.useState(false)
  const [statusMsg, setStatusMsg] = React.useState("")

  React.useEffect(() => {
    setRecalledEntries(initialTextMaterials)
  }, [initialTextMaterials])

  React.useEffect(() => {
    if (!onLoadDraft) return
    let cancelled = false
    void onLoadDraft(draftId)
      .then((draft) => {
        if (!cancelled && draft) {
          if (typeof draft.title === "string" && draft.title.trim()) setTitle(draft.title)
          if (typeof draft.content === "string") setDraftText(draft.content)
        }
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [draftId, onLoadDraft])

  const draftSentences = React.useMemo(() => splitDraftSentences(draftText), [draftText])

  const handleSave = async () => {
    setSaving(true)
    setStatusMsg("")
    try {
      if (onSaveDraft) {
        await onSaveDraft(draftId, { title, content: draftText, ...(topicId ? { topicId } : {}) })
      }
      setStatusMsg("草稿已保存")
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  const handleTagRecall = async () => {
    setActiveDraftSentence(undefined)
    setSelectedSentenceIdx(null)
    setStatusMsg("")
    try {
      if (onRecallTextMaterials) {
        const rows = await onRecallTextMaterials({
          sectionTag,
          intentTag,
          ...(topicTag.trim() ? { topicTag: topicTag.trim() } : {}),
          ...(queryText.trim() ? { q: queryText.trim() } : {}),
        })
        setRecalledEntries(rows)
        return
      }
      setRecalledEntries(
        localRecallEntries(initialTextMaterials, { sectionTag, intentTag, topicTag, q: queryText })
      )
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : String(err))
    }
  }

  const handleSelectDraftSentence = async (sentence: string, index: number) => {
    setSelectedSentenceIdx(index)
    setActiveDraftSentence(sentence)
    setStatusMsg("")
    try {
      let matched: readonly ResearchTextMaterialEntry[] = []
      if (onRecallWriting) {
        const res = await onRecallWriting({
          draftText: sentence,
          sectionTag,
          intentTag,
          ...(topicTag.trim() ? { topicTags: [topicTag.trim()] } : {}),
        })
        matched = res[0]?.matchedEntries ?? []
      } else {
        const words = sentence.toLowerCase().split(/\W+/).filter((w) => w.length >= 4)
        matched = localRecallEntries(initialTextMaterials, { sectionTag, intentTag, topicTag, q: "" }).filter(
          (item) => {
            const hay = `${item.originalText} ${item.topicTags.join(" ")}`.toLowerCase()
            return words.length === 0 || words.some((w) => hay.includes(w))
          }
        )
      }
      setRecalledEntries(matched)
      onOpenSentenceDetail?.({
        title: "草稿句参考原句",
        draftSentence: sentence,
        entries: matched,
      })
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <div
      data-slot="writing-provenance-panel"
      className="@container/writing grid min-h-0 flex-1 grid-cols-1 gap-4 p-4 @lg/writing:grid-cols-[minmax(0,1.05fr)_minmax(18rem,1fr)]"
    >
      <div data-slot="writing-editor-pane" className="flex min-w-0 flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <BookMarkedIcon className="size-4 shrink-0 text-primary" aria-hidden />
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              aria-label="草稿标题"
              className="min-w-0 rounded-md border border-transparent bg-transparent px-1 py-0.5 text-sm font-semibold text-foreground outline-none focus:border-border"
            />
          </div>
          <div className="flex items-center gap-2">
            {statusMsg ? <span role="status" data-slot="writing-status-msg" className="text-xs text-muted-foreground">{statusMsg}</span> : null}
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={saving}
              data-slot="writing-draft-save"
              onClick={() => void handleSave()}
            >
              <SaveIcon aria-hidden />
              保存草稿
            </Button>
          </div>
        </div>

        <textarea
          value={draftText}
          onChange={(e) => setDraftText(e.target.value)}
          rows={6}
          aria-label="论文写作草稿正文"
          data-slot="writing-draft-input"
          placeholder="输入英文或中文论文草稿，点击下方拆分的任意句子可在右侧对照参考原句…"
          className="w-full resize-y rounded-xl border border-border bg-card p-3 text-sm/relaxed text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        />

        <div className="flex flex-col gap-2 rounded-xl border border-border bg-muted/30 p-3">
          <span className="text-xs font-medium text-muted-foreground">
            点击任意草稿句在右侧对照参考原句（不覆盖草稿编辑区）
          </span>
          <div className="flex flex-wrap gap-1.5">
            {draftSentences.map((sent, idx) => (
              <button
                key={`${idx}-${sent.slice(0, 20)}`}
                type="button"
                data-slot="writing-draft-sentence"
                data-sentence-index={idx}
                aria-pressed={selectedSentenceIdx === idx}
                onClick={() => void handleSelectDraftSentence(sent, idx)}
                className={cn(
                  "cursor-pointer rounded-lg border px-2.5 py-1.5 text-left text-xs/relaxed transition-colors",
                  selectedSentenceIdx === idx
                    ? "border-primary bg-primary/15 font-medium text-foreground"
                    : "border-border bg-card text-foreground hover:bg-accent"
                )}
              >
                {sent}
              </button>
            ))}
          </div>
        </div>

        <div data-slot="writing-recall-bar" className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card p-2.5 text-xs">
          <select
            aria-label="按章节标签召回"
            data-slot="writing-filter-section"
            value={sectionTag}
            onChange={(e) => setSectionTag(e.target.value as ResearchTextSectionTag | "all")}
            className="h-7 rounded-md border border-border bg-background px-2 outline-none"
          >
            <option value="all">全部章节</option>
            {SECTION_TAGS.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
          <select
            aria-label="按写作意图召回"
            data-slot="writing-filter-intent"
            value={intentTag}
            onChange={(e) => setIntentTag(e.target.value as ResearchTextIntentTag | "all")}
            className="h-7 rounded-md border border-border bg-background px-2 outline-none"
          >
            <option value="all">全部写作意图</option>
            {INTENT_TAGS.map((it) => (
              <option key={it} value={it}>{it}</option>
            ))}
          </select>
          <input
            type="text"
            value={topicTag}
            onChange={(e) => setTopicTag(e.target.value)}
            placeholder="主题标签…"
            aria-label="按主题标签筛选"
            data-slot="writing-filter-topic"
            className="h-7 w-24 rounded-md border border-border bg-background px-2 outline-none"
          />
          <input
            type="search"
            value={queryText}
            onChange={(e) => setQueryText(e.target.value)}
            placeholder="关键词…"
            aria-label="按关键词召回原句"
            data-slot="writing-filter-query"
            className="h-7 min-w-24 flex-1 rounded-md border border-border bg-background px-2 outline-none"
          />
          <Button type="button" variant="default" size="xs" data-slot="writing-recall-btn" onClick={() => void handleTagRecall()}>
            <SearchIcon aria-hidden />
            召回原句
          </Button>
        </div>
      </div>

      <aside
        data-slot="writing-reference-pane"
        aria-label="参考原句与句级溯源"
        className="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-muted/20 p-3"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
            <SparklesIcon className="size-3.5 text-primary" aria-hidden />
            参考原句对照（{recalledEntries.length}）
          </span>
          {activeDraftSentence ? (
            <span className="truncate text-xs text-muted-foreground">已定位当前草稿句</span>
          ) : null}
        </div>
        {activeDraftSentence ? (
          <p className="rounded-lg border border-border/60 bg-card px-2.5 py-2 text-xs/relaxed text-foreground">
            <span className="font-medium text-muted-foreground">当前对照句：</span>
            {activeDraftSentence}
          </p>
        ) : null}
        <div className="flex flex-col gap-2.5 overflow-y-auto">
          {recalledEntries.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border p-4 text-xs text-muted-foreground">
              暂无匹配的参考原句。可调整三层标签或先在「论文库」精读提炼学术表达。
            </p>
          ) : (
            recalledEntries.map((entry) => <SentenceDetailCard key={entry.entryId} entry={entry} />)
          )}
        </div>
      </aside>
    </div>
  )
}
