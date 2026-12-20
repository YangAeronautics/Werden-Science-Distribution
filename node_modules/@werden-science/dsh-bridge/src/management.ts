import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { INTAKE_PRESET, isBuiltinPreset, parseExperimentReportRequest } from '@werden-science/dsh-contracts'
import { CANVAS_NODE_KINDS, type ObjectStore, type WerdenWorkspaceService } from '@werden-science/dsh-workspace'
import { ResourceError } from './resources.ts'

type Data = Record<string, unknown>

const objectKinds = ['survey','idea','experiment','dataset','figure','table','manuscript','patent','deck'] as const
const relations = ['derives','evidences','tests','questions','cites','inspires'] as const
const phases = ['ideating','surveying','experimenting','writing'] as const
function invalid(message:string):never { throw new ResourceError(400,'INVALID_ARGS',message) }
function missing():never { throw new ResourceError(404,'NOT_FOUND','未找到所请求的科研记录') }
function method():never { throw new ResourceError(405,'METHOD_NOT_ALLOWED','不支持此操作') }
function keys(data:Data, allowed:string[]) { for(const k of Object.keys(data)) if(!allowed.includes(k)) invalid(`不支持字段 ${k}`) }
function text(v:unknown):string { return typeof v==='string' && v.trim() ? v : invalid('需要非空文本') }
function enumeration<T extends string>(value:unknown, values:readonly T[]):T { return values.find(v=>v===value) ?? invalid('枚举值无效') }
function revision(data:Data):number { const r=data.expectedRevision; return typeof r==='number'&&Number.isSafeInteger(r)&&r>=0 ? r : invalid('需要非负整数 expectedRevision') }
function position(v:unknown) { if(!v||typeof v!=='object'||!('x' in v)||!('y' in v)||typeof v.x!=='number'||typeof v.y!=='number'||!Number.isFinite(v.x)||!Number.isFinite(v.y))invalid('无效的节点坐标');return {x:v.x,y:v.y} }
function presetId(v:unknown) { const id=text(v); if(id===INTAKE_PRESET||isBuiltinPreset(id))throw new ResourceError(403,'BUILTIN_PRESET','内置预设不可改写'); if(!/^werden-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id))invalid('自定义预设需要 werden- 前缀');return id }
function presetSpec(v:unknown) { if(!v||typeof v!=='object'||Array.isArray(v))invalid('需要预设声明'); const spec=v as Data;keys(spec,['name','description','prompt_text']); return { name:text(spec.name),...('description' in spec?{description:text(spec.description)}:{}),...('prompt_text' in spec?{prompt_text:text(spec.prompt_text)}:{}) } }

