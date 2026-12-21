type Frame = Record<string, unknown>
type RequestId = string | number

export type InteractiveProtocolEvent =
  | { kind: 'ready' }
  | { kind: 'session'; sessionId: string }
  | { kind: 'text-delta'; text: string }
  | { kind: 'result'; sessionId: string; text: string }
  | { kind: 'error'; code: string; message: string; fatal: boolean }
  | { kind: 'approval-denied'; requestId: RequestId; method: string }

export interface InteractiveProtocolStep {
  /** Write these LF-terminated frames before handling fatal events from the same step. */
  outbound: readonly string[]
  events: readonly InteractiveProtocolEvent[]
}

/** One connection and at most one outstanding text turn. The caller owns framing and transport. */
export interface InteractiveProtocolCodec {
  start(): InteractiveProtocolStep
  submit(text: string): InteractiveProtocolStep
  /** Consume one complete stdout line, with or without its trailing newline. */
  receive(line: string): InteractiveProtocolStep
  /** Signal stdout EOF. A partial response never becomes a result. */
  finish(): InteractiveProtocolStep
}

const MAX_LINE = 8 * 1024 * 1024
const MAX_TEXT = 256 * 1024
const DENIAL = 'This conversation accepts text only. Tool use and approvals are disabled.'

function step(events: InteractiveProtocolEvent[] = [], ...outbound: Frame[]): InteractiveProtocolStep {
  return { events, outbound: outbound.map(frame => `${JSON.stringify(frame)}\n`) }
}

function frame(value: unknown): Frame | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Frame : undefined
}

function identifier(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 256 && !/\s|[\x00-\x1f\x7f]/u.test(value)
}

function requestId(value: unknown): value is RequestId {
  return identifier(value) || (typeof value === 'number' && Number.isSafeInteger(value))
}

abstract class Codec implements InteractiveProtocolCodec {
  protected phase: 'new' | 'opening' | 'idle' | 'turn' | 'closed' = 'new'
  protected sessionId?: string

  abstract start(): InteractiveProtocolStep
  protected abstract user(text: string): InteractiveProtocolStep
  protected abstract message(message: Frame): InteractiveProtocolStep

  submit(text: string): InteractiveProtocolStep {
    if (this.phase !== 'idle') return this.misuse()
    if (typeof text !== 'string' || !text.trim() || text.length > MAX_TEXT) {
      return step([{ kind: 'error', code: 'INTERACTIVE_INPUT', message: 'Expected a nonempty bounded text prompt.', fatal: false }])
    }
    this.phase = 'turn'
    return this.user(text)
  }

  receive(line: string): InteractiveProtocolStep {
    if (this.phase === 'closed') return step()
    if (this.phase === 'new') return this.misuse()
    if (line.length > MAX_LINE) return this.protocolError('Protocol line exceeds the size limit.')
    if (!line.trim()) return step()
    let message: Frame | undefined
    try {
      message = frame(JSON.parse(line))
    } catch {
      return this.protocolError('Invalid JSON protocol line.')
    }
    return message ? this.message(message) : this.protocolError('Expected a JSON protocol object.')
  }

  finish(): InteractiveProtocolStep {
    if (this.phase === 'opening' || this.phase === 'turn') {
      return this.fail('INTERACTIVE_INCOMPLETE', 'The stream closed before protocol completion.')
    }
    this.phase = 'closed'
    return step()
  }

  protected misuse(): InteractiveProtocolStep {
    return step([{ kind: 'error', code: 'INTERACTIVE_STATE', message: 'The codec is not ready for this operation.', fatal: false }])
  }

  protected protocolError(message: string): InteractiveProtocolStep {
    return this.fail('INTERACTIVE_PROTOCOL', message)
  }

  protected fail(code: string, message: string): InteractiveProtocolStep {
    this.phase = 'closed'
    return step([{ kind: 'error', code, message, fatal: true }])
  }

  protected deny(id: RequestId, method: string, response: Frame): InteractiveProtocolStep {
    const failure = this.fail('INTERACTIVE_POLICY', DENIAL)
    return step([{ kind: 'approval-denied', requestId: id, method }, ...failure.events], response)
  }

  protected complete(text: string): InteractiveProtocolStep {
    if (!this.sessionId || !text.trim()) return this.protocolError('The completed turn has no session ID or usable text.')
    if (text.length > MAX_TEXT) return this.protocolError('Turn text exceeds the size limit.')
    this.phase = 'idle'
    return step([{ kind: 'result', sessionId: this.sessionId, text }])
  }
}

