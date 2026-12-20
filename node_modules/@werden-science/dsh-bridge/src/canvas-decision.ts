import type { CanvasIntent, CanvasIntentAction, CanvasIntentLevel } from '@werden-science/dsh-contracts'

/** One tool call of a finished turn, as the turn projector already sanitized it. */
export interface CanvasTurnTool {
  readonly name: string
  readonly status?: string | undefined
  readonly isError?: boolean | undefined
  readonly input?: unknown
  readonly output?: unknown
}

/** Tools that stage a canvas proposal. Nothing reaches the canvas until the researcher accepts. */
const PROPOSAL_TOOLS: ReadonlySet<string> = new Set(['werden_question_propose', 'werden_object_create', 'werden_propose_object'])
/** Read-only tools that name canvas entities. They only tell the canvas what was looked at. */
const FOCUS_TOOLS: ReadonlySet<string> = new Set([
  'werden_question_graph',
  'werden_object_list',
  'werden_object_inspect',
  'werden_object_read_file',
])

function obj(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}
function str(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined
}

/**
 * Decide what a turn did to the canvas from facts, not from the model's own claim:
 * a proposal counts only when a tool really returned a proposal id, a reference counts only
 * when a read-only tool named an entity, and everything else leaves the canvas untouched.
 */
export function classifyCanvasTurn(tools: readonly CanvasTurnTool[]): CanvasIntent {
  const actions: CanvasIntentAction[] = []
  for (const tool of tools) {
    if (tool.isError || tool.status === 'failed' || tool.status === 'denied') continue
    const input = obj(tool.input)
    const output = obj(tool.output)
    if (PROPOSAL_TOOLS.has(tool.name)) {
      const proposalId = str(output.proposalId)
      if (!proposalId) continue
      const proposalKind = tool.name === 'werden_question_propose' ? str(input.kind) ?? 'create_question' : 'create_object'
      const level: 3 | 4 | 5 = str(input.level) === 'L5' ? 5 : proposalKind === 'attach_object' ? 3 : 4
      actions.push({
        kind: 'proposal',
        id: proposalId,
        tool: tool.name,
        proposalKind,
        level,
        ...(str(output.summary) ? { summary: str(output.summary) } : {}),
      })
      continue
    }
    if (FOCUS_TOOLS.has(tool.name)) {
      const id = str(input.objectId) ?? (tool.name === 'werden_question_graph' ? 'question-graph' : 'objects')
      actions.push({ kind: 'focus', id, tool: tool.name })
    }
  }
  const proposals = actions.filter(action => action.kind === 'proposal')
  const level = (proposals.length > 0 ? Math.max(...proposals.map(action => action.level ?? 4)) : actions.length > 0 ? 1 : 0) as CanvasIntentLevel
  const mode = proposals.length > 0 ? 'ghost' : actions.length > 0 ? 'focus' : 'none'
  const rationale =
    mode === 'ghost'
      ? `本轮提出 ${proposals.length} 项画布变更，待确认`
      : mode === 'focus'
        ? '本轮只引用了画布节点'
        : '本轮不触及画布'
  return { level, mode, actions, rationale }
}
