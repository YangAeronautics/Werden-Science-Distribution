import type { Context } from '@deepseek-ai/cordis'
import { credentialRef, type CredentialInfo, type CredentialRef } from '@deepseek-ai/dsh-credentials'
import { mineruFailure, mineruReceipt, mineruSourceHint } from './mineru-settings.ts'
import type { BridgeDiagnosticCheck, BridgeDiagnostics } from '@werden-science/dsh-contracts'
import { SCIENCE_LAYOUT, SCIENCE_LAYOUT_VERSION, WORKSPACE_SCHEMA_VERSION, type WerdenWorkspaceService } from '@werden-science/dsh-workspace'
import { accessSync, constants, existsSync, statSync } from 'node:fs'
import { basename, isAbsolute, join, resolve } from 'node:path'
import { findHostNativeVisionModel, readModelCatalog, type ModelHost } from './models.ts'

/**
 * `GET /werden/api/diagnostics` — the single read-only source for the settings page's
 * "数据仓与环境诊断" tab. Every row reports what the host can actually verify right now:
 * a missing engine is `missing`, a broken one is `failed`, and an unloaded sub-component is
 * omitted instead of being reported as healthy.
 */
export const isDiagnosticsRoute = (route: string) => route === 'diagnostics'

const mineruKey = credentialRef('MINERU_API_KEY')
const visionKey = credentialRef('VISION_API_KEY')
const imageGenKey = credentialRef('IMAGE_GEN_API_KEY')

interface RetrieverLike {
  status(signal: AbortSignal): Promise<{
    tier: 'R0' | 'R1' | 'R2'
    mode: 'keyword' | 'semantic' | 'image'
    degraded: boolean
    reason?: string | null
    indexedFigures?: number
    indexedTexts?: number
    packages?: readonly { id: 'text' | 'media'; state: string; bytes: number; total: number }[]
  }>
}
interface FigureStudioLike {
  status(signal?: AbortSignal): Promise<{
    state: string
    installed: boolean
    version: string | null
    degraded: boolean
    reason: string
    managed?: boolean
    installSpec?: string
  }>
}
interface MathLike { verifierOptions: { readonly leanCommand?: string | undefined; readonly lakeProjectDir?: string | undefined } }

const TIER_LABEL = { R0: '关键词检索（保底）', R1: '文本语义检索', R2: '图文多模态检索' } as const

function truncate(value: string, limit = 180): string {
  const clean = value.trim()
  return clean.length > limit ? `${clean.slice(0, limit - 1)}…` : clean
}

async function presence(ctx: Context, ref: CredentialRef): Promise<CredentialInfo | undefined> {
  try {
    return await ctx.get('credentials')?.describe(ref)
  } catch {
    return undefined
  }
}

/** Legacy hint shown alongside the observed DigUp runtime status; not readiness evidence. */
function cliState(command: string | undefined): 'configured' | 'unconfigured' | 'unresolved' {
  const value = command?.trim() ?? ''
  if (!value) return 'unconfigured'
  return existsSync(value) ? 'configured' : 'unresolved'
}

type PathIssue = 'missing' | 'wrong-type' | 'unreadable'

/** Only read metadata. An existing regular file says nothing about the program it contains. */
function pathIssue(path: string, kind: 'file' | 'directory'): PathIssue | null {
  try {
    const stat = statSync(path)
    return (kind === 'file' ? stat.isFile() : stat.isDirectory()) ? null : 'wrong-type'
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    return code === 'ENOENT' || code === 'ENOTDIR' ? 'missing' : 'unreadable'
  }
}

const commandIssues: Record<PathIssue, string> = {
  missing: '路径不存在', 'wrong-type': '路径不是普通文件', unreadable: '无法读取路径',
}
const directoryIssues: Record<PathIssue, string> = {
  missing: '目录不存在', 'wrong-type': '路径不是目录', unreadable: '无法读取目录',
}

