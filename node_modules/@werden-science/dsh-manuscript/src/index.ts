import { Service, type Context } from '@deepseek-ai/cordis'
import { defineTool, ToolArgsError, type ToolRunContext } from '@deepseek-ai/dsh-tools'
import { turnProvenance } from '@werden-science/dsh-agents'
import { safeRelPath } from '@werden-science/dsh-workspace'
import Schema from '@deepseek-ai/schemastery'
import type {} from '@werden-science/dsh-agents'
import type {} from '@werden-science/dsh-workspace'
import { fail, loadManuscript, scope, type ToolExec } from './common.ts'
import { checkEvidence, resolveStoryboardLinks } from './evidence.ts'
import { syncStoryboard, spawnRebuttal } from './spawn.ts'
import { venueRegistry } from './venue-registry.ts'
import { importManuscriptTemplate, renderManuscriptProject } from './template-import.ts'
export { venueRegistry, importManuscriptTemplate, renderManuscriptProject }
export { applyBlindMacro } from './compile.ts'
import { meaningTool, planMeaningDiffs, registerMeaningDiffs, resolveMeaningDiffs, resolveSectionPath } from './resolve.ts'
import { createSyncAssetsTool, formatTableBooktabsTex, syncManagedAssets } from './assets.ts'
import {
  compileManuscriptPdf,
  createCompileTool,
  LATEX_ENV_UNCONFIGURED_REASON,
  probeLatexToolchain,
} from './compile.ts'

export {
  checkEvidence,
  resolveStoryboardLinks,
  resolveSectionPath,
  syncManagedAssets,
  formatTableBooktabsTex,
  compileManuscriptPdf,
  probeLatexToolchain,
  LATEX_ENV_UNCONFIGURED_REASON,
}
export type {
  EvidenceReport,
  EvidenceWarning,
  StoryboardTargetRef,
} from './evidence.ts'
export type {
  SyncManagedAssetsOptions,
  SyncManagedAssetsResult,
  SyncManagedAssetsSkipped,
} from './assets.ts'
export type {
  CompileManuscriptOptions,
  CompileManuscriptResult,
  CompileMode,
  LatexEngine,
  LatexToolchainProbeResult,
} from './compile.ts'

export interface Config {}
export const Config: Schema<Config> = Schema.object({})
export const name = 'werden-manuscript'
export const inject = ['werdenWorkspace','werdenAgents']

const objectSummary = {
  type: 'object',
  additionalProperties: false,
  properties: {
    objectId: { type: 'string', required: true },
    draftRevision: { type: 'integer', required: true },
    result: { type: 'object', additionalProperties: true, required: true },
  },
} as const

const render = (_args: unknown, value: {objectId:string;draftRevision:number;result:unknown}) =>
  [{ type: 'text' as const, text: JSON.stringify(value) }]

const meta = (card:string, title:string) => (_args: unknown, value: {objectId:string}) => ({
  werdenCard: card, domain: 'manuscript', title, objectId: value.objectId,
})

