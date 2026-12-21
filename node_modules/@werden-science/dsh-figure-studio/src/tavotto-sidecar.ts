import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, request as httpRequest, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { FigureStudioError } from './errors.ts'
import {
  PINNED_TAVOTTO_SPEC,
  provisionTavottoRuntime,
  readInstallStamp,
  renderTargetLauncher,
  type ProvisionRuntimeOptions,
  type ProvisionRuntimeResult,
} from './tavotto-provision.ts'
import { probeTavotto, type TavottoProbeResult } from './tavotto-detector.ts'

export { FigureStudioError } from './errors.ts'

export type SidecarState = 'stopped' | 'starting' | 'running' | 'degraded' | 'error'

export interface TavottoStatusSnapshot {
  readonly state: SidecarState
  readonly installed: boolean
  readonly version: string | null
  readonly command: string | null
  readonly desktopApp: string | null
  readonly port: number | null
  readonly proxyPort: number | null
  readonly figuresDir: string | null
  readonly openStem: string | null
  readonly embedUrl: string | null
  readonly directUrl: string | null
  readonly pid: number | null
  readonly sessionEstablished: boolean
  readonly degraded: boolean
  readonly reason: string
  readonly installHints: readonly string[]
  readonly runtimeDir: string | null
  readonly managed: boolean
  readonly installSpec: string
}

export interface TavottoStartOptions {
  readonly figuresDir: string
  readonly openStem?: string
  readonly restart?: boolean
  readonly signal?: AbortSignal
}

export interface TavottoSidecarConfig {
  readonly tavottoCommand?: string
  readonly resolveTavottoCommand?: () => string | undefined
  readonly resolvePythonCommand?: () => string | undefined
  readonly preferredPort?: number
  readonly startupTimeoutMs?: number
  /** Install the pinned official wheel when no usable Tavotto executable is found. */
  readonly autoProvision?: boolean
  readonly runtimeDir?: string
  readonly tavottoSpec?: string
  readonly werdenPlotDir?: string | null
  readonly probe?: typeof probeTavotto
  readonly provisionRuntime?: (options: ProvisionRuntimeOptions) => Promise<ProvisionRuntimeResult>
}

interface HandshakePayload {
  readonly ready?: boolean
  readonly port?: number
  readonly pid?: number
  readonly error?: string
}

/**
 * Rewrite Tavotto's `Set-Cookie: tavotto_session=...; SameSite=Strict` so an iframe
 * hosted under `http://localhost:*` or Electron Desktop can persist the HttpOnly
 * session cookie on the trustworthy `127.0.0.1` loopback origin while keeping
 * Tavotto's own nonce + cookie authentication completely intact.
 */
