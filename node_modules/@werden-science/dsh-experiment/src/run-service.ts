import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { HarnessError } from '@deepseek-ai/dsh-error'
import {
  redactSecretsFullLine,
  validateObjectDocument,
  type ComputeLaunchContext,
  type ComputePreflightResult,
  type ComputeRunner,
  type ComputeTargetKind,
  type ComputeTargetRecord,
  type ComputeTargetUpsertInput,
  type ExperimentDocument,
  type ExperimentRunnerService,
  type ManagedRunCommand,
  type ManagedRunHandle,
  type ManagedRunLogsPage,
  type ManagedRunMetricRow,
  type ManagedRunRecord,
  type ManagedRunRole,
  type ManagedRunState,
  type ObjectProvenance,
} from '@werden-science/dsh-contracts'
import { safeRelPath, type WerdenWorkspaceService } from '@werden-science/dsh-workspace'
import { createEmptyExperimentDocument, transformExperiment } from './engines.ts'
import { isTerminalRunState, LocalComputeRunner, parseMetricsJsonl, rethrowIfCancelled } from './local-runner.ts'
import { evaluateComputePolicy } from './policy.ts'

const MAX_ARTIFACT_BYTES = 1_500_000 // Stay well under ObjectStore's 2 MiB single draft file cap.
const SAFE_RUN_ID_RE = /^[a-z0-9][a-z0-9_-]{0,60}$/i
/**
 * How long a start command that never returned may still be arriving. The SSH launch call itself times out
 * after 45s, so a target that holds no record at all within this window proves nothing.
 */
const START_UNKNOWN_WINDOW_MS = 90_000

export interface LaunchRunRequest {
  readonly objectId: string
  readonly topicId: string
  readonly targetId?: string
  readonly runId?: string
  readonly label: string
  readonly role: ManagedRunRole
  readonly command: ManagedRunCommand
  readonly gpuCount?: number
  readonly requestedGpuIds?: readonly number[]
  readonly walltimeMinutes?: number
  readonly params?: Readonly<Record<string, string | number | boolean>>
  readonly seed?: number
  readonly assetIds?: readonly string[]
  readonly env?: Readonly<Record<string, string>>
  readonly secretEnvNames?: readonly string[]
}

export interface SyncRunEvidenceRequest {
  readonly objectId: string
  readonly runId: string
  readonly expectedDraftRevision: number
  readonly provenance?: ObjectProvenance
  readonly verify?: () => void
  readonly tableTitle?: string
  readonly extraArtifacts?: readonly { readonly label: string; readonly relPath: string }[]
}

export interface SyncRunEvidenceResult {
  readonly objectId: string
  readonly runId: string
  readonly draftRevision: number
  readonly importedFiles: readonly string[]
  readonly tableId?: string
  readonly headlineMetrics: Readonly<Record<string, number>>
}

function selectFreeGpus(
  preflight: ComputePreflightResult,
  gpuCount: number,
  allowedGpuIds: readonly number[] | undefined,
  heldGpuIds: readonly number[],
  requestedGpuIds: readonly number[] | undefined,
): number[] {
  if (gpuCount === 0) return []
  const held = new Set(heldGpuIds)
  if (requestedGpuIds && requestedGpuIds.length > 0) {
    for (const id of requestedGpuIds) {
      if (held.has(id)) {
        throw new HarnessError(`GPU #${id} 已被其他在跑受管任务占用`, 'POLICY_GPU_QUOTA_BUSY')
      }
      if (preflight.gpus.length > 0 && !preflight.gpus.some(g => g.index === id)) {
        throw new HarnessError(`目标节点不存在 GPU #${id}`, 'POLICY_NO_FREE_GPU')
      }
    }
    return [...requestedGpuIds]
  }
  const allowSet = allowedGpuIds && allowedGpuIds.length > 0 ? new Set(allowedGpuIds) : undefined
  const candidates = preflight.gpus
    .filter(g => !held.has(g.index) && (!allowSet || allowSet.has(g.index)))
    .sort((a, b) => {
      // Strongly prefer idle GPUs (< 20% util), then largest free memory.
      const aIdle = a.utilizationPct < 20 ? 1 : 0
      const bIdle = b.utilizationPct < 20 ? 1 : 0
      if (aIdle !== bIdle) return bIdle - aIdle
      return b.memoryFreeMb - a.memoryFreeMb
    })
  if (candidates.length < gpuCount) {
    throw new HarnessError(
      `目标节点 ${preflight.targetId} 可用空闲 GPU 不足：申请 ${gpuCount} 张，可用 ${candidates.length} 张（总 GPU ${preflight.gpus.length}，已预留 [${heldGpuIds.join(',')}]）。`,
      'POLICY_NO_FREE_GPU',
    )
  }
  return candidates.slice(0, gpuCount).map(g => g.index)
}

