"use client"

import * as React from "react"
import { CheckIcon, ChevronDownIcon } from "lucide-react"

import { cn } from "../lib/utils.ts"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "./popover.tsx"

type AgentSwitcherKind = "auto" | "specialist" | "custom"

interface AgentSwitcherAgent {
  id: string
  name: string
  role: string
  kind: AgentSwitcherKind
  description: string
}

interface AgentSwitcherProps {
  agents: AgentSwitcherAgent[]
  activeAgentId: string
  onActiveAgentChange: (agent: AgentSwitcherAgent) => void
  className?: string
}

function kindLabel(kind: AgentSwitcherKind): string {
  switch (kind) {
    case "auto":
      return "自动"
    case "specialist":
      return "分身"
    case "custom":
      return "自定义"
    default: {
      const unreachable: never = kind
      return unreachable
    }
  }
}

function AgentSwitcher({
  agents,
  activeAgentId,
  onActiveAgentChange,
  className,
}: AgentSwitcherProps) {
  const [open, setOpen] = React.useState(false)
  const active = agents.find((agent) => agent.id === activeAgentId)

  return (
    <div
      data-slot="agent-switcher"
      className={cn("inline-flex min-w-0 max-w-full", className)}
    >
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label="切换智能体"
            aria-haspopup="listbox"
            aria-expanded={open}
            data-slot="agent-switcher-trigger"
            className="inline-flex min-w-0 max-w-full cursor-pointer items-center gap-1.5 rounded-md px-2 py-1.5 text-sm font-medium text-foreground outline-none transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 motion-reduce:transition-none"
          >
            <span className="min-w-0 truncate">
              {active ? active.name : "选择智能体"}
            </span>
            <ChevronDownIcon
              aria-hidden
              className="size-4 shrink-0 text-muted-foreground"
            />
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          className="w-72 max-w-[calc(100vw-2rem)] p-1"
        >
          {agents.length === 0 ? (
            <p className="px-3 py-4 text-center text-xs text-muted-foreground">
              暂无可用的智能体
            </p>
          ) : (
            <ul
              role="listbox"
              aria-label="智能体列表"
              className="flex flex-col gap-0.5"
            >
              {agents.map((agent) => {
                const selected = agent.id === activeAgentId
                return (
                  <li key={agent.id} role="presentation" className="list-none">
                    <button
                      type="button"
                      role="option"
                      aria-selected={selected}
                      data-slot="agent-switcher-item"
                      data-selected={selected ? "" : undefined}
                      onClick={() => {
                        onActiveAgentChange(agent)
                        setOpen(false)
                      }}
                      className={cn(
                        "flex w-full min-w-0 cursor-pointer items-start gap-2 rounded-md px-2 py-2 text-left outline-none transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 motion-reduce:transition-none",
                        selected && "bg-accent text-accent-foreground"
                      )}
                    >
                      <span
                        aria-hidden
                        className="mt-0.5 flex size-4 shrink-0 items-center justify-center text-primary"
                      >
                        {selected ? <CheckIcon className="size-4" /> : null}
                      </span>
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="flex min-w-0 items-center gap-2">
                          <span className="min-w-0 truncate text-sm font-medium">
                            {agent.name}
                          </span>
                          <span className="shrink-0 rounded-full bg-primary/15 px-1.5 py-0.5 text-xs text-primary">
                            {kindLabel(agent.kind)}
                          </span>
                        </span>
                        <span className="truncate text-xs text-muted-foreground">
                          {agent.role}
                        </span>
                        <span className="line-clamp-2 text-xs text-muted-foreground">
                          {agent.description}
                        </span>
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </PopoverContent>
      </Popover>
    </div>
  )
}

export { AgentSwitcher }
export type { AgentSwitcherAgent, AgentSwitcherKind, AgentSwitcherProps }
