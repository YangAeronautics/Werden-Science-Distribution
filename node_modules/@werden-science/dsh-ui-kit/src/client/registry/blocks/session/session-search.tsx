"use client"

import * as React from "react"
import { ArrowUpRightIcon, SearchIcon, XIcon } from "lucide-react"

import { getAgentBrand, type AgentBrand, type AgentBrandId } from "../../lib/agent-brands.ts"
import { cn } from "../../lib/utils.ts"
import { AgentMark } from "../../ui/agent-mark.tsx"
import { Button } from "../../ui/button.tsx"
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../../ui/empty.tsx"
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "../../ui/input-group.tsx"
import { Skeleton } from "../../ui/skeleton.tsx"

export type SessionSearchRole = "user" | "assistant" | "system"

export interface SessionSearchHit {
  sessionId: string
  title: string
  /** 命中所属客户端：品牌 id 或完整 brand；缺省不显示标记 */
  agent?: AgentBrandId | AgentBrand | string
  role: SessionSearchRole
  snippet: string
  /** 已格式化的时间，组件不自行计算 */
  at?: string
  /** 命中区间；越界或长度为 0 时整段不高亮，避免切错文字 */
  match?: { start: number; length: number }
}

export interface SessionSearchProps
  extends Omit<React.ComponentProps<"section">, "children" | "onSelect" | "results"> {
  query: string
  onQueryChange: (next: string) => void
  results: SessionSearchHit[]
  loading?: boolean
  onOpenSession?: (sessionId: string) => void
  activeId?: string
  placeholder?: string
  emptyLabel?: string
}

const ROLE: Record<SessionSearchRole, { label: string; shell: string }> = {
  user: { label: "用户", shell: "border-border bg-muted text-muted-foreground" },
  assistant: { label: "助手", shell: "border-primary/30 bg-primary/15 text-primary" },
  system: { label: "系统", shell: "border-warning/30 bg-warning/15 text-warning" },
}

/** 命中区间可能来自后端全文检索，必须按片段长度裁剪后再切分 */
function Highlighted({ text, match }: { text: string; match?: SessionSearchHit["match"] }) {
  if (!match || !Number.isFinite(match.start) || !Number.isFinite(match.length)) return <>{text}</>
  const start = Math.max(0, Math.min(text.length, Math.trunc(match.start)))
  const end = Math.max(start, Math.min(text.length, start + Math.trunc(match.length)))
  if (end === start) return <>{text}</>
  return (
    <>
      {text.slice(0, start)}
      <mark className="rounded-sm bg-primary/20 px-0.5 text-foreground">{text.slice(start, end)}</mark>
      {text.slice(end)}
    </>
  )
}

function HitCard({
  hit,
  active,
  onOpen,
}: {
  hit: SessionSearchHit
  active: boolean
  onOpen?: SessionSearchProps["onOpenSession"]
}) {
  const role = ROLE[hit.role]
  const brand = hit.agent ? getAgentBrand(hit.agent) : null

  return (
    <li
      data-slot="block-session-search-hit"
      data-active={active || undefined}
      className={cn(
        "flex min-w-0 flex-col gap-1.5 rounded-lg border border-border bg-card px-3 py-2",
        active && "border-primary/40 bg-accent/30"
      )}
    >
      <div className="flex min-w-0 items-center gap-2">
        <span className={cn("shrink-0 rounded-full border px-1.5 py-0.5 text-xs font-medium", role.shell)}>
          {role.label}
        </span>
        <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">{hit.title}</span>
        {hit.at ? <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{hit.at}</span> : null}
        {onOpen ? (
          <Button
            size="xs"
            variant={active ? "secondary" : "ghost"}
            onClick={() => onOpen(hit.sessionId)}
            aria-label={`打开会话 ${hit.title}`}
          >
            打开会话
            <ArrowUpRightIcon aria-hidden="true" />
          </Button>
        ) : null}
      </div>

      <p className="line-clamp-2 text-sm leading-relaxed text-foreground/90">
        <Highlighted text={hit.snippet} match={hit.match} />
      </p>

      {brand ? (
        <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          <AgentMark brand={brand} size="xs" decorative />
          <span className="truncate">{brand.name}</span>
        </div>
      ) : null}
    </li>
  )
}

