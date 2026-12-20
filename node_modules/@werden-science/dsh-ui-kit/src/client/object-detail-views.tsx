import { Fragment, useId, useMemo, useState, type ReactNode } from 'react'
import { ArrowLeftIcon, Code2Icon, EyeIcon, FileTextIcon, TableIcon } from 'lucide-react'
import type { DetailIssue, ExperimentReportResult, ManuscriptSelection, ObjectAskRequest, ObjectDecisionReceipt, ObjectDetail, ObjectDetailFile, ReportGroupInput } from '@werden-science/dsh-contracts'
import type { ObjectReadingState } from './object-detail.ts'
import type {
  DatasetTreeResult,
  ExtendedFigureCatalogDto,
  ManuscriptCompileResult,
  ManuscriptSyncResult,
  TableEditPatch,
} from './object-detail-actions.ts'
import { DocumentPreview } from './registry/blocks/agent-ui/research-workbench/document-preview.tsx'
import { SampleSheet, inlineCitation } from './object-detail-views/reading-slots.tsx'
import { StageTabs } from './registry/blocks/agent-ui/research-workbench/research-reading.tsx'
import { RecordBar, RecordBody } from './registry/blocks/agent-ui/research-workbench/research-surface.tsx'
import { Alert, AlertDescription } from './registry/ui/alert.tsx'
import { Button } from './registry/ui/button.tsx'
import type { CitationAnchorItem } from './registry/ui/citation-mark.tsx'
import { CodeBlock, CodeBlockContent } from './registry/ui/code-block.tsx'
import { Empty, EmptyHeader, EmptyTitle } from './registry/ui/empty.tsx'
import { ItemGroup } from './registry/ui/item.tsx'
import { MarkdownView } from './registry/ui/markdown-view.tsx'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './registry/ui/select.tsx'
import { citationIndex, sheetSample, snapshotReader } from './object-detail-views/files.ts'
import { projectReading } from './object-detail-views/project.ts'
import type { FigureStage } from './object-detail-views/records.ts'
import { renderRecord, recordKey } from './object-detail-views/render-records.tsx'
import { useReading } from './object-detail-views/navigation.ts'
import { checkedSelection, sourceRange } from './object-detail-views/selection.ts'
import { useReportEditor } from './object-detail-views/report-editor.tsx'
import { renderFindings } from './object-detail-views/report-reader.tsx'
import { DeferredFiles } from './object-detail-views/deferred.tsx'
import {
  ExperimentStructuredOverview, IdeaStructuredOverview, SurveyPapersPanel, SurveyReportHeader, SurveyStructuredOverview,
  hasInlinePaperDepthWarning,
} from './object-detail-views/batch1-panels.tsx'
import { Batch2FigurePanel } from './object-detail-views/batch2-figure-panel.tsx'
import { Batch2TablePanel } from './object-detail-views/batch2-table-panel.tsx'
import { Batch2DatasetPanel, type DatasetLinkedTarget } from './object-detail-views/batch2-dataset-panel.tsx'
import { Batch2ManuscriptPanel, ManuscriptMenuBar } from './object-detail-views/batch2-manuscript-panel.tsx'
import { defaultManuscriptViewFor, type ManuscriptViewId } from './object-detail-views/manuscript.ts'

export function isPreviewNotice(issue: DetailIssue) {
  return issue.code === 'PREVIEW_DEFERRED' || (issue.code === 'PREVIEW_UNSUPPORTED' && issue.scope === 'file')
}

