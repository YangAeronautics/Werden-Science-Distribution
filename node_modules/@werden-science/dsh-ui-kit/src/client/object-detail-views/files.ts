import type { ObjectDetail, ObjectDetailFile } from '@werden-science/dsh-contracts'
import type { CitationAnchorItem } from '../registry/ui/citation-mark.tsx'
import { parseDelimited, renderersFor, type DocumentPreviewReader } from '../registry/blocks/agent-ui/research-workbench/document-source.ts'

/** These keys identify embedded bytes only. Never turn them into filesystem requests. */
export function snapshotFiles(detail: ObjectDetail) {
  const { objectId, source, version, draftRevision } = detail
  if (source === 'empty' || (detail.kind === 'survey' && source !== 'version')
    || (source === 'version' ? version < 1 || !detail.versions.includes(version) : version !== 0)) return []
  const scope = `werden:file/object-preview/${objectId}/${source}-${version || draftRevision}/`
  return detail.files.filter(file => {
    if (detail.files.some(other => other !== file && other.address === file.address)) return false
    if (file.address !== scope + file.name || !/^(?:[\w-][\w.-]*\/)*[\w-][\w.-]*$/u.test(file.name)) return false
    if (detail.kind === 'survey' && (file.name !== 'report.md' || file.format !== 'markdown')) return false
    const renderer = renderersFor(file.name)[0]
    if (file.format === 'pdf' || file.format === 'image') return renderer === file.format && !!file.base64 && !/\.svg$/i.test(file.name)
    if (!file.text?.trim()) return false
    switch (file.format) {
      case 'markdown': return renderer === 'markdown'
      case 'csv': case 'tsv': return file.name.toLowerCase().endsWith(`.${file.format}`)
      case 'svg': return /\.svg$/i.test(file.name)
      case 'tex': case 'text': case 'code': case 'json': return renderer === 'text' || renderer === 'code'
      default: return false // Office requires converted PDF bytes, not a raw archive.
    }
  })
}

/** A reader is a capability for exactly one file, without watch, directory or workspace fallback. */
export function snapshotReader(file: ObjectDetailFile): DocumentPreviewReader {
  const version = file.address
  function check(address: string, signal: AbortSignal) {
    signal.throwIfAborted()
    if (address !== file.address) throw new Error('文件不属于所选预览')
  }
  return {
    async stat(address, signal) {
      check(address, signal)
      return { version, kind: 'file', name: file.name, path: file.name }
    },
    async readText(address, offset, signal) {
      check(address, signal)
      if (!file.text || offset !== 1) throw new Error('当前文件没有可读文本')
      return { version, offset, text: file.text, eof: true }
    },
    async readBytes(address, signal) {
      check(address, signal)
      if (file.format === 'svg' && file.text) return { version, data: new TextEncoder().encode(file.text) }
      if ((file.format !== 'image' && file.format !== 'pdf') || !file.base64) throw new Error('当前文件没有可读预览')
      return { version, data: Uint8Array.from(atob(file.base64), char => char.charCodeAt(0)) }
    },
  }
}

/** SheetPreview allocates a rectangular grid. Bound both dimensions, preserve quoted line breaks,
 * and never call a physical line count the number of samples in the dataset. */
export function sheetSample(file: ObjectDetailFile) {
  if (!file.text || (file.format !== 'csv' && file.format !== 'tsv')) return undefined
  const delimiter: ',' | '\t' = file.format === 'csv' ? ',' : '\t'
  const source = file.text
  const limit = Math.min(source.length, 131_072)
  let end = 0, rows = 0, quoted = false
  for (let i = 0; i < limit && rows < 25; i++) {
    const ch = source[i]
    if (ch === '"') quoted = !quoted
    if (!quoted && (ch === '\r' || ch === '\n')) {
      if (ch === '\r' && source[i + 1] === '\n') i++
      end = i + 1
      rows++
    }
  }
  if (rows < 25 && limit === source.length) end = source.length
  if (!end) return undefined
  const parsed = parseDelimited(source.slice(0, end), delimiter)
  if (parsed.failed || !parsed.rows.length) return undefined
  const cropped = parsed.rows.some(row => row.length > 24)
  const text = parsed.rows.map(row => row.slice(0, 24).map(cell => `"${cell.replaceAll('"', '""')}"`).join(delimiter)).join('\n')
  return { text, delimiter, range: `文件第 1–${parsed.rows.length} 条记录（含首行${cropped ? '，仅前 24 列' : ''}）` }
}

