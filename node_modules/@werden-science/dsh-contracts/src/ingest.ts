import type { Context } from '@deepseek-ai/cordis'
import type { CondenseStatus } from './knowledge.ts'

export type IngestContext = Context

export type MaterialSourceKind = 'paper' | 'image' | 'document'
export interface MaterialSourceInput {
  sourceId: string
  sourceKind: MaterialSourceKind
  blobSha256: string
  fileExt: string
  byteSize: number
  title: string
}
/** Half-open byte range in the original uploaded blob (UTF-8 for Markdown). */
export interface UploadSegmentInput {
  text: string
  modality: 'text' | 'image'
  start: number
  end: number
}
export interface UploadSegment extends UploadSegmentInput {
  id: string
  anchorId: string
  sourceId: string
  sourceSha256: string
}
export interface MaterialSource extends MaterialSourceInput {
  activeParseId: string | null
  createdAt: number
  updatedAt: number
}
export type IngestActiveStage = 'parsing' | 'deriving' | 'embedding' | 'condensing'
export type IngestStage = IngestActiveStage | 'queued' | 'paused' | 'ready' | 'degraded' | 'failed'
export interface IngestJob {
  jobId: string
  sourceId: string
  sourceKind: MaterialSourceKind
  sourceSha256: string
  title: string
  stage: IngestStage
  parseDone: boolean
  deriveDone: boolean
  embedDone: boolean
  /** 领域知识抽取阶段已结束（完成、跳过或降级都算结束，不阻塞阅读与检索）。 */
  condenseDone: boolean
  condenseStatus: CondenseStatus
  /** 抽取降级时的原因，独立于整体入库错误。 */
  condenseReason: string | null
  extractor: string | null
  /** Sanitized fallback code for the active parse, independent of later ingestion stages. */
  parseReason?: string | null
  /** 显式重新解析请求；supervisor 不能把它当成普通的同 SHA 完整解析复用。 */
  forceReparse?: boolean
  /** 请求时间戳，便于审计。发布新的 parse 时清零。 */
  reparseRequestedAt?: number | null
  priority: number
  attempts: number
  errorCode: string | null
  errorMessage: string | null
  startedAt: number | null
  updatedAt: number
}
export interface IngestStatus {
  paused: boolean
  running: boolean
  total: number
  done: number
  jobs: IngestJob[]
  lastError: string | null
}
export type IngestControlAction = 'scan' | 'pause' | 'resume' | 'retry-failed' | 'retry-one' | 'prioritize' | 'requeue-condensing'
export interface IngestSupervisorProvider {
  getStatus(): IngestStatus
  control(action: IngestControlAction, sourceId?: string, signal?: AbortSignal): Promise<IngestStatus>
  retryEmbedding(): void
  reindex(): number
}

declare module '@deepseek-ai/cordis' {
  interface Context { werdenIngest: IngestSupervisorProvider }
}
