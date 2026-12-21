/**
 * L1 contracts for plugin-first experiment execution, compute policies,
 * managed runs (File-as-Bus), and shared public External Assets (models & benchmarks).
 */

export const EXTERNAL_ASSET_KINDS = Object.freeze(['model', 'benchmark'] as const)
export type ExternalAssetKind = (typeof EXTERNAL_ASSET_KINDS)[number]

export interface ExternalAssetMetricSpec {
  readonly name: string
  readonly direction: 'higher_better' | 'lower_better' | 'neutral'
  readonly unit?: string
  readonly note?: string
}

export interface ExternalAssetRecord {
  readonly id: string
  readonly kind: ExternalAssetKind
  readonly name: string
  readonly orgOrAuthors?: string
  readonly releasedYm?: string
  readonly summary: string
  readonly sourceUrl?: string
  readonly paperRef?: string
  readonly officialMetrics: readonly ExternalAssetMetricSpec[]
  readonly caveats?: string
  readonly pathsByTarget: Readonly<Record<string, string>>
  readonly tags: readonly string[]
  readonly createdAt: number
  readonly updatedAt: number
}

export interface ExternalAssetUpsertInput {
  readonly id?: string
  readonly kind: ExternalAssetKind
  readonly name: string
  readonly orgOrAuthors?: string
  readonly releasedYm?: string
  readonly summary: string
  readonly sourceUrl?: string
  readonly paperRef?: string
  readonly officialMetrics?: readonly ExternalAssetMetricSpec[]
  readonly caveats?: string
  readonly pathsByTarget?: Readonly<Record<string, string>>
  readonly tags?: readonly string[]
}

export const COMPUTE_TARGET_KINDS = Object.freeze(['local', 'ssh'] as const)
export type ComputeTargetKind = (typeof COMPUTE_TARGET_KINDS)[number]

export interface ComputePolicy {
  /** Maximum total GPUs that may be concurrently reserved across ALL active runs on this target. */
  readonly maxGpus: number
  /** Optional explicit allowlist of GPU indices on this target (e.g. [4, 7]). */
  readonly allowedGpuIds?: readonly number[]
  /** Absolute (or workspace-relative for local) directories where runs are permitted to write. */
  readonly allowedWorkDirs: readonly string[]
  /** Protected paths that must never be targeted for write/delete. */
  readonly readOnlyPaths?: readonly string[]
  /** Hard per-run walltime ceiling enforced by supervisor/launcher wrapper. */
  readonly maxWalltimeMinutes: number
  /** Extra forbidden argument/command regex strings beyond built-in safety rules. */
  readonly forbiddenPatterns?: readonly string[]
  /** Whitelist of secret env variable names allowed to be injected per-run without persisting to disk. */
  readonly allowedSecretEnvNames?: readonly string[]
  /** Optional policy note visible to agents and operators. */
  readonly notes?: string
}

export interface ComputeTargetRecord {
  readonly id: string
  readonly label: string
  readonly kind: ComputeTargetKind
  /** For SSH targets: Host alias from operator's ~/.ssh/config (e.g. "ALGOLab"). Never stores credentials. */
  readonly hostAlias?: string
  /** Base working directory on target (for SSH, e.g. "/wzw/hengyi_li/werden-runs"). */
  readonly remoteBaseDir?: string
  /** Default Python executable path on target (e.g. "python3" or "/wzw/.../python"). */
  readonly pythonBin?: string
  readonly policy: ComputePolicy
  readonly updatedAt: number
}

export interface ComputeTargetUpsertInput {
  readonly id: string
  readonly label: string
  readonly kind: ComputeTargetKind
  readonly hostAlias?: string
  readonly remoteBaseDir?: string
  readonly pythonBin?: string
  readonly policy: ComputePolicy
}

export const MANAGED_RUN_STATES = Object.freeze([
  'queued', 'running', 'completed', 'failed', 'stopped', 'lost',
] as const)
export type ManagedRunState = (typeof MANAGED_RUN_STATES)[number]

export const MANAGED_RUN_ROLES = Object.freeze([
  'main', 'baseline', 'ablation', 'sanity_check', 'reproduction', 'exploratory',
] as const)
export type ManagedRunRole = (typeof MANAGED_RUN_ROLES)[number]

/** Structured execution specification — never raw shell command concatenation. */
export interface ManagedRunCommand {
  readonly executable: string
  readonly args: readonly string[]
  /** Optional script path relative to experiment object draft/ (synced to remote run dir for SSH). */
  readonly scriptPath?: string
  /** Optional extra draft/ file paths to stage alongside the script (e.g. helper modules or small configs). */
  readonly stageFiles?: readonly string[]
}