async function objectDetail(store: ObjectStore, id: string, verb: string, q: URLSearchParams, body: () => Promise<Data>,
  signal?: AbortSignal, ctx?: Context, preview = false) {
  if (verb !== 'GET' && (preview || verb !== 'POST')) method()
  if (!/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(id)) invalid('无效对象编号')
  for (const key of q.keys()) {
    const fileKey = preview && (key === 'snapshotKey' || key === 'fileId')
    const stageKey = !preview && verb === 'GET' && key === 'stage'
    if ((!fileKey && !stageKey && key !== 'topicId' && key !== 'kind' && !(verb === 'GET' && key === 'version')) || q.getAll(key).length !== 1) {
      invalid('详情仅接受课题、类型及可选的读取版本或工作态参数')
    }
  }
  const scope = { topicId: text(q.get('topicId')), kind: enumeration(q.get('kind'), objectKinds) }
  const raw = q.get('version')
  if (raw !== null && (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(Number(raw)))) invalid('需要正整数版本号')
  const rawStage = q.get('stage')
  const stage = rawStage === null ? undefined : enumeration(rawStage, ['working'] as const)
  if (stage !== undefined && (raw !== null || scope.kind !== 'survey')) {
    invalid('仅文献调研支持 stage=working，且不能与 version 同时使用')
  }
  const data = verb === 'POST' ? await body() : undefined
  try {
    if (preview) {
      const snapshotKey = text(q.get('snapshotKey')), fileId = text(q.get('fileId'))
      if (![snapshotKey, fileId].every(value => /^[0-9a-f]{64}$/.test(value))) invalid('无效的文件预览标识')
      return await store.readDetailPreview(id, scope, { snapshotKey, fileId, ...(raw !== null ? { version: Number(raw) } : {}) }, signal)
    }
    if (!data) {
      const detail = await store.readDetail(id, scope, raw === null ? undefined : Number(raw), signal, stage)
      if (detail.report?.editable && !ctx?.werdenAgents?.objectDecisions?.report) {
        return { ...detail, report: { ...detail.report, editable: false, reason: '实验编排服务未启用' } }
      }
      return detail
    }
    const action = enumeration(data.action, ['freeze', 'rollback'] as const)
    keys(data, action === 'freeze' ? ['action', 'expectedRevision'] : ['action', 'expectedRevision', 'version'])
    const expectedRevision = revision(data)
    if (action === 'freeze') return await store.applyDetailAction(id, scope, { action, expectedRevision }, signal)
    const version = data.version
    if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1) invalid('需要正整数版本号')
    return await store.applyDetailAction(id, scope, { action, expectedRevision, version }, signal)
  } catch (cause) {
    if (cause instanceof ResourceError || (cause instanceof Error && cause.name === 'AbortError')) throw cause
    const code = (cause as NodeJS.ErrnoException).code
    // OS errors may include local paths. Only forward our finite business error vocabulary.
    if (
      code === 'OBJECT_READ_ONLY' ||
      code === 'SURVEY_AUDIT_REQUIRED' ||
      code === 'OBJECT_DOMAIN_TOOL_REQUIRED' ||
      code === 'TABLE_VALUES_READONLY' ||
      code === 'TABLE_PROVENANCE_FORBIDDEN'
    ) {
      throw new ResourceError(403, code, (cause as Error).message)
    }
    if (code === 'REPORT_SOURCE_UNAVAILABLE' || code === 'OBJECT_FILE_CHANGED') throw new ResourceError(409, code, '此版来源已变化或不可用')
    if (code === 'PREVIEW_LIMIT' || code === 'REPORT_SOURCE_LIMIT') throw new ResourceError(413, code, '文件超过单次安全预览上限')
    if (code === 'PREVIEW_UNSUPPORTED') throw new ResourceError(415, code, '该格式暂不支持预览')
    if (code === 'PREVIEW_MISMATCH') throw new ResourceError(409, code, '文件与已登记的结果指纹不符')
    if (code === 'PREVIEW_UNAVAILABLE' || code === 'PREVIEW_NOT_FOUND') throw new ResourceError(404, code, '此版本的文件不可用')
    if (code === 'OBJECT_NOT_FOUND' || code === 'VERSION_NOT_FOUND' || code === 'REPORT_NOT_FOUND' || code === 'VERSION_CONFLICT') throw cause
    throw new ResourceError(500, 'OBJECT_DETAIL_FAILED', '对象或所选版本无法安全读取或更新，请刷新后重试')
  }
}