export interface ClaudeInteractiveOptions {
  /** When set, launch the CLI with --resume and this same ID. */
  sessionId?: string
}

// https://code.claude.com/docs/en/headless.md#stream-responses
// https://github.com/anthropics/claude-agent-sdk-python/blob/main/src/claude_agent_sdk/client.py
// https://github.com/anthropics/claude-agent-sdk-python/blob/main/src/claude_agent_sdk/_internal/query.py
class ClaudeCodec extends Codec {
  private streamed = 0

  constructor(private readonly expectedSessionId?: string) { super() }

  start(): InteractiveProtocolStep {
    if (this.phase !== 'new') return this.misuse()
    if (this.expectedSessionId !== undefined && !identifier(this.expectedSessionId)) {
      return this.protocolError('Invalid Claude resume session ID.')
    }
    // Print-mode stream-json accepts input before system/init; waiting for init here can deadlock.
    this.phase = 'idle'
    return step([{ kind: 'ready' }])
  }

  protected user(text: string): InteractiveProtocolStep {
    this.streamed = 0
    return step([], {
      type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null,
      session_id: this.sessionId ?? this.expectedSessionId ?? 'default',
      // Anthropic's SDK uses this flag for verbatim prompts (including leading slash text).
      client_composed: true,
    })
  }

  protected message(message: Frame): InteractiveProtocolStep {
    if (typeof message.type !== 'string') return this.protocolError('Missing Claude message type.')
    if (message.type === 'control_request') {
      const request = frame(message.request)
      if (!identifier(message.request_id) || typeof request?.subtype !== 'string') {
        return this.protocolError('Malformed Claude control request.')
      }
      const payload = request.subtype === 'can_use_tool'
        ? { subtype: 'success', response: { behavior: 'deny', message: DENIAL } }
        : { subtype: 'error', error: DENIAL }
      return this.deny(message.request_id, request.subtype, {
        type: 'control_response', response: { request_id: message.request_id, ...payload },
      })
    }
    if (message.session_id !== undefined || message.type === 'result' || (message.type === 'system' && message.subtype === 'init')) {
      const expected = this.sessionId ?? this.expectedSessionId
      if (!identifier(message.session_id) || (expected !== undefined && message.session_id !== expected)) {
        return this.protocolError('Missing or mismatched Claude session ID.')
      }
    }
    if (message.type === 'error') return this.fail('INTERACTIVE_REMOTE', 'Claude reported a protocol error.')
    if (message.type === 'system' && message.subtype === 'permission_denied') return this.fail('INTERACTIVE_POLICY', DENIAL)
    if (message.type === 'system' && message.subtype === 'init') {
      if (Array.isArray(message.tools) && message.tools.length > 0) return this.fail('INTERACTIVE_POLICY', DENIAL)
    }

    const events: InteractiveProtocolEvent[] = []
    if (!this.sessionId && identifier(message.session_id)) {
      this.sessionId = message.session_id
      events.push({ kind: 'session', sessionId: this.sessionId })
    }
    if (message.type === 'result') {
      if (this.phase !== 'turn') return this.protocolError('Unexpected Claude result without a pending turn.')
      if (Array.isArray(message.permission_denials) && message.permission_denials.length > 0) return this.fail('INTERACTIVE_POLICY', DENIAL)
      if (message.subtype !== 'success' || message.is_error !== false) return this.fail('INTERACTIVE_REMOTE', 'Claude did not complete the turn successfully.')
      if (typeof message.result !== 'string') return this.protocolError('Missing Claude result text.')
      const result = this.complete(message.result)
      return step([...events, ...result.events])
    }
    if (message.type !== 'assistant' && message.type !== 'stream_event') return step(events)
    if (this.phase !== 'turn' || !this.sessionId || message.session_id !== this.sessionId) {
      return this.protocolError('Unexpected unscoped Claude assistant output.')
    }
    if (message.parent_tool_use_id != null) return this.fail('INTERACTIVE_POLICY', DENIAL)
    if (message.type === 'assistant') {
      const content = frame(message.message)?.content
      if (!Array.isArray(content)) return this.protocolError('Malformed Claude assistant message.')
      if (content.some(block => this.isToolBlock(frame(block)?.type))) return this.fail('INTERACTIVE_POLICY', DENIAL)
      // The full assistant message repeats stream deltas. The terminal result supplies final text.
      return step(events)
    }
    const event = frame(message.event)
    const delta = frame(event?.delta)
    if (this.isToolBlock(frame(event?.content_block)?.type) || delta?.type === 'input_json_delta') {
      return this.fail('INTERACTIVE_POLICY', DENIAL)
    }
    if (event?.type !== 'content_block_delta' || delta?.type !== 'text_delta') return step(events)
    if (typeof delta.text !== 'string') return this.protocolError('Malformed Claude text delta.')
    this.streamed += delta.text.length
    if (this.streamed > MAX_TEXT) return this.protocolError('Turn text exceeds the size limit.')
    return step([...events, { kind: 'text-delta', text: delta.text }])
  }

