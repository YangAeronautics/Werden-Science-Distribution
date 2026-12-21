import { isAbsolute } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { normalizeBearerToken, type IngestControlAction, type IngestJob, type IngestStatus } from '@werden-science/dsh-contracts'
import { mineruFailure, mineruPresence, mineruReceipt, mineruSource } from './mineru-settings.ts'
import type { WerdenWorkspaceService } from '@werden-science/dsh-workspace'
import { knowledgePreferenceKeys, validateKnowledgeModel } from './knowledge.ts'
import type { HostModelCatalog } from './models.ts'
import { invalidateRetrieval, rememberRetrieval, snapshotRetrieverStatus } from './retrieval-snapshot.ts'

type Body = Record<string, unknown>
type Operation = { degraded: boolean; reason: string | null }
type PackageInfo = { id: 'text' | 'media'; state: 'missing' | 'partial' | 'downloading' | 'verifying' | 'ready' | 'failed'; bytes: number; total: number }
function publicPackages(packages?: PackageInfo[]) {
  if (!Array.isArray(packages)) return {}
  return { packages: packages.filter(p => (p.id === 'text' || p.id === 'media') && ['missing','partial','downloading','verifying','ready','failed'].includes(p.state) && Number.isSafeInteger(p.bytes) && p.bytes >= 0 && Number.isSafeInteger(p.total) && p.total >= 0).map(({id, state, bytes, total}) => ({id, state, bytes: Math.min(bytes, total), total})) }
}
type Retriever = {
  importLocalModels?: NonNullable<Context['werdenRetriever']>['importLocalModels']
  status(signal: AbortSignal): Promise<Operation & { tier: 'R0' | 'R1' | 'R2'; mode: 'keyword' | 'semantic' | 'image'; executable?: string; packages?: PackageInfo[] } & Partial<IndexCounts>>
  probeExecutable?(command: string, signal: AbortSignal): Promise<Operation & { tier: 'R0' | 'R1' | 'R2'; mode: 'keyword' | 'semantic' | 'image'; executable?: string; embeddingDimensions?: number }>
  download(options: { source: 'official' | 'mirror'; package?: 'text' | 'media' }, signal: AbortSignal): Promise<Operation>
  speed(signal: AbortSignal): Promise<Operation & { seconds?: Record<string, number> | null }>
  pause?(signal: AbortSignal): Promise<Operation>
  verify?(signal: AbortSignal): Promise<{ verified: boolean }>
  indexObject?(objectId: string, signal?: AbortSignal): Promise<Operation>
}
const verbs = {
  'settings/mineru/test': 'POST',
  'ingest/status': 'GET', 'ingest/control': 'POST', 'models/digup/status': 'GET',
  'models/digup/download': 'POST', 'models/digup/import-local': 'POST', 'models/digup/speed': 'POST',
  'models/digup/pause': 'POST', 'models/digup/verify': 'POST', 'models/digup/reindex': 'POST', 'models/digup/probe': 'POST',
} as const
export const isIngestAndEnginesRoute = (route: string) => route === 'settings/engines' || Object.hasOwn(verbs, route)
export class EngineRouteError extends HarnessError {
  constructor(readonly status: number, code: string, message: string, cause?: unknown) {
    super(message, code, { cause })
  }
}
function invalid(): never { throw new EngineRouteError(400, 'INVALID_ARGS', '无效的引擎操作参数') }
function keys(data: Body, allowed: string[]) { if (Object.keys(data).some(k => !allowed.includes(k))) invalid() }
const keyRefs = {
  mineruApiKey: credentialRef('MINERU_API_KEY'),
  visionApiKey: credentialRef('VISION_API_KEY'),
  imageGenApiKey: credentialRef('IMAGE_GEN_API_KEY'),
}
const activeDigupProbes = new WeakSet<WerdenWorkspaceService>()
const noDigup = { tier: 'R0', mode: 'keyword', degraded: true, reason: 'DigUp 不可用，使用关键词检索' } as const
const prefsKeys = ['mineruChannel', 'autoIngest', 'allowCloudUpload', 'digupDownloadSource', 'defaultModel', 'visionModel',
  'visionEndpoint', 'imageGenModel', 'imageGenEndpoint', 'figureVectorizeModel', 'figureVectorizeEffort',
  'localMineruCommand', 'pythonCommand', 'scholarMailto', 'maxSearchResults',
  'leanCommand', 'lakeProjectDir', 'tavottoCommand', 'claudeExecutable', 'codexExecutable', 'digupCommand']
