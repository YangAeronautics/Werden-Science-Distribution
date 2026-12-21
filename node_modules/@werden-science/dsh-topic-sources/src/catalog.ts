import type { CatalogPage, SourceRecord, SourceStatus, TopicSources } from '@werden-science/dsh-contracts'
import { bounded, check, fault, Handles, hash, reason } from './common.ts'
import type { DshHistory } from './dsh.ts'
import { page } from './fragments.ts'
import { historySources, listHistory, readHistory } from './history.ts'

const sources = [{ id: 'dsh', name: 'DeepSeek Harness' }, ...historySources]
type Query = Parameters<TopicSources['search']>[0]
type Batch = Awaited<ReturnType<typeof listHistory>>
const FULL_TEXT_BATCH = 24

function searchable({ ref }: SourceRecord) {
  const date = ref.updatedAt && Number.isFinite(new Date(ref.updatedAt).valueOf()) ? new Date(ref.updatedAt).toISOString().slice(0, 10) : ''
  return [ref.title, ref.directory, date].join('\n').toLowerCase()
}

export class Catalog {
  // Only bounded metadata, never transcripts or search queries. DSH visibility is always checked live.
  private cache = new Handles<Batch>(sources.length, 30_000)
  constructor(
    private dsh: DshHistory,
    private consent: (signal: AbortSignal) => void,
    private offer: (record: SourceRecord) => string,
  ) {}
  clear() { this.cache.clear() }

  private async list(id: string, refresh: boolean, signal: AbortSignal): Promise<Batch> {
    this.consent(signal)
    const cached = !refresh && this.cache.get(id)
    if (cached) return cached
    try {
      const result = await bounded(signal, 12_000, active => id === 'dsh' ? this.dsh.list(active) : listHistory(id, active))
      this.consent(signal)
      // A companion manifest can revoke visibility independently of the message file.
      if (!['dsh', 'cline', 'roo-code'].includes(id)) this.cache.put(id, result)
      return result
    } catch (error) {
      check(error, signal)
      this.consent(signal)
      return { items: [], state: 'degraded', reason: reason(error) }
    }
  }

  async read(record: SourceRecord, signal: AbortSignal): ReturnType<typeof readHistory> {
    this.consent(signal)
    const result = await bounded(signal, 8000, active => record.ref.source === 'dsh'
      ? this.dsh.read(record, active) : readHistory(record, active))
    this.consent(signal)
    return result
  }

  async search(query: Query, signal: AbortSignal): Promise<CatalogPage> {
    this.consent(signal)
    const source = query.source ?? 'all'
    if (source !== 'all' && !sources.some(s => s.id === source)) throw fault('SOURCE_UNAVAILABLE')
    const selected = sources.filter(s => source === 'all' || source === s.id)
    const statuses = new Map<string, SourceStatus>()
    const rows: SourceRecord[] = []
    let issue: string | undefined
    let at = 0
    const scan = async () => {
      while (at < selected.length) {
        const { id, name } = selected[at++]!
        const result = await this.list(id, !!query.refresh, signal)
        this.consent(signal)
        const { state, reason } = result
        statuses.set(id, { id, name, count: result.items.length, state, ...(reason ? { reason } : {}) })
        if (state === 'degraded' || (source !== 'all' && state === 'unsupported') || reason === 'SOURCE_TRUNCATED') {
          issue ||= reason ?? 'SOURCE_INCOMPLETE'
        }
        rows.push(...result.items)
      }
    }
    await Promise.all(Array.from({ length: Math.min(selected.length, 3) }, scan))
    this.consent(signal)
    rows.sort((a, b) => (b.ref.updatedAt ?? 0) - (a.ref.updatedAt ?? 0) || a.ref.id.localeCompare(b.ref.id))
    const term = query.query?.trim().toLowerCase() ?? ''
    const full = !!(query.fullText && term)
    const candidates = full || !term ? rows : rows.filter(row => searchable(row).includes(term))
    const marker = hash(source, term, String(full), JSON.stringify(candidates.map(r => [r.ref.id, r.ref.revision])))
    const { items, ...rest } = page(candidates, marker, full ? FULL_TEXT_BATCH : 60, query.cursor)
    const hits: SourceRecord[] = []
    for (const row of items) {
      this.consent(signal)
      if (!full || searchable(row).includes(term)) { hits.push(row); continue }
      if (!row.ref.readable) continue
      try {
        const result = await this.read(row, signal)
        if (result.messages.some(m => m.text.toLowerCase().includes(term))) hits.push(row)
        issue ||= result.reason
      } catch (error) {
        check(error, signal)
        this.consent(signal)
        issue ||= reason(error)
      }
    }
    this.consent(signal)
    // Another provider may have been slow while the Host bound this Session to a private topic.
    const admitted = hits.filter(row => row.ref.source !== 'dsh' || this.dsh.admitted(row))
    const tickets = Object.fromEntries(admitted.map(row => [row.ref.id, this.offer(row)]))
    return {
      tickets, items: admitted.map(row => ({ ...row.ref })), sources: sources.map(s => statuses.get(s.id) ?? { ...s, state: 'pending', count: null }),
      ...rest, degraded: !!issue, reason: issue ?? null,
    }
  }
}
