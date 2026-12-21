import { sharedReadTopic } from './shared-reads.ts'
import { lstat } from 'node:fs/promises'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { defineTool, ToolArgsError, type ToolRunContext } from '@deepseek-ai/dsh-tools'
import {
  FIGURE_TAXONOMIES,
  PAPER_CATEGORIES,
  type FigureAnalysisState,
  type FigureMaterialRecord,
  type FigureTaxonomy,
  type GlossarySourceType,
  type MaterialViewMode,
  type PaperCategory,
  type PaperFigureDialogueRecord,
  type UpsertParsedFigureInput,
  type WerdenWorkspaceService,
} from '@werden-science/dsh-workspace'
import { buildDenseStructuredTranslation, retrieveFigureContextSnippets } from './figure-extractor.ts'
import {
  answerPaperFigureQuestion,
  enrichDerivedFigures,
  type FigureVisionOptions,
  type PaperFigureDialogueAnswer,
} from './figure-vision.ts'
import { missing, readFigureImage } from './fulltext.ts'
import { extractOcrWithPython } from './python-ocr.ts'
import { degradation, deliverable, preview, summary } from './tool-summary.ts'

export const VISION_API_KEY_REF = credentialRef('VISION_API_KEY')

const str = { type: 'string', required: true } as const
const flag = { type: 'boolean', required: true } as const
const strList = { type: 'array', items: { type: 'string' }, required: true } as const

const figureItemSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    materialId: str,
    anchorId: str,
    paperId: str,
    parseId: str,
    kind: str,
    summaryTagZh: str,
    caption: str,
    captionZh: str,
    paperType: str,
    figureTaxonomy: str,
    starred: flag,
    manualTags: strList,
    hasImage: flag,
    explanationDegraded: flag,
    explanationReason: str,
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

export async function enrichMaterialRecord(params: {
  readonly ctx: Context
  readonly ws: WerdenWorkspaceService
  readonly materialId: string
  readonly options?: FigureVisionOptions | undefined
  readonly signal: AbortSignal
}): Promise<FigureMaterialRecord> {
  const { ctx, ws, materialId, signal } = params
  const prefs = ws.preferences?.getPreferences()
  const preferredModel = prefs?.visionModel?.trim()
  const preferredEndpoint = prefs?.visionEndpoint?.trim()
  const preferredPython = prefs?.pythonCommand?.trim()
  const options = {
    ...params.options,
    ...(preferredModel ? { visionModel: preferredModel } : {}),
    ...(preferredEndpoint ? { visionEndpoint: preferredEndpoint } : {}),
    ...(preferredPython ? { pythonCommand: preferredPython } : {}),
  }
  signal.throwIfAborted()
  const existing = ws.materialGallery.get(materialId)
  if (!existing) throw new HarnessError('未找到该图表素材', 'MATERIAL_NOT_FOUND')
  ws.materialGallery.updateMeta(existing.materialId, { analysisState: 'running' }, { source: 'auto' })
  const requeue = () => {
    if (ws.materialGallery.get(materialId)?.analysisState === 'running') {
      ws.materialGallery.updateMeta(materialId, { analysisState: 'queued' }, { source: 'auto' })
    }
  }
  signal.addEventListener('abort', requeue, { once: true })
  try {
    return await analyzeMaterial(ctx, ws, existing, options, signal)
  } finally {
    signal.removeEventListener('abort', requeue)
  }
}

