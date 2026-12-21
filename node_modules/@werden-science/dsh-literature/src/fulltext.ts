import { randomUUID, createHash } from 'node:crypto'
import {
  link,
  lstat,
  mkdir,
  open,
  realpath,
  unlink,
  writeFile,
} from 'node:fs/promises'
import { basename, isAbsolute, join, relative, sep } from 'node:path'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { WerdenWorkspaceService } from '@werden-science/dsh-workspace'

export class ParseError extends HarnessError {
  constructor(code: string, message: string, cause?: unknown) {
    super(message, code, { cause })
  }
}
export const maxPdf = 128 * 1024 * 1024
export const maxLocalParsePdf = 256 * 1024 * 1024
export const hash = (bytes: Uint8Array) =>
  createHash('sha256').update(bytes).digest('hex')
export const missing = (e: unknown) =>
  (e as NodeJS.ErrnoException)?.code === 'ENOENT'
export async function directory(parent: string, component: string) {
  if (!/^[\w.-]+$/.test(component) || component === '.' || component === '..')
    throw new ParseError('INVALID_PATH', '不安全的目录名')
  const path = join(parent, component)
  await mkdir(path).catch((e) => {
    if (e.code !== 'EEXIST') throw e
  })
  if (!(await lstat(path)).isDirectory() || (await realpath(path)) !== path)
    throw new ParseError('INVALID_PATH', '拒绝跟随目录链接')
  return path
}
export async function assetDirectory(ws: WerdenWorkspaceService, key: Parameters<typeof ws.pathFor>[0], ...components: string[]) {
  let parent = await realpath(ws.dataRoot)
  const rel = relative(ws.dataRoot, ws.pathFor(key))
  if (!rel || isAbsolute(rel) || rel.split(sep).includes('..'))
    throw new ParseError('INVALID_PATH', '文献库不在数据根内')
  for (const part of [...rel.split(sep), ...components]) parent = await directory(parent, part)
  return parent
}
export async function paperDirectory(ws: WerdenWorkspaceService, id: string) {
  const dir = await assetDirectory(ws, 'librarySourcePapers', id)
  for (const candidate of [dir, join(ws.pathFor('libraryPapers'), id)]) {
    try {
      const pdf = join(candidate, 'source.pdf')
      if (!(await lstat(pdf)).isFile() || await realpath(pdf) !== pdf) throw new ParseError('INVALID_PATH', '拒绝非普通 PDF 文件')
      return candidate
    } catch (e) { if (!missing(e)) throw e }
  }
  return dir
}
export async function readFigureImage(ws: WerdenWorkspaceService, id: string, parseId: string, name: string, signal: AbortSignal) {
  if (![id, parseId].every(part => /^[\w-]+$/.test(part)) || !/^[\w-]+\.(?:png|jpe?g|webp)$/i.test(name)) throw new ParseError('INVALID_PATH', '不安全的切图路径')
  try {
    return await boundedFile(join(ws.pathFor('libraryDerived'), id, 'parse', parseId, 'figures', name), 16 * 1024 * 1024, signal)
  } catch (e) { if (!missing(e)) throw e }
  return boundedFile(join(ws.pathFor('libraryPapers'), id, 'parse', parseId, 'images', name), 16 * 1024 * 1024, signal)
}

