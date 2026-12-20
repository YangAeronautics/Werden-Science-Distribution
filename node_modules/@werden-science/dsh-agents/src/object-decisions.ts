import { HarnessError } from '@deepseek-ai/dsh-error'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import type {
  ExperimentReportResult, ObjectDecisionAction, ObjectDecisionAnswer, ObjectDecisionProposal,
  ObjectDecisionReceipt, ObjectDecisionRecord, ObjectDecisionTakeover, SessionBinding,
} from '@werden-science/dsh-contracts'
import { revisionPolicy } from './decorate.ts'
import type { Orchestrator } from './orchestrator.ts'

const actions = {
  'idea-winner': { preset: 'werden-ideation', kind: 'idea', tool: 'werden_idea_commit_winners', title: '选定胜出构想' },
  'idea-criteria': { preset: 'werden-ideation', kind: 'idea', tool: 'werden_idea_confirm_criteria', title: '确认验证标准' },
  'survey-gap': { preset: 'werden-literature', kind: 'survey', tool: 'werden_survey_confirm_gap', title: '确认研究空白' },
  'manuscript-meaning': { preset: 'werden-manuscript', kind: 'manuscript', tool: 'werden_manuscript_resolve_meaning_diffs', title: '复核稿件含义改动' },
  'experiment-report': { preset: 'werden-experiment', kind: 'experiment', tool: 'werden_experiment_propose_report', title: '复核实验报告变更' },
} as const

type Authority = (sessionId: string, signal: AbortSignal, record?: ObjectDecisionRecord) => Promise<string | null>
type ReportHandler = (id: string, topicId: string, input: unknown, signal: AbortSignal) => Promise<ExperimentReportResult>
interface DecisionHandler {
  readonly toolName: string
  readonly apply: (record: ObjectDecisionRecord, signal: AbortSignal, verify: () => void) => Promise<{ draftRevision: number; reason?: string }>
  readonly report?: ReportHandler
  readonly visible?: (record: ObjectDecisionRecord) => boolean
}
type Registered = { handler: DecisionHandler; lifetime: AbortController }
function fail(code: string, message: string): never { throw new HarnessError(message, code) }
function forbidden(): never { return fail('DECISION_FORBIDDEN', '当前会话、角色或授权不允许此决定') }
function conflict(): never { return fail('VERSION_CONFLICT', '对象版本、原文或来源已经变化，请重新提议') }
function receipt(row: ObjectDecisionRecord): ObjectDecisionReceipt {
  const { id, sessionId, topicId, objectId, status, draftRevision, reason } = row
  return { id, sessionId, topicId, objectId, status, ...(draftRevision === undefined ? {} : { draftRevision }), ...(reason ? { reason } : {}) }
}

// rc.5 dsh-tools/src/batch.ts:247 and pipeline.ts:457. A nested execution has its own
// approval callId, but only its enclosing root call commits a tool/call and tool/result.
function toolAdmission(exec: ToolRunContext, sessionId: string, tool: string, requiresAsk: boolean): NonNullable<ObjectDecisionRecord['toolCall']> {
  exec.signal.throwIfAborted()
  if (exec.name !== tool || !exec.callId || !exec.rootCallId || exec.agent?.id !== sessionId) forbidden()
  const events = exec.agent.session.snapshotEvents() as readonly { type: string; seq: number; data: Record<string, unknown> }[]
  const turn = events.findLast(event => event.type === 'turn/start')
  const root = events.findLast(event => event.type === 'tool/call' && event.data.callId === exec.rootCallId)
  if (!turn || !root || !Number.isSafeInteger(root.seq) || !Number.isSafeInteger(turn.seq) || root.seq <= turn.seq ||
      root.data.turn !== turn.data.turn || (exec.callId === exec.rootCallId ? root.data.name !== tool : !exec.parent)) forbidden()
  const asks = new Set<string>()
  let approvalId: string | undefined
  for (const { type, data, seq } of events) {
    if (seq <= root.seq) continue
    if (type === 'turn/end' || type === 'turn/error') forbidden()
    if (type === 'tool/result' && (data.message as { source?: { callId?: string } })?.source?.callId === exec.rootCallId) forbidden()
    if (type === 'approval/asked' && data.callId === exec.callId) {
      if (data.toolName !== tool || typeof data.id !== 'string' || !data.id) forbidden()
      asks.add(data.id)
    }
    if (type === 'approval/decided' && typeof data.id === 'string' && asks.has(data.id)) {
      if (data.outcome !== 'allowed-once') forbidden()
      asks.delete(data.id)
      approvalId = data.id
    }
  }
  if (asks.size || (requiresAsk && !approvalId)) forbidden()
  return { id: exec.callId, rootCallId: exec.rootCallId, seq: root.seq, turnSeq: turn.seq, ...(approvalId ? { approvalId } : {}) }
}

