import type {
  BridgeMessage,
  BridgePart,
  BridgePendingTakeover,
  TimelineCall,
  TimelineEvent,
  TimelineLane,
  TimelineSnapshot,
  TimelineState,
} from '@werden-science/dsh-contracts'

/**
 * 把一条会话的投影消息还原成时间线事件。
 *
 * 纯函数：只读输入，不触碰宿主与会话状态。缺字段一律如实标注（`at: null`、
 * `stopReason` 原样保留、`degraded` + `missing`），绝不伪造时间或成功状态。
 */

const BODY_LIMIT = 240
const TITLE_LIMIT = 64

export interface ProjectTimelineInput {
  readonly sessionId: string
  readonly topicId: string | null
  /** `projectTurns` 的输出；工具行上的 `childSession` 是分支存在的唯一依据。 */
  readonly messages: readonly BridgeMessage[]
  /** 宿主事件序号 → 发生时刻（epoch ms）。宿主未提供时间时为空表。 */
  readonly times: ReadonlyMap<string, number>
  readonly running: boolean
  readonly pendingTakeovers?: readonly BridgePendingTakeover[] | undefined
  /** 子会话 → 此刻正在调用的工具名；由路由层读子会话最近记录得到。 */
  readonly laneTools?: ReadonlyMap<string, string> | undefined
  readonly laneCalls?: ReadonlyMap<string, readonly TimelineCall[]>
  readonly mainCalls?: readonly TimelineCall[]
  readonly mainName?: string
  readonly lanePresets?: ReadonlyMap<string, string>
  readonly activeChildren?: ReadonlySet<string>
  readonly callSeqs?: ReadonlyMap<string, number>
  readonly missing?: readonly string[]
  readonly cursor: number
}

function clip(text: string, limit: number): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length <= limit ? flat : `${flat.slice(0, limit).trimEnd()}…`
}

/** 部件 key 形如 `<seq>:<n>`；取不到时回落到消息 id。 */
function seqOf(part: BridgePart, message: BridgeMessage): number {
  const fromKey = part.key?.split(':')[0]
  // projectTurns 使用 tool:<callId> 做稳定键；不能把 tool 当成事件序号 0。
  const raw = fromKey && /^\d+$/.test(fromKey) ? fromKey : message.id
  const n = Number(raw)
  return Number.isSafeInteger(n) && n >= 0 ? n : 0
}

function toolPartState(status: string): TimelineState {
  if (status === 'denied' || status === 'failed') return 'failed'
  if (status === 'waiting_approval') return 'waiting'
  return 'running'
}

/** 报告状态来自派发工具行上被回写过的 `childSession.status`；未知一律不报成功。 */
function reportState(status: string | undefined, stopReason: string | undefined): TimelineState {
  if (status === 'blocked' || status === 'failed') return 'failed'
  if (stopReason !== undefined && /error|abort|cancel|denied|blocked|interrupt|max-tokens/i.test(stopReason)) return 'failed'
  if (status === 'completed' && (stopReason === undefined || stopReason === 'completed')) return 'done'
  if (status === 'progress') return 'running'
  return 'waiting'
}