function metricsToCsv(rows: readonly ManagedRunMetricRow[]): string {
  const keys = new Set<string>()
  for (const row of rows) {
    for (const k of Object.keys(row.metrics)) keys.add(k)
  }
  const metricKeys = [...keys].sort()
  if (metricKeys.length === 0) return ''
  const header = ['step', ...metricKeys].join(',')
  const body = rows.map(row => {
    const vals = metricKeys.map(k => {
      const v = row.metrics[k]
      return v === undefined ? '' : String(v)
    })
    return [String(row.step), ...vals].join(',')
  })
  return [header, ...body].join('\n') + '\n'
}

export function defaultExperimentDocument(objective = '', assetIds: readonly string[] = []): ExperimentDocument {
  return createEmptyExperimentDocument(objective, assetIds)
}


export class ManagedRunService implements ExperimentRunnerService {
  private readonly runners = new Map<ComputeTargetKind, ComputeRunner>()
  private readonly launching = new Set<string>()

  constructor(
    private readonly ctx: Context,
    private readonly ws: WerdenWorkspaceService,
  ) {
    this.registerRunner(new LocalComputeRunner())
  }

  registerRunner(runner: ComputeRunner): () => void {
    this.runners.set(runner.kind, runner)
    return () => {
      if (this.runners.get(runner.kind) === runner) this.runners.delete(runner.kind)
    }
  }

  listRunnerKinds(): readonly ComputeTargetKind[] {
    return [...this.runners.keys()]
  }

  listTargets(): readonly ComputeTargetRecord[] {
    return this.ws.computeTargets.list()
  }

  upsertTarget(input: ComputeTargetUpsertInput): ComputeTargetRecord {
    return this.ws.computeTargets.upsert(input)
  }

  private requireTarget(targetId: string): ComputeTargetRecord {
    const target = this.ws.computeTargets.get(targetId)
    if (!target) throw new HarnessError(`未找到算力节点：${targetId}`, 'COMPUTE_TARGET_NOT_FOUND')
    return target
  }

  private requireRunner(kind: ComputeTargetKind): ComputeRunner {
    const runner = this.runners.get(kind)
    if (!runner) {
      const hint = kind === 'ssh' ? '请确认 @werden-science/dsh-compute-ssh 插件已启用。' : ''
      throw new HarnessError(`未安装或未启用 ${kind} 算力执行插件。${hint}`, 'RUNNER_NOT_INSTALLED')
    }
    return runner
  }

  async preflightTarget(targetId: string, signal?: AbortSignal): Promise<ComputePreflightResult> {
    const target = this.requireTarget(targetId)
    const runner = this.requireRunner(target.kind)
    const raw = await runner.preflight(target, signal)
    const activeReservedGpus = this.ws.managedRuns.activeReservedGpus(target.id)
    const availableSecretEnvNames = await this.probeAvailableSecretNames(target.policy.allowedSecretEnvNames ?? [], signal)
    const secretHint = availableSecretEnvNames.length
      ? ` 已就绪白名单凭据（由宿主凭据服务安全透传，无需用 shell 检查环境变量）：[${availableSecretEnvNames.join(', ')}]。`
      : ''
    return {
      ...raw,
      activeReservedGpus,
      availableQuotaGpus: Math.max(0, target.policy.maxGpus - activeReservedGpus),
      availableSecretEnvNames,
      note: `${raw.note ?? ''}${secretHint}`.trim(),
    }
  }

  private async probeAvailableSecretNames(names: readonly string[], signal?: AbortSignal): Promise<string[]> {
    const available: string[] = []
    for (const name of names) {
      try {
        await this.resolveSecrets([name], signal)
      } catch (error) {
        // A cancelled preflight must not look like "credential absent".
        rethrowIfCancelled(error, signal)
        // Absent or unresolvable in this host; omit from the available list.
        continue
      }
      available.push(name)
    }
    return available
  }

  listRuns(objectId: string): readonly ManagedRunRecord[] {
    return this.ws.managedRuns.listByObject(objectId)
  }

  getRun(runId: string): ManagedRunRecord | undefined {
    return this.ws.managedRuns.get(runId)
  }