const prefValues: Record<string, readonly unknown[]> = {
  mineruChannel: ['auto', 'local', 'cloud', 'text-only'], digupDownloadSource: ['huggingface', 'hf-mirror', 'local'],
  figureVectorizeEffort: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
  autoIngest: [true, false], allowCloudUpload: [true, false],
  domainKnowledgeAutoExtract: [true, false], domainKnowledgeDefaultInChat: [true, false],
}
const prefRanges: Record<string, { readonly min: number; readonly max: number }> = {
  maxSearchResults: { min: 1, max: 100 },
}
type IndexCounts = { indexedFigures: number; indexedTexts: number }
const emptyIndex: IndexCounts = { indexedFigures: 0, indexedTexts: 0 }
function indexCounts(status?: Partial<IndexCounts>): IndexCounts {
  const count = (n?: number) => n !== undefined && Number.isSafeInteger(n) && n >= 0 ? n : 0
  return { indexedFigures: count(status?.indexedFigures), indexedTexts: count(status?.indexedTexts) }
}
const modelKeys = new Set<string>(['knowledgeWeakModel', 'knowledgeStrongModel'])
type Catalog = (() => Promise<HostModelCatalog>) | undefined

async function writeMineru(credentials: Context['credentials'], secret: string | null, signal: AbortSignal) {
  const ref = keyRefs.mineruApiKey
  const token = secret === null ? null : normalizeBearerToken(secret)
  if (secret !== null && !token) {
    const { reason, detail } = mineruFailure('MINERU_CREDENTIAL_INVALID')
    throw new EngineRouteError(400, reason, detail)
  }
  try {
    const current = await credentials.describe(ref)
    signal.throwIfAborted()
    if (current.writable === false) throw new EngineRouteError(503, 'CREDENTIAL_WRITE_FAILED', '宿主凭据只读，无法修改')
    if (token) await credentials.set(ref, token)
    else await credentials.unset(ref)
  } catch (cause) {
    signal.throwIfAborted()
    if (cause instanceof EngineRouteError) throw cause
    throw new EngineRouteError(503, 'CREDENTIAL_WRITE_FAILED', '宿主未能保存凭据', cause)
  }
  signal.throwIfAborted()
  // H37: unset removes the stored layer only. A known ambient source may now
  // supply an effective value, so configured=true alone proves neither outcome.
  const unconfirmed = '无法确认 MinerU 密钥变更是否生效，请刷新并核对 DSH 凭据来源。'
  try {
    const [effective, info] = await Promise.all([credentials.resolve(ref), credentials.describe(ref)])
    signal.throwIfAborted()
    const source = mineruSource(info.source)
    const resolvedSource = mineruSource(effective?.source)
    const confirmed = token
      ? info.configured === true && effective?.value === token
        && (!source || source === 'file') && (!resolvedSource || resolvedSource === 'file')
      : info.configured === false ? !effective
        : info.configured === true && source && source !== 'file' && resolvedSource === source
    if (confirmed) return mineruPresence(info)
  } catch (cause) {
    signal.throwIfAborted()
    throw new EngineRouteError(409, 'CREDENTIAL_WRITE_UNCONFIRMED', unconfirmed, cause)
  }
  throw new EngineRouteError(409, 'CREDENTIAL_WRITE_UNCONFIRMED', unconfirmed)
}

