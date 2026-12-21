/**
 * 轻量 TeX 投影。
 *
 * 对齐文献仓 `TexReadableEditor` 的事实源纪律：`.tex` 字符串是唯一文档，
 * 可视化层只是投影，修改通过 `replaceRange` 改写字节区间。
 * 这里不展开工程目录、不读 `.bib`、不接审阅建议；未知环境整段留在源码岛里。
 */

export type TexArg = {
  start: number
  end: number
  content: string
  contentStart: number
  contentEnd: number
}

export type TexInline =
  | { kind: "text"; text: string; start: number; end: number }
  | {
      kind: "math"
      tex: string
      display: boolean
      start: number
      end: number
      texStart: number
      texEnd: number
    }
  | {
      kind: "style"
      command: StyleCommand
      start: number
      end: number
      children: TexInline[]
    }
  | {
      kind: "cite" | "ref"
      key: string
      start: number
      end: number
      contentStart: number
      contentEnd: number
    }
  | { kind: "break"; start: number; end: number }
  | { kind: "raw"; text: string; start: number; end: number }

export type TexTableCell = {
  start: number
  end: number
  inlines: TexInline[]
}

export type TexTableRow = {
  start: number
  end: number
  cells: TexTableCell[]
}

export type TexBlock =
  | {
      kind: "heading"
      level: 1 | 2 | 3 | 4
      starred: boolean
      title: string
      titleStart: number
      titleEnd: number
      start: number
      end: number
      inlines: TexInline[]
    }
  | { kind: "paragraph"; start: number; end: number; inlines: TexInline[] }
  | {
      kind: "math"
      environment: string
      tex: string
      texStart: number
      texEnd: number
      start: number
      end: number
    }
  | {
      kind: "list"
      ordered: boolean
      start: number
      end: number
      items: Array<{
        start: number
        end: number
        contentStart: number
        contentEnd: number
        inlines: TexInline[]
      }>
    }
  | {
      kind: "quote" | "abstract"
      start: number
      end: number
      contentStart: number
      contentEnd: number
      inlines: TexInline[]
    }
  | {
      kind: "table"
      start: number
      end: number
      aligns: Array<"left" | "center" | "right">
      headerRows: number
      caption: TexArg | null
      rows: TexTableRow[]
    }
  | {
      kind: "figure"
      start: number
      end: number
      asset: string
      assetStart: number
      assetEnd: number
      caption: TexArg | null
    }
  | {
      kind: "input"
      start: number
      end: number
      file: string
      contentStart: number
      contentEnd: number
    }
  | { kind: "source"; start: number; end: number; label: string; reason: string }

export type TexDocument = {
  documentClass: TexArg | null
  packages: TexArg[]
  beginDocument: { start: number; end: number } | null
  endDocument: { start: number; end: number } | null
  frontmatter: {
    title: TexArg | null
    author: TexArg | null
    date: TexArg | null
    keywords: TexArg | null
  }
  blocks: TexBlock[]
}

const STYLES = ["textbf", "textit", "emph", "underline", "texttt"] as const
type StyleCommand = (typeof STYLES)[number]

const HEADING_LEVEL: Record<string, 1 | 2 | 3 | 4> = {
  chapter: 1,
  section: 2,
  subsection: 3,
  subsubsection: 4,
}

const FRONTMATTER = new Set(["title", "author", "date", "keywords"])
const MATH_ENVS = new Set([
  "equation",
  "equation*",
  "align",
  "align*",
  "gather",
  "gather*",
  "multline",
  "multline*",
  "displaymath",
])
const STRUCTURAL = new Set([
  ...Object.keys(HEADING_LEVEL),
  ...FRONTMATTER,
  "maketitle",
  "begin",
  "end",
  "input",
  "include",
])

type Piece = {
  kind: "group" | "optional"
  start: number
  end: number
  contentStart: number
  contentEnd: number
  content: string
}

type Call = {
  name: string
  starred: boolean
  start: number
  end: number
  args: Piece[]
}

type EnvSpan = {
  name: string
  start: number
  beginEnd: number
  bodyStart: number
  bodyEnd: number
  end: number
}

export function replaceRange(source: string, start: number, end: number, next: string): string {
  if (start < 0 || end < start || end > source.length) return source
  return source.slice(0, start) + next + source.slice(end)
}

