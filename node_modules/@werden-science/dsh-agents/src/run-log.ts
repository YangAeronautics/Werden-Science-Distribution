import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { HarnessError } from '@deepseek-ai/dsh-error'

export interface RunEvent { kind: string; stream: string; text: string; toolName?: string }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const SEGMENT_BYTES = 256 * 1024
const MASK = '[REDACTED]'
const sensitive = /authorization|cookie|password|passwd|passphrase|secret|credential|private[\s_-]*key|api[\s_-]*key|access[\s_-]*key|token$/i
// For free-form output the end of an assigned secret is ambiguous (quotes, shell escapes,
// multiline keys). Discard the whole string when a credential marker is present.
const unsafeText = /(?:authorization|cookie|password|passwd|passphrase|secret|credential|private[\s_-]*key|api[\s_-]*key|access[\s_-]*key|token)[\w-]*["'\\]*\s*[:=]|\b(?:bearer|basic)\s+\S|-----BEGIN [\w ]*PRIVATE KEY-----|\b(?:sk-[\w-]{6,}|gh[pousr]_[\w]+|github_pat_[\w]+|AKIA[A-Z0-9]{16}|eyJ[\w-]+\.[\w-]+\.[\w-]+)|:\/\/[^\s/]+:[^\s/]+@/i

function cleanText(text: string, depth: number): string {
  if (depth > 24 || text.length > SEGMENT_BYTES) return MASK
  if (/^\s*[[{"]/.test(text)) {
    try {
      const value: unknown = JSON.parse(text)
      if (typeof value === 'string') return JSON.stringify(cleanText(value, depth + 1))
      return JSON.stringify(cleanValue(value, depth + 1))
    } catch { return MASK }
  }
  return unsafeText.test(text) ? MASK : text
}
function cleanValue(value: unknown, depth: number): unknown {
  if (depth > 24) return MASK
  if (typeof value === 'string') return cleanText(value, depth)
  if (Array.isArray(value)) return value.map(item => cleanValue(item, depth + 1))
  if (!value || typeof value !== 'object') return value
  const fields = value as Record<string, unknown>
  if ([fields.name, fields.key].some(name => typeof name === 'string' && sensitive.test(name))) return MASK
  return Object.fromEntries(Object.entries(fields).map(([key, item]) => [key, sensitive.test(key) ? MASK : cleanValue(item, depth + 1)]))
}
export function redact(text: string): string { return cleanText(text, 0) }

function unavailable(): never { throw new HarnessError('Run log unavailable', 'RUN_LOG_UNAVAILABLE') }
function safeIO<T>(operation: () => T): T {
  // Native errors (including JSON.parse) may contain paths or actual CLI payloads.
  try { return operation() } catch { return unavailable() }
}
function directory(path: string, create: boolean): boolean {
  const parent = dirname(path)
  if (parent !== path && !directory(parent, create)) return false
  let stat = lstatSync(path, { throwIfNoEntry: false })
  if (!stat && create) {
    mkdirSync(path, { mode: 0o700 })
    stat = lstatSync(path)
  }
  if (stat && !stat.isDirectory()) unavailable()
  return !!stat
}
function inspectFile(path: string) {
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (stat && (!stat.isFile() || stat.nlink !== 1 || stat.size > SEGMENT_BYTES)) unavailable()
  return stat
}
function cleanEvent(event: RunEvent): RunEvent {
  if (!event || typeof event.kind !== 'string' || typeof event.stream !== 'string' || typeof event.text !== 'string' ||
    (event.toolName !== undefined && typeof event.toolName !== 'string')) unavailable()
  return {
    kind: redact(event.kind).slice(0, 128), stream: redact(event.stream).slice(0, 128),
    text: event.stream === 'stderr' ? '[CLI diagnostic]' : redact(event.text).slice(0, 16_384),
    ...(event.toolName === undefined ? {} : { toolName: redact(event.toolName).slice(0, 128) }),
  }
}

/** Two JSONL segments per run, oldest first on replay. The directory is private to the host. */
export class RunLog {
  private readonly root: string
  constructor(root: string) { this.root = resolve(root) }
  private path(runId: string) {
    if (typeof runId !== 'string' || runId.length !== 36 || !UUID.test(runId)) throw new HarnessError('Invalid run ID', 'RUN_LOG_INVALID_ID')
    return join(this.root, `${runId.toLowerCase()}.jsonl`)
  }
  append(runId: string, event: RunEvent): void {
    const path = this.path(runId)
    safeIO(() => {
      const line = JSON.stringify(cleanEvent(event)) + '\n'
      directory(this.root, true)
      const current = inspectFile(path)
      inspectFile(path + '.1')
      const rotate = current && current.size + Buffer.byteLength(line) > SEGMENT_BYTES
      if (rotate) renameSync(path, path + '.1')
      const create = rotate || !current
      const flags = constants.O_WRONLY | constants.O_APPEND | (constants.O_NOFOLLOW ?? 0) |
        (create ? constants.O_CREAT | constants.O_EXCL : 0)
      const fd = openSync(path, flags, 0o600)
      try {
        const stat = fstatSync(fd)
        if (!stat.isFile() || stat.nlink !== 1 || (!create && (stat.dev !== current.dev || stat.ino !== current.ino)) ||
          stat.size + Buffer.byteLength(line) > SEGMENT_BYTES) unavailable()
        writeFileSync(fd, line)
      } finally { closeSync(fd) }
    })
  }
  read(runId: string): RunEvent[] {
    const path = this.path(runId)
    return safeIO(() => {
      if (!directory(this.root, false)) return []
      const events: RunEvent[] = []
      for (const segment of [path + '.1', path]) {
        const before = inspectFile(segment)
        if (!before) continue
        const fd = openSync(segment, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
        try {
          const stat = fstatSync(fd)
          if (!stat.isFile() || stat.nlink !== 1 || stat.dev !== before.dev || stat.ino !== before.ino || stat.size > SEGMENT_BYTES) unavailable()
          const data = Buffer.alloc(stat.size)
          let offset = 0
          while (offset < data.length) {
            const count = readSync(fd, data, offset, data.length - offset, offset)
            if (!count) unavailable()
            offset += count
          }
          for (const line of data.toString('utf8').split('\n')) if (line) events.push(cleanEvent(JSON.parse(line)))
        } finally { closeSync(fd) }
      }
      return events
    })
  }
}