/** Publish complete bytes atomically. Concurrent writers can only reuse an identical regular file. */
export async function storeBlob(pool: string, bytes: Buffer, digest: string, signal: AbortSignal) {
  const tmp = join(pool, `.${randomUUID()}.tmp`), blob = join(pool, digest)
  try {
    await writeFile(tmp, bytes, { flag: 'wx', signal })
    signal.throwIfAborted()
    try { await link(tmp, blob) } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      if (!(await boundedFile(blob, bytes.length, signal)).equals(bytes)) throw new ParseError('SOURCE_CONFLICT', '共享文件与摘要不一致')
    }
    return blob
  } finally {
    await unlink(tmp).catch(error => { if (!missing(error)) throw error })
  }
}
export async function linkSource(blob: string, target: string, bytes: Buffer, signal: AbortSignal) {
  signal.throwIfAborted()
  try { await link(blob, target) } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    if (!(await boundedFile(target, bytes.length, signal)).equals(bytes)) throw new ParseError('SOURCE_CONFLICT', '不能替换已入库的不同文件')
  }
}
export async function boundedFile(
  path: string,
  limit: number,
  signal: AbortSignal,
) {
  signal.throwIfAborted()
  if (!(await lstat(path)).isFile() || (await realpath(path)) !== path)
    throw new ParseError('INVALID_PATH', '仅允许普通文件')
  const f = await open(path, 'r')
  try {
    const n = (await f.stat()).size
    if (n > limit) throw new ParseError('FILE_TOO_LARGE', '文件超过大小限制')
    const bytes = Buffer.alloc(n)
    let offset = 0
    while (offset < n) {
      signal.throwIfAborted()
      const { bytesRead } = await f.read(bytes, offset, n - offset, null)
      if (!bytesRead) throw new ParseError('FILE_CHANGED', '读取时文件被修改')
      offset += bytesRead
    }
    signal.throwIfAborted()
    return bytes
  } finally {
    await f.close()
  }
}
export async function boundedBody(
  response: Response,
  limit: number,
  signal: AbortSignal,
) {
  if (!response.ok || !response.body)
    throw new ParseError('HTTP_UNAVAILABLE', `远端响应 ${response.status}`)
  const reader = response.body.getReader(),
    chunks: Uint8Array[] = []
  let size = 0
  try {
    if (Number(response.headers.get('content-length')) > limit)
      throw new ParseError('FILE_TOO_LARGE', '远端文件超过大小限制')
    for (;;) {
      signal.throwIfAborted()
      const { value, done } = await reader.read()
      if (done) break
      size += value.length
      if (size > limit)
        throw new ParseError('FILE_TOO_LARGE', '远端文件超过大小限制')
      chunks.push(value)
    }
  } finally {
    await reader.cancel()
    reader.releaseLock()
  }
  return Buffer.concat(chunks)
}
function validate(bytes: Buffer) {
  if (!bytes.subarray(0, 1024).includes('%PDF-'))
    throw new ParseError('INVALID_PDF', '文件缺少 PDF 标头')
  return bytes
}
export async function sourcePdf(dir: string, signal: AbortSignal, limit = maxPdf) {
  return validate(await boundedFile(join(dir, 'source.pdf'), limit, signal))
}
export interface FulltextOptions {
  fetch?: typeof fetch
  importDirectory?: string
}
function isSafeArxivRedirectTarget(target: URL): boolean {
  return (
    target.protocol === 'https:' &&
    (target.hostname === 'arxiv.org' || target.hostname.endsWith('.arxiv.org'))
  )
}
async function fetchArxivPdfResponse(
  arxiv: string,
  fetchImpl: typeof fetch,
  signal: AbortSignal,
): Promise<Response> {
  let url = `https://arxiv.org/pdf/${arxiv}`
  for (let hop = 0; hop < 4; hop++) {
    const res = await fetchImpl(url, { signal, redirect: 'manual' })
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location')
      await res.body?.cancel().catch(() => undefined)
      if (!location) {
        throw new ParseError('HTTP_UNAVAILABLE', 'arXiv 重定向缺少目标地址')
      }
      const next = new URL(location, url)
      if (!isSafeArxivRedirectTarget(next)) {
        throw new ParseError('INVALID_REDIRECT', '拒绝跨出 arxiv.org 域名的重定向')
      }
      url = next.toString()
      continue
    }
    return res
  }
  throw new ParseError('HTTP_UNAVAILABLE', 'arXiv 重定向次数过多')
}
export async function saveUploadedPdf(
  ws: WerdenWorkspaceService,
  dir: string,
  rawBytes: Uint8Array,
  signal: AbortSignal,
  limit = maxLocalParsePdf,
): Promise<{ bytes: Buffer; sha256: string }> {
  signal.throwIfAborted()
  if (rawBytes.byteLength > limit) {
    throw new ParseError('FILE_TOO_LARGE', '文件超过大小限制')
  }
  const bytes = validate(Buffer.isBuffer(rawBytes) ? rawBytes : Buffer.from(rawBytes))
  const sha256 = hash(bytes)
  let previous: Buffer | undefined
  try {
    previous = await sourcePdf(dir, signal, limit)
  } catch (e) {
    if (!missing(e)) throw e
  }
  if (previous) {
    if (!previous.equals(bytes)) {
      throw new ParseError('SOURCE_CONFLICT', '不能替换已入库的不同 PDF')
    }
    return { bytes: previous, sha256 }
  }
  const blob = await storeBlob(await assetDirectory(ws, 'libraryBlobs'), bytes, sha256, signal)
  await linkSource(blob, join(dir, 'source.pdf'), bytes, signal)
  return { bytes, sha256 }
}
export async function acquirePdf(
  ws: WerdenWorkspaceService,
  dir: string,
  arxiv: string | null,
  filename: string | undefined,
  options: FulltextOptions,
  signal: AbortSignal,
) {
  let previous: Buffer | undefined
  try {
    previous = await sourcePdf(dir, signal, maxLocalParsePdf)
  } catch (e) {
    if (!missing(e)) throw e
  }
  if (previous && !filename) return previous
  let bytes: Buffer
  if (filename) {
    if (
      !options.importDirectory ||
      basename(filename) !== filename ||
      !/^[^<>:"/\\|?*\x00-\x1f]+\.pdf$/i.test(filename)
    )
      throw new ParseError(
        'FULLTEXT_UNAVAILABLE',
        '请将获授权 PDF 放入配置的导入目录或手动上传 source.pdf',
      )
    try {
      bytes = validate(
        await boundedFile(
          join(await realpath(options.importDirectory), filename),
          maxLocalParsePdf,
          signal,
        ),
      )
    } catch (error) {
      signal.throwIfAborted()
      if (error instanceof ParseError) throw error
      throw new ParseError('FULLTEXT_UNAVAILABLE', '无法读取本地 PDF，请检查已授权的导入目录并重新上传', error)
    }
  } else if (
    arxiv &&
    /^(?:\d{4}\.\d{4,5}|[a-z][a-z.-]*\/\d{7})(?:v\d+)?$/i.test(arxiv)
  ) {
    try {
      const res = await fetchArxivPdfResponse(arxiv, options.fetch ?? fetch, signal)
      bytes = validate(await boundedBody(res, maxLocalParsePdf, signal))
    } catch (e) {
      signal.throwIfAborted()
      throw new ParseError(
        'FULLTEXT_UNAVAILABLE',
        '开放全文不可用，请上传有权使用的本地 PDF',
        e,
      )
    }
  } else
    throw new ParseError(
      'FULLTEXT_UNAVAILABLE',
      '无已验证的开放全文通道，请上传有权使用的本地 PDF',
    )
  return (await saveUploadedPdf(ws, dir, bytes, signal, maxLocalParsePdf)).bytes
}
