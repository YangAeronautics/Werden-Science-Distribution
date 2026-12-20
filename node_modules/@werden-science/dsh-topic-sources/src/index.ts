import { randomBytes } from 'node:crypto'
import { homedir } from 'node:os'
import type { Context } from '@deepseek-ai/cordis'
import type { SourceRecord, TopicSources } from '@werden-science/dsh-contracts'
import type { WerdenWorkspaceService } from '@werden-science/dsh-workspace'
import { Catalog } from './catalog.ts'
import { bounded, check, fault, Handles, reason } from './common.ts'
import { DshHistory } from './dsh.ts'
import { collectFolder, previewFolder } from './files.ts'
import { interleave, previewParts, sessionParts, type FragmentSet } from './fragments.ts'
import { Boundary } from './inventory.ts'
import { DirectoryPicker, type Picker } from './picker.ts'

declare module '@deepseek-ai/cordis' {
  interface Context { werdenTopicSources: TopicSources }
}

export const name = 'werden-topic-sources'
export const inject = ['werdenWorkspace']

function create(ctx: Context, ws: WerdenWorkspaceService) {
  let lifetime = new AbortController()
  let disposed = false
  type Choice = { record: SourceRecord; pinned?: SourceRecord }
  const choices = new Handles<Choice>(6000, 15 * 60_000)
  const tickets = new Handles<Choice>(6000, 15 * 60_000)
  const granted = new Handles<SourceRecord>(1000, 15 * 60_000)
  const consent = (signal: AbortSignal) => {
    signal.throwIfAborted()
    if (!ws.intake.consent()) throw fault('SOURCE_PERMISSION_REQUIRED')
  }
  const hostRoot = () => {
    const home = ctx.get('dshHomePath' as never) as (() => string) | undefined
    if (typeof home !== 'function') throw fault('PICKER_UNAVAILABLE')
    return home()
  }
  const roots = () => ({ home: homedir(), dsh: hostRoot(), workspace: ws.dataRoot })
  const picker = new DirectoryPicker(() => {
    const service = ctx.get('directoryPicker' as never) as { capability(): Picker } | undefined
    return service?.capability()
  }, roots)
  const dsh = new DshHistory(
    () => ctx.get('sessionController' as never), hostRoot,
    id => !!ws.getBinding(id, true) || ws.intake.isInternal(id), consent,
  )
  const catalog = new Catalog(dsh, consent, record => {
    // One ticket per search hit. A refresh in another tab must never change a selection in progress.
    const ticket = randomBytes(32).toString('base64url')
    const choice: Choice = { record }
    tickets.put(ticket, choice)
    // A legacy id-only caller retains its first selected snapshot until expiry/clear. Explicit re-selection uses a new ticket.
    if (!choices.get(record.ref.id)) choices.put(record.ref.id, choice)
    return ticket
  })
  const key = ({ ref }: SourceRecord) => `${ref.id}:${ref.revision}`
  const allow = (record: SourceRecord, signal: AbortSignal) => {
    signal.throwIfAborted()
    const { ref, locator } = record
    if (ref.kind === 'session') {
      consent(signal)
      if (ref.source === 'dsh' && !dsh.admitted(record)) throw fault('SOURCE_PERMISSION_REQUIRED')
    }
    if (ws.intake.contains(record)) {
      // Once persisted, loss of the last draft/link must revoke the original ephemeral grant too.
      granted.remove(key(record))
      return
    }
    const issued = granted.get(key(record))
    if (!issued || issued.locator !== locator || issued.ref.kind !== ref.kind || issued.ref.source !== ref.source) {
      throw fault('SOURCE_PERMISSION_REQUIRED')
    }
  }
  async function inventory(record: SourceRecord, signal: AbortSignal) {
    const boundary = new Boundary(roots())
    await boundary.protect(signal)
    return boundary.inventory(record.locator, signal, record)
  }
  async function run<T>(signal: AbortSignal, action: (active: AbortSignal) => Promise<T>): Promise<T> {
    signal.throwIfAborted()
    if (disposed) throw fault('SOURCE_UNAVAILABLE')
    const active = AbortSignal.any([signal, lifetime.signal])
    try {
      const result = await action(active)
      active.throwIfAborted()
      return result
    } catch (error) {
      check(error, active)
      if (reason(error) !== 'SOURCE_UNREADABLE') throw error
      throw fault('SOURCE_UNREADABLE', error)
    }
  }
  const service: TopicSources = {
    picker: () => disposed ? null : picker.kind(),
    clear() {
      lifetime.abort()
      lifetime = new AbortController()
      picker.clear()
      choices.clear()
      tickets.clear()
      granted.clear()
      catalog.clear()
    },
    search: (query, signal) => run(signal, active => catalog.search(query, active)),
    pick: (input, signal) => run(signal, active => bounded(active, 5 * 60_000, inner =>
      picker.pick(input, inner, record => choices.put(record.ref.id, { record })))),
    resolve: (id, signal, ticket) => run(signal, async active => {
      const choice = () => ticket === undefined ? choices.get(id) : tickets.get(ticket)
      const offered = choice()
      if (ticket !== undefined && !offered) throw fault('SOURCE_PERMISSION_REQUIRED')
      const record = offered?.pinned ?? offered?.record ?? ws.intake.record(id)
      if (!record || record.ref.id !== id) throw fault('SOURCE_PERMISSION_REQUIRED')
      if (record.ref.kind === 'session') consent(active)
      const selected = await bounded(active, 12_000, async inner => {
        if (record.ref.kind === 'folder') return (await inventory(record, inner)).record
        if (record.ref.source === 'dsh') return dsh.select(record, inner)
        return record
      })
      active.throwIfAborted()
      if (selected.ref.kind === 'session') consent(active)
      if (offered) {
        if (choice() !== offered) throw fault('SOURCE_PERMISSION_REQUIRED')
        // Compare after I/O: parallel resolves may have both observed an initially unpinned ticket.
        const prior = offered.pinned
        if (prior && (prior.ref.revision !== selected.ref.revision || prior.locator !== selected.locator)) {
          throw fault('SOURCE_CHANGED')
        }
        offered.pinned ??= selected
      }
      if (offered && !ws.intake.contains(selected)) granted.put(key(selected), selected)
      else allow(selected, active)
      return structuredClone(selected)
    }),
    preview: (record, input, signal) => run(signal, active => bounded(active, 20_000, async inner => {
      allow(record, inner)
      if (record.ref.kind === 'session' && input.fileId !== undefined) throw fault('SOURCE_CHANGED')
      const windowed = input.mode !== undefined && input.mode !== 'all'
      if (record.ref.kind === 'folder' && windowed) {
        // Folders have no turns; say so instead of silently ignoring the window.
        return { fragments: [], degraded: true, reason: 'SOURCE_KIND_UNSUPPORTED' }
      }
      const result = record.ref.kind === 'folder'
        ? await previewFolder(await inventory(record, inner), input, inner)
        : previewParts(record, input, sessionParts(record, await catalog.read(record, inner)))
      allow(record, inner)
      return result
    })),
    collect: (records, excluded, signal) => run(signal, async active => {
      for (const record of records) allow(record, active)
      const omitted = new Set(excluded)
      const unique = new Map(records.map(r => [r.ref.id, r]))
      const groups: FragmentSet[] = []
      let issue: string | undefined, attempted = 0
      for (const row of unique.values()) {
        if (++attempted > 32) { issue = 'SOURCE_TRUNCATED'; break }
        allow(row, active)
        try {
          const set = await bounded(active, 20_000, async inner => row.ref.kind === 'folder'
            ? collectFolder(await inventory(row, inner), omitted, inner)
            : sessionParts(row, await catalog.read(row, inner)))
          groups.push({ fragments: set.fragments.slice(0, 96) })
          issue ||= set.reason ?? (set.fragments.length > 96 ? 'SOURCE_TRUNCATED' : !set.fragments.length ? 'NO_TEXT' : undefined)
        } catch (error) {
          check(error, active)
          const code = reason(error)
          // A changed snapshot or revoked permission invalidates this whole model run, not just one file.
          if (['SOURCE_PERMISSION_REQUIRED', 'SOURCE_FORBIDDEN', 'SOURCE_CHANGED'].includes(code)) throw error
          issue ||= code
        }
      }
      for (const record of records) allow(record, active)
      const result = interleave(groups.map(g => g.fragments), 96, 32_000)
      const failure = result.reason ?? issue ?? (result.fragments.length ? null : 'NO_TEXT')
      return { fragments: result.fragments, degraded: !!failure, reason: failure }
    }),
  }
  return { service, dispose() { disposed = true; service.clear() } }
}

export function apply(ctx: Context) {
  const instance = create(ctx, ctx.werdenWorkspace)
  ctx.effect(() => () => instance.dispose())
  ctx.provide('werdenTopicSources', instance.service)
}
