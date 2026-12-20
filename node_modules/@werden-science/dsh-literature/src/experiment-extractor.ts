import { createHash } from 'node:crypto'
import type {
  ExperimentEntryRecord,
  ExperimentMetricDirection,
  ExperimentMetricValue,
  PaperSentenceAnchor,
  SourceAnchor,
  WerdenWorkspaceService,
} from '@werden-science/dsh-workspace'
import { segmentParseSentences } from './text-curator.ts'

export interface ExperimentExtractionOptions {
  readonly parseId?: string | undefined
  readonly publishedYm?: string | undefined
  readonly taskDomain?: string | undefined
  readonly defaultDataset?: string | undefined
  readonly signal?: AbortSignal | undefined
}

export interface ExperimentExtractionResult {
  readonly paperId: string
  readonly parseId: string
  readonly entries: readonly ExperimentEntryRecord[]
  readonly skippedCount: number
}

interface MetricSpec {
  readonly name: string
  readonly pattern: RegExp
  readonly direction: ExperimentMetricDirection
  readonly unit?: string | undefined
}

const METRIC_SPECS: readonly MetricSpec[] = [
  { name: 'PSNR', pattern: /\bpsnr\b/i, direction: 'higher_better', unit: 'dB' },
  { name: 'SSIM', pattern: /\bssim\b/i, direction: 'higher_better' },
  { name: 'LPIPS', pattern: /\blpips\b/i, direction: 'lower_better' },
  { name: 'ATE RMSE', pattern: /\bate(?:\s*rmse)?\b/i, direction: 'lower_better', unit: 'cm' },
  { name: 'RMSE', pattern: /\brmse\b/i, direction: 'lower_better' },
  { name: 'FPS', pattern: /\bfps\b/i, direction: 'higher_better', unit: 'Hz' },
  { name: 'Accuracy', pattern: /\b(?:accuracy|acc)\b/i, direction: 'higher_better', unit: '%' },
  { name: 'F1', pattern: /\bf1(?:-?score)?\b/i, direction: 'higher_better', unit: '%' },
  { name: 'mAP', pattern: /\bmAP\b/, direction: 'higher_better', unit: '%' },
  { name: 'IoU', pattern: /\bm?IoU\b/i, direction: 'higher_better', unit: '%' },
  { name: 'BLEU', pattern: /\bbleu(?:-\d+)?\b/i, direction: 'higher_better' },
  { name: 'ROUGE', pattern: /\brouge(?:-[\wl]+)?\b/i, direction: 'higher_better' },
  { name: 'Latency', pattern: /\blatency\b/i, direction: 'lower_better', unit: 'ms' },
  { name: 'Memory', pattern: /\b(?:memory|vram)\b/i, direction: 'lower_better', unit: 'GB' },
  { name: 'L/D', pattern: /\bl\/d\b|lift-to-drag/i, direction: 'higher_better' },
]

const KNOWN_DATASETS: readonly string[] = [
  'Replica',
  'TUM-RGBD',
  'TUM',
  'ScanNet++',
  'ScanNet',
  'Mip-NeRF 360',
  'Tanks and Temples',
  'KITTI',
  'ImageNet',
  'COCO',
  'CIFAR-100',
  'CIFAR-10',
  'MMLU',
  'GSM8K',
  'HumanEval',
  'MATH',
  'nuScenes',
  'Waymo',
  'Blender',
]

export interface ResolvedFormalPublishedInfo {
  readonly publishedYm: string
  readonly publishedPrecision: 'month' | 'year' | 'unknown'
}

/**
 * Resolves formal publication date without fabricating "-01" months, falling back
 * to the current clock, or mixing preprint dates into formal publication dates.
 */
