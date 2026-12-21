import { basename } from 'node:path'
import type {
  FigurePurposeStatus,
  FigurePurposeTag,
  FigureTaxonomy,
  MaterialRecord,
  MetricDirection,
  OcrBlock,
  PaperCategory,
  PaperSentenceAnchor,
  PublicationKind,
  PublishedPrecision,
  StructuredTranslation,
  TableAbbreviation,
  TableNotes,
  UpsertParsedFigureInput,
} from '@werden-science/dsh-workspace'
import type { Extraction } from './mineru.ts'

interface RawContentItem {
  readonly type?: unknown
  readonly page_idx?: unknown
  readonly bbox?: unknown
  readonly text?: unknown
  readonly list_items?: unknown
  readonly img_path?: unknown
  readonly image_path?: unknown
  readonly image_caption?: unknown
  readonly img_caption?: unknown
  readonly image_footnote?: unknown
  readonly table_caption?: unknown
  readonly table_body?: unknown
  readonly table_footnote?: unknown
}

export interface PageTextSpan {
  readonly text: string
  /** Normalized [x0, y0, x1, y1] in 0..1000 top-left page coordinates. */
  readonly bbox: readonly [number, number, number, number]
}

function asText(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (Array.isArray(value)) {
    return value.filter((x): x is string => typeof x === 'string').map(s => s.trim()).filter(Boolean).join(' ')
  }
  return ''
}

function asBbox(value: unknown): readonly [number, number, number, number] | null {
  if (!Array.isArray(value) || value.length !== 4 || !value.every(n => typeof n === 'number' && Number.isFinite(n))) {
    return null
  }
  const [x0, y0, x1, y1] = value as [number, number, number, number]
  return x1 >= x0 && y1 >= y0 ? [x0, y0, x1, y1] : null
}

export function inferPaperCategory(title: string, markdown = ''): PaperCategory {
  const titleLow = title.trim().toLowerCase()
  const lead = markdown.slice(0, 1200).toLowerCase()
  if (/\b(survey|review|overview|taxonomy|comprehensive study)\b|综述|研究进展/.test(titleLow)) return 'survey'
  if (/(?:this|our|present|provide)\s+(?:a\s+)?(?:comprehensive\s+)?(?:survey|review|taxonomy)\b|本文综述/.test(lead)) {
    return 'survey'
  }
  if (/\b(benchmark|dataset|leaderboard|evaluation suite)\b|基准测试|数据集/.test(titleLow)) return 'benchmark'
  if (/(?:we\s+(?:introduce|propose|present|release|build)\s+(?:a\s+|the\s+)?(?:new\s+|large-scale\s+)?(?:benchmark|dataset|evaluation suite))\b|提出.*?(?:基准|数据集)/.test(lead)) {
    return 'benchmark'
  }
  if (/\b(system|platform|library|toolkit|engine)\b|系统平台|工具库/.test(titleLow) && !/\bnovel\b/.test(titleLow)) {
    return 'system'
  }
  return 'method'
}

const TABLE_METHOD_RE =
  /\b(architecture|hyperparameter|hyper-parameter|setting|notation|symbol|configuration|feature|taxonomy|summary of|protocol|split|statistics|parameter|dataset overview|implementation detail)\b|超参|参数配置|符号|结构|设置|配置|统计|实现细节|实验装置/i

const TABLE_RESULT_RE =
  /\b(quantitative|comparison|result|benchmark|ablation|accuracy|error|psnr|ssim|lpips|rmse|ate|fps|iou|dice|f1|map|score|latency|memory|speed|performance|state-of-the-art|sota)\b|定量|对比|结果|消融|指标|性能|精度|误差|速度|效率|显存|延迟/i

