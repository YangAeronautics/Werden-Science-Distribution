import { useState } from 'react'
import { HistoryIcon, PinIcon, PlusIcon } from 'lucide-react'
import { resolveResearchAgentAvatarId } from './registry/lib/research-agent-avatars.ts'
import { AgentMark } from './registry/ui/agent-mark.tsx'
import { Button } from './registry/ui/button.tsx'
import { Popover, PopoverContent, PopoverTrigger } from './registry/ui/popover.tsx'
import { ResearchAgentAvatar } from './registry/ui/research-agent-avatar.tsx'

const SUPERVISOR_PRESET_ID = 'werden-supervisor'

export interface SessionHistoryRow {
  sessionId: string
  title: string
  presetId?: string | undefined
}

export function SessionHistoryMenu({
  sessions,
  activeSessionId,
  activeAgentId,
  onOpen,
  onOpenSupervisor,
  onCreate,
}: {
  sessions: readonly SessionHistoryRow[]
  activeSessionId?: string | undefined
  activeAgentId?: string | undefined
  onOpen: (sessionId: string) => void
  onOpenSupervisor?: (() => void) | undefined
  onCreate: () => void
}) {
  const [open, setOpen] = useState(false)
  const supervisorRow = sessions.find(row => row.presetId === SUPERVISOR_PRESET_ID)
  const specialistRows = sessions.filter(row => row.presetId !== SUPERVISOR_PRESET_ID)
  const canCreateFresh = activeAgentId !== undefined && activeAgentId !== SUPERVISOR_PRESET_ID

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          data-slot="research-session-history"
          data-active-session={activeSessionId ?? ''}
          aria-label="会话历史"
          title="会话历史"
        >
          <HistoryIcon aria-hidden />
          会话历史
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={8} className="w-72 rounded-2xl p-1.5">
        {supervisorRow ? (
          <button
            type="button"
            data-slot="research-supervisor-session"
            data-session-id={supervisorRow.sessionId}
            aria-current={supervisorRow.sessionId === activeSessionId ? 'true' : undefined}
            onClick={() => {
              setOpen(false)
              onOpen(supervisorRow.sessionId)
            }}
            className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50 ${
              supervisorRow.sessionId === activeSessionId
                ? 'bg-accent font-medium text-accent-foreground'
                : 'text-foreground'
            }`}
          >
            <span className="flex min-w-0 items-center gap-1.5">
              <ResearchAgentAvatar agent="coordinator" size={18} shape="rounded" decorative />
              <PinIcon aria-hidden className="size-3 shrink-0 text-primary" />
              <span className="truncate">{supervisorRow.title}</span>
            </span>
            <span className="shrink-0 rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">
              长期记忆
            </span>
          </button>
        ) : onOpenSupervisor ? (
          <button
            type="button"
            data-slot="research-supervisor-session"
            onClick={() => {
              setOpen(false)
              onOpenSupervisor()
            }}
            className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            <span className="flex min-w-0 items-center gap-1.5">
              <ResearchAgentAvatar agent="coordinator" size={18} shape="rounded" decorative />
              <PinIcon aria-hidden className="size-3 shrink-0 text-primary" />
              <span className="truncate font-medium">小准 · 课题主线</span>
            </span>
            <span className="shrink-0 rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">
              唯一会话
            </span>
          </button>
        ) : null}

        {canCreateFresh ? (
          <>
            <div className="my-1 h-px bg-border/70" />
            <button
              type="button"
              data-slot="research-agent-new-session"
              onClick={() => {
                setOpen(false)
                onCreate()
              }}
              className="flex w-full cursor-pointer items-center gap-2 rounded-xl px-2.5 py-2 text-left text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50"
            >
              <PlusIcon aria-hidden className="size-4 text-muted-foreground" />
              <span className="font-medium">新会话</span>
            </button>
          </>
        ) : (
          <p data-slot="research-supervisor-singleton-note" className="px-2.5 py-1.5 text-[11px] leading-relaxed text-muted-foreground">
            小准每课题保持唯一连续会话；切换到其他分身可新建独立会话。
          </p>
        )}

        <div className="my-1 h-px bg-border/70" />
        {specialistRows.length === 0 ? (
          <p className="px-2.5 py-2 text-xs text-muted-foreground">
            {supervisorRow || onOpenSupervisor ? '还没有其他分身历史会话' : '还没有历史会话'}
          </p>
        ) : (
          <ul className="flex max-h-64 flex-col gap-0.5 overflow-y-auto" aria-label="历史会话">
            {specialistRows.map(row => {
              const active = row.sessionId === activeSessionId
              return (
                <li key={row.sessionId} className="list-none">
                  <button
                    type="button"
                    data-session-id={row.sessionId}
                    aria-current={active ? 'true' : undefined}
                    onClick={() => {
                      setOpen(false)
                      onOpen(row.sessionId)
                    }}
                    className={`flex w-full cursor-pointer items-center gap-2 rounded-xl px-2.5 py-2 text-left text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50 ${
                      active ? 'bg-accent font-medium text-accent-foreground' : 'text-foreground'
                    }`}
                  >
                    {(() => {
                      const avatarId = resolveResearchAgentAvatarId(row.presetId)
                      if (avatarId) {
                        return <ResearchAgentAvatar agent={avatarId} size={18} shape="rounded" decorative />
                      }
                      if (row.presetId) {
                        return <AgentMark brand={row.presetId} size="xs" decorative />
                      }
                      return null
                    })()}
                    <span className="min-w-0 truncate">{row.title}</span>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  )
}