export function resolveTexPath(fromFile: string, target: string): string | null {
  const cleaned = target.trim().replace(/\\/g, "/")
  if (
    cleaned === "" ||
    cleaned.startsWith("/") ||
    cleaned.includes("..") ||
    /^[a-z]+:/i.test(cleaned)
  ) {
    return null
  }
  const withExt = /\.tex$/i.test(cleaned) ? cleaned : `${cleaned}.tex`
  const slash = fromFile.lastIndexOf("/")
  const dir = slash >= 0 ? fromFile.slice(0, slash + 1) : ""
  const joined = `${dir}${withExt}`.replace(/\/{2,}/g, "/")
  return joined.includes("..") ? null : joined
}

export function previewMath(tex: string, environment: string): string {
  const body = tex.replace(/\\label\{[^{}]*\}/g, "").trim()
  if (environment === "align" || environment === "align*") {
    return `\\begin{aligned}${body}\\end{aligned}`
  }
  if (environment === "gather" || environment === "gather*") {
    return `\\begin{gathered}${body}\\end{gathered}`
  }
  return body
}

export function parseTexDocument(source: string): TexDocument {
  const text = String(source ?? "")
  const begin = findNamedEnv(text, 0, text.length, "document")
  const end =
    begin === null
      ? null
      : findNamedEnd(text, begin.end, text.length, "document")
  const scanned = scanHeader(text, 0, begin ? begin.start : 0)
  const frontmatter = {
    title: scanned.title,
    author: scanned.author,
    date: scanned.date,
    keywords: scanned.keywords,
  }
  const bodyStart = begin?.end ?? 0
  const bodyEnd = end?.start ?? text.length
  const blocks = parseRegion(text, bodyStart, bodyEnd, frontmatter, 0)
  return {
    documentClass: scanned.documentClass,
    packages: scanned.packages,
    beginDocument: begin === null ? null : { start: begin.start, end: begin.end },
    endDocument: end === null ? null : { start: end.start, end: end.end },
    frontmatter,
    blocks,
  }
}

export function parseInlines(source: string, from: number, to: number): TexInline[] {
  const nodes: TexInline[] = []
  let index = from
  let textStart = from

  const flush = (at: number) => {
    if (at <= textStart) return
    const previous = nodes[nodes.length - 1]
    if (previous && previous.kind === "text" && previous.end === textStart) {
      previous.end = at
      previous.text += source.slice(textStart, at)
    } else {
      nodes.push({ kind: "text", text: source.slice(textStart, at), start: textStart, end: at })
    }
    textStart = at
  }

  while (index < to) {
    const char = source[index]
    if (char === "%" && !isEscaped(source, index)) {
      flush(index)
      while (index < to && source[index] !== "\n") index += 1
      textStart = index
      continue
    }
    if (char === "~" && !isEscaped(source, index)) {
      flush(index)
      nodes.push({ kind: "text", text: "\u00a0", start: index, end: index + 1 })
      index += 1
      textStart = index
      continue
    }
    if (char === "$" && !isEscaped(source, index)) {
      const display = source[index + 1] === "$"
      const delimiter = display ? 2 : 1
      const innerFrom = index + delimiter
      const close = findDollarClose(source, innerFrom, to, display)
      if (close === null) {
        index += 1
        continue
      }
      flush(index)
      nodes.push({
        kind: "math",
        tex: source.slice(innerFrom, close),
        display,
        start: index,
        end: close + delimiter,
        texStart: innerFrom,
        texEnd: close,
      })
      index = close + delimiter
      textStart = index
      continue
    }
    if (char === "\\" && !isEscaped(source, index)) {
      const command = readCommand(source, index, to)
      if (command === null) {
        index += 1
        continue
      }
      if (command.name === "\\") {
        flush(index)
        nodes.push({ kind: "break", start: index, end: command.end })
        index = command.end
        textStart = index
        continue
      }
      const spacing = spacingChar(command.name)
      if (spacing !== null) {
        flush(index)
        if (spacing !== "") {
          nodes.push({ kind: "text", text: spacing, start: index, end: command.end })
        }
        index = command.end
        textStart = index
        continue
      }
      if (command.name === "(" || command.name === "[") {
        const closer = command.name === "(" ? ")" : "]"
        const close = findCommand(source, closer, command.end, to)
        if (close) {
          flush(index)
          nodes.push({
            kind: "math",
            tex: source.slice(command.end, close.start),
            display: command.name === "[",
            start: index,
            end: close.end,
            texStart: command.end,
            texEnd: close.start,
          })
          index = close.end
          textStart = index
          continue
        }
      }
      if (command.name === "verb") {
        const verb = readVerb(source, command.end, to)
        if (verb) {
          flush(index)
          nodes.push({ kind: "raw", text: source.slice(index, verb), start: index, end: verb })
          index = verb
          textStart = index
          continue
        }
      }
      if (command.name === "label") {
        const call = readCall(source, index, to, 1)
        if (call) {
          flush(index)
          index = call.end
          textStart = index
          continue
        }
      }
      if (isStyle(command.name)) {
        const call = readCall(source, index, to, 1)
        const group = firstGroup(call)
        if (call && group) {
          flush(index)
          nodes.push({
            kind: "style",
            command: command.name,
            start: index,
            end: call.end,
            children: parseInlines(source, group.contentStart, group.contentEnd),
          })
          index = call.end
          textStart = index
          continue
        }
      }
      if (command.name === "cite" || command.name === "ref" || command.name === "eqref") {
        const call = readCall(source, index, to, 1)
        const group = firstGroup(call)
        if (call && group) {
          flush(index)
          nodes.push({
            kind: command.name === "cite" ? "cite" : "ref",
            key: group.content,
            start: index,
            end: call.end,
            contentStart: group.contentStart,
            contentEnd: group.contentEnd,
          })
          index = call.end
          textStart = index
          continue
        }
      }
      const call = readCall(source, index, to, 1)
      const rawEnd = call && call.end > index ? call.end : command.end
      flush(index)
      nodes.push({ kind: "raw", text: source.slice(index, rawEnd), start: index, end: rawEnd })
      index = rawEnd
      textStart = index
      continue
    }
    index += 1
  }
  flush(to)
  return nodes
}

