"use client"

import * as React from "react"
import { BarChart3Icon, DatabaseIcon, UnplugIcon } from "lucide-react"

import { Alert, AlertDescription, AlertTitle } from "../../../ui/alert.tsx"
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "../../../ui/item.tsx"
import { RichText, StageTabs } from "./research-reading.tsx"
import { Panel, RecordBar, RecordBody, RecordTitle } from "./research-surface.tsx"
import type { ResearchDetailTab } from "./research-types.ts"

const TABS = [
  { id: "plan", label: "方案" },
  { id: "process", label: "过程" },
  { id: "result", label: "结果" },
] as const

export function ExperimentDetail({
  tab,
  onOpen,
}: {
  tab: ResearchDetailTab
  onOpen: (address: string) => void
}) {
  const body = tab.experiment
  const [view, setView] = React.useState<(typeof TABS)[number]["id"]>("plan")
  if (body === undefined) {
    return <p className="p-4 text-sm text-muted-foreground">还没有实验。</p>
  }
  return (
    <article data-slot="research-experiment-detail" className="flex h-full min-h-0 flex-col">
      <RecordBar>
        <StageTabs label="实验阶段" value={view} options={TABS} onChange={setView} />
      </RecordBar>
      <RecordBody reading>
        <RecordTitle title={tab.title} eyebrow="实验" />
        {view === "plan" ? (
          <Panel title="方案">
            <p className="text-sm/7 break-words">
              <RichText text={body.plan} cites={body.cites} onOpen={onOpen} />
            </p>
          </Panel>
        ) : null}
        {view === "process" ? (
          body.records.length === 0 ? (
            <p className="text-sm text-muted-foreground">{body.processNote ?? "还没有过程记录。"}</p>
          ) : (
            <div className="flex flex-col gap-4">
              {body.processNote !== undefined ? (
                <Alert>
                  <UnplugIcon />
                  <AlertTitle>过程记录</AlertTitle>
                  <AlertDescription>{body.processNote}</AlertDescription>
                </Alert>
              ) : null}
              <ol className="flex flex-col">
                {body.records.map((record, index) => (
                  <li key={record.id} className="relative flex gap-4 pb-5 last:pb-0">
                    <div className="flex w-4 shrink-0 flex-col items-center">
                      <span className="mt-1 size-2.5 rounded-full bg-primary" />
                      {index < body.records.length - 1 ? (
                        <span className="mt-1 w-px flex-1 bg-border" />
                      ) : null}
                    </div>
                    <div className="min-w-0 flex-1 rounded-lg border bg-card px-4 py-3">
                      <p className="font-mono text-xs text-muted-foreground tabular-nums">{record.time}</p>
                      <p className="text-sm font-medium">{record.title}</p>
                      <p className="text-sm text-muted-foreground">{record.detail}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          )
        ) : null}
        {view === "result" ? (
          <div className="flex flex-col gap-4">
            <Panel title="结果">
              <p className="text-sm/7 break-words">
                <RichText text={body.result} cites={body.cites} onOpen={onOpen} />
              </p>
            </Panel>
            <section className="flex flex-col gap-2" aria-label="关联的图表和数据集">
              <h3 className="text-sm font-medium">关联的图表和数据集</h3>
              {body.links.length === 0 ? (
                <p className="text-sm text-muted-foreground">还没有关联图表或数据集。</p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {body.links.map((link) => (
                    <li key={link.id}>
                      <Item variant="outline" size="sm" asChild>
                        <button
                          type="button"
                          onClick={() => onOpen(link.address)}
                          className="w-full cursor-pointer text-left"
                        >
                          <ItemMedia variant="icon">
                            {link.kind === "chart" ? <BarChart3Icon aria-hidden /> : <DatabaseIcon aria-hidden />}
                          </ItemMedia>
                          <ItemContent>
                            <ItemTitle>{link.title}</ItemTitle>
                            <ItemDescription>
                              {link.kind === "chart" ? "图表" : "数据集"}
                              {link.note !== undefined ? ` · ${link.note}` : ""}
                            </ItemDescription>
                          </ItemContent>
                        </button>
                      </Item>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        ) : null}
      </RecordBody>
    </article>
  )
}
