import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type {
  BridgeInstitutionSchool,
  BridgeRuntimeBootstrapItem,
  BridgeRuntimeBootstrapStatus,
  BridgeRuntimeItemId,
} from '@werden-science/dsh-contracts'
import type { WerdenWorkspaceService } from '@werden-science/dsh-workspace'
import { ResourceError } from './resources.ts'
import {
  scanOrProvisionDigupBinary,
  scanOrProvisionLean,
  scanOrProvisionNpmCli,
  scanOrProvisionPython,
} from './runtime-bootstrap-scanners.ts'

export interface RuntimeBootstrapRunners {
  python: typeof scanOrProvisionPython
  digupBinary: typeof scanOrProvisionDigupBinary
  npmCli: typeof scanOrProvisionNpmCli
  lean: typeof scanOrProvisionLean
}

const DEFAULT_RUNNERS: RuntimeBootstrapRunners = {
  python: scanOrProvisionPython,
  digupBinary: scanOrProvisionDigupBinary,
  npmCli: scanOrProvisionNpmCli,
  lean: scanOrProvisionLean,
}

interface FigureStudioBootstrapLike {
  status(signal?: AbortSignal): Promise<{ installed: boolean; version: string | null; command: string | null; degraded: boolean; reason: string }>
  provision?(signal?: AbortSignal): Promise<{ installed: boolean; version: string | null; command: string | null; degraded: boolean; reason: string }>
}

interface RetrieverBootstrapLike {
  status(signal: AbortSignal): Promise<{
    tier: 'R0' | 'R1' | 'R2'
    degraded: boolean
    reason?: string | null
    packages?: ReadonlyArray<{ id: 'text' | 'media'; state: string; bytes: number; total: number }>
  }>
  download(options: { source: 'official' | 'mirror'; package?: 'text' | 'media' }, signal: AbortSignal): Promise<{ degraded: boolean; reason: string | null }>
}

interface ScansciBootstrapLike {
  searchSchools?(query: string, offset: number, signal: AbortSignal): Promise<{ schools: BridgeInstitutionSchool[]; total: number; nextOffset: number }>
}

const INITIAL_ITEMS: ReadonlyArray<BridgeRuntimeBootstrapItem> = [
  { id: 'python', label: 'Python 3.11+ · PDF 裁图与系统浏览器驱动', state: 'idle', summary: '等待开机自动扫描' },
  { id: 'digup', label: 'DigUp 本地语义与图文检索', state: 'idle', summary: '等待开机自动扫描' },
  { id: 'tavotto', label: 'Tavotto 矢量图表精修', state: 'idle', summary: '等待开机自动扫描' },
  { id: 'claude', label: 'Claude Code 智能体 CLI', state: 'idle', summary: '等待开机自动扫描' },
  { id: 'codex', label: 'Codex 智能体 CLI', state: 'idle', summary: '等待开机自动扫描' },
  { id: 'lean', label: 'Lean 4 / Lake 形式化验证', state: 'idle', summary: '等待开机自动扫描' },
  { id: 'institution', label: '学校与机构文献授权', state: 'idle', summary: '等待开机自动扫描' },
]

export class RuntimeBootstrapController {
  private readonly items = new Map<BridgeRuntimeItemId, BridgeRuntimeBootstrapItem>(
    INITIAL_ITEMS.map(item => [item.id, { ...item }]),
  )
  private readonly life = new AbortController()
  private activeTask: Promise<void> | null = null
  private pendingTriggers: Array<{ autoDownload: boolean; only: readonly BridgeRuntimeItemId[] }> = []
  private autoDownload = true
  private lastRunAt: number | null = null

  constructor(
    private readonly ctx: Context,
    private readonly ws: WerdenWorkspaceService,
    private readonly runners: RuntimeBootstrapRunners = DEFAULT_RUNNERS,
  ) {}

  snapshot(): BridgeRuntimeBootstrapStatus {
    return {
      running: this.activeTask !== null,
      autoDownload: this.autoDownload,
      lastRunAt: this.lastRunAt,
      items: INITIAL_ITEMS.map(item => ({ ...this.items.get(item.id)! })),
    }
  }

  private update(id: BridgeRuntimeItemId, patch: Partial<BridgeRuntimeBootstrapItem>): void {
    const prev = this.items.get(id)!
    this.items.set(id, { ...prev, ...patch })
  }