function inspectCommand(command: string, workingDir?: string): { issue: PathIssue | null; description: string } {
  if (!command) return { issue: null, description: '未配置' }
  const path = truncate(command, 120)
  // A bare name is resolved by the runtime, not relative to the diagnostics process's cwd.
  if (!isAbsolute(command) && !/[\\/]/.test(command) && !/^[a-z]:/i.test(command) && command !== '.' && command !== '..') {
    return { issue: null, description: `${path}（命令名，尚未验证能否从 PATH 解析）` }
  }
  const issue = pathIssue(workingDir ? resolve(workingDir, command) : command, 'file')
  return { issue, description: `${path}（${issue ? commandIssues[issue] : '文件存在，尚未验证'}）` }
}

function componentsOf(ctx: Context): string[] {
  const loaded: Array<[string, string]> = [
    ['workspace', 'werdenWorkspace'],
    ['bridge', 'werdenBridge'],
    ['agents', 'werdenAgents'],
    ['literature', 'werdenLiterature'],
    ['digup', 'werdenRetriever'],
    ['figure-studio', 'werdenFigureStudio'],
    ['math', 'werdenMath'],
    ['insights', 'werdenInsights'],
  ]
  const components = ['workspace', 'bridge']
  for (const [id, service] of loaded) {
    if (id === 'workspace' || id === 'bridge') continue
    if (ctx.get(service as never) !== undefined) components.push(id)
  }
  return components
}

async function mineruCheck(ctx: Context, ws: WerdenWorkspaceService): Promise<BridgeDiagnosticCheck> {
  const prefs = ws.preferences?.getPreferences()
  const cloud = await presence(ctx, mineruKey)
  const literature = ctx.get('werdenLiterature' as never) as { mineruTestStatus?(): Promise<unknown> } | undefined
  const details = [
    '解析通道：MinerU 云端；已退役的本地解析设置不生效。',
    `后台入库自动整理：${prefs?.autoIngest !== false ? '开启（用户偏好）' : '关闭'}`,
    '不可用时回退 PDF.js 纯文本，不生成图表切片。',
  ]
  const base = { id: 'mineru', label: 'MinerU 版面解析', details }
  const action = { id: 'open-engines' as const, label: '去配置' }
  if (cloud?.configured !== true) {
    const absent = cloud?.configured === false
    return { ...base, status: 'missing', summary: absent ? '缺少云端解析密钥' : '无法确认云端密钥状态',
      detail: mineruFailure(absent ? 'MINERU_NOT_CONFIGURED' : 'MINERU_CREDENTIAL_UNAVAILABLE').detail, action }
  }
  details.push(mineruSourceHint(cloud.source))
  try {
    const receipt = mineruReceipt(await literature?.mineruTestStatus?.())
    if (receipt) {
      details.push(`最近测试：${new Date(receipt.checkedAt).toISOString()}`)
      if (receipt.verified) return { ...base, status: 'ready', summary: '云端测试 PDF 解析通过', detail: '使用当前密钥的最近一次测试返回了云端版面结果。' }
      const { reason, detail } = receipt
      return { ...base, status: 'failed', summary: reason === 'MINERU_TEST_FAILED' ? 'MinerU 测试失败' : reason, detail, action }
    }
  } catch (cause) {
    void cause
    return { ...base, status: 'failed', summary: '无法读取验证结果', detail: '请重新运行云端解析验证。', action }
  }
  const verifiedJob = ws.materialIngest?.list?.()
    .filter(job => job.parseDone && job.extractor === 'mineru-precise' && !job.parseReason)
    .sort((a, b) => b.updatedAt - a.updatedAt)[0]
  if (verifiedJob) {
    const sourceMeta = ws.evidence?.parseForSource?.(verifiedJob.sourceId, verifiedJob.sourceSha256)
    if (!sourceMeta || (sourceMeta.extractor === 'mineru-precise' && !sourceMeta.parseReason)) {
      details.push(`历史验证：已记录 MinerU 云端版面解析（${new Date(verifiedJob.updatedAt).toISOString()}）`)
      return {
        ...base,
        status: 'ready',
        summary: '云端版面解析已验证（历史解析记录）',
        detail: '当前密钥已配置，且工作区已有通过 MinerU 云端版面解析成功的记录；如更换密钥可重新运行测试 PDF。',
      }
    }
  }
  return { ...base, status: 'missing', summary: '密钥已配置，云端解析未验证', detail: '请运行测试 PDF；保存密钥不代表服务可用。', action }
}

