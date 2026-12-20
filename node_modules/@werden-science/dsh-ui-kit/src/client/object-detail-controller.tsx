import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ComponentType, type ReactNode } from 'react'
import {
  BookOpenIcon, ChartColumnIcon, ChevronDownIcon, DatabaseIcon, FileTextIcon, FlaskConicalIcon,
  LightbulbIcon, PenLineIcon, PresentationIcon, Table2Icon,
} from 'lucide-react'
import type {
  ManuscriptSelection, ObjectAskRequest, ObjectDecisionReceipt, ObjectDetail, ObjectDetailAnchor,
  ObjectDetailStage, ObjectDetailWriteResult, ObjectStaleReason, ReportGroupInput,
} from '@werden-science/dsh-contracts'
import { request } from './hub-http.ts'
import { Alert, AlertDescription, AlertTitle } from './registry/ui/alert.tsx'
import { Breadcrumb, BreadcrumbItem } from './registry/ui/breadcrumb.tsx'
import { Button } from './registry/ui/button.tsx'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './registry/ui/select.tsx'
import { Skeleton } from './registry/ui/skeleton.tsx'
import { Badge } from './registry/ui/badge.tsx'
import { Popover, PopoverContent, PopoverTrigger } from './registry/ui/popover.tsx'
import {
  ObjectFinderPopover, RecordBar, RecordBody, RecordTitle, type ObjectFinderNode,
} from './registry/blocks/agent-ui/research-workbench/research-surface.tsx'
import { VersionReadonlyBanner } from './registry/blocks/agent-ui/research-workbench/research-structured.tsx'
import type { ResearchDetailTab } from './registry/blocks/agent-ui/research-workbench/research-types.ts'
import { TavottoDetailPane, type LiveFigureReading } from './tavotto-panel.tsx'
import {
  compileManuscriptPdf,
  ManuscriptEdits,
  saveManuscriptTex,
  editTableObject,
  fetchDatasetTree,
  fetchFigureCatalog,
  loadSnapshotFile,
  matchesManuscript,
  saveFindingGroups,
  syncManuscriptAssets,
  type ExtendedFigureCatalogDto,
} from './object-detail-actions.ts'
import { isPreviewNotice, ObjectDetailViews } from './object-detail-views.tsx'
import type { DatasetLinkedTarget } from './object-detail-views/batch2-dataset-panel.tsx'
import { FIGURE_SUBTYPE_LABELS } from './object-detail-views/figure.ts'
import { ideaViewMode } from './object-detail-views/idea.ts'
import {
  availableAction, checkSnapshot, confirmObjectChange, isRevisionConflict, objectAddress, objectDetailRoute, OBJECT_LABELS,
  readingPosition, rememberReading, resumeReading, type ObjectReadingMemory, type ObjectReadingState, type ResearchDetailObjectKind,
} from './object-detail.ts'

interface DetailProps {
  tab: ResearchDetailTab
  topicId: string | undefined
  onVersion: (version?: number) => void
  onReady: (tab: ResearchDetailTab | null) => void
  onOpenAnchor: (anchor: ObjectDetailAnchor, signal: AbortSignal) => Promise<void>
  refreshCanvas?: () => Promise<void>
  sessionId?: string
  memory?: ObjectReadingMemory
  onSelectManuscript?: (selection: ManuscriptSelection) => void
  onReportPending?: () => Promise<void>
  reportDecisions?: readonly ObjectDecisionReceipt[]
  onStudioChange?: (onReturn?: () => void) => void
  onAskFragment?: (request: ObjectAskRequest) => void
  finderRoots?: readonly ObjectFinderNode[]
  onSelectFinderObject?: (address: string, options: { newTab: boolean }) => void
  objectTitleMap?: ReadonlyMap<string, string>
  headerActions?: ReactNode
  onOpenEnvSettings?: () => void
  latexReady?: boolean
  linkedDatasetExperiments?: readonly DatasetLinkedTarget[]
}

const KIND_ICONS: Record<ResearchDetailObjectKind, ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' }>> = {
  survey: BookOpenIcon,
  idea: LightbulbIcon,
  experiment: FlaskConicalIcon,
  dataset: DatabaseIcon,
  figure: ChartColumnIcon,
  table: Table2Icon,
  manuscript: PenLineIcon,
  patent: FileTextIcon,
  deck: PresentationIcon,
}

