import type { Context } from '@deepseek-ai/cordis'
import {
  normalizeExperimentKey,
  type ExpExtractionMode,
  type ExpMethodComponent,
  type ExpMethodHyperparam,
  type ExpMethodRecord,
  type ExpMetricRecord,
  type ExpPublishedPrecision,
  type ExpRunKind,
  type ExpRunRecord,
  type ExperimentEvidenceRecord,
  type MetricDerivationInfo,
  type MetricRegistryEntry,
  type PaperSentenceAnchor,
  type TableCellRecord,
  type TableExtractionMethod,
  type TableGridQuality,
  type TableStructureRecord,
} from '@werden-science/dsh-contracts'
import type { SourceAnchor, WerdenWorkspaceService } from '@werden-science/dsh-workspace'
import {
  extractMetricsFromSentence,
  inferTaskDomain,
  resolveFormalPublishedInfo,
} from './experiment-extractor.ts'
import {
  fetchWithTransientRetry,
  resolveGlobalResearchLlm,
  type ResolveGlobalResearchLlmOptions,
} from './llm-config.ts'
import { segmentParseSentences } from './text-curator.ts'

export interface ExperimentV2StoreLike {
  resolveMetricRegistry(nameOrKey: string): MetricRegistryEntry | undefined
  getMetricRegistry(metricKey: string): MetricRegistryEntry | undefined
  listMetricRegistry(): MetricRegistryEntry[]
  saveTableStructure(input: {
    readonly tableId?: string | undefined
    readonly paperId: string
    readonly parseId: string
    readonly docChecksum: string
    readonly page?: number | null | undefined
    readonly caption: string
    readonly footnotes?: string | undefined
    readonly method: TableExtractionMethod
    readonly headerRows: number
    readonly cells: readonly TableCellRecord[]
    readonly gridQuality: TableGridQuality
    readonly figureMaterialId?: string | undefined
  }): TableStructureRecord
  saveEvidence(input: {
    readonly evidenceId?: string | undefined
    readonly paperId: string
    readonly kind: 'table_cell' | 'sentence'
    readonly docChecksum: string
    readonly status: 'live' | 'stale' | 'unanchored'
    readonly rawText: string
    readonly page?: number | null | undefined
    readonly tableId?: string | undefined
    readonly r?: number | undefined
    readonly c?: number | undefined
    readonly rowHeader?: string | undefined
    readonly colHeaderPath?: readonly string[] | undefined
    readonly sentenceId?: string | undefined
    readonly charStart?: number | undefined
    readonly charEnd?: number | undefined
    readonly unanchoredReason?: string | undefined
  }): ExperimentEvidenceRecord
  upsertMethod(input: {
    readonly methodId?: string | undefined
    readonly paperId: string
    readonly name: string
    readonly isProposed: boolean
    readonly archSummaryZh?: string | undefined
    readonly components?: readonly ExpMethodComponent[] | undefined
    readonly hyperparams?: readonly ExpMethodHyperparam[] | undefined
    readonly archFigureId?: string | undefined
    readonly methodSentenceIds?: readonly string[] | undefined
    readonly profileLevel?: 'rich' | 'basic' | 'name_only' | undefined
  }): ExpMethodRecord
  upsertRun(input: {
    readonly runId?: string | undefined
    readonly paperId: string
    readonly methodId: string
    readonly runKind: ExpRunKind
    readonly variantLabel?: string | undefined
    readonly taskDomain?: string | undefined
    readonly dataset: string
    readonly split?: string | undefined
    readonly modality?: string | undefined
    readonly resolution?: string | undefined
    readonly hardware?: string | undefined
    readonly protocol?: string | undefined
    readonly extra?: Readonly<Record<string, unknown>> | undefined
    readonly extractionMode: ExpExtractionMode
    readonly publishedYm: string
    readonly publishedPrecision?: ExpPublishedPrecision | undefined
  }): ExpRunRecord
  upsertMetric(input: {
    readonly metricRowId?: string | undefined
    readonly runId: string
    readonly metricKey: string
    readonly displayName?: string | undefined
    readonly rawValue: number
    readonly rawUnit?: string | undefined
    readonly std?: number | undefined
    readonly evidenceId?: string | null | undefined
    readonly derivation?: MetricDerivationInfo | undefined
  }): ExpMetricRecord
}

export const DEFAULT_EXP_V2_LLM_TIMEOUT_MS = 45_000

export interface ExperimentV2PipelineOptions {
  readonly ctx?: Context | undefined
  readonly ws: WerdenWorkspaceService
  readonly store?: ExperimentV2StoreLike | undefined
  readonly paperId: string
  readonly parseId?: string | undefined
  readonly publishedYm?: string | undefined
  readonly publishedPrecision?: ExpPublishedPrecision | undefined
  readonly taskDomain?: string | undefined
  readonly defaultDataset?: string | undefined
  readonly llmOptions?: ResolveGlobalResearchLlmOptions | undefined
  readonly llmTimeoutMs?: number | undefined
  readonly fetch?: typeof fetch | undefined
  readonly signal?: AbortSignal | undefined
}

