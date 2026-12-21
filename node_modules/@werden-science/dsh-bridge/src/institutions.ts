import type { Context } from '@deepseek-ai/cordis'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type {
  BridgeInstitutionMethod,
  BridgeInstitutionProbeResponse,
  BridgeInstitutionRuntimeStatus,
  BridgeInstitutionSchool,
  BridgeInstitutionSchoolsResponse,
  BridgeInstitutionStatusResponse,
} from '@werden-science/dsh-contracts'
import { ResourceError } from './resources.ts'

interface InstitutionTargetInput {
  method?: BridgeInstitutionMethod
  schoolId?: string
  entryUrl?: string
}

interface StartLoginInput extends InstitutionTargetInput {
  maxWaitSeconds?: number
  wait?: boolean
}

interface ProbeInput extends InstitutionTargetInput {
  timeoutSeconds?: number
}

interface ScansciServiceLike {
  searchSchools?(
    query: string,
    offset: number,
    signal: AbortSignal,
  ): Promise<{
    schools: BridgeInstitutionSchool[]
    total: number
    offset: number
    nextOffset: number
  }>
  getStatus?(input?: InstitutionTargetInput, signal?: AbortSignal): Promise<BridgeInstitutionStatusResponse>
  startLogin?(input?: StartLoginInput, signal?: AbortSignal): Promise<BridgeInstitutionStatusResponse>
  cancelLogin?(input?: InstitutionTargetInput, signal?: AbortSignal): Promise<BridgeInstitutionStatusResponse>
  clearSession?(input?: InstitutionTargetInput, signal?: AbortSignal): Promise<BridgeInstitutionStatusResponse>
  probeChannels?(input?: ProbeInput, signal?: AbortSignal): Promise<BridgeInstitutionProbeResponse>
}

export const isInstitutionRoute = (route: string): boolean =>
  route === 'institutions/schools' ||
  route === 'institutions/status' ||
  route === 'institutions/login' ||
  route === 'institutions/login/cancel' ||
  route === 'institutions/probe' ||
  route === 'institutions/session'

function emptyRuntime(): BridgeInstitutionRuntimeStatus {
  return {
    pythonOk: false,
    pythonVersion: null,
    playwrightInstalled: false,
    browserAvailable: false,
    detectedBrowser: null,
    ready: false,
  }
}

function degradedStatus(method: BridgeInstitutionMethod = 'carsi'): BridgeInstitutionStatusResponse {
  return {
    available: false,
    degraded: true,
    reason: 'SCANSCI_UNAVAILABLE',
    session: {
      authenticated: false,
      method,
      schoolId: null,
      entryUrl: method === 'carsi' ? 'https://www.carsi.edu.cn/' : null,
      savedAt: null,
      lastVerifiedAt: null,
      detectedBrowser: null,
      loginState: 'idle',
      cookieCount: 0,
      lastErrorCode: null,
      lastErrorSummary: null,
    },
    runtime: emptyRuntime(),
    lastProbe: null,
  }
}

function degradedProbe(method: BridgeInstitutionMethod = 'carsi'): BridgeInstitutionProbeResponse {
  return {
    available: false,
    degraded: true,
    reason: 'SCANSCI_UNAVAILABLE',
    probedAt: Date.now(),
    method,
    schoolId: null,
    entryUrl: method === 'carsi' ? 'https://www.carsi.edu.cn/' : null,
    sessionAuthenticated: false,
    runtime: emptyRuntime(),
    channels: [],
  }
}

function parseOptionalString(value: unknown, fieldName: string, maxLen: number): string | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value !== 'string' || value.length > maxLen || /[\u0000-\u001f\u007f]/u.test(value)) {
    throw new ResourceError(400, 'INVALID_ARGS', `${fieldName} 无效或过长`)
  }
  const trimmed = value.trim()
  return trimmed || undefined
}

function parseOptionalMethod(value: unknown): BridgeInstitutionMethod | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (value === 'carsi' || value === 'webvpn' || value === 'ezproxy') return value
  throw new ResourceError(400, 'INVALID_ARGS', 'method 仅支持 carsi、webvpn 或 ezproxy')
}