export function resolveFormalPublishedInfo(
  paper: {
    readonly publishedYm?: string | null | undefined
    readonly publishedPrecision?: 'month' | 'year' | 'unknown' | undefined
    readonly year: number | null
  },
  override?: string,
): ResolvedFormalPublishedInfo {
  const cleanOverride = override?.trim() ?? ''
  if (/^\d{4}-(?:0[1-9]|1[0-2])$/.test(cleanOverride)) {
    return { publishedYm: cleanOverride, publishedPrecision: 'month' }
  }
  if (/^\d{4}$/.test(cleanOverride)) {
    return { publishedYm: cleanOverride, publishedPrecision: 'year' }
  }
  const metaYm = paper.publishedYm?.trim() ?? ''
  if (/^\d{4}-(?:0[1-9]|1[0-2])$/.test(metaYm)) {
    return { publishedYm: metaYm, publishedPrecision: paper.publishedPrecision === 'year' ? 'year' : 'month' }
  }
  if (/^\d{4}$/.test(metaYm)) {
    return { publishedYm: metaYm, publishedPrecision: 'year' }
  }
  if (paper.year !== null && Number.isSafeInteger(paper.year) && paper.year >= 1900 && paper.year <= 2100) {
    return { publishedYm: String(paper.year), publishedPrecision: 'year' }
  }
  return { publishedYm: '', publishedPrecision: 'unknown' }
}

export function resolvePublishedYm(
  paper: {
    readonly publishedYm?: string | null | undefined
    readonly publishedPrecision?: 'month' | 'year' | 'unknown' | undefined
    readonly arxiv: string | null
    readonly year: number | null
  },
  override?: string,
): string {
  return resolveFormalPublishedInfo(paper, override).publishedYm
}

function resolveLegacyExperimentYm(
  paper: { readonly publishedYm?: string | null | undefined; readonly arxiv: string | null; readonly year: number | null },
  override?: string,
): string | null {
  const formal = resolveFormalPublishedInfo(paper, override)
  if (/^\d{4}-(?:0[1-9]|1[0-2])$/.test(formal.publishedYm)) return formal.publishedYm
  if (paper.arxiv) {
    const m = /^(\d{2})(0[1-9]|1[0-2])\.\d+/.exec(paper.arxiv.trim())
    if (m) return `20${m[1]}-${m[2]}`
  }
  if (/^\d{4}$/.test(formal.publishedYm)) return `${formal.publishedYm}-01`
  return null
}

export function inferTaskDomain(paperTitle: string, text = ''): string {
  const hay = `${paperTitle} ${text.slice(0, 600)}`.toLowerCase()
  if (/\b(slam|3dgs|gaussian splatting|nerf|reconstruction|pose tracking|rendering)\b/.test(hay)) {
    return '3D Reconstruction / SLAM'
  }
  if (/\b(llm|language model|reasoning|rag|transformer|translation|summarization)\b/.test(hay)) {
    return 'NLP / LLM'
  }
  if (/\b(detection|segmentation|classification|vision|diffusion|image)\b/.test(hay)) {
    return 'Computer Vision'
  }
  if (/\b(aerodynamic|airfoil|reynolds|cfd|lift-to-drag)\b/.test(hay)) {
    return 'Aerodynamics'
  }
  if (/\b(robot|manipulation|navigation|control|policy)\b/.test(hay)) {
    return 'Robotics'
  }
  return 'General'
}

function inferPrimaryMethodName(paperTitle: string): string {
  const colonIdx = paperTitle.indexOf(':')
  if (colonIdx > 1 && colonIdx <= 32) {
    return paperTitle.slice(0, colonIdx).trim()
  }
  return paperTitle.trim() || '未标明方法'
}

function detectDataset(text: string, fallback = 'Benchmark'): string {
  for (const ds of KNOWN_DATASETS) {
    const escaped = ds.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    if (new RegExp(`\\b${escaped}\\b`, 'i').test(text)) return ds
  }
  const onMatch = /\bon\s+(?:the\s+)?([A-Z][A-Za-z0-9-]{2,20})(?:\s+dataset|\s+benchmark)?/.exec(text)
  if (onMatch && !/^(Table|Figure|Fig|Section|Average|Overall)$/i.test(onMatch[1]!)) {
    return onMatch[1]!
  }
  return fallback
}

function detectMetricSpec(headerOrText: string): MetricSpec | undefined {
  for (const spec of METRIC_SPECS) {
    if (spec.pattern.test(headerOrText)) return spec
  }
  return undefined
}