async function modelCheck(
  host: ModelHost | undefined,
  ws: WerdenWorkspaceService,
): Promise<{ check: BridgeDiagnosticCheck; catalog: string | null }> {
  const details: string[] = []
  let usable = 0
  let providers: string[] = []
  try {
    const catalog = await readModelCatalog(host)
    usable = catalog.groups.reduce((total, group) => total + group.models.length, 0)
    providers = catalog.groups.map(group => group.name)
    details.push(`提供方：${providers.length > 0 ? providers.join('、') : '无'}`)
    details.push(`可用模型：${usable} 个`)
    details.push(`宿主默认：${catalog.default.provider}/${catalog.default.model}`)
    details.push(`委托模型：${ws.preferences?.getPreferences().defaultModel || '跟随宿主'}`)
    if (catalog.failures.length > 0) details.push(`异常提供方：${catalog.failures.map(f => `${f.name}（${f.message}）`).join('；')}`)
  } catch (error) {
    details.push(`模型目录不可用：${error instanceof Error ? error.message : String(error)}`)
    return {
      check: { id: 'model', label: '对话模型目录', status: 'failed', summary: '宿主模型目录不可用', detail: '科研工作台无法读取 DSH 的模型目录，对话处于演示状态。', details, action: { id: 'return-dsh', label: '返回 DSH 配置' } },
      catalog: null,
    }
  }
  if (usable === 0) {
    return {
      check: { id: 'model', label: '对话模型目录', status: 'missing', summary: '尚未检测到可用模型', detail: '模型密钥由 DSH 宿主统一管理，配置后科研会话才能真实调用模型。', details, action: { id: 'return-dsh', label: '返回 DSH 配置' } },
      catalog: null,
    }
  }
  return {
    check: { id: 'model', label: '对话模型目录', status: 'ready', summary: `可用模型 ${usable} 个`, detail: '模型密钥与提供方归 DSH 宿主管理，此处只读取状态。', details },
    catalog: `${providers.join('、')} · ${usable} 个模型`,
  }
}

async function visionCheck(ctx: Context, ws: WerdenWorkspaceService, host?: ModelHost): Promise<BridgeDiagnosticCheck> {
  const prefs = ws.preferences?.getPreferences()
  const credential = await presence(ctx, visionKey)
  let nativeVision: ReturnType<typeof findHostNativeVisionModel> = null
  if (host?.modelCatalog) {
    try {
      const account = ctx.get('werdenAccount' as never) as {
        providerId?: string
        getSnapshotSummary?: () => Promise<{ status?: string }>
      } | undefined
      const excludeProviders = new Set<string>()
      if (account?.getSnapshotSummary) {
        try {
          const snap = await account.getSnapshotSummary()
          if (snap?.status !== 'authenticated') {
            excludeProviders.add(account.providerId || 'werden-cloud')
          }
        } catch (error) {
          void error
          excludeProviders.add(account.providerId || 'werden-cloud')
        }
      }
      nativeVision = findHostNativeVisionModel(await readModelCatalog(host), { excludeProviders })
    } catch (error) {
      void error
    }
  }
  const details = [
    `视觉模型：${prefs?.visionModel?.trim() || (nativeVision ? `${nativeVision.provider}/${nativeVision.id}（DSH 原生多模态）` : '跟随宿主默认')}`,
    `自定义端点：${prefs?.visionEndpoint?.trim() || (nativeVision ? '复用 DSH 原生多模态路由' : '未配置（回退 OpenAI 兼容默认）')}`,
    '未配置独立视觉密钥时会优先复用 DSH 支持图像输入的原生多模态模型，否则回退仅提取原图注。',
  ]
  if (credential?.configured === true) {
    return {
      id: 'vision',
      label: '图表多模态精读',
      status: 'missing',
      summary: '独立视觉密钥已配置，尚未验证',
      detail: '请用实际图表追问或在首启引导/设置页中运行连通性测试验证服务。',
      details,
    }
  }
  if (nativeVision) {
    return {
      id: 'vision',
      label: '图表多模态精读',
      status: 'ready',
      summary: `已就绪 · 复用 DSH 原生多模态（${nativeVision.name}）`,
      detail: 'DSH 宿主目录包含原生支持图像输入的多模态模型，无需额外配置外部 VLM API Key。',
      details,
    }
  }
  return {
    id: 'vision', label: '图表多模态精读', status: 'missing', summary: credential?.configured === undefined ? '无法确认视觉密钥状态' : '未配置独立视觉密钥',
    detail: '当前将回退已有模型凭据或仅提取原图注，不构成完整的图表精读。', details, action: { id: 'open-models', label: '去配置' },
  }
}

