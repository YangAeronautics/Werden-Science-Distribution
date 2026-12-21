import {defineTool, ToolArgsError} from '@deepseek-ai/dsh-tools'
import type {Orchestrator} from './orchestrator.ts'
import { stageCreateObjectProposal } from './object-proposals.ts'
import {
  CANVAS_OBJECT_KINDS,
  OBJECT_QUESTION_RELATIONS,
  QUESTION_FOCUS_TIERS,
  QUESTION_RELATION_KINDS,
  WERDEN_OBJECT_KINDS,
  type SessionBinding,
} from '@werden-science/dsh-contracts'
const req={type:'string',required:true} as const, str={type:'string'} as const
const targetId={type:'string',required:true,description:'目标成员的精确 ID（如 werden-literature），必须来自系统提示词中的可用团队成员清单，禁止臆造。'} as const
const out={schema:{type:'object',additionalProperties:true},render:(_args:unknown,value:unknown)=>[{type:'text' as const,text:JSON.stringify(value)}]} as const
type Fields = Record<string, unknown>
function strings(record: Fields, ...keys: string[]): Record<string, string> {
  const selected: Record<string, string> = {}
  for (const key of keys) if (typeof record[key] === 'string') selected[key] = record[key]
  return selected
}
function preview(text: unknown, max = 200): string {
  return typeof text === 'string' ? text.replace(/\s+/g, ' ').trim().slice(0, max) : ''
}
const sessionsOut = {
  schema: out.schema,
  render: (_args: unknown, value: unknown) => {
    const sessions = Array.isArray((value as { sessions?: unknown })?.sessions)
      ? ((value as { sessions: Fields[] }).sessions)
      : []
    if (sessions.length === 0) return [{ type: 'text' as const, text: '共 0 个会话。' }]
    const shown = sessions.slice(0, 20).map(s => {
      const id = String(s.sessionId ?? '')
      const preset = String(s.presetId ?? '')
      const state = String(s.state ?? '')
      const title = preview(s.title, 40)
      return `- ${id} | ${preset} | ${state}${title ? ` | ${title}` : ''}`
    })
    const extra = sessions.length > 20 ? `\n... (+${sessions.length - 20} 更多)` : ''
    return [{ type: 'text' as const, text: `共 ${sessions.length} 个会话：\n${shown.join('\n')}${extra}` }]
  },
} as const
const dispatchOut = { ...out, presentationMeta: (args: Fields, value: Fields) => ({
  ...strings(value, 'status', 'sessionId', 'objectId', 'opId'), ...strings(args, 'presetId'),
  title: '派发任务', summary: preview(args.task), deliverable: false,
}) }
const delegateOut = { ...out, presentationMeta: (_args: Fields, value: Fields) => ({
  ...strings(value, 'runId', 'status', 'agentId', 'objectId'),
  ...(value.runtime === 'dsh-native' ? strings(value, 'sessionId') : {}),
  title: '委派成员', summary: preview(value.summary), deliverable: false,
}) }
const reportOut = { ...out, presentationMeta: (args: Fields, value: Fields) => ({
  ...strings(value, 'opId', 'status'), reportStatus: String(args.status), relayed: value.relayed === true,
  title: '分身回报', summary: preview(args.summary), deliverable: false,
}) }
const questionGraphOut = {
  schema: out.schema,
  render: (_args: unknown, value: unknown) => {
    const snap = (value && typeof value === 'object' ? value : {}) as {
      questions?: Fields[]
      questionEdges?: Fields[]
      edges?: Fields[]
      objects?: Fields[]
      objectLinks?: Fields[]
      proposals?: Fields[]
    }
    const questions = Array.isArray(snap.questions) ? snap.questions : []
    const edges = Array.isArray(snap.questionEdges) ? snap.questionEdges : Array.isArray(snap.edges) ? snap.edges : []
    const objects = Array.isArray(snap.objects) ? snap.objects : []
    const links = Array.isArray(snap.objectLinks) ? snap.objectLinks : []
    const proposals = Array.isArray(snap.proposals) ? snap.proposals : []
    const pendingProposals = proposals.filter(p => p.status === 'pending')
    const codeById = new Map(questions.map(q => [String(q.id ?? ''), String(q.code ?? q.id ?? '')]))
    const linksByObj = new Map<string, string[]>()
    for (const l of links) {
      const oid = String(l.objectId ?? '')
      const qCode = codeById.get(String(l.questionId ?? '')) ?? String(l.questionId ?? '')
      const list = linksByObj.get(oid) ?? []
      list.push(`${qCode}(${String(l.relation ?? '')})`)
      linksByObj.set(oid, list)
    }
    const lines = [
      `问题 DAG：${questions.length} 问题 | ${edges.length} 关系边 | ${objects.length} 对象 | ${links.length} 对象挂载 | ${pendingProposals.length} 待审提议`,
    ]
    for (const q of questions.slice(0, 20)) {
      lines.push(`- ${String(q.code ?? q.id ?? '')} [${String(q.focusTier ?? '')}] ${preview(q.title, 60)}`)
    }
    if (questions.length > 20) lines.push(`... (+${questions.length - 20} 更多问题)`)
    for (const e of edges.slice(0, 15)) {
      const from = codeById.get(String(e.fromQuestionId ?? '')) ?? String(e.fromQuestionId ?? '')
      const to = codeById.get(String(e.toQuestionId ?? '')) ?? String(e.toQuestionId ?? '')
      lines.push(`  ${from} -[${String(e.relation ?? '')}]-> ${to}`)
    }
    if (edges.length > 15) lines.push(`... (+${edges.length - 15} 更多关系边)`)
    for (const o of objects.slice(0, 20)) {
      const oid = String(o.objectId ?? o.id ?? '')
      const mounted = linksByObj.get(oid)
      const mountText = mounted?.length ? `已挂载:${mounted.join(',')}` : '未挂载'
      lines.push(`* [${String(o.kind ?? '')}] ${oid} v${String(o.currentVersion ?? 0)}/r${String(o.draftRevision ?? 0)} (${mountText}) ${preview(o.title, 50)}`)
    }
    if (objects.length > 20) lines.push(`... (+${objects.length - 20} 更多对象)`)
    for (const p of pendingProposals.slice(0, 10)) {
      lines.push(`? 待审 ${String(p.id ?? '')} [${String(p.kind ?? '')}] ${preview(p.summary, 60)}`)
    }
    if (pendingProposals.length > 10) lines.push(`... (+${pendingProposals.length - 10} 更多待审提议)`)
    return [{ type: 'text' as const, text: lines.join('\n') }]
  },
} as const
const proposeOut = {
  ...out,
  render: (_args: unknown, value: unknown) => [
    { type: 'text' as const, text: `请将此提议告知用户，待其在画布确认：${JSON.stringify(value)}` },
  ],
  presentationMeta: (args: Fields, value: Fields) => ({
    ...strings(value, 'topicId', 'kind', 'status'),
    title: '建议新建科研对象',
    summary: preview(args.title),
    deliverable: false,
  }),
}
export function sessionTools(service:Orchestrator,b:SessionBinding,canCoordinate=false){
  if(b.presetId!=='werden-supervisor'){
    const base=[
      defineTool({name:'werden_report_to_supervisor',description:'向本次派活的小准或上级领域总控回报。提问、完成、受阻和失败会叫醒上级；普通进度只记录运行状态。',parameters:{status:{type:'string',required:true,enum:['completed','progress','blocked','failed']},summary:req,artifacts:{type:'array',items:str,required:true},question:{type:'string',description:'需要上级立刻回答的问题。普通进度不要填。'}},output:reportOut,async execute(args,exec){exec.signal.throwIfAborted();return service.report(b.sessionId,args)}}),
      defineTool({name:'werden_read_assignment',description:'读取本次派活的完整任务说明。任务卡给出 taskRead 时传入该编号。',parameters:{opId:str},output:out,async execute(args,exec){exec.signal.throwIfAborted();return service.readAssignment(b.sessionId,args.opId)}}),
    ]
    if (!canCoordinate) return base
    const subagentTarget={type:'string',required:true,description:'目标域内子分身的精确 ID，以系统提示中的可用域内子分身清单为准。'} as const
    return [
      ...base,
      defineTool({name:'werden_domain_dispatch',description:'在当前课题内向域内子分身（如探索者/审稿人）派发独立受管子会话或续派任务，对象任务须传单个真实 objectId。立即返回，无需轮询。',parameters:{presetId:subagentTarget,task:req,objectId:str,sessionId:str},output:dispatchOut,async execute(args,exec){return service.dispatch(b.sessionId,args,exec.signal)}}),
      defineTool({name:'werden_domain_send',description:'向本领域总控派出的子分身会话补充指令；若围绕某 Object 续派，请传 objectId 保持画布进度关联。',parameters:{sessionId:req,text:req,objectId:str},output:out,async execute(args,exec){exec.signal.throwIfAborted();return service.sendToSession(b.sessionId,args.sessionId,args.text,args.objectId)}}),
      defineTool({name:'werden_domain_stop',description:'叫停指定子分身，或批量叫停除胜出分支外的其余活跃子分身（如审稿通过 finish=true 时收敛）。',parameters:{sessionId:str,stopAllExceptSessionId:str},output:out,async execute(args,exec){
        exec.signal.throwIfAborted()
        if (args.sessionId) {
          await service.stopSession(b.sessionId,args.sessionId)
          return { stopped: [args.sessionId] }
        }
        return service.stopChildSessions(b.sessionId, args.stopAllExceptSessionId ? { excludeSessionId: args.stopAllExceptSessionId } : undefined)
      }}),
      defineTool({name:'werden_domain_list_children',description:'列出本领域总控派出的域内子分身会话。',parameters:{state:{type:'string',description:'可选：按状态筛选（如 active/archived）。'},limit:{type:'number',description:'可选：最多返回条数。'}},output:sessionsOut,async execute(args,exec){
        exec.signal.throwIfAborted()
        let rows=service.listChildSessions(b.sessionId).map(x=>({...x}))
        if (args.state) rows=rows.filter(x=>x.state===args.state)
        if (typeof args.limit==='number' && Number.isFinite(args.limit) && args.limit>=1) rows=rows.slice(0,Math.floor(args.limit))
        return {sessions:rows}
      }}),
    ]
  }
  return [
    defineTool({name:'delegate_agent',description:'派活给指定成员，对象任务须传单个真实 objectId。原生分身通过受管会话运行，外部底座在工作台审批后启动。立即返回运行编号。委派外部底座成员时使用，需工作台审批；派发实验时，附带 Idea 对象须先完成研究者确认的验证标准。',parameters:{agentId:targetId,task:req,topicId:str,objectId:str},output:delegateOut,async execute(args,exec){return {...await service.delegation.start({...args,parentSessionId:b.sessionId},exec.signal)}}}),
    defineTool({name:'werden_dispatch_session',description:'在当前课题启动专业会话或续派任务。对象任务每次须传当前课题的真实 objectId，一次只派一个对象。立即返回，无需轮询。新派任务或附带对象续派时使用；派发实验时，附带 Idea 对象须先完成研究者确认的验证标准。',parameters:{presetId:targetId,task:req,topicId:str,objectId:str,sessionId:str},output:dispatchOut,async execute(args,exec){return service.dispatch(b.sessionId,args,exec.signal)}}),
    defineTool({name:'werden_send_to_session',description:'给当前主管派出的会话补充指令。对已派出的子会话追问或返修时使用，不要另开新会话；若围绕某 Object 续派，务必传入 objectId 保持画布进度关联。',parameters:{sessionId:req,text:req,objectId:str},output:out,async execute(args,exec){exec.signal.throwIfAborted();return service.sendToSession(b.sessionId,args.sessionId,args.text,args.objectId)}}),
    defineTool({name:'werden_stop_session',description:'取消指定分身当前的生成。任务过时或失控时取消生成。',parameters:{sessionId:req},output:out,async execute(args,exec){exec.signal.throwIfAborted();await service.stopSession(b.sessionId,args.sessionId);return {requested:true}}}),
    defineTool({name:'werden_list_topic_sessions',description:'列出本主管可查看的科研会话。',parameters:{presetId:{type:'string',description:'可选：按分身 presetId 筛选。'},state:{type:'string',description:'可选：按会话状态筛选。'},limit:{type:'number',description:'可选：最多返回条数。'}},output:sessionsOut,async execute(args,exec){
      exec.signal.throwIfAborted()
      let rows=service.ws.listBindings().filter(x=>x.topicId===b.topicId).map(x=>({...x}))
      if (args.presetId) rows=rows.filter(x=>x.presetId===args.presetId)
      if (args.state) rows=rows.filter(x=>x.state===args.state)
      if (typeof args.limit==='number' && Number.isFinite(args.limit) && args.limit>=1) rows=rows.slice(0,Math.floor(args.limit))
      return {sessions:rows}
    }}),
    defineTool({
      name:'werden_propose_object', description:'建议在当前课题新建 Object（可同时指定挂载到的 targetQuestionId 与 relation）。提议进入画布待确认，研究者确认后才创建；此工具不写画布。',
      parameters:{ title:req, kind:{type:'string',required:true,enum:WERDEN_OBJECT_KINDS}, rationale:str, targetQuestionId:{type:'string',description:'可选：目标科学问题 id 或编号 code（如 "Q0"、"Q1"、"Q2a"；仅限科学问题图中的问题，勿传 Idea 候选 ID），采纳时自动挂载。'}, relation:{type:'string',enum:OBJECT_QUESTION_RELATIONS,description:'可选：对象与目标问题的关系，默认 validates。'} },
      output:proposeOut,
      async execute(args,exec){
        exec.signal.throwIfAborted()
        return stageCreateObjectProposal(service.ws, b, args)
      },
    }),
    defineTool({
      name:'werden_question_graph',
      description:'读取当前课题的科学问题 DAG（问题版本演进、聚焦层级、六类关系边、挂载的 Object 投影与待审 Ghost 提议）。',
      parameters:{topicId:str},
      output:questionGraphOut,
      async execute(args,exec){
        exec.signal.throwIfAborted()
        const topicId=b.topicId??args.topicId
        return JSON.parse(JSON.stringify(await service.ws.questionCanvasSnapshot(topicId)))
      },
    }),
    defineTool({
      name:'werden_question_propose',
      description:'以半自动 Ghost 提议的方式向科学问题画布提交变更（新建问题、演进版本、建立六类空间关系边、挂载已有 Object、提议新建 Object 或搁置路线），等待研究者在画布上一键采纳或存为灵感种子。挂载用 attach_object + 已存在的 objectId；新 Object 用 create_object + objectKind + objectTitle，由研究者确认后创建。构建问题骨架时，务必同时用关系边把问题连成有向图（DAG），不要只建孤立散点：fromQuestionId / toQuestionId / targetQuestionId 均支持直接填问题编号 code（如 "Q0"、"Q1"、"Q2a"）、已有问题 id 或同轮前序返回的 proposalId！新建子问题时可直接在同一条 create_question 中附带 fromQuestionId + questionRelation + edgeLabel，也可紧接着发 link_questions 连线。',
      parameters:{
        topicId:str,
        level:{type:'string',enum:['L3','L4','L5'],description:'L3 反常/跨问题挂载，L4 骨架新建/版本演进/关系连线，L5 综合交付；默认 L4。'},
        kind:{type:'string',required:true,enum:['create_question','revise_question','link_questions','attach_object','shelve_question','create_object']},
        summary:req,
        rationale:req,
        targetQuestionId:{type:'string',description:'目标问题 id 或问题编号 code（如 "Q1"）或同轮 proposalId。'},
        code:{type:'string',description:'问题编号，如 Q0（北极星）、Q1（主攻）、Q2a/Q2b（细分或权衡）、Q_pre（前置阻塞）、Q_spark（衍生灵感）。'},
        title:str,
        focusTier:{type:'string',enum:QUESTION_FOCUS_TIERS,description:'horizon（北极星大视野）、active（攻坚主线）、spark（衍生灵感种子）、shelved（已搁置）。'},
        what:str,
        why:str,
        how:str,
        progress:str,
        fromQuestionId:{type:'string',description:'关系边起点：支持已有问题 id、问题编号 code（如 "Q0"、"Q1"）或同轮前序 proposalId。create_question 附带此字段 + questionRelation 可在采纳时自动连边。'},
        toQuestionId:{type:'string',description:'关系边终点（用于 link_questions）：支持已有问题 id、问题编号 code（如 "Q2b"）或同轮 proposalId。'},
        questionRelation:{type:'string',enum:QUESTION_RELATION_KINDS,description:'问题间空间关系：generalizes（向上拔高）、decomposes（向下细分）、blocks（前置阻塞）、trades_off（指标权衡）、competes（竞争路线）、sparks（衍生灵感）。'},
        edgeLabel:{type:'string',description:'关系边上的简短中文语义标签（4-12字），如「分解为机理子题」「速度vs精度权衡」「前置工具缺失」。'},
        objectKind:{type:'string',enum:CANVAS_OBJECT_KINDS,description:'create_object 的对象类型。'},
        objectTitle:{type:'string',description:'create_object 的对象标题。'},
        objectRelation:{type:'string',enum:OBJECT_QUESTION_RELATIONS},
        objectId:{type:'string',description:'attach_object 必填：已存在且挂载在本课题的 Object id。'},
        triggerObjectId:str,
        triggerObjectTitle:str,
        triggerObjectKind:{type:'string',enum:CANVAS_OBJECT_KINDS},
      },
      output:out,
      async execute(args,exec){
        exec.signal.throwIfAborted()
        const topicId=b.topicId??args.topicId
        if(!topicId) throw new ToolArgsError(['需要 topicId（或绑定到课题会话）'])
        if(args.kind==='link_questions' && (!args.fromQuestionId || !args.toQuestionId || !args.questionRelation)){
          throw new ToolArgsError(['link_questions 需要 fromQuestionId、toQuestionId 与 questionRelation'])
        }
        if(args.kind==='revise_question'){
          if(!args.targetQuestionId) throw new ToolArgsError(['revise_question 需要 targetQuestionId'])
          if(!args.triggerObjectId || !args.triggerObjectTitle) throw new ToolArgsError(['revise_question 需要 triggerObjectId 与 triggerObjectTitle 以保证溯源'])
        }
        if(args.kind==='attach_object' && (!args.objectId || !args.targetQuestionId)){
          throw new ToolArgsError(['attach_object 需要已存在的 objectId 与 targetQuestionId；新建对象请用 create_object'])
        }
        if(args.kind==='create_object' && (!args.objectKind || !args.objectTitle)){
          throw new ToolArgsError(['create_object 需要 objectKind 与 objectTitle'])
        }
        if(args.kind==='shelve_question' && !args.targetQuestionId){
          throw new ToolArgsError(['shelve_question 需要 targetQuestionId'])
        }
        const payload:Record<string,unknown>={
          ...(args.code?{code:args.code}:{}),
          ...(args.title?{title:args.title}:{}),
          ...(args.focusTier?{focusTier:args.focusTier}:{}),
          ...(args.what?{what:args.what}:{}),
          ...(args.why?{why:args.why}:{}),
          ...(args.how?{how:args.how}:{}),
          ...(args.progress?{progress:args.progress}:{}),
          ...(args.fromQuestionId?{fromQuestionId:args.fromQuestionId}:{}),
          ...(args.toQuestionId?{toQuestionId:args.toQuestionId}:{}),
          ...(args.questionRelation?{relation:args.questionRelation}:{}),
          ...(args.edgeLabel?{label:args.edgeLabel,edgeLabel:args.edgeLabel}:{}),
          ...(args.kind==='create_object'?{kind:args.objectKind,title:args.objectTitle}:{}),
          ...(args.objectRelation?{relation:args.objectRelation}:{}),
          ...(args.objectId?{objectId:args.objectId}:{}),
          ...(args.triggerObjectId && args.triggerObjectTitle?{triggeredBy:[{objectId:args.triggerObjectId,objectTitle:args.triggerObjectTitle,objectKind:args.triggerObjectKind??'experiment'}]}:{}),
        }
        const created=service.ws.questionCanvas.createProposal({
          topicId,
          level:args.level??'L4',
          kind:args.kind,
          summary:args.summary,
          rationale:args.rationale,
          ...(args.targetQuestionId?{targetQuestionId:args.targetQuestionId}:{}),
          payload,
        })
        return {proposalId:created.id,status:created.status,summary:created.summary}
      },
    }),
  ]
}