/** No approval tool is registered. Only an authenticated browser route can answer an existing proposal. */
export class ObjectDecisions {
  private readonly handlers = new Map<ObjectDecisionAction, Registered>()
  private readonly active = new Set<{ sessionId: string; controller: AbortController }>()
  private readonly inFlight = new Set<Promise<ObjectDecisionReceipt>>()
  private authority: Authority | undefined
  constructor(private readonly agents: Orchestrator, private readonly signal: AbortSignal) {}
  private get ws() { return this.agents.ws }

  /** Installed by the authenticated bridge, not by a domain or model. Missing host evidence fails closed. */
  attachAuthority(authority: Authority) {
    this.signal.throwIfAborted()
    if (this.authority) fail('DECISION_AUTHORITY_EXISTS', '科研决定授权服务已注册')
    this.authority = authority
    return () => {
      if (this.authority !== authority) return
      this.authority = undefined
      for (const entry of this.active.values()) entry.controller.abort()
    }
  }

  permissionChanged(sessionId: string) {
    for (const entry of this.active.values()) if (entry.sessionId === sessionId) entry.controller.abort()
    const binding = this.ws.getBinding(sessionId)
    if (binding) this.ws.appendEvent('object-decision-changed', { sessionId, topicId: binding.topicId })
  }

  register(action: ObjectDecisionAction, handler: DecisionHandler) {
    this.signal.throwIfAborted()
    if (this.handlers.has(action)) fail('DECISION_HANDLER_EXISTS', '科研决定处理器已注册')
    if (!Object.hasOwn(actions, action) || handler.toolName !== actions[action].tool || (handler.report && action !== 'experiment-report')) forbidden()
    const entry = { handler, lifetime: new AbortController() }
    this.handlers.set(action, entry)
    return () => {
      if (this.handlers.get(action) !== entry) return
      this.handlers.delete(action)
      entry.lifetime.abort()
      // Do not let a replacement plugin silently take over an earlier handler's outstanding work.
      if (!this.signal.aborted && this.ws.rootActive) this.ws.objectDecisions.revoke(action)
    }
  }

  private registration(action: ObjectDecisionAction) {
    return this.handlers.get(action) ?? fail('DECISION_UNAVAILABLE', '提案所属的科研能力未启用')
  }

  private session(sessionId: string): SessionBinding {
    const binding = this.ws.getBinding(sessionId)
    if (!binding || binding.state === 'pending' || binding.state === 'archived' || binding.runtime !== 'dsh-native' || !binding.agentRevision) forbidden()
    if (binding.parentSessionId) {
      const parent = this.ws.getBinding(binding.parentSessionId)
      if (!parent || parent.state === 'pending' || parent.topicId !== binding.topicId || parent.presetId !== 'werden-supervisor' || parent.runtime !== 'dsh-native') forbidden()
    }
    return binding
  }

