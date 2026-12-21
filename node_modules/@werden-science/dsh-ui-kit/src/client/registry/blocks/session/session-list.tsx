"use client"

import * as React from "react"
import { ChevronRightIcon, InboxIcon, MessageSquareIcon } from "lucide-react"

import {
  AGENT_BRANDS,
  getAgentBrand,
  type AgentBrand,
  type AgentBrandId,
} from "../../lib/agent-brands.ts"
import { formatKpiValue } from "../../lib/kpi-format.ts"
import { cn } from "../../lib/utils.ts"
import { AgentMark } from "../../ui/agent-mark.tsx"
import { ModelProviderMark } from "../../ui/model-provider-mark.tsx"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../../ui/empty.tsx"
import { Skeleton } from "../../ui/skeleton.tsx"

/** 未知运行状态和只读历史都不是「空闲」。 */
export type SessionListState = "running" | "waiting" | "idle" | "verifying" | "unknown" | "archive"

export interface SessionListItem {
  id: string
  title: string
  status: SessionListState
  /** 所属 Agent 客户端：品牌 id 或完整 AgentBrand；缺省时尝试按 client 匹配内置品牌 */
  agent?: AgentBrandId | AgentBrand | string
  /** 可选自定义 Agent 图标节点（例如工作台分身标识），传入时替代默认 AgentMark */
  agentLogo?: React.ReactNode
  /** 可选 Agent 显示名；缺省时依次回退到品牌名与 client */
  agentLabel?: string
  project?: string
  model?: string
  client?: string
  /** 已格式化的相对时间，组件不自行计算，保证 SSR 与客户端一致 */
  updatedAt?: string
  /** 分组主键（如 2026-12-11）与分组标题（如「今天 · 12 月 11 日」） */
  dayKey: string
  dayLabel: string
  tokens?: number | null
  cost?: number | null
  currency?: string
  contextPercent?: number | null
}

export type SessionGroupBy = "day" | "project"

/** onSelect 与 section 原生事件同名但语义不同，这里显式排除原生签名 */
export interface SessionListProps extends Omit<React.ComponentProps<"section">, "children" | "onSelect"> {
  items: SessionListItem[]
  /** 按天（默认，顺应「最近」心智）还是按项目分组 */
  groupBy?: SessionGroupBy
  loading?: boolean
  label?: string
  description?: string
  actions?: React.ReactNode
  selectedId?: string
  onSelect?: (id: string) => void
  emptyTitle?: string
  emptyDescription?: string
}

interface SessionGroup {
  key: string
  label: string
  items: SessionListItem[]
  tokens: number
  cost: number
  /** 组内是否真的有读数：全为 null 时组头要显示 —，而不是 0 */
  hasTokens: boolean
  hasCost: boolean
  /** 组内币种；混币种时不强行相加成一个大数字 */
  currency: string | null
  currencyMixed: boolean
}

const STATE: Record<SessionListState, { dot: string; text: string; pill: string; showPill: boolean }> = {
  running: {
    dot: "bg-success",
    text: "运行中",
    pill: "border-success/25 bg-success/10 text-success",
    showPill: true,
  },
  waiting: {
    dot: "bg-warning",
    text: "等待输入",
    pill: "border-warning/25 bg-warning/10 text-warning",
    showPill: true,
  },
  idle: {
    dot: "bg-muted-foreground/60",
    text: "空闲",
    pill: "border-border/60 bg-muted/50 text-muted-foreground",
    showPill: false,
  },
  verifying: {
    dot: "bg-primary",
    text: "校验中",
    pill: "border-primary/25 bg-primary/10 text-primary",
    showPill: true,
  },
  unknown: {
    dot: "border border-muted-foreground bg-transparent",
    text: "未知",
    pill: "border-border/60 bg-muted/40 text-muted-foreground",
    showPill: true,
  },
  archive: {
    dot: "bg-info",
    text: "只读",
    pill: "border-info/25 bg-info/10 text-info",
    showPill: true,
  },
}

const compact = (value: number) => formatKpiValue({ value, format: "compact", decimals: 1 })
const money = (value: number, currency: string) =>
  formatKpiValue({ value, format: "currency", currency })

function matchKnownBrand(value: string): AgentBrand | undefined {
  const needle = value.trim().toLowerCase()
  if (!needle) return undefined
  return (AGENT_BRANDS as readonly AgentBrand[]).find(
    (brand) =>
      brand.id === needle ||
      brand.name.toLowerCase() === needle ||
      brand.short.toLowerCase() === needle ||
      brand.aliases?.some((alias) => alias.toLowerCase() === needle)
  )
}