async function digupCheck(ctx: Context, ws: WerdenWorkspaceService, signal: AbortSignal): Promise<{check: BridgeDiagnosticCheck; index: {figures:number; texts:number}} | null> {
  const retriever = ctx.get('werdenRetriever' as never) as RetrieverLike | undefined
  if (!retriever) return null
  const digupCmd = ws.preferences?.getPreferences().digupCommand?.trim()
  const details = [
    ...(digupCmd ? [`DigUp 可执行文件：${truncate(digupCmd, 120)}${cliState(digupCmd) === 'unresolved' ? '（路径不存在）' : ''}`] : []),
  ]
  try {
    const status = await retriever.status(signal)
    const count = (n?: number) => n !== undefined && Number.isSafeInteger(n) && n >= 0 ? n : 0
    const index = {figures: count(status.indexedFigures), texts: count(status.indexedTexts)}
    details.unshift(`检索层级：${TIER_LABEL[status.tier]}（${status.tier}）`)
    details.push(`已索引图表：${index.figures} 张`, `已索引文本：${index.texts} 段`)
    for (const pack of status.packages ?? []) {
      details.push(`${pack.id === 'text' ? '文本语义模型' : '视觉投影器'}：${pack.state}（${pack.bytes}/${pack.total} 字节）`)
    }
    const unavailable = status.degraded || status.tier === 'R0'
    if (unavailable) {
      const reason = status.reason?.startsWith('未找到 DigUp 可执行文件')
        ? '未找到可执行文件；检查已保存的路径或 PATH。'
        : '检查 DigUp 版本与模型权重，再运行路径验证。'
      details.push(`降级原因：${reason}`)
    }
    const check: BridgeDiagnosticCheck = unavailable
      ? { id: 'digup', label: 'DigUp 语义检索', status: 'missing', summary: `当前 ${status.tier} ${TIER_LABEL[status.tier]}`, detail: '语义与图文检索未就绪，检索回退关键词匹配。', details, action: { id: 'open-engines', label: '去配置' } }
      : { id: 'digup', label: 'DigUp 语义检索', status: 'ready', summary: `${status.tier} · ${TIER_LABEL[status.tier]}`, detail: status.tier === 'R2' ? '语义检索与图文多模态检索可用。' : '文本语义检索可用。', details }
    return {check, index}
  } catch (error) {
    signal.throwIfAborted()
    void error
    details.push('无法读取运行状态；请尝试重新验证可执行文件和模型权重。')
    return {check: { id: 'digup', label: 'DigUp 语义检索', status: 'failed', summary: '检索服务状态读取失败', detail: '无法确认检索层级，检索暂时回退关键词匹配。', details, action: { id: 'open-engines', label: '去配置' } }, index: {figures:0,texts:0}}
  }
}

