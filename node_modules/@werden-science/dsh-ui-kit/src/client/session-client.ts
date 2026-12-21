import { LITERATURE_TOOL_RE, mapSessionToThreadProps } from './dsh-dialogue-mapper.ts'
import { request } from './hub-http.ts'
import type { ManuscriptSelection, ObjectDecisionReceipt, ObjectDecisionTakeover } from '@werden-science/dsh-contracts'
import { uploadWithProgress } from './upload.ts'
import type {
  AgentChatThreadProps,
  AgentThreadMessage,
  DeliverableKind,
} from './registry/blocks/agent-ui/agent-chat-thread.tsx'
import type {
  ToolCallDiffLine,
  ToolCallQuestion,
  ToolCallSearchHit,
  ToolCallWebResult,
} from './registry/ui/tool-call-card.tsx'
import type { CanvasIntent } from './question-canvas-types.ts'

export type LiveNoticeKind = 'inherited' | 'compaction' | 'retry' | 'quota' | 'stopped' | 'max-tokens'
export type LiveTurnOutcome = 'worked' | 'took' | 'failed' | 'stopped'
export interface LiveChildSession {
  parentSessionId: string
  childSessionId: string
  agentName: string
  objectId?: string
  nodeTitle?: string
  status?: string
}
export interface LiveTodoItem {
  id: string
  title: string
  status: 'pending' | 'in_progress' | 'completed'
}
export interface LiveQueueItem {
  source?: string | { kind: string }
  id: string
  text: string
  target?: 'next-turn' | 'next-step'
}
export interface LiveContextUsage {
  systemTokens?: number
  toolsTokens?: number
  messageTokens?: number
  percent?: number
  totalTokens?: number
  windowTokens?: number
  uncachedInput?: number
  output?: number
  cacheRead?: number
  cacheWrite?: number
}
export type LivePendingTakeover =
  | ObjectDecisionTakeover
  | {
      type: 'approval'
      channel: 'dsh-remote' | 'werden-run'
      id: string
      callId?: string
      messageId?: string
      runId?: string
      precedence?: number
      title: string
      summary: string
      detail?: string
    }
  | {
      type: 'question'
      channel: 'dsh-remote'
      id: string
      callId?: string
      precedence?: number
      questions: readonly {
        id?: string
        prompt: string
        options?: readonly { label: string; description?: string }[]
        multiple?: boolean
        placeholder?: string
      }[]
    }
  | {
      type: 'plan'
      channel: 'dsh-remote'
      id: string
      callId?: string
      precedence?: number
      title: string
      description?: string
      header?: string
    }
export interface LiveSessionCapabilities {
  manuscriptSelection?: boolean
  objectDecisions?: boolean
  approve?: boolean
  question?: boolean
  plan?: boolean
  branch?: boolean
  queueEdit?: boolean
}

export interface LiveCommandOutcome {
  matched: boolean
  name?: string
  kind?: 'success' | 'error'
  text?: string
  degraded?: boolean
  /** A first-party command this session's preset does not compose. */
  unavailable?: boolean
}

export type Binding = {
  sessionId: string
  presetId: string
  title: string
  topicId: string
  parentSessionId?: string
  agentRevision?: number
}

export type LiveCitation = {
  paperId?: string
  id: string
  index: number
  paperTitle: string
  authorsYear?: string
  page?: number
  quote?: string
  state: 'located' | 'verified' | 'stale' | 'abstract_only' | 'unverified'
  parseEngine?: 'mineru' | 'pdfjs' | 'abstract'
  precision?: 'block' | 'page' | 'text-only'
  address?: string
}

export type LiveDeliverable = {
  id: string
  kind: DeliverableKind
  title: string
  summary?: string
  version?: number
  verifiedCount?: number
  degradedReason?: string
  address?: string
  path?: string
  topicId?: string
  docId?: string
  origin?: 'doc' | 'object' | 'present'
}

export type LivePart = { key?: string } & (
  | {
      type: 'context-injection'
      kind?: string
      source: string
      form: string
      producer?: string
      senderSessionId?: string
      stopReason?: string
      summary: string
      details: string[]
      waking?: boolean
      time?: string
      provider?: string
      compact?: boolean
    }
  | { type: 'attachment'; id: string; kind: 'file' | 'image'; name: string; bytes?: number; mediaType?: string }
  | { type: 'notice'; id: string; kind: LiveNoticeKind; title: string; summary: string; detail?: string }
  | { type: 'text'; text: string }
  | { type: 'reasoning'; text: string; status?: 'streaming' | 'done'; durationMs?: number }
  | {
      type: 'tool'
      name: string
      callId: string
      parentCallId?: string
      status: 'preparing' | 'called' | 'running' | 'waiting_approval' | 'completed' | 'denied' | 'failed'
      input?: unknown
      output?: unknown
      meta?: Record<string, unknown>
      isError?: boolean
      errorMessage?: string
      durationMs?: number
      approvalId?: string
      filePath?: string
      startLine?: number
      readEndLine?: number
      readExcerpt?: string
      searchQuery?: string
      searchHits?: ToolCallSearchHit[]
      webQuery?: string
      webResults?: ToolCallWebResult[]
      questions?: ToolCallQuestion[]
      command?: string
      terminalOutput?: string
      exitCode?: number
      diffLines?: ToolCallDiffLine[]
      childSession?: LiveChildSession
    }
  | { type: 'artifact'; path: string; topicId: string; address?: string; version?: number }
)

