import type {} from '@deepseek-ai/cordis'
import type { DomainInsightStatus } from './knowledge.ts'

export interface RetrievalOperation { degraded:boolean; reason:string|null }
export interface RetrievalPackage {
  id:'text'|'media'; name:string; state:'missing'|'partial'|'downloading'|'verifying'|'ready'|'failed'; bytes:number; total:number; reason:string|null
}
export interface RetrievalStatus extends RetrievalOperation { tier:'R0'|'R1'|'R2'; mode:'keyword'|'semantic'|'image'; packages?:RetrievalPackage[] }
export interface RetrievalCandidate { id:string; coverage:number }
export interface RetrievalHit { id:string; score:number; anchorId:string|null }
export interface InsightRetrievalHit {
  kind: 'insight'; insightId: string; status: Exclude<DomainInsightStatus, 'archived'>; score: number; anchorId: string | null
}
export interface InsightRetrievalResult extends RetrievalOperation {
  tier: 'R0' | 'R1'; mode: 'keyword' | 'semantic'; hits: InsightRetrievalHit[]
}
export interface MaterialRetriever {
  /** Owner-initiated local install of pinned files; not a network download or CLI readiness check. */
  importLocalModels?(directory:string, signal?:AbortSignal):Promise<RetrievalOperation & {verified:boolean; packages?:readonly RetrievalPackage[]}>
  searchInsights?(query: string, allowedInsightIds: readonly string[], signal?: AbortSignal): Promise<InsightRetrievalResult>
  status(signal?:AbortSignal):Promise<RetrievalStatus>
  verify(signal?:AbortSignal):Promise<RetrievalStatus & {verified:boolean}>
  speed(signal?:AbortSignal):Promise<RetrievalOperation>
  download(options:{source:'official'|'mirror';package?:'text'|'media'},signal?:AbortSignal):Promise<RetrievalOperation>
  pause(signal?:AbortSignal):Promise<RetrievalOperation>
  indexSource(sourceId:string,signal?:AbortSignal):Promise<RetrievalOperation>
  indexObject?(objectId:string,signal?:AbortSignal):Promise<RetrievalOperation>
  search(query:string,candidates:readonly RetrievalCandidate[],signal?:AbortSignal,maxTier?:'R1'|'R2'):Promise<RetrievalStatus & {hits:RetrievalHit[]}>
}
declare module '@deepseek-ai/cordis' { interface Context { werdenRetriever?: MaterialRetriever | undefined } }
