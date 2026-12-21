import { createRequire } from 'node:module'
import { basename, dirname } from 'node:path'
import {
  normalizeArxiv,
  normalizeDoi,
  type AutoOrganizeStatus,
  type Candidate,
  type PaperImportFilePayload,
  type PaperImportItemResult,
  type PaperImportProvider,
  type PaperImportRequest,
  type PaperImportResponse,
  type WerdenWorkspaceService,
} from '@werden-science/dsh-workspace'
import {
  acquirePdf,
  hash,
  paperDirectory,
  saveUploadedPdf,
  type FulltextOptions,
} from './fulltext.ts'
import { lookupIdentifier, type SearchOptions } from './sources.ts'

const pdfAssets = dirname(
  createRequire(import.meta.url).resolve('pdfjs-dist/package.json'),
)

export const maxHttpUploadPdfBytes = 64 * 1024 * 1024

export interface ExtractedPdfFrontmatter {
  readonly title: string
  readonly authors: string[]
  readonly year: number | null
  readonly doi: string | null
  readonly arxiv: string | null
}

const JUNK_PDF_TITLE_RE =
  /^(?:untitled|document|main(?:\.tex|\.pdf)?|paper(?:\.tex|\.dvi|\.pdf)?|template|latex|microsoft word\b.*|arxiv:\S+)$/i
const HEADER_SKIP_RE =
  /^(?:arxiv:\s*\d|published as a conference paper|under review|preprint\b|proceedings of\b|accepted (?:at|to|by)\b|cvpr\b|iccv\b|eccv\b|neurips\b|icml\b|iclr\b|siggraph\b|\d+$)/i

function parseFilenameFallback(filename: string): {
  title: string
  authors: string[]
  year: number | null
  arxiv: string | null
} {
  const stem = basename(filename).replace(/\.pdf$/i, '').replace(/_+/g, ' ').trim()
  const arxivMatch = /\b(\d{4}\.\d{4,5}(?:v\d+)?)\b/i.exec(stem)
  const zoteroMatch = /^(.+?)\s+-\s+(19\d{2}|20\d{2})\s+-\s+(.+)$/.exec(stem)
  if (zoteroMatch) {
    const rawAuthor = zoteroMatch[1]!.replace(/\s+et\s+al\.?$/i, '').trim()
    return {
      title: zoteroMatch[3]!.trim() || stem || 'Untitled PDF',
      authors: rawAuthor ? [rawAuthor] : [],
      year: Number(zoteroMatch[2]),
      arxiv: normalizeArxiv(arxivMatch?.[1] ?? null),
    }
  }
  const yearMatch = /\b(199\d|20[0-3]\d)\b/.exec(stem)
  return {
    title: stem || 'Untitled PDF',
    authors: [],
    year: yearMatch ? Number(yearMatch[1]) : null,
    arxiv: normalizeArxiv(arxivMatch?.[1] ?? null),
  }
}

function inferYearFromArxivId(arxivId: string | null): number | null {
  if (!arxivId) return null
  const m = /^(\d{2})(0[1-9]|1[0-2])\.\d{4,5}/i.exec(arxivId.trim())
  if (!m) return null
  const year = 2000 + Number(m[1])
  const maxYear = new Date().getFullYear() + 1
  return year >= 2007 && year <= maxYear ? year : null
}