interface Props {
  detail: ObjectDetail
  onOpenAddress: (address: string, opts?: { newTab?: boolean }) => void
  onAskFragment?: (request: ObjectAskRequest) => void
  renderHeader?: (nav: ReactNode | null) => ReactNode
  notices?: ReactNode
  reasonWarning?: string
  renderFigure?: (stage: FigureStage) => ReactNode
  figureStages?: readonly FigureStage[]
  figureScriptNames?: readonly string[]
  reading?: ObjectReadingState
  onReadingChange?: (patch: Partial<ObjectReadingState>) => void
  onLoadFile?: (fileId: string, signal: AbortSignal) => Promise<ObjectDetailFile>
  onSaveReport?: (groups: readonly ReportGroupInput[], signal: AbortSignal) => Promise<ExperimentReportResult>
  onReload?: () => void
  reportDecisions?: readonly ObjectDecisionReceipt[]
  onSelectManuscript?: (selection: ManuscriptSelection) => void
  onEnterTavottoStudio?: (opts?: { initialSubview?: 'studio' | 'catalog'; initialCategory?: string }) => void
  onEditTable?: (patch: TableEditPatch, signal: AbortSignal) => Promise<void>
  onFetchDatasetTree?: (opts?: { maxDepth?: number; limit?: number }) => Promise<DatasetTreeResult>
  onSyncManuscriptAssets?: () => Promise<ManuscriptSyncResult>
  onCompileManuscriptPdf?: (mode: 'blind' | 'final') => Promise<ManuscriptCompileResult>
  onOpenEnvSettings?: () => void
  figureCatalog?: ExtendedFigureCatalogDto
  studioUnavailableReason?: string
  latexReady?: boolean
  linkedDatasetExperiments?: readonly DatasetLinkedTarget[]
  objectTitleMap?: ReadonlyMap<string, string>
}

/** Host data adapter: only the current snapshot can populate Agent-UI's reading slots. */
export function ObjectDetailViews(props: Props) {
  const { detail } = props
  const snapshot = JSON.stringify([detail.topicId, detail.address, detail.role, detail.source, detail.version || detail.draftRevision, detail.snapshotKey])
  return <SnapshotReading key={snapshot} {...props} />
}

