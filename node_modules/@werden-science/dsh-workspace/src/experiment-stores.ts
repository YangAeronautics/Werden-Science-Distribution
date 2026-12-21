import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import {
  COMPUTE_TARGET_KINDS,
  EXTERNAL_ASSET_KINDS,
  MANAGED_RUN_ROLES,
  MANAGED_RUN_STATES,
  type ComputePolicy,
  type ComputeTargetKind,
  type ComputeTargetRecord,
  type ComputeTargetUpsertInput,
  type ExternalAssetKind,
  type ExternalAssetMetricSpec,
  type ExternalAssetRecord,
  type ExternalAssetUpsertInput,
  type ManagedRunHandle,
  type ManagedRunRecord,
  type ManagedRunState,
} from '@werden-science/dsh-contracts'
import { WorkspaceError, type Document } from './facts.ts'

const TARGET_ID_RE = /^[a-z0-9][a-z0-9_-]{0,48}$/i
const ASSET_ID_RE = /^[a-z0-9][a-z0-9_.:-]{0,80}$/i
const SSH_HOST_ALIAS_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
const RUN_ID_RE = /^[a-z0-9][a-z0-9_-]{0,64}$/i
const ENV_NAME_RE = /^[A-Z_][A-Z0-9_]{0,63}$/

function nonEmpty(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new WorkspaceError('INVALID_ARGS', `${label} 必须是非空字符串`)
  return value.trim()
}

function optionalText(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string') throw new WorkspaceError('INVALID_ARGS', '字段必须是字符串')
  const trimmed = value.trim()
  return trimmed || undefined
}

function slugAssetId(kind: ExternalAssetKind, name: string): string {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 36)
  const suffix = randomUUID().slice(0, 8)
  return `asset-${kind}-${base || 'item'}-${suffix}`
}

function validateMetrics(raw: readonly ExternalAssetMetricSpec[] | undefined): readonly ExternalAssetMetricSpec[] {
  if (!raw) return []
  return raw.map(item => {
    const name = nonEmpty(item.name, 'metric.name')
    const direction = item.direction === 'higher_better' || item.direction === 'lower_better' || item.direction === 'neutral'
      ? item.direction
      : 'neutral'
    const unit = optionalText(item.unit)
    const note = optionalText(item.note)
    return {
      name,
      direction,
      ...(unit ? { unit } : {}),
      ...(note ? { note } : {}),
    }
  })
}

function validatePathsByTarget(raw: Readonly<Record<string, string>> | undefined): Readonly<Record<string, string>> {
  if (!raw) return {}
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(raw)) {
    const k = key.trim()
    const v = typeof value === 'string' ? value.trim() : ''
    if (!k || !v) continue
    if (!TARGET_ID_RE.test(k)) throw new WorkspaceError('INVALID_ARGS', `非法的算力节点键：${k}`)
    out[k] = v
  }
  return out
}

