import { HarnessError } from '@deepseek-ai/dsh-error'
import {
  validateObjectDocument,
  type CitationDepth,
  type ExperimentDocument,
  type FigureDocument,
  type ManuscriptDocument,
  type TableDocument,
} from '@werden-science/dsh-contracts'
import type { WerdenWorkspaceService } from '@werden-science/dsh-workspace'

export interface EvidenceWarning {
  readonly entryId:string
  readonly refId:string
  readonly code:'stale'|'overclaim'|'depth_exceeded'|'missing'|'unsupported'
  readonly reason:string
}

export interface EvidenceReport {
  readonly checkedAt: string
  readonly source: 'draft'
  readonly sources: readonly { objectId: string; source: 'draft'; revision: number; currentVersion: number; sha256: string }[]
  readonly warnings:readonly EvidenceWarning[]
  /** Every witness actually inspected, including ones that produced no warning. */
  readonly checkedWitnesses:number
  readonly degraded:boolean
  readonly reason:string
}

export interface StoryboardTargetRef {
  readonly slotId: string
  readonly slotKind: 'figure' | 'table'
  readonly objectId: string
  readonly kind: 'figure' | 'table'
  readonly status: ManuscriptDocument['figureTableStoryboard'][number]['status']
  readonly visible: boolean
  readonly stale: boolean
  readonly missingReason?: string
}

const depthRank:Readonly<Record<CitationDepth,number>>={L0_common_knowledge:0,L3_metadata_only:1,L2_abstract:2,L1_fulltext:3}

export async function resolveStoryboardLinks(
  ws: WerdenWorkspaceService,
  doc: ManuscriptDocument,
  signal: AbortSignal,
  topicId?: string,
): Promise<readonly StoryboardTargetRef[]> {
  signal.throwIfAborted()
  const out: StoryboardTargetRef[] = []
  for (const slot of doc.figureTableStoryboard) {
    signal.throwIfAborted()
    const refs: Array<{ readonly id: string; readonly expected: 'figure' | 'table' }> = []
    if (slot.linkedFigureObjectId) refs.push({ id: slot.linkedFigureObjectId, expected: 'figure' })
    if (slot.linkedTableObjectId && slot.linkedTableObjectId !== slot.linkedFigureObjectId) {
      refs.push({ id: slot.linkedTableObjectId, expected: 'table' })
    }
    for (const ref of refs) {
      signal.throwIfAborted()
      const placementKind = topicId ? ws.objectDetailPlacement(ref.id, topicId)?.kind : undefined
      if (topicId && placementKind !== 'figure' && placementKind !== 'table') {
        out.push({
          slotId: slot.slotId,
          slotKind: slot.kind,
          objectId: ref.id,
          kind: ref.expected,
          status: slot.status,
          visible: false,
          stale: false,
          missingReason: '关联对象在当前课题不可见或已归档',
        })
        continue
      }
      try {
        const shell = await ws.objects.inspect(ref.id)
        if (shell.status !== 'active' || (shell.kind !== 'figure' && shell.kind !== 'table')) {
          out.push({
            slotId: slot.slotId,
            slotKind: slot.kind,
            objectId: ref.id,
            kind: ref.expected,
            status: slot.status,
            visible: false,
            stale: false,
            missingReason: '关联对象已归档或类型不匹配',
          })
          continue
        }
        const docKind = shell.kind
        let docStale = false
        try {
          const raw = await ws.objects.read(ref.id, `${docKind}.json`)
          if (docKind === 'table') {
            const tableDoc = validateObjectDocument('table', JSON.parse(raw))
            docStale = Boolean(tableDoc.upstreamStale) || tableDoc.rows.some(r => r.stale === true)
          } else {
            const figDoc = validateObjectDocument('figure', JSON.parse(raw))
            docStale = Boolean(figDoc.upstreamStale)
          }
        } catch (cause) {
          const code = (cause as { code?: string }).code
          if (code !== 'ENOENT' && code !== 'OBJECT_FILE_NOT_FOUND') throw cause
        }
        const upstreamStale = docStale || (await ws.objects.computeUpstreamStale(ref.id, topicId ? { topicId } : {})).length > 0
        out.push({
          slotId: slot.slotId,
          slotKind: slot.kind,
          objectId: ref.id,
          kind: docKind,
          status: slot.status,
          visible: true,
          stale: upstreamStale,
        })
      } catch (cause) {
        if (cause instanceof Error && cause.name === 'AbortError') throw cause
        const code = (cause as { code?: string }).code
        if (code !== 'ENOENT' && code !== 'OBJECT_NOT_FOUND' && code !== 'INVALID_OBJECT_ID') throw cause
        out.push({
          slotId: slot.slotId,
          slotKind: slot.kind,
          objectId: ref.id,
          kind: ref.expected,
          status: slot.status,
          visible: false,
          stale: false,
          missingReason: '关联对象不存在',
        })
      }
    }
  }
  return out
}

