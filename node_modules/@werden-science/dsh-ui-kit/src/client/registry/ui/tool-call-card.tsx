"use client"

import * as React from "react"
import {
  ArrowUpRightIcon,
  ChevronDownIcon,
  BookOpenIcon,
  FileCode2Icon,
  FileTextIcon,
  ExternalLinkIcon,
  GlobeIcon,
  MessageCircleQuestionIcon,
  SearchIcon,
  TerminalIcon,
  WrenchIcon,
  type LucideIcon,
} from "lucide-react"

import { cn } from "../lib/utils.ts"
import { Button } from "./button.tsx"
import {
  CodeBlock,
  CodeBlockActions,
  CodeBlockContent,
  CodeBlockCopyButton,
  CodeBlockHeader,
  CodeBlockLine,
  CodeBlockTitle,
} from "./code-block.tsx"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "./collapsible.tsx"

export type ToolCallStatus =
  | "running"
  | "approval-requested"
  | "completed"
  | "denied"
  | "error"

export type ToolCallDecision = "allow-once" | "allow-session" | "deny"

export interface ToolCallDiffLine {
  text: string
  variant?: "default" | "added" | "removed" | "highlighted"
}

export type ToolCallPresentation =
  | "generic"
  | "read"
  | "search"
  | "web"
  | "command"
  | "edit"
  | "question"
  | "job"
  | "literature"

/** 线上工具名到行种类。未登记的名字走通用卡。 */
const TOOL_NAME_PRESENTATION: Record<string, ToolCallPresentation> = {
  read: "read",
  grep: "search",
  glob: "search",
  bash: "command",
  edit: "edit",
  write: "edit",
  apply_patch: "edit",
  web_search: "web",
  web_fetch: "web",
  ask_user_question: "question",
  literature_search: "literature",
  literature_read: "literature",
  literature_parse: "literature",
  literature_audit: "literature",
  job_output: "job",
  job_list: "job",
  job_kill: "job",
}

export function resolveToolPresentation(toolName: string): ToolCallPresentation {
  return TOOL_NAME_PRESENTATION[toolName] ?? "generic"
}

export interface ToolCallLiteratureHit {
  paperId?: string
  sourceId?: string
  title: string
  detail?: string
}

export interface ToolCallSearchHit {
  path: string
  line?: number
  snippet: string
}

export interface ToolCallWebResult {
  title: string
  url: string
  snippet?: string
}

export interface ToolCallQuestion {
  prompt: string
  options?: string[]
  answer?: string
}

export interface ToolCallCardProps
  extends Omit<React.ComponentProps<"div">, "title"> {
  /** 工具机器名，如 edit_file / run_command / query_db */
  toolName: string
  /** 人类可读主标题，如 "修改 session.ts 连接池超时配置" */
  title?: string
  status: ToolCallStatus
  /** 执行耗时文案，如 "420ms" */
  duration?: string
  /**
   * 展示种类。缺省时按 toolName 分发：read、grep、bash、edit、web_search、ask_user_question。
   * 未登记的名字走 generic。
   */
  presentation?: ToolCallPresentation
  /** 目标文件路径（用于 Diff 与读取视图） */
  filePath?: string
  startLine?: number
  readEndLine?: number
  readExcerpt?: string
  searchQuery?: string
  searchHits?: ToolCallSearchHit[]
  webQuery?: string
  webResults?: ToolCallWebResult[]
  /** 文献命中。展开后是标题列表，不是另一张工具卡。 */
  literatureHits?: ToolCallLiteratureHit[]
  /** 文献摘录或审计一句。 */
  literatureNote?: string
  onOpenLiterature?: (hit: ToolCallLiteratureHit) => void
  questions?: ToolCallQuestion[]
  diffLines?: ToolCallDiffLine[]
  /** 终端命令与输出（用于命令执行与审批视图） */
  command?: string
  terminalOutput?: string
  exitCode?: number
  /** 通用结构化入参 / 出参（用于 API / MCP 工具调用） */
  input?: unknown
  output?: unknown
  errorMessage?: string
  /** 默认是否展开详情面板（审批态与报错态默认展开） */
  defaultOpen?: boolean
  /** 审批闸门回调：拒绝 / 允许一次 / 本会话始终允许 */
  allowSession?: boolean
  onDecision?: (decision: ToolCallDecision) => void
  /** 子会话入口。放在工具行尾，不另起卡片。 */
  onOpenSession?: () => void
}

function formatJsonValue(value: unknown): string {
  if (typeof value === "string") return value
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return String(value)
  }
}