function parseRegion(
  source: string,
  from: number,
  to: number,
  frontmatter: TexDocument["frontmatter"],
  depth: number
): TexBlock[] {
  const blocks: TexBlock[] = []
  let index = from
  while (index < to) {
    const cursor = index
    index = skipIgnorable(source, index, to)
    if (index >= to) break
    if (source.startsWith("$$", index) && !isEscaped(source, index)) {
      const close = findDollarClose(source, index + 2, to, true)
      if (close !== null) {
        const trimmed = trimRange(source, index + 2, close)
        blocks.push({
          kind: "math",
          environment: "display",
          tex: source.slice(trimmed.start, trimmed.end),
          texStart: trimmed.start,
          texEnd: trimmed.end,
          start: index,
          end: close + 2,
        })
        index = close + 2
        continue
      }
    }
    if (source[index] === "\\" && !isEscaped(source, index)) {
      const command = readCommand(source, index, to)
      if (command?.name === "[") {
        const close = findCommand(source, "]", command.end, to)
        if (close) {
          const trimmed = trimRange(source, command.end, close.start)
          blocks.push({
            kind: "math",
            environment: "display",
            tex: source.slice(trimmed.start, trimmed.end),
            texStart: trimmed.start,
            texEnd: trimmed.end,
            start: index,
            end: close.end,
          })
          index = close.end
          continue
        }
      }
      if (command?.name === "begin") {
        const env = readEnvironment(source, index, to)
        if (env === null) {
          blocks.push({
            kind: "source",
            start: index,
            end: to,
            label: "环境",
            reason: "找不到匹配的结束标记，后面的源码整段保留。",
          })
          break
        }
        blocks.push(...interpretEnvironment(source, env, frontmatter, depth))
        index = env.end
        continue
      }
      if (command && FRONTMATTER.has(command.name)) {
        const call = readCall(source, index, to, 1)
        const arg = call ? toArg(call) : null
        if (call && arg && isFrontmatterKey(command.name) && frontmatter[command.name] === null) {
          frontmatter[command.name] = arg
          index = call.end
          continue
        }
      }
      if (command && command.name in HEADING_LEVEL) {
        const call = readCall(source, index, to, 1)
        const group = call ? firstGroup(call) : null
        const level = HEADING_LEVEL[command.name]
        if (call && group && level) {
          blocks.push({
            kind: "heading",
            level,
            starred: call.starred,
            title: group.content,
            titleStart: group.contentStart,
            titleEnd: group.contentEnd,
            start: call.start,
            end: call.end,
            inlines: parseInlines(source, group.contentStart, group.contentEnd),
          })
          index = call.end
          continue
        }
      }
      if (command?.name === "input" || command?.name === "include") {
        const call = readCall(source, index, to, 1)
        const group = call ? firstGroup(call) : null
        if (call && group) {
          blocks.push({
            kind: "input",
            start: call.start,
            end: call.end,
            file: group.content.trim(),
            contentStart: group.contentStart,
            contentEnd: group.contentEnd,
          })
          index = call.end
          continue
        }
      }
      if (command?.name === "maketitle") {
        index = command.end
        continue
      }
      if (command?.name === "end") {
        const call = readCall(source, index, to, 1)
        if (call && firstGroup(call)?.content === "document") break
      }
    }
    const paragraph = paragraphEnd(source, index, to)
    if (paragraph > index) {
      blocks.push({
        kind: "paragraph",
        start: index,
        end: paragraph,
        inlines: parseInlines(source, index, paragraph),
      })
      index = paragraph
      continue
    }
    if (index === cursor) index += 1
  }
  return blocks
}

