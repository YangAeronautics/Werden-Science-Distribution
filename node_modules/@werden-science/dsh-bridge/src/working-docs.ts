import { isWorkingDocKind, type WorkingDocKind, type WorkingDocOrigin } from '@werden-science/dsh-contracts'
import type { WerdenWorkspaceService } from '@werden-science/dsh-workspace'
import type { WorkingDocStore } from '@werden-science/dsh-workspace'

type Body = Record<string, unknown>

export class WorkingDocsRouteError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message) }
}
const invalid = (message = '过程文档请求参数无效') => new WorkingDocsRouteError(400, 'INVALID_ARGS', message)
const notFound = () => new WorkingDocsRouteError(404, 'DOC_NOT_FOUND', '未找到过程文档')
const unavailable = () => new WorkingDocsRouteError(503, 'WORKING_DOCS_UNAVAILABLE', '过程文档底座未启用')

export const isWorkingDocsRoute = (route: string) => route === 'working-docs' || route.startsWith('working-docs/')

function store(ws: WerdenWorkspaceService): WorkingDocStore {
  if (!ws.workingDocs) throw unavailable()
  return ws.workingDocs
}

function topicParam(ws: WerdenWorkspaceService, value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw invalid('需要 topicId')
  if (!ws.snapshot(value).topics.length) throw new WorkingDocsRouteError(404, 'UNKNOWN_TOPIC', '课题不存在')
  return value
}

function optionalString(value: unknown, label: string, limit = 512): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'string' || value.length > limit) throw invalid(`${label} 需要不超过 ${limit} 字的文本`)
  return value
}

function revision(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) throw invalid('expectedRevision 需要正整数')
  return value
}

function limitParam(value: string | null): number | undefined {
  if (value === null) return undefined
  const n = Number(value)
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(n) || n < 1) throw invalid('limit 需要正整数')
  return n
}

function originOf(data: Body): WorkingDocOrigin {
  const sessionId = optionalString(data.sessionId, 'sessionId', 256) ?? 'bridge'
  const presetId = optionalString(data.presetId, 'presetId', 128) ?? 'bridge'
  const turn = data.turn
  if (turn !== undefined && (typeof turn !== 'number' || !Number.isSafeInteger(turn) || turn < 0)) throw invalid('turn 需要非负整数')
  return { sessionId, presetId, ...(typeof turn === 'number' ? { turn } : {}) }
}

export async function handleWorkingDocs(
  ws: WerdenWorkspaceService,
  route: string,
  method: string,
  q: URLSearchParams,
  readBody: () => Promise<Body>,
  signal: AbortSignal,
): Promise<unknown> {
  signal.throwIfAborted()
  const docs = store(ws)
  if (route === 'working-docs') {
    if (method === 'GET') {
      const topicId = topicParam(ws, q.get('topicId'))
      const kind = q.get('kind')
      if (kind !== null && !isWorkingDocKind(kind)) throw invalid('kind 无效')
      return {
        docs: docs.list({
          topicId,
          ...(kind ? { kind: kind as WorkingDocKind } : {}),
          includeArchived: q.get('includeArchived') === 'true',
          ...(limitParam(q.get('limit')) !== undefined ? { limit: limitParam(q.get('limit'))! } : {}),
        }),
      }
    }
    if (method === 'POST') {
      const data = await readBody()
      signal.throwIfAborted()
      const topicId = topicParam(ws, data.topicId)
      const title = optionalString(data.title, 'title', 160)
      if (!title?.trim()) throw invalid('需要 title')
      if (data.sourcePath !== undefined) {
        return docs.registerFile({
          topicId, title, sourcePath: String(data.sourcePath), origin: originOf(data),
          ...(optionalString(data.filename, 'filename') ? { filename: String(data.filename) } : {}),
          ...(optionalString(data.objectId, 'objectId') ? { linkedObjectId: String(data.objectId) } : {}),
        })
      }
      const kind = data.kind
      if (!isWorkingDocKind(kind)) throw invalid('kind 无效')
      const content = optionalString(data.content, 'content', 2 * 1024 * 1024)
      if (content === undefined) throw invalid('需要 content 或 sourcePath')
      return docs.create({
        topicId, kind, title, text: content, origin: originOf(data),
        ...(optionalString(data.scope, 'scope', 160) ? { scope: String(data.scope) } : {}),
        ...(optionalString(data.filename, 'filename') ? { filename: String(data.filename) } : {}),
        ...(optionalString(data.docId, 'docId') ? { docId: String(data.docId), expectedRevision: revision(data.expectedRevision) } : {}),
        ...(optionalString(data.objectId, 'objectId') ? { linkedObjectId: String(data.objectId) } : {}),
      })
    }
    throw new WorkingDocsRouteError(405, 'METHOD_NOT_ALLOWED', '不支持此操作')
  }

  const match = /^working-docs\/([^/]+)(?:\/(search))?$/.exec(route)
  if (!match) throw notFound()
  const docId = match[1]!
  if (match[2] === 'search') {
    if (method !== 'POST') throw new WorkingDocsRouteError(405, 'METHOD_NOT_ALLOWED', '不支持此操作')
    const data = await readBody()
    signal.throwIfAborted()
    const topicId = topicParam(ws, data.topicId)
    const query = optionalString(data.query, 'query', 512)
    if (!query?.trim()) throw invalid('需要 query')
    const kind = data.kind
    if (kind !== undefined && !isWorkingDocKind(kind)) throw invalid('kind 无效')
    const limit = data.limit
    if (limit !== undefined && (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1)) throw invalid('limit 需要正整数')
    return docs.search({
      topicId, query,
      ...(kind ? { kind: kind as WorkingDocKind } : {}),
      includeArchived: data.includeArchived === true,
      ...(typeof limit === 'number' ? { limit } : {}),
    })
  }
  if (method === 'GET') {
    const topicId = topicParam(ws, q.get('topicId'))
    const offset = limitParam(q.get('offset'))
    const limit = limitParam(q.get('limit'))
    return docs.read(docId, topicId, { ...(offset !== undefined ? { offset } : {}), ...(limit !== undefined ? { limit } : {}) })
  }
  if (method === 'PATCH') {
    const data = await readBody()
    signal.throwIfAborted()
    const topicId = topicParam(ws, data.topicId)
    const expected = revision(data.expectedRevision)
    switch (data.action) {
      case 'link_object': {
        const objectId = optionalString(data.objectId, 'objectId')
        if (!objectId) throw invalid('link_object 需要 objectId')
        return docs.update(docId, topicId, { linkedObjectId: objectId }, expected)
      }
      case 'unlink_object': return docs.update(docId, topicId, { linkedObjectId: null }, expected)
      case 'pin': return docs.update(docId, topicId, { pinned: true }, expected)
      case 'unpin': return docs.update(docId, topicId, { pinned: false }, expected)
      case 'rename': {
        const title = optionalString(data.title, 'title', 160)
        if (!title?.trim()) throw invalid('rename 需要 title')
        return docs.update(docId, topicId, { title }, expected)
      }
      case 'archive': return docs.update(docId, topicId, { state: 'archived' }, expected)
      case 'restore': return docs.update(docId, topicId, { state: 'active' }, expected)
      default: throw invalid('未知管理动作')
    }
  }
  throw new WorkingDocsRouteError(405, 'METHOD_NOT_ALLOWED', '不支持此操作')
}