  trigger(options: { autoDownload?: boolean; only?: readonly BridgeRuntimeItemId[] } = {}): BridgeRuntimeBootstrapStatus {
    if (this.life.signal.aborted) return this.snapshot()
    const autoDownload = options.autoDownload !== false
    const explicitOnly = Boolean(options.only?.length)
    if (this.activeTask) {
      // Queue explicit per-item requests (e.g. clicking on-demand Lean 4 / Tavotto install) instead of silently dropping them.
      if (explicitOnly) {
        this.pendingTriggers.push({ autoDownload, only: [...options.only!] })
      }
      return this.snapshot()
    }
    this.autoDownload = autoDownload
    const initialRun = { targets: new Set<BridgeRuntimeItemId>(explicitOnly ? options.only! : INITIAL_ITEMS.map(i => i.id)), autoDownload, explicitOnly }
    for (const id of initialRun.targets) this.update(id, { state: 'scanning', summary: '正在后台扫描本机环境…' })

    const run = (async () => {
      let current: { targets: Set<BridgeRuntimeItemId>; autoDownload: boolean; explicitOnly: boolean } | null = initialRun
      while (current && !this.life.signal.aborted) {
        await this.executeRun(current.targets, current.autoDownload, current.explicitOnly, this.life.signal)
        if (!this.life.signal.aborted && this.pendingTriggers.length > 0) {
          const merged = new Set<BridgeRuntimeItemId>()
          let nextAuto = false
          for (const queued of this.pendingTriggers.splice(0)) {
            if (queued.autoDownload) nextAuto = true
            for (const id of queued.only) merged.add(id)
          }
          if (merged.size > 0) {
            this.autoDownload = nextAuto
            for (const id of merged) this.update(id, { state: 'scanning', summary: '正在后台扫描本机环境…' })
            current = { targets: merged, autoDownload: nextAuto, explicitOnly: true }
            continue
          }
        }
        current = null
      }
    })().finally(() => {
      if (this.activeTask === run) {
        this.activeTask = null
        this.lastRunAt = Date.now()
      }
    })
    this.activeTask = run
    return this.snapshot()
  }

  async waitForIdle(): Promise<BridgeRuntimeBootstrapStatus> {
    while (this.activeTask) await this.activeTask
    return this.snapshot()
  }

  async dispose(): Promise<void> {
    this.life.abort()
    if (this.activeTask) {
      try {
        await this.activeTask
      } catch (_aborted) {
        // Expected when host disposes while a background probe/download is in flight.
      }
    }
  }

  private async executeRun(
    targets: ReadonlySet<BridgeRuntimeItemId>,
    autoDownload: boolean,
    explicitOnly: boolean,
    signal: AbortSignal,
  ): Promise<void> {
    const runtimesDir = join(this.ws.pathFor('controlRoot'), 'runtimes')
    mkdirSync(runtimesDir, { recursive: true })

    const tasks: Array<Promise<void>> = []
    if (targets.has('institution')) tasks.push(this.runInstitution(signal))
    if (targets.has('python')) tasks.push(this.runPython(runtimesDir, autoDownload, signal))
    if (targets.has('tavotto')) tasks.push(this.runTavotto(autoDownload, signal))
    if (targets.has('digup')) tasks.push(this.runDigup(runtimesDir, autoDownload, signal))
    if (targets.has('claude')) tasks.push(this.runNpmCli('claude', '@anthropic-ai/claude-code', 'claudeExecutable', runtimesDir, autoDownload, signal))
    if (targets.has('codex')) tasks.push(this.runNpmCli('codex', '@openai/codex', 'codexExecutable', runtimesDir, autoDownload, signal))
    if (targets.has('lean')) tasks.push(this.runLean(runtimesDir, autoDownload && explicitOnly, signal))
    await Promise.allSettled(tasks)
  }

  private async runInstitution(signal: AbortSignal): Promise<void> {
    try {
      const prefs = this.ws.preferences?.getPreferences()
      if (prefs?.institutionSchoolId?.trim()) {
        this.update('institution', { state: 'ready', summary: `已绑定高校 WebVPN（${prefs.institutionSchoolId}）` })
        return
      }
      const inst = this.ws.preferences?.getProfile().institution?.trim() ?? ''
      const scansci = this.ctx.get('werdenScansci' as never) as ScansciBootstrapLike | undefined
      if (inst && typeof scansci?.searchSchools === 'function') {
        let offset = 0
        while (offset >= 0 && offset <= 200) {
          const page = await scansci.searchSchools('', offset, signal)
          const hit = page.schools.find(s => inst.includes(s.schoolId) || (inst.length >= 3 && s.schoolId.includes(inst)))
          if (hit) {
            this.ws.preferences?.putPreferences({ institutionSchoolId: hit.schoolId, institutionMethod: 'webvpn' })
            this.update('institution', { state: 'ready', summary: `已根据研究者档案自动匹配：${hit.schoolId}` })
            return
          }
          offset = page.nextOffset
        }
      }
      this.update('institution', { state: 'ready', summary: '默认 CARSI 联盟通道已就绪（按需在设置中开启交互登录）' })
    } catch (err) {
      if (!signal.aborted) this.update('institution', { state: 'degraded', summary: '学校目录暂不可用', detail: String(err) })
    }
  }

