import type { Context } from '@deepseek-ai/cordis'
import { INTAKE_FIELDS, type CatalogPage, type FolderChoice, type FolderPick, type IntakePreview, type IntakeValues, type SourceRecord, type SourceRef, type TopicSources } from '@werden-science/dsh-contracts'
import type { WerdenWorkspaceService } from '@werden-science/dsh-workspace'
import { fail, flag, handle, invalid, key, sessionTicket, text } from './intake-request.ts'

type Body = Record<string, unknown>
type Scope = { kind: 'topic' | 'draft'; id: string }
const choiceTTL = 15 * 60_000
const browseTTL = 5 * 60_000
// Each catalog page issues its own ticket per visible row. Never key a pinned DSH cut by ID alone.
const sessionKey = (id: string, ticket?: string) => `session:${id}:${ticket ?? ''}`

/** Deliberately copy only public fields, even when a provider attaches a private locator. */
function source({ id, kind, source, title, revision, readable, reason, directory, updatedAt }: SourceRef): SourceRef {
  return { id: handle(id), kind, source, title, revision, readable,
    ...(reason !== undefined ? { reason } : {}), ...(directory !== undefined ? { directory } : {}), ...(updatedAt !== undefined ? { updatedAt } : {}) }
}
function publicPreview(page: IntakePreview, sourceId: string): IntakePreview {
  const { fragments, files, next, degraded, reason } = page
  if (fragments.some(row => row.sourceId !== sourceId)) fail('SOURCE_CHANGED')
  return { degraded, reason, ...(next ? { next } : {}),
    ...(files ? { files: files.map(({ id, name, revision, readable, reason }) => ({ id, name, revision, readable, ...(reason ? { reason } : {}) })) } : {}),
    fragments: fragments.map(({ id, sourceId, revision, label, text, role, fileId, page, line, turnId }) => ({
      id, sourceId, revision, label, text, ...(role ? { role } : {}), ...(fileId ? { fileId } : {}),
      ...(page !== undefined ? { page } : {}), ...(line !== undefined ? { line } : {}), ...(turnId ? { turnId } : {}),
    })),
  }
}

