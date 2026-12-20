"use client"

import { BookOpenIcon } from "lucide-react"

import { Button } from "../../../ui/button.tsx"
import { Empty, EmptyTitle } from "../../../ui/empty.tsx"
import type { LibraryData } from "./library-contract.ts"
import { filterSentences } from "./library-filters.ts"

export function DerivedLibrary({
  data,
  view,
  query,
  section,
  intent,
}: {
  data: LibraryData
  view: "sentences" | "experiments"
  query: string
  section: string
  intent: string
}) {
  if (view === "sentences") {
    const items = filterSentences(
      data.sentences ?? [],
      section,
      intent,
      data.onSearch ? "" : query,
    )
    if (!items.length)
      return (
        <Empty>
          <EmptyTitle>没有匹配的原句</EmptyTitle>
        </Empty>
      )
    return (
      <div
        data-slot="sentence-library"
        className="grid gap-3 @2xl/library:grid-cols-2"
      >
        {items.map((item) => (
          <article
            key={item.id}
            className="flex min-w-0 flex-col justify-between gap-3 rounded-xl border border-border/75 bg-card p-4 text-card-foreground transition-colors hover:border-border"
          >
            <div className="space-y-2.5">
              <div className="flex min-w-0 items-center justify-between gap-2 text-xs">
                {item.section ? (
                  <span className="shrink-0 rounded-md bg-muted/75 px-1.5 py-0.5 font-medium text-foreground/80">
                    {item.section}
                  </span>
                ) : (
                  <span />
                )}
                {item.intent ? (
                  <span className="truncate text-muted-foreground">{item.intent}</span>
                ) : null}
              </div>
              <blockquote
                className="line-clamp-5 border-l-2 border-primary/25 pl-3 break-words text-sm/relaxed text-foreground/95"
                title={item.text}
              >
                {item.text}
              </blockquote>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/50 pt-2.5">
              <span
                className="inline-flex min-w-0 flex-1 items-center gap-1.5 text-xs text-muted-foreground"
                title={item.source}
              >
                <BookOpenIcon aria-hidden strokeWidth={1.5} className="size-3.5 shrink-0" />
                <span className="truncate">{item.source}</span>
              </span>
              <div className="flex shrink-0 items-center gap-1">
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={!data.onOpenSentence}
                  onClick={() => data.onOpenSentence?.(item.id)}
                >
                  定位原文
                </Button>
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={!data.onUseSentence}
                  onClick={() => data.onUseSentence?.(item.id)}
                >
                  送入写作
                </Button>
                {data.onAskAsset ? (
                  <Button
                    size="xs"
                    variant="ghost"
                    data-slot="sentence-send-dialogue"
                    onClick={() => data.onAskAsset?.("sentence", item.id)}
                  >
                    送入对话
                  </Button>
                ) : null}
              </div>
            </div>
          </article>
        ))}
      </div>
    )
  }
  const needle = query.trim().toLowerCase()
  const metrics = (data.experiments ?? []).filter(
    (m) =>
      data.onSearch ||
      `${m.title} ${m.value} ${m.source}`.toLowerCase().includes(needle),
  )
  if (!metrics.length)
    return (
      <Empty>
        <EmptyTitle>没有匹配的实验指标</EmptyTitle>
      </Empty>
    )
  return (
    <div
      data-slot="experiment-library"
      className="grid gap-3 @2xl/library:grid-cols-2"
    >
      {metrics.map((m) => (
        <article
          key={m.id}
          className="flex min-w-0 flex-col justify-between gap-2.5 rounded-xl border border-border/75 bg-card p-4 transition-colors hover:border-border"
        >
          <div className="space-y-1">
            <h3 className="truncate text-xs font-medium text-muted-foreground" title={m.title}>
              {m.title}
            </h3>
            <p className="break-words text-xl font-semibold tracking-tight tabular-nums text-foreground">
              {m.value}
            </p>
          </div>
          <div className="flex items-center justify-between gap-2 border-t border-border/50 pt-2">
            <p
              className="min-w-0 flex-1 truncate text-xs text-muted-foreground"
              title={m.source}
            >
              {m.source}
            </p>
            <div className="flex shrink-0 items-center gap-1">
              <Button
                size="xs"
                variant="ghost"
                disabled={!data.onOpenExperiment}
                onClick={() => data.onOpenExperiment?.(m.id)}
              >
                查看出处
              </Button>
              {data.onAskAsset ? (
                <Button
                  size="xs"
                  variant="ghost"
                  data-slot="metric-send-dialogue"
                  onClick={() => data.onAskAsset?.("experiment", m.id)}
                >
                  送入对话
                </Button>
              ) : null}
            </div>
          </div>
        </article>
      ))}
    </div>
  )
}