export interface ExperimentV2PipelineResult {
  readonly paperId: string
  readonly parseId: string
  readonly extractionMode: 'llm' | 'offline'
  readonly degraded: boolean
  readonly degradedReason?: string | undefined
  readonly activeModel?: string | undefined
  readonly provider?: string | undefined
  readonly tablesSaved: number
  readonly evidencesSaved: number
  readonly methodsSaved: number
  readonly runsSaved: number
  readonly metricsSaved: number
  readonly rejectedCount: number
  readonly methods: readonly ExpMethodRecord[]
  readonly runs: readonly ExpRunRecord[]
  readonly metrics: readonly ExpMetricRecord[]
}

export interface ParsedTableStructure {
  readonly caption: string
  readonly footnotes: string
  readonly method: TableExtractionMethod
  readonly headerRows: number
  readonly gridQuality: TableGridQuality
  readonly cells: readonly TableCellRecord[]
  readonly colHeaderPaths: ReadonlyMap<number, readonly string[]>
  readonly rowHeaders: ReadonlyMap<number, string>
  readonly totalRows: number
  readonly totalCols: number
}

export interface NumericCellCandidate {
  readonly r: number
  readonly c: number
  readonly rowHeader: string
  readonly colHeaderPath: readonly string[]
  readonly rawText: string
  readonly parsedValue: number
  readonly parsedStd?: number | undefined
  readonly rawUnit: string
}

const KNOWN_DATASETS: readonly string[] = [
  'Replica', 'TUM-RGBD', 'TUM', 'ScanNet++', 'ScanNet', 'Mip-NeRF 360',
  'Tanks and Temples', 'KITTI', 'ImageNet', 'COCO', 'CIFAR-100', 'CIFAR-10',
  'MMLU', 'GSM8K', 'HumanEval', 'MATH', 'nuScenes', 'Waymo', 'Blender',
]

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/giu, ' ')
    .replace(/&amp;/giu, '&')
    .replace(/&lt;/giu, '<')
    .replace(/&gt;/giu, '>')
    .replace(/&plusmn;/giu, '±')
    .replace(/&#(\d+);/gu, (_, code: string) => String.fromCodePoint(Number(code)))
}

function stripTags(html: string): string {
  return decodeHtmlEntities(html.replace(/<[^>]+>/gu, ' ')).replace(/\s+/gu, ' ').trim()
}

function parseIntAttr(tag: string, name: string): number {
  const m = new RegExp(`\\b${name}\\s*=\\s*["']?(\\d+)["']?`, 'iu').exec(tag)
  const v = m ? Number.parseInt(m[1]!, 10) : 1
  return Number.isSafeInteger(v) && v >= 1 && v <= 64 ? v : 1
}

function extractCaptionAndFootnotes(rawText: string): { caption: string; footnotes: string; body: string } {
  const tableStart = rawText.search(/<table\b/iu)
  const tableEnd = rawText.search(/<\/table>/iu)
  if (tableStart >= 0 && tableEnd > tableStart) {
    const before = rawText.slice(0, tableStart).trim()
    const body = rawText.slice(tableStart, tableEnd + 8)
    const after = rawText.slice(tableEnd + 8).trim()
    return { caption: before.split(/\r?\n/)[0]?.trim() || 'Table', footnotes: after, body }
  }
  const lines = rawText.split(/\r?\n/).map(l => l.trim()).filter(Boolean)
  const capLine = lines.find(l => /^(?:table|表)\s*\d*/iu.test(l)) ?? ''
  const footLines = lines.filter(l => /^(?:note|notes|†|\*|注[:：])/iu.test(l))
  return { caption: capLine || 'Table', footnotes: footLines.join(' '), body: rawText }
}

