import { existsSync, mkdirSync } from 'node:fs'
import { rename, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { buildObjectSegments, buildSegments } from './segments.ts'
import type { WerdenWorkspaceService } from '@werden-science/dsh-workspace'
import { createDigupCommands } from './commands.ts'
import { localFailure, type createModelDownloads, type LocalImportResult } from './download.ts'
import { VectorIndex, rankHybrid, type VectorOwner, type VectorRow } from './vectors.ts'

export interface Candidate { id:string; coverage:number }
const keyword = (reason:string) => ({tier:'R0' as const, mode:'keyword' as const, degraded:true, reason})
function reason(error:unknown) { return error instanceof Error ? error.message : 'DigUp 操作失败' }

export function createRetriever(commands:ReturnType<typeof createDigupCommands>, workspace:()=>WerdenWorkspaceService|undefined, retryEmbedding:(includePreviouslyReady?: boolean)=>void, models?:ReturnType<typeof createModelDownloads>) {
  let database:VectorIndex|undefined
  const insightCache = new Map<string, { revision: number; fingerprint: string; vector: number[] }>()
  const lifetime = new AbortController()
  let downloading:AbortController|undefined
  const scope = (signal?:AbortSignal) => signal ? AbortSignal.any([lifetime.signal,signal]) : lifetime.signal
  function index(ws:WerdenWorkspaceService) {
    const dir = ws.pathFor('digupIndex')
    mkdirSync(dir,{recursive:true})
    return database ??= new VectorIndex(join(dir,'search-vectors.db'))
  }
  async function liveRows<T extends { owner?: VectorOwner | undefined }>(ws: WerdenWorkspaceService, rows: T[], signal: AbortSignal): Promise<T[]> {
    const owners = new Map<string, Promise<string | null>>()
    const live = await Promise.all(rows.map(async row => {
      signal.throwIfAborted()
      const owner = row.owner
      if (!owner) return false // Legacy cache rows must be rebuilt before use.
      const key = `${owner.kind}:${owner.id}`
      let version = owners.get(key)
      if (!version) {
        version = owner.kind === 'source'
          ? Promise.resolve(ws.materialIngest.getSource(owner.id)?.activeParseId ?? null)
          : ws.objects?.inspect(owner.id).then(object => object.status === 'active' ? String(object.currentVersion) : null,
            error => { signal.throwIfAborted(); if (error instanceof Error && 'code' in error && ['OBJECT_NOT_FOUND', 'ENOENT'].includes(String(error.code))) return null; throw error }) ?? Promise.resolve(null)
        owners.set(key, version)
      }
      return await version === owner.version
    }))
    signal.throwIfAborted()
    return rows.filter((_, i) => live[i])
  }
  async function status(signal?:AbortSignal) {
    const active=scope(signal)
    const [probe,packages]=await Promise.all([commands.status(active),models?.status(active)])
    const ws = workspace()
    const rows = ws && probe.fingerprint && existsSync(join(ws.pathFor('digupIndex'), 'search-vectors.db'))
      ? await liveRows(ws, index(ws).identities(probe.fingerprint), active) : []
    const indexedFigures = new Set(rows.filter(row => row.modality === 'image' && probe.tier === 'R2').map(row => row.materialId)).size
    const indexedTexts = new Set(rows.filter(row => row.modality === 'text').map(row => row.materialId)).size
    return {...probe, indexedFigures, indexedTexts, ...(packages ? {packages} : {})}
  }
  return {
    status,
    async verify(signal?:AbortSignal) {
      const active=scope(signal)
      const packages=await models?.verify(active)
      const verified=Boolean(packages?.length && packages.every(p=>p.state==='ready'))
      return {...await commands.status(active),...(packages ? {packages} : {}),verified}
    },
    async importLocalModels(directory:string, signal?:AbortSignal):Promise<LocalImportResult> {
      const active=scope(signal)
      active.throwIfAborted()
      return models ? models.importLocalModels(directory,active) : localFailure('DIGUP_LOCAL_FAILED')
    },
    async download(options:{source:'official'|'mirror';package?:'text'|'media'}, signal?:AbortSignal) {
      if (downloading) return {degraded:true,reason:'已有模型下载进行中'}
      downloading = new AbortController()
      try {
        const active=AbortSignal.any([scope(signal),downloading.signal])
        const result = models ? await models.download(options,active) : await commands.download(options,active, progress=>{
          workspace()?.appendEvent('digup-model-progress',{...progress})
        })
        if (!result.degraded) retryEmbedding(options.package !== 'text')
        return result
      } finally { downloading=undefined }
    },
    async pause(signal?:AbortSignal) { signal?.throwIfAborted(); if (models) return models.pause(signal); const active=Boolean(downloading); downloading?.abort(); return {degraded:!active,reason:active?null:'没有正在进行的模型下载'} },
    async speed(signal?:AbortSignal) {
      const active=scope(signal), result=await commands.speed(active), ws=workspace()
      if (result.seconds && ws) {
        const dir=ws.pathFor('digupIndex')
        mkdirSync(dir,{recursive:true})
        const temporary=join(dir,`costs-${randomUUID()}.json`)
        await writeFile(temporary,JSON.stringify({seconds:result.seconds,measuredAt:Date.now()}),{flag:'wx'})
        await rename(temporary,join(dir,'costs.json'))
      }
      return result
    },
    async search(query:string,candidates:readonly Candidate[], inputSignal?:AbortSignal,maxTier:'R1'|'R2'='R2') {
      const signal=scope(inputSignal)
      signal.throwIfAborted()
      const coverage = new Map(candidates.map(c=>[c.id,c.coverage]))
      const fallback = (why:string) => ({...keyword(why),hits:candidates.filter(c=>c.coverage>0).map(c=>({id:c.id,score:c.coverage,anchorId:null})).sort((a,b)=>b.score-a.score)})
      try {
        const ws=workspace()
        if (!ws) return fallback('工作区未就绪')
        // Prefer the full worker's embedding space, which produced the R2 index.
        const full = await commands.embed('text',[query],signal,'query','R2')
        const result = full.degraded ? await commands.embed('text',[query],signal,'query','R1') : full
        const reduced = maxTier === 'R2' && full.degraded
        if (!result.fingerprint || !result.vectors[0]) return fallback(result.reason ?? '查询向量不可用')
        const rows=(await liveRows(ws, index(ws).candidates(coverage.keys(),result.fingerprint), signal)).filter(row=>(maxTier==='R2' && !full.degraded) || row.modality==='text')
        if (!rows.length) return fallback('候选集中没有与查询模型指纹匹配的向量')
        const image=rows.some(r=>r.modality==='image')
        const wordWeight=/\b[A-Z]+[-_]?\d+\b/.test(query)?0.7:0.35
        return {tier:image?'R2' as const:'R1' as const,mode:image?'image' as const:'semantic' as const,
          degraded:reduced,reason:reduced ? `图文模型不可用，已改用文本语义检索：${full.reason || '未返回查询向量'}` : null,
          hits:rankHybrid(result.vectors[0],rows,coverage,wordWeight,true).map(r=>({id:r.materialId,score:r.score,anchorId:r.anchorId}))}
      } catch(error) { signal.throwIfAborted(); return fallback(reason(error)) }
    },
    /** Bounded lazy local index; the caller must scope IDs exactly like its knowledge listing. */
    async searchInsights(query: string, allowedIds: readonly string[], inputSignal?: AbortSignal) {
      const signal = scope(inputSignal)
      signal.throwIfAborted()
      const unavailable = (why: string) => ({...keyword(why), hits: []})
      try {
        const ws = workspace()
        if (!ws) return unavailable('工作区未就绪')
        const candidates = [...new Set(allowedIds)].slice(0, 100).flatMap(id => {
          const insight = ws.knowledge.getInsight(id)
          return insight && insight.status !== 'archived' ? [insight] : []
        })
        const ready = {tier: 'R1' as const, mode: 'semantic' as const, degraded: false, reason: null}
        if (!candidates.length) return {...ready, hits: []}
        const needle = await commands.embed('text', [query], signal, 'query', 'R1')
        const fingerprint = needle.fingerprint
        if (!fingerprint || !needle.vectors[0]) return unavailable(needle.reason ?? '洞察查询向量不可用')
        const missing = candidates.filter(({insightId, revision}) => {
          const cached = insightCache.get(insightId)
          return !cached || cached.fingerprint !== fingerprint || cached.revision !== revision
        })
        for (let start = 0; start < missing.length; start += 16) {
          const batch = missing.slice(start, start + 16)
          const result = await commands.embed('text', batch.map(({doc}) =>
            [doc.statement, doc.scope, ...doc.searchHooks.keywords, ...doc.searchHooks.subClaims].join('\n').slice(0, 5000)), signal, 'document', 'R1')
          if (result.fingerprint !== fingerprint || result.vectors.length !== batch.length) return unavailable(result.reason ?? '洞察模型已改变，请重试')
          batch.forEach(({insightId, revision}, i) => {
            insightCache.delete(insightId)
            insightCache.set(insightId, {revision, fingerprint, vector: result.vectors[i]!})
            if (insightCache.size > 256) insightCache.delete(insightCache.keys().next().value!)
          })
        }
        signal.throwIfAborted()
        const allowed = new Map(candidates.map(i => [i.insightId, i]))
        const rows: VectorRow[] = candidates.flatMap(({insightId, revision}) => {
          const cached = insightCache.get(insightId)
          return cached?.revision === revision && cached.fingerprint === fingerprint
            ? [{materialId: insightId, anchorId: insightId, modality: 'text', fingerprint, vector: cached.vector}] : []
        })
        const hits = rankHybrid(needle.vectors[0], rows, new Map(), 0, true).flatMap(hit => {
          const insight = ws.knowledge.getInsight(hit.materialId)
          if (!insight || insight.status === 'archived' || insight.revision !== allowed.get(insight.insightId)?.revision) return []
          const support = ws.knowledge.listEvidence(insight.insightId).find(entry => {
            if (entry.stance !== 'support' || entry.sourceKind !== 'paper' || !entry.paperId || !entry.anchorId || !entry.excerpt.trim()) return false
            const anchor = ws.evidence.anchor(entry.anchorId)
            return anchor?.paperId === entry.paperId && anchor.parseId === ws.materialIngest.getSource(entry.paperId)?.activeParseId && anchor.text.includes(entry.excerpt)
          })
          return [{kind: 'insight' as const, insightId: insight.insightId, status: insight.status, score: hit.score, anchorId: support?.anchorId ?? null}]
        })
        return {...ready, hits}
      } catch (error) { signal.throwIfAborted(); return unavailable(reason(error)) }
    },
    async indexSource(sourceId:string,inputSignal?:AbortSignal) {
      const signal=scope(inputSignal)
      signal.throwIfAborted()
      try {
        const ws=workspace(), source=ws?.materialIngest.getSource(sourceId)
        if (!ws || !source || (source.sourceKind==='paper' && !source.activeParseId)) return keyword('缺少来源或不可变解析版本')
        const available=await commands.status(signal)
        if (!available.fingerprint) return available
        const rows:VectorRow[]=[]
        const segments=buildSegments(ws,source,available.tier)
        for (const modality of ['text','image'] as const) {
          const group=segments.filter(s=>s.modality===modality)
          for (let i=0;i<group.length;i+=16) {
            const batch=group.slice(i,i+16)
            const result=await commands.embed(modality,batch.map(s=>s.input),signal,'document',available.tier === 'R2' ? 'R2' : 'R1')
            if (result.degraded || result.fingerprint!==available.fingerprint || result.vectors.length!==batch.length) return keyword(result.reason ?? '向量批次或模型指纹不一致')
            rows.push(...batch.map((s,n)=>({materialId:s.materialId,anchorId:s.anchorId,modality,vector:result.vectors[n]!,fingerprint:available.fingerprint!})))
          }
        }
        signal.throwIfAborted()
        if (!rows.length) return keyword('解析版本没有可索引的锚点')
        const current=ws.materialIngest.getSource(sourceId)
        if (current?.activeParseId!==source.activeParseId || current?.blobSha256!==source.blobSha256) return keyword('源内容或解析版本已变更，请重新索引')
        if (!source.activeParseId) return keyword('缺少不可变解析版本')
        const indexed = index(ws).replaceOwner({kind: 'source', id: sourceId, version: source.activeParseId}, rows)
        return {...available,indexed}
      } catch(error) { signal.throwIfAborted(); return keyword(reason(error)) }
    },
    async indexObject(objectId:string,inputSignal?:AbortSignal) {
      const signal=scope(inputSignal)
      signal.throwIfAborted()
      try {
        const ws=workspace()
        if (!ws) return keyword('工作区未就绪')
        const available=await commands.status(signal)
        if (!available.fingerprint) return available
        const segments=await buildObjectSegments(ws,objectId,available.tier)
        if (!segments.length) return keyword('科研对象尚未冻结或无可索引内容')
        const rows:VectorRow[]=[]
        for (const modality of ['text','image'] as const) {
          const group=segments.filter(s=>s.modality===modality)
          for (let i=0;i<group.length;i+=16) {
            const batch=group.slice(i,i+16)
            const result=await commands.embed(modality,batch.map(s=>s.input),signal,'document',available.tier === 'R2' ? 'R2' : 'R1')
            if (result.degraded || result.fingerprint!==available.fingerprint || result.vectors.length!==batch.length) {
              return keyword(result.reason ?? '对象向量批次或模型指纹不一致')
            }
            rows.push(...batch.map((s,n)=>({materialId:s.materialId,anchorId:s.anchorId,modality,vector:result.vectors[n]!,fingerprint:available.fingerprint!})))
          }
        }
        signal.throwIfAborted()
        const current = await ws.objects?.inspect(objectId)
        signal.throwIfAborted()
        const version = current?.currentVersion
        if (current?.status !== 'active' || !version || segments.some(segment => segment.anchorId !== `werden:${current.kind}/${objectId}@v${version}`)) {
          return keyword('科研对象版本已变更，请重新索引')
        }
        const indexed = index(ws).replaceOwner({kind: 'object', id: objectId, version: String(version)}, rows)
        return {...available,indexed}
      } catch(error) { signal.throwIfAborted(); return keyword(reason(error)) }
    },
    dispose() { lifetime.abort(); insightCache.clear(); database?.close(); database=undefined },
  }
}
