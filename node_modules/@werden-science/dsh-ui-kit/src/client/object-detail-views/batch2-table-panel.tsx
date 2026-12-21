import { useEffect, useRef, useState } from 'react'
import {
  AlertCircleIcon,
  ArrowUpRightIcon,
  CheckIcon,
  ChevronDownIcon,
  CopyIcon,
  HistoryIcon,
  LockIcon,
  PencilLineIcon,
  RefreshCwIcon,
  SlidersHorizontalIcon,
} from 'lucide-react'
import type { ObjectAskRequest, ObjectDetail, TableDocument } from '@werden-science/dsh-contracts'
import type { TableEditPatch } from '../object-detail-actions.ts'
import {
  ComparisonMatrix,
  type ComparisonColumn,
  type ComparisonRow,
} from '../registry/blocks/agent-ui/research-workbench/research-surface.tsx'
import { Badge } from '../registry/ui/badge.tsx'
import { Button } from '../registry/ui/button.tsx'
import {
  CodeBlock,
  CodeBlockActions,
  CodeBlockContent,
  CodeBlockCopyButton,
  CodeBlockHeader,
  CodeBlockTitle,
} from '../registry/ui/code-block.tsx'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '../registry/ui/collapsible.tsx'
import { Popover, PopoverContent, PopoverTrigger } from '../registry/ui/popover.tsx'
import { SegmentedControl, SegmentedControlItem } from '../registry/ui/segmented-control.tsx'
import {
  TABLE_KIND_LABELS,
  TABLE_PROVENANCE_KIND_LABELS,
  TABLE_SOURCE_MODE_LABELS,
  buildLatexBooktabs,
  buildMarkdownTable,
  formatTableCellValue,
} from './table.ts'

function askBase(detail: ObjectDetail<'table'>) {
  return {
    topicId: detail.topicId,
    objectId: detail.objectId,
    source: detail.source,
    ...(detail.source === 'version' ? { version: detail.version } : { draftRevision: detail.draftRevision }),
  }
}

function sourceObjectAddress(sourceKind: TableDocument['provenance']['sourceKind'], sourceObjectId: string): string | undefined {
  if (sourceKind === 'experiment') return `werden:experiment/${sourceObjectId}`
  if (sourceKind === 'survey') return `werden:survey/${sourceObjectId}`
  if (sourceKind === 'dataset') return `werden:dataset/${sourceObjectId}`
  return undefined
}

function MetaRow({
  label,
  value,
  mono = false,
}: {
  readonly label: string
  readonly value: React.ReactNode
  readonly mono?: boolean
}) {
  return (
    <div className="flex items-center justify-between gap-3 py-2.5 text-xs">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span
        className={
          mono
            ? 'min-w-0 truncate rounded-sm bg-muted px-1.5 py-0.5 font-mono text-foreground tabular-nums'
            : 'min-w-0 truncate text-right font-medium text-foreground tabular-nums'
        }
      >
        {value}
      </span>
    </div>
  )
}

export interface Batch2TablePanelProps {
  readonly detail: ObjectDetail<'table'>
  readonly stageId: string
  readonly onEditTable?: (patch: TableEditPatch, signal: AbortSignal) => Promise<void>
  readonly onOpenObject?: (address: string, opts?: { newTab?: boolean }) => void
  readonly onAskFragment?: (request: ObjectAskRequest) => void
}