export async function extractPdfFrontmatter(
  bytes: Uint8Array,
  fallbackFilename: string,
  signal: AbortSignal,
): Promise<ExtractedPdfFrontmatter> {
  signal.throwIfAborted()
  const fallback = parseFilenameFallback(fallbackFilename)
  let infoTitle = ''
  let infoAuthors: string[] = []
  let infoYear: number | null = null
  let pageTitle = ''
  let pageAuthors: string[] = []
  let detectedArxiv: string | null = fallback.arxiv
  let detectedDoi: string | null = null
  let detectedYear: number | null = null

  try {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
    const doc = await pdfjs.getDocument({
      data: new Uint8Array(bytes),
      standardFontDataUrl: `${pdfAssets}/standard_fonts/`,
      cMapUrl: `${pdfAssets}/cmaps/`,
      cMapPacked: true,
      isEvalSupported: false,
      useSystemFonts: false,
    }).promise
    try {
      signal.throwIfAborted()
      const meta = await doc.getMetadata().catch(() => null)
      const info = (meta?.info ?? {}) as Record<string, unknown>
      const rawTitle = typeof info.Title === 'string' ? info.Title.replace(/\s+/g, ' ').trim() : ''
      if (rawTitle.length >= 6 && !JUNK_PDF_TITLE_RE.test(rawTitle)) infoTitle = rawTitle
      const rawAuthor = typeof info.Author === 'string' ? info.Author.trim() : ''
      if (rawAuthor && !/^(?:unknown|author|user|latex)$/i.test(rawAuthor)) {
        infoAuthors = rawAuthor
          .split(/\s*(?:;|,|\band\b)\s*/i)
          .map(s => s.trim())
          .filter(s => s.length >= 2)
      }
      const dateMatch = /(?:D:)?(199\d|20[0-3]\d)/.exec(String(info.CreationDate ?? ''))
      if (dateMatch) infoYear = Number(dateMatch[1])

      if (doc.numPages >= 1) {
        const page = await doc.getPage(1)
        const viewport = page.getViewport({ scale: 1 })
        const content = await page.getTextContent()
        type LineBucket = { y: number; maxFont: number; parts: { x: number; str: string }[] }
        const buckets: LineBucket[] = []
        for (const item of content.items) {
          if (!('str' in item)) continue
          const str = item.str.trim()
          if (!str) continue
          const tr = item.transform as number[]
          const x = Number(tr[4] ?? 0)
          const y = Number(tr[5] ?? 0)
          const fontH = Math.hypot(Number(tr[0] ?? 0), Number(tr[1] ?? 0)) || Math.abs(Number(tr[3] ?? 0))
          let bucket = buckets.find(b => Math.abs(b.y - y) <= 3.5)
          if (!bucket) {
            bucket = { y, maxFont: fontH, parts: [] }
            buckets.push(bucket)
          }
          bucket.maxFont = Math.max(bucket.maxFont, fontH)
          bucket.parts.push({ x, str })
        }
        buckets.sort((a, b) => b.y - a.y)
        const lines = buckets.map(b => ({
          y: b.y,
          maxFont: b.maxFont,
          text: b.parts.sort((p, q) => p.x - q.x).map(p => p.str).join(' ').replace(/\s+/g, ' ').trim(),
        })).filter(l => l.text.length > 0)

        const fullPageText = lines.map(l => l.text).join('\n')
        const arxivHit = /arXiv:\s*(\d{4}\.\d{4,5}(?:v\d+)?)/i.exec(fullPageText)
        if (arxivHit) detectedArxiv = normalizeArxiv(arxivHit[1]!) ?? detectedArxiv
        const doiHit = /\b(10\.\d{4,9}\/[-._;()/:A-Z0-9]+)\b/i.exec(fullPageText)
        if (doiHit) detectedDoi = normalizeDoi(doiHit[1]!.replace(/[.,;)\]]+$/, ''))
        const currentYear = new Date().getFullYear()
        for (const ym of fullPageText.matchAll(/\b(20[0-3]\d|199\d)\b/g)) {
          const y = Number(ym[1])
          if (y >= 1990 && y <= currentYear) {
            detectedYear = y
            break
          }
        }

        const topCutoff = viewport.height * 0.45
        const topCandidates = lines.filter(
          l => l.y >= topCutoff && l.text.length >= 6 && !HEADER_SKIP_RE.test(l.text),
        )
        if (topCandidates.length > 0) {
          const peakFont = Math.max(...topCandidates.map(l => l.maxFont))
          const firstIdx = lines.findIndex(
            l => l.y >= topCutoff && l.maxFont >= peakFont * 0.9 && !HEADER_SKIP_RE.test(l.text) && l.text.length >= 4,
          )
          if (firstIdx >= 0) {
            const titleLines = [lines[firstIdx]!.text]
            let cursor = firstIdx + 1
            while (cursor < lines.length && titleLines.length < 4) {
              const nxt = lines[cursor]!
              if (nxt.maxFont < peakFont * 0.86 || /^abstract\b/i.test(nxt.text)) break
              titleLines.push(nxt.text)
              cursor += 1
            }
            pageTitle = titleLines.join(' ').replace(/-\s+/g, '').replace(/\s+/g, ' ').trim()
            if (cursor < lines.length && !/^abstract\b/i.test(lines[cursor]!.text)) {
              const authorLine = lines[cursor]!.text.replace(/[\d*†‡§✉]+/g, ' ').replace(/\s+/g, ' ').trim()
              if (authorLine.length >= 3 && authorLine.length <= 180 && !/@|university|institute|department/i.test(authorLine)) {
                pageAuthors = authorLine
                  .split(/\s*(?:,|;|\band\b)\s*/i)
                  .map(s => s.trim())
                  .filter(s => s.length >= 2 && s.split(/\s+/).length <= 5)
              }
            }
          }
        }
      }
    } finally {
      await doc.destroy()
    }
  } catch (err) {
    signal.throwIfAborted()
    void err
  }

  const arxivYear = inferYearFromArxivId(detectedArxiv)
  return {
    title: infoTitle || pageTitle || fallback.title,
    authors: infoAuthors.length > 0 ? infoAuthors : pageAuthors.length > 0 ? pageAuthors : fallback.authors,
    year: arxivYear ?? fallback.year ?? infoYear ?? detectedYear,
    doi: detectedDoi,
    arxiv: detectedArxiv,
  }
}

