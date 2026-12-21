import { createHash } from 'node:crypto'

export const PAYLOAD_MAX_BYTES = 16 * 1024
export const TRUNCATION_MARKER = '\n[TRUNCATED]\n'
const OMITTED = '[OMITTED]'
const MAX_INPUT = 2 * 1024 * 1024
const SECRET_KEY = /authorization|^auth$|cookie|password|passwd|passphrase|secret|credential|privatekey|apikey|accesskey|token$|signature/i
// Never accept provider reasoning or replay material in the generic JSON projection.
const PRIVATE_KEY = /hidden|private|internal|replay|encrypted|reasoning|thinking|chainofthought|redacted(?:text|content|block|reasoning|thinking)?|^analysis|^scratchpad|nonpublic|notpublic|provideronly|modelonly/i
const BINARY_KEY = /base64|binary|^(?:image|pdf|audio|video)(?:data|bytes)$/i
const BINARY_TEXT = /^(?:data:[^,\s]+;base64,|JVBERi0|iVBORw0KGgo|\/9j\/|R0lGOD|UklGR|UEsDB|AAABAA)[A-Za-z0-9+/=\s]*$/i
const PRIVATE_MARKUP = /<\/?(?:hidden|private|internal|replay|reasoning|thinking|analysis|scratchpad|runtime-memory-file|system-reminder)\b/i
const SPLIT_CREDENTIAL = /\b(?:bearer|basic)\s+["'`\\]/i
const ASSIGNMENT = /(?:authorization|cookie|password|passwd|passphrase|secret|credential|private[\s_-]*key|api[\s_-]*key|access[\s_-]*key|token|hidden|private|internal|replay[\s_-]*(?:state|content)|encrypted[\s_-]*(?:reasoning|content)|reasoning(?:[\s_-]*content)?|thinking(?:[\s_-]*content)?)[\w-]*["'\\]*\s*[:=]/i
const SECRET_RULES = [
  ['PEM_PRIVATE_KEY', /-----BEGIN [\w ]{0,40}PRIVATE KEY-----[\s\S]*(?:-----END [\w ]{0,40}PRIVATE KEY-----|$)/gi],
  ['BEARER_CREDENTIAL', /\b(?:bearer|basic)\s+[^\s,;"'<>)}\]]+/gi],
  ['OPENAI_OR_DEEPSEEK_KEY', /\bsk-[\w-]{6,}/gi],
  ['GITHUB_TOKEN', /\b(?:gh[pousr]_|github_pat_)\w+/gi],
  ['AWS_ACCESS_KEY', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g],
  ['JWT_TOKEN', /\beyJ[\w-]+\.[\w-]+\.[\w-]+/g],
  ['URL_EMBEDDED_CREDENTIALS', /:\/\/[^/\s@:]+:[^/\s@]+@/g],
] as const

function normalized(key: string): string { return key.toLowerCase().replace(/[^a-z0-9]/g, '') }
function privateBlock(fields: Record<string, unknown>): boolean {
  for (const [key, value] of Object.entries(fields)) {
    const tag = normalized(key)
    if (/^(?:is)?(?:hidden|private|internal|replay|encrypted|redacted)$/.test(tag) && value !== false && value != null) return true
    if (/^encrypted(?:content|reasoning|thinking)$/.test(tag) && value !== false && value != null) return true
    if (/^(?:type|kind|visibility|audience|scope)$/.test(tag) && typeof value === 'string' && PRIVATE_KEY.test(normalized(value))) return true
    if (/^(?:name|key)$/.test(tag) && typeof value === 'string' && (SECRET_KEY.test(normalized(value)) || PRIVATE_KEY.test(normalized(value)))) return true
  }
  return false
}

function binary(value: string | Uint8Array) {
  let data: Uint8Array
  if (typeof value === 'string') {
    const body = value.replace(/^data:[^,\s]+;base64,/i, '').replace(/\s/g, '')
    if (!/^[A-Za-z0-9+/_-]*={0,2}$/.test(body) || body.length % 4 === 1) return OMITTED
    data = Buffer.from(body, 'base64')
  } else data = value
  return { redactedBinary: true, bytes: data.byteLength, sha256: createHash('sha256').update(data).digest('hex') }
}

// Locate JSON fragments in logs, fenced examples, quoted/double-encoded values, etc.
// An unclosed or malformed fragment is never copied back into the output.
function jsonEnd(text: string, start: number): number {
  if (text[start] === '"') {
    for (let i = start + 1; i < text.length; i++) {
      if (text[i] === '\\') i++
      else if (text[i] === '"') return i + 1
    }
    return -1
  }
  const stack: string[] = []
  for (let i = start; i < text.length; i++) {
    const c = text[i]
    if (c === '"') {
      const next = jsonEnd(text, i)
      if (next < 0) return -1
      i = next - 1
    } else if (c === '{' || c === '[') {
      stack.push(c === '{' ? '}' : ']')
      if (stack.length > 32) return -1
    } else if (c === '}' || c === ']') {
      if (stack.pop() !== c) return -1
      if (!stack.length) return i + 1
    }
  }
  return -1
}

type Budget = { remaining: number }
function secretText(text: string): string {
  // In free text an assignment's value can be multiline or escaped. Do not guess its boundary.
  if (ASSIGNMENT.test(text)) return '[REDACTED:CREDENTIAL_OR_PRIVATE_ASSIGNMENT]'
  if (PRIVATE_MARKUP.test(text) || SPLIT_CREDENTIAL.test(text)) return OMITTED
  let output = text
  for (const [rule, pattern] of SECRET_RULES) output = output.replace(pattern, `[REDACTED:${rule}]`)
  return output
}

function cleanText(text: string, depth: number, budget: Budget): string {
  budget.remaining -= text.length
  if (budget.remaining < 0 || depth > 24 || text.length > MAX_INPUT) return OMITTED
  if (BINARY_TEXT.test(text.trim())) return JSON.stringify(binary(text.trim()))
  if (/\bdata:[^,\s]+;base64,/i.test(text) || PRIVATE_MARKUP.test(text) || SPLIT_CREDENTIAL.test(text)) return OMITTED
  const parts: string[] = []
  let start = 0
  // Recognize JSON object/array starts without treating Markdown links as JSON.
  const openers = /\{(?=\s*["'\w}])|\[(?=\s*["'{\[\]0-9-])|"/g
  for (let match = openers.exec(text); match; match = openers.exec(text)) {
    const i = match.index
    const prefix = text.slice(start, i)
    if (ASSIGNMENT.test(prefix) || /<\/?(?:hidden|private|internal|replay|reasoning|thinking|analysis|scratchpad)\b/i.test(prefix)) return OMITTED
    // Scan secrets on complete plain segments and again on the joined result for cross-fragment markers.
    parts.push(secretText(prefix))
    const end = jsonEnd(text, i)
    if (end < 0) return parts.join('') + OMITTED
    try {
      const decoded: unknown = JSON.parse(text.slice(i, end))
      // A quoted key-value fragment without braces, even with Unicode escapes in the key.
      if (typeof decoded === 'string' && /^\s*[:=]/.test(text.slice(end)) && (SECRET_KEY.test(normalized(decoded)) || PRIVATE_KEY.test(normalized(decoded)))) return OMITTED
      parts.push(JSON.stringify(cleanValue(decoded, depth + 1, budget)))
    } catch {
      parts.push(OMITTED)
    }
    start = end
    openers.lastIndex = end
  }
  // Structured fragments were individually sanitized. Do not scan them as unstructured assignments.
  parts.push(secretText(text.slice(start)))
  return parts.join('')
}

function cleanValue(value: unknown, depth: number, budget: Budget): unknown {
  if (--budget.remaining < 0 || depth > 24) return OMITTED
  if (typeof value === 'string') return cleanText(value, depth, budget)
  if (value == null || typeof value === 'boolean') return value ?? null
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (value instanceof Uint8Array) return binary(value)
  if (Array.isArray(value)) {
    const result: unknown[] = []
    for (const item of value) {
      if (budget.remaining <= 0) { result.push(OMITTED); break }
      result.push(cleanValue(item, depth + 1, budget))
    }
    return result
  }
  if (typeof value !== 'object' || (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) return OMITTED
  // A JSON-like input cannot contain getters; do not execute arbitrary user code while sanitizing it.
  const descriptors = Object.getOwnPropertyDescriptors(value)
  if (Object.values(descriptors).some(d => !('value' in d))) return OMITTED
  const fields: Record<string, unknown> = Object.fromEntries(Object.entries(descriptors).filter(([, d]) => d.enumerable).map(([key, d]) => [key, d.value]))
  if (privateBlock(fields)) return OMITTED
  const entries: [string, unknown][] = []
  for (const [key, item] of Object.entries(fields)) {
    if (budget.remaining <= 0) break
    const tag = normalized(key)
    if (SECRET_KEY.test(tag) || PRIVATE_KEY.test(tag) || /^(?:__proto__|prototype|constructor)$/.test(key)) continue
    const safeKey = cleanText(key, depth + 1, budget)
    if (safeKey !== key || key.length > 256) continue
    entries.push([key, BINARY_KEY.test(tag) ? typeof item === 'string' || item instanceof Uint8Array ? binary(item) : OMITTED : cleanValue(item, depth + 1, budget)])
  }
  return Object.fromEntries(entries)
}

export function redactText(text: string): string { return cleanText(text, 0, { remaining: MAX_INPUT }) }

/** Preserve Unicode scalar boundaries and include the marker inside the byte budget. */
export function truncatePayload(text: string, maxBytes = PAYLOAD_MAX_BYTES): string {
  const data = Buffer.from(text)
  if (data.length <= maxBytes) return data.toString('utf8')
  const markerBytes = Buffer.byteLength(TRUNCATION_MARKER)
  if (maxBytes < markerBytes) return ''
  let head = Math.min(Math.floor(maxBytes * 10 / 16), maxBytes - markerBytes)
  let tail = data.length - (maxBytes - head - markerBytes)
  while (((data[head] ?? 0) & 0xc0) === 0x80) head--
  while (((data[tail] ?? 0) & 0xc0) === 0x80) tail++
  return data.subarray(0, head).toString('utf8') + TRUNCATION_MARKER + data.subarray(tail).toString('utf8')
}

/** Project allowlisted metadata after redaction but before a long text field can truncate the envelope. */
export function preparePayload(value: unknown, maxBytes = PAYLOAD_MAX_BYTES) {
  const safe = cleanValue(value, 0, { remaining: MAX_INPUT })
  const text = typeof safe === 'string' ? safe : JSON.stringify(safe)
  return { safe, payload: Buffer.byteLength(text) > maxBytes ? truncatePayload(text, maxBytes) : safe }
}

/** Redact before measuring or retaining any part of the original payload. */
export function sanitizePayload(value: unknown, maxBytes = PAYLOAD_MAX_BYTES): unknown {
  return preparePayload(value, maxBytes).payload
}
