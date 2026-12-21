import { readFile } from 'node:fs/promises'
import type { ServerResponse } from 'node:http'
import type { ObjectStore } from '@werden-science/dsh-workspace'
import { ResourceError } from './resources.ts'

interface FigureStudioHandle {
  status(signal?: AbortSignal): Promise<Record<string, unknown>>
  start(options: {
    objectId?: string
    topicId?: string
    nodeId?: string
    openStem?: string
    restart?: boolean
    signal?: AbortSignal
  }): Promise<Record<string, unknown>>
  stop(): Promise<void>
  catalog(query?: string, category?: string): Record<string, unknown>
  resolvePreviewImage?(templateId: string): string | null
  resolveFigureObjectAsset?(
    objectId: string,
    filename: string,
  ): Promise<{ readonly filePath: string; readonly contentType: string } | null>
  inspectFigureObject?(objectId: string): Promise<Record<string, unknown>>
  freezeFigureObject?(
    objectId: string,
    options?: { note?: string; topicId: string; expectedDraftRevision: number; signal: AbortSignal },
  ): Promise<Record<string, unknown>>
  rollbackFigureObject?(objectId: string, version: number, options: { topicId: string; expectedDraftRevision: number; signal: AbortSignal }): Promise<Record<string, unknown>>
  scaffoldTemplate(options: {
    templateId: string
    filename: string
    expectedDraftRevision?: number
    journal?: string
    palette?: string
    objectId?: string
    topicId?: string
    nodeId?: string
    sourceObjectId?: string
    inspirationMaterialId?: string
    widthMm?: number
    heightMm?: number
    signal?: AbortSignal
  }): Promise<Record<string, unknown>>
}

const OBJECT_PREVIEW_RE = /^object\/([^/]+)\/preview\/(.+)$/
const OBJECT_ROOT_RE = /^object\/([^/]+)$/
const OBJECT_ACTION_RE = /^object\/([^/]+)\/(freeze|scaffold|rollback)$/

function writeJsonError(res: ServerResponse, status: number, code: string, message: string): void {
  res
    .writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    })
    .end(JSON.stringify({ code, message }))
}

export async function tryServeFigureStudioPreview(
  service: unknown,
  subroute: string,
  method: string,
  res: ServerResponse,
  scoped?: { store: ObjectStore; query: URLSearchParams; signal: AbortSignal },
): Promise<boolean> {
  if (method !== 'GET') return false
  const studio = service as FigureStudioHandle | undefined

  if (subroute.startsWith('preview/')) {
    const rawId = decodeURIComponent(subroute.slice('preview/'.length))
    const filePath = studio?.resolvePreviewImage?.(rawId) ?? null
    if (!filePath) {
      writeJsonError(res, 404, 'PREVIEW_NOT_FOUND', `未找到模板预览图：${rawId}`)
      return true
    }
    const bytes = await readFile(filePath)
    res
      .writeHead(200, {
        'Content-Type': 'image/png',
        'Cache-Control': 'private, max-age=3600',
        'X-Content-Type-Options': 'nosniff',
      })
      .end(bytes)
    return true
  }

  const objectPreview = OBJECT_PREVIEW_RE.exec(subroute)
  if (!objectPreview) return false

  const objectId = decodeURIComponent(objectPreview[1] ?? '')
  const filename = decodeURIComponent(objectPreview[2] ?? '')
  if (!studio?.resolveFigureObjectAsset) {
    writeJsonError(res, 503, 'FIGURE_STUDIO_DISABLED', DISABLED_STATUS.reason)
    return true
  }
  let bytes: Buffer, contentType: string
  if (scoped && (scoped.query.has('topicId') || scoped.query.has('rev'))) {
    const { store, query, signal } = scoped
    const raw = query.get('rev') ?? '', topicId = query.get('topicId')
    if (!topicId?.trim() || !/^(0|[1-9]\d*)$/.test(raw) || !Number.isSafeInteger(Number(raw)) ||
        query.getAll('topicId').length !== 1 || query.getAll('rev').length !== 1 ||
        [...query.keys()].some(key => key !== 'rev' && key !== 'topicId')) {
      throw new ResourceError(400, 'INVALID_ARGS', '图表预览需要课题及当前修订号')
    }
    try {
      bytes = await store.readFigurePreview(objectId, filename, Number(raw), { topicId, signal })
    } catch (cause) {
      const code = (cause as NodeJS.ErrnoException).code
      if (signal.aborted || code === 'VERSION_CONFLICT' || code === 'OBJECT_READ_ONLY') throw cause
      if (code === 'PREVIEW_LIMIT') throw new ResourceError(413, code, '成图文件超过预览上限')
      throw new ResourceError(404, 'FIGURE_ASSET_NOT_FOUND', '图表或成图文件不可用')
    }
    contentType = /\.png$/i.test(filename) ? 'image/png' : /\.svg$/i.test(filename) ? 'image/svg+xml; charset=utf-8' : 'application/pdf'
  } else {
    const asset = await studio.resolveFigureObjectAsset(objectId, filename)
    if (!asset) {
      writeJsonError(res, 404, 'FIGURE_ASSET_NOT_FOUND', `未找到图表对象 ${objectId} 的成图文件：${filename}`)
      return true
    }
    bytes = await readFile(asset.filePath)
    contentType = asset.contentType
  }
  const headers: Record<string, string> = {
    'Content-Type': contentType,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  }
  if (contentType.startsWith('image/svg+xml')) {
    headers['Content-Security-Policy'] = 'sandbox'
  }
  res.writeHead(200, headers).end(bytes)
  return true
}