function presentationIcon(presentation: ToolCallPresentation): LucideIcon {
  switch (presentation) {
    case "read":
      return FileTextIcon
    case "search":
      return SearchIcon
    case "web":
      return GlobeIcon
    case "command":
      return TerminalIcon
    case "edit":
      return FileCode2Icon
    case "question":
      return MessageCircleQuestionIcon
    case "job":
      return TerminalIcon
    case "literature":
      return BookOpenIcon
    case "generic":
      return WrenchIcon
    default: {
      const unhandled: never = presentation
      return unhandled
    }
  }
}

function DiffPreview({
  filePath,
  toolName,
  startLine,
  diffLines,
}: {
  filePath?: string
  toolName: string
  startLine: number
  diffLines: ToolCallDiffLine[]
}) {
  return (
    <CodeBlock size="sm" className="my-1 ml-1">
      <CodeBlockHeader>
        <CodeBlockTitle>
          <FileCode2Icon />
          <span>{filePath ?? toolName}</span>
        </CodeBlockTitle>
        <CodeBlockActions>
          <CodeBlockCopyButton value={diffLines.map((line) => line.text).join("\n")} />
        </CodeBlockActions>
      </CodeBlockHeader>
      <CodeBlockContent lineNumbers startLine={startLine}>
        {diffLines.map((line, idx) => (
          <CodeBlockLine key={idx} variant={line.variant}>
            {line.text}
          </CodeBlockLine>
        ))}
      </CodeBlockContent>
    </CodeBlock>
  )
}

function CommandPreview({
  command,
  terminalOutput,
  exitCode,
}: {
  command?: string
  terminalOutput?: string
  exitCode?: number
}) {
  if (!command && !terminalOutput) return null
  return (
    <div className="my-1 ml-1 overflow-hidden rounded-lg border-[0.5px] border-border bg-muted font-mono text-xs">
      {command ? (
        <div className="flex items-center justify-between gap-2 px-4 py-2 text-foreground">
          <span className="truncate">$ {command}</span>
          {typeof exitCode === "number" ? (
            <span className={cn("shrink-0 tabular-nums", exitCode === 0 ? "text-success" : "text-destructive")}>
              exit {exitCode}
            </span>
          ) : null}
        </div>
      ) : null}
      {terminalOutput ? (
        <pre className="max-h-56 overflow-auto px-4 pb-3 whitespace-pre-wrap text-muted-foreground">
          {terminalOutput}
        </pre>
      ) : null}
    </div>
  )
}

