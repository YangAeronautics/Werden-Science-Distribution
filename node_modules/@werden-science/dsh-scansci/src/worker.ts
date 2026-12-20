import { spawn, type ChildProcessByStdio } from 'node:child_process'
import type { Readable, Writable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { win32 } from 'node:path'
import { HarnessError } from '@deepseek-ai/dsh-error'

export type WorkerRequest = ({ action?: 'download'; existingSha256?: never } | { action: 'enrich'; existingSha256: string }) & {
  version: 1
  query: string
  source: string
  stageDir: string
  credentials?: { apiKey?: string; instToken?: string; email?: string; openalexKey?: string }
  openAccess?: { email?: string; apiKey?: string }
  attachments: boolean
  markdown: boolean
  citations: boolean
}
export interface WorkerSuccess {
  version: 1
  ok: true
  file: 'paper.pdf'
  source: string
  bytes: number
  sha256: string
  metadata: { doi?: string; arxiv?: string; title?: string }
  artifacts: Array<{ file: string; kind: 'citation' | 'markdown' | 'attachment'; bytes: number; sha256: string }>
  warnings: string[]
}
export interface LoginWorkerRequest {
  version: 1
  action: 'login'
  platform?: string
  doi?: string
  title?: string
  institution?: { method: 'webvpn' | 'ezproxy' | 'carsi'; entryUrl: string }
}
export interface InstitutionalWorkerRequest {
  version: 1
  action: 'institutional'
  background?: boolean
  query: string
  targetUrl?: string
  stageDir: string
  platform: 'webvpn' | 'ezproxy' | 'carsi' | 'cnki' | 'wanfang' | 'cqvip' | 'ncpssd'
  institution?: { method: 'webvpn' | 'ezproxy'; entryUrl: string }
  profileDir?: string
  maxWaitSeconds?: number
}
export interface InteractiveLoginWorkerRequest {
  version: 1
  action: 'interactive_login'
  platform: 'webvpn' | 'ezproxy' | 'carsi'
  institution?: { method: 'webvpn' | 'ezproxy'; entryUrl: string }
  profileDir: string
  maxWaitSeconds?: number
}
export interface InteractiveLoginWorkerSuccess {
  version: 1
  ok: true
  status: 'authenticated'
  method: 'webvpn' | 'ezproxy' | 'carsi'
  entryUrl: string
  detectedBrowser: string
  cookieCount: number
  verificationMethod: 'auto' | 'user_confirmed'
}
export interface ProbeChannelsWorkerRequest {
  version: 1
  action: 'probe_channels'
  platform: 'webvpn' | 'ezproxy' | 'carsi'
  institution?: { method: 'webvpn' | 'ezproxy'; entryUrl: string }
  profileDir?: string
  scholarMailto?: string
  credentials?: { apiKey?: string; instToken?: string; openalexKey?: string }
  timeoutSeconds?: number
}
export interface ProbeChannelRow {
  id: string
  category: 'runtime' | 'institutional' | 'oa'
  label: string
  status: 'ready' | 'auth_required' | 'expired' | 'degraded' | 'unconfigured' | 'failed'
  latencyMs: number
  code: string
  summary: string
  detail: string
}
export interface ProbeRuntimeSummary {
  pythonOk: boolean
  pythonVersion: string | null
  playwrightInstalled: boolean
  browserAvailable: boolean
  detectedBrowser: string | null
  ready: boolean
}
export interface ProbeChannelsWorkerSuccess {
  version: 1
  ok: true
  probedAt: number
  sessionAuthenticated: boolean
  runtime: ProbeRuntimeSummary
  channels: ProbeChannelRow[]
}
export interface LoginWorkerSuccess {
  version: 1
  ok: true
  status: 'action_required'
  degraded: true
  reason: string
  routes: Array<{ platform: string; label: string; url: string; method: string }>
}

export const INTERACTIVE_MIN_TIMEOUT_MS = 300_000
export const INTERACTIVE_DEFAULT_WAIT_SECONDS = 300

const workerPath = fileURLToPath(new URL('../python/worker.py', import.meta.url))
const limit = 64 * 1024
const messages: Record<string, string> = {
  AUTH_REQUIRED: 'Authorization is required for this source.', ACCESS_DENIED: 'The source denied access.',
  RATE_LIMITED: 'The source rate limit was reached.', SOURCE_UNSUPPORTED: 'Unsupported literature source.',
  NOT_FOUND: 'No matching paper was found.', AMBIGUOUS_TITLE: 'Multiple papers matched; supply a DOI or arXiv identifier.',
  INVALID_REQUEST: 'Invalid worker request.', INVALID_CONTENT: 'The source did not return valid content.',
  NETWORK_ERROR: 'The source could not be reached.', SIZE_LIMIT: 'The download exceeded the size limit.',
  STAGE_ERROR: 'The worker could not stage the download.',
  INSTITUTION_CONFIG_REQUIRED: 'Configure the institutional portal first.', BROWSER_UNAVAILABLE: 'The interactive browser is unavailable.',
  INTERACTIVE_TIMEOUT: 'Manual browser session timed out.', USER_CANCELLED: 'Manual browser session was cancelled.',
  LOGIN_REQUIRED: 'Institutional login required.', IDENTITY_MISMATCH: 'PDF identity could not be confirmed.',
  LOGIN_FAILED: 'Interactive institutional login failed.',
  HUMAN_VERIFICATION_REQUIRED: '出版社要求在机构浏览器中完成人机验证。',
  SESSION_STORAGE_FULL: '磁盘空间不足，无法保存机构会话。请释放空间后重新认证。',
  UNAPPROVED_SOURCE: 'The download source was not approved.', INVALID_PDF: 'The downloaded document was not a valid PDF.',
  DOWNLOAD_FAILED: 'The requested download failed.', ARTIFACT_ERROR: 'Could not stage the downloaded artifact.',
  WORKER_UNAVAILABLE: 'Could not start the configured Python worker.', WORKER_FAILED: 'Python worker failed.',
  WORKER_TIMEOUT: 'Python worker timed out.', WORKER_PROTOCOL: 'Invalid Python worker response.',
  WORKER_CLEANUP_FAILED: 'Could not confirm the interactive browser was closed; close it manually.',
  WORKER_OUTPUT_LIMIT: 'Python worker response exceeded the size limit.',
}
class WorkerError extends HarnessError {
  constructor(code: string) { super(messages[code]!, code) }
}
// Only retain recognized diagnostic fragments. Arbitrary traceback lines may
// contain the request, local paths, URLs, or credentials (even split across chunks).
function safeStderrTail(tail: Buffer): string {
  const diagnostics = []
  for (const line of tail.toString('utf8').split(/\r?\n/).slice(-12)) {
    const kind = /^\s*(?:[\w.]+\.)?([A-Z][A-Za-z]{1,48}(?:Error|Exception|Warning))\b/.exec(line)?.[1]
    const reason = /\b(?:No module named|No such file or directory|Permission denied|Connection refused|timed out|certificate verify failed|out of memory|HTTP [45]\d\d)\b/i.exec(line)?.[0]
    if (kind || reason) diagnostics.push([kind, reason].filter(Boolean).join(': '))
  }
  return diagnostics.join(' | ').slice(-512)
}
function workerFailed(stage: string, exitCode: number | null, tail: Buffer) {
  const stderrTail = safeStderrTail(tail)
  const error = new WorkerError('WORKER_FAILED')
  error.message += ' stage=' + stage + ' exitCode=' + String(exitCode) + (stderrTail ? ' stderr=' + stderrTail : '')
  return Object.assign(error, { stage, exitCode, stderrTail })
}
function invalid(): never { throw new WorkerError('WORKER_PROTOCOL') }
function record(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}
function text(v: unknown, max: number): v is string {
  return typeof v === 'string' && v.length > 0 && v.length <= max && !/[\u0000-\u001f\u007f]/u.test(v)
}
function digest(v: Record<string, unknown>) {
  const { bytes, sha256 } = v
  if (typeof bytes !== 'number' || !Number.isSafeInteger(bytes) || bytes <= 0 ||
    typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sha256)) return invalid()
  return { bytes, sha256 }
}
const artifactKinds = new Map<string, WorkerSuccess['artifacts'][number]['kind']>([
  ['citation.bib', 'citation'], ['citation.ris', 'citation'], ['citation.enw', 'citation'],
  ['paper.md', 'markdown'], ['supplements.zip', 'attachment'],
])
function downloadResponse(v: Record<string, unknown>): WorkerSuccess {
  if (v.file !== 'paper.pdf' || !text(v.source, 64) || !record(v.metadata) ||
    !Array.isArray(v.warnings) || !Array.isArray(v.artifacts)) return invalid()
  const metadata: WorkerSuccess['metadata'] = {}
  for (const key of ['doi', 'arxiv', 'title'] as const) {
    const val = v.metadata[key]
    if (val !== undefined) {
      if (!text(val, 4096)) return invalid()
      metadata[key] = val
    }
  }
  const seen = new Set<string>()
  const artifacts = v.artifacts.map(a => {
    if (!record(a) || typeof a.file !== 'string' || seen.has(a.file)) return invalid()
    const kind = artifactKinds.get(a.file)
    if (!kind || a.kind !== kind) return invalid()
    seen.add(a.file)
    return { file: a.file, kind, ...digest(a) }
  })
  const warnings = v.warnings.map(w => {
    if (typeof w !== 'string' || !['CITATIONS_UNAVAILABLE', 'MARKDOWN_UNAVAILABLE', 'ATTACHMENTS_UNAVAILABLE', 'INSTITUTIONAL_USER_CONFIRMED'].includes(w)) return invalid()
    return w
  })
  return { version: 1, ok: true, file: 'paper.pdf', source: v.source, ...digest(v), metadata, artifacts, warnings }
}