  private scope(action: ObjectDecisionAction, sessionId: string, objectId: string, origin: ObjectDecisionRecord['origin']) {
    this.signal.throwIfAborted()
    const entry = this.registration(action)
    const binding = this.session(sessionId)
    const pinned = this.agents.pinned(binding), head = this.ws.agents.get(binding.presetId)
    const expected = actions[action]
    const supervisorEditor = origin === 'report-editor' && action === 'experiment-report' && binding.presetId === 'werden-supervisor'
    if (!head || head.archived || pinned.archived || (!supervisorEditor && binding.presetId !== expected.preset) ||
        (origin === 'report-editor' && action !== 'experiment-report')) forbidden()
    const placement = this.ws.objectDetailPlacement(objectId, binding.topicId)
    if (placement?.role !== 'primary' || placement.kind !== expected.kind) forbidden()
    let ask = false
    for (const spec of [pinned, head]) {
      if (spec.kind !== 'builtin' || spec.mode === 'subagent' || spec.runtime !== 'dsh-native') forbidden()
      const domain = this.agents.domainFor(spec)
      if (!supervisorEditor && !domain.toolOwners?.get(entry.handler.toolName)?.includes(expected.preset)) forbidden()
      const policy = revisionPolicy(spec, entry.handler.toolName, {}, domain.toolOwners)
      if (policy === 'deny' || policy === 'restrict') forbidden()
      if (policy === 'ask') ask = true
    }
    return { binding, entry, ask, headRevision: head.revision }
  }

  private async permission(sessionId: string, signal: AbortSignal, record?: ObjectDecisionRecord): Promise<ObjectDecisionRecord['authorization']> {
    signal.throwIfAborted()
    const authority = this.authority ?? fail('DECISION_UNAVAILABLE', '未连接宿主权限服务')
    const result = await authority(sessionId, signal, record)
    signal.throwIfAborted()
    if (authority !== this.authority || (result !== 'workspace-write' && result !== 'danger-full-access')) forbidden()
    if (record && record.authorization !== result) forbidden()
    return result
  }

  /** Track permission revocation across awaits, including non-decision layout-only writes. */
  private async watch<T>(sessionId: string, signal: AbortSignal, entry: Registered, task: (signal: AbortSignal) => Promise<T>) {
    const running = { sessionId, controller: new AbortController() }
    this.active.add(running)
    try {
      const combined = AbortSignal.any([this.signal, signal, entry.lifetime.signal, running.controller.signal])
      combined.throwIfAborted()
      return await task(combined)
    } finally { this.active.delete(running) }
  }

  /** Validate native admission before a domain starts even preparatory capture work. */
  async admitTool(action: ObjectDecisionAction, sessionId: string, objectId: string, exec: ToolRunContext): Promise<void> {
    const { entry } = this.scope(action, sessionId, objectId, 'tool')
    await this.watch(sessionId, exec.signal, entry, async signal => {
      const permission = await this.permission(sessionId, signal)
      const current = this.scope(action, sessionId, objectId, 'tool')
      if (entry !== current.entry || (current.ask && permission !== 'workspace-write')) forbidden()
      toolAdmission(exec, sessionId, entry.handler.toolName, current.ask)
    })
  }

  /** User-only report editing is not a second transport for any failed native tool. */
  get report(): ReportHandler | undefined {
    const entry = this.handlers.get('experiment-report')
    const submit = entry?.handler.report
    if (!entry || !submit || !this.authority) return undefined
    return async (id, topicId, body, signal) => {
      const sessionId = (body as { sessionId?: unknown } | null)?.sessionId
      if (typeof sessionId !== 'string') forbidden()
      const access = this.scope('experiment-report', sessionId, id, 'report-editor')
      if (access.entry !== entry || access.binding.topicId !== topicId) forbidden()
      return this.watch(sessionId, signal, entry, async combined => {
        await this.permission(sessionId, combined)
        this.scope('experiment-report', sessionId, id, 'report-editor')
        return submit(id, topicId, body, combined)
      })
    }
  }

