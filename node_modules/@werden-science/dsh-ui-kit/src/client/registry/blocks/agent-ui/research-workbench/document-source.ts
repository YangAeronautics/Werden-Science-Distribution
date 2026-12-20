/** 文件地址、渲染器选择、frontmatter、CSV 与 HTML 清洗。纯函数，不读宿主。 */

export const FILE_ADDRESS_PREFIX = "werden:file/"
export const TEXT_PAGE_LINES = 80

const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "svg"])
const OFFICE_EXTENSIONS = new Set(["doc", "docx", "ppt", "pptx"])
const MARKDOWN_EXTENSIONS = new Set(["md", "markdown"])
const HTML_EXTENSIONS = new Set(["html", "htm"])
const CODE_EXTENSIONS = new Set([
  "ts", "tsx", "js", "jsx", "mjs", "cjs", "py", "rs", "go", "java", "c", "h", "cpp", "cc", "hpp",
  "json", "yml", "yaml", "css", "scss", "sh", "bash", "toml", "rb", "php", "sql", "xml",
])
const BINARY_EXTENSIONS = new Set([
  "zip", "gz", "tgz", "wasm", "exe", "dll", "bin", "woff", "woff2", "mp4", "mp3", "ogg", "webm", "7z",
])

export type DocumentRendererId =
  | "markdown"
  | "code"
  | "text"
  | "image"
  | "pdf"
  | "html"
  | "sheet"
  | "office"

export interface DocumentFileStat {
  version: string
  name: string
  path: string
  kind: "file" | "directory" | "missing" | "binary"
}

export interface DocumentTextPage {
  /** 1 起算的源码行。 */
  offset: number
  text: string
  eof: boolean
  version: string
}

export interface DocumentBytes {
  data: Uint8Array
  version: string
  /** Word / PowerPoint 转成 PDF 后仍缺的字体。 */
  missingFonts?: string[]
}

export interface DocumentFileTransfer {
  address: string
  name: string
  bytes: Uint8Array
  mediaType: string
}

export interface DocumentPreviewReader {
  stat(address: string, signal: AbortSignal): Promise<DocumentFileStat>
  readText(address: string, offset: number, signal: AbortSignal): Promise<DocumentTextPage>
  readBytes(address: string, signal: AbortSignal): Promise<DocumentBytes>
  /** 版本变化时回调。返回取消订阅。 */
  watch?(address: string, onVersion: (version: string) => void): () => void
}

export interface FrontmatterField {
  key: string
  value: string
  parsed: boolean
}

export function fileExtension(name: string): string {
  const base = name.split("/").pop() ?? name
  const dot = base.lastIndexOf(".")
  if (dot <= 0) return ""
  return base.slice(dot + 1).toLowerCase()
}

export function fileAddress(path: string): string {
  return FILE_ADDRESS_PREFIX + path.split("/").filter((part) => part.length > 0).map(encodeURIComponent).join("/")
}

