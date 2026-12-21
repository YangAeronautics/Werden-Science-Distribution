"use client"

import * as React from "react"
import {
  ActivityIcon,
  CheckIcon,
  CoffeeIcon,
  Loader2Icon,
  MessageSquareIcon,
  MonitorIcon,
  ScrollTextIcon,
  SparklesIcon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react"

import { resolveResearchAgentAvatarId } from "../../../lib/research-agent-avatars.ts"
import { cn } from "../../../lib/utils.ts"
import { AgentMark } from "../../../ui/agent-mark.tsx"
import { Button } from "../../../ui/button.tsx"
import { ResearchAgentAvatar } from "../../../ui/research-agent-avatar.tsx"
import {
  PortalContainerProvider,
  usePortalContainer,
} from "../../../ui/portal-container.tsx"

/** Activity vocabulary shared with the host's deterministic tool projection. */
export type OfficeActivity =
  | "idle"
  | "literature"
  | "coding"
  | "visualizing"
  | "reviewing"
  | "waiting_approval"
  | "error"

export interface OfficeAgent {
  id: string
  name: string
  activity: OfficeActivity
  runId?: string
  sessionId?: string
  summary?: string
  runtime?: "dsh-native" | "claude-code" | "codex"
}

/** Percent-based placement so the manifest survives any stage width. */
export interface OfficeDesk {
  id: string
  x: number
  y: number
  agentId?: string
}

export interface OfficeRestArea {
  x: number
  y: number
}

export interface OfficeSprite {
  sheet: string
  frames: number
  fps: number
}

export interface OfficeManifest {
  width: number
  height: number
  desks: OfficeDesk[]
  restArea: OfficeRestArea
  /** Missing entries render the asset-free placeholder rather than an empty desk. */
  sprites?: Record<string, OfficeSprite>
}

export interface OfficeWeekDay {
  date: string
  count: number | null
}

export interface ResearchOfficeProps {
  agents: OfficeAgent[]
  manifest: OfficeManifest
  /** `null` means the host has no counter for that figure; render "未提供", never `0`. */
  stats?: {
    todayTokens: number | null
    activeRuns: number | null
    week: readonly OfficeWeekDay[]
  }
  selectedId?: string
  onSelect?: (agentId: string) => void
  onOpenChat?: (agentId: string) => void
  onOpenLog?: (runId: string) => void
  onApprove?: (runId: string) => void
  onReject?: (runId: string) => void
  loading?: boolean
  degraded?: string
  className?: string
}

const ACTIVITY_LABEL: Record<OfficeActivity, string> = {
  idle: "待命",
  literature: "查文献",
  coding: "写代码",
  visualizing: "画图",
  reviewing: "审阅",
  waiting_approval: "等确认",
  error: "出错",
}

const ACTIVITY_DOT: Record<OfficeActivity, string> = {
  idle: "bg-muted-foreground/55",
  literature: "bg-info",
  coding: "bg-success",
  visualizing: "bg-chart-1",
  reviewing: "bg-chart-4",
  waiting_approval: "bg-warning",
  error: "bg-destructive",
}

const ACTIVITY_PILL: Record<OfficeActivity, string> = {
  idle: "bg-muted text-muted-foreground",
  literature: "bg-info/12 text-info",
  coding: "bg-success/12 text-success",
  visualizing: "bg-chart-1/15 text-foreground",
  reviewing: "bg-chart-4/15 text-foreground",
  waiting_approval: "bg-warning/15 text-warning",
  error: "bg-destructive/15 text-destructive",
}

function formatMetric(value: number | null): string | null {
  if (value === null) return null
  if (value < 1_000) return String(value)
  if (value < 1_000_000) return `${(value / 1_000).toFixed(1).replace(/\.0$/, "")}K`
  return `${(value / 1_000_000).toFixed(2).replace(/\.00$/, "")}M`
}

function Sprite({
  agent,
  sprite,
}: {
  agent: OfficeAgent
  sprite: OfficeSprite | undefined
}) {
  if (!sprite) {
    const avatarId = resolveResearchAgentAvatarId(agent.id)
    return (
      <span
        aria-hidden="true"
        className={cn(
          "relative grid size-9 shrink-0 place-items-center rounded-lg border font-semibold text-sm shadow-2xs",
          agent.activity === "error"
            ? "border-destructive/35 bg-destructive/12 text-destructive"
            : agent.activity === "waiting_approval"
              ? "border-warning/35 bg-warning/10 text-warning"
              : agent.activity !== "idle"
                ? "border-info/35 bg-info/10 text-info"
                : "border-border/75 bg-muted/65 text-foreground/80"
        )}
      >
        {avatarId ? (
          <ResearchAgentAvatar agent={avatarId} name={agent.name} size={30} shape="rounded" decorative />
        ) : agent.runtime && agent.runtime !== "dsh-native" ? (
          <AgentMark brand={agent.runtime} size="sm" decorative />
        ) : (
          agent.name.slice(0, 1)
        )}
        <span
          className={cn(
            "absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full ring-2 ring-card",
            ACTIVITY_DOT[agent.activity],
            agent.activity !== "idle" &&
              agent.activity !== "error" &&
              "motion-safe:animate-pulse"
          )}
        />
      </span>
    )
  }

  return (
    <span
      aria-hidden="true"
      className="block size-9 bg-no-repeat"
      style={{
        backgroundImage: `url("${sprite.sheet}")`,
        backgroundSize: `${sprite.frames * 100}% 700%`,
        backgroundPosition: `0% ${(100 / 6) * Object.keys(ACTIVITY_LABEL).indexOf(agent.activity)}%`,
        imageRendering: "pixelated",
      }}
    />
  )
}

function OfficePopover({
  agent,
  onClose,
  onOpenChat,
  onOpenLog,
  onApprove,
  onReject,
}: {
  agent: OfficeAgent
  onClose: () => void
  onOpenChat?: (agentId: string) => void
  onOpenLog?: (runId: string) => void
  onApprove?: (runId: string) => void
  onReject?: (runId: string) => void
}) {
  const container = usePortalContainer()
  const waiting = agent.activity === "waiting_approval"

  return (
    <PortalContainerProvider container={container}>
      <div
        role="dialog"
        aria-label={`${agent.name} 的当前任务`}
        data-slot="office-popover"
        className="pointer-events-auto absolute top-full left-0 z-20 mt-2 w-68 rounded-xl border border-border/80 bg-popover p-3.5 text-sm text-popover-foreground shadow-xl"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <strong className="block truncate text-sm font-semibold">
              {agent.name}
            </strong>
            <span className="mt-0.5 inline-flex items-center gap-1.5 text-xs text-muted-foreground">
              <span
                aria-hidden="true"
                className={cn("size-2 rounded-full", ACTIVITY_DOT[agent.activity])}
              />
              {ACTIVITY_LABEL[agent.activity]}
              <span aria-hidden="true">·</span>
              <AgentMark brand={agent.runtime ?? "deepseek"} size="xs" decorative />
              <span>
                {agent.runtime && agent.runtime !== "dsh-native"
                  ? agent.runtime
                  : "DSH 原生"}
              </span>
            </span>
          </div>
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            onClick={onClose}
            aria-label="关闭浮卡"
          >
            <XIcon aria-hidden="true" />
          </Button>
        </div>

        {agent.summary ? (
          <p className="mt-2.5 rounded-lg border border-border/60 bg-muted/45 px-2.5 py-2 text-xs/relaxed break-words text-foreground">
            {agent.summary}
          </p>
        ) : (
          <p className="mt-2 text-xs text-muted-foreground">
            当前工位处于待命状态，随时响应总控派发或直聊任务。
          </p>
        )}

        <div className="mt-3 flex flex-wrap gap-1.5">
          {agent.sessionId && onOpenChat ? (
            <Button
              type="button"
              size="xs"
              variant="default"
              onClick={() => onOpenChat(agent.id)}
            >
              <MessageSquareIcon aria-hidden="true" />
              进入对话
            </Button>
          ) : null}
          {agent.runId && onOpenLog ? (
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => onOpenLog(agent.runId!)}
            >
              <ScrollTextIcon aria-hidden="true" />
              查看日志
            </Button>
          ) : null}
          {waiting && agent.runId && onApprove ? (
            <Button
              type="button"
              size="xs"
              variant="secondary"
              onClick={() => onApprove(agent.runId!)}
            >
              <CheckIcon aria-hidden="true" />
              批准执行
            </Button>
          ) : null}
          {waiting && agent.runId && onReject ? (
            <Button
              type="button"
              size="xs"
              variant="destructive"
              onClick={() => onReject(agent.runId!)}
            >
              <XIcon aria-hidden="true" />
              拒绝
            </Button>
          ) : null}
        </div>
      </div>
    </PortalContainerProvider>
  )
}