/** S1: Restore structured table cells with full HTML rowspan/colspan expansion or text/markdown fallback. */
export function parseTableStructureFromAnchor(anchor: Pick<SourceAnchor, 'text'>): ParsedTableStructure | null {
  const { caption, footnotes, body } = extractCaptionAndFootnotes(anchor.text)
  const cells: TableCellRecord[] = []
  let method: TableExtractionMethod = 'cell_grid'
  let gridQuality: TableGridQuality = 'low'
  let headerRows = 1
  let totalRows = 0
  let totalCols = 0

  if (/<tr\b/iu.test(body)) {
    method = 'mineru_html'
    gridQuality = 'high'
    const occupied = new Set<string>()
    const rowMatches = [...body.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/giu)]
    let explicitThRows = 0
    let seenBodyRow = false

    for (let r = 0; r < rowMatches.length; r++) {
      const inner = rowMatches[r]![1]!
      const cellMatches = [...inner.matchAll(/<(t[hd])\b([^>]*)>([\s\S]*?)<\/\1>/giu)]
      if (cellMatches.length === 0) continue
      const allTh = cellMatches.every(m => m[1]!.toLowerCase() === 'th')
      if (allTh && !seenBodyRow) explicitThRows = r + 1
      else seenBodyRow = true

      let c = 0
      for (const m of cellMatches) {
        while (occupied.has(`${r}:${c}`)) c += 1
        const attrs = m[2]!
        const rs = parseIntAttr(attrs, 'rowspan')
        const cs = parseIntAttr(attrs, 'colspan')
        const text = stripTags(m[3]!)
        cells.push({ r, c, rs, cs, text, ...(rs > 1 || cs > 1 ? { spanInferred: false } : {}) })
        for (let dr = 0; dr < rs; dr++) {
          for (let dc = 0; dc < cs; dc++) {
            occupied.add(`${r + dr}:${c + dc}`)
          }
        }
        totalRows = Math.max(totalRows, r + rs)
        totalCols = Math.max(totalCols, c + cs)
        c += cs
      }
    }
    headerRows = Math.max(1, explicitThRows)
  } else {
    const mdLines = body
      .split(/\r?\n/)
      .map(l => l.trim())
      .filter(l => l.startsWith('|') && l.endsWith('|') && !/^[\s|:-]+$/.test(l))
    const rawRows =
      mdLines.length >= 2
        ? mdLines.map(l => l.slice(1, -1).split('|').map(s => s.trim()))
        : body
            .split(/\r?\n/)
            .map(l => l.trim())
            .filter(l => l.includes('\t') || /\s{2,}/.test(l))
            .map(l => l.split(/\t+|\s{2,}/).map(s => s.trim()).filter(Boolean))
            .filter(r => r.length >= 2)
    if (rawRows.length < 2) return null
    totalRows = rawRows.length
    for (let r = 0; r < rawRows.length; r++) {
      const row = rawRows[r]!
      totalCols = Math.max(totalCols, row.length)
      for (let c = 0; c < row.length; c++) {
        cells.push({ r, c, rs: 1, cs: 1, text: row[c]!, spanInferred: true })
      }
    }
    headerRows = 1
  }

  if (cells.length === 0 || totalRows < 2 || totalCols < 2) return null

  const colHeaderPaths = new Map<number, readonly string[]>()
  for (let c = 0; c < totalCols; c++) {
    const path: string[] = []
    for (let r = 0; r < headerRows; r++) {
      const hit = cells.find(cell => r >= cell.r && r < cell.r + cell.rs && c >= cell.c && c < cell.c + cell.cs)
      const label = hit?.text.trim() ?? ''
      if (label && path[path.length - 1] !== label) path.push(label)
    }
    colHeaderPaths.set(c, path)
  }

  const rowHeaders = new Map<number, string>()
  for (let r = headerRows; r < totalRows; r++) {
    const hit = cells.find(cell => r >= cell.r && r < cell.r + cell.rs && cell.c === 0)
    if (hit?.text.trim()) rowHeaders.set(r, hit.text.trim())
  }

  return { caption, footnotes, method, headerRows, gridQuality, cells, colHeaderPaths, rowHeaders, totalRows, totalCols }
}

