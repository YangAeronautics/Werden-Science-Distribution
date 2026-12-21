import type { Context } from '@deepseek-ai/cordis'
import type { JobHooks, JobOutcome, JobSpec } from '@deepseek-ai/dsh-jobs'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { ParseRequest, WerdenWorkspaceService } from '@werden-science/dsh-workspace'

declare module '@deepseek-ai/dsh-jobs' {
  interface JobKindMap {
    'werden-paper-parse': 'werden-paper-parse'
  }
}

export type ParseNotice = 'attached' | 'unavailable'

/** One optional, live-only delivery wrapper per durable request. Never owns parsing. */
export class ParseJobNotice {
  private readonly pending = new Map<string, { request: ParseRequest; finish: (outcome: JobOutcome) => void }>()
  private disposed = false

  constructor(private readonly ctx: Context, ws: WerdenWorkspaceService) {
    ctx.on('werden-science/event', event => {
      if (event.type !== 'parse-request-settled') return
      const { jobId, sessionId, topicId } = event.payload
      if (typeof jobId !== 'string') return
      const entry = this.pending.get(jobId)
      if (!entry || entry.request.sessionId !== sessionId || entry.request.topicId !== topicId) return
      const row = ws.parseRequests.get(jobId, entry.request)
      if (!row || (row.status !== 'completed' && row.status !== 'degraded' && row.status !== 'failed')) return
      entry.finish({ status: row.status === 'failed' ? 'failed' : 'completed', detail: row.status,
        result: JSON.stringify({ jobId, paperId: row.sourceId, status: row.status, parseId: row.parseId,
          degraded: row.degraded, reason: row.reason }) })
    })
  }

  attach(request: ParseRequest, exec: ToolRunContext, created: boolean): ParseNotice {
    const owner = exec.agent?.id
    if (this.disposed || !owner || request.sessionId !== owner) return 'unavailable'
    if (this.pending.has(request.jobId)) return 'attached'
    // Do not recreate a cancelled wrapper or replay requests left by a previous host.
    if (!created) return 'unavailable'
    const jobs = this.ctx.get('jobs')
    if (!jobs) return 'unavailable'
    const spec: JobSpec = {
      kind: 'werden-paper-parse', label: `Paper parse ${request.jobId}`, owner,
      toolCall: { callId: exec.callId, rootCallId: exec.rootCallId },
      run: (): JobHooks => {
        const { promise, resolve } = Promise.withResolvers<JobOutcome>()
        const finish = (outcome: JobOutcome) => {
          this.pending.delete(request.jobId)
          resolve(outcome)
        }
        this.pending.set(request.jobId, { request, finish })
        return { cancel: () => finish({ status: 'killed', detail: 'Notice cancelled; durable parse continues.' }), done: promise }
      },
    }
    try {
      jobs.start(spec)
      return 'attached'
    } catch (error) {
      this.ctx.logger.debug('Native paper parse notice unavailable: %s', error instanceof Error ? error.name : 'unknown')
      return 'unavailable'
    }
  }

  dispose(): void {
    this.disposed = true
    for (const entry of this.pending.values()) entry.finish({ status: 'killed', detail: 'Notice disposed; durable parse continues.' })
  }
}