/** Per-bridge offer cache: IDs, not bodies or paths. A catalog ID is not a topic permission. */
export class IntakeSources {
  private tickets = new Map<string, { expires: number; revision?: string }>()
  private generation = 0
  private provider: TopicSources | undefined
  private requiresTickets = false
  constructor(private ctx: Context, private ws: WerdenWorkspaceService) {
    ctx.effect(() => () => this.reset())
  }
  private reset() {
    this.generation++
    this.tickets.clear()
  }
  get current() {
    const service = this.ctx.get('werdenTopicSources' as never) as TopicSources | undefined
    if (service !== this.provider) {
      this.provider = service
      this.requiresTickets = false
      this.reset()
    }
    return service
  }
  clear() {
    this.reset()
    this.current?.clear()
  }
  /** Once a draft is saved or discarded, only the persisted selection may authorize reads. */
  release(draftId: string) {
    for (const ticket of this.tickets.keys()) {
      if (ticket.startsWith(`browse:${draftId}:`) || ticket.startsWith(`folder:${draftId}:`)) this.tickets.delete(ticket)
    }
  }
  private offer(ticket: string, ttl = choiceTTL, revision?: string) {
    this.tickets.delete(ticket)
    if (this.tickets.size >= 9000) this.tickets.delete(this.tickets.keys().next().value!)
    this.tickets.set(ticket, { expires: Date.now() + ttl, ...(revision ? { revision } : {}) })
  }
  private offered(ticket: string) {
    const grant = this.tickets.get(ticket)
    if (grant && grant.expires > Date.now()) return grant
    this.tickets.delete(ticket)
    return undefined
  }
  private requireConsent() {
    if (!this.ws.intake.consent()) fail('SOURCE_PERMISSION_REQUIRED')
  }
  private access(signal: AbortSignal) {
    const service = this.current ?? fail('PLUGIN_ABSENT')
    const generation = this.generation
    const check = () => {
      signal.throwIfAborted()
      if (this.current !== service || this.generation !== generation) fail('SOURCE_PERMISSION_REQUIRED')
    }
    check()
    return { service, check }
  }
  async search(data: Body, signal: AbortSignal): Promise<CatalogPage> {
    const query = {
      ...(data.query !== undefined ? { query: text(data.query, 512) } : {}),
      ...(data.source !== undefined ? { source: key(data.source, /^[a-z][a-z0-9-]{1,31}$/) } : {}),
      ...(data.cursor !== undefined ? { cursor: handle(data.cursor) } : {}),
      ...(data.refresh !== undefined ? { refresh: flag(data.refresh) } : {}),
      ...(data.fullText !== undefined ? { fullText: flag(data.fullText) } : {}),
    }
    const { service, check } = this.access(signal)
    this.requireConsent()
    const { items, sources, next, degraded, reason, tickets } = await service.search(query, signal)
    check()
    this.requireConsent()
    if (tickets !== undefined) this.requiresTickets = true
    const listed = items.filter(row => row.kind === 'session').map(row => {
      const item = source(row)
      if (!this.requiresTickets) return item
      if (!tickets || !Object.hasOwn(tickets, item.id)) fail('SOURCE_PERMISSION_REQUIRED')
      return { ...item, ticket: sessionTicket(tickets[item.id]) }
    })
    // DSH pins the event cut on first resolve; all other offers already have a final revision.
    for (const item of listed) {
      const offer = sessionKey(item.id, item.ticket)
      if (!item.ticket || !this.offered(offer)) this.offer(offer, choiceTTL, item.source === 'dsh' ? undefined : item.revision)
    }
    return { items: listed, sources: sources.map(({ id, name, state, count, reason }) => ({ id, name, state, count, ...(reason ? { reason } : {}) })),
      ...(next ? { next } : {}), degraded, reason }
  }
  async pick(id: string, data: Body, signal: AbortSignal): Promise<FolderPick> {
    const input = {
      ...(data.token !== undefined ? { token: handle(data.token) } : {}),
      ...(data.confirm !== undefined ? { confirm: flag(data.confirm) } : {}),
    }
    if (input.confirm && !input.token) invalid()
    const { service, check } = this.access(signal)
    if (!service.picker()) fail('PICKER_UNAVAILABLE')
    if (input.token && !this.offered(`browse:${id}:${input.token}`)) fail('SOURCE_PERMISSION_REQUIRED')
    this.ws.intake.retained('draft', id)
    const { kind, folder, entries, current, crumbs, truncated } = await service.pick(input, signal)
    check()
    this.ws.intake.retained('draft', id)
    const issue = ({ token, name }: FolderChoice) => {
      this.offer(`browse:${id}:${handle(token)}`, browseTTL)
      return { token, name }
    }
    if (folder) {
      if (folder.kind !== 'folder') fail('SOURCE_INVALID')
      this.offer(`folder:${id}:${handle(folder.id)}`, choiceTTL, folder.revision)
    }
    return { kind, ...(folder ? { folder: source(folder) } : {}), ...(entries ? { entries: entries.map(issue) } : {}),
      ...(crumbs ? { crumbs: crumbs.map(issue) } : {}), ...(current ? { current: issue(current) } : {}),
      ...(truncated !== undefined ? { truncated } : {}) }
  }
  private async resolve(id: string, draftId: string | undefined, signal: AbortSignal, credential?: string): Promise<SourceRecord> {
    const { service, check } = this.access(signal)
    const ticket = draftId ? `folder:${draftId}:${id}` : sessionKey(id, credential)
    if (!draftId) {
      this.requireConsent()
      if (this.requiresTickets && !credential) fail('SOURCE_PERMISSION_REQUIRED')
    } else if (credential) invalid()
    const grant = this.offered(ticket) ?? fail('SOURCE_PERMISSION_REQUIRED')
    const record = credential ? await service.resolve(id, signal, credential) : await service.resolve(id, signal)
    check()
    if (!draftId) this.requireConsent()
    if (this.offered(ticket) !== grant || record.ref.id !== id || record.ref.kind !== (draftId ? 'folder' : 'session')) fail('SOURCE_PERMISSION_REQUIRED')
    if (grant.revision && grant.revision !== record.ref.revision) fail('SOURCE_CHANGED')
    grant.revision = record.ref.revision
    return { ref: source(record.ref), locator: record.locator }
  }
  /** A retained ID uses the exact scope's revision, not the last global catalog entry. */
  async selection(scope: Scope, ids: string[], tickets: ReadonlyMap<string, string>, signal: AbortSignal, draftId?: string) {
    const store = this.ws.intake
    const retained = new Map(store.retained(scope.kind, scope.id).map(record => [record.ref.id, record]))
    let fromRevision: number | undefined
    if (scope.kind === 'draft') {
      draftId = scope.id
      const draft = store.draft(draftId)
      if (draft.topicId && !draft.isNew) {
        for (const row of store.retained('topic', draft.topicId)) if (!retained.has(row.ref.id)) retained.set(row.ref.id, row)
      }
    } else if (draftId) {
      const draft = store.draft(draftId)
      if (draft.isNew || draft.topicId !== scope.id) fail('SOURCE_FORBIDDEN')
      fromRevision = draft.revision
      for (const row of store.retained('draft', draftId)) retained.set(row.ref.id, row)
    }
    const records: SourceRecord[] = []
    for (const id of ids) {
      const prior = retained.get(id)
      const picked = draftId && this.offered(`folder:${draftId}:${id}`)
      if (tickets.has(id) && (picked || prior?.ref.kind === 'folder')) invalid()
      if (prior && (!picked || !this.current)) records.push(prior)
      else records.push(await this.resolve(id, picked ? draftId : undefined, signal, tickets.get(id)))
    }
    signal.throwIfAborted()
    if (draftId && fromRevision !== undefined && store.draft(draftId).revision !== fromRevision) fail('VERSION_CONFLICT')
    if (draftId) store.retained('draft', draftId)
    return records
  }
  /** Reopen only adopted citations, using the saved draft, never a subsequent picker offer.
   * Values are normalized exactly as in the commit transaction. Fragment IDs bind the text;
   * the stored locator carries the session cut or folder inventory, never the original text. */
  async verifyAccepted(id: string, expectedRevision: number, values: IntakeValues, signal: AbortSignal) {
    const store = this.ws.intake
    const draft = store.draft(id)
    if (draft.revision !== expectedRevision) fail('VERSION_CONFLICT')
    if (!draft.suggestions) return
    const accepted = INTAKE_FIELDS.flatMap(field => {
      const value = values[field].trim()
      return value && value === draft.suggestions?.[field] ? draft.refs[field] ?? [] : []
    })
    if (!accepted.length) return
    const { service, check } = this.access(signal)
    const checked = new Set<string>()
    for (const ref of accepted) {
      const key = JSON.stringify([ref.sourceId, ref.fileId, ref.id, ref.revision])
      if (checked.has(key)) continue
      check()
      if (store.draft(id).revision !== expectedRevision) fail('VERSION_CONFLICT')
      const record = store.authorizePreview('draft', id, ref.sourceId)
      if (!record.ref.readable || (record.ref.kind === 'folder'
        ? !ref.fileId || draft.excluded.includes(ref.fileId)
        : ref.fileId !== undefined || ref.revision !== record.ref.revision)) fail('SOURCE_CHANGED')
      const page = await service.preview(record, { fragmentId: ref.id, ...(ref.fileId ? { fileId: ref.fileId } : {}) }, signal)
      check()
      if (!page.fragments.some(row => row.sourceId === ref.sourceId && row.id === ref.id && row.fileId === ref.fileId &&
          row.revision === ref.revision && row.text.trim() && row.turnId === ref.turnId && row.page === ref.page && row.line === ref.line)) {
        fail('SOURCE_CHANGED')
      }
      checked.add(key)
    }
  }
  async preview(scope: Scope | undefined, data: Body, signal: AbortSignal) {
    const sourceId = handle(data.sourceId)
    const credential = data.ticket === undefined ? undefined : sessionTicket(data.ticket)
    const input = {
      ...(data.fileId !== undefined ? { fileId: handle(data.fileId) } : {}),
      ...(data.cursor !== undefined ? { cursor: handle(data.cursor) } : {}),
      ...(data.fragmentId !== undefined ? { fragmentId: handle(data.fragmentId) } : {}),
    }
    if ((input.cursor && input.fragmentId) || (!scope && input.fileId)) invalid()
    const { service, check } = this.access(signal)
    const store = this.ws.intake
    const ticket = scope?.kind === 'draft' ? `folder:${scope.id}:${sourceId}` : undefined
    const pending = ticket && this.offered(ticket)
    const catalogKey = sessionKey(sourceId, credential)
    const grant = !scope && this.offered(catalogKey)
    const verify = () => {
      check()
      if (!scope) {
        this.requireConsent()
        if (!grant || this.offered(catalogKey) !== grant || (this.requiresTickets && !credential)) fail('SOURCE_PERMISSION_REQUIRED')
      } else if (ticket && pending) {
        store.retained('draft', scope.id)
        if (this.offered(ticket) !== pending) fail('SOURCE_PERMISSION_REQUIRED')
      } else return store.authorizePreview(scope.kind, scope.id, sourceId)
    }
    const stored = verify()
    const record = stored ?? await this.resolve(sourceId, scope?.id, signal, credential)
    if (input.fileId && record.ref.kind !== 'folder') invalid()
    if (!stored) verify()
    const page = await service.preview(record, input, signal)
    // A revoke, detach, discard or revision change while reading also invalidates late bytes.
    const current = verify()
    if (current && (current.ref.revision !== record.ref.revision || current.locator !== record.locator)) fail('SOURCE_CHANGED')
    return publicPreview(page, sourceId)
  }
}
