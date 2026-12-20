"use client"

import * as React from "react"
import { BookOpenIcon, FileWarningIcon, Link2OffIcon } from "lucide-react"

import { Badge } from "../../../ui/badge.tsx"
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "../../../ui/item.tsx"
import { cn } from "../../../lib/utils.ts"
import { ProseBlock, StageTabs } from "./research-reading.tsx"
import { RecordBar, RecordBody, RecordTitle } from "./research-surface.tsx"
import type { ResearchDetailTab, ResearchSurveyReference } from "./research-types.ts"

const TABS = [
  { id: "report", label: "报告" },
  { id: "references", label: "文献列表" },
] as const

function referenceLabel(state: ResearchSurveyReference["state"]): string {
  switch (state) {
    case "in-library":
      return "在库"
    case "missing":
      return "题录缺失"
    case "unresolved":
      return "暂时对不上"
    default: {
      const unreachable: never = state
      return unreachable
    }
  }
}

function referenceVariant(
  state: ResearchSurveyReference["state"]
): "secondary" | "outline" | "destructive" {
  switch (state) {
    case "in-library":
      return "secondary"
    case "missing":
      return "outline"
    case "unresolved":
      return "destructive"
    default: {
      const unreachable: never = state
      return unreachable
    }
  }
}

function referenceIcon(state: ResearchSurveyReference["state"]) {
  switch (state) {
    case "in-library":
      return BookOpenIcon
    case "missing":
      return FileWarningIcon
    case "unresolved":
      return Link2OffIcon
    default: {
      const unreachable: never = state
      return unreachable
    }
  }
}

export function SurveyDetail({
  tab,
  onOpen,
}: {
  tab: ResearchDetailTab
  onOpen: (address: string) => void
}) {
  const body = tab.survey
  const [view, setView] = React.useState<(typeof TABS)[number]["id"]>("report")

  if (body === undefined) {
    return <p className="p-4 text-sm text-muted-foreground">还没有调研正文。</p>
  }

  return (
    <article data-slot="research-survey-detail" className="@container/report flex h-full min-h-0 flex-col">
      <RecordBar>
        <StageTabs label="调研详情视图" value={view} options={TABS} onChange={setView} />
      </RecordBar>
      <RecordBody>
        <RecordTitle
          title={tab.title}
          badge={body.statusLabel}
          meta={`${body.references.length} 篇文献${body.updatedLabel !== undefined ? ` · 更新于 ${body.updatedLabel}` : ""}`}
        />
        {view === "report" ? (
          body.sections.length === 0 ? (
            <p className="text-sm text-muted-foreground">还没有正文。</p>
          ) : (
            <div className="flex flex-col gap-6 @min-[560px]/report:grid @min-[560px]/report:grid-cols-[9rem_1fr]">
              <nav aria-label="大纲" className="flex flex-col gap-1">
                {body.sections.map((section) => (
                  <button
                    key={section.id}
                    type="button"
                    onClick={() =>
                      document.getElementById(`survey-${section.id}`)?.scrollIntoView({ block: "start" })
                    }
                    className={cn(
                      "truncate rounded-md px-2 py-1.5 text-left text-sm text-muted-foreground hover:bg-muted hover:text-foreground",
                      section.level === 2 && "pl-4 text-xs"
                    )}
                  >
                    {section.title}
                  </button>
                ))}
              </nav>
              <div className="flex min-w-0 flex-col gap-8">
                {body.sections.map((section) => (
                  <section key={section.id} id={`survey-${section.id}`} className="flex flex-col gap-3">
                    <h3 className="text-base font-semibold tracking-tight">{section.title}</h3>
                    <ProseBlock paragraphs={section.paragraphs} cites={body.cites} onOpen={onOpen} />
                  </section>
                ))}
              </div>
            </div>
          )
        ) : (
          <ul className="flex flex-col gap-2">
            {body.references.map((item, index) => {
              const Icon = referenceIcon(item.state)
              return (
                <li key={item.id}>
                  <Item variant="outline" size="sm" asChild>
                    <button
                      type="button"
                      disabled={item.address === undefined}
                      onClick={() => {
                        if (item.address !== undefined) onOpen(item.address)
                      }}
                      data-ref-state={item.state}
                      className="w-full cursor-pointer text-left disabled:cursor-default disabled:opacity-70"
                    >
                      <ItemMedia variant="icon">
                        <Icon aria-hidden />
                      </ItemMedia>
                      <ItemContent>
                        <ItemTitle>
                          <span className="font-mono text-xs text-muted-foreground tabular-nums">
                            [{index + 1}]
                          </span>
                          {item.title}
                        </ItemTitle>
                        <ItemDescription>
                          {[item.meta, item.note].filter((part) => part !== undefined).join(" · ")}
                        </ItemDescription>
                      </ItemContent>
                      <Badge variant={referenceVariant(item.state)}>{referenceLabel(item.state)}</Badge>
                    </button>
                  </Item>
                </li>
              )
            })}
          </ul>
        )}
      </RecordBody>
    </article>
  )
}