export function projectTimeline(input: ProjectTimelineInput): TimelineSnapshot {
  const { sessionId, topicId, messages, times, running, pendingTakeovers, laneTools, cursor } = input
  const events: TimelineEvent[] = []
  const lanes = new Map<string, TimelineLane>()
  const missing = new Set<string>(input.missing)
  let timed = 0

  /** 子会话 → 派发它的工具行；回传事件据此取报告状态。 */
  const dispatchByChild = new Map<string, Extract<BridgePart, { type: 'tool' }>>()

  const at = (seq: number): number | null => {
    const value = times.get(String(seq))
    if (value === undefined || !Number.isFinite(value) || value <= 0) {
      missing.add('事件时间戳')
      return null
    }
    timed += 1
    return value
  }

  for (const message of messages) {
    for (const part of message.parts) {
      if (part.type === 'artifact' && part.address && topicId && part.topicId === topicId) {
        const seq = seqOf(part, message)
        events.push({
          id: `${sessionId}:${seq}:artifact:${part.address}`, seq, at: at(seq), kind: 'status',
          actor: 'main', title: '研究产物', state: 'done', topicId,
          artifacts: [{ address: part.address, ...(part.version !== undefined ? { version: part.version } : {}) }],
        })
        continue
      }
      if (part.type === 'tool' && part.childSession) {
        const child = part.childSession
        const seq = input.callSeqs?.get(part.callId) ?? seqOf(part, message)
        const presetId = input.lanePresets?.get(child.childSessionId)
        dispatchByChild.set(child.childSessionId, part)
        const args = part.input
        const task = typeof args === 'object' && args !== null && 'task' in args && typeof args.task === 'string'
          ? args.task
          : typeof args === 'string' ? args : ''
        events.push({
          id: `${sessionId}:${seq}:dispatch:${child.childSessionId}`,
          seq,
          at: at(seq),
          kind: 'dispatch',
          actor: 'main',
          target: `child:${child.childSessionId}`,
          agentName: child.agentName,
          ...(presetId ? { agentPresetId: presetId } : {}),
          parentSessionId: child.parentSessionId,
          childSessionId: child.childSessionId,
          title: clip(`派给 ${child.agentName}`, TITLE_LIMIT),
          ...(task ? { body: clip(task, BODY_LIMIT) } : {}),
          state: toolPartState(part.status),
          ...(part.status === 'denied' ? { stopReason: 'denied' } : {}),
          ...(part.durationMs !== undefined ? { durationMs: part.durationMs } : {}),
          ...(topicId ? { topicId } : {}),
          ...(child.objectId ? { objectRefs: [child.objectId] } : {}),
        })
        const calls = input.laneCalls?.get(child.childSessionId)
        const currentTool = calls?.at(-1)?.name ?? laneTools?.get(child.childSessionId)
        const state = toolPartState(part.status)
        lanes.set(child.childSessionId, {
          sessionId: child.childSessionId,
          agentName: child.agentName,
          parentSessionId: child.parentSessionId,
          ...(presetId ? { presetId } : {}),
          state: state === 'running' && input.activeChildren && !input.activeChildren.has(child.childSessionId) ? 'waiting' : state,
          ...(currentTool ? { currentTool } : {}),
          ...(calls?.length ? { calls } : {}),
        })
        continue
      }

      if (part.type === 'context-injection' && part.kind === 'subagent-settled') {
        const sender = part.senderSessionId
        if (!sender) continue
        const seq = seqOf(part, message)
        const dispatch = dispatchByChild.get(sender)
        // 同一工具行会被后续回执更新，事件自己的状态必须优先，避免把进度报成最终交付。
        const status = part.reportStatus ?? dispatch?.childSession?.status
        const lane = lanes.get(sender)
        const state = reportState(status, part.stopReason)
        const progress = status === 'progress' && state === 'running'
        const agentName = lane?.agentName ?? part.producer ?? '分身'
        const title = state === 'failed' ? '回传受阻' : progress ? '汇报进度' : state === 'done' ? '已回传' : '回执待确认'
        events.push({
          id: `${sessionId}:${seq}:reply:${sender}`,
          seq,
          at: at(seq),
          kind: 'reply',
          actor: `child:${sender}`,
          target: 'main',
          agentName,
          ...(progress ? { progress: true } : {}),
          ...(part.reportResources?.length ? { artifacts: [...new Set(part.reportResources)].map(address => ({ address })) } : {}),
          ...(lane?.presetId ? { agentPresetId: lane.presetId } : {}),
          childSessionId: sender,
          title: clip(`${agentName} · ${title}`, TITLE_LIMIT),
          ...(part.summary ? { body: clip(part.summary, BODY_LIMIT) } : {}),
          state,
          ...(part.stopReason !== undefined ? { stopReason: part.stopReason } : {}),
          ...(topicId ? { topicId } : {}),
        })
        if (lane) {
          const { currentTool, calls, ...identity } = lane
          const active = progress && (input.activeChildren?.has(sender) ?? running)
          const currentState = active ? 'running' : progress ? 'waiting' : state
          lanes.set(sender, { ...identity, state: currentState, ...(active && currentTool ? { currentTool } : {}),
            ...(active && calls?.length ? { calls } : {}) })
        }
        continue
      }

      if (message.role === 'user' && part.type === 'text' && part.text.trim()) {
        const seq = seqOf(part, message)
        events.push({
          id: `${sessionId}:${seq}:message`,
          seq,
          at: at(seq),
          kind: 'message',
          actor: 'user',
          ...(message.mode === 'steer' || message.mode === 'queue' ? {inputMode:message.mode, target:'main'} : {}),
          title: message.mode === 'steer' ? '↳ 你在运行中补充了指令' : message.mode === 'queue' ? '↳ 你的排队消息已送达' : '你',
          body: clip(part.text, BODY_LIMIT),
          state: 'done',
          ...(topicId ? { topicId } : {}),
        })
      }
    }
  }

  for (const takeover of pendingTakeovers ?? []) {
    // 三种待办都要用户动手：批准 / 回答提问 / 确认计划。
    const title = takeover.type === 'question' ? '需要你回答' : takeover.title
    const body = takeover.type === 'approval'
      ? takeover.summary
      : takeover.type === 'question'
        ? takeover.questions.map(question => question.prompt).join(' / ')
        : takeover.description ?? ''
    events.push({
      id: `${sessionId}:approval:${takeover.id}`,
      seq: Number.MAX_SAFE_INTEGER,
      at: null,
      kind: 'approval',
      actor: 'main',
      target: 'user',
      title: clip(title, TITLE_LIMIT),
      ...(body ? { body: clip(body, BODY_LIMIT) } : {}),
      state: 'waiting',
      ...(takeover.type === 'approval' ? { approvalId: takeover.id } : { questionId: takeover.id }),
      ...(topicId ? { topicId } : {}),
    })
  }

  events.sort((a, b) => a.seq - b.seq || a.id.localeCompare(b.id))

  // 只有「派发了却从未回传、且会话已停」才说明子会话运行态拿不到；
  // 已经回传过的车道状态由报告定格，不算缺失。
  const unsettled = new Set<string>()
  for (const event of events) {
    if (!event.childSessionId) continue
    if (event.kind === 'dispatch' && event.state === 'running') unsettled.add(event.childSessionId)
    if (event.kind === 'reply' && !event.progress) unsettled.delete(event.childSessionId)
  }
  const untimed = timed === 0 && events.some(event => event.kind !== 'approval')
  if (untimed) missing.add('事件时间戳')
  if (!running && [...unsettled].some(id => !input.activeChildren?.has(id))) {
    missing.add('子会话运行态')
  }

  const degraded = missing.size > 0
  const reason = untimed ? '宿主未提供事件时间戳，时间线按事件序号排列，不是等比时间轴'
    : degraded ? '部分记录不完整，按事件顺序展示' : undefined
  return {
    sessionId,
    topicId,
    events,
    lanes: [...lanes.values()],
    running,
    ...(input.mainName ? { mainName: input.mainName } : {}),
    ...(running && input.mainCalls?.length ? { mainCalls: input.mainCalls } : {}),
    cursor,
    degraded,
    ...(reason !== undefined ? { reason } : {}),
    missing: [...missing],
  }
}