export function extractMetricsFromSentence(text: string): ExperimentMetricValue[] {
  const out: ExperimentMetricValue[] = []
  const seen = new Set<string>()
  for (const spec of METRIC_SPECS) {
    // Treat ATE RMSE as one label; lower-case “map” is not mean average precision.
    const subject = spec.name === 'RMSE' ? text.replace(/\bate\s+rmse\b/gi, ' ') : text
    const flags = spec.pattern.ignoreCase ? 'iu' : 'u'
    const src = spec.pattern.source
    const value = String.raw`(-?\d+(?:\.\d+)?)(?![\d.]\d|[eE][+-]?\d)\s*(dB|%|Hz|FPS|ms|cm|mm|GB|MB|m|s)?(?![\w%])`
    const afterRe = new RegExp(String.raw`(?:${src})\s*(?:=|:|of|is|reaches|achieves|at)?\s*${value}`, flags)
    const beforeRe = new RegExp(String.raw`(?<![\w.\-])${value}\s*(?:in\s+|on\s+)?(?:${src})`, flags)
    const before = beforeRe.exec(subject)
    const m = before?.[2] ? before : afterRe.exec(subject) ?? before
    if (!m) continue
    let val = Number(m[1])
    if (!Number.isFinite(val) || seen.has(spec.name)) continue
    const explicit = m[2]?.toLowerCase()
    if (spec.unit === '%' && (!explicit || val < 0 || val > 100)) continue
    if (spec.name === 'PSNR' && !explicit && val < 1) continue
    if (spec.name === 'SSIM' && Math.abs(val) > 1) continue
    if (spec.name === 'RMSE' && explicit === '%') continue
    if (explicit && spec.unit && explicit !== spec.unit.toLowerCase()) {
      if (spec.unit === 'cm' && explicit === 'm') val *= 100
      else if (spec.unit === 'cm' && explicit === 'mm') val /= 10
      else if (spec.unit === 'GB' && explicit === 'mb') val /= 1000
      else if (spec.unit === 'ms' && explicit === 's') val *= 1000
      else if (!(spec.name === 'FPS' && explicit === 'fps')) continue
    }
    seen.add(spec.name)
    const unit = spec.unit ?? m[2]
    out.push({
      metricName: spec.name,
      value: val,
      ...(unit ? { unit } : {}),
      direction: spec.direction,
    })
  }
  return out
}

function parseTableRows(tableText: string): string[][] {
  if (tableText.includes('<tr')) {
    const rowMatches = [...tableText.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/giu)]
    return rowMatches
      .map(r =>
        [...r[1]!.matchAll(/<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/giu)]
          .map(c => c[1]!.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()),
      )
      .filter(r => r.some(Boolean))
  }
  const mdLines = tableText
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(l => l.startsWith('|') && l.endsWith('|') && !/^\|[\s:-]+\|$/.test(l.replace(/\|/g, '|')))
  if (mdLines.length >= 2) {
    return mdLines
      .filter(l => !/^[\s|:-]+$/.test(l))
      .map(l => l.slice(1, -1).split('|').map(c => c.trim()))
  }
  return []
}

function stableEntryId(paperId: string, methodName: string, dataset: string, setting: string): string {
  return `exp-${createHash('sha256').update(`${paperId}:${methodName}:${dataset}:${setting}`).digest('hex').slice(0, 20)}`
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
}

function sentenceMentionsMethodAndMetric(
  text: string,
  methodName: string,
  metrics: readonly ExperimentMetricValue[],
): boolean {
  const methodTrim = methodName.trim()
  if (!methodTrim) return false
  const methodRe = new RegExp(`(?<![A-Za-z0-9])${escapeRegex(methodTrim)}(?![A-Za-z0-9])`, 'iu')
  if (!methodRe.test(text)) return false
  const nums = [...text.matchAll(/(?<![A-Za-z0-9._-])(-?\d+(?:\.\d+)?)(?![A-Za-z0-9.])/gu)]
    .map(m => Number.parseFloat(m[1]!))
    .filter(Number.isFinite)
  return metrics.some(metric => nums.some(n => Math.abs(n - metric.value) <= 1e-6))
}

/**
 * Only returns a sentence anchor when it strictly mentions BOTH the exact row method
 * and at least one exact extracted metric value. Never fabricates a sentence or falls
 * back to `sentences[0]`.
 */
