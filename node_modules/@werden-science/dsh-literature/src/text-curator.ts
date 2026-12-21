import { createHash } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import { fetchWithTransientRetry, resolveLiteratureLlmConfig } from './llm-config.ts'
import {
  isPlaceholderTopicTag,
  isTextIntentTag,
  isTextSectionTag,
  validateTextTopicTags,
  type DraftSentenceProvenance,
  type PaperSentenceAnchor,
  type SentenceMappingMethod,
  type SourceAnchor,
  type TextIntentTag,
  type TextMaterialEntry,
  type TextSectionTag,
  type UpsertTextMaterialInput,
  type WerdenWorkspaceService,
} from '@werden-science/dsh-workspace'

export const TEXT_LLM_API_KEY_REF = credentialRef('VISION_API_KEY')
export const DEFAULT_TEXT_LLM_TIMEOUT_MS = 45_000

export interface TextCurationOptions {
  readonly ctx?: Context | undefined
  readonly parseId?: string | undefined
  readonly targetCount?: number | undefined
  readonly visionEndpoint?: string | undefined
  readonly visionModel?: string | undefined
  readonly fetchImpl?: typeof fetch | undefined
  readonly fetch?: typeof fetch | undefined
  readonly apiKey?: string | undefined
  readonly llmTimeoutMs?: number | undefined
  readonly translationLookup?: ((originalText: string) => string | undefined) | undefined
  readonly signal?: AbortSignal | undefined
  readonly preserveExisting?: boolean | undefined
  /** Internal observer for newly written fallback text after a verified LLM 401. */
  readonly onUnauthorizedFallback?: ((entries: readonly TextMaterialEntry[], eventSeq: number) => void) | undefined
}

export interface SentenceSegmentationResult {
  readonly documentChecksum: string
  readonly canonicalText: string
  readonly sentences: readonly PaperSentenceAnchor[]
}

export interface TextCurationResult {
  readonly paperId: string
  readonly parseId: string
  readonly entries: readonly TextMaterialEntry[]
  readonly degraded: boolean
  readonly reason: string
}

function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex')
}

interface RawSegment {
  readonly start: number
  readonly end: number
  readonly method: SentenceMappingMethod
}

function splitBlockIntoSegments(text: string): RawSegment[] {
  if (!text.trim()) return []
  let segmenter: Intl.Segmenter | undefined
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    try {
      segmenter = new Intl.Segmenter('en', { granularity: 'sentence' })
    } catch (_intlUnavailable) {
      // Fallback to regex sentence splitting when Intl.Segmenter locale construction is unavailable.
    }
  }
  if (segmenter) {
    const out: RawSegment[] = []
    for (const seg of segmenter.segment(text)) {
      out.push({ start: seg.index, end: seg.index + seg.segment.length, method: 'intl-segmenter' })
    }
    if (out.length > 0) return out
  }

  const out: RawSegment[] = []
  const re = /[^.!?\n]+(?:[.!?]+|$)|\n+/g
  for (const m of text.matchAll(re)) {
    const start = m.index ?? 0
    const end = start + m[0].length
    out.push({ start, end, method: 'regex-fallback' })
  }
  return out.length > 0 ? out : [{ start: 0, end: text.length, method: 'regex-fallback' }]
}

