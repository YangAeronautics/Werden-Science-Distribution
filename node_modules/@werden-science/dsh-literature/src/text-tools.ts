import { sharedReadTopic } from './shared-reads.ts'
import type { Context } from '@deepseek-ai/cordis'
import { defineTool, ToolArgsError, type ToolRunContext } from '@deepseek-ai/dsh-tools'
import {
  TEXT_INTENT_TAGS,
  TEXT_SECTION_TAGS,
  type TextIntentTag,
  type TextSectionTag,
  type WerdenWorkspaceService,
} from '@werden-science/dsh-workspace'
import {
  analyzeDraftProvenance,
  curatePaperTextMaterials,
  type TextCurationOptions,
} from './text-curator.ts'
import { degradation, deliverable, preview, summary } from './tool-summary.ts'

const str = { type: 'string', required: true } as const
const flag = { type: 'boolean', required: true } as const
const int = { type: 'integer', required: true } as const
const strList = { type: 'array', items: { type: 'string' }, required: true } as const
const nullablePage = { oneOf: [{ type: 'integer' }, { type: 'null' }], required: true } as const

const textEntrySchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    entryId: str,
    paperId: str,
    parseId: str,
    sentenceId: str,
    documentChecksum: str,
    originalText: str,
    zhTranslation: str,
    sectionTag: str,
    intentTag: str,
    topicTags: strList,
    page: nullablePage,
    provenanceStatus: str,
  },
} as const

function boundTopic(ws: WerdenWorkspaceService, exec: ToolRunContext): string {
  exec.signal.throwIfAborted()
  const b = exec.agent && ws.getBinding(exec.agent.id)
  const topic = b && ws.topicOfSession(b.sessionId)
  if (b?.presetId !== 'werden-literature' || !topic) {
    throw new ToolArgsError(['需要已绑定课题的文献会话'])
  }
  return topic.id
}

