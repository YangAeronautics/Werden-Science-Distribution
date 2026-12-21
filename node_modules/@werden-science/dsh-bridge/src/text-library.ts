import { hasStoredPdf } from './material-paths.ts'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import {
  isPlaceholderTopicTag,
  isTextIntentTag,
  isTextSectionTag,
  type DraftSentenceProvenance,
  type PaperSentenceAnchor,
  type ProvenanceStatus,
  type SentenceMappingMethod,
  type TextIntentTag,
  type TextMaterialEntry,
  type TextSectionTag,
} from '@werden-science/dsh-contracts'
import type { UpsertTextMaterialInput, WerdenWorkspaceService } from '@werden-science/dsh-workspace'

export class TextRouteError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message)
  }
}

export interface TextCuratorProvider {
  curatePaper(paperId: string, parseId: string, signal: AbortSignal): Promise<readonly TextMaterialEntry[]>
}

export interface SegmentedSpan {
  readonly start: number
  readonly end: number
  readonly text: string
  readonly method: SentenceMappingMethod
}

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'are', 'was', 'were',
  'have', 'has', 'had', 'not', 'but', 'can', 'our', 'their', 'which', 'while', 'where',
  'when', 'such', 'than', 'then', 'also', 'more', 'most', 'very', 'using', 'used',
])

export function segmentSentences(text: string): SegmentedSpan[] {
  const spans: SegmentedSpan[] = []
  if (!text.trim()) return spans
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    const segmenter = new Intl.Segmenter('en', { granularity: 'sentence' })
    for (const seg of segmenter.segment(text)) {
      const lead = seg.segment.length - seg.segment.trimStart().length
      const trimmed = seg.segment.trim()
      if (!trimmed) continue
      const start = seg.index + lead
      const end = start + trimmed.length
      spans.push({ start, end, text: text.slice(start, end), method: 'intl-segmenter' })
    }
    return spans
  }
  const re = /[^.!?\n。！？]+(?:[.!?。！？]+|\n+|$)/gu
  for (const match of text.matchAll(re)) {
    const raw = match[0]
    const idx = match.index ?? 0
    const lead = raw.length - raw.trimStart().length
    const trimmed = raw.trim()
    if (!trimmed) continue
    const start = idx + lead
    const end = start + trimmed.length
    spans.push({ start, end, text: text.slice(start, end), method: 'regex-fallback' })
  }
  return spans
}

export function resolveLatestParseForPaper(ws: WerdenWorkspaceService, paperId: string): string | undefined {
  const fromText = ws.textLibrary?.listSentencesForPaper?.(paperId)?.[0]?.parseId
  if (fromText && ws.evidence?.readParse?.(fromText)) return fromText

  const fromGallery = ws.materialGallery?.list?.({ limit: 300 }).find(m => m.paperId === paperId)?.parseId
  if (fromGallery && ws.evidence?.readParse?.(fromGallery)) return fromGallery

  for (const key of ['libraryDerived','libraryPapers'] as const) {
    if (typeof ws.pathFor !== 'function') break
    const parseRoot = join(ws.pathFor(key), paperId, 'parse')
    if (existsSync(parseRoot)) {
      const dirs = readdirSync(parseRoot, { withFileTypes: true })
        .filter(d => d.isDirectory() && !d.name.startsWith('.'))
        .map(d => ({ name: d.name, mtime: statSync(join(parseRoot, d.name)).mtimeMs }))
        .sort((a, b) => b.mtime - a.mtime)
      for (const dir of dirs) {
        if (ws.evidence?.readParse?.(dir.name)) return dir.name
      }
    }
  }

  if (ws.evidence?.hasParseForPaper?.(paperId)) {
    const hits = ws.evidence.searchMaterials('', 100).filter(m => m.paperId === paperId)
    const last = hits.at(-1)?.parseId
    if (last && ws.evidence.readParse(last)) return last
  }
  return undefined
}