function SnapshotReading(props: Props) {
  const { detail: original, onOpenAddress, renderHeader, renderFigure, figureStages, figureScriptNames } = props
  const [extra, setExtra] = useState<ObjectDetailFile>()
  const detail = useMemo(() => extra ? { ...original, files: [...original.files, extra] } : original, [original, extra])
  const reading = useMemo(() => projectReading(detail, renderFigure ? figureStages : [], figureScriptNames), [detail, !!renderFigure, figureStages, figureScriptNames])
  const { titles: paperTitles } = useMemo(() => citationIndex(detail), [detail])
  const { stages, defaultStageId, citations, summary, empty } = reading
  const nav = useReading(stages, defaultStageId, props.reading, props.onReadingChange)
  const editor = useReportEditor(detail, props.onSaveReport, props.onReload, props.reportDecisions)
  const { stage, records, visible, setAddress } = nav
  const [source, setSource] = useState<string>()
  const [selection, setSelection] = useState<ManuscriptSelection | null>()
  const [scrollToCite, setScrollToCite] = useState<{ occurrence: number; seq: number } | null>(null)
  const [manuscriptView, setManuscriptView] = useState<ManuscriptViewId>(() =>
    detail.kind === 'manuscript' && detail.document ? defaultManuscriptViewFor(detail.document) : 'body-visual',
  )
  const [manuscriptSyncing, setManuscriptSyncing] = useState(false)
  const [manuscriptCompiling, setManuscriptCompiling] = useState(false)
  const [manuscriptActionNotice, setManuscriptActionNotice] = useState<string>()
  const [manuscriptActionError, setManuscriptActionError] = useState<string>()
  const runManuscriptSync = async () => {
    if (!props.onSyncManuscriptAssets || manuscriptSyncing) return
    setManuscriptSyncing(true)
    setManuscriptActionNotice(undefined)
    setManuscriptActionError(undefined)
    try {
      const res = await props.onSyncManuscriptAssets()
      const count = res.synced?.length ?? res.manifest?.length ?? 0
      setManuscriptActionNotice(`已同步 ${count} 项图表资源`)
    } catch (err) {
      setManuscriptActionError(err instanceof Error ? err.message : '同步图表资源失败')
    } finally {
      setManuscriptSyncing(false)
    }
  }
  const runManuscriptCompile = async (mode: 'blind' | 'final') => {
    if (!props.onCompileManuscriptPdf || manuscriptCompiling) return
    setManuscriptCompiling(true)
    setManuscriptActionNotice(undefined)
    setManuscriptActionError(undefined)
    try {
      const res = await props.onCompileManuscriptPdf(mode)
      if (res.compileState?.status === 'unconfigured' || res.code === 'LATEX_ENV_UNCONFIGURED') {
        setManuscriptActionError(res.reason ?? '未配置本地 LaTeX 环境，无法编译 PDF')
        setManuscriptView(mode === 'final' ? 'body-pdf-final' : 'body-pdf-blind')
      } else if (res.compileState?.status === 'failed' || res.ok === false) {
        setManuscriptActionError(res.compileState?.diagnostics?.[0] ?? res.diagnostics?.[0] ?? res.reason ?? 'LaTeX 编译失败')
      } else {
        setManuscriptActionNotice(`已编译 ${mode === 'blind' ? '匿名版' : '实名版'} PDF`)
      }
    } catch (err) {
      setManuscriptActionError(err instanceof Error ? err.message : '编译 PDF 失败')
    } finally {
      setManuscriptCompiling(false)
    }
  }
  const hasBatch2Panel =
    (detail.kind === 'figure' || detail.kind === 'table' || detail.kind === 'dataset' || detail.kind === 'manuscript')
    && Boolean(detail.document)
  const files = stage?.files ?? []
  const file = files.find(f => f.address === nav.fileAddress) ?? files[0]
  const sample = useMemo(() => file && sheetSample(file), [file])
  const reader = useMemo(() => file && snapshotReader(file), [file])
  const raw = file && !!file.text && source === file.address
  const isTable = file?.format === 'csv' || file?.format === 'tsv'
  const isImage = file && ['svg', 'pdf', 'image'].includes(file.format)
  const canSwitch = file?.format === 'markdown' || !!sample
  const many = stages.length > 1
  const canQuote = !!(props.onSelectManuscript && detail.kind === 'manuscript' && detail.snapshotKey &&
    file?.fileId && file.sha256 && file.text && ['markdown', 'tex', 'text'].includes(file.format))
  const quote = canQuote && selection?.fileId === file?.fileId && selection?.sha256 === file?.sha256 ? selection : undefined
  const table = detail.kind === 'experiment' && stage?.id === 'results' && file && reader
    ? detail.document?.resultTables.find(t => t.filePath === `draft/${file.name}` && t.sha256 === file.sha256) : undefined
  function readSelection(container: HTMLElement) {
    if (!canQuote || !file?.text) return
    const range = sourceRange(container, file.text)
    setSelection(range ? checkedSelection(detail, file, range) ?? null : undefined)
  }

  function activateFile(file: ObjectDetailFile) {
    const next = projectReading({ ...original, files: [...original.files, file] }, renderFigure ? figureStages : [], figureScriptNames)
    const target = next.stages.find(s => s.files?.some(f => f.address === file.address))
    if (!target) throw Error('该文件不是本版可独立阅读的来源。')
    setExtra(file)
    setSelection(undefined)
    nav.select(target.id)
    setAddress(file.address)
    setSource(undefined)
  }

  function openCitation(citation: CitationAnchorItem) {
    const anchor = citations[citation.id]
    if (anchor?.address && anchor.address === citation.address) onOpenAddress(anchor.address)
  }

  const bindings = { citations, openCitation, expanded: nav.expanded, toggle: nav.toggle, runs: nav.runIds, jump: nav.jump }
  // Keep the active table's evidence directly under its preview, retaining its original expansion key.
  const activeIndex = table ? records.findIndex(row => row.block?.kind === 'table' && row.block.id === table.tableId) : -1
  const activeRecord = records[activeIndex]
  const list = records.length > 0 && <>
    <ItemGroup className="gap-2.5">
      {activeRecord && renderRecord({ ...activeRecord, title: '', badge: undefined }, recordKey(activeRecord, activeIndex), bindings)}
      {records.slice(0, visible).map((row, i) => i !== activeIndex && renderRecord(row, recordKey(row, i), bindings))}
    </ItemGroup>
    {visible < records.length && <Button type="button" variant="outline" size="sm" onClick={nav.showMore}>
      显示更多（{visible}/{records.length}）
    </Button>}
  </>

  const panelId = useId()
  const manuscriptHeaderNav = detail.kind === 'manuscript' && detail.document ? (
    <ManuscriptMenuBar
      detail={detail}
      view={manuscriptView}
      onSelectView={setManuscriptView}
      syncing={manuscriptSyncing}
      compiling={manuscriptCompiling}
      {...(props.onAskFragment ? { onAskFragment: props.onAskFragment } : {})}
      {...(props.onSyncManuscriptAssets ? { onSyncAssets: () => void runManuscriptSync() } : {})}
      {...(props.onCompileManuscriptPdf ? { onCompilePdf: () => void runManuscriptCompile(manuscriptView === 'body-pdf-blind' ? 'blind' : 'final') } : {})}
      {...(props.onOpenEnvSettings ? { onOpenEnvSettings: props.onOpenEnvSettings } : {})}
      {...(props.latexReady !== undefined ? { latexReady: props.latexReady } : {})}
    />
  ) : null
  const tabs = manuscriptHeaderNav ?? (many && stage ? <StageTabs label="对象内容" options={stages} value={stage.id} panelId={panelId}
    onChange={id => { setSelection(undefined); nav.select(id) }} /> : null)
  const figure = stage?.figureSlot && renderFigure?.(stage.figureSlot)
  const notes = new Set<string>(), unsupported = new Set<string>()
  for (const issue of detail.issues ?? []) {
    if (!isPreviewNotice(issue)) continue
    if (issue.code === 'PREVIEW_UNSUPPORTED' && !reader && !figure && !hasBatch2Panel) unsupported.add(issue.message)
    else notes.add(issue.message)
  }
  const recordsFirst = stage?.recordsFirst || stage?.id === 'hypothesis'
  const isProseReading = !hasBatch2Panel && !isImage && !isTable && !figure && (
    (detail.kind === 'survey' && stage?.id === 'report')
    || (detail.kind === 'experiment' && stage?.id === 'protocol')
    || (detail.kind !== 'survey' && detail.kind !== 'idea' && detail.kind !== 'experiment')
  )
  const hasExperimentStructuredResults = detail.kind === 'experiment' && stage?.id === 'results' && Boolean(
    detail.document && (
      detail.document.resultTables.length > 0
      || detail.document.evidenceChain.claims.length > 0
      || detail.document.evidenceChain.evalIntegrityAudit.overallStatus !== 'pending'
      || detail.document.evidenceChain.finalVerdict.status !== 'pending'
      || detail.document.evidenceChain.finalVerdict.summary.trim()
    ),
  )
  const suppressGenericWarning = Boolean(
    (detail.kind === 'survey' && stage?.id === 'papers' && hasInlinePaperDepthWarning(detail) && props.reasonWarning === detail.reason)
    || (detail.kind === 'dataset' && detail.document && props.reasonWarning === detail.reason)
    || (detail.kind === 'experiment' && detail.document && props.reasonWarning === detail.reason && !detail.staleReasons?.length),
  )
  return <>
    {renderHeader ? renderHeader(tabs) : tabs && <RecordBar>{tabs}</RecordBar>}
    <div key={detail.kind === 'manuscript' ? manuscriptView : (stage?.id ?? 'empty')} className="flex min-h-0 min-w-0 flex-1 flex-col wrap-anywhere"
      onScrollCapture={event => nav.onScroll(event.target)} data-reading-stage={detail.kind === 'manuscript' ? manuscriptView : stage?.id}>
      <RecordBody ref={nav.panel} {...(many && { panelId })} reading={isProseReading}>
        {props.notices}
        {props.reasonWarning && !suppressGenericWarning ? (
          <div
            data-slot="object-detail-dependency-banner"
            role="alert"
            className="relative z-0 rounded-lg border border-warning/25 bg-warning/10 px-3 py-1.5 text-xs text-warning"
          >
            {props.reasonWarning}
          </div>
        ) : null}
        {unsupported.size > 0 && <Alert><AlertDescription>{[...unsupported].join(' ')}</AlertDescription></Alert>}
        {nav.goBack && <Button type="button" variant="outline" size="sm" className="self-start gap-1.5" onClick={nav.goBack}><ArrowLeftIcon className="size-3.5" aria-hidden />返回证据</Button>}
        {!hasBatch2Panel && reading.skippedFiles && detail.kind !== 'experiment' && <Alert><AlertDescription>部分文件与所选版本或格式不匹配，未载入预览。</AlertDescription></Alert>}
        {!hasBatch2Panel && empty && !(props.onLoadFile && detail.fileIndex?.some(f => f.state === 'available')) && (
          <Empty className="py-6 md:py-8">
            <EmptyHeader>
              <EmptyTitle>{empty}</EmptyTitle>
            </EmptyHeader>
            {detail.kind === 'survey' && props.onAskFragment ? (
              <div className="mt-3 flex flex-wrap justify-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  onClick={() => props.onAskFragment?.({
                    topicId: detail.topicId,
                    objectId: detail.objectId,
                    address: detail.address,
                    label: `${detail.title} · 发起文献调研`,
                    kind: 'object_fragment',
                    source: detail.source,
                    ...(detail.version > 0 ? { version: detail.version } : {}),
                    draftRevision: detail.draftRevision,
                    actionHint: 'ask',
                    suggestedPrompt: `请对「${detail.title}」开展系统文献调研，梳理流派分类、演进里程碑与研究空白，并形成调研报告。`,
                  })}
                >
                  发起文献调研
                </Button>
              </div>
            ) : null}
          </Empty>
        )}
        {!hasBatch2Panel && summary && <ItemGroup>{renderRecord(summary, 'summary', bindings)}</ItemGroup>}
        {!hasBatch2Panel && stage?.intro && <ItemGroup>{renderRecord(stage.intro, 'intro', bindings)}</ItemGroup>}
        {detail.kind === 'survey' && stage?.id === 'insights' && (
          <SurveyStructuredOverview
            detail={detail}
            citations={citations}
            paperTitles={paperTitles}
            onOpenAddress={onOpenAddress}
            onOpenCitation={openCitation}
            {...(props.onAskFragment ? { onAskFragment: props.onAskFragment } : {})}
          />
        )}
        {detail.kind === 'survey' && stage?.id === 'report' && (
          <SurveyReportHeader
            detail={detail}
            onSelectStage={id => { setSelection(undefined); nav.select(id) }}
            {...(props.onAskFragment ? { onAskFragment: props.onAskFragment } : {})}
          />
        )}
        {detail.kind === 'survey' && stage?.id === 'papers' && (
          <SurveyPapersPanel
            detail={detail}
            citations={citations}
            paperTitles={paperTitles}
            onOpenAddress={onOpenAddress}
            {...(props.onAskFragment ? { onAskFragment: props.onAskFragment } : {})}
            onJumpOccurrence={occurrence => {
              nav.select('report')
              setScrollToCite(prev => ({ occurrence, seq: (prev?.seq ?? 0) + 1 }))
            }}
          />
        )}
        {detail.kind === 'idea' && stage && (
          <IdeaStructuredOverview
            detail={detail}
            stageId={stage.id}
            onSelectStage={id => { setSelection(undefined); nav.select(id) }}
            onOpenAddress={onOpenAddress}
            {...(props.onAskFragment ? { onAskFragment: props.onAskFragment } : {})}
          />
        )}
        {detail.kind === 'experiment' && stage && (
          <ExperimentStructuredOverview
            detail={detail}
            stageId={stage.id}
            files={files}
            expandedIds={nav.expanded}
            validRunIds={nav.runIds}
            runKeys={nav.runKeys}
            onToggleExpand={nav.toggle}
            onJumpRun={nav.jump}
            onOpenAddress={onOpenAddress}
            {...(props.objectTitleMap ? { objectTitleMap: props.objectTitleMap } : {})}
            {...(props.onAskFragment ? { onAskFragment: props.onAskFragment } : {})}
          />
        )}
        {detail.kind === 'figure' && detail.document && stage && (
          <Batch2FigurePanel
            detail={detail}
            stageId={stage.id}
            files={files}
            onOpenObject={onOpenAddress}
            {...(props.objectTitleMap ? { objectTitleMap: props.objectTitleMap } : {})}
            {...(props.onAskFragment ? { onAskFragment: props.onAskFragment } : {})}
            {...(props.onEnterTavottoStudio ? { onEnterTavottoStudio: props.onEnterTavottoStudio } : {})}
            {...(props.figureCatalog ? { catalog: props.figureCatalog } : {})}
            {...(props.studioUnavailableReason ? { studioUnavailableReason: props.studioUnavailableReason } : {})}
          />
        )}
        {detail.kind === 'table' && detail.document && stage && (
          <Batch2TablePanel
            detail={detail}
            stageId={stage.id}
            onOpenObject={onOpenAddress}
            {...(props.onAskFragment ? { onAskFragment: props.onAskFragment } : {})}
            {...(props.onEditTable ? { onEditTable: props.onEditTable } : {})}
          />
        )}
        {detail.kind === 'dataset' && detail.document && stage && (
          <Batch2DatasetPanel
            detail={detail}
            stageId={stage.id}
            onSelectStage={id => { setSelection(undefined); nav.select(id) }}
            onOpenAddress={onOpenAddress}
            {...(props.onAskFragment ? { onAskFragment: props.onAskFragment } : {})}
            {...(props.onFetchDatasetTree ? { onFetchDatasetTree: props.onFetchDatasetTree } : {})}
            {...(props.linkedDatasetExperiments ? { linkedExperiments: props.linkedDatasetExperiments } : {})}
          />
        )}
        {detail.kind === 'manuscript' && detail.document && (
          <Batch2ManuscriptPanel
            detail={detail}
            view={manuscriptView}
            onSelectView={setManuscriptView}
            onOpenAddress={onOpenAddress}
            {...(props.onAskFragment ? { onAskFragment: props.onAskFragment } : {})}
            {...(props.onSelectManuscript ? { onSelectManuscript: props.onSelectManuscript } : {})}
            {...(props.onLoadFile ? { onLoadFile: props.onLoadFile } : {})}
            {...(props.onSyncManuscriptAssets ? { onSyncAssets: props.onSyncManuscriptAssets } : {})}
            {...(props.onCompileManuscriptPdf ? { onCompilePdf: props.onCompileManuscriptPdf } : {})}
            {...(props.onOpenEnvSettings ? { onOpenEnvSettings: props.onOpenEnvSettings } : {})}
            {...(props.latexReady !== undefined ? { latexReady: props.latexReady } : {})}
            externalSyncing={manuscriptSyncing}
            externalCompiling={manuscriptCompiling}
            {...(manuscriptActionNotice ? { externalActionNotice: manuscriptActionNotice } : {})}
            {...(manuscriptActionError ? { externalActionError: manuscriptActionError } : {})}
          />
        )}
        {!hasBatch2Panel && recordsFirst && !(detail.kind === 'experiment' && (stage?.id === 'runs' || stage?.id === 'results')) && list}
        {!hasBatch2Panel && figure}
        {stage?.id === 'results' && detail.kind === 'experiment' && (Boolean(detail.report?.groups.length) || !hasExperimentStructuredResults) && <>{editor}{renderFindings(detail, bindings, props.onLoadFile)}</>}
        {!hasBatch2Panel && !hasExperimentStructuredResults && file && reader && <Fragment key={file.address}>
          {!(detail.kind === 'survey' && stage?.id === 'report' && files.length === 1 && file.format === 'markdown') && (
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-border/70 bg-muted/30 px-3 py-2">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                {isTable ? <TableIcon className="size-3.5 shrink-0 text-primary/80" aria-hidden /> : <FileTextIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />}
                {files.length > 1 ? <Select value={file.address} onValueChange={value => { setSelection(undefined); setAddress(value); setSource(undefined) }}>
                  <SelectTrigger size="sm" className="min-w-0 max-w-full bg-background" aria-label="预览文件"><SelectValue /></SelectTrigger>
                  <SelectContent>{files.map(f => <SelectItem key={f.address} value={f.address} className="max-w-72 wrap-anywhere">{f.name}</SelectItem>)}</SelectContent>
                </Select> : <span className="font-mono text-xs font-medium text-foreground">{file.name}</span>}
                {table && <h3 className="text-sm font-semibold text-foreground">{table.title.trim() || table.tableId}</h3>}
                {sample && !raw && <span className="text-xs text-muted-foreground">{sample.range}</span>}
              </div>
              {canSwitch && <Button type="button" variant="outline" size="xs" aria-pressed={raw} className="gap-1 bg-background"
                onClick={() => { setSelection(undefined); setSource(raw ? undefined : file.address) }}>
                {raw ? <EyeIcon className="size-3" aria-hidden /> : <Code2Icon className="size-3" aria-hidden />}
                {raw ? '返回预览' : '查看源文件'}
              </Button>}
            </div>
          )}
          {isTable && !sample && <Alert><AlertDescription>无法在预览范围内解析完整记录，以下是原始文本。</AlertDescription></Alert>}
          {isImage ? <div className="werden-figure-frame flex h-[60vh] min-h-64 min-w-0 flex-col overflow-hidden rounded-xl border border-border/75 bg-card p-2">
            <DocumentPreview address={file.address} reader={reader} />
          </div> : sample && !raw ? <SampleSheet detail={detail} file={file} sample={sample} isSample={stage?.id === 'samples'} />
            : file.format === 'markdown' && !raw && file.text ?
            <MarkdownView key={`${file.fileId ?? file.address}:${file.sha256 ?? ''}`} source={file.text} headingOffset={1}
              sourceToggle={false}
              citations={citations} onOpenCitation={openCitation}
              {...(detail.kind === 'survey' ? { scrollToOccurrence: scrollToCite, ...inlineCitation(detail, file, nav, openCitation) } : {})}
              {...(canQuote && { onTextSelection: range => setSelection(range ? checkedSelection(detail, file, range) ?? null : undefined) })} />
            : <CodeBlock size="sm"><CodeBlockContent wrap
              onMouseUp={e => readSelection(e.currentTarget)} onKeyUp={e => readSelection(e.currentTarget)}>
              {file.text}
            </CodeBlockContent></CodeBlock>}
        </Fragment>}
        {!hasBatch2Panel && !recordsFirst && !(detail.kind === 'experiment' && (stage?.id === 'runs' || stage?.id === 'results')) && list}
        {notes.size > 0 && (
          <p data-slot="deferred-preview-note" className="text-xs text-muted-foreground">
            {[...notes].join(' ')}
          </p>
        )}
        {!hasBatch2Panel && props.onLoadFile && <DeferredFiles key={`deferred:${nav.fileAddress ?? ''}`} detail={detail} load={props.onLoadFile} onFile={activateFile} />}
      </RecordBody>
      {canQuote && file && (quote || selection === null) && <div role="status"
        className="flex min-w-0 shrink-0 flex-wrap items-center gap-2 border-t bg-background px-4 py-2 text-sm">
        {quote ? <>
          <span className="min-w-0 flex-1 truncate">已选：{[...quote.quote].slice(0, 20).join('')}</span>
          <Button type="button" variant="outline" size="sm" onClick={() => {
            const checked = checkedSelection(detail, file, quote)
            if (checked) props.onSelectManuscript?.(checked)
            setSelection(undefined)
          }}>带选段提问</Button>
        </> : <span>请选择同一行内不含公式、链接或代码的普通文字，最多 2000 字。</span>}
        <Button type="button" variant="ghost" size="xs" onClick={() => setSelection(undefined)}>清除选段</Button>
      </div>}
    </div>
  </>
}