function StatCard({
  label,
  value,
  Icon,
}: {
  label: string
  value: number | null
  Icon: typeof SparklesIcon
}) {
  const formatted = formatMetric(value)
  return (
    <div className="flex flex-col gap-1.5 rounded-xl border border-border/65 bg-muted/30 p-3.5">
      <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Icon aria-hidden="true" strokeWidth={1.5} className="size-3.5 text-muted-foreground" />
        {label}
      </span>
      {formatted === null ? (
        <span className="flex items-baseline gap-1.5">
          <span className="text-xl font-semibold tabular-nums text-muted-foreground">—</span>
          <span className="text-2xs text-muted-foreground">未统计</span>
        </span>
      ) : (
        <span className="text-xl font-semibold tabular-nums text-card-foreground">
          {formatted}
        </span>
      )}
    </div>
  )
}

function ResearchOffice({
  agents,
  manifest,
  stats,
  selectedId,
  onSelect,
  onOpenChat,
  onOpenLog,
  onApprove,
  onReject,
  loading,
  degraded,
  className,
}: ResearchOfficeProps) {
  const [openId, setOpenId] = React.useState<string | null>(null)
  const byId = new Map(agents.map((agent) => [agent.id, agent]))
  const seated = new Set(manifest.desks.map((desk) => desk.agentId).filter(Boolean))
  const resting = agents.filter((agent) => !seated.has(agent.id))
  const selected = openId ? byId.get(openId) : undefined
  const selectedDesk = manifest.desks.find((desk) => desk.agentId === openId)

  if (loading) {
    return (
      <div
        className={cn(
          "grid h-full min-h-80 place-items-center text-sm text-muted-foreground",
          className
        )}
        role="status"
      >
        <span className="flex items-center gap-2">
          <Loader2Icon aria-hidden="true" className="size-4 animate-spin" />
          正在加载科研办公室工位状态…
        </span>
      </div>
    )
  }

  const seatedCount = manifest.desks.filter((d) => d.agentId && byId.has(d.agentId)).length
  const activeCount = agents.filter(
    (a) => a.activity !== "idle" && a.activity !== "waiting_approval" && a.activity !== "error"
  ).length
  const waitingCount = agents.filter((a) => a.activity === "waiting_approval").length

  return (
    <div
      data-slot="research-office"
      className={cn(
        "grid h-full min-h-0 flex-1 grid-cols-1 gap-4 @4xl/agents:grid-cols-[minmax(0,68fr)_minmax(0,32fr)] @4xl/agents:grid-rows-[minmax(0,1fr)]",
        className
      )}
    >
      {/* 左侧：工位平面底板（自适应网格布局，不裁切文案与休息区） */}
      <div className="relative flex h-full min-h-96 flex-1 flex-col overflow-hidden rounded-xl border border-border/80 bg-card shadow-2xs">
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 bg-muted/25 px-4 py-2.5">
          <div className="flex items-center gap-2">
            <MonitorIcon aria-hidden="true" strokeWidth={1.5} className="size-3.5 text-muted-foreground" />
            <span className="text-xs font-semibold text-card-foreground">
              科研协同工位图
            </span>
            <span className="rounded-md bg-muted/80 px-2 py-0.5 text-xs text-muted-foreground tabular-nums">
              {seatedCount} 个在岗 · {activeCount} 个运行中{waitingCount > 0 ? ` · ${waitingCount} 个待确认` : ""}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
            {(["literature", "coding", "waiting_approval", "idle"] as const).map(
              (act) => (
                <span key={act} className="inline-flex items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className={cn("size-2 rounded-full", ACTIVITY_DOT[act])}
                  />
                  {ACTIVITY_LABEL[act]}
                </span>
              )
            )}
          </div>
        </header>

        {degraded ? (
          <p
            role="status"
            className="flex items-start gap-2 border-b border-warning/35 bg-warning/10 px-4 py-2 text-xs text-foreground"
          >
            <TriangleAlertIcon
              aria-hidden="true"
              className="mt-0.5 size-3.5 shrink-0 text-warning"
            />
            <span className="min-w-0 break-words">{degraded}</span>
          </p>
        ) : null}

        <div
          className="relative flex min-h-0 flex-1 flex-col justify-between gap-5 overflow-y-auto p-5"
          style={{
            backgroundImage:
              "radial-gradient(color-mix(in oklab, var(--border) 75%, transparent) 1px, transparent 1px)",
            backgroundSize: "20px 20px",
          }}
        >
          <div className="grid grid-cols-1 content-start gap-4 @lg/agents:grid-cols-2 @3xl/agents:grid-cols-3">
            {manifest.desks.map((desk) => {
              const agent = desk.agentId ? byId.get(desk.agentId) : undefined
              const active = Boolean(agent && (agent.id === selectedId || agent.id === openId))
              return (
                <div key={desk.id} className="relative">
                  {agent ? (
                    <button
                      type="button"
                      onClick={() => {
                        setOpenId((prev) => (prev === agent.id ? null : agent.id))
                        onSelect?.(agent.id)
                      }}
                      aria-label={`${agent.name} · ${ACTIVITY_LABEL[agent.activity]}`}
                      aria-expanded={openId === agent.id}
                      className={cn(
                        "group/desk flex h-full w-full cursor-pointer flex-col gap-2.5 rounded-xl border bg-card p-3.5 text-left shadow-xs outline-none transition-all hover:border-border hover:shadow-sm focus-visible:ring-2 focus-visible:ring-ring/50",
                        active ? "border-info/60 ring-2 ring-info/15 shadow-sm" : "border-border/80"
                      )}
                    >
                      <span className="flex w-full items-center justify-between border-b border-border/50 pb-2">
                        <span className="font-mono text-2xs uppercase tracking-wide text-muted-foreground">
                          {desk.id.replace("desk-", "D0")}
                        </span>
                        <span
                          className={cn(
                            "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-2xs font-medium",
                            ACTIVITY_PILL[agent.activity]
                          )}
                        >
                          <span aria-hidden="true" className={cn("size-1.5 rounded-full", ACTIVITY_DOT[agent.activity])} />
                          {ACTIVITY_LABEL[agent.activity]}
                        </span>
                      </span>

                      <span className="flex items-start gap-2.5">
                        <Sprite
                          agent={agent}
                          sprite={manifest.sprites?.[agent.id]}
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium text-card-foreground">
                            {agent.name}
                          </span>
                          <span className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                            {agent.summary ?? "工位待命中，随时可派活"}
                          </span>
                        </span>
                      </span>
                    </button>
                  ) : (
                    <div
                      aria-hidden="true"
                      className="flex h-full min-h-28 flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-border/80 bg-muted/25 px-3 py-5 text-xs text-muted-foreground"
                    >
                      <span>空闲工位</span>
                      <span className="font-mono uppercase">
                        {desk.id.replace("desk-", "D0")}
                      </span>
                    </div>
                  )}

                  {selected && selectedDesk?.id === desk.id ? (
                    <OfficePopover
                      agent={selected}
                      onClose={() => setOpenId(null)}
                      {...(onOpenChat ? { onOpenChat } : {})}
                      {...(onOpenLog ? { onOpenLog } : {})}
                      {...(onApprove ? { onApprove } : {})}
                      {...(onReject ? { onReject } : {})}
                    />
                  ) : null}
                </div>
              )
            })}
          </div>

          {/* 固定贴底的茶水与灵感休息区：永不超出画布被裁切 */}
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-dashed border-border/80 bg-card/85 px-3.5 py-2.5 text-xs text-muted-foreground backdrop-blur-xs">
            <CoffeeIcon aria-hidden="true" strokeWidth={1.5} className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="font-medium text-foreground/80">茶水与灵感休息区</span>
            <span aria-hidden="true" className="text-border">|</span>
            {resting.length === 0 ? (
              <span>全员在岗协同中</span>
            ) : (
              resting.map((agent) => (
                <button
                  key={agent.id}
                  type="button"
                  onClick={() => {
                    setOpenId(agent.id)
                    onSelect?.(agent.id)
                  }}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-border/75 bg-card px-2.5 py-0.5 text-xs text-card-foreground transition-colors hover:bg-accent"
                >
                  <span
                    aria-hidden="true"
                    className={cn("size-1.5 rounded-full", ACTIVITY_DOT[agent.activity])}
                  />
                  {agent.name}
                </button>
              ))
            )}
          </div>
        </div>
      </div>

      {/* 右侧：办公室实时统计与任务流 */}
      <aside className="flex h-full min-h-0 flex-col gap-4 rounded-xl border border-border/80 bg-card p-4 text-card-foreground shadow-2xs">
        <div className="grid grid-cols-2 gap-2.5">
          <StatCard
            label="今日消耗 Token"
            value={stats?.todayTokens ?? null}
            Icon={SparklesIcon}
          />
          <StatCard
            label="并行活跃任务"
            value={stats?.activeRuns ?? null}
            Icon={ActivityIcon}
          />
        </div>

        <div className="flex flex-col gap-2 rounded-xl border border-border/60 bg-muted/35 p-3">
          <span className="text-xs font-medium text-card-foreground">
            近 7 日科研运行活跃度
          </span>
          <ol className="grid grid-cols-7 gap-1.5 pt-1">
            {(stats?.week ?? []).map((day) => {
              const maxWeek = Math.max(
                1,
                ...(stats?.week ?? []).map((w) => w.count ?? 0)
              )
              const pct =
                day.count === null || day.count === 0
                  ? 14
                  : Math.max(24, Math.round((day.count / maxWeek) * 100))
              return (
                <li
                  key={day.date}
                  className="flex flex-col items-center gap-1.5"
                >
                  <span className="flex h-12 w-full items-end rounded-md bg-muted/70 p-0.5">
                    <span
                      aria-hidden="true"
                      style={{ height: `${pct}%` }}
                      className={cn(
                        "block w-full rounded-sm",
                        day.count === null
                          ? "border border-dashed border-border"
                          : day.count > 0
                            ? "bg-chart-2"
                            : "bg-muted-foreground/25"
                      )}
                    />
                  </span>
                  <span className="font-mono text-2xs tabular-nums text-muted-foreground">
                    {day.date.length >= 10 ? day.date.slice(8) : day.date}
                  </span>
                </li>
              )
            })}
          </ol>
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-hidden">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-card-foreground">
              实时任务流
            </span>
            <span className="text-xs tabular-nums text-muted-foreground">
              {agents.filter((a) => a.runId).length} 条记录
            </span>
          </div>
          <ul className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto pr-0.5">
            {agents.filter((agent) => agent.runId).length === 0 ? (
              <li className="rounded-xl border border-dashed border-border/70 px-3 py-6 text-center text-xs text-muted-foreground">
                暂无运行中的团队任务。
              </li>
            ) : (
              agents
                .filter((agent) => agent.runId)
                .map((agent) => (
                  <li key={agent.id} className="list-none">
                    <button
                      type="button"
                      onClick={() =>
                        agent.sessionId && onOpenChat
                          ? onOpenChat(agent.id)
                          : agent.runId
                            ? onOpenLog?.(agent.runId)
                            : undefined
                      }
                      className="flex w-full cursor-pointer flex-col gap-1 rounded-xl border border-border/60 bg-muted/30 px-3 py-2 text-left text-xs outline-none transition-colors hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring/50"
                    >
                      <span className="flex items-center justify-between gap-2">
                        <span className="truncate font-medium text-card-foreground">
                          {agent.name}
                        </span>
                        <span
                          className={cn(
                            "shrink-0 rounded-full px-2 py-0.5 font-medium",
                            ACTIVITY_PILL[agent.activity]
                          )}
                        >
                          {ACTIVITY_LABEL[agent.activity]}
                        </span>
                      </span>
                      <span className="line-clamp-2 text-muted-foreground">
                        {agent.summary ?? "执行科研子任务中"}
                      </span>
                    </button>
                  </li>
                ))
            )}
          </ul>
        </div>
      </aside>
    </div>
  )
}

export { ResearchOffice }
