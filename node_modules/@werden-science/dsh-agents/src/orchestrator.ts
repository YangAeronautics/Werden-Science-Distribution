import { isSharedReader, rolePermitsTool, sharedReadNames } from './role-tools.ts'
import { Delegation } from './delegate.ts'
import { IntakeCoordinator } from './intake.ts'
import { ExternalChat } from './external-chat.ts'
import { ObjectDecisions } from './object-decisions.ts'
import { acceptedNotice, ACCEPTED_NOTICE, deliveryWire, isDeliveryKind, reportOpId, taskCard, type Admission, type DeliveryForm, type DeliveryMode } from './delivery.ts'
import { createHash, randomUUID } from 'node:crypto'
import type { ToolDefinition, ToolExecution } from '@deepseek-ai/dsh-tools'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { INTAKE_PRESET, isBuiltinPreset, type IntakeModel, type TopicSources, type AgentRevision, type SessionBinding, type DispatchRequest, type SpecialistReport, type BridgeOpen, type SessionContextContributor } from '@werden-science/dsh-contracts'
import type { WerdenWorkspaceService, CanvasNodeKind, Operation } from '@werden-science/dsh-workspace'

/** Host admission resolves when the message is in history, not when the model finishes its turn. */
export interface SessionPrompt {
  sessionId: string
  requestId: string
  mode: DeliveryMode
  form: DeliveryForm
  summary?: string
  content: { type: 'text'; text: string }[]
}
export interface SessionHost {
  create(request:{sessionId:string;cwd:string;agentPreset:string}):Promise<{sessionId:string;agentPreset?:string}>
  /** Check whether the host still has the native session behind a persisted binding. */
  available?(sessionId:string, signal:AbortSignal):Promise<boolean>
  prompt(request: SessionPrompt, signal: AbortSignal): Promise<unknown>
  /** Whether this request id is already stored, missing, or the log could not be read. */
  admit(sessionId: string, requestId: string, signal: AbortSignal): Promise<Admission>
  cancel(request:{sessionId:string}):unknown
  /** Optional for ordinary dispatch; mandatory for consent-bound intake. */
  confirmModel?(model: IntakeModel, signal: AbortSignal): Promise<boolean>
}
export interface SpecialistDomain {
  presetId: string
  nodeKind: CanvasNodeKind | 'survey'
  promptSection: string
  tools: readonly (ToolDefinition & {
    /** Read-only check on the selected tool. Throw an actionable error before asking for approval. */
    validateBeforeApproval?(call: ToolExecution): Promise<void>
  })[]
  skills: readonly unknown[]
  /** Optional add-on; disabling it does not disable the base specialist. */
  extendsPreset?: string
  toolOwners?: ReadonlyMap<string, readonly string[]>
  /** Optional whitelist of subagent-mode preset IDs this domain coordinator may dispatch within the same topic (depth <= 2). */
  delegatablePresets?: readonly string[]
}
/** A host-side contributor whose tools are concrete DSH tool definitions. */
export type ContextContributor = SessionContextContributor<ToolDefinition>
const SUP = 'werden-supervisor'
const EXPERIMENT_PRESET = 'werden-experiment'
const CRITERIA_BLOCKER_TEXT: Readonly<Record<string, string>> = {
  'missing-criteria': '尚未制定验证标准（数据集 / 评测指标 / 训练方法）',
  'incomplete-criteria': '验证标准未填齐（数据集 / 评测指标 / 训练方法）',
  'unconfirmed-criteria': '验证标准尚未经研究者确认',
}
function fail(code:string,message:string):never {throw new HarnessError(message,code)}
export function nativePresetId(id:string) {
  // Retain identities used by pre-hub DSH transcripts. Reserve the hash namespace for other logical IDs.
  if (/^werden-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) && !id.startsWith('werden-hub-id-')) return id
  return `werden-hub-id-${createHash('sha256').update(id).digest('hex')}`
}
const kinds:Record<string,CanvasNodeKind> = {'werden-literature':'literature','werden-math':'idea','werden-math-explorer':'idea','werden-math-referee':'idea','werden-ideation':'idea','werden-experiment':'experiment','werden-figures':'figure','werden-manuscript':'manuscript','werden-patent':'patent','werden-presentation':'presentation'}
export class Orchestrator {
  readonly delegation=new Delegation(this)
  prepareCustomPreset?: (spec:AgentRevision)=>Promise<void>
  pinned(b:SessionBinding) {
    if (!b.agentRevision) fail('AGENT_REVISION_MISSING','会话缺少固定的成员修订')
    return this.ws.agents.get(b.presetId,b.agentRevision) ?? fail('AGENT_REVISION_MISSING','会话绑定的成员修订不可用')
  }
  private head(id:string) {
    if (id === INTAKE_PRESET) fail('DISPATCH_SCOPE','内部整理身份只能用于本次授权任务')
    const spec=this.ws.agents.get(id)
    if (!spec || spec.archived) fail('AGENT_UNAVAILABLE','成员不存在或已归档')
    return spec
  }
  domainFor(spec:AgentRevision):SpecialistDomain {
    const base=spec.baseBuiltinId ?? spec.id
    if (spec.id === INTAKE_PRESET || base === INTAKE_PRESET) fail('DISPATCH_SCOPE','内部整理任务不接入团队能力')
    const selected=spec.plugins.map(id=>this.domains.get(id) ?? fail('SPECIALIST_DISABLED',`板块未启用：${id}`))
    const baseDomain=spec.plugins.includes(base) ? undefined : this.domains.get(base)
    const domains=baseDomain ? [...selected, baseDomain] : selected
    for (const addon of this.domains.values()) {
      if (addon.extendsPreset === base && !domains.includes(addon)) domains.push(addon)
    }
    const seenTools=new Set<string>()
    const toolOwners=new Map<string, string[]>()
    const tools:ToolDefinition[]=[]
    for (const domain of domains) {
      for (const tool of domain.tools) {
        if (!rolePermitsTool(spec, tool.name)) continue
        const owners=toolOwners.get(tool.name)
        if (owners) {
          if (!owners.includes(domain.presetId)) owners.push(domain.presetId)
        } else {
          toolOwners.set(tool.name, [domain.presetId])
        }
        if (seenTools.has(tool.name)) continue
        seenTools.add(tool.name)
        tools.push(tool)
      }
    }
    if (isSharedReader() && this.sharedReads.size) {
      for (const [name, tool] of this.sharedReads) {
        if (!seenTools.has(name)) tools.push(tool)
        const owners = toolOwners.get(name) ?? []
        if (!owners.includes('werden-literature')) owners.push('werden-literature')
        toolOwners.set(name, owners)
      }
    }
    const promptSection=[...new Set(domains.map(domain=>domain.promptSection.trim()).filter(Boolean))].join('\n\n')
    // Keep the domain description intact; grants are computed separately for each coordinator.
    const delegatablePresets=[...new Set(domains.flatMap(domain=>domain.delegatablePresets ?? []))]
    const seenSkills=new Set<string>()
    const skills:unknown[]=[]
    for (const domain of domains) {
      for (const skill of domain.skills) {
        const key=skill && typeof skill==='object' && 'name' in skill && typeof (skill as {name?:unknown}).name==='string' ? (skill as {name:string}).name : ''
        if (key) {
          if (seenSkills.has(key)) continue
          seenSkills.add(key)
        }
        skills.push(skill)
      }
    }
    return {
      presetId:spec.id,
      nodeKind:this.domains.get(base)?.nodeKind ?? kinds[base] ?? 'idea',
      promptSection,
      tools,
      skills,
      toolOwners,
      ...(delegatablePresets.length ? { delegatablePresets } : {}),
    }
  }
  private sharedReads = new Map<string, ToolDefinition>()
  registerSharedReadTools(tools: readonly ToolDefinition[]) {
    const batch = new Map<string, ToolDefinition>()
    for (const tool of tools) {
      if (!sharedReadNames.has(tool.name)) fail('NOT_SHARED_READ_TOOL', `不可共享的工具：${tool.name}`)
      if (batch.has(tool.name) || this.sharedReads.has(tool.name)) fail('SHARED_TOOL_EXISTS', `共享工具已经注册：${tool.name}`)
      batch.set(tool.name, tool)
    }
    for (const [name, tool] of batch) this.sharedReads.set(name, tool)
    for (const listener of this.domainListeners) listener()
    let active = true
    return () => {
      if (!active) return
      active = false
      for (const name of batch.keys()) this.sharedReads.delete(name)
      for (const listener of this.domainListeners) listener()
    }
  }
  /** Managed sessions without a domain package still receive the live shared reads; duplicates are skipped. */
  sharedReadToolsFor(domainTools: readonly ToolDefinition[]): ToolDefinition[] {
    const taken = new Set(domainTools.map(tool => tool.name))
    return [...this.sharedReads].filter(([name]) => !taken.has(name)).map(([, tool]) => tool)
  }
  /** Shared reads stay owned by the literature domain so a capability override still applies. */
  sharedReadOwner(): string { return 'werden-literature' }
  private domains = new Map<string,SpecialistDomain>()
  private domainListeners = new Set<() => void>()
  private contributors = new Map<string,ContextContributor>()
  private running: Promise<void>|undefined
  private timer: ReturnType<typeof setTimeout>|undefined
  private lifetime = new AbortController()
  readonly externalChat: ExternalChat
  readonly objectDecisions: ObjectDecisions
  readonly intake: IntakeCoordinator
  constructor(readonly ws: WerdenWorkspaceService, readonly host: SessionHost, sources?: () => TopicSources | undefined) {
    this.objectDecisions = new ObjectDecisions(this, this.lifetime.signal)
    this.externalChat = new ExternalChat(ws)
    this.intake = new IntakeCoordinator(ws, host, sources)
  }
  registerSpecialistDomain(domain:SpecialistDomain) {
    if(this.domains.has(domain.presetId)) fail('DOMAIN_EXISTS','板块已经注册')
    this.domains.set(domain.presetId,domain)
    for (const listener of this.domainListeners) listener()
    let active = true
    return () => {if(active && this.domains.get(domain.presetId)===domain){active = false; this.domains.delete(domain.presetId); for (const listener of this.domainListeners) listener()}}
  }
  onDomainsChanged(listener: () => void): () => void {
    this.domainListeners.add(listener)
    return () => { this.domainListeners.delete(listener) }
  }
  listDomains(){return [...this.domains.values()]}
  /**
   * Optional plugins add per-turn context and guarded tools to every Werden session through this seam.
   * Listeners shared with domains re-decorate live sessions; the returned disposer is idempotent.
   */
  registerContextContributor(contributor:ContextContributor) {
    if(!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(contributor.id)) fail('INVALID_CONTRIBUTOR','上下文贡献者 ID 无效')
    if(this.contributors.has(contributor.id)) fail('CONTRIBUTOR_EXISTS','上下文贡献者已经注册')
    this.contributors.set(contributor.id,contributor)
    for (const listener of this.domainListeners) listener()
    let active = true
    return () => {if(active && this.contributors.get(contributor.id)===contributor){active = false; this.contributors.delete(contributor.id); for (const listener of this.domainListeners) listener()}}
  }
  listContextContributors(){return [...this.contributors.values()].sort((a,b)=>a.order-b.order || a.id.localeCompare(b.id))}
  canCoordinate(binding: SessionBinding): boolean {
    return binding.presetId!==INTAKE_PRESET && binding.presetId!==SUP && this.ws.agents.getHierarchy(binding.presetId)?.depth===1 &&
      this.ws.agents.get(binding.presetId)?.mode!=='subagent' && this.pinned(binding).mode!=='subagent' &&
      (!binding.parentSessionId || this.ws.getBinding(binding.parentSessionId)?.presetId===SUP)
  }
  /** Resolve current dispatch authority separately from pinned execution instructions. */
  domainChildren(binding: SessionBinding): AgentRevision[] {
    if(!this.canCoordinate(binding)) return []
    const owner=this.ws.agents.get(binding.presetId)
    if (!owner || owner.archived || owner.mode==='subagent') return []
    this.domainFor(this.pinned(binding))
    const legacyDeclared=new Set(this.domains.get(owner.id)?.delegatablePresets ?? [])
    const disabled=new Set(owner.hierarchy?.disabledDelegatableAgentIds ?? [])
    const domainAvailable=(member:AgentRevision)=>{
      if(member.plugins.some(plugin=>!this.domains.has(plugin))) return false
      // Custom subagents may run without a domain. Builtin reviewers need at least one
      // provider, which may be an addon when the base plugin is disabled.
      if(member.kind!=='builtin' || member.plugins.length || this.domains.has(member.id)) return true
      return [...this.domains.values()].some(domain=>domain.extendsPreset===member.id)
    }
    return this.ws.agents.list().filter(member=>{
      if(member.mode!=='subagent' || member.runtime!=='dsh-native' || disabled.has(member.id) ||
          !domainAvailable(member)) return false
      const placement=this.ws.agents.getHierarchy(member.id)
      if(placement?.depth===2) return this.ws.agents.permitsChild(owner, member)
      // Compatibility for a code-registered domain with pre-hierarchy subagents.
      return placement?.depth===1 && legacyDeclared.has(member.id)
    })
  }
  dispatchScope(id:string, targetPresetId?:string) {
    const binding=this.ws.getBinding(id)
    if(binding?.state!=='active') fail('NOT_SUPERVISOR','仅限受管且已激活的主管或领域总控')
    if(binding.presetId===SUP) {
      if(targetPresetId!==undefined) this.assertRootTarget(targetPresetId)
      return binding
    }
    if(!this.canCoordinate(binding)) {
      fail('NOT_SUPERVISOR','仅限受管主管或领域总控')
    }
    if(targetPresetId!==undefined && !this.domainChildren(binding).some(member=>member.id===targetPresetId)) {
      fail('DISPATCH_SCOPE',`当前领域总控无权派发 ${targetPresetId}`)
    }
    return binding
  }
  assertRootTarget(id:string) {
    const spec=this.head(id)
    if(this.ws.agents.getHierarchy(id)?.depth!==1 || spec.mode==='subagent') {
      fail('DISPATCH_SCOPE','课题总控只能派发顶层成员')
    }
  }
  private child(parent:string,id:string){this.dispatchScope(parent); const b=this.ws.getBinding(id);if(!b||b.state==='archived'||b.parentSessionId!==parent)fail('SESSION_SCOPE','不是本主管的分身');return b}
  private readonly opening = new Map<string, Promise<SessionBinding>>()
  private materialize(b:SessionBinding) {
    const existing = this.opening.get(b.sessionId)
    if (existing) return existing
    const opening = this.createBoundSession(b).finally(() => this.opening.delete(b.sessionId))
    this.opening.set(b.sessionId, opening)
    return opening
  }
  private async ensureHostSession(b:SessionBinding, signal?:AbortSignal):Promise<SessionBinding> {
    if (b.state === 'pending' || !this.host.available) return b.state === 'pending' ? this.materialize(b) : b
    signal?.throwIfAborted()
    const available = await this.host.available(b.sessionId, signal ?? this.lifetime.signal)
    signal?.throwIfAborted()
    if (available) return b
    const spec = this.pinned(b)
    if (spec.runtime !== 'dsh-native') fail('EXTERNAL_RUNTIME_REQUIRED','当前成员需要外部底座运行')
    const agentPreset = nativePresetId(spec.id)
    const created = await this.host.create({ sessionId:b.sessionId, cwd:this.ws.dataRoot, agentPreset })
    if (created.sessionId !== b.sessionId || created.agentPreset !== agentPreset) fail('SESSION_MISMATCH','宿主未恢复指定的科研会话')
    return b
  }
  private async createBoundSession(b:SessionBinding) {
    this.lifetime.signal.throwIfAborted()
    // A pending row is the only one still waiting on host.create. Active and legacy rows already exist.
    if (b.state !== 'pending') return b
    const spec=this.pinned(b)
    if(spec.runtime!=='dsh-native') fail('EXTERNAL_RUNTIME_REQUIRED','此成员须经外部底座运行')
    if(!isBuiltinPreset(spec.id)) {
      if(!this.prepareCustomPreset) fail('PRESET_UNAVAILABLE','自定义预设注册服务不可用')
      await this.prepareCustomPreset(spec)
    }
    const agentPreset=nativePresetId(spec.id)
    const row=await this.host.create({sessionId:b.sessionId,cwd:this.ws.dataRoot,agentPreset})
    if(row.sessionId!==b.sessionId || row.agentPreset!==agentPreset) fail('SESSION_MISMATCH','宿主未采用预铸的会话或指定预设')
    return this.ws.activateBinding(b.sessionId)
  }
  /** Prefer the most recently active conversation in this topic and preset. */
  private mostRecent(rows: SessionBinding[]) {
    if (rows.length < 2) return rows[0]
    const candidates = new Map(rows.map(row => [row.sessionId, row]))
    // Traverse the persisted journal newest-first in bounded pages; even legacy bindings
    // have a session-bound entry. No dependency on a live agent after a host restart.
    for (let end = this.ws.latestEventSeq(); end > 0;) {
      const start = Math.max(0, end - 250)
      for (const event of this.ws.eventsSince(start, end - start).reverse()) {
        if (!['session-bound','session-activated','session-message','session-status','session-delta','specialist-report','external-chat-updated'].includes(event.type)) continue
        const row = candidates.get(String(event.payload.sessionId))
        if (row) return row
      }
      end = start
    }
    return rows.at(-1)
  }
  async ensureSession(input: BridgeOpen, signal?:AbortSignal){
    signal?.throwIfAborted()
    const {presetId,topicId}=input
    if(input.sessionId){
      const b=this.ws.getBinding(input.sessionId)
      if(!b||b.presetId===INTAKE_PRESET||b.state==='archived'||input.fresh || presetId!==undefined && b.presetId!==presetId || topicId!==undefined && b.topicId!==topicId) fail('SESSION_SCOPE','未绑定此会话')
      return this.ensureHostSession(b, signal)
    }
    if(!presetId)fail('PRESET_REQUIRED','请指定成员')
    if(!topicId)fail('TOPIC_REQUIRED','请先创建或选择课题')
    const spec=this.head(presetId)
    if(this.ws.agents.getHierarchy(presetId)?.depth===2 || spec.mode==='subagent') {
      fail('DISPATCH_SCOPE','子分身需要由上级派发，不能作为独立会话打开')
    }
    const allowFresh = input.fresh === true && presetId !== SUP
    const candidates=this.ws.listBindings().filter(b=>b.state!=='archived'&&b.presetId===presetId&&b.topicId===topicId)
    const activeRunSessionIds=new Set(
      (this.ws.runs?.listActive?.() ?? [])
        .map(run=>run.sessionId)
        .filter((id): id is string => typeof id === 'string' && id.length > 0),
    )
    const runningCandidates=candidates.filter(b=>activeRunSessionIds.has(b.sessionId))
    const admitted = candidates.filter(b=>b.state!=='pending')
    const old = !allowFresh && (
      runningCandidates.length
        ? this.mostRecent(runningCandidates)
        : this.mostRecent(admitted.length ? admitted : candidates)
    )
    if(old) return this.ensureHostSession(old, signal)
    this.domainFor(spec)
    if(spec.runtime!=='dsh-native') {
      if (!this.externalChat.supports(spec.runtime)) fail('EXTERNAL_RUNTIME_REQUIRED','此成员须经外部底座运行，当前宿主未启用外部直聊')
      await this.externalChat.require(spec, signal)
      signal?.throwIfAborted()
      return this.ws.transaction(() => {
        if (this.head(presetId).revision !== spec.revision) fail('VERSION_CONFLICT', '成员已更新，请重新打开会话')
        const previous = !allowFresh && this.mostRecent(this.ws.listBindings().filter(row =>
          row.presetId===presetId && row.topicId===topicId && row.runtime===spec.runtime && row.state==='active' && !row.parentSessionId,
        ))
        return previous || this.ws.bindSession({sessionId:randomUUID(),state:'active',topicId,presetId,title:spec.name})
      })
    }
    const b=this.ws.bindSession({sessionId:randomUUID(),state:'pending',topicId,presetId,title:spec.name}, {fresh:allowFresh})
    try {
      return await this.materialize(b)
    } catch (error) {
      const pending = this.ws.getBinding(b.sessionId)
      if (pending?.state === 'pending') this.ws.archiveBinding(b.sessionId, pending.revision ?? 0)
      throw error
    }
  }
  assertExperimentDispatchAllowed(spec: Pick<AgentRevision, 'id' | 'baseBuiltinId'>, objectId: string | null | undefined) {
    if (!objectId || (spec.id !== EXPERIMENT_PRESET && spec.baseBuiltinId !== EXPERIMENT_PRESET)) return
    const state = this.ws.objects.ideaDispatchState(objectId)
    if (!state || state.dispatchable) return
    const reason = state.criteriaBlocker
      ? (CRITERIA_BLOCKER_TEXT[state.criteriaBlocker] ?? '验证标准尚未锁定')
      : '尚未选定要验证的猜想'
    fail('HYPOTHESIS_CRITERIA_UNCONFIRMED', `无法派发实验：${reason}。请先由构想智能体起草并经研究者在对话中确认验证标准（数据集、评测指标、训练方法）后再派发实验。`)
  }
  dispatch(parent:string, request:DispatchRequest, signal?:AbortSignal){
    signal?.throwIfAborted(); const caller=this.dispatchScope(parent,request.presetId)
    const topicId=caller.topicId
    if(request.topicId!==undefined && topicId!==request.topicId)fail('TOPIC_REQUIRED','派活需要当前课题')
    if(!request.task.trim())fail('EMPTY_TASK','任务不能为空')
    return this.ws.transaction(()=>{
      const existing=request.sessionId?this.child(parent,request.sessionId):undefined
      if(existing && (existing.topicId!==topicId||existing.presetId!==request.presetId))fail('SESSION_SCOPE','现有会话绑定不符')
      const spec=existing ? this.pinned(existing) : this.head(request.presetId)
      if(spec.runtime!=='dsh-native') fail('EXTERNAL_RUNTIME_REQUIRED','此成员须经外部底座运行')
      if(caller.presetId!==SUP && spec.mode!=='subagent') fail('DISPATCH_SCOPE','领域总控仅可派发子分身（subagent）预设')
      this.domainFor(spec)
      const objectId=request.objectId??null
      const object=objectId===null?undefined:this.ws.topicObjectSnapshot(topicId).objects.find(row=>row.objectId===objectId)
      if(objectId!==null&&!object)fail('OBJECT_SCOPE','科研对象须挂载在当前课题')
      this.assertExperimentDispatchAllowed(spec, objectId)
      const sessionId=existing?.sessionId??randomUUID(),opId=randomUUID()
      if(!existing)this.ws.bindSession({sessionId,topicId,state:'pending',presetId:spec.id,parentSessionId:parent,title:spec.name})
      const objectContext=object&&objectId!==null ? {objectId,objectAddress:`werden:${object.kind}/${objectId}`} : {}
      this.ws.enqueue({opId,kind:existing?'delivery':'launch',payload:{sessionId,...objectContext,text:request.task,parent}})
      this.ws.afterCommit(()=>this.wake());return {objectId,sessionId,opId,status:'dispatched' as const}
    })
  }
  sendToSession(parent:string,id:string,text:string,objectId?:string){
    const binding=this.child(parent,id)
    const topicObjects=this.ws.topicObjectSnapshot(binding.topicId).objects
    let target=objectId!==undefined ? topicObjects.find(row=>row.objectId===objectId) : undefined
    if(objectId!==undefined&&!target)fail('OBJECT_SCOPE','科研对象须挂载在当前课题')
    if(!target&&objectId===undefined){
      const mentioned=topicObjects.filter(row=>text.includes(row.objectId))
      if(mentioned.length===1)target=mentioned[0]
    }
    const objectContext=target ? {objectId:target.objectId,objectAddress:`werden:${target.kind}/${target.objectId}`} : {}
    const opId=randomUUID()
    this.ws.enqueue({opId,kind:'delivery',payload:{sessionId:id,...objectContext,text,parent}})
    this.wake()
    return {opId,...(target?{objectId:target.objectId}:{})}
  }
  stopSession(parent:string,id:string){this.child(parent,id);return this.host.cancel({sessionId:id})}
  listChildSessions(parent:string){
    this.dispatchScope(parent)
    return this.ws.listBindings().filter(b=>b.state!=='archived'&&b.parentSessionId===parent)
  }
  async stopChildSessions(parent:string, options?:{excludeSessionId?:string;presetIds?:readonly string[]}){
    this.dispatchScope(parent)
    const exclude=options?.excludeSessionId
    const presetSet=options?.presetIds?.length ? new Set(options.presetIds) : undefined
    const targets=this.ws.listBindings().filter(b=>
      b.state!=='archived' && b.parentSessionId===parent && b.sessionId!==exclude && (!presetSet || presetSet.has(b.presetId)),
    )
    const stopped:string[]=[]
    for (const target of targets) {
      await this.host.cancel({sessionId:target.sessionId})
      stopped.push(target.sessionId)
    }
    return { stopped }
  }
  readAssignment(sessionId: string, opId?: string) {
    const binding = this.ws.getBinding(sessionId)
    if (!binding || binding.state === 'archived' || binding.presetId === SUP) fail('SESSION_SCOPE', '只有受派分身可以读取任务说明')
    const direct = opId ? this.ws.getOperation(opId) : undefined
    const op = direct && direct.kind === 'launch' && direct.payload.sessionId === sessionId
      ? direct
      : this.ws.listOperations().find(item => item.kind === 'launch' && item.payload.sessionId === sessionId)
    if (!op || op.kind !== 'launch' || op.payload.sessionId !== sessionId || typeof op.payload.text !== 'string') fail('ASSIGNMENT_NOT_FOUND', '没有可读取的派活说明')
    return { opId: op.opId, text: op.payload.text }
  }
  report(id:string,report:SpecialistReport){const b=this.ws.getBinding(id);if(!b?.parentSessionId||b.state==='archived')fail('NO_ASSIGNMENT','当前会话没有主管派活');return this.ws.transaction(()=>{
    const question = report.question?.trim()
    const normalized: SpecialistReport = { status: report.status, summary: report.summary, artifacts: report.artifacts, ...(question ? { question } : {}) }
    this.delegation.noteNative(id,normalized.status,normalized.summary)
    this.ws.appendEvent('specialist-report',{sessionId:id,...normalized})
    const opId = reportOpId(id, normalized)
    if (!opId) return { relayed: false as const }
    const text = JSON.stringify({ ...normalized, sourceSessionId: id })
    const op = this.ws.enqueue({ opId, kind: 'relay', payload: { sessionId: b.parentSessionId, source: id, text } })
    if (op.status === 'pending') this.ws.afterCommit(() => this.wake())
    const delivered = op.status === 'pending' || op.status === 'dispatching' || op.status === 'completed'
    return { opId: op.opId, status: op.status, relayed: delivered }
  })}
  async reconcile(){
    for(const op of this.ws.listOperations()){
      if(op.status!=='needs-confirmation'||!isDeliveryKind(op.kind))continue
      const id=String(op.payload.sessionId)
      let admission: Admission
      try{admission=await this.host.admit(id,op.opId,this.lifetime.signal)}
      catch(error){this.ws.appendEvent('delivery-check-unavailable',{sessionId:id,opId:op.opId,reason:error instanceof Error?error.message:String(error)});continue}
      if(admission==='present')this.finishAdmission(op,'needs-confirmation')
      else if(admission==='absent' && op.result?.reason==='not-sent'){this.ws.transition(op.opId,'needs-confirmation','pending',{reason:'not-sent'});this.wake()}
      else if(admission==='absent')this.ws.transaction(()=>{this.ws.transition(op.opId,'needs-confirmation','failed',{reason:'not-in-history'});if(op.kind==='launch')this.delegation.nativeLaunchFailed(id)})
    }
  }
  wake(delay=0){
    if(this.lifetime.signal.aborted)return
    if(this.timer && delay>0)return
    clearTimeout(this.timer)
    this.timer=setTimeout(()=>{this.timer=undefined;void this.drain().catch(e=>process.emitWarning(String(e)))},delay)
  }
  drain():Promise<void>{if(!this.running)this.running=this.consume().finally(()=>{this.running=undefined});return this.running}
  private async consume(){while(!this.lifetime.signal.aborted){const blocked=new Set<string>();const op=this.ws.listOperations().find(item=>{
    if(!isDeliveryKind(item.kind))return false
    const id=String(item.payload.sessionId); if(item.status==='needs-confirmation'||item.status==='dispatching'||item.status==='pending'&&item.nextAttemptAt>Date.now())blocked.add(id)
    return item.status==='pending'&&!blocked.has(id)
  });if(!op){
      const now=Date.now();const waiting=this.ws.listOperations().filter(x=>x.status==='pending'&&x.nextAttemptAt>now)
      if(waiting.length)this.wake(Math.min(...waiting.map(x=>x.nextAttemptAt))-now)
      return
    }await this.deliver(op)}}
  private outbound(op: Operation, binding: SessionBinding): { text: string; form: DeliveryForm; mode: DeliveryMode; summary?: string } {
    if (!isDeliveryKind(op.kind)) fail('SESSION_SCOPE', '未知投递')
    const wire = deliveryWire(op.kind)
    const objectAddress = typeof op.payload.objectAddress === 'string' ? op.payload.objectAddress : undefined
    if (op.kind === 'launch') {
      return {
        text: taskCard({
          sessionId: binding.sessionId,
          ...(objectAddress ? { objectAddress } : {}),
          ...(typeof op.payload.objectId === 'string' ? { objectId: op.payload.objectId } : {}),
          title: binding.title,
          task: String(op.payload.text ?? ''),
          opId: op.opId,
        }),
        form: wire.form,
        mode: wire.mode,
      }
    }
    const summary = typeof op.payload.summary === 'string' ? op.payload.summary : undefined
    const text = String(op.payload.text ?? '')
    const objectLabel = typeof op.payload.objectId === 'string' ? `\nobjectId: ${op.payload.objectId}` : ''
    return { text: objectAddress ? `${text}\n\n@Object ${objectAddress}${objectLabel}` : text, form: wire.form, mode: wire.mode, ...(summary ? { summary } : {}) }
  }
  /** Complete the delivery and, for a launch, record the accepted notice in the same transaction. */
  private finishAdmission(op: Operation, from: 'dispatching' | 'needs-confirmation') {
    const sessionId = String(op.payload.sessionId)
    this.ws.transaction(() => {
      this.ws.transition(op.opId, from, 'completed')
      if (op.kind !== 'launch') return
      const binding = this.ws.getBinding(sessionId)
      const parent = binding?.parentSessionId
      if (!parent) return
      this.ws.enqueue({
        opId: `accepted:${binding.sessionId}`,
        kind: 'notice',
        payload: { sessionId: parent, source: binding.sessionId, text: acceptedNotice(binding.sessionId), summary: ACCEPTED_NOTICE },
      })
    })
    this.wake()
  }
  private mark(op: Operation, sessionId: string, to: 'pending' | 'needs-confirmation' | 'failed', error?: unknown, code = '', reason?: string) {
    const message = error instanceof Error ? error.message : error === undefined ? '' : String(error)
    this.ws.transaction(() => {
      this.ws.transition(op.opId, 'dispatching', to, { ...(reason ? { reason } : {}), code, message })
      if (op.kind === 'launch' && to === 'failed') this.delegation.nativeLaunchFailed(sessionId)
    })
  }
  /** The inbox write has not happened. Retry later; a later absent read must not fail the launch. */
  private deferUnsent(op: Operation, error?: unknown, code = '') {
    this.mark(op, String(op.payload.sessionId), 'pending', error, code, 'not-sent')
  }
  private async deliver(op: Operation) {
    const id = String(op.payload.sessionId)
    const binding = this.ws.getBinding(id)
    this.ws.transition(op.opId, 'pending', 'dispatching')
    let phase: 'prepare' | 'check' | 'send' = 'prepare'
    try {
      if (!binding || binding.state === 'archived') fail('SESSION_SCOPE', '会话不存在或已归档')
      if (!isDeliveryKind(op.kind)) fail('SESSION_SCOPE', '未知投递')
      this.domainFor(this.pinned(binding))
      if (typeof op.payload.objectId === 'string') this.ws.ensureReservedObject(op.payload.objectId)
      if (op.kind === 'launch') await this.materialize(binding)
      this.lifetime.signal.throwIfAborted()
      phase = 'check'
      const before = await this.host.admit(id, op.opId, this.lifetime.signal)
      if (before === 'present') { this.finishAdmission(op, 'dispatching'); return }
      if (before === 'unreadable') { this.deferUnsent(op); return }
      const message = this.outbound(op, binding)
      await this.host.prompt({
        sessionId: id,
        requestId: op.opId,
        mode: message.mode,
        form: message.form,
        ...(message.summary ? { summary: message.summary } : {}),
        content: [{ type: 'text', text: message.text }],
      }, this.lifetime.signal)
      phase = 'send'
      this.finishAdmission(op, 'dispatching')
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : ''
      // These host errors reject before inbox admission. Retry five times, then fail.
      const transient = code === 'session/agent-busy' || code === 'session/writer-held'
      if (transient) {
        if (op.attempts < 5) this.deferUnsent(op, error, code)
        else this.mark(op, id, 'failed', error, code)
        return
      }
      const wrote = phase === 'send' || code === 'DELIVERY_UNCERTAIN'
      let after: Admission = 'unreadable'
      try { after = await this.host.admit(id, op.opId, this.lifetime.signal) } catch { after = 'unreadable' }
      // A failed flush still leaves the message in this process's inbox. That is not a durable receipt.
      if (code === 'DELIVERY_UNCERTAIN') {
        this.mark(op, id, after === 'absent' ? 'failed' : 'needs-confirmation', error, code)
        return
      }
      if (after === 'present') { this.finishAdmission(op, 'dispatching'); return }
      if (!wrote) { this.deferUnsent(op, error, code); return }
      if (after === 'unreadable') { this.mark(op, id, 'needs-confirmation', error, code); return }
      this.mark(op, id, 'failed', error, code)
    }
  }
  async dispose(){clearTimeout(this.timer);this.lifetime.abort();await this.objectDecisions.dispose();await this.intake.dispose();await this.externalChat.dispose();await this.delegation.dispose();await this.running;await Promise.allSettled(this.opening.values());this.sharedReads.clear();this.domains.clear();this.contributors.clear()}
}
