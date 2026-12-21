"use client"

import * as React from "react"

import { formatKpiValue } from "../../lib/kpi-format.ts"
import { cn } from "../../lib/utils.ts"

/** 未知运行状态和只读历史都不是「空闲」。 */
export type SessionRowState = "running" | "waiting" | "idle" | "verifying" | "unknown" | "archive"

export interface SessionRowData {
  id: string
  title: string
  status: SessionRowState
  project?: string
  model?: string
  client?: string
  /** 已格式化好的相对时间，如「12 分钟前」；组件不自行计算时间差以保持确定性 */
  updatedAt?: string
  /** 会话累计 tokens；null 视为未统计，显示破折号 */
  tokens?: number | null
  /** 累计成本，币种随 currency */
  cost?: number | null
  currency?: string
  /** 上下文占用百分比（0–100）；null 表示该会话没有上下文概念 */
  contextPercent?: number | null
}

export interface SessionRowProps
  extends Omit<React.ComponentProps<"article">, "children" | "onSelect"> {
  session: SessionRowData
  /** 当前选中行：仅描边强调，不改变布局 */
  active?: boolean
  /** 提供后整行可点击/回车，用于打开会话详情 */
  onSelect?: (id: string) => void
}

const STATE_META: Record<SessionRowState, { label: string; shell: string; dot: string }> = {
  running: { label: "运行中", shell: "bg-success/15 text-success", dot: "bg-success" },
  waiting: { label: "等待输入", shell: "bg-warning/15 text-warning", dot: "bg-warning" },
  idle: { label: "空闲", shell: "bg-muted text-muted-foreground", dot: "bg-muted-foreground/60" },
  verifying: { label: "校验中", shell: "bg-primary/15 text-primary", dot: "bg-primary" },
  unknown: { label: "未知", shell: "bg-muted text-muted-foreground", dot: "border border-muted-foreground" },
  archive: { label: "只读", shell: "bg-info/15 text-info", dot: "bg-info" },
}

/**
 * 会话单行：状态、标题、项目/模型/客户端、token、成本与上下文条。
 * 容器窄时右侧数字换行到下方，宽时与标题同排对齐，保证列表在高密度后台里仍可扫读。
 */
export function SessionRow({
  session,
  active = false,
  onSelect,
  className,
  onClick,
  ...props
}: SessionRowProps) {
  const interactive = typeof onSelect === "function"
  const state = STATE_META[session.status]
  const hasContext =
    typeof session.contextPercent === "number" &&
    Number.isFinite(session.contextPercent)
  const context = hasContext
    ? Math.min(100, Math.max(0, session.contextPercent as number))
    : null

  const tokens =
    session.tokens === undefined || session.tokens === null
      ? "—"
      : formatKpiValue({ value: session.tokens, format: "compact", decimals: 1 })
  const cost =
    session.cost === undefined || session.cost === null
      ? "—"
      : formatKpiValue({
          value: session.cost,
          format: "currency",
          currency: session.currency ?? "USD",
        })

  return (
    <article
      {...props}
      data-slot="block-session-row"
      data-state={session.status}
      data-active={active || undefined}
      role={interactive ? "button" : undefined}
      tabIndex={interactive ? 0 : undefined}
      aria-current={active ? "true" : undefined}
      onClick={
        interactive
          ? () => {
              onSelect?.(session.id)
            }
          : onClick
      }
      onKeyDown={
        interactive
          ? (event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault()
                onSelect?.(session.id)
              }
            }
          : undefined
      }
      className={cn(
        "@container/row group flex w-full min-w-0 flex-col gap-2 border-b border-border/70 px-3 py-2.5 text-left transition-colors duration-150 last:border-b-0 motion-reduce:transition-none",
        active && "bg-accent/50",
        interactive &&
          "cursor-pointer hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
        className
      )}
    >
      <div className="flex min-w-0 items-start gap-2.5">
        <span
          aria-hidden="true"
          className={cn(
            "mt-1.5 size-2 shrink-0 rounded-full",
            session.status === "running" && "motion-safe:animate-pulse",
            state.dot
          )}
        />

        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex min-w-0 items-center gap-2">
            <p className="truncate text-sm font-medium text-foreground">
              {session.title}
            </p>
            <span
              className={cn(
                "shrink-0 rounded-full px-1.5 py-0.5 text-xs font-medium whitespace-nowrap",
                state.shell
              )}
            >
              {state.label}
            </span>
          </div>

          <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground">
            {session.project ? (
              <span className="max-w-[12rem] truncate">{session.project}</span>
            ) : null}
            {session.model ? (
              <>
                <span aria-hidden="true" className="text-border">
                  ·
                </span>
                <span className="max-w-[12rem] truncate">{session.model}</span>
              </>
            ) : null}
            {session.client ? (
              <>
                <span aria-hidden="true" className="text-border">
                  ·
                </span>
                <span className="truncate">{session.client}</span>
              </>
            ) : null}
            {session.updatedAt ? (
              <>
                <span aria-hidden="true" className="text-border">
                  ·
                </span>
                <span className="shrink-0 tabular-nums">{session.updatedAt}</span>
              </>
            ) : null}
          </div>

          {context !== null ? (
            <div className="flex min-w-0 items-center gap-2 pt-0.5">
              {/* 本地条形：上下文阈值色是行内语义，不该改写 Progress 内部节点的颜色 */}
              <div
                role="img"
                aria-label={`上下文占用 ${context}%`}
                className="h-1 w-full min-w-8 overflow-hidden rounded-full bg-primary/20"
              >
                <div
                  className={cn(
                    "h-full rounded-full transition-[width] duration-500 ease-out motion-reduce:transition-none",
                    context >= 90
                      ? "bg-destructive"
                      : context >= 70
                        ? "bg-warning"
                        : "bg-success"
                  )}
                  style={{ width: `${context}%` }}
                />
              </div>
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                上下文 {context}%
              </span>
            </div>
          ) : null}
        </div>

        <div className="flex shrink-0 flex-col items-end gap-0.5 @md/row:flex-row @md/row:items-center @md/row:gap-5">
          <div className="flex flex-col items-end gap-0.5">
            <span className="text-xs font-medium text-foreground tabular-nums">
              {tokens}
            </span>
            <span className="text-xs text-muted-foreground">tokens</span>
          </div>
          <div className="flex flex-col items-end gap-0.5">
            <span className="text-xs font-medium text-foreground tabular-nums">
              {cost}
            </span>
            <span className="text-xs text-muted-foreground">成本</span>
          </div>
        </div>
      </div>
    </article>
  )
}
