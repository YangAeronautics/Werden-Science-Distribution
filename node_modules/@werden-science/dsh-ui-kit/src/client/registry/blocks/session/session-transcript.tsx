"use client"

import * as React from "react"
import { ArrowUpIcon, ChevronRightIcon, Loader2Icon, PlayIcon } from "lucide-react"

import { cn } from "../../lib/utils.ts"
import { Button } from "../../ui/button.tsx"
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../../ui/empty.tsx"
import { MarkdownView } from "../../ui/markdown-view.tsx"
import {
  Message,
  MessageContent,
  MessageFooter,
  MessageHeader,
} from "../../ui/message.tsx"
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerViewport,
} from "../../ui/message-scroller.tsx"
import { Skeleton } from "../../ui/skeleton.tsx"
import { ThreadNotice, type ThreadNoticeKind } from "../../ui/thread-notice.tsx"
import { ToolCallCard, type ToolCallCardProps } from "../../ui/tool-call-card.tsx"
import { TurnRail } from "../../ui/turn-rail.tsx"

export type SessionTranscriptStatus = "running" | "waiting" | "idle" | "unknown"

export type SessionTranscriptPart =
  | { type: "text"; markdown: string }
  | { type: "reasoning"; text: string; durationLabel?: string }
  | { type: "tool"; tool: ToolCallCardProps }
  | { type: "notice"; kind: ThreadNoticeKind; title: string; summary?: string; detail?: string }

export interface SessionTranscriptMessage {
  id: string
  role: "user" | "assistant" | "system"
  authorLabel?: string
  /** 已格式化的时间；不在组件内解析，避免时区歧义 */
  at?: string
  /** 所属回合，用于回合导航定位 */
  turnId?: string
  /** 尾部打字光标 + 「生成中」 */
  streaming?: boolean
  parts: SessionTranscriptPart[]
}

export interface SessionTranscriptTurn {
  id: string
  label: string
  /** TurnRail 悬停卡里的回答摘要 */
  excerpt?: string
  tokens?: number
}

export interface SessionTranscriptProps extends Omit<React.ComponentProps<"section">, "title"> {
  title: string
  subtitle?: string
  status?: SessionTranscriptStatus
  model?: string
  startedAt?: string
  updatedAt?: string
  messages: SessionTranscriptMessage[]
  turns?: SessionTranscriptTurn[]
  hasMoreBefore?: boolean
  loadingBefore?: boolean
  onLoadBefore?: () => void
  onResume?: () => void
  resumeLabel?: string
  actions?: React.ReactNode
  loading?: boolean
  emptyLabel?: string
  className?: string
}

const STATUS_META: Record<SessionTranscriptStatus, { label: string; dot: string; text: string }> = {
  running: { label: "运行中", dot: "bg-success", text: "text-success" },
  waiting: { label: "等待输入", dot: "bg-warning", text: "text-warning" },
  idle: { label: "空闲", dot: "bg-muted-foreground", text: "text-muted-foreground" },
  unknown: { label: "未知", dot: "bg-muted-foreground/50", text: "text-muted-foreground" },
}

const STAMP = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "UTC",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
})

const TOKENS = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 })

function formatStamp(iso?: string): string | null {
  if (!iso) return null
  const parsed = Date.parse(iso)
  return Number.isNaN(parsed) ? null : STAMP.format(parsed)
}

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-reduced-motion: reduce)").matches
    : false
}

function PartView({ part }: { part: SessionTranscriptPart }) {
  switch (part.type) {
    case "text":
      // 标题从 h5 起排：正文里的 `#` 不会在展位里再造一个 h2
      return <MarkdownView source={part.markdown} headingOffset={4} className="min-w-0" />
    case "reasoning":
      return (
        <details className="group/reasoning min-w-0 rounded-lg border border-border/70 bg-muted/30 px-3 py-2">
          <summary className="flex cursor-pointer list-none items-center gap-1.5 text-xs text-muted-foreground marker:content-none">
            <ChevronRightIcon className="size-3 shrink-0 transition-transform group-open/reasoning:rotate-90 motion-reduce:transition-none" aria-hidden="true" />
            思考过程{part.durationLabel ? ` · ${part.durationLabel}` : ""}
          </summary>
          <p className="mt-2 whitespace-pre-wrap text-xs leading-relaxed text-muted-foreground">{part.text}</p>
        </details>
      )
    case "tool":
      return <div className="w-full min-w-0"><ToolCallCard {...part.tool} /></div>
    case "notice":
      return <ThreadNotice kind={part.kind} title={part.title} summary={part.summary ?? ""} detail={part.detail} />
    default: {
      const unhandled: never = part
      return unhandled
    }
  }
}

