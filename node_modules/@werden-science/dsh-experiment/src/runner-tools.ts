import type { Context } from '@deepseek-ai/cordis'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { defineTool, ToolArgsError } from '@deepseek-ai/dsh-tools'
import {
  EXTERNAL_ASSET_KINDS,
  MANAGED_RUN_ROLES,
  type ExternalAssetKind,
  type ExternalAssetMetricSpec,
  type ManagedRunRole,
  type SessionContextBinding,
} from '@werden-science/dsh-contracts'
import { turnProvenance, type ContextContributor } from '@werden-science/dsh-agents'
import type { ManagedRunService } from './run-service.ts'

const asJson = (v: unknown): Record<string, never> => JSON.parse(JSON.stringify(v))

const ASSET_WRITER_BASES = new Set([
  'werden-supervisor', 'werden-literature', 'werden-ideation', 'werden-experiment',
])
const RUN_READER_BASES = new Set([
  'werden-supervisor', 'werden-experiment', 'werden-figures', 'werden-audit-referee',
])

function resolveBasePreset(ctx: Context, sessionId: string | undefined) {
  if (!sessionId) return undefined
  const ws = ctx.werdenWorkspace
  const binding = ws.getBinding(sessionId)
  if (!binding || binding.state === 'pending' || binding.state === 'archived') return undefined
  const topic = ws.topicOfSession(binding.sessionId)
  if (!topic) return undefined
  const spec = ws.agents.get(binding.presetId, binding.agentRevision)
  if (!spec || spec.archived || ws.agents.get(binding.presetId)?.archived !== false) return undefined
  const base = spec.baseBuiltinId ?? binding.presetId
  return { binding, spec, base, topic }
}

function requireExperimentScope(ctx: Context, sessionId: string | undefined, objectId: string) {
  const resolved = resolveBasePreset(ctx, sessionId)
  if (!resolved || resolved.base !== 'werden-experiment') {
    throw new ToolArgsError(['仅授权实验设计分身（werden-experiment）执行受管实验操作'])
  }
  const placement = ctx.werdenWorkspace.objectDetailPlacement(objectId, resolved.binding.topicId)
  if (!placement || placement.role !== 'primary' || placement.kind !== 'experiment') {
    throw new ToolArgsError(['objectId 必须是当前课题的活跃主实验对象'])
  }
  return resolved
}

function requireReadableExperimentObject(ctx: Context, sessionId: string | undefined, objectId: string) {
  const resolved = resolveBasePreset(ctx, sessionId)
  if (!resolved || !RUN_READER_BASES.has(resolved.base)) {
    throw new ToolArgsError(['当前角色无权查看受管实验运行记录'])
  }
  const placement = ctx.werdenWorkspace.objectDetailPlacement(objectId, resolved.binding.topicId)
  if (!placement || placement.kind !== 'experiment') {
    throw new ToolArgsError(['objectId 必须是当前课题的实验对象'])
  }
  return resolved
}

function jsonOut() {
  return {
    schema: { type: 'object', additionalProperties: true } as const,
    render: (_: unknown, v: unknown) => [{ type: 'text' as const, text: JSON.stringify(v) }],
  }
}