export interface ManagedRunHandle {
  readonly runId: string
  readonly targetId: string
  readonly targetKind: ComputeTargetKind
  readonly runDir: string
  readonly pid?: number
  readonly supervisorPid?: number
  readonly processToken: string
  readonly tmuxSession?: string
  readonly remoteRunDir?: string
}

export interface ManagedRunRecord {
  readonly runId: string
  readonly objectId: string
  readonly topicId: string
  readonly targetId: string
  readonly label: string
  readonly role: ManagedRunRole
  readonly state: ManagedRunState
  readonly gpuCount: number
  readonly allocatedGpuIds: readonly number[]
  readonly command: ManagedRunCommand
  readonly params: Readonly<Record<string, string | number | boolean>>
  readonly seed?: number
  readonly assetIds: readonly string[]
  readonly protocolHash?: string
  readonly handle: ManagedRunHandle
  readonly exitCode?: number | null
  readonly errorTail?: string
  /**
   * Set when a start command was issued but its call never returned, so nobody knows whether the run exists.
   * While that is recent, a status check that finds no record at the target proves nothing: the start may
   * still be arriving, so the run must stay active and keep its quota.
   */
  readonly startOutcomeUnknownAt?: number
  readonly headlineMetrics?: Readonly<Record<string, number>>
  readonly syncedDraftRevision?: number
  readonly createdAt: number
  readonly updatedAt: number
  readonly finishedAt?: number
}

export interface ManagedRunMetricRow {
  readonly step: number
  readonly ts?: string
  readonly metrics: Readonly<Record<string, number>>
}

export interface ManagedRunLogsPage {
  readonly runId: string
  readonly stdoutTail: string
  readonly totalLines: number
  readonly metrics: readonly ManagedRunMetricRow[]
}

export interface ComputeGpuInfo {
  readonly index: number
  readonly name: string
  readonly memoryTotalMb: number
  readonly memoryFreeMb: number
  readonly utilizationPct: number
}

export interface ComputePreflightResult {
  readonly targetId: string
  readonly kind: ComputeTargetKind
  readonly reachable: boolean
  readonly hostname?: string
  readonly pythonVersion?: string
  readonly tmuxAvailable?: boolean
  readonly diskFreeHuman?: string
  readonly gpus: readonly ComputeGpuInfo[]
  readonly policy: ComputePolicy
  readonly activeReservedGpus: number
  readonly availableQuotaGpus: number
  /** Whitelisted secret env names currently resolvable from host env or DSH credentials (names only, never values). */
  readonly availableSecretEnvNames?: readonly string[]
  readonly note?: string
  readonly error?: string
}

export interface ComputeLaunchContext {
  readonly runId: string
  readonly objectId: string
  readonly target: ComputeTargetRecord
  readonly command: ManagedRunCommand
  readonly runDir: string
  readonly workDir: string
  readonly stagedFiles: readonly { readonly relPath: string; readonly absPath: string }[]
  readonly gpuCount: number
  readonly allocatedGpuIds: readonly number[]
  readonly walltimeMinutes: number
  readonly processToken: string
  readonly params: Readonly<Record<string, string | number | boolean>>
  readonly seed?: number
  /** Non-secret environment variables. */
  readonly env: Readonly<Record<string, string>>
  /** Whitelisted secret env values resolved just-in-time; never persisted to disk. */
  readonly secretEnv: Readonly<Record<string, string>>
}

export interface ComputeStatusResult {
  readonly state: ManagedRunState
  readonly pid?: number
  readonly supervisorPid?: number
  readonly exitCode?: number | null
  readonly errorTail?: string
  readonly headlineMetrics?: Readonly<Record<string, number>>
  readonly finishedAt?: number
  /**
   * True when the target holds no status record for this run at all, as opposed to a record that reports the
   * run as lost. A start command that is still on its way leaves no record either, so absence alone proves
   * nothing while a start outcome is unknown.
   */
  readonly absent?: boolean
}

/**
 * What a stop attempt achieved.
 *
 * `stopped` means the runner confirmed that nothing of the run is still executing, so the caller may record a
 * terminal state and release the GPU quota. A runner that cannot confirm this — because it has no way to probe
 * every process the run may have left behind, or because the processes did not exit in time — must return
 * `stopped: false` with a non-terminal `state`, and the run stays active with its quota reserved.
 * `lost` reports loss of tracking, not a confirmed stop. Only a status refresh settles an unconfirmed stop.
 */
