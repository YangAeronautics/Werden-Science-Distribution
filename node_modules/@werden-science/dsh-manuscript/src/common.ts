import type { Context } from '@deepseek-ai/cordis'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { validateObjectDocument, type ManuscriptDocument } from '@werden-science/dsh-contracts'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { SessionBinding } from '@werden-science/dsh-contracts'
import type { WerdenWorkspaceService } from '@werden-science/dsh-workspace'

export function fail(message:string, code:string):never { throw new HarnessError(message, code) }

export type ToolExec = ToolRunContext

export interface ManuscriptScope { readonly ws:WerdenWorkspaceService; readonly topicId:string; readonly binding:SessionBinding }

export function workspace(ctx:Context):WerdenWorkspaceService {
  const ws=ctx.get('werdenWorkspace') as WerdenWorkspaceService|undefined
  if(!ws) fail('工作区未就绪','WORKSPACE_MISSING')
  return ws
}

/** Reject a call from a session that is not an active authorized manuscript owner in this topic. */
export function scope(ctx:Context, objectId:string, exec:ToolExec, options?:{ readonly allowReferee?: boolean }):ManuscriptScope {
  exec.signal.throwIfAborted()
  const ws=workspace(ctx)
  const binding=exec.agent && ws.getBinding(exec.agent.id)
  const topic=binding && ws.topicOfSession(binding.sessionId)
  const spec=binding && ws.agents.get(binding.presetId, binding.agentRevision)
  const isAuthor=binding?.presetId==='werden-manuscript' || spec?.baseBuiltinId==='werden-manuscript'
  const isReferee=options?.allowReferee===true && spec?.kind==='builtin' && binding?.presetId==='werden-audit-referee'
  if(!binding||!topic||binding.state!=='active'||(!isAuthor && !isReferee)) fail('需要当前课题的活跃手稿会话','MANUSCRIPT_SCOPE_DENIED')
  const row=ws.topicObjectSnapshot(binding.topicId).objects.find(item=>item.objectId===objectId&&item.state==='active')
  if(!row||row.kind!=='manuscript') fail('手稿对象不在当前课题','MANUSCRIPT_SCOPE_DENIED')
  if (!options?.allowReferee && (row.originTopicId !== binding.topicId || !row.placements.some(p => p.topicId === binding.topicId && p.role === 'primary'))) {
    fail('仅手稿主课题可写入，其他课题为只读', 'MANUSCRIPT_SCOPE_DENIED')
  }
  return {ws,topicId:binding.topicId,binding}
}

export async function loadManuscript(ws:WerdenWorkspaceService, objectId:string, revision?:number) {
  const shell=await ws.objects.inspect(objectId)
  if(shell.kind!=='manuscript') fail('对象不是 manuscript','INVALID_OBJECT_KIND')
  if(shell.status!=='active') fail('手稿对象已归档','OBJECT_ARCHIVED')
  if(revision!==undefined && shell.draftRevision!==revision) fail('草稿版本冲突','VERSION_CONFLICT')
  let raw:string
  try { raw=await ws.objects.read(objectId,'manuscript.json') }
  catch (cause) {
    const code = (cause as {code?:string}).code
    if(code==='ENOENT' || code==='OBJECT_FILE_NOT_FOUND') fail('手稿尚无结构化文档','MISSING_DOCUMENT')
    throw cause
  }
  return {shell,doc:validateObjectDocument('manuscript',JSON.parse(raw)) as ManuscriptDocument}
}

/** Verify active primary placement for owner-HTTP and tool entrypoints alike. */
export function requirePrimaryManuscript(ws:WerdenWorkspaceService, objectId:string, topicId:string) {
  const placement = ws.objectDetailPlacement(objectId, topicId)
  if (!placement || placement.kind !== 'manuscript' || placement.role !== 'primary') {
    fail('仅手稿主课题可写入，其他课题为只读', 'OBJECT_READ_ONLY')
  }
  return placement
}