const DISABLED_STATUS = {
  available: false,
  state: 'degraded',
  installed: false,
  version: null,
  command: null,
  desktopApp: null,
  port: null,
  proxyPort: null,
  figuresDir: null,
  openStem: null,
  embedUrl: null,
  directUrl: null,
  pid: null,
  sessionEstablished: false,
  degraded: true,
  reason: '科研绘图排版子插件（werden-figure-studio）未启用，请在插件管理器开启后重试。',
  installHints: [
    'uv tool install --python 3.12 "tavotto[worker]"',
    'pipx install "tavotto[worker]"',
  ],
}

function readOptionalString(data: Record<string, unknown>, key: string): string | undefined {
  const value = data[key]
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

export async function handleFigureStudioRoute(
  service: unknown,
  subroute: string,
  method: string,
  query: URLSearchParams,
  readBody: () => Promise<Record<string, unknown>>,
  signal: AbortSignal,
): Promise<unknown> {
  const studio = service as FigureStudioHandle | undefined
  if (!studio) {
    if (method === 'GET' && subroute === 'status') return DISABLED_STATUS
    if (method === 'GET' && subroute === 'catalog') {
      return {
        available: false,
        degraded: true,
        reason: DISABLED_STATUS.reason,
        counts: {
          rhetoricalRoles: 0,
          templates: 0,
          palettes: 0,
          journalLayouts: 0,
          journals: 0,
          repos: 0,
        },
        rhetoricalRoles: [],
        journals: [],
        journalLayouts: [],
        templates: [],
        palettes: [],
        ecosystem: [],
      }
    }
    return DISABLED_STATUS
  }

  if (method === 'GET' && subroute === 'status') {
    const snap = await studio.status(signal)
    return { available: true, ...snap }
  }

  if (method === 'POST' && subroute === 'start') {
    const data = await readBody()
    signal.throwIfAborted()
    const objectId = readOptionalString(data, 'objectId')
    const topicId = readOptionalString(data, 'topicId')
    const nodeId = readOptionalString(data, 'nodeId')
    const openStem = readOptionalString(data, 'openStem')
    const restart = data.restart === true
    const snap = await studio.start({
      ...(objectId ? { objectId } : {}),
      ...(topicId ? { topicId } : {}),
      ...(nodeId ? { nodeId } : {}),
      ...(openStem ? { openStem } : {}),
      ...(restart ? { restart: true } : {}),
      signal,
    })
    return { available: true, ...snap }
  }

  if (method === 'POST' && subroute === 'stop') {
    await studio.stop()
    const snap = await studio.status(signal)
    return { available: true, ...snap }
  }

  if (method === 'GET' && subroute === 'catalog') {
    const q = query.get('q') ?? ''
    const category = query.get('category') ?? undefined
    return { available: true, degraded: false, reason: '', ...studio.catalog(q, category) }
  }

  if (method === 'POST' && subroute === 'scaffold') {
    const data = await readBody()
    signal.throwIfAborted()
    return handleScaffoldPayload(studio, data, undefined, signal)
  }

  const objectRoot = OBJECT_ROOT_RE.exec(subroute)
  if (method === 'GET' && objectRoot) {
    signal.throwIfAborted()
    const objectId = decodeURIComponent(objectRoot[1] ?? '')
    if (!studio.inspectFigureObject) {
      throw Object.assign(new Error('当前版本绘图服务不支持对象详情查询'), { code: 'NOT_IMPLEMENTED', status: 501 })
    }
    const inspected = await studio.inspectFigureObject(objectId)
    return { available: true, degraded: false, reason: '', ...inspected }
  }

  const objectAction = OBJECT_ACTION_RE.exec(subroute)
  if (method === 'POST' && objectAction) {
    const objectId = decodeURIComponent(objectAction[1] ?? '')
    const action = objectAction[2]
    const data = await readBody()
    signal.throwIfAborted()

    if (action === 'scaffold') {
      return handleScaffoldPayload(studio, data, objectId, signal)
    }

    const { topicId, expectedRevision } = data
    const fields = action === 'freeze' ? ['topicId', 'expectedRevision', 'note'] : ['topicId', 'expectedRevision', 'version']
    if (typeof topicId !== 'string' || !topicId.trim() || typeof expectedRevision !== 'number' ||
        !Number.isSafeInteger(expectedRevision) || expectedRevision < 0 || Object.keys(data).some(key => !fields.includes(key))) {
      throw new ResourceError(400, 'INVALID_ARGS', '图表版本操作需要课题和当前草稿修订号')
    }
    const scope = { topicId, expectedDraftRevision: expectedRevision, signal }
    if (action === 'freeze') {
      if (!studio.freezeFigureObject) {
        throw Object.assign(new Error('当前版本绘图服务不支持版本冻结'), { code: 'NOT_IMPLEMENTED', status: 501 })
      }
      const note = readOptionalString(data, 'note')
      const frozen = await studio.freezeFigureObject(objectId, {
        ...scope, ...(note ? { note } : {}),
      })
      return { available: true, ...frozen }
    }

    if (action === 'rollback') {
      if (!studio.rollbackFigureObject) {
        throw Object.assign(new Error('当前版本绘图服务不支持版本回滚'), { code: 'NOT_IMPLEMENTED', status: 501 })
      }
      const version = data.version
      if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1) {
        throw Object.assign(new Error('需要提供有效的正整数版本号 version'), { code: 'INVALID_ARGS', status: 400 })
      }
      const inspected = await studio.rollbackFigureObject(objectId, version, scope)
      return { available: true, degraded: false, reason: '', ...inspected }
    }
  }

  throw Object.assign(new Error(`未知绘图工作室路由：${subroute}`), { code: 'NOT_FOUND', status: 404 })
}

