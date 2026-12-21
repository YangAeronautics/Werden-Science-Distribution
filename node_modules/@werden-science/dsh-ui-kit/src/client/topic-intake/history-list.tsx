import type { SourceRef } from '@werden-science/dsh-contracts'
import { AgentMark } from '../registry/ui/agent-mark.tsx'
import { brandIdFor, clientLabel } from './shared.tsx'

/** Deterministic, dependency-free relative time for an archived record. */
function relative(at: number | undefined, now: number) {
  if (!at || !Number.isFinite(at)) return ''
  const delta = now - at
  if (delta < 0) return ''
  const minute = 60_000
  if (delta < minute) return '刚刚'
  if (delta < 60 * minute) return `${Math.floor(delta / minute)} 分钟前`
  if (delta < 24 * 60 * minute) return `${Math.floor(delta / (60 * minute))} 小时前`
  const days = Math.floor(delta / (24 * 60 * minute))
  if (days === 1) return '昨天'
  if (days < 30) return `${days} 天前`
  return new Date(at).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })
}

function dayKey(at: number | undefined) {
  return at ? new Date(at).toLocaleDateString('sv-SE') : ''
}

function dayLabel(at: number | undefined) {
  if (!at) return '日期未知'
  const date = new Date(at)
  const today = new Date().toLocaleDateString('sv-SE')
  const yesterday = new Date(Date.now() - 86_400_000).toLocaleDateString('sv-SE')
  const key = date.toLocaleDateString('sv-SE')
  const label = date.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' })
  if (key === today) return `今天 · ${label}`
  if (key === yesterday) return `昨天 · ${label}`
  return date.toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' })
}

function clock(at: number | undefined) {
  return at ? new Date(at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) : ''
}

interface Group { key: string; label: string; at: number; items: SourceRef[] }

function group(items: SourceRef[]): Group[] {
  const map = new Map<string, Group>()
  for (const item of items) {
    const at = item.updatedAt ?? 0
    const key = dayKey(item.updatedAt) || 'unknown'
    const current = map.get(key) ?? { key, label: dayLabel(item.updatedAt), at, items: [] }
    current.at = Math.max(current.at, at)
    current.items.push(item)
    map.set(key, current)
  }
  return [...map.values()].sort((a, b) => b.at - a.at)
}

/**
 * Archived session rows read as a calm flat ledger inspired by Magpie: no box-around-box frames,
 * official client marks, right-aligned timestamps, and a real checkbox for selection.
 */
export function HistoryList({ items, activeId, picked, linked, onActivate, onToggle }: {
  items: SourceRef[]
  activeId: string
  picked: (item: SourceRef) => boolean
  linked: (item: SourceRef) => boolean
  onActivate: (id: string) => void
  onToggle: (item: SourceRef) => void
}) {
  const now = Date.now()
  return <div className="wi-history">
    {group(items).map(section => <section className="wi-history-group" key={section.key} aria-label={section.label}>
      <header className="wi-history-day">
        <span>{section.label}</span>
        <span className="wi-history-count">{section.items.length}</span>
      </header>
      {section.items.map(item => {
        const name = clientLabel(item.source)
        const chosen = picked(item)
        const fixed = linked(item)
        const ago = relative(item.updatedAt, now)
        const time = clock(item.updatedAt)
        return <div className="wi-history-row" key={item.id} data-active={activeId === item.id || undefined}
          data-picked={chosen || undefined} data-linked={fixed || undefined} data-readonly={!item.readable || undefined}>
          <button type="button" className="wi-history-open" onClick={() => onActivate(item.id)}
            aria-current={activeId === item.id ? 'true' : undefined}>
            <span className="wi-history-mark" aria-hidden="true">
              <AgentMark brand={brandIdFor(item.source)} size="xs" decorative />
            </span>
            <span className="wi-history-body">
              <span className="wi-history-title">{item.title}</span>
              <span className="wi-history-meta">
                <span className="wi-history-client">{name}</span>
                {item.directory && <>
                  <span aria-hidden="true" className="wi-history-dot">·</span>
                  <span className="wi-history-dir">{item.directory}</span>
                </>}
                {!item.readable && <span className="wi-history-flag">{item.kind === 'folder' ? '目录' : '不可读'}</span>}
              </span>
            </span>
            <span className="wi-history-when" title={time ? `${section.label} ${time}` : undefined}>
              <span className="wi-history-ago">{ago || time}</span>
              {ago && time && <span className="wi-history-time">{time}</span>}
            </span>
          </button>
          <label className="wi-history-pick" title={fixed ? '已关联' : chosen ? '已选择' : '加入选择'}>
            <input type="checkbox" disabled={fixed || (!item.readable && !chosen)} checked={fixed || chosen}
              aria-label={`选择 ${item.title}`} onChange={() => onToggle(item)} />
          </label>
        </div>
      })}
    </section>)}
  </div>
}