const EXP_KIND_LABELS = {
  confirmatory: '验证性实验',
  exploratory: '探索性实验',
  ablation: '消融实验',
  reproduction: '复现实验',
} as const

function stripKindPrefix(kind: ResearchDetailObjectKind, title: string): string {
  const label = OBJECT_LABELS[kind]
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return title.replace(new RegExp(`^${escaped}\\s*[·：:]\\s*`), '').trim() || title
}

function modeCrumbLabel(detail: ObjectDetail): string | undefined {
  if (detail.kind === 'survey') {
    if (detail.document?.brief.mode === 'whale') return '鲸吞调研'
    if (detail.document?.brief.mode === 'fishing') return '钓鱼调研'
    return undefined
  }
  if (detail.kind === 'idea' && detail.document) {
    return ideaViewMode(detail.document) === 'explore' ? '选题探索' : '独立构想'
  }
  if (detail.kind === 'experiment' && detail.document) {
    return EXP_KIND_LABELS[detail.document.protocol.kind]
  }
  if (detail.kind === 'figure' && detail.document) {
    return FIGURE_SUBTYPE_LABELS[detail.document.renderMode]
  }
  return undefined
}

const STALE_REASONS: Record<ObjectStaleReason['reason'], string> = {
  untracked: '依赖未跟踪', version_changed: '上游版本已变更', content_changed: '上游内容已变更', upstream_stale: '上游依赖已过期',
}

function sourceLabel(detail: ObjectDetail) {
  switch (detail.source) {
    case 'draft': return `当前稿 · 修订 ${detail.draftRevision}`
    case 'version': return `v${detail.version} · ${detail.kind === 'survey' ? '已发布报告' : '不可变快照'}`
    case 'assets': return '附件预览'
    case 'empty': return '暂无可读交付物'
  }
}

function failureMessage(error: unknown) {
  const status = (error as { status?: number } | null)?.status
  if (status === 401 || status === 403) return '当前账号无权访问此对象。'
  return error instanceof Error ? error.message : '科研服务暂时不可用。'
}

type ReadState = { route: string; generation: number; tab: ResearchDetailTab } & ({ detail: ObjectDetail } | { error: string })

/** Host adapter only. ResearchDetail owns resource tabs, the dock and the split;
 * the domain adapter owns the content of the selected, indivisible snapshot. */
