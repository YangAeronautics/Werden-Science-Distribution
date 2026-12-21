import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import { manuscriptSubmission } from '@werden-science/dsh-contracts'
import { ManuscriptEdits } from '../object-detail-actions.ts'
import {
  AlertCircleIcon,
  ArrowUpRightIcon,
  BookOpenIcon,
  CheckCircle2Icon,
  CheckIcon,
  ChevronDownIcon,
  DownloadIcon,
  EyeIcon,
  FileCode2Icon,
  FileTextIcon,
  FolderGit2Icon,
  RefreshCwIcon,
  SettingsIcon,
  ShieldAlertIcon,
  SparklesIcon,
  XIcon,
} from 'lucide-react'
import type {
  FileDescriptor,
  ManuscriptDocument,
  ManuscriptSelection,
  ObjectAskRequest,
  ObjectDetail,
  ObjectDetailFile,
} from '@werden-science/dsh-contracts'
import type { ManuscriptCompileResult, ManuscriptSyncResult } from '../object-detail-actions.ts'
import { AnchorBadge } from '../registry/ui/anchor-badge.tsx'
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
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '../registry/ui/collapsible.tsx'
import {
  UnderlineMenu,
  UnderlineMenuBar,
  UnderlineMenuContent,
  UnderlineMenuItem,
  UnderlineMenuSeparator,
  UnderlineMenuTrigger,
} from '../registry/ui/underline-tabs.tsx'
import { TexVisualEditor } from '../registry/blocks/agent-ui/tex-visual-editor.tsx'
import { RewriteDiff } from '../registry/blocks/agent-ui/research-workbench/research-surface.tsx'
import {
  PAPER_CHECK7_LABELS,
  REBUTTAL_CONCERN_LABELS,
  type ManuscriptViewId,
} from './manuscript.ts'
import { checkedSelection, sourceRange } from './selection.ts'

const DEFERRED_FILE_THRESHOLD = 8

const DOC_TYPE_LABELS: Record<ManuscriptDocument['venueSelection']['docType'], string> = {
  tech_paper: '技术论文',
  new_problem_paper: '新问题定义论文',
  benchmark_paper: '基准评测论文',
  survey_paper: '综述论文',
  non_stem_paper: '人文社科论文',
  thesis: '学位论文',
  grant_proposal: '基金申请书',
}

const STAGE_LABELS: Record<ManuscriptDocument['stage'], string> = {
  story_and_venue: '叙事与选刊',
  drafting: '正文起草',
  polishing: '润色打磨',
  auditing: '投稿前检查',
  submitted: '已投稿',
  rebuttal: '审稿回复',
  camera_ready: '终稿定稿',
}

const STORYBOARD_STATUS_LABELS = {
  planned: '待出图',
  drafting: '制作中',
  ready: '就绪',
  stale_after_rerun: '数据已更新',
} as const

const VENUE_FIT_LABELS = {
  strong_fit: '高度匹配',
  borderline: '边界匹配',
  mismatch: '匹配度不足',
} as const

const REBUTTAL_DECISION_LABELS = {
  major_revision: '大修',
  minor_revision: '小修',
  rebuttal_open: '等待回复',
  rejected_transfer: '拒稿改投',
} as const

const REBUTTAL_RESPONSE_LABELS = {
  planned: '计划中',
  drafted: '已起草',
  verified: '已完成',
} as const

const TIER_LABELS = {
  reach: '冲刺刊',
  match: '主投刊',
  safe: '保底刊',
} as const

const CONSISTENCY_CHECKS: ReadonlyArray<{
  key: keyof ManuscriptDocument['story']['skeleton']['consistencyChecks']
  label: string
}> = [
  { key: 'limitationsToKeyIdea', label: '研究痛点与核心方案对应' },
  { key: 'keyIdeaToChallenges', label: '核心思路与难点拆解对应' },
  { key: 'challengesToModules', label: '难点拆解与方法模块对应' },
  { key: 'modulesToContributions', label: '方法模块与贡献证据对应' },
  { key: 'introFirstSentenceCausalChain', label: '引言因果链清晰连贯' },
]

function isTexEnvConfigured(doc: ManuscriptDocument | undefined, latexReady?: boolean): boolean {
  if (doc?.compileState?.status === 'unconfigured') return false
  if (latexReady === false) return false
  return true
}

function useManuscriptAuditStats(detail: ObjectDetail<'manuscript'>) {
  const buffer = useContext(ManuscriptEdits)
  const doc = detail.document
  if (!doc) {
    return {
      reasons: ['缺少稿件文档'],
      exportBlocked: true,
      blockingCount: 1,
      pendingPolishCount: 0,
      pendingRebuttalCount: 0,
    }
  }
  const dirty = Boolean(buffer && Object.keys(buffer.edits).length)
  const { readyToSubmit, reasons } = manuscriptSubmission(doc, Boolean(detail.staleReasons?.length))
  if (dirty) reasons.push('正文修改尚未保存')
  const pendingPolishCount = doc.meaningRiskDiffs.filter(d => d.decision === 'pending').length
  const pendingRebuttalCount = doc.rebuttalRounds.reduce(
    (sum, r) => sum + r.reviewers.reduce((s, rev) => s + rev.concerns.filter(c => c.responseStatus !== 'verified').length, 0),
    0,
  )
  return {
    reasons,
    exportBlocked: !readyToSubmit || dirty,
    blockingCount: reasons.length,
    pendingPolishCount,
    pendingRebuttalCount,
  }
}

function MenuCountAnchor({
  label,
  count,
  color = 'default',
  variant = 'soft',
}: {
  label: string
  count: number
  color?: 'default' | 'accent' | 'danger'
  variant?: 'primary' | 'soft'
}) {
  if (count <= 0) return <span>{label}</span>
  return (
    <AnchorBadge.Anchor>
      <span className="pe-2">{label}</span>
      <AnchorBadge size="sm" color={color} variant={variant} placement="top-right">
        {count}
      </AnchorBadge>
    </AnchorBadge.Anchor>
  )
}

export interface ManuscriptMenuBarProps {
  detail: ObjectDetail<'manuscript'>
  view: ManuscriptViewId
  onSelectView: (next: ManuscriptViewId) => void
  onAskFragment?: (request: ObjectAskRequest) => void
  onSyncAssets?: () => void
  onCompilePdf?: () => void
  onOpenEnvSettings?: () => void
  latexReady?: boolean
  syncing?: boolean
  compiling?: boolean
}