function interpretEnvironment(
  source: string,
  env: EnvSpan,
  frontmatter: TexDocument["frontmatter"],
  depth: number
): TexBlock[] {
  const fallback = (reason: string): TexBlock => ({
    kind: "source",
    start: env.start,
    end: env.end,
    label: env.name,
    reason,
  })
  if (env.name === "center") {
    if (depth > 8) return [fallback("嵌套过深，改为源码岛。")]
    const inner = parseRegion(source, env.bodyStart, env.bodyEnd, frontmatter, depth + 1)
    return inner.length > 0 ? inner : [fallback("空的居中环境。")]
  }
  if (MATH_ENVS.has(env.name)) {
    const trimmed = trimRange(source, env.bodyStart, env.bodyEnd)
    return [
      {
        kind: "math",
        environment: env.name,
        tex: source.slice(trimmed.start, trimmed.end),
        texStart: trimmed.start,
        texEnd: trimmed.end,
        start: env.start,
        end: env.end,
      },
    ]
  }
  if (env.name === "itemize" || env.name === "enumerate") {
    const list = parseList(source, env)
    return [list ?? fallback("列表里还有嵌套环境，整段按源码保留。")]
  }
  if (env.name === "abstract" || env.name === "quote" || env.name === "quotation") {
    const trimmed = trimRange(source, env.bodyStart, env.bodyEnd)
    return [
      {
        kind: env.name === "abstract" ? "abstract" : "quote",
        start: env.start,
        end: env.end,
        contentStart: trimmed.start,
        contentEnd: trimmed.end,
        inlines: parseInlines(source, trimmed.start, trimmed.end),
      },
    ]
  }
  if (env.name === "tabular" || env.name === "tabular*") {
    return [parseTabular(source, env) ?? fallback("表格结构不完整，改为源码岛。")]
  }
  if (env.name === "table" || env.name === "table*") {
    return [parseTable(source, env) ?? fallback("表格里没有可安全拆开的 tabular。")]
  }
  if (env.name === "figure" || env.name === "figure*") {
    return [parseFigure(source, env) ?? fallback("插图环境按源码岛编辑。")]
  }
  return [fallback("这个环境按源码岛编辑，避免改坏未知结构。")]
}

function parseList(source: string, env: EnvSpan): TexBlock | null {
  const body = source.slice(env.bodyStart, env.bodyEnd)
  if (body.includes("\\begin{")) return null
  const marks: number[] = []
  let index = env.bodyStart
  let brace = 0
  while (index < env.bodyEnd) {
    const char = source[index]
    if (char === "%" && brace === 0 && !isEscaped(source, index)) {
      while (index < env.bodyEnd && source[index] !== "\n") index += 1
      continue
    }
    if (char === "{") brace += 1
    else if (char === "}" && brace > 0) brace -= 1
    else if (brace === 0 && char === "\\" && !isEscaped(source, index)) {
      const command = readCommand(source, index, env.bodyEnd)
      if (command?.name === "item") {
        marks.push(index)
        index = command.end
        continue
      }
    }
    index += 1
  }
  const items = marks.map((mark, itemIndex) => {
    const command = readCommand(source, mark, env.bodyEnd)
    const afterName = command?.end ?? mark
    let contentStart = afterName
    if (source[skipInlineSpace(source, contentStart, env.bodyEnd)] === "[") {
      const optional = readBracket(source, skipInlineSpace(source, contentStart, env.bodyEnd), env.bodyEnd)
      if (optional) contentStart = optional.end
    }
    const next = marks[itemIndex + 1] ?? env.bodyEnd
    const trimmed = trimRange(source, contentStart, next)
    return {
      start: mark,
      end: next,
      contentStart: trimmed.start,
      contentEnd: trimmed.end,
      inlines: parseInlines(source, trimmed.start, trimmed.end),
    }
  })
  return {
    kind: "list",
    ordered: env.name === "enumerate",
    start: env.start,
    end: env.end,
    items,
  }
}

