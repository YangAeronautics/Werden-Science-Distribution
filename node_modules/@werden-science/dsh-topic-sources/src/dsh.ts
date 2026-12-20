import type { SourceRecord } from '@werden-science/dsh-contracts'
import { fault, hash, sanitize } from './common.ts'

// H69: only these two passive operations. A direct service call does NOT replace owner admission.
interface Summary {
  sessionId: string
  updatedAt: number
  blank: boolean
  cwd?: string
  formatStatus?: string
  origin?: string
  parentSessionId?: string
  projections?: { values?: { title?: string | null } }
}
interface Entry {
  type: 'event'
  event: { seq: number; type: string; data: unknown; surfaceOp?: unknown }
}
interface EventsPage { cursor: number; hasMore: boolean; records: readonly Entry[] }
interface Controller {
  list(request: object, signal: AbortSignal): Promise<{ items: readonly Summary[] }>
  events(request: {
    address: { kind: 'session'; sessionId: string }; maxMessages: number; throughSeq?: number; beforeSeq?: number
  }, signal: AbortSignal): Promise<EventsPage>
}
interface Locator { sessionId: string; cut?: number }
interface Message { role: 'user' | 'assistant'; text: string }

function visible(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object') return false
  const row = value as Record<string, unknown>
  return !row.private && !row.isPrivate && !row.internal && !row.hidden && !row.isHidden && !row.ephemeral &&
    !row.isEphemeral && !row.reasoning && row.visible !== false && row.isVisible !== false &&
    (row.visibility == null || row.visibility === 'visible' || row.visibility === 'public')
}

/** No turn triggers, replacement summaries, tool calls, reasoning, attachment payloads or telemetry. */
function messagesOf(records: Entry[]): Message[] {
  const messages: Message[] = []
  let human = false
  for (const { event } of records) {
    const { type, data } = event
    if (type === 'turn/start' || type === 'turn/end') human = false
    if (event.surfaceOp !== 'append' || !visible(data)) continue
    if (type === 'user/message') {
      if (!visible(data.source) || data.source.kind !== 'user') continue
      human = true
    } else if (type !== 'assistant/message' || !human) continue
    // dsh-session SessionEventMap: user.content vs assistant.message.content. A context injection
    // in the middle of a human turn is not a new prompt and must not hide the human's answer.
    const message = type === 'user/message' ? data : data.message
    if (!visible(message) || !Array.isArray(message.content)) continue
    const text = message.content.flatMap(part => visible(part) && part.type === 'text' && typeof part.text === 'string'
      ? [part.text] : []).join('\n')
    if (text.trim()) messages.push({ role: type === 'user/message' ? 'user' : 'assistant', text: sanitize(text) })
  }
  return messages
}

export class DshHistory {
  constructor(
    private controller: () => Controller | undefined,
    private scope: () => string,
    private managed: (id: string) => boolean,
    private consent: (signal: AbortSignal) => void,
  ) {}

