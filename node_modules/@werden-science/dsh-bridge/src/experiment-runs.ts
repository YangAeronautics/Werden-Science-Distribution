import type {
  ComputeTargetUpsertInput,
  ExperimentRunnerService,
  ExternalAssetKind,
  ExternalAssetUpsertInput,
} from '@werden-science/dsh-contracts'
import type { WerdenWorkspaceService } from '@werden-science/dsh-workspace'

export class ExperimentRunsRouteError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message)
  }
}

export function isExperimentRunsRoute(route: string): boolean {
  return /^(?:assets|compute-targets)(?:\/|$)/.test(route)
    || /^objects\/[^/]+\/runs(?:\/|$)/.test(route)
}

export async function handleExperimentRunsRoute(
  ws: WerdenWorkspaceService,
  runner: ExperimentRunnerService | undefined,
  route: string,
  method: string,
  q: URLSearchParams,
  readBody: () => Promise<Record<string, unknown>>,
  signal: AbortSignal,
): Promise<unknown> {
  const get = method === 'GET'
  const post = method === 'POST'
  const del = method === 'DELETE'

  // 1. Shared public External Assets (models & benchmarks)
  if (route === 'assets' && get) {
    const rawKind = q.get('kind')?.trim()
    const kind = rawKind === 'model' || rawKind === 'benchmark' ? rawKind as ExternalAssetKind : undefined
    const query = q.get('q')?.trim() || undefined
    const tag = q.get('tag')?.trim() || undefined
    const assets = ws.externalAssets.list({ ...(kind ? { kind } : {}), ...(query ? { query } : {}), ...(tag ? { tag } : {}) })
    return { total: assets.length, assets }
  }
  if (route === 'assets' && post) {
    const data = await readBody()
    const asset = ws.externalAssets.upsert(data as unknown as ExternalAssetUpsertInput)
    return { asset }
  }
  const assetMatch = route.match(/^assets\/([^/]+)$/)
  if (assetMatch) {
    const id = decodeURIComponent(assetMatch[1]!)
    if (get) {
      const asset = ws.externalAssets.get(id)
      if (!asset) throw new ExperimentRunsRouteError(404, 'ASSET_NOT_FOUND', `未找到资产：${id}`)
      return { asset }
    }
    if (del) {
      const removed = ws.externalAssets.remove(id)
      if (!removed) throw new ExperimentRunsRouteError(404, 'ASSET_NOT_FOUND', `未找到资产：${id}`)
      return { removed: true, id }
    }
    throw new ExperimentRunsRouteError(405, 'METHOD_NOT_ALLOWED', '不支持此操作')
  }

  // 2. Compute Targets (operator-configured lab machines & policies)
  if (route === 'compute-targets' && get) {
    const runnerKinds = new Set(runner?.listRunnerKinds() ?? [])
    const targets = ws.computeTargets.list().map(t => ({
      ...t,
      runnerAvailable: runnerKinds.has(t.kind),
      activeReservedGpus: ws.managedRuns.activeReservedGpus(t.id),
      availableQuotaGpus: Math.max(0, t.policy.maxGpus - ws.managedRuns.activeReservedGpus(t.id)),
    }))
    return { runnerKinds: [...runnerKinds], targets }
  }
  if (route === 'compute-targets' && post) {
    const data = await readBody()
    const target = ws.computeTargets.upsert(data as unknown as ComputeTargetUpsertInput)
    return { target }
  }
  const targetPreflight = route.match(/^compute-targets\/([^/]+)\/preflight$/)
  if (targetPreflight && post) {
    if (!runner) throw new ExperimentRunsRouteError(503, 'EXPERIMENT_PLUGIN_DISABLED', '实验运行器插件未启用')
    const id = decodeURIComponent(targetPreflight[1]!)
    return runner.preflightTarget(id, signal)
  }
  const targetMatch = route.match(/^compute-targets\/([^/]+)$/)
  if (targetMatch) {
    const id = decodeURIComponent(targetMatch[1]!)
    if (get) {
      const target = ws.computeTargets.get(id)
      if (!target) throw new ExperimentRunsRouteError(404, 'COMPUTE_TARGET_NOT_FOUND', `未找到算力节点：${id}`)
      return { target }
    }
    if (del) {
      const removed = ws.computeTargets.remove(id)
      if (!removed) throw new ExperimentRunsRouteError(404, 'COMPUTE_TARGET_NOT_FOUND', `未找到算力节点：${id}`)
      return { removed: true, id }
    }
    throw new ExperimentRunsRouteError(405, 'METHOD_NOT_ALLOWED', '不支持此操作')
  }

  // 3. Managed Runs per experiment Object
  const runsList = route.match(/^objects\/([^/]+)\/runs$/)
  if (runsList && get) {
    const objectId = decodeURIComponent(runsList[1]!)
    const runs = ws.managedRuns.listByObject(objectId)
    return { objectId, total: runs.length, runs }
  }
  const runAction = route.match(/^objects\/([^/]+)\/runs\/([^/]+)\/(refresh|logs|stop)$/)
  if (runAction) {
    const objectId = decodeURIComponent(runAction[1]!)
    const runId = decodeURIComponent(runAction[2]!)
    const action = runAction[3]!
    const existing = ws.managedRuns.get(runId)
    if (!existing || existing.objectId !== objectId) {
      throw new ExperimentRunsRouteError(404, 'RUN_NOT_FOUND', `未找到运行记录：${runId}`)
    }
    if (!runner) throw new ExperimentRunsRouteError(503, 'EXPERIMENT_PLUGIN_DISABLED', '实验运行器插件未启用')
    if (action === 'refresh' && post) {
      return { run: await runner.refreshRun(runId, signal) }
    }
    if (action === 'logs' && get) {
      const tail = Number(q.get('tail') ?? '120')
      const refresh = q.get('refresh') === '1' || q.get('refresh') === 'true'
      return runner.readRunLogs(runId, Number.isFinite(tail) ? tail : 120, refresh, signal)
    }
    if (action === 'stop' && post) {
      return { run: await runner.stopRun(runId, signal) }
    }
    throw new ExperimentRunsRouteError(405, 'METHOD_NOT_ALLOWED', '不支持此操作')
  }

  throw new ExperimentRunsRouteError(404, 'NOT_FOUND', `未知路由：${route}`)
}