async function tavottoCheck(ctx: Context, ws: WerdenWorkspaceService, signal: AbortSignal): Promise<BridgeDiagnosticCheck | null> {
  const studio = ctx.get('werdenFigureStudio' as never) as FigureStudioLike | undefined
  if (!studio) return null
  const prefs = ws.preferences?.getPreferences()
  const configuredCmd = prefs?.tavottoCommand?.trim()
  const imageGenCred = await presence(ctx, imageGenKey)
  const imageGenModel = prefs?.imageGenModel?.trim() || 'gpt-image-2.5-sunburst'
  const imageGenEndpoint = prefs?.imageGenEndpoint?.trim() || ''
  const vectorizeModel = prefs?.figureVectorizeModel?.trim() || 'auto/gpt-6.3-astra'
  const vectorizeEffort = prefs?.figureVectorizeEffort || 'high'
  try {
    const status = await studio.status(signal)
    const details = [
      ...(configuredCmd ? [`配置命令：${truncate(configuredCmd, 120)}`] : []),
      `运行状态：${status.state}`,
      `已安装：${status.installed ? `是${status.version ? `（v${status.version}）` : ''}` : '否'}`,
      status.installSpec ? `安装规格：${status.installSpec}` : '安装规格：未报告',
      `AI 概念生图：${imageGenCred?.configured ? `密钥已配置（${truncate(imageGenModel, 60)}${imageGenEndpoint ? ` @ ${truncate(imageGenEndpoint, 80)}` : ''}）` : '未配置独立生图密钥'}`,
      `SVG 拆解矢量化：${truncate(vectorizeModel, 60)}（reasoning=${vectorizeEffort}）`,
      status.reason ? `说明：${truncate(status.reason, 160)}` : '说明：无',
    ]
    return status.installed && !status.degraded
      ? { id: 'tavotto', label: 'Tavotto 矢量精修', status: 'ready', summary: `Sidecar ${status.state}`, detail: '可在右侧栏对图表做矢量精修。', details }
      : { id: 'tavotto', label: 'Tavotto 矢量精修', status: status.degraded ? 'failed' : 'missing', summary: status.installed ? `Sidecar ${status.state}` : '未安装 Sidecar', detail: '图表精修不可用；绘图与预检仍可在本地完成。', details }
  } catch (error) {
    signal.throwIfAborted()
    return { id: 'tavotto', label: 'Tavotto 矢量精修', status: 'failed', summary: '状态读取失败', detail: '无法确认 Tavotto Sidecar 状态。', details: [error instanceof Error ? error.message : String(error)] }
  }
}

function mathCheck(ctx: Context, ws: WerdenWorkspaceService): BridgeDiagnosticCheck | null {
  const math = ctx.get('werdenMath' as never) as MathLike | undefined
  if (!math) return null
  const prefs = ws.preferences?.getPreferences()
  const lean = prefs?.leanCommand?.trim() || math.verifierOptions?.leanCommand?.trim() || ''
  const lake = prefs?.lakeProjectDir?.trim() || math.verifierOptions?.lakeProjectDir?.trim() || ''
  const lakeIssue = lake ? pathIssue(lake, 'directory') : null
  const command = inspectCommand(lean || (lake ? 'lake' : ''), lake && !lakeIssue ? lake : undefined)
  const details = [
    `${lake ? 'Lake 启动命令' : 'Lean 启动命令'}：${command.description}`,
    `Lake 工程目录：${lake ? `${truncate(lake, 120)}（${lakeIssue ? directoryIssues[lakeIssue] : '目录存在，尚未验证工程'}）` : '未配置（独立 Lean 不需要）'}`,
    ...(lake ? ['验证方式：在工程目录运行 lake env lean。'] : lean ? ['验证方式：直接运行 Lean，不使用 Lake 工程。'] : []),
  ]
  const failures = [
    ...(lakeIssue ? [`Lake ${directoryIssues[lakeIssue]}`] : []),
    ...(command.issue ? [`${lake ? 'Lake' : 'Lean'} ${commandIssues[command.issue]}`] : []),
  ]
  return {
    id: 'math', label: 'Lean 4 形式化内核', status: failures.length ? 'failed' : 'missing',
    summary: failures.length ? failures.join('；') : lean || lake ? 'Tier 3 已配置，尚未验证' : '未配置 Tier 3',
    detail: '诊断不启动 Lean 或 Lake；只有实际使用 Lean 内核完成核验，才可标为形式化验证。', details,
  }
}

