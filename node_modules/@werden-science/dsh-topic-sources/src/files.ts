import { createRequire } from 'node:module'
import { dirname, extname, join } from 'node:path'
import type { IntakeFragment, IntakePreview } from '@werden-science/dsh-contracts'
import { check, hash, fault, sanitize } from './common.ts'
import { appendParts, interleave, page, previewParts, type FragmentSet, type Selection } from './fragments.ts'
import { readBytes, type Inventory } from './inventory.ts'

type Entry = Inventory['files'][number]
const MAX_PAGES = 100
const MAX_FILES_PER_SOURCE = 24
const MAX_BYTES_PER_SOURCE = 24 * 1024 * 1024

/** Bytes only; no URL, worker fetch, scripts, attachments, OCR or cloud fallback. */
async function pdf(bytes: Uint8Array, signal: AbortSignal, emit: (n: number, value: string) => boolean) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  signal.throwIfAborted()
  const assets = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'))
  const loading = getDocument({
    data: bytes, isEvalSupported: false, useWorkerFetch: false, useWasm: false, useSystemFonts: false,
    disableFontFace: true, enableXfa: false, verbosity: 0, stopAtErrors: true,
    cMapUrl: join(assets, 'cmaps') + '/', cMapPacked: true, standardFontDataUrl: join(assets, 'standard_fonts') + '/',
  })
  let close: Promise<void> | undefined
  const stop = () => { close = loading.destroy(); void close.catch(() => undefined) }
  signal.addEventListener('abort', stop, { once: true })
  try {
    const document = await loading.promise
    let emptyPages = 0
    for (let n = 1; n <= Math.min(MAX_PAGES, document.numPages); n++) {
      signal.throwIfAborted()
      const sheet = await document.getPage(n)
      const content = await sheet.getTextContent()
      const text = content.items.map(item => 'str' in item ? item.str + (item.hasEOL ? '\n' : '') : '').join('')
      sheet.cleanup()
      signal.throwIfAborted()
      if (!text.trim()) emptyPages++
      if (!emit(n, sanitize(text))) return 'SOURCE_TRUNCATED'
    }
    if (document.numPages > MAX_PAGES) return 'SOURCE_TRUNCATED'
    return emptyPages === document.numPages ? 'PDF_NO_TEXT' : emptyPages ? 'PDF_PARTIAL_TEXT' : undefined
  } finally {
    signal.removeEventListener('abort', stop)
    await (close ?? loading.destroy())
  }
}

async function extract(sourceId: string, entry: Entry, signal: AbortSignal): Promise<FragmentSet> {
  const { file } = entry
  const fragments: IntakeFragment[] = []
  if (!file.readable) return { fragments, reason: file.reason ?? 'UNSUPPORTED_FILE' }
  const bytes = await readBytes(entry, signal)
  const common = { sourceId, revision: file.revision, fileId: file.id }
  const isPdf = extname(file.name).toLowerCase() === '.pdf'
  try {
    if (isPdf) {
      const issue = await pdf(bytes, signal, (n, text) => appendParts(fragments, {
        ...common, page: n, label: `${file.name} · 第 ${n} 页`,
      }, n, text))
      if (issue) return { fragments, reason: issue }
    } else {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
      if (/[\u0000-\u0008\u000b\u000e-\u001f]/.test(text)) return { fragments, reason: 'UNSUPPORTED_BINARY' }
      // Keep original line numbers even when removing multiline secrets.
      let inKey = false, line = 0
      for (const match of text.matchAll(/[^\r\n]*(?:\r\n?|\n|$)/g)) {
        line++
        if (line > 100_000) return { fragments, reason: 'SOURCE_TRUNCATED' }
        const raw = match[0].replace(/[\r\n]+$/, '')
        if (/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(raw)) inKey = true
        if (inKey) {
          if (/-----END [A-Z0-9 ]*PRIVATE KEY-----/.test(raw)) inKey = false
          continue
        }
        if (raw.trim() && !appendParts(fragments, {
          ...common, line, label: `${file.name} · 第 ${line} 行`,
        }, line, sanitize(raw))) return { fragments, reason: 'SOURCE_TRUNCATED' }
      }
    }
    return fragments.length ? { fragments } : { fragments, reason: 'NO_TEXT' }
  } catch (error) {
    check(error, signal)
    return { fragments: [], reason: isPdf ? 'PDF_READ_FAILED' : 'UNSUPPORTED_BINARY' }
  }
}

export async function previewFolder(inventory: Inventory, input: Selection, signal: AbortSignal): Promise<IntakePreview> {
  const { record, files } = inventory
  if (input.fileId !== undefined) {
    const entry = files.find(e => e.file.id === input.fileId)
    if (!entry) throw fault('SOURCE_CHANGED')
    return previewParts(record, input, await extract(record.ref.id, entry, signal))
  }
  if (input.fragmentId !== undefined) throw fault('SOURCE_CHANGED')
  const { items, ...rest } = page(files, hash('files', record.ref.id, record.ref.revision), 60, input.cursor)
  const issue = inventory.reason ?? files.find(e => !e.file.readable)?.file.reason ?? null
  return { fragments: [], files: items.map(e => e.file), ...rest, degraded: !!issue, reason: issue }
}

export async function collectFolder(inventory: Inventory, excluded: Set<string>, signal: AbortSignal): Promise<FragmentSet> {
  let remaining = MAX_BYTES_PER_SOURCE, count = 0, issue = inventory.reason
  const groups: IntakeFragment[][] = []
  for (const entry of inventory.files) {
    signal.throwIfAborted()
    if (excluded.has(entry.file.id)) continue
    if (entry.file.readable && (entry.size > remaining || ++count > MAX_FILES_PER_SOURCE)) {
      issue = 'SOURCE_TRUNCATED'
      continue
    }
    if (entry.file.readable) remaining -= entry.size
    const result = await extract(inventory.record.ref.id, entry, signal)
    if (result.fragments.length) groups.push(result.fragments.slice(0, 64))
    issue ||= result.reason ?? (result.fragments.length > 64 ? 'SOURCE_TRUNCATED' : undefined)
  }
  const out = interleave(groups, 96, 32_000)
  issue ||= out.reason ?? (!out.fragments.length ? 'NO_TEXT' : undefined)
  return { fragments: out.fragments, ...(issue ? { reason: issue } : {}) }
}
