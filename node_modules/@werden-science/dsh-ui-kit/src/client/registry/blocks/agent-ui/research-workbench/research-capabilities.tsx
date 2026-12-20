"use client"

import * as React from "react"

import { cn } from "../../../lib/utils.ts"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "../../../ui/empty.tsx"
import { Switch } from "../../../ui/switch.tsx"
import type {
  CapabilityKind,
  CapabilityModule,
  CapabilitySlot,
  Readiness,
  ResearchCapabilitiesProps,
} from "./research-types.ts"

const WRITE_BACK_NOTE = "尚未写回预设"

/** 蓝图坐标系（viewBox 0 0 400 260）里各舱位的锚点。 */
const SLOT_ANCHORS: Record<CapabilitySlot, { x: number; y: number }> = {
  core: { x: 200, y: 110 },
  cabin: { x: 70, y: 110 },
  wing: { x: 330, y: 110 },
  hardpoint: { x: 200, y: 215 },
}

function kindLabel(kind: CapabilityKind): string {
  switch (kind) {
    case "persona":
      return "人格"
    case "skill":
      return "Skill"
    case "mcp":
      return "MCP"
    case "prompt":
      return "提示词"
    default: {
      const unreachable: never = kind
      return unreachable
    }
  }
}

function slotLabel(slot: CapabilitySlot): string {
  switch (slot) {
    case "core":
      return "核心"
    case "cabin":
      return "舱段"
    case "wing":
      return "机翼"
    case "hardpoint":
      return "挂架"
    default: {
      const unreachable: never = slot
      return unreachable
    }
  }
}

function readinessLabel(status: Readiness): string {
  switch (status) {
    case "ready":
      return "就绪"
    case "missing":
      return "未连接"
    case "failed":
      return "失败"
    default: {
      const unreachable: never = status
      return unreachable
    }
  }
}

function readinessDot(status: Readiness): string {
  switch (status) {
    case "ready":
      return "bg-success"
    case "missing":
      return "bg-warning"
    case "failed":
      return "bg-destructive"
    default: {
      const unreachable: never = status
      return unreachable
    }
  }
}

function readinessStroke(status: Readiness): string {
  switch (status) {
    case "ready":
      return "stroke-success"
    case "missing":
      return "stroke-warning"
    case "failed":
      return "stroke-destructive"
    default: {
      const unreachable: never = status
      return unreachable
    }
  }
}

interface ModuleButtonProps {
  module: CapabilityModule
  selected: boolean
  onSelect: (moduleId: string) => void
}

function ModuleButton({ module, selected, onSelect }: ModuleButtonProps) {
  const status = module.status ?? "ready"
  return (
    <button
      type="button"
      data-slot="research-capabilities-module"
      data-slot-kind={module.slot}
      data-status={status}
      aria-pressed={selected}
      onClick={() => onSelect(module.id)}
      className={cn(
        "flex w-full min-w-0 flex-col gap-0.5 border p-2.5 text-left shadow-xs backdrop-blur-sm transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50 motion-reduce:transition-none",
        module.slot === "core" ? "rounded-2xl" : "rounded-lg",
        selected
          ? "border-primary bg-primary/15 text-foreground"
          : "bg-card/90 text-card-foreground hover:bg-accent hover:text-accent-foreground"
      )}
    >
      <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
        <span
          role="img"
          aria-label={readinessLabel(status)}
          className={cn("size-1.5 shrink-0 rounded-full", readinessDot(status))}
        />
        <span className="truncate">{kindLabel(module.kind)}</span>
      </span>
      <span title={module.title} className="truncate text-sm font-medium">
        {module.title}
      </span>
    </button>
  )
}

interface SlotGroupProps {
  slot: CapabilitySlot
  modules: CapabilityModule[]
  selectedId: string | undefined
  onSelect: (moduleId: string) => void
  className?: string
}