function ReadCard({
  filePath,
  startLine,
  readEndLine,
  readExcerpt,
}: {
  filePath?: string
  startLine: number
  readEndLine?: number
  readExcerpt?: string
}) {
  if (!filePath && !readExcerpt) return null
  const lines = (readExcerpt ?? "").split("\n")
  const range =
    readEndLine !== undefined ? `  ${startLine}–${readEndLine}` : ""
  return (
    <div className="my-1 ml-1 overflow-hidden rounded-lg bg-muted font-mono text-xs">
      {filePath ? (
        <div className="truncate px-4 pt-2.5 pb-1 text-muted-foreground">
          {filePath}
          {range}
        </div>
      ) : null}
      {readExcerpt ? (
        <div className="max-h-64 overflow-auto px-4 pt-1 pb-3">
          {lines.map((text, index) => (
            <div key={index} className="flex min-h-5">
              <span className="mr-3 w-8 shrink-0 text-right text-muted-foreground tabular-nums select-none">
                {startLine + index}
              </span>
              <span className="min-w-0 whitespace-pre-wrap break-words text-foreground">{text}</span>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}

function PresentationBody({
  presentation,
  toolName,
  filePath,
  startLine,
  readEndLine,
  readExcerpt,
  searchQuery,
  searchHits,
  webQuery,
  webResults,
  literatureHits,
  literatureNote,
  onOpenLiterature,
  questions,
  diffLines,
  command,
  terminalOutput,
  exitCode,
  input,
  output,
}: {
  presentation: ToolCallPresentation
  toolName: string
  filePath?: string
  startLine: number
  readEndLine?: number
  readExcerpt?: string
  searchQuery?: string
  searchHits?: ToolCallSearchHit[]
  webQuery?: string
  webResults?: ToolCallWebResult[]
  literatureHits?: ToolCallLiteratureHit[]
  literatureNote?: string
  onOpenLiterature?: (hit: ToolCallLiteratureHit) => void
  questions?: ToolCallQuestion[]
  diffLines?: ToolCallDiffLine[]
  command?: string
  terminalOutput?: string
  exitCode?: number
  input?: unknown
  output?: unknown
}) {
  const view = (() => {
  switch (presentation) {
    case "read":
      if (!filePath && !readExcerpt) return null
      return (
        <ReadCard
          startLine={startLine}
          {...(filePath === undefined ? {} : { filePath })}
          {...(readEndLine === undefined ? {} : { readEndLine })}
          {...(readExcerpt === undefined ? {} : { readExcerpt })}
        />
      )
    case "search":
      if (!searchQuery && !(searchHits && searchHits.length > 0)) return null
      return (
        <div className="my-1 ml-1 overflow-hidden rounded-lg bg-muted font-mono text-xs">
          {searchQuery ? (
            <div className="truncate px-4 pt-2.5 pb-1 text-muted-foreground">{searchQuery}</div>
          ) : null}
          <ul className="max-h-64 overflow-auto px-4 py-2">
            {(searchHits ?? []).map((hit, index) => (
              <li key={`${hit.path}-${index}`} className="min-w-0 py-0.5">
                <p className="truncate text-foreground">
                  {hit.path}
                  {hit.line !== undefined ? (
                    <span className="text-muted-foreground tabular-nums">:{hit.line}</span>
                  ) : null}
                </p>
                <p className="truncate text-muted-foreground">{hit.snippet}</p>
              </li>
            ))}
          </ul>
        </div>
      )
    case "web":
      if (webResults && webResults.length > 0) {
        return (
          <ul className="my-1 ml-5 flex flex-col">
            {webResults.map((result) => {
              let host = result.url
              try {
                host = new URL(result.url).hostname
              } catch {
                host = result.url
              }
              return (
                <li key={result.url}>
                  <a
                    href={result.url}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center justify-between gap-2 rounded-lg px-2 py-1 text-xs hover:bg-muted/65"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <GlobeIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                      <span className="truncate text-foreground">{result.title}</span>
                    </span>
                    <span className="inline-flex shrink-0 items-center gap-1 font-mono text-muted-foreground">
                      {host}
                      <ExternalLinkIcon aria-hidden className="size-3" />
                    </span>
                  </a>
                </li>
              )
            })}
          </ul>
        )
      }
      if (!webQuery) return null
      return (
        <a
          href={webQuery}
          target="_blank"
          rel="noreferrer"
          className="my-1 ml-5 block truncate font-mono text-xs text-info underline decoration-dotted underline-offset-4"
        >
          {webQuery}
        </a>
      )
    case "question":
      return (
        <ul className="flex flex-col gap-2">
          {(questions ?? []).map((question, index) => (
            <li key={`${question.prompt}-${index}`} className="min-w-0 rounded-lg border bg-muted/30 px-2.5 py-2">
              <p className="text-xs font-medium break-words">{question.prompt}</p>
              {question.options && question.options.length > 0 ? (
                <p className="mt-1 text-xs break-words text-muted-foreground">
                  {question.options.join(" · ")}
                </p>
              ) : null}
              {question.answer ? (
                <p className="mt-1 text-xs text-foreground">已选 {question.answer}</p>
              ) : (
                <p className="mt-1 text-xs text-warning">等待回答</p>
              )}
            </li>
          ))}
        </ul>
      )
    case "job":
      if (!command && !terminalOutput && output === undefined) return null
      return (
        <div className="my-1 ml-1 overflow-hidden rounded-lg border-[0.5px] border-border bg-muted font-mono text-xs">
          <div className="px-4 py-2 text-muted-foreground">
            {command ?? toolName}
          </div>
          <pre className="max-h-56 overflow-auto px-4 pb-3 whitespace-pre-wrap text-foreground">
            {terminalOutput ?? (output === undefined ? "" : formatJsonValue(output))}
          </pre>
        </div>
      )
    case "command":
      if (!command && !terminalOutput) return null
      return (
        <CommandPreview
          {...(command === undefined ? {} : { command })}
          {...(terminalOutput === undefined ? {} : { terminalOutput })}
          {...(exitCode === undefined ? {} : { exitCode })}
        />
      )
    case "literature":
      if (!(literatureHits && literatureHits.length > 0) && !literatureNote) return null
      return (
        <div className="my-1 ml-5 flex flex-col">
          {literatureNote ? (
            <p className="px-2 py-1 text-xs text-muted-foreground">{literatureNote}</p>
          ) : null}
          {literatureHits && literatureHits.length > 0 ? (
            <ul className="flex flex-col">
              {literatureHits.map((hit, index) => {
                const key = hit.paperId ?? hit.sourceId ?? `${hit.title}-${index}`
                const open = onOpenLiterature ? () => onOpenLiterature(hit) : undefined
                const row = (
                  <>
                    <span className="flex min-w-0 items-center gap-2">
                      <BookOpenIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                      <span className="truncate text-foreground">{hit.title}</span>
                    </span>
                    {hit.detail ? (
                      <span className="shrink-0 truncate font-mono text-muted-foreground">{hit.detail}</span>
                    ) : null}
                  </>
                )
                return (
                  <li key={key}>
                    {open ? (
                      <button
                        type="button"
                        onClick={open}
                        className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2 py-1 text-left text-xs hover:bg-muted/65"
                      >
                        {row}
                      </button>
                    ) : (
                      <div className="flex items-center justify-between gap-2 px-2 py-1 text-xs">{row}</div>
                    )}
                  </li>
                )
              })}
            </ul>
          ) : null}
        </div>
      )
    case "edit":
      if (!diffLines || diffLines.length === 0) return null
      return (
        <DiffPreview
          toolName={toolName}
          startLine={startLine}
          diffLines={diffLines}
          {...(filePath === undefined ? {} : { filePath })}
        />
      )
    case "generic":
      if (!diffLines?.length && !command && !terminalOutput) return null
      return (
        <>
          {diffLines && diffLines.length > 0 ? (
            <DiffPreview
              toolName={toolName}
              startLine={startLine}
              diffLines={diffLines}
              {...(filePath === undefined ? {} : { filePath })}
            />
          ) : null}
          <CommandPreview
            {...(command === undefined ? {} : { command })}
            {...(terminalOutput === undefined ? {} : { terminalOutput })}
            {...(exitCode === undefined ? {} : { exitCode })}
          />
        </>
      )
    default: {
      const unhandled: never = presentation
      return unhandled
    }
  }
  })()
  if (view) return view
  return <IoCard input={input} output={output} />
}

function humanizeToolName(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[-_]/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase())
}

const MOBIUS_PATH =
  "M28 14C33 5 47 5 47 14C47 23 33 23 28 14C23 5 9 5 9 14C9 23 23 23 28 14Z"

export function MobiusMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 56 28"
      aria-hidden
      className={cn("h-3.5 w-7 shrink-0", className)}
      fill="none"
    >
      <path d={MOBIUS_PATH} stroke="currentColor" strokeWidth="2.75" opacity="0.18" />
      <path
        d={MOBIUS_PATH}
        pathLength={100}
        stroke="currentColor"
        strokeWidth="2.75"
        strokeLinecap="round"
        strokeDasharray="14 86"
        className="fx-thinking-comet motion-reduce:animate-none"
        style={{ animationDuration: "1.25s" }}
      />
    </svg>
  )
}

function IoCard({
  input,
  output,
  error,
}: {
  input?: unknown
  output?: unknown
  error?: boolean
}) {
  if (input === undefined && output === undefined) return null
  return (
    <div className="my-1 ml-1 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3.5 overflow-hidden rounded-lg border-[0.5px] border-border bg-muted font-mono text-xs">
      {input !== undefined ? (
        <div className="col-span-2 grid max-h-36 grid-cols-subgrid items-start overflow-y-auto px-4 py-3">
          <span className="sticky top-0 text-muted-foreground">IN</span>
          <span className="min-w-0 whitespace-pre-wrap break-words text-muted-foreground">
            {formatJsonValue(input)}
          </span>
        </div>
      ) : null}
      {input !== undefined && output !== undefined ? (
        <span aria-hidden className="col-span-2 h-px bg-border" />
      ) : null}
      {output !== undefined ? (
        <div className="col-span-2 grid max-h-36 grid-cols-subgrid items-start overflow-y-auto px-4 py-3">
          <span className="sticky top-0 text-muted-foreground">OUT</span>
          <span
            className={cn(
              "min-w-0 whitespace-pre-wrap break-words",
              error ? "text-destructive" : "text-muted-foreground"
            )}
          >
            {formatJsonValue(output)}
          </span>
        </div>
      ) : null}
    </div>
  )
}

const ROW_LABEL: Record<ToolCallPresentation, string> = {
  read: "Read",
  search: "Grep",
  web: "Web",
  command: "Bash",
  edit: "Edit",
  question: "Ask",
  job: "Job",
  literature: "Paper",
  generic: "Tool",
}

export function ToolCallCard({
  toolName,
  title,
  status,
  duration,
  presentation,
  filePath,
  startLine = 1,
  readEndLine,
  readExcerpt,
  searchQuery,
  searchHits,
  webQuery,
  webResults,
  literatureHits,
  literatureNote,
  onOpenLiterature,
  questions,
  diffLines,
  command,
  terminalOutput,
  exitCode,
  input,
  output,
  errorMessage,
  defaultOpen,
  allowSession = true,
  onDecision,
  onOpenSession,
  className,
  ...props
}: ToolCallCardProps) {
  const resolved = presentation ?? resolveToolPresentation(toolName)
  const isApproval = status === "approval-requested"
  const isError = status === "error"
  const isRunning = status === "running"
  const hasBody =
    isApproval ||
    Boolean(diffLines?.length) ||
    Boolean(command) ||
    Boolean(terminalOutput) ||
    Boolean(readExcerpt) ||
    Boolean(searchQuery) ||
    Boolean(searchHits?.length) ||
    Boolean(webQuery) ||
    Boolean(webResults?.length) ||
    Boolean(literatureHits?.length) ||
    Boolean(literatureNote) ||
    Boolean(questions?.length) ||
    input !== undefined ||
    output !== undefined ||
    Boolean(errorMessage)

  const [open, setOpen] = React.useState<boolean>(
    defaultOpen ?? (isApproval || isError)
  )

  // 当状态流转到待审批或报错时自动展开，方便用户第一时间决策
  React.useEffect(() => {
    if (isApproval || isError) setOpen(true)
  }, [isApproval, isError])

  const diffStats = React.useMemo(() => {
    if (!diffLines?.length) return null
    let added = 0
    let removed = 0
    for (const line of diffLines) {
      if (line.variant === "added") added += 1
      else if (line.variant === "removed") removed += 1
    }
    return { added, removed }
  }, [diffLines])

  const LeadingIcon =
    resolved === "generic"
      ? diffLines?.length
        ? FileCode2Icon
        : command
          ? TerminalIcon
          : WrenchIcon
      : presentationIcon(resolved)

  const rowLabel = resolved === "generic" ? humanizeToolName(toolName) : ROW_LABEL[resolved]
  const readableTitle = title?.trim()
  const detail = [filePath, searchQuery, webQuery]
    .filter((value): value is string => Boolean(value?.trim()) && value?.trim() !== readableTitle)
  const summary = readableTitle || detail[0] || command || questions?.[0]?.prompt ||
    literatureNote || (typeof output === "string" ? output : "")
  const secondary = [...new Set(detail.filter(value => value !== summary))].join(" · ")
  const summaryIsPath = Boolean(filePath) && summary === filePath

  return (
    <div
      data-slot="tool-call-card"
      data-status={status}
      data-tool={toolName}
      {...(duration ? { "data-duration": duration } : {})}
      className={cn(
        "w-full max-w-full min-w-0 text-xs text-muted-foreground",
        isError && "text-destructive",
        isApproval && "text-warning",
        className
      )}
      {...props}
    >
      <Collapsible open={open} onOpenChange={setOpen} className="group/tool">
        <div className="flex h-6 min-w-0 items-center gap-2">
        <CollapsibleTrigger
          disabled={!hasBody}
          className={cn(
            "flex h-6 min-w-0 flex-1 items-center gap-1.5 rounded-md text-left text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-ring",
            hasBody && "cursor-pointer"
          )}
        >
          <span className={cn("relative flex h-4 shrink-0 items-center", isRunning ? "w-7" : "w-4")}>
            {isRunning ? (
              <MobiusMark
                className={cn(
                  "text-info",
                  hasBody && "transition-opacity group-hover/tool:opacity-0 group-focus-visible/tool:opacity-0"
                )}
              />
            ) : (
              <LeadingIcon
                aria-hidden
                className={cn(
                  "size-4",
                  hasBody &&
                    (open
                      ? "opacity-0"
                      : "opacity-100 transition-opacity group-hover/tool:opacity-0 group-focus-visible/tool:opacity-0")
                )}
              />
            )}
            {hasBody ? (
              <ChevronDownIcon
                aria-hidden
                className={cn(
                  "absolute inset-0 size-4 transition-opacity",
                  open
                    ? "rotate-180 opacity-100"
                    : "opacity-0 group-hover/tool:opacity-100 group-focus-visible/tool:opacity-100"
                )}
              />
            ) : null}
          </span>
          <span
            className={cn(
              "shrink-0 text-foreground",
              isRunning && "fx-thinking-shimmer motion-reduce:animate-none"
            )}
          >
            {rowLabel}
          </span>
          {summary ? (
            <>
              <span aria-hidden className="size-0.5 shrink-0 rounded-full bg-current" />
              <span
                title={[summary, secondary].filter(Boolean).join(" · ")}
                className={cn(
                  "flex min-w-0 flex-1 items-center gap-1.5",
                  summaryIsPath && "underline decoration-dotted underline-offset-4",
                  isRunning && "fx-thinking-shimmer motion-reduce:animate-none"
                )}
              >
                <span data-slot="tool-call-summary" className="min-w-0 truncate">{summary}</span>
                {secondary ? <span data-slot="tool-call-detail" className="min-w-0 max-w-1/2 truncate font-mono text-muted-foreground">{secondary}</span> : null}
              </span>
            </>
          ) : (
            <span
              className={cn(
                "min-w-0 flex-1 truncate font-mono",
                isRunning && "fx-thinking-shimmer motion-reduce:animate-none"
              )}
            >
              {toolName}
            </span>
          )}
          {diffStats && (diffStats.added > 0 || diffStats.removed > 0) ? (
            <span className="flex shrink-0 items-center gap-1 font-mono text-xs tabular-nums text-muted-foreground">
              {diffStats.added > 0 ? (
                <span className="group-hover/tool:text-success group-data-[state=open]/tool:text-success">
                  +{diffStats.added}
                </span>
              ) : null}
              {diffStats.removed > 0 ? (
                <span className="group-hover/tool:text-destructive group-data-[state=open]/tool:text-destructive">
                  -{diffStats.removed}
                </span>
              ) : null}
            </span>
          ) : null}
        </CollapsibleTrigger>
        {onOpenSession ? (
          <button
            type="button"
            className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-md border border-border/75 bg-card px-2 text-xs font-medium text-foreground shadow-2xs transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            onClick={onOpenSession}
          >
            <span>进入子会话</span>
            <ArrowUpRightIcon aria-hidden strokeWidth={1.5} className="size-3 text-muted-foreground" />
          </button>
        ) : null}
        </div>

        {hasBody && (
          <CollapsibleContent className="overflow-hidden data-[state=closed]:animate-collapsible-up data-[state=open]:animate-collapsible-down">
            <div className="flex flex-col">
              <PresentationBody
                presentation={resolved}
                {...(questions === undefined ? {} : { questions })}
                toolName={toolName}
                startLine={startLine}
                {...(filePath === undefined ? {} : { filePath })}
                {...(readEndLine === undefined ? {} : { readEndLine })}
                {...(readExcerpt === undefined ? {} : { readExcerpt })}
                {...(searchQuery === undefined ? {} : { searchQuery })}
                {...(searchHits === undefined ? {} : { searchHits })}
                {...(webQuery === undefined ? {} : { webQuery })}
                {...(webResults === undefined ? {} : { webResults })}
                {...(literatureHits === undefined ? {} : { literatureHits })}
                {...(literatureNote === undefined ? {} : { literatureNote })}
                {...(onOpenLiterature ? { onOpenLiterature } : {})}
                {...(diffLines === undefined ? {} : { diffLines })}
                {...(command === undefined ? {} : { command })}
                {...(terminalOutput === undefined ? {} : { terminalOutput })}
                {...(exitCode === undefined ? {} : { exitCode })}
                input={input}
                output={output}
              />

              {/* 错误信息告警块 */}
              {errorMessage && (
                <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-2.5 text-xs text-destructive">
                  {errorMessage}
                </div>
              )}

              {/* 5. 高危工具调用内联三态审批闸门 */}
              {isApproval && onDecision && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-warning/30 bg-background px-3 py-2">
                  <span className="text-xs text-muted-foreground">
                    该操作将写入本地环境或执行外部命令，请确认权限：
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      onClick={() => onDecision("deny")}
                    >
                      拒绝
                    </Button>
                    {allowSession ? <Button
                      type="button"
                      variant="secondary"
                      size="xs"
                      onClick={() => onDecision("allow-session")}
                    >
                      本会话始终允许
                    </Button> : null}
                    <Button
                      type="button"
                      size="xs"
                      onClick={() => onDecision("allow-once")}
                    >
                      允许执行
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </CollapsibleContent>
        )}
      </Collapsible>
    </div>
  )
}
