import { randomUUID } from 'node:crypto'
import {
  validateObjectDocument,
  type ExperimentDocument,
  type FigureDocument,
  type ManuscriptDocument,
  type ObjectProvenance,
} from '@werden-science/dsh-contracts'
import type { WerdenWorkspaceService } from '@werden-science/dsh-workspace'
import { fail, loadManuscript } from './common.ts'

interface CreatedEdge { readonly id: string }

function archiveCreatedEdge(ws:WerdenWorkspaceService, edge:CreatedEdge) {
  const current=ws.topicObjectSnapshot(undefined,true).objectEdges.find(row=>row.id===edge.id)
  if(current?.revision!==undefined) ws.archiveGraph('edge', edge.id, current.revision)
}

async function archiveCreatedObject(ws:WerdenWorkspaceService, objectId:string) {
  const shell=await ws.objects.inspect(objectId)
  await ws.objects.archive(objectId,shell.draftRevision)
}

/** Best-effort rollback for objects and edges created by one failed domain call. */
async function cleanupCreated(ws:WerdenWorkspaceService, createdObjects:readonly string[], edges:readonly CreatedEdge[], originalError:unknown) {
  const cleanupErrors: unknown[] = []
  for (const edge of [...edges].reverse()) {
    try { archiveCreatedEdge(ws,edge) } catch (cleanupEdge) { cleanupErrors.push(cleanupEdge) }
  }
  for (const figureId of [...createdObjects].reverse()) {
    try { await archiveCreatedObject(ws,figureId) } catch (cleanupObject) { cleanupErrors.push(cleanupObject) }
  }
  if (cleanupErrors.length && originalError && typeof originalError === 'object') {
    Object.defineProperty(originalError, 'cleanupErrors', { value: cleanupErrors, configurable: true })
  }
}

async function linkedTable(ws: WerdenWorkspaceService, topicId: string, slot: ManuscriptDocument['figureTableStoryboard'][number]) {
  const visible = (id: string) => ws.objectDetailPlacement(id, topicId)?.kind === 'table'
  if (slot.linkedTableObjectId) {
    if (!visible(slot.linkedTableObjectId)) fail('关联表格不可用', 'TABLE_NOT_FOUND')
    return slot.linkedTableObjectId
  }
  const matches = new Set<string>()
  for (const bound of slot.boundClaimIds) {
    const ref = /^(.+)#claim\/(.+)$/.exec(bound)
    if (!ref || ws.objectDetailPlacement(ref[1]!, topicId)?.kind !== 'experiment') continue
    const experiment = validateObjectDocument('experiment', JSON.parse(await ws.objects.read(ref[1]!, 'experiment.json')))
    const claim = experiment.evidenceChain.claims.find(item => item.claimId === ref[2])
    if (!claim) continue
    for (const row of experiment.resultTables) {
      if (!row.tableObjectId || !visible(row.tableObjectId)) continue
      if (!row.sourceRunIds.length || !row.sourceRunIds.every(id => claim.l1Sources.runIds.includes(id))) continue
      if (row.tableId === slot.slotId) return row.tableObjectId
      matches.add(row.tableObjectId)
    }
  }
  return matches.size === 1 ? [...matches][0] : undefined
}