function validatePolicy(raw: ComputePolicy): ComputePolicy {
  if (!raw || typeof raw !== 'object') throw new WorkspaceError('INVALID_ARGS', 'policy 必须是对象')
  const maxGpus = Number(raw.maxGpus)
  if (!Number.isInteger(maxGpus) || maxGpus < 0 || maxGpus > 64) {
    throw new WorkspaceError('INVALID_ARGS', 'policy.maxGpus 必须是 0–64 的整数')
  }
  const maxWalltimeMinutes = Number(raw.maxWalltimeMinutes)
  if (!Number.isFinite(maxWalltimeMinutes) || maxWalltimeMinutes <= 0 || maxWalltimeMinutes > 7 * 24 * 60) {
    throw new WorkspaceError('INVALID_ARGS', 'policy.maxWalltimeMinutes 必须在 1–10080 分钟之间')
  }
  const allowedWorkDirs = Array.isArray(raw.allowedWorkDirs)
    ? [...new Set(raw.allowedWorkDirs.map(x => String(x).trim()).filter(Boolean))]
    : []
  if (!allowedWorkDirs.length) {
    throw new WorkspaceError('INVALID_ARGS', 'policy.allowedWorkDirs 至少需要一个允许写入目录')
  }
  const allowedGpuIds = raw.allowedGpuIds === undefined
    ? undefined
    : [...new Set(raw.allowedGpuIds.map(n => {
        const v = Number(n)
        if (!Number.isInteger(v) || v < 0 || v > 64) throw new WorkspaceError('INVALID_ARGS', `非法 GPU ID：${String(n)}`)
        return v
      }))]
  const readOnlyPaths = raw.readOnlyPaths === undefined
    ? undefined
    : [...new Set(raw.readOnlyPaths.map(x => String(x).trim()).filter(Boolean))]
  const forbiddenPatterns = raw.forbiddenPatterns === undefined
    ? undefined
    : [...new Set(raw.forbiddenPatterns.map(x => String(x).trim()).filter(Boolean))]
  const allowedSecretEnvNames = raw.allowedSecretEnvNames === undefined
    ? undefined
    : [...new Set(raw.allowedSecretEnvNames.map(x => {
        const name = String(x).trim()
        if (!ENV_NAME_RE.test(name)) throw new WorkspaceError('INVALID_ARGS', `非法环境变量名：${name}`)
        return name
      }))]
  const notes = optionalText(raw.notes)
  return {
    maxGpus,
    ...(allowedGpuIds ? { allowedGpuIds } : {}),
    allowedWorkDirs,
    ...(readOnlyPaths?.length ? { readOnlyPaths } : {}),
    maxWalltimeMinutes,
    ...(forbiddenPatterns?.length ? { forbiddenPatterns } : {}),
    ...(allowedSecretEnvNames?.length ? { allowedSecretEnvNames } : {}),
    ...(notes ? { notes } : {}),
  }
}

export const experimentStoresSchema = `
CREATE TABLE IF NOT EXISTS external_assets (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK(kind IN ('model','benchmark')),
  name TEXT NOT NULL,
  doc TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_external_assets_kind ON external_assets(kind, updated_at DESC);

CREATE TABLE IF NOT EXISTS compute_targets (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK(kind IN ('local','ssh')),
  doc TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS managed_runs (
  run_id TEXT PRIMARY KEY,
  object_id TEXT NOT NULL,
  topic_id TEXT NOT NULL,
  target_id TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('queued','running','completed','failed','stopped','lost')),
  gpu_count INTEGER NOT NULL DEFAULT 0,
  doc TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_managed_runs_object ON managed_runs(object_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_managed_runs_target_state ON managed_runs(target_id, state);
`

export class SqlExternalAssetStore {
  readonly #db: DatabaseSync

  constructor(
    db: DatabaseSync,
    private readonly transaction: <T>(body: () => T) => T,
    private readonly emitEvent?: (type: string, payload: Document) => void,
  ) {
    this.#db = db
    this.#db.exec(experimentStoresSchema)
  }

  list(filter?: { kind?: ExternalAssetKind; query?: string; tag?: string }): ExternalAssetRecord[] {
    const rows = filter?.kind
      ? this.#db.prepare('SELECT doc FROM external_assets WHERE kind=? ORDER BY updated_at DESC').all(filter.kind) as { doc: string }[]
      : this.#db.prepare('SELECT doc FROM external_assets ORDER BY updated_at DESC').all() as { doc: string }[]
    const q = filter?.query?.trim().toLowerCase()
    const tag = filter?.tag?.trim().toLowerCase()
    const parsed = rows.map(r => JSON.parse(r.doc) as ExternalAssetRecord)
    return parsed.filter(item => {
      if (tag && !item.tags.some(t => t.toLowerCase() === tag)) return false
      if (!q) return true
      const haystack = [
        item.id, item.name, item.orgOrAuthors, item.summary, item.sourceUrl, item.paperRef, item.caveats,
        ...item.tags, ...item.officialMetrics.map(m => m.name),
      ].filter(Boolean).join(' ').toLowerCase()
      return haystack.includes(q)
    })
  }

