import { HarnessError } from '@deepseek-ai/dsh-error'
import type { AgentRuntimeId, AgentRevision } from '@werden-science/dsh-contracts'
import type { AgentRun } from '@werden-science/dsh-workspace'
import type { Orchestrator } from './orchestrator.ts'
import type { StartRun, Readiness, RuntimeHandler } from './runtime/adapters.ts'
import type { RuntimeResult, ExternalRuntime } from './runtime/protocol.ts'
import { officeActivity } from './activity.ts'
import { loadBundledSkill } from '@werden-science/dsh-skills'
import { RunLog, redact } from './run-log.ts'

interface Adapter {
  id: ExternalRuntime
  probe(signal?:AbortSignal):Promise<Readiness>
  run(request:StartRun, onEvent:RuntimeHandler):Promise<RuntimeResult>
}
export interface DelegateRequest {
  agentId:string; task:string; topicId?:string; objectId?:string; parentSessionId?:string; parentRunId?:string
}
interface Assignment {request:DelegateRequest; spec:AgentRevision; controller:AbortController; done?:Promise<void>}
function fail(code:string,text:string):never {throw new HarnessError(text,code)}
const safeSummary=(text:string)=>redact(text).slice(0,16000)

export class Delegation {
  private adapters=new Map<ExternalRuntime,Adapter>()
  private pending=new Map<string,Assignment>()
  private log:RunLog|undefined
  private closed=false
  constructor(private service:Orchestrator){}
  private get ws(){return this.service.ws}
  private get journal(){return this.log??=new RunLog(this.ws.pathFor('runLogsRoot'))}
  register(adapter:Adapter){
    if(this.adapters.has(adapter.id))fail('RUNTIME_EXISTS','底座已注册')
    this.adapters.set(adapter.id,adapter)
    return ()=>{if(this.adapters.get(adapter.id)===adapter)this.adapters.delete(adapter.id)}
  }
  async readiness(id:AgentRuntimeId,signal?:AbortSignal):Promise<Readiness>{
    signal?.throwIfAborted()
    if(id==='dsh-native')return {available:true,degraded:false}
    return this.adapters.get(id)?.probe(signal)??{available:false,degraded:true,reason:'外部底座未注册'}
  }
  logs(id:string){if(!this.ws.runs.get(id))fail('RUN_NOT_FOUND','运行记录不存在');return this.journal.read(id)}
  private async scope(r:DelegateRequest){
    if (!r.parentSessionId) this.service.assertRootTarget(r.agentId)
    const parent=r.parentSessionId?this.service.dispatchScope(r.parentSessionId,r.agentId):null
    const object=r.objectId ? await this.ws.getActiveObjectScope(r.objectId,parent?.topicId??r.topicId) : null
    if(r.objectId&&!object)fail('OBJECT_SCOPE','科研对象已归档或未挂载在当前课题')
    const topics=[r.topicId,object?.topicId,parent?.topicId].filter(Boolean)
    if(new Set(topics).size>1)fail('OBJECT_SCOPE','科研对象与当前课题不符')
    if(r.parentRunId){const source=this.ws.runs.get(r.parentRunId);if(!parent||!source||source.sessionId!==parent.sessionId||source.status!=='running')fail('RUN_SCOPE','父任务不属于当前活动会话')}
    return {object,topicId:topics[0]??undefined}
  }
  async start(request:DelegateRequest,signal?:AbortSignal):Promise<AgentRun>{
    signal?.throwIfAborted()
    const r={...request}; if(!r.task.trim()||Buffer.byteLength(r.task)>128*1024)fail('INVALID_TASK','任务为空或超过大小限制')
    const {object,topicId}=await this.scope(r)
    signal?.throwIfAborted();if(this.closed)fail('SERVICE_DISPOSED','运行服务已卸载')
    const spec=this.ws.agents.get(r.agentId)
    if(!spec||spec.archived)fail('AGENT_UNAVAILABLE','成员不可用')
    if(spec.mode==='primary')fail('AGENT_MODE','该成员仅可作为主管启动')
    const base={agentId:spec.id,agentRevision:spec.revision,runtime:spec.runtime,summary:safeSummary(r.task),parentRunId:r.parentRunId??null}
    if(spec.runtime==='dsh-native'){
      if(!r.parentSessionId||!topicId)fail('TOPIC_REQUIRED','原生派活需要主管会话与课题')
      const parent=r.parentSessionId
      return this.ws.transaction(()=>{
        const ticket=this.service.dispatch(parent,{presetId:spec.id,topicId,task:r.task,...(r.objectId?{objectId:r.objectId}:{})},signal)
        const row=this.ws.runs.create({...base,objectId:ticket.objectId,sessionId:ticket.sessionId})
        return this.ws.runs.update(row.runId,{status:'running',activity:'queued'})
      })
    }
    if(!object)fail('OBJECT_REQUIRED','外部任务需要已登记的科研对象')
    this.service.assertExperimentDispatchAllowed(spec, r.objectId)
    if(!this.adapters.has(spec.runtime))fail('RUNTIME_UNAVAILABLE','外部底座未注册')
    const row=this.ws.transaction(()=>{
      const created=this.ws.runs.create({...base,sessionId:r.parentSessionId??null,objectId:r.objectId!})
      return this.ws.runs.update(created.runId,{status:'waiting_approval',activity:'waiting_approval'})
    })
    this.pending.set(row.runId,{request:r,spec,controller:new AbortController()});return row
  }
  async approve(id:string){
    const a=this.pending.get(id)
    if(!a||this.ws.runs.get(id)?.status!=='waiting_approval')fail('RUN_NOT_WAITING','任务未在等待审批')
    await this.scope(a.request)
    this.service.assertExperimentDispatchAllowed(a.spec, a.request.objectId)
    if(!this.ws.agents.get(a.spec.id)||this.ws.agents.get(a.spec.id)?.archived)fail('AGENT_UNAVAILABLE','成员已归档')
    if(this.closed||this.ws.runs.get(id)?.status!=='waiting_approval')fail('RUN_NOT_WAITING','审批状态已改变')
    const adapter=this.adapters.get(a.spec.runtime as ExternalRuntime)
    if(!adapter)fail('RUNTIME_UNAVAILABLE','外部底座未注册')
    const row=this.ws.runs.update(id,{status:'running',activity:'starting'})
    a.done=this.execute(id,a,adapter).finally(()=>this.pending.delete(id))
    void a.done.catch(()=>process.emitWarning('无法持久化外部运行终态'))
    return row
  }
  private async execute(id:string,a:Assignment,adapter:Adapter){
    let patch:Partial<AgentRun>
    try{
      // Supervisor continuity guidance is not part of an external worker's prompt.
      const skills=a.spec.skills.filter(id=>id!=='project-manager').map(id=>{const s=loadBundledSkill(id);if(!s)fail('SKILL_UNAVAILABLE',`随包技能不可用：${id}`);return s.content})
      const result=await adapter.run({objectId:a.request.objectId!,task:a.request.task,systemPrompt:[a.spec.role,a.spec.systemPrompt].join('\n\n'),skills,signal:a.controller.signal},e=>{
        a.controller.signal.throwIfAborted();this.journal.append(id,e)
        const activity=officeActivity(e.toolName??adapter.id,'running')
        if(this.ws.runs.get(id)?.activity!==activity)this.ws.runs.update(id,{activity})
      })
      a.controller.signal.throwIfAborted()
      patch={status:'completed',activity:'idle',summary:safeSummary(result.summary),tokensIn:result.tokensIn??null,tokensOut:result.tokensOut??null}
    }catch(error){patch=a.controller.signal.aborted?{status:'interrupted',activity:'idle',summary:'外部任务已取消。'}:{status:'failed',activity:'error',summary:error instanceof HarnessError?safeSummary(error.message):'外部底座运行失败。'}}
    this.finish(id,patch,a.request.parentSessionId)
  }
  private finish(id:string,patch:Partial<AgentRun>,parent?:string){
    return this.ws.transaction(()=>{
      const row=this.ws.runs.update(id,patch)
      if(parent){this.ws.enqueue({opId:`run-relay:${id}`,kind:'relay',payload:{sessionId:parent,source:id,text:JSON.stringify({runId:id,agentId:row.agentId,objectId:row.objectId,status:row.status,summary:row.summary})}});this.ws.afterCommit(()=>this.service.wake())}
      return row
    })
  }
  async cancel(id:string){
    const row=this.ws.runs.get(id);if(!row)fail('RUN_NOT_FOUND','运行记录不存在')
    const a=this.pending.get(id)
    if(a){a.controller.abort();if(a.done){await a.done;return this.ws.runs.get(id)!}
      this.pending.delete(id);return this.finish(id,{status:'interrupted',activity:'idle',summary:'任务在启动前已取消。'},a.request.parentSessionId)}
    if(row.runtime==='dsh-native'&&row.sessionId&&row.status==='running'){
      const child=this.ws.getBinding(row.sessionId);if(!child?.parentSessionId)fail('SESSION_SCOPE','主管绑定不可用')
      let launch=this.ws.listOperations().find(op=>op.kind==='launch'&&op.payload.sessionId===row.sessionId)
      // Admission is asynchronous. Cancel after admission settles so a late prompt cannot restart the turn.
      if(launch?.status==='dispatching'){
        await this.service.drain()
        launch=this.ws.getOperation(launch.opId)??undefined
        if(this.ws.runs.get(id)?.status!=='running')return this.ws.runs.get(id)!
      }
      if(launch?.status==='pending')this.ws.transition(launch.opId,'pending','failed',{reason:'cancelled'})
      else await this.service.stopSession(child.parentSessionId,row.sessionId)
      if(this.ws.runs.get(id)?.status!=='running')return this.ws.runs.get(id)!
      return this.finish(id,{status:'interrupted',activity:'idle',summary:'主管已取消任务。'},child.parentSessionId)
    }
    fail('RUN_ENDED','任务已结束')
  }
  nativeLaunchFailed(sessionId:string){
    const row=this.ws.runs.activeForSession(sessionId)
    if(row)this.finish(row.runId,{status:'failed',activity:'error',summary:'原生会话任务投递失败。'},this.ws.getBinding(sessionId)?.parentSessionId??undefined)
  }
  noteNative(sessionId:string,status:'completed'|'progress'|'blocked'|'failed',summary:string){
    const row=this.ws.runs.activeForSession(sessionId);if(row)this.ws.runs.update(row.runId,{status:status==='progress'?'running':status==='blocked'?'failed':status,activity:status==='progress'?'working':status==='completed'?'idle':'error',summary:safeSummary(summary)})
  }
  async dispose(){this.closed=true;await Promise.all([...this.pending.keys()].map(id=>this.cancel(id)));this.adapters.clear()}
}
