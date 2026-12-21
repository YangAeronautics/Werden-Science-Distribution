import { useEffect, useState } from 'react'
import { ResearchOffice, type OfficeActivity, type OfficeAgent, type OfficeManifest } from './registry/blocks/agent-ui/research-workbench/research-office.tsx'
import { ResearchRunLog, type ResearchRunLogEvent } from './registry/blocks/agent-ui/research-workbench/research-run-log.tsx'
import { request } from './hub-http.ts'
import type { Member, Run } from './team-model.ts'

/** Six desks on a two-row board; artwork arrives later through the same manifest. */
export const DEFAULT_OFFICE: OfficeManifest = {
  width: 100,
  height: 100,
  restArea: { x: 6, y: 84 },
  desks: [
    { id: 'desk-1', x: 8, y: 12 },
    { id: 'desk-2', x: 30, y: 12 },
    { id: 'desk-3', x: 52, y: 12 },
    { id: 'desk-4', x: 8, y: 46 },
    { id: 'desk-5', x: 30, y: 46 },
    { id: 'desk-6', x: 52, y: 46 },
  ],
}

const ACTIVITIES: readonly OfficeActivity[] = ['idle', 'literature', 'coding', 'visualizing', 'reviewing', 'waiting_approval', 'error']

export function officeActivity(activity: string | undefined): OfficeActivity {
  return ACTIVITIES.find(value => value === activity) ?? 'idle'
}

export function officeMetrics(runs: readonly Run[], now = new Date(), unavailable = false) {
  const key = (date: Date) => [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-')
  const days = Array.from({ length: 7 }, (_, index) => {
    const day = new Date(now)
    day.setDate(day.getDate() - 6 + index)
    return key(day)
  })
  if (unavailable) {
    return {
      activeRuns: null,
      todayTokens: null,
      week: days.map(date => ({ date, count: null })),
    }
  }
  const dated = runs.map(run => ({ run, date: key(new Date(run.startedAt)) }))
  const today = dated.filter(row => row.date === days[6])
  // A page boundary makes older days unknown; a counter over a partial list would read as zero.
  const oldest = dated.at(-1)?.date ?? ''
  const known = (date: string) => runs.length < 500 || oldest < date
  const todayKnown = known(days[6] ?? '') && today.every(({ run }) => typeof run.tokensIn === 'number' && typeof run.tokensOut === 'number')
  return {
    activeRuns: runs.length < 500 ? runs.filter(run => ['pending', 'running', 'waiting_approval'].includes(run.status)).length : null,
    todayTokens: todayKnown ? today.reduce((sum, { run }) => sum + (run.tokensIn ?? 0) + (run.tokensOut ?? 0), 0) : null,
    week: days.map(date => ({ date, count: known(date) ? dated.filter(row => row.date === date).length : null })),
  }
}

export function officeAgents(members: readonly Member[], runs: readonly Run[]): OfficeAgent[] {
  return members.map((member): OfficeAgent => {
    const base = { id: member.id, name: member.name, runtime: member.runtime }
    const active = runs.find(run => run.agentId === member.id && ['pending', 'running', 'waiting_approval'].includes(run.status))
      ?? runs.find(run => run.agentId === member.id)
    if (!active) return { ...base, activity: 'idle' }
    return {
      ...base,
      activity: officeActivity(active.activity),
      runId: active.runId,
      ...(active.sessionId ? { sessionId: active.sessionId } : {}),
      ...(active.summary ? { summary: active.summary } : {}),
    }
  })
}

export function withSeating(agents: readonly OfficeAgent[]): OfficeManifest {
  const desks = DEFAULT_OFFICE.desks.map((desk, index) => {
    const agent = agents[index]
    return agent ? { ...desk, agentId: agent.id } : desk
  })
  return { ...DEFAULT_OFFICE, desks }
}

type Props = {
  members: Member[]
  runs: Run[]
  runsError?: string
  onRetryRuns?: () => void
  onChat(agentId: string, sessionId?: string): Promise<void>
  onApprove(runId: string): Promise<void>
  onReject(runId: string): Promise<void>
}

/** Office view: the board, the tail of one run, and the approvals that unblock a run. */
export function OfficeView({ members, runs, runsError, onRetryRuns, onChat, onApprove, onReject }: Props) {
  const [openRun, setOpenRun] = useState<string | null>(null)
  const [events, setEvents] = useState<ResearchRunLogEvent[]>([])
  const [logState, setLogState] = useState<{ loading: boolean; degraded?: string }>({ loading: false })

  useEffect(() => {
    if (!openRun) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const load = async () => {
      setLogState({ loading: true })
      try {
        const page = await request<ResearchRunLogEvent[] | { events?: ResearchRunLogEvent[]; degraded?: string }>('runs/log-tail', { runId: openRun }, controller.signal)
        controller.signal.throwIfAborted()
        const rows = Array.isArray(page) ? page : page.events ?? []
        const degraded = Array.isArray(page) ? undefined : page.degraded
        setEvents(rows)
        setLogState(degraded ? { loading: false, degraded } : { loading: false })
      } catch (error) {
        if (!controller.signal.aborted) setLogState({ loading: false, degraded: String(error) })
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(() => void load(), 2500)
      }
    }
    void load()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [openRun])

  const agents = officeAgents(members, runs)
  const manifest = withSeating(agents)
  return (
    <div className="grid min-h-0 gap-3">
      {runsError ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive"
        >
          <span>运行状态暂不可用（状态未知，不显示假零值）：{runsError}</span>
          {onRetryRuns ? (
            <button
              type="button"
              onClick={onRetryRuns}
              className="rounded border border-destructive/40 px-2 py-0.5 text-[11px] font-medium hover:bg-destructive/10"
            >
              重试
            </button>
          ) : null}
        </div>
      ) : null}
      <ResearchOffice
        agents={agents}
        manifest={manifest}
        stats={officeMetrics(runs, new Date(), Boolean(runsError))}
        onSelect={id => { const agent = agents.find(item => item.id === id); if (agent?.sessionId) void onChat(id, agent.sessionId) }}
        onOpenChat={id => { const agent = agents.find(item => item.id === id); void onChat(id, agent?.sessionId) }}
        onOpenLog={runId => setOpenRun(runId)}
        onApprove={runId => void onApprove(runId)}
        onReject={runId => void onReject(runId)}
      />
      {openRun ? (
        <ResearchRunLog
          runId={openRun}
          events={events}
          loading={logState.loading}
          {...(logState.degraded ? { degraded: logState.degraded } : {})}
          onClose={() => setOpenRun(null)}
          className="max-h-72 rounded-xl border"
        />
      ) : null}
    </div>
  )
}