export function inferFigureTaxonomy(kind: 'figure' | 'table', caption: string, paperType: PaperCategory): FigureTaxonomy {
  const c = caption.toLowerCase()
  if (kind === 'table') {
    if (TABLE_METHOD_RE.test(c) && !TABLE_RESULT_RE.test(c)) return 'method_table'
    if (TABLE_RESULT_RE.test(c)) return 'result_table'
    if (TABLE_METHOD_RE.test(c)) return 'method_table'
    return 'other'
  }
  if (/\b(timeline|chronolog|evolution|roadmap|history|milestone)\b|脉络|演进/.test(c)) return 'evolution_timeline'
  if (/\b(taxonomy|categorization|structure of the article|overall structure)\b|分类体系/.test(c)) {
    return paperType === 'survey' ? 'taxonomy_tree' : 'architecture'
  }
  if (/\b(pipeline|architecture|overview|framework|workflow|diagram|schematic)\b|架构|流程/.test(c)) return 'architecture'
  if (/\b(ablation|sensitivity|varying|impact of|effect of)\b|消融/.test(c)) return 'ablation_curve'
  if (/\b(hardware|prototype|sensor|rig|robot|camera setup|testbed)\b|实物|硬件/.test(c)) return 'hardware_setup'
  if (/\b(dataset|sample|scene example)\b|数据集样本/.test(c)) return 'dataset_sample'
  if (/\b(qualitative|visual comparison|rendered|visualization)\b|定性|可视化/.test(c)) return 'qualitative'
  if (/\b(quantitative|comparison|benchmark|psnr|ssim|lpips|rmse|accuracy|fps)\b|定量|对比/.test(c)) return 'benchmark_bar'
  return 'other'
}

export function inferInitialFigurePurpose(
  kind: 'figure' | 'table',
  caption: string,
  extraText = '',
): { readonly purposePrimary?: FigurePurposeTag | undefined; readonly purposeStatus: FigurePurposeStatus } {
  const text = `${caption} ${extraText.slice(0, 400)}`
  if (/\b(failure case|failure mode|error analysis|limitation)\b|失败案例|误差分析/.test(text)) {
    return { purposePrimary: { l1: 'limitations_failure', l2: /error|误差/i.test(text) ? '误差分析' : '失败案例' }, purposeStatus: 'pending' }
  }
  if (/\b(ablation)\b|消融/.test(text)) {
    return { purposePrimary: { l1: 'validation_analysis', l2: '消融实验' }, purposeStatus: 'pending' }
  }
  if (/\b(sensitivity|varying|hyperparameter study)\b|敏感性/.test(text)) {
    return { purposePrimary: { l1: 'validation_analysis', l2: '参数敏感性' }, purposeStatus: 'pending' }
  }
  if (/\b(robustness|generalization|out-of-distribution|cross-dataset)\b|鲁棒性|泛化/.test(text)) {
    return { purposePrimary: { l1: 'validation_analysis', l2: '鲁棒性与泛化' }, purposeStatus: 'pending' }
  }
  if (/\b(efficiency|runtime|latency|fps|memory|speed|flops|cost)\b|效率|耗时|显存/.test(text) && /\b(comparison|benchmark|table)\b|对比|表/.test(text)) {
    return { purposePrimary: { l1: 'results_comparison', l2: '效率与成本' }, purposeStatus: 'pending' }
  }
  if (/\b(qualitative|visual comparison|visual results|rendering results)\b|定性|视觉对比/.test(text)) {
    return { purposePrimary: { l1: 'results_comparison', l2: '定性效果' }, purposeStatus: 'pending' }
  }
  if (TABLE_RESULT_RE.test(caption) && (kind === 'table' || /\b(comparison|benchmark|quantitative)\b|对比|定量/.test(caption))) {
    return { purposePrimary: { l1: 'results_comparison', l2: '主结果对比' }, purposeStatus: 'pending' }
  }
  if (/\b(hyperparameter|configuration|implementation detail|parameter setting)\b|超参|参数配置/.test(caption)) {
    return { purposePrimary: { l1: 'data_setup', l2: '参数配置' }, purposeStatus: 'pending' }
  }
  if (/\b(hardware|setup|testbed|sensor rig|experimental apparatus)\b|实验装置|硬件平台/.test(caption)) {
    return { purposePrimary: { l1: 'data_setup', l2: '实验装置' }, purposeStatus: 'pending' }
  }
  if (/\b(dataset sample|data distribution|dataset statistics)\b|数据样本|数据分布/.test(caption)) {
    return { purposePrimary: { l1: 'data_setup', l2: /distribution|分布/i.test(caption) ? '数据分布' : '数据样本' }, purposeStatus: 'pending' }
  }
  if (/\b(architecture|overview|pipeline|framework)\b|总体架构|整体架构/.test(caption)) {
    return { purposePrimary: { l1: 'method_system', l2: '整体架构' }, purposeStatus: 'pending' }
  }
  if (/\b(algorithm|workflow|procedure|flowchart)\b|算法流程/.test(caption)) {
    return { purposePrimary: { l1: 'method_system', l2: '算法流程' }, purposeStatus: 'pending' }
  }
  if (/\b(motivation|teaser)\b|研究动机/.test(caption)) {
    return { purposePrimary: { l1: 'background_problem', l2: '研究动机' }, purposeStatus: 'pending' }
  }
  return { purposeStatus: 'pending' }
}

