import type { Context } from '@deepseek-ai/cordis'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { AccountUsageInput } from '@werden-science/dsh-contracts'
import { AccountError, type WerdenAccountService } from './service.ts'

const ROUTE_PREFIX = '/werden/api/account'
const MAX_BODY_BYTES = 64 * 1024

interface PeerLike {
  principal: { kind: string }
  signal: AbortSignal
}

interface ConnectionLike {
  admit(req: IncomingMessage):
    | { rejection: number }
    | { peer: PeerLike }
}

interface WebServerLike {
  register(route: {
    kind: 'prefix'
    path: string
    auth?: 'required'
    handler: (req: IncomingMessage, res: ServerResponse, peer?: PeerLike) => Promise<void>
  }): () => void
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  if (res.destroyed || res.writableEnded) return
  res
    .writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    })
    .end(JSON.stringify(payload))
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const contentType = req.headers['content-type']?.split(';')[0]?.trim().toLowerCase()
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buf = Buffer.from(chunk)
    total += buf.length
    if (total > MAX_BODY_BYTES) {
      throw new AccountError(413, 'BODY_LIMIT', '请求体超过限制')
    }
    chunks.push(buf)
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim()
  if (!raw) return {}
  if (contentType !== 'application/json') {
    throw new AccountError(415, 'JSON_REQUIRED', '需要 application/json 请求体')
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (cause) {
    throw new AccountError(400, 'INVALID_JSON', '请求正文不是有效 JSON', cause)
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new AccountError(400, 'INVALID_ARGS', '请求正文必须为 JSON 对象')
  }
  return parsed as Record<string, unknown>
}

function requireStringField(body: Record<string, unknown>, key: string): string {
  const val = body[key]
  if (typeof val !== 'string' || !val.trim()) {
    throw new AccountError(400, 'INVALID_ARGS', `${key} 必须为非空字符串`)
  }
  return val.trim()
}

export function registerAccountRoutes(ctx: Context, account: WerdenAccountService): () => void {
  const webServer = ctx.get('webServer' as never) as WebServerLike | undefined
  const connection = ctx.get('connection' as never) as ConnectionLike | undefined
  if (!webServer || !connection) {
    return () => {
      // Host without webServer/connection (e.g. headless CLI) skips HTTP route registration cleanly.
    }
  }

  const lifetime = new AbortController()

  const handler = async (req: IncomingMessage, res: ServerResponse, peer?: PeerLike): Promise<void> => {
    const close = new AbortController()
    res.once('close', () => close.abort())
    try {
      // DSH 0.3 WebServer admits required routes through connection's authorize
      // waterfall and passes the selected Peer; keep direct admission only for
      // callers that invoke this handler outside WebServer.
      const admission = peer ? { peer } : connection.admit(req)
      if ('rejection' in admission || admission.peer.principal.kind !== 'owner') {
        sendJson(res, 'rejection' in admission ? admission.rejection : 403, {
          code: 'FORBIDDEN',
          message: '需要宿主所有者会话',
        })
        return
      }
      const signal = AbortSignal.any([close.signal, lifetime.signal, admission.peer.signal])
      signal.throwIfAborted()

      const url = new URL(req.url ?? '/', 'http://localhost')
      const subroute = url.pathname.slice(ROUTE_PREFIX.length).replace(/^\/+/, '')
      const method = req.method ?? 'GET'

      if (method === 'GET' && (subroute === '' || subroute === 'state')) {
        const freshness = url.searchParams.get('freshness') === 'authoritative' ? 'authoritative' : 'cached'
        const state =
          freshness === 'authoritative'
            ? await account.refreshProfile({ freshness: 'authoritative', signal })
            : await account.getSnapshotSummary(signal)
        sendJson(res, 200, state)
        return
      }

      if (method === 'GET' && subroute === 'models') {
        const forceRefresh = url.searchParams.get('refresh') === '1'
        const models = await account.listCloudModels({ forceRefresh, signal })
        sendJson(res, 200, { providerId: account.providerId, models })
        return
      }

      if (method === 'POST' && subroute === 'register') {
        const body = await readJsonBody(req)
        const inviteCode = typeof body.inviteCode === 'string' && body.inviteCode.trim() ? body.inviteCode.trim() : undefined
        const result = await account.register(
          {
            email: requireStringField(body, 'email'),
            username: requireStringField(body, 'username'),
            password: requireStringField(body, 'password'),
            ...(inviteCode ? { inviteCode } : {}),
          },
          signal,
        )
        sendJson(res, 201, result)
        return
      }

      if (method === 'POST' && subroute === 'login') {
        const body = await readJsonBody(req)
        const snapshot = await account.login(
          {
            email: requireStringField(body, 'email'),
            password: requireStringField(body, 'password'),
          },
          signal,
        )
        sendJson(res, 200, snapshot)
        return
      }

      if (method === 'POST' && subroute === 'logout') {
        const result = await account.logout(signal)
        sendJson(res, 200, result)
        return
      }

      if (method === 'POST' && subroute === 'refresh') {
        const snapshot = await account.refreshProfile({ freshness: 'authoritative', signal })
        sendJson(res, 200, snapshot)
        return
      }

      if (method === 'POST' && subroute === 'redeem') {
        const body = await readJsonBody(req)
        const result = await account.redeemCode(requireStringField(body, 'code'), signal)
        sendJson(res, 200, result)
        return
      }

      if (method === 'POST' && subroute === 'org') {
        const body = await readJsonBody(req)
        const snapshot = await account.switchOrg(requireStringField(body, 'orgId'), signal)
        sendJson(res, 200, snapshot)
        return
      }

      if (method === 'POST' && subroute === 'quote') {
        const body = await readJsonBody(req)
        const model = requireStringField(body, 'model')
        const rawUsage = body.usage as Record<string, unknown> | undefined
        if (!rawUsage || typeof rawUsage !== 'object' || Array.isArray(rawUsage)) {
          throw new AccountError(400, 'INVALID_ARGS', 'usage 必须为对象')
        }
        const usage: AccountUsageInput = {
          inputTokens: Number(rawUsage.inputTokens ?? 0),
          outputTokens: Number(rawUsage.outputTokens ?? 0),
          ...(rawUsage.cacheReadTokens !== undefined ? { cacheReadTokens: Number(rawUsage.cacheReadTokens) } : {}),
          ...(rawUsage.cacheWriteTokens !== undefined ? { cacheWriteTokens: Number(rawUsage.cacheWriteTokens) } : {}),
          ...(rawUsage.reasoningTokens !== undefined ? { reasoningTokens: Number(rawUsage.reasoningTokens) } : {}),
          ...(rawUsage.isEmptyResponse === true ? { isEmptyResponse: true } : {}),
        }
        const at = typeof body.at === 'string' && body.at.trim() ? new Date(body.at) : undefined
        const quote = await account.quoteCost(model, usage, at, signal)
        sendJson(res, 200, quote)
        return
      }

      sendJson(res, 404, { code: 'NOT_FOUND', message: `未知账号路由: ${subroute || '/'}` })
    } catch (error) {
      if (res.destroyed || res.writableEnded) return
      if (error instanceof AccountError) {
        sendJson(res, error.status, { code: error.code, message: error.message })
        return
      }
      const err = error instanceof Error ? error : new Error(String(error))
      sendJson(res, 500, { code: 'ACCOUNT_ROUTE_ERROR', message: err.message })
    }
  }

  const unregister = webServer.register({ kind: 'prefix', path: ROUTE_PREFIX, auth: 'required', handler })
  return () => {
    lifetime.abort()
    unregister()
  }
}