/** H58：与 turn-projector 的 callId 规则保持一致；回合结束后不再把旧调用当作当前工具。 */
export function timelineCalls(records: readonly unknown[]) {
  const seqs = new Map<string, number>()
  const pending = new Map<string, TimelineCall>()
  for (const record of records) {
    const event = (record as { event?: { type?: string; seq?: number; time?: number; data?: {
      id?: string; callId?: string; toolCallId?: string; name?: string; message?: { toolCallId?: string }
    } } } | null)?.event
    if (event?.type === 'turn/start' || event?.type === 'turn/end') pending.clear()
    const data = event?.data
    if (!data) continue
    if (event.type === 'tool/call') {
      const id = data.id ?? data.callId
      if (!id) continue
      if (typeof event.seq === 'number' && Number.isSafeInteger(event.seq)) seqs.set(id, event.seq)
      if (typeof data.name === 'string' && data.name) {
        const seq = seqs.get(id)
        const time = event.time
        pending.set(id, { name: data.name, ...(seq !== undefined ? { seq } : {}),
          ...(typeof time === 'number' && Number.isFinite(time) && time > 0 ? { startedAt: time } : {}) })
      }
    } else if (event.type === 'tool/result') {
      const id = data.message?.toolCallId ?? data.callId ?? data.toolCallId
      if (id) pending.delete(id)
    }
  }
  const calls = [...pending.values()]
  return { seqs, calls, current: calls.at(-1)?.name }
}

/** 从宿主会话记录里取出 `seq → time` 映射；记录缺 `time` 时该 seq 不入表。 */
export function collectEventTimes(records: readonly unknown[]): Map<string, number> {
  const times = new Map<string, number>()
  for (const record of records) {
    if (typeof record !== 'object' || record === null) continue
    const event = (record as { event?: unknown }).event
    if (typeof event !== 'object' || event === null) continue
    const { seq, time } = event as { seq?: unknown; time?: unknown }
    if (typeof seq !== 'number' || !Number.isSafeInteger(seq)) continue
    if (typeof time !== 'number' || !Number.isFinite(time) || time <= 0) continue
    times.set(String(seq), time)
  }
  return times
}
