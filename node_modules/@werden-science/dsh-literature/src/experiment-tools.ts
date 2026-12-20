import { sharedReadTopic } from './shared-reads.ts'
import type { Context } from '@deepseek-ai/cordis'
import { defineTool, ToolArgsError, type ToolRunContext } from '@deepseek-ai/dsh-tools'
import type {
  ExpRunKind,
  ExperimentEntryRecord,
  ExperimentMetricDirection,
  ExperimentMetricValue,
  ProvenanceStatus,
  WerdenWorkspaceService,
} from '@werden-science/dsh-workspace'
import { extractExperimentEntries } from './experiment-extractor.ts'
import { runExperimentV2Pipeline } from './experiment-v2-pipeline.ts'
import { deliverable, preview, summary } from './tool-summary.ts'

const str = { type: 'string', required: true } as const
const flag = { type: 'boolean', required: true } as const
const int = { type: 'integer', required: true } as const
const num = { type: 'number', required: true } as const
const strList = { type: 'array', items: { type: 'string' }, required: true } as const
const nullablePage = { oneOf: [{ type: 'integer' }, { type: 'null' }], required: true } as const

const metricSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    metricName: str,
    value: num,
    unit: { type: 'string' },
    direction: str,
  },
} as const

const experimentEntrySchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    entryId: str,
    paperId: str,
    paperTitle: str,
    parseId: str,
    sentenceId: str,
    sentenceQuote: str,
    page: nullablePage,
    documentChecksum: str,
    provenanceStatus: str,
    publishedYm: str,
    taskDomain: str,
    methodName: str,
    dataset: str,
    setting: str,
    metrics: { type: 'array', items: metricSchema, required: true },
    tags: strList,
    conclusionZh: str,
  },
} as const

function toOutputEntry(e: ExperimentEntryRecord) {
  return {
    entryId: e.entryId,
    paperId: e.paperId,
    paperTitle: e.paperTitle,
    parseId: e.parseId,
    sentenceId: e.sentenceId,
    sentenceQuote: e.sentenceQuote,
    page: e.page,
    documentChecksum: e.documentChecksum,
    provenanceStatus: e.provenanceStatus,
    publishedYm: e.publishedYm,
    taskDomain: e.taskDomain,
    methodName: e.methodName,
    dataset: e.dataset,
    setting: e.setting,
    metrics: e.metrics.map(m => ({
      metricName: m.metricName,
      value: m.value,
      ...(m.unit ? { unit: m.unit } : {}),
      direction: m.direction,
    })),
    tags: [...e.tags],
    conclusionZh: e.conclusionZh,
  }
}

function boundTopic(ws: WerdenWorkspaceService, exec: ToolRunContext): string {
  exec.signal.throwIfAborted()
  const b = exec.agent && ws.getBinding(exec.agent.id)
  const topic = b && ws.topicOfSession(b.sessionId)
  if (b?.presetId !== 'werden-literature' || !topic) {
    throw new ToolArgsError(['需要已绑定课题的文献会话'])
  }
  return topic.id
}

