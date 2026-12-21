import { useState } from 'react'
import type { ObjectDetail, ObjectDetailFile } from '@werden-science/dsh-contracts'
import { SheetPreview } from '../registry/blocks/agent-ui/research-workbench/document-sheet.tsx'
import { FieldRows } from '../registry/blocks/agent-ui/research-workbench/research-surface.tsx'
import { Button } from '../registry/ui/button.tsx'
import { Item, ItemContent, ItemDescription, ItemTitle } from '../registry/ui/item.tsx'
import type { CitationAnchorItem } from '../registry/ui/citation-mark.tsx'
import type { MarkdownViewProps } from '../registry/ui/markdown-view.tsx'
import type { sheetSample } from './files.ts'
import type { useReading } from './navigation.ts'
import { fieldRows } from './records.ts'

type Sample = NonNullable<ReturnType<typeof sheetSample>>

/** The first row is neither a header nor a sample by inference. A column match must preserve
 * the source index as well as the name, including when the same label occurs twice. */
export function SampleSheet({ detail, file, sample, isSample }: {
  detail: ObjectDetail; file: ObjectDetailFile; sample: Sample; isSample: boolean
}) {
  const [column, setColumn] = useState<{ index: number; label: string }>()
  const dataset = isSample && detail.kind === 'dataset' ? detail.document : undefined
  const storage = dataset?.storage
  const declared = storage?.mode === 'external_pointer'
    ? storage.externalPointer?.samplePreviewPath === `draft/${file.name}`
    : storage?.bundledPaths?.includes(file.name)
  const metadata = declared ? dataset : undefined
  const header = metadata?.datasheet.hasHeader === true
  const data = column && header ? metadata?.columns[column.index] : undefined
  const match = data?.name === column?.label ? data : undefined
  return <>
    {column && <Item size="sm" variant="muted" role="status">
      <ItemContent className="min-w-0">
        <ItemTitle>第 {column.index + 1} 列 · {column.label}</ItemTitle>
        {match ? <FieldRows rows={fieldRows({ 含义: match.description, 类型: match.dtype, 单位: match.unit,
          缺失率: new Intl.NumberFormat('zh-CN', { style: 'percent', maximumSignificantDigits: 6 }).format(match.missingRate),
          范围或摘要: match.rangeOrSummary })} /> : <ItemDescription>此列没有匹配的已登记说明。</ItemDescription>}
        <Button type="button" className="self-start" variant="ghost" size="xs" onClick={() => setColumn(undefined)}>收起列说明</Button>
      </ItemContent>
    </Item>}
    <div className="flex max-h-[60vh] min-h-40 min-w-0 flex-col overflow-auto rounded-xl border border-border/75 bg-card" tabIndex={0}>
      <SheetPreview title={file.name} text={sample.text} delimiter={sample.delimiter}
        stickyRowNumbers={detail.kind === 'dataset'} headerMode={header ? 'first-row' : 'none'}
        {...(header && metadata?.columns.length && { onColumnInspect: (index: number, label: string) => setColumn({ index, label }) })} />
    </div>
  </>
}

export function inlineCitation(detail: ObjectDetail<'survey'>, file: ObjectDetailFile, nav: ReturnType<typeof useReading>,
  open: (item: CitationAnchorItem) => void): Pick<MarkdownViewProps, 'renderCitationDetail' | 'expandedCitation' | 'onExpandedCitationChange'> {
  const prefix = `cite:${file.fileId ?? file.address}:`
  const expanded = [...nav.expanded].find(id => id.startsWith(prefix))
  return {
    expandedCitation: expanded ? Number(expanded.slice(prefix.length)) : null,
    onExpandedCitationChange: index => nav.replaceExpansion(prefix, index === null ? undefined : `${prefix}${index}`),
    renderCitationDetail(citation) {
      const anchor = detail.anchors.find(row => row.id === citation.id && row.address === citation.address)
      if (!anchor?.paperId || !anchor.parseId || !anchor.quote) return '无法定位本版原文。'
      const ref = detail.paperRefs?.find(p => p.paperId === anchor.paperId)
      const depth = anchor.readDepth ?? ref?.readDepth ?? detail.document?.papers.find(p => p.paperId === anchor.paperId)?.readDepth
      const precision = { bbox: '块级定位', page: '页级定位', text: '文本定位' }
      return <ItemContent className="min-w-0 gap-2">
        <ItemTitle className="max-w-full flex-wrap">{ref?.title || anchor.paperTitle || '题录暂不可用'}</ItemTitle>
        <ItemDescription className="line-clamp-none text-pretty whitespace-pre-wrap">{anchor.quote}</ItemDescription>
        <span className="text-xs text-muted-foreground">{[anchor.page && `第 ${anchor.page} 页`, precision[anchor.precision],
          depth && (depth === 'abstract_only' ? '仅据摘要' : '全文精读'), `解析版 ${anchor.parseId}`].filter(Boolean).join(' · ')}</span>
        <Button type="button" className="self-start" size="xs" variant="outline" onClick={() => open(citation)}>打开论文原文</Button>
      </ItemContent>
    },
  }
}