export function textTools(ctx: Context, options: TextCurationOptions = {}) {
  const ws = ctx.werdenWorkspace
  return [
    defineTool({
      name: 'werden_text_curate',
      description: '从已解析论文中精选 15–35 条高价值学术原句，保留逐字锚点并生成中文翻译与三层写作标签。',
      parameters: {
        paperId: str,
        parseId: { type: 'string' },
        targetCount: { type: 'integer' },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            paperId: str,
            parseId: str,
            count: int,
            entries: { type: 'array', items: textEntrySchema, required: true },
            degraded: flag,
            reason: str,
          },
        },
        render: (_, v) =>
          summary(
            `已为论文 ${v.paperId} 提炼 ${v.count} 条学术原句素材（parseId=${v.parseId}）`,
            ...v.entries.slice(0, 8).map(e => `[${e.sectionTag}/${e.intentTag}] ${preview(e.originalText, 120)}`),
            degradation(v),
          ),
        presentationMeta: (_, v) => ({
          ...(v.entries[0] ? deliverable('material', `werden:text-entry/${encodeURIComponent(v.entries[0].entryId)}`, '精选学术原句', `已保存 ${v.count} 条原句 · 打开首条`, null, 0, v.reason) : { deliverable: false }),
          paperId: v.paperId,
          parseId: v.parseId,
          count: v.count,
          degraded: v.degraded,
          reason: v.reason,
        }),
      },
      async execute(args, exec) {
        boundTopic(ws, exec)
        const prefs = ws.preferences?.getPreferences()
        const visionModel = prefs?.visionModel?.trim()
        const visionEndpoint = prefs?.visionEndpoint?.trim()
        const res = await curatePaperTextMaterials(ws, args.paperId, {
          ...options,
          ...(visionModel ? { visionModel } : {}),
          ...(visionEndpoint ? { visionEndpoint } : {}),
          ...(args.parseId ? { parseId: args.parseId } : {}),
          ...(args.targetCount !== undefined ? { targetCount: args.targetCount } : {}),
          ctx,
          signal: exec.signal,
        })
        return {
          paperId: res.paperId,
          parseId: res.parseId,
          count: res.entries.length,
          entries: res.entries.map(e => ({
            entryId: e.entryId,
            paperId: e.paperId,
            parseId: e.parseId,
            sentenceId: e.sentenceId,
            documentChecksum: e.documentChecksum,
            originalText: e.originalText,
            zhTranslation: e.zhTranslation,
            sectionTag: e.sectionTag,
            intentTag: e.intentTag,
            topicTags: [...e.topicTags],
            page: e.page,
            provenanceStatus: e.provenanceStatus,
          })),
          degraded: res.degraded,
          reason: res.reason,
        }
      },
    }),
    defineTool({
      name: 'werden_text_recall',
      description: '按章节标签、写作意图标签、主题语义标签或关键词召回精选原句与中文翻译。',
      parameters: {
        sectionTag: { type: 'string', enum: [...TEXT_SECTION_TAGS, 'all'] },
        intentTag: { type: 'string', enum: [...TEXT_INTENT_TAGS, 'all'] },
        topicTags: { type: 'array', items: { type: 'string' } },
        query: { type: 'string' },
        paperId: { type: 'string' },
        allTopics: { type: 'boolean' },
        limit: { type: 'integer' },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            entries: { type: 'array', items: textEntrySchema, required: true },
            degraded: flag,
            reason: str,
          },
        },
        render: (_, v) =>
          summary(
            `文字库召回 ${v.entries.length} 条参考原句`,
            ...v.entries.slice(0, 10).map(e => `[${e.sectionTag}/${e.intentTag}] ${preview(e.originalText, 120)}`),
          ),
        presentationMeta: (args, v) => ({ deliverable: false, title: '原句召回', query: args.query ?? '', totalHits: v.entries.length, count: v.entries.length, degraded: v.degraded, reason: v.reason }),
      },
      async execute(args, exec) {
        const topicId = sharedReadTopic(ws, exec)
        const list = ws.textLibrary.recall({
          ...(args.allTopics ? {} : { topicId }),
          ...(args.sectionTag ? { sectionTag: args.sectionTag as TextSectionTag | 'all' } : {}),
          ...(args.intentTag ? { intentTag: args.intentTag as TextIntentTag | 'all' } : {}),
          ...(args.topicTags ? { topicTags: args.topicTags } : {}),
          ...(args.query ? { query: args.query } : {}),
          ...(args.paperId ? { paperId: args.paperId } : {}),
          ...(args.limit !== undefined ? { limit: args.limit } : {}),
        })
        return {
          entries: list.map(e => ({
            entryId: e.entryId,
            paperId: e.paperId,
            parseId: e.parseId,
            sentenceId: e.sentenceId,
            documentChecksum: e.documentChecksum,
            originalText: e.originalText,
            zhTranslation: e.zhTranslation,
            sectionTag: e.sectionTag,
            intentTag: e.intentTag,
            topicTags: [...e.topicTags],
            page: e.page,
            provenanceStatus: e.provenanceStatus,
          })),
          degraded: false,
          reason: '',
        }
      },
    }),
    defineTool({
      name: 'werden_text_provenance',
      description: '对论文写作草稿按句切分，并为每句匹配可溯源的原句素材列表，可选保存文稿。',
      parameters: {
        draftText: str,
        draftId: { type: 'string' },
        title: { type: 'string' },
        sectionTag: { type: 'string', enum: [...TEXT_SECTION_TAGS, 'all'] },
        intentTag: { type: 'string', enum: [...TEXT_INTENT_TAGS, 'all'] },
        topicTags: { type: 'array', items: { type: 'string' } },
        allTopics: { type: 'boolean' },
        limit: { type: 'integer' },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            savedDraft: { type: 'object', additionalProperties: false, properties: { draftId: str, title: str } },
            sentences: {
              type: 'array',
              required: true,
              items: {
                type: 'object',
                additionalProperties: false,
                properties: {
                  index: int,
                  draftSentence: str,
                  matchedEntries: { type: 'array', items: textEntrySchema, required: true },
                },
              },
            },
            degraded: flag,
            reason: str,
          },
        },
        render: (_, v) =>
          summary(
            `已为草稿 ${v.sentences.length} 句匹配原句溯源`,
            ...v.sentences.slice(0, 8).map(s => `#${s.index + 1} (${s.matchedEntries.length}条参考): ${preview(s.draftSentence, 96)}`),
          ),
        presentationMeta: (_, v) => ({
          ...(v.savedDraft ? deliverable('note', `werden:text-draft/${encodeURIComponent(v.savedDraft.draftId)}`, v.savedDraft.title,
            `已保存 ${v.sentences.length} 句草稿 · 原句匹配待核验`, null, 0, v.reason) : { deliverable: false }),
          sentenceCount: v.sentences.length, degraded: v.degraded, reason: v.reason,
        }),
      },
      async execute(args, exec) {
        const topicId = boundTopic(ws, exec)
        const provenances = analyzeDraftProvenance(ws, args.draftText, {
          ...(args.allTopics ? {} : { topicId }),
          ...(args.sectionTag ? { sectionTag: args.sectionTag as TextSectionTag | 'all' } : {}),
          ...(args.intentTag ? { intentTag: args.intentTag as TextIntentTag | 'all' } : {}),
          ...(args.topicTags ? { topicTags: args.topicTags } : {}),
          ...(args.limit !== undefined ? { limit: args.limit } : {}),
        })
        const savedDraft = args.draftId?.trim() ? ws.textLibrary.saveDraft({
            draftId: args.draftId.trim(),
            topicId,
            title: args.title?.trim() || '写作草稿',
            content: args.draftText,
            sentenceProvenance: provenances,
          }) : null
        return {
          ...(savedDraft ? { savedDraft: { draftId: savedDraft.draftId, title: savedDraft.title } } : {}),
          sentences: provenances.map(p => ({
            index: p.index,
            draftSentence: p.draftSentence,
            matchedEntries: p.matchedEntries.map(e => ({
              entryId: e.entryId,
              paperId: e.paperId,
              parseId: e.parseId,
              sentenceId: e.sentenceId,
              documentChecksum: e.documentChecksum,
              originalText: e.originalText,
              zhTranslation: e.zhTranslation,
              sectionTag: e.sectionTag,
              intentTag: e.intentTag,
              topicTags: [...e.topicTags],
              page: e.page,
              provenanceStatus: e.provenanceStatus,
            })),
          })),
          degraded: false,
          reason: '',
        }
      },
    }),
  ]
}