// Don't give a helper the host's ambient provider keys, Python path or loader overrides.
function workerEnv(includeBrowserPaths: boolean): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  const keys = ['PATH', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR', 'LANG', 'LC_ALL', 'SSL_CERT_FILE', 'SSL_CERT_DIR']
  if (includeBrowserPaths) keys.push('HOME', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'ProgramFiles', 'ProgramFiles(x86)', 'XDG_CACHE_HOME', 'DISPLAY', 'WAYLAND_DISPLAY', 'XAUTHORITY', 'XDG_RUNTIME_DIR', 'PLAYWRIGHT_BROWSERS_PATH')
  for (const key of keys) {
    if (process.env[key]) env[key] = process.env[key]
  }
  return env
}
// Only the explicitly interactive, administrator-enabled action may own a process tree.
// POSIX descendants must remain in this private process group; Windows needs the live root PID.
function killTree(pid: number, taskkill: string | undefined): Promise<void> {
  if (taskkill) return new Promise((resolve, reject) => {
    const killer = spawn(taskkill, ['/PID', String(pid), '/T', '/F'], { shell: false, windowsHide: true, stdio: 'ignore' })
    const deadline = setTimeout(() => {
      reject(new WorkerError('WORKER_CLEANUP_FAILED'))
      killer.kill('SIGKILL')
    }, 2000)
    killer.on('error', error => { clearTimeout(deadline); reject(error) })
    killer.once('close', code => {
      clearTimeout(deadline)
      if (code === 0) resolve()
      else reject(new WorkerError('WORKER_CLEANUP_FAILED'))
    })
  })
  try { process.kill(-pid, 'SIGKILL') } catch (e) {
    if (!(e instanceof Error && 'code' in e && e.code === 'ESRCH')) return Promise.reject(e)
  }
  return Promise.resolve()
}
export type LoginProgressEvent = { state: 'waiting_user' | 'verifying'; detectedBrowser?: string }
function parseLoginProgressLine(line: string): LoginProgressEvent | null {
  if (!line.startsWith('WERDEN_LOGIN_EVENT:')) return null
  let ev: unknown
  try {
    ev = JSON.parse(line.slice('WERDEN_LOGIN_EVENT:'.length))
  } catch (_malformedEvent) {
    return null
  }
  if (!record(ev) || (ev.state !== 'waiting_user' && ev.state !== 'verifying')) return null
  const browser = typeof ev.detectedBrowser === 'string' && text(ev.detectedBrowser, 64) ? ev.detectedBrowser : undefined
  return { state: ev.state, ...(browser ? { detectedBrowser: browser } : {}) }
}
type AnyWorkerRequest =
  | WorkerRequest
  | LoginWorkerRequest
  | InstitutionalWorkerRequest
  | InteractiveLoginWorkerRequest
  | ProbeChannelsWorkerRequest