export interface ComputeStopResult {
  readonly stopped: boolean
  /** No status record was found; a start command might still be in transit. */
  readonly absent?: boolean
  readonly state: ManagedRunState
  readonly note?: string
  /** The run's own exit facts, present when the runner observed a terminal state that the run wrote itself. */
  readonly exitCode?: number | null
  readonly errorTail?: string
  readonly finishedAt?: number
}

export interface ComputeRunner {
  readonly kind: ComputeTargetKind
  preflight(target: ComputeTargetRecord, signal?: AbortSignal): Promise<ComputePreflightResult>
  /**
   * Start the run. Reject only when nothing was started; once a start command may have reached the target,
   * resolve with a handle even if the caller cancelled, so the reservation is kept until a status check decides.
   * `markStartIssued` is called at the moment a start command goes out; after that a rejection means the outcome
   * is unknown and the caller must keep the reservation instead of failing the run.
   */
  launch(ctx: ComputeLaunchContext, signal?: AbortSignal, markStartIssued?: () => void): Promise<ManagedRunHandle>
  /**
   * Report what the target holds for this run. A status check that finds no record at all must set `absent`,
   * so the caller can tell it apart from a record that reports a lost run.
   */
  status(target: ComputeTargetRecord, handle: ManagedRunHandle, signal?: AbortSignal): Promise<ComputeStatusResult>
  logs(target: ComputeTargetRecord, handle: ManagedRunHandle, tailLines: number, signal?: AbortSignal): Promise<ManagedRunLogsPage>
  stop(target: ComputeTargetRecord, handle: ManagedRunHandle, signal?: AbortSignal): Promise<ComputeStopResult>
  /** Bounded transfer of finalized evidence files (e.g. summary.json, metrics.jsonl) to local destPath. */
  fetchArtifact(target: ComputeTargetRecord, handle: ManagedRunHandle, relPath: string, destPath: string, maxBytes: number, signal?: AbortSignal): Promise<{ readonly bytes: number }>
}

/**
 * L1 Cordis service interface exposed by @werden-science/dsh-experiment
 * so L1 Bridge and optional L3 plugins (e.g. @werden-science/dsh-compute-ssh)
 * interact with zero L1 -> L3 compile-time imports.
 */
export interface ExperimentRunnerService {
  registerRunner(runner: ComputeRunner): () => void
  listRunnerKinds(): readonly ComputeTargetKind[]
  listTargets(): readonly ComputeTargetRecord[]
  upsertTarget(input: ComputeTargetUpsertInput): ComputeTargetRecord
  preflightTarget(targetId: string, signal?: AbortSignal): Promise<ComputePreflightResult>
  listRuns(objectId: string): readonly ManagedRunRecord[]
  getRun(runId: string): ManagedRunRecord | undefined
  refreshRun(runId: string, signal?: AbortSignal): Promise<ManagedRunRecord>
  readRunLogs(runId: string, tailLines?: number, refresh?: boolean, signal?: AbortSignal): Promise<ManagedRunLogsPage>
  stopRun(runId: string, signal?: AbortSignal): Promise<ManagedRunRecord>
}

const FULL_LINE_SECRET_PATTERNS: readonly RegExp[] = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
  /\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35})\b/g,
  /\b(Bearer\s+)[A-Za-z0-9._~+/=-]{16,}\b/gi,
  /\b((?:api[_-]?key|secret|token|password|passwd)\s*[:=]\s*['"]?)[^\s'"]{8,}/gi,
]

/** Redact secrets across arbitrary-length text without truncating lines at 16 KiB. */
export function redactSecretsFullLine(text: string, literalSecrets: readonly string[] = []): string {
  let out = text
  for (const secret of literalSecrets) {
    if (secret && secret.length >= 6) out = out.replaceAll(secret, '[REDACTED]')
  }
  out = out.replace(FULL_LINE_SECRET_PATTERNS[0]!, '[REDACTED_PRIVATE_KEY]')
  out = out.replace(FULL_LINE_SECRET_PATTERNS[1]!, '[REDACTED_TOKEN]')
  out = out.replace(FULL_LINE_SECRET_PATTERNS[2]!, '$1[REDACTED_TOKEN]')
  out = out.replace(FULL_LINE_SECRET_PATTERNS[3]!, '$1[REDACTED]')
  return out
}
