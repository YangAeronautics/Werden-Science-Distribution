import { createHash } from 'node:crypto'
import { HarnessError } from '@deepseek-ai/dsh-error'

/** Causes stay host-private: neither filesystem errors nor parser input are safe response text. */
class SourceError extends HarnessError {}
export function fault(code: string, cause?: unknown): HarnessError {
  return new SourceError(code, code, { cause })
}

export function reason(error: unknown): string {
  return error instanceof SourceError ? error.code : 'SOURCE_UNREADABLE'
}

export function hash(...values: string[]): string {
  return createHash('sha256').update(JSON.stringify(values)).digest('base64url')
}

/** Applied before labels, matching and chunking alike. Not a substitute for a visible-field allowlist. */
export function sanitize(text: string): string {
  return text.replace(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g, '[已隐去]')
    .replace(/(?:\b(?:[\w-]{1,80}[_-])?(?:password|passwd|authorization|credentials?|api[_-]?key|(?:secret[_-]?)?access[_-]?key(?:[_-]?id)?|(?:access|refresh|session)[_-]?token|(?:client[_-]?)?secret|private[_-]?key|cookie|token|session[_-]?id)\b|密码|令牌|密钥)["']?\s*[:=：]\s*[^\r\n]*/gi, '[已隐去]')
    .replace(/\b(?:Bearer\s+|Basic\s+|sk-|gh[pousr]_|github_pat_|AKIA|ASIA|glpat-|xox[baprs]-|AIza)[\w+.~/=-]{6,}/gi, '[已隐去]')
    .replace(/\beyJ[\w-]{5,}\.eyJ[\w-]{5,}\.[\w-]{6,}/g, '[已隐去]')
    .replace(/\b[a-z][a-z0-9+.-]{1,30}:\/\/[^\s/]+@[^\s]+/gi, '[已隐去]')
    .replace(/:\/\/[^\s/@:]{1,64}:[^\s/@]+@/g, '://[已隐去]@')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ')
}

export function check(error: unknown, signal: AbortSignal): void {
  signal.throwIfAborted()
  if (error instanceof Error && error.name === 'AbortError') throw error
}

/** Bound even a provider which doesn't settle on abort. Never publish its late result. */
export async function bounded<T>(signal: AbortSignal, ms: number, fn: (active: AbortSignal) => Promise<T>): Promise<T> {
  signal.throwIfAborted()
  const limit = new AbortController()
  const active = AbortSignal.any([signal, limit.signal])
  const timer = setTimeout(() => limit.abort(fault('SOURCE_TIMEOUT')), ms)
  let stop: () => void
  const interrupted = new Promise<never>((_, reject) => {
    stop = () => reject(active.reason)
    active.addEventListener('abort', stop, { once: true })
  })
  try {
    return await Promise.race([fn(active), interrupted])
  } finally {
    clearTimeout(timer)
    active.removeEventListener('abort', stop!)
  }
}

/** Bounded ephemeral handles. Clearing a catalog never deletes its underlying originals. */
export class Handles<T> {
  private values = new Map<string, { value: T; expires: number }>()
  constructor(private size: number, private ttl: number) {}
  put(key: string, value: T): void {
    this.values.delete(key)
    if (this.values.size >= this.size) this.values.delete(this.values.keys().next().value!)
    this.values.set(key, { value, expires: Date.now() + this.ttl })
  }
  get(key: string): T | undefined {
    const item = this.values.get(key)
    if (item && item.expires > Date.now()) return item.value
    this.values.delete(key)
    return undefined
  }
  remove(key: string): void { this.values.delete(key) }
  clear(): void { this.values.clear() }
}