export interface ParsedFigureLabel {
  readonly prefix: 'fig' | 'table'
  readonly number: string
  readonly label: string
}

export interface FigureContextSnippet {
  readonly kind: 'sentence' | 'table_body'
  readonly sentenceId?: string | undefined
  readonly page?: number | null | undefined
  readonly label: string
  readonly text: string
}

export function extractFigureLabel(caption: string, kind: 'figure' | 'table' | 'method'): ParsedFigureLabel | null {
  const clean = caption.trim()
  if (!clean) return null
  const enFig = /\b(?:fig(?:ure)?\.?)\s*([A-Z]?\d+|[IVX]+)\b/i.exec(clean)
  const zhFig = /图\s*([A-Z]?\d+|[IVX]+)/u.exec(clean)
  const enTab = /\b(?:tab(?:le)?\.?)\s*([A-Z]?\d+|[IVX]+)\b/i.exec(clean)
  const zhTab = /表\s*([A-Z]?\d+|[IVX]+)/u.exec(clean)
  if (kind === 'table') {
    const num = enTab?.[1] ?? zhTab?.[1]
    return num ? { prefix: 'table', number: num.toUpperCase(), label: `Table ${num}` } : null
  }
  const num = enFig?.[1] ?? zhFig?.[1] ?? enTab?.[1] ?? zhTab?.[1]
  if (!num) return null
  const isTab = !enFig && !zhFig && Boolean(enTab || zhTab)
  return { prefix: isTab ? 'table' : 'fig', number: num.toUpperCase(), label: `${isTab ? 'Table' : 'Fig.'} ${num}` }
}