  private async resolveSecrets(names: readonly string[], signal?: AbortSignal): Promise<Record<string, string>> {
    const resolved: Record<string, string> = {}
    const credentials = this.ctx.get('credentials') as { resolve?(ref: string): Promise<string | { value?: string } | undefined> } | undefined
    for (const name of names) {
      signal?.throwIfAborted()
      const fromEnv = process.env[name]
      if (typeof fromEnv === 'string' && fromEnv.trim()) {
        resolved[name] = fromEnv.trim()
        continue
      }
      if (typeof credentials?.resolve === 'function') {
        let raw: string | { value?: string } | undefined
        try {
          raw = await credentials.resolve(name)
        } catch (error) {
          // Cancellation is the caller's decision, not a missing credential.
          rethrowIfCancelled(error, signal)
          // Credential store has no usable value for this name; fall through to the missing error below.
        }
        // A store that resolved after the caller cancelled must not turn into "credential found".
        signal?.throwIfAborted()
        const val = typeof raw === 'string' ? raw : raw?.value
        if (typeof val === 'string' && val.trim()) {
          resolved[name] = val.trim()
          continue
        }
      }
      throw new HarnessError(`未在宿主环境或凭据库中找到白名单环境变量：${name}`, 'MISSING_SECRET_ENV')
    }
    return resolved
  }

