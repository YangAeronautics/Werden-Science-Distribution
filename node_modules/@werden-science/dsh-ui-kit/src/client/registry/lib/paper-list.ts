/** 论文列表的纯展示计算。不请求文献库，排序只发生在调用方传入的这一页上。 */

export type PaperFullText = "none" | "pdf" | "readable" | "md" | "wiki"

export type PaperTableSortId = "title" | "creator" | "journal" | "year" | "cited" | "fullText"

export type PaperTableSortDir = "asc" | "desc"

export interface PaperTableSort {
  id: PaperTableSortId
  dir: PaperTableSortDir
}

export interface PaperTableItem {
  id: string
  title: string
  authors: string
  journal: string
  year: number | string
  citedBy?: number | null
  fullText: PaperFullText
  /** Optional short semantic tag rendered beside metadata (e.g. role in a survey). */
  tag?: string
  /** Optional group label used by dossier/grouped views (e.g. "奠基文献", "代表研究"). */
  group?: string
  /** Optional explicit reading-depth text when format artifacts (PDF/MD/Wiki) are absent. */
  fullTextLabel?: string
  /** Optional visual tone override for reading-depth indicator dot. */
  depthTone?: "ok" | "warn" | "muted"
  /** Optional number of in-report citation occurrences. */
  citationCount?: number
  /** Optional citation location/snippet preview shown inside an expanded dossier drawer. */
  citationExcerpt?: string
  /** Optional inline diagnostic warning pinned directly on this paper. */
  warning?: string
  jcr?: string
  cas?: string
  hasPdf?: boolean
  hasMd?: boolean
  hasWiki?: boolean
  summary?: string
}

const FULL_TEXT_RANK: Record<PaperFullText, number> = {
  none: 0,
  pdf: 1,
  readable: 2,
  md: 3,
  wiki: 4,
}

/**
 * 分号是 Zotero 的作者分隔。没有分号、又不是「姓, 名首字母」时，按逗号拆成多位作者。
 * `et al.` 不算一位。
 */
function isGivenInitial(part: string): boolean {
  return /^[A-Za-z]\.?$/.test(part)
}

export function authorNames(creators: string): string[] {
  const source = creators.trim()
  if (source === "") return []
  if (source.includes(";")) {
    return source.split(";").map((name) => name.trim()).filter((name) => name !== "")
  }
  const names: string[] = []
  for (const raw of source.split(",")) {
    const part = raw.trim().replace(/^&\s*/, "")
    if (part === "" || part.toLowerCase() === "et al.") continue
    if (isGivenInitial(part) && names.length > 0) {
      names[names.length - 1] = `${names[names.length - 1]}, ${part}`
      continue
    }
    names.push(part)
  }
  return names
}

/** 第一作者的姓。多于一位时加「等」。 */
export function firstAuthor(creators: string): string {
  const names = authorNames(creators)
  const first = names[0]
  if (first === undefined) return ""
  const surname = first.includes(",") ? (first.split(",")[0] ?? "").trim() : first
  return names.length > 1 ? `${surname} 等` : surname
}

/** 题名下一行的作者。超过三位收成 et al.。 */
export function creatorDisplay(creators: string): string {
  const names = authorNames(creators)
  if (names.length === 0) return ""
  if (names.length <= 3) return names.join(", ")
  return `${names.slice(0, 3).join(", ")}, et al.`
}

export function paperMetaLine(item: Pick<PaperTableItem, "authors" | "journal" | "year">): string {
  return [creatorDisplay(item.authors), item.journal.trim(), String(item.year).trim()]
    .filter((part) => part !== "")
    .join(" · ")
}

export function citedByText(value: number | null | undefined): string {
  if (value == null) return "—"
  return String(value)
}

export function fullTextWord(stage: PaperFullText): string {
  switch (stage) {
    case "none":
      return "待补全文"
    case "pdf":
      return "待转换"
    case "readable":
    case "md":
    case "wiki":
      return "已就绪"
    default: {
      const unreachable: never = stage
      return unreachable
    }
  }
}

export function fullTextHint(stage: PaperFullText): string {
  switch (stage) {
    case "none":
      return "还没有全文：没有 PDF，也没有 MD 或 Wiki。"
    case "pdf":
      return "已有 PDF，还没有转成可阅读的全文。"
    case "readable":
      return "这份 PDF 有可复制的文字层，可以打开预览。"
    case "md":
      return "已解析出全文 MD，可以打开预览。"
    case "wiki":
      return "已生成 Wiki 页，可以打开预览。"
    default: {
      const unreachable: never = stage
      return unreachable
    }
  }
}

function yearNumber(value: number | string): number {
  const parsed = typeof value === "number" ? value : Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}

function compareText(left: string, right: string): number {
  return left.localeCompare(right, "zh")
}

function compareCited(
  left: number | null | undefined,
  right: number | null | undefined,
  direction: number,
): number {
  const leftMissing = left == null
  const rightMissing = right == null
  if (leftMissing && rightMissing) return 0
  if (leftMissing) return 1
  if (rightMissing) return -1
  return (left - right) * direction
}

export function comparePaperTable(left: PaperTableItem, right: PaperTableItem, sort: PaperTableSort): number {
  const direction = sort.dir === "asc" ? 1 : -1
  switch (sort.id) {
    case "title":
      return compareText(left.title, right.title) * direction
    case "creator":
      return compareText(firstAuthor(left.authors), firstAuthor(right.authors)) * direction
    case "journal":
      return compareText(left.journal, right.journal) * direction
    case "year":
      return (yearNumber(left.year) - yearNumber(right.year)) * direction
    case "cited":
      return compareCited(left.citedBy, right.citedBy, direction)
    case "fullText":
      return (FULL_TEXT_RANK[left.fullText] - FULL_TEXT_RANK[right.fullText]) * direction
    default: {
      const unreachable: never = sort.id
      return unreachable
    }
  }
}

export function sortPaperTable(items: readonly PaperTableItem[], sort: PaperTableSort | null): PaperTableItem[] {
  const copy = [...items]
  if (sort === null) return copy
  return copy.sort((left, right) => comparePaperTable(left, right, sort))
}

export function nextPaperTableSort(current: PaperTableSort | null, id: PaperTableSortId): PaperTableSort {
  if (current?.id === id) {
    return { id, dir: current.dir === "asc" ? "desc" : "asc" }
  }
  const dir: PaperTableSortDir = id === "year" || id === "cited" ? "desc" : "asc"
  return { id, dir }
}