export function ObjectDetailController({
  tab, topicId, onVersion, onReady, onOpenAnchor, refreshCanvas, sessionId, memory,
  onSelectManuscript, onReportPending, onStudioChange, onAskFragment, finderRoots, onSelectFinderObject,
  objectTitleMap, reportDecisions, headerActions, onOpenEnvSettings, latexReady, linkedDatasetExperiments,
}: DetailProps) {
  const target = objectAddress(tab.address ?? '')
  const [surveyStage, setSurveyStage] = useState<ObjectDetailStage | undefined>(undefined)
  const [finderState, setFinderState] = useState<{ open: boolean; depth: number }>({ open: false, depth: 1 })
  const [figureStudioOpen, setFigureStudioOpen] = useState(false)
  const [figureStudioTab, setFigureStudioTab] = useState<'studio' | 'catalog'>('studio')
  const [figureCatalog, setFigureCatalog] = useState<ExtendedFigureCatalogDto>()
  const activeStage = target?.kind === 'survey' && tab.version === undefined ? surveyStage : undefined
  const route = topicId && target && topicId === tab.previewTopicId && !tab.ghost
    ? objectDetailRoute(target.objectId, topicId, target.kind, tab.version, activeStage) : undefined
  const [generation, setGeneration] = useState(0)
  const [result, setResult] = useState<ReadState>()
  const [message, setMessage] = useState('')
  const [saving, setSaving] = useState(false)
  const [studioIssue, setStudioIssue] = useState('')
  const [menuOpen, setMenuOpen] = useState(false)
  const [localMemory] = useState<ObjectReadingMemory>(() => new Map())
  const positions = memory ?? localMemory
  const [reading, setReading] = useState<{ detail: ObjectDetail; state: ObjectReadingState }>()
  const pendingAction = useRef<AbortController | null>(null)
  const pendingAnchor = useRef<AbortController | null>(null)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  // Don't wait for the next effect to hide the previous document on a version change.
  const current = result?.tab === tab && result.route === route && result.generation === generation ? result : undefined
  const detail = current && 'detail' in current ? current.detail : undefined
  const [texBuffer, setTexBuffer] = useState<{
    detail: ObjectDetail
    edits: Record<string, string>
    saved?: { revision: number; files: Readonly<Record<string, string>> }
  }>()
  const activeBuffer = texBuffer?.detail === detail ? texBuffer : undefined
  const edits = activeBuffer?.edits ?? {}
  const [texBusy, setTexBusy] = useState(false)
  const texRequest = useRef<AbortController | null>(null)
  useEffect(() => () => texRequest.current?.abort(), [detail])
  const runTex = async <Result,>(operation: (signal: AbortSignal) => Promise<Result>) => {
    if (texRequest.current) throw new Error('正在保存或编译稿件，请稍候。')
    const request = new AbortController()
    texRequest.current = request
    setTexBusy(true)
    try { return await operation(request.signal) }
    finally {
      texRequest.current = null
      setTexBusy(false)
    }
  }
  const reload = useCallback((reason: string) => {
    setMessage(reason)
    setStudioIssue('')
    setGeneration(n => n + 1)
  }, [])

  const handleReturnToFigurePreview = useCallback(() => {
    setFigureStudioOpen(false)
    setFigureStudioTab('studio')
  }, [])
  const handleEnterTavottoStudio = useCallback(
    (opts?: { initialSubview?: 'studio' | 'catalog'; initialCategory?: string }) => {
      setFigureStudioTab(opts?.initialSubview ?? 'studio')
      setFigureStudioOpen(true)
    },
    [],
  )

  const onReadingChange = useCallback((patch: Partial<ObjectReadingState>) => {
    if (!detail) return
    const state = rememberReading(positions, readingPosition(detail, sessionId), patch)
    setReading({ detail, state })
  }, [detail, positions, sessionId])

  useEffect(() => {
    setSurveyStage(undefined)
    setFinderState({ open: false, depth: 1 })
    setFigureStudioOpen(false)
    setFigureStudioTab('studio')
  }, [tab.address, tab.version, topicId])

  useEffect(() => {
    if (target?.kind !== 'figure') {
      setFigureCatalog(undefined)
      return
    }
    const ac = new AbortController()
    void fetchFigureCatalog({}, ac.signal).then(cat => {
      if (!ac.signal.aborted) setFigureCatalog(cat)
    }).catch(() => {
      // Optional figure-studio catalog falls back cleanly to built-in presets in Batch2FigurePanel.
    })
    return () => ac.abort()
  }, [target?.kind, tab.address])

  useEffect(() => {
    setMenuOpen(false)
    setStudioIssue('')
    setSaving(false)
    if (!route || !topicId) return
    const ac = new AbortController()
    void request<ObjectDetail>(route, undefined, ac.signal).then(raw => {
      if (!ac.signal.aborted) setResult({ route, generation, tab, detail: checkSnapshot(raw, tab, topicId) })
    }).catch(error => {
      if (!ac.signal.aborted) setResult({ route, generation, tab, error: failureMessage(error) })
    })
    return () => ac.abort()
  }, [route, generation, tab, topicId])

  useLayoutEffect(() => {
    if (detail) {
      onReady(tab)
      rememberReading(positions, readingPosition(detail, sessionId), {})
    }
    return () => {
      onReady(null)
      pendingAction.current?.abort()
      pendingAction.current = null
      pendingAnchor.current?.abort()
      pendingAnchor.current = null
    }
  }, [detail, tab, onReady, positions, sessionId])

  if (!route) return <RecordBody><Alert><AlertDescription>请先在对象所在课题中打开详情。</AlertDescription></Alert></RecordBody>
  if (!current) return (
    <RecordBody>
      <Skeleton role="status" aria-label="正在读取对象详情" className="h-6 w-1/2" />
      <Skeleton className="h-28 w-full" />
    </RecordBody>
  )
  if ('error' in current || !detail) return (
    <RecordBody>
      <Alert variant="destructive">
        <AlertTitle>{tab.version === undefined ? '对象读取失败' : `v${tab.version} 不可读`}</AlertTitle>
        <AlertDescription>{message}{'error' in current ? current.error : null}</AlertDescription>
      </Alert>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => reload(message)}>重试</Button>
        {tab.version !== undefined && <Button type="button" variant="ghost" size="sm" onClick={() => { setMessage(''); onVersion() }}>返回默认预览</Button>}
      </div>
    </RecordBody>
  )

  const texLocked = detail.kind === 'manuscript' && (texBusy || Object.keys(edits).length > 0)
  const versionHint = texLocked ? '请先保存未保存的 TeX 修改' : undefined
  const action = availableAction(detail, tab.version)
  const changeVersion = async () => {
    if (texLocked || texRequest.current || !action || pendingAction.current || !confirmObjectChange(detail.title, detail.sharedTopicCount, action.expectedRevision,
      action.action === 'rollback' ? action.version : undefined)) return
    const ac = new AbortController()
    pendingAction.current = ac
    setSaving(true)
    setMenuOpen(false)
    setMessage('')
    try {
      const writeRoute = objectDetailRoute(detail.objectId, detail.topicId, detail.kind)
      const updated = await request<ObjectDetailWriteResult>(writeRoute, action, ac.signal)
      if (ac.signal.aborted) return
      if (updated.objectId !== detail.objectId || !Number.isSafeInteger(updated.currentVersion) ||
          updated.currentVersion <= detail.currentVersion || !Number.isSafeInteger(updated.draftRevision) ||
          updated.draftRevision <= detail.draftRevision) {
        reload('未能确认写入结果，请核对重读后的版本。')
        return
      }
      reload(`已生成新版本 v${updated.currentVersion}。`)
      if (tab.version !== undefined) onVersion()
      void refreshCanvas?.().catch(() => setMessage(`已生成新版本 v${updated.currentVersion}，画布刷新失败。`))
    } catch (error) {
      if (!ac.signal.aborted) reload(isRevisionConflict(error)
        ? '当前稿已被其他操作更新，本次未覆盖。请核对重读后的修订号。'
        : `无法确认版本写入：${failureMessage(error)} 请核对最新版本。`)
    } finally {
      if (pendingAction.current === ac) pendingAction.current = null
      if (mounted.current && pendingAction.current === null) setSaving(false)
    }
  }

  function openCitation(address: string, opts?: { newTab?: boolean }) {
    if (address.startsWith('werden:anchor/')) {
      const anchor = detail?.anchors.find(row => row.address === address && address === `werden:anchor/${row.id}`)
      if (!anchor?.paperId || !anchor.parseId) return
      pendingAnchor.current?.abort()
      const ac = new AbortController()
      pendingAnchor.current = ac
      void onOpenAnchor(anchor, ac.signal).catch(error => {
        if (!ac.signal.aborted) setMessage(`原文读取失败：${failureMessage(error)}`)
      })
      return
    }
    if (onSelectFinderObject && objectAddress(address)) {
      onSelectFinderObject(address, { newTab: opts?.newTab ?? true })
    }
  }

  const legacy = detail.kind === 'patent' || detail.kind === 'deck'
  const stale = [...new Set(detail.staleReasons?.map(row => STALE_REASONS[row.reason]))]
  // The active reading stage knows whether a primary preview actually renders.
  const deferred = new Set(detail.issues?.filter(isPreviewNotice).map(issue => issue.message))
  const remaining = detail.reason?.split('；').filter(message => !deferred.has(message)) ?? []
  const warnings = [...new Set([
    ...remaining,
    ...(detail.issues ?? []).filter(issue => !isPreviewNotice(issue)).map(issue => issue.message),
    !detail.reason && detail.degraded && !detail.issues?.length ? '部分对象内容暂不可用。' : '',
    legacy || detail.degraded ? detail.documentReason : '',
    stale.length ? `依赖提示：${stale.join('、')}` : '',
  ].filter(Boolean))]
  const origin = detail.provenance
  const versionDetails = [activeBuffer?.saved ? `当前稿 · 修订 ${activeBuffer.saved.revision}` : sourceLabel(detail), origin && `对话第 ${origin.turnSeq} 轮 · ${origin.agentId}`].filter(Boolean).join(' · ')
  const caption = detail.source === 'version' ? `v${detail.version}` : detail.source === 'draft' ? '工作稿'
    : detail.source === 'assets' ? '附件' : '暂无内容'
  const versionControls = <>
    {detail.versions.length > 0 && <Select disabled={saving || texLocked} value={String(tab.version ?? 'default')} onValueChange={value => {
      if (texLocked || texRequest.current) return
      setMessage('')
      setMenuOpen(false)
      setSurveyStage(undefined)
      onVersion(value === 'default' ? undefined : Number(value))
    }}>
      <SelectTrigger size="sm" aria-label="对象版本" title={versionHint}><SelectValue /></SelectTrigger>
      <SelectContent>
        <SelectItem value="default">默认预览</SelectItem>
        {[...detail.versions].reverse().map(n => <SelectItem key={n} value={String(n)}>v{n}</SelectItem>)}
      </SelectContent>
    </Select>}
    {detail.kind === 'survey' && detail.role === 'primary' && detail.workingState?.hasDraft && detail.currentVersion > 0 && (
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => {
          setMessage('')
          setMenuOpen(false)
          if (tab.version !== undefined) onVersion()
          setSurveyStage(prev => (prev === 'working' ? undefined : 'working'))
        }}
      >
        {activeStage === 'working' ? '回到已发布版' : '查看工作稿'}
      </Button>
    )}
    {action && <Button type="button" variant="outline" size="sm" disabled={saving || texLocked} title={versionHint} onClick={() => void changeVersion()}>
      {saving ? '正在保存…' : action.action === 'freeze' ? '冻结当前稿' : '恢复为新版本'}
    </Button>}
    {versionHint && <span className="text-xs text-muted-foreground">{versionHint}</span>}
  </>
  const baseNotices = <>
    {message && <Alert role="status"><AlertDescription>{message}</AlertDescription></Alert>}
    {studioIssue && <Alert><AlertDescription>{studioIssue}
      <Button type="button" variant="outline" size="xs" onClick={() => reload('')}>重试图表读取</Button>
    </AlertDescription></Alert>}
  </>
  const notices = <>
    {baseNotices}
    {warnings.length > 0 && <Alert><AlertDescription>{warnings.join(' ')}</AlertDescription></Alert>}
  </>

  const renderReading = (figure?: LiveFigureReading) => {
    const menu = detail.source !== 'empty' ? (
      <Popover open={menuOpen} onOpenChange={setMenuOpen}>
        <PopoverTrigger asChild>
          <Button type="button" size="xs" variant="ghost" aria-label="版本与操作" title={versionDetails} className="text-muted-foreground tabular-nums">
            {caption}<ChevronDownIcon aria-hidden />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" aria-label="版本与操作" className="flex max-h-[60vh] max-w-[90vw] flex-col gap-3 overflow-y-auto wrap-anywhere">
          <span className="text-sm tabular-nums text-muted-foreground">{versionDetails}</span>
          {versionControls}
          {figure?.versionActions}
        </PopoverContent>
      </Popover>
    ) : null
    const displayTitle = stripKindPrefix(detail.kind, detail.title)
    const KindIcon = KIND_ICONS[detail.kind]
    const modeLabel = modeCrumbLabel(detail)
    const titleDepth = modeLabel ? 2 : 1
    const canFinder = Boolean(finderRoots?.length && onSelectFinderObject)
    const toggleFinder = (depth: number) => {
      setMenuOpen(false)
      setFinderState(prev => (prev.open && prev.depth === depth ? { open: false, depth } : { open: true, depth }))
    }
    const breadcrumb = (
      <Breadcrumb compact aria-label="对象路径">
        <BreadcrumbItem
          icon={KindIcon}
          {...(canFinder ? {
            onClick: () => toggleFinder(0),
            active: finderState.open && finderState.depth === 0,
            'aria-expanded': finderState.open,
            'aria-haspopup': 'dialog' as const,
          } : {})}
        >
          {OBJECT_LABELS[detail.kind]}
        </BreadcrumbItem>
        {modeLabel ? (
          <BreadcrumbItem
            {...(canFinder ? {
              onClick: () => toggleFinder(1),
              active: finderState.open && finderState.depth === 1,
              'aria-expanded': finderState.open,
              'aria-haspopup': 'dialog' as const,
            } : {})}
          >
            {modeLabel}
          </BreadcrumbItem>
        ) : null}
        <BreadcrumbItem
          current
          fluid
          title={displayTitle}
          {...(canFinder ? {
            onClick: () => toggleFinder(titleDepth),
            trailingIcon: ChevronDownIcon,
            active: finderState.open && finderState.depth === titleDepth,
            'aria-expanded': finderState.open,
            'aria-haspopup': 'dialog' as const,
          } : {})}
        >
          {displayTitle}
        </BreadcrumbItem>
      </Breadcrumb>
    )
    const finderOverlay = canFinder && finderRoots && onSelectFinderObject ? (
      <ObjectFinderPopover
        open={finderState.open}
        onOpenChange={open => setFinderState(prev => ({ ...prev, open }))}
        roots={finderRoots}
        activeLeafId={detail.address}
        initialDepth={finderState.depth}
        onSelectLeaf={(leaf, opts) => onSelectFinderObject(leaf.id, opts)}
      />
    ) : undefined
    const headerAside = detail.role === 'shared'
      ? <span className="inline-flex shrink-0 items-center gap-1.5"><Badge variant="secondary">共享只读</Badge>{menu}</span>
      : menu
    const versionBanner = detail.source === 'version' && tab.version !== undefined ? (
      <VersionReadonlyBanner
        label={`正在查看历史快照 v${detail.version}（只读）`}
        actionLabel="切回工作稿"
        onReturnLatest={() => {
          if (texLocked || texRequest.current) return
          setMessage('')
          setMenuOpen(false)
          onVersion()
        }}
      />
    ) : null
    const renderHeader = (nav: ReactNode) => <>
      <RecordBar heading={{
        type: OBJECT_LABELS[detail.kind], title: displayTitle, breadcrumb, actions: headerActions,
        ...(finderOverlay ? { overlay: finderOverlay } : {}),
      }} aside={headerAside}>{nav}</RecordBar>
      {versionBanner}
    </>
    const canEnterTavotto = detail.kind === 'figure' && detail.role === 'primary' && tab.version === undefined && detail.source !== 'version'
    const studioUnavailableReason = figureCatalog && !figureCatalog.available
      ? (figureCatalog.reason ?? '图型精修工作室当前未启用')
      : undefined
    return <ObjectDetailViews detail={detail} onOpenAddress={openCitation} renderHeader={renderHeader} notices={baseNotices}
      {...(objectTitleMap ? { objectTitleMap } : {})}
      {...(warnings.length > 0 ? { reasonWarning: warnings.join(' ') } : {})}
      {...(onAskFragment ? { onAskFragment } : {})}
      reading={reading?.detail === detail ? reading.state : resumeReading(positions, readingPosition(detail, sessionId))}
      onReadingChange={onReadingChange}
      {...(figure ? { renderFigure: figure.renderFigure, figureStages: figure.stages, figureScriptNames: figure.scriptNames } : {})}
      {...(canEnterTavotto ? { onEnterTavottoStudio: handleEnterTavottoStudio } : {})}
      {...(figureCatalog ? { figureCatalog } : {})}
      {...(studioUnavailableReason ? { studioUnavailableReason } : {})}
      {...(detail.kind === 'table' ? {
        onEditTable: async (patch, signal) => {
          await editTableObject(detail, patch, signal)
          reload('表格已更新。')
        },
      } : {})}
      {...(detail.kind === 'dataset' ? {
        onFetchDatasetTree: opts => fetchDatasetTree(detail, { maxEntries: opts?.limit ?? 1000 }),
        ...(linkedDatasetExperiments ? { linkedDatasetExperiments } : {}),
      } : {})}
      {...(detail.kind === 'manuscript' ? {
        onSyncManuscriptAssets: async () => {
          if (Object.keys(edits).length || texRequest.current) throw new Error('请先保存正文再同步图表。')
          const res = await syncManuscriptAssets(detail, new AbortController().signal)
          reload('图表资源已同步到文稿。')
          return res
        },
        onCompileManuscriptPdf: async mode => {
          const res = await runTex(async signal => {
            let savedRevision: number | undefined
            try {
              return await compileManuscriptPdf(detail, {
                mode: mode === 'final' ? 'camera_ready' : 'blind', edits,
                onSaved: (revision, submitted) => {
                  savedRevision = revision
                  setTexBuffer(previous => {
                    if (previous?.detail !== detail) return previous
                    const remaining = { ...previous.edits }
                    for (const [file, text] of Object.entries(submitted)) {
                      if (remaining[file] === text) delete remaining[file]
                    }
                    return { detail, edits: remaining, saved: { revision, files: submitted } }
                  })
                },
              }, signal)
            } catch (error) {
              if (!signal.aborted && savedRevision !== undefined) {
                reload(`TeX 已保存至修订 ${savedRevision}，编译失败：${failureMessage(error)}`)
              }
              throw error
            }
          })
          if (res.compileState?.status === 'ready' || res.ok) {
            reload(res.diagnostics?.length ? `编译完成，需核对：${res.diagnostics.join('；')}` : '论文 PDF 编译完成。')
          } else if (res.compileState?.status === 'unconfigured' || res.code === 'LATEX_ENV_UNCONFIGURED') {
            reload(res.reason ?? '未检测到本地 LaTeX 环境，无法编译 PDF。')
          } else {
            reload(res.compileState?.diagnostics?.[0] ?? res.diagnostics?.[0] ?? res.reason ?? 'LaTeX 编译失败。')
          }
          return res
        },
        ...(onOpenEnvSettings ? { onOpenEnvSettings } : {}),
        ...(latexReady !== undefined ? { latexReady } : {}),
      } : {})}
      {...(detail.snapshotKey && detail.fileIndex?.some(row => row.state === 'available') ? {
        onLoadFile: (fileId: string, signal: AbortSignal) => loadSnapshotFile(detail, fileId, signal),
      } : {})}
      {...(onSelectManuscript && detail.kind === 'manuscript' && detail.snapshotKey ? {
        onSelectManuscript: (selection: ManuscriptSelection) => {
          if (matchesManuscript(detail, selection)) onSelectManuscript(selection)
          else setMessage('无法核对选段来源，请重读当前稿后重新选择。')
        },
      } : {})}
      {...(onReportPending && sessionId && detail.kind === 'experiment' && detail.report?.editable &&
        detail.role === 'primary' && detail.source === 'draft' ? {
        ...(reportDecisions ? { reportDecisions } : {}),
        onReload: () => reload(''),
        onSaveReport: async (groups: readonly ReportGroupInput[], signal: AbortSignal) => {
          const result = await saveFindingGroups(detail, sessionId, groups, signal)
          if (result.status === 'applied') reload('实验编排已保存。')
          else await onReportPending().catch(() => {
            if (!signal.aborted) setMessage('建议已登记，对话刷新失败，请重新进入原会话查看。')
          })
          return result
        },
      } : {})} />
  }

  return (
    <section data-slot="object-detail" data-object-kind={detail.kind} data-object-id={detail.objectId}
      data-source={detail.source} data-role={detail.role} data-version={detail.version} aria-label="对象详情"
      className="flex min-h-0 min-w-0 flex-1 flex-col">
      {legacy ? <>
        <div className="flex max-h-[45%] shrink-0 flex-col gap-2 overflow-y-auto px-4 py-3 wrap-anywhere">
          <RecordTitle eyebrow={OBJECT_LABELS[detail.kind]} title={detail.title} meta={versionDetails}
            {...(detail.role === 'shared' ? { badge: '共享只读' } : {})} />
          {(detail.versions.length > 0 || action) && <div className="flex flex-wrap items-center gap-2">{versionControls}</div>}
          {notices}
        </div>
        <ObjectDetailViews detail={detail} onOpenAddress={openCitation} />
      </> : figureStudioOpen && !studioIssue && detail.kind === 'figure' && detail.role === 'primary' && tab.version === undefined && detail.source !== 'version'
        ? <TavottoDetailPane real topicId={detail.topicId} objectId={detail.objectId} initialTab={figureStudioTab} snapshot={detail}
            onSnapshotChange={reload} onUnavailable={setStudioIssue} onReturnToPreview={handleReturnToFigurePreview}
            {...(onStudioChange ? { onStudioChange } : {})} />
        : detail.kind === 'manuscript' ? <ManuscriptEdits.Provider value={{
            edits, busy: texBusy || saving,
            ...(activeBuffer?.saved && { saved: activeBuffer.saved.files }),
            change: (file, text) => {
              if (texRequest.current || pendingAction.current) return
              setTexBuffer(previous => {
                const next = { ...(previous?.detail === detail ? previous.edits : {}) }
                if (text === undefined) delete next[file]
                else next[file] = text
                return { detail, edits: next }
              })
            },
            save: async () => {
              await runTex(signal => saveManuscriptTex(detail, edits, signal))
              reload('TeX 正文已保存。')
            },
          }}>{renderReading()}</ManuscriptEdits.Provider> : renderReading()}
    </section>
  )
}
