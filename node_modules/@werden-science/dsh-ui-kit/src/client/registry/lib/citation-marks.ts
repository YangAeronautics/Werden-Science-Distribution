/**
 * 回答里的文献引用标记。纯函数，不请求文献库。
 *
 * 模型就地写出两种标记：
 * - `[[paper:<库内 id>|<年份>]]`
 * - `[@doi:<DOI>]`
 *
 * 编号按首次出现顺序生成，同一 key 共用一个号。占位符 `[[paper:<id>|年份]]` 不是引用。
 */

const MARKER = /\[\[paper:([^\]|\\]+)(?:\\*\|([^\]]*))?\]\]|\[@doi:([^\]\\]+)\]/gu

const PAPER_ID = /^[^\s<>[\]|\\/]{1,128}$/u
const RESERVED_PAPER_ID = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9]|constructor|prototype|__proto__)$/iu

export type CitationKind = "paper" | "doi"

export interface CitationRef {
  key: string
  index: number
  kind: CitationKind
  value: string
  year?: string | undefined
}

export interface CitationDetail {
  title?: string
  authors?: string[]
  creators?: string
  journal?: string
  venue?: string
  year?: number | string
  doi?: string
}

export type CitationSourceState = "ready" | "invalid-source" | "unresolvable"

export interface CitationResolution {
  state: CitationSourceState
  reason?: "not-found" | "network" | "no-detail"
  detail?: CitationDetail | null
}

export type ReferenceState = CitationSourceState | "pending" | "doi"

export interface ReferenceRow extends CitationRef {
  state: ReferenceState
  detail: CitationDetail | null
}

export type CitationPart =
  | { type: "text"; text: string }
  | ({ type: "citation" } & CitationRef)

/** 这个 id 有没有可能是库内论文 id。尖括号占位符和保留名一律排除。 */
export function isPaperCitationId(value: unknown): boolean {
  const id = String(value ?? "")
  return PAPER_ID.test(id) && !RESERVED_PAPER_ID.test(id)
}

export function keyOfCitation(ref: { kind: CitationKind; value: string }): string {
  return ref.kind === "paper" ? `paper:${ref.value}` : `doi:${ref.value}`
}

/** 按首次出现收集引用。同一篇只留一条。 */
export function collectCitations(text: string): CitationRef[] {
  const refs: CitationRef[] = []
  const seen = new Set<string>()
  for (const match of String(text ?? "").matchAll(MARKER)) {
    const kind: CitationKind = match[1] === undefined ? "doi" : "paper"
    const value = String(match[1] ?? match[3] ?? "").trim().replace(/\\+$/g, "")
    if (value === "") continue
    if (kind === "paper" && !isPaperCitationId(value)) continue
    const key = keyOfCitation({ kind, value })
    if (seen.has(key)) continue
    seen.add(key)
    const ref: CitationRef = { key, index: refs.length + 1, kind, value }
    if (kind === "paper" && match[2] !== undefined && String(match[2]).trim() !== "") {
      ref.year = String(match[2]).trim()
    }
    refs.push(ref)
  }
  return refs
}

/** 跨多个文本块的编号表。先出现的块先占号。 */
export function numberingOf(texts: readonly string[]): Map<string, number> {
  const numbering = new Map<string, number>()
  let next = 1
  for (const text of texts) {
    for (const ref of collectCitations(text)) {
      if (numbering.has(ref.key)) continue
      numbering.set(ref.key, next)
      next += 1
    }
  }
  return numbering
}

/** 把正文拆成普通文本和可渲染的引用。未编号的标记原样留下。 */
export function splitCitationMarks(
  text: string,
  numbering: ReadonlyMap<string, number>,
): CitationPart[] {
  const source = String(text ?? "")
  const parts: CitationPart[] = []
  let cursor = 0
  for (const match of source.matchAll(MARKER)) {
    const start = match.index ?? 0
    if (start > cursor) parts.push({ type: "text", text: source.slice(cursor, start) })
    const kind: CitationKind = match[1] === undefined ? "doi" : "paper"
    const value = String(match[1] ?? match[3] ?? "").trim().replace(/\\+$/g, "")
    const key = keyOfCitation({ kind, value })
    const index = kind === "paper" && !isPaperCitationId(value) ? undefined : numbering.get(key)
    if (index === undefined || value === "") {
      parts.push({ type: "text", text: match[0] })
    } else {
      const ref: CitationRef = { key, index, kind, value }
      if (kind === "paper" && match[2] !== undefined && String(match[2]).trim() !== "") {
        ref.year = String(match[2]).trim()
      }
      parts.push({ type: "citation", ...ref })
    }
    cursor = start + match[0].length
  }
  if (cursor < source.length) parts.push({ type: "text", text: source.slice(cursor) })
  return parts
}

