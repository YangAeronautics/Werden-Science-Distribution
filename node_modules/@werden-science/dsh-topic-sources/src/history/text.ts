import { sanitize } from '../common.ts'

export type Row = Record<string, unknown>
export interface Message { role: 'user' | 'assistant'; text: string }
export interface Transcript {
  messages: Message[]
  title: string
  directory: string
  updatedAt: number
  reason: string
}

export const row = (v: unknown): Row => v && typeof v === 'object' && !Array.isArray(v) ? v as Row : {}
export const string = (v: unknown): string => typeof v === 'string' ? v : ''
export const empty = (reason = ''): Transcript => ({ messages: [], title: '', directory: '', updatedAt: 0, reason })

export function milliseconds(value: unknown): number {
  const n = typeof value === 'number' ? value : /^\d+(?:\.\d+)?$/.test(string(value)) ? Number(value) : Date.parse(string(value))
  return n > 0 && n < 8.64e15 ? Math.round(n < 1e11 ? n * 1000 : n) : 0
}

/** Only short, sanitized labels can leave the adapter in catalog metadata. */
export function label(value: string): string {
  return sanitize(value).replace(/[\s\x00-\x1f\x7f]+/g, ' ').trim().slice(0, 160)
}

export function directory(value: string): string {
  const leaf = value.trim().split(/[\\/]+/).filter(Boolean).at(-1) || ''
  return /^[.]+$|[:?*]/.test(leaf) ? '' : label(leaf)
}

export function privateRow(r: Row): boolean {
  return !!(r.private || r.isPrivate || r.is_private || r.ephemeral || r.isEphemeral || r.is_ephemeral
    || r.incognito || r.isIncognito || r.deleted || r.isDeleted || r.encrypted || r.isEncrypted)
}

function suppressed(r: Row): boolean {
  return privateRow(r) || !!(r.hidden || r.isHidden || r.is_hidden || r.isMeta || r.isSidechain || r.isPeer || r.isRewake
    || r.isCompactSummary || r.synthetic || r.isSynthetic || r.hostTurn || r.toolUseResult || r.tool_call_id
    || r.thought || r.functionCall || r.functionResponse || r.isToolResult || r.isApiErrorMessage
    || r.tool_use_id || r.toolUseId || r.tool_call || r.tool_result || r.toolOutput || r.isToolCall || r.toolName
    || r.function_call || r.function_response || r.reasoning === true || r.thinking === true
    || (r.kind != null && !['text', 'message', 'user_prompt', 'assistant_response'].includes(string(r.kind)))
    || r.visible === false || r.isVisible === false || r.is_visible === false || r.isInternal || r.internal || r.isSummary
    || r.isReasoning || r.isThinking || r.thoughtSignature || r.toolCallId || r.toolResult
    || (r.transcriptVisibility != null && r.transcriptVisibility !== 'visible')
    || r.recipient_name || (r.recipient != null && r.recipient !== 'all')
    || (r.visibility != null && r.visibility !== 'visible' && r.visibility !== 'public')
    || (r.channel != null && r.channel !== 'final' && r.channel !== 'commentary')
    || ['peer', 'rewake', 'scheduled', 'sdk-cli'].includes(string(r.by)))
}

export function hidden(r: Row): boolean {
  return suppressed(r) || suppressed(row(r.metadata)) || suppressed(row(r.providerData)) || suppressed(row(r._meta))
}

function textBlock(r: Row, role: Message['role'], allowUntyped: boolean): string {
  if (hidden(r) || (r.role && r.role !== role)) return ''
  if (r.type === 'text' || (r.type == null && allowUntyped)
    || r.type === (role === 'user' ? 'input_text' : 'output_text')) return string(r.text)
  return ''
}

const USER_QUERY_RE = /<user_query>((?:(?!<user_query>)[\s\S])*?)<\/user_query>/g
const WORKBUDDY_WRAPPER_RE = /^(?:@[\w-]+:\S*|<(image_local_path|system[-_ ]?reminder|environment_context|ide_opened_file)\b[^>]*>(?:(?!<\/\1>)[\s\S])*<\/\1>)$/i

function cleanUserPart(part: string): string {
  const trimmed = part.trim()
  if (!trimmed) return ''
  // WorkBuddy and CodeBuddy pack <system-reminder> context and <user_query> in one text block,
  // sometimes beside sibling <image_local_path> blocks. Extract only the explicit user_query body.
  const queries = [...trimmed.matchAll(USER_QUERY_RE)].map(match => match[1]?.trim() ?? '').filter(Boolean)
  if (queries.length) return queries.join('\n')
  if (WORKBUDDY_WRAPPER_RE.test(trimmed)) return ''
  return trimmed
}

/** No recursive text mining: deep fields often contain prompts, tools, attachments or reasoning. */
export function visible(role: unknown, content: unknown, allowUntyped = false): Message | undefined {
  if (role !== 'user' && role !== 'assistant') return
  const parts = Array.isArray(content)
    ? content.map(part => textBlock(row(part), role, allowUntyped)).filter(Boolean)
    : string(content) ? [string(content)] : []
  if (!parts.length) return
  const body = (role === 'user' ? parts.map(cleanUserPart).filter(Boolean) : parts).join('\n').trim()
  if (!body) return
  if (/<\/?(?:system[-_ ]?(?:message|reminder|instructions?)?|developer_instructions|permissions instructions|environment_context|user_instructions|tool[_-]?(?:result|use|call|output)|function[_-]?(?:call|output)|think(?:ing)?|analysis|reasoning|skill|local-command-(?:stdout|stderr|caveat)|ide_opened_file|context|attachments?)\b/i.test(body)
    || /^# AGENTS\.md instructions for /i.test(body) || (/^<[^>]+>/.test(body) && role === 'user')
    || /["'](?:tool_calls?|tool_use(_id)?|tool_result|function_call|functionResponse|reasoning|thinking|system_prompt|arguments)["']\s*:/i.test(body)) return
  const text = sanitize(body).trim()
  return text ? { role, text } : undefined
}
