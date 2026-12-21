import { setImmediate } from 'node:timers/promises'
import { empty, hidden, milliseconds, privateRow, row, string, visible, type Message, type Row, type Transcript } from './text.ts'

interface Node { parent: string; message: Message | undefined }

/** Pi appends edits as a tree. Only render the current leaf's ancestor chain; never mix alternate branches. */
function branch(tree: Map<string, Node>, leaf: string, result: Transcript) {
  const seen = new Set<string>()
  while (leaf) {
    const node = tree.get(leaf)
    if (!node || seen.has(leaf)) return empty('BROKEN_BRANCH')
    seen.add(leaf)
    if (node.message) result.messages.push(node.message)
    leaf = node.parent
  }
  result.messages.reverse()
  return result
}

const claudeFormats = new Set(['claude', 'qoder', 'qoder-cn', 'qoder-work'])
const buddyFormats = new Set(['codebuddy', 'codebuddy-cn', 'workbuddy', 'workbuddy-ai'])

function project(source: string, e: Row, result: Transcript) {
  const payload = row(e.payload)
  const message = row(e.message)
  if (hidden(e) || hidden(payload) || hidden(message)
    || (e.role != null && e.role !== 'user' && e.role !== 'assistant')) return
  if (source === 'codex') {
    if (e.type === 'session_meta') {
      result.directory ||= string(payload.cwd)
      result.title ||= string(payload.title)
    }
    if (e.type === 'response_item' && payload.type === 'message' && payload.subtype == null
      && (e.role == null || e.role === payload.role)
      && (payload.phase == null || payload.phase === 'commentary' || payload.phase === 'final_answer')) {
      return visible(payload.role, payload.content)
    }
  } else if (source === 'pi') {
    if (e.type === 'session') result.directory ||= string(e.cwd)
    if (e.type === 'session_info') result.title = string(e.name)
    if (e.type === 'message' && e.subtype == null && (message.type == null || message.type === 'message')) return visible(message.role, message.content)
  } else if (claudeFormats.has(source)) {
    if (e.type === 'custom-title') result.title = string(e.customTitle)
    if (e.type === 'ai-title') result.title ||= string(e.aiTitle)
    if (e.type === 'user' || e.type === 'assistant') {
      result.directory ||= string(e.cwd)
      if (e.subtype != null || (message.type != null && message.type !== 'message')) return
      if (message.role == null || message.role === e.type) return visible(e.type, message.content)
    }
  } else if (source === 'qwen') {
    if (e.type === 'system' && e.subtype === 'custom_title') result.title = string(row(e.systemPayload).customTitle)
    if (e.subtype == null && Array.isArray(message.parts) && (message.role == null || message.role === e.type)) {
      result.directory ||= string(e.cwd)
      return visible(e.type, message.parts, true)
    }
  } else if (buddyFormats.has(source)) {
    if (e.type === 'custom-title') result.title = string(e.customTitle)
    if (e.type === 'ai-title') result.title ||= string(e.aiTitle)
    if (e.type === 'message' && e.subtype == null) {
      result.directory ||= string(e.cwd)
      return visible(e.role, e.content)
    }
  } else if (source === 'copilot' && (e.type === 'user.message' || e.type === 'assistant.message')) {
    const data = row(e.data)
    if (!hidden(data) && data.parentToolCallId == null && data.toolCallId == null && e.parentToolCallId == null) {
      const role = e.type === 'user.message' ? 'user' : 'assistant'
      if ((data.role == null || data.role === role) && (data.type == null || data.type === 'message')) return visible(role, data.content)
    }
  } else if (source === 'openclaw') {
    if (e.type === 'message' && e.subtype == null && (message.type == null || message.type === 'message')
      && (e.role == null || message.role === e.role)) return visible(message.role, message.content)
  } else if (source === 'droid' || source === 'omp' || source === 'kimi') {
    // The older flat transcript is not a general JSONL fallback. Extra envelope keys are ambiguous.
    if (Object.keys(e).every(key => ['role', 'content', 'id', 'sessionId', 'timestamp', 'created_at', 'ts'].includes(key))) {
      return visible(e.role, e.content)
    }
  }
  return undefined
}

/** ACP emits text in chunks. Sanitize only after concatenation so a split token cannot bypass redaction. */
function acp(result: Transcript) {
  let current: { role: Message['role']; key: string; chunks: string[] } | undefined
  function flush() {
    if (!current) return
    const m = visible(current.role, current.chunks.join(''))
    if (m) result.messages.push(m)
    current = undefined
  }
  function push(e: Row) {
    const params = row(e.params)
    const update = row(params.update)
    const kind = update.sessionUpdate
    const role = kind === 'agent_message_chunk' ? 'assistant' : kind === 'user_message_chunk' ? 'user' : null
    if (!role || [e, params, update].some(hidden)) return flush()
    result.directory ||= string(params.cwd)
    const key = JSON.stringify([role, string(row(params._meta).promptId), string(update.name), string(update.context)])
    if (current?.key !== key) { flush(); current = { role, key, chunks: [] } }
    for (const raw of Array.isArray(update.content) ? update.content : [update.content]) {
      const part = row(raw)
      if (!hidden(part) && part.type === 'text') current.chunks.push(string(part.text))
    }
  }
  return { push, flush }
}

