"use client"

import * as React from "react"
import {
  BookOpenTextIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  FileCheck2Icon,
  FileCode2Icon,
  FileTextIcon,
  ImageIcon,
  type LucideIcon,
} from "lucide-react"

import { cn } from "../lib/utils.ts"
import {
  DocumentHoverCard,
  type DocumentFact,
  type DocumentVersion,
} from "./document-hover-card.tsx"

export type DeliverableKind =
  | "survey"
  | "paper"
  | "material"
  | "note"
  | "file"

export type DeliverableVersion = DocumentVersion

export interface TurnDeliverableItem {
  id: string
  kind: DeliverableKind
  title: string
  summary?: string
  /** 修订版本号，如 2 渲染为 v2 */
  version?: number
  /** 已通过证据审计的原文锚点数量 */
  verifiedCount?: number
  /** 降级或不可打开原因（如仅摘要级证据、路径失效） */
  degradedReason?: string
  /** 是否允许在右侧详情栏打开（默认 true） */
  openable?: boolean
  /** 关联详情页签 ID */
  tabId?: string
  /** 资源协议地址，如 `werden:survey/...` */
  address?: string
  /** Tier 1 working document identity. */
  docId?: string
  /** Distinguishes process documents, formal Objects, and host-presented files. */
  origin?: "doc" | "object" | "present"
  /** 文稿页数，悬停预览里显示 */
  pages?: string
  /** 文件大小，悬停预览里显示 */
  size?: string
  /** 最近修改时间，悬停预览里显示 */
  modified?: string
  /** 版本记录。缺省时用 version 合成当前一条 */
  versions?: readonly DeliverableVersion[]
}

export interface TurnDeliverableCardProps {
  item: TurnDeliverableItem
  onOpen?: (item: TurnDeliverableItem) => void
  onDownload?: (item: TurnDeliverableItem) => void
  className?: string
}

export interface TurnDeliverableListProps {
  items: TurnDeliverableItem[]
  collapsedLimit?: number
  onOpen?: (item: TurnDeliverableItem) => void
  onDownload?: (item: TurnDeliverableItem) => void
  className?: string
}

const KIND_CONFIG: Record<
  DeliverableKind,
  { label: string; Icon: LucideIcon; iconWrap: string }
> = {
  survey: {
    label: "调研综述",
    Icon: FileCheck2Icon,
    iconWrap: "bg-chart-2/15 text-chart-2",
  },
  paper: {
    label: "入库文献",
    Icon: BookOpenTextIcon,
    iconWrap: "bg-info/15 text-info",
  },
  material: {
    label: "科研素材",
    Icon: ImageIcon,
    iconWrap: "bg-chart-3/15 text-chart-3",
  },
  note: {
    label: "实验与课题笔记",
    Icon: FileTextIcon,
    iconWrap: "bg-chart-1/20 text-chart-4",
  },
  file: {
    label: "工作区产物",
    Icon: FileCode2Icon,
    iconWrap: "bg-muted text-muted-foreground",
  },
}

function deliverableFacts(item: TurnDeliverableItem, kindLabel: string): DocumentFact[] {
  const fileFacts = [
    item.pages ? { label: "页数", value: item.pages } : null,
    item.size ? { label: "大小", value: item.size } : null,
    item.modified ? { label: "修改", value: item.modified } : null,
  ].filter((fact): fact is DocumentFact => fact !== null)
  if (fileFacts.length > 0) return fileFacts
  return [
    { label: "类型", value: kindLabel },
    { label: "版本", value: item.version !== undefined ? `v${item.version}` : "当前" },
    {
      label: "核实",
      value: item.verifiedCount !== undefined ? `${item.verifiedCount} 处` : "待核",
    },
  ]
}

function deliverableVersions(item: TurnDeliverableItem, kindLabel: string): readonly DeliverableVersion[] {
  if (item.versions !== undefined && item.versions.length > 0) return item.versions
  if (item.version === undefined) return []
  return [
    {
      id: `${item.id}-v${item.version}`,
      label: `v${item.version}`,
      note: item.summary ?? kindLabel,
    },
  ]
}

