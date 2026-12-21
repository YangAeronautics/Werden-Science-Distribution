import { HarnessError } from '@deepseek-ai/dsh-error'
import type { WerdenWorkspaceService } from '@werden-science/dsh-workspace'

export class ContinuityRouteError extends HarnessError {
  constructor(readonly status: number, code: string, message: string, cause?: unknown) {
    super(message, code, { cause })
  }
}

function invalid(cause?: unknown): never {
  throw new ContinuityRouteError(400, 'INVALID_ARGS', '确认请求参数无效', cause)
}

function segment(raw: string): string {
  let id: string
  try { id = decodeURIComponent(raw) } catch (cause) { invalid(cause) }
  if (!id || id !== id.trim() || id === '.' || id === '..' || /[\/\\\u0000-\u001f]/.test(id)) invalid()
  return id
}

const reviewErrors = new Map<string, [number, string]>([
  ['INVALID_ARGS', [400, '确认请求参数无效']],
  ['FORBIDDEN', [403, '无权操作该确认事项']],
  ['UNKNOWN_TOPIC', [404, '未找到课题']],
  ['PROPOSAL_NOT_FOUND', [404, '未找到确认事项']],
  ['PROPOSAL_EXPIRED', [410, '确认事项已过期']],
  ['PROPOSAL_STALE', [409, '确认事项已变更，请刷新']],
  ['VERSION_CONFLICT', [409, '版本冲突，请刷新后复核']],
  ['IDEMPOTENCY_CONFLICT', [409, '操作标识已用于其他请求']],
])

// The bridge serializes error.message. Keep storage details and candidate text out of replies.
function review<T>(call: () => T): T {
  try { return call() } catch (cause) {
    if (cause instanceof Error && cause.name === 'AbortError') throw cause
    const code = cause instanceof Error && 'code' in cause && typeof cause.code === 'string' ? cause.code : ''
    const mapped = reviewErrors.get(code)
    if (mapped) throw new ContinuityRouteError(mapped[0], code, mapped[1], cause)
    throw new ContinuityRouteError(500, 'CONTINUITY_REVIEW_FAILED', '无法处理课题确认事项', cause)
  }
}

/** Called only after the bridge admits a host owner. Reading never implies approval. */
export async function continuityRoute(
  ws: WerdenWorkspaceService,
  route: string,
  method: string,
  signal: AbortSignal,
  read: () => Promise<unknown>,
): Promise<unknown> {
  signal.throwIfAborted()
  const list = /^topics\/([^/]+)\/continuity\/(pending|reviews)$/.exec(route)
  if (list && method === 'GET') {
    const topicId = segment(list[1]!)
    const items = review(() => ws.continuityReview.list(topicId))
    return { items: list[2] === 'pending' ? items.filter(item => item.status === 'pending_confirmation') : items }
  }

  const resolve = /^topics\/([^/]+)\/continuity\/confirmations\/([^/]+)\/resolve$/.exec(route)
  if (!resolve || method !== 'POST') throw new ContinuityRouteError(404, 'NOT_FOUND', '未找到该确认接口')
  const topicId = segment(resolve[1]!)
  const confirmationId = segment(resolve[2]!)
  const data = await read()
  signal.throwIfAborted()
  if (!data || typeof data !== 'object' || Array.isArray(data)) invalid()
  const keys = Object.keys(data)
  if (keys.length !== 3 || !['opId', 'expectedRevision', 'decision'].every(key => keys.includes(key))) invalid()
  const { opId, expectedRevision, decision } = data as Record<string, unknown>
  if (typeof opId !== 'string' || !opId.trim() || opId !== opId.trim()) invalid()
  if (typeof expectedRevision !== 'number' || !Number.isSafeInteger(expectedRevision) || expectedRevision < 1) invalid()
  if (decision !== 'approve' && decision !== 'reject') invalid()
  return review(() => ws.continuityReview.resolveOwner({ topicId, confirmationId, opId, expectedRevision, decision }))
}