function parseTable(source: string, env: EnvSpan): TexBlock | null {
  const tabular = findBeginNamed(source, env.bodyStart, env.bodyEnd, ["tabular", "tabular*"])
  if (tabular === null) return null
  const parsed = parseTabular(source, tabular)
  if (parsed === null || parsed.kind !== "table") return null
  return {
    ...parsed,
    start: env.start,
    end: env.end,
    caption: findCaption(source, env.bodyStart, env.bodyEnd, tabular),
  }
}

function parseTabular(source: string, env: EnvSpan): TexBlock | null {
  let cursor = skipIgnorable(source, env.bodyStart, env.bodyEnd)
  if (env.name === "tabular*") {
    if (source[cursor] !== "{") return null
    const width = readGroup(source, cursor, env.bodyEnd)
    if (width === null) return null
    cursor = skipIgnorable(source, width.end, env.bodyEnd)
  }
  if (source[cursor] !== "{") return null
  const cols = readGroup(source, cursor, env.bodyEnd)
  if (cols === null) return null
  if (source.slice(cols.end, env.bodyEnd).includes("\\begin{")) return null
  const split = splitTable(source, cols.end, env.bodyEnd)
  if (split === null) return null
  return {
    kind: "table",
    start: env.start,
    end: env.end,
    aligns: columnAligns(cols.content),
    headerRows: split.headerRows,
    caption: null,
    rows: split.rows,
  }
}

function parseFigure(source: string, env: EnvSpan): TexBlock | null {
  const graphic = findCall(source, env.bodyStart, env.bodyEnd, "includegraphics")
  const group = graphic ? firstGroup(graphic) : null
  if (graphic === null || group === null) return null
  return {
    kind: "figure",
    start: env.start,
    end: env.end,
    asset: group.content.trim(),
    assetStart: group.contentStart,
    assetEnd: group.contentEnd,
    caption: findCaption(source, env.bodyStart, env.bodyEnd, null),
  }
}

function splitTable(
  source: string,
  from: number,
  to: number
): { headerRows: number; rows: TexTableRow[] } | null {
  const rows: TexTableRow[] = []
  let headerRows = 0
  let headerMarked = false
  let index = from
  let rowStart = from
  let brace = 0
  let math = false

  const flush = (rowEnd: number) => {
    const trimmed = trimRange(source, rowStart, rowEnd)
    if (trimmed.start < trimmed.end) {
      rows.push({
        start: trimmed.start,
        end: trimmed.end,
        cells: splitCells(source, trimmed.start, trimmed.end),
      })
    }
  }

  while (index < to) {
    const char = source[index]
    if (char === "%" && brace === 0 && !math && !isEscaped(source, index)) {
      while (index < to && source[index] !== "\n") index += 1
      continue
    }
    if (char === "$" && !isEscaped(source, index)) {
      math = !math
      index += 1
      continue
    }
    if (!math && char === "{") brace += 1
    else if (!math && char === "}" && brace > 0) brace -= 1
    if (!math && brace === 0 && char === "\\" && !isEscaped(source, index)) {
      const command = readCommand(source, index, to)
      const onlySpace = source.slice(rowStart, index).trim() === ""
      if (command && onlySpace && isRule(command.name)) {
        if (rows.length === 1 && !headerMarked) {
          headerRows = 1
          headerMarked = true
        }
        index = consumeRule(source, command, to)
        rowStart = index
        continue
      }
      if (command && (command.name === "\\" || command.name === "tabularnewline")) {
        flush(index)
        index = skipRowTail(source, command.end, to)
        rowStart = index
        continue
      }
    }
    index += 1
  }
  flush(to)
  return { headerRows, rows }
}

function splitCells(source: string, from: number, to: number): TexTableCell[] {
  const cells: TexTableCell[] = []
  let index = from
  let cellStart = from
  let brace = 0
  let math = false
  const push = (cellEnd: number) => {
    const trimmed = trimRange(source, cellStart, cellEnd)
    cells.push({
      start: trimmed.start,
      end: trimmed.end,
      inlines: parseInlines(source, trimmed.start, trimmed.end),
    })
  }
  while (index < to) {
    const char = source[index]
    if (char === "%" && brace === 0 && !math && !isEscaped(source, index)) {
      while (index < to && source[index] !== "\n") index += 1
      continue
    }
    if (char === "$" && !isEscaped(source, index)) {
      math = !math
      index += 1
      continue
    }
    if (!math && char === "{") brace += 1
    else if (!math && char === "}" && brace > 0) brace -= 1
    if (!math && brace === 0 && char === "&") {
      push(index)
      index += 1
      cellStart = index
      continue
    }
    index += 1
  }
  push(to)
  return cells
}