/**
 * 历史会话正文：粘性会话头 + 回合导航 + 可回溯的完整对话。
 * 回合导航在宽容器里用右侧刻度轨（TurnRail），窄于约 900px 时收进头部下方的横向徽标条，
 * 保证手机上仍能一键跳到某一轮，而不是把正文挤成一条窄缝。
 */
export function SessionTranscript({
  title,
  subtitle,
  status = "unknown",
  model,
  startedAt,
  updatedAt,
  messages,
  turns,
  hasMoreBefore = false,
  loadingBefore = false,
  onLoadBefore,
  onResume,
  resumeLabel = "恢复会话",
  actions,
  loading = false,
  emptyLabel = "这个会话还没有消息",
  className,
  ...props
}: SessionTranscriptProps) {
  const anchors = React.useRef(new Map<string, HTMLDivElement>())
  const anchorRefs = React.useRef(new Map<string, (node: HTMLDivElement | null) => void>())
  const [activeTurn, setActiveTurn] = React.useState<string | undefined>(turns?.at(-1)?.id)

  const register = React.useCallback((id: string) => {
    // 每个 id 只建一次回调，否则每次渲染（含 activeTurn 变化）React 都会 detach/attach 全部锚点
    const cached = anchorRefs.current.get(id)
    if (cached) return cached
    const callback = (node: HTMLDivElement | null) => {
      if (node) anchors.current.set(id, node)
      else anchors.current.delete(id)
    }
    anchorRefs.current.set(id, callback)
    return callback
  }, [])

  const goToTurn = React.useCallback(
    (turnId: string) => {
      setActiveTurn(turnId)
      const first = messages.find((message) => message.turnId === turnId)
      if (!first) return
      anchors.current.get(first.id)?.scrollIntoView({
        block: "start",
        behavior: prefersReducedMotion() ? "auto" : "smooth",
      })
    },
    [messages]
  )

  const statusMeta = STATUS_META[status]
  const stamp = formatStamp(startedAt)
  const updated = formatStamp(updatedAt)
  const meta = [model, stamp ? `开始 ${stamp} UTC` : null, updated ? `更新 ${updated} UTC` : null].filter(Boolean).join(" · ")
  const railItems = (turns ?? []).map((turn) => ({ id: turn.id, label: turn.label, excerpt: turn.excerpt }))

  return (
    <section
      {...props}
      data-slot="block-session-transcript"
      data-status={status}
      aria-label={`会话正文 ${title}`}
      className={cn("@container/transcript flex h-[560px] max-h-[85vh] w-full min-w-0 flex-col overflow-hidden rounded-xl border bg-card text-card-foreground shadow-xs", className)}
    >
      <header className="sticky top-0 z-20 flex shrink-0 flex-col gap-1.5 border-b bg-card/95 px-4 py-3 backdrop-blur">
        <div className="flex min-w-0 items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className={cn("size-2 shrink-0 rounded-full", statusMeta.dot, status === "running" && "animate-pulse motion-reduce:animate-none")} aria-hidden="true" />
            <h3 className="min-w-0 truncate text-sm font-semibold text-foreground">{title}</h3>
            <span className={cn("shrink-0 text-xs font-medium", statusMeta.text)}>{statusMeta.label}</span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {onResume ? (
              <Button size="xs" onClick={onResume}>
                <PlayIcon aria-hidden="true" />
                {resumeLabel}
              </Button>
            ) : null}
            {actions}
          </div>
        </div>
        {meta ? <p className="truncate text-xs text-muted-foreground tabular-nums">{meta}</p> : null}
        {subtitle ? <p className="truncate text-xs text-muted-foreground">{subtitle}</p> : null}
      </header>

      {turns && turns.length > 0 && !loading ? (
        <div className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b px-3 py-2 @4xl/transcript:hidden">
          {turns.map((turn) => (
            <Button
              key={turn.id}
              size="xs"
              variant={turn.id === activeTurn ? "secondary" : "ghost"}
              aria-current={turn.id === activeTurn ? "true" : undefined}
              onClick={() => goToTurn(turn.id)}
              className="shrink-0"
            >
              {turn.label}
              {turn.tokens ? <span className="text-muted-foreground tabular-nums">{TOKENS.format(turn.tokens)}</span> : null}
            </Button>
          ))}
        </div>
      ) : null}

      <div className="flex min-h-0 min-w-0 flex-1">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {loading ? (
            <div role="status" aria-busy="true" aria-live="polite" className="flex flex-col gap-4 p-4">
              <span className="sr-only">正在加载会话正文</span>
              {Array.from({ length: 4 }).map((_, index) => (
                <div key={index} className={cn("flex flex-col gap-2", index % 2 === 1 && "items-end")}>
                  <Skeleton className="h-2.5 w-24" />
                  <Skeleton className={cn("h-16", index % 2 === 1 ? "w-2/3" : "w-full")} />
                </div>
              ))}
            </div>
          ) : messages.length === 0 ? (
            <Empty className="m-4 rounded-xl border border-dashed">
              <EmptyHeader>
                <EmptyTitle>{emptyLabel}</EmptyTitle>
                <EmptyDescription>切回该会话或恢复对话后，这里会按回合补齐历史正文。</EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <MessageScroller className="min-h-0 flex-1">
              <MessageScrollerViewport className="px-4 py-4">
                <MessageScrollerContent>
                  {hasMoreBefore ? (
                    <MessageScrollerItem className="flex justify-center">
                      <Button size="xs" variant="outline" disabled={loadingBefore} onClick={onLoadBefore}>
                        {loadingBefore ? <Loader2Icon className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <ArrowUpIcon aria-hidden="true" />}
                        {loadingBefore ? "加载中…" : "加载更早"}
                      </Button>
                    </MessageScrollerItem>
                  ) : null}

                  {messages.map((message) => {
                    const isUser = message.role === "user"
                    const isSystem = message.role === "system"
                    return (
                      <MessageScrollerItem key={message.id} ref={register(message.id)} data-turn-id={message.turnId} className="scroll-mt-24">
                        <Message align={isUser ? "end" : "start"} data-role={message.role}>
                          <MessageContent>
                            <MessageHeader className={cn(isSystem && "justify-center")}>
                              <span className="truncate">{message.authorLabel ?? (isUser ? "你" : isSystem ? "系统" : "助手")}</span>
                              {message.at ? <span className="ml-2 shrink-0 tabular-nums opacity-70">{message.at}</span> : null}
                            </MessageHeader>

                            {isSystem ? (
                              <div className="mx-auto w-full max-w-[92%] text-center text-xs text-muted-foreground">
                                {message.parts.map((part, index) => (
                                  <PartView key={index} part={part} />
                                ))}
                              </div>
                            ) : (
                              <div className={cn("flex min-w-0 flex-col gap-2.5", isUser && "max-w-[85%] self-end rounded-2xl bg-secondary px-3.5 py-2.5")}>
                                {message.parts.map((part, index) => (
                                  <PartView key={index} part={part} />
                                ))}
                              </div>
                            )}

                            {message.streaming ? (
                              <MessageFooter className={cn(isUser && "justify-end")}>
                                <span className="flex items-center gap-1.5">
                                  <span className="size-1.5 animate-pulse rounded-full bg-primary motion-reduce:animate-none" aria-hidden="true" />
                                  生成中
                                </span>
                              </MessageFooter>
                            ) : null}
                          </MessageContent>
                        </Message>
                      </MessageScrollerItem>
                    )
                  })}
                  {/* 锚点：让最后一条消息与底部按钮之间留一点呼吸 */}
                  <MessageScrollerItem aria-hidden="true" className="h-2" />
                </MessageScrollerContent>
              </MessageScrollerViewport>
              <MessageScrollerButton direction="end" />
            </MessageScroller>
          )}
        </div>

        {turns && turns.length > 0 && !loading ? (
          <aside className="hidden shrink-0 border-l pr-1 @4xl/transcript:flex">
            <TurnRail items={railItems} activeId={activeTurn} onSelect={goToTurn} />
          </aside>
        ) : null}
      </div>
    </section>
  )
}
