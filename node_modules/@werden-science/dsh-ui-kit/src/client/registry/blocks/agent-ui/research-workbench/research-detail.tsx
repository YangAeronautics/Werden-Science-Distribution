"use client"

import * as React from "react"
import {
  ArrowLeftIcon,
  BookOpenTextIcon,
  CheckIcon,
  ChevronRightIcon,
  CompassIcon,
  CopyIcon,
  FileIcon,
  FileSearchIcon,
  FileTextIcon,
  FolderIcon,
  FolderTreeIcon,
  ImageIcon,
  LightbulbIcon,
  Maximize2Icon,
  Minimize2Icon,
  PanelRightCloseIcon,
  PlusIcon,
  SearchIcon,
  XIcon,
  type LucideIcon,
} from "lucide-react"
import { cn } from "../../../lib/utils.ts"
import { MarkdownView } from "../../../ui/markdown-view.tsx"
import type { CitationAnchorItem } from "../../../ui/citation-mark.tsx"
import { Button } from "../../../ui/button.tsx"
import {
  ContextMenu,
  ContextMenuItem,
  ContextMenuTrigger,
} from "../../../ui/context-menu.tsx"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "../../../ui/empty.tsx"
import { DetailPathLabel, DocumentPreview } from "./document-preview.tsx"
import { ChartDetail, DatasetDetail } from "./research-record-detail.tsx"
import { ExperimentDetail } from "./research-experiment-detail.tsx"
import { IdeaDetail } from "./research-idea-detail.tsx"
import { ManuscriptDetail } from "./research-manuscript-detail.tsx"
import { PaperDetail } from "./research-paper-detail.tsx"
import { SurveyDetail } from "./research-survey-detail.tsx"
import type {
  ResearchDetailGuide,
  ResearchDetailProps,
  ResearchDetailTab,
  ResearchSourceAnchor,
  ResearchTopic,
  ResearchWorkspaceEntry,
} from "./research-types.ts"

const MIN_WIDTH = 280
const KEY_STEP = 24

/** 引导胶囊可用的图标。插件只能从这里挑，避免任意组件进入块。 */
const GUIDE_ICONS: Record<string, LucideIcon> = {
  files: FolderTreeIcon,
  survey: FileSearchIcon,
  paper: BookOpenTextIcon,
  search: SearchIcon,
  material: ImageIcon,
  idea: LightbulbIcon,
  file: FileTextIcon,
}

function guideIcon(name: string | undefined): LucideIcon {
  return (name !== undefined ? GUIDE_ICONS[name] : undefined) ?? CompassIcon
}

function widthLimits(parentWidth: number) {
  const max = Math.max(MIN_WIDTH, parentWidth - MIN_WIDTH)
  return { min: MIN_WIDTH, max }
}

function clampWidth(width: number, parentWidth: number) {
  const { min, max } = widthLimits(parentWidth)
  if (!Number.isFinite(width)) return min
  return Math.min(max, Math.max(min, Math.round(width)))
}

function tabKindLabel(kind: ResearchDetailTab["kind"]): string {
  switch (kind) {
    case "guide":
      return "开始"
    case "files":
      return "工作区文件"
    case "survey":
      return "调研"
    case "paper":
      return "文献"
    case "material":
      return "素材"
    case "idea":
      return "想法"
    case "file":
      return "文件"
    case "manuscript":
      return "稿件"
    case "experiment":
      return "实验"
    case "chart":
      return "图表"
    case "dataset":
      return "数据集"
    default:
      return "详情"
  }
}

function precisionLabel(precision: ResearchSourceAnchor["precision"]): string {
  switch (precision) {
    case "block":
      return "块级"
    case "page":
      return "页级"
    case "text-only":
      return "仅文本"
    default: {
      const unreachable: never = precision
      return unreachable
    }
  }
}

interface DragState {
  pointerId: number
  startX: number
  startWidth: number
}