/** Called after owner admission only; no user-supplied filesystem paths or loader entries. */
export async function manage(ws:WerdenWorkspaceService,store:ObjectStore,route:string,verb:string,q:URLSearchParams,body:()=>Promise<Data>,signal?:AbortSignal,ctx?:Context): Promise<unknown> {
  const [group,id,action,extra]=route.split('/'); if(extra!==undefined)missing()
  const read=verb==='GET', create=verb==='POST'&&!id, patch=verb==='PATCH'&&!!id, del=verb==='DELETE'&&!!id
  const history=q.get('includeArchived')==='true',scope=q.get('topicId')??undefined
  if(group==='topics'||group==='nodes'||group==='edges') {
    if(action)missing()
    if(read){const rows=ws.snapshot(scope,history)[group];return id ? rows.find(x=>x.id===id)??missing() : rows}
    if(!create&&!patch&&!del)method()
    const d=await body(),rev=create?0:revision(d),key=id??randomUUID(),graph=ws.snapshot()
    if(del){keys(d,['expectedRevision']);return ws.archiveGraph(group==='topics'?'topic':group==='nodes'?'node':'edge',key,rev)}
    if(group==='topics') {
      keys(d,create?['title','summary','phase']:['expectedRevision','title','summary','phase'])
      const old=create?undefined:graph.topics.find(x=>x.id===key)??missing()
      return ws.upsertTopic({...old,id:key,slug:old?.slug??`topic-${key}`,title:text(d.title??old?.title),phase:enumeration(d.phase??old?.phase??'ideating',phases),summary:d.summary===undefined?old?.summary:text(d.summary),updatedAt:Date.now()},rev)
    }
    if(group==='nodes') {
      keys(d,create?['title','topicId','kind','position']:['title','position','expectedRevision'])
      const old=create?undefined:graph.nodes.find(x=>x.id===key)??missing(),topicId=old?.topicId??text(d.topicId)
      if(!graph.topics.some(t=>t.id===topicId))missing()
      return ws.upsertNode({...old,id:key,topicId,kind:old?.kind??enumeration(d.kind,CANVAS_NODE_KINDS),title:text(d.title??old?.title),position:position(d.position??old?.position??{x:0,y:0}),status:old?.status??'idle',artifactPaths:old?.artifactPaths??[],updatedAt:Date.now()},rev)
    }
    if ((create && ('fromObjectId' in d || 'toObjectId' in d)) || (patch && !graph.edges.some(edge => edge.id === key) && ws.topicObjectSnapshot().objectEdges.some(edge => edge.id === key))) {
      keys(d, create ? ['fromObjectId', 'toObjectId', 'relation', 'topicId'] : ['expectedRevision', 'relation'])
      const old = create ? undefined : ws.topicObjectSnapshot().objectEdges.find(edge => edge.id === key)
      const scope = old?.createdInTopicId ?? (d.topicId === undefined ? undefined : text(d.topicId))
      return ws.upsertObjectEdge({ id: key, fromObjectId: old?.fromObjectId ?? text(d.fromObjectId), toObjectId: old?.toObjectId ?? text(d.toObjectId),
        relation: enumeration(d.relation ?? old?.relation, relations), ...(scope === undefined ? {} : { createdInTopicId: scope }) }, rev)
    }
    keys(d,create?['fromNodeId','toNodeId','relation']:['expectedRevision','relation'])
    const old=create?undefined:graph.edges.find(x=>x.id===key)??missing(),fromNodeId=old?.fromNodeId??text(d.fromNodeId),toNodeId=old?.toNodeId??text(d.toNodeId),relation=enumeration(d.relation??old?.relation,relations)
    const src=graph.nodes.find(x=>x.id===fromNodeId)??missing(),dst=graph.nodes.find(x=>x.id===toNodeId)??missing()
    if(src.topicId!==dst.topicId&&!['inspires','cites'].includes(relation))invalid('跨课题关系仅允许 inspires 或 cites')
    return ws.upsertEdge({id:key,fromNodeId,toNodeId,relation},rev)
  }
  if(group==='sessions'&&id&&!action&&(patch||del)) {
    const d=await body(); keys(d,del?['expectedRevision']:['title','expectedRevision'])
    const binding = ws.getBinding(id)
    if (!binding || binding.presetId === INTAKE_PRESET || (scope !== undefined && binding.topicId !== scope)) missing()
    if (del && binding.presetId === 'werden-supervisor') {
      throw new ResourceError(403, 'SUPERVISOR_SINGLETON', '小准总控会话为本课题唯一长期记忆主线，不能单独归档；归档课题时将一并归档')
    }
    return del?ws.archiveBinding(id,revision(d)):ws.renameBinding(id,text(d.title),revision(d))
  }
  if(group==='presets'&&!action){
    if(read&&id)return id === INTAKE_PRESET ? missing() : ws.getCustomPreset(id,history)??missing()
    if(!create&&!patch&&!del)method()
    const d=await body();keys(d,create?['id','spec']:del?['expectedRevision']:['spec','expectedRevision']);const key=presetId(id??d.id)
    if(!create&&!ws.getCustomPreset(key))missing()
    return del?ws.archiveCustomPreset(key,revision(d)):ws.reviseCustomPreset(key,presetSpec(d.spec),create?0:revision(d))
  }
  if (group === 'placements' && id && action) {
    const data = await body()
    if (verb === 'POST') { keys(data, ['position']); return ws.shareObject(id, action, data.position === undefined ? undefined : position(data.position)) }
    if (verb === 'PATCH') { keys(data, ['position', 'expectedRevision']); return ws.moveTopicObject(id, action, position(data.position), revision(data)) }
    if (verb === 'DELETE') { keys(data, ['expectedRevision']); return ws.removeTopicObject(id, action, revision(data)) }
    return method()
  }
  if(group==='objects') {
    if (action === 'detail' || action === 'preview') return objectDetail(store, id || missing(), verb, q, body, signal, ctx, action === 'preview')
    if (action === 'report-layout') {
      if (verb !== 'POST' || !id) method()
      if (!scope?.trim() || q.size !== 1) invalid('实验编排需要唯一的课题')
      const data = await body()
      const report = ctx?.werdenAgents?.objectDecisions?.report
      if (!signal || !report) throw new ResourceError(503, 'REPORT_UNAVAILABLE', '实验编排服务未启用')
      signal.throwIfAborted()
      const request = parseExperimentReportRequest(data)
      const binding = ws.getBinding(request.sessionId)
      if (!binding || binding.state === 'pending' || binding.state === 'archived' || binding.topicId !== scope) missing()
      const current = await store.readDetail(id, { topicId: scope, kind: 'experiment' }, undefined, signal)
      if (current.role !== 'primary' || current.source !== 'draft') throw new ResourceError(403, 'OBJECT_READ_ONLY', '仅主课题可编排实验工作稿')
      if (current.draftRevision !== request.expectedRevision || request.layoutHash !== current.report?.layoutHash) {
        throw new ResourceError(409, 'VERSION_CONFLICT', '实验或编排已更新，请重新读取')
      }
      if (!current.report?.editable) throw new ResourceError(403, 'OBJECT_READ_ONLY', '实验编排当前不可用')
      signal.throwIfAborted()
      return report(id, scope, request, signal)
    }
    if(read&&!action)return id?store.inspect(id):store.list(scope,history)
    if(create){const d=await body();keys(d,['topicId','kind','nodeId','title','position']);const topicId=text(d.topicId),graph=ws.snapshot(topicId);if(!graph.topics.length)missing();const kind=enumeration(d.kind,objectKinds);const nodeId=d.nodeId===undefined?null:text(d.nodeId)
      if(nodeId){const node=graph.nodes.find(n=>n.id===nodeId)??missing();if(kind!==(node.kind==='literature'?'survey':node.kind==='presentation'?'deck':node.kind))invalid('对象和节点类型不匹配')}
      if (nodeId) return store.create(kind, topicId, nodeId)
      return ws.createObject(kind, topicId, { ...(d.title === undefined ? {} : { title: text(d.title) }), ...(d.position === undefined ? {} : { position: position(d.position) }) })
    }
    if(!id)method()
    const info=await store.inspect(id)
    if(read&&action==='draft'){if(info.kind==='survey')throw new ResourceError(403,'SURVEY_AUDIT_REQUIRED','请从报告资源地址读取受审计报告');return {text:await store.read(id,'notes.md')}}
    const writeTopic = scope ?? info.topicId
    const writable = () => {
      signal?.throwIfAborted()
      if (ws.objectDetailPlacement(id, writeTopic)?.role !== 'primary') throw new ResourceError(403, 'OBJECT_READ_ONLY', '仅允许从主课题管理对象')
    }
    if (del && !action) {
      const d = await body(); keys(d, ['expectedRevision'])
      writable()
      return store.archive(id, revision(d), writable)
    }
    if(verb!=='POST'||!action||!['draft','versions','rollback'].includes(action))method()
    if(info.kind==='survey')throw new ResourceError(403,'SURVEY_AUDIT_REQUIRED','报告写入与版本发布只能通过文献出处审计')
    const d=await body();keys(d,action==='draft'?['expectedRevision','text']:action==='rollback'?['expectedRevision','version']:['expectedRevision']);const rev=revision(d)
    writable()
    if (action === 'draft') return store.writeGeneric(id, writeTopic, 'draft', 'notes.md', typeof d.text === 'string' ? d.text : invalid('需要草稿文本'), rev, undefined, writable)
    if (action === 'versions') return store.saveVersion(id, rev, undefined, writable)
    if(typeof d.version!=='number'||!Number.isSafeInteger(d.version)||d.version<1)invalid('需要正整数版本号');return store.rollback(id,d.version,rev,writable)
  }
  return missing()
}