  private async readProtocolHash(objectId: string): Promise<string | undefined> {
    let raw: string
    try {
      raw = await this.ws.objects.read(objectId, 'experiment.json')
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined
      throw error
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch (cause) {
      // Silently dropping a corrupt document would launch without the locked protocol hash it may carry.
      throw new HarnessError('实验结构化文档 experiment.json 不是有效 JSON，无法读取协议锁定哈希', 'INVALID_OBJECT_DOCUMENT', { cause })
    }
    // A document that parses but breaks the experiment contract (for example a lock without its hash) is just as unusable.
    let doc: ExperimentDocument
    try {
      doc = validateObjectDocument('experiment', parsed)
    } catch (cause) {
      throw new HarnessError('实验结构化文档 experiment.json 不符合实验契约，无法读取协议锁定哈希', 'INVALID_OBJECT_DOCUMENT', { cause })
    }
    return doc.protocol.lock.locked ? doc.protocol.lock.protocolHash : undefined
  }

  async launchRun(req: LaunchRunRequest, signal?: AbortSignal): Promise<ManagedRunRecord> {
    signal?.throwIfAborted()
    const targetId = req.targetId?.trim() || 'local'
    const target = this.requireTarget(targetId)
    const runner = this.requireRunner(target.kind)

    const runId = req.runId?.trim() || `run-${Date.now().toString(36)}-${randomUUID().slice(0, 6)}`
    if (!SAFE_RUN_ID_RE.test(runId)) {
      throw new HarnessError(`非法 runId：${runId}（仅允许字母、数字、-、_）`, 'INVALID_ARGS')
    }

    const gpuCount = req.gpuCount ?? 0
    const walltimeMinutes = req.walltimeMinutes ?? target.policy.maxWalltimeMinutes
    const secretEnvNames = req.secretEnvNames ?? []

    // Mutable execution state ALWAYS lives outside objects/<id>/draft/ (P1 #5).
    const localRunDir = join(this.ws.pathFor('experimentRunsRoot'), req.objectId, runId)
    const workDir = target.kind === 'ssh'
      ? `${(target.remoteBaseDir ?? '').replace(/\/+$/, '')}/${req.objectId}/${runId}`
      : localRunDir

    // 1. Evaluate policy guard before any disk/remote side effect.
    evaluateComputePolicy(target.policy, {
      targetId: target.id,
      targetKind: target.kind,
      command: req.command,
      workDir,
      gpuCount,
      ...(req.requestedGpuIds ? { requestedGpuIds: req.requestedGpuIds } : {}),
      walltimeMinutes,
      secretEnvNames,
    })

    // 2. Discover and select GPUs if gpuCount >= 1.
    let allocatedGpuIds: number[] = []
    if (gpuCount > 0) {
      // Reconcile any finished active runs on this target first so stale reservations don't block.
      for (const active of this.ws.managedRuns.listActiveByTarget(target.id)) {
        try {
          await this.refreshRun(active.runId, signal)
        } catch (error) {
          // A cancelled launch must stop here instead of reserving GPUs on stale information.
          rethrowIfCancelled(error, signal)
          // Transient refresh failure; the reservation stays conservative.
        }
      }
      const preflight = await runner.preflight(target, signal)
      if (!preflight.reachable) {
        throw new HarnessError(`算力节点 ${target.id} 不可达：${preflight.error ?? 'preflight failed'}`, 'COMPUTE_UNREACHABLE')
      }
      allocatedGpuIds = selectFreeGpus(
        preflight,
        gpuCount,
        target.policy.allowedGpuIds,
        this.ws.managedRuns.activeAllocatedGpuIds(target.id),
        req.requestedGpuIds,
      )
    }

    // 3. Validate referenced assets exist if provided.
    const assetIds = [...new Set((req.assetIds ?? []).map(a => a.trim()).filter(Boolean))]
    const assetPaths: Record<string, string> = {}
    for (const assetId of assetIds) {
      const asset = this.ws.externalAssets.get(assetId)
      if (!asset) throw new HarnessError(`引用的公共资产不存在：${assetId}`, 'ASSET_NOT_FOUND')
      const mapped = asset.pathsByTarget[target.id]
      if (mapped) assetPaths[assetId] = mapped
    }

    // Pre-lock sanity checks and exploratory probes may have no document yet; a corrupt document must fail loudly.
    const protocolHash = await this.readProtocolHash(req.objectId)
    if (req.role === 'main' && !protocolHash) {
      throw new HarnessError('正式主运行前须用 werden_experiment_lock_protocol 锁定方案，校准请用 sanity_check。', 'PROTOCOL_NOT_LOCKED')
    }

    const processToken = randomUUID()
    const now = Date.now()
    const initialHandle = {
      runId,
      targetId: target.id,
      targetKind: target.kind,
      runDir: localRunDir,
      processToken,
      ...(target.kind === 'ssh' ? { remoteRunDir: workDir } : {}),
    }

    const record: ManagedRunRecord = {
      runId,
      objectId: req.objectId,
      topicId: req.topicId,
      targetId: target.id,
      label: req.label.trim() || runId,
      role: req.role,
      state: 'queued',
      gpuCount,
      allocatedGpuIds,
      command: req.command,
      params: req.params ?? {},
      ...(req.seed !== undefined ? { seed: req.seed } : {}),
      assetIds,
      ...(protocolHash ? { protocolHash } : {}),
      handle: initialHandle,
      createdAt: now,
      updatedAt: now,
    }

    // 4. Atomically reserve GPU quota in SQLite before staging or launching!
    this.ws.managedRuns.reserveRun(record, target.policy.maxGpus)
    this.launching.add(runId)

    let launchedHandle: ManagedRunHandle | undefined
    let startIssued = false
    try {
      // 5. Stage requested script & helper files from object draft/ into localRunDir/staged/.
      mkdirSync(localRunDir, { recursive: true })
      const stagedFiles: { relPath: string; absPath: string }[] = []
      const toStage = new Set<string>()
      if (req.command.scriptPath) toStage.add(req.command.scriptPath)
      for (const f of req.command.stageFiles ?? []) toStage.add(f)

      for (const rawRel of toStage) {
        signal?.throwIfAborted()
        const cleanRel = safeRelPath(rawRel.startsWith('draft/') ? rawRel.slice(6) : rawRel)
        const bytes = await this.ws.objects.readBytes(req.objectId, cleanRel)
        const dest = join(localRunDir, 'staged', cleanRel)
        mkdirSync(dirname(dest), { recursive: true })
        writeFileSync(dest, bytes)
        stagedFiles.push({ relPath: cleanRel, absPath: dest })
      }

      // Resolve executable (defaulting to target.pythonBin when caller passes 'python'/'python3' and target defines pythonBin)
      const executable = (req.command.executable === 'python' || req.command.executable === 'python3') && target.pythonBin
        ? target.pythonBin
        : req.command.executable

      // Resolve scriptPath argument automatically if args doesn't already reference it
      const resolvedArgs = [...req.command.args]
      if (req.command.scriptPath) {
        const cleanScript = safeRelPath(req.command.scriptPath.startsWith('draft/') ? req.command.scriptPath.slice(6) : req.command.scriptPath)
        const stagedScriptTarget = target.kind === 'ssh'
          ? `${workDir}/staged/${cleanScript}`
          : join(localRunDir, 'staged', cleanScript)
        if (!resolvedArgs.some(a => a.includes(cleanScript))) {
          resolvedArgs.unshift(stagedScriptTarget)
        } else {
          for (let i = 0; i < resolvedArgs.length; i += 1) {
            if (resolvedArgs[i] === req.command.scriptPath || resolvedArgs[i] === cleanScript || resolvedArgs[i] === `draft/${cleanScript}`) {
              resolvedArgs[i] = stagedScriptTarget
            }
          }
        }
      }

      const secretEnv = await this.resolveSecrets(secretEnvNames, signal)
      const publicEnv: Record<string, string> = {
        ...(req.env ?? {}),
        ...(Object.keys(assetPaths).length ? { WERDEN_ASSET_PATHS_JSON: JSON.stringify(assetPaths) } : {}),
        ...(Object.keys(req.params ?? {}).length ? { WERDEN_PARAMS_JSON: JSON.stringify(req.params) } : {}),
        ...(req.seed !== undefined ? { WERDEN_SEED: String(req.seed) } : {}),
      }

      // Persist clean, redacted config.json (zero secrets).
      writeFileSync(
        join(localRunDir, 'config.json'),
        redactSecretsFullLine(JSON.stringify({
          runId,
          objectId: req.objectId,
          targetId: target.id,
          label: record.label,
          role: record.role,
          gpuCount,
          allocatedGpuIds,
          walltimeMinutes,
          command: { executable, args: resolvedArgs, ...(req.command.scriptPath ? { scriptPath: req.command.scriptPath } : {}) },
          params: record.params,
          ...(record.seed !== undefined ? { seed: record.seed } : {}),
          assetIds,
          assetPaths,
          ...(protocolHash ? { protocolHash } : {}),
          createdAt: now,
        }, null, 2), Object.values(secretEnv)),
        'utf8',
      )

      const launchCtx: ComputeLaunchContext = {
        runId,
        objectId: req.objectId,
        target,
        command: { ...req.command, executable, args: resolvedArgs },
        runDir: localRunDir,
        workDir,
        stagedFiles,
        gpuCount,
        allocatedGpuIds,
        walltimeMinutes,
        processToken,
        params: record.params,
        ...(record.seed !== undefined ? { seed: record.seed } : {}),
        env: publicEnv,
        secretEnv,
      }

      const handle = await runner.launch(launchCtx, signal, () => { startIssued = true })
      launchedHandle = handle
      // A runner that does not check the signal itself must not turn a cancelled launch into a stored status.
      signal?.throwIfAborted()
      const st = await runner.status(target, handle, signal)
      const safeFinishedAt = isTerminalRunState(st.state)
        ? Math.max(now, target.kind === 'ssh' ? Date.now() : (st.finishedAt ?? Date.now()))
        : undefined
      return this.ws.managedRuns.update(runId, {
        handle,
        state: st.state,
        // The start call returned, so whatever the target holds now is the truth.
        startOutcomeUnknownAt: null,
        ...(st.exitCode !== undefined ? { exitCode: st.exitCode } : {}),
        ...this.settleErrorTail(st.state, st.errorTail),
        ...(st.headlineMetrics ? { headlineMetrics: st.headlineMetrics } : {}),
        ...(safeFinishedAt !== undefined ? { finishedAt: safeFinishedAt } : {}),
      })
    } catch (error) {
      if (launchedHandle) {
        // The run is already executing on the target. A cancelled or failed first status check must not fail it or release its quota.
        this.ws.managedRuns.update(runId, { handle: launchedHandle, state: 'running', startOutcomeUnknownAt: null })
        throw error
      }
      if (startIssued) {
        // The start command went out but its call did not return, so nobody knows whether the run exists.
        // Keep the reservation and let a later status check or stop decide; failing it now could release
        // the quota of a run that is executing.
        const msg = error instanceof Error ? error.message : String(error)
        this.ws.managedRuns.update(runId, {
          handle: initialHandle,
          state: 'queued',
          startOutcomeUnknownAt: Date.now(),
          errorTail: `启动命令已发出但启动调用未返回结果，运行是否已启动未知；已保留配额，请刷新状态或停止该运行：${redactSecretsFullLine(msg)}`,
        })
        throw error
      }
      // Release GPU reservation immediately on launch failure!
      const msg = error instanceof Error ? error.message : String(error)
      this.ws.managedRuns.update(runId, {
        state: 'failed',
        errorTail: redactSecretsFullLine(msg),
        finishedAt: Date.now(),
      })
      throw error
    } finally {
      this.launching.delete(runId)
    }
  }

  /**
   * What a status or stop answer means for the stored explanation of a run.
   *
   * An active run's explanation is its latest one. A run that ended with a reason keeps that reason. A run that
   * ended without one must not keep an explanation that only described an earlier moment — "processes are still
   * executing" is true while they are, and false the moment the run settles — so it is cleared.
   */
  private settleErrorTail(state: ManagedRunState, errorTail: string | undefined): { readonly errorTail?: string | null } {
    if (errorTail !== undefined) return { errorTail }
    return isTerminalRunState(state) && state !== 'lost' ? { errorTail: null } : {}
  }

  async refreshRun(runId: string, signal?: AbortSignal): Promise<ManagedRunRecord> {
    const existing = this.ws.managedRuns.get(runId)
    if (!existing) throw new HarnessError(`未找到运行记录：${runId}`, 'RUN_NOT_FOUND')
    signal?.throwIfAborted()
    // A refresh during staging must not mark a not-yet-started reservation lost.
    if (this.launching.has(runId)) return existing
    const target = this.requireTarget(existing.targetId)
    const runner = this.requireRunner(target.kind)
    const queriedAt = Date.now()
    const st = await runner.status(target, existing.handle, signal)
    const current = this.ws.managedRuns.get(runId) ?? existing
    // Do not let a stale probe overwrite a newer observation, even when both writes share a millisecond.
    if (current.state !== existing.state || current.startOutcomeUnknownAt !== existing.startOutcomeUnknownAt || current.updatedAt !== existing.updatedAt) return current
    if (isTerminalRunState(current.state) && current.state !== 'lost' && current.state !== st.state) return current
    const unknownSince = existing.startOutcomeUnknownAt
    const withinStartWindow = unknownSince !== undefined && queriedAt - unknownSince < START_UNKNOWN_WINDOW_MS
    if (st.absent === true && withinStartWindow) {
      // The start command never came back and the target holds no record yet: the command may still be on its
      // way, so the absence proves nothing. Releasing the quota now could hand the GPU to a second run.
      return this.ws.managedRuns.update(runId, {
        state: 'queued',
        errorTail: `启动命令已发出但启动调用未返回结果，目标上尚无状态记录，启动可能仍在途中；已保留配额：${st.errorTail ?? '无记录'}`,
      })
    }
    // An open start question is answered by what the target holds now, so its "please refresh" explanation is
    // stale from here on and must not survive next to a run that is known to exist (or known to be lost).
    const settledExplanation = unknownSince !== undefined && st.errorTail === undefined
      ? { errorTail: null }
      : this.settleErrorTail(st.state, st.errorTail)
    // Avoid negative durations caused by remote-vs-local NTP clock skew on SSH hosts.
    const safeFinishedAt = isTerminalRunState(st.state)
      ? (existing.finishedAt ?? Math.max(existing.createdAt, target.kind === 'ssh' ? Date.now() : (st.finishedAt ?? Date.now())))
      : undefined
    return this.ws.managedRuns.update(runId, {
      state: st.state,
      handle: {
        ...existing.handle,
        ...(st.pid ? { pid: st.pid } : {}),
        ...(st.supervisorPid ? { supervisorPid: st.supervisorPid } : {}),
      },
      // A record at the target is the answer to "did it start?", whatever it says.
      startOutcomeUnknownAt: null,
      ...(st.exitCode !== undefined ? { exitCode: st.exitCode } : {}),
      ...settledExplanation,
      ...(st.headlineMetrics ? { headlineMetrics: st.headlineMetrics } : {}),
      ...(safeFinishedAt !== undefined ? { finishedAt: safeFinishedAt } : {}),
    })
  }

  async readRunLogs(runId: string, tailLines = 80, refresh = false, signal?: AbortSignal): Promise<ManagedRunLogsPage> {
    const existing = this.ws.managedRuns.get(runId)
    if (!existing) throw new HarnessError(`未找到运行记录：${runId}`, 'RUN_NOT_FOUND')
    if (!refresh) {
      // Pure local cached read (safe for supervisor & UI without triggering SSH).
      const logPath = join(existing.handle.runDir, 'stdout.log')
      const metricsPath = join(existing.handle.runDir, 'metrics.jsonl')
      let stdoutTail = ''
      let totalLines = 0
      if (existsSync(logPath)) {
        const lines = redactSecretsFullLine(readFileSync(logPath, 'utf8')).split(/\r?\n/)
        totalLines = lines.length
        stdoutTail = lines.slice(-Math.max(1, Math.min(500, tailLines))).join('\n')
      }
      const metrics = existsSync(metricsPath)
        ? parseMetricsJsonl(redactSecretsFullLine(readFileSync(metricsPath, 'utf8')))
        : []
      return { runId, stdoutTail, totalLines, metrics }
    }
    const target = this.requireTarget(existing.targetId)
    const runner = this.requireRunner(target.kind)
    return runner.logs(target, existing.handle, tailLines, signal)
  }

  async stopRun(runId: string, signal?: AbortSignal): Promise<ManagedRunRecord> {
    const existing = this.ws.managedRuns.get(runId)
    if (!existing) throw new HarnessError(`未找到运行记录：${runId}`, 'RUN_NOT_FOUND')
    signal?.throwIfAborted()
    if (this.launching.has(runId)) return { ...existing, errorTail: '任务正在启动，尚未停止；请稍后重试' }
    const target = this.requireTarget(existing.targetId)
    const runner = this.requireRunner(target.kind)
    const res = await runner.stop(target, existing.handle, signal)
    const current = this.ws.managedRuns.get(runId) ?? existing
    // Only a positive exit confirmation releases quota. Lost tracking (including a start still in transit)
    // is reconciled by refreshRun, never by a failed stop. Preserve any concurrent completion.
    if (isTerminalRunState(current.state)) return current
    if (!res.stopped || res.absent || !isTerminalRunState(res.state) || res.state === 'lost') {
      return { ...current, errorTail: res.note ?? '未确认终止，已保留配额；请刷新运行状态' }
    }
    return this.ws.managedRuns.update(runId, {
      state: res.state,
      // The target answered, so the start outcome is no longer unknown.
      startOutcomeUnknownAt: null,
      ...(res.exitCode !== undefined ? { exitCode: res.exitCode } : {}),
      ...this.settleErrorTail(res.state, res.errorTail),
      // Remote clocks may lag the local one, so an SSH run is stamped locally.
      ...(current.finishedAt === undefined
        ? { finishedAt: target.kind === 'ssh' ? Date.now() : (res.finishedAt ?? Date.now()) }
        : {}),
    })
  }

  /**
   * Bounded, idempotent import of finalized run evidence into objects/<objectId>/draft/results/
   * and ExperimentDocument (respecting expectedDraftRevision optimistic lock).
   */
  async syncRunToEvidence(req: SyncRunEvidenceRequest, signal?: AbortSignal): Promise<SyncRunEvidenceResult> {
    signal?.throwIfAborted()
    const run = await this.refreshRun(req.runId, signal)
    if (run.objectId !== req.objectId) {
      throw new HarnessError(`运行 ${req.runId} 不属于实验对象 ${req.objectId}`, 'RUN_OBJECT_MISMATCH')
    }
    if (run.state === 'queued' || run.state === 'running') {
      throw new HarnessError(`运行 ${req.runId} 仍在进行中（${run.state}），完成后方可同步正式证据`, 'RUN_NOT_TERMINAL')
    }

    const shell = await this.ws.objects.inspect(req.objectId)
    if (shell.draftRevision !== req.expectedDraftRevision) {
      throw new HarnessError('实验草稿已被更新，请重新读取最新 draftRevision 后再同步', 'VERSION_CONFLICT')
    }

    const target = this.requireTarget(run.targetId)
    const runner = this.requireRunner(target.kind)
    const importDir = join(run.handle.runDir, 'evidence-staging')
    mkdirSync(importDir, { recursive: true })

    let currentRev = req.expectedDraftRevision
    const importedFiles: string[] = []
    const rawArtifacts: { label: string; pathOrDatasetId: string }[] = []

    const tryImportFile = async (remoteRel: string, draftRel: string, label: string): Promise<string | undefined> => {
      const localTmp = join(importDir, remoteRel.replaceAll('/', '_'))
      try {
        await runner.fetchArtifact(target, run.handle, remoteRel, localTmp, MAX_ARTIFACT_BYTES, signal)
      } catch (error) {
        const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : ''
        if (code === 'ARTIFACT_NOT_FOUND') return undefined
        throw error
      }
      const rawText = redactSecretsFullLine(readFileSync(localTmp, 'utf8'))
      const res = await this.ws.objects.writeDraft(req.objectId, draftRel, rawText, currentRev, req.provenance)
      currentRev = res.draftRevision
      importedFiles.push(`draft/${draftRel}`)
      rawArtifacts.push({ label, pathOrDatasetId: `draft/${draftRel}` })
      return rawText
    }

    // 1. Pull config.json, summary.json, metrics.jsonl (bounded), plus any extra artifacts.
    await tryImportFile('config.json', `results/${run.runId}-config.json`, 'run_config')
    const summaryText = await tryImportFile('summary.json', `results/${run.runId}-summary.json`, 'run_summary')
    const metricsText = await tryImportFile('metrics.jsonl', `results/${run.runId}-metrics.jsonl`, 'run_metrics_jsonl')

    for (const extra of req.extraArtifacts ?? []) {
      const safeName = safeRelPath(extra.relPath).replaceAll('/', '_')
      await tryImportFile(extra.relPath, `results/${run.runId}-${safeName}`, extra.label)
    }

    // 2. Materialize CSV table under draft/results/ from metrics.jsonl so register_result_table & plotting can consume it.
    let csvDraftRel: string | undefined
    let parsedRows: ManagedRunMetricRow[] = []
    if (metricsText) {
      parsedRows = parseMetricsJsonl(metricsText, 2000)
      const csv = metricsToCsv(parsedRows)
      if (csv) {
        csvDraftRel = `results/${run.runId}-metrics.csv`
        const res = await this.ws.objects.writeDraft(req.objectId, csvDraftRel, csv, currentRev, req.provenance)
        currentRev = res.draftRevision
        importedFiles.push(`draft/${csvDraftRel}`)
      }
    }

    // Always ensure at least one L1 artifact exists (fallback to redacted stdout tail if neither summary nor metrics existed).
    if (rawArtifacts.length === 0) {
      const page = await this.readRunLogs(run.runId, 200, true, signal)
      const logDraftRel = `results/${run.runId}-stdout-tail.txt`
      const res = await this.ws.objects.writeDraft(req.objectId, logDraftRel, page.stdoutTail || '(empty)', currentRev, req.provenance)
      currentRev = res.draftRevision
      importedFiles.push(`draft/${logDraftRel}`)
      rawArtifacts.push({ label: 'stdout_tail', pathOrDatasetId: `draft/${logDraftRel}` })
    }

    // 3. Extract headlineMetrics from summary.json or last metrics.jsonl row.
    const headlineMetrics: Record<string, number> = { ...(run.headlineMetrics ?? {}) }
    if (summaryText) {
      let parsed: Record<string, unknown> | undefined
      try {
        parsed = JSON.parse(summaryText) as Record<string, unknown>
      } catch (_malformedSummaryJson) {
        // Truncated summary.json from the script: metrics rows below still provide headline values.
      }
      const src = (parsed?.headlineMetrics && typeof parsed.headlineMetrics === 'object' && !Array.isArray(parsed.headlineMetrics))
        ? parsed.headlineMetrics as Record<string, unknown>
        : parsed
      for (const [k, v] of Object.entries(src ?? {})) {
        if (typeof v === 'number' && Number.isFinite(v)) headlineMetrics[k] = v
      }
    }
    if (Object.keys(headlineMetrics).length === 0 && parsedRows.length > 0) {
      Object.assign(headlineMetrics, parsedRows.at(-1)!.metrics)
    }

    // 4. Load or initialize ExperimentDocument, explicitly convert ManagedRun -> ExperimentDocument run entry.
    let doc: ExperimentDocument
    try {
      const raw = JSON.parse(await this.ws.objects.read(req.objectId, 'experiment.json')) as unknown
      doc = validateObjectDocument('experiment', raw)
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
        doc = createEmptyExperimentDocument(`实验 ${req.objectId}`, run.assetIds)
      } else {
        throw error
      }
    }

    // Merge referenced assetIds into protocol.linkedAssetIds without disturbing locked protocol hash if locked.
    if (!doc.protocol.lock.locked && run.assetIds.length > 0) {
      const mergedAssets = [...new Set([...(doc.protocol.linkedAssetIds ?? []), ...run.assetIds])]
      doc = { ...doc, protocol: { ...doc.protocol, linkedAssetIds: mergedAssets } }
    }

    const readDraft = async (rel: string): Promise<Buffer> => {
      if (rel.startsWith('draft/')) return this.ws.objects.readBytes(req.objectId, safeRelPath(rel.slice(6)))
      if (rel.startsWith('assets/')) return this.ws.objects.readAssetBytes(req.objectId, safeRelPath(rel.slice(7)))
      throw new HarnessError('路径须位于 draft/ 或 assets/', 'INVALID_ARGS')
    }

    const docStatus = run.state === 'completed' ? 'completed' : 'failed'
    const invalidationReason = run.state === 'stopped'
      ? '受管运行被主动终止'
      : run.state === 'lost'
        ? (run.errorTail || '受管运行失联')
        : run.state === 'failed'
          ? (run.errorTail || `退出码 ${String(run.exitCode ?? -1)}`)
          : undefined

    doc = await transformExperiment('record_run', doc, {
      run: {
        runId: run.runId,
        label: run.label,
        source: 'agent_run',
        role: run.role,
        status: docStatus,
        executedAt: new Date(run.finishedAt ?? run.updatedAt).toISOString(),
        parameters: run.params,
        ...(run.seed !== undefined ? { seed: run.seed } : {}),
        environment: {
          summary: `${target.label} (${target.kind}${run.allocatedGpuIds.length ? `, GPU [${run.allocatedGpuIds.join(',')}]` : ', CPU'})`,
        },
        rawArtifacts,
        headlineMetrics,
        ...(invalidationReason ? { invalidationReason } : {}),
      },
    }, readDraft, signal)

    let tableId: string | undefined
    if (csvDraftRel) {
      tableId = `tbl-${run.runId}`
      doc = await transformExperiment('register_result_table', doc, {
        table: {
          tableId,
          title: req.tableTitle?.trim() || `${run.label} 指标曲线表`,
          kind: 'learning_curve',
          filePath: `draft/${csvDraftRel}`,
          format: 'csv',
          sourceRunIds: [run.runId],
        },
      }, readDraft, signal)
    }

    const updated = await this.ws.objects.writeStructuredDoc(
      req.objectId,
      'experiment',
      doc,
      currentRev,
      req.provenance,
      req.verify,
    )
    this.ws.managedRuns.update(run.runId, {
      headlineMetrics,
      syncedDraftRevision: updated.draftRevision,
    })

    return {
      objectId: req.objectId,
      runId: run.runId,
      draftRevision: updated.draftRevision,
      importedFiles,
      ...(tableId ? { tableId } : {}),
      headlineMetrics,
    }
  }
}
