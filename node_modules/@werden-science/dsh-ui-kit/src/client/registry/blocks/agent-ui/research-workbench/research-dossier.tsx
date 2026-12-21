"use client"

import { FolderOpenIcon, TagsIcon } from "lucide-react"

import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "../../../ui/empty.tsx"

import type { ResearchDossierProps } from "./research-types.ts"

function ResearchDossier({ headline, interests, topics }: ResearchDossierProps) {
  return (
    <section
      data-slot="research-dossier"
      aria-label="科研档案"
      className="@container/dossier flex min-h-0 w-full min-w-0 flex-1 flex-col overflow-y-auto bg-background text-foreground"
    >
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-8 px-4 py-8">
        <div className="flex flex-col gap-2">
          <h1 className="text-xl font-semibold tracking-tight">科研档案</h1>
          <p className="text-sm/relaxed text-muted-foreground">{headline}</p>
        </div>

        <div className="flex min-w-0 flex-col gap-3">
          <h2 className="text-sm font-medium">研究兴趣</h2>
          {interests.length === 0 ? (
            <Empty className="border p-4 md:p-6">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <TagsIcon />
                </EmptyMedia>
                <EmptyTitle className="text-base">还没有记录兴趣</EmptyTitle>
                <EmptyDescription>
                  随着课题推进，研究兴趣会汇总到这里。
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <ul className="flex min-w-0 flex-wrap gap-2">
              {interests.map((interest) => (
                <li
                  key={interest}
                  className="max-w-full list-none truncate rounded-full bg-primary/15 px-3 py-1 text-sm text-primary"
                >
                  {interest}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex min-w-0 flex-col gap-3">
          <h2 className="text-sm font-medium">代表课题</h2>
          {topics.length === 0 ? (
            <Empty className="border p-4 md:p-6">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <FolderOpenIcon />
                </EmptyMedia>
                <EmptyTitle className="text-base">还没有课题</EmptyTitle>
                <EmptyDescription>
                  开始第一个课题后，会在这里留下记录。
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <ul className="flex flex-col gap-3">
              {topics.map((topic) => (
                <li
                  key={topic.id}
                  data-slot="research-dossier-topic"
                  className="flex min-w-0 flex-col gap-1 rounded-xl border bg-card p-4 text-card-foreground"
                >
                  <span className="truncate text-sm font-medium">
                    {topic.title}
                  </span>
                  <span className="line-clamp-3 text-xs text-muted-foreground">
                    {topic.summary}
                  </span>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {topic.nodes.length} 个节点
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  )
}

export { ResearchDossier }
