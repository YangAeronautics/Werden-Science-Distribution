import type {Context} from '@deepseek-ai/cordis'
import { requestIdOf } from './delivery.ts'
import type {Orchestrator} from './orchestrator.ts'

type Row = {type:string;seq:number;data:Record<string,unknown>}
type Session = {id:string;snapshotEvents():readonly Row[]}
const obj=(v:unknown)=>v && typeof v==='object'?v as Record<string,unknown>:{}
/** Only a turn that actually consumed one of our admitted request IDs can generate a fallback. */
export function observeIdle(service:Orchestrator,session:Session){
 if (service.ws.intake?.isInternal(session.id)) { service.intake.idle(session.id); return }
 const b=service.ws.getBinding(session.id);if(!b?.parentSessionId||b.state==='archived')return
 const events=session.snapshotEvents();const end=events.findLast(e=>e.type==='turn/end');if(!end)return
 const start=events.findLast(e=>e.type==='turn/start'&&e.data.turn===end.data.turn);if(!start)return
 const rows=events.filter(e=>e.seq>=start.seq&&e.seq<=end.seq)
 if(rows.some(e=>e.type==='tool/result'&&rows.some(call=>call.type==='tool/call'&&call.data.name==='werden_report_to_supervisor'&&call.data.callId===obj(e.data.message).toolCallId)&&!obj(e.data.message).isError&&!e.data.error))return
 const assignments=rows.filter(e=>e.type==='user/message').map(requestIdOf).filter((id):id is string=>typeof id==='string').filter(id=>{const op=service.ws.getOperation(id);return op?.payload.sessionId===session.id&&['launch','delivery'].includes(op.kind)})
 if(!assignments.length)return
 const key=`idle-report:${session.id}:${end.seq}`;if(service.ws.getOperation(key))return
 const content=obj(rows.findLast(e=>e.type==='assistant/message')?.data.message).content
 const text = Array.isArray(content) ? content.filter(p => obj(p).type === 'text').map(p => String(obj(p).text)).join('\n').trim() : ''
 const stopped = obj(end.data.reason).kind === 'aborted'
 const calls = rows.filter(row => row.type === 'tool/call').length
 const results = rows.filter(row => row.type === 'tool/result')
 const errors = results.filter(row => row.data.error || obj(row.data.message).isError).length
 const progress = `分身回合${stopped ? '已中止' : '已结束'}，已收到 ${assignments.length} 条指令，调用工具 ${calls} 次，返回 ${results.length} 次（含 ${errors} 次错误）。未收到正式回报，请核对产物。`
 const summary = (text && !stopped ? text : [progress, text].filter(Boolean).join('\n')).slice(0, 4000)
 service.ws.transaction(()=>{service.delegation.noteNative(session.id,'blocked',`需要主管复核：${summary}`);service.ws.appendEvent('specialist-unreported',{sessionId:session.id,assignments,summary});service.ws.enqueue({kind:'relay',opId:key,payload:{sessionId:b.parentSessionId,source:session.id,text:JSON.stringify({status:'blocked',summary,artifacts:[],assignments,sourceSessionId:session.id})}});service.ws.afterCommit(()=>service.wake())})
}
export function installIdleObserver(ctx:Context,service:Orchestrator){const hooks=ctx as unknown as {on(name:'agent/status',fn:(e:{status:string;agent:{session:Session}})=>void):void};hooks.on('agent/status',({agent,status})=>{if(status==='idle')observeIdle(service,agent.session)})}