function scanHeader(source: string, from: number, to: number): {
  documentClass: TexArg | null
  packages: TexArg[]
  title: TexArg | null
  author: TexArg | null
  date: TexArg | null
  keywords: TexArg | null
} {
  let documentClass: TexArg | null = null
  const packages: TexArg[] = []
  const frontmatter: TexDocument["frontmatter"] = {
    title: null,
    author: null,
    date: null,
    keywords: null,
  }
  let index = from
  while (index < to) {
    if (source[index] === "%" && !isEscaped(source, index)) {
      while (index < to && source[index] !== "\n") index += 1
      continue
    }
    if (source[index] === "\\" && !isEscaped(source, index)) {
      const call = readCall(source, index, to, 1)
      const arg = call ? toArg(call) : null
      if (call && arg && call.name === "documentclass" && documentClass === null) {
        documentClass = arg
      } else if (call && arg && call.name === "usepackage") {
        packages.push(arg)
      } else if (call && arg && isFrontmatterKey(call.name) && frontmatter[call.name] === null) {
        frontmatter[call.name] = arg
      }
      const next = call && call.end > index ? call.end : index + 1
      index = next
      continue
    }
    index += 1
  }
  return { documentClass, packages, ...frontmatter }
}

function findNamedEnv(source: string, from: number, to: number, name: string): Call | null {
  return findCall(source, from, to, "begin", name)
}

function findNamedEnd(
  source: string,
  from: number,
  to: number,
  name: string
): Call | null {
  return findCall(source, from, to, "end", name)
}

function findBeginNamed(
  source: string,
  from: number,
  to: number,
  names: string[]
): EnvSpan | null {
  let index = from
  while (index < to) {
    if (source[index] === "%" && !isEscaped(source, index)) {
      while (index < to && source[index] !== "\n") index += 1
      continue
    }
    if (source[index] === "\\" && !isEscaped(source, index)) {
      const command = readCommand(source, index, to)
      if (command?.name === "begin") {
        const env = readEnvironment(source, index, to)
        if (env && names.includes(env.name) && env.end <= to) return env
        index = env && env.end > index ? env.end : index + 1
        continue
      }
      index = command && command.end > index ? command.end : index + 1
      continue
    }
    index += 1
  }
  return null
}

function findCaption(
  source: string,
  from: number,
  to: number,
  avoid: EnvSpan | null
): TexArg | null {
  let index = from
  while (index < to) {
    if (avoid && index >= avoid.start && index < avoid.end) {
      index = avoid.end
      continue
    }
    if (source[index] === "%" && !isEscaped(source, index)) {
      while (index < to && source[index] !== "\n") index += 1
      continue
    }
    if (source[index] === "\\" && !isEscaped(source, index)) {
      const call = readCall(source, index, to, 1)
      const arg = call?.name === "caption" ? (call ? toArg(call) : null) : null
      if (call && arg && (avoid === null || call.start < avoid.start || call.start >= avoid.end)) {
        return arg
      }
      index = call && call.end > index ? call.end : index + 1
      continue
    }
    index += 1
  }
  return null
}

function findCall(
  source: string,
  from: number,
  to: number,
  name: string,
  group?: string
): Call | null {
  let index = from
  while (index < to) {
    if (source[index] === "%" && !isEscaped(source, index)) {
      while (index < to && source[index] !== "\n") index += 1
      continue
    }
    if (source[index] === "\\" && !isEscaped(source, index)) {
      const call = readCall(source, index, to, 1)
      if (
        call?.name === name &&
        (group === undefined || firstGroup(call)?.content === group)
      ) {
        return call
      }
      index = call && call.end > index ? call.end : index + 1
      continue
    }
    index += 1
  }
  return null
}

function readEnvironment(source: string, index: number, limit: number): EnvSpan | null {
  const begin = readCall(source, index, limit, 1)
  const name = begin ? firstGroup(begin)?.content : undefined
  if (begin === null || begin.name !== "begin" || name === undefined) return null
  let depth = 1
  let cursor = begin.end
  while (cursor < limit) {
    if (source[cursor] === "%" && !isEscaped(source, cursor)) {
      while (cursor < limit && source[cursor] !== "\n") cursor += 1
      continue
    }
    if (source[cursor] === "\\" && !isEscaped(source, cursor)) {
      const command = readCommand(source, cursor, limit)
      if (command?.name === "begin" || command?.name === "end") {
        const call = readCall(source, cursor, limit, 1)
        if (call && firstGroup(call)?.content === name) {
          if (command.name === "begin") depth += 1
          else {
            depth -= 1
            if (depth === 0) {
              return {
                name,
                start: begin.start,
                beginEnd: begin.end,
                bodyStart: begin.end,
                bodyEnd: call.start,
                end: call.end,
              }
            }
          }
        }
        cursor = call && call.end > cursor ? call.end : cursor + 1
        continue
      }
      cursor = command && command.end > cursor ? command.end : cursor + 1
      continue
    }
    cursor += 1
  }
  return null
}