/**
 * 跨会话全文检索结果：命中片段用 <mark> 标出，但高亮区间来自后端，
 * 所以先按片段长度裁剪再切分 —— 越界的 match 只会安静地不高亮，不会切错字。
 */
export function SessionSearch({
  query,
  onQueryChange,
  results,
  loading = false,
  onOpenSession,
  activeId,
  placeholder = "搜索全部会话…",
  emptyLabel = "没有匹配的片段",
  className,
  ...props
}: SessionSearchProps) {
  const trimmed = query.trim()
  const target = activeId ?? results[0]?.sessionId
  // 同一会话可能命中多段；只把首条标为 active，否则好几张卡同时“选中”、回车目标也含糊
  const firstHit = React.useMemo(() => {
    const map = new Map<string, number>()
    results.forEach((hit, index) => {
      if (!map.has(hit.sessionId)) map.set(hit.sessionId, index)
    })
    return map
  }, [results])

  return (
    <section
      {...props}
      data-slot="block-session-search"
      aria-label="会话搜索"
      aria-busy={loading || undefined}
      onKeyDown={(event) => {
        props.onKeyDown?.(event)
        // 只在搜索框里回车时接管；结果卡里的按钮自己处理回车，避免双触发
        if (event.key !== "Enter" || !(event.target instanceof HTMLInputElement)) return
        if (!target || !onOpenSession) return
        event.preventDefault()
        onOpenSession(target)
      }}
      className={cn("@container/search flex w-full min-w-0 flex-col gap-2", className)}
    >
      <InputGroup className="h-9">
        <InputGroupAddon align="inline-start">
          <SearchIcon aria-hidden="true" />
        </InputGroupAddon>
        <InputGroupInput
          value={query}
          placeholder={placeholder}
          aria-label="搜索会话内容"
          onChange={(event) => onQueryChange(event.target.value)}
        />
        {query ? (
          <InputGroupAddon align="inline-end">
            <InputGroupButton size="icon-xs" aria-label="清空搜索" onClick={() => onQueryChange("")}>
              <XIcon aria-hidden="true" />
            </InputGroupButton>
          </InputGroupAddon>
        ) : null}
      </InputGroup>

      <div
        className="flex min-w-0 items-center justify-between gap-2 text-xs text-muted-foreground"
        aria-live="polite"
      >
        <span className="truncate tabular-nums">
          {loading ? "正在检索…" : trimmed ? `找到 ${results.length} 条命中` : "输入关键词，检索全部会话正文"}
        </span>
        {trimmed && !loading ? <span className="shrink-0">Enter 打开第一条</span> : null}
      </div>

      {loading ? (
        <div role="status" aria-live="polite" className="flex flex-col gap-2">
          <span className="sr-only">正在检索会话</span>
          {Array.from({ length: 3 }).map((_, index) => (
            <div key={index} className="flex flex-col gap-2 rounded-lg border border-border px-3 py-2">
              <Skeleton className="h-3.5 w-2/3" />
              <Skeleton className="h-3 w-full" />
              <Skeleton className="h-3 w-1/3" />
            </div>
          ))}
        </div>
      ) : results.length === 0 ? (
        <Empty className="border-0 py-6">
          <EmptyHeader>
            <EmptyTitle className="text-sm">{trimmed ? emptyLabel : "还没有搜索"}</EmptyTitle>
            <EmptyDescription>
              {trimmed ? "换个关键词，或只保留更短的一段。" : "试试项目名、模型名或对话里的一句话。"}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <ul className="flex min-w-0 flex-col gap-1.5">
          {results.map((hit, index) => (
            <HitCard
              key={`${hit.sessionId}-${hit.role}-${hit.match?.start ?? "none"}-${index}`}
              hit={hit}
              active={activeId === hit.sessionId && firstHit.get(hit.sessionId) === index}
              onOpen={onOpenSession}
            />
          ))}
        </ul>
      )}
    </section>
  )
}