export function segmentParseSentences(
  paperId: string,
  parseId: string,
  anchors: readonly SourceAnchor[],
): SentenceSegmentationResult {
  const canonicalText = anchors.map(a => a.text).join('\n\n')
  const documentChecksum = sha256Hex(canonicalText)
  const sentences: PaperSentenceAnchor[] = []
  let cursor = 0

  for (const anchor of anchors) {
    const anchorStart = cursor
    const anchorLen = anchor.text.length
    cursor += anchorLen + 2

    const segments = splitBlockIntoSegments(anchor.text)
    // Keep caption labels attached to their text without rewriting source offsets.
    for (let index = 0; index < segments.length; index++) {
      let seg = segments[index]!
      const label = /^(?:fig(?:ure)?|tab(?:le)?)\.?\s*(?:\d+[a-z]?|[ivxlcdm]+)?[.:]?$/iu
      while (label.test(anchor.text.slice(seg.start, seg.end).trim()) && index + 1 < segments.length) {
        seg = { ...seg, end: segments[++index]!.end }
      }
      if (label.test(anchor.text.slice(seg.start, seg.end).trim())) continue
      const rawSlice = anchor.text.slice(seg.start, seg.end)
      const leadTrim = rawSlice.length - rawSlice.trimStart().length
      const trailTrim = rawSlice.length - rawSlice.trimEnd().length
      const localStart = seg.start + leadTrim
      const localEnd = seg.end - trailTrim
      if (localEnd <= localStart) continue

      const charStart = anchorStart + localStart
      const charEnd = anchorStart + localEnd
      const originalText = canonicalText.slice(charStart, charEnd)
      if (originalText.length < 3 || !/[\p{L}\p{N}]/u.test(originalText)) continue

      const rects: readonly (readonly [number, number, number, number])[] | null =
        Array.isArray(anchor.bbox) && anchor.bbox.length === 4 && anchor.bbox.every(Number.isFinite)
          ? [[anchor.bbox[0]!, anchor.bbox[1]!, anchor.bbox[2]!, anchor.bbox[3]!]]
          : null

      sentences.push({
        sentenceId: sha256Hex(`${parseId}:${charStart}:${charEnd}`).slice(0, 24),
        paperId,
        parseId,
        documentChecksum,
        blockId: anchor.blockId,
        page: anchor.page,
        rects,
        charStart,
        charEnd,
        originalText,
        mappingMethod: seg.method,
      })
    }
  }

  return { documentChecksum, canonicalText, sentences }
}

export function segmentTextToStrings(text: string): string[] {
  const segments = splitBlockIntoSegments(text)
  const out: string[] = []
  for (const seg of segments) {
    const cleaned = text.slice(seg.start, seg.end).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '').trim()
    if (cleaned.length >= 2 && /[\p{L}\p{N}]/u.test(cleaned)) {
      out.push(cleaned)
    }
  }
  return out
}

function inferSectionAndIntent(
  sentence: PaperSentenceAnchor,
  idxRatio: number,
): { readonly sectionTag: TextSectionTag; readonly intentTag: TextIntentTag } {
  const s = sentence.originalText.toLowerCase()
  if (/\b(limitation|drawback|future work|fail to|struggle|bottleneck|caveat|trade-?off)\b/.test(s)) {
    return { sectionTag: 'Limitation', intentTag: '局限与折中' }
  }
  if (/\b(however|in contrast|unlike prior|existing methods|previous works?|suffer from|fail to|remain challenging)\b/.test(s)) {
    return {
      sectionTag: idxRatio < 0.3 ? 'Introduction' : 'Related Work',
      intentTag: '痛点批判',
    }
  }
  if (/\b(we propose|we introduce|we present|in this paper|our method|novel|to address this)\b/.test(s)) {
    return {
      sectionTag: idxRatio < 0.25 ? 'Introduction' : 'Method',
      intentTag: '方法引出',
    }
  }
  if (/\b(because|due to|attributed to|mechanism|formulate|theoretically|enables|alleviates|preserves)\b/.test(s)) {
    return {
      sectionTag: /\d/.test(s) ? 'Results' : 'Method',
      intentTag: /\d/.test(s) ? '实验涨点归因' : '机理解释',
    }
  }
  if (/\b(outperform|achieve|improve|gain|psnr|ssim|lpips|rmse|fps|accuracy|f1|benchmark|ablation)\b/.test(s) || /\d+(?:\.\d+)?%/.test(s)) {
    return {
      sectionTag: /\b(dataset|hyperparameter|gpu|epoch|learning rate|implemented)\b/.test(s) ? 'Experiment Setup' : 'Results',
      intentTag: '实验涨点归因',
    }
  }
  if (/\b(dataset|protocol|baseline|hyperparameter|training|evaluation)\b/.test(s)) {
    return { sectionTag: 'Experiment Setup', intentTag: '机理解释' }
  }
  if (idxRatio < 0.22) {
    return { sectionTag: 'Introduction', intentTag: '背景立意' }
  }
  if (idxRatio < 0.4) {
    return { sectionTag: 'Related Work', intentTag: '痛点批判' }
  }
  if (idxRatio < 0.72) {
    return { sectionTag: 'Method', intentTag: '机理解释' }
  }
  return { sectionTag: 'Results', intentTag: '实验涨点归因' }
}