function escapeRe(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function retrieveFigureContextSnippets(params: {
  readonly caption: string
  readonly kind: 'figure' | 'table' | 'method'
  readonly sentences?: readonly Pick<PaperSentenceAnchor, 'sentenceId' | 'page' | 'originalText'>[] | undefined
  readonly blocks?: readonly { readonly page?: number | null | undefined; readonly kind?: string | undefined; readonly text: string }[] | undefined
  readonly maxSnippets?: number | undefined
}): FigureContextSnippet[] {
  const parsed = extractFigureLabel(params.caption, params.kind)
  if (!parsed) return []
  const capNorm = params.caption.replace(/\s+/g, ' ').trim().toLowerCase()
  const numRe = escapeRe(parsed.number)
  const mentionRe =
    parsed.prefix === 'table'
      ? new RegExp(`(?:\\btab(?:le)?s?\\.?|表)\\s*${numRe}(?![0-9A-Za-z])`, 'i')
      : new RegExp(`(?:\\bfig(?:ure)?s?\\.?|图)\\s*${numRe}(?:\\s*\\(?[a-z](?:[-–][a-z])?\\)?)?(?![0-9])`, 'i')

  const limit = Math.max(1, Math.min(20, params.maxSnippets ?? 8))
  const out: FigureContextSnippet[] = []
  const seen = new Set<string>()
  const isCaptionLike = (text: string) => {
    const norm = text.replace(/\s+/g, ' ').trim().toLowerCase()
    if (!norm || norm.length < 12) return true
    if (capNorm.length >= 16 && (norm === capNorm || norm.startsWith(capNorm.slice(0, 48)) || capNorm.startsWith(norm.slice(0, 48)))) {
      return true
    }
    return false
  }

  for (const s of params.sentences ?? []) {
    if (out.length >= limit) break
    const text = s.originalText.trim()
    if (!mentionRe.test(text) || isCaptionLike(text)) continue
    const key = text.slice(0, 120).toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push({
      kind: 'sentence',
      sentenceId: s.sentenceId,
      page: s.page ?? null,
      label: typeof s.page === 'number' ? `正文 p.${s.page}` : '正文段落',
      text,
    })
  }

  if (out.length < limit) {
    for (const b of params.blocks ?? []) {
      if (out.length >= limit) break
      const text = b.text.trim()
      if (!mentionRe.test(text) || isCaptionLike(text)) continue
      const key = text.slice(0, 120).toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      out.push({
        kind: b.kind === 'table' ? 'table_body' : 'sentence',
        page: b.page ?? null,
        label: typeof b.page === 'number' ? `正文 p.${b.page}` : '正文段落',
        text: text.slice(0, 600),
      })
    }
  }
  return out
}

export interface ExtractedPaperFormalMetadata {
  readonly venueAbbr?: string | undefined
  readonly venueFull?: string | undefined
  readonly publicationKind: PublicationKind
  readonly publishedYm?: string | undefined
  readonly publishedPrecision: PublishedPrecision
  readonly volumeYm?: string | undefined
  readonly preprintYm?: string | undefined
}

const KNOWN_VENUES: readonly {
  readonly re: RegExp
  readonly abbr: string
  readonly full: string
  readonly kind: PublicationKind
  /** Generic English words (Nature / Science) must only match explicit venue metadata, never paper body/affiliations. */
  readonly venueOnly?: boolean | undefined
}[] = [
  { re: /\bcvprw\b|cvpr\s+workshop/i, abbr: 'CVPRW', full: 'IEEE/CVF CVPR Workshops', kind: 'workshop' },
  { re: /\bcvpr\b|computer vision and pattern recognition/i, abbr: 'CVPR', full: 'IEEE/CVF Conference on Computer Vision and Pattern Recognition', kind: 'conference' },
  { re: /\biccvw\b|iccv\s+workshop/i, abbr: 'ICCVW', full: 'IEEE/CVF ICCV Workshops', kind: 'workshop' },
  { re: /\biccv\b|international conference on computer vision/i, abbr: 'ICCV', full: 'IEEE/CVF International Conference on Computer Vision', kind: 'conference' },
  { re: /\beccvw\b|eccv\s+workshop/i, abbr: 'ECCVW', full: 'ECCV Workshops', kind: 'workshop' },
  { re: /\beccv\b|european conference on computer vision/i, abbr: 'ECCV', full: 'European Conference on Computer Vision', kind: 'conference' },
  { re: /\bneurips\b|\bnips\b|neural information processing systems/i, abbr: 'NeurIPS', full: 'Advances in Neural Information Processing Systems', kind: 'conference' },
  { re: /\bicml\b|international conference on machine learning/i, abbr: 'ICML', full: 'International Conference on Machine Learning', kind: 'conference' },
  { re: /\biclr\b|international conference on learning representations/i, abbr: 'ICLR', full: 'International Conference on Learning Representations', kind: 'conference' },
  { re: /\bsiggraph\b/i, abbr: 'SIGGRAPH', full: 'ACM SIGGRAPH', kind: 'conference' },
  { re: /\bicra\b/i, abbr: 'ICRA', full: 'IEEE International Conference on Robotics and Automation', kind: 'conference' },
  { re: /\biros\b/i, abbr: 'IROS', full: 'IEEE/RSJ International Conference on Intelligent Robots and Systems', kind: 'conference' },
  { re: /\baaai\b/i, abbr: 'AAAI', full: 'AAAI Conference on Artificial Intelligence', kind: 'conference' },
  { re: /\bacl\b(?!\s+workshop)/i, abbr: 'ACL', full: 'Association for Computational Linguistics', kind: 'conference' },
  { re: /\bemnlp\b/i, abbr: 'EMNLP', full: 'Empirical Methods in Natural Language Processing', kind: 'conference' },
  { re: /\btpami\b|transactions on pattern analysis and machine intelligence/i, abbr: 'TPAMI', full: 'IEEE Transactions on Pattern Analysis and Machine Intelligence', kind: 'journal' },
  { re: /\btvcg\b|transactions on visualization and computer graphics/i, abbr: 'TVCG', full: 'IEEE Transactions on Visualization and Computer Graphics', kind: 'journal' },
  { re: /\btog\b|acm transactions on graphics/i, abbr: 'TOG', full: 'ACM Transactions on Graphics', kind: 'journal' },
  { re: /\bijcv\b|international journal of computer vision/i, abbr: 'IJCV', full: 'International Journal of Computer Vision', kind: 'journal' },
  { re: /^(?:nature|nature\s+[a-z]+)$/i, abbr: 'Nature', full: 'Nature', kind: 'journal', venueOnly: true },
  { re: /^(?:science|science\s+advances|science\s+robotics)$/i, abbr: 'Science', full: 'Science', kind: 'journal', venueOnly: true },
]

function parseYmOrYear(raw: string | null | undefined): { readonly ym?: string | undefined; readonly precision: PublishedPrecision } {
  const clean = raw?.trim() ?? ''
  if (!clean) return { precision: 'unknown' }
  const ym = /^(\d{4})[-/.](1[0-2]|0?[1-9])(?:[-/.]\d{1,2})?(?:$|[T\s])/.exec(clean)
  if (ym) return { ym: `${ym[1]!}-${ym[2]!.padStart(2, '0')}`, precision: 'month' }
  const yr = /^(\d{4})$/.exec(clean)
  if (yr) return { ym: yr[1]!, precision: 'year' }
  return { precision: 'unknown' }
}

function parseArxivYm(arxiv: string | null | undefined): string | undefined {
  const m = /(\d{2})(0[1-9]|1[0-2])\.\d{4,5}/.exec(arxiv?.trim() ?? '')
  return m ? `20${m[1]!}-${m[2]!}` : undefined
}

export function extractPaperFormalMetadata(input: {
  readonly source?: string | undefined
  readonly venue?: string | undefined
  readonly year?: number | null | undefined
  readonly arxiv?: string | null | undefined
  readonly doi?: string | null | undefined
  readonly publishedDate?: string | null | undefined
  readonly volumeDate?: string | null | undefined
  readonly markdown?: string | undefined
}): ExtractedPaperFormalMetadata {
  const preprintYm = parseArxivYm(input.arxiv)
  const venueRaw = input.venue?.trim() ?? ''
  const headText = (input.markdown ?? '').slice(0, 600)
  const matched =
    (venueRaw ? KNOWN_VENUES.find(v => v.re.test(venueRaw)) : undefined) ??
    KNOWN_VENUES.find(v => !v.venueOnly && v.re.test(headText))
  const isExplicitPreprint =
    !matched &&
    (/^(?:arxiv|biorxiv|medrxiv|preprint)$/i.test(venueRaw) ||
      (!venueRaw && (input.source?.toLowerCase() === 'arxiv' || (Boolean(input.arxiv) && !input.doi))))

  if (isExplicitPreprint) {
    const fallbackPreprint =
      preprintYm ??
      (typeof input.year === 'number' && Number.isInteger(input.year) && input.year >= 1900 && input.year <= 2100
        ? String(input.year)
        : undefined)
    const abbr = /^biorxiv$/i.test(venueRaw) ? 'bioRxiv' : /^medrxiv$/i.test(venueRaw) ? 'medRxiv' : 'arXiv'
    return {
      venueAbbr: abbr,
      venueFull: abbr,
      publicationKind: 'preprint',
      publishedPrecision: 'unknown',
      ...(fallbackPreprint ? { preprintYm: fallbackPreprint } : {}),
    }
  }

  const parsedPub = parseYmOrYear(input.publishedDate)
  const formalYm =
    parsedPub.ym ??
    (typeof input.year === 'number' && Number.isInteger(input.year) && input.year >= 1900 && input.year <= 2100
      ? String(input.year)
      : undefined)
  const publishedPrecision: PublishedPrecision =
    parsedPub.ym ? parsedPub.precision : formalYm ? 'year' : 'unknown'
  const volumeYm = parseYmOrYear(input.volumeDate).ym
  const kind: PublicationKind = matched
    ? matched.kind
    : /\bworkshop\b/i.test(venueRaw)
      ? 'workshop'
      : /\b(journal|transactions|letters|magazine)\b|学报|期刊/i.test(venueRaw)
        ? 'journal'
        : /\b(conference|symposium|proceedings)\b|会议/i.test(venueRaw)
          ? 'conference'
          : 'unknown'
  const venueAbbr = matched?.abbr ?? (venueRaw && !/^(?:crossref|openalex|semantic_scholar|pubmed|local|upload)$/i.test(venueRaw) ? venueRaw : undefined)
  const venueFull = matched?.full ?? venueAbbr
  return {
    ...(venueAbbr ? { venueAbbr } : {}),
    ...(venueFull ? { venueFull } : {}),
    publicationKind: kind,
    ...(formalYm ? { publishedYm: formalYm } : {}),
    publishedPrecision,
    ...(volumeYm ? { volumeYm } : {}),
    ...(preprintYm ? { preprintYm } : {}),
  }
}

const METRIC_RULES: readonly {
  pattern: RegExp
  metric: string
  direction: MetricDirection['direction']
  symbol: MetricDirection['symbol']
  noteZh: string
}[] = [
  { pattern: /\bpsnr\b/i, metric: 'PSNR', direction: 'higher_better', symbol: '↑', noteZh: '峰值信噪比越高代表重建/渲染越清晰' },
  { pattern: /\bssim\b/i, metric: 'SSIM', direction: 'higher_better', symbol: '↑', noteZh: '结构相似度越高越好' },
  { pattern: /\blpips\b/i, metric: 'LPIPS', direction: 'lower_better', symbol: '↓', noteZh: '感知误差越低代表视觉越逼真' },
  { pattern: /\bate(?:\s*rmse)?\b/i, metric: 'ATE RMSE', direction: 'lower_better', symbol: '↓', noteZh: '绝对轨迹误差越低代表定位越准' },
  { pattern: /\brmse\b/i, metric: 'RMSE', direction: 'lower_better', symbol: '↓', noteZh: '均方根误差越低越好' },
  { pattern: /\bfps\b/i, metric: 'FPS', direction: 'higher_better', symbol: '↑', noteZh: '帧率越高代表实时性越强' },
  { pattern: /\bl\/d\b|lift-to-drag/i, metric: 'L/D', direction: 'higher_better', symbol: '↑', noteZh: '升阻比越高代表气动效率越优' },
  { pattern: /\b(?:memory|vram|params)\b/i, metric: 'Memory', direction: 'lower_better', symbol: '↓', noteZh: '显存/参数开销越低越轻量' },
]

export function inferMetricDirections(text: string): MetricDirection[] {
  const found: MetricDirection[] = []
  const seen = new Set<string>()
  for (const rule of METRIC_RULES) {
    if (rule.pattern.test(text) && !seen.has(rule.metric)) {
      seen.add(rule.metric)
      found.push({ metric: rule.metric, direction: rule.direction, symbol: rule.symbol, noteZh: rule.noteZh })
    }
  }
  return found
}

export function parseAbbreviationsFromNotes(notesText: string): TableAbbreviation[] {
  const out: TableAbbreviation[] = []
  const seen = new Set<string>()
  const regex = /\b([A-Z][A-Za-z0-9/-]{0,9})\s*(?:=|:)\s*([A-Za-z0-9][A-Za-z0-9\s().,/-]{1,64}?)(?=[;.]|\s+\b[A-Z][A-Za-z0-9/-]{0,9}\s*(?:=|:)|$)/g
  for (const m of notesText.matchAll(regex)) {
    const abbr = m[1]!.trim()
    const exp = m[2]!.trim().replace(/[;,.]+$/, '').trim()
    if (/^(?:Notes?|Table|Fig|For)$/i.test(abbr) || seen.has(abbr) || !exp) continue
    seen.add(abbr)
    out.push({ abbr, expansionEn: exp })
  }
  return out
}

export function extractTableNotes(
  footnote: string,
  adjacentTexts: readonly string[],
  belowSpans: readonly PageTextSpan[],
): TableNotes | undefined {
  const candidates: string[] = []
  if (footnote.trim()) candidates.push(footnote.trim())
  for (const adj of adjacentTexts) {
    if (/^(?:notes?\b|abbreviations?\b|\*|†)/i.test(adj.trim()) || /\b[A-Z0-9]{1,6}\s*=\s*[A-Za-z]/.test(adj)) {
      candidates.push(adj.trim())
    }
  }
  const spanLine = belowSpans.map(s => s.text).join(' ').trim()
  if (spanLine && (/^(?:notes?\b|\*)/i.test(spanLine) || /\b[A-Z0-9]{1,6}\s*=\s*[A-Za-z]/.test(spanLine))) {
    candidates.push(spanLine)
  }
  const merged = [...new Set(candidates)].sort((a, b) => b.length - a.length)[0]
  if (!merged) return undefined
  const abbreviations = parseAbbreviationsFromNotes(merged)
  return {
    notesOriginal: merged,
    ...(abbreviations.length > 0 ? { abbreviations } : {}),
  }
}

function clampNorm(v: number): number {
  return Math.max(0, Math.min(1000, Math.round(v)))
}

export function cropSpansToOcrBlocks(
  pageSpans: readonly PageTextSpan[],
  cropBbox: readonly [number, number, number, number] | null,
): OcrBlock[] {
  if (!cropBbox || pageSpans.length === 0) return []
  const [cx0, cy0, cx1, cy1] = cropBbox
  const cw = Math.max(1, cx1 - cx0)
  const ch = Math.max(1, cy1 - cy0)
  const raw: { text: string; bbox: [number, number, number, number] }[] = []
  for (const span of pageSpans) {
    const [sx0, sy0, sx1, sy1] = span.bbox
    const mx = (sx0 + sx1) / 2
    const my = (sy0 + sy1) / 2
    if (mx < cx0 || mx > cx1 || my < cy0 || my > cy1 || sx1 <= sx0 || sy1 <= sy0) continue
    raw.push({
      text: span.text,
      bbox: [
        clampNorm(((sx0 - cx0) / cw) * 1000),
        clampNorm(((sy0 - cy0) / ch) * 1000),
        clampNorm(((sx1 - cx0) / cw) * 1000),
        clampNorm(((sy1 - cy0) / ch) * 1000),
      ],
    })
  }
  raw.sort((a, b) => (Math.abs(a.bbox[1] - b.bbox[1]) <= 12 ? a.bbox[0] - b.bbox[0] : a.bbox[1] - b.bbox[1]))
  const merged: OcrBlock[] = []
  for (const item of raw) {
    const prev = merged.at(-1)
    if (
      prev &&
      Math.abs(item.bbox[1] - prev.bbox[1]) <= 12 &&
      item.bbox[0] >= prev.bbox[2] - 6 &&
      item.bbox[0] - prev.bbox[2] <= 18
    ) {
      const needSpace = item.bbox[0] - prev.bbox[2] >= 4 && !prev.text.endsWith('-')
      merged[merged.length - 1] = {
        id: prev.id,
        text: `${prev.text}${needSpace ? ' ' : ''}${item.text}`,
        bbox: [
          Math.min(prev.bbox[0], item.bbox[0]),
          Math.min(prev.bbox[1], item.bbox[1]),
          Math.max(prev.bbox[2], item.bbox[2]),
          Math.max(prev.bbox[3], item.bbox[3]),
        ],
      }
    } else {
      merged.push({ id: `ocr-${merged.length + 1}`, text: item.text, bbox: item.bbox })
    }
  }
  return merged
}

export function buildDenseStructuredTranslation(ocrBlocks: readonly OcrBlock[]): StructuredTranslation | undefined {
  if (ocrBlocks.length < 4) return undefined
  return {
    hasDenseText: true,
    sections: ocrBlocks.slice(0, 8).map((blk, i) => ({
      label: `区域 ${i + 1}`,
      sourceText: blk.text,
      zhText: '',
    })),
  }
}

export interface PrePublishCropInfo {
  readonly imageName?: string | undefined
  readonly tableNotesRaw?: string | undefined
}

export function deriveFiguresFromExtraction(params: {
  readonly paperId: string
  readonly paperTitle: string
  readonly parseId: string
  readonly extraction: Extraction
  readonly materials: readonly MaterialRecord[]
  readonly pageSpansByPage?: ReadonlyMap<number, readonly PageTextSpan[]>
  readonly prePublishCrops?: ReadonlyMap<string, PrePublishCropInfo>
}): UpsertParsedFigureInput[] {
  const { paperId, paperTitle, parseId, extraction, materials, pageSpansByPage, prePublishCrops } = params
  const paperType = inferPaperCategory(paperTitle, extraction.markdown)
  const rawList = Array.isArray(extraction.contentList) ? (extraction.contentList as RawContentItem[]) : []
  const imageNames = [...extraction.images.keys()]

  // Match content_list items that produced blocks in `mineru.ts#layout` (skipping empty-text items)
  const nonEmptyRaw: RawContentItem[] = []
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue
    const txt = [
      item.text, item.image_caption, item.image_footnote,
      item.table_caption, item.table_body, item.table_footnote, item.list_items,
    ].map(asText).filter(Boolean).join('\n').trim()
    if (txt) nonEmptyRaw.push(item)
  }

  const results: UpsertParsedFigureInput[] = []
  for (const [idx, mat] of materials.entries()) {
    const rawKind = mat.kind.toLowerCase()
    if (rawKind !== 'image' && rawKind !== 'table') continue
    const candidate = nonEmptyRaw[idx]
    const block = extraction.blocks[idx]
    const raw = candidate?.type === rawKind && block?.kind === mat.kind &&
      block.text === mat.text && block.page === mat.page ? candidate : undefined
    const kind: 'figure' | 'table' = rawKind === 'table' ? 'table' : 'figure'
    const caption =
      (kind === 'table' ? asText(raw?.table_caption) : asText(raw?.image_caption ?? raw?.img_caption)) ||
      mat.text.split(/\r?\n/)[0]?.trim() ||
      `${paperTitle} ${kind === 'table' ? 'Table' : 'Figure'}`
    const taxonomy = inferFigureTaxonomy(kind, caption, paperType)
    const bbox = asBbox(mat.bbox)
    const pageSpans = (mat.page !== null ? pageSpansByPage?.get(mat.page) : undefined) ?? []
    const belowSpans = bbox
      ? pageSpans.filter(s => s.bbox[1] >= bbox[3] - 10 && s.bbox[1] <= bbox[3] + 120)
      : []
    const adjacentTexts = [nonEmptyRaw[idx + 1], nonEmptyRaw[idx + 2]]
      .filter((x): x is RawContentItem => x !== undefined)
      .map(x => asText(x.text))
      .filter(Boolean)
    const cropKey =
      mat.page !== null && bbox
        ? `${mat.page}:${kind}:${bbox.join(',')}`
        : ''
    const cropInfo = cropKey ? prePublishCrops?.get(cropKey) : undefined
    const tableNotes =
      kind === 'table'
        ? extractTableNotes(
            asText(raw?.table_footnote) || cropInfo?.tableNotesRaw || '',
            adjacentTexts,
            belowSpans,
          )
        : undefined

    const rawImgPath = asText(raw?.img_path ?? raw?.image_path)
    const baseImg = rawImgPath ? basename(rawImgPath) : ''
    const cloudImage = baseImg ? imageNames.find(n => basename(n) === baseImg) : undefined
    const matchedImg = kind === 'table'
      ? cropInfo?.imageName ?? cloudImage
      : cloudImage ?? cropInfo?.imageName ?? (imageNames.length === 1 ? imageNames[0] : undefined)
    // Only the exact PDF crop shares the page-to-image transform. HTML cells
    // have no geometry, and cloud images may have different margins.
    const ocrBlocks = kind === 'table' && !cropInfo?.imageName ? [] : cropSpansToOcrBlocks(pageSpans, bbox)

    const metrics = inferMetricDirections(`${caption} ${mat.text} ${tableNotes?.notesOriginal ?? ''}`)
    const aspect: UpsertParsedFigureInput['aspect'] = bbox
      ? (bbox[2] - bbox[0]) / Math.max(1, bbox[3] - bbox[1]) > 1.55
        ? 'wide'
        : (bbox[3] - bbox[1]) / Math.max(1, bbox[2] - bbox[0]) > 1.25
          ? 'tall'
          : 'medium'
      : 'medium'
    const shortSummary = caption.slice(0, 36)
    const structuredTranslation = kind === 'figure' ? buildDenseStructuredTranslation(ocrBlocks) : undefined
    const initialPurpose = inferInitialFigurePurpose(kind, caption, mat.text)

    results.push({
      materialId: mat.materialId,
      anchorId: mat.anchorId,
      paperId,
      parseId,
      kind,
      title: shortSummary,
      caption,
      summaryTagZh: shortSummary,
      summaryTitleZh: shortSummary,
      paperType,
      figureTaxonomy: taxonomy,
      ...(initialPurpose.purposePrimary ? { purposePrimary: initialPurpose.purposePrimary } : {}),
      purposeStatus: initialPurpose.purposeStatus,
      analysisState: 'queued',
      page: mat.page,
      bbox: mat.bbox,
      ...(matchedImg !== undefined ? { imageName: matchedImg } : {}),
      aspect,
      ...(ocrBlocks.length > 0 ? { ocrBlocks } : {}),
      ...(structuredTranslation !== undefined ? { structuredTranslation } : {}),
      ...(tableNotes !== undefined ? { tableNotes } : {}),
      deepExplanation: {
        summaryZh: '',
        ...(metrics.length > 0 ? { metricDirections: metrics } : {}),
        degraded: true,
        reason: 'VISION_LLM_NOT_CONFIGURED',
      },
    })
  }
  return results
}
