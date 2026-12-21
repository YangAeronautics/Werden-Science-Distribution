import type {
  ObjectDetailFile,
  ObjectStaleReason,
  TableDocument,
  TableKind,
  TableSourceMode,
} from '@werden-science/dsh-contracts'
import type { ReadingStage } from './records.ts'

export const TABLE_KIND_LABELS: Record<TableKind, string> = {
  summary_table: '主结果汇总表',
  parameter_sweep: '参数消融表',
  reproduction_diff: '复现对照表',
  literature_comparison: '文献对比表',
}

export const TABLE_SOURCE_MODE_LABELS: Record<TableSourceMode, string> = {
  script_generated: '脚本生成 · 只读',
  survey_extracted: '文献提取',
  manual_entry: '手动录入 · 可编辑',
}

export const TABLE_PROVENANCE_KIND_LABELS: Record<TableDocument['provenance']['sourceKind'], string> = {
  experiment: '实验',
  survey: '文献调研',
  dataset: '数据集',
  manual: '手工整理',
}

export function formatTableCellValue(raw: string, decimals: 1 | 2 | 3): string {
  const trimmed = raw.trim()
  if (!trimmed) return '—'
  if (/^[+-]?\d+(?:\.\d+)?$/.test(trimmed)) {
    const parsed = Number(trimmed)
    if (Number.isFinite(parsed) && trimmed.includes('.')) {
      return parsed.toFixed(decimals)
    }
  }
  return trimmed
}

export function buildLatexBooktabs(doc: TableDocument, decimals: 1 | 2 | 3): string {
  const cols = doc.columns
  const align = `l${cols.map(c => (c.role === 'group' || c.role === 'meta' ? 'l' : 'r')).join('')}`
  const headerCells = [
    '对比项',
    ...cols.map(c => (c.unit ? `${c.label} (${c.unit})` : c.label)),
  ]
  const headerLine = `${headerCells.join(' & ')} \\\\`
  const bodyLines = doc.rows.map(row => {
    const isBest = doc.presentation.highlightBest && doc.presentation.bestRowId === row.id
    const vals = cols.map(col => {
      const formatted = formatTableCellValue(row.values[col.key] ?? '—', decimals)
      if (isBest && (col.role === 'delta' || col.role === 'metric')) {
        return `\\textbf{${formatted}}`
      }
      return formatted
    })
    return `${row.label} & ${vals.join(' & ')} \\\\`
  })
  const captionTitle = doc.slotLabel
    ? `${doc.slotLabel}: ${doc.captionDraft.title || doc.headlineFinding}`
    : (doc.captionDraft.title || doc.headlineFinding)
  const lines = [
    '\\begin{table}[t]',
    '\\centering',
    `\\caption{${captionTitle}}`,
    `\\begin{tabular}{${align}}`,
    '\\toprule',
    headerLine,
    '\\midrule',
    ...bodyLines,
    '\\bottomrule',
    '\\end{tabular}',
  ]
  if (doc.captionDraft.footnotes.trim()) {
    lines.push(`\\\\[2pt]{\\footnotesize ${doc.captionDraft.footnotes.trim()}}`)
  }
  lines.push('\\end{table}')
  return lines.join('\n')
}

export function buildMarkdownTable(doc: TableDocument, decimals: 1 | 2 | 3): string {
  const cols = doc.columns
  const head = `| 对比项 | ${cols.map(c => (c.unit ? `${c.label} (${c.unit})` : c.label)).join(' | ')} |`
  const sep = `| --- | ${cols.map(c => (c.role === 'group' || c.role === 'meta' ? '---' : '---:')).join(' | ')} |`
  const body = doc.rows.map(row => {
    const cells = cols.map(c => formatTableCellValue(row.values[c.key] ?? '—', decimals))
    return `| ${row.label} | ${cells.join(' | ')} |`
  })
  return [head, sep, ...body].join('\n')
}

export function tableStages(
  doc: TableDocument,
  files: readonly ObjectDetailFile[],
  staleReasons?: readonly ObjectStaleReason[],
): ReadingStage[] {
  const isStale = Boolean(
    doc.upstreamStale ||
    doc.rows.some(row => row.stale === true) ||
    staleReasons?.length,
  )
  const runCount = doc.provenance.sourceRunIds.length
  return [
    {
      id: 'data',
      label: '数据与交付',
      ...(isStale ? { indicator: 'warn' as const } : {}),
      files,
    },
    {
      id: 'lineage',
      label: '溯源与引用',
      ...(runCount > 0 ? { count: runCount } : {}),
    },
  ]
}