export async function checkEvidence(ws:WerdenWorkspaceService, doc:ManuscriptDocument, signal:AbortSignal, topicId?:string):Promise<EvidenceReport> {
  signal.throwIfAborted()
  const warnings:EvidenceWarning[]=[]
  const sources = new Map<string, EvidenceReport['sources'][number]>()
  const sourceKinds = new Map<string, 'experiment' | 'figure' | 'table'>()
  const remember = (id: string, kind: 'experiment' | 'figure' | 'table') => {
    signal.throwIfAborted()
    if (topicId && ws.objectDetailPlacement(id, topicId)?.kind !== kind) throw new HarnessError('证据来源不再可见', 'MANUSCRIPT_SCOPE_DENIED')
    const stamp = ws.objects.inputStamp(id)
    const previous = sources.get(id)
    if (previous && (previous.revision !== stamp.revision || previous.currentVersion !== stamp.version || previous.sha256 !== stamp.docHash)) {
      throw new HarnessError('上游工作稿已变化，无法混用不同版本的检查结果', 'VERSION_CONFLICT')
    }
    if (stamp.docHash) {
      sources.set(id, { objectId: id, source: 'draft', revision: stamp.revision, currentVersion: stamp.version, sha256: stamp.docHash })
      sourceKinds.set(id, kind)
    }
  }
  const visible = topicId ? new Set(ws.topicObjectSnapshot(topicId).objects.filter(row=>row.state==='active').map(row=>row.objectId)) : undefined
  const experiments=new Map<string,ExperimentDocument|undefined>()
  const missing=(entryId:string,refId:string,reason:string)=>warnings.push({entryId,refId,code:'missing',reason})
  const readExperiment=async(objectId:string)=>{
    if(visible && !visible.has(objectId)) return undefined
    if(experiments.has(objectId)) return experiments.get(objectId)
    signal.throwIfAborted()
    let parsed:ExperimentDocument|undefined
    try {
      remember(objectId, 'experiment')
      const raw=await ws.objects.read(objectId,'experiment.json')
      remember(objectId, 'experiment')
      parsed=validateObjectDocument('experiment', JSON.parse(raw))
    } catch (cause) {
      const code=(cause as {code?:string}).code
      if(code!=='ENOENT' && code!=='OBJECT_NOT_FOUND' && code!=='INVALID_OBJECT_ID') throw cause
      parsed=undefined
    }
    experiments.set(objectId,parsed)
    return parsed
  }
  let checkedWitnesses=0
  for(const entry of doc.evidenceMap){
    signal.throwIfAborted()
    for(const witness of entry.witnesses){
      signal.throwIfAborted()
      checkedWitnesses++
      if(witness.kind==='experiment_claim'){
        const [objectId,claimId]=witness.refId.split('#claim/')
        if(!objectId||!claimId){missing(entry.entryId,witness.refId,'见证引用须为 <objectId>#claim/<claimId>');continue}
        const experiment=await readExperiment(objectId)
        if(!experiment){missing(entry.entryId,witness.refId,'上游实验对象不存在或缺少 experiment.json');continue}
        const claim=experiment.evidenceChain.claims.find(item=>item.claimId===claimId)
        if(!claim){missing(entry.entryId,witness.refId,`上游实验没有主张 ${claimId}`);continue}
        if(claim.chainStatus==='stale_after_rerun'){warnings.push({entryId:entry.entryId,refId:witness.refId,code:'stale',reason:'上游 L1 已重跑而 L2 未重算'});continue}
        if(claim.chainStatus!=='verified'){warnings.push({entryId:entry.entryId,refId:witness.refId,code:'overclaim',reason:`主张证据链状态为 ${claim.chainStatus}`});continue}
        const claimed=witness.experimentMaxLevel
        const computed=claim.l3Statement.computedMaxLevel
        if(claimed!==undefined && claimed>computed) warnings.push({entryId:entry.entryId,refId:witness.refId,code:'overclaim',reason:`手稿声称强度 L${claimed} 高于上游可证实的 L${computed}`})
        continue
      }
      if(witness.kind==='figure' || (witness.kind as string)==='table'){
        if(visible && !visible.has(witness.refId)){missing(entry.entryId,witness.refId,'当前课题中没有该图表或表格');continue}
        let detectedKind: 'figure' | 'table' = (witness.kind as string) === 'table' ? 'table' : 'figure'
        if (topicId) {
          const placementKind = ws.objectDetailPlacement(witness.refId, topicId)?.kind
          if (placementKind === 'table' || placementKind === 'figure') detectedKind = placementKind
        } else {
          try {
            const inspected = await ws.objects.inspect(witness.refId)
            if (inspected.kind === 'table' || inspected.kind === 'figure') detectedKind = inspected.kind
          } catch (cause) {
            const code = (cause as { code?: string }).code
            if (code !== 'ENOENT' && code !== 'OBJECT_NOT_FOUND' && code !== 'INVALID_OBJECT_ID') throw cause
            missing(entry.entryId, witness.refId, '被引用的图表或表格对象不存在')
            continue
          }
        }
        if (detectedKind === 'table') {
          let table: TableDocument | undefined
          try {
            remember(witness.refId, 'table')
            const raw = await ws.objects.read(witness.refId, 'table.json')
            remember(witness.refId, 'table')
            table = validateObjectDocument('table', JSON.parse(raw))
          } catch (cause) {
            const code = (cause as { code?: string }).code
            if (code !== 'ENOENT' && code !== 'OBJECT_NOT_FOUND' && code !== 'INVALID_OBJECT_ID') throw cause
            missing(entry.entryId, witness.refId, '被引用的表格对象不存在或缺少 table.json')
          }
          if (!table) continue
          if (table.upstreamStale || table.rows.some(r => r.stale === true) || (await ws.objects.computeUpstreamStale(witness.refId, topicId ? { topicId } : {})).length) {
            warnings.push({ entryId: entry.entryId, refId: witness.refId, code: 'stale', reason: '表格上游数据已变更但表格尚未更新' })
          }
          continue
        }
        let figure:FigureDocument|undefined
        try {
          remember(witness.refId, 'figure')
          const raw=await ws.objects.read(witness.refId,'figure.json')
          remember(witness.refId, 'figure')
          figure=validateObjectDocument('figure', JSON.parse(raw))
        } catch (cause) {
          const code=(cause as {code?:string}).code
          if(code!=='ENOENT' && code!=='OBJECT_NOT_FOUND' && code!=='INVALID_OBJECT_ID') throw cause
          missing(entry.entryId,witness.refId,'被引用的图表对象不存在或缺少 figure.json')
        }
        if(!figure) continue
        if(figure.upstreamStale || (await ws.objects.computeUpstreamStale(witness.refId,topicId ? {topicId} : {})).length) warnings.push({entryId:entry.entryId,refId:witness.refId,code:'stale',reason:'图表上游数据已变更但图表尚未重绘'})
        if(figure.dataBindingMode==='placeholder_skeleton') warnings.push({entryId:entry.entryId,refId:witness.refId,code:'overclaim',reason:'图表仍为 placeholder_skeleton 占位骨架，未绑定实测数据'})
        continue
      }
      // library_paper and common_knowledge both resolve reading depth through the shared library.
      const paper=ws.paperCatalog.get(witness.refId)
      if(witness.kind==='library_paper' && !paper){missing(entry.entryId,witness.refId,'公共素材库没有该论文');continue}
      const anchor = witness.sourceAnchorId ? ws.evidence.anchor(witness.sourceAnchorId) : undefined
      if (witness.sourceAnchorId && (!anchor?.text.trim() || !anchor.parseId || anchor.paperId !== paper?.paperId)) {
        missing(entry.entryId,witness.refId,'引用的素材锚点不存在或不属于该论文')
        continue
      }
      const claimed=witness.citationDepth ?? (witness.kind==='common_knowledge'?'L0_common_knowledge':undefined)
      if(!claimed) continue
      const observed:CitationDepth=!paper?'L0_common_knowledge'
        :anchor && !/^(?:abstract|abstract_only|摘要)$/iu.test(anchor.kind)?'L1_fulltext'
        :ws.evidence.hasParseForPaper(paper.paperId)?'L2_abstract'
        :'L3_metadata_only'
      if(depthRank[claimed]>depthRank[observed]) warnings.push({entryId:entry.entryId,refId:witness.refId,code:'depth_exceeded',reason:`声称阅读深度 ${claimed} 超过实际可证实的 ${observed}`})
    }
  }
  for (const [id, kind] of sourceKinds) remember(id, kind)
  signal.throwIfAborted()
  return { checkedAt: new Date().toISOString(), source: 'draft', sources: [...sources.values()], warnings, checkedWitnesses, degraded: false, reason: '' }
}
