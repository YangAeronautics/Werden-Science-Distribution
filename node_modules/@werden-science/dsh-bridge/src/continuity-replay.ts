import type { Context } from '@deepseek-ai/cordis'
import type { ContinuityBrief } from '@werden-science/dsh-contracts'
import type { ContinuityProjectionStore, WerdenWorkspaceService, WorkspaceEvent } from '@werden-science/dsh-workspace'
import { mapContinuityEvent } from './continuity-events.ts'

export interface ContinuityEventSource {
  eventsSince(seq: number, limit?: number): readonly WorkspaceEvent[]
  latestEventSeq(): number
}

export interface ContinuityReplayResult {
  readonly brief?: ContinuityBrief
  readonly cursor: number
  readonly sourceLatestSeq: number
  readonly hasMore: boolean
  readonly degraded: boolean
  readonly reason?: string
}

/** An ignored global row must still occupy its own sequence number. */
function normalize(event: WorkspaceEvent, topicId: string, ws?: WerdenWorkspaceService): WorkspaceEvent {
  const result = mapContinuityEvent(event, topicId, ws)
  const seq = event.seq
  if (result.kind === 'project') return { seq, type: result.event.type, payload: result.event.payload }
  if (result.kind === 'ignored') return { seq, type: 'continuity-ignore', payload: { topicId } }
  return { seq, type: 'continuity-degraded', payload: { topicId, reason: result.reason } }
}

/** Read one bounded page. Never trust an external cursor over a committed checkpoint. */
export function replayContinuity(
  source: ContinuityEventSource,
  projection: ContinuityProjectionStore,
  topicId: string,
  cursor?: number,
  limit = 250,
  now?: number,
  ws?: WerdenWorkspaceService,
): ContinuityReplayResult {
  const sourceLatestSeq = source.latestEventSeq()
  const read = projection.read(topicId)
  const start = read.checkpoint?.lastSeq ?? 0
  const stopped = (reason: string): ContinuityReplayResult => ({
    cursor: start, sourceLatestSeq, hasMore: false, degraded: true, reason,
  })
  if (read.degraded && !read.checkpoint) return stopped(read.reason ?? 'SEQ_GAP')
  if (start > sourceLatestSeq || (cursor !== undefined && cursor > start)) return stopped('SEQ_GAP')
  if (start === sourceLatestSeq) return { ...read, cursor: start, sourceLatestSeq, hasMore: false }
  const page = source.eventsSince(start, limit)
  if (!page.length || page.some((row, i) => row.seq !== start + i + 1 || row.seq > sourceLatestSeq)) return stopped('SEQ_GAP')
  const brief = projection.apply({ topicId }, page.map(row => normalize(row, topicId, ws)), now)
  if (brief.degraded?.includes('SEQ_GAP') || brief.asOfSeq !== start + page.length) return stopped('SEQ_GAP')
  const reason = brief.degraded?.[0]
  return {
    brief, cursor: brief.asOfSeq, sourceLatestSeq, hasMore: sourceLatestSeq > brief.asOfSeq,
    degraded: !!reason, ...(reason ? { reason } : {}),
  }
}

/** Notifications carry no trusted data. Coalesce bursts and yield between pages. */
export function installContinuityReplay(ctx: Context, ws: WerdenWorkspaceService) {
  if (!ws.continuity) return
  let pending: ReturnType<typeof setImmediate> | undefined
  let disposed = false
  const wake = () => {
    if (disposed || pending) return
    pending = setImmediate(() => {
      pending = undefined
      if (disposed) return
      try {
        const topics = ws.snapshot().topics
        for (const { id } of topics) {
          try {
            const result = replayContinuity(ws, ws.continuity, id, undefined, 250, undefined, ws)
            if (result.reason === 'SEQ_GAP') console.warn('[werden] continuity replay stopped: SEQ_GAP')
            if (result.hasMore) wake()
          } catch {
            // No raw SQLite messages or topic IDs in logs. Retry on the next durable wake.
            console.warn('[werden] continuity replay failed; retained last checkpoint')
          }
        }
      } catch {
        console.warn('[werden] continuity topic snapshot unavailable')
      }
    })
  }
  ctx.effect(() => () => {
    disposed = true
    if (pending) clearImmediate(pending)
  })
  ctx.on('werden-science/event', wake)
  wake()
}