async function engineSettings(ctx: Context, ws: WerdenWorkspaceService, data: Body | undefined, signal: AbortSignal, catalog: Catalog) {
  const credentials = ctx.get('credentials')
  let writtenMineru: ReturnType<typeof mineruPresence> | undefined
  if (!ws.preferences) throw new EngineRouteError(503, 'PREFERENCES_UNAVAILABLE', '偏好存储不可用')
  if (data) {
    keys(data, [...prefsKeys, ...knowledgePreferenceKeys, ...Object.keys(keyRefs)])
    if (!Object.keys(data).length) invalid()
    const key = (Object.keys(keyRefs) as (keyof typeof keyRefs)[]).find(k => Object.hasOwn(data, k))
    if (key) {
      const secret = data[key]
      if (Object.keys(data).length !== 1 || (secret !== null && (typeof secret !== 'string' || !secret.trim() || secret.length > 8192))) invalid()
      if (!credentials) throw new EngineRouteError(503, 'CREDENTIALS_UNAVAILABLE', '宿主凭据服务不可用')
      if (key === 'mineruApiKey') writtenMineru = await writeMineru(credentials, secret, signal)
      else {
        try {
          if (secret === null) await credentials.unset(keyRefs[key])
          else await credentials.set(keyRefs[key], secret)
        } catch (cause) { throw new EngineRouteError(503, 'CREDENTIAL_WRITE_FAILED', '宿主未能保存凭据', cause) }
      }
    } else {
      const patch: Body = {}
      for (const [k, v] of Object.entries(data)) {
        if (modelKeys.has(k)) { patch[k] = await validateKnowledgeModel(v, catalog); continue }
        const values = prefValues[k]
        if (values) {
          if (!values.includes(v)) invalid()
          patch[k] = v
          continue
        }
        const range = prefRanges[k]
        if (range) {
          if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < range.min || v > range.max) invalid()
          patch[k] = v
          continue
        }
        if (typeof v !== 'string' || v.length > 512) invalid()
        patch[k] = v
      }
      signal.throwIfAborted()
      ws.preferences.putPreferences(patch)
    }
  }
  signal.throwIfAborted()
  let degraded = !credentials
  async function presence(key: keyof typeof keyRefs) {
    try {
      const info = await credentials?.describe(keyRefs[key])
      if (typeof info?.configured !== 'boolean') { degraded = true; return { configured: false } }
      if (key === 'mineruApiKey') return mineruPresence(info)
      return info.configured ? { configured: true, maskedHint: '••••••••' } : { configured: false }
    } catch { degraded = true; return { configured: false } }
  }
  const [mineruApiKey, visionApiKey, imageGenApiKey] = await Promise.all([
    writtenMineru ?? presence('mineruApiKey'),
    presence('visionApiKey'),
    presence('imageGenApiKey'),
  ])
  signal.throwIfAborted()
  const p = ws.preferences.getPreferences()
  const digup = modelStatus(ctx, ws)
  return { mineruApiKey, visionApiKey, imageGenApiKey, autoIngest: p.autoIngest ?? true, allowCloudUpload: p.allowCloudUpload ?? false,
    digupDownloadSource: p.digupDownloadSource ?? 'hf-mirror', mineruChannel: p.mineruChannel ?? 'auto',
    defaultModel: p.defaultModel ?? '', visionModel: p.visionModel ?? '', visionEndpoint: p.visionEndpoint ?? '',
    imageGenModel: p.imageGenModel ?? '', imageGenEndpoint: p.imageGenEndpoint ?? '',
    figureVectorizeModel: p.figureVectorizeModel ?? '', figureVectorizeEffort: p.figureVectorizeEffort ?? 'high',
    localMineruCommand: p.localMineruCommand ?? '', pythonCommand: p.pythonCommand ?? '',
    scholarMailto: p.scholarMailto ?? '', maxSearchResults: p.maxSearchResults ?? 20,
    leanCommand: p.leanCommand ?? '', lakeProjectDir: p.lakeProjectDir ?? '', tavottoCommand: p.tavottoCommand ?? '',
    claudeExecutable: p.claudeExecutable ?? '', codexExecutable: p.codexExecutable ?? '',
    digupCommand: p.digupCommand ?? '',
    domainKnowledgeAutoExtract: p.domainKnowledgeAutoExtract !== false, domainKnowledgeDefaultInChat: p.domainKnowledgeDefaultInChat !== false,
    knowledgeWeakModel: p.knowledgeWeakModel ?? null, knowledgeStrongModel: p.knowledgeStrongModel ?? null,
    ...indexCounts(digup), degraded, reason: degraded ? '无法确认宿主凭据状态' : null }
}

async function probeModelStatus(ctx: Context, ws: WerdenWorkspaceService, retriever: Retriever | undefined, signal: AbortSignal) {
  if (!retriever) return { ...noDigup, ...emptyIndex }
  try {
    const initialCommand = ws.preferences?.getPreferences().digupCommand
    const status = await retriever.status(signal)
    signal.throwIfAborted()
    // A probe of the previous executable can complete after a successful path change.
    if (initialCommand !== ws.preferences?.getPreferences().digupCommand) {
      return { ...noDigup, ...emptyIndex, reason: 'DigUp 路径已变更，请重新读取运行状态' }
    }
    const { tier, mode, degraded, packages, executable } = status
    rememberRetrieval(ctx, { tier, mode, degraded: degraded === true, reason: degraded === true ? noDigup.reason : null, ...(packages ? { packages } : {}), ...indexCounts(status) }, ws)
    return { tier, mode, degraded, ...indexCounts(status), ...publicPackages(packages), ...(typeof executable === 'string' && executable ? { executable } : {}), reason: degraded ? noDigup.reason : null }
  } catch (error) { signal.throwIfAborted(); void error; return { ...noDigup, ...emptyIndex } }
}