/** Stable identity used to reconcile live attempt chunks with an authoritative snapshot. */
function livePartKey(part: LivePart): string | undefined {
  return part.type === 'tool' ? `tool:${part.callId}` : part.key
}

export type LiveMessage = {
  parseNotice?: { jobId: string; nativeJobId?: string }
  turn?: number
  step?: number
  endSeq?: number
  sourceId?: string
  id: string
  role: 'user' | 'assistant' | 'tool'
  text?: string
  mode?: 'normal' | 'steer' | 'queue'
  outcome?: LiveTurnOutcome
  parts: LivePart[]
  citations?: LiveCitation[]
  deliverables?: LiveDeliverable[]
  stats?: {
    model?: string
    durationMs?: number
    tokensIn?: number
    tokensOut?: number
    cacheReadTokens?: number
    cacheWriteTokens?: number
  }
  error?: { code?: string; message: string }
  /** What this turn did to the canvas, decided by rules from its tool calls. */
  canvasIntent?: CanvasIntent
  streaming?: boolean
}

export interface LiveSession {
  binding: Binding
  running: boolean
  runningAgentIds?: string[]
  runningInputModes?: ('steer' | 'queue')[]
  capabilities?: LiveSessionCapabilities
  modelSelection?: { provider: string; model: string; reasoningEffort?: string } | null
  /** Current host permission preset (DSH `permissions` projection). */
  permission?: string
  messages: LiveMessage[]
  todos?: readonly LiveTodoItem[]
  queue?: readonly LiveQueueItem[]
  pendingTakeovers?: readonly LivePendingTakeover[]
  objectDecisionReceipts?: readonly ObjectDecisionReceipt[]
  contextUsage?: LiveContextUsage
  hasMore?: boolean
  beforeSeq?: number | null
  cursor?: number
  activeDeltas?: StreamDelta[]
  loadingEarlier?: boolean
}

type StreamDelta = StreamCoordinates & (
  | { type: 'text' | 'reasoning'; text: string; replace?: boolean }
  | { type: 'tool'; callId: string; name?: string; input?: unknown }
)
type StreamPart = Extract<LivePart, { type: 'text' | 'reasoning' | 'tool' }>

interface StreamCoordinates {
  truncated?: boolean
  turn?: number
  step?: number
  cursor?: number
  blockIndex?: number
  sessionId: string
  attemptId: string
  index: number
}

function validReceipt(row: ObjectDecisionReceipt): boolean {
  return !!row && [row.id, row.objectId, row.sessionId, row.topicId].every(id => typeof id === 'string' && !!id.trim()) &&
    ['pending', 'accepted', 'applying', 'applied', 'declined', 'expired', 'conflict', 'failed', 'unknown'].includes(row.status) &&
    (row.status !== 'applied' || (Number.isSafeInteger(row.draftRevision) && row.draftRevision! > 0)) &&
    (row.reason === undefined || typeof row.reason === 'string')
}

function asObj(v: unknown): Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
}