function TurnDeliverableCard({
  item,
  onOpen,
  onDownload,
  className,
}: TurnDeliverableCardProps) {
  const config = KIND_CONFIG[item.kind] ?? KIND_CONFIG.file
  const Icon = config.Icon
  const canOpen = item.openable !== false && onOpen !== undefined
  const subtitle =
    item.degradedReason ??
    item.summary ??
    `${config.label}${item.version !== undefined ? ` · v${item.version}` : ""}`

  return (
    <DocumentHoverCard
      title={item.title}
      facts={deliverableFacts(item, config.label)}
      versions={deliverableVersions(item, config.label)}
      side="top"
      align="start"
      className="flex w-full"
      {...(item.degradedReason !== undefined ? { notice: item.degradedReason } : {})}
      {...(canOpen ? { onOpen: () => onOpen(item), openLabel: "打开" } : {})}
      {...(onDownload ? { onDownload: () => onDownload(item) } : {})}
    >
      <button
        type="button"
        data-slot="turn-deliverable-card"
        data-kind={item.kind}
        onClick={() => {
          if (canOpen) onOpen(item)
        }}
        className={cn(
          "group/deliv flex w-full min-w-0 items-center gap-3 rounded-xl border border-border/80 bg-card/90 px-3 py-2.5 text-left shadow-2xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50",
          canOpen ? "cursor-pointer hover:border-border hover:bg-muted/45" : "cursor-default",
          className
        )}
      >
        <span
          aria-hidden
          className={cn(
            "flex size-9 shrink-0 items-center justify-center rounded-lg",
            config.iconWrap
          )}
        >
          <Icon strokeWidth={1.5} className="size-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-card-foreground">
            {item.title}
          </span>
          <span
            className={cn(
              "mt-0.5 block truncate text-xs",
              item.degradedReason ? "text-warning" : "text-muted-foreground"
            )}
          >
            {subtitle}
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
          {item.version !== undefined ? (
            <span className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-2xs font-medium tabular-nums text-foreground/80">
              v{item.version}
            </span>
          ) : null}
          {item.verifiedCount !== undefined && item.verifiedCount > 0 ? (
            <span className="hidden rounded-md bg-success/12 px-1.5 py-0.5 text-2xs font-medium tabular-nums text-success sm:inline-flex">
              核实 {item.verifiedCount}
            </span>
          ) : null}
          {canOpen ? (
            <ChevronRightIcon
              aria-hidden
              strokeWidth={1.5}
              className="size-4 text-muted-foreground/70 transition-transform group-hover/deliv:translate-x-0.5 group-hover/deliv:text-foreground"
            />
          ) : null}
        </span>
      </button>
    </DocumentHoverCard>
  )
}

function TurnDeliverableList({
  items,
  collapsedLimit = 4,
  onOpen,
  onDownload,
  className,
}: TurnDeliverableListProps) {
  const [expanded, setExpanded] = React.useState(false)
  if (items.length === 0) return null

  const hasOverflow = items.length > collapsedLimit
  const visible =
    hasOverflow && !expanded ? items.slice(0, collapsedLimit) : items
  const hiddenCount = items.length - visible.length

  return (
    <div
      data-slot="turn-deliverable-list"
      className={cn("flex w-full min-w-0 flex-col gap-2 pt-1", className)}
    >
      <div className="grid min-w-0 grid-cols-1 gap-2">
        {visible.map((item) => (
          <TurnDeliverableCard
            key={item.id}
            item={item}
            {...(onOpen ? { onOpen } : {})}
            {...(onDownload ? { onDownload } : {})}
          />
        ))}
      </div>

      {hasOverflow ? (
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="inline-flex w-fit cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          {expanded ? (
            <>
              <ChevronUpIcon aria-hidden className="size-3.5" />
              收起交付物列表
            </>
          ) : (
            <>
              <ChevronDownIcon aria-hidden className="size-3.5" />
              展开其余 <span className="tabular-nums">{hiddenCount}</span> 项交付物
            </>
          )}
        </button>
      ) : null}
    </div>
  )
}

export { TurnDeliverableCard, TurnDeliverableList }
