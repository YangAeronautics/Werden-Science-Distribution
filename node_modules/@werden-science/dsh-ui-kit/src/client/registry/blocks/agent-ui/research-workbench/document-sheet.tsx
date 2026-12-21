"use client"

import * as React from "react"

import { cn } from "../../../lib/utils.ts"
import { Button } from "../../../ui/button.tsx"

import { parseDelimited } from "./document-source.ts"
import { readXlsx, type SheetCell, type SheetGrid } from "./xlsx-read.ts"

function csvGrid(text: string, delimiter: string): SheetGrid[] {
  const parsed = parseDelimited(text, delimiter)
  if (parsed.failed) return []
  const width = parsed.rows.reduce((max, row) => Math.max(max, row.length), 0)
  return [{
    name: "表",
    rows: parsed.rows.map((row) => Array.from({ length: width }, (_, index) => ({ text: row[index] ?? "" }))),
    merges: [],
    hiddenRows: [],
    hiddenCols: [],
    freezeRows: 0,
    freezeCols: 0,
    colWidths: [],
    warnings: [],
    formulaRisk: false,
  }]
}

function coveredCells(grid: SheetGrid): Set<string> {
  const covered = new Set<string>()
  for (const merge of grid.merges) {
    for (let row = merge.row; row < merge.row + merge.rows; row += 1) {
      for (let col = merge.col; col < merge.col + merge.cols; col += 1) {
        if (row === merge.row && col === merge.col) continue
        covered.add(`${row}:${col}`)
      }
    }
  }
  return covered
}

function mergeAt(grid: SheetGrid, row: number, col: number) {
  return grid.merges.find((merge) => merge.row === row && merge.col === col)
}