export async function syncStoryboard(ws:WerdenWorkspaceService, objectId:string, topicId:string, expectedDraftRevision:number, slotIds:readonly string[], signal:AbortSignal, provenance?:ObjectProvenance){
 const {doc}=await loadManuscript(ws,objectId,expectedDraftRevision)
 const checks=doc.story.skeleton.consistencyChecks
 const failed=Object.entries(checks).filter(([,value])=>value!=='pass').map(([key])=>key)
 const slots=doc.figureTableStoryboard.filter(slot=>slotIds.includes(slot.slotId))
 if(slots.length!==new Set(slotIds).size || slots.length!==slotIds.length) fail('Storyboard slot missing or duplicated','SLOT_NOT_FOUND')
 if(slots.some(slot=>slot.status!=='planned')) fail('Only planned slots may be derived','INVALID_SLOT_STATE')
 if(failed.length) fail(`Story consistency checks failed: ${failed.join(', ')}`,'STORY_INCONSISTENT')
 const figures:string[]=[]
 const tables: string[] = []
 const createdTables: string[] = []
 const edges:CreatedEdge[]=[]
 const updated=[...doc.figureTableStoryboard]
 try {
  for(const slot of slots){
   signal.throwIfAborted()
   if (slot.kind === 'table') {
    let tableId = await linkedTable(ws, topicId, slot)
    if (!tableId) {
      const table = await ws.createObject('table', topicId, { title: `Table: ${slot.rhetoricalMessage}` })
      createdTables.push(table.id)
      tableId = table.id
      await ws.objects.writeStructuredDoc(table.id, 'table', {
        schemaVersion: 1, kind: 'summary_table', sourceMode: 'manual_entry', slotLabel: slot.slotId,
        headlineFinding: slot.rhetoricalMessage, captionDraft: { title: slot.rhetoricalMessage, footnotes: '' },
        presentation: { decimals: 2, highlightBest: false }, provenance: { sourceKind: 'manual', sourceRunIds: [] },
        columns: [], rows: [],
      }, table.draftRevision, provenance)
    }
    tables.push(tableId)
    const existing = ws.topicObjectSnapshot(topicId).objectEdges.some(edge => edge.fromObjectId === tableId && edge.toObjectId === objectId && edge.relation === 'evidences')
    if (!existing) edges.push(ws.upsertObjectEdge({ id: randomUUID(), fromObjectId: tableId, toObjectId: objectId, relation: 'evidences', createdInTopicId: topicId }))
    const { linkedFigureObjectId: _legacyFigure, ...rest } = slot
    updated[updated.indexOf(slot)] = { ...rest, linkedTableObjectId: tableId, status: 'drafting' }
    continue
   }
   const figure=await ws.createObject('figure',topicId,{title:`Figure: ${slot.rhetoricalMessage}`})
   figures.push(figure.id)
   const figureDoc=validateObjectDocument('figure',{
    schemaVersion:1,renderMode:'schematic_svg',dataBindingMode:'placeholder_skeleton',declaredSizeMm:{width:85,height:60},slotLabel:slot.slotId,
    brief:{singleClaim:slot.rhetoricalMessage,rhetoricalRole:slot.targetSection,lane:'slow_design',linkedManuscriptObjectId:objectId,linkedClaimIds:[...slot.boundClaimIds],referenceMaterialIds:[...(slot.referenceMaterialIds??[])]},dataBindings:[],
    styling:{journalPresetId:'unselected',paletteId:'default',templateIds:[],inheritedSemanticColorCharterRef:`werden:manuscript/${objectId}#storyboard`,dualEncodingVerified:false},qualityAudit:{},captionDraft:{firstSentenceFinding:slot.rhetoricalMessage,detailsAndStats:''},
   }) as FigureDocument
   await ws.objects.writeStructuredDoc(figure.id,'figure',figureDoc,figure.draftRevision,provenance)
   for(const bound of slot.boundClaimIds){
    signal.throwIfAborted()
    const match=/^(.+)#claim\/(.+)$/.exec(bound)
    if(!match) continue
    const experiment=await ws.objects.inspect(match[1]!)
    if(experiment.kind!=='experiment') continue
    const raw=JSON.parse(await ws.objects.read(match[1]!,'experiment.json')) as ExperimentDocument
    if(!raw.evidenceChain.claims.some(claim=>claim.claimId===match[2])) continue
    const edge=ws.upsertObjectEdge({id:randomUUID(),fromObjectId:match[1]!,toObjectId:figure.id,relation:'derives',createdInTopicId:topicId})
    edges.push({id:edge.id})
   }
   const evidenceEdge=ws.upsertObjectEdge({id:randomUUID(),fromObjectId:figure.id,toObjectId:objectId,relation:'evidences',createdInTopicId:topicId})
   edges.push({id:evidenceEdge.id})
   const index=updated.findIndex(row=>row.slotId===slot.slotId)
   updated[index]={...slot,linkedFigureObjectId:figure.id,status:'drafting'}
  }
  signal.throwIfAborted()
  const updatedShell=await ws.objects.writeStructuredDoc(objectId,'manuscript',{...doc,figureTableStoryboard:updated},expectedDraftRevision,provenance)
  return {draftRevision:updatedShell.draftRevision,figures,tables,checks}
 } catch (error) {
  await cleanupCreated(ws,[...figures, ...createdTables],edges,error)
  throw error
 }
}

