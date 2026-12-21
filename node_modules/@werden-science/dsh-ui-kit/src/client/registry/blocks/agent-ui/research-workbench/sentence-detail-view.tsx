"use client"

import * as React from "react"
import { BookOpenCheckIcon, CheckIcon, CopyIcon, FileTextIcon, TagIcon } from "lucide-react"
import { cn } from "../../../lib/utils.ts"
import { Button } from "../../../ui/button.tsx"
import type {
  ResearchDetailTab,
  ResearchProvenanceStatus,
  ResearchTextMaterialEntry,
} from "./research-types.ts"

function provenanceBadge(status: ResearchProvenanceStatus): { label: string; cls: string } {
  switch (status) {
    case "live":
      return { label: "实时原文锚定", cls: "bg-success/15 text-foreground" }
    case "stale":
      return { label: "版次已更新", cls: "bg-warning/15 text-foreground" }
    case "unanchored":
      return { label: "未锚定记录", cls: "bg-muted text-muted-foreground" }
    default: {
      const unreachable: never = status
      return unreachable
    }
  }
}

export function SentenceDetailCard({
  entry,
  highlighted = false,
  charStart,
  charEnd,
}: {
  entry: ResearchTextMaterialEntry
  highlighted?: boolean
  charStart?: number
  charEnd?: number
}) {
  const [lang, setLang] = React.useState<"en" | "zh">("en")
  const [copied, setCopied] = React.useState(false)

  React.useEffect(() => {
    setLang("en")
    setCopied(false)
  }, [entry.entryId])

  const statusMeta = provenanceBadge(entry.provenanceStatus)
  const resolvedStart = entry.charStart ?? charStart
  const resolvedEnd = entry.charEnd ?? charEnd
  const displayQuote =
    lang === "en"
      ? entry.originalText
      : entry.zhTranslation.trim() || "（暂未生成中文翻译，请切换原句查看）"

  const copyQuote = () => {
    if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) return
    void navigator.clipboard.writeText(entry.originalText).then(
      () => setCopied(true),
      () => setCopied(false)
    )
  }

  return (
    <article
      data-slot="sentence-detail-card"
      data-entry-id={entry.entryId}
      data-active-lang={lang}
      className={cn(
        "flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-3.5 text-card-foreground",
        highlighted ? "border-primary/60 shadow-xs" : "border-border/80"
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          role="group"
          aria-label="原句与中文切换"
          data-slot="sentence-lang-toggle"
          className="inline-flex items-center rounded-full border border-border bg-muted p-0.5"
        >
          {(
            [
              { key: "en", label: "原句" },
              { key: "zh", label: "中文" },
            ] as const
          ).map((opt) => (
            <button
              key={opt.key}
              type="button"
              aria-pressed={lang === opt.key}
              data-sentence-lang-btn={opt.key}
              onClick={() => setLang(opt.key)}
              className={cn(
                "cursor-pointer rounded-full px-2.5 py-0.5 text-xs transition-colors",
                lang === opt.key
                  ? "bg-card font-medium text-card-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              {opt.label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", statusMeta.cls)}>
            {statusMeta.label}
          </span>
          <Button type="button" variant="ghost" size="xs" onClick={copyQuote}>
            {copied ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}
            {copied ? "已复制" : "复制原句"}
          </Button>
        </div>
      </div>

      <blockquote
        data-slot={lang === "en" ? "sentence-detail-original" : "sentence-detail-zh"}
        className="rounded-lg border border-border/60 bg-background px-3 py-2.5 text-sm/relaxed break-words text-foreground"
      >
        {displayQuote}
      </blockquote>

      {lang === "en" && entry.zhTranslation.trim() ? (
        <p className="text-xs/relaxed break-words text-muted-foreground">
          中文释义：{entry.zhTranslation}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        <TagIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <span data-slot="sentence-section-tag" className="rounded-md bg-secondary px-2 py-0.5 font-medium text-secondary-foreground">
          {entry.sectionTag}
        </span>
        <span data-slot="sentence-intent-tag" className="rounded-md bg-primary/15 px-2 py-0.5 font-medium text-foreground">
          {entry.intentTag}
        </span>
        {entry.topicTags.map((tag) => (
          <span key={tag} data-slot="sentence-topic-tag" className="rounded-full border border-border px-2 py-0.5 text-muted-foreground">
            #{tag}
          </span>
        ))}
      </div>

      <dl
        data-slot="sentence-provenance-meta"
        className="grid grid-cols-1 gap-1.5 rounded-lg bg-muted/40 p-2.5 text-xs text-muted-foreground"
      >
        <div className="flex min-w-0 items-center justify-between gap-2">
          <dt className="inline-flex shrink-0 items-center gap-1">
            <FileTextIcon className="size-3.5" aria-hidden />
            来源论文
          </dt>
          <dd className="min-w-0 truncate font-medium text-foreground">
            {entry.paperTitle || entry.paperId || "外部快录文献"}
          </dd>
        </div>
        <div className="flex min-w-0 items-center justify-between gap-2">
          <dt className="shrink-0">页码与偏移</dt>
          <dd className="font-mono text-foreground tabular-nums">
            {entry.page !== null ? `P.${entry.page}` : "页码未定"}
            {resolvedStart !== undefined && resolvedEnd !== undefined
              ? ` · ${resolvedStart}–${resolvedEnd}`
              : ""}
          </dd>
        </div>
        <div className="flex min-w-0 items-center justify-between gap-2">
          <dt className="inline-flex shrink-0 items-center gap-1">
            <BookOpenCheckIcon className="size-3.5" aria-hidden />
            校验摘要
          </dt>
          <dd
            title={entry.documentChecksum || entry.sentenceId}
            className="min-w-0 truncate font-mono text-foreground"
          >
            {entry.documentChecksum
              ? `${entry.documentChecksum.slice(0, 12)}…`
              : entry.sentenceId || "unanchored"}
          </dd>
        </div>
      </dl>
    </article>
  )
}

export function SentenceDetailView({ tab }: { tab: ResearchDetailTab }) {
  const payload = tab.sentenceDetail
  if (!payload || payload.entries.length === 0) {
    return (
      <div data-slot="sentence-detail-view" className="flex flex-col gap-3 p-4 text-sm text-muted-foreground">
        <p>暂无句级原文锚点详情。请在「论文库」精读视图中点击带虚线的句子，或点击实验条目溯源胶囊。</p>
      </div>
    )
  }

  return (
    <div data-slot="sentence-detail-view" className="flex min-w-0 flex-col gap-3 p-4">
      <header className="flex min-w-0 flex-col gap-1.5">
        <span className="text-xs font-medium text-muted-foreground">句级原文溯源</span>
        <h2 className="text-base/snug font-semibold break-words text-foreground">{payload.title || tab.title}</h2>
        {payload.draftSentence ? (
          <p className="rounded-lg border border-border/60 bg-muted/35 px-2.5 py-2 text-xs/relaxed break-words text-foreground">
            <span className="font-medium text-muted-foreground">当前写作句：</span>
            {payload.draftSentence}
          </p>
        ) : null}
      </header>
      <div className="flex min-w-0 flex-col gap-3">
        {payload.entries.map((entry) => (
          <SentenceDetailCard
            key={entry.entryId}
            entry={entry}
            highlighted={entry.entryId === payload.activeEntryId}
            {...(payload.charStart !== undefined ? { charStart: payload.charStart } : {})}
            {...(payload.charEnd !== undefined ? { charEnd: payload.charEnd } : {})}
          />
        ))}
      </div>
    </div>
  )
}