async function exchange(
  request: AnyWorkerRequest,
  pythonCommand: string,
  timeoutMs: number,
  signal: AbortSignal,
  onLoginProgress?: (event: LoginProgressEvent) => void,
): Promise<Record<string, unknown>> {
  signal.throwIfAborted()
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2 ** 31 - 1) throw new WorkerError('INVALID_REQUEST')
  const interactive = request.action === 'institutional' || request.action === 'interactive_login'
  const includeBrowserPaths = interactive || request.action === 'probe_channels'
  const captureProgress = request.action === 'interactive_login' && typeof onLoginProgress === 'function'
  let taskkill: string | undefined
  if (interactive && process.platform === 'win32') {
    const root = process.env.SystemRoot
    if (!root || !/^[A-Za-z]:[\\/]/.test(root)) throw new WorkerError('WORKER_UNAVAILABLE')
    taskkill = win32.join(root, 'System32', 'taskkill.exe')
  }
  const payload = Buffer.from(JSON.stringify(request), 'utf8')
  if (payload.length > limit) throw new WorkerError('INVALID_REQUEST')
  return new Promise((resolve, reject) => {
    let child: ChildProcessByStdio<Writable, Readable, Readable>
    try {
      child = spawn(pythonCommand, ['-I', '-B', workerPath], {
        shell: false, windowsHide: true, detached: interactive && process.platform !== 'win32',
        stdio: ['pipe', 'pipe', 'pipe'], env: workerEnv(includeBrowserPaths),
      })
    } catch { reject(new WorkerError('WORKER_UNAVAILABLE')); return }
    const chunks: Buffer[] = []
    let size = 0
    let stderrBuf = ''
    let failure: { reason: unknown } | undefined
    let cleanup: Promise<void> | undefined
    function stop(reason: unknown, fromAbort = false) {
      if (failure) return
      failure = { reason }
      if (interactive && child.pid && child.exitCode === null && child.signalCode === null) {
        cleanup = killTree(child.pid, taskkill).catch(() => {
          if (!fromAbort) failure = { reason: new WorkerError('WORKER_CLEANUP_FAILED') }
          child.kill('SIGKILL')
        })
      } else child.kill('SIGKILL') // Stage cleanup must await `close`.
    }
    const abort = () => stop(signal.reason, true)
    const timer = setTimeout(() => stop(new WorkerError('WORKER_TIMEOUT')), timeoutMs)
    child.on('error', () => { failure ??= { reason: new WorkerError('WORKER_UNAVAILABLE') } })
    let stderr = Buffer.alloc(0)
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = Buffer.concat([stderr, chunk.subarray(-4096)]).subarray(-4096)
    })
    child.stderr.on('error', () => stop(new WorkerError('WORKER_FAILED')))
    child.stdin.on('error', () => stop(new WorkerError('WORKER_FAILED')))
    child.stdout.on('error', () => stop(new WorkerError('WORKER_FAILED')))
    if (captureProgress && child.stderr) {
      child.stderr.on('error', () => { /* Ignore diagnostic stream errors; stdout carries the authoritative result. */ })
      child.stderr.on('data', (chunk: Buffer) => {
        if (stderrBuf.length > 8192) stderrBuf = stderrBuf.slice(-4096)
        stderrBuf += chunk.toString('utf8')
        let nl = stderrBuf.indexOf('\n')
        while (nl !== -1) {
          const line = stderrBuf.slice(0, nl).trim()
          stderrBuf = stderrBuf.slice(nl + 1)
          const parsedEvent = parseLoginProgressLine(line)
          if (parsedEvent) onLoginProgress(parsedEvent)
          nl = stderrBuf.indexOf('\n')
        }
      })
    }
    child.stdout.on('data', (chunk: Buffer) => {
      if (failure) return
      size += chunk.length
      if (size > limit) stop(new WorkerError('WORKER_OUTPUT_LIMIT'))
      else chunks.push(chunk)
    })
    child.once('close', async (code) => {
      clearTimeout(timer)
      signal.removeEventListener('abort', abort)
      await cleanup
      const failed = () => workerFailed(request.action ?? 'download', code, stderr)
      if (failure) {
        reject(failure.reason instanceof WorkerError && failure.reason.code === 'WORKER_FAILED' ? failed() : failure.reason)
        return
      }
      if (code !== 0) { reject(failed()); return }
      try {
        const raw = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, size))
        const v: unknown = JSON.parse(raw)
        if (!record(v) || v.version !== 1) return invalid()
        if (v.ok === false && text(v.code, 64) && /^[A-Z][A-Z0-9_]*$/.test(v.code) && text(v.reason, 4096)) {
          // Untrusted exception strings can contain API keys, paths and request URLs.
          if (!Object.hasOwn(messages, v.code) || v.code === 'WORKER_FAILED') throw failed()
          throw new WorkerError(v.code)
        }
        if (v.ok !== true) return invalid()
        resolve(v)
      } catch (e) { reject(e instanceof WorkerError ? e : new WorkerError('WORKER_PROTOCOL')) }
    })
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) abort()
    else child.stdin.end(payload)
  })
}