function paragraphEnd(source: string, from: number, to: number): number {
  let index = from
  let end = from
  while (index < to) {
    if (source[index] === "\n") {
      const next = index + 1
      if (next >= to || source[next] === "\n" || isLineStructural(source, next, to)) {
        end = index
        break
      }
    }
    index += 1
    end = index
  }
  return trimRange(source, from, end).end
}

function isLineStructural(source: string, lineStart: number, limit: number): boolean {
  let index = lineStart
  while (index < limit && (source[index] === " " || source[index] === "\t")) index += 1
  if (index >= limit) return false
  if (source.startsWith("$$", index) && !isEscaped(source, index)) return true
  if (source[index] !== "\\") return false
  const command = readCommand(source, index, limit)
  if (command === null) return false
  if (command.name === "[") return true
  return STRUCTURAL.has(command.name)
}

function columnAligns(spec: string): Array<"left" | "center" | "right"> {
  const aligns: Array<"left" | "center" | "right"> = []
  let index = 0
  while (index < spec.length) {
    const char = spec[index]
    if (char === "l") aligns.push("left")
    else if (char === "c") aligns.push("center")
    else if (char === "r") aligns.push("right")
    else if (char === "|") {
      index += 1
      continue
    } else if (char === "p" || char === "m" || char === "b") {
      if (spec[index + 1] !== "{") return aligns
      const group = readGroup(spec, index + 1, spec.length)
      if (group === null) return aligns
      aligns.push("left")
      index = group.end
      continue
    } else if (char !== undefined && /\s/u.test(char)) {
      index += 1
      continue
    } else return aligns
    index += 1
  }
  return aligns
}

function readCall(source: string, index: number, limit: number, groups: number): Call | null {
  const command = readCommand(source, index, limit)
  if (command === null || command.name === "\\") return null
  let cursor = command.end
  let starred = false
  if (source[cursor] === "*") {
    starred = true
    cursor += 1
  }
  const args: Piece[] = []
  let look = skipInlineSpace(source, cursor, limit)
  if (source[look] === "[") {
    const optional = readBracket(source, look, limit)
    if (optional) {
      args.push(optional)
      look = skipInlineSpace(source, optional.end, limit)
    }
  }
  let consumed = 0
  while (consumed < groups && source[look] === "{") {
    const group = readGroup(source, look, limit)
    if (group === null) break
    args.push(group)
    consumed += 1
    look = skipInlineSpace(source, group.end, limit)
  }
  const end = args.at(-1)?.end ?? cursor
  return { name: command.name, starred, start: index, end, args }
}

function readCommand(
  source: string,
  index: number,
  limit: number
): { name: string; end: number } | null {
  if (source[index] !== "\\" || index + 1 >= limit) return null
  const next = source[index + 1]
  if (next === undefined) return null
  if (/[a-zA-Z]/u.test(next)) {
    let cursor = index + 2
    while (cursor < limit && /[a-zA-Z]/u.test(source[cursor] ?? "")) cursor += 1
    return { name: source.slice(index + 1, cursor), end: cursor }
  }
  return { name: next, end: index + 2 }
}

function readGroup(source: string, open: number, limit: number): Piece | null {
  if (source[open] !== "{") return null
  let depth = 1
  let index = open + 1
  while (index < limit) {
    const char = source[index]
    if (char === "\\") {
      index += 2
      continue
    }
    if (char === "%") {
      while (index < limit && source[index] !== "\n") index += 1
      continue
    }
    if (char === "{") depth += 1
    else if (char === "}") {
      depth -= 1
      if (depth === 0) {
        return piece("group", source, open, index + 1, open + 1, index)
      }
    }
    index += 1
  }
  return null
}

function readBracket(source: string, open: number, limit: number): Piece | null {
  if (source[open] !== "[") return null
  let index = open + 1
  while (index < limit) {
    if (source[index] === "\\") {
      index += 2
      continue
    }
    if (source[index] === "]") {
      return piece("optional", source, open, index + 1, open + 1, index)
    }
    index += 1
  }
  return null
}