export function ensurePaperSentences(ws: WerdenWorkspaceService, paperId: string, parseId: string) {
  const parsed = ws.evidence?.readParse?.(parseId)
  if (!parsed) return undefined
  const existing = ws.textLibrary.listSentences(parseId)
  if (existing.length > 0) {
    return { sentences: existing, documentChecksum: existing[0]!.documentChecksum, blocks: parsed.blocks }
  }
  const candidateBlocks = parsed.blocks.filter(b => b.kind !== 'image' && b.text.trim().length > 0)
  const blocksToIndex = candidateBlocks.length > 0 ? candidateBlocks : parsed.blocks.filter(b => b.text.trim().length > 0)
  const canonical = blocksToIndex.map(b => b.text).join('\n\n')
  const documentChecksum = createHash('sha256').update(canonical).digest('hex')
  const anchors: PaperSentenceAnchor[] = []
  let offset = 0
  for (let i = 0; i < blocksToIndex.length; i++) {
    const block = blocksToIndex[i]!
    for (const seg of segmentSentences(block.text)) {
      const charStart = offset + seg.start
      const charEnd = offset + seg.end
      const sentenceId = createHash('sha256').update(`${parseId}:${charStart}:${charEnd}`).digest('hex').slice(0, 24)
      const rects =
        Array.isArray(block.bbox) && block.bbox.length === 4 && block.bbox.every(Number.isFinite)
          ? ([[block.bbox[0]!, block.bbox[1]!, block.bbox[2]!, block.bbox[3]!]] as const)
          : null
      anchors.push({
        sentenceId,
        paperId,
        parseId,
        documentChecksum,
        blockId: block.blockId,
        page: block.page,
        rects,
        charStart,
        charEnd,
        originalText: seg.text,
        mappingMethod: seg.method,
      })
    }
    offset += block.text.length + 2
  }
  const saved = anchors.length > 0 ? ws.textLibrary.saveSentences(parseId, documentChecksum, anchors) : []
  return { sentences: saved, documentChecksum, blocks: parsed.blocks }
}

function inferTagsForSentence(text: string, ratio: number, paperTitle: string): {
  sectionTag: TextSectionTag
  intentTag: TextIntentTag
  topicTags: string[]
} {
  const lower = text.toLowerCase()
  let sectionTag: TextSectionTag =
    ratio < 0.22 ? 'Introduction' : ratio < 0.36 ? 'Related Work' : ratio < 0.62 ? 'Method' : ratio < 0.88 ? 'Results' : 'Limitation'
  if (/\b(dataset|benchmark|hyperparameter|training|implementation|setup)\b/.test(lower)) sectionTag = 'Experiment Setup'
  else if (/\b(limitation|future work|drawback|fail|bottleneck)\b/.test(lower)) sectionTag = 'Limitation'
  else if (/\b(previous|prior work|existing methods|unlike|in contrast)\b/.test(lower)) sectionTag = 'Related Work'
  else if (/\b(achieve|outperform|psnr|ssim|accuracy|table|ablation|result)\b/.test(lower)) sectionTag = 'Results'
  else if (/\b(we propose|we introduce|formulate|module|architecture|objective)\b/.test(lower)) sectionTag = 'Method'

  let intentTag: TextIntentTag = '背景立意'
  if (/\b(limitation|trade-?off|fail|overhead|cost)\b/.test(lower)) intentTag = '局限与折中'
  else if (/\b(achieve|outperform|improve|gain|ablation|psnr|accuracy|margin)\b/.test(lower)) intentTag = '实验涨点归因'
  else if (/\b(suffer|degrade|challenge|bottleneck|limited|however|struggle)\b/.test(lower)) intentTag = '痛点批判'
  else if (/\b(we propose|we introduce|we design|we present|to address)\b/.test(lower)) intentTag = '方法引出'
  else if (/\b(because|thus|enable|preserve|regularize|optimize|gradient)\b/.test(lower)) intentTag = '机理解释'

  const keywords = `${paperTitle} ${text}`
    .match(/[A-Za-z][A-Za-z0-9-]{3,}/g)
    ?.filter(w => !STOPWORDS.has(w.toLowerCase()) && !isPlaceholderTopicTag(w)) ?? []
  const uniqueKw = [...new Set(keywords)].slice(0, 2)
  const fallbackZh = [sectionTag === 'Method' ? '方法机制' : '实验分析', intentTag]
  const topicTags = [...new Set([...uniqueKw, ...fallbackZh])].slice(0, 4)
  if (topicTags.length < 2) topicTags.push('论文精读')
  return { sectionTag, intentTag, topicTags: topicTags.slice(0, 4) }
}