export function Batch2TablePanel({
  detail,
  stageId,
  onEditTable,
  onOpenObject,
  onAskFragment,
}: Batch2TablePanelProps) {
  const doc = detail.document
  const [view, setView] = useState<'structured' | 'booktabs'>('structured')
  const [decimals, setDecimals] = useState<1 | 2 | 3>(() => doc?.presentation.decimals ?? 2)
  const [highlightBest, setHighlightBest] = useState<boolean>(() => doc?.presentation.highlightBest ?? true)
  const [captionOpen, setCaptionOpen] = useState(false)
  const [texSourceOpen, setTexSourceOpen] = useState(false)
  const [copiedKind, setCopiedKind] = useState<'latex' | 'md' | 'caption' | null>(null)
  const [editingCell, setEditingCell] = useState<{ rowId: string; colKey: string } | null>(null)
  const [editDraft, setEditDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const pendingWrite = useRef<AbortController | null>(null)

  useEffect(() => {
    setView('structured')
    setCaptionOpen(false)
    setEditingCell(null)
    setSaveError('')
    setDecimals(doc?.presentation.decimals ?? 2)
    setHighlightBest(doc?.presentation.highlightBest ?? true)
    return () => {
      pendingWrite.current?.abort()
      pendingWrite.current = null
    }
  }, [detail.objectId, detail.version, detail.draftRevision, doc?.presentation.decimals, doc?.presentation.highlightBest])

  if (!doc) return null

  const canMutate = detail.role === 'primary' && detail.source === 'draft'
  const canAsk = Boolean(onAskFragment && detail.role === 'primary')
  const isManual = doc.sourceMode === 'manual_entry'
  const isScript = doc.sourceMode === 'script_generated'
  const canEditCells = isManual && canMutate && Boolean(onEditTable)
  const staleRows = doc.rows.filter(r => r.stale === true)
  const isStale = Boolean(doc.upstreamStale || staleRows.length > 0 || detail.staleReasons?.length)
  const tableCode = doc.slotLabel?.trim() || detail.title
  const provenanceLabel = TABLE_SOURCE_MODE_LABELS[doc.sourceMode]
  const kindLabel = TABLE_KIND_LABELS[doc.kind]

  const emitAsk = (
    fragment: string,
    label: string,
    actionHint: ObjectAskRequest['actionHint'],
    suggestedPrompt: string,
  ) => {
    if (!onAskFragment) return
    onAskFragment({
      ...askBase(detail),
      address: `${detail.address}#${fragment}`,
      label,
      kind: 'object_fragment',
      ...(actionHint !== undefined ? { actionHint } : {}),
      suggestedPrompt,
    })
  }

  const copyText = (kind: 'latex' | 'md' | 'caption', text: string) => {
    void navigator.clipboard?.writeText(text).catch(() => undefined)
    setCopiedKind(kind)
    window.setTimeout(() => setCopiedKind(null), 1400)
  }

  const runTablePatch = async (patch: TableEditPatch) => {
    if (!onEditTable || !canMutate) return
    pendingWrite.current?.abort()
    const ac = new AbortController()
    pendingWrite.current = ac
    setSaving(true)
    setSaveError('')
    try {
      await onEditTable(patch, ac.signal)
    } catch (err) {
      if (!ac.signal.aborted) {
        setSaveError(err instanceof Error ? err.message : '保存表格修改失败')
      }
    } finally {
      if (pendingWrite.current === ac) {
        pendingWrite.current = null
        setSaving(false)
      }
    }
  }

  const changeDecimals = (next: 1 | 2 | 3) => {
    setDecimals(next)
    if (canMutate && onEditTable) {
      void runTablePatch({ presentation: { decimals: next } })
    }
  }

  const toggleHighlightBest = () => {
    const next = !highlightBest
    setHighlightBest(next)
    if (canMutate && onEditTable) {
      void runTablePatch({ presentation: { highlightBest: next } })
    }
  }

  const commitManualEdit = () => {
    if (!editingCell || !canEditCells) {
      setEditingCell(null)
      return
    }
    const { rowId, colKey } = editingCell
    const nextValue = editDraft.trim()
    setEditingCell(null)
    const currentRow = doc.rows.find(r => r.id === rowId)
    if (!currentRow || !nextValue || currentRow.values[colKey] === nextValue) return
    const nextRows = doc.rows.map(row =>
      row.id === rowId ? { ...row, values: { ...row.values, [colKey]: nextValue } } : row,
    )
    void runTablePatch({ rows: nextRows })
  }

  /* ---------------------------- Tab 2: 溯源与引用 ---------------------------- */
  if (stageId === 'lineage') {
    const srcAddress = doc.provenance.sourceObjectId
      ? sourceObjectAddress(doc.provenance.sourceKind, doc.provenance.sourceObjectId)
      : undefined
    const shortHash = (value?: string) => (value ? `${value.slice(0, 10)}…` : undefined)

    return (
      <div data-slot="batch2-table-lineage" className="flex min-w-0 flex-col gap-5 text-xs">
        <section className="flex flex-col">
          <div className="flex items-center justify-between gap-2 border-b pb-2">
            <span className="font-medium text-muted-foreground">加工溯源</span>
            <span className="text-muted-foreground">{provenanceLabel}</span>
          </div>
          <div className="flex flex-col divide-y">
            <MetaRow
              label="来源类型"
              value={TABLE_PROVENANCE_KIND_LABELS[doc.provenance.sourceKind]}
            />
            {doc.provenance.sourceObjectId ? (
              <MetaRow
                label="来源对象"
                value={
                  srcAddress && onOpenObject ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      onClick={() => onOpenObject(srcAddress, { newTab: true })}
                    >
                      查看来源
                      <ArrowUpRightIcon aria-hidden />
                    </Button>
                  ) : (
                    doc.provenance.sourceObjectId
                  )
                }
              />
            ) : null}
            <MetaRow
              label="加工方式"
              value={
                isManual
                  ? '手工整理录入（无脚本指纹）'
                  : doc.provenance.generatedByScriptPath
                    ? `脚本聚合 · ${doc.provenance.generatedByScriptPath}`
                    : provenanceLabel
              }
              mono={Boolean(doc.provenance.generatedByScriptPath)}
            />
            {doc.provenance.l1InputHash ? (
              <MetaRow label="输入数据指纹" value={shortHash(doc.provenance.l1InputHash)} mono />
            ) : null}
            {doc.provenance.scriptSha256 ? (
              <MetaRow label="聚合脚本指纹" value={shortHash(doc.provenance.scriptSha256)} mono />
            ) : null}
            {doc.provenance.contentSha256 ? (
              <MetaRow label="表体指纹" value={shortHash(doc.provenance.contentSha256)} mono />
            ) : null}
          </div>
        </section>

        {doc.provenance.sourceRunIds.length > 0 ? (
          <section className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2 border-b pb-2">
              <span className="font-medium text-muted-foreground">关联实验运行</span>
              <span className="font-mono text-muted-foreground tabular-nums">
                {doc.provenance.sourceRunIds.length} 次
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {doc.provenance.sourceRunIds.map(runId => (
                <button
                  key={runId}
                  type="button"
                  disabled={!canAsk}
                  onClick={() =>
                    emitAsk(
                      `run-${runId}`,
                      `${tableCode} · 运行 ${runId}`,
                      'ask',
                      `核对 ${tableCode} 中关联运行 ${runId} 的原始实验日志与聚合数值。`,
                    )
                  }
                  className="inline-flex cursor-pointer items-center gap-1 rounded-sm bg-muted px-1.5 py-0.5 font-mono text-foreground transition-colors hover:bg-accent disabled:cursor-default"
                >
                  <span>@{runId}</span>
                </button>
              ))}
            </div>
          </section>
        ) : null}

        <section className="flex flex-col gap-3">
          <div className="flex items-center gap-1.5 border-b pb-2 font-medium text-muted-foreground">
            <HistoryIcon className="size-3.5" aria-hidden />
            <span>版本与快照</span>
          </div>
          <div className="flex flex-col gap-3">
            <div className="relative flex items-start justify-between gap-2 pl-4">
              <span aria-hidden className="absolute top-1 left-0 size-2 rounded-full bg-foreground" />
              {detail.versions.length > 0 ? (
                <span aria-hidden className="absolute top-3.5 -bottom-3.5 left-1 w-px bg-border" />
              ) : null}
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="truncate font-medium text-foreground">
                  {detail.source === 'version' ? `v${detail.version} · 不可变快照` : `当前工作稿 · 修订 ${detail.draftRevision}`}
                </span>
                <span className="text-muted-foreground">
                  {isStale ? '存在上游过期行，待重跑刷新' : kindLabel}
                </span>
              </div>
              <span className="shrink-0 font-mono text-muted-foreground tabular-nums">
                {detail.versions.length > 0 ? `已冻结 ${detail.versions.length} 版` : '未冻结'}
              </span>
            </div>
            {[...detail.versions].reverse().slice(0, 4).map((ver, idx, list) => (
              <div key={ver} className="relative flex items-start justify-between gap-2 pl-4">
                <span aria-hidden className="absolute top-1 left-0 size-2 rounded-full bg-muted-foreground/40" />
                {idx < list.length - 1 ? (
                  <span aria-hidden className="absolute top-3.5 -bottom-3.5 left-1 w-px bg-border" />
                ) : null}
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="font-mono text-muted-foreground">v{ver}</span>
                  <span className="text-muted-foreground">不可变冻结快照</span>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    )
  }

  /* ---------------------------- Tab 1: 数据与交付 ---------------------------- */
  const matrixCols: ComparisonColumn[] = doc.columns.map(col => ({
    key: col.key,
    label: col.unit ? `${col.label} (${col.unit})` : col.label,
  }))

  const matrixRows: ComparisonRow[] = doc.rows.map(row => {
    const isBest = highlightBest && doc.presentation.bestRowId === row.id
    const isBaseline = doc.presentation.baselineRowId === row.id
    return {
      id: row.id,
      label: isBest ? `${row.label} ★` : row.stale ? `${row.label} · 待刷新` : row.label,
      values: Object.fromEntries(
        doc.columns.map(col => {
          const raw = row.values[col.key] ?? '—'
          const formatted = formatTableCellValue(raw, decimals)
          const isEditing = canEditCells && editingCell?.rowId === row.id && editingCell?.colKey === col.key
          const isPValue = col.role === 'p_value'
          const isHighlightCell = isBest && (col.role === 'delta' || col.role === 'metric')

          if (isEditing) {
            return [
              col.key,
              {
                text: formatted,
                status: 'reported' as const,
                nowrap: true,
                node: (
                  <input
                    autoFocus
                    value={editDraft}
                    onChange={e => setEditDraft(e.target.value)}
                    onBlur={commitManualEdit}
                    onKeyDown={e => {
                      if (e.key === 'Enter') commitManualEdit()
                      if (e.key === 'Escape') setEditingCell(null)
                    }}
                    aria-label={`编辑 ${row.label} ${col.label}`}
                    className="w-full min-w-12 max-w-24 rounded-sm border bg-background px-1 py-0.5 font-mono text-xs text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  />
                ),
              },
            ]
          }

          return [
            col.key,
            {
              text: formatted,
              status: row.stale ? ('pending' as const) : ('reported' as const),
              nowrap: true,
              node: canEditCells ? (
                <button
                  type="button"
                  title="点击修改单元格（手动录入表）"
                  disabled={saving}
                  onClick={() => {
                    setEditingCell({ rowId: row.id, colKey: col.key })
                    setEditDraft(raw)
                  }}
                  className="cursor-pointer rounded-sm px-1 py-0.5 text-left font-mono text-foreground underline decoration-border decoration-dashed underline-offset-2 hover:bg-muted/50"
                >
                  {formatted}
                </button>
              ) : row.stale ? (
                <span className="font-mono font-medium text-destructive tabular-nums">{formatted}</span>
              ) : isHighlightCell ? (
                <span className="font-mono font-semibold text-foreground tabular-nums">{formatted}</span>
              ) : isBaseline ? (
                <span className="font-mono text-muted-foreground tabular-nums">{formatted}</span>
              ) : isPValue ? (
                <span className="font-mono text-muted-foreground tabular-nums">{formatted}</span>
              ) : (
                <span className="font-mono text-foreground tabular-nums">{formatted}</span>
              ),
            },
          ]
        }),
      ),
    }
  })

  const latexSource = buildLatexBooktabs(doc, decimals)
  const mdSource = buildMarkdownTable(doc, decimals)
  const captionTitle = doc.captionDraft.title.trim()
  const captionFootnotes = doc.captionDraft.footnotes.trim()
  const digest = doc.provenance.l1InputHash ? `${doc.provenance.l1InputHash.slice(0, 8)}…` : isManual ? '手工录入' : '—'

  return (
    <div data-slot="batch2-table-data" className="flex min-w-0 flex-col gap-4">
      {/* Zone 1: 控制条（编号 + 来源可信标 + [结构表 | 三线表] + 精度设置） */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex min-w-0 items-center gap-1.5">
          {doc.slotLabel ? (
            <span className="rounded-sm bg-muted px-1.5 py-0.5 font-mono font-semibold text-foreground">
              {doc.slotLabel}
            </span>
          ) : null}
          {isManual ? (
            <Badge variant="outline">
              <PencilLineIcon aria-hidden />
              {provenanceLabel}
            </Badge>
          ) : (
            <span className="inline-flex items-center gap-1 text-muted-foreground">
              {isScript ? <LockIcon className="size-3 shrink-0" aria-hidden /> : null}
              <span>{provenanceLabel}</span>
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <div className="w-32">
            <SegmentedControl
              selectedKeys={[view]}
              onSelectionChange={keys => {
                const next = Array.from(keys)[0]
                if (next === 'structured' || next === 'booktabs') setView(next)
              }}
            >
              <SegmentedControlItem id="structured">结构表</SegmentedControlItem>
              <SegmentedControlItem id="booktabs">三线表</SegmentedControlItem>
            </SegmentedControl>
          </div>
          <Popover>
            <PopoverTrigger asChild>
              <Button type="button" variant="outline" size="icon-xs" aria-label="呈现精度与高亮设置">
                <SlidersHorizontalIcon aria-hidden />
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end">
              <div className="flex w-48 flex-col gap-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-muted-foreground">小数位</span>
                  <div className="flex gap-1">
                    {([1, 2, 3] as const).map(d => (
                      <Button
                        key={d}
                        type="button"
                        variant={decimals === d ? 'secondary' : 'ghost'}
                        size="xs"
                        disabled={saving}
                        onClick={() => changeDecimals(d)}
                      >
                        {d} 位
                      </Button>
                    ))}
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-muted-foreground">最优项加粗</span>
                  <Button
                    type="button"
                    variant={highlightBest ? 'secondary' : 'ghost'}
                    size="xs"
                    disabled={saving}
                    onClick={toggleHighlightBest}
                  >
                    {highlightBest ? '开' : '关'}
                  </Button>
                </div>
              </div>
            </PopoverContent>
          </Popover>
        </div>
      </div>

      {/* 仅过期时出现单行功能红警示 */}
      {isStale ? (
        <div className="flex items-center justify-between gap-2 rounded-lg bg-destructive/10 px-3 py-2 text-xs">
          <span className="inline-flex min-w-0 items-center gap-1.5 text-destructive">
            <AlertCircleIcon className="size-3.5 shrink-0" aria-hidden />
            <span className="truncate">
              {staleRows.length > 0
                ? `上游运行已更新，${staleRows.map(r => r.label).join('、')} 待重新聚合刷新`
                : '上游实验或数据源已重跑，当前表格数据待刷新'}
            </span>
          </span>
          {canAsk ? (
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={() =>
                emitAsk(
                  'refresh',
                  `${tableCode} · 重跑聚合刷新`,
                  'refresh_table',
                  `重跑聚合脚本同步最新实验运行结果，刷新 ${tableCode} 数值与输入指纹。`,
                )
              }
            >
              <RefreshCwIcon aria-hidden />
              重跑
            </Button>
          ) : null}
        </div>
      ) : null}

      {saveError ? (
        <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive">
          {saveError}
        </div>
      ) : null}

      {/* Zone 2: 结构表 vs 学术三线表 */}
      {view === 'booktabs' ? (
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-2.5 rounded-lg bg-muted/35 p-3.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-muted-foreground">LaTeX 三线表预览</span>
              <div className="flex shrink-0 items-center gap-1">
                <Button type="button" variant="ghost" size="xs" onClick={() => setTexSourceOpen(prev => !prev)}>
                  {texSourceOpen ? '收起源码' : '查看源码'}
                </Button>
                <Button type="button" variant="ghost" size="xs" onClick={() => copyText('md', mdSource)}>
                  {copiedKind === 'md' ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}
                  {copiedKind === 'md' ? '已复制' : 'Markdown'}
                </Button>
                <Button type="button" variant="outline" size="xs" onClick={() => copyText('latex', latexSource)}>
                  {copiedKind === 'latex' ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}
                  {copiedKind === 'latex' ? '已复制 LaTeX' : '复制 LaTeX'}
                </Button>
              </div>
            </div>

            <div className="flex flex-col gap-2 rounded-md bg-card px-3 py-3 text-foreground">
              <p className="text-center font-medium leading-snug">
                {doc.slotLabel ? <span className="font-semibold">{doc.slotLabel} </span> : null}
                {captionTitle || doc.headlineFinding}
              </p>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-xs">
                  <thead>
                    <tr className="border-t-2 border-b border-foreground/80">
                      <th scope="col" className="py-1.5 pr-2 text-left font-semibold whitespace-nowrap">
                        对比项
                      </th>
                      {doc.columns.map(col => (
                        <th
                          key={col.key}
                          scope="col"
                          className="px-2 py-1.5 text-right font-semibold whitespace-nowrap last:pr-0"
                        >
                          {col.unit ? `${col.label} (${col.unit})` : col.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="border-b-2 border-foreground/80">
                    {doc.rows.map(row => {
                      const isBest = highlightBest && doc.presentation.bestRowId === row.id
                      return (
                        <tr key={row.id}>
                          <th scope="row" className="py-1.5 pr-2 text-left font-normal whitespace-nowrap">
                            {row.label}
                          </th>
                          {doc.columns.map(col => {
                            const formatted = formatTableCellValue(row.values[col.key] ?? '—', decimals)
                            const bold = isBest && (col.role === 'delta' || col.role === 'metric')
                            return (
                              <td
                                key={col.key}
                                className={
                                  bold
                                    ? 'px-2 py-1.5 text-right font-mono font-semibold whitespace-nowrap tabular-nums last:pr-0'
                                    : 'px-2 py-1.5 text-right font-mono whitespace-nowrap tabular-nums last:pr-0'
                                }
                              >
                                {formatted}
                              </td>
                            )
                          })}
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              {captionFootnotes ? (
                <p className="leading-relaxed text-muted-foreground">{captionFootnotes}</p>
              ) : null}
            </div>
          </div>

          {texSourceOpen ? (
            <CodeBlock size="sm">
              <CodeBlockHeader>
                <CodeBlockTitle>table_booktabs.tex</CodeBlockTitle>
                <CodeBlockActions>
                  <CodeBlockCopyButton value={latexSource} />
                </CodeBlockActions>
              </CodeBlockHeader>
              <CodeBlockContent lineNumbers wrap className="max-h-60">
                {latexSource}
              </CodeBlockContent>
            </CodeBlock>
          ) : null}
        </div>
      ) : (
        <ComparisonMatrix
          rowHeaderLabel="对比项"
          columns={matrixCols}
          rows={matrixRows}
          emptyText="表格尚无行数据"
        />
      )}

      {/* Zone 3: 核心发现与表题/统计表注草稿 */}
      <div className="flex flex-col gap-1.5 text-xs">
        <p className="text-sm font-semibold leading-snug text-foreground">
          {doc.headlineFinding || detail.title}
        </p>
        <Collapsible open={captionOpen} onOpenChange={setCaptionOpen}>
          <div className="flex items-center justify-between gap-2">
            <CollapsibleTrigger asChild>
              <Button type="button" variant="ghost" size="xs">
                {captionOpen ? '收起表题与统计表注' : '展开表题与统计表注'}
                <ChevronDownIcon aria-hidden />
              </Button>
            </CollapsibleTrigger>
            <div className="flex shrink-0 items-center gap-1">
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => copyText('caption', `${tableCode} ${captionTitle}\n${captionFootnotes}`.trim())}
              >
                {copiedKind === 'caption' ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}
                {copiedKind === 'caption' ? '已复制' : '复制'}
              </Button>
              {canAsk ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={() =>
                    emitAsk(
                      'insert-manuscript',
                      `${tableCode} · 带入手稿`,
                      'insert_into_manuscript',
                      `将 ${tableCode} 以 LaTeX 三线表连同表题表注同步插入论文手稿。`,
                    )
                  }
                >
                  带入手稿
                </Button>
              ) : null}
            </div>
          </div>
          <CollapsibleContent className="mt-1.5 flex flex-col gap-1 rounded-md bg-muted/35 p-2.5 leading-relaxed text-muted-foreground">
            <p className="font-medium text-foreground">
              {doc.slotLabel ? `${doc.slotLabel} ` : ''}
              {captionTitle || '暂无表题草稿'}
            </p>
            <p>{captionFootnotes || '暂无统计表注说明。'}</p>
          </CollapsibleContent>
        </Collapsible>
      </div>

      {/* 关联运行 @引用标签 */}
      {doc.provenance.sourceRunIds.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-muted-foreground">来源运行：</span>
          {doc.provenance.sourceRunIds.map(runId => (
            <button
              key={runId}
              type="button"
              disabled={!canAsk}
              onClick={() =>
                emitAsk(
                  `run-${runId}`,
                  `${tableCode} · 运行 ${runId}`,
                  'ask',
                  `核对 ${tableCode} 对应的实验运行 ${runId} 数据口径与样本量。`,
                )
              }
              className="inline-flex cursor-pointer items-center rounded-sm bg-muted px-1.5 py-0.5 font-mono text-foreground transition-colors hover:bg-accent disabled:cursor-default"
            >
              @{runId}
            </button>
          ))}
        </div>
      ) : null}

      {/* Zone 4: 通栏 3 栏规格条 */}
      <div className="grid grid-cols-3 divide-x border-y text-xs">
        <div className="flex flex-col gap-0.5 py-2.5 pr-3">
          <span className="text-muted-foreground">规模</span>
          <span className="font-mono font-semibold text-foreground tabular-nums">
            {doc.rows.length} 行 × {doc.columns.length + 1} 列
          </span>
        </div>
        <div className="flex flex-col gap-0.5 px-3 py-2.5">
          <span className="text-muted-foreground">表格类型</span>
          <span className="truncate font-semibold text-foreground">{kindLabel}</span>
        </div>
        <div className="flex flex-col gap-0.5 py-2.5 pl-3">
          <span className="text-muted-foreground">溯源指纹</span>
          <span className="truncate font-mono font-semibold text-foreground tabular-nums">{digest}</span>
        </div>
      </div>

      {/* Zone 5: 双键动作底栏 */}
      <div className="grid grid-cols-2 gap-2 border-t pt-3">
        {isStale && canAsk ? (
          <Button
            type="button"
            size="xs"
            onClick={() =>
              emitAsk(
                'refresh-footer',
                `${tableCode} · 重跑聚合刷新`,
                'refresh_table',
                `重跑聚合脚本同步最新实验运行结果，刷新 ${tableCode}。`,
              )
            }
          >
            <RefreshCwIcon aria-hidden />
            重跑聚合刷新
          </Button>
        ) : (
          <Button type="button" size="xs" onClick={() => copyText('latex', latexSource)}>
            {copiedKind === 'latex' ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}
            {copiedKind === 'latex' ? '已复制 LaTeX' : '复制 LaTeX 三线表'}
          </Button>
        )}
        <Button
          type="button"
          variant="outline"
          size="xs"
          disabled={!canAsk}
          onClick={() =>
            emitAsk(
              'derive-figure',
              `${tableCode} · 派生科研图表`,
              'derive_figure',
              `基于 ${tableCode} 提炼核心论点，并规划 2–3 套科研图表版式方案。`,
            )
          }
        >
          派生科研图表 →
        </Button>
      </div>
    </div>
  )
}