async function analyzeMaterial(ctx: Context, ws: WerdenWorkspaceService, existing: FigureMaterialRecord, options: FigureVisionOptions, signal: AbortSignal) {
  const paper = ws.paperCatalog.get(existing.paperId)
  const images = new Map<string, Buffer>()
  let imgPath: string | undefined
  if (existing.imageName && /^[\w-]+\.(?:png|jpe?g|webp)$/i.test(existing.imageName)) {
    const name = existing.imageName
    try {
      images.set(name, await readFigureImage(ws, existing.paperId, existing.parseId, name, signal))
    } catch (err) {
      if (!missing(err)) throw err
    }
    for (const candidate of [
      join(ws.pathFor('libraryDerived'), existing.paperId, 'parse', existing.parseId, 'figures', name),
      join(ws.pathFor('libraryPapers'), existing.paperId, 'parse', existing.parseId, 'images', name),
    ]) {
      try {
        if ((await lstat(candidate)).isFile()) {
          imgPath = candidate
          break
        }
      } catch (err) {
        if (!missing(err)) throw err
      }
    }
  }
  let resolvedOcr = existing.ocrBlocks
  if ((!resolvedOcr || resolvedOcr.length === 0) && imgPath) {
    const pyOcr = await extractOcrWithPython({
      imagePath: imgPath,
      kind: existing.kind === 'table' ? 'table' : 'figure',
      mode: 'paddleocr',
      pythonCommand: (options as { pythonCommand?: string } | undefined)?.pythonCommand,
      candidates: (options as { pythonCandidates?: readonly string[] } | undefined)?.pythonCandidates,
      signal,
    })
    if (pyOcr.ok && pyOcr.blocks.length > 0) {
      resolvedOcr = pyOcr.blocks
    }
  }
  const seed: UpsertParsedFigureInput = {
    materialId: existing.materialId,
    anchorId: existing.anchorId,
    paperId: existing.paperId,
    parseId: existing.parseId,
    kind: existing.kind,
    title: existing.title,
    caption: existing.caption,
    ...(existing.captionZh ? { captionZh: existing.captionZh } : {}),
    summaryTagZh: existing.summaryTagZh,
    ...(existing.summaryTitleZh ? { summaryTitleZh: existing.summaryTitleZh } : {}),
    paperType: existing.paperType,
    figureTaxonomy: existing.figureTaxonomy,
    ...(existing.page !== undefined ? { page: existing.page } : {}),
    ...(existing.bbox !== undefined ? { bbox: existing.bbox } : {}),
    ...(existing.imageName ? { imageName: existing.imageName } : {}),
    ...(existing.aspect ? { aspect: existing.aspect } : {}),
    ...(resolvedOcr && resolvedOcr.length > 0 ? { ocrBlocks: resolvedOcr } : {}),
    ...(existing.structuredTranslation
      ? { structuredTranslation: existing.structuredTranslation }
      : existing.kind === 'figure' && resolvedOcr && resolvedOcr.length > 0
        ? (buildDenseStructuredTranslation(resolvedOcr) ? { structuredTranslation: buildDenseStructuredTranslation(resolvedOcr)! } : {})
        : {}),
    ...(existing.tableNotes ? { tableNotes: existing.tableNotes } : {}),
    ...(existing.deepExplanation ? { deepExplanation: existing.deepExplanation } : {}),
  }
  const paperSentences = ws.textLibrary.listSentences(existing.parseId)
  const customPurposes = ws.materialGallery.listCustomPurposeTags()
  let enrichedList
  try {
    enrichedList = await enrichDerivedFigures({
      ctx,
      figures: [seed],
      paperTitle: paper?.title ?? existing.paperTitle ?? '',
      images,
      paperSentences,
      customPurposes,
      options,
      signal,
    })
  } catch (err) {
    signal.throwIfAborted()
    if (err instanceof Error && err.name === 'AbortError') throw err
    ws.materialGallery.updateMeta(
      existing.materialId,
      {
        analysisState: 'failed',
        ...(!existing.analysisLocked
          ? {
              deepExplanation: {
                summaryZh: existing.deepExplanation?.summaryZh ?? '',
                degraded: true,
                reason: err instanceof Error ? err.message : String(err),
              },
            }
          : {}),
      },
      { source: 'auto' },
    )
    throw err
  }
  signal.throwIfAborted()
  const next = enrichedList[0] ?? seed
  const nextSummary = next.summaryTitleZh ?? next.summaryTagZh
  const saved = ws.materialGallery.updateMeta(
    existing.materialId,
    {
      summaryTagZh: nextSummary,
      summaryTitleZh: nextSummary,
      ...(next.captionZh !== undefined ? { captionZh: next.captionZh } : {}),
      ...(next.paperType !== undefined ? { paperType: next.paperType } : {}),
      ...(next.figureTaxonomy !== undefined ? { figureTaxonomy: next.figureTaxonomy } : {}),
      ...(next.purposePrimary !== undefined ? { purposePrimary: next.purposePrimary } : {}),
      ...(next.purposeSecondary !== undefined ? { purposeSecondary: next.purposeSecondary } : {}),
      ...(next.purposeStatus !== undefined ? { purposeStatus: next.purposeStatus } : {}),
      ...(next.analysisState !== undefined ? { analysisState: next.analysisState } : {}),
      ...(next.analysisModel !== undefined ? { analysisModel: next.analysisModel } : {}),
      ...(next.analysisSources !== undefined ? { analysisSources: next.analysisSources } : {}),
      ...(next.migrationStatus !== undefined ? { migrationStatus: next.migrationStatus } : {}),
      ...(next.ocrBlocks !== undefined ? { ocrBlocks: next.ocrBlocks } : {}),
      ...(next.structuredTranslation !== undefined ? { structuredTranslation: next.structuredTranslation } : {}),
      ...(next.tableNotes !== undefined ? { tableNotes: next.tableNotes } : {}),
      ...(next.deepExplanation !== undefined ? { deepExplanation: next.deepExplanation } : {}),
    },
    { source: 'auto' },
  )
  if (next.tableNotes?.abbreviations?.length) {
    ws.glossary.upsertFromTableAbbreviations(next.tableNotes.abbreviations, {
      paperId: existing.paperId,
      paperTitle: paper?.title,
    })
  }
  return saved
}