/**
 * Reads the shared background retrieval cache instead of probing. Awaiting `retriever.status()`
 * here blocked the library banner for the whole cold DigUp model load (tens of seconds), which the
 * client reported as "队列状态不可用". Unknown simply means "not probed yet".
 */
function modelStatus(ctx: Pick<Context, 'get'>, ws: WerdenWorkspaceService) {
  const { detail } = snapshotRetrieverStatus(ctx, ws)
  if (!detail) return { ...noDigup, ...emptyIndex, degraded: false, reason: '检索层级尚未探明，正在后台探测' }
  return {
    tier: detail.tier ?? 'R0',
    mode: detail.mode,
    degraded: detail.degraded,
    ...indexCounts(detail),
    ...publicPackages(detail.packages as PackageInfo[] | undefined),
    reason: detail.degraded ? noDigup.reason : null,
  }
}

/**
 * The store's `done` only counts `stage === 'ready'`, so an embedding-degraded job can be
 * finished and still show 0/N forever. Count settled jobs (ready or degraded) and expose
 * the stages separately, so the UI can say "解析 2/2 · 向量 0/2" without changing meaning.
 * Terminal `failed` jobs stay out of `done`; they are visible through their own rows.
 */
export function summarizeIngest(jobs: readonly Pick<IngestJob, 'stage' | 'parseDone' | 'embedDone'>[]) {
  return {
    done: jobs.filter(job => job.stage === 'ready' || job.stage === 'degraded').length,
    degradedJobs: jobs.filter(job => job.stage === 'degraded').length,
    parseCompleted: jobs.filter(job => job.parseDone === true).length,
    embedCompleted: jobs.filter(job => job.embedDone === true).length,
  }
}

function publicStatus(status: IngestStatus) {
  const { paused, running, total, jobs, lastError } = status
  return { paused, running, total, ...summarizeIngest(jobs), lastError: lastError ? '入库任务发生错误' : null,
    jobs: jobs.map(({ jobId, sourceId, title, sourceKind, stage, parseDone, deriveDone, embedDone, condenseDone, condenseStatus, condenseReason, extractor, parseReason, forceReparse, reparseRequestedAt, priority, attempts, errorCode, updatedAt }) =>
      ({ jobId, sourceId, title, sourceKind, stage, parseDone, deriveDone, embedDone, condenseDone, condenseStatus, condenseReason, extractor, parseReason: parseReason ?? null, forceReparse: forceReparse === true, reparseRequestedAt: reparseRequestedAt ?? null, priority, attempts, errorCode, updatedAt })) }
}
const controls: readonly IngestControlAction[] = ['scan', 'pause', 'resume', 'retry-failed', 'retry-one', 'prioritize', 'requeue-condensing']
function parseControl(data: Body) {
  keys(data, ['action', 'sourceId'])
  const action = controls.find(v => v === data.action)
  if (!action) invalid()
  const single = action === 'retry-one' || action === 'prioritize'
  const id = data.sourceId
  // Knowledge backfill takes an optional source: one paper, or every unsettled paper.
  const validId = typeof id === 'string' && !!id.trim() && id.length <= 512
  if (single ? !validId : action === 'requeue-condensing' ? id !== undefined && !validId : id !== undefined) invalid()
  return { action, sourceId: typeof id === 'string' ? id : undefined }
}

