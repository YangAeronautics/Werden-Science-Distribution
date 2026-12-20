import { createHash, randomUUID } from 'node:crypto'
import { chmod, lstat, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { isAbsolute, join, relative, sep } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { assetDirectory, missing } from '@werden-science/dsh-literature'
import { probePython311, resolveScansciPython } from './python-resolver.ts'
import { searchSchools, selectedSchool } from './schools.ts'
import {
  INTERACTIVE_DEFAULT_WAIT_SECONDS,
  INTERACTIVE_MIN_TIMEOUT_MS,
  runInteractiveLoginWorker,
  runProbeChannelsWorker,
  type InteractiveLoginWorkerRequest,
  type InteractiveLoginWorkerSuccess,
  type LoginProgressEvent,
  type ProbeChannelRow,
  type ProbeChannelsWorkerRequest,
  type ProbeChannelsWorkerSuccess,
  type ProbeRuntimeSummary,
} from './worker.ts'

export type InstitutionMethod = 'carsi' | 'webvpn' | 'ezproxy'
export type InstitutionLoginState =
  | 'idle'
  | 'launching'
  | 'waiting_user'
  | 'verifying'
  | 'authenticated'
  | 'cancelled'
  | 'timed_out'
  | 'failed'

export interface InstitutionTargetInput {
  method?: InstitutionMethod
  schoolId?: string
  entryUrl?: string
}

export interface StartInstitutionLoginInput extends InstitutionTargetInput {
  maxWaitSeconds?: number
  wait?: boolean
}

export interface ProbeChannelsInput extends InstitutionTargetInput {
  timeoutSeconds?: number
}

export interface InstitutionSessionMetadata {
  authenticated: boolean
  method: InstitutionMethod
  schoolId: string | null
  entryUrl: string | null
  savedAt: number | null
  lastVerifiedAt: number | null
  detectedBrowser: string | null
  loginState: InstitutionLoginState
  cookieCount: number
  lastErrorCode: string | null
  lastErrorSummary: string | null
}

export interface InstitutionProbeReceipt {
  available: boolean
  degraded: boolean
  reason: string
  probedAt: number
  method: InstitutionMethod
  schoolId: string | null
  entryUrl: string | null
  sessionAuthenticated: boolean
  runtime: ProbeRuntimeSummary
  channels: ProbeChannelRow[]
}

export interface InstitutionStatusSnapshot {
  available: boolean
  degraded: boolean
  reason: string
  session: InstitutionSessionMetadata
  runtime: ProbeRuntimeSummary
  lastProbe: InstitutionProbeReceipt | null
}

export interface InstitutionSessionConfig {
  pythonCommand: string
  timeoutMs: number
  unpaywallEmail?: string
  institutionMethod: InstitutionMethod
  institutionEntry: string
}

export interface InstitutionWorkerAdapters {
  interactiveLogin?: (
    request: InteractiveLoginWorkerRequest,
    pythonCommand: string,
    timeoutMs: number,
    signal: AbortSignal,
    onProgress?: (event: LoginProgressEvent) => void,
  ) => Promise<InteractiveLoginWorkerSuccess>
  probeChannels?: (
    request: ProbeChannelsWorkerRequest,
    pythonCommand: string,
    timeoutMs: number,
    signal: AbortSignal,
  ) => Promise<ProbeChannelsWorkerSuccess>
  probePython?: typeof probePython311
}

export class InstitutionSessionError extends HarnessError {
  constructor(code: string, message: string, cause?: unknown) {
    super(message, code, { cause })
  }
}

interface ResolvedTarget {
  method: InstitutionMethod
  schoolId: string | null
  entryUrl: string | null
  entryHost: string | null
  safeKey: string | null
  configured: boolean
  configError: string | null
}

interface PersistedSessionFile {
  version: 1
  authenticated: boolean
  method: InstitutionMethod
  schoolId: string | null
  entryUrl: string | null
  savedAt: number | null
  lastVerifiedAt: number | null
  detectedBrowser: string | null
  loginState: InstitutionLoginState
  cookieCount: number
  lastErrorCode: string | null
  lastErrorSummary: string | null
}

interface ActiveLoginHandle {
  key: string
  method: InstitutionMethod
  schoolId: string | null
  entryUrl: string | null
  controller: AbortController
  cancelledByUser: boolean
  state: 'launching' | 'waiting_user' | 'verifying'
  detectedBrowser: string | null
  promise: Promise<void>
}

const EDU_SUFFIX_RE = /\.(edu\.cn|edu|edu\.hk|ac\.uk|edu\.au|ac\.jp|edu\.tw|ac\.nz|edu\.sg|ac\.cn)$/i
const SAFE_ENTRY_URL_RE = /^https:\/\/(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(?:\/[a-zA-Z0-9/_-]*)?$/

function safeHostSlug(host: string): string {
  return host.toLowerCase().replace(/[^a-z0-9.-]+/g, '-').slice(0, 32).replace(/^-+|-+$/g, '') || 'gateway'
}

export function computeProfileSafeKey(method: InstitutionMethod, schoolId: string | null, entryHost: string): string {
  if (method === 'carsi') return 'carsi'
  const slug = safeHostSlug(entryHost)
  const digest = createHash('sha256').update(`${method}:${schoolId ?? ''}:${entryHost.toLowerCase()}`).digest('hex').slice(0, 12)
  return `${method}-${slug}-${digest}`
}

function validateEzproxyEntry(rawUrl: string): { entryUrl: string; entryHost: string } | null {
  const trimmed = rawUrl.trim()
  if (!SAFE_ENTRY_URL_RE.test(trimmed)) return null
  const parsed = URL.parse(trimmed)
  if (!parsed || parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port || parsed.search || parsed.hash) {
    return null
  }
  const host = parsed.hostname.toLowerCase()
  if (!EDU_SUFFIX_RE.test(host)) return null
  return { entryUrl: trimmed, entryHost: host }
}

async function safeChmod(targetPath: string, mode: number): Promise<void> {
  try {
    await chmod(targetPath, mode)
  } catch (_chmodUnsupported) {
    // Windows filesystems ignore POSIX mode bits while local file controls remain intact.
  }
}

async function atomicWritePrivateJson(filePath: string, payload: unknown): Promise<void> {
  const tempPath = `${filePath}.${randomUUID()}.tmp`
  const data = JSON.stringify(payload, null, 2)
  try {
    await writeFile(tempPath, data, { encoding: 'utf8', mode: 0o600 })
    await safeChmod(tempPath, 0o600)
    await rename(tempPath, filePath)
  } catch (err) {
    await rm(tempPath, { force: true }).catch(() => { /* best-effort cleanup of temp file */ })
    throw err
  }
}

async function readJsonIfPresent<T>(filePath: string): Promise<T | null> {
  try {
    const info = await lstat(filePath)
    if (!info.isFile() || info.size > 256 * 1024) return null
    const raw = await readFile(filePath, 'utf8')
    return JSON.parse(raw) as T
  } catch (err) {
    if (missing(err)) return null
    return null
  }
}

function emptyRuntime(): ProbeRuntimeSummary {
  return {
    pythonOk: false,
    pythonVersion: null,
    playwrightInstalled: false,
    browserAvailable: false,
    detectedBrowser: null,
    ready: false,
  }
}

function emptySession(target: ResolvedTarget): InstitutionSessionMetadata {
  return {
    authenticated: false,
    method: target.method,
    schoolId: target.schoolId,
    entryUrl: target.entryUrl,
    savedAt: null,
    lastVerifiedAt: null,
    detectedBrowser: null,
    loginState: 'idle',
    cookieCount: 0,
    lastErrorCode: null,
    lastErrorSummary: null,
  }
}

export class InstitutionSessionManager {
  private readonly stop = new AbortController()
  private readonly activeTasks = new Set<Promise<unknown>>()
  private activeLogin: ActiveLoginHandle | null = null
  private lastTerminalByKey = new Map<string, { loginState: InstitutionLoginState; lastErrorCode: string | null; lastErrorSummary: string | null; detectedBrowser: string | null }>()
  private cachedQuickRuntime: { command: string; checkedAt: number; value: ProbeRuntimeSummary } | null = null
  private readonly loginWorker: NonNullable<InstitutionWorkerAdapters['interactiveLogin']>
  private readonly probeWorker: NonNullable<InstitutionWorkerAdapters['probeChannels']>
  private readonly pythonProber: typeof probePython311

  constructor(
    private readonly ctx: Context,
    private readonly config: InstitutionSessionConfig,
    adapters: InstitutionWorkerAdapters = {},
  ) {
    this.loginWorker = adapters.interactiveLogin ?? runInteractiveLoginWorker
    this.probeWorker = adapters.probeChannels ?? runProbeChannelsWorker
    this.pythonProber = adapters.probePython ?? probePython311
  }

  private track<T>(task: Promise<T>): Promise<T> {
    this.activeTasks.add(task)
    void task.then(
      () => this.activeTasks.delete(task),
      () => this.activeTasks.delete(task),
    )
    return task
  }

  private effectivePrefs() {
    return this.ctx.werdenWorkspace.preferences?.getPreferences()
  }

  private async resolveTarget(input: InstitutionTargetInput | undefined, signal: AbortSignal): Promise<ResolvedTarget> {
    const prefs = this.effectivePrefs()
    const method: InstitutionMethod = input?.method ?? prefs?.institutionMethod ?? this.config.institutionMethod ?? 'carsi'
    if (method !== 'carsi' && method !== 'webvpn' && method !== 'ezproxy') {
      throw new InstitutionSessionError('INVALID_ARGS', '机构授权方式仅支持 carsi、webvpn 或 ezproxy')
    }

    if (method === 'carsi') {
      return {
        method: 'carsi',
        schoolId: null,
        entryUrl: 'https://www.carsi.edu.cn/',
        entryHost: 'www.carsi.edu.cn',
        safeKey: computeProfileSafeKey('carsi', null, 'www.carsi.edu.cn'),
        configured: true,
        configError: null,
      }
    }

    if (method === 'webvpn') {
      const requestedSchool = input?.schoolId?.trim() || (input?.method && input.method !== prefs?.institutionMethod ? '' : prefs?.institutionSchoolId?.trim() || '')
      if (requestedSchool) {
        try {
          const picked = await selectedSchool(requestedSchool, signal)
          const host = new URL(picked.entryUrl).hostname.toLowerCase()
          return {
            method: 'webvpn',
            schoolId: requestedSchool,
            entryUrl: picked.entryUrl,
            entryHost: host,
            safeKey: computeProfileSafeKey('webvpn', requestedSchool, host),
            configured: true,
            configError: null,
          }
        } catch (_unknownSchool) {
          return {
            method: 'webvpn',
            schoolId: requestedSchool,
            entryUrl: null,
            entryHost: null,
            safeKey: null,
            configured: false,
            configError: '所选高校不在内置 140 所 WebVPN 目录中，请重新选择',
          }
        }
      }
      const requestedEntry = input?.entryUrl?.trim() || (!input?.method ? prefs?.institutionEntry?.trim() || this.config.institutionEntry.trim() : '')
      if (requestedEntry) {
        const parsed = URL.parse(requestedEntry)
        const host = parsed?.hostname.toLowerCase()
        if (parsed?.protocol === 'https:' && host) {
          const match = (await searchSchools(host, 0, signal)).schools.find(s => new URL(s.entryUrl).hostname.toLowerCase() === host)
          if (match) {
            return {
              method: 'webvpn',
              schoolId: match.schoolId,
              entryUrl: match.entryUrl,
              entryHost: host,
              safeKey: computeProfileSafeKey('webvpn', match.schoolId, host),
              configured: true,
              configError: null,
            }
          }
        }
      }
      return {
        method: 'webvpn',
        schoolId: null,
        entryUrl: null,
        entryHost: null,
        safeKey: null,
        configured: false,
        configError: '请先在设置中选择学校 WebVPN 网关',
      }
    }

    // ezproxy
    const rawEntry = input?.entryUrl?.trim() || (input?.method && input.method !== prefs?.institutionMethod ? '' : prefs?.institutionEntry?.trim() || this.config.institutionEntry.trim())
    if (!rawEntry) {
      return {
        method: 'ezproxy',
        schoolId: null,
        entryUrl: null,
        entryHost: null,
        safeKey: null,
        configured: false,
        configError: '请先配置学校图书馆官方 EZProxy HTTPS 入口地址',
      }
    }
    const validated = validateEzproxyEntry(rawEntry)
    if (!validated) {
      return {
        method: 'ezproxy',
        schoolId: null,
        entryUrl: null,
        entryHost: null,
        safeKey: null,
        configured: false,
        configError: 'EZProxy 入口必须是高校官方 HTTPS 地址，且不能包含查询参数或凭据',
      }
    }
    return {
      method: 'ezproxy',
      schoolId: null,
      entryUrl: validated.entryUrl,
      entryHost: validated.entryHost,
      safeKey: computeProfileSafeKey('ezproxy', null, validated.entryHost),
      configured: true,
      configError: null,
    }
  }

  private async ensureProfileDir(safeKey: string): Promise<string> {
    const ws = this.ctx.werdenWorkspace
    const scansciRoot = await assetDirectory(ws, 'controlRoot', 'scansci')
    const profilesRoot = await assetDirectory(ws, 'controlRoot', 'scansci', 'profiles')
    const profileDir = await assetDirectory(ws, 'controlRoot', 'scansci', 'profiles', safeKey)
    for (const dir of [scansciRoot, profilesRoot, profileDir]) {
      await safeChmod(dir, 0o700)
    }
    return profileDir
  }

  private async existingProfileDir(safeKey: string): Promise<string | null> {
    const ws = this.ctx.werdenWorkspace
    const rootReal = await realpath(ws.dataRoot)
    const candidate = join(ws.pathFor('controlRoot'), 'scansci', 'profiles', safeKey)
    try {
      const info = await lstat(candidate)
      if (!info.isDirectory() || info.isSymbolicLink()) return null
      const resolved = await realpath(candidate)
      const rel = relative(rootReal, resolved)
      if (!rel || isAbsolute(rel) || rel.split(sep).includes('..')) return null
      return resolved
    } catch (err) {
      if (missing(err)) return null
      return null
    }
  }

  private async lastProbeFilePath(): Promise<string> {
    const dir = await assetDirectory(this.ctx.werdenWorkspace, 'controlRoot', 'scansci')
    await safeChmod(dir, 0o700)
    return join(dir, 'last-probe.json')
  }

  private async readPersistedSession(safeKey: string | null): Promise<PersistedSessionFile | null> {
    if (!safeKey) return null
    const dir = await this.existingProfileDir(safeKey)
    if (!dir) return null
    const data = await readJsonIfPresent<PersistedSessionFile>(join(dir, 'session.json'))
    if (!data || data.version !== 1) return null
    return data
  }

  private async writePersistedSession(safeKey: string, session: InstitutionSessionMetadata): Promise<void> {
    const dir = await this.ensureProfileDir(safeKey)
    const file: PersistedSessionFile = { version: 1, ...session }
    await atomicWritePrivateJson(join(dir, 'session.json'), file)
  }

  private async readLastProbe(): Promise<InstitutionProbeReceipt | null> {
    const ws = this.ctx.werdenWorkspace
    const path = join(ws.pathFor('controlRoot'), 'scansci', 'last-probe.json')
    const data = await readJsonIfPresent<InstitutionProbeReceipt>(path)
    if (!data || typeof data.probedAt !== 'number' || !Array.isArray(data.channels)) return null
    return data
  }

  private async writeLastProbe(receipt: InstitutionProbeReceipt): Promise<void> {
    const path = await this.lastProbeFilePath()
    await atomicWritePrivateJson(path, receipt)
  }

  /** Resolve or create a persistent profile directory for interactive institutional downloads. */
  async resolveProfileDirForDownload(
    platform: 'webvpn' | 'ezproxy' | 'carsi' | 'cnki' | 'wanfang' | 'cqvip' | 'ncpssd',
    institution: { method: 'webvpn' | 'ezproxy'; entryUrl: string } | undefined,
    schoolId: string | undefined,
    signal: AbortSignal,
  ): Promise<string | undefined> {
    if (platform === 'carsi') {
      return this.ensureProfileDir(computeProfileSafeKey('carsi', null, 'www.carsi.edu.cn'))
    }
    if ((platform === 'webvpn' || platform === 'ezproxy') && institution?.entryUrl) {
      const target = await this.resolveTarget(
        {
          method: platform,
          ...(schoolId ? { schoolId } : {}),
          entryUrl: institution.entryUrl,
        },
        signal,
      )
      if (target.safeKey) return this.ensureProfileDir(target.safeKey)
    }
    return undefined
  }

  private async readQuickRuntime(lastProbe: InstitutionProbeReceipt | null): Promise<ProbeRuntimeSummary> {
    if (lastProbe?.runtime) return lastProbe.runtime
    const prefs = this.effectivePrefs()
    const pyCmd = await resolveScansciPython(prefs?.pythonCommand, this.config.pythonCommand, false)
    const now = Date.now()
    if (this.cachedQuickRuntime && this.cachedQuickRuntime.command === pyCmd && now - this.cachedQuickRuntime.checkedAt < 60_000) {
      return this.cachedQuickRuntime.value
    }
    const probe = await this.pythonProber(pyCmd)
    const value: ProbeRuntimeSummary = {
      pythonOk: probe.ok311,
      pythonVersion: null,
      playwrightInstalled: probe.hasPlaywright,
      browserAvailable: false,
      detectedBrowser: null,
      ready: false,
    }
    this.cachedQuickRuntime = { command: pyCmd, checkedAt: now, value }
    return value
  }

  async getStatus(input?: InstitutionTargetInput, signal?: AbortSignal): Promise<InstitutionStatusSnapshot> {
    const mergedSignal = signal ? AbortSignal.any([this.stop.signal, signal]) : this.stop.signal
    mergedSignal.throwIfAborted()
    const target = await this.resolveTarget(input, mergedSignal)
    const [persisted, lastProbe] = await Promise.all([
      this.readPersistedSession(target.safeKey),
      this.readLastProbe(),
    ])
    const runtime = await this.readQuickRuntime(lastProbe)

    const session: InstitutionSessionMetadata = persisted
      ? {
          authenticated: persisted.authenticated,
          method: target.method,
          schoolId: target.schoolId ?? persisted.schoolId,
          entryUrl: target.entryUrl ?? persisted.entryUrl,
          savedAt: persisted.savedAt,
          lastVerifiedAt: persisted.lastVerifiedAt,
          detectedBrowser: persisted.detectedBrowser,
          loginState: persisted.authenticated ? 'authenticated' : persisted.loginState,
          cookieCount: persisted.cookieCount ?? 0,
          lastErrorCode: persisted.lastErrorCode ?? null,
          lastErrorSummary: persisted.lastErrorSummary ?? null,
        }
      : emptySession(target)

    if (target.safeKey && this.activeLogin && this.activeLogin.key === target.safeKey) {
      session.loginState = this.activeLogin.state
      if (this.activeLogin.detectedBrowser) session.detectedBrowser = this.activeLogin.detectedBrowser
      session.lastErrorCode = null
      session.lastErrorSummary = null
    } else if (target.safeKey) {
      const terminal = this.lastTerminalByKey.get(target.safeKey)
      if (terminal) {
        session.loginState = terminal.loginState
        session.lastErrorCode = terminal.lastErrorCode
        session.lastErrorSummary = terminal.lastErrorSummary
        if (terminal.detectedBrowser) session.detectedBrowser = terminal.detectedBrowser
      }
    }

    return {
      available: true,
      degraded: !target.configured,
      reason: target.configured ? '' : 'INSTITUTION_CONFIG_REQUIRED',
      session,
      runtime,
      lastProbe,
    }
  }

  async startLogin(input?: StartInstitutionLoginInput, signal?: AbortSignal): Promise<InstitutionStatusSnapshot> {
    const mergedSignal = signal ? AbortSignal.any([this.stop.signal, signal]) : this.stop.signal
    mergedSignal.throwIfAborted()
    const target = await this.resolveTarget(input, mergedSignal)
    if (!target.configured || !target.safeKey || !target.entryUrl) {
      throw new InstitutionSessionError('INSTITUTION_CONFIG_REQUIRED', target.configError ?? '请先配置学校/机构登录入口')
    }

    const rawWait = input?.maxWaitSeconds ?? INTERACTIVE_DEFAULT_WAIT_SECONDS
    if (!Number.isSafeInteger(rawWait) || rawWait < 30 || rawWait > 600) {
      throw new InstitutionSessionError('INVALID_ARGS', 'maxWaitSeconds 必须在 30 到 600 秒之间')
    }

    if (this.activeLogin) {
      if (this.activeLogin.key === target.safeKey) {
        if (input?.wait) await this.activeLogin.promise
        return this.getStatus(input, mergedSignal)
      }
      await this.cancelLogin()
    }

    const profileDir = await this.ensureProfileDir(target.safeKey)
    const prefs = this.effectivePrefs()
    const pythonCmd = await resolveScansciPython(prefs?.pythonCommand, this.config.pythonCommand, true)
    const workerTimeoutMs = Math.max(this.config.timeoutMs, INTERACTIVE_MIN_TIMEOUT_MS, (rawWait + 30) * 1000)
    const controller = new AbortController()
    const workerSignal = AbortSignal.any([this.stop.signal, controller.signal])
    const key = target.safeKey
    this.lastTerminalByKey.delete(key)

    const request: InteractiveLoginWorkerRequest = {
      version: 1,
      action: 'interactive_login',
      platform: target.method,
      ...(target.method !== 'carsi' ? { institution: { method: target.method, entryUrl: target.entryUrl } } : {}),
      profileDir,
      maxWaitSeconds: rawWait,
    }

    const handle: ActiveLoginHandle = {
      key,
      method: target.method,
      schoolId: target.schoolId,
      entryUrl: target.entryUrl,
      controller,
      cancelledByUser: false,
      state: 'launching',
      detectedBrowser: null,
      promise: Promise.resolve(),
    }

    const run = this.track(
      (async () => {
        try {
          const result = await this.loginWorker(
            request,
            pythonCmd,
            workerTimeoutMs,
            workerSignal,
            (ev) => {
              if (this.activeLogin === handle) {
                handle.state = ev.state
                if (ev.detectedBrowser) handle.detectedBrowser = ev.detectedBrowser
              }
            },
          )
          const now = Date.now()
          const saved: InstitutionSessionMetadata = {
            authenticated: true,
            method: target.method,
            schoolId: target.schoolId,
            entryUrl: result.entryUrl,
            savedAt: now,
            lastVerifiedAt: now,
            detectedBrowser: result.detectedBrowser,
            loginState: 'authenticated',
            cookieCount: result.cookieCount,
            lastErrorCode: null,
            lastErrorSummary: null,
          }
          await this.writePersistedSession(key, saved)
          this.lastTerminalByKey.set(key, {
            loginState: 'authenticated',
            lastErrorCode: null,
            lastErrorSummary: null,
            detectedBrowser: result.detectedBrowser,
          })
        } catch (err) {
          const code = err instanceof HarnessError ? err.code : undefined
          const aborted = handle.cancelledByUser || workerSignal.aborted || code === 'USER_CANCELLED'
          const timedOut = !aborted && (code === 'INTERACTIVE_TIMEOUT' || code === 'WORKER_TIMEOUT')
          const loginState: InstitutionLoginState = aborted ? 'cancelled' : timedOut ? 'timed_out' : 'failed'
          const lastErrorCode = aborted ? 'USER_CANCELLED' : timedOut ? 'INTERACTIVE_TIMEOUT' : (code ?? 'LOGIN_FAILED')
          const lastErrorSummary = aborted
            ? '机构登录已取消'
            : timedOut
              ? '机构登录超时，请重新点击登录并在浏览器中完成认证'
              : (err instanceof Error ? err.message : '机构登录失败')

          this.lastTerminalByKey.set(key, {
            loginState,
            lastErrorCode,
            lastErrorSummary,
            detectedBrowser: handle.detectedBrowser,
          })
          // Never overwrite an already-authenticated saved session with a cancelled retry attempt.
          const existing = await this.readPersistedSession(key)
          if (!existing?.authenticated) {
            await this.writePersistedSession(key, {
              authenticated: false,
              method: target.method,
              schoolId: target.schoolId,
              entryUrl: target.entryUrl,
              savedAt: existing?.savedAt ?? null,
              lastVerifiedAt: existing?.lastVerifiedAt ?? null,
              detectedBrowser: handle.detectedBrowser ?? existing?.detectedBrowser ?? null,
              loginState,
              cookieCount: existing?.cookieCount ?? 0,
              lastErrorCode,
              lastErrorSummary,
            }).catch(() => { /* ignore metadata write failure during shutdown */ })
          }
        } finally {
          if (this.activeLogin === handle) {
            this.activeLogin = null
          }
        }
      })(),
    )

    handle.promise = run
    this.activeLogin = handle

    if (input?.wait) {
      if (signal) {
        const onCallerAbort = () => {
          handle.cancelledByUser = true
          controller.abort(signal.reason)
        }
        signal.addEventListener('abort', onCallerAbort, { once: true })
        try {
          await run
        } finally {
          signal.removeEventListener('abort', onCallerAbort)
        }
      } else {
        await run
      }
    }

    return this.getStatus(input, mergedSignal)
  }

  async cancelLogin(input?: InstitutionTargetInput, signal?: AbortSignal): Promise<InstitutionStatusSnapshot> {
    const mergedSignal = signal ? AbortSignal.any([this.stop.signal, signal]) : this.stop.signal
    mergedSignal.throwIfAborted()
    const current = this.activeLogin
    if (current) {
      current.cancelledByUser = true
      current.controller.abort(new DOMException('Institutional login cancelled', 'AbortError'))
      await current.promise
    }
    return this.getStatus(input, mergedSignal)
  }

  async clearSession(input?: InstitutionTargetInput, signal?: AbortSignal): Promise<InstitutionStatusSnapshot> {
    const mergedSignal = signal ? AbortSignal.any([this.stop.signal, signal]) : this.stop.signal
    mergedSignal.throwIfAborted()
    await this.cancelLogin(input, mergedSignal)
    const target = await this.resolveTarget(input, mergedSignal)
    if (target.safeKey) {
      this.lastTerminalByKey.delete(target.safeKey)
      const dir = await this.existingProfileDir(target.safeKey)
      if (dir) {
        await rm(dir, { recursive: true, force: true })
      }
      const lastProbe = await this.readLastProbe()
      if (lastProbe && lastProbe.method === target.method && lastProbe.entryUrl === target.entryUrl) {
        const probePath = join(this.ctx.werdenWorkspace.pathFor('controlRoot'), 'scansci', 'last-probe.json')
        await rm(probePath, { force: true }).catch(() => { /* ignore */ })
      }
    }
    return this.getStatus(input, mergedSignal)
  }

  async probeChannels(input?: ProbeChannelsInput, signal?: AbortSignal): Promise<InstitutionProbeReceipt> {
    const mergedSignal = signal ? AbortSignal.any([this.stop.signal, signal]) : this.stop.signal
    mergedSignal.throwIfAborted()
    const target = await this.resolveTarget(input, mergedSignal)
    const rawTimeout = input?.timeoutSeconds ?? 6
    if (typeof rawTimeout !== 'number' || !Number.isFinite(rawTimeout) || rawTimeout < 1 || rawTimeout > 20) {
      throw new InstitutionSessionError('INVALID_ARGS', 'timeoutSeconds 必须在 1 到 20 秒之间')
    }
    const timeoutSeconds = Math.round(rawTimeout)

    const prefs = this.effectivePrefs()
    const pythonCmd = await resolveScansciPython(prefs?.pythonCommand, this.config.pythonCommand, target.method === 'carsi')
    const credentials: { apiKey?: string; instToken?: string; openalexKey?: string } = {}
    const credSvc = this.ctx.get('credentials')
    const [elsKey, elsInst, oaKey] = await Promise.all([
      credSvc?.resolve(credentialRef('ELSEVIER_API_KEY')).catch(() => undefined),
      credSvc?.resolve(credentialRef('ELSEVIER_INST_TOKEN')).catch(() => undefined),
      credSvc?.resolve(credentialRef('OPENALEX_API_KEY')).catch(() => undefined),
    ])
    if (elsKey?.value) credentials.apiKey = elsKey.value
    if (elsInst?.value) credentials.instToken = elsInst.value
    if (oaKey?.value) credentials.openalexKey = oaKey.value

    const scholarMailto = prefs?.scholarMailto?.trim() || (this.config.unpaywallEmail ?? '').trim()
    const profileDir = target.safeKey ? await this.existingProfileDir(target.safeKey) : null

    const request: ProbeChannelsWorkerRequest = {
      version: 1,
      action: 'probe_channels',
      platform: target.method,
      ...(target.method !== 'carsi' && target.entryUrl ? { institution: { method: target.method, entryUrl: target.entryUrl } } : {}),
      ...(profileDir ? { profileDir } : {}),
      ...(scholarMailto ? { scholarMailto } : {}),
      ...(Object.keys(credentials).length ? { credentials } : {}),
      timeoutSeconds,
    }

    const workerTimeoutMs = Math.min(Math.max((timeoutSeconds + 20) * 1000, 20_000), 45_000)

    try {
      const result = await this.track(this.probeWorker(request, pythonCmd, workerTimeoutMs, mergedSignal))
      const instChannel = result.channels.find(c => c.id === 'institutional')
      const degraded = !result.runtime.ready || result.channels.some(c => c.status !== 'ready')
      const receipt: InstitutionProbeReceipt = {
        available: true,
        degraded,
        reason: degraded ? (instChannel && instChannel.status !== 'ready' ? instChannel.code : 'PARTIAL_CHANNEL_DEGRADED') : '',
        probedAt: result.probedAt,
        method: target.method,
        schoolId: target.schoolId,
        entryUrl: target.entryUrl,
        sessionAuthenticated: result.sessionAuthenticated,
        runtime: result.runtime,
        channels: result.channels,
      }
      await this.writeLastProbe(receipt)

      // Keep saved session metadata honest with live probe truth.
      if (target.safeKey) {
        const existing = await this.readPersistedSession(target.safeKey)
        if (existing && !this.activeLogin) {
          if (result.sessionAuthenticated || instChannel?.status === 'expired' || instChannel?.status === 'auth_required') {
            this.lastTerminalByKey.delete(target.safeKey)
          }
          if (result.sessionAuthenticated) {
            await this.writePersistedSession(target.safeKey, {
              ...existing,
              authenticated: true,
              lastVerifiedAt: result.probedAt,
              detectedBrowser: existing.detectedBrowser ?? result.runtime.detectedBrowser,
              loginState: 'authenticated',
              lastErrorCode: null,
              lastErrorSummary: null,
            })
          } else if (instChannel?.status === 'expired' || instChannel?.status === 'auth_required') {
            await this.writePersistedSession(target.safeKey, {
              ...existing,
              authenticated: false,
              lastVerifiedAt: result.probedAt,
              loginState: 'idle',
              lastErrorCode: instChannel.code,
              lastErrorSummary: instChannel.summary,
            })
          }
        }
      }
      return receipt
    } catch (err) {
      mergedSignal.throwIfAborted()
      const code = err instanceof HarnessError ? err.code : 'WORKER_FAILED'
      const now = Date.now()
      const receipt: InstitutionProbeReceipt = {
        available: true,
        degraded: true,
        reason: code,
        probedAt: now,
        method: target.method,
        schoolId: target.schoolId,
        entryUrl: target.entryUrl,
        sessionAuthenticated: false,
        runtime: emptyRuntime(),
        channels: [
          {
            id: 'runtime-python',
            category: 'runtime',
            label: 'Python 3.11+ 运行时',
            status: 'failed',
            latencyMs: 0,
            code,
            summary: '无法启动 Python 探测工作进程',
            detail: err instanceof Error ? err.message : 'Python 解释器不可用',
          },
        ],
      }
      await this.writeLastProbe(receipt).catch(() => { /* ignore persistence failure on worker error */ })
      return receipt
    }
  }

  async dispose(): Promise<void> {
    if (this.activeLogin) {
      this.activeLogin.cancelledByUser = true
      this.activeLogin.controller.abort(new DOMException('Plugin disposed', 'AbortError'))
    }
    this.stop.abort(new DOMException('Plugin disposed', 'AbortError'))
    await Promise.allSettled([...this.activeTasks])
    this.activeLogin = null
    this.lastTerminalByKey.clear()
  }
}