  private async runPython(runtimesDir: string, autoDownload: boolean, signal: AbortSignal): Promise<void> {
    try {
      const current = this.ws.preferences?.getPreferences().pythonCommand
      const scanned = await this.runners.python(runtimesDir, current, false, signal)
      if (scanned.path && scanned.summary.includes('已自动就绪')) {
        if (!current?.trim()) this.ws.preferences?.putPreferences({ pythonCommand: scanned.path })
        this.update('python', { state: 'ready', summary: scanned.summary, detail: scanned.detail, resolvedPath: scanned.path })
        return
      }
      if (!autoDownload) {
        this.update('python', { state: 'degraded', summary: scanned.summary, detail: scanned.detail, ...(scanned.path ? { resolvedPath: scanned.path } : {}) })
        return
      }
      this.update('python', { state: 'downloading', summary: '正在后台自动补齐 Python 轻量依赖（复用系统浏览器，零内核下载）…' })
      const installed = await this.runners.python(runtimesDir, current, true, signal)
      if (installed.path) {
        if (!current?.trim()) this.ws.preferences?.putPreferences({ pythonCommand: installed.path })
        this.update('python', { state: 'ready', summary: installed.summary, detail: installed.detail, resolvedPath: installed.path })
      } else {
        this.update('python', { state: 'degraded', summary: installed.summary, detail: installed.detail })
      }
    } catch (err) {
      if (!signal.aborted) this.update('python', { state: 'failed', summary: 'Python 环境自动补齐失败（已回退矢量纯文本保底）', detail: err instanceof Error ? err.message : String(err) })
    }
  }

  private async runTavotto(autoDownload: boolean, signal: AbortSignal): Promise<void> {
    const studio = this.ctx.get('werdenFigureStudio' as never) as FigureStudioBootstrapLike | undefined
    if (!studio) {
      this.update('tavotto', { state: 'degraded', summary: '未启用图表精修子插件' })
      return
    }
    try {
      const st = await studio.status(signal)
      if (st.installed && st.command) {
        this.update('tavotto', { state: 'ready', summary: `已自动就绪${st.version ? `（v${st.version}）` : ''}`, resolvedPath: st.command })
        return
      }
      if (!autoDownload || typeof studio.provision !== 'function') {
        this.update('tavotto', { state: 'degraded', summary: '未检测到本地 Tavotto（按需自动安装）' })
        return
      }
      this.update('tavotto', { state: 'downloading', summary: '正在后台自动下载安装 Tavotto 矢量精修引擎…' })
      const installed = await studio.provision(signal)
      if (installed.installed && installed.command) {
        this.update('tavotto', { state: 'ready', summary: `已自动下载并就绪${installed.version ? `（v${installed.version}）` : ''}`, resolvedPath: installed.command })
      } else {
        this.update('tavotto', { state: 'degraded', summary: installed.reason || 'Tavotto 暂未就绪' })
      }
    } catch (err) {
      if (!signal.aborted) this.update('tavotto', { state: 'failed', summary: 'Tavotto 自动安装失败（不影响本地基础绘图）', detail: err instanceof Error ? err.message : String(err) })
    }
  }

  private async runDigup(runtimesDir: string, autoDownload: boolean, signal: AbortSignal): Promise<void> {
    try {
      const prefs = this.ws.preferences?.getPreferences()
      let bin = await this.runners.digupBinary(runtimesDir, prefs?.digupCommand, false, signal)
      if (!bin.path && autoDownload) {
        this.update('digup', { state: 'downloading', summary: '正在后台自动下载 DigUp 本地检索引擎…' })
        bin = await this.runners.digupBinary(runtimesDir, prefs?.digupCommand, true, signal)
      }
      if (bin.path && !prefs?.digupCommand?.trim()) {
        this.ws.preferences?.putPreferences({ digupCommand: bin.path })
      }
      const retriever = this.ctx.get('werdenRetriever' as never) as RetrieverBootstrapLike | undefined
      if (!retriever) {
        this.update('digup', bin.path
          ? { state: 'ready', summary: 'DigUp 程序已就绪', resolvedPath: bin.path }
          : { state: 'degraded', summary: '未检测到 DigUp（使用关键词检索保底）', detail: bin.detail })
        return
      }
      let st = await retriever.status(signal)
      const needsWeights = (st.packages ?? []).some(p => p.state !== 'ready')
      if (bin.path && needsWeights && autoDownload) {
        this.update('digup', { state: 'downloading', summary: '正在后台通过镜像自动下载图文语义检索权重…', resolvedPath: bin.path })
        const source = prefs?.digupDownloadSource === 'huggingface' ? 'official' : 'mirror'
        await retriever.download({ source }, signal)
        st = await retriever.status(signal)
      }
      if (bin.path && !st.degraded && st.tier !== 'R0') {
        this.update('digup', { state: 'ready', summary: `已自动就绪（${st.tier} 本地语义与图文检索）`, resolvedPath: bin.path })
      } else if (bin.path) {
        this.update('digup', { state: 'degraded', summary: `程序已就绪 · 当前 ${st.tier}（权重未完成，关键词检索保底）`, resolvedPath: bin.path })
      } else {
        this.update('digup', { state: 'degraded', summary: '未就绪（使用关键词检索保底）', detail: bin.detail })
      }
    } catch (err) {
      if (!signal.aborted) this.update('digup', { state: 'failed', summary: 'DigUp 自动下载失败（已回退关键词检索保底）', detail: err instanceof Error ? err.message : String(err) })
    }
  }