/** Resolve only a unique provenance URL recorded by a literature tool, never assistant text. */
export function sourceUrlFor(session: LiveSession, sourceId: string): string | undefined {
  const urls = new Set<string>()
  for (const message of session.messages) for (const part of message.parts) {
    if (part.type !== 'tool' || !LITERATURE_TOOL_RE.test(part.name) || !Array.isArray(part.meta?.hits)) continue
    for (const item of part.meta.hits) {
      const hit = asObj(item)
      if (hit.sourceId !== sourceId || typeof hit.url !== 'string') continue
      if (!URL.canParse(hit.url)) continue
      const url = new URL(hit.url)
      if ((url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password) urls.add(url.href)
    }
  }
  return urls.size === 1 ? [...urls][0] : undefined
}

export function threadFor(session: LiveSession): AgentThreadMessage[] {
  const { binding } = session
  const revisionName = binding.agentRevision != null && binding.presetId !== 'werden-supervisor' ? binding.title : undefined
  return mapSessionToThreadProps(session, [], revisionName).messages
}

function mergeMessage(older: LiveMessage, newer: LiveMessage): LiveMessage {
  const all = [...older.parts, ...newer.parts]
  if (!all.every(p => p.key || p.type === 'tool')) return newer
  const parts = new Map<string, LivePart>()
  for (const p of all) {
    const key = p.type === 'tool' ? `tool:${p.callId}` : p.key!
    const prev = parts.get(key)
    parts.set(key, prev?.type === 'tool' && p.type === 'tool' ? { ...prev, ...p,
      name: p.name === 'tool' || p.name === 'unknown' ? prev.name : p.name } : p)
  }
  const citations = new Map([...(older.citations ?? []), ...(newer.citations ?? [])].map(c => [c.id, c]))
  const numbers = new Map<string, number>()
  const numbered = [...citations.values()].map(c => {
    const key = c.paperId ? `paper:${c.paperId}` : `anchor:${c.id}`
    if (!numbers.has(key)) numbers.set(key, numbers.size + 1)
    return { ...c, index: numbers.get(key)! }
  })
  const deliverables = new Map([...(older.deliverables ?? []), ...(newer.deliverables ?? [])].map(d => [d.id, d]))
  return { ...older, ...newer, sourceId: older.sourceId ?? older.id, parts: [...parts.values()],
    ...(citations.size ? { citations: numbered } : {}),
    ...(deliverables.size ? { deliverables: [...deliverables.values()] } : {}) }
}

/** Sort by original event sequence, not array index: history pages and snapshots can overlap.
 * A steering user message splits a turn; the two assistant segments must stay on opposite sides. */
export function joinHistory(older: LiveMessage[], newer: LiveMessage[]): LiveMessage[] {
  const rows = new Map<string, LiveMessage>()
  const incoming = [...older, ...newer]
  const nativeNotices = new Set(incoming.flatMap(row => row.parseNotice?.nativeJobId ? [row.parseNotice.jobId] : []))
  for (const m of incoming) {
    if (m.parseNotice && !m.parseNotice.nativeJobId && nativeNotices.has(m.parseNotice.jobId)) continue
    const seq = m.sourceId ?? m.id
    const prior = rows.get(seq)
    rows.set(seq, prior ? mergeMessage(prior, m) : m)
  }
  // Keep unsequenced workbench notices in their slots; they have no host clock.
  const ordered = [...rows.entries()]
  const sequenced = ordered.filter(([id]) => /^\d+$/.test(id)).sort(([a], [b]) => Number(a) - Number(b))
  let next = 0
  for (const [i, [id]] of ordered.entries()) if (/^\d+$/.test(id)) ordered[i] = sequenced[next++]!
  const result: LiveMessage[] = []
  const seenTurns = new Set<number>()
  for (const [seq, row] of ordered) {
    const prev = result.at(-1)
    if (row.role === 'assistant' && row.turn !== undefined) {
      if (prev?.role === 'assistant' && prev.turn === row.turn) {
        result[result.length - 1] = { ...mergeMessage(prev, row), id: prev.id }
        continue
      }
      const id = `turn:${row.turn}` + (seenTurns.has(row.turn) && prev ? `:after:${prev.id}` : '')
      result.push({ ...row, id, sourceId: seq })
      seenTurns.add(row.turn)
    } else result.push(row)
  }
  return result
}

/**
 * Live DSH session client backed by SSE (`/werden/api/sessions/:id/stream`) with
 * incremental delta merging (`reasoning` / `text`) and automatic fallback polling
 * in environments without `EventSource`.
 * A pending selection never posts to the previously visible conversation.
 */
export class SessionClient {
  private selection: AbortController | null = null
  private current: LiveSession | null = null
  private source: EventSource | null = null
  private timer: ReturnType<typeof setTimeout> | undefined = undefined
  private attempts = new Map<string, {
    id: string; turn?: number; step?: number; ended: boolean; startedAt: number
    lastIndex: number; seen: Set<number>; chunks: Map<number, StreamPart>
  }>()
  private paging = false
  private history: LiveMessage[] = []
  private latest: LiveMessage[] = []
  private hasHistory = false
  private cursor = -1
  private decisionEpoch = 0
  private answering = new Set<string>()
  private decisionExpiry: ReturnType<typeof setTimeout> | undefined

  constructor(
    private update: (value: LiveSession | null) => void,
    private fail: (message: string) => void,
  ) {}

  dispose() {
    this.selection?.abort()
    this.selection = null
    this.source?.close()
    this.source = null
    clearTimeout(this.timer)
    clearTimeout(this.decisionExpiry)
    this.decisionEpoch++
    this.answering.clear()
    this.timer = undefined
    this.attempts.clear()
    this.history = []
    this.latest = []
    this.cursor = -1
    this.hasHistory = this.paging = false
    this.current = null
  }

  private emitCurrent() {
    if (!this.current) {
      this.update(null)
      return
    }
    const messages = [...this.current.messages]
    for (const attempt of this.attempts.values()) {
      const chunks = [...attempt.chunks.entries()].sort(([a], [b]) => a - b)
      const parts: LivePart[] = chunks.map(([index, chunk], position) => {
        if (chunk.type === 'tool') return chunk
        const key = attempt.turn !== undefined && attempt.step !== undefined ? `step:${attempt.turn}:${attempt.step}:${index}` : `${attempt.id}:${index}`
        if (chunk.type === 'text') return { ...chunk, key }
        return { ...chunk, key, status: position < chunks.length - 1 || attempt.ended ? 'done' : 'streaming', durationMs: Date.now() - attempt.startedAt }
      })
      const tail = messages.at(-1)
      const base = tail?.role === 'assistant' && attempt.turn !== undefined && tail.turn === attempt.turn ? tail : undefined
      // The snapshot already carries these blocks (tool calls committed by `tool/call`,
      // or a step's final text). Appending the live copy would render a stale
      // 「正在生成参数」 row next to the authoritative completed one.
      const settled = new Set((base?.parts ?? []).flatMap(part => {
        const key = livePartKey(part)
        return key ? [key] : []
      }))
      const fresh = parts.filter(part => {
        const key = livePartKey(part)
        return !key || !settled.has(key)
      })
      const repeated = attempt.turn !== undefined && messages.some(m => m.role === 'assistant' && m.turn === attempt.turn)
      const id = base?.id ?? (attempt.turn !== undefined ? `turn:${attempt.turn}${repeated && tail ? `:after:${tail.id}` : ''}` : `stream-${attempt.id}`)
      const index = base ? messages.length - 1 : -1
      const message: LiveMessage = { ...base, id, ...(attempt.turn !== undefined ? {turn: attempt.turn} : {}), role: 'assistant', streaming: !attempt.ended, parts: [...(base?.parts ?? []), ...fresh] }
      if (index === -1) messages.push(message)
      else messages[index] = message
    }
    this.update({ ...this.current, messages, ...(this.paging ? { loadingEarlier: true } : {}) })
  }

  private acceptSnapshot(value: LiveSession) {
    const activeIds = value.activeDeltas ? new Set(value.activeDeltas.map(d => d.attemptId)) : undefined
    for (const [id, attempt] of this.attempts) {
      const landed = attempt.turn !== undefined && value.messages.some(m => m.role === 'assistant' && m.turn === attempt.turn && m.step !== undefined && m.step >= (attempt.step ?? 0))
      // A busy refresh may contain no frames between a stream close and the durable message.
      // A replacement attempt, terminal session or committed step supersedes provisional text.
      const superseded = !!activeIds?.size && !activeIds.has(id) && !attempt.ended
      if (landed || !value.running || superseded) this.attempts.delete(id)
    }
    const prior = this.current
    // Preserve the previous window only where it aged beyond the new server boundary.
    // Inside the newest window, the snapshot is authoritative (including removals).
    if (this.hasHistory && value.beforeSeq != null) {
      const boundary = value.beforeSeq
      const archived = this.latest.filter(m => Number(m.sourceId ?? m.id) < boundary)
      this.history = joinHistory(this.history, archived)
    }
    this.latest = value.messages
    // Decision contents use a separate owner-browser GET, never a DSH tool or a replayed SSE frame.
    const preserve = value.capabilities?.objectDecisions && prior?.binding.sessionId === value.binding.sessionId && prior.binding.topicId === value.binding.topicId
    const pending = (value.pendingTakeovers ?? []).filter(row => row.channel !== 'werden-decision') as LivePendingTakeover[]
    if (preserve) pending.push(...(prior.pendingTakeovers ?? []).filter(row => row.channel === 'werden-decision'))
    else { clearTimeout(this.decisionExpiry); this.decisionEpoch++ }
    this.current = { ...value, messages: joinHistory(this.history, this.latest),
      ...(prior && this.hasHistory ? { beforeSeq: prior.beforeSeq ?? null, hasMore: !!prior.hasMore } : {}) }
    delete this.current.objectDecisionReceipts
    delete this.current.pendingTakeovers
    if (pending.length) this.current.pendingTakeovers = pending
    if (preserve && prior.objectDecisionReceipts) this.current.objectDecisionReceipts = prior.objectDecisionReceipts
    // A reconnect can deliver the newest cursor before its prefix. Rebuild the active
    // frame set in wire order rather than appending older characters after newer ones.
    if (value.running && value.activeDeltas?.length) {
      for (const attemptId of activeIds ?? []) {
        const frames = value.activeDeltas.filter(d => d.attemptId === attemptId).sort((a,b) => a.index - b.index)
        const cached = this.attempts.get(attemptId)
        if (cached) {
          // A bounded snapshot can replay just a suffix. Do not erase a prefix already on screen.
          const indices = new Set(frames.map(frame => frame.index))
          if ([...cached.seen].some(index => !indices.has(index))) {
            for (const frame of frames) if (frame.index > cached.lastIndex) this.applyDelta(frame, false)
            continue
          }
          cached.chunks.clear()
          cached.seen.clear()
        }
        for (const frame of frames) this.applyDelta(frame, false)
      }
    }
    if (value.cursor !== undefined) this.cursor = Math.max(this.cursor, value.cursor)
    this.emitCurrent()
  }

  private applyDelta(delta: StreamDelta, emit = true) {
    if (!this.current || delta.sessionId !== this.current.binding.sessionId || !delta.attemptId) return
    if (delta.turn !== undefined && delta.step !== undefined && this.current.messages.some(m => m.role === 'assistant' && m.turn === delta.turn && (m.step ?? -1) >= delta.step!)) return
    const attempt = this.attempts.get(delta.attemptId) ?? { ...delta, id: delta.attemptId, ended: false, startedAt: Date.now(), lastIndex: -1, seen: new Set<number>(), chunks: new Map<number, StreamPart>() }
    this.attempts.set(delta.attemptId, attempt)
    if (delta.blockIndex !== undefined) {
      if (attempt.seen.has(delta.index)) return
      attempt.seen.add(delta.index)
      attempt.lastIndex = Math.max(attempt.lastIndex, delta.index)
    }
    // Legacy frames supplied a transport index only. Adjacent prose of the same
    // kind then belongs to the current block, even when the index advances.
    let index = delta.blockIndex
    if (index === undefined) {
      const last = [...attempt.chunks.entries()].at(-1)
      const continuous = last && last[1].type === delta.type && (last[1].type !== 'tool' || (delta.type === 'tool' && last[1].callId === delta.callId))
      index = continuous ? last[0] : (last?.[0] ?? -1) + 1
    }
    const prev = attempt.chunks.get(index)
    if (delta.type === 'tool') {
      const prior = prev?.type === 'tool' && prev.callId === delta.callId ? prev : undefined
      attempt.chunks.set(index, { ...prior, type: 'tool', key: `tool:${delta.callId}`, callId: delta.callId,
        name: delta.name || prior?.name || 'tool', status: 'preparing', ...(delta.input !== undefined ? { input: delta.input } : {}) })
    } else {
      const prefix = delta.replace ? '' : prev?.type === delta.type ? prev.text : delta.truncated ? '〔重连前的早期片段已省略〕\n' : ''
      attempt.chunks.set(index, { type: delta.type, text: prefix + delta.text })
    }
    if (emit) this.emitCurrent()
  }

  async loadEarlier() {
    const prior = this.current, ctl = this.selection
    if (!prior?.hasMore || prior.beforeSeq == null || this.paging || !ctl) return
    this.paging = true
    this.emitCurrent()
    let failed = false
    try {
      const page = await request<LiveSession>(`sessions/${encodeURIComponent(prior.binding.sessionId)}?beforeSeq=${prior.beforeSeq}`, undefined, ctl.signal)
      if (ctl.signal.aborted || !this.current) return
      if (page.binding.sessionId !== prior.binding.sessionId || page.binding.topicId !== prior.binding.topicId || page.binding.presetId !== prior.binding.presetId || (page.hasMore && (page.beforeSeq == null || page.beforeSeq >= prior.beforeSeq))) throw new Error('历史记录分页游标无效')
      this.hasHistory = true
      this.history = joinHistory(page.messages, this.history)
      this.current = { ...this.current, messages: joinHistory(this.history, this.latest), beforeSeq: page.beforeSeq ?? null, hasMore: !!page.hasMore }
    } catch (error) {
      if (!ctl.signal.aborted) {
        failed = true
        this.paging = false
        this.update({ ...this.current!, loadingEarlier: false })
        throw error
      }
    } finally {
      this.paging = false
      if (!ctl.signal.aborted && !failed) this.emitCurrent()
    }
  }

  async open(presetId?: string, topicId?: string, sessionId?: string, fresh = false) {
    this.dispose()
    this.update(null)
    const ctl = new AbortController()
    this.selection = ctl
    try {
      const binding = await request<Binding>(
        'sessions',
        { ...(!sessionId && presetId ? { presetId } : {}), ...(topicId ? { topicId } : {}), ...(sessionId ? { sessionId } : {}), ...(fresh ? { fresh: true } : {}) },
        ctl.signal,
      )
      ctl.signal.throwIfAborted()
      if (topicId !== undefined && binding.topicId !== topicId) throw new Error('会话不属于所选课题')
      if (!binding.sessionId || (sessionId ? binding.sessionId !== sessionId : binding.presetId !== presetId)) throw new Error('会话绑定与选定成员不符')

      const encodedId = encodeURIComponent(binding.sessionId)
      const route = `sessions/${encodedId}`
      const refresh = async () => {
        const value = await request<LiveSession>(route, undefined, ctl.signal)
        ctl.signal.throwIfAborted()
        if (value.binding.sessionId !== binding.sessionId || value.binding.presetId !== binding.presetId || value.binding.topicId !== binding.topicId) {
          throw new Error('会话记录身份不符')
        }
        this.acceptSnapshot(value)
        if (value.capabilities?.objectDecisions) {
          try { await this.refreshDecisions() } catch (error) { if (!ctl.signal.aborted) this.fail(String(error)) }
          ctl.signal.throwIfAborted()
        }
      }

      await refresh()

      if (typeof EventSource === 'function') {
        const afterSeq = this.current?.cursor ?? 0
        const es = new EventSource(`/werden/api/sessions/${encodedId}/stream?afterSeq=${afterSeq}`, {
          withCredentials: true,
        })
        this.source = es
        const acceptSnapshot = (raw: string) => {
          if (ctl.signal.aborted) return
          try {
            const payload = JSON.parse(raw) as LiveSession
            if (payload.binding?.sessionId !== binding.sessionId || payload.binding.topicId !== binding.topicId || payload.binding.presetId !== binding.presetId) return
            if (payload.cursor !== undefined && payload.cursor < this.cursor) return
            this.acceptSnapshot(payload)
          } catch (error) {
            this.fail(`解析实时快照失败：${String(error)}`)
          }
        }
        const invalidate = () => {
          if (ctl.signal.aborted || !this.current?.capabilities?.objectDecisions) return
          void this.refreshDecisions().catch(error => { if (!ctl.signal.aborted) this.fail(String(error)) })
        }
        es.addEventListener('snapshot', ev => { acceptSnapshot((ev as MessageEvent<string>).data); invalidate() })
        es.addEventListener('object-decision-changed', ev => {
          if (ctl.signal.aborted) return
          try {
            const event = JSON.parse((ev as MessageEvent<string>).data) as { sessionId: string; topicId: string }
            if (event.sessionId === binding.sessionId && event.topicId === binding.topicId) invalidate()
          } catch (error) { this.fail(`无法读取研究者决定通知：${String(error)}`) }
        })
        es.addEventListener('update', ev => acceptSnapshot((ev as MessageEvent<string>).data))
        es.addEventListener('delta', ev => {
          if (ctl.signal.aborted) return
          try {
            const event = ev as MessageEvent<string>
            const delta = JSON.parse(event.data) as StreamDelta
            const cursor = delta.cursor ?? (event.lastEventId ? Number(event.lastEventId) : undefined)
            if (cursor !== undefined && cursor <= this.cursor) return
            if (cursor !== undefined) this.cursor = cursor
            this.applyDelta(delta)
          } catch (error) {
            this.fail(`解析流式增量失败：${String(error)}`)
          }
        })
        es.addEventListener('stream-end', ev => {
          if (ctl.signal.aborted) return
          try {
            const { sessionId, attemptId, outcome, cursor } = JSON.parse((ev as MessageEvent<string>).data) as {
              sessionId?: string; attemptId: string; outcome?: { kind: string }; cursor?: number
            }
            if ((sessionId && sessionId !== binding.sessionId) || (cursor !== undefined && cursor <= this.cursor)) return
            if (cursor !== undefined) this.cursor = cursor
            const attempt = this.attempts.get(attemptId)
            if (outcome?.kind === 'abandoned') this.attempts.delete(attemptId)
            else if (attempt) attempt.ended = true
            this.emitCurrent()
          } catch (error) { this.fail(String(error)) }
        })
        es.addEventListener('status', ev => {
          if (ctl.signal.aborted || !this.current) return
          try {
            const payload = JSON.parse((ev as MessageEvent<string>).data) as { status?: string }
            const running = payload.status === 'running' || payload.status === 'streaming' || payload.status === 'busy'
            this.current = { ...this.current, running }
            this.emitCurrent()
          } catch (error) {
            this.fail(`解析状态更新失败：${String(error)}`)
          }
        })
        es.addEventListener('stream-error', ev => {
          if (ctl.signal.aborted) return
          try {
            const payload = JSON.parse((ev as MessageEvent<string>).data) as { message?: string }
            if (payload.message) this.fail(payload.message)
          } catch (error) {
            this.fail(String(error))
          }
        })
      } else {
        const poll = async () => {
          try {
            await refresh()
          } catch (e) {
            if (!ctl.signal.aborted) this.fail(String(e))
          } finally {
            if (!ctl.signal.aborted) this.timer = setTimeout(() => void poll(), 1500)
          }
        }
        this.timer = setTimeout(() => void poll(), 1500)
      }

      return this.current
    } catch (e) {
      if (ctl.signal.aborted) return null
      throw e
    }
  }

  async upload(file: File, onProgress?: (progress: number) => void) {
    const session = this.current, ctl = this.selection
    if (!session || !ctl) throw new Error('请先打开一个科研会话')
    const url = `/werden/api/sessions/${encodeURIComponent(session.binding.sessionId)}/upload?name=${encodeURIComponent(file.name)}`
    if (onProgress) return uploadWithProgress(url, file, ctl.signal, onProgress)
    const response = await fetch(url, {
      method: 'POST', body: file, credentials: 'same-origin', signal: ctl.signal,
      headers: { 'Content-Type': file.type || 'application/octet-stream' },
    })
    if (!response.ok) throw new Error(`上传失败：${file.name}（${response.status}）`)
    const value = await response.json() as { receiptId?: string }
    ctl.signal.throwIfAborted()
    if (!value.receiptId) throw new Error('宿主未返回附件回执')
    return value.receiptId
  }


  async send(text: string, mode?: 'steer' | 'queue', receiptIds?: string[], options?: { domainKnowledge?: boolean; manuscriptSelection?: ManuscriptSelection }) {
    const session = this.current
    const ctl = this.selection
    if (!session || !ctl) throw new Error('请先打开一个科研会话')
    const selection = options?.manuscriptSelection
    if (selection && (!session.capabilities?.manuscriptSelection || !text.trim() || selection.topicId !== session.binding.topicId)) {
      throw new Error('选段必须与当前科研会话同课题，并附上明确提问')
    }
    await request(
      `sessions/${encodeURIComponent(session.binding.sessionId)}/prompt`,
      {
        text,
        ...(selection ? { manuscriptSelection: selection } : {}),
        ...(mode ? { mode } : {}),
        ...(receiptIds?.length ? { receiptIds } : {}),
        // Written before the turn starts so this exact turn matches the composer switch.
        ...(options?.domainKnowledge !== undefined ? { domainKnowledge: options.domainKnowledge } : {}),
      },
      ctl.signal,
    )
    ctl.signal.throwIfAborted()
  }

  /**
   * Run one slash-command line through the host registry (DSH composer parity).
   * @param line - composer line including the leading slash.
   * @returns the host outcome; `matched: false` means it is not a command.
   */
  async runCommand(line: string): Promise<LiveCommandOutcome> {
    const session = this.current, ctl = this.selection
    if (!session || !ctl) throw new Error('请先打开一个科研会话')
    return request<LiveCommandOutcome>(
      `sessions/${encodeURIComponent(session.binding.sessionId)}/command`,
      { line },
      ctl.signal,
    )
  }

  /**
   * Switch the session's permission preset through its one official write path.
   * @param preset - preset name from the host catalog (`read-only` / `workspace-write` / `danger-full-access`).
   */
  async setPermission(preset: string): Promise<void> {
    const result = await this.runCommand(`/permission ${preset}`)
    if (!result.matched) {
      throw new Error(result.degraded ? '当前宿主未提供权限预设接口' : '当前宿主没有 /permission 指令')
    }
    if (result.kind === 'error') throw new Error(result.text ?? '权限预设切换失败')
    if (this.current) {
      this.current = { ...this.current, permission: preset }
      this.emitCurrent()
    }
  }

  async selectModel(selection: { provider: string; model: string; reasoningEffort?: string }) {
    const session = this.current
    const ctl = this.selection
    if (!session || !ctl) throw new Error('请先打开一个科研会话')
    const previous = session.modelSelection ?? null
    this.current = { ...session, modelSelection: selection }
    this.emitCurrent()
    try {
      const response = await request<{ selected: { provider: string; model: string; reasoningEffort?: string } }>(
        `sessions/${encodeURIComponent(session.binding.sessionId)}/model`,
        selection,
        ctl.signal,
      )
      ctl.signal.throwIfAborted()
      if (this.current?.binding.sessionId === session.binding.sessionId) {
        this.current = { ...this.current, modelSelection: response.selected }
        this.emitCurrent()
      }
      return response.selected
    } catch (error) {
      if (!ctl.signal.aborted && this.current?.binding.sessionId === session.binding.sessionId) {
        this.current = { ...this.current, modelSelection: previous }
        this.emitCurrent()
      }
      throw error
    }
  }

  /** Reload only the authenticated session's approvals. A newer invalidation always wins. */
  async refreshDecisions(): Promise<void> {
    const session = this.current, ctl = this.selection
    if (!session?.capabilities?.objectDecisions || !ctl) return
    const { sessionId, topicId } = session.binding
    const epoch = ++this.decisionEpoch
    const current = () => !ctl.signal.aborted && this.decisionEpoch === epoch && this.current?.binding.sessionId === sessionId && this.current.binding.topicId === topicId
    const clear = () => {
      if (!this.current) return
      clearTimeout(this.decisionExpiry)
      this.current = { ...this.current, pendingTakeovers: (this.current.pendingTakeovers ?? []).filter(row => row.channel !== 'werden-decision') }
      delete this.current.objectDecisionReceipts
    }
    try {
      const result = await request<{ sessionId: string; topicId: string; pending: ObjectDecisionTakeover[]; receipts: ObjectDecisionReceipt[] }>(
        `sessions/${encodeURIComponent(sessionId)}/object-decisions`, undefined, ctl.signal)
      if (!current() || !this.current) return
      if (result.sessionId !== sessionId || result.topicId !== topicId || !Array.isArray(result.pending) || !Array.isArray(result.receipts) ||
          [...result.pending, ...result.receipts].some(row => row.sessionId !== sessionId || row.topicId !== topicId) ||
          result.receipts.some(row => !validReceipt(row)) ||
          result.pending.some(row => row.type !== 'approval' || row.channel !== 'werden-decision' || !row.id?.trim() || !row.objectId?.trim() || !row.detail?.trim() ||
            !Number.isSafeInteger(row.expectedRevision) || !Number.isSafeInteger(row.expiresAt) || !/^[0-9a-f]{64}$/.test(row.digest))) {
        throw new Error('科研决定与当前会话不匹配')
      }
      clear()
      const pending = result.pending.filter(row => row.expiresAt > Date.now())
      this.current = { ...this.current, pendingTakeovers: [...(this.current.pendingTakeovers ?? []), ...pending], objectDecisionReceipts: result.receipts }
      const expiry = Math.min(...pending.map(row => row.expiresAt))
      if (Number.isFinite(expiry)) this.decisionExpiry = setTimeout(() => {
        if (current()) void this.refreshDecisions().catch(error => { if (!ctl.signal.aborted) this.fail(String(error)) })
      }, Math.min(2_147_483_647, Math.max(1, expiry - Date.now())))
      this.emitCurrent()
    } catch (error) {
      if (!current()) return
      clear()
      const err = error as { status?: unknown; code?: unknown; message?: unknown } | null
      if (err?.status === 403 || err?.code === 'DECISION_FORBIDDEN' || (typeof err?.message === 'string' && err.message.includes('DECISION_FORBIDDEN'))) {
        if (this.current?.capabilities?.objectDecisions) {
          this.current = { ...this.current, capabilities: { ...this.current.capabilities, objectDecisions: false } }
        }
        this.emitCurrent()
        return
      }
      this.emitCurrent()
      throw error
    }
  }

  async decideObject(id: string, allow: boolean): Promise<ObjectDecisionReceipt> {
    const session = this.current, ctl = this.selection
    const card = session?.pendingTakeovers?.find((item): item is ObjectDecisionTakeover => item.channel === 'werden-decision' && item.id === id)
    if (!session?.capabilities?.objectDecisions || !ctl || !card || typeof allow !== 'boolean' || card.sessionId !== session.binding.sessionId ||
        card.topicId !== session.binding.topicId || card.expiresAt <= Date.now() || this.answering.has(id)) throw new Error('当前会话无此待决项或已在处理')
    this.answering.add(id)
    try {
      const result = await request<ObjectDecisionReceipt>(`sessions/${encodeURIComponent(card.sessionId)}/object-decisions/${encodeURIComponent(id)}`,
        { decision: allow ? 'accept' : 'decline', expectedRevision: card.expectedRevision, digest: card.digest }, ctl.signal)
      ctl.signal.throwIfAborted()
      if (!validReceipt(result) || result.id !== card.id || result.sessionId !== card.sessionId || result.topicId !== card.topicId || result.objectId !== card.objectId ||
          (result.status === 'applied' && result.draftRevision !== card.expectedRevision + 1) || (allow ? result.status === 'declined' : result.status !== 'declined')) {
        throw new Error('科研决定回执与建议不匹配，需重新核对')
      }
      return result
    } finally {
      if (!ctl.signal.aborted) {
        try { await this.refreshDecisions() } catch (error) { if (!ctl.signal.aborted) this.fail(String(error)) }
        if (!ctl.signal.aborted) this.answering.delete(id)
      }
    }
  }

  async approveRun(runId: string, allow: boolean): Promise<void> {
    const session = this.current
    const ctl = this.selection
    if (!session || !ctl) throw new Error('请先打开一个科研会话')
    if (!runId.trim() || !session.pendingTakeovers?.some(item =>
      item.type === 'approval' && item.channel === 'werden-run' && item.runId === runId,
    )) throw new Error('当前会话没有这条待批准的外部运行')
    await request('runs/approve', { runId, allow }, ctl.signal)
    ctl.signal.throwIfAborted()
  }

  async stop() {
    if (this.current && this.selection) {
      await request(`sessions/${encodeURIComponent(this.current.binding.sessionId)}/abort`, {}, this.selection.signal)
    }
  }

  /** Fork current session at optional inclusive seq (H60). */
  async branch(atSeq?: number): Promise<{ sessionId: string }> {
    const session = this.current
    const ctl = this.selection
    if (!session || !ctl) throw new Error('请先打开一个科研会话')
    return request<{ sessionId: string }>(
      `sessions/${encodeURIComponent(session.binding.sessionId)}/branch`,
      atSeq !== undefined ? { atSeq } : {},
      ctl.signal,
    )
  }

  async editQueue(itemId: string, text: string): Promise<void> {
    const session = this.current
    const ctl = this.selection
    if (!session || !ctl) throw new Error('请先打开一个科研会话')
    await request(
      `sessions/${encodeURIComponent(session.binding.sessionId)}/queue/${encodeURIComponent(itemId)}`,
      { text },
      ctl.signal,
      'PATCH',
    )
  }

  async removeQueue(itemId: string): Promise<void> {
    const session = this.current
    const ctl = this.selection
    if (!session || !ctl) throw new Error('请先打开一个科研会话')
    await request(
      `sessions/${encodeURIComponent(session.binding.sessionId)}/queue/${encodeURIComponent(itemId)}`,
      undefined,
      ctl.signal,
      'DELETE',
    )
  }

  async steerQueue(itemId: string): Promise<void> {
    const session = this.current
    const ctl = this.selection
    if (!session || !ctl) throw new Error('请先打开一个科研会话')
    await request(
      `sessions/${encodeURIComponent(session.binding.sessionId)}/queue/${encodeURIComponent(itemId)}/steer`,
      {},
      ctl.signal,
      'POST',
    )
  }
}

export type ThreadCallbacks = Pick<
  AgentChatThreadProps,
  | 'onToolDecision'
  | 'onRegenerate'
  | 'onBranch'
  | 'onOpenArtifact'
  | 'onOpenDeliverable'
  | 'onOpenSubagentSession'
  | 'onOpenCitation'
  | 'onActivateLink'
>