  get(id: string): ExternalAssetRecord | undefined {
    const row = this.#db.prepare('SELECT doc FROM external_assets WHERE id=?').get(id) as { doc: string } | undefined
    return row ? (JSON.parse(row.doc) as ExternalAssetRecord) : undefined
  }

  upsert(input: ExternalAssetUpsertInput): ExternalAssetRecord {
    if (!EXTERNAL_ASSET_KINDS.includes(input.kind)) {
      throw new WorkspaceError('INVALID_ARGS', `未知资产类型：${String(input.kind)}`)
    }
    const name = nonEmpty(input.name, 'name')
    const summary = nonEmpty(input.summary, 'summary')
    const id = input.id?.trim() || slugAssetId(input.kind, name)
    if (!ASSET_ID_RE.test(id)) throw new WorkspaceError('INVALID_ARGS', `非法资产 ID：${id}`)
    const now = Date.now()
    return this.transaction(() => {
      const existing = this.get(id)
      const orgOrAuthors = optionalText(input.orgOrAuthors) ?? existing?.orgOrAuthors
      const releasedYm = optionalText(input.releasedYm) ?? existing?.releasedYm
      const sourceUrl = optionalText(input.sourceUrl) ?? existing?.sourceUrl
      const paperRef = optionalText(input.paperRef) ?? existing?.paperRef
      const caveats = optionalText(input.caveats) ?? existing?.caveats
      const officialMetrics = input.officialMetrics !== undefined
        ? validateMetrics(input.officialMetrics)
        : (existing?.officialMetrics ?? [])
      const pathsByTarget = input.pathsByTarget !== undefined
        ? { ...(existing?.pathsByTarget ?? {}), ...validatePathsByTarget(input.pathsByTarget) }
        : (existing?.pathsByTarget ?? {})
      const tags = input.tags !== undefined
        ? [...new Set(input.tags.map(t => String(t).trim()).filter(Boolean))]
        : (existing?.tags ?? [])
      const record: ExternalAssetRecord = {
        id,
        kind: input.kind,
        name,
        ...(orgOrAuthors ? { orgOrAuthors } : {}),
        ...(releasedYm ? { releasedYm } : {}),
        summary,
        ...(sourceUrl ? { sourceUrl } : {}),
        ...(paperRef ? { paperRef } : {}),
        officialMetrics,
        ...(caveats ? { caveats } : {}),
        pathsByTarget,
        tags,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      }
      this.#db.prepare(
        'INSERT INTO external_assets(id,kind,name,doc,updated_at) VALUES (?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET kind=excluded.kind,name=excluded.name,doc=excluded.doc,updated_at=excluded.updated_at',
      ).run(record.id, record.kind, record.name, JSON.stringify(record), now)
      this.emitEvent?.('external-asset-upserted', { id: record.id, kind: record.kind, name: record.name })
      return record
    })
  }

  remove(id: string): boolean {
    return this.transaction(() => {
      const res = this.#db.prepare('DELETE FROM external_assets WHERE id=?').run(id)
      return Number(res.changes) > 0
    })
  }
}

export class SqlComputeTargetStore {
  readonly #db: DatabaseSync

  constructor(
    db: DatabaseSync,
    private readonly defaultLocalRunRoot: string,
    private readonly transaction: <T>(body: () => T) => T,
    private readonly emitEvent?: (type: string, payload: Document) => void,
  ) {
    this.#db = db
    this.#db.exec(experimentStoresSchema)
    this.ensureDefaultLocal()
  }

