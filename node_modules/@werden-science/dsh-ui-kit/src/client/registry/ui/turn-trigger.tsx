"use client"

import * as React from "react"
import {
  AtSignIcon,
  ChevronDownIcon,
  ClockIcon,
  GitBranchIcon,
  GlobeIcon,
  ListTodoIcon,
  PlayIcon,
  PuzzleIcon,
  SendIcon,
  TargetIcon,
  UsersIcon,
  type LucideIcon,
} from "lucide-react"

import { cn } from "../lib/utils.ts"

/** 叫醒一轮回复的来源。不是用户气泡。 */
export type TurnTriggerKind =
  | "request"
  | "goal"
  | "agent-message"
  | "team-message"
  | "subagent-settled"
  | "webhook"
  | "github"
  | "schedule"
  | "tool-jobs"
  | "plugin"
  | "retry"

export interface TurnTriggerProps {
  kind?: TurnTriggerKind
  /** subagent-settled 的结束原因。不认识的原因不会说成成功。 */
  stopReason?: string
  /** webhook 的提供方。github 换成仓库图标。 */
  provider?: string
  /** 右侧时钟，如 11:33。 */
  time?: string
  /** 通知正文。展开后放在固定说明句下面。 */
  content?: string
  /** 空的续跑回执：一行小字，不画卡片。 */
  compact?: boolean
  defaultOpen?: boolean
  className?: string
}

function subagentTitle(reason: string | undefined): string {
  switch (reason) {
    case "completed":
      return "子智能体已完成任务"
    case "aborted":
      return "子智能体任务已停止"
    case "error":
      return "子智能体执行失败"
    case "max-tokens":
      return "子智能体已达 token 上限"
    case "refusal":
      return "子智能体拒绝执行"
    case undefined:
    case "":
      return "子任务状态更新"
    default:
      return "子智能体异常结束"
  }
}

function triggerTitle(kind: TurnTriggerKind, stopReason: string | undefined, provider: string | undefined): string {
  switch (kind) {
    case "request":
      return "收到执行请求"
    case "goal":
      return "继续执行目标"
    case "agent-message":
      return "收到任务消息"
    case "team-message":
      return "收到团队消息"
    case "subagent-settled":
      return subagentTitle(stopReason)
    case "webhook":
      return provider === "github" ? "收到 GitHub 事件" : "收到外部事件"
    case "github":
      return "收到 GitHub 事件"
    case "schedule":
      return "自动化任务"
    case "tool-jobs":
      return "后台任务状态更新"
    case "plugin":
      return "插件状态更新"
    case "retry":
      return "收到执行请求"
    default: {
      const unhandled: never = kind
      return unhandled
    }
  }
}

function triggerIcon(kind: TurnTriggerKind, provider: string | undefined): LucideIcon {
  switch (kind) {
    case "request":
    case "retry":
      return AtSignIcon
    case "goal":
      return TargetIcon
    case "agent-message":
      return SendIcon
    case "team-message":
      return UsersIcon
    case "subagent-settled":
      return UsersIcon
    case "github":
      return GitBranchIcon
    case "webhook":
      return provider === "github" ? GitBranchIcon : GlobeIcon
    case "schedule":
      return ClockIcon
    case "tool-jobs":
      return ListTodoIcon
    case "plugin":
      return PuzzleIcon
    default: {
      const unhandled: never = kind
      return unhandled
    }
  }
}

export function TurnTrigger({
  kind = "request",
  stopReason,
  provider,
  time,
  content,
  compact = false,
  defaultOpen = false,
  className,
}: TurnTriggerProps) {
  const [open, setOpen] = React.useState(defaultOpen)
  const title = triggerTitle(kind, stopReason, provider)
  const Icon = compact && kind === "retry" ? PlayIcon : triggerIcon(kind, provider)
  const bodyId = React.useId()

  if (compact) {
    return (
      <div
        data-slot="turn-trigger"
        data-kind={kind}
        data-compact=""
        className={cn("flex min-w-0 items-center gap-1.5 py-0.5 text-xs text-muted-foreground", className)}
      >
        <Icon aria-hidden className="size-3.5 shrink-0" />
        <span>{title}</span>
      </div>
    )
  }

  return (
    <section
      data-slot="turn-trigger"
      data-kind={kind}
      data-open={open ? "" : undefined}
      className={cn(
        "min-w-0 rounded-xl border border-border/70 bg-muted/70 text-muted-foreground",
        className
      )}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => setOpen((current) => !current)}
        className="flex w-full cursor-pointer items-center gap-2.5 px-4 py-3 text-left text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Icon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1">{title}</span>
        {time ? <time className="shrink-0 text-xs text-muted-foreground tabular-nums">{time}</time> : null}
        <ChevronDownIcon
          aria-hidden
          className={cn("size-3 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")}
        />
      </button>
      {open ? (
        <div id={bodyId} className="px-4 pb-3 pl-10">
          <p className="my-2 text-xs text-foreground/80">这条通知触发了本轮回复。</p>
          {content ? (
            <div className="max-h-60 overflow-auto text-xs break-words whitespace-pre-wrap text-muted-foreground">
              {content}
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}