  private isToolBlock(type: unknown): boolean {
    return typeof type === 'string' && /tool_(?:use|result)$/.test(type)
  }
}

export function createClaudeInteractiveCodec(options: ClaudeInteractiveOptions = {}): InteractiveProtocolCodec {
  return new ClaudeCodec(options.sessionId)
}

export interface CodexInteractiveOptions {
  resumeThreadId?: string
  clientInfo?: { name: string; title: string; version: string }
}

const THREAD_POLICY = { approvalPolicy: 'never', sandbox: 'read-only' }
const TURN_POLICY = { approvalPolicy: 'never', sandboxPolicy: { type: 'readOnly', networkAccess: false } }
const CODEX_ACTIVITY = new Set([
  'commandExecution', 'fileChange', 'mcpToolCall', 'dynamicToolCall', 'collabToolCall',
  'webSearch', 'imageView', 'functionCallOutput',
])

// https://learn.chatgpt.com/docs/app-server.md
// https://github.com/openai/codex/tree/main/codex-rs/app-server-protocol/schema/json/v2
class CodexCodec extends Codec {
  private nextId = 0
  private pendingId: number | undefined
  private turnId: string | undefined
  private items = new Map<string, { text: string; complete: boolean }>()
  private streamed = 0
  private totalText = 0

  constructor(private readonly resumeThreadId?: string, private readonly clientInfo = {
    name: 'werden_science', title: 'Werden Science', version: '0.1.0',
  }) { super() }

  start(): InteractiveProtocolStep {
    if (this.phase !== 'new') return this.misuse()
    if (this.resumeThreadId !== undefined && !identifier(this.resumeThreadId)) {
      return this.protocolError('Invalid Codex resume thread ID.')
    }
    this.phase = 'opening'
    const { name, title, version } = this.clientInfo
    return step([], this.request('initialize', { clientInfo: { name, title, version } }))
  }

  protected user(text: string): InteractiveProtocolStep {
    this.items.clear()
    this.turnId = undefined
    this.streamed = 0
    this.totalText = 0
    return step([], this.request('turn/start', {
      threadId: this.sessionId, input: [{ type: 'text', text }], ...TURN_POLICY,
    }))
  }

  private request(method: string, params: Frame): Frame {
    const id = this.nextId++
    this.pendingId = id
    return { id, method, params }
  }

  protected message(message: Frame): InteractiveProtocolStep {
    if ('method' in message) {
      if (typeof message.method !== 'string') return this.protocolError('Malformed Codex method.')
      if ('id' in message) return this.rejectRequest(message.id, message.method)
      return this.notification(message.method, frame(message.params))
    }
    if (this.pendingId === undefined || message.id !== this.pendingId) return this.protocolError('Unmatched Codex response.')
    const id = this.pendingId
    this.pendingId = undefined
    if ('error' in message) return this.fail('INTERACTIVE_REMOTE', 'Codex rejected a protocol request.')
    const result = frame(message.result)
    if (!result) return this.protocolError('Missing Codex response result.')
    if (id === 0) {
      return step([], { method: 'initialized', params: {} }, this.resumeThreadId
        ? this.request('thread/resume', { ...THREAD_POLICY, threadId: this.resumeThreadId })
        : this.request('thread/start', THREAD_POLICY))
    }
    if (id === 1) {
      const thread = frame(result.thread)
      if (!identifier(thread?.id) || (this.resumeThreadId !== undefined && thread.id !== this.resumeThreadId)) {
        return this.protocolError('Missing or mismatched Codex thread ID.')
      }
      const sandbox = frame(result.sandbox)
      if (result.approvalPolicy !== 'never' || sandbox?.type !== 'readOnly' || (sandbox.networkAccess !== undefined && sandbox.networkAccess !== false)) {
        return this.fail('INTERACTIVE_POLICY', 'Codex did not confirm the requested read-only policy.')
      }
      this.sessionId = thread.id
      this.phase = 'idle'
      return step([{ kind: 'session', sessionId: thread.id }, { kind: 'ready' }])
    }
    const turn = frame(result.turn)
    if (!identifier(turn?.id) || turn.status !== 'inProgress' || (this.turnId !== undefined && this.turnId !== turn.id)) {
      return this.protocolError('Missing or mismatched Codex turn start acknowledgement.')
    }
    this.turnId = turn.id
    return step()
  }

