"use client"

import * as React from "react"

import { RichText, StageTabs } from "./research-reading.tsx"
import { Panel, RecordBar, RecordBody, RecordTitle, ScoreBars } from "./research-surface.tsx"
import type { ResearchDetailTab } from "./research-types.ts"

const TABS = [
  { id: "score", label: "打分" },
  { id: "content", label: "内容" },
] as const

function formatScore(value: number | null, digits = 1): string {
  return value === null || !Number.isFinite(value) ? "未评分" : value.toFixed(digits)
}

export function IdeaDetail({
  tab,
  onOpen,
}: {
  tab: ResearchDetailTab
  onOpen: (address: string) => void
}) {
  const body = tab.idea
  const [view, setView] = React.useState<(typeof TABS)[number]["id"]>("score")
  if (body === undefined) {
    return <p className="p-4 text-sm text-muted-foreground">还没有 Idea。</p>
  }
  return (
    <article data-slot="research-idea-detail" className="flex h-full min-h-0 flex-col">
      <RecordBar>
        <StageTabs label="Idea 详情" value={view} options={TABS} onChange={setView} />
      </RecordBar>
      <RecordBody reading>
        <RecordTitle title={tab.title} eyebrow="选题" />
        {view === "score" ? (
          <div className="flex flex-col gap-5">
            <section className="flex items-end justify-between gap-4 rounded-lg border bg-card px-5 py-4">
              <div>
                <p className="text-xs text-muted-foreground">综合</p>
                <p className="font-mono text-4xl font-semibold tabular-nums tracking-tight">
                  {formatScore(body.overall, 2)}
                  <span className="ml-2 text-base font-normal text-muted-foreground">/ 10</span>
                </p>
              </div>
              <p className="max-w-xs text-right text-xs text-muted-foreground">四维等权平均</p>
            </section>
            <Panel title="四个维度">
              <ScoreBars rows={body.scores} />
            </Panel>
            <Panel title="评分原因">
              {body.reason !== undefined && body.reason.trim() !== "" ? (
                <p className="text-sm/7 break-words">{body.reason}</p>
              ) : (
                <p className="text-sm text-muted-foreground">还没有评分原因。</p>
              )}
            </Panel>
          </div>
        ) : (
          <Panel title="内容">
            {body.content.trim() === "" ? (
              <p className="text-sm text-muted-foreground">还没有内容。</p>
            ) : (
              <p className="text-base/7 break-words">
                <RichText text={body.content} cites={body.cites} onOpen={onOpen} />
              </p>
            )}
          </Panel>
        )}
      </RecordBody>
    </article>
  )
}
