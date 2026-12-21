/** UTF-16 [start, end) in the original source. Multiple IDs can share one marker. */
export interface CitationOccurrence {
  readonly anchorId: string
  readonly start: number
  readonly end: number
  readonly line: number
}

const marker = '[[cite:'
const limit = 1024
const maxGroup = 4096

/** Keep empty entries so document validation can reject malformed groups. */
export function citationIds(group: string): string[] {
  return group.split(',').map(id => id.trim().replace(/^werden:anchor\//iu, ''))
}

/** Read explicit citations only, never interpreting code, math or link examples as evidence.
 * Bounds apply to individual groups and total occurrences; callers must handle either flag.
 */
export function parseObjectCitations(text: string) {
  const occurrences: CitationOccurrence[] = []
  let truncated = false, malformed = false, line = 0, offset = 0, fence = '', math = '', code = ''
  for (const chunk of text.matchAll(/[^\r\n]*(?:\r\n?|\n|$)/gu)) {
    if (!chunk[0]) break
    const raw = chunk[0].replace(/[\r\n]+$/, '')
    line++
    offset = chunk.index
    const block = /^(?:\s*>\s*)* {0,3}(`{3,}|~{3,})(.*)$/.exec(raw)
    if (fence) {
      if (block?.[1]?.startsWith(fence) && !block[2]?.trim()) fence = ''
      continue
    }
    if (block && !math && !code) { fence = block[1]!; continue }
    if (/^(?: {4}|\t)/.test(raw) && !math && !code) continue
    // Compute the muted spans first: Markdown link labels can themselves contain brackets.
    const brackets: number[] = []
    const muted = new Uint8Array(raw.length)
    for (let i = 0; i < raw.length;) {
      if (code) {
        const close = raw.indexOf(code, i)
        const next = close < 0 ? raw.length : close + code.length
        muted.fill(1, i, next)
        if (close >= 0) code = ''
        i = next
        continue
      }
      if (math) {
        const end = raw.indexOf(math, i)
        const next = end < 0 ? raw.length : end + math.length
        muted.fill(1, i, next)
        if (end >= 0) math = ''
        i = next
        continue
      }
      const c = raw[i]!
      if (c === '`') {
        let next = i + 1
        while (raw[next] === '`') next++
        code = raw.slice(i, next)
        muted.fill(1, i, next); i = next; continue
      }
      if (c === '$' || (c === '\\' && ((raw[i + 1] === '[' && raw[i + 2] !== '[') || raw[i + 1] === '('))) {
        if (c === '$' && raw[i + 1] !== '$' && raw.indexOf('$', i + 1) < 0) { i++; continue }
        math = c === '$' ? (raw[i + 1] === '$' ? '$$' : '$') : raw[i + 1] === '[' ? '\\]' : '\\)'
        muted.fill(1, i, i + math.length); i += math.length; continue
      }
      if (c === '\\') { muted.fill(1, i, i + 2); i += 2; continue }
      if (c === '[') brackets.push(i)
      else if (c === ']') {
        const start = brackets.pop()
        if (start !== undefined && (raw[i + 1] === '(' || (raw[i + 1] === '[' && raw[i + 2] !== '['))) {
          const end = raw.indexOf(raw[i + 1] === '(' ? ')' : ']', i + 2)
          if (end >= 0) { muted.fill(1, start, end + 1); i = end + 1; continue }
        }
      }
      i++
    }
    if (math === '$' || math === '\\)') { malformed = true; math = '' }
    for (let start = raw.indexOf(marker); start !== -1; start = raw.indexOf(marker, start + marker.length)) {
      if (muted[start]) continue
      const end = raw.indexOf(']]', start + marker.length)
      if (end === -1) { malformed = true; break }
      if (end - start > maxGroup) { truncated = true; break }
      const ids = citationIds(raw.slice(start + marker.length, end))
      if (ids.some(id => !/^[\w.-]+$/.test(id))) { malformed = true; continue }
      if (occurrences.length + ids.length > limit) { truncated = true; break }
      for (const anchorId of ids) occurrences.push({ anchorId, start: offset + start, end: offset + end + 2, line })
    }
    if (truncated) break
  }
  return { occurrences, truncated, malformed: malformed || !!math || !!code || !!fence }
}