export function createManuscriptTools(ctx:Context){
  const syncTool = defineTool({
    name: 'werden_manuscript_sync_storyboard',
    description: '校验 Story 自洽性，为 planned 槽位派生 figure 或复用、创建 table 对象并连接稿件。',
    parameters: {
      objectId: { type: 'string', required: true, description: 'manuscript 对象 UUID。' },
      expectedDraftRevision: { type: 'integer', required: true, description: '读写前核验的草稿修订号。' },
      slotIds: { type: 'array', required: true, items: { type: 'string' }, description: '要派生的 Storyboard 槽位编号列表，须为 planned 状态。' },
    },
    output: { schema: objectSummary, render, presentationMeta: meta('domain-summary','手稿 Storyboard 派生') },
    async execute(args, exec) {
      const { ws, topicId, binding } = scope(ctx, args.objectId, exec as ToolExec)
      const provenance = turnProvenance(binding, exec as ToolRunContext)
      const result = await syncStoryboard(ws, args.objectId, topicId, args.expectedDraftRevision, args.slotIds, exec.signal, provenance)
      return { objectId: args.objectId, draftRevision: result.draftRevision, result: { ...result } }
    },
  })

  const evidenceTool = defineTool({
    name: 'werden_manuscript_check_evidence_map',
    description: '只读实时核验 evidenceMap 的所有见证者：上游 experiment 主张的最新 chainStatus 与可证实强度、图表对象是否存在、公共素材库中论文的真实阅读深度，返回 stale / overclaim / depth_exceeded / missing 告警清单。',
    parameters: { objectId: { type: 'string', required: true, description: 'manuscript 对象 UUID。' } },
    output: { schema: objectSummary, render },
    async execute(args, exec) {
      const { ws, topicId } = scope(ctx, args.objectId, exec as ToolExec, { allowReferee: true })
      const { shell, doc } = await loadManuscript(ws, args.objectId)
      const report = await checkEvidence(ws, doc, exec.signal, topicId)
      scope(ctx, args.objectId, exec, { allowReferee: true })
      if (ws.objects.inputStamp(args.objectId).revision !== shell.draftRevision) fail('稿件在检查期间发生改变，请重新检查当前工作稿', 'VERSION_CONFLICT')
      return { objectId: args.objectId, draftRevision: shell.draftRevision, result: { source: report.source, checkedAt: report.checkedAt,
        currentVersion: shell.currentVersion, sources: report.sources.map(source => ({ ...source })), warnings: report.warnings.map(warning=>({ ...warning })), checkedWitnesses: report.checkedWitnesses, degraded: report.degraded, reason: report.reason } }
    },
  })

  const proposeTool = defineTool({
    name: 'werden_manuscript_propose_diffs',
    description: '将手稿源文中的明确单行原句与修改建议登记为待决差异。section 用 main 或章节名（不含目录、扩展名）。仅保存建议，不改变原文或作出决定。',
    parameters: {
      objectId: { type: 'string', required: true }, expectedDraftRevision: { type: 'integer', required: true },
      diffs: { type: 'array', required: true, items: { type: 'object', additionalProperties: false, properties: {
        diffId: { type: 'string', required: true }, section: { type: 'string', required: true }, before: { type: 'string', required: true },
        after: { type: 'string', required: true }, reason: { type: 'string', required: true }, riskNote: { type: 'string', required: true },
      } } },
    },
    output: { schema: objectSummary, render, presentationMeta: meta('domain-summary', '已登记待决手稿差异') },
    async execute(args, exec) {
      const { ws, binding } = scope(ctx, args.objectId, exec)
      const provenance = turnProvenance(binding, exec)
      const result = await registerMeaningDiffs(ws, args.objectId, args.expectedDraftRevision, args.diffs, exec.signal, provenance,
        () => { scope(ctx, args.objectId, exec) })
      return { objectId: args.objectId, draftRevision: result.draftRevision, result: { registered: result.registered, status: 'pending' } }
    },
  })

  const resolveTool = defineTool({
    name: meaningTool,
    description: '仅将已登记的手稿差异处理建议送交研究者本人复核；工具获准不代表决定生效，不能代签。',
    parameters: {
      objectId: { type: 'string', required: true, description: 'manuscript 对象 UUID。' },
      expectedDraftRevision: { type: 'integer', required: true, description: '读写前核验的草稿修订号。' },
      decisions: {
        type: 'array', required: true,
        items: {
          type: 'object', additionalProperties: false,
          properties: {
            diffId: { type: 'string', required: true, description: 'meaningRiskDiffs 条目的 diffId。' },
            decision: { type: 'string', enum: ['accepted','rejected'], required: true, description: '拟议的处理方式，仍须研究者亲自复核。' },
          },
        },
        description: '逐条决策；未在列表中的条目保持 pending。',
      },
    },
    output: { schema: objectSummary, render, presentationMeta: meta('domain-summary','手稿含义敏感修改决策') },
    async execute(args, exec) {
      const { ws, binding } = scope(ctx, args.objectId, exec as ToolExec)
      const provenance = turnProvenance(binding, exec)
      const { summary } = await planMeaningDiffs(ws, args.objectId, args.expectedDraftRevision, args.decisions, exec.signal)
      scope(ctx, args.objectId, exec)
      const service = ctx.get('werdenAgents')?.objectDecisions
      if (!service) fail('缺少研究者确认服务，尚未修改手稿', 'DECISION_UNAVAILABLE')
      const pending = await service.propose({ action: 'manuscript-meaning', sessionId: binding.sessionId,
        objectId: args.objectId, expectedRevision: args.expectedDraftRevision, summary, payload: { provenance, decisions: args.decisions } }, exec.signal, exec)
      return { objectId: args.objectId, draftRevision: args.expectedDraftRevision, result: { decisionId: pending.id, status: pending.status } }
    },
  })

  const spawnTool = defineTool({
    name: 'werden_manuscript_rebuttal_spawn',
    description: '为需要补实验的审稿意见派生一个 experiment 对象（预填 R 编号与靶标假设），建立 tests / evidences 边并回写 spawnedExperimentObjectId。',
    parameters: {
      objectId: { type: 'string', required: true, description: 'manuscript 对象 UUID。' },
      expectedDraftRevision: { type: 'integer', required: true, description: '读写前核验的草稿修订号。' },
      round: { type: 'integer', required: true, description: 'rebuttalRounds 内的零基轮次索引。' },
      commentId: { type: 'string', required: true, description: '审稿意见的 concern id，如 R1.W2。' },
    },
    output: { schema: objectSummary, render, presentationMeta: meta('domain-summary','手稿返修补实验派生') },
    async execute(args, exec) {
      const { ws, topicId, binding } = scope(ctx, args.objectId, exec as ToolExec)
      const provenance = turnProvenance(binding, exec as ToolRunContext)
      const result = await spawnRebuttal(ws, args.objectId, topicId, args.expectedDraftRevision, args.round, args.commentId, exec.signal, provenance)
      return { objectId: args.objectId, draftRevision: result.draftRevision, result: { ...result } }
    },
  })

  const writeDraftTool = defineTool({
    name: 'werden_manuscript_write_draft',
    description: '手稿域专职草稿写入工具：创建或覆盖更新手稿工作稿中的 LaTeX/BibTeX/Markdown 源码文件（如 main.tex、sections/*.tex、references.bib），用于起草初稿及视觉自检后的多轮排版修订（严禁用于覆盖 manuscript.json）。返回最新 draftRevision 供紧接着调用 werden_manuscript_compile。',
    parameters: {
      objectId: { type: 'string', required: true, description: 'manuscript 对象 UUID。' },
      relPath: { type: 'string', required: true, description: '相对于 draft/ 的源码路径，如 main.tex、sections/method.tex、references.bib。' },
      content: { type: 'string', required: true, description: '完整的 UTF-8 源码正文。' },
      expectedDraftRevision: { type: 'integer', required: true, description: '写入前核验的最新草稿修订号。' },
    },
    output: { schema: objectSummary, render, presentationMeta: meta('domain-summary', '手稿源码写入') },
    async execute(args, exec) {
      if (!Number.isSafeInteger(args.expectedDraftRevision) || args.expectedDraftRevision < 0) {
        throw new ToolArgsError(['expectedDraftRevision 必须是非负安全整数'])
      }
      const normalized = safeRelPath(args.relPath)
      const relPath = normalized.startsWith('draft/') ? safeRelPath(normalized.slice(6)) : normalized
      if (relPath.toLowerCase() === 'manuscript.json' || !/\.(?:tex|bib|bst|sty|cls|md|markdown|txt)$/i.test(relPath)) {
        throw new ToolArgsError(['werden_manuscript_write_draft 仅允许写入 .tex/.bib/.bst/.sty/.cls/.md/.txt 手稿源码文件，禁止覆盖 manuscript.json'])
      }
      const { ws, topicId, binding } = scope(ctx, args.objectId, exec as ToolExec)
      const provenance = turnProvenance(binding, exec as ToolRunContext)
      const updated = await ws.objects.writeDraft(
        args.objectId,
        relPath,
        args.content,
        args.expectedDraftRevision,
        provenance,
        () => { scope(ctx, args.objectId, exec as ToolExec) },
      )
      return {
        objectId: args.objectId,
        draftRevision: updated.draftRevision,
        result: { relPath, topicId, bytes: Buffer.byteLength(args.content, 'utf8'), draftRevision: updated.draftRevision },
      }
    },
  })

  const syncAssetsTool = createSyncAssetsTool(ctx)
  const compileTool = createCompileTool(ctx)
  const listTemplatesTool = defineTool({
    name: 'werden_manuscript_list_templates', description: '列出固定版本的 CVPR 模板和离线自定义模板。', parameters: {},
    output: {
      schema: { type: 'object', additionalProperties: false, properties: {
        templates: { type: 'array', required: true, items: { type: 'object', additionalProperties: true } },
      } },
      render: (_args, value) => [{ type: 'text' as const, text: JSON.stringify(value) }],
    },
    async execute(_args, exec) {
      exec.signal.throwIfAborted()
      return { templates: structuredClone(venueRegistry) }
    },
  })
  const importTemplateTool = defineTool({
    name: 'werden_manuscript_import_template', description: '从官方固定版本、受信任的本地目录或 ZIP 初始化稿件。默认保留正文。',
    parameters: {
      objectId: { type: 'string', required: true }, templateId: { type: 'string', required: true },
      localPath: { type: 'string' }, sourceUrl: { type: 'string' }, overwriteExistingSections: { type: 'boolean' },
      expectedDraftRevision: { type: 'integer' },
    },
    output: { schema: objectSummary, render, presentationMeta: meta('domain-summary', '导入论文模板') },
    async execute(args, exec) {
      const { ws, topicId, binding } = scope(ctx, args.objectId, exec as ToolExec)
      const result = await importManuscriptTemplate(ws, args, exec.signal, { topicId, provenance: turnProvenance(binding, exec as ToolRunContext) })
      return { objectId: args.objectId, draftRevision: result.draftRevision, result }
    },
  })
  const renderProjectTool = defineTool({
    name: 'werden_manuscript_render_project', description: '根据故事、章节计划和已同步图表生成可插入的 LaTeX 片段，不改写已有正文。',
    parameters: { objectId: { type: 'string', required: true } },
    output: { schema: objectSummary, render, presentationMeta: meta('domain-summary', '生成论文图表片段') },
    async execute(args, exec) {
      const { ws } = scope(ctx, args.objectId, exec as ToolExec)
      const { shell, doc } = await loadManuscript(ws, args.objectId)
      return { objectId: args.objectId, draftRevision: shell.draftRevision, result: renderManuscriptProject(doc) }
    },
  })

  return { syncTool, evidenceTool, proposeTool, resolveTool, spawnTool, writeDraftTool, syncAssetsTool, compileTool, listTemplatesTool, importTemplateTool, renderProjectTool }
}