  proposeReport(data: Omit<ObjectDecisionProposal, 'action'>, signal: AbortSignal) {
    return this.watch(data.sessionId, signal, this.registration('experiment-report'), combined =>
      this.save({ ...data, action: 'experiment-report' }, combined, 'report-editor'))
  }

  propose(data: ObjectDecisionProposal, signal: AbortSignal, exec: ToolRunContext) {
    return this.watch(data.sessionId, signal, this.registration(data.action), combined => this.save(data, combined, 'tool', exec))
  }

  private async save(input: ObjectDecisionProposal, signal: AbortSignal, origin: ObjectDecisionRecord['origin'], exec?: ToolRunContext) {
    const { action, sessionId, objectId, expectedRevision, summary, payload } = input
    const { entry, headRevision, binding } = this.scope(action, sessionId, objectId, origin)
    if (origin === 'tool' && !exec) forbidden()
    const combined = AbortSignal.any([signal, this.signal, entry.lifetime.signal, ...(exec ? [exec.signal] : [])])
    const authorization = await this.permission(sessionId, combined)
    const inspected = await this.ws.objects.inspect(objectId)
    combined.throwIfAborted()
    const current = this.scope(action, sessionId, objectId, origin)
    if (current.entry !== entry || current.headRevision !== headRevision || inspected.status !== 'active') forbidden()
    const stamp = this.ws.objects.inputStamp(objectId)
    if (stamp.revision !== expectedRevision || inspected.draftRevision !== stamp.revision) conflict()
    const toolName = entry.handler.toolName
    const toolCall = exec ? toolAdmission(exec, sessionId, toolName, current.ask) : undefined
    if (current.ask && origin === 'tool' && authorization !== 'workspace-write') forbidden()
    const row = this.ws.objectDecisions.create({ action, sessionId, objectId, expectedRevision, payload, summary,
      topicId: binding.topicId, displaySessionId: sessionId, presetId: binding.presetId, agentRevision: binding.agentRevision!,
      origin, toolName, authorization, headRevision, version: stamp.version,
      ...(toolCall ? { toolCall } : {}), ...(stamp.docHash ? { documentHash: stamp.docHash } : {}) })
    return receipt(row)
  }

  private authorize(row: ObjectDecisionRecord) {
    const result = this.scope(row.action, row.sessionId, row.objectId, row.origin)
    const { binding, headRevision, entry, ask } = result
    if (entry.handler.visible && !entry.handler.visible(row)) forbidden()
    if (row.sessionId !== row.displaySessionId || binding.topicId !== row.topicId || binding.presetId !== row.presetId ||
        binding.agentRevision !== row.agentRevision || headRevision !== row.headRevision || row.toolName !== entry.handler.toolName ||
        (row.origin === 'tool' && (!row.toolCall || ask && !row.toolCall.approvalId))) forbidden()
    return result
  }

