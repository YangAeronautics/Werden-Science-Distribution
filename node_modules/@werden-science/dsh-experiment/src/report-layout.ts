import type { Context } from '@deepseek-ai/cordis'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { defineTool, type ToolRunContext } from '@deepseek-ai/dsh-tools'
import { turnProvenance } from '@werden-science/dsh-agents'
import {
  decisionProvenance, parseExperimentReportRequest,
  type ExperimentReportRequest, type ExperimentReportResult, type ObjectDecisionRecord,
} from '@werden-science/dsh-contracts'

const action = 'experiment-report'
const toolName = 'werden_experiment_propose_report'
const deny = (): never => { throw new HarnessError('需要当前主课题的实验分身或有权编排报告的科研会话', 'DECISION_FORBIDDEN') }
function request(input: unknown): ExperimentReportRequest {
  try { return parseExperimentReportRequest(input) }
  catch (cause) { throw new HarnessError('报告编排字段无效；请重新读取真实候选来源', 'INVALID_REPORT_LAYOUT', { cause }) }
}
function scope(ctx: Context, sessionId: string, objectId: string, signal: AbortSignal, editor: boolean) {
  signal.throwIfAborted()
  const ws = ctx.werdenWorkspace, b = ws.getBinding(sessionId)
  if (!b || b.runtime !== 'dsh-native' || b.state === 'archived' || b.state === 'pending' || !b.agentRevision ||
      !(b.presetId === 'werden-experiment' || (editor && b.presetId === 'werden-supervisor'))) return deny()
  const placement = ws.objectDetailPlacement(objectId, b.topicId)
  if (placement?.role !== 'primary' || placement.kind !== 'experiment') return deny()
  for (const spec of [ws.agents.get(b.presetId, b.agentRevision), ws.agents.get(b.presetId)]) {
    if (!spec || spec.kind !== 'builtin' || spec.archived || spec.mode === 'subagent' || spec.runtime !== 'dsh-native') return deny()
  }
  if (!ctx.werdenAgents.listDomains().some(domain => domain.presetId === 'werden-experiment' && domain.tools.some(tool => tool.name === toolName))) return deny()
  return b
}

async function submit(ctx: Context, objectId: string, topicId: string, data: ExperimentReportRequest, signal: AbortSignal,
  exec?: ToolRunContext): Promise<ExperimentReportResult> {
  const decisions = ctx.werdenAgents.objectDecisions
  const { sessionId, expectedRevision } = data
  const binding = scope(ctx, sessionId, objectId, signal, !exec)
  if (binding.topicId !== topicId) return deny()
  const provenance = exec ? turnProvenance(binding, exec) : undefined
  const verify = () => {
    const current = scope(ctx, sessionId, objectId, signal, !exec)
    if (current.topicId !== topicId || current.presetId !== binding.presetId || current.agentRevision !== binding.agentRevision) deny()
  }
  // Retaining bytes is itself a side effect. Reject an inadmissible tool *before* touching the archive.
  if (exec) await decisions.admitTool(action, sessionId, objectId, exec)
  const change = await ctx.werdenWorkspace.objects.reports.prepare(objectId, topicId, data, signal, verify)
  if (change.move) {
    if (exec) await decisions.admitTool(action, sessionId, objectId, exec)
    const shell = await change.publish(provenance)
    return { status: 'applied', draftRevision: shell.draftRevision }
  }
  const proposal = { sessionId, objectId, expectedRevision, summary: change.summary,
    payload: { request: change.request, digest: change.digest, sourceIds: change.sourceIds, ...(provenance ? { provenance } : {}) } }
  const pending = exec ? await decisions.propose({ ...proposal, action }, signal, exec) : await decisions.proposeReport(proposal, signal)
  if (pending.status !== 'pending') throw new HarnessError('此变更已有处理记录，请重新核对报告', 'VERSION_CONFLICT')
  return { status: 'pending', decisionId: pending.id, draftRevision: expectedRevision }
}

function payload(record: ObjectDecisionRecord) {
  const body = record.payload as {request?: unknown; digest?: string; sourceIds?: readonly string[]} | null
  const data = request(body?.request)
  if (data.sessionId !== record.sessionId || data.expectedRevision !== record.expectedRevision || !body?.digest) return deny()
  if (!Array.isArray(body.sourceIds) || !body.sourceIds.length || body.sourceIds.some(id => typeof id !== 'string')) return deny()
  return { data, digest: body.digest, sourceIds: body.sourceIds }
}