export class WerdenManuscriptService extends Service {
  static inject = inject
  readonly tools: ReturnType<typeof createManuscriptTools>
  constructor(ctx:Context, _config:Config) {
    super(ctx,'werdenManuscript')
    this.tools=createManuscriptTools(ctx)
    const tools=this.tools
    if (ctx.werdenAgents.objectDecisions) ctx.effect(() => ctx.werdenAgents.objectDecisions.register('manuscript-meaning', {
      toolName: meaningTool,
      apply: (record, signal, verify) => resolveMeaningDiffs(ctx.werdenWorkspace, record, signal, verify),
    }))
    ctx.effect(()=>{
      const offAuthor=ctx.werdenAgents.registerSpecialistDomain({
        presetId:'werden-manuscript',
        nodeKind:'manuscript',
        delegatablePresets:['werden-audit-referee'],
        promptSection:[
          '你是科学论文写作负责人。先定标目标期刊与三层叙事，再维护 Story、Storyboard、证据地图与分章草稿。',
          '需要官方会议模板时先用 werden_manuscript_list_templates 列出可用版本，用 werden_manuscript_import_template 初始化；werden_manuscript_render_project 只生成可插入片段，保留已有正文和参考文献。',
          '范例定标（Exemplar Grounding）：起草或润色各章节前，先按节调 werden_text_recall（sectionTag × intentTag）与 werden_material_search（limit<=5）检索同领域已导入范文对齐骨架、术语与 hedging 尺度，并可登记到 manuscript.json 的 libraryExemplars；仅学写法与结构，严禁照抄原句或挪用数据，空库时诚实按通用顶刊规范起草。',
          '写任何证据句前先用 werden_manuscript_check_evidence_map 核对见证；有 stale/overclaim/depth_exceeded 告警时先补齐证据或改写，不得升级主张强度。',
          '开展示板时先用 werden_manuscript_sync_storyboard，只派生 planned 槽位并保持单图单一主张；同步关联图表与三线表片段用 werden_manuscript_sync_assets。',
          '写完或修改 main.tex / sections/*.tex / references.bib 一律调用手稿专职工具 werden_manuscript_write_draft（支持多轮覆盖更新；不要用通用 werden_object_write_file 覆盖已有 .tex），随后走「编译 → 逐页截图自查 → 改版重编译」视觉闭环：调用 werden_manuscript_compile（传 renderPreview: true），排查返回的 layoutWarnings 与未解析引用/页数提醒，并用 read_image 逐页审阅 previewPaths 截图，发现溢出/断栏/拥挤/漂移即用 werden_manuscript_write_draft 修正 main.tex 后重编译验证（若返回 LATEX_ENV_UNCONFIGURED 或 previewDegraded，诚实说明并引导配置，不得伪造 PDF 或伪装已看图）。',
          '涉及含义变化时用 werden_manuscript_propose_diffs 登记原文和建议稿，再用 werden_manuscript_resolve_meaning_diffs 批量交研究者决定，不得自行接受。普通排版不必逐句确认。',
          '审稿意见需要补实验时用 werden_manuscript_rebuttal_spawn 派生实验，不要在回应中承诺尚未取得的证据。',
        ].join('\n'),
        skills:[],
        tools:[tools.syncTool,tools.proposeTool,tools.resolveTool,tools.spawnTool,tools.evidenceTool,tools.writeDraftTool,tools.syncAssetsTool,tools.compileTool,
          tools.listTemplatesTool, tools.importTemplateTool, tools.renderProjectTool],
      })
      const offReferee=ctx.werdenAgents.registerSpecialistDomain({
        presetId:'werden-manuscript-audit',
        extendsPreset:'werden-audit-referee',
        nodeKind:'manuscript',
        promptSection:'在独立上下文中只读核验手稿证据与引用；只返回告警清单，不得代替作者修改科学主张或正文。',
        skills:[],
        tools:[tools.evidenceTool],
      })
      return ()=>{offReferee();offAuthor()}
    })
  }
}

export async function apply(ctx:Context,config:Config):Promise<void>{await ctx.plugin(WerdenManuscriptService,config).await()}
