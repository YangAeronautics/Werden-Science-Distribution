import { addAbortListener } from 'node:events'
import type { Context } from '@deepseek-ai/cordis'
import type { WerdenWorkspaceService, WorkspaceEvent } from '@werden-science/dsh-workspace'
import { extractContinuity } from './continuity-extraction.ts'
import { detectTurn } from './continuity-signals.ts'
import { hidden } from './turn-projector.ts'

interface History {
  events(request: { address: {kind:'session'; sessionId:string}; throughSeq:number; maxMessages:number;
    turnWindow:{minMessages:number; minTurns:number} },
    signal: AbortSignal): Promise<{ records: readonly unknown[] }>
}
type Pointer = { topicId: string; sessionId: string; hostSeq: number; sourceSeq: number }
type Seed = Pointer & { summary: string }

function supervisor(ws: WerdenWorkspaceService, sessionId: string) {
  const b = ws.getBinding(sessionId)
  if (!b || b.sessionId !== sessionId || b.state === 'pending' || b.state === 'archived' || b.parentSessionId !== undefined ||
      b.presetId !== 'werden-supervisor' || (b.runtime && b.runtime !== 'dsh-native')) return undefined
  return b.topicId
}

/** The controller may not honor cancellation during a cold read. Never wait on it during disposal. */
async function history(ctx: Context, { sessionId, hostSeq }: Pointer, signal: AbortSignal) {
  const host = ctx.get('sessionController') as unknown as History
  const budget = AbortSignal.any([signal, AbortSignal.timeout(10_000)])
  let abort!: () => void
  const cancelled = new Promise<never>((_, reject) => { abort = () => reject(budget.reason) })
  const cleanup = addAbortListener(budget, abort)
  try {
    const page = await Promise.race([cancelled, host.events({
      // rc.5 history.ts:139–164: stop at the turn boundary when possible; keep a hard message budget.
      address: { kind:'session', sessionId }, throughSeq:hostSeq, maxMessages:100,
      turnWindow: { minMessages:1, minTurns:1 },
    }, budget)])
    budget.throwIfAborted()
    return detectTurn(page.records, hostSeq)
  } finally { cleanup[Symbol.dispose]() }
}

async function background(ctx: Context, ws: WerdenWorkspaceService, topicId: string, signal: AbortSignal, seed?: Seed) {
  const capture = ws.continuityCapture
  const input = capture.backgroundInput(topicId, seed)
  if (!input) return
  const result = await extractContinuity(ctx, { kind:'background', text:input.text }, signal)
  signal.throwIfAborted()
  if (seed && supervisor(ws, seed.sessionId) !== topicId) return
  capture.saveBackground({topicId, fingerprint:input.fingerprint, summary:result.summary, reason:result.reason, seed})
}

async function turn(ctx: Context, ws: WerdenWorkspaceService, pointer: Pointer, signal: AbortSignal) {
  const { topicId, sessionId, hostSeq } = pointer
  const capture = ws.continuityCapture
  if (capture.seen(topicId, sessionId, hostSeq)) return
  let reason = 'CONTINUITY_HISTORY_UNAVAILABLE'
  try {
    const signals = await history(ctx, pointer, signal)
    signal.throwIfAborted()
    if (supervisor(ws, sessionId) !== topicId) return
    if (!signals) { capture.fail({ ...pointer, reason }); return }
    reason = 'CONTINUITY_EXTRACTION_FAILED'
    if (signals.background) {
      await background(ctx, ws, topicId, signal, { ...pointer, summary: signals.background })
      signal.throwIfAborted()
      if (supervisor(ws, sessionId) !== topicId) return
    }
    if (!signals.candidate) return
    const result = await extractContinuity(ctx, {kind:'candidate', text:signals.candidate}, signal)
    signal.throwIfAborted()
    if (supervisor(ws, sessionId) === topicId) {
      capture.record({ ...pointer, summary:result.summary, reason:result.reason })
    }
  } catch {
    signal.throwIfAborted()
    if (supervisor(ws, sessionId) === topicId) capture.fail({ ...pointer, reason })
  }
}

async function consume(ctx: Context, ws: WerdenWorkspaceService, event: WorkspaceEvent, signal: AbortSignal) {
  const {type, payload:p, seq:sourceSeq} = event
  if (hidden(p)) return
  if (type === 'session-message' && p.eventType === 'turn/end') {
    const { sessionId, hostSeq } = p
    if (typeof sessionId !== 'string' || typeof hostSeq !== 'number' || !Number.isSafeInteger(hostSeq) || hostSeq < 0) return
    const topicId = supervisor(ws, sessionId)
    if (topicId) await turn(ctx, ws, { topicId, sessionId, hostSeq, sourceSeq }, signal)
  } else if (type === 'topic-upserted' && typeof p.id === 'string') {
    await background(ctx, ws, p.id, signal)
  } else if (type === 'continuity-review' && p.kind === 'decision' && p.status === 'confirmed' && typeof p.topicId === 'string') {
    await background(ctx, ws, p.topicId, signal)
  }
}

/** A single reader across all topics. Only durable rows drive work, including after a restart. */
export function installContinuityCapture(ctx: Context, ws: WerdenWorkspaceService) {
  const capture = ws.continuityCapture
  if (!capture) return
  const controller = new AbortController()
  const { signal } = controller
  let queued: ReturnType<typeof setImmediate> | undefined
  let running: Promise<void> | undefined
  let dirty = false
  async function drain() {
    const start = capture.cursor()
    const latest = ws.latestEventSeq()
    if (start === latest) return
    const events = ws.eventsSince(start, 250)
    if (!events.length || events.some((e, i) => e.seq !== start+i+1 || e.seq > latest)) {
      console.warn('[werden] continuity capture paused: SEQ_GAP')
      return
    }
    let cursor = start
    for (const event of events) {
      if (event.type === 'topic-upserted' || event.type === 'continuity-review' ||
          (event.type === 'session-message' && event.payload.eventType === 'turn/end')) {
        await consume(ctx, ws, event, signal)
        signal.throwIfAborted()
        capture.advance(event.seq)
      }
      cursor = event.seq
    }
    if (capture.cursor() < cursor) capture.advance(cursor)
    if (cursor < latest) dirty = true
  }
  function wake() {
    if (signal.aborted || queued) return
    if (running) { dirty = true; return }
    queued = setImmediate(() => {
      queued = undefined
      if (signal.aborted) return
      dirty = false
      running = drain().catch(() => {
        if (!signal.aborted) console.warn('[werden] continuity capture failed; retrying from checkpoint on next notification')
      }).finally(() => {
        running = undefined
        if (dirty) wake()
      })
    })
  }
  ctx.on('werden-science/event', wake)
  ctx.effect(() => async () => {
    controller.abort()
    if (queued) clearImmediate(queued)
    await running
  })
  wake()
}