  private ensureDefaultLocal() {
    const existing = this.get('local')
    if (existing) return
    const now = Date.now()
    const local: ComputeTargetRecord = {
      id: 'local',
      label: '本机算力（默认）',
      kind: 'local',
      pythonBin: process.platform === 'win32' ? 'python' : 'python3',
      policy: {
        maxGpus: 1,
        allowedWorkDirs: [this.defaultLocalRunRoot],
        maxWalltimeMinutes: 120,
        allowedSecretEnvNames: ['DEEPSEEK_API_KEY', 'OPENAI_API_KEY'],
        notes: '默认本机受管运行节点，单次最多 1 卡，产物落于受管运行目录。',
      },
      updatedAt: now,
    }
    this.#db.prepare('INSERT OR IGNORE INTO compute_targets(id,kind,doc,updated_at) VALUES (?,?,?,?)')
      .run(local.id, local.kind, JSON.stringify(local), now)
  }

  list(): ComputeTargetRecord[] {
    const rows = this.#db.prepare('SELECT doc FROM compute_targets ORDER BY CASE WHEN id=\'local\' THEN 0 ELSE 1 END, id ASC').all() as { doc: string }[]
    return rows.map(r => JSON.parse(r.doc) as ComputeTargetRecord)
  }

  get(id: string): ComputeTargetRecord | undefined {
    const row = this.#db.prepare('SELECT doc FROM compute_targets WHERE id=?').get(id) as { doc: string } | undefined
    return row ? (JSON.parse(row.doc) as ComputeTargetRecord) : undefined
  }

  upsert(input: ComputeTargetUpsertInput): ComputeTargetRecord {
    const id = nonEmpty(input.id, 'id')
    if (!TARGET_ID_RE.test(id)) throw new WorkspaceError('INVALID_ARGS', `非法算力节点 ID：${id}`)
    const label = nonEmpty(input.label, 'label')
    if (!COMPUTE_TARGET_KINDS.includes(input.kind as ComputeTargetKind)) {
      throw new WorkspaceError('INVALID_ARGS', `不支持的算力节点类型：${String(input.kind)}`)
    }
    const hostAlias = optionalText(input.hostAlias)
    const remoteBaseDir = optionalText(input.remoteBaseDir)
    const pythonBin = optionalText(input.pythonBin)
    if (input.kind === 'ssh') {
      if (!hostAlias || !SSH_HOST_ALIAS_RE.test(hostAlias)) {
        throw new WorkspaceError('INVALID_ARGS', 'SSH 节点必须提供合法的 ~/.ssh/config Host 别名（仅限字母数字._-，不可含前导-）')
      }
      if (!remoteBaseDir || !remoteBaseDir.startsWith('/') || remoteBaseDir.includes('..')) {
        throw new WorkspaceError('INVALID_ARGS', 'SSH 节点必须提供合法的 Linux 绝对路径 remoteBaseDir')
      }
    }
    const policy = validatePolicy(input.policy)
    const now = Date.now()
    const record: ComputeTargetRecord = {
      id,
      label,
      kind: input.kind,
      ...(hostAlias ? { hostAlias } : {}),
      ...(remoteBaseDir ? { remoteBaseDir } : {}),
      ...(pythonBin ? { pythonBin } : {}),
      policy,
      updatedAt: now,
    }
    return this.transaction(() => {
      this.#db.prepare(
        'INSERT INTO compute_targets(id,kind,doc,updated_at) VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET kind=excluded.kind,doc=excluded.doc,updated_at=excluded.updated_at',
      ).run(record.id, record.kind, JSON.stringify(record), now)
      this.emitEvent?.('compute-target-upserted', { id: record.id, kind: record.kind, maxGpus: record.policy.maxGpus })
      return record
    })
  }

  remove(id: string): boolean {
    if (id === 'local') throw new WorkspaceError('INVALID_ARGS', '不能删除默认本机节点 local')
    return this.transaction(() => {
      const res = this.#db.prepare('DELETE FROM compute_targets WHERE id=?').run(id)
      return Number(res.changes) > 0
    })
  }
}

