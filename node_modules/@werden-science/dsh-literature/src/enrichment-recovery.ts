import type { Context } from '@deepseek-ai/cordis'
import type { FigureMaterialPatch, TextMaterialEntry, WerdenWorkspaceService } from '@werden-science/dsh-workspace'
import { enrichDerivedFigures } from './figure-vision.ts'
import { missing, readFigureImage } from './fulltext.ts'
import { resolveGlobalResearchLlm } from './llm-config.ts'
import type { ParseOptions } from './parse-tools.ts'
import { translateFallbackText } from './text-curator.ts'

export interface UnauthorizedFallback {
  readonly parseId: string
  readonly sourceSha256: string
  readonly entries: readonly TextMaterialEntry[]
  readonly eventSeq: number
}

/** Retry only entries known to be this process's own offline writes, not legacy or manual text. */
export async function recoverEnrichment(
  ctx: Context, ws: WerdenWorkspaceService, paperId: string, fallback: UnauthorizedFallback,
  options: ParseOptions, signal: AbortSignal,
): Promise<boolean> {
  signal.throwIfAborted()
  const { parseId, eventSeq, sourceSha256 } = fallback
  const isCurrent = () => {
    const source = ws.materialIngest.getSource(paperId)
    return source?.activeParseId === parseId && source.blobSha256 === sourceSha256 && !ws.materialIngest.isPaused()
  }
  const paper = ws.paperCatalog.get(paperId)
  if (!paper || !isCurrent()) return false
  const prefs = ws.preferences?.getPreferences()
  const preferredModel = prefs?.visionModel?.trim()
  const preferredEndpoint = prefs?.visionEndpoint?.trim()
  const mergedOptions = {
    ...options,
    ...(preferredModel ? { visionModel: preferredModel } : {}),
    ...(preferredEndpoint ? { visionEndpoint: preferredEndpoint } : {}),
    fetchImpl: options.fetchImpl ?? options.fetch ?? fetch,
  }
  const textLlm = await resolveGlobalResearchLlm(ctx, {
    requiresVision: false,
    visionEndpoint: mergedOptions.visionEndpoint,
    visionModel: mergedOptions.visionModel,
    signal,
  })
  const visionLlm = await resolveGlobalResearchLlm(ctx, {
    requiresVision: true,
    visionEndpoint: mergedOptions.visionEndpoint,
    visionModel: mergedOptions.visionModel,
    signal,
  })
  if (!textLlm.ok && !visionLlm.ok) return true

  const paperSentences = ws.textLibrary.listSentences(parseId)
  const customPurposes = ws.materialGallery.listCustomPurposeTags()

  // Recover figures lacking captionZh or stuck in queued/failed/unconfigured/idle states, respecting all manual locks.
  let figuresPending = false
  for (const { materialId } of ws.evidence.materialsForParse(parseId)) {
    const figure = ws.materialGallery.get(materialId)
    const needsAnalysis =
      figure !== undefined &&
      (figure.captionZh === undefined ||
        figure.analysisState === undefined ||
        figure.analysisState === 'idle' ||
        figure.analysisState === 'queued' ||
        figure.analysisState === 'failed' ||
        figure.analysisState === 'unconfigured')
    if (!figure || figure.paperId !== paperId || figure.parseId !== parseId || !needsAnalysis || !figure.caption.trim()) continue
    signal.throwIfAborted()
    if (!isCurrent()) return false
    const images = new Map<string, Buffer>()
    if (figure.imageName && /^[\w-]+\.(?:png|jpe?g|webp)$/i.test(figure.imageName)) {
      try { images.set(figure.imageName, await readFigureImage(ws, paperId, parseId, figure.imageName, signal)) }
      catch (error) { if (!missing(error)) throw error }
    }
    const targetLlm = images.size > 0 ? visionLlm : textLlm
    if (!targetLlm.ok) {
      figuresPending = true
      continue
    }
    ws.materialGallery.updateMeta(figure.materialId, { analysisState: 'running' }, { source: 'auto' })
    const [candidate] = await enrichDerivedFigures({
      ctx,
      figures: [figure],
      paperTitle: paper.title,
      images,
      paperSentences,
      customPurposes,
      options: mergedOptions,
      signal,
    })
    signal.throwIfAborted()
    ws.transaction(() => {
      if (!isCurrent()) return
      const current = ws.materialGallery.get(figure.materialId)
      if (!current || current.parseId !== parseId || current.caption !== figure.caption) return
      const nextState = candidate?.analysisState ?? 'failed'
      const patch: FigureMaterialPatch = {
        analysisState: nextState,
        ...(current.captionZh === undefined && candidate?.captionZh ? { captionZh: candidate.captionZh } : {}),
        ...(candidate?.summaryTitleZh ? { summaryTitleZh: candidate.summaryTitleZh, summaryTagZh: candidate.summaryTitleZh } : {}),
        ...(candidate?.purposePrimary ? { purposePrimary: candidate.purposePrimary } : {}),
        ...(candidate?.purposeSecondary ? { purposeSecondary: candidate.purposeSecondary } : {}),
        ...(candidate?.purposeStatus ? { purposeStatus: candidate.purposeStatus } : {}),
        ...(candidate?.analysisModel ? { analysisModel: candidate.analysisModel } : {}),
        ...(candidate?.analysisSources ? { analysisSources: candidate.analysisSources } : {}),
        ...(candidate?.migrationStatus ? { migrationStatus: candidate.migrationStatus } : {}),
        ...(candidate?.deepExplanation && (nextState === 'done' || nextState === 'done_no_addition')
          ? { deepExplanation: candidate.deepExplanation }
          : {}),
      }
      ws.materialGallery.updateMeta(figure.materialId, patch, { source: 'auto' })
      if (nextState !== 'done' && nextState !== 'done_no_addition') figuresPending = true
    })
  }

  // Batch curate has no per-entry audit, so any later batch write for the same parse
  // invalidates the snapshot. Per-entry edits invalidate only that entry, even if its
  // new value is identical or Date.now() did not tick. Fail closed on event overflow.
  const eligible = (entries: readonly TextMaterialEntry[]) => {
    const events = ws.eventsSince(eventSeq)
    if (events.length === 1000 || events.some(e => e.type === 'text-materials-curated' && e.payload.paperId === paperId && e.payload.parseId === parseId)) return []
    const edited = new Set(events.filter(e => e.type === 'text-material-updated').map(e => e.payload.entryId))
    return entries.filter(entry => !edited.has(entry.entryId) &&
      JSON.stringify(ws.textLibrary.getEntry(entry.entryId)) === JSON.stringify(entry))
  }
  const pending = eligible(fallback.entries)
  if (!pending.length || !isCurrent()) return figuresPending
  if (!textLlm.ok || !textLlm.apiKey || !textLlm.endpoint) return true
  const textLlmOptions = {
    ...mergedOptions,
    apiKey: textLlm.apiKey,
    visionEndpoint: textLlm.endpoint,
    visionModel: textLlm.activeModel,
  }
  const ids = new Set(pending.map(entry => entry.sentenceId))
  const sentences = paperSentences.filter(sentence => ids.has(sentence.sentenceId))
  const translations = await translateFallbackText(sentences, paper.title, textLlmOptions, signal)
  signal.throwIfAborted()
  return ws.transaction(() => {
    if (!isCurrent()) return false
    let textsPending = false
    for (const entry of eligible(pending)) {
      const zhTranslation = translations.get(entry.sentenceId)
      if (zhTranslation) ws.textLibrary.updateEntry(entry.entryId, { zhTranslation })
      else textsPending = true
    }
    return figuresPending || textsPending
  })
}