const STOP_WORDS = new Set([
  'in', 'on', 'at', 'to', 'of', 'by', 'as', 'is', 'be', 'it', 'we', 'an', 'or', 'if', 'so', 'no',
  'can', 'may', 'are', 'was', 'were', 'has', 'have', 'had', 'not', 'but', 'all', 'one', 'two', 'new',
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'our', 'their', 'these', 'those',
  'which', 'while', 'where', 'when', 'such', 'than', 'also', 'more', 'most', 'very', 'only', 'both',
  'however', 'unlike', 'although', 'despite', 'recent', 'advances', 'survey', 'review',
  'method', 'methods', 'paper', 'approach', 'proposed', 'results', 'show', 'using', 'based',
  'figure', 'fig', 'table', 'tab', 'section', 'sec',
])

function isLikelyTechnicalTermOrAcronym(token: string): boolean {
  if (token.length <= 3) {
    // Short 2–3 char tokens must contain >=2 uppercase/digit chars (e.g. 3D, FPS, GPU, RGB, IoU), never "In"/"On"/"We".
    const upperOrDigits = (token.match(/[A-Z0-9]/g) ?? []).length
    return upperOrDigits >= 2
  }
  return true
}

function extractSemanticTopicTags(
  sentence: string,
  paperTitle: string,
  sectionTag: TextSectionTag,
  intentTag: TextIntentTag,
): readonly string[] {
  const candidates: string[] = []
  const acronyms = `${sentence} ${paperTitle}`.match(/\b[A-Z0-9][A-Za-z0-9-]{1,14}\b/g) ?? []
  for (const tok of acronyms) {
    const clean = tok.trim()
    if (
      clean.length >= 2 &&
      isLikelyTechnicalTermOrAcronym(clean) &&
      !isPlaceholderTopicTag(clean) &&
      !STOP_WORDS.has(clean.toLowerCase())
    ) {
      candidates.push(clean)
    }
  }
  const techWords = sentence.toLowerCase().match(/\b[a-z][a-z0-9-]{4,18}\b/g) ?? []
  for (const w of techWords) {
    if (!STOP_WORDS.has(w) && !isPlaceholderTopicTag(w)) {
      candidates.push(w)
    }
  }
  const fallbackDomainTags = [
    sectionTag === 'Experiment Setup' ? '实验设置' : `${sectionTag}表达`,
    intentTag,
    '学术写作句式',
    '实证分析',
  ]
  for (const fb of fallbackDomainTags) {
    candidates.push(fb)
  }
  const unique = [...new Set(candidates.map(c => c.trim()).filter(c => c.length >= 2 && !isPlaceholderTopicTag(c)))]
  const selected = unique.slice(0, 3)
  const check = validateTextTopicTags(selected)
  if (check.ok) return check.tags
  return ['学术写作表达', intentTag, '论文精读']
}

function scoreAcademicSentence(sentence: PaperSentenceAnchor): number {
  const txt = sentence.originalText
  const len = txt.length
  if (len < 24 || len > 480) return -5
  let score = 1
  if (len >= 45 && len <= 260) score += 2
  if (/\b(propose|introduce|present|demonstrate|outperform|achieve|however|unlike|moreover|therefore|specifically|attributed|limitation|trade-off|ablation|significant|substantially|real-time)\b/i.test(txt)) {
    score += 4
  }
  if (/\d+(?:\.\d+)?\s*(?:%|dB|fps|ms|GB|MB)/i.test(txt)) score += 3
  if (/\b(?:we|our)\b/i.test(txt)) score += 2
  if (/^(?:Fig\.?|Table|Eq\.?|Section|References?|Acknowledgements?)\b/i.test(txt) && len < 60) score -= 2
  return score
}

function buildOfflineZhAnnotation(
  sectionTag: TextSectionTag,
  intentTag: TextIntentTag,
): string {
  return `（未配置翻译模型密钥，暂未生成中文译文 · ${sectionTag} / ${intentTag}）`
}