export function rewriteLoopbackSetCookie(header: string | string[] | undefined): string | string[] | undefined {
  if (header === undefined) return undefined
  const rewriteOne = (cookie: string): string => {
    if (!/\btavotto_session=/i.test(cookie)) return cookie
    let next = cookie.replace(/;\s*SameSite=Strict/gi, '; SameSite=None')
    if (!/;\s*SameSite=/i.test(next)) next += '; SameSite=None'
    if (!/;\s*Secure\b/i.test(next)) next += '; Secure'
    return next
  }
  return Array.isArray(header) ? header.map(rewriteOne) : rewriteOne(header)
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolvePromise, reject) => {
    if (signal?.aborted) {
      reject(signal.reason instanceof Error ? signal.reason : new DOMException('Aborted', 'AbortError'))
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolvePromise()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(signal?.reason instanceof Error ? signal.reason : new DOMException('Aborted', 'AbortError'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

export class TavottoSidecarManager {
  private child: ChildProcess | null = null
  private proxyServer: Server | null = null
  private handshakePath: string | null = null
  private state: SidecarState = 'stopped'
  private probe: TavottoProbeResult | null = null
  private probedCommand: string | null = null
  private upstreamPort: number | null = null
  private proxyPort: number | null = null
  private figuresDir: string | null = null
  private openStem: string | null = null
  private nonce: string | null = null
  private sessionEstablished = false
  private lastError = ''
  private stderrTail: string[] = []
  private startPromise: Promise<TavottoStatusSnapshot> | null = null
  private disposed = false

  constructor(private readonly config: TavottoSidecarConfig = {}) {}

  private configuredTavottoCommand(): string {
    return this.config.resolveTavottoCommand?.()?.trim() || this.config.tavottoCommand?.trim() || ''
  }

  async status(signal?: AbortSignal): Promise<TavottoStatusSnapshot> {
    const desired = this.configuredTavottoCommand() || null
    if (!this.probe || this.probedCommand !== desired) {
      const probe = await this.runProbe(signal)
      if (probe.degraded && this.state === 'stopped') {
        this.state = 'degraded'
      } else if (!probe.degraded && this.state === 'degraded') {
        this.state = 'stopped'
      }
    }
    return this.snapshot()
  }

  snapshot(): TavottoStatusSnapshot {
    const installed = this.probe?.installed ?? false
    const embedUrl =
      this.state === 'running' && this.proxyPort !== null
        ? this.sessionEstablished || !this.nonce
          ? `http://127.0.0.1:${this.proxyPort}/`
          : `http://127.0.0.1:${this.proxyPort}/#dnonce=${encodeURIComponent(this.nonce)}`
        : null
    const directUrl =
      this.state === 'running' && this.upstreamPort !== null
        ? `http://127.0.0.1:${this.upstreamPort}/`
        : null

    const degraded = !installed || this.state === 'degraded' || this.state === 'error'
    const reason =
      this.state === 'error'
        ? this.lastError || 'Tavotto 引擎异常退出'
        : this.probe?.degraded
          ? this.probe.reason
          : ''

    return {
      state: this.state,
      installed,
      version: this.probe?.version ?? null,
      command: this.probe?.command ?? null,
      desktopApp: this.probe?.desktopApp ?? null,
      port: this.upstreamPort,
      proxyPort: this.proxyPort,
      figuresDir: this.figuresDir,
      openStem: this.openStem,
      embedUrl,
      directUrl,
      pid: this.child?.pid ?? null,
      sessionEstablished: this.sessionEstablished,
      degraded,
      reason,
      installHints: this.probe?.installHints ?? [
        'uv tool install --python 3.12 "tavotto[worker]"',
        'pipx install "tavotto[worker]"',
      ],
      runtimeDir: this.config.runtimeDir ?? null,
      managed: this.isManagedCommand(this.probe?.command ?? null),
      installSpec: this.installSpec(),
    }
  }

  private installSpec(): string {
    const spec = this.config.tavottoSpec?.trim()
    return spec && spec.length > 0 ? spec : PINNED_TAVOTTO_SPEC
  }

  private isManagedCommand(command: string | null): boolean {
    const runtimeDir = this.config.runtimeDir
    if (!runtimeDir || !command) return false
    const root = resolve(runtimeDir)
    const target = resolve(command)
    return target === root || target.startsWith(`${root}${sep}`)
  }

  private managedCommand(): string | undefined {
    const runtimeDir = this.config.runtimeDir
    if (!runtimeDir || this.configuredTavottoCommand()) return undefined
    const stamp = readInstallStamp(runtimeDir)
    if (!stamp || stamp.spec !== this.installSpec() || !existsSync(stamp.command)) return undefined
    // Self-heal legacy Windows target launchers written without UTF-8 codepage handling,
    // which otherwise mojibake non-ASCII PYTHONPATH values on CP936/GBK cmd.exe.
    if (process.platform === 'win32' && stamp.layout === 'target' && /\.cmd$/i.test(stamp.command)) {
      try {
        const current = readFileSync(stamp.command, 'utf8')
        if (!current.includes('chcp 65001')) {
          const repaired = renderTargetLauncher(stamp.python, join(runtimeDir, 'site'), 'win32')
          writeFileSync(stamp.command, repaired.contents, 'utf8')
        }
      } catch (error) {
        void error
      }
    }
    return stamp.command
  }

  private async runProbe(signal?: AbortSignal, command?: string): Promise<TavottoProbeResult> {
    const explicit = this.configuredTavottoCommand()
    const configured = command ?? (explicit.length > 0 ? explicit : this.managedCommand())
    const probe = this.config.probe ?? probeTavotto
    const result = await probe({
      ...(configured ? { configuredCommand: configured } : {}),
      ...(signal ? { signal } : {}),
    })
    this.probe = result
    this.probedCommand = explicit || null
    return result
  }

  private async ensureInstalled(signal?: AbortSignal): Promise<TavottoProbeResult> {
    let probe = await this.runProbe(signal)
    const explicit = Boolean(this.configuredTavottoCommand())
    const canProvision = this.config.autoProvision !== false && Boolean(this.config.runtimeDir) && !explicit
    if ((probe.installed && probe.command) || !canProvision) return probe

    this.state = 'starting'
    this.lastError = '正在安装官方 Tavotto 运行时…'
    const provision = this.config.provisionRuntime ?? provisionTavottoRuntime
    const preferredPython = this.config.resolvePythonCommand?.()?.trim()
    try {
      const installed = await provision({
        runtimeDir: this.config.runtimeDir ?? '',
        spec: this.installSpec(),
        werdenPlotDir: this.config.werdenPlotDir ?? null,
        ...(preferredPython ? { pythonCandidates: [preferredPython, 'python3.12', 'python3.13', 'python3.11', 'python3.14', 'python3.10', 'python3', 'python'] } : {}),
        ...(signal ? { signal } : {}),
        ...(probe.command && this.isManagedCommand(probe.command) ? { force: true } : {}),
      })
      probe = await this.runProbe(signal, installed.command)
    } catch (error) {
      if (signal?.aborted) throw error
      this.state = 'error'
      this.lastError = error instanceof Error ? error.message : String(error)
      if (error instanceof FigureStudioError) throw error
      throw new FigureStudioError(this.lastError, 'TAVOTTO_PROVISION_FAILED', { cause: error })
    }
    return probe
  }

  async provision(signal?: AbortSignal): Promise<TavottoStatusSnapshot> {
    if (this.disposed) {
      throw new FigureStudioError('Tavotto 托管服务已卸载', 'TAVOTTO_DISPOSED')
    }
    signal?.throwIfAborted()
    await this.ensureInstalled(signal)
    if (this.state === 'starting') this.state = 'stopped'
    return this.snapshot()
  }

  async start(options: TavottoStartOptions): Promise<TavottoStatusSnapshot> {
    if (this.disposed) {
      throw new FigureStudioError('Tavotto 托管服务已卸载', 'TAVOTTO_DISPOSED')
    }
    options.signal?.throwIfAborted()
    const targetDir = resolve(options.figuresDir)
    mkdirSync(targetDir, { recursive: true })

    if (
      !options.restart &&
      this.state === 'running' &&
      this.child &&
      this.child.exitCode === null &&
      this.figuresDir === targetDir &&
      (options.openStem === undefined || options.openStem === this.openStem)
    ) {
      return this.snapshot()
    }

    if (this.startPromise) {
      const running = await this.startPromise
      if (
        !options.restart &&
        running.state === 'running' &&
        running.figuresDir === targetDir &&
        (options.openStem === undefined || options.openStem === running.openStem)
      ) {
        return running
      }
    }

    this.startPromise = this.launchFresh(targetDir, options.openStem, options.signal)
    try {
      return await this.startPromise
    } finally {
      this.startPromise = null
    }
  }

  private async launchFresh(
    targetDir: string,
    openStem: string | undefined,
    signal?: AbortSignal,
  ): Promise<TavottoStatusSnapshot> {
    await this.stop()
    signal?.throwIfAborted()

    const ready = await this.ensureInstalled(signal)
    if (!ready.installed || !ready.command) {
      this.state = 'degraded'
      this.lastError = ready.reason
      throw new FigureStudioError(ready.reason || '本机没有可用的 Tavotto。', 'TAVOTTO_NOT_INSTALLED')
    }

    this.state = 'starting'
    this.lastError = ''
    this.stderrTail = []
    this.figuresDir = targetDir
    this.openStem = openStem ?? null
    this.sessionEstablished = false

    const nonce = randomBytes(32).toString('base64url')
    this.nonce = nonce

    const handshakeFile = join(tmpdir(), `werden-tavotto-handshake-${process.pid}-${Date.now()}.json`)
    this.handshakePath = handshakeFile
    if (existsSync(handshakeFile)) rmSync(handshakeFile, { force: true })

    const args = ['--desktop-sidecar', '--figures', targetDir]
    if (openStem && openStem.trim().length > 0) {
      args.push('--open-stem', openStem.trim())
    }

    const env: NodeJS.ProcessEnv = {
      ...process.env,
      TAVOTTO_DESKTOP_HANDSHAKE: handshakeFile,
      PYTHONUTF8: '1',
    }

    const command = ready.command
    if (!command) {
      throw new FigureStudioError(ready.reason || '本机没有可用的 Tavotto。', 'TAVOTTO_NOT_INSTALLED')
    }
    const isWinBatch = process.platform === 'win32' && /\.(?:cmd|bat)$/i.test(command)
    const quotedWinLine = `"${[command, ...args].map(part => `"${part.replace(/"/g, '""')}"`).join(' ')}"`
    const child = isWinBatch
      ? spawn(process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', quotedWinLine], {
          cwd: targetDir,
          stdio: ['pipe', 'pipe', 'pipe'],
          windowsHide: true,
          windowsVerbatimArguments: true,
          env,
        })
      : spawn(command, args, {
          cwd: targetDir,
          stdio: ['pipe', 'pipe', 'pipe'],
          windowsHide: true,
          env,
        })
    let spawnFailedMessage: string | null = null
    child.on('error', err => {
      spawnFailedMessage = err.message
      this.stderrTail.push(err.message)
    })
    this.child = child

    child.stderr?.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8').trim()
      if (!text) return
      this.stderrTail.push(text)
      if (this.stderrTail.length > 20) this.stderrTail.shift()
    })

    child.once('exit', (code, exitSignal) => {
      if (this.child !== child) return
      this.child = null
      this.upstreamPort = null
      if (!this.disposed && this.state === 'running') {
        this.state = 'error'
        this.lastError = `Tavotto 进程已退出（code=${String(code)}, signal=${String(exitSignal)}）`
      }
      this.cleanupHandshakeFile()
    })

    const hello: Record<string, unknown> = {
      nonce,
      parent_pid: process.pid,
    }
    if (
      typeof this.config.preferredPort === 'number' &&
      this.config.preferredPort >= 1024 &&
      this.config.preferredPort <= 65535
    ) {
      hello.preferred_port = this.config.preferredPort
    }

    // Write the one-line handshake JSON and intentionally keep stdin open:
    // Tavotto watches stdin EOF as parent-exit signal (H38).
    child.stdin?.write(`${JSON.stringify(hello)}\n`)

    const timeoutMs = this.config.startupTimeoutMs ?? 25_000
    const deadline = Date.now() + timeoutMs

    let port: number | null = null
    while (Date.now() < deadline) {
      signal?.throwIfAborted()
      if (child.exitCode !== null || spawnFailedMessage !== null) {
        const tail = this.stderrTail.slice(-4).join(' | ')
        this.state = 'error'
        this.lastError = `Tavotto 启动失败（退出码 ${child.exitCode ?? 'ENOENT'}）${tail ? `：${tail}` : ''}`
        await this.stop()
        throw new FigureStudioError(this.lastError, 'TAVOTTO_START_FAILED')
      }
      if (existsSync(handshakeFile)) {
        try {
          const parsed = JSON.parse(readFileSync(handshakeFile, 'utf8')) as HandshakePayload
          if (parsed.error) {
            this.state = 'error'
            this.lastError = `Tavotto 握手报错：${parsed.error}`
            await this.stop()
            throw new FigureStudioError(this.lastError, 'TAVOTTO_START_FAILED')
          }
          if (parsed.ready === true && typeof parsed.port === 'number' && parsed.port > 0) {
            port = parsed.port
            break
          }
        } catch (err) {
          if (err instanceof FigureStudioError) throw err
        }
      }
      await sleep(120, signal)
    }

    if (port === null) {
      this.state = 'error'
      this.lastError = `等待 Tavotto 启动握手超时（${timeoutMs}ms）`
      await this.stop()
      throw new FigureStudioError(this.lastError, 'TAVOTTO_START_TIMEOUT')
    }

    this.upstreamPort = port
    await this.startLoopbackProxy(port)
    this.state = 'running'
    return this.snapshot()
  }

  private async startLoopbackProxy(upstreamPort: number): Promise<void> {
    await this.stopLoopbackProxy()
    const server = createServer((req: IncomingMessage, res: ServerResponse) => {
      this.forwardProxyRequest(req, res, upstreamPort)
    })

    await new Promise<void>((resolvePromise, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => {
        server.off('error', reject)
        resolvePromise()
      })
    })

    const addr = server.address()
    if (!addr || typeof addr === 'string') {
      server.close()
      throw new FigureStudioError('无法获取本地回环代理端口', 'TAVOTTO_PROXY_FAILED')
    }
    this.proxyServer = server
    this.proxyPort = addr.port
  }

  private forwardProxyRequest(req: IncomingMessage, res: ServerResponse, upstreamPort: number): void {
    const proxyPort = this.proxyPort
    const hostHeader = req.headers.host ?? ''
    if (proxyPort !== null && hostHeader !== `127.0.0.1:${proxyPort}`) {
      res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ code: 'BAD_HOST', error: '仅允许本机回环访问' }))
      return
    }

    const upstreamHost = `127.0.0.1:${upstreamPort}`
    const headers: Record<string, string | string[] | undefined> = { ...req.headers, host: upstreamHost }
    if (typeof headers.origin === 'string' && headers.origin.length > 0) {
      headers.origin = `http://${upstreamHost}`
    }
    if (typeof headers.referer === 'string' && proxyPort !== null) {
      headers.referer = headers.referer.replace(`127.0.0.1:${proxyPort}`, upstreamHost)
    }

    const upstream = httpRequest(
      {
        hostname: '127.0.0.1',
        port: upstreamPort,
        method: req.method ?? 'GET',
        path: req.url ?? '/',
        headers,
      },
      upstreamRes => {
        const outHeaders: Record<string, string | string[] | undefined> = { ...upstreamRes.headers }
        if (outHeaders['set-cookie'] !== undefined) {
          outHeaders['set-cookie'] = rewriteLoopbackSetCookie(outHeaders['set-cookie'])
        }
        const statusCode = upstreamRes.statusCode ?? 502
        if (
          (req.url === '/api/session/bootstrap' || req.url === '/api/desktop/bootstrap') &&
          statusCode >= 200 &&
          statusCode < 300
        ) {
          this.sessionEstablished = true
        }
        if (!res.headersSent) {
          res.writeHead(statusCode, outHeaders)
        }
        upstreamRes.pipe(res)
      },
    )

    upstream.on('error', err => {
      if (!res.headersSent) {
        res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' })
      }
      if (!res.writableEnded) {
        res.end(JSON.stringify({ code: 'TAVOTTO_UPSTREAM_UNAVAILABLE', error: err.message }))
      }
    })

    req.pipe(upstream)
  }

  private async stopLoopbackProxy(): Promise<void> {
    const server = this.proxyServer
    this.proxyServer = null
    this.proxyPort = null
    if (!server) return
    await new Promise<void>(resolvePromise => {
      server.close(() => resolvePromise())
      server.closeAllConnections?.()
    })
  }

  private cleanupHandshakeFile(): void {
    const file = this.handshakePath
    this.handshakePath = null
    if (!file) return
    try {
      rmSync(file, { force: true })
    } catch (_missingHandshakeFile) {
      // File may already have been cleaned up by Tavotto on graceful shutdown.
    }
  }

  async stop(): Promise<void> {
    await this.stopLoopbackProxy()
    const child = this.child
    this.child = null
    this.upstreamPort = null
    this.nonce = null
    this.sessionEstablished = false

    if (child && child.exitCode === null) {
      const exited = new Promise<void>(resolvePromise => {
        child.once('exit', () => resolvePromise())
      })
      try {
        child.stdin?.end()
      } catch (_stdinClosed) {
        // Stdin may already be closed when stopping a crashed sidecar.
      }
      await Promise.race([exited, sleep(1_500)])
      if (child.exitCode === null) {
        try {
          child.kill()
        } catch (_alreadyExited) {
          // Process exited between the exitCode check and kill().
        }
        await Promise.race([exited, sleep(800)])
      }
    }

    this.cleanupHandshakeFile()
    if (this.state !== 'degraded' && this.state !== 'error') {
      this.state = 'stopped'
    }
  }

  async dispose(): Promise<void> {
    this.disposed = true
    await this.stop()
  }
}