export function splitFileLocation(href: string): { address: string; line?: number } | undefined {
  const hash = href.match(/#L(\d+)$/)
  const line = hash?.[1] !== undefined ? Number(hash[1]) : undefined
  const bare = hash?.index !== undefined ? href.slice(0, hash.index) : href
  if (!bare.startsWith(FILE_ADDRESS_PREFIX)) return undefined
  return { address: bare, ...(line !== undefined && Number.isFinite(line) ? { line } : {}) }
}

export function filePath(address: string): string | undefined {
  if (!address.startsWith(FILE_ADDRESS_PREFIX)) return undefined
  try {
    const path = address
      .slice(FILE_ADDRESS_PREFIX.length)
      .split("/")
      .filter((part) => part.length > 0)
      .map((part) => decodeURIComponent(part))
      .join("/")
    return path.length > 0 ? path : undefined
  } catch {
    return undefined
  }
}

export function siblingAddress(address: string, relative: string): string | undefined {
  if (relative.startsWith("/") || /^[a-z]+:/i.test(relative) || relative.startsWith("#")) return undefined
  const path = filePath(address)
  if (path === undefined) return undefined
  const dir = path.split("/").slice(0, -1)
  const next = [...dir]
  for (const part of relative.split("/")) {
    if (part === "" || part === ".") continue
    if (part === "..") next.pop()
    else next.push(part)
  }
  return fileAddress(next.join("/"))
}

export function isBinaryExtension(name: string): boolean {
  return BINARY_EXTENSIONS.has(fileExtension(name))
}

export function mediaTypeFor(name: string): string {
  switch (fileExtension(name)) {
    case "png":
      return "image/png"
    case "jpg":
    case "jpeg":
      return "image/jpeg"
    case "gif":
      return "image/gif"
    case "webp":
      return "image/webp"
    case "bmp":
      return "image/bmp"
    case "ico":
      return "image/x-icon"
    case "svg":
      return "image/svg+xml"
    case "pdf":
      return "application/pdf"
    case "html":
    case "htm":
      return "text/html"
    default:
      return "application/octet-stream"
  }
}

const RENDERER_LABEL: Record<DocumentRendererId, string> = {
  markdown: "Markdown",
  code: "代码",
  text: "纯文本",
  image: "图片",
  pdf: "PDF",
  html: "HTML",
  sheet: "表格",
  office: "文档",
}

export function rendererLabel(id: DocumentRendererId): string {
  return RENDERER_LABEL[id]
}

export function renderersFor(name: string): DocumentRendererId[] {
  const extension = fileExtension(name)
  if (BINARY_EXTENSIONS.has(extension)) return []
  if (MARKDOWN_EXTENSIONS.has(extension)) return ["markdown", "code", "text"]
  if (extension === "svg") return ["image", "text"]
  if (IMAGE_EXTENSIONS.has(extension)) return ["image"]
  if (HTML_EXTENSIONS.has(extension)) return ["html", "text"]
  if (extension === "csv") return ["sheet", "code", "text"]
  if (extension === "tsv") return ["sheet", "text"]
  if (extension === "xlsx" || extension === "xls") return ["sheet"]
  if (extension === "pdf") return ["pdf"]
  if (OFFICE_EXTENSIONS.has(extension)) return ["office"]
  if (CODE_EXTENSIONS.has(extension)) return ["code", "text"]
  return ["text"]
}

export function rendererSupportsWrap(id: DocumentRendererId): boolean {
  return id === "text" || id === "code" || id === "markdown"
}

export function readFrontmatter(source: string): {
  body: string
  raw?: string
  fields?: FrontmatterField[]
} {
  const normalized = source.replace(/^\uFEFF/, "")
  if (!normalized.startsWith("---\n") && !normalized.startsWith("---\r\n")) return { body: source }
  const lines = normalized.split(/\r?\n/)
  let end = -1
  for (let index = 1; index < lines.length; index += 1) {
    if (lines[index] === "---" || lines[index] === "...") {
      end = index
      break
    }
  }
  if (end < 0) return { body: source }
  const raw = lines.slice(1, end).join("\n")
  const body = lines.slice(end + 1).join("\n")
  if (raw.trim().length === 0) return { body }
  const fields = parseYamlMap(raw)
  if (fields === undefined) return { body, raw }
  return { body, raw, fields }
}

function parseYamlMap(raw: string): FrontmatterField[] | undefined {
  const lines = raw.split("\n")
  const fields: FrontmatterField[] = []
  let index = 0
  while (index < lines.length) {
    const line = lines[index] ?? ""
    if (line.trim().length === 0) {
      index += 1
      continue
    }
    if (/^\s/.test(line)) return undefined
    const match = /^([^:#\s][^:]*):\s*(.*)$/.exec(line)
    if (match === null) return undefined
    const key = match[1]?.trim() ?? ""
    const rest = match[2] ?? ""
    if (key.length === 0) return undefined
    if (rest === "|" || rest === ">") {
      const folded = rest === ">"
      const collected: string[] = []
      index += 1
      while (index < lines.length && (/^\s/.test(lines[index] ?? "") || (lines[index] ?? "").trim() === "")) {
        if ((lines[index] ?? "").trim().length > 0) collected.push((lines[index] ?? "").replace(/^\s+/, ""))
        index += 1
      }
      const value = folded
        ? collected.join(" ").replace(/\s+/g, " ").trim()
        : collected.join("\n")
      fields.push({ key, value, parsed: true })
      continue
    }
    if (rest.length === 0) {
      index += 1
      const nested: string[] = []
      while (index < lines.length && /^\s/.test(lines[index] ?? "")) {
        nested.push(lines[index] ?? "")
        index += 1
      }
      if (nested.length === 0) return undefined
      fields.push({ key, value: nested.join("\n"), parsed: false })
      continue
    }
    fields.push({ key, value: unquoteScalar(rest), parsed: true })
    index += 1
  }
  return fields
}

function unquoteScalar(value: string): string {
  const trimmed = value.trim()
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).replace(/\\n/g, "\n").replace(/\\"/g, '"')
  }
  return trimmed
}

export interface CsvGrid {
  rows: string[][]
  failed: boolean
}

/** 引号、转义引号、多行字段。失败时不丢弃半截数据。 */
export function parseDelimited(source: string, delimiter: string): CsvGrid {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ""
  let quoted = false
  let index = 0
  while (index < source.length) {
    const char = source[index] ?? ""
    if (quoted) {
      if (char === '"') {
        if (source[index + 1] === '"') {
          cell += '"'
          index += 2
          continue
        }
        quoted = false
        index += 1
        continue
      }
      cell += char
      index += 1
      continue
    }
    if (char === '"') {
      if (cell.length > 0) return { rows: [], failed: true }
      quoted = true
      index += 1
      continue
    }
    if (char === delimiter) {
      row.push(cell)
      cell = ""
      index += 1
      continue
    }
    if (char === "\n" || char === "\r") {
      if (char === "\r" && source[index + 1] === "\n") index += 1
      row.push(cell)
      rows.push(row)
      row = []
      cell = ""
      index += 1
      continue
    }
    cell += char
    index += 1
  }
  if (quoted) return { rows: [], failed: true }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell)
    rows.push(row)
  }
  return { rows, failed: false }
}