async function curateWithLlm(params: {
  readonly sentences: readonly PaperSentenceAnchor[]
  readonly paperTitle: string
  readonly targetCount: number
  readonly endpoint: string
  readonly model: string
  readonly apiKey: string
  readonly fetchImpl: typeof fetch
  readonly signal?: AbortSignal | undefined
  readonly llmTimeoutMs?: number | undefined
}): Promise<UpsertTextMaterialInput[]> {
  const { sentences, paperTitle, targetCount, endpoint, model, apiKey, fetchImpl, signal, llmTimeoutMs } = params
  const byId = new Map(sentences.map(s => [s.sentenceId, s]))
  const pool = sentences.slice(0, 80).map(s => ({
    sentenceId: s.sentenceId,
    page: s.page,
    text: s.originalText,
  }))
  const url = endpoint.replace(/\/+$/, '').endsWith('/chat/completions')
    ? endpoint.replace(/\/+$/, '')
    : `${endpoint.replace(/\/+$/, '')}/chat/completions`

  const prompt = [
    `请从论文《${paperTitle}》的已切分原句中精选 ${targetCount} 条高价值学术表达/核心论断，输出 JSON：`,
    `{"entries":[{"sentenceId":"原文ID","zhTranslation":"准确流畅中文翻译","sectionTag":"Introduction|Related Work|Method|Experiment Setup|Results|Limitation","intentTag":"背景立意|痛点批判|方法引出|机理解释|实验涨点归因|局限与折中","topicTags":["语义标签1","语义标签2"]}]}`,
    '严格要求：不得改动 sentenceId；每条 topicTags 为 2–4 个具体学术语义标签，禁止占位符标签。',
    JSON.stringify(pool),
  ].join('\n')

  const timeoutMs =
    typeof llmTimeoutMs === 'number' && Number.isFinite(llmTimeoutMs) && llmTimeoutMs > 0
      ? llmTimeoutMs
      : DEFAULT_TEXT_LLM_TIMEOUT_MS
  const deadline = AbortSignal.timeout(timeoutMs)
  const requestSignal = signal ? AbortSignal.any([signal, deadline]) : deadline

  let res: Response
  try {
    res = await fetchWithTransientRetry(
      fetchImpl,
      url,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: '你是严谨的科研论文写作语料精炼专家，只输出单个合法 JSON 对象。' },
            { role: 'user', content: prompt },
          ],
          stream: false,
        }),
      },
      requestSignal,
    )
  } catch (err) {
    signal?.throwIfAborted()
    if (deadline.aborted) throw new Error('LLM_REQUEST_TIMEOUT', { cause: err })
    throw err
  }
  if (res.status === 401) throw new TextTranslationUnauthorized()
  if (!res.ok) throw new Error(`HTTP_${res.status}`)
  const body = (await res.json()) as { choices?: { message?: { content?: string } }[] }
  const rawContent = body.choices?.[0]?.message?.content ?? ''
  const fenced = /```(?:json)?\s*([\s\S]*?)```/iu.exec(rawContent.trim())
  const jsonText = fenced ? fenced[1]!.trim() : rawContent.trim()
  const start = jsonText.indexOf('{')
  const end = jsonText.lastIndexOf('}')
  if (start < 0 || end <= start) return []
  const parsed = JSON.parse(jsonText.slice(start, end + 1)) as { entries?: unknown[] }
  if (!Array.isArray(parsed.entries)) return []

  const accepted: UpsertTextMaterialInput[] = []
  const seen = new Set<string>()
  for (const item of parsed.entries) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    const sid = typeof rec.sentenceId === 'string' ? rec.sentenceId.trim() : ''
    const anchor = byId.get(sid)
    if (!anchor || seen.has(sid)) continue
    if (!isTextSectionTag(rec.sectionTag) || !isTextIntentTag(rec.intentTag)) continue
    const zh = typeof rec.zhTranslation === 'string' ? rec.zhTranslation.trim() : ''
    if (!zh) continue
    const rawTags = Array.isArray(rec.topicTags) ? rec.topicTags.filter((t): t is string => typeof t === 'string') : []
    const tagCheck = validateTextTopicTags(rawTags)
    if (!tagCheck.ok) continue
    seen.add(sid)
    accepted.push({
      sentenceId: anchor.sentenceId,
      originalText: anchor.originalText,
      zhTranslation: zh,
      sectionTag: rec.sectionTag,
      intentTag: rec.intentTag,
      topicTags: tagCheck.tags,
    })
  }
  return accepted
}

class TextTranslationUnauthorized extends Error {}

