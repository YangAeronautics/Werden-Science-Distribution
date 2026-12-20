import { strToU8, unzipSync, zipSync } from "fflate"

export interface SheetCell {
  text: string
  formula?: string
  bold?: boolean
  color?: string
  fill?: string
  align?: "left" | "center" | "right"
}

export interface SheetMerge {
  row: number
  col: number
  rows: number
  cols: number
}

export interface SheetGrid {
  name: string
  rows: SheetCell[][]
  merges: SheetMerge[]
  hiddenRows: number[]
  hiddenCols: number[]
  freezeRows: number
  freezeCols: number
  colWidths: number[]
  warnings: string[]
  formulaRisk: boolean
}

const NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"

function textOf(bytes: Uint8Array | undefined): string {
  if (bytes === undefined) return ""
  return new TextDecoder().decode(bytes)
}

function xml(source: string): Document {
  return new DOMParser().parseFromString(source, "application/xml")
}

function children(node: Element | Document, name: string): Element[] {
  const list = node instanceof Document ? [...node.documentElement.children] : [...node.children]
  return list.filter((child) => child.localName === name)
}

function first(node: Element | Document, name: string): Element | undefined {
  return children(node, name)[0]
}

function columnIndex(cell: string): number {
  const letters = /^[A-Z]+/.exec(cell)?.[0] ?? "A"
  let value = 0
  for (const char of letters) value = value * 26 + (char.charCodeAt(0) - 64)
  return value - 1
}

function rowIndex(cell: string): number {
  const digits = /(\d+)$/.exec(cell)?.[1]
  return digits === undefined ? 0 : Number(digits) - 1
}

function colorOf(node: Element | undefined): string | undefined {
  if (node === undefined) return undefined
  const rgb = node.getElementsByTagNameNS(NS, "srgbClr")[0]?.getAttribute("val")
    ?? node.getAttribute("rgb")
  if (rgb === null || rgb === undefined) return undefined
  const hex = rgb.length === 8 ? rgb.slice(2) : rgb
  if (!/^[0-9A-Fa-f]{6}$/.test(hex)) return undefined
  return `#${hex}`
}

interface StyleTable {
  fonts: Array<{ bold?: boolean; color?: string }>
  fills: Array<string | undefined>
  xfs: Array<{ font: number; fill: number; align?: "left" | "center" | "right" }>
}

function readStyles(source: string): StyleTable {
  const root = xml(source).documentElement
  const fonts = children(first(root, "fonts") ?? root, "font").map((font) => {
    const color = colorOf(first(font, "color"))
    return {
      ...(children(font, "b").length > 0 ? { bold: true } : {}),
      ...(color !== undefined ? { color } : {}),
    }
  })
  const fills = children(first(root, "fills") ?? root, "fill").map((fill) => {
    const pattern = first(fill, "patternFill")
    if (pattern?.getAttribute("patternType") !== "solid") return undefined
    return colorOf(first(pattern, "fgColor"))
  })
  const xfs = children(first(root, "cellXfs") ?? root, "xf").map((xf) => {
    const horizontal = first(xf, "alignment")?.getAttribute("horizontal")
    const item: StyleTable["xfs"][number] = {
      font: Number(xf.getAttribute("fontId") ?? 0),
      fill: Number(xf.getAttribute("fillId") ?? 0),
    }
    if (horizontal === "left" || horizontal === "center" || horizontal === "right") item.align = horizontal
    return item
  })
  return { fonts, fills, xfs }
}

function sharedStrings(source: string): string[] {
  const root = xml(source).documentElement
  return children(root, "si").map((item) =>
    [...item.getElementsByTagNameNS(NS, "t")].map((node) => node.textContent ?? "").join(""),
  )
}