export function ManuscriptMenuBar({
  detail,
  view,
  onSelectView,
  onAskFragment,
  onSyncAssets,
  onCompilePdf,
  onOpenEnvSettings,
  latexReady,
  syncing,
  compiling,
}: ManuscriptMenuBarProps) {
  const doc = detail.document
  const stats = useManuscriptAuditStats(detail)
  if (!doc) return null

  const texEnvReady = isTexEnvConfigured(doc, latexReady)
  const readyAssets = doc.figureTableStoryboard.filter(s => s.status === 'ready').length
  const totalAssets = doc.figureTableStoryboard.length
  const checkBadgeCount = stats.blockingCount > 0 ? stats.blockingCount : stats.pendingRebuttalCount
  const checkBadgeColor = stats.blockingCount > 0 ? 'danger' : 'default'
  const checkBadgeVariant = stats.blockingCount > 0 ? 'primary' : 'soft'
  const hasCompiledPdf = Boolean(
    doc.compileState?.status === 'ready'
    && (doc.compileState.mainPdfRelPath || doc.compileState.blindPdfRelPath),
  )

  const activeGroup = view.startsWith('plan-')
    ? 'plan'
    : view.startsWith('body-')
      ? 'body'
      : 'check'

  const sendAsk = (
    labelSuffix: string,
    suggestedPrompt: string,
    actionHint: ObjectAskRequest['actionHint'] = 'ask',
  ) => {
    onAskFragment?.({
      topicId: detail.topicId,
      objectId: detail.objectId,
      address: detail.address,
      label: `${detail.title} · ${labelSuffix}`,
      kind: 'object_fragment',
      source: detail.source,
      ...(detail.version > 0 ? { version: detail.version } : {}),
      draftRevision: detail.draftRevision,
      actionHint,
      suggestedPrompt,
    })
  }

  return (
    <UnderlineMenuBar
      aria-label="论文手稿菜单"
      size="compact"
      borderless
      tone="foreground"
      activeValue={activeGroup}
      openOnHover
    >
      <UnderlineMenu value="plan">
        <UnderlineMenuTrigger>规划</UnderlineMenuTrigger>
        <UnderlineMenuContent className="pointer-events-auto relative z-[60] isolate bg-popover">
          <UnderlineMenuItem onSelect={() => onSelectView('plan-story')}>
            目标期刊与写作思路
          </UnderlineMenuItem>
          <UnderlineMenuItem
            shortcut={totalAssets > 0 ? `${readyAssets}/${totalAssets}` : undefined}
            onSelect={() => onSelectView('plan-figures')}
          >
            图表清单
          </UnderlineMenuItem>
          <UnderlineMenuItem
            shortcut={doc.libraryExemplars.length > 0 ? `${doc.libraryExemplars.length}` : undefined}
            onSelect={() => onSelectView('plan-exemplars')}
          >
            参考范文
          </UnderlineMenuItem>
        </UnderlineMenuContent>
      </UnderlineMenu>

      <UnderlineMenu value="body">
        <UnderlineMenuTrigger>
          <MenuCountAnchor
            label="正文"
            count={stats.pendingPolishCount}
            color="accent"
            variant="soft"
          />
        </UnderlineMenuTrigger>
        <UnderlineMenuContent className="pointer-events-auto relative z-[60] isolate bg-popover">
          <UnderlineMenuItem shortcut="免编译" onSelect={() => onSelectView('body-visual')}>
            阅读预览
          </UnderlineMenuItem>
          <UnderlineMenuItem shortcut="draft/" onSelect={() => onSelectView('body-source')}>
            LaTeX 源码
          </UnderlineMenuItem>
          <UnderlineMenuItem
            shortcut={texEnvReady ? '双盲' : '未配置'}
            onSelect={() => onSelectView('body-pdf-blind')}
          >
            PDF 成稿（匿名版）
          </UnderlineMenuItem>
          <UnderlineMenuItem
            shortcut={texEnvReady ? '终稿' : '未配置'}
            onSelect={() => onSelectView('body-pdf-final')}
          >
            PDF 成稿（实名版）
          </UnderlineMenuItem>
          <UnderlineMenuSeparator />
          <UnderlineMenuItem
            shortcut={stats.pendingPolishCount > 0 ? `${stats.pendingPolishCount}` : '已清零'}
            onSelect={() => onSelectView('body-polish')}
          >
            润色建议
          </UnderlineMenuItem>
          {onSyncAssets ? (
            <UnderlineMenuItem
              disabled={Boolean(syncing)}
              onSelect={() => onSyncAssets()}
            >
              {syncing ? '正在同步图表…' : '同步图表资源'}
            </UnderlineMenuItem>
          ) : null}
          <UnderlineMenuItem
            disabled={!texEnvReady || Boolean(compiling)}
            onSelect={() => {
              if (onCompilePdf) {
                onCompilePdf()
              } else {
                sendAsk('重新编译 PDF', '同步最新图表并重新编译论文 PDF。', 'compile_manuscript')
              }
            }}
          >
            {compiling ? '正在编译…' : '重新编译 PDF'}
          </UnderlineMenuItem>
        </UnderlineMenuContent>
      </UnderlineMenu>

      <UnderlineMenu value="check">
        <UnderlineMenuTrigger>
          <MenuCountAnchor
            label="检查"
            count={checkBadgeCount}
            color={checkBadgeColor}
            variant={checkBadgeVariant}
          />
        </UnderlineMenuTrigger>
        <UnderlineMenuContent className="pointer-events-auto relative z-[60] isolate bg-popover">
          <UnderlineMenuItem
            shortcut={stats.blockingCount > 0 ? `${stats.blockingCount} 项未过` : '已通过'}
            onSelect={() => onSelectView('check-audit')}
          >
            投稿前检查
          </UnderlineMenuItem>
          <UnderlineMenuItem
            shortcut={doc.rebuttalRounds.length > 0 ? `第 ${doc.rebuttalRounds.length} 轮` : undefined}
            onSelect={() => onSelectView('check-rebuttal')}
          >
            审稿回复
          </UnderlineMenuItem>
          <UnderlineMenuSeparator />
          <UnderlineMenuItem
            disabled={!onAskFragment}
            onSelect={() =>
              sendAsk(
                '重新检查全文',
                '全面核查本文的数据一致性、引用文献、双盲隐私和期刊页数限制。',
                'compile_manuscript',
              )
            }
          >
            重新检查全文
          </UnderlineMenuItem>
        </UnderlineMenuContent>
      </UnderlineMenu>

      <UnderlineMenu value="export">
        <UnderlineMenuTrigger>导出</UnderlineMenuTrigger>
        <UnderlineMenuContent className="pointer-events-auto relative z-[60] isolate bg-popover">
          <UnderlineMenuItem
            disabled={stats.exportBlocked || !onAskFragment}
            shortcut={stats.exportBlocked ? '需先修复' : '.zip'}
            onSelect={() =>
              sendAsk(
                '导出投稿包',
                '打包双盲 LaTeX 源码、高清矢量图、参考文献与编译 PDF 投稿包 (.zip)。',
                'compile_manuscript',
              )
            }
          >
            导出投稿包 (.zip)
          </UnderlineMenuItem>
          <UnderlineMenuItem
            disabled={!onAskFragment}
            shortcut=".zip"
            onSelect={() =>
              sendAsk(
                '导出 Overleaf 源码',
                '打包规范 LaTeX 目录与图表为 Overleaf 可直接导入的压缩包。',
                'sync_assets',
              )
            }
          >
            导出 Overleaf 源码
          </UnderlineMenuItem>
          <UnderlineMenuItem
            disabled={!texEnvReady || !hasCompiledPdf || !onAskFragment}
            shortcut={!texEnvReady ? '未配置' : hasCompiledPdf ? '.pdf' : '未编译'}
            onSelect={() =>
              sendAsk(
                '下载 PDF',
                '导出最新编译的论文 PDF 文件。',
                'compile_manuscript',
              )
            }
          >
            下载 PDF
          </UnderlineMenuItem>
          {onOpenEnvSettings ? (
            <>
              <UnderlineMenuSeparator />
              <UnderlineMenuItem onSelect={() => onOpenEnvSettings()}>
                LaTeX 环境设置…
              </UnderlineMenuItem>
            </>
          ) : null}
        </UnderlineMenuContent>
      </UnderlineMenu>
    </UnderlineMenuBar>
  )
}

export interface Batch2ManuscriptPanelProps {
  detail: ObjectDetail<'manuscript'>
  view: ManuscriptViewId
  onSelectView: (next: ManuscriptViewId) => void
  onOpenAddress: (address: string, opts?: { newTab?: boolean }) => void
  onAskFragment?: (request: ObjectAskRequest) => void
  onSelectManuscript?: (selection: ManuscriptSelection) => void
  onLoadFile?: (fileId: string, signal: AbortSignal) => Promise<ObjectDetailFile>
  onSyncAssets?: () => Promise<ManuscriptSyncResult>
  onCompilePdf?: (mode: 'blind' | 'final') => Promise<ManuscriptCompileResult>
  onOpenEnvSettings?: () => void
  latexReady?: boolean
  externalSyncing?: boolean
  externalCompiling?: boolean
  externalActionNotice?: string
  externalActionError?: string
}

