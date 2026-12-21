"use client"

import * as React from "react"
import { ArrowLeftIcon, BookOpenTextIcon, FileWarningIcon } from "lucide-react"

import { Button } from "../../../ui/button.tsx"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "../../../ui/empty.tsx"
import { Input } from "../../../ui/input.tsx"
import { cn } from "../../../lib/utils.ts"
import { StageTabs } from "./research-reading.tsx"
import {
  FieldRows,
  MetricStrip,
  Panel,
  Pipeline,
  RecordBar,
  RecordBody,
  RecordTitle,
} from "./research-surface.tsx"
import type { ResearchDetailTab, ResearchPaperBody } from "./research-types.ts"

const LEVELS = [
  { id: "full", label: "全文" },
  { id: "excerpt", label: "摘要摘录" },
  { id: "outline", label: "大纲" },
  { id: "window", label: "分段阅读" },
] as const

type ReadLevel = (typeof LEVELS)[number]["id"]

const WINDOW = 8

function PaperCard({
  tab,
  body,
  title,
  onTitle,
  onRead,
  onCopy,
  copied,
}: {
  tab: ResearchDetailTab
  body: ResearchPaperBody
  title: string
  onTitle: (value: string) => void
  onRead: () => void
  onCopy: () => void
  copied: boolean
}) {
  const [editing, setEditing] = React.useState(false)
  const [draft, setDraft] = React.useState(title)
  const year = body.year !== undefined ? String(body.year) : "—"
  const lineCount = body.lines?.length

  return (
    <div data-slot="research-paper-card" className="flex flex-col gap-5">
      <RecordTitle
        eyebrow="论文资料卡"
        title={
          editing ? (
            <Input
              aria-label="标题"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onBlur={() => {
                const next = draft.trim()
                if (next !== "") onTitle(next)
                setEditing(false)
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") event.currentTarget.blur()
              }}
              autoFocus
            />
          ) : (
            <button
              type="button"
              className="text-left text-xl font-semibold tracking-tight break-words outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
              onClick={() => {
                setDraft(title)
                setEditing(true)
              }}
            >
              {title}
            </button>
          )
        }
        meta={`${body.authors}${body.year !== undefined ? ` (${body.year})` : ""}`}
      />
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" onClick={onRead}>
          <BookOpenTextIcon />
          全文阅读
        </Button>
        {tab.citation !== undefined ? (
          <Button type="button" size="sm" variant="outline" onClick={onCopy}>
            {copied ? "已复制" : "复制引用"}
          </Button>
        ) : null}
      </div>
      <Pipeline steps={body.steps} />
      <MetricStrip
        items={[
          { label: "年份", value: year },
          { label: "解析行", value: lineCount !== undefined ? String(lineCount) : "无全文" },
          { label: "栏目", value: String(body.sections.length) },
          {
            label: "进度",
            value: body.steps.find((step) => step.state === "current")?.label ?? "完成",
          },
        ]}
      />
      <div className="grid gap-4">
        {body.sections.map((section) => (
          <Panel key={section.id} title={section.title}>
            {section.fields !== undefined && section.fields.length > 0 ? (
              <FieldRows rows={section.fields} />
            ) : null}
            {section.text !== undefined ? <p className="text-sm/7 break-words">{section.text}</p> : null}
            {section.text === undefined && (section.fields === undefined || section.fields.length === 0) ? (
              <p className="text-sm text-muted-foreground">{section.emptyText ?? "这一栏还没有内容。"}</p>
            ) : null}
          </Panel>
        ))}
      </div>
    </div>
  )
}