export async function parseLines(source: string, text: string, signal: AbortSignal, key: string): Promise<Transcript> {
  const result = empty()
  const tree = new Map<string, Node>()
  const chunks = source === 'grok' ? acp(result) : undefined
  let leaf = ''
  let count = 0
  let recognized = false
  for (let start = 0; start < text.length;) {
    signal.throwIfAborted()
    const lf = text.indexOf('\n', start)
    const line = text.slice(start, lf < 0 ? text.length : lf).trim()
    start = lf < 0 ? text.length : lf + 1
    if (!line) continue
    if (++count > 50_000 || line.length > 4_194_304) return empty('SESSION_SIZE_LIMIT')
    if (count % 256 === 0) await setImmediate(undefined, { signal })
    let event: Row
    try {
      event = row(JSON.parse(line))
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error
      if (source === 'pi') return empty('BROKEN_BRANCH')
      result.reason = 'DAMAGED_RECORD'
      continue
    }
    const payload = row(event.payload)
    const sessionId = source === 'codex' && event.type === 'session_meta' ? payload.id
      : source === 'pi' && event.type === 'session' ? event.id : undefined
    if (sessionId != null && string(sessionId).toLowerCase() !== key) return empty('UNSUPPORTED_FORMAT')
    if (privateRow(event) || privateRow(payload) || privateRow(row(event.message))
      || (source === 'copilot' && event.type === 'session.start' && hidden(row(event.data)))
      || ((event.type === 'session_meta' || event.type === 'session')
        && (hidden(event) || hidden(payload) || row(payload.source).subagent || payload.source === 'subagent'))) {
      return empty('PRIVATE_RECORD')
    }
    result.updatedAt = Math.max(result.updatedAt, milliseconds(event.timestamp ?? event.created_at))
    if (chunks) { chunks.push(event); continue }
    const message = project(source, event, result)
    recognized ||= message != null || (source === 'codex' && (event.type === 'session_meta' || event.type === 'response_item'))
      || (source === 'pi' && event.type === 'session') || (claudeFormats.has(source) && !!event.message && (event.type === 'user' || event.type === 'assistant'))
    if (source === 'pi' && event.type !== 'session') {
      const id = string(event.id)
      if (!id || tree.has(id) || (event.parentId != null && typeof event.parentId !== 'string')) return empty('BROKEN_BRANCH')
      tree.set(id, { parent: string(event.parentId), message })
      leaf = id
    } else if (message) result.messages.push(message)
  }
  chunks?.flush()
  if (count && !recognized && !result.messages.length && !result.reason) result.reason = 'UNSUPPORTED_FORMAT'
  return source === 'pi' ? branch(tree, leaf, result) : result
}

export interface TailMeta {
  updatedAt: number
  title: string
  customTitle: string
  directory: string
  privateRecord: boolean
}

/** Extract last-activity timestamp, late titles and privacy markers from the trailing slice of a clipped JSONL file. */
export async function parseTailMeta(source: string, text: string, signal: AbortSignal): Promise<TailMeta> {
  const meta: TailMeta = { updatedAt: 0, title: '', customTitle: '', directory: '', privateRecord: false }
  if (!text) return meta
  let count = 0
  for (let start = 0; start < text.length;) {
    signal.throwIfAborted()
    const lf = text.indexOf('\n', start)
    const line = text.slice(start, lf < 0 ? text.length : lf).trim()
    start = lf < 0 ? text.length : lf + 1
    if (!line || line.length > 4_194_304) continue
    if (++count % 256 === 0) await setImmediate(undefined, { signal })
    let event: Row
    try {
      event = row(JSON.parse(line))
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error
      continue
    }
    const payload = row(event.payload)
    if (privateRow(event) || privateRow(payload) || privateRow(row(event.message))
      || (source === 'copilot' && event.type === 'session.start' && hidden(row(event.data)))
      || ((event.type === 'session_meta' || event.type === 'session')
        && (hidden(event) || hidden(payload) || row(payload.source).subagent || payload.source === 'subagent'))) {
      meta.privateRecord = true
      return meta
    }
    meta.updatedAt = Math.max(meta.updatedAt, milliseconds(event.timestamp ?? event.created_at))
    if (claudeFormats.has(source) || buddyFormats.has(source)) {
      if (event.type === 'custom-title' && string(event.customTitle)) meta.customTitle = string(event.customTitle)
      if (event.type === 'ai-title' && string(event.aiTitle)) meta.title = string(event.aiTitle)
      if (string(event.cwd)) meta.directory ||= string(event.cwd)
    } else if (source === 'pi') {
      if (event.type === 'session_info' && string(event.name)) meta.customTitle = string(event.name)
      if (event.type === 'session' && string(event.cwd)) meta.directory ||= string(event.cwd)
    } else if (source === 'qwen') {
      if (event.type === 'system' && event.subtype === 'custom_title' && string(row(event.systemPayload).customTitle)) {
        meta.customTitle = string(row(event.systemPayload).customTitle)
      }
    } else if (source === 'codex') {
      if (event.type === 'session_meta') {
        if (string(payload.title)) meta.title = string(payload.title)
        if (string(payload.cwd)) meta.directory ||= string(payload.cwd)
      }
    }
  }
  return meta
}
