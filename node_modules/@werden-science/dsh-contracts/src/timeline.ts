/**
 * 会话时间线契约：把一条 DSH 会话日志投影成「主轴 + 分支」的事件序列。
 *
 * 事实源：宿主会话事件（`event.seq` / `event.time`）与本仓会话绑定。
 * 投影是纯函数，见 `@werden-science/dsh-bridge` 的 `projectTimeline`。
 * 缺字段时一律如实标注，界面必须降级展示，不得伪造时间或成功状态。
 */

/** 事件种类：派发 / 回传 / 子会话建立 / 待批准 / 用户消息 / 状态。 */
export type TimelineEventKind = 'dispatch' | 'reply' | 'subsession' | 'approval' | 'message' | 'status'

/** 事件状态。`failed` 来自真实的 error / blocked / denied，未知 stopReason 不得报成 `done`。 */
export type TimelineState = 'done' | 'waiting' | 'running' | 'failed'

export interface TimelineEvent {
  readonly id: string
  /** 宿主事件序号；时间轴的稳定排序键，缺时间戳时也是唯一顺序依据。 */
  readonly seq: number
  /** 发生时刻（epoch ms）。宿主未提供时为 null，界面必须按序列轴降级。 */
  readonly at: number | null
  readonly kind: TimelineEventKind
  readonly inputMode?: 'steer' | 'queue'
  /** 发起方：`main` / `user` / `child:<sessionId>`。 */
  readonly actor: string
  /** 接收方，语义同 `actor`；主轴自身的事件可缺省。 */
  readonly target?: string
  readonly agentPresetId?: string
  readonly agentName?: string
  readonly parentSessionId?: string
  readonly childSessionId?: string
  /** 卡片标题（已截断）。 */
  readonly title: string
  /** 卡片正文（已截断）。 */
  readonly body?: string
  readonly state: TimelineState
  readonly durationMs?: number
  readonly tokensIn?: number
  readonly tokensOut?: number
  readonly topicId?: string
  readonly objectRefs?: readonly string[]
  /** 仅接收来自已投影产物或可信回执的工作台资源地址。 */
  readonly artifacts?: readonly { address: string; version?: number }[]
  readonly progress?: boolean
  readonly approvalId?: string
  readonly questionId?: string
  /** 宿主记录的 stopReason，原样保留；未知值不得推断为成功。 */
  readonly stopReason?: string
}

/** 只传执行指示所需的公开元数据；不传工具入参、凭据或输出。 */
export interface TimelineCall {
  readonly name: string
  readonly seq?: number
  readonly startedAt?: number
}

/** 一条分支车道 = 一个真实的 DSH 子会话。 */
export interface TimelineLane {
  readonly sessionId: string
  readonly agentName: string
  readonly presetId?: string
  readonly parentSessionId?: string
  readonly state: TimelineState
  /** 该子会话此刻正在调用的工具名；没有正在进行的工具调用时缺省。 */
  readonly currentTool?: string
  readonly calls?: readonly TimelineCall[]
}

export interface TimelineSnapshot {
  readonly sessionId: string
  readonly topicId: string | null
  readonly events: readonly TimelineEvent[]
  readonly lanes: readonly TimelineLane[]
  /** 主轴会话此刻是否在跑；界面据此决定是否持续跟进。 */
  readonly running: boolean
  readonly mainCalls?: readonly TimelineCall[]
  readonly mainName?: string
  /** 宿主事件游标，用于增量刷新。 */
  readonly cursor: number
  /** 缺关键字段时为真；界面必须把 `reason` 与 `missing` 写出来，不许静默。 */
  readonly degraded: boolean
  readonly reason?: string
  readonly missing: readonly string[]
}