export async function runWorker(request: WorkerRequest, pythonCommand: string, timeoutMs: number,
  signal: AbortSignal): Promise<WorkerSuccess> {
  if (request.action === 'enrich') {
    if (typeof request.existingSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(request.existingSha256)) throw new WorkerError('INVALID_REQUEST')
  } else if ((request.action !== undefined && request.action !== 'download') || request.existingSha256 !== undefined) {
    throw new WorkerError('INVALID_REQUEST')
  }
  const { openAccess, ...wire } = request
  if (openAccess) wire.credentials = { ...wire.credentials, ...(openAccess.email && { email: openAccess.email }),
    ...(openAccess.apiKey && { openalexKey: openAccess.apiKey }) }
  const result = downloadResponse(await exchange(wire, pythonCommand, timeoutMs, signal))
  if (request.action === 'enrich') {
    if (result.source !== 'library' || result.sha256 !== request.existingSha256) return invalid()
  } else if (!['arxiv', 'plos', 'europepmc', 'elsevier', 'unpaywall', 'openalex'].includes(result.source)) return invalid()
  const output = JSON.stringify(result)
  if (Object.values(wire.credentials ?? {}).some(secret => secret && output.includes(JSON.stringify(secret).slice(1, -1)))) return invalid()
  return result
}