export function curateSentencesHeuristically(
  paperTitle: string,
  sentences: readonly PaperSentenceAnchor[],
): UpsertTextMaterialInput[] {
  if (sentences.length === 0) return []
  const pool = sentences.filter(s => s.originalText.length >= 20)
  const target = pool.length >= 15 ? Math.min(35, pool.length) : Math.min(35, sentences.length)
  const scorePool = (items: readonly PaperSentenceAnchor[]) =>
    items
      .map((s, idx) => {
        const l = s.originalText.toLowerCase()
        let score = Math.min(3, s.originalText.length / 60)
        if (/\b(we propose|we introduce|achieve|outperform|however|limitation|because|demonstrate|ablation)\b/.test(l)) score += 3
        if (/\d+(?:\.\d+)?\s*(?:%|db|cm|ms|fps)/i.test(l)) score += 2
        return { s, idx, score }
      })
      .sort((a, b) => b.score - a.score || a.idx - b.idx)

  const prioritized = scorePool(pool)
  const remaining = pool.length < 15 ? scorePool(sentences.filter(s => s.originalText.length < 20)) : []
  const chosen = [...prioritized, ...remaining].slice(0, target).sort((a, b) => a.s.charStart - b.s.charStart)
  const indexById = new Map(sentences.map((s, idx) => [s.sentenceId, idx]))
  const total = Math.max(1, sentences.length - 1)
  return chosen.map(({ s }) => {
    const idx = indexById.get(s.sentenceId) ?? 0
    const { sectionTag, intentTag, topicTags } = inferTagsForSentence(s.originalText, idx / total, paperTitle)
    return {
      sentenceId: s.sentenceId,
      originalText: s.originalText,
      zhTranslation: `[${sectionTag} · ${intentTag}] ${s.originalText.slice(0, 72)}`,
      sectionTag,
      intentTag,
      topicTags,
    }
  })
}

function tokenize(text: string): Set<string> {
  const norm = text.normalize('NFKC').toLowerCase()
  const tokens = new Set<string>()
  for (const m of norm.matchAll(/[a-z0-9][a-z0-9_-]{1,}/g)) {
    if (!STOPWORDS.has(m[0])) tokens.add(m[0])
  }
  const cjk = norm.match(/[\u4e00-\u9fff]+/g) ?? []
  for (const seg of cjk) {
    if (seg.length <= 2) tokens.add(seg)
    for (let i = 0; i <= seg.length - 2; i++) tokens.add(seg.slice(i, i + 2))
  }
  return tokens
}

export function recallForDraft(
  ws: WerdenWorkspaceService,
  draftText: string,
  opts: { sectionTag?: TextSectionTag | 'all'; intentTag?: TextIntentTag | 'all'; topicTags?: readonly string[]; limit?: number },
): DraftSentenceProvenance[] {
  const cap = Math.max(1, Math.min(20, Math.trunc(opts.limit ?? 5)))
  const wantedTags = (opts.topicTags ?? []).map(t => t.normalize('NFKC').trim().toLowerCase()).filter(Boolean)
  const pool = ws.textLibrary.recall({
    ...(opts.sectionTag && isTextSectionTag(opts.sectionTag) ? { sectionTag: opts.sectionTag } : {}),
    ...(opts.intentTag && isTextIntentTag(opts.intentTag) ? { intentTag: opts.intentTag } : {}),
    limit: 200,
  })
  const spans = segmentSentences(draftText)
  return spans.map((span, index) => {
    const qTokens = tokenize(span.text)
    const ranked = pool
      .map(entry => {
        const entryTokens = tokenize(`${entry.originalText} ${entry.zhTranslation} ${entry.topicTags.join(' ')}`)
        let overlap = 0
        for (const t of qTokens) if (entryTokens.has(t)) overlap++
        const tagHits = wantedTags.filter(wt => entry.topicTags.some(et => et.normalize('NFKC').toLowerCase() === wt)).length
        const score = tagHits * 3 + (qTokens.size > 0 ? (overlap / qTokens.size) * 5 : 0) + overlap * 0.25
        return { entry, score, overlap, tagHits }
      })
      .filter(r => r.overlap > 0 || r.tagHits > 0)
      .sort((a, b) => b.score - a.score || b.entry.updatedAt - a.entry.updatedAt)
      .slice(0, cap)
      .map(r => r.entry)
    return { index, draftSentence: span.text, matchedEntries: ranked }
  })
}