export interface PaperFigureEnrichBatchItem {
  readonly materialId: string
  readonly state: FigureAnalysisState
  readonly model?: string | undefined
  readonly reason?: string | undefined
}

export interface PaperFigureEnrichBatchResult {
  readonly paperId: string
  readonly total: number
  readonly done: number
  readonly doneNoAddition: number
  readonly failed: number
  readonly unconfigured: number
  readonly items: readonly PaperFigureEnrichBatchItem[]
}

export async function enrichPaperFiguresBatch(params: {
  readonly ctx: Context
  readonly ws: WerdenWorkspaceService
  readonly paperId: string
  readonly materialIds?: readonly string[] | undefined
  readonly onProgress?: () => void
  readonly options?: FigureVisionOptions | undefined
  readonly signal: AbortSignal
}): Promise<PaperFigureEnrichBatchResult> {
  const { ctx, ws, paperId, materialIds, options, signal } = params
  signal.throwIfAborted()
  const allForPaper = ws.materialGallery.listForRetrieval({}).filter(m => m.paperId === paperId)
  const filterSet = materialIds?.length ? new Set(materialIds) : null
  const targets = filterSet ? allForPaper.filter(m => filterSet.has(m.materialId)) : allForPaper
  for (const item of targets) {
    ws.materialGallery.updateMeta(item.materialId, { analysisState: 'queued' }, { source: 'auto' })
  }
  const items: PaperFigureEnrichBatchItem[] = []
  let done = 0
  let doneNoAddition = 0
  let failed = 0
  let unconfigured = 0
  for (const item of targets) {
    signal.throwIfAborted()
    try {
      const updated = await enrichMaterialRecord({ ctx, ws, materialId: item.materialId, options, signal })
      signal.throwIfAborted()
      const state: FigureAnalysisState = updated.analysisState ?? 'done'
      if (state === 'done') done += 1
      else if (state === 'done_no_addition') doneNoAddition += 1
      else if (state === 'unconfigured') unconfigured += 1
      else failed += 1
      items.push({
        materialId: item.materialId,
        state,
        ...(updated.analysisModel ? { model: updated.analysisModel } : {}),
        ...(updated.deepExplanation?.reason ? { reason: updated.deepExplanation.reason } : {}),
      })
    } catch (err) {
      if (ws.materialGallery.get(item.materialId)?.analysisState === 'running') {
        ws.materialGallery.updateMeta(item.materialId, { analysisState: signal.aborted ? 'queued' : 'failed' }, { source: 'auto' })
      }
      signal.throwIfAborted()
      if (err instanceof Error && err.name === 'AbortError') throw err
      failed += 1
      items.push({
        materialId: item.materialId,
        state: 'failed',
        reason: err instanceof Error ? err.message : String(err),
      })
    }
    params.onProgress?.()
  }
  return { paperId, total: targets.length, done, doneNoAddition, failed, unconfigured, items }
}