function resolveItemBrand(
  agent: SessionListItem["agent"],
  client: string | undefined
): AgentBrand | null {
  if (agent !== undefined) {
    if (typeof agent !== "string") return agent
    const matched = matchKnownBrand(agent)
    if (matched) return matched
    if (agent.trim()) return getAgentBrand(agent)
  }
  if (client) {
    return matchKnownBrand(client) ?? null
  }
  return null
}

/** 单次遍历完成分组与合计，省掉先 group 再 reduce 的第二趟扫描 */
function groupItems(items: SessionListItem[], groupBy: SessionGroupBy): SessionGroup[] {
  const map = new Map<string, SessionGroup>()
  for (const item of items) {
    const key = groupBy === "day" ? item.dayKey : (item.project ?? "未归属项目")
    const group = map.get(key) ?? {
      key,
      label: groupBy === "day" ? item.dayLabel : key,
      items: [],
      tokens: 0,
      cost: 0,
      hasTokens: false,
      hasCost: false,
      currency: null as string | null,
      currencyMixed: false,
    }
    group.items.push(item)
    if (typeof item.tokens === "number" && Number.isFinite(item.tokens)) {
      group.tokens += item.tokens
      group.hasTokens = true
    }
    if (typeof item.cost === "number" && Number.isFinite(item.cost)) {
      group.cost += item.cost
      group.hasCost = true
      const currency = item.currency ?? "USD"
      if (group.currency === null) group.currency = currency
      else if (group.currency !== currency) group.currencyMixed = true
    }
    map.set(key, group)
  }
  return Array.from(map.values())
}