export async function handleTextLibrary(
  ws: WerdenWorkspaceService,
  route: string,
  method: string,
  q: URLSearchParams,
  readBody: () => Promise<Record<string, unknown>>,
  readOptionalBody: () => Promise<Record<string, unknown>>,
  signal: AbortSignal,
  curatorProvider?: TextCuratorProvider,
  retriever?: import('@werden-science/dsh-contracts').MaterialRetriever,
): Promise<unknown> {
  if (!ws.textLibrary || !ws.paperCatalog || !ws.evidence) {
    throw new TextRouteError(503, 'TEXT_LIBRARY_UNAVAILABLE', '文字库存储未就绪')
  }

  const readerMatch = /^papers\/([^/]+)\/reader$/.exec(route)
  if (readerMatch) {
    if (method !== 'GET') throw new TextRouteError(405, 'METHOD_NOT_ALLOWED', '不支持此操作')
    const paperId = decodeURIComponent(readerMatch[1]!)
    const paper = ws.paperCatalog.get(paperId)
    if (!paper) throw new TextRouteError(404, 'PAPER_NOT_FOUND', `未找到论文：${paperId}`)

    const requestedParseId = q.get('parseId')?.trim()
    const parseId = requestedParseId || resolveLatestParseForPaper(ws, paperId) || null
    const parsed = parseId ? ws.evidence.readParse(parseId) : undefined
    const hasPdf = Boolean(parsed) || hasStoredPdf(ws, paperId)
    const stage: 'ready' | 'needs-parse' | 'needs-fulltext' = parsed ? 'ready' : hasPdf ? 'needs-parse' : 'needs-fulltext'

    if (stage !== 'ready' || !parseId) {
      return {
        paper,
        stage,
        parseId: null,
        documentChecksum: null,
        blocks: [],
        sentences: [],
        textMaterials: ws.textLibrary.listForPaper(paperId),
        experimentEntries: ws.experimentLibrary?.list?.({ paperId, limit: 100 }) ?? [],
      }
    }

    const ensured = ensurePaperSentences(ws, paperId, parseId)!
    return {
      paper,
      stage: 'ready',
      parseId,
      documentChecksum: ensured.documentChecksum,
      blocks: ensured.blocks,
      sentences: ensured.sentences,
      textMaterials: ws.textLibrary.listForPaper(paperId),
      experimentEntries: ws.experimentLibrary?.list?.({ paperId, limit: 100 }) ?? [],
    }
  }

  const curateMatch = /^papers\/([^/]+)\/text-materials\/curate$/.exec(route)
  if (curateMatch) {
    if (method !== 'POST') throw new TextRouteError(405, 'METHOD_NOT_ALLOWED', '不支持此操作')
    const paperId = decodeURIComponent(curateMatch[1]!)
    const paper = ws.paperCatalog.get(paperId)
    if (!paper) throw new TextRouteError(404, 'PAPER_NOT_FOUND', `未找到论文：${paperId}`)

    const data = await readOptionalBody()
    const requestedParseId = typeof data.parseId === 'string' && data.parseId.trim() ? data.parseId.trim() : undefined
    const parseId = requestedParseId ?? resolveLatestParseForPaper(ws, paperId)
    if (!parseId) {
      throw new TextRouteError(409, 'PAPER_NEEDS_PARSE', '论文尚未完成解析，无法策展句级素材')
    }
    const ensured = ensurePaperSentences(ws, paperId, parseId)
    if (!ensured) {
      throw new TextRouteError(404, 'TEXT_PARSE_NOT_FOUND', `未找到解析记录：${parseId}`)
    }

    if (Array.isArray(data.entries)) {
      const inputs: UpsertTextMaterialInput[] = data.entries.map(raw => {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
          throw new TextRouteError(400, 'INVALID_ARGS', 'entries 元素必须为对象')
        }
        const item = raw as Record<string, unknown>
        if (
          typeof item.sentenceId !== 'string' ||
          typeof item.originalText !== 'string' ||
          typeof item.zhTranslation !== 'string' ||
          !Array.isArray(item.topicTags)
        ) {
          throw new TextRouteError(400, 'INVALID_ARGS', '策展条目缺少 sentenceId/originalText/zhTranslation/topicTags')
        }
        return {
          ...(typeof item.entryId === 'string' && item.entryId.trim() ? { entryId: item.entryId.trim() } : {}),
          sentenceId: item.sentenceId,
          originalText: item.originalText,
          zhTranslation: item.zhTranslation,
          sectionTag: item.sectionTag as TextSectionTag,
          intentTag: item.intentTag as TextIntentTag,
          topicTags: item.topicTags.filter((t): t is string => typeof t === 'string'),
        }
      })
      const entries = ws.textLibrary.upsertCuratedEntries(paperId, parseId, inputs)
      return { paperId, parseId, entries, degraded: false, reason: '' }
    }

    if (curatorProvider) {
      const entries = await curatorProvider.curatePaper(paperId, parseId, signal)
      return { paperId, parseId, entries, degraded: false, reason: '' }
    }

    const inputs = curateSentencesHeuristically(paper.title, ensured.sentences)
    const entries = inputs.length > 0 ? ws.textLibrary.upsertCuratedEntries(paperId, parseId, inputs) : []
    return {
      paperId,
      parseId,
      entries,
      degraded: true,
      reason: 'HEURISTIC_LOCAL_CURATION',
    }
  }

  if (route === 'text-materials/recall') {
    if (method !== 'GET') throw new TextRouteError(405, 'METHOD_NOT_ALLOWED', '不支持此操作')
    const rawSection = q.get('sectionTag')?.trim()
    if (rawSection && rawSection !== 'all' && !isTextSectionTag(rawSection)) {
      throw new TextRouteError(400, 'TEXT_TAG_INVALID', `无效的章节标签：${rawSection}`)
    }
    const rawIntent = q.get('intentTag')?.trim()
    if (rawIntent && rawIntent !== 'all' && !isTextIntentTag(rawIntent)) {
      throw new TextRouteError(400, 'TEXT_TAG_INVALID', `无效的写作意图标签：${rawIntent}`)
    }
    const rawStatus = q.get('provenanceStatus')?.trim()
    const provenanceStatus: ProvenanceStatus | 'all' | undefined =
      rawStatus === 'all' || rawStatus === 'live' || rawStatus === 'stale' || rawStatus === 'unanchored'
        ? rawStatus
        : undefined
    const topicTags = q.get('topicTags')?.split(',').map(s => s.trim()).filter(Boolean)
    const filters = {
      ...(rawSection ? { sectionTag: rawSection as TextSectionTag | 'all' } : {}),
      ...(rawIntent ? { intentTag: rawIntent as TextIntentTag | 'all' } : {}),
      ...(q.get('topicTag')?.trim() ? { topicTag: q.get('topicTag')!.trim() } : {}),
      ...(topicTags?.length ? { topicTags } : {}),
      ...(q.get('paperId')?.trim() ? { paperId: q.get('paperId')!.trim() } : {}),
      ...(q.get('topicId')?.trim() ? { topicId: q.get('topicId')!.trim() } : {}),
      ...(provenanceStatus ? { provenanceStatus } : {}),
    }
    signal.throwIfAborted()
    const query = q.get('q')?.trim(), limit = q.has('limit') ? Number(q.get('limit')) : 50
    if (!Number.isSafeInteger(limit) || limit < 1 || (query?.length ?? 0) > 2000) throw new TextRouteError(400, 'INVALID_QUERY', '检索词最多 2000 字，limit 必须为正整数')
    if (!query) return { entries: ws.textLibrary.recall({ ...filters, limit }) }
    const cap = Math.min(limit, 200)
    const pool = ws.textLibrary.listForRetrieval(filters)
    const rows = new Map(pool.map(entry => [entry.entryId, entry]))
    const words = [...new Set(query.normalize('NFKC').toLowerCase().trim().split(/\s+/u))]
    const candidates = pool.map(entry => {
      const hay = [entry.originalText, entry.zhTranslation, entry.sectionTag, entry.intentTag, entry.paperTitle, ...entry.topicTags].join(' ').normalize('NFKC').toLowerCase()
      return { id: entry.entryId, coverage: words.filter(word => hay.includes(word)).length / words.length }
    })
    let reason = 'DigUp 未启用，使用本地关键词检索'
    if (retriever) {
      try {
        const result = await retriever.search(query, candidates, signal)
        signal.throwIfAborted()
        const entries = [...new Set(result.hits.map(hit => hit.id))].flatMap(id => rows.get(id) ?? []).slice(0, cap)
        return { entries, tier: result.tier, mode: result.mode, degraded: result.degraded, reason: result.reason }
      } catch (error) {
        signal.throwIfAborted()
        if (error instanceof Error && error.name === 'AbortError') throw error
        reason = 'DigUp 不可用，使用本地关键词检索'
      }
    }
    const entries = candidates.filter(c => c.coverage > 0).sort((a, b) => b.coverage - a.coverage || a.id.localeCompare(b.id)).slice(0, cap).map(c => rows.get(c.id)!)
    return { entries, tier: 'R0', mode: 'keyword', degraded: true, reason }
  }

  const entryMatch = /^text-materials\/([^/]+)$/.exec(route)
  if (entryMatch) {
    if (method !== 'GET') throw new TextRouteError(405, 'METHOD_NOT_ALLOWED', '不支持此操作')
    const id = decodeURIComponent(entryMatch[1]!)
    const entry = ws.textLibrary.getEntry(id)
    if (!entry) throw new TextRouteError(404, 'TEXT_ENTRY_NOT_FOUND', `未找到文字素材：${id}`)
    return entry
  }

  const draftMatch = /^writing\/drafts\/([^/]+)$/.exec(route)
  if (draftMatch) {
    const draftId = decodeURIComponent(draftMatch[1]!)
    if (method === 'GET') {
      const draft = ws.textLibrary.getDraft(draftId)
      if (!draft) throw new TextRouteError(404, 'DRAFT_NOT_FOUND', `未找到写作草稿：${draftId}`)
      return draft
    }
    if (method === 'PUT') {
      const data = await readBody()
      if (typeof data.content !== 'string') {
        throw new TextRouteError(400, 'INVALID_ARGS', 'content 必须为字符串')
      }
      const existing = ws.textLibrary.getDraft(draftId)
      const title = typeof data.title === 'string' && data.title.trim() ? data.title.trim() : existing?.title ?? '未命名文稿'
      return ws.textLibrary.saveDraft({
        draftId,
        ...(typeof data.topicId === 'string' && data.topicId.trim() ? { topicId: data.topicId.trim() } : {}),
        title,
        content: data.content,
        ...(Array.isArray(data.sentenceProvenance)
          ? { sentenceProvenance: data.sentenceProvenance as DraftSentenceProvenance[] }
          : {}),
      })
    }
    throw new TextRouteError(405, 'METHOD_NOT_ALLOWED', '不支持此操作')
  }

  if (route === 'writing/recall') {
    if (method !== 'POST') throw new TextRouteError(405, 'METHOD_NOT_ALLOWED', '不支持此操作')
    const data = await readBody()
    if (typeof data.draftText !== 'string') {
      throw new TextRouteError(400, 'INVALID_ARGS', 'draftText 必须为字符串')
    }
    const sectionTag = data.sectionTag !== undefined ? String(data.sectionTag) : undefined
    if (sectionTag && sectionTag !== 'all' && !isTextSectionTag(sectionTag)) {
      throw new TextRouteError(400, 'TEXT_TAG_INVALID', `无效的章节标签：${sectionTag}`)
    }
    const intentTag = data.intentTag !== undefined ? String(data.intentTag) : undefined
    if (intentTag && intentTag !== 'all' && !isTextIntentTag(intentTag)) {
      throw new TextRouteError(400, 'TEXT_TAG_INVALID', `无效的写作意图标签：${intentTag}`)
    }
    const topicTags = Array.isArray(data.topicTags)
      ? data.topicTags.filter((t): t is string => typeof t === 'string')
      : undefined
    const limit = typeof data.limit === 'number' && Number.isFinite(data.limit) ? data.limit : undefined
    const sentenceProvenance = recallForDraft(ws, data.draftText, {
      ...(sectionTag ? { sectionTag: sectionTag as TextSectionTag | 'all' } : {}),
      ...(intentTag ? { intentTag: intentTag as TextIntentTag | 'all' } : {}),
      ...(topicTags ? { topicTags } : {}),
      ...(limit !== undefined ? { limit } : {}),
    })
    return { sentenceProvenance }
  }

  throw new TextRouteError(404, 'NOT_FOUND', '未找到文字库或写作路由')
}