async function handleScaffoldPayload(
  studio: FigureStudioHandle,
  data: Record<string, unknown>,
  pathObjectId: string | undefined,
  signal: AbortSignal,
): Promise<Record<string, unknown>> {
  const templateId = readOptionalString(data, 'templateId') ?? ''
  const filename = readOptionalString(data, 'filename') ?? ''
  if (!templateId || !filename) {
    throw Object.assign(new Error('需要提供 templateId 和 filename'), { code: 'INVALID_ARGS', status: 400 })
  }
  const journal = readOptionalString(data, 'journal')
  const palette = readOptionalString(data, 'palette')
  const objectId = pathObjectId ?? readOptionalString(data, 'objectId')
  const topicId = readOptionalString(data, 'topicId')
  let expectedDraftRevision: number | undefined
  if (objectId) {
    const revision = data.expectedRevision
    if (!topicId || typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0 ||
        (data.objectId !== undefined && data.objectId !== objectId)) {
      throw new ResourceError(400, 'INVALID_ARGS', '套用模板需要当前图表、课题和草稿修订号')
    }
    expectedDraftRevision = revision
  }
  const nodeId = readOptionalString(data, 'nodeId')
  const sourceObjectId = readOptionalString(data, 'sourceObjectId')
  const inspirationMaterialId = readOptionalString(data, 'inspirationMaterialId')
  const widthMm = typeof data.widthMm === 'number' ? data.widthMm : undefined
  const heightMm = typeof data.heightMm === 'number' ? data.heightMm : undefined
  const result = await studio.scaffoldTemplate({
    templateId,
    filename,
    ...(expectedDraftRevision === undefined ? {} : { expectedDraftRevision }),
    ...(journal ? { journal } : {}),
    ...(palette ? { palette } : {}),
    ...(objectId ? { objectId } : {}),
    ...(topicId ? { topicId } : {}),
    ...(nodeId ? { nodeId } : {}),
    ...(sourceObjectId ? { sourceObjectId } : {}),
    ...(inspirationMaterialId ? { inspirationMaterialId } : {}),
    ...(widthMm !== undefined ? { widthMm } : {}),
    ...(heightMm !== undefined ? { heightMm } : {}),
    signal,
  })
  return { available: true, ...result }
}
