import { join } from 'node:path'
import type { IngestJob } from '@werden-science/dsh-contracts'
import type { WerdenWorkspaceService } from '@werden-science/dsh-workspace'
import { boundedFile, hash, maxLocalParsePdf, ParseError } from './fulltext.ts'

const maxDocumentBytes = 16 * 1024 * 1024
const chunkSize = 2048

function markdownSegments(bytes: Buffer, signal: AbortSignal) {
  let input: string
  try {
    // Preserve BOM, CRLF and every other UTF-16 offset in the decoded file.
    input = new TextDecoder('utf-8', {fatal:true, ignoreBOM:true}).decode(bytes)
  } catch (error) { throw new ParseError('UPLOAD_INVALID_UTF8', 'Markdown 不是有效的 UTF-8 文本', error) }
  const segments = []
  let byteOffset = 0
  for (let start = 0; start < input.length;) {
    signal.throwIfAborted()
    let end = Math.min(input.length, start + chunkSize)
    if (end < input.length) {
      const lineBreak = start + input.slice(start, end).lastIndexOf('\n')
      if (lineBreak >= start + chunkSize / 2) end = lineBreak + 1
      else if (input.charCodeAt(end - 1) >= 0xd800 && input.charCodeAt(end - 1) <= 0xdbff) end--
    }
    const text = input.slice(start, end)
    const byteEnd = byteOffset + Buffer.byteLength(text, 'utf8')
    segments.push({ start: byteOffset, end: byteEnd, modality: 'text' as const, text })
    byteOffset = byteEnd
    start = end
  }
  return segments
}

export async function parseUpload(ws: WerdenWorkspaceService, job: IngestJob, signal: AbortSignal): Promise<{parseId:string; extractor:string}> {
  signal.throwIfAborted()
  const source = ws.materialIngest.getSource(job.sourceId)
  if (!source || source.sourceKind !== job.sourceKind || source.blobSha256 !== job.sourceSha256) throw new ParseError('UPLOAD_SOURCE_CHANGED', '源登记与任务版本不一致')
  const isDocument = source.sourceKind === 'document' && source.fileExt === '.md'
  const isImage = source.sourceKind === 'image' && ['.png','.jpg','.jpeg'].includes(source.fileExt)
  if (!/^[\w-]+$/.test(source.sourceId) || !(isDocument || isImage)) throw new ParseError('UPLOAD_INVALID_TYPE', '不支持的直传源类型')
  const path = join(ws.pathFor('libraryUploads'), source.sourceId, `source${source.fileExt}`)
  const bytes = await boundedFile(path, isDocument ? maxDocumentBytes : maxLocalParsePdf, signal)
  if (bytes.length !== source.byteSize || hash(bytes) !== job.sourceSha256) throw new ParseError('UPLOAD_SOURCE_CHANGED', '直传文件与登记摘要不一致')
  if (isImage) {
    const magic = source.fileExt === '.png' ? Buffer.from('89504e470d0a1a0a', 'hex') : Buffer.from('ffd8ff','hex')
    if (!bytes.subarray(0, magic.length).equals(magic)) throw new ParseError('UPLOAD_INVALID_TYPE', '图片标头与扩展名不一致')
  }
  const segments = isDocument ? markdownSegments(bytes, signal) : [{ start:0, end:bytes.length, modality:'image' as const, text:source.title }]
  signal.throwIfAborted()
  ws.materialIngest.saveUploadSegments(source.sourceId, job.sourceSha256, segments)
  return {parseId:job.sourceSha256, extractor:isDocument ? 'markdown-utf8' : 'original-image'}
}
