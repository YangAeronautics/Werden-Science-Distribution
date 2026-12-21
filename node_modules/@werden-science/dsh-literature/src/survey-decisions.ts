import type { Context } from '@deepseek-ai/cordis'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { ToolArgsError } from '@deepseek-ai/dsh-tools'
import { decisionProvenance, type SurveyDocument } from '@werden-science/dsh-contracts'
import type { WerdenWorkspaceService } from '@werden-science/dsh-workspace'
import { prepareSurvey } from './survey-document.ts'

export const surveyDecisionTool = 'werden_survey_confirm_gap'

export type SurveyGapDecision = 'user_confirmed' | 'rejected'

function normalizeDecision(value: unknown): SurveyGapDecision {
  if (value === undefined || value === 'user_confirmed') return 'user_confirmed'
  if (value === 'rejected') return 'rejected'
  throw new ToolArgsError(['decision 仅支持 user_confirmed 或 rejected'])
}

/** Only a recorded, still proposed opportunity is eligible. Validation is rerun after the human delay. */
export async function surveyProposal(
  ws: WerdenWorkspaceService,
  id: string,
  revision: number,
  gapId: unknown,
  rawDecision?: unknown,
) {
  const decision = normalizeDecision(rawDecision)
  if ((await ws.objects.inspect(id)).draftRevision !== revision) throw new HarnessError('调研草稿已变化', 'VERSION_CONFLICT')
  const doc = await prepareSurvey(ws, id, undefined)
  const gap = doc?.cognition.insights.opportunities.find(item => item.id === gapId)
  const allowedKind = gap?.kind === 'validated_gap' || gap?.kind === 'sub_question'
  if (!doc || !gap || !allowedKind || gap.ownership !== 'ai_suggested' || !gap.title.trim()
    || !gap.statement.trim() || !gap.whyItMatters.trim() || gap.spawnedObjectId !== undefined) {
    throw new ToolArgsError(['只能提请决定当前草稿中已登记、尚未决定且未派生的研究空白或候选子问题'])
  }
  const questions = doc.brief.researchQuestions.filter(q => doc.questionEvidence?.some(link => link.questionId === q.id && link.opportunityIds.includes(gap.id)))
  const actionText = decision === 'rejected' ? '排除以下候选洞察' : gap.kind === 'sub_question' ? '确认以下候选子问题' : '确认以下研究空白'
  const summary = [
    `${actionText}？仅署名到当前调研工作稿，不发布报告，也不替代出处审计。`,
    `${gap.title}（${gap.id}）：${gap.statement}`,
    `意义：${gap.whyItMatters}；来源：${gap.origin}`,
    ...questions.map(q => `关联问题：${q.question}`),
    ...(gap.validation ? [`排查记录（非自动验证）：${JSON.stringify(gap.validation)}`] : []),
  ].join('\n')
  return { doc, gap, decision, summary }
}

export function registerSurveyDecisions(ctx: Context) {
  const ws = ctx.werdenWorkspace
  return ctx.werdenAgents.objectDecisions.register('survey-gap', {
    toolName: surveyDecisionTool,
    async apply(record, signal, verify) {
      signal.throwIfAborted()
      const provenance = decisionProvenance(record, 'survey-gap', surveyDecisionTool)
      const { gapId, decision: rawDecision } = record.payload as { gapId?: unknown; decision?: unknown }
      const { doc, gap, decision, summary } = await surveyProposal(ws, record.objectId, record.expectedRevision, gapId, rawDecision)
      if (summary !== record.summary) throw new HarnessError('研究空白已变化，请重新审阅', 'VERSION_CONFLICT')
      const insights = doc.cognition.insights
      const next: SurveyDocument = { ...doc, cognition: { ...doc.cognition, insights: { ...insights,
        opportunities: insights.opportunities.map(row => row.id === gap.id ? { ...row, ownership: decision } : row),
      } } }
      signal.throwIfAborted()
      const shell = await ws.objects.writeStructuredDoc(record.objectId, 'survey', next, record.expectedRevision, provenance, verify)
      return { draftRevision: shell.draftRevision }
    },
  })
}