export async function handleIngestAndEngines(ctx: Context, ws: WerdenWorkspaceService, route: string, method: string, readBody: () => Promise<Body>, signal: AbortSignal, catalog?: Catalog) {
  if (route === 'settings/engines' ? method !== 'GET' && method !== 'PUT' : method !== verbs[route as keyof typeof verbs]) {
    throw new EngineRouteError(405, 'METHOD_NOT_ALLOWED', '不支持此操作')
  }
  const data = method === 'GET' ? undefined : await readBody()
  signal.throwIfAborted()
  if (route === 'settings/engines') return engineSettings(ctx, ws, data, signal, catalog)
  const retriever = ctx.get('werdenRetriever' as never) as Retriever | undefined
  if (route === 'settings/mineru/test') {
    keys(data!, [])
    const literature = ctx.get('werdenLiterature' as never) as { testMineru?(signal: AbortSignal): Promise<unknown> } | undefined
    if (!literature?.testMineru) throw new EngineRouteError(503, 'MINERU_UNAVAILABLE', '文献解析组件未启用')
    try {
      const receipt = mineruReceipt(await literature.testMineru(signal))
      signal.throwIfAborted()
      if (receipt) return receipt
    } catch (cause) {
      signal.throwIfAborted()
      throw new EngineRouteError(503, 'MINERU_TEST_FAILED', '无法完成 MinerU 云端解析验证', cause)
    }
    throw new EngineRouteError(503, 'MINERU_TEST_FAILED', '无法完成 MinerU 云端解析验证')
  }
  if (route === 'models/digup/status') return await probeModelStatus(ctx, ws, retriever, signal)
  if (route === 'models/digup/import-local') {
    keys(data!, ['directory'])
    const path = data!.directory
    if (typeof path !== 'string' || path.length > 1024 || /[\x00-\x1f]/.test(path)) invalid()
    const directory = path.trim()
    if (!isAbsolute(directory) || /^[\\/]{2}/.test(directory) || (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(directory))) invalid()
    if (!retriever?.importLocalModels) throw new EngineRouteError(503, 'DIGUP_IMPORT_UNAVAILABLE', '本机检索组件不支持导入权重')
    try {
      const result = await retriever.importLocalModels(directory, signal)
      signal.throwIfAborted()
      const packages = result?.packages
      const confirmed = result?.verified === true && result.degraded === false && result.reason === null
        && Array.isArray(packages) && packages.length === 2 && ['text', 'media'].every(id => packages.some(row =>
          row?.id === id && row.state === 'ready' && Number.isSafeInteger(row.total) && row.total > 0 && row.bytes === row.total))
      if (!confirmed) {
        const reason = result?.reason
        const known = ['DIGUP_LOCAL_INVALID', 'DIGUP_LOCAL_MISSING', 'DIGUP_LOCAL_INTEGRITY', 'DIGUP_LOCAL_BUSY']
        return { verified: false, degraded: true, reason: typeof reason === 'string' && known.includes(reason) ? reason : 'DIGUP_LOCAL_FAILED' }
      }
      invalidateRetrieval(ctx, ws)
      return { verified: true, degraded: false, reason: null, ...publicPackages([...packages]) }
    } catch (cause) {
      signal.throwIfAborted()
      if (cause instanceof Error && cause.name === 'AbortError') throw cause
      throw new EngineRouteError(503, 'DIGUP_LOCAL_FAILED', '本地权重导入失败，请检查文件及模型目录权限', cause)
    }
  }
  if (route.startsWith('models/')) {
    const download = route === 'models/digup/download'
    const probe = route === 'models/digup/probe'
    keys(data!, download ? ['source', 'package'] : probe ? ['command'] : [])
    const pack = data!.package
    if (pack !== undefined && pack !== 'text' && pack !== 'media') invalid()
    if (probe) {
      const command = typeof data!.command === 'string' ? data!.command.trim() : ''
      if (!command || command.length > 1024) invalid()
      if (!retriever?.probeExecutable) throw new EngineRouteError(503, 'DIGUP_PROBE_UNAVAILABLE', '当前 DigUp 引擎不支持可执行文件连通性验证')
      if (!ws.preferences) throw new EngineRouteError(503, 'PREFERENCES_UNAVAILABLE', '偏好存储不可用')
      if (activeDigupProbes.has(ws)) throw new EngineRouteError(409, 'DIGUP_PROBE_BUSY', '已有 DigUp 路径验证在进行')
      activeDigupProbes.add(ws)
      try {
        const result = await retriever.probeExecutable(command, signal)
        signal.throwIfAborted()
        const { tier, mode, executable, embeddingDimensions } = result
        if (result.degraded !== false || result.reason !== null || (tier !== 'R1' && tier !== 'R2') || executable !== command ||
          embeddingDimensions !== 768) {
          const reason = result.reason === 'DIGUP_EXECUTABLE_NOT_FOUND'
            ? '未找到 DigUp 可执行文件，请检查路径或安装 CLI'
            : result.reason === 'DIGUP_WEIGHTS_MISSING'
              ? 'DigUp 模型权重未就绪，请先下载或校验权重'
              : 'DigUp 未返回有效的嵌入向量，请检查可执行文件与模型权重'
          return { verified: false, degraded: true, reason, tier }
        }
        ws.preferences.putPreferences({ digupCommand: command })
        invalidateRetrieval(ctx, ws)
        return { verified: true, degraded: false, reason: null, tier, mode, command, executable, embeddingDimensions }
      } catch (cause) {
        signal.throwIfAborted()
        throw new EngineRouteError(503, 'DIGUP_PROBE_FAILED', '无法验证并保存 DigUp 路径', cause)
      } finally {
        activeDigupProbes.delete(ws)
      }
    }
    const source = data!.source
    if (download && source !== 'official' && source !== 'mirror') invalid()
    if (!retriever) throw new EngineRouteError(503, 'DIGUP_UNAVAILABLE', noDigup.reason)
    try {
      if (route === 'models/digup/reindex') {
        const supervisor = ctx.get('werdenIngest')
        if (!supervisor) throw new EngineRouteError(503, 'INGEST_UNAVAILABLE', '重建索引需要入库服务')
        const queued = supervisor.reindex()
        if (retriever.indexObject) {
          for (const item of ws.topicObjectSnapshot().objects) {
            if (item.state === 'active') void retriever.indexObject(item.objectId).catch(() => undefined)
          }
        }
        return { queued, degraded: false, reason: null }
      }
      if (route === 'models/digup/verify') {
        const verified = (await retriever.verify?.(signal))?.verified === true
        return { verified, degraded: !verified, reason: verified ? null : '当前引擎未能独立校验权重摘要' }
      }
      let result: Operation
      if (route === 'models/digup/pause') {
        if (!retriever.pause) throw new EngineRouteError(503, 'DIGUP_PAUSE_UNAVAILABLE', '当前引擎无法暂停下载')
        result = await retriever.pause(signal)
      } else if (source === 'official' || source === 'mirror') {
        result = await retriever.download({ source, ...(pack ? { package: pack } : {}) }, signal)
      } else {
        const speed = await retriever.speed(signal)
        const { text, picture } = speed.seconds ?? {}
        if (!speed.degraded && typeof text === 'number' && text > 0 && Number.isFinite(text) && typeof picture === 'number' && picture > 0 && Number.isFinite(picture)) {
          return { seconds: { text, picture }, degraded: false, reason: null }
        }
        result = { degraded: true, reason: 'DigUp 测速失败；请先验证 worker 与模型权重' }
      }
      if (download && result.degraded && result.reason === '模型源重定向不在 HTTPS 白名单内') {
        return { degraded: true, reason: '模型源跳转到未获准的下载地址，已停止。可在「本地工具与运行时」导入可信的本地权重。' }
      }
      return { degraded: result.degraded, reason: result.degraded ? result.reason === '下载已暂停' ? '下载已暂停' : 'DigUp 操作未完成；请检查模型权重、下载源或运行时' : null }
    } catch (cause) {
      signal.throwIfAborted()
      if (cause instanceof EngineRouteError) throw cause
      throw new EngineRouteError(503, 'DIGUP_OPERATION_FAILED', 'DigUp 操作失败', cause)
    }
  }
  const supervisor = ctx.get('werdenIngest')
  const control = data && parseControl(data)
  if (!supervisor && control) throw new EngineRouteError(503, 'INGEST_UNAVAILABLE', '入库服务未启用')
  let status: IngestStatus | undefined
  try {
    status = control ? await supervisor!.control(control.action, control.sourceId, signal) : supervisor?.getStatus()
  } catch (cause) { signal.throwIfAborted(); throw new EngineRouteError(503, 'INGEST_OPERATION_FAILED', '入库服务未能完成操作', cause) }
  const digup = modelStatus(ctx, ws)
  const reason = !status ? '入库服务未启用' : digup.degraded ? digup.reason : null
  return { ...publicStatus(status ?? { paused: false, running: false, total: 0, done: 0, jobs: [], lastError: null }),
    mineruChannel: ws.preferences?.getPreferences().mineruChannel ?? 'auto', digup, degraded: !!reason, reason }
}