export function registerReportHandler(ctx: Context) {
  return ctx.werdenAgents.objectDecisions.register(action, {
    toolName,
    report: (id, topicId, input, signal) => submit(ctx, id, topicId, request(input), signal),
    visible(record) {
      const ws = ctx.werdenWorkspace
      const { sourceIds } = payload(record)
      return sourceIds.every(id => ws.objectDetailPlacement(id, record.topicId)?.kind === (id === record.objectId ? 'experiment' : 'figure'))
    },
    async apply(record, signal, verify) {
      verify()
      if (record.status !== 'applying' || record.decision !== 'accept' || record.decidedBy !== 'owner' ||
          record.action !== action || record.toolName !== toolName || !Number.isSafeInteger(record.decidedAt) ||
          record.decidedAt! < record.createdAt || record.decidedAt! >= record.expiresAt) return deny()
      const editor = record.origin === 'report-editor'
      const provenance = editor ? undefined : decisionProvenance(record, action, toolName)
      const { objectId, topicId, sessionId } = record, { data, digest, sourceIds } = payload(record)
      const recheck = Object.assign(() => {
        verify()
        if (scope(ctx, sessionId, objectId, signal, editor).topicId !== topicId) deny()
      }, verify)
      const change = await ctx.werdenWorkspace.objects.reports.prepare(objectId, topicId, data, signal, recheck, true)
      if (change.move || change.digest !== digest || change.summary !== record.summary || JSON.stringify(change.sourceIds) !== JSON.stringify(sourceIds)) {
        throw new HarnessError('实验报告或所引用的来源已经更改，请重新提议', 'VERSION_CONFLICT')
      }
      const shell = await change.publish(provenance)
      return { draftRevision: shell.draftRevision }
    },
  })
}

/** Only the experiment specialist gets these. Neither tool has an answer/approve parameter. */
export function reportTools(ctx: Context) {
  const objectId = { type: 'string', required: true } as const
  const output = { schema: { type: 'object', additionalProperties: true },
    render: (_: unknown, value: unknown) => [{ type: 'text' as const, text: JSON.stringify(value) }] } as const
  return [
    defineTool({
      name: 'werden_experiment_read_report', description: '读取实验工作稿的报告基准摘要、发现组和实际可用来源标识。不会生成结果或写文件。',
      parameters: { objectId }, output,
      async execute(args, exec) {
        const sessionId = exec.agent?.id ?? deny()
        const binding = scope(ctx, sessionId, args.objectId, exec.signal, false)
        const detail = await ctx.werdenWorkspace.objects.readDetail(args.objectId, { topicId: binding.topicId, kind: 'experiment' }, undefined, exec.signal)
        scope(ctx, sessionId, args.objectId, exec.signal, false)
        if (detail.source !== 'draft' || !detail.report) throw new HarnessError('此实验尚无结构化工作稿或当前报告不可读', 'OBJECT_DOCUMENT_MISSING')
        const { layoutHash, candidates, groups, editable, reason } = detail.report
        const brief = groups.map(({ id, heading, captionOverride, interpretation, refs }) => ({ id, heading,
          ...(captionOverride ? { captionOverride } : {}), ...(interpretation ? { interpretation } : {}),
          refs: refs.map(({ kind, objectId, itemId, sha256 }) => ({ kind, objectId, itemId, sha256 })) }))
        return JSON.parse(JSON.stringify({ objectId: args.objectId, expectedRevision: detail.draftRevision, layoutHash,
          candidates, groups: brief, editable, degraded: !!reason, ...(reason ? { reason } : {}) }))
      },
    }),
    defineTool({
      name: toolName, description: '按完整顺序提交有据发现组。先读取报告；每组 id、heading、refs 必填，captionOverride、interpretation 可选。每个 ref 只传 kind、objectId、itemId、sha256。仅原组调序直接保存；其他变更交研究者在对话确认。',
      parameters: { objectId, expectedRevision: {type:'integer',required:true}, layoutHash: {type:'string',required:true},
        groups: { type:'array', required:true, items:{type:'object',additionalProperties:true} } },
      output: { ...output, presentationMeta: args => ({ objectId: args.objectId, title: '实验报告编排', deliverable: false }) },
      async execute(args, exec) {
        const sessionId = exec.agent?.id ?? deny()
        const binding = scope(ctx, sessionId, args.objectId, exec.signal, false)
        const { objectId, ...changes } = args
        const result = await submit(ctx, objectId, binding.topicId, request({ ...changes, sessionId }), exec.signal, exec)
        return { objectId, status: result.status, draftRevision: result.draftRevision, ...(result.decisionId ? { decisionId: result.decisionId } : {}) }
      },
    }),
  ]
}