function GuidePage({
  guides,
  onPick,
}: {
  guides: ResearchDetailGuide[]
  onPick: (guide: ResearchDetailGuide) => void
}) {
  const workspaceGuides = guides.filter((g) =>
    ["files", "writing", "paper", "paper-search"].includes(g.kind)
  )
  const objectGuides = guides.filter(
    (g) => !["files", "writing", "paper", "paper-search"].includes(g.kind)
  )
  const groups =
    workspaceGuides.length > 0 && objectGuides.length > 0
      ? [
          { title: "研究对象与产物", items: objectGuides },
          { title: "工作区与精读", items: workspaceGuides },
        ]
      : [{ title: "", items: guides }]

  return (
    <div
      data-slot="research-detail-guide"
      className="mx-auto flex w-full max-w-lg min-w-0 flex-col gap-5 px-5 py-7"
    >
      <div className="flex items-center gap-3">
        <span
          aria-hidden
          className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-muted/75 text-muted-foreground"
        >
          <CompassIcon strokeWidth={1.5} className="size-4" />
        </span>
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-foreground">新页签</h2>
          <p className="text-xs text-muted-foreground">
            选择一项对象或工具，在当前右侧页签中打开对照。
          </p>
        </div>
      </div>
      <div className="flex flex-col gap-4">
        {groups.map((group) => (
          <div key={group.title || "all"} className="flex flex-col gap-2">
            {group.title ? (
              <p className="px-0.5 text-xs font-medium text-muted-foreground">
                {group.title}
              </p>
            ) : null}
            <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {group.items.map((guide) => {
                const Icon = guideIcon(guide.iconName)
                return (
                  <li key={guide.id} className="list-none">
                    <button
                      type="button"
                      data-slot="research-detail-guide-item"
                      data-guide-id={guide.id}
                      title={guide.description}
                      onClick={() => onPick(guide)}
                      className="group/guide flex h-12 w-full min-w-0 cursor-pointer items-center gap-2.5 rounded-lg border border-border/70 bg-card/70 px-3 text-left outline-none transition-colors hover:border-border hover:bg-accent/50 hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring/50 motion-reduce:transition-none"
                    >
                      <span
                        aria-hidden
                        className="flex size-7 shrink-0 items-center justify-center rounded-md bg-muted/70 text-muted-foreground transition-colors group-hover/guide:text-foreground"
                      >
                        <Icon strokeWidth={1.5} className="size-3.5" />
                      </span>
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate text-xs font-medium text-foreground">
                          {guide.label}
                        </span>
                        {guide.description ? (
                          <span className="truncate text-xs text-muted-foreground/80">
                            {guide.description}
                          </span>
                        ) : null}
                      </span>
                      <ChevronRightIcon
                        aria-hidden
                        strokeWidth={1.5}
                        className="size-3.5 shrink-0 text-muted-foreground/40 opacity-0 transition-all group-hover/guide:translate-x-0.5 group-hover/guide:opacity-100"
                      />
                    </button>
                  </li>
                )
              })}
            </ul>
          </div>
        ))}
      </div>
    </div>
  )
}