  private service(): Controller {
    const service = this.controller()
    if (typeof service?.list !== 'function' || typeof service.events !== 'function') throw fault('SOURCE_UNAVAILABLE')
    return service
  }
  private guard(id: string, signal: AbortSignal): void {
    this.consent(signal)
    if (this.managed(id)) throw fault('SOURCE_PERMISSION_REQUIRED')
  }
  private record(summary: Summary, cut?: number): SourceRecord {
    const { sessionId, blank, updatedAt, cwd } = summary
    const id = hash('dsh', this.scope(), sessionId)
    const label = summary.projections?.values?.title
    const title = typeof label === 'string' && label.trim() ? sanitize(label).slice(0, 160) : '未命名会话'
    const directory = cwd?.split(/[\\/]/).filter(Boolean).pop()
    const issue = summary.formatStatus === 'migration-required' ? 'MIGRATION_REQUIRED' : blank ? 'NO_TEXT' : undefined
    return {
      locator: JSON.stringify({ sessionId, cut }),
      ref: {
        id, source: 'dsh', kind: 'session', title, updatedAt,
        revision: hash(id, String(updatedAt), String(cut)), readable: !issue,
        ...(issue ? { reason: issue } : {}), ...(directory ? { directory: sanitize(directory) } : {}),
      },
    }
  }
  private async rows(signal: AbortSignal): Promise<Summary[]> {
    this.consent(signal)
    const { items } = await this.service().list({}, signal)
    this.consent(signal)
    // A fork can contain an inherited managed prefix. Do not infer public ownership from its child id.
    return items.filter(row => row.sessionId && !row.origin && !row.parentSessionId && !this.managed(row.sessionId))
  }
  admitted(record: SourceRecord) {
    const { sessionId } = JSON.parse(record.locator) as Locator
    return !this.managed(sessionId)
  }
  async list(signal: AbortSignal) {
    // Keep the newest sessions first so a >4000-session history never drops recent work.
    const rows = (await this.rows(signal)).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0) || a.sessionId.localeCompare(b.sessionId))
    return {
      items: rows.slice(0, 4000).map(row => this.record(row)),
      state: rows.length ? 'has-sessions' : 'configured-empty',
      ...(rows.length > 4000 ? { reason: 'SOURCE_TRUNCATED' } : {}),
    }
  }
  private async current(record: SourceRecord, signal: AbortSignal) {
    const { sessionId, cut } = JSON.parse(record.locator) as Locator
    this.guard(sessionId, signal)
    const row = (await this.rows(signal)).find(r => r.sessionId === sessionId)
    if (!row) throw fault('SOURCE_PERMISSION_REQUIRED')
    const fresh = this.record(row, cut)
    if (fresh.ref.id !== record.ref.id || fresh.ref.revision !== record.ref.revision) throw fault('SOURCE_CHANGED')
    if (!fresh.ref.readable) throw fault(fresh.ref.reason ?? 'SOURCE_UNREADABLE')
    return { row, cut }
  }
  private async events(sessionId: string, signal: AbortSignal, maxMessages: number, window?: { throughSeq: number; beforeSeq: number }) {
    this.guard(sessionId, signal)
    const page = await this.service().events({ address: { kind: 'session', sessionId }, maxMessages, ...window }, signal)
    this.guard(sessionId, signal)
    if (!Number.isSafeInteger(page.cursor) || page.cursor < 0) throw fault('SOURCE_UNREADABLE')
    return page
  }
  /** updatedAt is only the latest human prompt. Pin the actual inclusive event cut on selection. */
  async select(record: SourceRecord, signal: AbortSignal): Promise<SourceRecord> {
    const { row, cut } = await this.current(record, signal)
    const page = await this.events(row.sessionId, signal, 1)
    if (cut !== undefined && cut !== page.cursor) throw fault('SOURCE_CHANGED')
    return this.record(row, page.cursor)
  }
  async read(record: SourceRecord, signal: AbortSignal) {
    const { row, cut } = await this.current(record, signal)
    let page = await this.events(row.sessionId, signal, 100)
    if (cut !== undefined && cut !== page.cursor) throw fault('SOURCE_CHANGED')
    const throughSeq = page.cursor
    // Drop unrelated large tool outputs before retaining a page across the next await.
    const projectable = (p: EventsPage) => p.records.filter(r => ['user/message', 'assistant/message', 'turn/start', 'turn/end'].includes(r.event.type))
    const pages = [projectable(page)]
    let before = throughSeq + 1
    while (page.hasMore && pages.length < 12) {
      const beforeSeq = page.records[0]?.event.seq
      if (beforeSeq === undefined || !Number.isSafeInteger(beforeSeq) || beforeSeq >= before) throw fault('SOURCE_UNREADABLE')
      before = beforeSeq
      page = await this.events(row.sessionId, signal, 100, { throughSeq, beforeSeq })
      if (page.cursor !== throughSeq) throw fault('SOURCE_CHANGED')
      pages.push(projectable(page))
    }
    const messages = messagesOf(pages.reverse().flat())
    // hasMore after the walk means earlier events were never read: the head is missing.
    return { messages, ...(page.hasMore ? { partial: true } : {}), ...(page.hasMore ? { reason: 'SOURCE_TRUNCATED' } : {}) }
  }
}
