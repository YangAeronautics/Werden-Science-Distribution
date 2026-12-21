"use client"

import * as React from "react"
import {
  ArchiveIcon,
  CheckIcon,
  GitBranchPlusIcon,
  LayersIcon,
  LightbulbIcon,
  Link2Icon,
  PackagePlusIcon,
  PencilIcon,
  RefreshCwIcon,
  SparklesIcon,
  XIcon,
  type LucideIcon,
} from "lucide-react"

import { cn } from "../lib/utils.ts"
import { Button } from "./button.tsx"

export type CanvasProposalKind =
  | "refine-question"
  | "spawn-question"
  | "synthesize-deliverable"
  | "create-hypothesis"
  | "attach-object"
  | "create-question"
  | "link-questions"
  | "shelve-question"
  | "create-object"

export type CanvasProposalState = "pending" | "accepted" | "dismissed"

/** `comfortable` 用于对话流里的完整卡；`compact` 用于画布浮层里的一行一条。 */
export type CanvasProposalDensity = "comfortable" | "compact"

/** 一条要点：纯文本，或「标签 + 值」。 */
export type CanvasProposalHighlight =
  | string
  | { readonly label: string; readonly value: string }

export interface CanvasProposalCardProps
  extends Omit<React.ComponentProps<"section">, "title"> {
  /** 建议动作类型 */
  kind: CanvasProposalKind
  /** 提议标题（例如“迭代 Q2 表述至 v4”） */
  title: string
  /** 建议理由与将写入画布的结构化摘要 */
  summary: string
  /** 可选对比或关键变更要点 */
  highlights?: readonly CanvasProposalHighlight[]
  /** 采纳状态 */
  state?: CanvasProposalState
  /** 展示密度；缺省为 comfortable */
  density?: CanvasProposalDensity
  onAccept?: () => void
  onDismiss?: () => void
  /** 打开编辑面板；缺省时不显示编辑动作 */
  onEdit?: () => void
}

function proposalMeta(kind: CanvasProposalKind): {
  label: string
  Icon: LucideIcon
  accept: string
} {
  switch (kind) {
    case "refine-question":
      return {
        label: "版本演进建议",
        Icon: RefreshCwIcon,
        accept: "采纳并写入画布",
      }
    case "spawn-question":
      return {
        label: "派生下游问题",
        Icon: GitBranchPlusIcon,
        accept: "采纳并写入画布",
      }
    case "synthesize-deliverable":
      return {
        label: "合成产出 Object",
        Icon: LayersIcon,
        accept: "采纳并写入画布",
      }
    case "create-hypothesis":
      return {
        label: "新建猜想 Idea",
        Icon: LightbulbIcon,
        accept: "采纳为猜想",
      }
    case "attach-object":
      return {
        label: "挂载对象",
        Icon: Link2Icon,
        accept: "采纳并挂载",
      }
    case "create-question":
      return {
        label: "新建问题",
        Icon: GitBranchPlusIcon,
        accept: "采纳并写入画布",
      }
    case "link-questions":
      return {
        label: "问题连线",
        Icon: Link2Icon,
        accept: "采纳并写入画布",
      }
    case "shelve-question":
      return {
        label: "搁置路线",
        Icon: ArchiveIcon,
        accept: "采纳并写入画布",
      }
    case "create-object":
      return {
        label: "新建 Object",
        Icon: PackagePlusIcon,
        accept: "采纳并创建",
      }
    default: {
      const unreachable: never = kind
      return unreachable
    }
  }
}

/**
 * 半自动幽灵态变更建议卡（CanvasProposalCard）。
 * 画布保持“半自动化”策略：Agent 不会未经确认擅自篡改拓扑，而是提出虚线幽灵态变更建议，
 * 由研究者审阅后一键“采纳并写入画布”或忽略，所有写入支持撤销。
 *
 * `create-hypothesis` 用于 Agent 提议新猜想：采纳后猜想以草稿态上画布，
 * 验证标准仍需研究者确认后才可派发实验。
 */