/** Generate replacement translations for exact known fallback anchors, without touching storage. */
export async function translateFallbackText(
  sentences: readonly PaperSentenceAnchor[],
  paperTitle: string,
  options: TextCurationOptions,
  signal: AbortSignal,
): Promise<ReadonlyMap<string, string>> {
  const llm = await resolveLiteratureLlmConfig(undefined, options)
  if (!sentences.length || !llm.apiKey || !llm.endpoint) return new Map()
  try {
    const entries = await curateWithLlm({
      sentences, paperTitle, targetCount: sentences.length,
      endpoint: llm.endpoint, model: llm.model, apiKey: llm.apiKey,
      fetchImpl: options.fetchImpl ?? options.fetch ?? fetch,
      llmTimeoutMs: options.llmTimeoutMs,
      signal,
    })
    return new Map(entries.map(entry => [entry.sentenceId, entry.zhTranslation]))
  } catch (error) {
    signal.throwIfAborted()
    if (error instanceof TextTranslationUnauthorized) return new Map()
    throw error
  }
}

export async function curatePaperTextMaterials(
  ws: WerdenWorkspaceService,
  paperId: string,
  options: TextCurationOptions = {},
): Promise<TextCurationResult> {
  options.signal?.throwIfAborted()
  const paper = ws.paperCatalog.get(paperId)
  if (!paper) {
    throw new Error(`未找到题录：${paperId}`)
  }

  let sentences = options.parseId
    ? ws.textLibrary.listSentences(options.parseId)
    : ws.textLibrary.listSentencesForPaper(paperId)

  if (sentences.length === 0 && options.parseId) {
    const anchors = ws.evidence.anchors(options.parseId)
    if (anchors.length > 0) {
      const seg = segmentParseSentences(paperId, options.parseId, anchors)
      sentences = ws.textLibrary.saveSentences(options.parseId, seg.documentChecksum, seg.sentences)
    }
  }
  if (sentences.length === 0) {
    const parseIdFallback = ws.materialGallery.list({ limit: 200 }).find(m => m.paperId === paperId)?.parseId
    if (parseIdFallback) {
      const anchors = ws.evidence.anchors(parseIdFallback)
      if (anchors.length > 0) {
        const seg = segmentParseSentences(paperId, parseIdFallback, anchors)
        sentences = ws.textLibrary.saveSentences(parseIdFallback, seg.documentChecksum, seg.sentences)
      }
    }
  }
  if (sentences.length === 0) {
    throw new Error(`论文 ${paperId} 尚无句级解析索引，请先执行 werden_paper_parse`)
  }

  const parseId = sentences[0]!.parseId
  const desiredCount =
    sentences.length < 15
      ? sentences.length
      : Math.min(35, Math.max(15, options.targetCount ?? Math.min(25, sentences.length)))

  let picked: UpsertTextMaterialInput[] = []
  const preserved = () => options.preserveExisting ? ws.textLibrary.listForPaper(paperId, parseId) : []
  const existing = preserved()
  if (existing.length) return { paperId, parseId, entries: existing, degraded: false, reason: 'PRESERVED_CURATED_ENTRIES' }
  let degraded = true
  let reason = 'HEURISTIC_OFFLINE_CURATION'
  let unauthorized = false
  const offlineSentenceIds = new Set<string>()

  const resolvedLlm = await resolveLiteratureLlmConfig(options.ctx, {
    apiKey: options.apiKey,
    visionEndpoint: options.visionEndpoint,
    visionModel: options.visionModel,
  })
  const apiKey = resolvedLlm.apiKey ?? ''
  const endpoint = resolvedLlm.endpoint
  if (endpoint && apiKey) {
    try {
      const llmPicked = await curateWithLlm({
        sentences,
        paperTitle: paper.title,
        targetCount: desiredCount,
        endpoint,
        model: resolvedLlm.model,
        apiKey,
        fetchImpl: options.fetchImpl ?? options.fetch ?? fetch,
        llmTimeoutMs: options.llmTimeoutMs,
        signal: options.signal,
      })
      picked = llmPicked
      if (llmPicked.length >= Math.min(desiredCount, sentences.length)) {
        degraded = false
        reason = ''
      } else if (llmPicked.length > 0) {
        reason = 'LLM_PARTIAL_HEURISTIC_BACKFILL'
      }
    } catch (llmFailed) {
      options.signal?.throwIfAborted()
      unauthorized = llmFailed instanceof TextTranslationUnauthorized
      reason = 'LLM_FALLBACK_HEURISTIC_CURATION'
    }
  }

  const pickedIds = new Set(picked.map(p => p.sentenceId))
  if (picked.length < desiredCount) {
    const total = Math.max(1, sentences.length)
    const ranked = sentences
      .map((s, idx) => ({ s, idx, score: scoreAcademicSentence(s) }))
      .filter(item => !pickedIds.has(item.s.sentenceId))
      .sort((a, b) => b.score - a.score || a.idx - b.idx)

    for (const item of ranked) {
      if (picked.length >= desiredCount) break
      const { sectionTag, intentTag } = inferSectionAndIntent(item.s, item.idx / total)
      const topicTags = extractSemanticTopicTags(item.s.originalText, paper.title, sectionTag, intentTag)
      const lookedUpZh = options.translationLookup?.(item.s.originalText)?.trim()
      if (lookedUpZh) degraded = false
      else if (unauthorized && options.onUnauthorizedFallback) offlineSentenceIds.add(item.s.sentenceId)
      picked.push({
        sentenceId: item.s.sentenceId,
        originalText: item.s.originalText,
        zhTranslation: lookedUpZh || buildOfflineZhAnnotation(sectionTag, intentTag),
        sectionTag,
        intentTag,
        topicTags,
      })
      pickedIds.add(item.s.sentenceId)
    }
  }

  options.signal?.throwIfAborted()
  const curatedWhileWaiting = preserved()
  if (curatedWhileWaiting.length) return { paperId, parseId, entries: curatedWhileWaiting, degraded: false, reason: 'PRESERVED_CURATED_ENTRIES' }
  const saved = ws.transaction(() => {
    const entries = ws.textLibrary.upsertCuratedEntries(paperId, parseId, picked)
    if (offlineSentenceIds.size) {
      const eventSeq = ws.latestEventSeq()
      const fallback = entries.filter(entry => offlineSentenceIds.has(entry.sentenceId))
      ws.afterCommit(() => options.onUnauthorizedFallback?.(fallback, eventSeq))
    }
    return entries
  })
  return { paperId, parseId, entries: saved, degraded, reason }
}