export async function spawnRebuttal(ws:WerdenWorkspaceService, objectId:string, topicId:string, expectedDraftRevision:number, round:number, commentId:string, signal:AbortSignal, provenance?:ObjectProvenance){
 const {doc}=await loadManuscript(ws,objectId,expectedDraftRevision)
 const roundDoc=doc.rebuttalRounds[round]
 if(!roundDoc) fail('Rebuttal round missing','ROUND_NOT_FOUND')
 const concern=roundDoc.reviewers.flatMap(reviewer=>reviewer.concerns.map(item=>({reviewer,item}))).find(({item})=>item.id===commentId)
 if(!concern) fail('Reviewer concern missing','CONCERN_NOT_FOUND')
 if(!concern.item.needsNewExperiment) fail('Concern does not request a new experiment','EXPERIMENT_NOT_REQUIRED')
 if(concern.item.spawnedExperimentObjectId) fail('Experiment already spawned','ALREADY_SPAWNED')
 signal.throwIfAborted()
 const figures:string[]=[]
 const edges:CreatedEdge[]=[]
 try {
  const experiment=await ws.createObject('experiment',topicId,{title:`Rebuttal ${roundDoc.roundId} ${concern.reviewer.reviewerId}: ${concern.item.summary}`})
  figures.push(experiment.id)
  const experimentDoc=validateObjectDocument('experiment',{
   schemaVersion:1,protocol:{kind:'confirmatory',objective:`Rebuttal ${roundDoc.roundId} ${concern.reviewer.reviewerId} (${commentId}): ${concern.item.summary}. Target hypothesis: ${concern.item.strategyGuidance}`,variables:{independent:[],dependent:['reviewer concern: '+concern.item.summary],controlled:[]},baselines:[],successAndKillCriteria:{primaryMetric:'reviewer concern resolution',expectedDirection:'higher',killThreshold:'Define before protocol lock.'},lock:{locked:false,postLockAmendments:[]}},repoRefs:[],runs:[],resultTables:[],
   evidenceChain:{evalIntegrityAudit:{auditorAgentId:'werden-audit-referee',overallStatus:'pending',checks:{dataLeakage:{status:'na',note:''},metricSemantics:{status:'na',note:''},alignmentAndEdgeCases:{status:'na',note:''},formulaVsCode:{status:'na',note:''},conversionPenaltyChecks:[]}},claims:[],finalVerdict:{status:'pending',summary:''}},
  }) as ExperimentDocument
  await ws.objects.writeStructuredDoc(experiment.id,'experiment',experimentDoc,experiment.draftRevision,provenance)
  const testsEdge=ws.upsertObjectEdge({id:randomUUID(),fromObjectId:objectId,toObjectId:experiment.id,relation:'tests',createdInTopicId:topicId})
  edges.push({id:testsEdge.id})
  const evidenceEdge=ws.upsertObjectEdge({id:randomUUID(),fromObjectId:experiment.id,toObjectId:objectId,relation:'evidences',createdInTopicId:topicId})
  edges.push({id:evidenceEdge.id})
  const next:ManuscriptDocument={...doc,rebuttalRounds:doc.rebuttalRounds.map((roundItem,index)=>index!==round?roundItem:{...roundItem,reviewers:roundItem.reviewers.map(reviewer=>({...reviewer,concerns:reviewer.concerns.map(item=>item.id===commentId?{...item,spawnedExperimentObjectId:experiment.id}:item)}))})}
  const updated=await ws.objects.writeStructuredDoc(objectId,'manuscript',next,expectedDraftRevision,provenance)
  return {objectId:experiment.id,draftRevision:updated.draftRevision,reviewerId:concern.reviewer.reviewerId,roundId:roundDoc.roundId,commentId}
 } catch (error) {
  await cleanupCreated(ws,figures,edges,error)
  throw error
 }
}