function WorkspaceFiles({
  entries,
  degraded,
  topics,
  focusPath,
  onOpenFile,
}: {
  entries: ResearchWorkspaceEntry[]
  degraded: string | undefined
  topics: ResearchTopic[]
  focusPath?: string
  onOpenFile?: (path: string) => void
}) {
  const listRef = React.useRef<HTMLDivElement>(null)
  const [grouping, setGrouping] = React.useState<"root" | "topic">("root")
  const [selectedPath, setSelectedPath] = React.useState<string | undefined>(focusPath)
  React.useEffect(() => {
    if (focusPath === undefined) return
    setSelectedPath(focusPath)
    const node = listRef.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(focusPath)}"]`)
    node?.scrollIntoView({ block: "nearest" })
  }, [focusPath])
  const files = entries.filter((entry) => entry.kind === "file")
  const selected = files.find((entry) => entry.path === selectedPath)

  const groups: { key: string; label: string; items: ResearchWorkspaceEntry[] }[] =
    grouping === "root"
      ? [{ key: "root", label: "<UserScienceRoot>", items: entries }]
      : [
          ...topics.map((topic) => ({
            key: topic.id,
            label: topic.title,
            items: files.filter((entry) => entry.topicId === topic.id || entry.topicIds?.includes(topic.id) === true),
          })),
          {
            key: "shared",
            label: "公共库与未归属文件",
            items: files.filter((entry) => entry.topicId === undefined && (entry.topicIds === undefined || entry.topicIds.length === 0)),
          },
        ].filter((group) => group.items.length > 0)

  return (
    <div data-slot="research-detail-files" className="flex min-h-0 min-w-0 flex-1 flex-col">
      {degraded ? (
        <p
          role="status"
          data-slot="research-detail-files-degraded"
          className="border-b border-warning/40 bg-warning/15 px-4 py-1.5 text-xs text-foreground"
        >
          {degraded}
        </p>
      ) : null}
      <div className="flex h-9.5 shrink-0 items-center gap-1 border-b border-border/70 pr-1.5 pl-4">
        <DetailPathLabel path="<UserScienceRoot>" />
        <div role="radiogroup" aria-label="文件分组方式" className="flex shrink-0 items-center">
          {(
            [
              { key: "root", label: "按目录" },
              { key: "topic", label: "按课题" },
            ] as const
          ).map((option) => (
            <button
              key={option.key}
              type="button"
              role="radio"
              aria-checked={grouping === option.key}
              onClick={() => setGrouping(option.key)}
              className={cn(
                "inline-flex h-7 cursor-pointer items-center rounded-md px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                grouping === option.key
                  ? "bg-accent text-foreground"
                  : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
              )}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
      {entries.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>还没有文件</EmptyTitle>
            <EmptyDescription>课题产物写进工作区后会出现在这里。</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <div ref={listRef} className="flex min-w-0 flex-col gap-3">
        {groups.map((group) => (
          <section key={group.key} className="flex min-w-0 flex-col gap-1">
            <h3 className="truncate text-xs font-medium text-muted-foreground">
              {group.label}
            </h3>
            <ul className="flex min-w-0 flex-col">
              {group.items.map((entry) => {
                const depth =
                  grouping === "root" ? entry.path.split("/").length - 1 : 0
                const Icon = entry.kind === "folder" ? FolderIcon : FileIcon
                const name =
                  (grouping === "topic" ? entry.topicLabel : undefined) ??
                  entry.label ??
                  (grouping === "root" ? entry.path.split("/").pop() : entry.path)
                return (
                  <li key={entry.path} className="list-none">
                    <button
                      type="button"
                      data-path={entry.path}
                      title={entry.path}
                      aria-pressed={entry.path === selectedPath}
                      onClick={() => {
                        setSelectedPath(entry.path)
                        if (entry.kind === "file") onOpenFile?.(entry.path)
                      }}
                      style={{ paddingLeft: `${0.5 + depth * 0.75}rem` }}
                      className={cn(
                        "flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-md py-1 pr-2 text-left text-sm outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50 motion-reduce:transition-none",
                        entry.path === selectedPath &&
                          "bg-accent text-accent-foreground"
                      )}
                    >
                      <Icon
                        aria-hidden
                        className="size-3.5 shrink-0 text-muted-foreground"
                      />
                      <span className="min-w-0 truncate">{name}</span>
                    </button>
                  </li>
                )
              })}
            </ul>
          </section>
        ))}
        </div>
      )}
      {onOpenFile === undefined && selected ? (
        <pre
          data-slot="research-detail-files-preview"
          className="max-h-64 overflow-auto rounded-lg border bg-muted/50 p-3 font-mono text-xs/relaxed break-words whitespace-pre-wrap"
        >
          {selected.preview ?? "这个文件没有可预览的文本。"}
        </pre>
      ) : null}
      </div>
    </div>
  )
}

function anchorStateMeta(state: ResearchSourceAnchor["state"]) {
  switch (state) {
    case "located":
      return { label: "原文已定位", cls: "bg-info/12 text-info" }
    case "verified":
      return { label: "结论已核实", cls: "bg-success/12 text-success" }
    case "stale":
      return { label: "版次已更新", cls: "bg-info/12 text-info" }
    case "abstract_only":
      return { label: "仅题录摘要", cls: "bg-warning/15 text-warning" }
    case "unverified":
      return { label: "待核实", cls: "bg-destructive/15 text-destructive" }
    default:
      return null
  }
}

function ReadingBody({
  tab,
  onOpenAddress,
}: {
  tab: ResearchDetailTab
  onOpenAddress: ((address: string) => void) | undefined
}) {
  const [copied, setCopied] = React.useState(false)
  const [subview, setSubview] = React.useState<"prose" | "evidence">("prose")
  const citations = React.useMemo(() => Object.fromEntries(
    (tab.anchors ?? []).map((anchor, i) => [anchor.id, {
      ...anchor,
      index: i + 1,
      paperTitle: anchor.paperTitle ?? anchor.label,
      state: anchor.state ?? "unverified",
    } satisfies CitationAnchorItem])
  ), [tab.anchors])
  const citation = tab.citation
  const hasComparison = (tab.comparisons?.length ?? 0) > 0

  const copy = () => {
    if (citation === undefined) return
    const clipboard =
      typeof navigator !== "undefined" ? navigator.clipboard : undefined
    if (clipboard === undefined) return
    void clipboard.writeText(citation).then(
      () => setCopied(true),
      () => setCopied(false)
    )
  }

  return (
    <article
      data-slot="research-detail-article"
      className="@container/reading mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-4 p-4"
    >
      <header className="flex min-w-0 flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-muted-foreground">
            {tabKindLabel(tab.kind)}
          </span>
          {tab.version !== undefined ? (
            <span className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-xs tabular-nums text-foreground">
              v{tab.version}
            </span>
          ) : null}
        </div>
        <h2 className="text-lg/snug font-semibold tracking-tight break-words">
          {tab.title}
        </h2>
        <div className="flex min-w-0 items-center gap-2">
          {tab.sourceLabel ? (
            <p
              data-slot="research-detail-source"
              title={tab.sourceLabel}
              className="min-w-0 flex-1 truncate text-xs text-muted-foreground"
            >
              {tab.sourceLabel}
            </p>
          ) : (
            <span className="flex-1" />
          )}
          {citation !== undefined ? (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              data-slot="research-detail-copy"
              onClick={copy}
            >
              {copied ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}
              {copied ? "已复制" : "复制引用"}
            </Button>
          ) : null}
        </div>

        {hasComparison ? (
          <div
            role="tablist"
            aria-label="报告与证据对照视图"
            data-slot="research-detail-subview"
            className="mt-1 inline-flex w-fit items-center rounded-full bg-muted p-0.5"
          >
            {(
              [
                { id: "prose", label: "报告正文" },
                {
                  id: "evidence",
                  label: `结论 ↔ 原文对照 (${tab.comparisons?.length ?? 0})`,
                },
              ] as const
            ).map((option) => {
              const selected = subview === option.id
              return (
                <button
                  key={option.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setSubview(option.id)}
                  className={cn(
                    "inline-flex h-7 cursor-pointer items-center rounded-full px-3 text-xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50",
                    selected
                      ? "bg-card text-card-foreground shadow-2xs"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {option.label}
                </button>
              )
            })}
          </div>
        ) : null}
      </header>

      {subview === "evidence" && hasComparison ? (
        <section
          data-slot="research-detail-comparisons"
          aria-label="结论与原文摘录逐条对照"
          className="flex min-w-0 flex-col gap-2.5"
        >
          {(tab.comparisons ?? []).map((row, idx) => {
            const stateBadge = anchorStateMeta(row.state)
            return (
              <div
                key={row.id}
                className="grid gap-2.5 rounded-xl border border-border/75 bg-card p-3.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/50 pb-2 text-xs">
                  <span className="font-mono font-medium tabular-nums text-muted-foreground">
                    #[{idx + 1}] · {row.paperTitle}
                    {row.page !== undefined ? ` · P.${row.page}` : ""}
                  </span>
                  <div className="flex items-center gap-1.5">
                    {stateBadge ? (
                      <span
                        className={cn(
                          "rounded-full px-2 py-0.5 font-medium",
                          stateBadge.cls
                        )}
                      >
                        {stateBadge.label}
                      </span>
                    ) : null}
                    <span className="rounded-md bg-muted px-1.5 py-0.5 text-muted-foreground">
                      {precisionLabel(row.precision)}
                    </span>
                  </div>
                </div>

                <div className="grid gap-2 @md/reading:grid-cols-2">
                  <div className="flex flex-col gap-1 rounded-lg bg-muted/40 p-2.5">
                    <span className="text-xs font-medium text-muted-foreground">
                      报告综合论断
                    </span>
                    <p className="text-xs/relaxed text-card-foreground">
                      {row.claim}
                    </p>
                  </div>
                  <div className="flex flex-col gap-1 rounded-lg border border-border/60 bg-background p-2.5">
                    <span className="text-xs font-medium text-muted-foreground">
                      锁定原文摘录（SourceAnchor）
                    </span>
                    <p className="text-xs/relaxed text-foreground italic">
                      “{row.quote}”
                    </p>
                  </div>
                </div>
              </div>
            )
          })}
        </section>
      ) : (
        <>
          {tab.outline && tab.outline.length > 0 ? (
            <nav aria-label="大纲" data-slot="research-detail-outline">
              <ul className="flex min-w-0 flex-wrap gap-1.5">
                {tab.outline.map((item) => (
                  <li
                    key={item}
                    className="list-none rounded-full bg-muted px-2.5 py-0.5 text-xs text-muted-foreground"
                  >
                    {item}
                  </li>
                ))}
              </ul>
            </nav>
          ) : null}
          {tab.markdown !== undefined ? (
            <MarkdownView
              source={tab.markdown}
              citations={citations}
              {...(onOpenAddress ? {
                onActivateLink: onOpenAddress,
                onOpenCitation: (item: CitationAnchorItem) => onOpenAddress(`werden:anchor/${item.id}`),
              } : {})}
            />
          ) : <div className="flex flex-col gap-3 text-sm/relaxed break-words">
            {(tab.paragraphs ?? []).map((paragraph, index) => (
              <p key={`${tab.id}-${index}`}>{paragraph}</p>
            ))}
          </div>}
          {tab.anchors && tab.anchors.length > 0 ? (
            <section
              data-slot="research-detail-anchors"
              className="flex min-w-0 flex-col gap-2"
            >
              <h3 className="text-xs font-medium text-muted-foreground">
                证据锚点（{tab.anchors.length}）
              </h3>
              <ul className="flex min-w-0 flex-col gap-1.5">
                {tab.anchors.map((anchor) => {
                  const stateBadge = anchorStateMeta(anchor.state)
                  return (
                    <li key={anchor.id} className="list-none">
                      <button
                        type="button"
                        data-slot="research-detail-anchor"
                        data-precision={anchor.precision}
                        onClick={() => onOpenAddress?.(`werden:anchor/${anchor.id}`)}
                        className="flex w-full min-w-0 cursor-pointer flex-col gap-1 rounded-lg border bg-card px-3 py-2 text-left outline-none transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring/50 motion-reduce:transition-none"
                      >
                        <span className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
                          <span className="min-w-0 flex-1 truncate font-medium">
                            {anchor.label}
                          </span>
                          {anchor.page !== undefined ? (
                            <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                              第 {anchor.page} 页
                            </span>
                          ) : null}
                          {stateBadge ? (
                            <span
                              className={cn(
                                "shrink-0 rounded-full px-2 py-0.5 text-xs font-medium",
                                stateBadge.cls
                              )}
                            >
                              {stateBadge.label}
                            </span>
                          ) : null}
                          <span
                            className={cn(
                              "shrink-0 rounded-sm px-1.5 py-0.5 text-xs",
                              anchor.precision === "text-only"
                                ? "bg-warning/15 text-foreground"
                                : "bg-secondary text-secondary-foreground"
                            )}
                          >
                            {precisionLabel(anchor.precision)}
                          </span>
                        </span>
                        {anchor.quote ? (
                          <span className="line-clamp-2 text-xs text-muted-foreground italic">
                            “{anchor.quote}”
                          </span>
                        ) : null}
                      </button>
                    </li>
                  )
                })}
              </ul>
            </section>
          ) : null}
        </>
      )}
    </article>
  )
}

interface DetailSlotOptions {
  bottomInset?: number | string
  /** 只在内置阅读器和幽灵预览均不处理时调用。未接管须返回 undefined。 */
  renderEmbeddedBody?: (tab: ResearchDetailTab) => React.ReactNode
  narrowBackLabel?: string
  detailReturn?: { label: string; onReturn: () => void }
}

export function ResearchDetail({
  open,
  mode,
  width,
  tabs,
  activeTabId,
  guides,
  onActiveTabChange,
  onCloseTab,
  onClose,
  onModeChange,
  onWidthChange,
  onOpenGuide,
  onPickGuide,
  onOpenAddress,
  renderBody,
  renderEmbeddedBody,
  narrowBackLabel,
  detailReturn,
  renderActiveHeader,
  renderGhostPreview,
  workspaceEntries = [],
  workspaceDegraded,
  topics = [],
  bottomInset = 0,
  forceOverlay = false,
  revealNonce = 0,
  onCloseTabs,
  documentReader,
  codeToolsEnabled = false,
  onOpenExternal,
  onTransferFile,
  onOpenWorkspacePath,
  className,
}: Omit<ResearchDetailProps, "bottomInset"> & DetailSlotOptions) {
  const rootRef = React.useRef<HTMLElement>(null)
  const tabListRef = React.useRef<HTMLDivElement>(null)
  const dragRef = React.useRef<DragState | null>(null)
  const baseId = React.useId()
  const seenReveal = React.useRef(revealNonce)
  const [flash, setFlash] = React.useState(false)

  React.useEffect(() => {
    if (revealNonce === seenReveal.current) return
    seenReveal.current = revealNonce
    setFlash(true)
    const timer = window.setTimeout(() => setFlash(false), 600)
    return () => window.clearTimeout(timer)
  }, [revealNonce])

  const isFull = mode === "full" || forceOverlay
  const [availableWidth, setAvailableWidth] = React.useState<number>()
  React.useLayoutEffect(() => {
    const parent = rootRef.current?.parentElement
    if (!open || isFull || !parent) return
    const measure = () => setAvailableWidth(parent.clientWidth || undefined)
    measure()
    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(measure)
    observer.observe(parent)
    return () => observer.disconnect()
  }, [open, isFull])

  const temporary = Boolean(detailReturn)
  const wasTemporary = React.useRef(false)
  React.useLayoutEffect(() => {
    const root = rootRef.current
    const returning = wasTemporary.current && !temporary
    wasTemporary.current = temporary
    if (!open || (!isFull && !returning) || !root || root.contains(root.ownerDocument.activeElement)) return
    root.querySelector<HTMLElement>('[role="tab"][aria-selected="true"], [data-slot="research-detail-add"]')?.focus()
  }, [open, isFull, temporary])

  const activeTab = tabs.find((tab) => tab.id === activeTabId) ?? tabs[0]
  React.useEffect(() => {
    if (!open || !activeTab?.id) return
    const activeEl = tabListRef.current?.querySelector<HTMLElement>(
      '[data-slot="research-detail-tab"][data-state="active"]'
    )
    activeEl?.scrollIntoView?.({ inline: "nearest", block: "nearest" })
  }, [open, activeTab?.id, tabs.length])

  if (!open) return null

  const hasGuide = tabs.some((tab) => tab.kind === "guide")
  const parentWidth = () => rootRef.current?.parentElement?.clientWidth || availableWidth || MIN_WIDTH * 2
  const sideWidth = availableWidth === undefined ? width : clampWidth(width ?? availableWidth / 2, availableWidth)
  const currentWidth = () => rootRef.current?.getBoundingClientRect().width || sideWidth || MIN_WIDTH

  const emitWidth = (next: number) => {
    onWidthChange(clampWidth(next, parentWidth()))
  }

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startWidth: currentWidth(),
    }
  }

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    emitWidth(drag.startWidth + (drag.startX - event.clientX))
  }

  const handlePointerEnd = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    dragRef.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }

  const handleHandleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowLeft") {
      event.preventDefault()
      emitWidth(currentWidth() + KEY_STEP)
    } else if (event.key === "ArrowRight") {
      event.preventDefault()
      emitWidth(currentWidth() - KEY_STEP)
    }
  }

  const handleTabKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    index: number
  ) => {
    if (tabs.length === 0) return
    let nextIndex = index
    if (event.key === "ArrowRight") nextIndex = (index + 1) % tabs.length
    else if (event.key === "ArrowLeft")
      nextIndex = (index - 1 + tabs.length) % tabs.length
    else if (event.key === "Home") nextIndex = 0
    else if (event.key === "End") nextIndex = tabs.length - 1
    else return
    event.preventDefault()
    const next = tabs[nextIndex]
    if (!next) return
    onActiveTabChange(next.id)
    const buttons =
      tabListRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
    buttons?.[nextIndex]?.focus()
  }

  const renderBuiltIn = (tab: ResearchDetailTab | undefined): React.ReactNode => {
    if (tab?.ghost) return renderGhostPreview?.(tab) ?? <ReadingBody tab={tab} onOpenAddress={undefined} />
    // 没有页签时也显示「开始」，取代原先干巴巴的空态。
    if (tab === undefined || tab.kind === "guide") {
      if (guides.length === 0) {
        return (
          <Empty>
            <EmptyHeader>
              <EmptyTitle>还没有可打开的内容</EmptyTitle>
              <EmptyDescription>
                在对话里点产物卡片或文献链接，内容会在这里打开。
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        )
      }
      return (
        <GuidePage
          guides={guides}
          onPick={(guide) => onPickGuide(guide, tab?.id)}
        />
      )
    }
    if (tab.kind === "files") {
      return (
        <WorkspaceFiles
          entries={workspaceEntries}
          degraded={workspaceDegraded}
          topics={topics}
          {...(tab.focusPath !== undefined ? { focusPath: tab.focusPath } : {})}
          {...(onOpenWorkspacePath !== undefined ? { onOpenFile: onOpenWorkspacePath } : {})}
        />
      )
    }
    if (tab.kind === "file" && tab.address !== undefined && documentReader !== undefined) {
      return (
        <DocumentPreview
          address={tab.address}
          {...(tab.line !== undefined ? { line: tab.line } : {})}
          nav={tab.nav ?? 0}
          reader={documentReader}
          codeToolsEnabled={codeToolsEnabled}
          {...(onOpenWorkspacePath !== undefined ? { onOpenDirectory: onOpenWorkspacePath } : {})}
          {...(onOpenExternal !== undefined ? { onOpenExternal } : {})}
          {...(onTransferFile !== undefined ? { onTransferFile } : {})}
        />
      )
    }
    if (tab.kind === "file") {
      return (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>还没有接上文件读取</EmptyTitle>
            <EmptyDescription>宿主提供 documentReader 之后，文件会在这里预览。</EmptyDescription>
          </EmptyHeader>
        </Empty>
      )
    }
    if (tab.kind === "survey" && tab.survey !== undefined) {
      return <SurveyDetail tab={tab} onOpen={(address) => onOpenAddress?.(address)} />
    }
    if (tab.kind === "paper" && tab.paper !== undefined) {
      return <PaperDetail tab={tab} />
    }
    if (tab.kind === "idea" && tab.idea !== undefined) {
      return <IdeaDetail tab={tab} onOpen={(address) => onOpenAddress?.(address)} />
    }
    if (tab.kind === "manuscript" && tab.manuscript !== undefined) {
      return <ManuscriptDetail tab={tab} onOpen={(address) => onOpenAddress?.(address)} />
    }
    if (tab.kind === "experiment" && tab.experiment !== undefined) {
      return <ExperimentDetail tab={tab} onOpen={(address) => onOpenAddress?.(address)} />
    }
    if (tab.kind === "chart" && tab.chart !== undefined) {
      return <ChartDetail tab={tab} />
    }
    if (tab.kind === "dataset" && tab.dataset !== undefined) {
      return <DatasetDetail tab={tab} />
    }
    if (
      tab.kind === "survey" ||
      tab.kind === "paper" ||
      tab.kind === "material" ||
      tab.kind === "idea"
    ) {
      return <ReadingBody tab={tab} onOpenAddress={onOpenAddress} />
    }
    return undefined
  }

  const builtIn = renderBuiltIn(activeTab)
  const externalTab = builtIn === undefined ? activeTab : undefined
  const embedded = externalTab ? renderEmbeddedBody?.(externalTab) : undefined
  const ownsHeader = embedded !== undefined && embedded !== null && embedded !== false
  const body = ownsHeader ? embedded : externalTab ? renderBody?.(externalTab) : builtIn
  const back = ownsHeader && detailReturn ? detailReturn : forceOverlay && narrowBackLabel
    ? { label: narrowBackLabel, onReturn: onClose }
    : undefined

  return (
    <section
      ref={rootRef}
      data-slot="research-detail"
      data-mode={isFull ? "full" : "side"}
      data-layout={ownsHeader && detailReturn ? "temporary" : forceOverlay ? "overlay" : mode}
      data-flash={flash ? "on" : "off"}
      aria-label="详情栏"
      style={isFull ? { paddingBottom: typeof bottomInset === "number" ? (bottomInset > 0 ? bottomInset + 24 : 0) : bottomInset } : { width: sideWidth ?? "50%" }}
      className={cn(
        "flex min-h-0 min-w-0 flex-col bg-background text-foreground",
        isFull
          ? "absolute inset-0 z-10"
          : "relative z-10 max-w-full shrink-0 border-l border-border/60",
        flash && "research-detail-flash",
        className
      )}
    >
      {!isFull ? (
        <div
          data-slot="research-detail-handle"
          role="separator"
          aria-orientation="vertical"
          aria-label="调整详情栏宽度"
          aria-valuemin={MIN_WIDTH}
          aria-valuemax={widthLimits(parentWidth()).max}
          aria-valuenow={clampWidth(sideWidth ?? MIN_WIDTH, parentWidth())}
          tabIndex={0}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerEnd}
          onPointerCancel={handlePointerEnd}
          onKeyDown={handleHandleKeyDown}
          className="absolute inset-y-0 left-0 z-10 w-1.5 -translate-x-1/2 cursor-col-resize touch-none transition-colors outline-none hover:bg-primary/30 focus-visible:bg-primary/40 motion-reduce:transition-none"
        />
      ) : null}

      <header
        data-slot="research-detail-header"
        className="flex h-10 min-w-0 shrink-0 items-center gap-1 border-b border-border/70 px-2"
      >
        <div className="relative min-w-0 flex-1">
        <div
          ref={tabListRef}
          role="tablist"
          aria-label="详情页签"
          data-hide-scrollbar=""
          className="flex min-w-0 items-center gap-1 overflow-x-auto pr-4"
        >
          {tabs.map((tab, index) => {
            const selected = tab.id === activeTab?.id
            const soleGuide = tab.kind === "guide" && tabs.length === 1
            const closeTabs = (ids: string[]) => {
              if (onCloseTabs !== undefined) onCloseTabs(ids)
              else ids.forEach((id) => onCloseTab(id))
            }
            return (
              <ContextMenuTrigger key={tab.id}>
                <div
                  data-slot="research-detail-tab"
                  data-kind={tab.kind}
                  data-state={selected ? "active" : "inactive"}
                  onMouseDown={(event) => {
                    if (event.button === 1) event.preventDefault()
                  }}
                  onAuxClick={(event) => {
                    if (event.button !== 1 || soleGuide) return
                    event.preventDefault()
                    closeTabs([tab.id])
                  }}
                  className={cn(
                    "group relative flex h-7 max-w-36 min-w-20 shrink-0 items-center rounded-full text-xs transition-colors motion-reduce:transition-none",
                    selected
                      ? "bg-accent text-accent-foreground"
                      : "text-muted-foreground hover:bg-accent/60 hover:text-foreground"
                  )}
                >
                  <button
                    type="button"
                    role="tab"
                    id={`${baseId}-tab-${tab.id}`}
                    aria-selected={selected}
                    aria-controls={`${baseId}-panel`}
                    tabIndex={selected ? 0 : -1}
                    title={tab.title}
                    onClick={() => onActiveTabChange(tab.id)}
                    onKeyDown={(event) => handleTabKeyDown(event, index)}
                    className={cn(
                      "flex h-full min-w-0 flex-1 items-center gap-1.5 rounded-full pl-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                      soleGuide ? "pr-2.5" : "pr-7",
                    )}
                  >
                    {tab.kind === "guide" ? (
                      <CompassIcon aria-hidden strokeWidth={1.5} className="size-3.5 shrink-0" />
                    ) : null}
                    <span className="min-w-0 truncate">{tab.title}</span>
                  </button>
                  {soleGuide ? null : (
                    <button
                      type="button"
                      aria-label={`关闭页签 ${tab.title}`}
                      onClick={() => closeTabs([tab.id])}
                      className={cn(
                        "absolute top-1 right-1 inline-flex size-5 items-center justify-center rounded-full text-muted-foreground outline-none hover:bg-background/80 hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring/50",
                        selected ? "opacity-100" : "opacity-0 group-hover:opacity-100",
                      )}
                    >
                      <XIcon strokeWidth={1.5} className="size-3" aria-hidden />
                    </button>
                  )}
                </div>
                <ContextMenu aria-label={`${tab.title} 页签`} onAction={(key) => {
                  if (key === "close" && !soleGuide) closeTabs([tab.id])
                  if (key === "others") closeTabs(tabs.filter((item) => item.id !== tab.id).map((item) => item.id))
                  if (key === "right") closeTabs(tabs.slice(index + 1).map((item) => item.id))
                }}>
                  <ContextMenuItem id="close" isDisabled={soleGuide}>关闭</ContextMenuItem>
                  <ContextMenuItem id="others">关闭其他</ContextMenuItem>
                  <ContextMenuItem id="right" isDisabled={index === tabs.length - 1}>关闭右侧</ContextMenuItem>
                </ContextMenu>
              </ContextMenuTrigger>
            )
          })}
        </div>
        <span
          aria-hidden
          className="pointer-events-none absolute inset-y-0 right-0 w-4 bg-linear-to-l from-card to-transparent"
        />
        </div>
        <div className="flex shrink-0 items-center">
          {hasGuide ? null : (
            <button
              type="button"
              aria-label="新页签"
              title="新页签"
              data-slot="research-detail-add"
              onClick={onOpenGuide}
              className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
            >
              <PlusIcon strokeWidth={1.5} className="size-3.5" aria-hidden />
            </button>
          )}
          {back ? (
            <Button type="button" variant="ghost" size="xs" data-slot="research-detail-return" aria-label={back.label} onClick={back.onReturn}>
              <ArrowLeftIcon strokeWidth={1.5} className="size-3.5" aria-hidden />{back.label}
            </Button>
          ) : (
            <>
              <button
                type="button"
                aria-label={mode === "full" ? "恢复一半宽度" : "占满舞台"}
                title={mode === "full" ? "恢复一半宽度" : "占满舞台"}
                onClick={() => onModeChange(mode === "full" ? "side" : "full")}
                className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
              >
                {mode === "full" ? <Minimize2Icon strokeWidth={1.5} className="size-3.5" aria-hidden /> : <Maximize2Icon strokeWidth={1.5} className="size-3.5" aria-hidden />}
              </button>
              <button
                type="button"
                aria-label="收起详情栏"
                title="收起详情栏"
                data-slot="research-detail-collapse"
                onClick={onClose}
                className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
              >
                <PanelRightCloseIcon strokeWidth={1.5} className="size-3.5" aria-hidden />
              </button>
            </>
          )}
        </div>
      </header>

      <div
        id={`${baseId}-panel`}
        role={activeTab ? "tabpanel" : undefined}
        aria-labelledby={activeTab ? `${baseId}-tab-${activeTab.id}` : undefined}
        data-slot="research-detail-body"
        data-kind={activeTab?.kind ?? "guide"}
        className={cn(
          "flex min-h-0 min-w-0 flex-1 flex-col",
          activeTab?.kind === "file" || ownsHeader ? "overflow-hidden" : "overflow-y-auto",
        )}
      >
        <React.Fragment key={activeTab?.id ?? "guide"}>
          {activeTab && !ownsHeader ? renderActiveHeader?.(activeTab) : null}
          {body !== undefined ? body : (
            <Empty>
              <EmptyHeader>
                <EmptyTitle>这个页签没有渲染器</EmptyTitle>
                <EmptyDescription>提供它的插件可能已经停用。关掉这个页签即可。</EmptyDescription>
              </EmptyHeader>
            </Empty>
          )}
        </React.Fragment>
      </div>
    </section>
  )
}