function SessionListRow({
  item,
  selected,
  showUsage,
  hasAnyAgent,
  onSelect,
}: {
  item: SessionListItem
  selected: boolean
  showUsage: boolean
  hasAnyAgent: boolean
  onSelect?: ((id: string) => void) | undefined
}) {
  const interactive = typeof onSelect === "function"
  const state = STATE[item.status]
  const brand = resolveItemBrand(item.agent, item.client)
  const agentName = item.agentLabel ?? brand?.name ?? (item.agentLogo ? item.client : undefined)
  const hasAgentIdentity = Boolean(item.agentLogo || brand || item.agentLabel)
  const extraClient =
    item.client &&
    (!hasAgentIdentity ||
      item.client.trim().toLowerCase() !== (agentName ?? "").trim().toLowerCase())
      ? item.client
      : undefined
  const context =
    typeof item.contextPercent === "number" && Number.isFinite(item.contextPercent)
      ? Math.min(100, Math.max(0, item.contextPercent))
      : null

  const metaParts: { key: string; text: string; className: string }[] = []
  if (item.project) metaParts.push({ key: "project", text: item.project, className: "max-w-56 truncate" })
  if (item.model) metaParts.push({ key: "model", text: item.model, className: "max-w-44 truncate font-mono" })
  if (extraClient) metaParts.push({ key: "client", text: extraClient, className: "truncate" })
  const inlineUpdatedAt = item.updatedAt
    ? showUsage
      ? "inline"
      : "narrow-only"
    : null
  const showMetaRow = Boolean(agentName) || metaParts.length > 0 || inlineUpdatedAt !== null

  return (
    <div
      data-slot="block-session-list-row"
      data-state={item.status}
      data-selected={selected || undefined}
      role={interactive ? "button" : undefined}
      tabIndex={interactive ? 0 : undefined}
      aria-current={selected ? "true" : undefined}
      onClick={interactive ? () => onSelect?.(item.id) : undefined}
      onKeyDown={
        interactive
          ? (event) => {
              if (event.key !== "Enter" && event.key !== " ") return
              event.preventDefault()
              onSelect?.(item.id)
            }
          : undefined
      }
      className={cn(
        "group/row relative flex w-full min-w-0 items-center gap-3 border-b border-border/40 px-4 py-2.5 text-left transition-colors duration-150 last:border-b-0 motion-reduce:transition-none",
        interactive &&
          "cursor-pointer hover:bg-muted/45 focus-visible:bg-muted/45 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset focus-visible:outline-none",
        selected &&
          "bg-accent/55 before:absolute before:inset-y-2 before:left-0 before:w-0.5 before:rounded-r-full before:bg-primary"
      )}
    >
      {/* 左侧锚点：去边框轻底色块承载具体 Agent LOGO */}
      {hasAnyAgent ? (
        <div
          aria-hidden="true"
          data-slot={!agentName && hasAgentIdentity ? "block-session-list-agent" : undefined}
          className="flex size-7 shrink-0 items-center justify-center rounded-md bg-muted/50 transition-colors group-hover/row:bg-muted/80"
        >
          {item.agentLogo ? (
            <span className="inline-flex size-5 items-center justify-center [&>svg]:size-4">
              {item.agentLogo}
            </span>
          ) : brand ? (
            <AgentMark brand={brand} size="sm" decorative />
          ) : (
            <MessageSquareIcon strokeWidth={1.5} className="size-3.5 text-muted-foreground/70" />
          )}
        </div>
      ) : null}

      {/* 中间双行主内容：第 1 行标题 + 仅活跃/特殊态显示状态胶囊；第 2 行轻量 Agent 名 + 课题/模型/时间 */}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex min-w-0 items-center gap-2">
          <p className="min-w-0 truncate text-sm leading-snug font-medium text-foreground">
            {item.title}
          </p>
          {state.showPill ? (
            <span
              className={cn(
                "inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs leading-none font-medium whitespace-nowrap",
                state.pill
              )}
            >
              <span aria-hidden="true" className="relative flex size-1.5 shrink-0">
                {item.status === "running" ? (
                  <span
                    className={cn(
                      "absolute inset-0 rounded-full opacity-60 motion-safe:animate-ping motion-reduce:hidden",
                      state.dot
                    )}
                  />
                ) : null}
                <span className={cn("relative size-1.5 rounded-full", state.dot)} />
              </span>
              <span>{state.text}</span>
            </span>
          ) : null}
        </div>

        {showMetaRow ? (
          <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground">
            {agentName ? (
              <span
                data-slot="block-session-list-agent"
                className="max-w-32 shrink-0 truncate font-medium text-foreground/75"
              >
                {agentName}
              </span>
            ) : null}
            {metaParts.map((part, index) => (
              <React.Fragment key={part.key}>
                {agentName || index > 0 ? (
                  <span aria-hidden="true" className="text-muted-foreground/45">
                    ·
                  </span>
                ) : null}
                {part.key === "model" ? (
                  <span className={cn("inline-flex items-center gap-1", part.className)}>
                    <ModelProviderMark providerId={part.text} size={12} decorative />
                    <span className="truncate">{part.text}</span>
                  </span>
                ) : (
                  <span className={part.className}>{part.text}</span>
                )}
              </React.Fragment>
            ))}
            {inlineUpdatedAt === "inline" && item.updatedAt ? (
              <>
                {agentName || metaParts.length > 0 ? (
                  <span aria-hidden="true" className="text-muted-foreground/45">
                    ·
                  </span>
                ) : null}
                <span className="shrink-0 tabular-nums">{item.updatedAt}</span>
              </>
            ) : inlineUpdatedAt === "narrow-only" && item.updatedAt ? (
              <span className="inline-flex shrink-0 items-center gap-1.5 tabular-nums @md/list:hidden">
                {agentName || metaParts.length > 0 ? (
                  <span aria-hidden="true" className="text-muted-foreground/45">
                    ·
                  </span>
                ) : null}
                <span>{item.updatedAt}</span>
              </span>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* 右侧配重区：遥测模式显示上下文进度条 + tokens/成本；轻量模式显示相对时间 + 引导箭头 */}
      <div className="flex shrink-0 items-center gap-3 @lg/list:gap-4">
        {context !== null ? (
          <div
            role="img"
            aria-label={`上下文占用 ${context}%`}
            className="hidden w-24 shrink-0 flex-col items-end gap-1 @lg/list:flex"
          >
            <div className="flex w-full items-center justify-end gap-1.5">
              <span className="h-1.5 w-12 overflow-hidden rounded-full bg-muted">
                <span
                  className={cn(
                    "block h-full rounded-full transition-[width] duration-300 motion-reduce:transition-none",
                    context >= 90
                      ? "bg-destructive"
                      : context >= 70
                        ? "bg-warning"
                        : "bg-success"
                  )}
                  style={{ width: `${context}%` }}
                />
              </span>
              <span className="min-w-8 text-right text-xs font-medium text-foreground/85 tabular-nums">
                {context}%
              </span>
            </div>
            <span className="text-xs leading-none text-muted-foreground">上下文</span>
          </div>
        ) : null}

        {showUsage ? (
          <div className="flex min-w-16 shrink-0 flex-col items-end gap-0.5 tabular-nums">
            <span className="text-xs font-medium text-foreground">
              {typeof item.tokens === "number" ? compact(item.tokens) : "—"}
            </span>
            <span className="text-xs text-muted-foreground">
              {typeof item.cost === "number" ? money(item.cost, item.currency ?? "USD") : "—"}
            </span>
          </div>
        ) : item.updatedAt ? (
          <span className="hidden shrink-0 text-xs whitespace-nowrap text-muted-foreground tabular-nums @md/list:inline">
            {item.updatedAt}
          </span>
        ) : null}

        {interactive ? (
          <ChevronRightIcon
            aria-hidden="true"
            strokeWidth={1.5}
            className="size-3.5 shrink-0 text-muted-foreground/40 transition-transform duration-150 group-hover/row:translate-x-0.5 group-hover/row:text-foreground motion-reduce:transition-none"
          />
        ) : null}
      </div>
    </div>
  )
}

/**
 * 会话列表：按天（或项目）分组 + 粘性组头 + 左侧锚定具体 Agent 品牌 LOGO。
 * 行渲染内联在文件里而不复用 block-session-row —— block 之间禁止相互依赖。
 */
export function SessionList({
  items,
  groupBy = "day",
  loading = false,
  label,
  description,
  actions,
  selectedId,
  onSelect,
  emptyTitle = "没有符合条件的会话",
  emptyDescription = "换个时间范围或清空搜索词再试。",
  className,
  ...props
}: SessionListProps) {
  const groups = React.useMemo(() => groupItems(items, groupBy), [items, groupBy])
  const showUsage = React.useMemo(
    () => items.some((item) => item.tokens !== undefined || item.cost !== undefined),
    [items]
  )
  const hasAnyAgent = React.useMemo(
    () =>
      items.some((item) =>
        Boolean(item.agentLogo || item.agentLabel || resolveItemBrand(item.agent, item.client))
      ),
    [items]
  )

  return (
    <section
      {...props}
      data-slot="block-session-list"
      data-group-by={groupBy}
      aria-label={label ?? "会话列表"}
      aria-busy={loading || undefined}
      className={cn("@container/list flex w-full min-w-0 flex-col gap-3", className)}
    >
      {label || description || actions ? (
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div className="flex min-w-0 flex-col gap-0.5">
            {label ? <h3 className="truncate text-sm font-semibold text-foreground">{label}</h3> : null}
            {description ? <p className="truncate text-xs text-muted-foreground">{description}</p> : null}
          </div>
          {actions ? <div className="shrink-0">{actions}</div> : null}
        </div>
      ) : null}

      <div className="min-w-0 overflow-clip rounded-xl border border-border/75 bg-card/60 dark:bg-card/75">
        {loading ? (
          <div role="status" aria-live="polite" className="flex flex-col">
            <span className="sr-only">正在加载会话</span>
            {Array.from({ length: 5 }).map((_, index) => (
              <div
                key={index}
                className="flex items-center gap-3 border-b border-border/40 px-4 py-2.5 last:border-b-0"
              >
                <Skeleton className="size-7 shrink-0" />
                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <Skeleton className="h-4 w-2/5 max-w-56" />
                  <Skeleton className="h-3 w-3/5 max-w-72" />
                </div>
                <Skeleton className="ml-auto h-3.5 w-14 shrink-0" />
              </div>
            ))}
          </div>
        ) : groups.length === 0 ? (
          <Empty className="border-0 py-5">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <InboxIcon aria-hidden="true" strokeWidth={1.5} />
              </EmptyMedia>
              <EmptyTitle>{emptyTitle}</EmptyTitle>
              <EmptyDescription>{emptyDescription}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          groups.map((group, groupIndex) => (
            <div key={group.key} data-slot="block-session-list-group">
              <div
                className={cn(
                  "sticky top-0 z-10 flex min-w-0 items-center justify-between gap-2 bg-card/95 px-4 pt-3 pb-1.5 backdrop-blur-sm",
                  groupIndex > 0 && "border-t border-border/50"
                )}
              >
                <div className="flex min-w-0 items-center gap-1.5">
                  <p className="truncate text-xs font-medium text-muted-foreground">{group.label}</p>
                  <span aria-hidden="true" className="text-muted-foreground/45">
                    ·
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground/75 tabular-nums">
                    {group.items.length}
                  </span>
                </div>
                {showUsage ? (
                  <p className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
                    <span className="font-medium text-foreground/80">
                      {group.hasTokens ? compact(group.tokens) : "—"}
                    </span>
                    <span aria-hidden="true" className="text-muted-foreground/45">
                      ·
                    </span>
                    <span>
                      {!group.hasCost
                        ? "—"
                        : group.currencyMixed
                          ? "多币种"
                          : money(group.cost, group.currency ?? "USD")}
                    </span>
                  </p>
                ) : null}
              </div>
              {group.items.map((item) => (
                <SessionListRow
                  key={item.id}
                  item={item}
                  selected={selectedId === item.id}
                  showUsage={showUsage}
                  hasAnyAgent={hasAnyAgent}
                  onSelect={onSelect}
                />
              ))}
            </div>
          ))
        )}
      </div>
    </section>
  )
}