function readVerb(source: string, index: number, limit: number): number | null {
  let cursor = index
  if (source[cursor] === "*") cursor += 1
  const delimiter = source[cursor]
  if (delimiter === undefined || delimiter === "\n") return null
  const close = source.indexOf(delimiter, cursor + 1)
  if (close < 0 || close >= limit) return null
  return close + 1
}

function findCommand(
  source: string,
  name: string,
  from: number,
  to: number
): { start: number; end: number } | null {
  let index = from
  while (index < to) {
    if (source[index] === "%" && !isEscaped(source, index)) {
      while (index < to && source[index] !== "\n") index += 1
      continue
    }
    if (source[index] === "\\" && !isEscaped(source, index)) {
      const command = readCommand(source, index, to)
      if (command?.name === name) return command === null ? null : { start: index, end: command.end }
      index = command && command.end > index ? command.end : index + 1
      continue
    }
    index += 1
  }
  return null
}

function findDollarClose(
  source: string,
  from: number,
  to: number,
  display: boolean
): number | null {
  let index = from
  while (index < to) {
    if (!display && source[index] === "\n") return null
    if (display && source.startsWith("$$", index) && !isEscaped(source, index)) return index
    if (!display && source[index] === "$" && !isEscaped(source, index)) return index
    index += 1
  }
  return null
}

function piece(
  kind: Piece["kind"],
  source: string,
  start: number,
  end: number,
  contentStart: number,
  contentEnd: number
): Piece {
  return {
    kind,
    start,
    end,
    contentStart,
    contentEnd,
    content: source.slice(contentStart, contentEnd),
  }
}

function firstGroup(call: Call | null): Piece | null {
  return call?.args.find((arg) => arg.kind === "group") ?? null
}

function toArg(call: Call): TexArg | null {
  const group = firstGroup(call)
  if (group === null) return null
  return {
    start: call.start,
    end: call.end,
    content: group.content,
    contentStart: group.contentStart,
    contentEnd: group.contentEnd,
  }
}

function trimRange(source: string, start: number, end: number): { start: number; end: number } {
  let left = start
  let right = end
  while (left < right && /\s/u.test(source[left] ?? "")) left += 1
  while (right > left && /\s/u.test(source[right - 1] ?? "")) right -= 1
  return { start: left, end: right }
}

function skipIgnorable(source: string, index: number, limit: number): number {
  let cursor = index
  while (cursor < limit) {
    const char = source[cursor]
    if (char !== undefined && /\s/u.test(char)) {
      cursor += 1
      continue
    }
    if (char === "%" && !isEscaped(source, cursor)) {
      while (cursor < limit && source[cursor] !== "\n") cursor += 1
      continue
    }
    break
  }
  return cursor
}

function skipInlineSpace(source: string, index: number, limit: number): number {
  let cursor = index
  while (cursor < limit && (source[cursor] === " " || source[cursor] === "\t")) cursor += 1
  return cursor
}

function skipRowTail(source: string, index: number, limit: number): number {
  let cursor = index
  if (source[cursor] === "*") cursor += 1
  if (source[cursor] === "[") {
    const bracket = readBracket(source, cursor, limit)
    if (bracket) cursor = bracket.end
  }
  return cursor
}

function consumeRule(
  source: string,
  command: { name: string; end: number },
  limit: number
): number {
  if (command.name !== "cline") return command.end
  const look = skipInlineSpace(source, command.end, limit)
  if (source[look] !== "{") return command.end
  return readGroup(source, look, limit)?.end ?? command.end
}

function isRule(name: string): boolean {
  return (
    name === "toprule" ||
    name === "midrule" ||
    name === "bottomrule" ||
    name === "hline" ||
    name === "cline"
  )
}

function spacingChar(name: string): string | null {
  if ("%$&#_{}".includes(name)) return name
  if (name === " ") return " "
  if (name === "," || name === ";" || name === ":") return "\u2009"
  if (name === "!") return ""
  return null
}

function isStyle(name: string): name is StyleCommand {
  return (STYLES as readonly string[]).includes(name)
}

function isFrontmatterKey(name: string): name is keyof TexDocument["frontmatter"] {
  return name === "title" || name === "author" || name === "date" || name === "keywords"
}

function isEscaped(source: string, index: number): boolean {
  let slashes = 0
  for (let cursor = index - 1; cursor >= 0 && source[cursor] === "\\"; cursor -= 1) {
    slashes += 1
  }
  return slashes % 2 === 1
}