function SlotGroup({ slot, modules, selectedId, onSelect, className }: SlotGroupProps) {
  return (
    <div
      role="group"
      aria-label={slotLabel(slot)}
      data-slot="research-capabilities-slot"
      data-slot-name={slot}
      className={cn("flex min-w-0 flex-col gap-1.5", className)}
    >
      <span className="truncate text-center text-xs font-medium text-muted-foreground">
        {slotLabel(slot)}
      </span>
      {modules.length === 0 ? (
        <div className="rounded-lg border border-dashed bg-background/60 p-2.5 text-center text-xs text-muted-foreground">
          空位
        </div>
      ) : (
        modules.map((module) => (
          <ModuleButton
            key={module.id}
            module={module}
            selected={module.id === selectedId}
            onSelect={onSelect}
          />
        ))
      )}
    </div>
  )
}

/** 机体轮廓与拓扑连线。只是背景示意，模块按钮叠在上面。 */
function Airframe({ modules }: { modules: CapabilityModule[] }) {
  const core = SLOT_ANCHORS.core
  const links = (["cabin", "wing", "hardpoint"] as const).map((slot) => {
    const anchor = SLOT_ANCHORS[slot]
    const members = modules.filter((module) => module.slot === slot)
    const worst: Readiness = members.some((module) => module.status === "failed")
      ? "failed"
      : members.some((module) => module.status === "missing")
        ? "missing"
        : "ready"
    return { slot, anchor, status: members.length === 0 ? undefined : worst }
  })

  return (
    <svg
      viewBox="0 0 400 260"
      aria-hidden
      preserveAspectRatio="xMidYMid meet"
      className="pointer-events-none absolute inset-0 size-full"
    >
      <path
        d="M200 18 C232 40 250 70 252 110 L392 132 L392 146 L250 150 C246 182 230 206 200 232 C170 206 154 182 150 150 L8 146 L8 132 L148 110 C150 70 168 40 200 18 Z"
        className="fill-muted/50 stroke-border"
        strokeWidth="1.5"
      />
      <line x1="200" y1="26" x2="200" y2="226" className="stroke-border" strokeDasharray="4 4" />
      {links.map((link) => (
        <line
          key={link.slot}
          x1={core.x}
          y1={core.y}
          x2={link.anchor.x}
          y2={link.anchor.y}
          strokeWidth="2"
          strokeDasharray={link.status === "ready" ? undefined : "5 4"}
          className={link.status === undefined ? "stroke-border" : readinessStroke(link.status)}
        />
      ))}
    </svg>
  )
}

