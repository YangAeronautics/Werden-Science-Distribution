import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, open, realpath } from 'node:fs/promises'
import type { ServerResponse } from 'node:http'
import { isAbsolute, join, relative, sep } from 'node:path'
import type { WerdenWorkspaceService } from '@werden-science/dsh-workspace'

/** Matches the workspace byte preview cap so a paper does not get a larger silent read. */
export const PAPER_PDF_BYTE_LIMIT = 32 * 1024 * 1024

export class PaperPdfRouteError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'PaperPdfRouteError'
  }
}

const PDF_HEADER = Buffer.from('%PDF-')

function pdfDisposition(title: string, paperId: string, download: boolean) {
  const safeStem = (value: string) => value.replace(/^[. ]+|[. ]+$/g, '')
  const usable = (value: string) => value && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(value)
  const normalized = title.toWellFormed().normalize('NFKC')
    .replace(/[<>:"/\\|?*\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ')
  // Limit UTF-8 bytes (not UTF-16 units), leaving room for the extension.
  const chars: string[] = []
  let length = 0
  for (const char of safeStem(normalized).replace(/\.pdf$/i, '')) {
    length += Buffer.byteLength(char)
    if (length > 180) break
    chars.push(char)
  }
  const stem = safeStem(chars.join(''))
  const base = usable(stem) ? stem : `paper-${paperId}`
  const fallback = safeStem(base.replace(/[^A-Za-z0-9 ._-]/g, ''))
  const ascii = usable(fallback) ? fallback : `paper-${paperId}`
  const encoded = encodeURIComponent(`${base}.pdf`).replace(/['()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)
  return `${download ? 'attachment' : 'inline'}; filename="${ascii}.pdf"; filename*=UTF-8''${encoded}`
}

function decodePaperId(raw: string) {
  let paperId: string
  try {
    paperId = decodeURIComponent(raw)
  } catch (error) {
    if (error instanceof URIError) throw new PaperPdfRouteError(400, 'INVALID_PAPER_ID', '无效的论文标识')
    throw error
  }
  if (!/^[\w-]+$/.test(paperId)) throw new PaperPdfRouteError(400, 'INVALID_PAPER_ID', '无效的论文标识')
  return paperId
}

function canonicalPath(ws: WerdenWorkspaceService, root: string, path: string) {
  const rel = relative(ws.dataRoot, path)
  if (!rel || isAbsolute(rel) || rel === '..' || rel.startsWith(`..${sep}`)) {
    throw new PaperPdfRouteError(403, 'FORBIDDEN_PATH', '全文 PDF 不在数据根目录内')
  }
  return join(root, rel)
}

async function inspect(target: string) {
  const stat = await lstat(target)
  if (!stat.isFile() || relative(target, await realpath(target)) !== '') {
    throw new PaperPdfRouteError(403, 'FORBIDDEN_PATH', '全文 PDF 必须是数据根内的普通文件')
  }
  return stat
}

async function locateStoredPdf(ws: WerdenWorkspaceService, root: string, paperId: string) {
  if (typeof ws.pathFor !== 'function') throw new PaperPdfRouteError(503, 'PDF_STORE_UNAVAILABLE', '全文存储未就绪')
  for (const key of ['librarySourcePapers', 'libraryPapers'] as const) {
    const target = canonicalPath(ws, root, join(ws.pathFor(key), paperId, 'source.pdf'))
    try {
      const before = await inspect(target)
      const handle = await open(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
      return { key, target, before, handle }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'ENOENT' || code === 'ENOTDIR') continue
      if (code === 'ELOOP' || code === 'EPERM' || code === 'EACCES') {
        throw new PaperPdfRouteError(403, 'FORBIDDEN_PATH', '全文 PDF 不能是符号链接')
      }
      throw error
    }
  }
  return undefined
}

/** Stream the paper's immutable source PDF. Does not follow symlinks or leave the data root. */
export async function servePaperPdf(
  ws: WerdenWorkspaceService,
  rawPaperId: string,
  res: ServerResponse,
  signal: AbortSignal,
  download = false,
) {
  if (!ws.paperCatalog) throw new PaperPdfRouteError(503, 'PDF_STORE_UNAVAILABLE', '全文存储未就绪')
  const paperId = decodePaperId(rawPaperId)
  signal.throwIfAborted()
  const paper = ws.paperCatalog.get(paperId)
  if (!paper) throw new PaperPdfRouteError(404, 'PAPER_NOT_FOUND', `未找到论文：${paperId}`)
  const root = await realpath(ws.dataRoot)
  const located = await locateStoredPdf(ws, root, paperId)
  if (located === undefined) throw new PaperPdfRouteError(404, 'PDF_NOT_AVAILABLE', '这篇论文还没有全文 PDF')
  const { key, target, before, handle } = located
  try {
    signal.throwIfAborted()
    const stat = await handle.stat()
    if (!stat.isFile() || before.dev !== stat.dev || before.ino !== stat.ino || relative(target, await realpath(target)) !== '') {
      throw new PaperPdfRouteError(403, 'FORBIDDEN_PATH', '全文 PDF 路径在打开时发生变化')
    }
    if (stat.nlink !== 1 && key !== 'librarySourcePapers') {
      throw new PaperPdfRouteError(403, 'FORBIDDEN_PATH', '旧版 PDF 不支持硬链接')
    }
    if (stat.size > PAPER_PDF_BYTE_LIMIT) {
      throw new PaperPdfRouteError(413, 'PDF_TOO_LARGE', '这份 PDF 超过 32 MB，舞台里放不下')
    }
    if (stat.size < PDF_HEADER.length) throw new PaperPdfRouteError(415, 'PDF_INVALID', '文件不是可打开的 PDF')
    const bytes = Buffer.alloc(stat.size)
    let pos = 0
    while (pos < bytes.length) {
      signal.throwIfAborted()
      const { bytesRead } = await handle.read(bytes, pos, bytes.length - pos, pos)
      if (bytesRead === 0) break
      pos += bytesRead
    }
    if (pos !== bytes.length || !bytes.subarray(0, PDF_HEADER.length).equals(PDF_HEADER)) {
      throw new PaperPdfRouteError(415, 'PDF_INVALID', '文件不是可打开的 PDF')
    }
    signal.throwIfAborted()
    if (stat.nlink !== 1) {
      const digest = createHash('sha256').update(bytes).digest('hex')
      const blob = canonicalPath(ws, root, join(ws.pathFor('libraryBlobs'), digest))
      const stored = await inspect(blob).catch(error => {
        if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) return null
        throw error
      })
      if (!stored?.isFile() || stored.dev !== stat.dev || stored.ino !== stat.ino) {
        throw new PaperPdfRouteError(403, 'FORBIDDEN_PATH', 'PDF 硬链接未绑定到数据仓中的摘要文件')
      }
    }
    signal.throwIfAborted()
    if (res.destroyed || res.writableEnded) return
    res.writeHead(200, {
      'Content-Type': 'application/pdf',
      'Content-Length': String(bytes.length),
      'Content-Disposition': pdfDisposition(paper.title, paperId, download),
      'Cache-Control': 'private, no-store, no-transform',
      'X-Content-Type-Options': 'nosniff',
    }).end(bytes)
  } finally {
    await handle.close()
  }
}
