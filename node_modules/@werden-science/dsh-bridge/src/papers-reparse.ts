import type { Context } from '@deepseek-ai/cordis'
import type { WerdenWorkspaceService } from '@werden-science/dsh-workspace'
import { hasStoredPdf } from './material-paths.ts'

/** A route-level failure with the HTTP status the bridge should answer with. */
export class PaperReparseError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message)
  }
}

type ReparseSupervisor = {
  reparse?(sourceId: string): { queued: boolean; stage: string; previousParseId: string | null; sourceId: string }
}

/**
 * Explicit re-parse of one paper: the migration path for sources that were parsed by a channel we
 * no longer offer. It refuses while the queue is paused or that source is mid-flight, and needs a
 * stored PDF. Old parse versions stay published until the new one lands.
 */
export function reparsePaper(
  ctx: Pick<Context, 'get'>,
  ws: WerdenWorkspaceService,
  rawId: string,
): { queued: boolean; stage: string; previousParseId: string | null; sourceId: string } {
  const supervisor = ctx.get('werdenIngest') as ReparseSupervisor | undefined
  if (typeof supervisor?.reparse !== 'function') throw new PaperReparseError(503, 'INGEST_UNAVAILABLE', '入库服务未启用')
  const sourceId = decodeURIComponent(rawId)
  if (!hasStoredPdf(ws, sourceId)) throw new PaperReparseError(409, 'PAPER_PDF_MISSING', '这篇文献还没有可解析的本地 PDF')
  try {
    return supervisor.reparse(sourceId)
  } catch (cause) {
    const code = cause instanceof Error ? (cause as { code?: unknown }).code : undefined
    if (code === 'INGEST_JOB_NOT_FOUND') throw new PaperReparseError(404, 'INGEST_JOB_NOT_FOUND', '这篇文献还没有入库作业')
    if (code === 'INGEST_BUSY' || code === 'INGEST_PAUSED') {
      throw new PaperReparseError(409, String(code), cause instanceof Error ? cause.message : '当前无法重新解析')
    }
    throw cause
  }
}
