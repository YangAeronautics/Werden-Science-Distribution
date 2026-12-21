import { lstat, readdir } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import type { WerdenWorkspaceService } from '@werden-science/dsh-workspace'
import { publishPaper } from './catalog.ts'
import { assetDirectory, boundedFile, hash, linkSource, maxLocalParsePdf, ParseError, storeBlob } from './fulltext.ts'

const kinds: Readonly<Record<string, 'paper' | 'image' | 'document'>> = {
  '.pdf': 'paper', '.png': 'image', '.jpg': 'image', '.jpeg': 'image', '.md': 'document',
}

// Only the ledger is authoritative. This per-workspace cache avoids rereading unchanged
// inputs between periodic scans. A restart recomputes digests and checks the ledger.
const scanned = new WeakMap<WerdenWorkspaceService, Map<string, { stamp: string; digest: string }>>()
async function fileStamp(path: string) {
  const st = await lstat(path, { bigint: true })
  return `${st.dev}:${st.ino}:${st.size}:${st.mtimeNs}:${st.ctimeNs}`
}

/** The inbox is user-owned. Copy into the blob pool before linking an immutable source. */
export async function scanInbox(ws: WerdenWorkspaceService, signal: AbortSignal) {
  signal.throwIfAborted()
  const inbox = await assetDirectory(ws, 'libraryInbox')
  const known = new Set(ws.materialIngest.list().map(job => job.sourceSha256))
  const result = { imported: 0, skipped: 0, errors: [] as { filename: string; code: string; message: string }[] }
  const entries = await readdir(inbox, { withFileTypes: true })
  const previous = scanned.get(ws)
  const cache = new Map<string, { stamp: string; digest: string }>()
  scanned.set(ws, cache)
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    signal.throwIfAborted()
    const filename = entry.name, fileExt = extname(filename).toLowerCase(), sourceKind = kinds[fileExt]
    if (!entry.isFile() || !sourceKind || filename.startsWith('.')) { result.skipped++; continue }
    try {
      const path = join(inbox, filename)
      const stamp = await fileStamp(path)
      const cached = previous?.get(filename)
      if (cached?.stamp === stamp && known.has(cached.digest)) {
        cache.set(filename, cached)
        result.skipped++
        continue
      }
      const bytes = await boundedFile(path, maxLocalParsePdf, signal)
      if (await fileStamp(path) !== stamp) throw new ParseError('FILE_CHANGED', '导入期间文件发生了变化')
      const blobSha256 = hash(bytes)
      if (sourceKind === 'paper' && !bytes.subarray(0, 1024).includes('%PDF-')) throw new ParseError('INVALID_PDF', '文件缺少 PDF 标头')
      cache.set(filename, {stamp, digest: blobSha256})
      if (known.has(blobSha256)) { result.skipped++; continue }
      const title = basename(filename, extname(filename))
      const blob = await storeBlob(await assetDirectory(ws, 'libraryBlobs'), bytes, blobSha256, signal)
      // Content-derived upload identities let a retry recover filesystem publication before enqueue.
      // UUIDv8 with digest payload. The full digest remains the deduplication key.
      let sourceId = `${blobSha256.slice(0,8)}-${blobSha256.slice(8,12)}-8${blobSha256.slice(13,16)}-${((parseInt(blobSha256[16]!, 16) & 3) | 8).toString(16)}${blobSha256.slice(17,20)}-${blobSha256.slice(20,32)}`
      let dir: string
      if (sourceKind === 'paper') {
        const paper = ws.paperCatalog.importInbox(blobSha256, title)
        sourceId = paper.paperId
        const publication = publishPaper(ws, paper)
        if (publication.degraded) throw new ParseError('METADATA_WRITE_FAILED', publication.reason)
        dir = await assetDirectory(ws, 'librarySourcePapers', sourceId)
      } else {
        dir = await assetDirectory(ws, 'libraryUploads', sourceId)
      }
      await linkSource(blob, join(dir, `source${fileExt}`), bytes, signal)
      signal.throwIfAborted()
      ws.materialIngest.enqueue({ sourceId, sourceKind, blobSha256, fileExt, byteSize: bytes.length, title })
      known.add(blobSha256)
      result.imported++
    } catch (error) {
      signal.throwIfAborted()
      result.errors.push({ filename, code: (error as NodeJS.ErrnoException)?.code || 'INBOX_IMPORT_FAILED', message: error instanceof Error ? error.message : String(error) })
    }
  }
  return result
}