export async function runInstitutionalWorker(request: InstitutionalWorkerRequest, pythonCommand: string, timeoutMs: number,
  signal: AbortSignal): Promise<WorkerSuccess> {
  if (request.action !== 'institutional') throw new WorkerError('INVALID_REQUEST')
  const result = downloadResponse(await exchange(request, pythonCommand, timeoutMs, signal))
  if (result.source !== `institutional-${request.platform}`) return invalid()
  return result
}

export async function runInteractiveLoginWorker(
  request: InteractiveLoginWorkerRequest,
  pythonCommand: string,
  timeoutMs: number,
  signal: AbortSignal,
  onProgress?: (event: LoginProgressEvent) => void,
): Promise<InteractiveLoginWorkerSuccess> {
  if (request.action !== 'interactive_login') throw new WorkerError('INVALID_REQUEST')
  const v = await exchange(request, pythonCommand, timeoutMs, signal, onProgress)
  if (
    v.status !== 'authenticated' ||
    (v.method !== 'carsi' && v.method !== 'webvpn' && v.method !== 'ezproxy') ||
    v.method !== request.platform ||
    !text(v.entryUrl, 2048) ||
    !text(v.detectedBrowser, 64) ||
    typeof v.cookieCount !== 'number' || !Number.isSafeInteger(v.cookieCount) || v.cookieCount < 0 ||
    (v.verificationMethod !== 'auto' && v.verificationMethod !== 'user_confirmed')
  ) {
    return invalid()
  }
  return {
    version: 1,
    ok: true,
    status: 'authenticated',
    method: v.method,
    entryUrl: v.entryUrl,
    detectedBrowser: v.detectedBrowser,
    cookieCount: v.cookieCount,
    verificationMethod: v.verificationMethod,
  }
}

const probeStates = new Set(['ready', 'auth_required', 'expired', 'degraded', 'unconfigured', 'failed'])
const probeCategories = new Set(['runtime', 'institutional', 'oa'])