function parseTargetFromQuery(query: URLSearchParams): InstitutionTargetInput {
  const method = parseOptionalMethod(query.get('method') ?? undefined)
  const schoolId = parseOptionalString(query.get('schoolId') ?? undefined, 'schoolId', 120)
  const entryUrl = parseOptionalString(query.get('entryUrl') ?? undefined, 'entryUrl', 512)
  return {
    ...(method ? { method } : {}),
    ...(schoolId ? { schoolId } : {}),
    ...(entryUrl ? { entryUrl } : {}),
  }
}

function parseTargetFromBody(data: Record<string, unknown>): InstitutionTargetInput {
  const method = parseOptionalMethod(data.method)
  const schoolId = parseOptionalString(data.schoolId, 'schoolId', 120)
  const entryUrl = parseOptionalString(data.entryUrl, 'entryUrl', 512)
  return {
    ...(method ? { method } : {}),
    ...(schoolId ? { schoolId } : {}),
    ...(entryUrl ? { entryUrl } : {}),
  }
}

function rethrowInstitutionError(err: unknown): never {
  if (err instanceof ResourceError) throw err
  if (err instanceof HarnessError) {
    if (err.code === 'INSTITUTION_CONFIG_REQUIRED' || err.code === 'INVALID_ARGS') {
      throw new ResourceError(400, err.code, err.message)
    }
    if (err.code === 'BROWSER_UNAVAILABLE' || err.code === 'WORKER_UNAVAILABLE') {
      throw new ResourceError(503, err.code, err.message)
    }
    throw new ResourceError(500, err.code, err.message)
  }
  throw err
}

export async function handleInstitutionSchools(
  ctx: Context,
  method: string,
  query: URLSearchParams,
  signal: AbortSignal,
): Promise<BridgeInstitutionSchoolsResponse> {
  if (method !== 'GET') throw new ResourceError(405, 'METHOD_NOT_ALLOWED', '不支持此操作')
  const rawQuery = (query.get('q') ?? '').trim()
  if (rawQuery.length > 80 || /[\u0000-\u001f\u007f]/u.test(rawQuery)) {
    throw new ResourceError(400, 'INVALID_ARGS', '学校检索关键词无效或过长')
  }
  const rawOffset = query.get('offset')
  const offset = rawOffset === null || rawOffset === '' ? 0 : Number(rawOffset)
  if (!Number.isSafeInteger(offset) || offset < 0) {
    throw new ResourceError(400, 'INVALID_ARGS', 'offset 必须是非负整数')
  }

  const svc = ctx.get('werdenScansci' as never) as ScansciServiceLike | undefined
  if (typeof svc?.searchSchools !== 'function') {
    return {
      available: false,
      degraded: true,
      reason: 'SCANSCI_UNAVAILABLE',
      schools: [],
      total: 0,
      offset,
      nextOffset: -1,
    }
  }

  const directory = await svc.searchSchools(rawQuery, offset, signal)
  return {
    available: true,
    degraded: false,
    reason: '',
    schools: directory.schools,
    total: directory.total,
    offset: directory.offset,
    nextOffset: directory.nextOffset,
  }
}