export async function askPaperFigureAndPersist(params: {
  readonly ctx: Context
  readonly ws: WerdenWorkspaceService
  readonly materialId: string
  readonly question: string
  readonly options?: FigureVisionOptions | undefined
  readonly signal: AbortSignal
}): Promise<{ readonly answer: PaperFigureDialogueAnswer; readonly dialogue: PaperFigureDialogueRecord }> {
  const { ctx, ws, materialId, question, options, signal } = params
  signal.throwIfAborted()
  const material = ws.materialGallery.get(materialId)
  if (!material) throw new HarnessError('未找到该图表素材', 'MATERIAL_NOT_FOUND')
  const prior = ws.materialGallery.getPaperDialogue(material.paperId)
  const sentences = ws.textLibrary.listSentences(material.parseId)
  const bodySnippets = retrieveFigureContextSnippets({ caption: material.caption, kind: material.kind, sentences })
  let imageBytes: Buffer | undefined
  if (material.imageName && /^[\w-]+\.(?:png|jpe?g|webp)$/i.test(material.imageName)) {
    try {
      imageBytes = await readFigureImage(ws, material.paperId, material.parseId, material.imageName, signal)
    } catch (err) {
      if (!missing(err)) throw err
    }
  }
  const answer = await answerPaperFigureQuestion({
    ctx,
    material,
    question,
    history: prior.turns,
    bodySnippets,
    imageBytes,
    options,
    signal,
  })
  ws.materialGallery.appendPaperDialogueTurn(material.paperId, {
    role: 'user',
    content: question,
    materialId: material.materialId,
    figureLabel: answer.figureLabel,
  })
  const dialogue = ws.materialGallery.appendPaperDialogueTurn(material.paperId, {
    role: 'assistant',
    content: answer.answer,
    materialId: material.materialId,
    figureLabel: answer.figureLabel,
    model: `${answer.provider}/${answer.activeModel}`,
    ...(answer.speculative ? { speculative: true } : {}),
  })
  return { answer, dialogue }
}