/** GB/T 7714 顺序编码制的一条题录。缺的字段不补。 */
export function formatReference(ref: CitationRef | undefined, detail: CitationDetail | null | undefined): string {
  const authors = Array.isArray(detail?.authors)
    ? detail.authors.join(", ")
    : typeof detail?.creators === "string"
      ? detail.creators
      : ""
  const title = String(detail?.title ?? "").trim()
  const venue = String(detail?.journal ?? detail?.venue ?? "").trim()
  const year = String(detail?.year ?? ref?.year ?? "").trim()
  const doi = String(detail?.doi ?? (ref?.kind === "doi" ? ref.value : "")).trim()
  const head = [authors, title].filter(Boolean).join(". ")
  const tail = [venue, year].filter(Boolean).join(", ")
  const citation = [head, tail].filter(Boolean).join(". ")
  if (doi === "") return citation
  if (citation === "") return `DOI: ${doi}`
  return `${citation}. DOI: ${doi}`
}

/** 题录正文和 DOI 分开。只有 DOI 时正文留空，不单独留一个句号。 */
export function splitFormattedReference(formatted: string): { body: string; doi: string } {
  const marker = ". DOI: "
  const at = formatted.lastIndexOf(marker)
  if (at === -1) {
    const prefix = "DOI: "
    if (formatted.startsWith(prefix)) return { body: "", doi: formatted.slice(prefix.length).trim() }
    return { body: formatted, doi: "" }
  }
  const body = formatted.slice(0, at + 1).trim()
  return {
    body: body === "." ? "" : body,
    doi: formatted.slice(at + marker.length).trim(),
  }
}

/**
 * 题录解析结果。404 一律视为来源已失效；网络失败和空题录是暂时查不到。
 * 不在这里发请求。
 */
export function classifyCitationSource(
  detail: CitationDetail | null | undefined,
  failure: { notFound?: boolean; network?: boolean } = {},
): CitationResolution {
  if (failure.notFound === true) return { state: "invalid-source", reason: "not-found" }
  if (failure.network === true) return { state: "unresolvable", reason: "network" }
  const title = String(detail?.title ?? "").trim()
  const authors = Array.isArray(detail?.authors)
    ? detail.authors.filter(Boolean).join("")
    : String(detail?.creators ?? "").trim()
  const venue = String(detail?.journal ?? detail?.venue ?? "").trim()
  const doi = String(detail?.doi ?? "").trim()
  if (title === "" && authors === "" && venue === "" && doi === "") {
    return { state: "unresolvable", reason: "no-detail" }
  }
  return { state: "ready" }
}

/** 把引用和解析结果合成文末列表的每一行。resolutions 为 null 表示还在解析。 */
export function describeReferences(
  refs: readonly CitationRef[] = [],
  resolutions: ReadonlyMap<string, CitationResolution> | null = null,
): ReferenceRow[] {
  const loading = resolutions === null
  return refs.map((ref) => {
    if (ref.kind === "doi") return { ...ref, state: "doi", detail: null }
    const resolution = loading ? undefined : resolutions.get(ref.key)
    const state: ReferenceState = resolution?.state ?? "pending"
    return { ...ref, state, detail: resolution?.detail ?? null }
  })
}

/** 行尾状态。可用题录和 DOI 行不另加状态词。 */
export function referenceStatusLabel(state: ReferenceState): string {
  switch (state) {
    case "ready":
    case "doi":
      return ""
    case "invalid-source":
      return "来源已失效"
    case "unresolvable":
      return "题录暂时查不到"
    case "pending":
      return "题录解析中"
    default: {
      const exhaustive: never = state
      return exhaustive
    }
  }
}
