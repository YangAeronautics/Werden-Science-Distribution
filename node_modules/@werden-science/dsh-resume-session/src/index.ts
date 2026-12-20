import { randomUUID } from 'node:crypto'
import { Service, type Context } from '@deepseek-ai/cordis'
import type { Session } from '@deepseek-ai/dsh-session'
import Schema from '@deepseek-ai/schemastery'
import { loadClaudeDialogue, type ReadLimits } from './claude.ts'
import { loadCodexDialogue } from './codex.ts'
import { SESSION_ID } from './boundary.ts'
import { appendImportedHistory, splitContinuation } from './history.ts'
import { claudeRoot, codexRoot, type ResumeSettings } from './roots.ts'
import type { DialogueTurn } from './transcript.ts'

declare module '@deepseek-ai/cordis' {
  interface Context { foreignSessionImport: ForeignSessionImportService }
}

export const name = 'werden-resume-session'

export interface Config extends ResumeSettings {}

export const Config: Schema<Config> = Schema.object({
  claudeRoot: Schema.string().default('').description('Claude Code 配置目录。空字符串表示 CLAUDE_CONFIG_DIR，否则是用户主目录下的 .claude。'),
  codexRoot: Schema.string().default('').description('Codex 主目录。空字符串表示 CODEX_HOME，否则是用户主目录下的 .codex。'),
  maxSessions: Schema.number().min(1).max(100).default(30).description('列表默认条数。'),
  maxReadBytes: Schema.number().min(1024).max(8_000_000).default(4_000_000).description('单个会话文件的读取上限。'),
  maxTranscriptChars: Schema.number().min(1000).max(100_000).default(24_000).description('导入上下文的字符上限，超出时保留最近的回合。'),
})

export interface ImportRequest {
  readonly source: 'claude-code' | 'codex'
  readonly foreignSessionId: string
  readonly targetSessionId: string
  readonly instruction?: string
}

export interface ImportResult {
  readonly sessionId: string
  readonly importedTurns: number
  readonly running: boolean
  readonly degraded: boolean
  readonly reason: string
  readonly prompt?: string
}

interface PromptHost {
  prompt(request: { sessionId: string, requestId: string, mode: 'queue' | 'steer', content: { type: 'text', text: string }[] }, signal: AbortSignal): Promise<unknown>
}

interface SessionHost { get(id: string): Session | undefined }

function sourceOf(value: string): 'claude-code' | 'codex' {
  if (value === 'claude-code' || value === 'codex') return value
  throw Object.assign(new Error('source 只能是 claude-code 或 codex'), { code: 'INVALID_ARGS' })
}

export class ForeignSessionImportService extends Service {
  static inject = []
  constructor(ctx: Context, private readonly settings: Config) {
    super(ctx, 'foreignSessionImport')
  }

  async import(input: ImportRequest, signal: AbortSignal): Promise<ImportResult> {
    signal.throwIfAborted()
    if (!SESSION_ID.test(input.foreignSessionId)) {
      throw Object.assign(new Error('foreignSessionId 只能包含字母、数字、下划线和连字符'), { code: 'INVALID_ARGS' })
    }
    const source = sourceOf(input.source)
    const limits: ReadLimits = { maxReadBytes: this.settings.maxReadBytes, maxTranscriptChars: this.settings.maxTranscriptChars }
    const loaded = source === 'claude-code'
      ? await loadClaudeDialogue(claudeRoot(this.settings.claudeRoot), input.foreignSessionId, limits, signal)
      : await loadCodexDialogue(codexRoot(this.settings.codexRoot), input.foreignSessionId, limits, signal)
    const session = this.ctx.get('sessions') as SessionHost | undefined
    const target = session?.get(input.targetSessionId)
    if (!target) {
      return { sessionId: input.targetSessionId, importedTurns: 0, running: false, degraded: true, reason: 'HOST_SESSION_UNAVAILABLE' }
    }
    const continuation = splitContinuation(loaded.turns, input.instruction)
    const importedTurns = appendImportedHistory(target, continuation.history, source, input.foreignSessionId)
    if (!continuation.prompt) {
      return { sessionId: input.targetSessionId, importedTurns, running: false, degraded: loaded.truncated, reason: loaded.truncated ? 'TRANSCRIPT_TRUNCATED' : 'AWAITING_NEXT_MESSAGE' }
    }
    const host = this.ctx.get('sessionController') as PromptHost | undefined
    if (!host?.prompt) {
      return { sessionId: input.targetSessionId, importedTurns, running: false, degraded: true, reason: 'HOST_PROMPT_UNAVAILABLE', prompt: continuation.prompt }
    }
    signal.throwIfAborted()
    await host.prompt({
      sessionId: input.targetSessionId,
      requestId: randomUUID(),
      mode: 'queue',
      content: [{ type: 'text', text: continuation.prompt }],
    }, signal)
    return {
      sessionId: input.targetSessionId,
      importedTurns,
      running: true,
      degraded: loaded.truncated,
      reason: loaded.truncated ? 'TRANSCRIPT_TRUNCATED' : '',
      prompt: continuation.prompt,
    }
  }
}

export function apply(ctx: Context, config: Config): void {
  ctx.plugin(ForeignSessionImportService, Config(config ?? {}))
}

export type { DialogueTurn }