export function figureTools(ctx: Context, options: FigureVisionOptions = {}) {
  const ws = ctx.werdenWorkspace
  return [
    defineTool({
      name: 'werden_figure_list',
      description: '按扫主图、扫结果基准图、自定义扫图等四视图及标签条件检索共享图表素材库。',
      parameters: {
        viewMode: { type: 'string', enum: ['overview', 'benchmark', 'custom', 'compare'] },
        query: { type: 'string' },
        kind: { type: 'string', enum: ['all', 'figure', 'table', 'method'] },
        paperType: { type: 'string', enum: [...PAPER_CATEGORIES, 'all'] },
        figureTaxonomy: { type: 'string', enum: [...FIGURE_TAXONOMIES, 'all'] },
        tag: { type: 'string' },
        starred: { type: 'boolean' },
        includeSurveys: { type: 'boolean' },
        allTopics: { type: 'boolean' },
        venues: { type: 'array', items: { type: 'string' }, description: '精确匹配任一刊会简称，如 CVPR。' },
        domains: { type: 'array', items: { type: 'string' }, description: '匹配任一有效领域标签，如 Computer Vision。' },
        venueQuery: { type: 'string', description: '按刊会全称、简称或原始刊会名做子串匹配。' },
        hasImage: { type: 'boolean', description: '按有无切图记录筛选，不代表已验证图片文件。' },
        limit: { type: 'integer' },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            figures: { type: 'array', items: figureItemSchema, required: true },
            degraded: flag,
            reason: str,
          },
        },
        render: (_, v) =>
          summary(
            `图表库命中 ${v.figures.length} 项`,
            ...v.figures
              .slice(0, 12)
              .map(f => `${f.materialId} [${f.figureTaxonomy}] ${preview(f.summaryTagZh || f.caption, 120)}`),
            degradation(v),
            '下一步：用 werden_material_pin 固定图表证据，或用 werden_figure_enrich 补充多模态解读。',
          ),
        presentationMeta: (args, v) => ({
          viewMode: args.viewMode ?? 'custom',
          count: v.figures.length,
          degraded: v.degraded,
          reason: v.reason,
        }),
      },
      async execute(args, exec) {
        const topicId = sharedReadTopic(ws, exec)
        const list = ws.materialGallery.listForRetrieval({
          ...(args.allTopics ? {} : { topicId }),
          ...(args.viewMode ? { viewMode: args.viewMode as MaterialViewMode } : {}),
          ...(args.query ? { query: args.query } : {}),
          ...(args.kind ? { kind: args.kind as 'all' | 'figure' | 'table' | 'method' } : {}),
          ...(args.paperType ? { paperType: args.paperType as PaperCategory | 'all' } : {}),
          ...(args.figureTaxonomy ? { figureTaxonomy: args.figureTaxonomy as FigureTaxonomy | 'all' } : {}),
          ...(args.tag ? { tag: args.tag } : {}),
          ...(args.starred !== undefined ? { starred: args.starred } : {}),
          ...(args.includeSurveys !== undefined ? { includeSurveys: args.includeSurveys } : {}),
          ...(args.venues !== undefined ? { venues: args.venues } : {}),
          ...(args.domains !== undefined ? { domains: args.domains } : {}),
          ...(args.venueQuery ? { venueQuery: args.venueQuery } : {}),
        })
        const filtered = list.filter(f => args.hasImage === undefined || Boolean(f.imageName) === args.hasImage)
        const limit = Math.max(1, Math.min(300, Math.trunc(args.limit ?? 120)))
        const figures = filtered.slice(0, limit).map(f => ({
          materialId: f.materialId,
          anchorId: f.anchorId,
          paperId: f.paperId,
          parseId: f.parseId,
          kind: f.kind,
          summaryTagZh: f.summaryTagZh,
          caption: f.caption,
          captionZh: f.captionZh ?? '',
          paperType: f.paperType,
          figureTaxonomy: f.figureTaxonomy,
          starred: f.starred,
          manualTags: [...f.manualTags],
          hasImage: Boolean(f.imageName),
          explanationDegraded: Boolean(f.deepExplanation?.degraded),
          explanationReason: f.deepExplanation?.reason ?? '',
        }))
        const unenriched = figures.some(f => f.explanationDegraded)
        return {
          figures,
          degraded: unenriched,
          reason: unenriched ? 'VISION_PARTIAL_OR_UNCONFIGURED' : '',
        }
      },
    }),
    defineTool({
      name: 'werden_figure_enrich',
      description: '调用已配置的多模态视觉模型对指定图表生成中文图注翻译、多模态解读与栅格图 OCR 文本框。',
      parameters: { materialId: str },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            materialId: str,
            summaryTagZh: str,
            captionZh: str,
            explanationZh: str,
            degraded: flag,
            reason: str,
          },
        },
        render: (_, v) =>
          summary(
            `${v.materialId} · ${preview(v.summaryTagZh, 80)}`,
            v.explanationZh ? `解读：${preview(v.explanationZh, 220)}` : '尚未生成多模态解读',
            degradation(v),
          ),
        presentationMeta: (_, v) => ({
          artifactType: 'material',
          ...deliverable('material', `werden:material/${v.materialId}`, v.summaryTagZh || '文献图表',
            v.explanationZh || v.captionZh || '已保存图表素材', null, 0, v.reason),
          degraded: v.degraded,
          reason: v.reason,
        }),
      },
      async execute({ materialId }, exec) {
        boundTopic(ws, exec)
        const saved = await enrichMaterialRecord({
          ctx,
          ws,
          materialId,
          options,
          signal: exec.signal,
        })
        return {
          materialId: saved.materialId,
          summaryTagZh: saved.summaryTagZh,
          captionZh: saved.captionZh ?? '',
          explanationZh: saved.deepExplanation?.summaryZh ?? '',
          degraded: Boolean(saved.deepExplanation?.degraded),
          reason: saved.deepExplanation?.reason ?? '',
        }
      },
    }),
    defineTool({
      name: 'werden_glossary_upsert',
      description: '将科研专有英文术语或缩写沉淀到共享词条库，供看图划词与悬浮卡片复用。',
      parameters: {
        canonicalTerm: str,
        zhShortTitle: str,
        zhExplanation: str,
        aliases: { type: 'array', items: { type: 'string' } },
        sourceType: { type: 'string', enum: ['baidu_baike', 'paper_context', 'table_notes', 'manual'] },
        sourcePaperId: { type: 'string' },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            termKey: str,
            canonicalTerm: str,
            zhShortTitle: str,
            baiduUrl: str,
            degraded: flag,
            reason: str,
          },
        },
        render: (_, v) => summary(`已沉淀词条 ${v.canonicalTerm}（${v.zhShortTitle}）`, `百科链接：${v.baiduUrl}`),
        presentationMeta: (_, v) => ({ termKey: v.termKey, canonicalTerm: v.canonicalTerm }),
      },
      async execute(args, exec) {
        boundTopic(ws, exec)
        const sourcePaper = args.sourcePaperId ? ws.paperCatalog.get(args.sourcePaperId) : undefined
        const saved = ws.glossary.upsert({
          canonicalTerm: args.canonicalTerm,
          zhShortTitle: args.zhShortTitle,
          zhExplanation: args.zhExplanation,
          ...(args.aliases ? { aliases: args.aliases } : {}),
          sourceType: (args.sourceType ?? 'manual') as GlossarySourceType,
          ...(args.sourcePaperId ? { sourcePaperId: args.sourcePaperId } : {}),
          ...(sourcePaper?.title ? { sourcePaperTitle: sourcePaper.title } : {}),
        })
        return {
          termKey: saved.termKey,
          canonicalTerm: saved.canonicalTerm,
          zhShortTitle: saved.zhShortTitle,
          baiduUrl: saved.baiduUrl,
          degraded: false,
          reason: '',
        }
      },
    }),
  ]
}