const DROP_TAGS = new Set(["script", "iframe", "object", "embed", "link", "meta", "base", "form"])

/** 静态 HTML：去掉脚本、外链和会导航的属性。 */
export function sanitizeHtml(source: string): string {
  if (typeof DOMParser === "undefined") return ""
  const document = new DOMParser().parseFromString(source, "text/html")
  const walk = (node: Element) => {
    const children = [...node.children]
    for (const child of children) {
      if (DROP_TAGS.has(child.localName)) {
        child.remove()
        continue
      }
      for (const attribute of [...child.attributes]) {
        const name = attribute.name.toLowerCase()
        if (name.startsWith("on") || name === "href" || name === "xlink:href" || name === "src" || name === "action") {
          child.removeAttribute(attribute.name)
        }
      }
      walk(child)
    }
  }
  walk(document.body)
  return document.body.innerHTML
}

export function relativeAssetPaths(source: string): string[] {
  const found = new Set<string>()
  const pattern = /<(?:script|link)\b[^>]*(?:src|href)\s*=\s*["']([^"']+)["']/gi
  let match: RegExpExecArray | null
  while ((match = pattern.exec(source)) !== null) {
    const value = match[1] ?? ""
    if (value.length === 0 || value.startsWith("#") || value.startsWith("/") || /^[a-z]+:/i.test(value)) continue
    if (/\.(?:js|css)(?:\?.*)?$/i.test(value)) found.add(value.split("?")[0] ?? value)
  }
  return [...found]
}

export function keywordLanguage(name: string): "plain" | "code" {
  const extension = fileExtension(name)
  if (CODE_EXTENSIONS.has(extension) || extension === "csv") return "code"
  return "plain"
}

const KEYWORDS = new Set([
  "const", "let", "var", "function", "return", "if", "else", "for", "while", "import", "from", "export",
  "class", "def", "return", "None", "True", "False", "async", "await", "new", "typeof", "in", "of",
])

export interface CodeToken {
  text: string
  tone: "plain" | "comment" | "string" | "keyword"
}

export function tokenizeLine(line: string): CodeToken[] {
  const tokens: CodeToken[] = []
  let index = 0
  while (index < line.length) {
    const rest = line.slice(index)
    if (rest.startsWith("//") || rest.startsWith("#")) {
      tokens.push({ text: rest, tone: "comment" })
      break
    }
    const word = /^[A-Za-z_][A-Za-z0-9_]*/.exec(rest)
    if (word !== null) {
      const text = word[0]
      tokens.push({ text, tone: KEYWORDS.has(text) ? "keyword" : "plain" })
      index += text.length
      continue
    }
    const string = /^("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')/.exec(rest)
    if (string !== null) {
      tokens.push({ text: string[0], tone: "string" })
      index += string[0].length
      continue
    }
    tokens.push({ text: rest[0] ?? "", tone: "plain" })
    index += 1
  }
  return tokens
}