function resolveImportTopicId(ws: WerdenWorkspaceService, requested?: string): string {
  const activeTopics = ws.snapshot().topics
  if (requested?.trim() && activeTopics.some(t => t.id === requested.trim())) {
    return requested.trim()
  }
  if (activeTopics.length > 0) return activeTopics[0]!.id
  const allTopics = ws.snapshot(undefined, true).topics
  if (allTopics.length > 0) return allTopics[0]!.id
  const fallbackTopic = ws.upsertTopic({
    id: 'topic-library-inbox',
    slug: 'library-inbox',
    title: '文献收件箱',
    phase: 'surveying',
    updatedAt: Date.now(),
  })
  return fallbackTopic.id
}

export interface PaperImporterDeps {
  readonly ws: WerdenWorkspaceService
  readonly options?: (FulltextOptions & SearchOptions) | undefined
  readonly onPdfReady?: ((paperId: string) => void) | undefined
  readonly getAutoStatus?: (() => AutoOrganizeStatus) | undefined
}

export function createPaperImporter(deps: PaperImporterDeps): PaperImportProvider {
  return {
    async importPapers(request: PaperImportRequest, signal: AbortSignal): Promise<PaperImportResponse> {
      signal.throwIfAborted()
      const topicId = resolveImportTopicId(deps.ws, request.topicId)
      const results: PaperImportItemResult[] = []
      let importedCount = 0
      let pdfSavedCount = 0

      for (const file of request.files ?? []) {
        signal.throwIfAborted()
        const item = await importSingleUploadedFile(deps, topicId, file, signal)
        results.push(item)
        if (item.ok) importedCount += 1
        if (item.hasPdf) pdfSavedCount += 1
      }

      for (const rawId of request.identifiers ?? []) {
        signal.throwIfAborted()
        const trimmed = rawId.trim()
        if (!trimmed) continue
        const item = await importSingleIdentifier(deps, topicId, trimmed, signal)
        results.push(item)
        if (item.ok) importedCount += 1
        if (item.hasPdf) pdfSavedCount += 1
      }

      return {
        importedCount,
        pdfSavedCount,
        results,
        ...(deps.getAutoStatus ? { autoOrganize: deps.getAutoStatus() } : {}),
      }
    },
  }
}