export function experimentExecutionTools(ctx: Context, service: ManagedRunService) {
  const preflight = defineTool({
    name: 'werden_run_preflight',
    description: '检查指定算力节点（local 或已配置 SSH 节点如 algolab）的连通性、GPU 空闲显存、Python 环境、目录权限与当前配额余量。',
    parameters: {
      targetId: { type: 'string', description: '算力节点 ID，默认 local（如 algolab）。' },
    },
    output: jsonOut(),
    async execute({ targetId }, exec) {
      exec.signal.throwIfAborted()
      const resolved = resolveBasePreset(ctx, exec.agent?.id)
      if (!resolved || resolved.base !== 'werden-experiment') {
        throw new ToolArgsError(['仅实验设计分身可执行算力预检'])
      }
      const res = await service.preflightTarget(typeof targetId === 'string' && targetId.trim() ? targetId.trim() : 'local', exec.signal)
      return asJson(res)
    },
  })

  const launch = defineTool({
    name: 'werden_run_launch',
    description: '按结构化参数在目标算力节点拉起持久化受管实验运行（自动执行 GPU 总配额/目录白名单/安全策略硬拦截，输出落盘至受管运行目录，支持断线与重启接管）。',
    parameters: {
      objectId: { type: 'string', required: true, description: '当前课题主实验对象 ID。' },
      targetId: { type: 'string', description: '算力节点 ID，默认 local（如 algolab）。' },
      runId: { type: 'string', description: '可选自定义唯一运行编号（仅限字母数字-_），不可覆写历史 run。' },
      label: { type: 'string', required: true, description: '可读运行名称（如 baseline-seed42 / variant-ablation）。' },
      role: { type: 'string', required: true, enum: [...MANAGED_RUN_ROLES], description: '运行角色。' },
      executable: { type: 'string', required: true, description: '结构化可执行文件名或路径（如 python / python3 / torchrun / node；禁止裸 sh/bash/pwsh）。' },
      args: { type: 'array', items: { type: 'string' }, description: '命令行参数数组。' },
      scriptPath: { type: 'string', description: '实验对象 draft/ 下的脚本相对路径（将自动 staging 并同步到远端运行目录）。' },
      stageFiles: { type: 'array', items: { type: 'string' }, description: '可选：同步随行的其他 draft/ 相对路径文件。' },
      gpuCount: { type: 'integer', description: '申请 GPU 数量（默认 0=CPU-only；严格受节点 maxGpus 总配额限制）。' },
      requestedGpuIds: { type: 'array', items: { type: 'integer' }, description: '可选：显式指定 GPU 编号（不填则自动选最空闲的卡）。' },
      walltimeMinutes: { type: 'integer', description: '单次最大运行时长（分钟），不可超节点上限。' },
      params: { type: 'object', additionalProperties: true, description: '结构化超参键值对（标量），将通过 WERDEN_PARAMS_JSON 注入脚本并写入 config.json。' },
      seed: { type: 'integer', description: '随机种子（通过 WERDEN_SEED 注入）。' },
      assetIds: { type: 'array', items: { type: 'string' }, description: '引用的公共素材库模型/Benchmark 资产 ID 列表。' },
      env: { type: 'object', additionalProperties: true, description: '非敏感环境变量键值对。' },
      secretEnvNames: { type: 'array', items: { type: 'string' }, description: '仅按名称声明需从宿主环境透传的白名单密钥变量（如 ["DEEPSEEK_API_KEY"]），绝不落盘。' },
    },
    output: jsonOut(),
    async execute(args, exec) {
      exec.signal.throwIfAborted()
      const objectId = String(args.objectId)
      const resolved = requireExperimentScope(ctx, exec.agent?.id, objectId)
      const params: Record<string, string | number | boolean> = {}
      if (args.params && typeof args.params === 'object') {
        for (const [k, v] of Object.entries(args.params as Record<string, unknown>)) {
          if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') params[k] = v
        }
      }
      const env: Record<string, string> = {}
      if (args.env && typeof args.env === 'object') {
        for (const [k, v] of Object.entries(args.env as Record<string, unknown>)) {
          if (typeof v === 'string') env[k] = v
        }
      }
      const record = await service.launchRun({
        objectId,
        topicId: resolved.binding.topicId,
        ...(typeof args.targetId === 'string' && args.targetId.trim() ? { targetId: args.targetId.trim() } : {}),
        ...(typeof args.runId === 'string' && args.runId.trim() ? { runId: args.runId.trim() } : {}),
        label: String(args.label),
        role: args.role as ManagedRunRole,
        command: {
          executable: String(args.executable),
          args: Array.isArray(args.args) ? args.args.map(String) : [],
          ...(typeof args.scriptPath === 'string' && args.scriptPath.trim() ? { scriptPath: args.scriptPath.trim() } : {}),
          ...(Array.isArray(args.stageFiles) ? { stageFiles: args.stageFiles.map(String) } : {}),
        },
        ...(typeof args.gpuCount === 'number' ? { gpuCount: args.gpuCount } : {}),
        ...(Array.isArray(args.requestedGpuIds) ? { requestedGpuIds: args.requestedGpuIds.map(Number) } : {}),
        ...(typeof args.walltimeMinutes === 'number' ? { walltimeMinutes: args.walltimeMinutes } : {}),
        params,
        ...(typeof args.seed === 'number' ? { seed: args.seed } : {}),
        ...(Array.isArray(args.assetIds) ? { assetIds: args.assetIds.map(String) } : {}),
        env,
        ...(Array.isArray(args.secretEnvNames) ? { secretEnvNames: args.secretEnvNames.map(String) } : {}),
      }, exec.signal)
      return asJson({ run: record })
    },
  })

  const stop = defineTool({
    name: 'werden_run_stop',
    description: '优雅终止指定受管实验运行（先核验进程令牌防误杀，终止后立即释放该任务占用的 GPU 配额）。',
    parameters: {
      objectId: { type: 'string', required: true },
      runId: { type: 'string', required: true },
    },
    output: jsonOut(),
    async execute({ objectId, runId }, exec) {
      exec.signal.throwIfAborted()
      requireExperimentScope(ctx, exec.agent?.id, String(objectId))
      const existing = service.getRun(String(runId))
      if (!existing || existing.objectId !== String(objectId)) {
        throw new HarnessError(`运行 ${String(runId)} 不属于实验对象 ${String(objectId)}`, 'RUN_NOT_FOUND')
      }
      const updated = await service.stopRun(String(runId), exec.signal)
      return asJson({ run: updated })
    },
  })

  const syncEvidence = defineTool({
    name: 'werden_run_sync_evidence',
    description: '将已结束的受管运行产物（config/summary/metrics.csv）有界拉回 draft/results/ 并幂等写入 ExperimentDocument（record_run + register_result_table），供后续证据链主张与科研绘图使用。',
    parameters: {
      objectId: { type: 'string', required: true },
      runId: { type: 'string', required: true },
      expectedDraftRevision: { type: 'integer', required: true, description: '当前实验对象的最新 draftRevision（乐观锁校验）。' },
      tableTitle: { type: 'string', description: '可选：结果表标题。' },
      extraArtifacts: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            label: { type: 'string', required: true },
            relPath: { type: 'string', required: true },
          },
        },
        description: '可选：额外需拉回入证的轻量产物相对路径（相对运行目录，单文件 <= 1.5MB）。',
      },
    },
    output: jsonOut(),
    async execute(args, exec) {
      exec.signal.throwIfAborted()
      const objectId = String(args.objectId)
      const resolved = requireExperimentScope(ctx, exec.agent?.id, objectId)
      const extras = Array.isArray(args.extraArtifacts)
        ? (args.extraArtifacts as Array<{ label?: unknown; relPath?: unknown }>)
            .filter(item => typeof item?.label === 'string' && typeof item?.relPath === 'string')
            .map(item => ({ label: String(item.label), relPath: String(item.relPath) }))
        : undefined
      const res = await service.syncRunToEvidence({
        objectId,
        runId: String(args.runId),
        expectedDraftRevision: Number(args.expectedDraftRevision),
        provenance: turnProvenance(resolved.binding, exec),
        verify: () => { requireExperimentScope(ctx, exec.agent?.id, objectId) },
        ...(typeof args.tableTitle === 'string' && args.tableTitle.trim() ? { tableTitle: args.tableTitle.trim() } : {}),
        ...(extras?.length ? { extraArtifacts: extras } : {}),
      }, exec.signal)
      return asJson(res)
    },
  })

  return [preflight, launch, stop, syncEvidence]
}