export function Batch2ManuscriptPanel({
  detail,
  view,
  onSelectView,
  onOpenAddress,
  onAskFragment,
  onSelectManuscript,
  onLoadFile,
  onSyncAssets,
  onCompilePdf,
  onOpenEnvSettings,
  latexReady,
  externalSyncing,
  externalCompiling,
  externalActionNotice,
  externalActionError,
}: Batch2ManuscriptPanelProps) {
  const doc = detail.document
  const [logicChecksOpen, setLogicChecksOpen] = useState(false)
  const [loadedFiles, setLoadedFiles] = useState<Record<string, ObjectDetailFile>>({})
  const [loadingFileId, setLoadingFileId] = useState<string | null>(null)
  const [fileLoadError, setFileLoadError] = useState<string | null>(null)
  const [activeSourceName, setActiveSourceName] = useState<string>('main.tex')
  const buffer = useContext(ManuscriptEdits)
  const editedTex = buffer?.edits ?? {}
  const displayedTex = buffer?.saved ? { ...buffer.saved, ...editedTex } : editedTex
  const stats = useManuscriptAuditStats(detail)
  const [pendingDiff, setPendingDiff] = useState<string | null>(null)
  const [syncNotice, setSyncNotice] = useState<string | null>(null)
  const [syncError, setSyncError] = useState<string | null>(null)
  const [syncing, setSyncing] = useState(false)
  const [compileNotice, setCompileNotice] = useState<string | null>(null)
  const [compileError, setCompileError] = useState<string | null>(null)
  const [compiling, setCompiling] = useState(false)
  const effectiveSyncing = Boolean(syncing || externalSyncing)
  const effectiveCompiling = Boolean(compiling || externalCompiling)
  const loadAbortRef = useRef<AbortController | null>(null)
  const texContainerRef = useRef<HTMLDivElement | null>(null)
  // Editable spans keep their own DOM text. Reset them only on rejected or discarded edits.
  const [editorReset, setEditorReset] = useState(0)

  useEffect(() => {
    loadAbortRef.current?.abort()
    loadAbortRef.current = null
    setLoadedFiles({})
    setLoadingFileId(null)
    setFileLoadError(null)
    setPendingDiff(null)
    setSyncNotice(null)
    setSyncError(null)
    setCompileNotice(null)
    setCompileError(null)
  }, [detail.objectId, detail.version, detail.snapshotKey])

  useEffect(() => () => {
    loadAbortRef.current?.abort()
    loadAbortRef.current = null
  }, [])

  const allFiles = useMemo(() => {
    const map = new Map<string, ObjectDetailFile>()
    for (const f of detail.files) map.set(f.name, f)
    for (const f of Object.values(loadedFiles)) map.set(f.name, f)
    return [...map.values()]
  }, [detail.files, loadedFiles])

  const descriptorList = useMemo<readonly FileDescriptor[]>(() => {
    return (detail.fileIndex ?? []).filter(
      f => !f.archive && f.format !== 'unsupported' && f.format !== 'office',
    )
  }, [detail.fileIndex])

  const sourceCandidates = useMemo(() => {
    const byName = new Map<string, { name: string; fileId?: string; loaded?: ObjectDetailFile; descriptor?: FileDescriptor }>()
    for (const f of allFiles) {
      if (['tex', 'markdown', 'text'].includes(f.format) || f.name.endsWith('.bib') || f.name.endsWith('.tex')) {
        byName.set(f.name, { name: f.name, ...(f.fileId ? { fileId: f.fileId } : {}), loaded: f })
      }
    }
    for (const d of descriptorList) {
      if (['tex', 'markdown', 'text'].includes(d.format) || d.name.endsWith('.bib') || d.name.endsWith('.tex')) {
        const existing = byName.get(d.name)
        byName.set(d.name, {
          name: d.name,
          fileId: d.fileId,
          ...(existing?.loaded ? { loaded: existing.loaded } : {}),
          descriptor: d,
        })
      }
    }
    return [...byName.values()].sort((a, b) => {
      if (a.name.endsWith('main.tex')) return -1
      if (b.name.endsWith('main.tex')) return 1
      return a.name.localeCompare(b.name)
    })
  }, [allFiles, descriptorList])

  useEffect(() => {
    if (sourceCandidates.length > 0 && !sourceCandidates.some(c => c.name === activeSourceName)) {
      setActiveSourceName(sourceCandidates[0]!.name)
    }
  }, [sourceCandidates, activeSourceName])

  if (!doc) {
    return (
      <div className="flex flex-col gap-2 py-4 text-xs text-muted-foreground">
        <span>该手稿暂无结构化内容。</span>
        {detail.reason ? <span className="text-destructive">{detail.reason}</span> : null}
      </div>
    )
  }

  const texEnvReady = isTexEnvConfigured(doc, latexReady)
  const venueName = doc.venueSelection.primaryVenueName ?? doc.venueSelection.candidates[0]?.venueName ?? '未选定期刊'
  const primaryCandidate = doc.venueSelection.candidates.find(c => c.venueName === venueName)
  const isEditableDraft = detail.role === 'primary' && detail.source === 'draft' && detail.version === 0

  const sendAsk = (
    labelSuffix: string,
    suggestedPrompt: string,
    actionHint: ObjectAskRequest['actionHint'] = 'ask',
    meta?: Record<string, string>,
  ) => {
    return onAskFragment?.({
      topicId: detail.topicId,
      objectId: detail.objectId,
      address: detail.address,
      label: `${detail.title} · ${labelSuffix}`,
      kind: 'object_fragment',
      source: detail.source,
      ...(detail.version > 0 ? { version: detail.version } : {}),
      draftRevision: detail.draftRevision,
      actionHint,
      ...(meta ? { meta } : {}),
      suggestedPrompt,
    })
  }

  const loadLazyFile = async (entry: FileDescriptor) => {
    if (!onLoadFile || loadingFileId) return
    loadAbortRef.current?.abort()
    const ac = new AbortController()
    loadAbortRef.current = ac
    setLoadingFileId(entry.fileId)
    setFileLoadError(null)
    try {
      const file = await onLoadFile(entry.fileId, ac.signal)
      ac.signal.throwIfAborted()
      setLoadedFiles(prev => ({ ...prev, [file.name]: file }))
    } catch (err) {
      if (!ac.signal.aborted) {
        setFileLoadError(err instanceof Error ? err.message : '读取源文件失败')
      }
    } finally {
      if (!ac.signal.aborted) {
        loadAbortRef.current = null
        setLoadingFileId(null)
      }
    }
  }

  const handleSyncAssets = async () => {
    if (!onSyncAssets || effectiveSyncing) return
    setSyncing(true)
    setSyncError(null)
    setSyncNotice(null)
    try {
      const res = await onSyncAssets()
      const count = res.synced?.length ?? res.manifest?.length ?? 0
      setSyncNotice(`已同步 ${count} 项图表资源`)
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : '同步图表资源失败')
    } finally {
      setSyncing(false)
    }
  }

  const handleCompilePdf = async (mode: 'blind' | 'final') => {
    if (!onCompilePdf || effectiveCompiling) return
    setCompiling(true)
    setCompileError(null)
    setCompileNotice(null)
    try {
      const res = await onCompilePdf(mode)
      if (res.compileState?.status === 'unconfigured' || res.code === 'LATEX_ENV_UNCONFIGURED') {
        setCompileError(res.reason ?? '未配置本地 LaTeX 环境，无法编译 PDF')
      } else if (res.compileState?.status === 'failed' || res.ok === false) {
        setCompileError(res.compileState?.diagnostics?.[0] ?? res.diagnostics?.[0] ?? res.reason ?? 'LaTeX 编译失败')
      } else {
        setCompileNotice(`已编译 ${mode === 'blind' ? '匿名版' : '实名版'} PDF`)
      }
    } catch (err) {
      setCompileError(err instanceof Error ? err.message : '编译 PDF 失败')
    } finally {
      setCompiling(false)
    }
  }

  const effectiveNotice = syncNotice ?? compileNotice ?? externalActionNotice ?? null
  const effectiveError = syncError ?? compileError ?? externalActionError ?? null
  const topFeedbackBanner = (view !== 'plan-figures' && view !== 'body-pdf-blind' && view !== 'body-pdf-final' && (effectiveNotice || effectiveError)) ? (
    <div className="mb-3 flex flex-col gap-1.5">
      {effectiveNotice ? (
        <div role="status" className="rounded-md bg-muted/50 px-3 py-1.5 text-xs text-foreground">{effectiveNotice}</div>
      ) : null}
      {effectiveError ? (
        <div role="alert" className="flex items-center justify-between gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-1.5 text-xs text-destructive">
          <span className="min-w-0 truncate">{effectiveError}</span>
          {onOpenEnvSettings ? (
            <Button type="button" variant="outline" size="xs" onClick={onOpenEnvSettings}>
              LaTeX 环境设置…
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  ) : null

  const openLinkedObject = (kind: 'figure' | 'table' | 'experiment', objectId: string) => {
    onOpenAddress(`werden:${kind}/${objectId}`, { newTab: true })
  }

  /* ---------------------- 规划 · 目标期刊与写作思路 ---------------------- */
  if (view === 'plan-story') {
    const checks = doc.story.skeleton.consistencyChecks
    const allChecksPass = CONSISTENCY_CHECKS.every(item => checks[item.key] === 'pass')

    return (
      <div className="flex min-w-0 flex-col gap-4">
        {topFeedbackBanner}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="text-muted-foreground">规划 · 目标期刊与写作思路</span>
            <Badge variant="secondary">{venueName}</Badge>
          </div>
          <span className="font-mono text-muted-foreground">
            {STAGE_LABELS[doc.stage]}
            {primaryCandidate ? ` · ${primaryCandidate.doubleBlind ? '双盲' : '非盲'}` : ''}
            {primaryCandidate?.pageLimit ? ` · ${primaryCandidate.pageLimit}` : ''}
          </span>
        </div>

        <section className="flex flex-col gap-2.5 border-y border-border py-3 text-xs">
          <span className="font-medium text-muted-foreground">核心论点与张力</span>
          <p className="text-sm font-semibold leading-snug text-foreground">
            {doc.story.paperLevel.tensionAndInsight || doc.story.skeleton.keyIdeaOrGoal}
          </p>
          {doc.story.paperLevel.twoSentenceForOutsider ? (
            <p className="leading-relaxed text-muted-foreground">
              {doc.story.paperLevel.twoSentenceForOutsider}
            </p>
          ) : null}
          <Collapsible open={logicChecksOpen} onOpenChange={setLogicChecksOpen}>
            <div className="flex items-center justify-between gap-2">
              <CollapsibleTrigger asChild>
                <Button type="button" variant="ghost" size="xs">
                  {allChecksPass ? (
                    <CheckCircle2Icon aria-hidden />
                  ) : (
                    <AlertCircleIcon className="text-destructive" aria-hidden />
                  )}
                  {allChecksPass ? '逻辑脉络自查 · 全部通过' : '逻辑脉络自查 · 存在待补项'}
                  <ChevronDownIcon aria-hidden />
                </Button>
              </CollapsibleTrigger>
              <Button type="button" variant="ghost" size="xs" onClick={() => onSelectView('plan-figures')}>
                图表清单
                <ArrowUpRightIcon aria-hidden />
              </Button>
            </div>
            <CollapsibleContent className="mt-2 flex flex-col gap-1.5 rounded-lg bg-muted/40 p-2.5 text-xs text-muted-foreground">
              {CONSISTENCY_CHECKS.map((item) => {
                const pass = checks[item.key] === 'pass'
                return (
                  <div key={item.key} className="flex items-center justify-between gap-2">
                    <span>{item.label}</span>
                    <span className={pass ? 'font-mono text-foreground' : 'font-mono font-medium text-destructive'}>
                      {pass ? '通过' : '待补'}
                    </span>
                  </div>
                )
              })}
            </CollapsibleContent>
          </Collapsible>
        </section>

        {doc.story.antiPatternFlags.length > 0 ? (
          <div className="flex flex-col gap-1.5 border-b border-border pb-3 text-xs">
            <span className="font-medium text-destructive">叙事结构风险提醒</span>
            {doc.story.antiPatternFlags.map((flag, i) => (
              <div key={`${flag.kind}-${i}`} className="flex items-start gap-2 rounded-md bg-destructive/10 px-2.5 py-1.5 text-destructive">
                <AlertCircleIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                <span>
                  <span className="font-medium">{flag.location}：</span>
                  {flag.detail}
                </span>
              </div>
            ))}
          </div>
        ) : null}

        <div className="flex flex-col divide-y divide-border text-xs">
          <div className="flex items-center justify-between gap-2 py-2.5">
            <span className="text-muted-foreground">论文类型</span>
            <span className="font-medium text-foreground">
              {DOC_TYPE_LABELS[doc.venueSelection.docType]}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 py-2.5">
            <span className="text-muted-foreground">备选改投期刊</span>
            <span className="text-right font-medium text-foreground">
              {doc.venueSelection.backupVenueNames.length > 0
                ? doc.venueSelection.backupVenueNames.join(' · ')
                : '暂未设置'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 py-2.5">
            <span className="text-muted-foreground">写作语言与源码</span>
            <span className="font-mono text-foreground">
              {doc.venueSelection.outputLanguage === 'en' ? 'English' : '中文'} ·{' '}
              {doc.venueSelection.sourceFormat === 'latex' ? 'LaTeX' : 'Markdown'}
              {primaryCandidate?.latexTemplateId ? ` (${primaryCandidate.latexTemplateId})` : ''}
            </span>
          </div>
        </div>

        {doc.venueSelection.candidates.length > 0 ? (
          <div className="flex flex-col divide-y divide-border border-t border-border text-xs">
            {doc.venueSelection.candidates.map((c) => (
              <div key={c.venueName} className="flex flex-col gap-1 py-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-foreground">{c.venueName}</span>
                  <span className="font-mono text-muted-foreground">
                    {TIER_LABELS[c.tier]} · {c.doubleBlind ? '双盲' : '单盲'}
                  </span>
                </div>
                <p className="text-muted-foreground">{c.rationale}</p>
                {c.keyRisk ? <p className="text-muted-foreground">风险：{c.keyRisk}</p> : null}
              </div>
            ))}
          </div>
        ) : null}
      </div>
    )
  }

  /* ---------------------- 规划 · 图表清单 ---------------------- */
  if (view === 'plan-figures') {
    const manifestByObject = new Map(
      (doc.managedAssetsManifest ?? []).map(m => [m.objectId, m]),
    )
    const readyCount = doc.figureTableStoryboard.filter(s => s.status === 'ready').length
    const staleCount = doc.figureTableStoryboard.filter(s => s.status === 'stale_after_rerun').length

    return (
      <div className="flex min-w-0 flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2 text-xs">
          <span className="text-muted-foreground">规划 · 图表清单（自动同步到论文目录）</span>
          <div className="flex items-center gap-2">
            <span className="font-mono text-muted-foreground tabular-nums">
              {readyCount}/{doc.figureTableStoryboard.length} 就绪
              {staleCount > 0 ? ` · ${staleCount} 过期` : ''}
            </span>
            {onSyncAssets && isEditableDraft ? (
              <Button type="button" variant="outline" size="xs" disabled={effectiveSyncing} onClick={() => void handleSyncAssets()}>
                <RefreshCwIcon className={effectiveSyncing ? 'animate-spin' : undefined} aria-hidden />
                {effectiveSyncing ? '同步中' : '同步资源'}
              </Button>
            ) : null}
          </div>
        </div>

        {syncNotice ?? externalActionNotice ? (
          <div role="status" className="rounded-md bg-muted/50 px-3 py-1.5 text-xs text-foreground">{syncNotice ?? externalActionNotice}</div>
        ) : null}
        {syncError ?? externalActionError ? (
          <div role="alert" className="rounded-md bg-destructive/10 px-3 py-1.5 text-xs text-destructive">{syncError ?? externalActionError}</div>
        ) : null}

        {doc.figureTableStoryboard.length === 0 ? (
          <p className="py-4 text-xs text-muted-foreground">尚未规划图表分镜清单。</p>
        ) : (
          <div className="flex flex-col divide-y divide-border text-xs">
            {doc.figureTableStoryboard.map((item) => {
              const targetObjectId = item.kind === 'table' ? item.linkedTableObjectId : item.linkedFigureObjectId
              const manifest = targetObjectId ? manifestByObject.get(targetObjectId) : undefined
              const isStale = item.status === 'stale_after_rerun' || Boolean(manifest?.stale)
              const managedPath = manifest?.targetRelPath ?? `draft/${item.kind === 'table' ? 'tables' : 'figures'}/${item.slotId}.${item.kind === 'table' ? 'tex' : 'pdf'}`

              return (
                <div key={item.slotId} className="flex items-center justify-between gap-2 py-2.5">
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <div className="flex items-center gap-1.5">
                      <span className="rounded-sm bg-muted px-1.5 py-0.5 font-mono font-semibold text-foreground">
                        {item.slotId}
                      </span>
                      <span className="truncate font-medium text-foreground">{item.rhetoricalMessage}</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-muted-foreground">{item.targetSection}</span>
                      <span className="text-muted-foreground">·</span>
                      <span className="truncate font-mono text-muted-foreground">{managedPath}</span>
                      {isStale ? (
                        <span className="shrink-0 font-medium text-destructive">· 数据已更新</span>
                      ) : item.status === 'planned' ? (
                        <span className="shrink-0 text-muted-foreground">· {STORYBOARD_STATUS_LABELS.planned}</span>
                      ) : null}
                    </div>
                    {manifest?.warning ? <span className="text-muted-foreground">{manifest.warning}</span> : null}
                  </div>
                  {targetObjectId ? (
                    <Button
                      type="button"
                      variant={item.status === 'planned' ? 'outline' : 'ghost'}
                      size="xs"
                      onClick={() => openLinkedObject(item.kind === 'table' ? 'table' : 'figure', targetObjectId)}
                    >
                      {item.status === 'planned' && item.kind === 'figure' ? '去出图' : isStale ? '去刷新' : '打开'}
                      <ArrowUpRightIcon aria-hidden />
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      disabled={!onAskFragment}
                      onClick={() =>
                        sendAsk(
                          `创建 ${item.slotId}`,
                          `为论文手稿的 ${item.targetSection} 创建 ${item.slotId}（${item.rhetoricalMessage}）并绑定至图表清单。`,
                          item.kind === 'table' ? 'refresh_table' : 'derive_figure',
                        )
                      }
                    >
                      去创建
                    </Button>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>
    )
  }

  /* ---------------------- 规划 · 参考范文 ---------------------- */
  if (view === 'plan-exemplars') {
    return (
      <div className="flex min-w-0 flex-col gap-3 text-xs">
        {topFeedbackBanner}
        <div className="flex items-center justify-between gap-2 border-b border-border pb-2">
          <span className="inline-flex items-center gap-1.5 text-muted-foreground">
            <BookOpenIcon className="size-3.5" aria-hidden />
            <span>规划 · 参考范文（来自公共素材库，仅参考写法结构）</span>
          </span>
        </div>
        {doc.libraryExemplars.length === 0 ? (
          <p className="py-4 text-muted-foreground">暂未挂载参考范文。</p>
        ) : (
          <div className="flex flex-col divide-y divide-border">
            {doc.libraryExemplars.map((ex, i) => (
              <div key={`${ex.paperId}-${i}`} className="flex flex-col gap-1 py-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-foreground">{ex.paperId}</span>
                  <span className="rounded-sm bg-muted px-1.5 py-0.5 font-mono text-muted-foreground">
                    {ex.section}
                  </span>
                </div>
                <p className="text-muted-foreground">{ex.whatToLearn}</p>
              </div>
            ))}
          </div>
        )}
      </div>
    )
  }

  /* ---------------------- 正文 · 阅读预览（免编译） ---------------------- */
  if (view === 'body-visual') {
    const mainCandidate = sourceCandidates.find(c => c.name.endsWith('main.tex')) ?? sourceCandidates[0]
    const mainFile = mainCandidate?.loaded
    const mainSource = displayedTex[mainCandidate?.name ?? 'main.tex'] ?? mainFile?.text ?? ''
    const extraFiles: Record<string, string> = {}
    for (const candidate of sourceCandidates) {
      if (candidate.name === mainCandidate?.name) continue
      const content = displayedTex[candidate.name] ?? candidate.loaded?.text
      if (content !== undefined) extraFiles[candidate.name] = content
    }

    const editable = (name: string) => /\.(?:tex|bib)$/.test(name) && !/^(?:tables|figures)\//i.test(name)
      && !doc.managedAssetsManifest?.some(asset => asset.targetRelPath === `draft/${name}`)
    const changeFile = (name: string, next: string) => {
      const original = sourceCandidates.find(candidate => candidate.name === name)?.loaded?.text
      if (original === undefined || !editable(name)) {
        setEditorReset(value => value + 1)
        setCompileError(`${name} 为只读文件，请在来源对象中修改。`)
        return
      }
      buffer?.change(name, next === original ? undefined : next)
    }

    const handleSelectionCapture = () => {
      if (!onSelectManuscript || !mainFile || !texContainerRef.current) return
      const range = sourceRange(texContainerRef.current, mainFile.text ?? '')
      const sel = checkedSelection(detail, mainFile, range)
      if (sel) onSelectManuscript(sel)
    }

    return (
      <div className="flex min-w-0 flex-col gap-3">
        {topFeedbackBanner}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <EyeIcon className="size-3.5 shrink-0" aria-hidden />
            <span>正文 · 阅读预览（免编译，自动展开分章与表格）</span>
          </span>
          <div className="flex items-center gap-1">
            {buffer && isEditableDraft && doc.venueSelection.sourceFormat === 'latex' ? (
              <Button type="button" variant="outline" size="xs" disabled={buffer.busy || !Object.keys(editedTex).length}
                onClick={() => {
                  setCompileError(null)
                  void buffer.save().catch(error => setCompileError(error instanceof Error ? error.message : '保存失败'))
                }}>保存 TeX</Button>
            ) : null}
            {stats.pendingPolishCount > 0 ? (
              <Button type="button" variant="ghost" size="xs" onClick={() => onSelectView('body-polish')}>
                <SparklesIcon aria-hidden />
                润色建议 ({stats.pendingPolishCount})
              </Button>
            ) : null}
            <Button type="button" variant="ghost" size="xs" onClick={() => onSelectView('body-source')}>
              看源码
            </Button>
          </div>
        </div>

        {buffer && Object.keys(editedTex).map(name => (
          <div key={name} className="flex items-center justify-between gap-2 text-xs">
            <span className="truncate">{name} · 未保存</span>
            <Button type="button" variant="ghost" size="xs" disabled={buffer.busy}
              aria-label={`放弃修改 ${name}`} onClick={() => {
                buffer.change(name, undefined)
                setEditorReset(value => value + 1)
              }}>放弃修改</Button>
          </div>
        ))}
        {!mainFile && mainCandidate?.descriptor?.state === 'available' && onLoadFile ? (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs">
            <span className="text-muted-foreground">主稿文件延迟加载（避免阻塞面板开启）。</span>
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={loadingFileId !== null}
              onClick={() => void loadLazyFile(mainCandidate.descriptor!)}
            >
              {loadingFileId === mainCandidate.descriptor.fileId ? '正在读取…' : `载入 ${mainCandidate.name}`}
            </Button>
          </div>
        ) : mainSource ? (
          <div ref={texContainerRef} onMouseUp={handleSelectionCapture} onKeyUp={handleSelectionCapture}>
            <TexVisualEditor
              key={editorReset}
              source={mainSource}
              path={mainCandidate?.name ?? 'main.tex'}
              files={extraFiles}
              hideSource
              {...(isEditableDraft && doc.venueSelection.sourceFormat === 'latex' && buffer && !buffer.busy && !effectiveSyncing && mainCandidate?.name.endsWith('.tex') && editable(mainCandidate.name)
                ? {
                    onChange: (next: string) => changeFile(mainCandidate.name, next),
                    onChangeFile: changeFile,
                  }
                : {})}
            />
          </div>
        ) : (
          <p className="py-4 text-xs text-muted-foreground">当前尚无正文源码文件。</p>
        )}
      </div>
    )
  }

  /* ---------------------- 正文 · LaTeX 源码 ---------------------- */
  if (view === 'body-source') {
    const activeCandidate = sourceCandidates.find(c => c.name === activeSourceName) ?? sourceCandidates[0]
    const activeLoaded = activeCandidate?.loaded
    const activeContent = activeCandidate
      ? (displayedTex[activeCandidate.name] ?? activeLoaded?.text ?? '')
      : ''
    const isDeferredMode = sourceCandidates.length > DEFERRED_FILE_THRESHOLD

    const selectSourceFile = (candidate: (typeof sourceCandidates)[number]) => {
      setActiveSourceName(candidate.name)
      if (!candidate.loaded && candidate.descriptor?.state === 'available' && onLoadFile) {
        void loadLazyFile(candidate.descriptor)
      }
    }

    return (
      <div className="flex min-w-0 flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <FolderGit2Icon className="size-3.5 shrink-0" aria-hidden />
            <span>
              正文 · LaTeX 源码
              {isDeferredMode ? `（共 ${sourceCandidates.length} 个文件，按需延迟加载）` : '（按论文目录规范直切）'}
            </span>
          </span>
          <Button type="button" variant="ghost" size="xs" onClick={() => onSelectView('body-visual')}>
            切到阅读预览
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {sourceCandidates.map((candidate) => (
            <Button
              key={candidate.name}
              type="button"
              variant={activeCandidate?.name === candidate.name ? 'secondary' : 'ghost'}
              size="xs"
              onClick={() => selectSourceFile(candidate)}
            >
              <FileCode2Icon aria-hidden />
              {candidate.name}
              {!candidate.loaded && candidate.descriptor?.state === 'available' ? (
                <span className="text-muted-foreground">· 未载入</span>
              ) : null}
            </Button>
          ))}
        </div>

        {fileLoadError ? (
          <div role="alert" className="rounded-md bg-destructive/10 px-3 py-1.5 text-xs text-destructive">
            {fileLoadError}
          </div>
        ) : null}

        {activeCandidate && !activeLoaded && activeCandidate.descriptor?.state === 'available' ? (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 px-3 py-3 text-xs">
            <span className="text-muted-foreground">
              {loadingFileId === activeCandidate.descriptor.fileId
                ? `正在按需加载 ${activeCandidate.name}…`
                : `文件 ${activeCandidate.name} 尚未载入。`}
            </span>
            {onLoadFile ? (
              <Button
                type="button"
                variant="outline"
                size="xs"
                disabled={loadingFileId !== null}
                onClick={() => void loadLazyFile(activeCandidate.descriptor!)}
              >
                {loadingFileId === activeCandidate.descriptor.fileId ? '加载中…' : '立即载入'}
              </Button>
            ) : null}
          </div>
        ) : (
          <CodeBlock size="sm">
            <CodeBlockHeader>
              <CodeBlockTitle>draft/{activeCandidate?.name ?? 'main.tex'}</CodeBlockTitle>
              <CodeBlockActions>
                {onAskFragment && activeCandidate ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={() =>
                      sendAsk(
                        `论文源码 · ${activeCandidate.name}`,
                        `围绕 draft/${activeCandidate.name} 润色语句或核对公式与引文。`,
                      )
                    }
                  >
                    @ 提问
                  </Button>
                ) : null}
                <CodeBlockCopyButton value={activeContent} />
              </CodeBlockActions>
            </CodeBlockHeader>
            <CodeBlockContent lineNumbers wrap className="max-h-80">
              {activeContent || '% 当前文件为空'}
            </CodeBlockContent>
          </CodeBlock>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>
            目录 <span className="font-mono">draft/figures/</span> 与{' '}
            <span className="font-mono">draft/tables/</span> 由绑定的图表和表格对象自动同步，无需手工拷贝。
          </span>
          {onSyncAssets && isEditableDraft ? (
            <Button type="button" variant="outline" size="xs" disabled={effectiveSyncing} onClick={() => void handleSyncAssets()}>
              <RefreshCwIcon className={effectiveSyncing ? 'animate-spin' : undefined} aria-hidden />
              {effectiveSyncing ? '同步中' : '同步图表资源'}
            </Button>
          ) : null}
        </div>
        {topFeedbackBanner}
      </div>
    )
  }

  /* ---------------------- 正文 · 润色建议 ---------------------- */
  if (view === 'body-polish') {
    const visibleDiffs = doc.meaningRiskDiffs.filter(diff => diff.decision === 'pending')

    const handleDiffDecision = async (diff: ManuscriptDocument['meaningRiskDiffs'][number], decision: 'accepted' | 'rejected') => {
      setPendingDiff(diff.diffId)
      setSyncError(null)
      setSyncNotice(null)
      try {
        await sendAsk(
          decision === 'accepted' ? `接受润色 · ${diff.section}` : `忽略润色 · ${diff.section}`,
          decision === 'accepted'
            ? `将「${detail.title}」中 ${diff.section} 的润色建议 ${diff.diffId} 标记为接受并写回正文（原句：「${diff.before}」→ 建议：「${diff.after}」）。`
            : `将「${detail.title}」中 ${diff.section} 的润色建议 ${diff.diffId} 标记为忽略，保留原表述。`,
          'rewrite_claim',
          { diffId: diff.diffId, decision },
        )
        setSyncNotice('已带入对话，请发送请求并等待写回。正文以重新读取的稿件为准。')
      } catch (error) {
        setSyncError(error instanceof Error ? error.message : '润色请求失败')
      } finally { setPendingDiff(null) }
    }

    return (
      <div className="flex min-w-0 flex-col gap-3">
        {topFeedbackBanner}
        <div className="flex items-center justify-between gap-2 border-b border-border pb-2 text-xs">
          <span className="text-muted-foreground">正文 · 润色建议（逐条决定是否采纳）</span>
          <span className="font-mono text-muted-foreground tabular-nums">
            待处理 {visibleDiffs.length} 条
          </span>
        </div>

        {visibleDiffs.length === 0 ? (
          <div className="flex flex-col items-start gap-2 rounded-lg bg-muted/35 p-4 text-xs">
            <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
              <CheckCircle2Icon className="size-4" aria-hidden />
              所有润色建议已处理完毕
            </span>
            <Button type="button" variant="outline" size="xs" onClick={() => onSelectView('body-visual')}>
              返回阅读预览
            </Button>
          </div>
        ) : (
          <div className="flex flex-col divide-y divide-border">
            {visibleDiffs.map((diff) => (
              <div key={diff.diffId} className="flex flex-col gap-2 py-3 first:pt-0">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-foreground">{diff.section}</span>
                  <div className="flex shrink-0 items-center gap-1">
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      disabled={!onAskFragment || !isEditableDraft || pendingDiff !== null}
                      onClick={() => handleDiffDecision(diff, 'accepted')}
                    >
                      <CheckIcon aria-hidden />
                      {pendingDiff === diff.diffId ? '应用中...' : '接受'}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      disabled={!onAskFragment || !isEditableDraft || pendingDiff !== null}
                      onClick={() => handleDiffDecision(diff, 'rejected')}
                    >
                      <XIcon aria-hidden />
                      忽略
                    </Button>
                  </div>
                </div>
                <RewriteDiff original={diff.before} suggested={diff.after} />
                <p className="text-xs text-muted-foreground">{diff.reason}</p>
                {diff.riskNote ? (
                  <p className="text-xs text-muted-foreground">风险提示：{diff.riskNote}</p>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </div>
    )
  }

  /* ---------------------- 正文 · PDF 成稿（匿名 / 实名） ---------------------- */
  if (view === 'body-pdf-blind' || view === 'body-pdf-final') {
    const blindPdf = view === 'body-pdf-blind'
    const compileState = doc.compileState
    const pdfRelPath = blindPdf ? compileState?.blindPdfRelPath : compileState?.mainPdfRelPath
    const pdfReady = texEnvReady && compileState?.status === 'ready' && Boolean(pdfRelPath)
    const staleManaged = (doc.managedAssetsManifest ?? []).find(m => m.stale)

    return (
      <div className="flex min-w-0 flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-1.5">
            {texEnvReady ? (
              <>
                <CheckCircle2Icon className="size-3.5 text-foreground/80" aria-hidden />
                <span className="font-medium text-foreground">
                  PDF 成稿（{blindPdf ? '匿名版' : '实名版'}）
                </span>
                {compileState?.engine ? (
                  <span className="font-mono text-muted-foreground">· {compileState.engine}</span>
                ) : null}
              </>
            ) : (
              <>
                <AlertCircleIcon className="size-3.5 text-destructive" aria-hidden />
                <span className="font-medium text-destructive">未配置 LaTeX 环境</span>
              </>
            )}
          </div>
          {onOpenEnvSettings ? (
            <Button type="button" variant="ghost" size="xs" onClick={onOpenEnvSettings}>
              <SettingsIcon aria-hidden />
              LaTeX 环境设置…
            </Button>
          ) : null}
        </div>

        {(compileNotice ?? externalActionNotice) ? (
          <div role="status" className="rounded-md bg-muted/50 px-3 py-1.5 text-xs text-foreground">{compileNotice ?? externalActionNotice}</div>
        ) : null}
        {(compileError ?? externalActionError) ? (
          <div role="alert" className="rounded-md bg-destructive/10 px-3 py-1.5 text-xs text-destructive">
            {compileError ?? externalActionError}
          </div>
        ) : null}

        {!texEnvReady ? (
          <div className="flex flex-col gap-3 rounded-lg bg-muted/35 p-4 text-xs">
            <div className="flex items-start gap-2.5">
              <AlertCircleIcon className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
              <div className="flex min-w-0 flex-col gap-1">
                <p className="font-semibold text-foreground">未检测到本地 LaTeX 环境，无法编译 PDF</p>
                <p className="leading-relaxed text-muted-foreground">
                  请在工作台「设置 → 本地工具与运行时」中配置 Tectonic、XeLaTeX 或 pdfLaTeX；暂时不安装也可以直接用「阅读预览」免编译查看正文、公式和表格。
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="xs"
                onClick={() => {
                  if (onOpenEnvSettings) {
                    onOpenEnvSettings()
                  } else {
                    sendAsk('配置 LaTeX 环境', '检查并配置本地 Tectonic / TeX Live 编译环境。')
                  }
                }}
              >
                <SettingsIcon aria-hidden />
                前往设置配置 LaTeX
              </Button>
              <Button type="button" variant="outline" size="xs" onClick={() => onSelectView('body-visual')}>
                <EyeIcon aria-hidden />
                切到阅读预览
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                disabled={!onAskFragment}
                onClick={() =>
                  sendAsk('导出 Overleaf 源码', '打包规范 LaTeX 源码与图表为 Overleaf .zip。', 'sync_assets')
                }
              >
                <DownloadIcon aria-hidden />
                导出 Overleaf
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-2.5">
            {staleManaged ? (
              <div className="flex items-center justify-between gap-2 rounded-lg bg-destructive/10 px-3 py-2 text-xs">
                <span className="inline-flex min-w-0 items-center gap-1.5 text-destructive">
                  <AlertCircleIcon className="size-3.5 shrink-0" aria-hidden />
                  <span className="truncate">资源 {staleManaged.targetRelPath} 上游已更新，建议同步后重新编译 PDF</span>
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  onClick={() => openLinkedObject(staleManaged.kind, staleManaged.objectId)}
                >
                  去查看
                </Button>
              </div>
            ) : null}

            {compileState?.status === 'ready' && compileState.warnings?.messages.length ? (
              <div role="status" className="text-xs text-muted-foreground">编译提醒：{compileState.warnings.messages.join('；')}</div>
            ) : null}
            {compileState?.status === 'failed' && compileState.diagnostics?.length ? (
              <div role="alert" className="flex flex-col gap-1 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-xs text-destructive">
                <span className="font-medium">最近一次编译失败</span>
                <pre className="overflow-x-auto font-mono whitespace-pre-wrap">{compileState.diagnostics.join('\n')}</pre>
              </div>
            ) : null}

            <div className="flex flex-col gap-2 rounded-lg border border-border bg-muted/30 p-3.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-foreground">
                  {pdfRelPath ?? `暂无已编译的${blindPdf ? '匿名版' : '实名版'} PDF`}
                </span>
                {compileState?.compiledAt ? (
                  <span className="font-mono text-muted-foreground tabular-nums">{compileState.compiledAt}</span>
                ) : null}
              </div>
              {pdfReady ? (
                <p className="text-muted-foreground">
                  当前 PDF 已由 {compileState?.engine ?? 'LaTeX'} 编译完成，可用于投稿核对或下载。
                </p>
              ) : (
                <p className="text-muted-foreground">
                  点击「重新编译 PDF」会先保存正文，再用已同步的图表生成{blindPdf ? '双盲匿名版' : '实名终稿'} PDF。
                </p>
              )}
              <div className="flex flex-wrap items-center gap-2 pt-1">
                {onCompilePdf && isEditableDraft ? (
                  <Button
                    type="button"
                    size="xs"
                    disabled={effectiveCompiling}
                    onClick={() => void handleCompilePdf(blindPdf ? 'blind' : 'final')}
                  >
                    <RefreshCwIcon className={effectiveCompiling ? 'animate-spin' : undefined} aria-hidden />
                    {effectiveCompiling ? '正在编译…' : '重新编译 PDF'}
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  disabled={!pdfReady || !onAskFragment}
                  onClick={() =>
                    sendAsk('下载 PDF', `导出${blindPdf ? '匿名版' : '实名版'}编译 PDF（${pdfRelPath ?? ''}）。`, 'compile_manuscript')
                  }
                >
                  <DownloadIcon aria-hidden />
                  下载 PDF
                </Button>
                <Button type="button" variant="ghost" size="xs" onClick={() => onSelectView('body-visual')}>
                  切到阅读预览
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>
    )
  }

  /* ---------------------- 检查 · 审稿回复 ---------------------- */
  if (view === 'check-rebuttal') {
    const latestRound = doc.rebuttalRounds[doc.rebuttalRounds.length - 1]
    const allConcerns = latestRound
      ? latestRound.reviewers.flatMap(rev => rev.concerns.map(c => ({ reviewerId: rev.reviewerId, concern: c })))
      : []

    return (
      <div className="flex min-w-0 flex-col gap-4 text-xs">
        {topFeedbackBanner}
        <div className="flex items-center justify-between gap-2 border-b border-border pb-2">
          <span className="font-medium text-foreground">
            {latestRound
              ? `${latestRound.venueName} · ${latestRound.decision ? REBUTTAL_DECISION_LABELS[latestRound.decision] : '审稿回复'}`
              : '审稿回复台账'}
          </span>
          <Badge variant="secondary">{latestRound ? `第 ${doc.rebuttalRounds.length} 轮` : '暂无审稿意见'}</Badge>
        </div>

        {allConcerns.length === 0 ? (
          <div className="flex flex-col items-start gap-2 py-4 text-muted-foreground">
            <span>当前尚未录入审稿人意见或回复条目。</span>
            {onAskFragment ? (
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={() =>
                  sendAsk('录入审稿意见', `将「${detail.title}」收到的审稿意见整理拆解到审稿回复台账。`)
                }
              >
                让 Agent 录入审稿意见
              </Button>
            ) : null}
          </div>
        ) : (
          <>
            <div className="flex flex-col divide-y divide-border">
              {allConcerns.map(({ reviewerId, concern }) => (
                <div key={concern.id} className="flex flex-col gap-1.5 py-3 first:pt-0">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="rounded-sm bg-muted px-1.5 py-0.5 font-mono font-semibold text-foreground">
                        {concern.id}
                      </span>
                      <span className="text-muted-foreground">
                        {reviewerId} · {REBUTTAL_CONCERN_LABELS[concern.concernType] ?? '审稿问题'}
                      </span>
                    </div>
                    <span className="shrink-0 font-mono text-muted-foreground">
                      {REBUTTAL_RESPONSE_LABELS[concern.responseStatus]}
                    </span>
                  </div>
                  <p className="font-medium text-foreground">{concern.summary}</p>
                  <p className="leading-relaxed text-muted-foreground">{concern.strategyGuidance}</p>
                  {concern.needsNewExperiment ? (
                    <div className="flex items-center justify-between gap-2 pt-1">
                      <span className="text-muted-foreground">需经真实实验结果回链</span>
                      {concern.spawnedExperimentObjectId ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="xs"
                          onClick={() => openLinkedObject('experiment', concern.spawnedExperimentObjectId!)}
                        >
                          查看补实验
                          <ArrowUpRightIcon aria-hidden />
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          variant="outline"
                          size="xs"
                          disabled={!onAskFragment}
                          onClick={() =>
                            sendAsk(`${concern.id} · 新建补实验`, `针对审稿意见 ${concern.id} 创建补充验证实验。`, 'spawn_experiment')
                          }
                        >
                          发起补实验
                        </Button>
                      )}
                    </div>
                  ) : null}
                </div>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-2 border-t border-border pt-3">
              <Button
                type="button"
                size="xs"
                disabled={!onAskFragment}
                onClick={() =>
                  sendAsk('生成回复信', '汇总所有已确认的回复意见和补实验证据，生成逐条审稿回复信。')
                }
              >
                <FileTextIcon aria-hidden />
                生成回复信
              </Button>
              <Button type="button" variant="outline" size="xs" onClick={() => onSelectView('body-visual')}>
                看返修稿正文
              </Button>
            </div>
          </>
        )}
      </div>
    )
  }

  /* ---------------------- 检查 · 投稿前检查 ---------------------- */
  const audit = doc.preSubmissionAudit
  const unresolvedFindings = audit?.findings.filter(f => !f.resolved) ?? []
  const paperCheckRows = audit
    ? PAPER_CHECK7_LABELS.map(item => ({
        key: item.key,
        label: item.label,
        status: audit.paperCheck7[item.key],
      }))
    : []

  return (
    <div className="flex min-w-0 flex-col gap-4">
      {topFeedbackBanner}
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="font-semibold text-foreground">{venueName} · 投稿前检查</span>
        <Badge variant={stats.exportBlocked ? 'destructive' : 'secondary'}>
          {stats.exportBlocked ? `${stats.blockingCount} 项阻断` : '可以投稿'}
        </Badge>
      </div>

      {stats.exportBlocked ? (
        <div className="flex items-center justify-between gap-2 rounded-lg bg-destructive/10 px-3 py-2 text-xs">
          <span className="inline-flex min-w-0 items-center gap-1.5 text-destructive">
            <ShieldAlertIcon className="size-3.5 shrink-0" aria-hidden />
            <span className="whitespace-normal">
              {stats.reasons.join('；')}。需重新检查后才可导出投稿包
            </span>
          </span>
          <Button type="button" variant="outline" size="xs" onClick={() => onSelectView('body-polish')}>
            去修改
          </Button>
        </div>
      ) : null}

      <div className="grid grid-cols-3 divide-x divide-border border-y border-border text-xs">
        <div className="flex flex-col gap-0.5 py-2.5 pr-3">
          <span className="text-muted-foreground">目标期刊</span>
          <span className="truncate font-semibold text-foreground">{venueName}</span>
        </div>
        <div className="flex flex-col gap-0.5 px-3 py-2.5">
          <span className="text-muted-foreground">期刊匹配度</span>
          <span className="font-semibold text-foreground">
            {audit ? VENUE_FIT_LABELS[audit.venueFitVerdict] : '待审计'}
          </span>
        </div>
        <div className="flex flex-col gap-0.5 py-2.5 pl-3">
          <span className="text-muted-foreground">未通过阻断项</span>
          <span
            className={
              stats.blockingCount > 0
                ? 'font-mono font-semibold text-destructive tabular-nums'
                : 'font-mono font-semibold text-foreground tabular-nums'
            }
          >
            {stats.blockingCount} 项
          </span>
        </div>
      </div>

      {paperCheckRows.length > 0 ? (
        <div className="flex flex-col divide-y divide-border text-xs">
          {paperCheckRows.map((row) => {
            const isFail = row.status === 'fail'
            const isWarn = row.status === 'warning'
            return (
              <div key={row.key} className="flex items-center justify-between gap-2 py-2.5">
                <span className="inline-flex min-w-0 items-center gap-2">
                  {isFail ? (
                    <AlertCircleIcon className="size-3.5 shrink-0 text-destructive" aria-hidden />
                  ) : (
                    <CheckCircle2Icon className="size-3.5 shrink-0 text-foreground/75" aria-hidden />
                  )}
                  <span className="truncate text-foreground">{row.label}</span>
                </span>
                <span
                  className={
                    isFail
                      ? 'font-mono font-medium whitespace-nowrap text-destructive tabular-nums'
                      : isWarn
                        ? 'font-mono whitespace-nowrap text-foreground tabular-nums'
                        : 'font-mono whitespace-nowrap text-muted-foreground tabular-nums'
                  }
                >
                  {isFail ? '未通过' : isWarn ? '需复核' : '通过'}
                </span>
              </div>
            )
          })}
        </div>
      ) : (
        <p className="py-2 text-xs text-muted-foreground">尚未运行投稿前七项核查。</p>
      )}

      {unresolvedFindings.length > 0 ? (
        <div className="flex flex-col divide-y divide-border border-t border-border text-xs">
          {unresolvedFindings.map((f) => {
            const critical = f.severity === 'CRITICAL'
            return (
              <div key={f.id} className="flex flex-col gap-1 py-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-foreground">{f.location}</span>
                  <Badge variant={critical ? 'destructive' : 'secondary'}>
                    {critical ? '阻断' : f.severity === 'MAJOR' ? '重要' : '建议'}
                  </Badge>
                </div>
                <p className={critical ? 'text-destructive' : 'text-foreground'}>{f.issue}</p>
                {f.suggestedFix ? <p className="text-muted-foreground">建议：{f.suggestedFix}</p> : null}
              </div>
            )
          })}
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-2 border-t border-border pt-3">
        <Button
          type="button"
          size="xs"
          disabled={stats.exportBlocked || !onAskFragment}
          onClick={() =>
            sendAsk(
              '导出投稿包',
              `打包 ${venueName} 双盲 LaTeX 源码、高清矢量图、参考文献与编译 PDF 投稿包 (.zip)。`,
              'compile_manuscript',
            )
          }
        >
          <DownloadIcon aria-hidden />
          导出投稿包 (.zip)
        </Button>
        <Button
          type="button"
          variant="outline"
          size="xs"
          disabled={!onAskFragment}
          onClick={() =>
            sendAsk(
              '重新检查全文',
              '重新核查本文的数据一致性、引文、双盲隐私和页数限制。',
              'compile_manuscript',
            )
          }
        >
          重新检查全文
        </Button>
      </div>
    </div>
  )
}