async function importSingleUploadedFile(
  deps: PaperImporterDeps,
  topicId: string,
  file: PaperImportFilePayload,
  signal: AbortSignal,
): Promise<PaperImportItemResult> {
  const label = file.filename?.trim() || 'upload.pdf'
  try {
    const cleanedB64 = (file.pdfBase64 ?? '').replace(/^data:application\/pdf;base64,/i, '').trim()
    if (!cleanedB64) {
      return { input: label, ok: false, hasPdf: false, error: '上传的 PDF 内容为空' }
    }
    const bytes = Buffer.from(cleanedB64, 'base64')
    if (bytes.byteLength === 0) {
      return { input: label, ok: false, hasPdf: false, error: '无法解码 Base64 PDF 数据' }
    }
    if (bytes.byteLength > maxHttpUploadPdfBytes) {
      return { input: label, ok: false, hasPdf: false, error: '单次网页上传 PDF 上限为 64MB，超大文件请放入本地导入目录' }
    }
    if (!bytes.subarray(0, 1024).includes('%PDF-')) {
      return { input: label, ok: false, hasPdf: false, error: '文件缺少有效 PDF 标头 (%PDF-)' }
    }

    const extracted = await extractPdfFrontmatter(bytes, label, signal)
    const sha256 = hash(bytes)
    const arxiv = normalizeArxiv(file.arxiv ?? extracted.arxiv)
    const doi = normalizeDoi(file.doi ?? extracted.doi)
    const title = file.title?.trim() || extracted.title
    const authors = file.authors ? [...file.authors] : extracted.authors
    const year = file.year !== undefined ? file.year : extracted.year

    const candidate: Candidate = arxiv
      ? { source: 'arxiv', sourceId: arxiv, title, authors, year, doi, arxiv, pmid: null, url: `https://arxiv.org/abs/${arxiv}` }
      : doi
        ? { source: 'crossref', sourceId: doi, title, authors, year, doi, arxiv: null, pmid: null, url: `https://doi.org/${doi}` }
        : { source: 'openalex', sourceId: `local-pdf:${sha256}`, title, authors, year, doi: null, arxiv: null, pmid: null, url: '' }

    const paper = deps.ws.paperCatalog.import(candidate, topicId)
    const dir = await paperDirectory(deps.ws, paper.paperId)
    await saveUploadedPdf(deps.ws, dir, bytes, signal)
    deps.onPdfReady?.(paper.paperId)
    return { input: label, ok: true, paperId: paper.paperId, title: paper.title, hasPdf: true }
  } catch (err) {
    signal.throwIfAborted()
    return { input: label, ok: false, hasPdf: false, error: err instanceof Error ? err.message : String(err) }
  }
}

async function importSingleIdentifier(
  deps: PaperImporterDeps,
  topicId: string,
  identifier: string,
  signal: AbortSignal,
): Promise<PaperImportItemResult> {
  try {
    const found = await lookupIdentifier(identifier, signal, deps.options ?? {})
    if (!found.paper) {
      return { input: identifier, ok: false, hasPdf: false, error: found.reason || '未找到匹配的文献题录' }
    }
    const paper = deps.ws.paperCatalog.import(found.paper, topicId)
    const arxiv = normalizeArxiv(paper.arxiv)
    let hasPdf = false
    let pdfError: string | undefined
    const dir = await paperDirectory(deps.ws, paper.paperId)
    if (arxiv) {
      try {
        await acquirePdf(deps.ws, dir, arxiv, undefined, deps.options ?? {}, signal)
        hasPdf = true
        deps.onPdfReady?.(paper.paperId)
      } catch (err) {
        signal.throwIfAborted()
        pdfError = err instanceof Error ? err.message : String(err)
      }
    }
    return {
      input: identifier,
      ok: true,
      paperId: paper.paperId,
      title: paper.title,
      hasPdf,
      ...(pdfError ? { error: `题录已入库，但自动下载 PDF 暂未成功：${pdfError}` } : {}),
    }
  } catch (err) {
    signal.throwIfAborted()
    return { input: identifier, ok: false, hasPdf: false, error: err instanceof Error ? err.message : String(err) }
  }
}
