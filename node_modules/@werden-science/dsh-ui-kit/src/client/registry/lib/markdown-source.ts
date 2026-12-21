/**
 * Markdown 公式占位与表格引用保护。
 *
 * 行为对齐文献仓 `src/ui/vendor/zhunxing/markdown`（只读核，来源 zhunxing-ui）：
 * 先把 `$…$` / `$$…$$` 以及 `\(...\)` / `\[...\]` 换成不含 Markdown 元字符的占位符，
 * 避免 marked 把公式里的 `*`、`_`、反斜杠拆掉；代码块里的占位符再还原成字面 LaTeX，
 * 绝不把代码当公式。表格单元格里的 `[[paper:id|年份]]` 会把 `|` 转义，避免 GFM
 * 把它当成列分隔符。
 */

export interface MathAtomData {
  tex: string
  display: boolean
  raw: string
}

export interface MathAtoms extends Array<MathAtomData> {
  readonly tokenSource: string
  readonly tokenTest: RegExp
}

const TOKEN_PREFIXES = ["MDMATH", "MDMATHQ", "MDMATHQQ", "MDMATHQQQ"]
const TOKEN_SUFFIX = "MD"

type MathRange = { from: number; to: number; tex: string; display: boolean }
type MathOpen = { at: number; kind: "dollar" | "paren" | "bracket" }

function nextMathOpen(source: string, from: number): MathOpen | null {
  for (let index = from; index < source.length; index += 1) {
    const char = source[index]
    if (char === "$" && !isEscaped(source, index)) return { at: index, kind: "dollar" }
    if (char !== "\\" || isEscaped(source, index)) continue
    const next = source[index + 1]
    if (next === "(") return { at: index, kind: "paren" }
    if (next === "[") return { at: index, kind: "bracket" }
  }
  return null
}

export function findMathRanges(text: string): MathRange[] {
  const source = String(text ?? "")
  const found: MathRange[] = []
  let index = 0
  while (index < source.length) {
    const open = nextMathOpen(source, index)
    if (open === null) break
    if (open.kind === "dollar") {
      const display = source[open.at + 1] === "$"
      const delimiter = display ? 2 : 1
      const innerFrom = open.at + delimiter
      if (!display && (innerFrom >= source.length || /\s/u.test(source[innerFrom] ?? ""))) {
        index = innerFrom
        continue
      }
      let close = -1
      for (let cursor = innerFrom; cursor < source.length; cursor += 1) {
        if (display) {
          if (source.startsWith("$$", cursor) && !isEscaped(source, cursor)) {
            close = cursor
            break
          }
          if (source.startsWith("\n\n", cursor)) break
        } else if (source[cursor] === "$" && !isEscaped(source, cursor)) {
          close = cursor
          break
        } else if (source[cursor] === "\n") {
          break
        }
      }
      if (close === -1 || close === innerFrom) {
        index = close === -1 ? innerFrom : close + delimiter
        continue
      }
      if (!display && /\s/u.test(source[close - 1] ?? "")) {
        index = innerFrom
        continue
      }
      if (display && source.slice(innerFrom, close).trim() === "") {
        index = close + delimiter
        continue
      }
      found.push({
        from: open.at,
        to: close + delimiter,
        tex: source.slice(innerFrom, close),
        display,
      })
      index = close + delimiter
      continue
    }
    const display = open.kind === "bracket"
    const closer = display ? "\\]" : "\\)"
    const innerFrom = open.at + 2
    let close = -1
    for (let cursor = innerFrom; cursor < source.length; cursor += 1) {
      if (source.startsWith(closer, cursor) && !isEscaped(source, cursor)) {
        close = cursor
        break
      }
      if (!display && source[cursor] === "\n") break
      if (display && source.startsWith("\n\n", cursor)) break
    }
    if (close === -1 || close === innerFrom) {
      index = open.at + 1
      continue
    }
    if (display && source.slice(innerFrom, close).trim() === "") {
      index = close + 2
      continue
    }
    found.push({
      from: open.at,
      to: close + 2,
      tex: source.slice(innerFrom, close),
      display,
    })
    index = close + 2
  }
  return found
}