export function experimentTools(ctx: Context) {
  const ws = ctx.werdenWorkspace
  return [
    defineTool({
      name: 'werden_experiment_extract',
      description: '从已解析论文的表格与定量句子中自动提取结构化实验指标，并绑定精确句级溯源。',
      parameters: {
        paperId: str,
        parseId: { type: 'string' },
        publishedYm: { type: 'string' },
        taskDomain: { type: 'string' },
        defaultDataset: { type: 'string' },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            paperId: str,
            parseId: str,
            count: int,
            entries: { type: 'array', items: experimentEntrySchema, required: true },
            v2Summary: {
              type: 'object',
              additionalProperties: false,
              required: true,
              properties: {
                extractionMode: str,
                tablesSaved: int,
                methodsSaved: int,
                runsSaved: int,
                metricsSaved: int,
                rejectedCount: int,
                degraded: flag,
                degradedReason: str,
              },
            },
            degraded: flag,
            reason: str,
          },
        },
        render: (_, v) =>
          summary(
            `已提取 ${v.count} 条结构化实验记录（parseId=${v.parseId || 'none'}；V2 落库 ${v.v2Summary.methodsSaved} 方法 / ${v.v2Summary.metricsSaved} 指标，模式=${v.v2Summary.extractionMode}）`,
            ...v.entries
              .slice(0, 8)
              .map(e => `${e.methodName} @ ${e.dataset} (${e.publishedYm}): ${e.metrics.map(m => `${m.metricName}=${m.value}`).join(', ')}`),
          ),
        presentationMeta: (_, v) => ({
          ...(v.entries[0] ? deliverable('material', `werden:experiment-entry/${encodeURIComponent(v.entries[0].entryId)}`, '实验指标记录', `已提取 ${v.count} 条记录 · 打开首条`, null, 0, v.reason) : { deliverable: false }),
          degraded: v.degraded,
          reason: v.reason,
          paperId: v.paperId,
          parseId: v.parseId,
          count: v.count,
          v2MetricsSaved: v.v2Summary.metricsSaved,
          v2ExtractionMode: v.v2Summary.extractionMode,
        }),
      },
      async execute(args, exec) {
        boundTopic(ws, exec)
        const res = extractExperimentEntries(ws, args.paperId, {
          ...(args.parseId ? { parseId: args.parseId } : {}),
          ...(args.publishedYm ? { publishedYm: args.publishedYm } : {}),
          ...(args.taskDomain ? { taskDomain: args.taskDomain } : {}),
          ...(args.defaultDataset ? { defaultDataset: args.defaultDataset } : {}),
          signal: exec.signal,
        })
        const v2 = await runExperimentV2Pipeline({
          ctx,
          ws,
          store: ws.experimentV2,
          paperId: args.paperId,
          ...(args.parseId ? { parseId: args.parseId } : res.parseId ? { parseId: res.parseId } : {}),
          ...(args.publishedYm ? { publishedYm: args.publishedYm } : {}),
          ...(args.taskDomain ? { taskDomain: args.taskDomain } : {}),
          ...(args.defaultDataset ? { defaultDataset: args.defaultDataset } : {}),
          signal: exec.signal,
        })
        return {
          paperId: res.paperId,
          parseId: res.parseId || v2.parseId,
          count: res.entries.length,
          entries: res.entries.map(toOutputEntry),
          v2Summary: {
            extractionMode: v2.extractionMode,
            tablesSaved: v2.tablesSaved,
            methodsSaved: v2.methodsSaved,
            runsSaved: v2.runsSaved,
            metricsSaved: v2.metricsSaved,
            rejectedCount: v2.rejectedCount,
            degraded: v2.degraded,
            degradedReason: v2.degradedReason ?? '',
          },
          degraded: false,
          reason: '',
        }
      },
    }),
    defineTool({
      name: 'werden_experiment_list',
      description: '按任务领域、数据集、指标名、标签、年月或关键词检索结构化实验库。',
      parameters: {
        taskDomain: { type: 'string' },
        dataset: { type: 'string' },
        metricName: { type: 'string' },
        tag: { type: 'string' },
        publishedYm: { type: 'string' },
        paperId: { type: 'string' },
        query: { type: 'string' },
        allTopics: { type: 'boolean' },
        limit: { type: 'integer' },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            entries: { type: 'array', items: experimentEntrySchema, required: true },
            degraded: flag,
            reason: str,
          },
        },
        render: (_, v) =>
          summary(
            `实验库命中 ${v.entries.length} 条记录`,
            ...v.entries
              .slice(0, 10)
              .map(e => `${e.methodName} | ${e.dataset} | ${e.publishedYm} | ${preview(e.conclusionZh || e.sentenceQuote, 90)}`),
          ),
        presentationMeta: (args, v) => ({ deliverable: false, title: '实验库检索', query: args.query ?? '', totalHits: v.entries.length, count: v.entries.length, degraded: v.degraded, reason: v.reason }),
      },
      async execute(args, exec) {
        const topicId = sharedReadTopic(ws, exec)
        const list = ws.experimentLibrary.list({
          ...(args.allTopics ? {} : { topicId }),
          ...(args.taskDomain ? { taskDomain: args.taskDomain } : {}),
          ...(args.dataset ? { dataset: args.dataset } : {}),
          ...(args.metricName ? { metricName: args.metricName } : {}),
          ...(args.tag ? { tag: args.tag } : {}),
          ...(args.publishedYm ? { publishedYm: args.publishedYm } : {}),
          ...(args.paperId ? { paperId: args.paperId } : {}),
          ...(args.query ? { query: args.query } : {}),
          ...(args.limit !== undefined ? { limit: args.limit } : {}),
        })
        return {
          entries: list.map(toOutputEntry),
          degraded: false,
          reason: '',
        }
      },
    }),
    defineTool({
      name: 'werden_experiment_upsert',
      description: '录入或更新一条带标签、时效年月(YYYY-MM)、结构化指标与句级溯源的实验记录。',
      parameters: {
        entryId: { type: 'string' },
        paperId: { type: 'string' },
        paperTitle: { type: 'string' },
        parseId: { type: 'string' },
        sentenceId: { type: 'string' },
        sentenceQuote: str,
        documentChecksum: { type: 'string' },
        provenanceStatus: { type: 'string', enum: ['live', 'unanchored'] },
        sourceCitation: { type: 'string' },
        sourceUrl: { type: 'string' },
        unanchoredReason: { type: 'string' },
        publishedYm: str,
        taskDomain: { type: 'string' },
        methodName: str,
        dataset: str,
        setting: { type: 'string' },
        metrics: {
          type: 'array',
          required: true,
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              metricName: str,
              value: num,
              unit: { type: 'string' },
              direction: { type: 'string', enum: ['higher_better', 'lower_better', 'neutral'] },
            },
          },
        },
        tags: { type: 'array', items: { type: 'string' } },
        conclusionZh: { type: 'string' },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            entry: { ...experimentEntrySchema, required: true },
            degraded: flag,
            reason: str,
          },
        },
        render: (_, v) =>
          summary(
            `已保存实验条目 ${v.entry.methodName} @ ${v.entry.dataset} (${v.entry.publishedYm})`,
            `溯源状态：${v.entry.provenanceStatus}`,
          ),
        presentationMeta: (_, v) => ({
          ...deliverable('material', `werden:experiment-entry/${encodeURIComponent(v.entry.entryId)}`, v.entry.methodName,
            `${v.entry.dataset} · ${v.entry.metrics.length} 项指标 · ${v.entry.provenanceStatus}`, null, 0, v.reason),
          entryId: v.entry.entryId,
          provenanceStatus: v.entry.provenanceStatus,
        }),
      },
      async execute(args, exec) {
        boundTopic(ws, exec)
        const saved = ws.experimentLibrary.upsert({
          ...(args.entryId ? { entryId: args.entryId } : {}),
          ...(args.paperId ? { paperId: args.paperId } : {}),
          ...(args.paperTitle ? { paperTitle: args.paperTitle } : {}),
          ...(args.parseId ? { parseId: args.parseId } : {}),
          ...(args.sentenceId ? { sentenceId: args.sentenceId } : {}),
          sentenceQuote: args.sentenceQuote,
          ...(args.documentChecksum ? { documentChecksum: args.documentChecksum } : {}),
          provenanceStatus: (args.provenanceStatus ?? 'live') as ProvenanceStatus,
          ...(args.sourceCitation ? { sourceCitation: args.sourceCitation } : {}),
          ...(args.sourceUrl ? { sourceUrl: args.sourceUrl } : {}),
          ...(args.unanchoredReason ? { unanchoredReason: args.unanchoredReason } : {}),
          publishedYm: args.publishedYm,
          ...(args.taskDomain ? { taskDomain: args.taskDomain } : {}),
          methodName: args.methodName,
          dataset: args.dataset,
          ...(args.setting ? { setting: args.setting } : {}),
          metrics: args.metrics.map(m => ({
            metricName: m.metricName,
            value: m.value,
            ...(m.unit ? { unit: m.unit } : {}),
            direction: m.direction as ExperimentMetricDirection,
          })) satisfies ExperimentMetricValue[],
          ...(args.tags ? { tags: args.tags } : {}),
          ...(args.conclusionZh ? { conclusionZh: args.conclusionZh } : {}),
        })
        return {
          entry: toOutputEntry(saved),
          degraded: false,
          reason: '',
        }
      },
    }),
    defineTool({
      name: 'werden_experiment_v2_compare',
      description: '执行实验库 V2+ 跨论文同条件对比，强制精度 5 项 / 效率 6 项硬门槛（缺项绝不算差值不标优）并附带指标计算口径 derivation。',
      parameters: {
        taskDomain: { type: 'string' },
        dataset: { type: 'string' },
        split: { type: 'string' },
        modality: { type: 'string' },
        hardware: { type: 'string' },
        runKind: { type: 'string', enum: ['main', 'ablation', 'efficiency', 'other'] },
        metricKeys: { type: 'array', items: { type: 'string' } },
        paperId: { type: 'string' },
        limit: { type: 'integer' },
        ours: {
          type: 'object',
          additionalProperties: false,
          properties: {
            methodName: str,
            dataset: str,
            split: str,
            modality: str,
            hardware: { type: 'string' },
            resolution: { type: 'string' },
            metrics: {
              type: 'array',
              required: true,
              items: {
                type: 'object',
                additionalProperties: false,
                properties: {
                  metricKey: str,
                  value: num,
                  unit: { type: 'string' },
                  direction: { type: 'string', enum: ['higher_better', 'lower_better', 'neutral'] },
                },
              },
            },
          },
        },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            metricColumns: strList,
            directCount: int,
            conditionalCount: int,
            rows: {
              type: 'array',
              required: true,
              items: {
                type: 'object',
                additionalProperties: false,
                properties: {
                  runId: str,
                  methodId: str,
                  methodName: str,
                  paperId: str,
                  paperTitle: str,
                  dataset: str,
                  split: str,
                  modality: str,
                  hardware: str,
                  publishedYm: str,
                  comparableGroup: str,
                  metrics: {
                    type: 'array',
                    required: true,
                    items: {
                      type: 'object',
                      additionalProperties: false,
                      properties: {
                        metricKey: str,
                        canonicalValue: num,
                        canonicalUnit: str,
                        outcome: str,
                        delta: { oneOf: [{ type: 'number' }, { type: 'null' }], required: true },
                        derivationSource: str,
                      },
                    },
                  },
                },
              },
            },
            degraded: flag,
            reason: str,
          },
        },
        render: (_, v) =>
          summary(
            `V2 跨论文对比：直接可比 ${v.directCount} 行，条件待核实/差异 ${v.conditionalCount} 行`,
            ...v.rows.slice(0, 8).map(
              r =>
                `[${r.comparableGroup}] ${r.methodName} @ ${r.dataset}(${r.split || '未披露'}/${r.modality || '未披露'}/${r.hardware || '未披露'}): ${r.metrics.map(m => `${m.metricKey}=${m.canonicalValue}${m.canonicalUnit}(${m.outcome})`).join(', ')}`,
            ),
          ),
        presentationMeta: (_, v) => ({
          deliverable: false,
          title: 'V2 跨论文对比',
          directCount: v.directCount,
          conditionalCount: v.conditionalCount,
          totalHits: v.rows.length,
          degraded: v.degraded,
          reason: v.reason,
        }),
      },
      async execute(args, exec) {
        sharedReadTopic(ws, exec)
        const cmp = ws.experimentV2.compareCrossPaper({
          ...(args.taskDomain ? { taskDomain: args.taskDomain } : {}),
          ...(args.dataset ? { dataset: args.dataset } : {}),
          ...(args.split ? { split: args.split } : {}),
          ...(args.modality ? { modality: args.modality } : {}),
          ...(args.hardware ? { hardware: args.hardware } : {}),
          ...(args.runKind ? { runKind: args.runKind as ExpRunKind } : {}),
          ...(args.metricKeys?.length ? { metricKeys: args.metricKeys } : {}),
          ...(args.paperId ? { paperId: args.paperId } : {}),
          ...(args.limit !== undefined ? { limit: args.limit } : {}),
          ...(args.ours
            ? {
                ours: {
                  methodName: args.ours.methodName,
                  dataset: args.ours.dataset,
                  split: args.ours.split,
                  modality: args.ours.modality,
                  ...(args.ours.hardware ? { hardware: args.ours.hardware } : {}),
                  ...(args.ours.resolution ? { resolution: args.ours.resolution } : {}),
                  metrics: args.ours.metrics.map(m => ({
                    metricKey: m.metricKey,
                    value: m.value,
                    ...(m.unit ? { unit: m.unit } : {}),
                    ...(m.direction ? { direction: m.direction as ExperimentMetricDirection } : {}),
                  })),
                },
              }
            : {}),
        })
        return {
          metricColumns: [...cmp.metricColumns],
          directCount: cmp.directRows.length,
          conditionalCount: cmp.conditionalRows.length,
          rows: cmp.rows.map(r => ({
            runId: r.run.runId,
            methodId: r.method.methodId,
            methodName: r.method.name,
            paperId: r.run.paperId,
            paperTitle: r.paperTitle,
            dataset: r.run.dataset,
            split: r.run.split,
            modality: r.run.modality,
            hardware: r.run.hardware,
            publishedYm: r.run.publishedYm,
            comparableGroup: r.comparableGroup,
            metrics: Object.values(r.cells).map(c => ({
              metricKey: c.metric.metricKey,
              canonicalValue: c.metric.canonicalValue,
              canonicalUnit: c.metric.canonicalUnit,
              outcome: c.outcome,
              delta: c.delta,
              derivationSource: c.metric.derivation?.source ?? 'none',
            })),
          })),
          degraded: false,
          reason: '',
        }
      },
    }),
    defineTool({
      name: 'werden_experiment_v2_methods',
      description: '查询实验库 V2+ 单论文方法配方档案（架构骨架、组件、超参、主运行条件与消融行）。',
      parameters: {
        paperId: { type: 'string' },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            count: int,
            methods: {
              type: 'array',
              required: true,
              items: {
                type: 'object',
                additionalProperties: false,
                properties: {
                  methodId: str,
                  paperId: str,
                  paperTitle: str,
                  name: str,
                  isProposed: flag,
                  archSummaryZh: str,
                  profileLevel: str,
                  mainRunCount: int,
                  ablationRunCount: int,
                },
              },
            },
            degraded: flag,
            reason: str,
          },
        },
        render: (_, v) =>
          summary(
            `已检索 ${v.count} 份方法配方档案`,
            ...v.methods.slice(0, 8).map(m => `${m.name} (${m.profileLevel}): ${m.archSummaryZh || '未披露架构'}`),
          ),
        presentationMeta: (_, v) => ({
          deliverable: false,
          title: 'V2 方法配方档案',
          totalHits: v.count,
          count: v.count,
          degraded: v.degraded,
          reason: v.reason,
        }),
      },
      async execute(args, exec) {
        sharedReadTopic(ws, exec)
        const recipes = ws.experimentV2.listMethodRecipes(args.paperId)
        return {
          count: recipes.length,
          methods: recipes.map(r => ({
            methodId: r.method.methodId,
            paperId: r.method.paperId,
            paperTitle: r.paperTitle,
            name: r.method.name,
            isProposed: r.method.isProposed,
            archSummaryZh: r.method.archSummaryZh,
            profileLevel: r.method.profileLevel,
            mainRunCount: r.mainRuns.length,
            ablationRunCount: r.ablationRuns.length,
          })),
          degraded: false,
          reason: '',
        }
      },
    }),
  ]
}