function externalCliCheck(ws: WerdenWorkspaceService): BridgeDiagnosticCheck | null {
  const prefs = ws.preferences?.getPreferences()
  const claude = prefs?.claudeExecutable?.trim() ?? ''
  const codex = prefs?.codexExecutable?.trim() ?? ''
  if (!claude && !codex) return null
  const commands = [
    { label: 'Claude Code', value: claude, ...inspectCommand(claude) },
    { label: 'Codex CLI', value: codex, ...inspectCommand(codex) },
  ]
  const details = commands.map(command => `${command.label} 启动命令：${command.description}`)
  const failures = commands.flatMap(({ label, issue }) => issue ? [`${label} ${commandIssues[issue]}`] : [])
  const configured = commands.filter(command => command.value).map(command => command.label)
  return {
    id: 'external-cli', label: '外部 CLI 运行时', status: failures.length ? 'failed' : 'missing',
    summary: failures.length ? failures.join('；') : `${configured.join('、')} 已配置，尚未验证`,
    detail: failures.length
      ? '请检查配置路径。诊断不会启动外部 CLI。'
      : '路径存在不代表运行时可用。请通过智能体页的运行时探针检查版本、登录状态与只读沙箱。',
    details,
  }
}

const LATEX_ENGINES = ['tectonic', 'xelatex', 'pdflatex', 'lualatex'] as const
const LATEX_BARE_RE = /^(tectonic|xelatex|pdflatex|lualatex)(?:\.exe)?$/i
const LATEX_PATH_RE = /(?:^|[-_/\\])(tectonic|xelatex|pdflatex|lualatex)(?:[-_.][^/\\]*)?(?:\.exe)?$/i
const LATEX_SHELL_EXEC_RE = /^(?:sh|bash|zsh|dash|ksh|csh|tcsh|fish|cmd|pwsh|powershell|wscript|cscript|mshta)(?:\.exe|\.cmd|\.bat)?$/i
const LATEX_SHELL_ESCAPE_RE = /(?:^|\s)--?shell-escape(?:\s|=|$)/i
const LATEX_METACHAR_RE = /[\0-\x1f\x7f;&|`$<>()!*?'"\r\n]/

function isExecutableLatexFile(filePath: string): boolean {
  try {
    const stat = statSync(filePath)
    if (!stat.isFile()) return false
    if (process.platform !== 'win32') {
      accessSync(filePath, constants.X_OK)
    }
    return true
  } catch (cause) {
    const code = (cause as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'EACCES' || code === 'EPERM') {
      return false
    }
    throw cause
  }
}

function findLatexInPath(commandName: string): string | undefined {
  const pathEnv = process.env.PATH ?? process.env.Path ?? ''
  if (!pathEnv) return undefined
  const dirs = pathEnv.split(process.platform === 'win32' ? ';' : ':').filter(Boolean)
  const hasExt = /\.[a-z0-9]+$/i.test(commandName)
  const exts = process.platform === 'win32' && !hasExt
    ? (process.env.PATHEXT ?? '.EXE;.COM').split(';').filter(ext => /^\.(?:exe|com)$/i.test(ext))
    : ['']
  const candidates = exts.length ? exts : ['']
  for (const dir of dirs) {
    for (const ext of candidates) {
      const full = join(dir, `${commandName}${ext}`)
      if (isExecutableLatexFile(full)) return full
    }
  }
  return undefined
}

export function latexCheck(ws: WerdenWorkspaceService): BridgeDiagnosticCheck {
  const prefs = ws.preferences?.getPreferences()
  const toolchain = prefs?.latexToolchain ?? 'auto'
  const rawCommand = prefs?.latexCommand?.trim() ?? ''
  const action = { id: 'open-engines' as const, label: '去配置' }
  const details = [
    `工具链策略：${toolchain}`,
    `自定义命令：${rawCommand ? truncate(rawCommand, 120) : '未配置（按工具链自动探测 PATH）'}`,
    '诊断只做非阻塞可执行文件探测，不会启动 LaTeX 编译。',
  ]
  const base = { id: 'latex', label: 'LaTeX 编译环境', details }

  if (toolchain === 'none') {
    return {
      ...base,
      status: 'missing',
      summary: '已关闭本地 LaTeX 编译',
      detail: '未配置本地 LaTeX 编译环境，论文手稿将无法导出本地编译 PDF；可前往「设置 -> 环境与工具链」配置 tectonic / xelatex / pdflatex。',
      action,
    }
  }

  if (rawCommand) {
    if (LATEX_SHELL_ESCAPE_RE.test(rawCommand)) {
      return {
        ...base,
        status: 'failed',
        summary: '安全策略禁止 -shell-escape',
        detail: 'LaTeX 可执行命令禁止包含 -shell-escape 参数。',
        action,
      }
    }
    if (rawCommand.startsWith('-') || LATEX_METACHAR_RE.test(rawCommand)) {
      return {
        ...base,
        status: 'failed',
        summary: 'LaTeX 命令格式无效',
        detail: 'LaTeX 可执行命令包含非法字符或参数标志。',
        action,
      }
    }

    const hasPathSeparator = rawCommand.includes('/') || rawCommand.includes('\\') || /^[a-z]:/i.test(rawCommand)
    if (!hasPathSeparator) {
      const bareMatch = LATEX_BARE_RE.exec(rawCommand)
      if (!bareMatch?.[1]) {
        return {
          ...base,
          status: 'failed',
          summary: '不支持的 LaTeX 命令',
          detail: '仅允许 tectonic / xelatex / pdflatex / lualatex 命令或绝对可执行文件路径。',
          action,
        }
      }
      const engine = bareMatch[1].toLowerCase()
      const resolved = findLatexInPath(rawCommand)
      if (!resolved) {
        return {
          ...base,
          status: 'missing',
          summary: `未在 PATH 中找到 ${rawCommand}`,
          detail: '未检测到配置的 LaTeX 可执行文件，手稿 PDF 编译将保持未配置降级状态。',
          action,
        }
      }
      details.push(`解析路径：${truncate(resolved, 120)}`)
      return {
        ...base,
        status: 'ready',
        summary: `已检测到 ${engine}`,
        detail: `本地 LaTeX 编译引擎就绪（${truncate(resolved, 120)}）。`,
      }
    }

    const segments = rawCommand.split(/[\\/]+/)
    if (!isAbsolute(rawCommand) || segments.includes('..')) {
      return {
        ...base,
        status: 'failed',
        summary: 'LaTeX 自定义路径无效',
        detail: 'LaTeX 自定义路径必须为不包含 .. 的绝对路径。',
        action,
      }
    }
    const baseName = basename(rawCommand)
    if (LATEX_SHELL_EXEC_RE.test(baseName) || !LATEX_PATH_RE.test(rawCommand)) {
      return {
        ...base,
        status: 'failed',
        summary: '不支持的 LaTeX 可执行文件',
        detail: 'LaTeX 自定义可执行文件名必须对应 tectonic / xelatex / pdflatex / lualatex。',
        action,
      }
    }
    const issue = pathIssue(rawCommand, 'file')
    if (issue) {
      return {
        ...base,
        status: 'failed',
        summary: `LaTeX ${commandIssues[issue]}`,
        detail: `配置的 LaTeX 路径不可用（${commandIssues[issue]}）。`,
        action,
      }
    }
    if (!isExecutableLatexFile(rawCommand)) {
      return {
        ...base,
        status: 'failed',
        summary: 'LaTeX 路径不可执行',
        detail: '配置的 LaTeX 文件缺少可执行权限。',
        action,
      }
    }
    const engineMatch = LATEX_PATH_RE.exec(rawCommand)
    const engine = engineMatch?.[1]?.toLowerCase() ?? toolchain
    return {
      ...base,
      status: 'ready',
      summary: `已检测到 ${engine}`,
      detail: `本地 LaTeX 编译引擎就绪（${truncate(rawCommand, 120)}）。`,
    }
  }

  const candidates = toolchain === 'auto' ? LATEX_ENGINES : [toolchain]
  for (const engine of candidates) {
    const resolved = findLatexInPath(engine)
    if (resolved) {
      details.push(`解析路径：${truncate(resolved, 120)}`)
      return {
        ...base,
        status: 'ready',
        summary: `已检测到 ${engine}`,
        detail: `本地 LaTeX 编译引擎就绪（${truncate(resolved, 120)}）。`,
      }
    }
  }

  return {
    ...base,
    status: 'missing',
    summary: toolchain === 'auto' ? '未检测到本地 LaTeX 引擎' : `未检测到 ${toolchain}`,
    detail: '未配置本地 LaTeX 编译环境，论文手稿暂无法编译 PDF；可前往「设置 -> 环境与工具链」配置 tectonic / xelatex / pdflatex。',
    action,
  }
}

export async function handleDiagnostics(
  ctx: Context,
  ws: WerdenWorkspaceService,
  host: ModelHost | undefined,
  signal: AbortSignal,
): Promise<BridgeDiagnostics> {
  signal.throwIfAborted()
  const [model, mineru, vision, digup, tavotto] = await Promise.all([
    modelCheck(host, ws),
    mineruCheck(ctx, ws),
    visionCheck(ctx, ws, host),
    digupCheck(ctx, ws, signal),
    tavottoCheck(ctx, ws, signal),
  ])
  signal.throwIfAborted()
  const math = mathCheck(ctx, ws)
  const externalCli = externalCliCheck(ws)
  const latex = latexCheck(ws)
  const checks: BridgeDiagnosticCheck[] = [
    {
      id: 'workspace',
      label: '科研数据仓读写',
      status: 'ready',
      summary: `Schema v${WORKSPACE_SCHEMA_VERSION} · 布局 v${SCIENCE_LAYOUT_VERSION}`,
      detail: '所有课题共用同一个数据根，读写与 SQLite 事实账本可用。',
      details: [
        `数据仓位置：${ws.locations.workspace}`,
        `事实账本：${SCIENCE_LAYOUT.database}`,
        `对象唯一真身：${SCIENCE_LAYOUT.objectsRoot}/`,
        `共享论文与素材：${SCIENCE_LAYOUT.librarySources}/ 与 ${SCIENCE_LAYOUT.libraryMaterials}/`,
        `按需导出：${SCIENCE_LAYOUT.topicsRoot}/`,
        ...(ws.locations.reason ? [ws.locations.reason] : []),
      ],
    },
    model.check,
    mineru,
    vision,
    latex,
    ...(digup ? [digup.check] : []),
    ...(tavotto ? [tavotto] : []),
    ...(math ? [math] : []),
    ...(externalCli ? [externalCli] : []),
  ]
  const pending = checks.filter(check => check.status !== 'ready')
  return {
    // This legacy field is copied into diagnostic summaries, never used as an OS path.
    storageRoot: ws.locations.workspace,
    schemaVersion: WORKSPACE_SCHEMA_VERSION,
    layoutVersion: SCIENCE_LAYOUT_VERSION,
    components: componentsOf(ctx),
    checks,
    index: digup?.index ?? {figures:0,texts:0},
    degraded: pending.length > 0,
    reason: pending.length > 0 ? pending.map(check => check.label).join('、') : null,
    generatedAt: Date.now(),
  }
}