export function createExperimentAssetsAndRunsContributor(ctx: Context, service: ManagedRunService): ContextContributor {
  const ws = ctx.werdenWorkspace

  const assetListTool = defineTool({
    name: 'werden_asset_list',
    description: '查询公共素材库中的外部模型卡（model）与基准卡（benchmark），支持按类型/关键词/标签筛选。',
    parameters: {
      kind: { type: 'string', enum: [...EXTERNAL_ASSET_KINDS], description: '可选：model 或 benchmark。' },
      query: { type: 'string', description: '可选：关键词搜索。' },
      tag: { type: 'string', description: '可选：标签过滤。' },
    },
    output: jsonOut(),
    async execute({ kind, query, tag }, exec) {
      exec.signal.throwIfAborted()
      if (!resolveBasePreset(ctx, exec.agent?.id)) throw new ToolArgsError(['需要活跃的科研会话'])
      const assets = ws.externalAssets.list({
        ...(kind === 'model' || kind === 'benchmark' ? { kind } : {}),
        ...(typeof query === 'string' && query.trim() ? { query: query.trim() } : {}),
        ...(typeof tag === 'string' && tag.trim() ? { tag: tag.trim() } : {}),
      })
      return asJson({ total: assets.length, assets })
    },
  })

  const assetGetTool = defineTool({
    name: 'werden_asset_get',
    description: '按 ID 读取公共素材库中某张模型卡或 Benchmark 卡的完整信息（含各算力节点的本地缓存路径与官方口径）。',
    parameters: {
      assetId: { type: 'string', required: true },
    },
    output: jsonOut(),
    async execute({ assetId }, exec) {
      exec.signal.throwIfAborted()
      if (!resolveBasePreset(ctx, exec.agent?.id)) throw new ToolArgsError(['需要活跃的科研会话'])
      const asset = ws.externalAssets.get(String(assetId))
      if (!asset) throw new HarnessError(`未找到公共资产：${String(assetId)}`, 'ASSET_NOT_FOUND')
      return asJson({ asset })
    },
  })

  const assetUpsertTool = defineTool({
    name: 'werden_asset_upsert',
    description: '向公共素材库登记或更新外部模型卡（model）或基准卡（benchmark），包含官网/论文核验结论、官方指标、已知局限与各算力节点的路径映射。',
    parameters: {
      id: { type: 'string', description: '可选：稳定 ID（不传则自动生成；更新已有资产时传原 ID）。' },
      kind: { type: 'string', required: true, enum: [...EXTERNAL_ASSET_KINDS] },
      name: { type: 'string', required: true },
      orgOrAuthors: { type: 'string' },
      releasedYm: { type: 'string', description: '发布年月，如 2026-11。' },
      summary: { type: 'string', required: true, description: '简明用途与核心特征。' },
      sourceUrl: { type: 'string' },
      paperRef: { type: 'string', description: 'arXiv / DOI 或论文库 paperId。' },
      officialMetrics: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            name: { type: 'string', required: true },
            direction: { type: 'string', enum: ['higher_better', 'lower_better', 'neutral'] },
            unit: { type: 'string' },
            note: { type: 'string' },
          },
        },
      },
      caveats: { type: 'string', description: '已知局限/坑点或不可直接部署原因。' },
      pathsByTarget: { type: 'object', additionalProperties: true, description: '按算力节点 ID 映射本地路径，如 {"algolab": "/wzw/..."}。' },
      tags: { type: 'array', items: { type: 'string' } },
    },
    output: jsonOut(),
    async execute(args, exec) {
      exec.signal.throwIfAborted()
      const resolved = resolveBasePreset(ctx, exec.agent?.id)
      if (!resolved || !ASSET_WRITER_BASES.has(resolved.base)) {
        throw new ToolArgsError(['仅总控、文献、构想与实验分身可登记公共模型/基准资产'])
      }
      const paths: Record<string, string> = {}
      if (args.pathsByTarget && typeof args.pathsByTarget === 'object') {
        for (const [k, v] of Object.entries(args.pathsByTarget as Record<string, unknown>)) {
          if (typeof v === 'string' && v.trim()) paths[k] = v.trim()
        }
      }
      const metrics = Array.isArray(args.officialMetrics)
        ? (args.officialMetrics as ExternalAssetMetricSpec[])
        : undefined
      const asset = ws.externalAssets.upsert({
        ...(typeof args.id === 'string' && args.id.trim() ? { id: args.id.trim() } : {}),
        kind: args.kind as ExternalAssetKind,
        name: String(args.name),
        ...(typeof args.orgOrAuthors === 'string' ? { orgOrAuthors: args.orgOrAuthors } : {}),
        ...(typeof args.releasedYm === 'string' ? { releasedYm: args.releasedYm } : {}),
        summary: String(args.summary),
        ...(typeof args.sourceUrl === 'string' ? { sourceUrl: args.sourceUrl } : {}),
        ...(typeof args.paperRef === 'string' ? { paperRef: args.paperRef } : {}),
        ...(metrics ? { officialMetrics: metrics } : {}),
        ...(typeof args.caveats === 'string' ? { caveats: args.caveats } : {}),
        ...(Object.keys(paths).length ? { pathsByTarget: paths } : {}),
        ...(Array.isArray(args.tags) ? { tags: args.tags.map(String) } : {}),
      })
      return asJson({ asset })
    },
  })

  const computeListTool = defineTool({
    name: 'werden_compute_list',
    description: '列出已配置的算力节点（含 local 与已接入的 SSH 实验室服务器）、当前可用后端插件、安全策略红线（如 maxGpus）与在跑占卡数。',
    parameters: {},
    output: jsonOut(),
    async execute(_args, exec) {
      exec.signal.throwIfAborted()
      const resolved = resolveBasePreset(ctx, exec.agent?.id)
      if (!resolved || !RUN_READER_BASES.has(resolved.base)) {
        throw new ToolArgsError(['当前角色无权查看算力节点清单'])
      }
      const runnerKinds = new Set(service.listRunnerKinds())
      const targets = service.listTargets().map(t => ({
        ...t,
        runnerAvailable: runnerKinds.has(t.kind),
        activeReservedGpus: ws.managedRuns.activeReservedGpus(t.id),
        availableQuotaGpus: Math.max(0, t.policy.maxGpus - ws.managedRuns.activeReservedGpus(t.id)),
      }))
      return asJson({ runnerKinds: [...runnerKinds], targets })
    },
  })

  const runStatusTool = defineTool({
    name: 'werden_run_status',
    description: '查看实验对象下的受管运行状态与主指标。默认读本地缓存；仅实验设计分身可传 refresh=true 主动刷新进程/远端 SSH 状态。',
    parameters: {
      objectId: { type: 'string', required: true },
      runId: { type: 'string', description: '可选：查看单条运行；省略则列出该实验对象全部受管运行。' },
      refresh: { type: 'boolean', description: '仅 werden-experiment 可用：是否主动刷新进程或远端 SSH 实时状态。' },
    },
    output: jsonOut(),
    async execute({ objectId, runId, refresh }, exec) {
      exec.signal.throwIfAborted()
      const oid = String(objectId)
      const resolved = requireReadableExperimentObject(ctx, exec.agent?.id, oid)
      const shouldRefresh = refresh === true
      if (shouldRefresh && resolved.base !== 'werden-experiment') {
        throw new ToolArgsError(['仅实验设计分身可主动刷新远端运行状态，其他角色请读本地缓存（省略 refresh）'])
      }
      if (typeof runId === 'string' && runId.trim()) {
        const rid = runId.trim()
        const existing = service.getRun(rid)
        if (!existing || existing.objectId !== oid) throw new HarnessError(`未找到运行 ${rid}`, 'RUN_NOT_FOUND')
        const run = shouldRefresh ? await service.refreshRun(rid, exec.signal) : existing
        return asJson({ run })
      }
      const runs = service.listRuns(oid)
      if (!shouldRefresh) return asJson({ total: runs.length, runs })
      const refreshed = []
      for (const r of runs) {
        if (r.state === 'queued' || r.state === 'running') {
          refreshed.push(await service.refreshRun(r.runId, exec.signal))
        } else {
          refreshed.push(r)
        }
      }
      return asJson({ total: refreshed.length, runs: refreshed })
    },
  })

  const runLogsTool = defineTool({
    name: 'werden_run_logs',
    description: '读取指定受管运行的日志尾部（已全行脱敏）及 metrics.jsonl 曲线数据。仅实验设计分身可传 refresh=true 拉取远端最新日志。',
    parameters: {
      objectId: { type: 'string', required: true },
      runId: { type: 'string', required: true },
      tailLines: { type: 'integer', description: '读取日志尾行数（默认 80，上限 500）。' },
      refresh: { type: 'boolean', description: '仅 werden-experiment 可用：是否从远端增量拉取最新日志与指标。' },
    },
    output: jsonOut(),
    async execute({ objectId, runId, tailLines, refresh }, exec) {
      exec.signal.throwIfAborted()
      const oid = String(objectId)
      const resolved = requireReadableExperimentObject(ctx, exec.agent?.id, oid)
      const rid = String(runId)
      const existing = service.getRun(rid)
      if (!existing || existing.objectId !== oid) throw new HarnessError(`未找到运行 ${rid}`, 'RUN_NOT_FOUND')
      const shouldRefresh = refresh === true
      if (shouldRefresh && resolved.base !== 'werden-experiment') {
        throw new ToolArgsError(['仅实验设计分身可主动拉取远端日志，其他角色请读本地缓存'])
      }
      const page = await service.readRunLogs(rid, typeof tailLines === 'number' ? tailLines : 80, shouldRefresh, exec.signal)
      return asJson(page)
    },
  })

  return {
    id: 'werden-experiment-assets-and-runs',
    order: 340,
    label: '公共资产与受管实验算力',
    isEnabled(binding: SessionContextBinding): boolean {
      const b = ws.getBinding(binding.sessionId)
      return Boolean(b && b.state !== 'archived')
    },
    render(binding: SessionContextBinding): string {
      const spec = ws.agents.get(binding.presetId)
      const base = spec?.baseBuiltinId ?? binding.presetId
      if (base !== 'werden-supervisor' && base !== 'werden-experiment') return ''
      const targets = service.listTargets()
      const runnerKinds = new Set(service.listRunnerKinds())
      const targetLine = targets
        .map(t => `${t.id}(${t.kind}${runnerKinds.has(t.kind) ? '' : ':未启用'}, maxGpus=${t.policy.maxGpus}, 已占=${ws.managedRuns.activeReservedGpus(t.id)})`)
        .join('、')
      const assetCount = ws.externalAssets.list().length
      return `已配置算力节点：${targetLine}；公共素材库模型/基准资产：${assetCount} 项（用 werden_asset_list / werden_compute_list 查看）。`
    },
    tools(binding: SessionContextBinding) {
      const spec = ws.agents.get(binding.presetId)
      const base = spec?.baseBuiltinId ?? binding.presetId
      const out = [assetListTool, assetGetTool]
      if (ASSET_WRITER_BASES.has(base)) out.push(assetUpsertTool as never)
      if (RUN_READER_BASES.has(base)) out.push(computeListTool as never, runStatusTool as never, runLogsTool as never)
      return out
    },
  }
}