export async function resolveTextApiKey(ctx: Context): Promise<string | undefined> {
  return (await resolveLiteratureLlmConfig(ctx)).apiKey
}

export function analyzeDraftProvenance(
  ws: WerdenWorkspaceService,
  draftText: string,
  options: {
    readonly sectionTag?: TextSectionTag | 'all' | undefined
    readonly intentTag?: TextIntentTag | 'all' | undefined
    readonly topicTags?: readonly string[] | undefined
    readonly topicId?: string | undefined
    readonly limit?: number | undefined
  } = {},
): DraftSentenceProvenance[] {
  const sentences = segmentTextToStrings(draftText)
  const limit = Math.max(1, Math.min(20, options.limit ?? 5))
  return sentences.map((draftSentence, index) => {
    const tokens = draftSentence
      .toLowerCase()
      .match(/[a-z0-9-]{3,}|[\u4e00-\u9fa5]{2,}/g)
      ?.filter(t => !STOP_WORDS.has(t))
      .slice(0, 6) ?? []

    let matched: TextMaterialEntry[] = []
    for (const tok of tokens) {
      const hits = ws.textLibrary.recall({
        query: tok,
        ...(options.sectionTag && options.sectionTag !== 'all' ? { sectionTag: options.sectionTag } : {}),
        ...(options.intentTag && options.intentTag !== 'all' ? { intentTag: options.intentTag } : {}),
        ...(options.topicTags?.length ? { topicTags: options.topicTags } : {}),
        ...(options.topicId ? { topicId: options.topicId } : {}),
        limit,
      })
      for (const h of hits) {
        if (!matched.some(m => m.entryId === h.entryId)) {
          matched.push(h)
        }
      }
      if (matched.length >= limit) break
    }
    if (matched.length === 0) {
      matched = ws.textLibrary.recall({
        ...(options.sectionTag && options.sectionTag !== 'all' ? { sectionTag: options.sectionTag } : {}),
        ...(options.intentTag && options.intentTag !== 'all' ? { intentTag: options.intentTag } : {}),
        ...(options.topicTags?.length ? { topicTags: options.topicTags } : {}),
        ...(options.topicId ? { topicId: options.topicId } : {}),
        limit,
      })
    }
    return { index, draftSentence, matchedEntries: matched.slice(0, limit) }
  })
}