  pending(sessionId: string): ObjectDecisionTakeover[] {
    const binding = this.ws.getBinding(sessionId)
    if (!binding || !this.authority || this.signal.aborted) return []
    const rows = this.ws.objectDecisions.pending(sessionId, binding.topicId)
    const cards: ObjectDecisionTakeover[] = []
    for (const row of rows) {
      try { this.authorize(row) } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') throw error
        continue // Revoked scopes cannot expose the summary, even to a former participant.
      }
      const placement = this.ws.objectDetailPlacement(row.objectId, row.topicId)!
      cards.push({ type: 'approval', channel: 'werden-decision', id: row.id, sessionId, topicId: row.topicId,
        objectId: row.objectId, digest: row.digest, expectedRevision: row.expectedRevision, expiresAt: row.expiresAt,
        title: `研究者决定：${actions[row.action].title}`, summary: `${placement.title} · 工作稿 r${row.expectedRevision}。确认后将按以下内容写入，仅对本次变更有效。`,
        detail: row.summary })
    }
    return cards
  }

  answer(sessionId: string, id: string, answer: ObjectDecisionAnswer, signal: AbortSignal) {
    const job = this.process(sessionId, id, answer, signal)
    this.inFlight.add(job)
    const release = () => this.inFlight.delete(job)
    job.then(release, release)
    return job
  }

  private async process(sessionId: string, id: string, answer: ObjectDecisionAnswer, signal: AbortSignal): Promise<ObjectDecisionReceipt> {
    const journal = this.ws.objectDecisions
    const binding = this.session(sessionId)
    const proposed = journal.get(id, sessionId, binding.topicId)
    if (answer.digest !== proposed.digest || answer.expectedRevision !== proposed.expectedRevision) fail('DECISION_CONFLICT', '提案指纹或修订不符')
    const { entry } = this.authorize(proposed)
    return this.watch(sessionId, signal, entry, combined => this.applyAnswer(proposed, entry, answer, combined))
  }

  private async applyAnswer(proposed: ObjectDecisionRecord, entry: Registered, answer: ObjectDecisionAnswer, combined: AbortSignal) {
    const { id, sessionId, topicId } = proposed
    const journal = this.ws.objectDecisions
    combined.throwIfAborted()
    if (proposed.status !== 'pending') return receipt(journal.admit(proposed, answer).record)
    if (answer.decision === 'accept') await this.permission(sessionId, combined, proposed)
    combined.throwIfAborted()
    this.authorize(proposed)
    const { first, record } = journal.admit(proposed, answer)
    if (!first || record.status === 'declined') return receipt(record)
    const row = journal.begin(record)
    const stamp = { id, digest: row.digest, revision: row.expectedRevision + 1 }
    const verify = Object.assign(() => {
      combined.throwIfAborted()
      if (Date.now() >= row.expiresAt || this.authorize(row).entry !== entry || !this.authority) forbidden()
      const current = journal.get(id, sessionId, topicId)
      if (current.status !== 'applying' || current.digest !== row.digest || current.decision !== 'accept' || current.decidedBy !== 'owner') forbidden()
      const state = this.ws.objects.inputStamp(row.objectId)
      if (state.revision !== row.expectedRevision || state.version !== row.version || state.docHash !== row.documentHash) conflict()
    }, { decision: stamp })
    const published = () => {
      const actual = this.ws.objects.decisionStamp(row.objectId)
      return actual?.id === stamp.id && actual.digest === stamp.digest && actual.revision === stamp.revision
    }
    try {
      verify()
      const result = await entry.handler.apply(row, combined, verify)
      if (result.draftRevision !== stamp.revision || !published()) {
        return receipt(journal.settle(row, { status: 'unknown', reason: '写入未返回匹配的对象收据，请核对原稿' }))
      }
      return receipt(journal.settle(row, { status: 'applied', draftRevision: result.draftRevision,
        ...(result.reason ? { reason: result.reason.slice(0, 200) } : {}) }))
    } catch (cause) {
      const code = (cause as { code?: string } | null)?.code
      const changed = typeof code === 'string' && /CONFLICT|STALE|MISMATCH/.test(code)
      let committed: boolean | undefined
      try { committed = published() } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') throw error
        committed = undefined
      }
      const settled = journal.settle(row, committed ? { status: 'applied', draftRevision: stamp.revision, reason: '已核对原稿写入，附加提案状态请另行核对' }
        : committed === undefined ? { status: 'unknown', reason: '无法核验写入结果，请核对原稿；不会自动重试' }
          : changed ? { status: 'conflict', reason: '内容或修订已变化，请核对后重新提议' }
            : { status: 'failed', reason: '确认后未能写入，请核对权限、来源及原稿' })
      combined.throwIfAborted()
      if (cause instanceof Error && cause.name === 'AbortError') throw cause
      return receipt(settled)
    }
  }

  async dispose() {
    for (const entry of this.handlers.values()) entry.lifetime.abort()
    this.handlers.clear()
    this.authority = undefined
    await Promise.allSettled(this.inFlight)
  }
}