function findVerifiedTableSentence(
  tableAnchor: SourceAnchor,
  methodName: string,
  metrics: readonly ExperimentMetricValue[],
  sentences: readonly PaperSentenceAnchor[],
): PaperSentenceAnchor | undefined {
  const candidates = sentences.filter(
    s =>
      s.blockId === tableAnchor.blockId ||
      tableAnchor.page === null ||
      s.page === tableAnchor.page,
  )
  return candidates.find(s => sentenceMentionsMethodAndMetric(s.originalText, methodName, metrics))
}

function filterQuantitativeProseSentences(
  sentences: readonly PaperSentenceAnchor[],
): PaperSentenceAnchor[] {
  let inExcluded = false
  const out: PaperSentenceAnchor[] = []
  for (const s of sentences) {
    const trimmed = s.originalText.trim()
    if (
      trimmed.length <= 80 &&
      /^(?:\d+(?:\.\d+)*\.?\s+)?(?:references|bibliography|acknowledg(?:e)?ments?|related\s+work)\b/iu.test(trimmed)
    ) {
      inExcluded = true
      continue
    }
    if (
      trimmed.length <= 80 &&
      /^(?:\d+(?:\.\d+)*\.?\s+)?(?:abstract|method|implementation|experiments?|evaluation|results?|ablation)\b/iu.test(trimmed)
    ) {
      inExcluded = false
    }
    if (!inExcluded) out.push(s)
  }
  return out
}