export async function runProbeChannelsWorker(
  request: ProbeChannelsWorkerRequest,
  pythonCommand: string,
  timeoutMs: number,
  signal: AbortSignal,
): Promise<ProbeChannelsWorkerSuccess> {
  if (request.action !== 'probe_channels') throw new WorkerError('INVALID_REQUEST')
  const v = await exchange(request, pythonCommand, timeoutMs, signal)
  if (
    typeof v.probedAt !== 'number' || !Number.isSafeInteger(v.probedAt) || v.probedAt <= 0 ||
    typeof v.sessionAuthenticated !== 'boolean' ||
    !record(v.runtime) ||
    typeof v.runtime.pythonOk !== 'boolean' ||
    (v.runtime.pythonVersion !== null && !text(v.runtime.pythonVersion, 32)) ||
    typeof v.runtime.playwrightInstalled !== 'boolean' ||
    typeof v.runtime.browserAvailable !== 'boolean' ||
    (v.runtime.detectedBrowser !== null && !text(v.runtime.detectedBrowser, 64)) ||
    typeof v.runtime.ready !== 'boolean' ||
    !Array.isArray(v.channels)
  ) {
    return invalid()
  }
  const channels: ProbeChannelRow[] = v.channels.map(item => {
    if (
      !record(item) ||
      !text(item.id, 64) ||
      typeof item.category !== 'string' || !probeCategories.has(item.category) ||
      !text(item.label, 128) ||
      typeof item.status !== 'string' || !probeStates.has(item.status) ||
      typeof item.latencyMs !== 'number' || !Number.isSafeInteger(item.latencyMs) || item.latencyMs < 0 ||
      !text(item.code, 64) ||
      !text(item.summary, 512) ||
      (typeof item.detail !== 'string' || item.detail.length > 1024 || /[\u0000-\u001f\u007f]/u.test(item.detail))
    ) {
      return invalid()
    }
    return {
      id: item.id,
      category: item.category as ProbeChannelRow['category'],
      label: item.label,
      status: item.status as ProbeChannelRow['status'],
      latencyMs: item.latencyMs,
      code: item.code,
      summary: item.summary,
      detail: item.detail,
    }
  })
  const result: ProbeChannelsWorkerSuccess = {
    version: 1,
    ok: true,
    probedAt: v.probedAt,
    sessionAuthenticated: v.sessionAuthenticated,
    runtime: {
      pythonOk: v.runtime.pythonOk,
      pythonVersion: v.runtime.pythonVersion,
      playwrightInstalled: v.runtime.playwrightInstalled,
      browserAvailable: v.runtime.browserAvailable,
      detectedBrowser: v.runtime.detectedBrowser,
      ready: v.runtime.ready,
    },
    channels,
  }
  const output = JSON.stringify(result)
  if (Object.values(request.credentials ?? {}).some(secret => secret && output.includes(JSON.stringify(secret).slice(1, -1)))) {
    return invalid()
  }
  return result
}

const portals = new Map([
  ['carsi', 'https://www.carsi.edu.cn/'], ['cnki', 'https://www.cnki.net/'],
  ['wanfang', 'https://www.wanfangdata.com.cn/'], ['cqvip', 'https://www.cqvip.com/'],
  ['ncpssd', 'https://www.ncpssd.cn/'],
])
export async function runLoginWorker(request: LoginWorkerRequest, pythonCommand: string, timeoutMs: number,
  signal: AbortSignal): Promise<LoginWorkerSuccess> {
  if (request.action !== 'login') throw new WorkerError('INVALID_REQUEST')
  const v = await exchange(request, pythonCommand, timeoutMs, signal)
  if (v.status !== 'action_required' || v.degraded !== true || !text(v.reason, 4096) || !Array.isArray(v.routes)) return invalid()
  const routes = v.routes.map(r => {
    if (!record(r) || !text(r.platform, 80) || !text(r.label, 256) || !text(r.url, 2048) || r.method !== 'manual-browser') return invalid()
    const allowed = portals.get(r.platform)
    if (allowed !== r.url) {
      const conf = request.institution
      if (!conf || !['webvpn', 'ezproxy'].includes(conf.method) || conf.method !== r.platform || conf.entryUrl !== r.url) return invalid()
      let url: URL
      try { url = new URL(r.url) } catch { return invalid() }
      if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.port ||
        !/\.(edu\.cn|edu|edu\.hk|ac\.uk|edu\.au|ac\.jp|edu\.tw|ac\.nz)$/i.test(url.hostname)) return invalid()
    }
    return { platform: r.platform, label: r.label, url: r.url, method: 'manual-browser' }
  })
  return { version: 1, ok: true, status: 'action_required', degraded: true,
    reason: 'Continue in the official portal using your institution account.', routes }
}