export interface ManagedRunPatch {
  readonly state?: ManagedRunState
  readonly allocatedGpuIds?: readonly number[]
  readonly handle?: ManagedRunHandle
  readonly exitCode?: number | null
  /** `null` clears an explanation that no longer applies (for example "still executing" once the run settled). */
  readonly errorTail?: string | null
  readonly headlineMetrics?: Readonly<Record<string, number>>
  readonly syncedDraftRevision?: number
  readonly finishedAt?: number
  /** `null` clears the marker; a number stamps when the start outcome became unknown. */
  readonly startOutcomeUnknownAt?: number | null
}

export class SqlManagedRunStore {
  readonly #db: DatabaseSync

  constructor(
    db: DatabaseSync,
    private readonly transaction: <T>(body: () => T) => T,
    private readonly emitEvent?: (type: string, payload: Document) => void,
  ) {
    this.#db = db
    this.#db.exec(experimentStoresSchema)
  }

  get(runId: string): ManagedRunRecord | undefined {
    const row = this.#db.prepare('SELECT doc FROM managed_runs WHERE run_id=?').get(runId) as { doc: string } | undefined
    return row ? (JSON.parse(row.doc) as ManagedRunRecord) : undefined
  }

  listByObject(objectId: string): ManagedRunRecord[] {
    const rows = this.#db.prepare('SELECT doc FROM managed_runs WHERE object_id=? ORDER BY created_at DESC').all(objectId) as { doc: string }[]
    return rows.map(r => JSON.parse(r.doc) as ManagedRunRecord)
  }