function CanvasProposalCard({
  kind,
  title,
  summary,
  highlights = [],
  state = "pending",
  density = "comfortable",
  onAccept,
  onDismiss,
  onEdit,
  className,
  ...props
}: CanvasProposalCardProps) {
  const meta = proposalMeta(kind)
  const Icon = meta.Icon
  const compact = density === "compact"

  return (
    <section
      data-slot="canvas-proposal-card"
      data-kind={kind}
      data-state={state}
      data-density={density}
      className={cn(
        "flex w-full text-left transition-colors motion-reduce:transition-none",
        compact
          ? "flex-row items-center gap-2 rounded-lg border px-2.5 py-2"
          : "flex-col gap-2.5 rounded-xl border p-3",
        state === "pending" && "border-dashed border-glow/60 bg-glow/5",
        state === "accepted" && "border-success/40 bg-success/10",
        state === "dismissed" && "border-border bg-muted/40 opacity-75",
        className
      )}
      {...props}
    >
      <div
        className={cn(
          "flex items-center gap-2 text-xs",
          compact ? "shrink-0" : "justify-between"
        )}
      >
        <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-foreground">
          <Icon aria-hidden="true" className="size-3.5 shrink-0 text-glow" />
          {compact ? null : <span className="truncate">{meta.label}</span>}
        </span>
        {compact && state === "pending" ? null : state === "pending" ? (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-secondary px-2 py-0.5 text-xs text-secondary-foreground">
            <SparklesIcon aria-hidden="true" className="size-3" />
            待确认
          </span>
        ) : state === "accepted" ? (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-success/15 px-2 py-0.5 text-xs font-medium text-success">
            <CheckIcon aria-hidden="true" className="size-3" />
            已写入画布
          </span>
        ) : (
          <span className="shrink-0 text-xs text-muted-foreground">已忽略</span>
        )}
      </div>

      <div className={cn("flex min-w-0 flex-col gap-1", compact && "flex-1")}>
        <h4
          className={cn(
            "leading-snug text-foreground",
            compact ? "truncate text-xs font-medium" : "text-sm font-semibold"
          )}
        >
          {title}
        </h4>
        {compact ? null : (
          <p className="text-xs leading-relaxed text-muted-foreground">{summary}</p>
        )}
      </div>

      {!compact && highlights.length > 0 ? (
        <ul className="flex flex-col gap-0.5 text-xs text-foreground">
          {highlights.map((item, index) => {
            const line = typeof item === "string" ? { label: null, value: item } : item
            return (
              <li
                key={`${line.label ?? ""}:${line.value}:${index}`}
                className="flex items-baseline gap-2 leading-relaxed"
              >
                <span
                  aria-hidden="true"
                  className="mt-1.5 size-1 shrink-0 self-start rounded-full bg-chart-2"
                />
                {line.label ? (
                  <span className="min-w-10 shrink-0 whitespace-nowrap text-muted-foreground">
                    {line.label}
                  </span>
                ) : null}
                <span className="min-w-0">{line.value}</span>
              </li>
            )
          })}
        </ul>
      ) : null}

      {state === "pending" && (onAccept || onDismiss || onEdit) ? (
        <div
          className={cn(
            "flex flex-wrap items-center gap-1.5",
            compact ? "shrink-0" : "justify-end pt-0.5"
          )}
        >
          {onDismiss ? (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              aria-label={compact ? "忽略" : undefined}
              onClick={onDismiss}
            >
              <XIcon aria-hidden="true" />
              {compact ? null : "忽略"}
            </Button>
          ) : null}
          {onEdit ? (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              aria-label={compact ? "编辑" : undefined}
              onClick={onEdit}
            >
              <PencilIcon aria-hidden="true" />
              {compact ? null : "编辑"}
            </Button>
          ) : null}
          {onAccept ? (
            <Button type="button" variant="default" size="xs" onClick={onAccept}>
              <CheckIcon aria-hidden="true" />
              {compact ? "接受" : meta.accept}
            </Button>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}

export { CanvasProposalCard }
