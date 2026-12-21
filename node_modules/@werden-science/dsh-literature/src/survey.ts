import type { Context } from '@deepseek-ai/cordis'
import { deliverable } from './tool-summary.ts'
import { defineTool, ToolArgsError } from '@deepseek-ai/dsh-tools'
import { surveyProvenance, surveyScope } from './research-tools.ts'

const text = { type: 'string', required: true } as const
const integer = { type: 'integer', required: true } as const

export function surveyTool(ctx: Context) {
  const workspace = ctx.werdenWorkspace
  return defineTool({
    name: 'literature_save_survey_note',
    description: '把 Markdown 笔记保存到当前课题挂载的调研对象草稿。列出出处和待核实之处。',
    parameters: { objectId: text, expectedDraftRevision: integer, title: text, markdown: text },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: {
        topicId: text, objectId: text, address: text, file: text, draftRevision: integer,
        title: text, degraded: { type: 'boolean', required: true }, reason: text,
      } },
      render: (_args, value) => [{ type: 'text', text: `调研笔记《${value.title}》已保存到 ${value.address} 的 ${value.file}。保存不等于核验；下一步：werden_evidence_audit。` }],
      presentationMeta: (_args, value) => ({ ...value, artifactType: 'survey-note', ...deliverable('note', value.address, value.title, 'Markdown 调研笔记 · 待核验', null, 0, value.reason) }),
    },
    async execute({ objectId, expectedDraftRevision, title, markdown }, exec) {
      const { binding, address } = surveyScope(workspace, exec, objectId)
      if (!title.trim() || title.length > 200 || /[\r\n]/.test(title)) throw new ToolArgsError(['标题必须是 1–200 字的非空单行文本'])
      if (!markdown.trim() || markdown.length > 200_000) throw new ToolArgsError(['正文不能为空，最多 200000 字'])
      const provenance = surveyProvenance(binding, exec)
      const file = `note-${provenance.turnSeq}-${expectedDraftRevision}.md`
      const { draftRevision } = await ctx.werdenObjects.writeDraft(objectId, file, `# ${title}\n\n${markdown}\n`, expectedDraftRevision, provenance, () => { surveyScope(workspace, exec, objectId) })
      return { topicId: binding.topicId, objectId, address, file, draftRevision, title, degraded: false, reason: '' }
    },
  })
}
