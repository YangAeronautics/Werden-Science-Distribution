import { useLayoutEffect, useState } from 'react'
import { createPortal } from 'react-dom'

export interface TopicSession {
  sessionId: string
  topicId: string
  title: string
  presetId?: string
  updatedAt?: number
  running?: boolean
  status?: string
  state?: string
}

export type PendingAction = { sessionId: string; label: string }
export type ObserveTopicPending = (ids: readonly string[], notify: (rows: readonly PendingAction[] | null) => void) => () => void

export function specialistSession(rows: readonly TopicSession[], topicId: string, presetId: string, waiting: ReadonlySet<string>) {
  const rank = (row: TopicSession) => waiting.has(row.sessionId) || row.status === 'waiting_approval' ? 2
    : row.running || row.status === 'running' ? 1 : 0
  return rows.filter(row => row.topicId === topicId && row.presetId === presetId && (!row.state || row.state === 'active'))
    .sort((a, b) => rank(b) - rank(a) || (b.updatedAt ?? 0) - (a.updatedAt ?? 0))[0]
}

export function useTopicPending(topicId: string | undefined, rows: readonly TopicSession[], observe?: ObserveTopicPending) {
  // Ignore unrelated title/clock changes. Never reuse a result across a change in membership.
  const key = JSON.stringify([topicId, rows.map(row => row.sessionId).sort()])
  const [result, setResult] = useState<{ key: string; items: readonly PendingAction[] | null }>()
  useLayoutEffect(() => {
    if (!topicId || !observe || !rows.length) return
    let active = true
    const release = observe(rows.map(row => row.sessionId), items => {
      if (active) setResult({ key, items })
    })
    return () => { active = false; release() }
  }, [key, observe])
  return result?.key === key ? result.items : []
}

// The synced agent row has no children prop. Portals target only the workbench's own
// public slots, so the bar participates in row layout and the tabs keep their native controls.
export function TopicPendingBar({ stage, actions, agents, disabled, open }: {
  stage: HTMLElement
  actions: readonly (PendingAction & { presetId: string })[] | null
  agents: readonly { id: string; name: string }[]
  disabled: boolean
  open: (id: string) => void
}) {
  const [row, setRow] = useState<Element | null>(null)
  useLayoutEffect(() => {
    const sync = () => setRow(stage.querySelector('[data-slot="research-agent-row"]'))
    sync()
    const observer = new MutationObserver(sync)
    observer.observe(stage, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [stage])
  if (!row) return null
  const presets = row.querySelectorAll('[data-slot="research-agent-preset"]')
  const pending = new Set(actions?.map(item => item.presetId))
  return <>
    {agents.map((agent, i) => {
      const tab = presets.item(i)
      return tab && pending.has(agent.id) ? createPortal(
        <span role="img" aria-label="等待你确认" data-slot="research-agent-pending-badge"
          className="size-2 shrink-0 rounded-full bg-warning ring-1 ring-warning/40" />, tab, agent.id) : null
    })}
    {createPortal(<div data-slot="topic-pending-actions" role="status"
      className="mx-3 mb-1 flex max-h-28 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 overflow-y-auto rounded-lg border border-warning/40 bg-warning/10 px-3 py-1.5 text-xs">
      {actions === null ? '暂时无法读取待确认事项' : <>
        <strong>需要你确认 · {actions.length} 项</strong>
        {actions.map(({ sessionId, presetId, label }, i) => (
          <div key={sessionId + ':' + i} className="flex min-w-0 flex-1 basis-64 items-center gap-2">
            <span className="min-w-0 flex-1 truncate">{agents.find(a => a.id === presetId)?.name ?? '科研分身'} · {label}</span>
            <button type="button" disabled={disabled} onClick={() => open(sessionId)}
              className="shrink-0 cursor-pointer font-medium text-foreground hover:underline">查看并确认 →</button>
          </div>
        ))}
      </>}
    </div>, row)}
  </>
}
