import type { ComposerTakeover } from '@werden-science/dsh-ui-kit/client'
import { watchNativePending, watchTopicPending, type PendingAction, type NativeSessionUI } from './native-pending.ts'

import { approvalCard, questionCard, type ApprovalRequest, type HostQuestion } from './takeover-cards.ts'

interface QuestionRequest { questions: readonly HostQuestion[]; wait?: { timed?: boolean }; signal?: AbortSignal }
export interface RemoteWaterfall {
  $on(event: 'approval/request', handler: (this: unknown, request: ApprovalRequest, next: () => Promise<unknown>) => Promise<unknown>): () => void
  $on(event: 'user-questions/request', handler: (this: unknown, request: QuestionRequest, next: () => Promise<unknown>) => Promise<unknown>): () => void
}
export interface OptionalHostServices { get?(name: string): unknown }
interface ScopeService { scopeOf(owner: unknown): string | undefined }

/** Active only while a real, bridge-verified session owns the mounted composer. */
export function createTakeoverBridge(ctx: OptionalHostServices, isActive: () => boolean, publish: (items: readonly ComposerTakeover[]) => void) {
  const remote = ctx.get?.('remote') as RemoteWaterfall | undefined
  const sessions = ctx.get?.('sessions') as ScopeService | undefined
  const uiSession = ctx.get?.('uiSession') as NativeSessionUI | undefined
  let current: string | null = null
  let disposed = false
  let sequence = 0
  let native: ComposerTakeover | null = null
  let stopNative: (() => void) | undefined
  const pending = new Map<number, { sessionId: string; item: ComposerTakeover; cancel(): void }>()
  const observers = new Set<() => void>()
  const releasesForTopic = new Set<() => void>()
  const refresh = () => {
    publish([...pending.values()].filter(row => row.sessionId === current).map(row => row.item).concat(native ? [native] : []))
    for (const notify of observers) notify()
  }
  function observe(ids: readonly string[], publishSummary: (rows: readonly PendingAction[] | null) => void) {
    if (disposed) return () => undefined
    let elected: readonly PendingAction[] | null = null
    const notify = () => {
      const held = [...pending.values()].flatMap(({ sessionId, item }) =>
        item.type === 'approval' && ids.includes(sessionId) ? [{ sessionId, label: item.title }] : [])
      publishSummary(elected || held.length ? [...(elected ?? []), ...held] : null)
    }
    observers.add(notify)
    const stop = watchTopicPending(uiSession, ids, rows => { elected = rows; notify() })
    const release = () => { observers.delete(notify); releasesForTopic.delete(release); stop() }
    releasesForTopic.add(release)
    return release
  }
  const accept = (owner: unknown) => !disposed && !!current && isActive() && sessions?.scopeOf(owner) === current
  function hold(signal: AbortSignal | undefined, cancelled: () => unknown, build: (answer: (value: unknown) => void, dismiss: () => void) => ComposerTakeover) {
    return new Promise<unknown>((resolve, reject) => {
      const sessionId = current!
      const key = ++sequence
      const finish = (settle: () => void) => {
        if (!pending.delete(key)) return
        signal?.removeEventListener('abort', abort)
        settle()
        refresh()
      }
      const cancel = () => finish(() => { try { resolve(cancelled()) } catch (error) { reject(error) } })
      const abort = () => finish(() => reject(signal?.reason))
      const item = build(value => { if (current === sessionId && isActive() && !disposed) finish(() => resolve(value)) }, cancel)
      pending.set(key, { sessionId, item: { ...item, key: `remote:${key}` }, cancel })
      if (signal?.aborted) return abort()
      signal?.addEventListener('abort', abort, { once: true })
      refresh()
    })
  }
  const releases: (() => void)[] = []
  if (typeof sessions?.scopeOf === 'function' && typeof remote?.$on === 'function') {
    try {
      releases.push(remote.$on('approval/request', function (request, next) {
        if (!accept(this)) return next()
        return hold(request.signal, () => 'cancelled', answer => approvalCard(request, answer))
      }))
      releases.push(remote.$on('user-questions/request', function (request, next) {
        if (!accept(this)) return next()
        // The native question consumer owns the foreground stream claim for timed calls.
        if (request.wait?.timed) return next()
        return hold(request.signal, () => { throw Object.assign(new Error('the user cancelled ask_user_question'), { name: 'UserQuestionError', code: 'ASK_CANCELLED' }) }, (answer, dismiss) => questionCard(request.questions, answer, dismiss))
      }))
    } catch (error) {
      for (const stop of releases.splice(0).reverse()) stop()
      console.warn('[werden-science] scoped remote interactions unavailable', error)
    }
  }
  function select(sessionId: string | null) {
    if (current === sessionId) return
    current = sessionId
    stopNative?.()
    stopNative = undefined
    native = null
    // A claimed approval stays with its original owner across navigation.
    for (const row of [...pending.values()].reverse()) if (row.item.type !== 'approval') row.cancel()
    refresh()
    if (!disposed && current && isActive()) stopNative = watchNativePending(uiSession, current, item => { native = item; refresh() })
  }
  return {
    observe,
    select: (id: string | null) => { if (!disposed) select(id) },
    revoke(sessionId: string) {
      if (disposed) return
      if (current === sessionId) select(null)
      for (const row of [...pending.values()]) if (row.sessionId === sessionId) row.cancel()
    },
    dispose() {
      if (disposed) return
      disposed = true
      for (const release of [...releasesForTopic]) release()
      for (const row of [...pending.values()].reverse()) row.cancel()
      select(null)
      for (const stop of releases.splice(0).reverse()) stop()
    },
  }
}