export function protectMath(source: string): { text: string; atoms: MathAtoms } {
  const text = String(source ?? "")
  const prefix =
    TOKEN_PREFIXES.find((candidate) => !new RegExp(`${candidate}\\d+${TOKEN_SUFFIX}`, "u").test(text)) ??
    `${TOKEN_PREFIXES[0]}X`
  const tokenSource = `${prefix}\\d+${TOKEN_SUFFIX}`
  const tokenTest = new RegExp(`^${prefix}(\\d+)${TOKEN_SUFFIX}$`, "u")
  const ranges = findMathRanges(text)
  const atoms: MathAtomData[] = []
  let result = ""
  let cursor = 0
  for (const range of ranges) {
    if (range.from < cursor) continue
    result += text.slice(cursor, range.from)
    result += `${prefix}${atoms.length}${TOKEN_SUFFIX}`
    atoms.push({
      tex: range.tex,
      display: range.display,
      raw: text.slice(range.from, range.to),
    })
    cursor = range.to
  }
  result += text.slice(cursor)
  const view = atoms as MathAtoms
  Object.defineProperty(view, "tokenSource", { value: tokenSource })
  Object.defineProperty(view, "tokenTest", { value: tokenTest })
  return { text: result, atoms: view }
}

export function mathAtomIndexOf(value: string, atoms: MathAtoms): number | null {
  const matched = atoms.tokenTest.exec(String(value ?? ""))
  return matched === null ? null : Number(matched[1])
}

export function restoreMath(value: string, atoms: MathAtoms): string {
  return String(value ?? "").replace(new RegExp(atoms.tokenSource, "gu"), (whole) => {
    const index = mathAtomIndexOf(whole, atoms)
    const atom = index === null ? undefined : atoms[index]
    return atom === undefined ? whole : atom.raw
  })
}

export function displayMathOnly(value: string, atoms: MathAtoms): MathAtomData | null {
  const index = mathAtomIndexOf(String(value ?? "").trim(), atoms)
  if (index === null) return null
  const atom = atoms[index]
  return atom?.display === true ? atom : null
}

const CITATION_IN_TABLE = /\[\[paper:([^\]|\\]+)\|([^\]]*)\]\]/gu
const ENDS_TABLE =
  /^ {0,3}(?:#{1,6}(?:\s|$)|`{3,}|~{3,}|>|(?:[-*+]|\d{1,9}[.)])\s|(?:-[\t ]*){3,}$|(?:\*[\t ]*){3,}$|(?:_[\t ]*){3,}$)/u

function delimiterCells(line: string): string[] | null {
  let text = line.trim()
  if (text === "" || !text.includes("|")) return null
  if (text.startsWith("|")) text = text.slice(1)
  if (text.endsWith("|")) text = text.slice(0, -1)
  const cells = text.split("|").map((cell) => cell.trim())
  return cells.every((cell) => /^:?-+:?$/u.test(cell)) ? cells : null
}

function mapTableCitationPipes(source: string, pipe: string): string {
  const lines = String(source ?? "").split("\n")
  let inTable = false
  return lines
    .map((line, index) => {
      if (inTable) {
        if (line.trim() === "" || ENDS_TABLE.test(line)) {
          inTable = false
          return line
        }
      } else {
        const next = lines[index + 1]
        if (!(line.includes("|") && next !== undefined && delimiterCells(next) !== null)) return line
        inTable = true
      }
      return line.replace(CITATION_IN_TABLE, `[[paper:$1${pipe}$2]]`)
    })
    .join("\n")
}

export function protectTableCitationPipes(source: string): string {
  return mapTableCitationPipes(source, "\\|")
}

function isEscaped(source: string, index: number): boolean {
  let slashes = 0
  for (let cursor = index - 1; cursor >= 0 && source[cursor] === "\\"; cursor -= 1) {
    slashes += 1
  }
  return slashes % 2 === 1
}