const SUB_DIGITS: Readonly<Record<string, string>> = {
  '0': '₀', '1': '₁', '2': '₂', '3': '₃', '4': '₄', '5': '₅', '6': '₆', '7': '₇', '8': '₈', '9': '₉',
  '+': '₊', '-': '₋', '=': '₌', '(': '₍', ')': '₎',
  a: 'ₐ', e: 'ₑ', h: 'ₕ', i: 'ᵢ', j: 'ⱼ', k: 'ₖ', l: 'ₗ', m: 'ₘ', n: 'ₙ', o: 'ₒ', p: 'ₚ', r: 'ᵣ', s: 'ₛ', t: 'ₜ', u: 'ᵤ', v: 'ᵥ', x: 'ₓ',
}
const SUP_DIGITS: Readonly<Record<string, string>> = {
  '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹',
  '+': '⁺', '-': '⁻', '=': '⁼', '(': '⁽', ')': '⁾', n: 'ⁿ', i: 'ⁱ',
}
const GREEK_TEX: Readonly<Record<string, string>> = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', theta: 'θ', lambda: 'λ', mu: 'μ',
  pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', phi: 'φ', omega: 'ω',
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Pi: 'Π', Sigma: 'Σ', Phi: 'Φ', Omega: 'Ω',
  times: '×', pm: '±', approx: '≈', leq: '≤', geq: '≥', to: '→', infty: '∞',
}

/** Normalize lightweight inline LaTeX in paper titles (e.g. `H$_2$O` -> `H₂O`) for crisp plain-text display. */
export function formatScholarlyTitle(raw: string): string {
  if (!raw.includes('$')) return raw
  return raw.replace(/\$([^$\n]{1,64})\$/g, (_full, expr: string) => {
    let out = expr.trim()
      .replace(/\\(?:mathrm|text|textrm|mathbf|mathit)\{([^{}]+)\}/g, '$1')
      .replace(/\\([A-Za-z]+)/g, (m, cmd: string) => GREEK_TEX[cmd] ?? m)
    out = out.replace(/_\{([^{}]+)\}|_([0-9a-zA-Z+\-])/g, (m, g1?: string, g2?: string) => {
      const s = g1 ?? g2 ?? ''
      return [...s].every(ch => ch in SUB_DIGITS) ? [...s].map(ch => SUB_DIGITS[ch]!).join('') : m
    })
    out = out.replace(/\^\{([^{}]+)\}|\^([0-9ni+\-])/g, (m, g1?: string, g2?: string) => {
      const s = g1 ?? g2 ?? ''
      return [...s].every(ch => ch in SUP_DIGITS) ? [...s].map(ch => SUP_DIGITS[ch]!).join('') : m
    })
    return out
  })
}

export function citationIndex(detail: ObjectDetail) {
  const citations: Record<string, CitationAnchorItem> = Object.create(null)
  const titles = new Map<string, string>()
  const refByPaper = new Map((detail.paperRefs ?? []).map(ref => [ref.paperId, ref]))
  const numbers = new Map<string, number>()
  for (const a of detail.anchors) {
    if (!/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(a.id) || a.address !== `werden:anchor/${a.id}`
      || !a.parseId || !a.paperId || !a.quote?.trim() || citations[a.id]) continue
    const ref = refByPaper.get(a.paperId)
    if (a.paperTitle) titles.set(a.paperId, formatScholarlyTitle(a.paperTitle))
    const authorsYear = [
      ref?.authors?.length ? ref.authors.slice(0, 2).join(', ') + (ref.authors.length > 2 ? ' et al.' : '') : '',
      ref?.year ? String(ref.year) : '',
    ].filter(Boolean).join(', ')
    if (!numbers.has(a.paperId)) numbers.set(a.paperId, numbers.size + 1)
    citations[a.id] = { id: a.id, index: numbers.get(a.paperId)!, address: a.address, paperTitle: formatScholarlyTitle(a.paperTitle || ref?.title || a.paperId),
      state: a.readDepth === 'abstract_only' ? 'abstract_only' : 'located',
      precision: a.precision === 'bbox' ? 'block' : a.precision === 'page' ? 'page' : 'text-only',
      quote: a.quote,
      ...(authorsYear ? { authorsYear } : {}),
      ...(a.page !== null && a.page > 0 && { page: a.page }) }
  }
  for (const ref of detail.paperRefs ?? []) if (ref.title) titles.set(ref.paperId, formatScholarlyTitle(ref.title))
  return { citations, titles }
}