export function ResearchCapabilities({
  modules,
  agents = [],
  activeAgentId,
  onActiveAgentChange,
  selectedId,
  onSelect,
  className,
}: ResearchCapabilitiesProps) {
  const [promptDraft, setPromptDraft] = React.useState("")
  const [skillOn, setSkillOn] = React.useState<Record<string, boolean>>({})
  const visible = modules.filter(
    (module) => module.agentId === undefined || module.agentId === activeAgentId
  )
  const bySlot = (slot: CapabilitySlot) => visible.filter((module) => module.slot === slot)
  const selected = visible.find((module) => module.id === selectedId)

  React.useEffect(() => {
    setPromptDraft(selected?.summary ?? "")
  }, [selected?.id, selected?.summary])

  return (
    <div
      data-slot="research-capabilities"
      className={cn(
        "@container/capabilities flex h-full min-h-0 min-w-0 flex-1 flex-col bg-background text-foreground",
        className
      )}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-3 border-b border-border/60 px-5 py-3">
        <div className="min-w-0">
          <h2 className="truncate text-base font-semibold tracking-tight">智能体 · 科研能力图</h2>
          <p className="text-xs text-muted-foreground">按机身槽位改装当前预设的人格、提示词、Skill 与 MCP 挂载。</p>
        </div>
        {agents.length > 0 && onActiveAgentChange ? (
          <label className="ml-auto flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
            <span className="shrink-0">正在改装</span>
            <select
              data-slot="research-capabilities-preset"
              value={activeAgentId}
              onChange={(event) => {
                const next = agents.find((agent) => agent.id === event.target.value)
                if (next) onActiveAgentChange(next)
              }}
              className="h-8 max-w-48 min-w-0 cursor-pointer truncate rounded-md border bg-background px-2 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            >
              {agents.map((agent) => (
                <option key={agent.id} value={agent.id}>
                  {agent.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>

      <div className="min-h-0 flex-1 overflow-auto p-5">
        {visible.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyTitle>还没有能力模块</EmptyTitle>
              <EmptyDescription>
                人格、Skill 和 MCP 装配好后，会在这里拼成一张图。
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <div className="flex min-w-0 flex-col gap-5 @3xl/capabilities:flex-row @3xl/capabilities:items-start">
            <div
              data-slot="research-capabilities-diagram"
              className="relative min-w-0 flex-1 overflow-hidden rounded-2xl border bg-card/40 p-6"
            >
              <Airframe modules={visible} />
              <div className="relative grid min-w-0 grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)_minmax(0,1fr)] items-center gap-5 px-2 py-8">
                <SlotGroup slot="cabin" modules={bySlot("cabin")} selectedId={selectedId} onSelect={onSelect} />
                <SlotGroup slot="core" modules={bySlot("core")} selectedId={selectedId} onSelect={onSelect} />
                <SlotGroup slot="wing" modules={bySlot("wing")} selectedId={selectedId} onSelect={onSelect} />
              </div>
              <SlotGroup
                slot="hardpoint"
                modules={bySlot("hardpoint")}
                selectedId={selectedId}
                onSelect={onSelect}
                className="relative mx-auto mt-2 grid w-full max-w-xl grid-cols-1 gap-2.5 @md/capabilities:grid-cols-3 [&>span]:col-span-full"
              />
            </div>

            <aside
              data-slot="research-capabilities-detail"
              aria-live="polite"
              className="flex w-full min-w-0 flex-col gap-3 rounded-2xl border bg-card p-4 text-card-foreground @3xl/capabilities:w-80 @3xl/capabilities:shrink-0"
            >
              {selected ? (
                <>
                  <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                    <span
                      className={cn(
                        "size-1.5 shrink-0 rounded-full",
                        readinessDot(selected.status ?? "ready")
                      )}
                    />
                    <span className="truncate">
                      {slotLabel(selected.slot)} · {kindLabel(selected.kind)} ·{" "}
                      {readinessLabel(selected.status ?? "ready")}
                    </span>
                  </span>
                  <h3 title={selected.title} className="truncate text-base font-semibold">
                    {selected.title}
                  </h3>
                  {selected.kind === "persona" || selected.kind === "prompt" ? (
                    <label className="flex flex-col gap-1.5 text-xs text-muted-foreground">
                      Prompt
                      <textarea
                        data-slot="research-capabilities-prompt"
                        value={promptDraft}
                        onChange={(event) => setPromptDraft(event.target.value)}
                        rows={5}
                        className="min-h-24 w-full resize-y rounded-lg border bg-background p-2 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                      />
                    </label>
                  ) : null}
                  {selected.kind === "skill" ? (
                    <label className="flex items-center justify-between gap-2 rounded-lg border bg-background px-3 py-2 text-sm">
                      <span className="min-w-0 truncate">在这个预设里启用</span>
                      <Switch
                        checked={skillOn[selected.id] ?? true}
                        onCheckedChange={(checked) =>
                          setSkillOn((current) => ({ ...current, [selected.id]: checked }))
                        }
                      />
                    </label>
                  ) : null}
                  {selected.kind === "mcp" ? (
                    <p className="flex items-center gap-2 rounded-lg border bg-background px-3 py-2 text-sm">
                      <span
                        className={cn(
                          "size-2 shrink-0 rounded-full",
                          readinessDot(selected.status ?? "ready")
                        )}
                      />
                      连接状态：{readinessLabel(selected.status ?? "ready")}
                    </p>
                  ) : null}
                  <p className="text-sm/relaxed break-words text-muted-foreground">
                    {selected.summary}
                  </p>
                  <p
                    data-slot="research-capabilities-note"
                    className="mt-auto rounded-md bg-muted px-2 py-1.5 text-xs text-muted-foreground"
                  >
                    {WRITE_BACK_NOTE}
                  </p>
                </>
              ) : (
                <p className="text-sm text-muted-foreground">
                  点一个模块，查看它的说明。
                </p>
              )}
            </aside>
          </div>
        )}
      </div>
    </div>
  )
}