export async function handleInstitutionRoute(
  ctx: Context,
  route: string,
  method: string,
  query: URLSearchParams,
  readOptionalBody: () => Promise<Record<string, unknown>>,
  signal: AbortSignal,
): Promise<unknown> {
  if (route === 'institutions/schools') {
    return handleInstitutionSchools(ctx, method, query, signal)
  }

  const svc = ctx.get('werdenScansci' as never) as ScansciServiceLike | undefined

  if (route === 'institutions/status') {
    if (method !== 'GET') throw new ResourceError(405, 'METHOD_NOT_ALLOWED', '不支持此操作')
    const target = parseTargetFromQuery(query)
    if (typeof svc?.getStatus !== 'function') return degradedStatus(target.method ?? 'carsi')
    try {
      return await svc.getStatus(target, signal)
    } catch (err) {
      rethrowInstitutionError(err)
    }
  }

  if (route === 'institutions/login') {
    if (method !== 'POST') throw new ResourceError(405, 'METHOD_NOT_ALLOWED', '不支持此操作')
    const data = await readOptionalBody()
    signal.throwIfAborted()
    const target = parseTargetFromBody(data)
    let maxWaitSeconds: number | undefined
    if (data.maxWaitSeconds !== undefined) {
      if (typeof data.maxWaitSeconds !== 'number' || !Number.isSafeInteger(data.maxWaitSeconds) || data.maxWaitSeconds < 30 || data.maxWaitSeconds > 600) {
        throw new ResourceError(400, 'INVALID_ARGS', 'maxWaitSeconds 必须是 30 到 600 之间的整数')
      }
      maxWaitSeconds = data.maxWaitSeconds
    }
    let wait: boolean | undefined
    if (data.wait !== undefined) {
      if (typeof data.wait !== 'boolean') {
        throw new ResourceError(400, 'INVALID_ARGS', 'wait 必须是布尔值')
      }
      wait = data.wait
    }
    if (typeof svc?.startLogin !== 'function') {
      throw new ResourceError(503, 'SCANSCI_UNAVAILABLE', '文献获取插件（ScanSci）未启用，无法启动机构登录')
    }
    try {
      return await svc.startLogin(
        {
          ...target,
          ...(maxWaitSeconds !== undefined ? { maxWaitSeconds } : {}),
          ...(wait !== undefined ? { wait } : {}),
        },
        signal,
      )
    } catch (err) {
      rethrowInstitutionError(err)
    }
  }

  if (route === 'institutions/login/cancel') {
    if (method !== 'POST') throw new ResourceError(405, 'METHOD_NOT_ALLOWED', '不支持此操作')
    const data = await readOptionalBody()
    signal.throwIfAborted()
    const target = parseTargetFromBody(data)
    if (typeof svc?.cancelLogin !== 'function') {
      return degradedStatus(target.method ?? 'carsi')
    }
    try {
      return await svc.cancelLogin(target, signal)
    } catch (err) {
      rethrowInstitutionError(err)
    }
  }

  if (route === 'institutions/probe') {
    if (method !== 'POST') throw new ResourceError(405, 'METHOD_NOT_ALLOWED', '不支持此操作')
    const data = await readOptionalBody()
    signal.throwIfAborted()
    const target = parseTargetFromBody(data)
    let timeoutSeconds: number | undefined
    if (data.timeoutSeconds !== undefined) {
      if (typeof data.timeoutSeconds !== 'number' || !Number.isFinite(data.timeoutSeconds) || data.timeoutSeconds < 1 || data.timeoutSeconds > 20) {
        throw new ResourceError(400, 'INVALID_ARGS', 'timeoutSeconds 必须在 1 到 20 之间')
      }
      timeoutSeconds = Math.round(data.timeoutSeconds)
    }
    if (typeof svc?.probeChannels !== 'function') {
      return degradedProbe(target.method ?? 'carsi')
    }
    try {
      return await svc.probeChannels(
        {
          ...target,
          ...(timeoutSeconds !== undefined ? { timeoutSeconds } : {}),
        },
        signal,
      )
    } catch (err) {
      rethrowInstitutionError(err)
    }
  }

  if (route === 'institutions/session') {
    if (method !== 'DELETE') throw new ResourceError(405, 'METHOD_NOT_ALLOWED', '不支持此操作')
    const data = await readOptionalBody()
    signal.throwIfAborted()
    const fromQuery = parseTargetFromQuery(query)
    const fromBody = parseTargetFromBody(data)
    const target: InstitutionTargetInput = { ...fromQuery, ...fromBody }
    if (typeof svc?.clearSession !== 'function') {
      return degradedStatus(target.method ?? 'carsi')
    }
    try {
      return await svc.clearSession(target, signal)
    } catch (err) {
      rethrowInstitutionError(err)
    }
  }

  throw new ResourceError(404, 'NOT_FOUND', '未找到机构授权路由')
}

export async function cancelActiveInstitutionLogin(ctx: Context): Promise<void> {
  const svc = ctx.get('werdenScansci' as never) as ScansciServiceLike | undefined
  if (typeof svc?.cancelLogin !== 'function') return
  try {
    await svc.cancelLogin()
  } catch (_alreadyDisposed) {
    // Bridge shutdown proceeds cleanly even when ScanSci was already disposed.
  }
}