function parseNumericCell(rawText: string): { value: number; std?: number | undefined; unit: string } | null {
  const cleaned = rawText
    .normalize('NFKC')
    .replace(/[*_`~†‡§¶]/gu, '')
    .trim()
  if (!cleaned || /^[-–—/N.A.]+$/iu.test(cleaned)) return null
  const stdSplit = cleaned.split(/(?:±|\+\/-|\+-)/u)
  const mainPart = stdSplit[0]!.trim()
  const mainMatch = /^(?<num>-?\d+(?:\.\d+)?)\s*(?<unit>%|dB|cm|mm|m|ms|s|FPS|Hz|GB|MB|M|K|B)?$/iu.exec(mainPart)
  if (!mainMatch?.groups?.num) return null
  const value = Number.parseFloat(mainMatch.groups.num)
  if (!Number.isFinite(value)) return null
  let std: number | undefined
  if (stdSplit[1]) {
    const stdMatch = /(-?\d+(?:\.\d+)?)/.exec(stdSplit[1])
    if (stdMatch) {
      const parsedStd = Number.parseFloat(stdMatch[1]!)
      if (Number.isFinite(parsedStd) && parsedStd >= 0) std = parsedStd
    }
  }
  return { value, ...(std !== undefined ? { std } : {}), unit: mainMatch.groups.unit?.trim() ?? '' }
}

/** S2: Deterministically scan numeric cells from restored table structures without LLM number copying. */
export function scanNumericCellCandidates(table: ParsedTableStructure): NumericCellCandidate[] {
  const out: NumericCellCandidate[] = []
  for (const cell of table.cells) {
    if (cell.r < table.headerRows || cell.c === 0) continue
    const parsed = parseNumericCell(cell.text)
    if (!parsed) continue
    const rowHeader = table.rowHeaders.get(cell.r) ?? ''
    if (!rowHeader || /^(?:method|model|baseline|metric|dataset|average|mean)$/iu.test(rowHeader)) continue
    const colHeaderPath = table.colHeaderPaths.get(cell.c) ?? []
    out.push({
      r: cell.r,
      c: cell.c,
      rowHeader,
      colHeaderPath,
      rawText: cell.text,
      parsedValue: parsed.value,
      ...(parsed.std !== undefined ? { parsedStd: parsed.std } : {}),
      rawUnit: parsed.unit,
    })
  }
  return out
}

function detectDatasetFromText(text: string, fallback: string): string {
  for (const ds of KNOWN_DATASETS) {
    const escaped = ds.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
    if (new RegExp(`\\b${escaped}\\b`, 'iu').test(text)) return ds
  }
  return fallback
}

function extractUnitFromHeader(headerPath: readonly string[]): string {
  const joined = headerPath.join(' ')
  const m = /\((%|dB|cm|mm|m|ms|s|FPS|Hz|GB|MB|M|K|B)\)/iu.exec(joined)
  if (m) return m[1]!
  if (/%/.test(joined)) return '%'
  return ''
}

function isExcludedSectionHeading(text: string): boolean {
  return /^(?:\d+(?:\.\d+)*\.?\s+)?(?:references|bibliography|acknowledg(?:e)?ments?|related\s+work|prior\s+work|appendix\s+references)\b/iu.test(
    text.trim(),
  )
}

function isWhitelistSectionHeading(text: string): boolean {
  return /^(?:\d+(?:\.\d+)*\.?\s+)?(?:abstract|method|methodology|approach|architecture|implementation|experiments?|experimental\s+setup|evaluation|results?|ablation)\b/iu.test(
    text.trim(),
  )
}

/** Filter paper sentences to Method/Implementation/Experiments while hard-excluding References/Related Work. */
export function filterSectionSentences(sentences: readonly PaperSentenceAnchor[]): PaperSentenceAnchor[] {
  const ordered = [...sentences].sort(
    (a, b) => (a.page ?? 0) - (b.page ?? 0) || a.charStart - b.charStart,
  )
  let excluded = false
  const out: PaperSentenceAnchor[] = []
  for (const s of ordered) {
    const trimmed = s.originalText.trim()
    if (trimmed.length <= 80 && isExcludedSectionHeading(trimmed)) {
      excluded = true
      continue
    }
    if (trimmed.length <= 80 && isWhitelistSectionHeading(trimmed)) {
      excluded = false
    }
    if (!excluded) out.push(s)
  }
  return out
}

interface LlmTableColumnMap {
  readonly c: number
  readonly dataset?: string | undefined
  readonly split?: string | undefined
  readonly modality?: string | undefined
  readonly metricKey: string
  readonly unit?: string | undefined
}

interface LlmTableRowMap {
  readonly r: number
  readonly methodName: string
  readonly isProposed?: boolean | undefined
  readonly runKind?: ExpRunKind | undefined
  readonly variantLabel?: string | undefined
}

interface LlmTableMappingEntry {
  readonly tableIndex: number
  readonly columns?: readonly LlmTableColumnMap[] | undefined
  readonly rows?: readonly LlmTableRowMap[] | undefined
  readonly conditions?: {
    readonly split?: string | undefined
    readonly modality?: string | undefined
    readonly resolution?: string | undefined
    readonly hardware?: string | undefined
    readonly protocol?: string | undefined
  } | undefined
}

interface LlmMethodProfileResponse {
  readonly methodName?: string | undefined
  readonly archSummaryZh?: string | undefined
  readonly components?: readonly {
    readonly role: string
    readonly name: string
    readonly src?: 'explicit' | 'inferred' | undefined
    readonly sentenceId?: string | undefined
  }[] | undefined
  readonly hyperparams?: readonly {
    readonly key: string
    readonly label: string
    readonly raw: string
    readonly num?: number | undefined
    readonly unit?: string | undefined
    readonly src?: 'explicit' | 'inferred' | undefined
    readonly sentenceId?: string | undefined
  }[] | undefined
  readonly methodSentenceIds?: readonly string[] | undefined
  readonly conditions?: {
    readonly split?: string | undefined
    readonly modality?: string | undefined
    readonly resolution?: string | undefined
    readonly hardware?: string | undefined
    readonly protocol?: string | undefined
  } | undefined
  readonly metricDerivations?: readonly {
    readonly metricKey: string
    readonly zhSummary?: string | undefined
    readonly formula?: string | undefined
    readonly inputPreprocessing?: string | undefined
    readonly aggregation?: string | undefined
    readonly evalProtocol?: string | undefined
    readonly evidenceSentenceIds?: readonly string[] | undefined
  }[] | undefined
}

function parseJsonObjectFromLlm(content: string): Record<string, unknown> | null {
  const trimmed = content.trim()
  const fenced = /```(?:json)?\s*([\s\S]*?)```/iu.exec(trimmed)?.[1] ?? trimmed
  const start = fenced.indexOf('{')
  const end = fenced.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try {
    const parsed: unknown = JSON.parse(fenced.slice(start, end + 1))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null
  } catch (err) {
    if (err instanceof SyntaxError) return null
    throw err
  }
}

async function invokeTextLlmJson(
  fetchImpl: typeof fetch,
  endpoint: string,
  apiKey: string,
  model: string,
  systemPrompt: string,
  userPrompt: string,
  signal: AbortSignal | undefined,
  llmTimeoutMs?: number,
): Promise<Record<string, unknown> | null> {
  const url = `${endpoint.replace(/\/+$/u, '')}/chat/completions`
  const timeoutMs =
    typeof llmTimeoutMs === 'number' && Number.isFinite(llmTimeoutMs) && llmTimeoutMs > 0
      ? llmTimeoutMs
      : DEFAULT_EXP_V2_LLM_TIMEOUT_MS
  const deadline = AbortSignal.timeout(timeoutMs)
  const requestSignal = signal ? AbortSignal.any([signal, deadline]) : deadline
  let res: Response
  try {
    res = await fetchWithTransientRetry(
      fetchImpl,
      url,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        }),
      },
      requestSignal,
    )
  } catch (err) {
    signal?.throwIfAborted()
    if (deadline.aborted) throw new Error('LLM_REQUEST_TIMEOUT', { cause: err })
    throw err
  }
  if (!res.ok) {
    throw new Error(`LLM_HTTP_${res.status}`)
  }
  const payload = (await res.json()) as {
    choices?: { message?: { content?: string | null } }[]
  }
  const text = payload.choices?.[0]?.message?.content ?? ''
  return parseJsonObjectFromLlm(text)
}

function inferPrimaryMethod(paperTitle: string): string {
  const idx = paperTitle.indexOf(':')
  if (idx > 1 && idx <= 36) return paperTitle.slice(0, idx).trim()
  return paperTitle.trim() || 'Proposed Method'
}

function resolveStore(options: ExperimentV2PipelineOptions): ExperimentV2StoreLike {
  if (options.store) return options.store
  const maybe = (options.ws as unknown as { readonly experimentV2?: ExperimentV2StoreLike }).experimentV2
  if (maybe) return maybe
  throw new Error('EXPERIMENT_V2_STORE_UNAVAILABLE: 未提供 SqlExperimentV2Store 实例')
}

function buildTablePromptPayload(
  tables: readonly {
    readonly tableIndex: number
    readonly parsed: ParsedTableStructure
    readonly candidates: readonly NumericCellCandidate[]
  }[],
): string {
  return JSON.stringify(
    tables.map(t => ({
      tableIndex: t.tableIndex,
      caption: t.parsed.caption,
      footnotes: t.parsed.footnotes,
      columns: [...t.parsed.colHeaderPaths.entries()]
        .filter(([c]) => c > 0)
        .map(([c, path]) => ({ c, headerPath: path })),
      rows: [...t.parsed.rowHeaders.entries()].map(([r, rowHeader]) => ({ r, rowHeader })),
      numericCoords: t.candidates.map(item => [item.r, item.c]),
    })),
  )
}

function normalizeRunKind(value: unknown): ExpRunKind {
  if (value === 'main' || value === 'ablation' || value === 'efficiency' || value === 'other') return value
  return 'other'
}

export async function runExperimentV2Pipeline(
  options: ExperimentV2PipelineOptions,
): Promise<ExperimentV2PipelineResult> {
  const signal = options.signal ?? new AbortController().signal
  signal.throwIfAborted()
  const store = resolveStore(options)
  const { ws, paperId } = options
  const paper = ws.paperCatalog.get(paperId)
  if (!paper) throw new Error(`未找到题录：${paperId}`)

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
  const parseId = options.parseId ?? sentences[0]?.parseId ?? ''
  if (!parseId) {
    return {
      paperId, parseId: '', extractionMode: 'offline', degraded: true, degradedReason: 'NO_PARSE_ANCHORS',
      tablesSaved: 0, evidencesSaved: 0, methodsSaved: 0, runsSaved: 0, metricsSaved: 0, rejectedCount: 0,
      methods: [], runs: [], metrics: [],
    }
  }

  const anchors = ws.evidence.anchors(parseId)
  const docChecksum = sentences[0]?.documentChecksum ?? `parse-${parseId}`
  const formalDate = resolveFormalPublishedInfo(paper, options.publishedYm)
  const publishedYm = formalDate.publishedYm
  const publishedPrecision: ExpPublishedPrecision = options.publishedPrecision ?? formalDate.publishedPrecision
  const taskDomain = options.taskDomain?.trim() || inferTaskDomain(paper.title, sentences.slice(0, 6).map(s => s.originalText).join(' '))
  const defaultDataset = options.defaultDataset?.trim() || 'Benchmark'
  const primaryMethodName = inferPrimaryMethod(paper.title)

  const figures = ws.materialGallery
    .list({ limit: 300 })
    .filter(f => f.paperId === paperId)
  const archFigureId = figures.find(f => f.figureTaxonomy === 'architecture')?.materialId
  const whitelistSentences = filterSectionSentences(sentences)
  const validSentenceMap = new Map(whitelistSentences.map(s => [s.sentenceId, s]))

  // S1 + S2: Restore tables and scan deterministic numeric cells
  const tableItems: {
    readonly tableIndex: number
    readonly anchor: SourceAnchor
    readonly parsed: ParsedTableStructure
    readonly saved: TableStructureRecord
    readonly candidates: readonly NumericCellCandidate[]
  }[] = []

  for (const anchor of anchors) {
    if (anchor.kind.toLowerCase() !== 'table') continue
    const parsed = parseTableStructureFromAnchor(anchor)
    if (!parsed) continue
    const figureMaterialId = figures.find(
      f => f.kind === 'table' && (anchor.page === null || f.page === anchor.page),
    )?.materialId
    const saved = store.saveTableStructure({
      paperId,
      parseId,
      docChecksum,
      page: anchor.page,
      caption: parsed.caption,
      footnotes: parsed.footnotes,
      method: parsed.method,
      headerRows: parsed.headerRows,
      cells: parsed.cells,
      gridQuality: parsed.gridQuality,
      ...(figureMaterialId ? { figureMaterialId } : {}),
    })
    const candidates = scanNumericCellCandidates(parsed)
    tableItems.push({ tableIndex: tableItems.length, anchor, parsed, saved, candidates })
  }

  // Resolve global text LLM (requiresVision = false)
  const llm = await resolveGlobalResearchLlm(options.ctx, {
    ...options.llmOptions,
    requiresVision: false,
    signal,
  })
  const fetchImpl = options.fetch ?? globalThis.fetch
  let extractionMode: 'llm' | 'offline' = llm.ok && Boolean(llm.apiKey && llm.endpoint && llm.activeModel) ? 'llm' : 'offline'
  let degraded = extractionMode === 'offline'
  let degradedReason: string | undefined = degraded ? llm.code : undefined

  const tableMappings = new Map<number, LlmTableMappingEntry>()
  let methodProfile: LlmMethodProfileResponse | null = null

  if (extractionMode === 'llm' && llm.apiKey) {
    try {
      // S3: Table semantic mapping (LLM outputs row/col refs only, NEVER numeric values)
      if (tableItems.length > 0) {
        const s3Raw = await invokeTextLlmJson(
          fetchImpl,
          llm.endpoint,
          llm.apiKey,
          llm.activeModel,
          '你是严谨的科研实验表格语义映射助手。你只能输出列索引 c、行索引 r 与语义标签（dataset/metricKey/unit/methodName/runKind/conditions），严禁抄写或输出任何指标数字。未披露的条件字段请留空字符串。只输出合法 JSON 对象。',
          `论文：《${paper.title}》\n请为以下表格输出 JSON：{"tables":[{"tableIndex":0,"conditions":{"split":"","modality":"","resolution":"","hardware":"","protocol":""},"columns":[{"c":1,"dataset":"","metricKey":"","unit":""}],"rows":[{"r":1,"methodName":"","isProposed":false,"runKind":"main","variantLabel":""}]}]}\n表格结构：\n${buildTablePromptPayload(tableItems)}`,
          signal,
          options.llmTimeoutMs,
        )
        const rawTables = Array.isArray(s3Raw?.tables) ? (s3Raw.tables as LlmTableMappingEntry[]) : []
        for (const entry of rawTables) {
          if (typeof entry?.tableIndex === 'number') tableMappings.set(entry.tableIndex, entry)
        }
      }

      // S4: Method profile + experimental conditions + metric derivation (sentence ID refs only)
      if (whitelistSentences.length > 0) {
        const sentencePayload = whitelistSentences.slice(0, 80).map(s => ({
          id: s.sentenceId,
          page: s.page,
          text: s.originalText,
        }))
        const s4Raw = await invokeTextLlmJson(
          fetchImpl,
          llm.endpoint,
          llm.apiKey,
          llm.activeModel,
          '你是严谨的科研方法与评测口径抽取助手。仅依据给定句子输出本文方法档案、实验条件（未披露留空）与论文明确披露的指标计算口径 derivation（必须引用输入中的真实 sentenceId，绝不脑补，绝不把通用知识伪装成论文披露）。只输出合法 JSON 对象。',
          `论文：《${paper.title}》\n请输出 JSON：{"methodName":"","archSummaryZh":"","components":[{"role":"","name":"","src":"explicit","sentenceId":""}],"hyperparams":[{"key":"","label":"","raw":"","src":"explicit","sentenceId":""}],"methodSentenceIds":[],"conditions":{"split":"","modality":"","resolution":"","hardware":"","protocol":""},"metricDerivations":[{"metricKey":"","zhSummary":"","formula":"","inputPreprocessing":"","aggregation":"","evalProtocol":"","evidenceSentenceIds":[]}]}\n正文句子：\n${JSON.stringify(sentencePayload)}`,
          signal,
          options.llmTimeoutMs,
        )
        if (s4Raw) methodProfile = s4Raw as unknown as LlmMethodProfileResponse
      }
    } catch (err) {
      signal.throwIfAborted()
      extractionMode = 'offline'
      degraded = true
      degradedReason = err instanceof Error ? err.message : 'LLM_CALL_FAILED'
    }
  }

  // Index verified paper_explicit metric derivations (must cite real whitelisted sentence IDs)
  const derivationByMetric = new Map<string, MetricDerivationInfo>()
  if (extractionMode === 'llm' && methodProfile?.metricDerivations) {
    for (const d of methodProfile.metricDerivations) {
      const spec = store.resolveMetricRegistry(d.metricKey)
      const key = spec ? spec.metricKey : normalizeExperimentKey(d.metricKey)
      const validIds = (d.evidenceSentenceIds ?? []).filter(id => validSentenceMap.has(id))
      if (!key || validIds.length === 0) continue
      const hasContent = Boolean(
        d.zhSummary?.trim() || d.formula?.trim() || d.inputPreprocessing?.trim() || d.aggregation?.trim() || d.evalProtocol?.trim(),
      )
      if (!hasContent) continue
      derivationByMetric.set(key, {
        source: 'paper_explicit',
        ...(d.zhSummary?.trim() ? { zhSummary: d.zhSummary.trim() } : {}),
        ...(d.formula?.trim() ? { formula: d.formula.trim() } : {}),
        ...(d.inputPreprocessing?.trim() ? { inputPreprocessing: d.inputPreprocessing.trim() } : {}),
        ...(d.aggregation?.trim() ? { aggregation: d.aggregation.trim() } : {}),
        ...(d.evalProtocol?.trim() ? { evalProtocol: d.evalProtocol.trim() } : {}),
        evidenceSentenceIds: validIds,
      })
    }
  }

  // S5: Deterministic guardrails & persistence into SqlExperimentV2Store
  const methodsMap = new Map<string, ExpMethodRecord>()
  const runsMap = new Map<string, ExpRunRecord>()
  const savedMetrics: ExpMetricRecord[] = []
  let evidencesSaved = 0
  let rejectedCount = 0

  const profileMethodName = methodProfile?.methodName?.trim() || primaryMethodName
  const globalCond = extractionMode === 'llm' ? methodProfile?.conditions : undefined

  const ensureMethod = (name: string, isProposed: boolean): ExpMethodRecord => {
    const cleanName = name.trim() || primaryMethodName
    const key = normalizeExperimentKey(cleanName)
    const existing = methodsMap.get(key)
    if (existing) return existing
    const matchProfile =
      extractionMode === 'llm' &&
      (isProposed || normalizeExperimentKey(profileMethodName) === key)
    const validMethodSents = matchProfile
      ? (methodProfile?.methodSentenceIds ?? []).filter(id => validSentenceMap.has(id))
      : []
    const components: ExpMethodComponent[] = matchProfile
      ? (methodProfile?.components ?? [])
          .filter(c => c.role?.trim() && c.name?.trim())
          .map(c => ({
            role: c.role.trim(),
            name: c.name.trim(),
            src: c.src === 'inferred' ? 'inferred' : 'explicit',
          }))
      : []
    const hyperparams: ExpMethodHyperparam[] = matchProfile
      ? (methodProfile?.hyperparams ?? [])
          .filter(h => h.key?.trim() && h.raw?.trim())
          .map(h => ({
            key: h.key.trim(),
            label: (h.label || h.key).trim(),
            raw: h.raw.trim(),
            ...(typeof h.num === 'number' && Number.isFinite(h.num) ? { num: h.num } : {}),
            ...(h.unit?.trim() ? { unit: h.unit.trim() } : {}),
            src: h.src === 'inferred' ? 'inferred' : 'explicit',
          }))
      : []
    const savedMethod = store.upsertMethod({
      paperId,
      name: cleanName,
      isProposed,
      archSummaryZh: matchProfile ? (methodProfile?.archSummaryZh?.trim() ?? '') : '',
      components,
      hyperparams,
      ...(isProposed && archFigureId ? { archFigureId } : {}),
      methodSentenceIds: validMethodSents,
      profileLevel: extractionMode === 'offline' ? 'name_only' : undefined,
    })
    methodsMap.set(key, savedMethod)
    return savedMethod
  }

  for (const item of tableItems) {
    const llmMap = extractionMode === 'llm' ? tableMappings.get(item.tableIndex) : undefined
    const colMap = new Map((llmMap?.columns ?? []).map(col => [col.c, col]))
    const rowMap = new Map((llmMap?.rows ?? []).map(row => [row.r, row]))
    const tableCond = llmMap?.conditions
    const fallbackTableDataset = detectDatasetFromText(`${item.parsed.caption} ${item.parsed.footnotes}`, defaultDataset)

    for (const cand of item.candidates) {
      const mappedCol = colMap.get(cand.c)
      const mappedRow = rowMap.get(cand.r)

      let metricSpec: MetricRegistryEntry | undefined
      let metricKey = ''
      let rawUnit = cand.rawUnit

      if (extractionMode === 'llm' && mappedCol?.metricKey?.trim()) {
        metricSpec = store.resolveMetricRegistry(mappedCol.metricKey)
        metricKey = metricSpec ? metricSpec.metricKey : normalizeExperimentKey(mappedCol.metricKey)
        rawUnit = rawUnit || mappedCol.unit?.trim() || extractUnitFromHeader(cand.colHeaderPath)
      } else {
        for (const seg of [...cand.colHeaderPath].reverse()) {
          const cleanSeg = seg
            .replace(/\([^)]*\)/gu, ' ')
            .replace(/[↑↓\[\]%]/gu, ' ')
            .replace(/\s+/gu, ' ')
            .trim()
          const hit = store.resolveMetricRegistry(cleanSeg)
          if (hit) {
            metricSpec = hit
            metricKey = hit.metricKey
            break
          }
        }
        rawUnit = rawUnit || extractUnitFromHeader(cand.colHeaderPath)
      }

      if (!metricKey) {
        rejectedCount += 1
        continue
      }

      const methodName = mappedRow?.methodName?.trim() || cand.rowHeader
      const isProposed = Boolean(mappedRow?.isProposed) || normalizeExperimentKey(methodName) === normalizeExperimentKey(profileMethodName)
      const runKind: ExpRunKind =
        extractionMode === 'offline'
          ? 'other'
          : mappedRow?.runKind
            ? normalizeRunKind(mappedRow.runKind)
            : /ablation/iu.test(item.parsed.caption)
              ? 'ablation'
              : 'main'
      const dataset =
        mappedCol?.dataset?.trim() ||
        detectDatasetFromText(cand.colHeaderPath.join(' '), fallbackTableDataset)
      const split = mappedCol?.split?.trim() || tableCond?.split?.trim() || globalCond?.split?.trim() || ''
      const modality = mappedCol?.modality?.trim() || tableCond?.modality?.trim() || globalCond?.modality?.trim() || ''
      const resolution = tableCond?.resolution?.trim() || globalCond?.resolution?.trim() || ''
      const hardware = tableCond?.hardware?.trim() || globalCond?.hardware?.trim() || ''
      const protocol = tableCond?.protocol?.trim() || globalCond?.protocol?.trim() || ''

      try {
        const ev = store.saveEvidence({
          paperId,
          kind: 'table_cell',
          docChecksum,
          status: 'live',
          tableId: item.saved.tableId,
          r: cand.r,
          c: cand.c,
          rowHeader: cand.rowHeader,
          colHeaderPath: cand.colHeaderPath,
          rawText: cand.rawText,
          page: item.saved.page,
        })
        evidencesSaved += 1

        const methodRec = ensureMethod(methodName, isProposed)
        const runRec = store.upsertRun({
          paperId,
          methodId: methodRec.methodId,
          runKind,
          variantLabel: mappedRow?.variantLabel?.trim() ?? '',
          taskDomain,
          dataset,
          split,
          modality,
          resolution,
          hardware,
          protocol,
          extractionMode,
          publishedYm,
          publishedPrecision,
        })
        runsMap.set(runRec.runId, runRec)

        const derivation = derivationByMetric.get(metricKey)
        const metricRec = store.upsertMetric({
          runId: runRec.runId,
          metricKey,
          displayName: metricSpec?.displayName,
          rawValue: cand.parsedValue,
          rawUnit,
          ...(cand.parsedStd !== undefined ? { std: cand.parsedStd } : {}),
          evidenceId: ev.evidenceId,
          ...(derivation ? { derivation } : {}),
        })
        savedMetrics.push(metricRec)
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') throw err
        rejectedCount += 1
      }
    }
  }

  // Deterministic quantitative prose extraction (whitelist sections only; relative gains blocked by store)
  for (const s of whitelistSentences) {
    const proseMetrics = extractMetricsFromSentence(s.originalText)
    if (proseMetrics.length === 0) continue
    const dataset = detectDatasetFromText(s.originalText, defaultDataset)
    const methodRec = ensureMethod(profileMethodName, true)
    const runRec = store.upsertRun({
      paperId,
      methodId: methodRec.methodId,
      runKind: extractionMode === 'offline' ? 'other' : /ablation/iu.test(s.originalText) ? 'ablation' : 'main',
      taskDomain,
      dataset,
      split: globalCond?.split?.trim() ?? '',
      modality: globalCond?.modality?.trim() ?? '',
      resolution: globalCond?.resolution?.trim() ?? '',
      hardware: globalCond?.hardware?.trim() ?? '',
      protocol: globalCond?.protocol?.trim() ?? '',
      extractionMode,
      publishedYm,
      publishedPrecision,
    })
    runsMap.set(runRec.runId, runRec)

    for (const pm of proseMetrics) {
      const spec = store.resolveMetricRegistry(pm.metricName)
      const metricKey = spec ? spec.metricKey : normalizeExperimentKey(pm.metricName)
      try {
        const ev = store.saveEvidence({
          paperId,
          kind: 'sentence',
          docChecksum: s.documentChecksum,
          status: 'live',
          sentenceId: s.sentenceId,
          charStart: s.charStart,
          charEnd: s.charEnd,
          rawText: s.originalText,
          page: s.page,
        })
        evidencesSaved += 1
        const derivation = derivationByMetric.get(metricKey)
        const metricRec = store.upsertMetric({
          runId: runRec.runId,
          metricKey,
          displayName: spec?.displayName ?? pm.metricName,
          rawValue: pm.value,
          rawUnit: pm.unit ?? '',
          evidenceId: ev.evidenceId,
          ...(derivation ? { derivation } : {}),
        })
        savedMetrics.push(metricRec)
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') throw err
        rejectedCount += 1
      }
    }
  }

  return {
    paperId,
    parseId,
    extractionMode,
    degraded,
    ...(degradedReason ? { degradedReason } : {}),
    ...(llm.activeModel ? { activeModel: llm.activeModel } : {}),
    ...(llm.provider ? { provider: llm.provider } : {}),
    tablesSaved: tableItems.length,
    evidencesSaved,
    methodsSaved: methodsMap.size,
    runsSaved: runsMap.size,
    metricsSaved: savedMetrics.length,
    rejectedCount,
    methods: [...methodsMap.values()],
    runs: [...runsMap.values()],
    metrics: savedMetrics,
  }
}