export function managementStatus(code:string|undefined) {
  if (code === 'DECISION_FORBIDDEN') return 403
  if (code === 'DECISION_UNAVAILABLE') return 503
  if (code === 'REPORT_SOURCE_LIMIT') return 413
  if (code === 'REPORT_SOURCE_UNAVAILABLE') return 409
  if (
    code === 'OBJECT_READ_ONLY' ||
    code === 'OBJECT_DOMAIN_TOOL_REQUIRED' ||
    code === 'OBJECT_SCOPE_DENIED' ||
    code === 'TABLE_VALUES_READONLY' ||
    code === 'TABLE_PROVENANCE_FORBIDDEN' ||
    code === 'LATEX_SHELL_ESCAPE_FORBIDDEN'
  ) return 403
  if (code === 'LATEX_ENV_UNCONFIGURED') return 503
  if (
    code === 'ENOENT' ||
    code === 'MISSING_DOCUMENT' ||
    code === 'DRAFT_MAIN_TEX_MISSING' ||
    code?.startsWith('UNKNOWN_') ||
    code?.endsWith('_NOT_FOUND')
  ) return 404
  if(code==='PATH_OUTSIDE_ROOT'||code==='TRANSCRIPT_TOO_LARGE'||code==='TRANSCRIPT_UNREADABLE')return 400
  if(code==='HAS_ACTIVE_CHILDREN'||code?.includes('CONFLICT')||code?.includes('ARCHIVED')||code?.includes('IN_USE')||code?.includes('BUSY'))return 409
  if(code?.startsWith('INVALID_')||code?.endsWith('_REQUIRED'))return 400
  return 500
}