function sheetPaths(files: Record<string, Uint8Array>): Array<{ name: string; path: string }> {
  const workbook = xml(textOf(files["xl/workbook.xml"])).documentElement
  const rels = xml(textOf(files["xl/_rels/workbook.xml.rels"])).documentElement
  const targets = new Map<string, string>()
  for (const rel of [...rels.getElementsByTagName("*")].filter((node) => node.localName === "Relationship")) {
    const id = rel.getAttribute("Id")
    const target = rel.getAttribute("Target")
    if (id !== null && target !== null) targets.set(id, target.replace(/^\//, ""))
  }
  return children(first(workbook, "sheets") ?? workbook, "sheet").map((sheet) => {
    const id = [...sheet.attributes].find((attribute) => attribute.localName === "id")?.value ?? ""
    const target = targets.get(id) ?? ""
    const path = target.startsWith("xl/") ? target : `xl/${target}`
    return { name: sheet.getAttribute("name") ?? "Sheet", path }
  })
}

function readSheet(name: string, source: string, strings: string[], styles: StyleTable): SheetGrid {
  const root = xml(source).documentElement
  const warnings: string[] = []
  const pane = root.getElementsByTagNameNS(NS, "pane")[0]
  const freezeRows = Number(pane?.getAttribute("ySplit") ?? 0)
  const freezeCols = Number(pane?.getAttribute("xSplit") ?? 0)
  const hiddenCols: number[] = []
  const colWidths: number[] = []
  for (const col of root.getElementsByTagNameNS(NS, "col")) {
    const min = Number(col.getAttribute("min") ?? 1) - 1
    const max = Number(col.getAttribute("max") ?? min + 1) - 1
    const width = Math.round(Number(col.getAttribute("width") ?? 10) * 8)
    for (let index = min; index <= max; index += 1) {
      colWidths[index] = width
      if (col.getAttribute("hidden") === "1") hiddenCols.push(index)
    }
  }
  const rows: SheetCell[][] = []
  const hiddenRows: number[] = []
  let formulaRisk = false
  for (const row of root.getElementsByTagNameNS(NS, "row")) {
    const rowNumber = Number(row.getAttribute("r") ?? rows.length + 1) - 1
    if (row.getAttribute("hidden") === "1") hiddenRows.push(rowNumber)
    const cells: SheetCell[] = rows[rowNumber] ?? []
    rows[rowNumber] = cells
    for (const cell of [...row.children].filter((node) => node.localName === "c")) {
      const ref = cell.getAttribute("r") ?? "A1"
      const style = styles.xfs[Number(cell.getAttribute("s") ?? 0)]
      const font = styles.fonts[style?.font ?? 0]
      const fill = styles.fills[style?.fill ?? 0]
      const formula = [...cell.children].find((node) => node.localName === "f")?.textContent ?? undefined
      const raw = [...cell.children].find((node) => node.localName === "v")?.textContent ?? ""
      const inline = [...cell.getElementsByTagNameNS(NS, "t")].map((node) => node.textContent ?? "").join("")
      let text = inline
      if (cell.getAttribute("t") === "s") text = strings[Number(raw)] ?? ""
      else if (inline.length === 0) text = raw
      if (formula !== undefined && raw.length === 0 && inline.length === 0) formulaRisk = true
      cells[columnIndex(ref)] = {
        text,
        ...(formula !== undefined && formula.length > 0 ? { formula } : {}),
        ...(font?.bold ? { bold: true } : {}),
        ...(font?.color !== undefined ? { color: font.color } : {}),
        ...(fill !== undefined ? { fill } : {}),
        ...(style?.align !== undefined ? { align: style.align } : {}),
      }
    }
  }
  const merges: SheetMerge[] = []
  for (const merge of root.getElementsByTagNameNS(NS, "mergeCell")) {
    const ref = merge.getAttribute("ref") ?? ""
    const [start, end] = ref.split(":")
    if (start === undefined || end === undefined) continue
    const row = rowIndex(start)
    const col = columnIndex(start)
    merges.push({
      row,
      col,
      rows: rowIndex(end) - row + 1,
      cols: columnIndex(end) - col + 1,
    })
  }
  const width = rows.reduce((max, row) => Math.max(max, row.length), 0)
  const dense = rows.map((row) => Array.from({ length: width }, (_, index) => row[index] ?? { text: "" }))
  return {
    name,
    rows: dense,
    merges,
    hiddenRows,
    hiddenCols,
    freezeRows,
    freezeCols,
    colWidths,
    warnings,
    formulaRisk,
  }
}

export function readXlsx(data: Uint8Array): SheetGrid[] {
  const files = unzipSync(data)
  const warnings: string[] = []
  if (Object.keys(files).some((path) => path.startsWith("xl/drawings/"))) {
    warnings.push("检测到图表、图片或形状，表格预览没有画出它们。")
  }
  const strings = sharedStrings(textOf(files["xl/sharedStrings.xml"]))
  const styles = readStyles(textOf(files["xl/styles.xml"]))
  return sheetPaths(files).map((sheet) => {
    const grid = readSheet(sheet.name, textOf(files[sheet.path]), strings, styles)
    return { ...grid, warnings: [...warnings, ...grid.warnings] }
  })
}

function entry(path: string, source: string): [string, Uint8Array] {
  return [path, strToU8(source)]
}

/** 演示用的小工作簿：冻结标题、合并、字体、填充和公式缓存。 */
export function sampleWorkbookBytes(): Uint8Array {
  const shared = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="${NS}" count="4" uniqueCount="4">
  <si><t>工况</t></si>
  <si><t>半径 mm</t></si>
  <si><t>锐前缘</t></si>
  <si><t>钝化</t></si>
</sst>`
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="${NS}">
  <fonts count="2">
    <font><sz val="11"/><color rgb="FF1C1917"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FF1C1917"/><name val="Calibri"/></font>
  </fonts>
  <fills count="3">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE7E5E4"/></patternFill></fill>
  </fills>
  <borders count="1"><border/></borders>
  <cellXfs count="3">
    <xf fontId="0" fillId="0" borderId="0"/>
    <xf fontId="1" fillId="2" borderId="0" applyFont="1" applyFill="1"/>
    <xf fontId="0" fillId="0" borderId="0" applyAlignment="1"><alignment horizontal="right"/></xf>
  </cellXfs>
</styleSheet>`
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="${NS}">
  <sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
  <cols><col min="1" max="1" width="16" customWidth="1"/><col min="2" max="2" width="14" customWidth="1"/></cols>
  <sheetData>
    <row r="1"><c r="A1" t="s" s="1"><v>0</v></c><c r="B1" t="s" s="1"><v>1</v></c></row>
    <row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2" s="2"><v>0</v></c></row>
    <row r="3"><c r="A3" t="s"><v>3</v></c><c r="B3" s="2"><f>B2+3</f><v>3</v></c></row>
    <row r="4"><c r="A4" t="s" s="1"><v>3</v></c><c r="B4"/></row>
  </sheetData>
  <mergeCells count="1"><mergeCell ref="A4:B4"/></mergeCells>
</worksheet>`
  const drawing = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<wsDr xmlns="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing"/>`
  const zipped = zipSync(
    Object.fromEntries([
      entry("xl/workbook.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="${NS}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="工况" sheetId="1" r:id="rId1"/></sheets></workbook>`),
      entry("xl/_rels/workbook.xml.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`),
      entry("xl/sharedStrings.xml", shared),
      entry("xl/styles.xml", styles),
      entry("xl/worksheets/sheet1.xml", sheet),
      entry("xl/drawings/drawing1.xml", drawing),
    ]),
  )
  return zipped
}