  private async runNpmCli(
    id: 'claude' | 'codex',
    pkgSpec: string,
    prefKey: 'claudeExecutable' | 'codexExecutable',
    runtimesDir: string,
    autoDownload: boolean,
    signal: AbortSignal,
  ): Promise<void> {
    try {
      const current = this.ws.preferences?.getPreferences()[prefKey]
      let res = await this.runners.npmCli(runtimesDir, id, pkgSpec, current, false, signal)
      if (!res.path && autoDownload) {
        this.update(id, { state: 'downloading', summary: `正在后台自动下载安装 ${id === 'claude' ? 'Claude Code' : 'Codex CLI'}…` })
        res = await this.runners.npmCli(runtimesDir, id, pkgSpec, current, true, signal)
      }
      if (res.path) {
        if (!current?.trim()) this.ws.preferences?.putPreferences({ [prefKey]: res.path })
        this.update(id, { state: 'ready', summary: res.downloaded ? '已自动下载并就绪' : '已自动扫描就绪', resolvedPath: res.path })
      } else {
        this.update(id, { state: 'degraded', summary: '未检测到 CLI', detail: res.detail })
      }
    } catch (err) {
      if (!signal.aborted) this.update(id, { state: 'failed', summary: '自动安装失败（可按需重试）', detail: err instanceof Error ? err.message : String(err) })
    }
  }

  private async runLean(runtimesDir: string, autoDownload: boolean, signal: AbortSignal): Promise<void> {
    try {
      const current = this.ws.preferences?.getPreferences().leanCommand
      let res = await this.runners.lean(runtimesDir, current, false, signal)
      if (!res.path && autoDownload) {
        this.update('lean', { state: 'downloading', summary: '正在后台自动下载安装 Lean 4（Elan）…' })
        res = await this.runners.lean(runtimesDir, current, true, signal)
      }
      if (res.path) {
        if (!current?.trim()) this.ws.preferences?.putPreferences({ leanCommand: res.path })
        this.update('lean', { state: 'ready', summary: res.downloaded ? '已自动下载并就绪' : '已自动扫描就绪', resolvedPath: res.path })
      } else {
        this.update('lean', { state: 'degraded', summary: '未安装（开机仅扫描不自动下载，数学推演默认 Tier 1/2，可按需安装）', detail: res.detail })
      }
    } catch (err) {
      if (!signal.aborted) this.update('lean', { state: 'failed', summary: 'Lean 4 自动安装失败（自动降级 Tier 1/2）', detail: err instanceof Error ? err.message : String(err) })
    }
  }
}

export async function handleRuntimeBootstrapRoute(
  controller: RuntimeBootstrapController,
  method: string,
  readBody: () => Promise<Record<string, unknown>>,
): Promise<BridgeRuntimeBootstrapStatus> {
  if (method === 'GET') return controller.snapshot()
  if (method !== 'POST') throw new ResourceError(405, 'METHOD_NOT_ALLOWED', '不支持此操作')
  const data = await readBody()
  if (data.autoDownload !== undefined && typeof data.autoDownload !== 'boolean') {
    throw new ResourceError(400, 'INVALID_ARGS', 'autoDownload 必须是布尔值')
  }
  const allowedIds: readonly BridgeRuntimeItemId[] = ['python', 'digup', 'tavotto', 'claude', 'codex', 'lean', 'institution']
  let only: BridgeRuntimeItemId[] | undefined
  if (data.only !== undefined) {
    if (!Array.isArray(data.only) || data.only.some(id => typeof id !== 'string' || !allowedIds.includes(id as BridgeRuntimeItemId))) {
      throw new ResourceError(400, 'INVALID_ARGS', 'only 包含无效的运行时组件标识')
    }
    only = data.only as BridgeRuntimeItemId[]
  }
  return controller.trigger({
    ...(typeof data.autoDownload === 'boolean' ? { autoDownload: data.autoDownload } : {}),
    ...(only ? { only } : {}),
  })
}