export function extractExperimentEntries(
  ws: WerdenWorkspaceService,
  paperId: string,
  options: ExperimentExtractionOptions = {},
): ExperimentExtractionResult {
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
    const fallbackParseId = ws.materialGallery.list({ limit: 200 }).find(m => m.paperId === paperId)?.parseId
    if (fallbackParseId) {
      const anchors = ws.evidence.anchors(fallbackParseId)
      if (anchors.length > 0) {
        const seg = segmentParseSentences(paperId, fallbackParseId, anchors)
        sentences = ws.textLibrary.saveSentences(fallbackParseId, seg.documentChecksum, seg.sentences)
      }
    }
  }
  if (sentences.length === 0) {
    return { paperId, parseId: options.parseId ?? '', entries: [], skippedCount: 0 }
  }

  const parseId = sentences[0]!.parseId
  const anchors = ws.evidence.anchors(parseId)
  const publishedYm = resolveLegacyExperimentYm(paper, options.publishedYm)
  if (!publishedYm) {
    return { paperId, parseId, entries: [], skippedCount: 0 }
  }
  const taskDomain = options.taskDomain?.trim() || inferTaskDomain(paper.title, sentences.slice(0, 6).map(s => s.originalText).join(' '))
  const primaryMethod = inferPrimaryMethodName(paper.title)
  const defaultDataset = options.defaultDataset?.trim() || 'Benchmark'

  const saved: ExperimentEntryRecord[] = []
  const seenKeys = new Set<string>()
  let skippedCount = 0

  // 1. Extract structured entries from table blocks (with numeric cells)
  for (const anchor of anchors) {
    if (anchor.kind.toLowerCase() !== 'table') continue
    const rows = parseTableRows(anchor.text)
    if (rows.length < 2) continue
    const headers = rows[0]!
    const metricCols: { readonly colIdx: number; readonly spec: MetricSpec }[] = []
    for (let c = 1; c < headers.length; c++) {
      const spec = detectMetricSpec(headers[c]!)
      if (spec) metricCols.push({ colIdx: c, spec })
    }
    if (metricCols.length === 0) continue

    const tableDataset = detectDataset(anchor.text, defaultDataset)
    const tableSetting = /ablation/i.test(anchor.text) ? 'Ablation' : 'Main Benchmark'
    for (const row of rows.slice(1)) {
      const methodCell = row[0]?.trim()
      if (!methodCell || /^(?:method|model|baseline|metric|dataset)$/i.test(methodCell)) continue
      const metrics: ExperimentMetricValue[] = []
      for (const col of metricCols) {
        const cell = row[col.colIdx] ?? ''
        const numMatch = /-?\d+(?:\.\d+)?/.exec(cell)
        if (!numMatch) continue
        const val = Number.parseFloat(numMatch[0])
        if (!Number.isFinite(val)) continue
        metrics.push({
          metricName: col.spec.name,
          value: val,
          ...(col.spec.unit ? { unit: col.spec.unit } : {}),
          direction: col.spec.direction,
        })
      }
      if (metrics.length === 0) continue
      const quoteAnchor = findVerifiedTableSentence(anchor, methodCell, metrics, sentences)
      const dedupKey = `${methodCell.toLowerCase()}|${tableDataset.toLowerCase()}|${tableSetting.toLowerCase()}`
      if (seenKeys.has(dedupKey)) continue
      seenKeys.add(dedupKey)
      const tags = [...new Set([tableDataset, taskDomain, ...metrics.slice(0, 2).map(m => m.metricName)])]
      const metricText = metrics.map(m => `${m.metricName}=${m.value}${m.unit ?? ''}`).join('，')
      if (quoteAnchor) {
        const record = ws.experimentLibrary.upsert({
          entryId: stableEntryId(paperId, methodCell, tableDataset, tableSetting),
          paperId,
          paperTitle: paper.title,
          parseId,
          sentenceId: quoteAnchor.sentenceId,
          sentenceQuote: quoteAnchor.originalText,
          page: quoteAnchor.page,
          documentChecksum: quoteAnchor.documentChecksum,
          provenanceStatus: 'live',
          publishedYm,
          taskDomain,
          methodName: methodCell,
          dataset: tableDataset,
          setting: tableSetting,
          metrics,
          tags,
          conclusionZh: `${methodCell} 在 ${tableDataset}（${tableSetting}）取得 ${metricText}。`,
        })
        saved.push(record)
      } else if (paper.title.trim() || paper.url.trim()) {
        const tableRowQuote = `Table row (${tableDataset}): ${methodCell} | ${metrics.map(m => `${m.metricName}=${m.value}${m.unit ?? ''}`).join(' | ')}`
        const record = ws.experimentLibrary.upsert({
          entryId: stableEntryId(paperId, methodCell, tableDataset, tableSetting),
          paperId,
          paperTitle: paper.title,
          parseId,
          sentenceId: '',
          sentenceQuote: tableRowQuote,
          page: anchor.page,
          documentChecksum: sentences[0]?.documentChecksum ?? '',
          provenanceStatus: 'unanchored',
          unanchoredReason: '表格单元格未命中逐字句级锚点（请以 V2 table_cell 硬溯源核验）',
          sourceCitation: paper.title.trim() || paper.url.trim(),
          ...(paper.url.trim() ? { sourceUrl: paper.url.trim() } : {}),
          publishedYm,
          taskDomain,
          methodName: methodCell,
          dataset: tableDataset,
          setting: tableSetting,
          metrics,
          tags,
          conclusionZh: `${methodCell} 在 ${tableDataset}（${tableSetting}）取得 ${metricText}。`,
        })
        saved.push(record)
      } else {
        skippedCount += 1
      }
    }
  }

  // 2. Extract quantitative experimental sentences from whitelisted prose sections
  for (const s of filterQuantitativeProseSentences(sentences)) {
    const metrics = extractMetricsFromSentence(s.originalText)
    if (metrics.length === 0) continue
    const dataset = detectDataset(s.originalText, defaultDataset)
    const setting = /ablation/i.test(s.originalText) ? 'Ablation' : 'Quantitative Result'
    const dedupKey = `${primaryMethod.toLowerCase()}|${dataset.toLowerCase()}|${setting.toLowerCase()}`
    if (seenKeys.has(dedupKey)) continue
    seenKeys.add(dedupKey)
    const tags = [...new Set([dataset, taskDomain, ...metrics.slice(0, 2).map(m => m.metricName)])]
    const record = ws.experimentLibrary.upsert({
      entryId: stableEntryId(paperId, primaryMethod, dataset, setting),
      paperId,
      paperTitle: paper.title,
      parseId,
      sentenceId: s.sentenceId,
      sentenceQuote: s.originalText,
      page: s.page,
      documentChecksum: s.documentChecksum,
      provenanceStatus: 'live',
      publishedYm,
      taskDomain,
      methodName: primaryMethod,
      dataset,
      setting,
      metrics,
      tags,
      conclusionZh: `${primaryMethod} 在 ${dataset} 报告指标：${metrics.map(m => `${m.metricName}=${m.value}${m.unit ?? ''}`).join('，')}。`,
    })
    saved.push(record)
  }

  return { paperId, parseId, entries: saved, skippedCount }
}
