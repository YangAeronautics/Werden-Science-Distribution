/**
 * Session slash-command dispatch for the self-drawn composer.
 *
 * The official Web composer resolves a leading `/name` against the receiving
 * agent's command catalog and executes it through `ctx.commands.execute`
 * (`packages/client/ui-commands/src/client/service.ts`, `dispatch`/`matchEnter`/
 * `runDetached`). The Werden composer submits its draft as a plain prompt, so a
 * command line would otherwise reach the model as text. This module gives the
 * bridge the same resolve-then-execute path: a line whose first token resolves
 * to a command on that agent runs through the host registry and its
 * `command/run` + `command/done` lifecycle lands in the session log; anything
 * else reports `matched: false` so the caller can send it as an ordinary prompt.
 *
 * Chinese spellings mirror the first-party alias table the official composer
 * uses (`packages/interaction/commands/src/builtin.ts`, `builtinCommandTokens`).
 */
import type { Context } from '@deepseek-ai/cordis'

/** Receiving agent handle: `ctx.agents.get(sessionId)` (packages/core/agent/src/index.ts). */
interface HostAgent {
  readonly session: unknown
}

interface HostCommandExecution {
  readonly commandId: string
  readonly result: { readonly kind: 'success' | 'error'; readonly text?: string }
}

/** The command registry methods the bridge calls (`@deepseek-ai/dsh-commands`). */
interface HostCommands {
  find(agent: HostAgent, name: string): unknown
  execute(
    agent: HostAgent,
    line: string,
    submittedAttachments: readonly never[],
    signal: AbortSignal,
  ): Promise<HostCommandExecution | undefined>
}

interface HostAgents {
  get(id: string): HostAgent | undefined
}

/** First-party command names (`packages/interaction/commands/src/builtin.ts`, `BUILTINS`). */
const BUILTIN_NAMES: ReadonlySet<string> = new Set(['goal', 'plan', 'feedback', 'compact', 'permission', 'export'])

/** First-party Chinese command spellings resolved to their canonical names. */
const COMMAND_ALIASES: Readonly<Record<string, string>> = {
  目标: 'goal',
  计划: 'plan',
  反馈: 'feedback',
  压缩: 'compact',
  权限: 'permission',
  导出: 'export',
}

export interface SessionCommandOutcome {
  /** `false` means "not a resolvable command": the caller sends the line as a prompt. */
  matched: boolean
  name?: string
  kind?: 'success' | 'error'
  text?: string
  /** The host has no live agent/command registry for this session. */
  degraded?: boolean
  /**
   * A first-party built-in command name this agent's catalog does not offer.
   * `@deepseek-ai/dsh-web-app` disables `command-goal`, `plan-mode` and
   * `command-compact` at the host plane and leaves them to presets
   * (`node_modules/@deepseek-ai/dsh-web-app/cordis.patch.yml`: "Presets own the
   * human command and model-facing tool"), so a preset without those plugins
   * renders the composer row without a command behind it.
   */
  unavailable?: boolean
}

/**
 * Resolve the leading token of one line to a canonical command name.
 * @param line - raw composer line.
 * @returns canonical name when the token is a command name or first-party alias.
 */
export function resolveCommandLine(line: string): { name: string; rest: string } | undefined {
  const trimmed = line.trim()
  if (!trimmed.startsWith('/')) return undefined
  const space = trimmed.search(/\s/u)
  const token = space === -1 ? trimmed.slice(1) : trimmed.slice(1, space)
  if (token.length === 0) return undefined
  const rest = space === -1 ? '' : trimmed.slice(space)
  if (/^[a-z][a-z0-9_-]*$/u.test(token)) return { name: token, rest }
  const alias = COMMAND_ALIASES[token]
  return alias === undefined ? undefined : { name: alias, rest }
}

/**
 * Execute one slash-command line against the session's live agent.
 * @param ctx - bridge context carrying the optional `agents` and `commands` services.
 * @param sessionId - live session the composer addresses.
 * @param line - raw composer line including the leading slash.
 * @param signal - request lifetime.
 * @returns the dispatch outcome; unresolved lines are never executed.
 */
export async function dispatchSessionCommand(
  ctx: Context,
  sessionId: string,
  line: string,
  signal: AbortSignal,
): Promise<SessionCommandOutcome> {
  const resolved = resolveCommandLine(line)
  if (resolved === undefined) return { matched: false }
  const agents = ctx.get('agents') as HostAgents | undefined
  const commands = ctx.get('commands') as HostCommands | undefined
  if (agents === undefined || commands === undefined) {
    return { matched: false, degraded: true }
  }
  const agent = agents.get(sessionId)
  if (agent === undefined) return { matched: false, degraded: true }
  if (commands.find(agent, resolved.name) === undefined) {
    return { matched: false, ...(BUILTIN_NAMES.has(resolved.name) ? { unavailable: true } : {}) }
  }
  signal.throwIfAborted()
  // Aliases execute under the catalog name, as the official composer's
  // `matchEnter` does for a localized token.
  const execution = await commands.execute(agent, `/${resolved.name}${resolved.rest}`, [], signal)
  if (execution === undefined) return { matched: false, degraded: true }
  const { kind, text } = execution.result
  return {
    matched: true,
    name: resolved.name,
    kind,
    ...(text === undefined ? {} : { text }),
  }
}
