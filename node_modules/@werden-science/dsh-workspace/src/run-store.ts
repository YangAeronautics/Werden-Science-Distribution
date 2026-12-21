import type { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { AgentRuntimeId } from '@werden-science/dsh-contracts'

export type RunStatus = 'pending'|'running'|'waiting_approval'|'completed'|'failed'|'interrupted'
export interface AgentRun {
  runId: string; agentId: string; agentRevision: number; runtime: AgentRuntimeId
  sessionId: string|null; objectId: string|null; parentRunId: string|null
  status: RunStatus; activity: string; summary: string; tokensIn: number|null; tokensOut: number|null
  startedAt: string; endedAt: string|null
}
const finished = new Set<RunStatus>(['completed','failed','interrupted'])
export class RunStore {
  constructor(private readonly db:DatabaseSync, private readonly transaction:<T>(fn:()=>T)=>T,private readonly publish:(run:AgentRun)=>void, recovered?:(run:AgentRun)=>void){
    db.exec('CREATE TABLE IF NOT EXISTS agent_runs (id TEXT PRIMARY KEY,agent TEXT NOT NULL,parent TEXT REFERENCES agent_runs(id),started TEXT NOT NULL,doc TEXT NOT NULL); CREATE INDEX IF NOT EXISTS member_history ON agent_runs(agent,started)')
    for(const row of db.prepare("SELECT doc FROM agent_runs WHERE json_extract(doc,'$.status') IN ('running','pending','waiting_approval')").all()){
      const run=JSON.parse(String(row.doc)) as AgentRun
      if(run.runtime!=='dsh-native'){
        const interrupted=this.update(run.runId,{status:'interrupted',activity:'error',summary:'宿主重启，外部任务需重新确认。'})
        recovered?.(interrupted)
      }
    }
  }
  get(id:string):AgentRun|null {const row=this.db.prepare('SELECT doc FROM agent_runs WHERE id=?').get(id);return row?JSON.parse(String(row.doc)):null}
  activeForSession(sessionId:string):AgentRun|null {
    const row=this.db.prepare("SELECT doc FROM agent_runs WHERE json_extract(doc,'$.sessionId')=? AND json_extract(doc,'$.runtime')='dsh-native' AND json_extract(doc,'$.status') IN ('pending','running') ORDER BY rowid DESC LIMIT 1").get(sessionId)
    return row ? JSON.parse(String(row.doc)) : null
  }
  listActive(): AgentRun[] {
    return this.db.prepare(`
      SELECT doc FROM agent_runs
      WHERE json_extract(doc, '$.status') IN ('running', 'waiting_approval')
      ORDER BY started DESC, rowid DESC
    `).all().map(row => JSON.parse(String(row.doc)))
  }
  runningObjectIds(): string[] {
    return this.db.prepare(`SELECT DISTINCT json_extract(doc,'$.objectId') AS objectId FROM agent_runs
      WHERE json_extract(doc,'$.status')='running' AND json_type(doc,'$.objectId')='text'`).all().map(row => String(row.objectId))
  }
  list(agentId?:string,limit=100):AgentRun[]{const n=Math.min(500,Math.max(1,Math.trunc(limit)||100));return this.db.prepare('SELECT doc FROM agent_runs WHERE (? IS NULL OR agent=?) ORDER BY started DESC,rowid DESC LIMIT ?').all(agentId??null,agentId??null,n).map(r=>JSON.parse(String(r.doc)))}
  /** Bounded ledger snapshot. The ordinary history API deliberately keeps its 500-row cap. */
  contributionRuns(limit: number) {
    const count = Number.isSafeInteger(limit) ? Math.min(5000, Math.max(1, limit)) : 500
    const rows = this.db.prepare('SELECT doc FROM agent_runs ORDER BY started DESC, rowid DESC LIMIT ?')
      .all(count + 1)
    return { rows: rows.slice(0, count).map(row => JSON.parse(String(row.doc)) as AgentRun), truncated: rows.length > count }
  }
  create(input:Pick<AgentRun,'agentId'|'agentRevision'|'runtime'|'summary'> & Partial<Pick<AgentRun,'sessionId'|'objectId'|'parentRunId'>>){
    const run:AgentRun={...input,runId:randomUUID(),sessionId:input.sessionId??null,objectId:input.objectId??null,parentRunId:input.parentRunId??null,status:'pending',activity:'idle',tokensIn:null,tokensOut:null,startedAt:new Date().toISOString(),endedAt:null}
    return this.transaction(()=>{this.db.prepare('INSERT INTO agent_runs VALUES(?,?,?,?,?)').run(run.runId,run.agentId,run.parentRunId,run.startedAt,JSON.stringify(run));this.publish(run);return run})
  }
  update(id:string,patch:Partial<Pick<AgentRun,'status'|'activity'|'summary'|'tokensIn'|'tokensOut'|'sessionId'>>){
    return this.transaction(()=>{
      const old=this.get(id);if(!old)throw new HarnessError('运行记录不存在','RUN_NOT_FOUND');if(finished.has(old.status))throw new HarnessError('任务已结束','RUN_ENDED')
      const next={...old,...patch};if(finished.has(next.status))next.endedAt=new Date().toISOString()
      this.db.prepare('UPDATE agent_runs SET doc=? WHERE id=?').run(JSON.stringify(next),id);this.publish(next);return next
    })
  }
}