  private rejectRequest(id: unknown, method: string): InteractiveProtocolStep {
    if (!requestId(id)) return this.protocolError('Malformed Codex server request ID.')
    let rejection: Frame
    switch (method) {
      case 'item/commandExecution/requestApproval':
      case 'item/fileChange/requestApproval':
        rejection = { result: { decision: 'decline' } }
        break
      case 'item/permissions/requestApproval':
        rejection = { result: { permissions: {}, scope: 'turn' } }
        break
      case 'mcpServer/elicitation/request':
        rejection = { result: { action: 'decline', content: null } }
        break
      default:
        // Never service dynamic tooling, credential requests, legacy approvals, or future methods.
        rejection = { error: { code: -32601, message: DENIAL } }
    }
    return this.deny(id, method, { id, ...rejection })
  }

  private notification(method: string, params: Frame | undefined): InteractiveProtocolStep {
    if (method === 'error' && params?.willRetry !== true) {
      if (params?.threadId && this.sessionId && params.threadId !== this.sessionId) return step()
      if (params?.turnId && this.turnId && params.turnId !== this.turnId) return step()
      return this.fail('INTERACTIVE_REMOTE', 'Codex reported a protocol error.')
    }
    if (this.phase !== 'turn') return step()
    if (!['turn/started', 'turn/completed', 'item/started', 'item/completed', 'item/agentMessage/delta', 'turn/diff/updated'].includes(method)) return step()
    if (!identifier(params?.threadId)) return this.protocolError('Codex event has no thread ID.')
    if (params.threadId !== this.sessionId) return step()
    const turn = frame(params.turn)
    const eventTurn = method.startsWith('turn/') && method !== 'turn/diff/updated' ? turn?.id : params.turnId
    if (!identifier(eventTurn)) return this.protocolError('Codex event has no turn ID.')
    if (this.turnId !== undefined && eventTurn !== this.turnId) return step()
    if (method === 'turn/started') {
      // The start notification may precede the turn/start response. That response must still match.
      if (turn?.status !== 'inProgress') return this.protocolError('Invalid Codex turn start notification.')
      this.turnId = eventTurn
      return step()
    }
    if (this.turnId === undefined) return this.protocolError('Codex turn output arrived before its start.')
    if (method === 'turn/completed') {
      if (this.pendingId !== undefined) return this.protocolError('Codex turn completed before start acknowledgement.')
      if (turn?.status !== 'completed' || turn.error != null) {
        return this.fail('INTERACTIVE_REMOTE', 'Codex did not complete the turn successfully.')
      }
      return this.complete([...this.items.values()].map(item => item.text).join(''))
    }
    if (method === 'turn/diff/updated') return this.fail('INTERACTIVE_POLICY', DENIAL)
    const item = frame(params.item)
    if (method === 'item/agentMessage/delta') return this.recordText(params.itemId, params.delta, false)
    if (typeof item?.type !== 'string') return this.protocolError('Malformed Codex item notification.')
    if (CODEX_ACTIVITY.has(item.type)) return this.fail('INTERACTIVE_POLICY', DENIAL)
    if (method === 'item/completed' && item.type === 'agentMessage') return this.recordText(item.id, item.text, true)
    return step()
  }

  private recordText(id: unknown, text: unknown, complete: boolean): InteractiveProtocolStep {
    if (!identifier(id) || typeof text !== 'string') return this.protocolError('Malformed Codex text item.')
    const previous = this.items.get(id)
    if (previous?.complete || (!previous && this.items.size >= 1024)) return this.protocolError('Unexpected Codex text item.')
    const priorLength = previous?.text.length ?? 0
    const added = complete ? text.length - priorLength : text.length
    if (!complete) this.streamed += text.length
    if (this.totalText + added > MAX_TEXT || this.streamed > MAX_TEXT) return this.protocolError('Turn text exceeds the size limit.')
    this.totalText += added
    this.items.set(id, { text: complete ? text : (previous?.text ?? '') + text, complete })
    return complete ? step() : step([{ kind: 'text-delta', text }])
  }
}

export function createCodexInteractiveCodec(options: CodexInteractiveOptions = {}): InteractiveProtocolCodec {
  return new CodexCodec(options.resumeThreadId, options.clientInfo)
}
