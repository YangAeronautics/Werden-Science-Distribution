import { execFile } from 'node:child_process'
import { accessSync, constants, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, delimiter, dirname, isAbsolute, join, relative, sep } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { defineTool, ToolArgsError, type ToolRunContext } from '@deepseek-ai/dsh-tools'
import { turnProvenance } from '@werden-science/dsh-agents'
import {
  validateObjectDocument,
  type BridgePreferences,
  type ManuscriptCompileState,
  type ObjectProvenance,
} from '@werden-science/dsh-contracts'
import type { ObjectBatchWriteEntry, WerdenWorkspaceService } from '@werden-science/dsh-workspace'
import { fail, loadManuscript, requirePrimaryManuscript, scope, type ToolExec } from './common.ts'
import { venueRegistry } from './venue-registry.ts'
import { manuscriptAssetPath, sha256Hex } from './assets.ts'

export const LATEX_ENV_UNCONFIGURED_REASON =
  '未配置本地 LaTeX 编译环境，请前往「设置 -> 环境与工具链」配置 tectonic / xelatex / pdflatex。'

export type LatexEngine = 'tectonic' | 'xelatex' | 'pdflatex' | 'lualatex'
export type CompileMode = 'blind' | 'camera_ready'

const SUPPORTED_ENGINES: readonly LatexEngine[] = ['tectonic', 'xelatex', 'pdflatex', 'lualatex']
const BARE_ENGINE_RE = /^(tectonic|xelatex|pdflatex|lualatex)(?:\.exe)?$/i
const PATH_ENGINE_RE = /(?:^|[-_/\\])(tectonic|xelatex|pdflatex|lualatex)(?:[-_.][^/\\]*)?(?:\.exe)?$/i
const SHELL_EXECUTABLE_RE = /^(?:sh|bash|zsh|dash|ksh|csh|tcsh|fish|cmd|pwsh|powershell|wscript|cscript|mshta)(?:\.exe|\.cmd|\.bat)?$/i
const SHELL_ESCAPE_RE = /(?:^|\s)--?shell-escape(?:\s|=|$)/i
const SHELL_METACHAR_RE = /[\0-\x1f\x7f;&|`$<>()!*?'"\r\n]/
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024
const MAX_LOG_BYTES = 512 * 1024
const DEFAULT_COMPILE_TIMEOUT_MS = 60_000

export interface LatexToolchainProbeResult {
  readonly available: boolean
  readonly configured: boolean
  readonly engine?: LatexEngine
  readonly command?: string
  readonly invalidCode?: 'LATEX_SHELL_ESCAPE_FORBIDDEN' | 'INVALID_LATEX_COMMAND'
  readonly reason: string
}

export interface CompileManuscriptOptions {
  readonly mode: CompileMode
  readonly topicId?: string
  readonly provenance?: ObjectProvenance
  readonly timeoutMs?: number
  readonly renderPreview?: boolean
}

export type CompileManuscriptResult =
  | {
      readonly ok: true
      readonly warnings: NonNullable<ManuscriptCompileState['warnings']>
      readonly degraded: false
      readonly objectId: string
      readonly draftRevision: number
      readonly mode: CompileMode
      readonly engine: LatexEngine
      readonly pdfRelPath: string
      readonly logRelPath: string
      readonly synctexRelPath?: string
      readonly pageCount?: number
      readonly layoutWarnings: readonly string[]
      readonly previewRelPaths?: readonly string[]
      readonly previewPaths?: readonly string[]
      readonly previewDegraded?: boolean
      readonly previewReason?: string
      readonly compileState: ManuscriptCompileState
      readonly diagnostics: readonly string[]
    }
  | {
      readonly ok: false
      readonly degraded: true
      readonly code: 'LATEX_ENV_UNCONFIGURED' | 'LATEX_COMPILE_FAILED'
      readonly reason: string
      readonly objectId: string
      readonly draftRevision: number
      readonly mode: CompileMode
      readonly engine?: LatexEngine
      readonly compileState: ManuscriptCompileState
      readonly diagnostics: readonly string[]
    }

function isExecutableFile(filePath: string): boolean {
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

function findInPath(commandName: string): string | undefined {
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
      if (isExecutableFile(full)) return full
    }
  }
  return undefined
}

function detectEngineFromName(name: string, fallback?: BridgePreferences['latexToolchain']): LatexEngine | undefined {
  const match = PATH_ENGINE_RE.exec(name)
  if (match?.[1]) {
    return match[1].toLowerCase() as LatexEngine
  }
  if (fallback && fallback !== 'auto' && fallback !== 'none') {
    return fallback
  }
  return undefined
}

/**
 * Non-blocking binary availability check for local LaTeX toolchains.
 * Validates custom `latexCommand` safely and never spawns child processes or invokes a shell.
 */
export function probeLatexToolchain(
  prefs?: Pick<BridgePreferences, 'latexToolchain' | 'latexCommand'>,
): LatexToolchainProbeResult {
  const toolchain = prefs?.latexToolchain ?? 'auto'
  const rawCommand = prefs?.latexCommand?.trim() ?? ''

  if (toolchain === 'none') {
    return {
      available: false,
      configured: false,
      reason: LATEX_ENV_UNCONFIGURED_REASON,
    }
  }

  if (rawCommand) {
    if (SHELL_ESCAPE_RE.test(rawCommand)) {
      return {
        available: false,
        configured: true,
        invalidCode: 'LATEX_SHELL_ESCAPE_FORBIDDEN',
        reason: '安全策略禁止使用 -shell-escape 参数',
      }
    }
    if (rawCommand.startsWith('-') || SHELL_METACHAR_RE.test(rawCommand)) {
      return {
        available: false,
        configured: true,
        invalidCode: 'INVALID_LATEX_COMMAND',
        reason: 'LaTeX 可执行命令包含非法字符或参数标志',
      }
    }

    const hasPathSeparator = rawCommand.includes('/') || rawCommand.includes('\\') || /^[a-z]:/i.test(rawCommand)
    if (!hasPathSeparator) {
      const bareMatch = BARE_ENGINE_RE.exec(rawCommand)
      if (!bareMatch?.[1]) {
        return {
          available: false,
          configured: true,
          invalidCode: 'INVALID_LATEX_COMMAND',
          reason: '仅允许配置 tectonic / xelatex / pdflatex / lualatex 命令或绝对可执行文件路径',
        }
      }
      const engine = bareMatch[1].toLowerCase() as LatexEngine
      const resolved = findInPath(rawCommand)
      if (!resolved) {
        return {
          available: false,
          configured: true,
          engine,
          reason: LATEX_ENV_UNCONFIGURED_REASON,
        }
      }
      return {
        available: true,
        configured: true,
        engine,
        command: resolved,
        reason: `已检测到 ${engine}（${resolved}）`,
      }
    }

    const segments = rawCommand.split(/[\\/]+/)
    if (!isAbsolute(rawCommand) || segments.includes('..')) {
      return {
        available: false,
        configured: true,
        invalidCode: 'INVALID_LATEX_COMMAND',
        reason: 'LaTeX 自定义路径必须为不包含 .. 的绝对路径',
      }
    }
    const base = basename(rawCommand)
    if (SHELL_EXECUTABLE_RE.test(base) || !PATH_ENGINE_RE.test(rawCommand)) {
      return {
        available: false,
        configured: true,
        invalidCode: 'INVALID_LATEX_COMMAND',
        reason: 'LaTeX 自定义可执行文件名必须对应 tectonic / xelatex / pdflatex / lualatex',
      }
    }
    const engine = detectEngineFromName(rawCommand, toolchain)
    if (!engine) {
      return {
        available: false,
        configured: true,
        invalidCode: 'INVALID_LATEX_COMMAND',
        reason: '无法识别配置的 LaTeX 引擎类型',
      }
    }
    if (!isExecutableFile(rawCommand)) {
      return {
        available: false,
        configured: true,
        engine,
        reason: LATEX_ENV_UNCONFIGURED_REASON,
      }
    }
    return {
      available: true,
      configured: true,
      engine,
      command: rawCommand,
      reason: `已检测到 ${engine}（${rawCommand}）`,
    }
  }

  const candidates: readonly LatexEngine[] = toolchain === 'auto' ? SUPPORTED_ENGINES : [toolchain]
  for (const engine of candidates) {
    const resolved = findInPath(engine)
    if (resolved) {
      return {
        available: true,
        configured: true,
        engine,
        command: resolved,
        reason: `已检测到 ${engine}（${resolved}）`,
      }
    }
  }

  return {
    available: false,
    configured: toolchain !== 'auto',
    ...(toolchain !== 'auto' ? { engine: toolchain } : {}),
    reason: LATEX_ENV_UNCONFIGURED_REASON,
  }
}

export function activeTex(source: string) {
  return source.replace(/(?:\\.|%[^\r\n]*)/g, token => token.startsWith('%') ? ' '.repeat(token.length) : token)
}

export function applyBlindMacro(mainTex: string, mode: CompileMode = 'blind'): string {
  return adaptBlindMode(mainTex, mode).source
}

function adaptBlindMode(mainTex: string, mode: CompileMode) {
  const active = activeTex(mainTex)
  const toggle = mode === 'blind' ? '\\blindtrue' : '\\blindfalse'
  const hasToggle = /\\blind(?:true|false)\b/.test(active)
  const pattern = /\\newif\s*\\ifblind\b|\\blind(?:true|false)\b|\\usepackage\s*(?:\[([^\]]*)\]\s*)?\{\s*cvpr\s*\}/g
  let result = mainTex
  const matches = [...active.matchAll(pattern)]
  for (const match of matches.reverse()) {
    const replacement = match[0].startsWith('\\newif') ? match[0] + (hasToggle ? '' : `\n${toggle}`)
      : match[0].startsWith('\\blind') ? toggle
      : mode === 'blind' ? '\\usepackage[review]{cvpr}'
      : match[1]?.split(',').some(option => option.trim() === 'pagenumbers') ? '\\usepackage[pagenumbers]{cvpr}' : '\\usepackage{cvpr}'
    result = result.slice(0, match.index) + replacement + result.slice(match.index + match[0].length)
  }
  return { source: result, supported: matches.length > 0 }
}

function buildEngineArgs(engine: LatexEngine, outDir: string): string[] {
  const args = engine === 'tectonic'
    ? ['main.tex', '--synctex', '--outdir', outDir]
    : ['-interaction=nonstopmode', '-halt-on-error', '-no-shell-escape', '-synctex=1', `-output-directory=${outDir}`, 'main.tex']
  if (args.some(arg => SHELL_ESCAPE_RE.test(arg))) {
    fail('安全策略禁止传递 -shell-escape 参数', 'LATEX_SHELL_ESCAPE_FORBIDDEN')
  }
  return args
}

function runCommandNoShell(
  command: string,
  args: readonly string[],
  cwd: string,
  timeoutMs: number,
  signal?: AbortSignal,
  env?: NodeJS.ProcessEnv,
): Promise<{ readonly exitCode: number | null; readonly stdout: string; readonly stderr: string; readonly timedOut: boolean }> {
  signal?.throwIfAborted()
  return new Promise((resolve, reject) => {
    let settled = false
    let timedOut = false
    let aborted = false
    let terminating = false
    let killEscalation: ReturnType<typeof setTimeout> | undefined
    let hardCapTimer: ReturnType<typeof setTimeout> | undefined

    const finish = (
      outcome:
        | { readonly ok: true; readonly result: { readonly exitCode: number | null; readonly stdout: string; readonly stderr: string; readonly timedOut: boolean } }
        | { readonly ok: false; readonly error: unknown },
    ) => {
      if (settled) return
      settled = true
      if (killEscalation) clearTimeout(killEscalation)
      if (hardCapTimer) clearTimeout(hardCapTimer)
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      if (aborted || signal?.aborted) {
        const abortErr = new Error('LaTeX compilation aborted')
        abortErr.name = 'AbortError'
        reject(abortErr)
        return
      }
      if (!outcome.ok) {
        reject(outcome.error)
        return
      }
      resolve(outcome.result)
    }

    const child = execFile(
      command,
      [...args],
      {
        cwd,
        ...(env && { env }),
        shell: false,
        windowsHide: true,
        maxBuffer: MAX_LOG_BYTES * 2,
      },
      (error, stdout, stderr) => {
        if (error) {
          const errWithCode = error as NodeJS.ErrnoException & { code?: number | string }
          if (typeof errWithCode.code === 'string' && errWithCode.code === 'ENOENT') {
            finish({ ok: false, error: new HarnessError('LaTeX 可执行文件不存在', 'LATEX_ENV_UNCONFIGURED', { cause: error }) })
            return
          }
          const exitCode = typeof errWithCode.code === 'number' ? errWithCode.code : 1
          finish({ ok: true, result: { exitCode, stdout: stdout ?? '', stderr: stderr ?? '', timedOut } })
          return
        }
        finish({ ok: true, result: { exitCode: 0, stdout: stdout ?? '', stderr: stderr ?? '', timedOut: false } })
      },
    )

    const terminateChild = () => {
      if (terminating) return
      terminating = true
      try {
        child.kill('SIGTERM')
      } catch (cause) {
        if ((cause as NodeJS.ErrnoException).code !== 'ESRCH') {
          void cause
        }
      }
      killEscalation = setTimeout(() => {
        try {
          child.kill('SIGKILL')
        } catch (cause) {
          if ((cause as NodeJS.ErrnoException).code !== 'ESRCH') {
            void cause
          }
        }
        if (process.platform === 'win32' && child.pid !== undefined) {
          try {
            execFile(
              'taskkill',
              ['/pid', String(child.pid), '/T', '/F'],
              { shell: false, windowsHide: true },
              killErr => {
                if (killErr) void killErr
              },
            )
          } catch (cause) {
            void cause
          }
        }
      }, 250)
      killEscalation.unref()

      hardCapTimer = setTimeout(() => {
        finish({
          ok: true,
          result: { exitCode: 1, stdout: '', stderr: '', timedOut },
        })
      }, 5000)
      hardCapTimer.unref()
    }

    const timer = setTimeout(() => {
      timedOut = true
      terminateChild()
    }, timeoutMs)
    timer.unref()

    const onAbort = () => {
      aborted = true
      clearTimeout(timer)
      terminateChild()
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

function assertNoSymlinks(dir: string, root: string = dir): void {
  const entries = readdirSync(dir, { withFileTypes: true })
  for (const entry of entries) {
    const full = join(dir, entry.name)
    const st = lstatSync(full)
    if (st.isSymbolicLink() || (st.isFile() && st.nlink !== 1)) {
      throw new HarnessError(`编译输出包含不安全链接: ${relative(root, full)}`, 'OBJECT_LINK')
    }
    if (st.isDirectory()) {
      assertNoSymlinks(full, root)
    }
  }
}

function readPlainOutputFile(path: string, limit = MAX_OUTPUT_BYTES): Buffer | undefined {
  const st = lstatSync(path, { throwIfNoEntry: false })
  if (!st) return undefined
  if (st.isSymbolicLink() || !st.isFile() || st.nlink !== 1) {
    throw new HarnessError('编译输出文件不是安全的常规文件', 'OBJECT_LINK')
  }
  if (st.size > limit) {
    throw new HarnessError('编译输出文件超过 64 MiB 体积上限', 'ASSET_LIMIT')
  }
  return readFileSync(path)
}

function extractTexDiagnostics(logText: string): string[] {
  const lines = logText.split(/\r?\n/)
  const findings: string[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]?.trim() ?? ''
    if (!line) continue
    if (line.startsWith('!') || /^error:/i.test(line) || /^.+?:\d+:\s/.test(line)) {
      const next = lines[i + 1]?.trim()
      const combined = next && /^l\.\d+\s/.test(next) ? `${line} (${next})` : line
      findings.push(combined.slice(0, 240))
      if (findings.length >= 10) break
    }
  }
  if (!findings.length) {
    const tail = lines.map(l => l.trim()).filter(Boolean).slice(-3)
    for (const item of tail) findings.push(item.slice(0, 240))
  }
  return findings
}

export function compileWarnings(log: string, bibLog: string, bibtexRan: boolean, pageLimit?: number) {
  const keys = (pattern: RegExp) => [...new Set([...log.matchAll(pattern)].map(match => match[1]!))]
  const undefinedCitations = keys(/Citation\s+[`']([^'`\r\n]+)['`](?:\s+on page\s+\S+)?\s+undefined/gi)
  const undefinedReferences = keys(/Reference\s+[`']([^'`\r\n]+)['`](?:\s+on page\s+\S+)?\s+undefined/gi)
  for (const match of bibLog.matchAll(/database entry for ["'`]([^"'`\r\n]+)["'`]/gi)) {
    if (!undefinedCitations.includes(match[1]!)) undefinedCitations.push(match[1]!)
  }
  const pageCount = Number(/Output written on [\s\S]*?\((\d+) pages?\b/i.exec(log)?.[1]) || undefined
  const exceedsPageLimit = pageCount !== undefined && pageLimit !== undefined && pageCount > pageLimit
  const messages = [...new Set(bibLog.split(/\r?\n/).filter(line => /Warning--|no \\citation|couldn't open|not found/i.test(line)))]
  if (undefinedCitations.length || /undefined citations/i.test(log)) messages.push(`未解析的引用：${undefinedCitations.join(', ') || '请检查参考文献'}`)
  if (undefinedReferences.length || /undefined references/i.test(log)) messages.push(`未解析的交叉引用：${undefinedReferences.join(', ') || '请检查标签'}`)
  if (exceedsPageLimit) messages.push(`PDF 共 ${pageCount} 页，超过 ${pageLimit} 页，请核对正文页数（总页数包含参考文献）`)
  return { undefinedCitations, undefinedReferences, bibtexRan, ...(pageCount && { pageCount }), ...(pageLimit && { exceedsPageLimit }), messages }
}

function extractTexLayoutSummary(logText: string): { readonly pageCount?: number; readonly layoutWarnings: readonly string[] } {
  const pageMatch = /Output written on .*\((\d+)\s+pages?/i.exec(logText)
  const pageCount = pageMatch?.[1] ? Number.parseInt(pageMatch[1], 10) : undefined
  const warnings: string[] = []
  const seen = new Set<string>()
  const pushWarn = (msg: string) => {
    const clipped = msg.trim().slice(0, 220)
    if (!clipped || seen.has(clipped) || warnings.length >= 12) return
    seen.add(clipped)
    warnings.push(clipped)
  }
  for (const rawLine of logText.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line) continue
    const overfull = /^Overfull \\hbox \((\d+(?:\.\d+)?)pt too wide\)/.exec(line)
    if (overfull?.[1] && Number.parseFloat(overfull[1]) >= 6.0) {
      pushWarn(line)
      continue
    }
    const underfullVbox = /^Underfull \\vbox \(badness (\d+)\)/.exec(line)
    if (underfullVbox?.[1] && Number.parseInt(underfullVbox[1], 10) >= 5000) {
      pushWarn(line)
      continue
    }
    const underfullHbox = /^Underfull \\hbox \(badness (\d+)\)/.exec(line)
    if (underfullHbox?.[1] && Number.parseInt(underfullHbox[1], 10) >= 2500) {
      pushWarn(line)
      continue
    }
    if (
      /^LaTeX Warning: (?:Citation|Reference|Float too large|There were undefined)/i.test(line)
      || /^Package natbib Warning: Citation/i.test(line)
      || /^Package hyperref Warning: Token not allowed/i.test(line)
    ) {
      pushWarn(line)
    }
  }
  return {
    ...(pageCount !== undefined && Number.isFinite(pageCount) ? { pageCount } : {}),
    layoutWarnings: warnings,
  }
}

function parsePreviewPageNumber(filename: string): number {
  const match = /-(\d+)\.png$/i.exec(filename)
  return match?.[1] ? Number.parseInt(match[1], 10) : 0
}

export async function compileManuscriptPdf(
  ws: WerdenWorkspaceService,
  objectId: string,
  expectedRevision: number,
  options: CompileManuscriptOptions,
  signal?: AbortSignal,
): Promise<CompileManuscriptResult> {
  signal?.throwIfAborted()
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
    fail('expectedRevision 必须是非负安全整数', 'INVALID_ARGS')
  }
  if (options.mode !== 'blind' && options.mode !== 'camera_ready') {
    fail('mode 仅支持 blind 或 camera_ready', 'INVALID_ARGS')
  }

  const { shell, doc } = await loadManuscript(ws, objectId, expectedRevision)
  const topicId = options.topicId ?? shell.topicId
  requirePrimaryManuscript(ws, objectId, topicId)

  const prefs = ws.preferences?.getPreferences()
  const templateId = doc.templateMeta?.templateId ?? doc.venueSelection.latexTemplateId
  const template = venueRegistry.find(item => item.templateId === templateId)
  const preferred = template?.year && !prefs?.latexCommand && (prefs?.latexToolchain ?? 'auto') === 'auto'
    ? probeLatexToolchain({ latexToolchain: 'pdflatex' }) : undefined
  const probe = preferred?.available ? preferred : probeLatexToolchain(prefs)
  if (probe.invalidCode) {
    fail(probe.reason, probe.invalidCode)
  }

  // A blind request must never be mistaken for a valid template awaiting an engine.
  const main = options.mode === 'blind' ? await readMain() : undefined
  if (main && !main.supported) {
    fail('main.tex 缺少匿名开关。请用 \\newif\\ifblind 控制作者信息，使用支持双盲的会议模板，或选择 camera_ready 实名编译。', 'BLIND_MODE_UNSUPPORTED')
  }

  if (!probe.available || !probe.command || !probe.engine) {
    const nextCompileState: ManuscriptCompileState = {
      status: 'unconfigured',
      ...(doc.compileState?.mainPdfRelPath ? { mainPdfRelPath: doc.compileState.mainPdfRelPath } : {}),
      ...(doc.compileState?.blindPdfRelPath ? { blindPdfRelPath: doc.compileState.blindPdfRelPath } : {}),
      ...(doc.compileState?.synctexRelPath ? { synctexRelPath: doc.compileState.synctexRelPath } : {}),
      diagnostics: [LATEX_ENV_UNCONFIGURED_REASON],
    }
    const nextDoc = validateObjectDocument('manuscript', {
      ...doc,
      compileState: nextCompileState,
    })
    const updatedShell = await ws.objects.writeBatch(
      objectId,
      [
        {
          folder: 'draft',
          name: 'manuscript.json',
          content: JSON.stringify(nextDoc),
          expectedKind: 'manuscript',
        },
      ],
      expectedRevision,
      options.provenance,
      () => {
        signal?.throwIfAborted()
        requirePrimaryManuscript(ws, objectId, topicId)
      },
    )
    return {
      ok: false,
      degraded: true,
      code: 'LATEX_ENV_UNCONFIGURED',
      reason: LATEX_ENV_UNCONFIGURED_REASON,
      objectId,
      draftRevision: updatedShell.draftRevision,
      mode: options.mode,
      compileState: nextCompileState,
      diagnostics: [LATEX_ENV_UNCONFIGURED_REASON],
    }
  }

  async function readMain() {
    try {
      const bytes = await ws.objects.readBytes(objectId, 'main.tex')
      return adaptBlindMode(bytes.toString(), options.mode)
    } catch (cause) {
      const code = (cause as { code?: string }).code
      if (code === 'ENOENT' || code === 'OBJECT_FILE_NOT_FOUND') {
        throw new HarnessError('缺少编译入口文件 draft/main.tex', 'DRAFT_MAIN_TEX_MISSING', { cause })
      }
      throw cause
    }
  }
  const stagedMain = main ?? await readMain()
  const stagingRoot = mkdtempSync(join(tmpdir(), `werden-tex-${objectId.slice(0, 8)}-`))
  let primaryError = false
  try {
    let usesBib = shell.draftFiles.includes('main.bib')
    const largeFigures = new Set<string>()
    for (const asset of doc.managedAssetsManifest ?? []) {
      if (asset.kind !== 'figure' || !asset.targetRelPath.startsWith('assets/')) continue
      const name = manuscriptAssetPath(asset)
      if (!/^figures\/[\w-]+\.(?:pdf|png|svg)$/.test(name) || largeFigures.has(name)) {
        fail('受管图表路径无效或重复，请核对附件清单。', 'MANUSCRIPT_ASSET_INTEGRITY')
      }
      const bytes = await ws.objects.readAssetBytes(objectId, asset.targetRelPath.slice(7))
      if (!asset.sourceSha256 || sha256Hex(bytes) !== asset.sourceSha256.toLowerCase()) {
        fail(`附件 ${asset.targetRelPath} 的 SHA-256 校验失败，请恢复该版本的原始附件。`, 'MANUSCRIPT_ASSET_INTEGRITY')
      }
      mkdirSync(join(stagingRoot, 'figures'), { recursive: true })
      writeFileSync(join(stagingRoot, name), bytes, { flag: 'wx' })
      largeFigures.add(name)
    }
    signal?.throwIfAborted()
    for (const relPath of shell.draftFiles) {
      signal?.throwIfAborted()
      if (relPath === 'manuscript.json' || largeFigures.has(relPath)) continue
      const normalizedRel = relPath.split('/').join(sep)
      const dest = join(stagingRoot, normalizedRel)
      mkdirSync(dirname(dest), { recursive: true })
      const bytes = relPath === 'main.tex' ? stagedMain.source : await ws.objects.readBytes(objectId, relPath)
      if (relPath.endsWith('.tex') && /\\bibliography\s*\{/.test(activeTex(bytes.toString()))) usesBib = true
      writeFileSync(dest, bytes, { flag: 'wx' })
    }

    const outDir = join(stagingRoot, '.werden-out')
    mkdirSync(outDir, { recursive: true })

    const timeoutMs = typeof options.timeoutMs === 'number' && Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
      ? Math.min(300_000, Math.trunc(options.timeoutMs))
      : DEFAULT_COMPILE_TIMEOUT_MS
    const args = buildEngineArgs(probe.engine, outDir)
    const deadline = Date.now() + timeoutMs
    const run = async (command: string, argv: string[], cwd: string, env?: NodeJS.ProcessEnv) => {
      signal?.throwIfAborted()
      const remaining = deadline - Date.now()
      if (remaining <= 0) return { timedOut: true, exitCode: 1, stdout: '', stderr: '' }
      const result = await runCommandNoShell(command, argv, cwd, remaining, signal, env)
      signal?.throwIfAborted()
      assertNoSymlinks(stagingRoot)
      return result
    }
    let runResult = await run(probe.command, args, stagingRoot)
    let bibLog = '', bibtexRan = false, bibFailed = false
    const aux = readPlainOutputFile(join(outDir, 'main.aux'))?.toString() ?? ''
    const hasBibData = /\\bibdata\s*\{/.test(aux)
    if (probe.engine !== 'tectonic' && !runResult.timedOut && runResult.exitCode === 0 && (usesBib || hasBibData)) {
      if (hasBibData) {
        const sibling = join(dirname(probe.command), process.platform === 'win32' ? 'bibtex.exe' : 'bibtex')
        const bibtex = isExecutableFile(sibling) ? sibling : findInPath('bibtex')
        if (bibtex) {
          const search = `${stagingRoot.replaceAll('\\', '/')}${delimiter}`
          bibtexRan = true
          const bib = await run(bibtex, ['main'], outDir, { ...process.env, BIBINPUTS: search, BSTINPUTS: search })
          bibLog = [readPlainOutputFile(join(outDir, 'main.blg'), MAX_LOG_BYTES)?.toString() || bib.stdout, bib.stderr].join('\n')
          const empty = !/\\citation\{/.test(aux) && /no \\citation/i.test(bibLog) && /there was 1 error message/i.test(bibLog)
          if (bib.timedOut || (bib.exitCode !== 0 && !empty)) {
            bibFailed = true
            runResult = bib
          } else if (!readPlainOutputFile(join(outDir, 'main.bbl'))?.length) bibLog += '\nWarning--BibTeX 未生成参考文献列表'
        } else bibLog = 'Warning--未找到 BibTeX，参考文献未生成'
      } else bibLog = 'Warning--未检测到 AUX 的 bibdata，未运行 BibTeX'
      for (let pass = 2; pass <= 3 && runResult.exitCode === 0 && !runResult.timedOut; pass++) {
        runResult = await run(probe.command, args, stagingRoot)
      }
    } else if (probe.engine !== 'tectonic' && !runResult.timedOut && runResult.exitCode === 0) {
      const pass1Log = readPlainOutputFile(join(outDir, 'main.log'), MAX_LOG_BYTES)?.toString() ?? ''
      if (/Rerun to get (?:cross-references|outlines|citations)/i.test(pass1Log)) {
        runResult = await run(probe.command, args, stagingRoot)
      }
    }
    const outLog = readPlainOutputFile(join(outDir, 'main.log'), MAX_LOG_BYTES)?.toString()
    const logText = outLog || [runResult.stdout, runResult.stderr].filter(Boolean).join('\n')
    const logBytes = Buffer.from([logText, bibLog].filter(Boolean).join('\n'), 'utf8')
    const candidate = doc.venueSelection.candidates.find(item => item.venueName === doc.venueSelection.primaryVenueName)
    const pageLimit = doc.templateMeta?.pageLimit ?? template?.pageLimit ?? (Number.parseInt(candidate?.pageLimit ?? '', 10) || undefined)
    const warnings = compileWarnings(logText, bibLog, bibtexRan, pageLimit)
    const diagnostics = runResult.timedOut
      ? ['LaTeX 编译超时，请检查是否存在死循环或阻塞宏包', ...extractTexDiagnostics(logText)]
      : bibFailed ? ['BibTeX 编译失败', ...extractTexDiagnostics(bibLog)] : extractTexDiagnostics(logText)

    const pdfBytes = readPlainOutputFile(join(outDir, 'main.pdf'), MAX_OUTPUT_BYTES)
    const hasValidPdfHeader = Boolean(pdfBytes && pdfBytes.byteLength >= 5 && pdfBytes.subarray(0, 5).toString('latin1') === '%PDF-')
    const synctexBytes = readPlainOutputFile(join(outDir, 'main.synctex.gz'), MAX_OUTPUT_BYTES)

    if (runResult.exitCode !== 0 || runResult.timedOut || !pdfBytes || !hasValidPdfHeader) {
      const failureDiagnostics = diagnostics.length
        ? diagnostics
        : [!hasValidPdfHeader ? '编译产物缺少有效的 %PDF- 文件头' : `LaTeX 编译失败（退出码 ${String(runResult.exitCode)}）`]
      const nextCompileState: ManuscriptCompileState = {
        status: 'failed',
        warnings,
        engine: probe.engine,
        ...(doc.compileState?.mainPdfRelPath ? { mainPdfRelPath: doc.compileState.mainPdfRelPath } : {}),
        ...(doc.compileState?.blindPdfRelPath ? { blindPdfRelPath: doc.compileState.blindPdfRelPath } : {}),
        ...(doc.compileState?.synctexRelPath ? { synctexRelPath: doc.compileState.synctexRelPath } : {}),
        ...(doc.compileState?.compiledAt ? { compiledAt: doc.compileState.compiledAt } : {}),
        diagnostics: failureDiagnostics,
      }
      const nextDoc = validateObjectDocument('manuscript', {
        ...doc,
        compileState: nextCompileState,
      })
      const failEntries: ObjectBatchWriteEntry[] = [
        ...(logBytes.byteLength > 0 ? [{ folder: 'assets' as const, name: 'build/build.log', content: logBytes }] : []),
        {
          folder: 'draft',
          name: 'manuscript.json',
          content: JSON.stringify(nextDoc),
          expectedKind: 'manuscript',
        },
      ]
      const updatedShell = await ws.objects.writeBatch(
        objectId,
        failEntries,
        expectedRevision,
        options.provenance,
        () => {
          signal?.throwIfAborted()
          requirePrimaryManuscript(ws, objectId, topicId)
        },
      )
      return {
        ok: false,
        degraded: true,
        code: 'LATEX_COMPILE_FAILED',
        reason: failureDiagnostics[0] ?? 'LaTeX 编译失败',
        objectId,
        draftRevision: updatedShell.draftRevision,
        mode: options.mode,
        engine: probe.engine,
        compileState: nextCompileState,
        diagnostics: failureDiagnostics,
      }
    }

    const pdfAssetName = options.mode === 'blind' ? 'main_blind.pdf' : 'main.pdf'
    const pdfRelPath = `assets/${pdfAssetName}`
    const logRelPath = 'assets/build/build.log'
    const synctexRelPath = synctexBytes ? 'assets/build/main.synctex.gz' : undefined
    const compiledAt = new Date().toISOString()
    const { pageCount, layoutWarnings } = extractTexLayoutSummary(logText)

    const previewBatchEntries: ObjectBatchWriteEntry[] = []
    let previewRelPaths: string[] | undefined
    let previewPaths: string[] | undefined
    let previewDegraded: boolean | undefined
    let previewReason: string | undefined

    if (options.renderPreview) {
      const pdftoppmCmd = findInPath('pdftoppm')
      if (!pdftoppmCmd) {
        previewDegraded = true
        previewReason = '未检测到 pdftoppm，已跳过 PDF 逐页截图渲染；请安装 Poppler / TeX Live 后启用视觉自检。'
      } else {
        const previewDir = join(stagingRoot, '.werden-preview')
        mkdirSync(previewDir, { recursive: true })
        const previewPrefix = join(previewDir, 'page')
        const ppmResult = await runCommandNoShell(
          pdftoppmCmd,
          ['-png', '-r', '150', '-f', '1', '-l', '24', join(outDir, 'main.pdf'), previewPrefix],
          stagingRoot,
          Math.min(30_000, timeoutMs),
          signal,
        )
        signal?.throwIfAborted()
        assertNoSymlinks(previewDir)
        const renderedFiles = readdirSync(previewDir)
          .filter(name => /^page-\d+\.png$/i.test(name))
          .sort((a, b) => parsePreviewPageNumber(a) - parsePreviewPageNumber(b))
        if (ppmResult.exitCode !== 0 || ppmResult.timedOut || !renderedFiles.length) {
          previewDegraded = true
          previewReason = ppmResult.timedOut
            ? 'pdftoppm 逐页截图渲染超时'
            : `pdftoppm 逐页截图渲染失败（退出码 ${String(ppmResult.exitCode)}）`
        } else {
          previewRelPaths = []
          previewPaths = []
          for (let idx = 0; idx < renderedFiles.length; idx++) {
            const rawName = renderedFiles[idx]!
            const pngBytes = readPlainOutputFile(join(previewDir, rawName), MAX_OUTPUT_BYTES)
            if (!pngBytes) continue
            const assetName = `preview/page-${String(idx + 1).padStart(2, '0')}.png`
            previewBatchEntries.push({ folder: 'assets', name: assetName, content: pngBytes })
            previewRelPaths.push(`assets/${assetName}`)
            previewPaths.push(`objects/${objectId}/assets/${assetName}`)
          }
          previewDegraded = false
        }
      }
    }

    const nextCompileState: ManuscriptCompileState = {
      status: 'ready',
      engine: probe.engine,
      ...(options.mode === 'camera_ready'
        ? {
            mainPdfRelPath: pdfRelPath,
            ...(doc.compileState?.blindPdfRelPath ? { blindPdfRelPath: doc.compileState.blindPdfRelPath } : {}),
          }
        : {
            blindPdfRelPath: pdfRelPath,
            ...(doc.compileState?.mainPdfRelPath ? { mainPdfRelPath: doc.compileState.mainPdfRelPath } : {}),
          }),
      ...(synctexRelPath
        ? { synctexRelPath }
        : doc.compileState?.synctexRelPath
          ? { synctexRelPath: doc.compileState.synctexRelPath }
          : {}),
      compiledAt,
      warnings,
      diagnostics: warnings.messages,
    }
    const nextDoc = validateObjectDocument('manuscript', {
      ...doc,
      compileState: nextCompileState,
    })

    const successEntries: ObjectBatchWriteEntry[] = [
      { folder: 'assets', name: pdfAssetName, content: pdfBytes },
      { folder: 'assets', name: 'build/build.log', content: logBytes },
      ...(synctexBytes ? [{ folder: 'assets' as const, name: 'build/main.synctex.gz', content: synctexBytes }] : []),
      ...previewBatchEntries,
      {
        folder: 'draft',
        name: 'manuscript.json',
        content: JSON.stringify(nextDoc),
        expectedKind: 'manuscript',
      },
    ]

    const updatedShell = await ws.objects.writeBatch(
      objectId,
      successEntries,
      expectedRevision,
      options.provenance,
      () => {
        signal?.throwIfAborted()
        requirePrimaryManuscript(ws, objectId, topicId)
      },
    )

    return {
      ok: true,
      degraded: false,
      objectId,
      draftRevision: updatedShell.draftRevision,
      mode: options.mode,
      engine: probe.engine,
      pdfRelPath,
      logRelPath,
      ...(synctexRelPath ? { synctexRelPath } : {}),
      ...(pageCount !== undefined ? { pageCount } : {}),
      layoutWarnings,
      ...(previewRelPaths ? { previewRelPaths } : {}),
      ...(previewPaths ? { previewPaths } : {}),
      ...(previewDegraded !== undefined ? { previewDegraded } : {}),
      ...(previewReason ? { previewReason } : {}),
      compileState: nextCompileState,
      warnings,
      diagnostics: warnings.messages,
    }
  } catch (err) {
    primaryError = true
    throw err
  } finally {
    try {
      rmSync(stagingRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
    } catch (cleanupErr) {
      if (!primaryError && !signal?.aborted) {
        throw cleanupErr
      }
    }
  }
}

export function createCompileTool(ctx: Context) {
  return defineTool({
    name: 'werden_manuscript_compile',
    description: '使用工作台已配置的本地 LaTeX 引擎（tectonic / xelatex / pdflatex / lualatex）在隔离目录多轮编译手稿（自动跑 BibTeX 与交叉引用解析），输出排版告警（Overfull \\hbox、未定义引用、页数），并可在 renderPreview=true 时通过 pdftoppm 自动渲染逐页 PNG 截图供 read_image 视觉排查排版。未配置时明确返回 LATEX_ENV_UNCONFIGURED，不伪造 PDF。',
    parameters: {
      objectId: { type: 'string', required: true, description: 'manuscript 对象 UUID。' },
      expectedDraftRevision: { type: 'integer', required: true, description: '读写前核验的草稿修订号。' },
      mode: {
        type: 'string',
        enum: ['blind', 'camera_ready'],
        required: true,
        description: '编译模式：blind（双盲匿名版）或 camera_ready（实名终稿）。',
      },
      renderPreview: {
        type: 'boolean',
        description: '设为 true 时自动用 pdftoppm 将编译出的 PDF 逐页渲染为 PNG 截图（返回 previewPaths），便于随后用 read_image 逐页查看版面、发现溢出/重叠/漂移并迭代修正。建议设为 true。',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          objectId: { type: 'string', required: true },
          draftRevision: { type: 'integer', required: true },
          result: { type: 'object', additionalProperties: true, required: true },
        },
      },
      render: (_args, value) => {
        const res = value.result as Record<string, unknown>
        const notes: string[] = []
        if (res.ok === true) {
          const pages = typeof res.pageCount === 'number' ? `${res.pageCount} 页` : '页数未知'
          const warns = Array.isArray(res.layoutWarnings) ? res.layoutWarnings as string[] : []
          notes.push(`编译成功（${pages}，排版告警 ${warns.length} 条）。`)
          if (warns.length) notes.push(`排版告警：\n- ${warns.join('\n- ')}`)
          if (Array.isArray(res.previewPaths) && res.previewPaths.length) {
            notes.push(`已生成逐页 PNG 截图（共 ${res.previewPaths.length} 页）：${(res.previewPaths as string[]).join(', ')}。请立即调用 read_image 逐页查看排版效果，修正溢出/重叠/表格拥挤/浮动体漂移后重编译。`)
          } else if (res.previewDegraded && typeof res.previewReason === 'string') {
            notes.push(`逐页截图降级：${res.previewReason}`)
          } else {
            notes.push('提示：传入 renderPreview=true 可自动渲染逐页 PNG 截图，供 read_image 视觉自检排版。')
          }
        }
        return [{ type: 'text' as const, text: notes.length ? `${JSON.stringify(value)}\n\n${notes.join('\n')}` : JSON.stringify(value) }]
      },
      presentationMeta: (_args, value) => ({
        werdenCard: 'domain-summary',
        domain: 'manuscript',
        title: '手稿 LaTeX 编译',
        objectId: value.objectId,
      }),
    },
    async execute(args, exec) {
      if (!Number.isSafeInteger(args.expectedDraftRevision) || args.expectedDraftRevision < 0) {
        throw new ToolArgsError(['expectedDraftRevision 必须是非负安全整数'])
      }
      if (args.mode !== 'blind' && args.mode !== 'camera_ready') {
        throw new ToolArgsError(['mode 仅支持 blind 或 camera_ready'])
      }
      const { ws, topicId, binding } = scope(ctx, args.objectId, exec as ToolExec)
      const provenance = turnProvenance(binding, exec as ToolRunContext)
      const result = await compileManuscriptPdf(
        ws,
        args.objectId,
        args.expectedDraftRevision,
        { mode: args.mode, topicId, provenance, renderPreview: Boolean(args.renderPreview) },
        exec.signal,
      )
      return {
        objectId: args.objectId,
        draftRevision: result.draftRevision,
        result: {
          ok: result.ok,
          degraded: result.degraded,
          objectId: result.objectId,
          draftRevision: result.draftRevision,
          mode: result.mode,
          ...(result.engine ? { engine: result.engine } : {}),
          ...(!result.ok
            ? { code: result.code, reason: result.reason }
            : {
                pdfRelPath: result.pdfRelPath,
                logRelPath: result.logRelPath,
                ...(result.synctexRelPath ? { synctexRelPath: result.synctexRelPath } : {}),
                ...(result.pageCount !== undefined ? { pageCount: result.pageCount } : {}),
                layoutWarnings: [...result.layoutWarnings],
                ...(result.previewRelPaths ? { previewRelPaths: [...result.previewRelPaths] } : {}),
                ...(result.previewPaths ? { previewPaths: [...result.previewPaths] } : {}),
                ...(result.previewDegraded !== undefined ? { previewDegraded: result.previewDegraded } : {}),
                ...(result.previewReason ? { previewReason: result.previewReason } : {}),
              }),
          compileState: {
            status: result.compileState.status,
            ...(result.compileState.warnings && { warnings: {
              ...result.compileState.warnings,
              messages: [...result.compileState.warnings.messages],
              undefinedCitations: [...result.compileState.warnings.undefinedCitations],
              undefinedReferences: [...result.compileState.warnings.undefinedReferences],
            } }),
            ...(result.compileState.engine ? { engine: result.compileState.engine } : {}),
            ...(result.compileState.mainPdfRelPath ? { mainPdfRelPath: result.compileState.mainPdfRelPath } : {}),
            ...(result.compileState.blindPdfRelPath ? { blindPdfRelPath: result.compileState.blindPdfRelPath } : {}),
            ...(result.compileState.synctexRelPath ? { synctexRelPath: result.compileState.synctexRelPath } : {}),
            ...(result.compileState.compiledAt ? { compiledAt: result.compileState.compiledAt } : {}),
            ...(result.compileState.diagnostics ? { diagnostics: [...result.compileState.diagnostics] } : {}),
          },
          diagnostics: [...result.diagnostics],
        },
      }
    },
  })
}
