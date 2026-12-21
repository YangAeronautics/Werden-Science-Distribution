import type { Context } from '@deepseek-ai/cordis'

export interface SnapshotRetrieval {
  mode: 'keyword' | 'semantic' | 'image'
  degraded: boolean
  reason: string | null
  tier?: 'R0' | 'R1' | 'R2'
}

/** The full retriever answer, so route handlers can project index counts without probing again. */
export interface RetrievalDetail extends SnapshotRetrieval {
  packages?: readonly unknown[]
  indexedTexts?: number
  indexedFigures?: number
}

export interface RetrievalProbe {
  /** True once a probe finished (either way); false while the first probe is still running. */
  probed: boolean
  detail?: RetrievalDetail
}

/**
 * DigUp status is expensive on a cold install (loading models can take tens of seconds), so no
 * first-screen route may wait for it: they report "not probed yet", a detached probe fills the
 * cache, and later reads project the real tier. A slow or failing probe never rewrites a known
 * tier into "degraded" — it keeps the last answer.
 */
const RETRIEVAL_TTL_MS = 30_000
// Detached from any request, so it may wait for a cold DigUp worker; still bounded.
const RETRIEVAL_PROBE_MS = 120_000
type Cache = { detail?: RetrievalDetail | undefined; at: number; revision: number; probing?: Promise<void> | undefined }
const caches = new WeakMap<object, Cache>()
type WorkspaceEvents = { appendEvent?(type: string, payload: Record<string, unknown>): unknown }
function cacheFor(ctx: Pick<Context, 'get'>, ws?: WorkspaceEvents): Cache {
  const key = ws ?? ctx
  let cache = caches.get(key)
  if (!cache) {
    cache = { at: 0, revision: 0 }
    caches.set(key, cache)
  }
  return cache
}

function unprobed(): SnapshotRetrieval {
  return { mode: 'keyword', degraded: true, reason: '检索层级尚未探明，正在后台探测' }
}

type ProbeOutcome = { value: RetrievalDetail } | { aborted: true } | { failed: true }

type RetrieverLike = {
  status?(probeSignal: AbortSignal): Promise<{
    tier?: 'R0' | 'R1' | 'R2'
    mode?: 'keyword' | 'semantic' | 'image'
    degraded?: boolean
    reason?: string | null
    packages?: readonly unknown[]
    indexedTexts?: number
    indexedFigures?: number
  }>
}

async function probeRetrieval(ctx: Pick<Context, 'get'>): Promise<ProbeOutcome> {
  const retriever = ctx.get('werdenRetriever' as never) as RetrieverLike | undefined
  if (typeof retriever?.status !== 'function') return { value: { mode: 'keyword', degraded: true, reason: '检索组件未启用（R0 关键词）' } }
  const bounded = new AbortController()
  const timer = setTimeout(() => bounded.abort(), RETRIEVAL_PROBE_MS)
  try {
    const status = await retriever.status(bounded.signal)
    const mode = status.mode === 'image' || status.mode === 'semantic' ? status.mode : 'keyword'
    return {
      value: {
        mode,
        degraded: status.degraded === true,
        reason: status.degraded === true ? status.reason ?? null : null,
        ...(status.tier ? { tier: status.tier } : {}),
        ...(Array.isArray(status.packages) ? { packages: status.packages } : {}),
        ...(Number.isSafeInteger(status.indexedTexts) ? { indexedTexts: status.indexedTexts } : {}),
        ...(Number.isSafeInteger(status.indexedFigures) ? { indexedFigures: status.indexedFigures } : {}),
      },
    }
  } catch (error) {
    // Our own cap is not a provider failure: stay "not probed yet" and retry on the next TTL.
    return (error as Error | undefined)?.name === 'AbortError' ? { aborted: true } : { failed: true }
  } finally {
    clearTimeout(timer)
  }
}

/** Refresh in the background; failures keep whatever tier we already reported. */
function refreshRetrieval(ctx: Pick<Context, 'get'>, ws?: WorkspaceEvents): void {
  const cache = cacheFor(ctx, ws)
  if (cache.probing) return
  const revision = cache.revision
  const pending = probeRetrieval(ctx)
    .then(outcome => {
      if (cache.revision !== revision) return
      const previous = cache.detail
      if ('value' in outcome) {
        if (previous === undefined || previous.tier === undefined || outcome.value.tier !== undefined) cache.detail = outcome.value
      } else if (previous === undefined) {
        // Never turn an unknown/timeout into "probe failed"; a real provider error is its own state.
        cache.detail = 'aborted' in outcome ? unprobed() : { mode: 'keyword', degraded: true, reason: '检索状态探测失败，按关键词降级' }
      }
      cache.at = Date.now()
      const current = cache.detail
      const changed = current !== undefined && (previous === undefined
        ? current.tier !== undefined
        : previous.mode !== current.mode || previous.degraded !== current.degraded || previous.tier !== current.tier
          || previous.indexedTexts !== current.indexedTexts || previous.indexedFigures !== current.indexedFigures)
      // Nudge the open workbench so the banner corrects itself instead of waiting for a user event.
      if (changed && current !== undefined) {
        const nudge = { tier: current.tier ?? null, mode: current.mode, degraded: current.degraded }
        try {
          ws?.appendEvent?.('digup-status-updated', nudge)
        } catch (_inactiveWorkspace) {
          // An inactive workspace must not fail the probe: the cached tier is already stored and stays valid.
          void _inactiveWorkspace
        }
      }
    })
    .catch(() => undefined)
    .finally(() => { if (cache.probing === pending) cache.probing = undefined })
  cache.probing = pending
}

function refreshIfStale(ctx: Pick<Context, 'get'>, ws?: WorkspaceEvents): void {
  const cache = cacheFor(ctx, ws)
  if (cache.detail === undefined || Date.now() - cache.at > RETRIEVAL_TTL_MS) refreshRetrieval(ctx, ws)
}

/**
 * An explicit `models/digup/status` probe is fresher than the background cache; remember it so the
 * ingest/settings routes project the same answer instead of a stale "not probed yet".
 */
export function rememberRetrieval(ctx: Pick<Context, 'get'>, detail: RetrievalDetail, ws?: WorkspaceEvents): void {
  const cache = cacheFor(ctx, ws)
  cache.revision++
  cache.detail = detail
  cache.at = Date.now()
}

export function invalidateRetrieval(ctx: Pick<Context, 'get'>, ws?: WorkspaceEvents): void {
  const cache = cacheFor(ctx, ws)
  cache.revision++
  cache.detail = undefined
  cache.at = 0
  cache.probing = undefined
}

export function snapshotRetrieval(ctx: Pick<Context, 'get'>, ws?: WorkspaceEvents): SnapshotRetrieval {
  refreshIfStale(ctx, ws)
  const cache = cacheFor(ctx, ws)
  if (cache.detail === undefined) return unprobed()
  const { mode, degraded, reason, tier } = cache.detail
  return { mode, degraded, reason, ...(tier ? { tier } : {}) }
}

/**
 * The same cache, projected for the engine/ingest routes. They used to await `retriever.status()`,
 * which blocked the library banner for the whole cold DigUp model load; now they read this and the
 * shared background probe fills it in.
 */
export function snapshotRetrieverStatus(ctx: Pick<Context, 'get'>, ws?: WorkspaceEvents): RetrievalProbe {
  refreshIfStale(ctx, ws)
  const cache = cacheFor(ctx, ws)
  return cache.detail === undefined ? { probed: false } : { probed: true, detail: cache.detail }
}