function Reader({
  body,
  focusLine,
  onBack,
}: {
  body: ResearchPaperBody
  focusLine: number | undefined
  onBack: () => void
}) {
  const [level, setLevel] = React.useState<ReadLevel>("full")
  const [windowStart, setWindowStart] = React.useState(0)
  const [localLine, setLocalLine] = React.useState(focusLine)
  const [notice, setNotice] = React.useState("")
  const focusRef = React.useRef<HTMLParagraphElement | null>(null)
  const lines = body.lines ?? []
  const missing = lines.length === 0

  React.useEffect(() => {
    setLevel("full")
    setWindowStart(0)
    setLocalLine(focusLine)
  }, [focusLine])

  React.useEffect(() => {
    focusRef.current?.scrollIntoView({ block: "center" })
  }, [localLine, level, windowStart])

  const windowLines = lines.slice(windowStart, windowStart + WINDOW)
  const headingLines = React.useMemo(
    () => new Set((body.outline ?? []).map((item) => item.line)),
    [body.outline]
  )

  return (
    <div data-slot="research-paper-reader" className="flex flex-col">
      <RecordBar
        aside={
          <Button type="button" size="xs" variant="ghost" onClick={onBack}>
            <ArrowLeftIcon strokeWidth={1.5} className="size-3.5" aria-hidden />
            资料卡
          </Button>
        }
      >
        <StageTabs label="阅读层级" value={level} options={LEVELS} onChange={setLevel} />
      </RecordBar>
      <RecordBody reading>
        {missing ? (
          <Empty className="border border-dashed bg-card">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <FileWarningIcon strokeWidth={1.5} />
              </EmptyMedia>
              <EmptyTitle>这篇论文还没有全文</EmptyTitle>
              <EmptyDescription>
                题录已经登记，解析稿里还没有可定位的行。
                {focusLine !== undefined ? ` 定位不到第 ${focusLine} 行。` : ""}
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <div className="flex flex-wrap justify-center gap-2">
                <Button type="button" size="sm" onClick={() => setNotice("获取全文尚未接通。")}>
                  获取全文
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setNotice("关联本地 PDF 尚未接通。")}
                >
                  关联本地 PDF
                </Button>
              </div>
              {notice !== "" ? (
                <p role="status" className="text-xs text-muted-foreground">
                  {notice}
                </p>
              ) : null}
            </EmptyContent>
          </Empty>
        ) : (
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between border-b border-border/50 pb-2 text-xs text-muted-foreground">
              <span>结构化解析稿</span>
              <span className="tabular-nums">{lines.length} 行</span>
            </div>
            {level === "excerpt" ? (
              <p className="rounded-lg bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground">
                以下为原文摘录，未经模型总结。
              </p>
            ) : null}
            {level === "outline" ? (
              <ul className="flex flex-col divide-y divide-border/40">
                {(body.outline ?? []).map((item) => (
                  <li key={item.title}>
                    <button
                      type="button"
                      className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-md px-2 py-2.5 text-left text-sm text-foreground transition-colors hover:bg-muted/50"
                      onClick={() => {
                        setLocalLine(item.line)
                        setLevel("full")
                      }}
                    >
                      <span className="font-medium">{item.title}</span>
                      <span className="font-mono text-xs text-muted-foreground tabular-nums">L{item.line}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <div aria-label="论文正文" className="flex flex-col gap-1 font-sans">
                {(level === "window" ? windowLines : level === "excerpt" ? body.excerpt ?? lines.slice(0, 4) : lines).map(
                  (line, index) => {
                    const number =
                      level === "window" ? windowStart + index + 1 : index + 1
                    const active = level === "full" && number === localLine
                    const trimmed = line.trim()
                    const isBlank = trimmed === ""
                    const isHeading =
                      headingLines.has(number) ||
                      (!isBlank && trimmed.length <= 16 && !/[。，；：.,;:!?]$/.test(trimmed))
                    if (isBlank) {
                      return <div key={number} data-line={number} className="h-2.5" aria-hidden />
                    }
                    return (
                      <p
                        key={number}
                        ref={active ? focusRef : undefined}
                        data-line={number}
                        data-active={active ? "true" : undefined}
                        className={cn(
                          "group/line grid grid-cols-[1.5rem_1fr] items-baseline gap-3 rounded-md px-2 py-1 transition-colors",
                          isHeading && "mt-2 first:mt-0",
                          active
                            ? "border-l-2 border-info bg-info/10 text-foreground"
                            : "hover:bg-muted/35"
                        )}
                      >
                        <span className="text-right font-mono text-2xs text-muted-foreground/35 transition-colors tabular-nums group-hover/line:text-muted-foreground">
                          {number}
                        </span>
                        <span
                          className={cn(
                            "break-words whitespace-pre-wrap",
                            isHeading
                              ? "pt-1 text-base font-semibold tracking-tight text-foreground"
                              : "text-sm/7 text-foreground/90"
                          )}
                        >
                          {line}
                        </span>
                      </p>
                    )
                  }
                )}
              </div>
            )}
            {level === "window" ? (
              <div className="flex gap-2 border-t px-4 py-3">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={windowStart === 0}
                  onClick={() => setWindowStart((value) => Math.max(0, value - WINDOW))}
                >
                  上一段
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={windowStart + WINDOW >= lines.length}
                  onClick={() => setWindowStart((value) => value + WINDOW)}
                >
                  下一段
                </Button>
              </div>
            ) : null}
          </div>
        )}
      </RecordBody>
    </div>
  )
}

export function PaperDetail({ tab }: { tab: ResearchDetailTab }) {
  const body = tab.paper
  const [title, setTitle] = React.useState(tab.title)
  const [view, setView] = React.useState<"card" | "reader">(
    body?.initialView === "reader" ? "reader" : "card"
  )
  const [copied, setCopied] = React.useState(false)

  React.useEffect(() => {
    if (body?.initialView === "reader") setView("reader")
    else if (body?.initialView === "card") setView("card")
  }, [body?.initialView, body?.focusLine])

  if (body === undefined) {
    return (
      <Empty>
        <EmptyHeader>
          <EmptyTitle>这篇论文还没有资料卡</EmptyTitle>
          <EmptyDescription>文献服务还没有把题录交给这个页签。</EmptyDescription>
        </EmptyHeader>
      </Empty>
    )
  }

  const copy = () => {
    const text = tab.citation
    if (text === undefined || navigator.clipboard === undefined) return
    void navigator.clipboard.writeText(text).then(
      () => setCopied(true),
      () => setCopied(false)
    )
  }

  if (view === "reader") {
    return (
      <article className="flex h-full min-h-0 flex-col" data-slot="research-paper-detail">
        <Reader body={body} focusLine={body.focusLine} onBack={() => setView("card")} />
      </article>
    )
  }

  return (
    <article className="flex h-full min-h-0 flex-col" data-slot="research-paper-detail">
      <RecordBody>
        <PaperCard
          tab={tab}
          body={body}
          title={title}
          onTitle={setTitle}
          onRead={() => setView("reader")}
          onCopy={copy}
          copied={copied}
        />
      </RecordBody>
    </article>
  )
}