  listActiveByTarget(targetId: string): ManagedRunRecord[] {
    const rows = this.#db.prepare(
      "SELECT doc FROM managed_runs WHERE target_id=? AND state IN ('queued','running') ORDER BY created_at ASC",
    ).all(targetId) as { doc: string }[]
    return rows.map(r => JSON.parse(r.doc) as ManagedRunRecord)
  }

  activeReservedGpus(targetId: string): number {
    const row = this.#db.prepare(
      "SELECT coalesce(sum(gpu_count), 0) AS total FROM managed_runs WHERE target_id=? AND state IN ('queued','running')",
    ).get(targetId) as { total: number } | undefined
    return Number(row?.total ?? 0)
  }

  activeAllocatedGpuIds(targetId: string): number[] {
    const active = this.listActiveByTarget(targetId)
    const ids = new Set<number>()
    for (const run of active) {
      for (const gpu of run.allocatedGpuIds) ids.add(gpu)
    }
    return [...ids].sort((a, b) => a - b)
  }

  /**
   * Atomically verify target-wide aggregate GPU quota and insert the run record.
   * Prevents concurrent 1-GPU launches from breaching maxGpus=1 on a shared host.
   */
  reserveRun(record: ManagedRunRecord, maxGpus: number): ManagedRunRecord {
    if (!RUN_ID_RE.test(record.runId)) throw new WorkspaceError('INVALID_ARGS', `非法 runId：${record.runId}`)
    if (!MANAGED_RUN_ROLES.includes(record.role)) throw new WorkspaceError('INVALID_ARGS', `非法 role：${String(record.role)}`)
    if (!MANAGED_RUN_STATES.includes(record.state)) throw new WorkspaceError('INVALID_ARGS', `非法 state：${String(record.state)}`)
    return this.transaction(() => {
      if (this.get(record.runId)) {
        throw new WorkspaceError('RUN_ALREADY_EXISTS', `运行记录 ${record.runId} 已存在，禁止覆写历史运行`)
      }
      const reserved = this.activeReservedGpus(record.targetId)
      if (reserved + record.gpuCount > maxGpus) {
        throw new WorkspaceError(
          'POLICY_GPU_QUOTA_BUSY',
          `算力节点 ${record.targetId} 当前已占用 ${reserved} 张 GPU，本次申请 ${record.gpuCount} 张将超过配额上限 ${maxGpus} 张。请等待在跑任务结束或降低申请卡数。`,
        )
      }
      const heldIds = new Set(this.activeAllocatedGpuIds(record.targetId))
      for (const id of record.allocatedGpuIds) {
        if (heldIds.has(id)) {
          throw new WorkspaceError('POLICY_GPU_QUOTA_BUSY', `GPU #${id} 已被其他在跑受管任务占用，请重新探测空卡。`)
        }
      }
      this.#db.prepare(
        'INSERT INTO managed_runs(run_id,object_id,topic_id,target_id,state,gpu_count,doc,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)',
      ).run(
        record.runId,
        record.objectId,
        record.topicId,
        record.targetId,
        record.state,
        record.gpuCount,
        JSON.stringify(record),
        record.createdAt,
        record.updatedAt,
      )
      this.emitEvent?.('managed-run-updated', {
        runId: record.runId,
        objectId: record.objectId,
        targetId: record.targetId,
        state: record.state,
      })
      return record
    })
  }

  update(runId: string, patch: ManagedRunPatch): ManagedRunRecord {
    return this.transaction(() => {
      const existing = this.get(runId)
      if (!existing) throw new WorkspaceError('RUN_NOT_FOUND', `未找到运行记录：${runId}`)
      const nextState = patch.state ?? existing.state
      if (!MANAGED_RUN_STATES.includes(nextState)) throw new WorkspaceError('INVALID_ARGS', `非法状态：${String(nextState)}`)
      const now = Date.now()
      // `null` clears the field; a value sets it; anything else keeps whatever the record already carries.
      const { startOutcomeUnknownAt: nextUnknownAt, errorTail: nextErrorTail, ...rest } = patch
      const { startOutcomeUnknownAt: existingUnknownAt, errorTail: existingErrorTail, ...existingRest } = existing
      const carriedUnknownAt = nextUnknownAt === null ? undefined : (nextUnknownAt ?? existingUnknownAt)
      const carriedErrorTail = nextErrorTail === null ? undefined : (nextErrorTail ?? existingErrorTail)
      const updated: ManagedRunRecord = {
        ...existingRest,
        state: nextState,
        allocatedGpuIds: rest.allocatedGpuIds ?? existing.allocatedGpuIds,
        handle: rest.handle ?? existing.handle,
        ...(rest.exitCode !== undefined ? { exitCode: rest.exitCode } : existing.exitCode !== undefined ? { exitCode: existing.exitCode } : {}),
        ...(carriedErrorTail !== undefined ? { errorTail: carriedErrorTail } : {}),
        ...(rest.headlineMetrics !== undefined ? { headlineMetrics: rest.headlineMetrics } : existing.headlineMetrics !== undefined ? { headlineMetrics: existing.headlineMetrics } : {}),
        ...(rest.syncedDraftRevision !== undefined ? { syncedDraftRevision: rest.syncedDraftRevision } : existing.syncedDraftRevision !== undefined ? { syncedDraftRevision: existing.syncedDraftRevision } : {}),
        ...(rest.finishedAt !== undefined ? { finishedAt: rest.finishedAt } : existing.finishedAt !== undefined ? { finishedAt: existing.finishedAt } : {}),
        ...(carriedUnknownAt !== undefined ? { startOutcomeUnknownAt: carriedUnknownAt } : {}),
        updatedAt: now,
      }
      this.#db.prepare('UPDATE managed_runs SET state=?,doc=?,updated_at=? WHERE run_id=?')
        .run(updated.state, JSON.stringify(updated), now, runId)
      this.emitEvent?.('managed-run-updated', {
        runId: updated.runId,
        objectId: updated.objectId,
        targetId: updated.targetId,
        state: updated.state,
      })
      return updated
    })
  }
}