export function SheetPreview({
  title,
  text,
  delimiter,
  bytes,
  legacy,
  onOpenExternal,
  headerMode = "none",
  stickyRowNumbers = false,
  onColumnInspect,
}: {
  title: string
  text?: string
  delimiter?: "," | "\t"
  bytes?: Uint8Array
  /** xls 不是 zip。解不开时说明原因，并交给系统应用。 */
  legacy?: boolean
  onOpenExternal?: () => void
  /** 仅在来源声明表头时启用。未声明时不猜测第一行的含义。 */
  headerMode?: "first-row" | "none"
  /** 固定原表行号，不插入数据矩阵或复制选区。 */
  stickyRowNumbers?: boolean
  /** 原表列索引（从 0 起，包含隐藏列）和未加工的列名；同名列仍可区分。 */
  onColumnInspect?: (index: number, label: string) => void
}) {
  const grids = React.useMemo(() => {
    if (text !== undefined && delimiter !== undefined) {
      const parsed = parseDelimited(text, delimiter)
      if (parsed.failed) return { failed: true as const, grids: [] as SheetGrid[] }
      return { failed: false as const, grids: csvGrid(text, delimiter) }
    }
    if (bytes === undefined) return { failed: false as const, grids: [] as SheetGrid[] }
    try {
      return { failed: false as const, grids: readXlsx(bytes) }
    } catch {
      return { failed: true as const, grids: [] as SheetGrid[] }
    }
  }, [bytes, delimiter, text])
  const [sheet, setSheet] = React.useState(0)
  const [anchor, setAnchor] = React.useState<{ row: number; col: number }>({ row: 0, col: 0 })
  const [focus, setFocus] = React.useState<{ row: number; col: number }>({ row: 0, col: 0 })
  const active = grids.grids[sheet] ?? grids.grids[0]
  const covered = React.useMemo(() => (active === undefined ? new Set<string>() : coveredCells(active)), [active])

  if (grids.failed || active === undefined) {
    return (
      <div className="flex flex-1 flex-col items-start gap-3 p-4">
        <p className="text-sm text-foreground">
          {legacy ? "xls 打不开。浏览器表格只读取 xlsx、csv 和 tsv。" : "这份表格的结构无法读取。"}
        </p>
        {onOpenExternal ? (
          <Button type="button" variant="outline" size="sm" onClick={onOpenExternal}>
            用系统应用打开
          </Button>
        ) : null}
      </div>
    )
  }

  const selected = active.rows[focus.row]?.[focus.col]
  const formula = selected?.formula !== undefined ? `=${selected.formula}` : selected?.text ?? ""
  const rowStart = Math.min(anchor.row, focus.row)
  const rowEnd = Math.max(anchor.row, focus.row)
  const colStart = Math.min(anchor.col, focus.col)
  const colEnd = Math.max(anchor.col, focus.col)

  const copySelection = () => {
    const lines: string[] = []
    for (let row = rowStart; row <= rowEnd; row += 1) {
      if (active.hiddenRows.includes(row)) continue
      const cells: string[] = []
      for (let col = colStart; col <= colEnd; col += 1) {
        if (active.hiddenCols.includes(col)) continue
        cells.push(active.rows[row]?.[col]?.text ?? "")
      }
      lines.push(cells.join("\t"))
    }
    void navigator.clipboard?.writeText(lines.join("\n"))
  }

  return (
    <div data-slot="document-sheet" className="flex min-h-0 min-w-0 flex-1 flex-col bg-background text-foreground">
      {active.warnings.map((warning) => (
        <p key={warning} className="border-b bg-muted px-3 py-2 text-xs text-muted-foreground">{warning}</p>
      ))}
      {active.formulaRisk ? (
        <p className="border-b bg-warning/15 px-3 py-2 text-xs text-foreground">有的公式没有保存结果，显示的值可能不完整。</p>
      ) : null}
      <div className="flex items-center gap-2 border-b px-3 py-1.5">
        <span className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
          {columnName(focus.col)}{focus.row + 1}
        </span>
        <div className="min-w-0 flex-1 overflow-x-auto font-mono text-xs whitespace-nowrap">{formula}</div>
        <Button type="button" variant="outline" size="sm" onClick={copySelection}>复制</Button>
      </div>
      <div className={cn("min-h-0 flex-1 overflow-auto", stickyRowNumbers && "scroll-pl-14")}>
        <table aria-label={title} className={cn("border-separate border-spacing-0 text-xs", stickyRowNumbers && "tabular-nums")}>
          <tbody>
            {active.rows.map((row, rowIndex) => {
              if (active.hiddenRows.includes(rowIndex)) return null
              const header = headerMode === "first-row" && rowIndex === 0
              const sticky = header || rowIndex < active.freezeRows
              return (
                <tr key={`${active.name}-${rowIndex}`}>
                  {stickyRowNumbers ? (
                    <th
                      data-slot="sheet-row-number"
                      scope={header ? "col" : "row"}
                      className={cn(
                        "sticky left-0 z-10 select-none border bg-muted px-2 py-1 text-right font-mono font-normal text-muted-foreground",
                        sticky && "top-0 z-20",
                      )}
                    >
                      {header ? "行号" : rowIndex + 1}
                    </th>
                  ) : null}
                  {row.map((cell, colIndex) => {
                    if (active.hiddenCols.includes(colIndex) || covered.has(`${rowIndex}:${colIndex}`)) return null
                    const merge = mergeAt(active, rowIndex, colIndex)
                    const selectedCell = rowIndex >= rowStart && rowIndex <= rowEnd && colIndex >= colStart && colIndex <= colEnd
                    return (
                      <SheetTd
                        key={`${rowIndex}-${colIndex}`}
                        cell={cell}
                        width={active.colWidths[colIndex]}
                        rowSpan={merge?.rows}
                        colSpan={merge?.cols}
                        sticky={sticky}
                        header={header}
                        column={colIndex}
                        onInspect={header ? onColumnInspect : undefined}
                        selected={selectedCell}
                        onClick={(event) => {
                          if (event.shiftKey) setFocus({ row: rowIndex, col: colIndex })
                          else {
                            setAnchor({ row: rowIndex, col: colIndex })
                            setFocus({ row: rowIndex, col: colIndex })
                          }
                        }}
                      />
                    )
                  })}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {grids.grids.length > 1 ? (
        <div className="flex gap-1 overflow-x-auto border-t px-2 py-1">
          {grids.grids.map((item, index) => (
            <button
              key={item.name}
              type="button"
              aria-pressed={index === sheet}
              onClick={() => {
                setSheet(index)
                setAnchor({ row: 0, col: 0 })
                setFocus({ row: 0, col: 0 })
              }}
              className={cn(
                "rounded-md px-2 py-1 text-xs",
                index === sheet ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:bg-muted",
              )}
            >
              {item.name}
            </button>
          ))}
        </div>
      ) : (
        <p className="sr-only">{title}</p>
      )}
    </div>
  )
}

function columnName(index: number): string {
  let value = index + 1
  let name = ""
  while (value > 0) {
    const remainder = (value - 1) % 26
    name = String.fromCharCode(65 + remainder) + name
    value = Math.floor((value - 1) / 26)
  }
  return name
}

function SheetTd({
  cell,
  width,
  rowSpan,
  colSpan,
  sticky,
  header,
  column,
  onInspect,
  selected,
  onClick,
}: {
  cell: SheetCell
  width: number | undefined
  rowSpan: number | undefined
  colSpan: number | undefined
  sticky: boolean
  header: boolean
  column: number
  onInspect: ((index: number, label: string) => void) | undefined
  selected: boolean
  onClick: (event: React.MouseEvent<HTMLTableCellElement>) => void
}) {
  const Cell = header ? "th" : "td"
  return (
    <Cell
      scope={header ? "col" : undefined}
      rowSpan={rowSpan}
      colSpan={colSpan}
      onClick={onClick}
      style={{
        ...(width !== undefined ? { minWidth: width } : {}),
        ...(cell.color !== undefined ? { color: cell.color } : {}),
        ...(cell.fill !== undefined ? { backgroundColor: cell.fill } : {}),
      }}
      className={cn(
        "max-w-64 cursor-pointer border border-border px-2 py-1 align-top whitespace-nowrap",
        header && "overflow-hidden text-left font-medium text-ellipsis",
        cell.bold && "font-semibold",
        cell.align === "right" && "text-right tabular-nums",
        cell.align === "center" && "text-center",
        sticky && "sticky top-0 z-10 bg-muted",
        selected && "outline outline-2 outline-primary",
      )}
    >
      {onInspect ? (
        <button
          type="button"
          data-slot="sheet-column-inspect"
          aria-label={`查看第 ${column + 1} 列说明${cell.text ? `：${cell.text}` : ""}`}
          title={cell.text}
          onClick={(event) => {
            event.stopPropagation()
            onInspect(column, cell.text)
          }}
          className="block max-w-full cursor-pointer truncate rounded-sm text-left underline decoration-muted-foreground/60 decoration-dotted underline-offset-2 outline-none hover:decoration-current focus-visible:inset-ring-2 focus-visible:inset-ring-ring"
        >
          {cell.text || `第 ${column + 1} 列`}
        </button>
      ) : cell.text}
    </Cell>
  )
}
