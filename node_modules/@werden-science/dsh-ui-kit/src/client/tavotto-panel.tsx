import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Alert, AlertDescription } from './registry/ui/alert.tsx'
import { Button } from './registry/ui/button.tsx'
import { CodeBlock, CodeBlockContent, CodeBlockHeader, CodeBlockTitle } from './registry/ui/code-block.tsx'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from './registry/ui/empty.tsx'
import type { ObjectDetail } from '@werden-science/dsh-contracts'
import { confirmObjectChange, isRevisionConflict } from './object-detail.ts'
import { Skeleton } from './registry/ui/skeleton.tsx'
import {
  AlertTriangleIcon,
  ArrowLeftIcon,
  CheckCircle2Icon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  Code2Icon,
  CopyIcon,
  ExternalLinkIcon,
  EyeIcon,
  FolderOpenIcon,
  HistoryIcon,
  LayersIcon,
  LockIcon,
  PaletteIcon,
  PlayIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  SearchIcon,
  ShieldCheckIcon,
  SparklesIcon,
  SquareIcon,
} from 'lucide-react'
import { request } from './hub-http.ts'
import { Masonry } from './registry/ui/masonry.tsx'

export interface FigureStudioStatusDto {
  available: boolean
  state: 'stopped' | 'starting' | 'running' | 'degraded' | 'error'
  installed: boolean
  version: string | null
  command: string | null
  desktopApp: string | null
  port: number | null
  proxyPort: number | null
  figuresDir: string | null
  openStem: string | null
  embedUrl: string | null
  directUrl: string | null
  pid: number | null
  sessionEstablished: boolean
  degraded: boolean
  reason: string
  installHints: string[]
  runtimeDir?: string | null
  managed?: boolean
  installSpec?: string
  objectId?: string | null
  address?: string
}

export interface PlotJournalDto {
  id: string
  label: string
  singleColMm: number
  midColMm?: number
  doubleColMm: number
  maxHeightMm?: number
  baseFontPt: number
  dpi: number
  defaultPalette?: string
}

export interface PlotJournalLayoutDto {
  id: string
  journalId: string
  name: string
  nameEn: string
  column: 'single' | '1.5' | 'double'
  widthMm: number
  heightMm: number
  nrows: number
  ncols: number
  panelStyle: string
  summary: string
}

export interface PlotPaletteDto {
  id: string
  nameZh: string
  kind:
    | 'categorical_cvd'
    | 'categorical_journal'
    | 'categorical_brand'
    | 'categorical_vivid'
    | 'sequential'
    | 'diverging'
    | 'cyclic'
  colors: string[]
  cvdSafe: 'yes' | 'partial' | 'no'
  grayscaleSafe: 'yes' | 'ordered' | '2nd_channel_needed'
  useFor: string
  license: string
}

export interface PlotTemplateDto {
  id: string
  name: string
  kind?: 'atomic' | 'composite'
  family?: string
  category: string
  summary: string
  scenarios?: string
  tags: string[]
  defaultWidthMm: number
  defaultHeightMm: number
  recommendedLibraries: string[]
  previewUrl?: string
}

export interface PlotEcosystemRepoDto {
  id: string
  name: string
  repo: string
  url: string
  stars: number
  license: string
  licenseClass: 'permissive' | 'copyleft' | 'non-commercial'
  category: string
  pipPackage: string
  tavottoCompatible: string
  summary: string
  boundary: string
}

export interface FigureStudioCatalogDto {
  available: boolean
  degraded: boolean
  reason: string
  journals: PlotJournalDto[]
  journalLayouts?: PlotJournalLayoutDto[]
  templates: PlotTemplateDto[]
  palettes?: PlotPaletteDto[]
  ecosystem: PlotEcosystemRepoDto[]
}

export interface FigurePreflightDto {
  journal: string
  pass: boolean
  geometry?: {
    width_mm?: number
    height_mm?: number
    declared_width_mm?: number | null
    declared_height_mm?: number | null
    pass?: boolean
  }
  fonts?: {
    min_pt?: number
    max_pt?: number
    fonttype?: number
    pass?: boolean
  }
  lines?: {
    min_pt?: number
    max_pt?: number
    pass?: boolean
  }
  overlap?: {
    clipped_texts?: string[]
    legend_overlaps?: string[]
    pass?: boolean
  }
  axes?: {
    labels_ok?: boolean
    colorbar_ok?: boolean
    pass?: boolean
  }
  color?: {
    palette?: string
    cvd_status?: string
    grayscale_status?: string
    max_safe_groups?: number
    pass?: boolean
  }
  warnings?: string[]
  errors?: string[]
}

export interface FigureObjectPreviewAssetDto {
  filename: string
  location: 'assets' | 'draft'
  format: 'svg' | 'png' | 'pdf'
  previewUrl: string
}

export interface FigureObjectScriptDto {
  filename: string
  content: string
  sizeBytes: number
}

export interface FigureObjectDetailDto {
  available: boolean
  degraded: boolean
  reason: string
  objectId: string
  topicId: string
  nodeId: string | null
  kind: 'figure'
  status: 'active' | 'archived'
  draftRevision: number
  currentVersion: number
  versions: number[]
  draftFiles: string[]
  assets: string[]
  previews: FigureObjectPreviewAssetDto[]
  primaryPreviewUrl: string | null
  preflight: FigurePreflightDto | null
  preflightError: string | null
  scripts: FigureObjectScriptDto[]
  draftDir: string
  assetsDir: string
  address: string
}

export type FigureDetailTabId = 'preview' | 'studio' | 'catalog' | 'ai-config'

interface FigureAiSettingsDto {
  imageGenEndpoint?: string
  imageGenModel?: string
  imageGenApiKey?: { configured: boolean; maskedHint?: string }
  figureVectorizeModel?: string
  figureVectorizeEffort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'ultra'
  codexExecutable?: string
}

type FigureStage = 'preview' | 'sources' | 'quality'
export interface LiveFigureReading {
  stages: readonly FigureStage[]
  scriptNames: readonly string[]
  versionActions: ReactNode
  renderFigure: (stage: FigureStage) => ReactNode
}

export interface TavottoDetailPaneProps {
  real: boolean
  topicId?: string
  openStem?: string
  objectId?: string
  nodeId?: string
  sourceObjectId?: string
  inspirationMaterialId?: string
  initialTab?: FigureDetailTabId
  /** Only the scoped, current, primary placement may mount an editable object. */
  snapshot?: ObjectDetail<'figure'>
  onSnapshotChange?: (message: string) => void
  onUnavailable?: (message: string) => void
  renderReading?: (reading: LiveFigureReading) => ReactNode
  onStudioChange?: (onReturn?: () => void) => void
  onReturnToPreview?: () => void
}

export type FigureObjectDetailPaneProps = TavottoDetailPaneProps

export function buildTavottoTabId(openStem?: string): string {
  return openStem ? `figure-studio:tavotto:${openStem}` : 'figure-studio:tavotto'
}

export function tavottoLaunchLabel(busy: boolean, installed: boolean): string {
  if (busy) return installed ? '启动中…' : '正在安装并启动…'
  return installed ? '启动 Tavotto' : '安装并启动'
}

export function buildFigureObjectTabId(objectId: string): string {
  return `figure-studio:figure:${objectId}`
}

export function extractOpenStemFromAddress(address?: string): string | undefined {
  if (!address || !address.startsWith('werden:tavotto/')) return undefined
  const rest = decodeURIComponent(address.slice('werden:tavotto/'.length)).trim()
  if (!rest || rest === 'workspace') return undefined
  return rest
}

export function extractFigureObjectIdFromAddress(address?: string): string | undefined {
  if (!address || !address.startsWith('werden:figure/')) return undefined
  const rest = decodeURIComponent(address.slice('werden:figure/'.length)).trim()
  if (!rest || rest.includes('/')) return undefined
  return rest
}

const LICENSE_BADGE_CLASS: Record<PlotEcosystemRepoDto['licenseClass'], string> = {
  permissive: 'bg-success/12 text-success',
  copyleft: 'bg-warning/15 text-warning',
  'non-commercial': 'bg-destructive/15 text-destructive',
}

const PALETTE_KIND_LABEL: Record<PlotPaletteDto['kind'], string> = {
  categorical_cvd: '色盲安全分类',
  categorical_journal: '顶刊经典分类',
  categorical_brand: '数据可视化分类',
  categorical_vivid: '稳重与鲜明双基调',
  sequential: '感知均匀连续',
  diverging: '零点对称发散',
  cyclic: '周期闭环色阶',
}

function PreflightBadge({ label, detail, ok }: { label: string; detail: string; ok: boolean }) {
  return (
    <div
      className={
        ok
          ? 'flex flex-col gap-0.5 rounded-lg border border-success/35 bg-success/10 px-2.5 py-1.5'
          : 'flex flex-col gap-0.5 rounded-lg border border-warning/40 bg-warning/12 px-2.5 py-1.5'
      }
    >
      <div className="flex items-center justify-between gap-1.5">
        <span className="text-xs font-medium text-foreground">{label}</span>
        <span className={ok ? 'text-xs font-medium text-success' : 'text-xs font-medium text-warning'}>
          {ok ? '通过' : '待修'}
        </span>
      </div>
      <span className="font-mono text-xs text-muted-foreground">{detail}</span>
    </div>
  )
}

export function TavottoDetailPane({
  real,
  topicId,
  openStem,
  objectId,
  nodeId,
  sourceObjectId,
  inspirationMaterialId,
  initialTab,
  snapshot,
  onSnapshotChange,
  onUnavailable,
  renderReading,
  onStudioChange,
  onReturnToPreview,
}: TavottoDetailPaneProps) {
  const lifetime = useRef(new AbortController())
  const copyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => {
    const ac = new AbortController()
    lifetime.current = ac
    return () => { ac.abort(); clearTimeout(copyTimer.current) }
  }, [])
  const [activeObjectId, setActiveObjectId] = useState<string | undefined>(objectId)
  const [activeTab, setActiveTab] = useState<FigureDetailTabId>(initialTab ?? (objectId ? 'preview' : 'studio'))
  const [catalogSection, setCatalogSection] = useState<'templates' | 'palettes' | 'journals' | 'ecosystem'>('templates')
  const editing = activeTab !== 'preview' && (!!renderReading || !!onReturnToPreview)
  const onReturnToPreviewRef = useRef(onReturnToPreview)
  onReturnToPreviewRef.current = onReturnToPreview
  const onSnapshotChangeRef = useRef(onSnapshotChange)
  onSnapshotChangeRef.current = onSnapshotChange
  useLayoutEffect(() => {
    if (!editing || !onStudioChange) return
    onStudioChange(() => {
      if (onReturnToPreviewRef.current) onReturnToPreviewRef.current()
      else onSnapshotChangeRef.current?.('')
    })
    return () => onStudioChange()
  }, [editing, onStudioChange])

  const [status, setStatus] = useState<FigureStudioStatusDto | null>(null)
  const [catalog, setCatalog] = useState<FigureStudioCatalogDto | null>(null)
  const [catalogError, setCatalogError] = useState('')
  const [figureObj, setFigureObj] = useState<FigureObjectDetailDto | null>(null)
  const [selectedPreviewUrl, setSelectedPreviewUrl] = useState<string | null>(null)
  const [expandedScripts, setExpandedScripts] = useState<Record<string, boolean>>({})
  const [freezeNote, setFreezeNote] = useState('')

  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [iframeKey, setIframeKey] = useState(0)
  const [searchQuery, setSearchQuery] = useState('')
  const [templateKindFilter, setTemplateKindFilter] = useState<'all' | 'atomic' | 'composite'>('all')
  const [templateCategory, setTemplateCategory] = useState('全部')
  const [journalId, setJournalId] = useState('nature')
  const [paletteId, setPaletteId] = useState('okabe_ito')
  const [overrideSizeMm, setOverrideSizeMm] = useState<{ widthMm: number; heightMm: number } | null>(null)
  const [copiedKey, setCopiedKey] = useState('')
  const [aiSettings, setAiSettings] = useState<FigureAiSettingsDto | null>(null)
  const [aiEndpointDraft, setAiEndpointDraft] = useState('')
  const [aiModelDraft, setAiModelDraft] = useState('')
  const [aiKeyDraft, setAiKeyDraft] = useState('')
  const [vecModelDraft, setVecModelDraft] = useState('')
  const [vecEffortDraft, setVecEffortDraft] = useState<'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'ultra'>('high')
  const [aiSaving, setAiSaving] = useState(false)

  const loadAiSettings = useCallback(async () => {
    if (!real) return
    try {
      const next = await request<FigureAiSettingsDto>('settings/engines')
      setAiSettings(next)
      setAiEndpointDraft(next.imageGenEndpoint ?? '')
      setAiModelDraft(next.imageGenModel ?? '')
      setVecModelDraft(next.figureVectorizeModel ?? '')
      setVecEffortDraft(next.figureVectorizeEffort ?? 'high')
    } catch (err) {
      setError(err instanceof Error ? err.message : '读取 AI 生图与 SVG 拆解配置失败')
    }
  }, [real])

  useEffect(() => {
    if (activeTab === 'ai-config' && real && !aiSettings) {
      void loadAiSettings()
    }
  }, [activeTab, real, aiSettings, loadAiSettings])

  const saveAiPrefs = useCallback(async () => {
    if (!real) return
    setAiSaving(true)
    setError('')
    setNotice('')
    try {
      const next = await request<FigureAiSettingsDto>(
        'settings/engines',
        {
          imageGenEndpoint: aiEndpointDraft.trim(),
          imageGenModel: aiModelDraft.trim(),
          figureVectorizeModel: vecModelDraft.trim(),
          figureVectorizeEffort: vecEffortDraft,
        },
        undefined,
        'PUT',
      )
      setAiSettings(next)
      setNotice('已保存 AI 概念生图与分层 SVG 拆解模型配置。')
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存配置失败')
    } finally {
      setAiSaving(false)
    }
  }, [real, aiEndpointDraft, aiModelDraft, vecModelDraft, vecEffortDraft])

  const saveAiKey = useCallback(
    async (value: string | null) => {
      if (!real) return
      if (value !== null && !value.trim()) {
        setError('请输入非空图像生成 API Key')
        return
      }
      setAiSaving(true)
      setError('')
      setNotice('')
      try {
        const next = await request<FigureAiSettingsDto>(
          'settings/engines',
          { imageGenApiKey: value === null ? null : value.trim() },
          undefined,
          'PUT',
        )
        setAiSettings(next)
        setAiKeyDraft('')
        setNotice(value === null ? '已清除图像生成 API Key。' : '已安全保存图像生成 API Key 到宿主凭据库。')
      } catch (err) {
        setError(err instanceof Error ? err.message : '更新图像生成 API Key 失败')
      } finally {
        setAiSaving(false)
      }
    },
    [real],
  )

  useEffect(() => {
    setActiveObjectId(objectId)
    if (objectId && !initialTab) {
      setActiveTab('preview')
    }
  }, [objectId, initialTab])

  const loadFigureObject = useCallback(
    async (targetId?: string, signal = lifetime.current.signal) => {
      const id = targetId ?? activeObjectId
      setFigureObj(null)
      setSelectedPreviewUrl(null)
      if (!real || !id) return
      try {
        const root = `figure-studio/object/${encodeURIComponent(id)}`
        const next = await request<FigureObjectDetailDto>(root, undefined, signal)
        if (signal.aborted) return
        if (!next.available) throw new Error(next.reason || '图表服务不可用。')
        if (next.objectId !== id || next.kind !== 'figure' || next.status !== 'active' ||
            (snapshot && (snapshot.role !== 'primary' || snapshot.source === 'version' || snapshot.objectId !== id ||
              snapshot.topicId !== next.topicId || snapshot.draftRevision !== next.draftRevision || snapshot.currentVersion !== next.currentVersion))) {
          throw new Error('图表所属课题或修订已变化，请重新读取对象。')
        }
        if (!Array.isArray(next.previews) || !Array.isArray(next.versions) || !Array.isArray(next.scripts) || !Array.isArray(next.draftFiles)) {
          throw new Error('图表服务返回的对象信息不完整。')
        }
        // Preview URLs are issued by this same owner bridge. Do not follow a
        // filename from another object, external URLs or unregistered assets.
        const previews = next.previews.filter(asset =>
          /^(?:[\w-][\w.-]*\/){0,3}[\w-][\w.-]*\.(svg|png|pdf)$/i.test(asset.filename) &&
          !asset.filename.includes('..') &&
          asset.previewUrl === `/werden/api/${root}/preview/${encodeURIComponent(asset.filename)}`)
        const primary = previews.find(asset => asset.format !== 'pdf' && asset.previewUrl === next.primaryPreviewUrl)
        const preflight = next.preflight
        if (preflight && (typeof preflight.pass !== 'boolean' || typeof preflight.journal !== 'string' ||
          [preflight.errors, preflight.warnings].some(list => list !== undefined &&
            (!Array.isArray(list) || list.some(item => typeof item !== 'string'))))) {
          next.preflight = null
          next.preflightError = '缺少有效的预检结果。'
        }
        setFigureObj({ ...next, previews, primaryPreviewUrl: primary?.previewUrl ?? null })
        setSelectedPreviewUrl(primary?.previewUrl ?? null)
      } catch (err) {
        if (!signal.aborted) (onUnavailable ?? setError)(err instanceof Error ? err.message : String(err))
      }
    },
    [real, activeObjectId, snapshot, onUnavailable],
  )

  const startStudio = useCallback(
    async (opts: { restart?: boolean; stem?: string; targetObjectId?: string } = {}) => {
      if (!real) return
      const signal = lifetime.current.signal
      setBusy(true)
      setError('')
      try {
        const boundId = opts.targetObjectId ?? activeObjectId
        const next = await request<FigureStudioStatusDto>('figure-studio/start', {
          ...(boundId ? { objectId: boundId } : {}),
          ...(topicId ? { topicId } : {}),
          ...(nodeId ? { nodeId } : {}),
          ...(opts.stem ?? openStem ? { openStem: opts.stem ?? openStem } : {}),
          ...(opts.restart ? { restart: true } : {}),
        }, signal)
        if (signal.aborted) return
        if (!next.available || (boundId && next.objectId !== boundId)) throw new Error(next.reason || '图表工作室未绑定当前对象。')
        setStatus(next)
        if (next.state === 'running' && next.embedUrl) {
          setIframeKey(k => k + 1)
        }
      } catch (err) {
        if (!signal.aborted) setError(err instanceof Error ? err.message : String(err))
      } finally {
        if (!signal.aborted) setBusy(false)
      }
    },
    [real, activeObjectId, topicId, nodeId, openStem],
  )

  const refreshStatus = useCallback(async (signal: AbortSignal) => {
    if (!real) return
    setBusy(true)
    setError('')
    try {
      const next = await request<FigureStudioStatusDto>('figure-studio/status', undefined, signal)
      if (signal.aborted) return
      if (!next.available) {
        setStatus(next)
        if (onUnavailable) onUnavailable(next.reason || '图表服务不可用。')
        else setError(next.reason || '图表服务不可用。')
        return
      }
      setStatus(next)
      if (!activeObjectId && next.installed && next.state === 'stopped' && activeTab === 'studio') {
        await startStudio()
      }
    } catch (err) {
      if (!signal.aborted) (onUnavailable ?? setError)(err instanceof Error ? err.message : String(err))
    } finally {
      if (!signal.aborted) setBusy(false)
    }
  }, [real, activeTab, activeObjectId, startStudio, onUnavailable])

  const stopStudio = useCallback(async () => {
    if (!real) return
    setBusy(true)
    setError('')
    try {
      const next = await request<FigureStudioStatusDto>('figure-studio/stop', {}, lifetime.current.signal)
      setStatus(next)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }, [real])

  const loadCatalog = useCallback(async (signal: AbortSignal) => {
    if (!real) return
    try {
      const next = await request<FigureStudioCatalogDto>('figure-studio/catalog', undefined, signal)
      if (signal.aborted) return
      if (!next.available || !Array.isArray(next.templates)) throw new Error(next.reason || '绘图目录不可用。')
      setCatalog(next)
      setCatalogError('')
    } catch (err) {
      if (!signal.aborted) setCatalogError(err instanceof Error ? err.message : String(err))
    }
  }, [real])

  useEffect(() => {
    if (!real) return
    const ac = new AbortController()
    void refreshStatus(ac.signal)
    return () => ac.abort()
  }, [real, refreshStatus])
  useEffect(() => {
    if (!real) return
    const ac = new AbortController()
    void loadCatalog(ac.signal)
    if (activeObjectId) void loadFigureObject(activeObjectId, ac.signal)
    return () => ac.abort()
  }, [real, activeObjectId, loadCatalog, loadFigureObject])

  const templateCategories = useMemo(() => {
    const seen = new Set<string>()
    for (const item of catalog?.templates ?? []) {
      if (templateKindFilter !== 'all' && item.kind && item.kind !== templateKindFilter) continue
      seen.add(item.category)
    }
    return ['全部', ...seen]
  }, [catalog?.templates, templateKindFilter])

  const filteredTemplates = useMemo(() => {
    const items = catalog?.templates ?? []
    const q = searchQuery.trim().toLowerCase()
    return items.filter(item => {
      if (templateKindFilter !== 'all' && item.kind && item.kind !== templateKindFilter) return false
      if (templateCategory !== '全部' && item.category !== templateCategory) return false
      if (!q) return true
      return (
        item.id.toLowerCase().includes(q) ||
        item.name.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        item.summary.toLowerCase().includes(q) ||
        (item.scenarios?.toLowerCase().includes(q) ?? false) ||
        item.tags.some(t => t.toLowerCase().includes(q))
      )
    })
  }, [catalog?.templates, searchQuery, templateCategory, templateKindFilter])

  const filteredPalettes = useMemo(() => {
    const items = catalog?.palettes ?? []
    const q = searchQuery.trim().toLowerCase()
    if (!q) return items
    return items.filter(
      item =>
        item.id.toLowerCase().includes(q) ||
        item.nameZh.toLowerCase().includes(q) ||
        item.useFor.toLowerCase().includes(q),
    )
  }, [catalog?.palettes, searchQuery])

  const filteredJournalLayouts = useMemo(() => {
    const items = catalog?.journalLayouts ?? []
    const q = searchQuery.trim().toLowerCase()
    if (!q) return items
    return items.filter(
      item =>
        item.id.toLowerCase().includes(q) ||
        item.journalId.toLowerCase().includes(q) ||
        item.name.toLowerCase().includes(q) ||
        item.nameEn.toLowerCase().includes(q) ||
        item.summary.toLowerCase().includes(q),
    )
  }, [catalog?.journalLayouts, searchQuery])

  const filteredRepos = useMemo(() => {
    const items = catalog?.ecosystem ?? []
    const q = searchQuery.trim().toLowerCase()
    if (!q) return items
    return items.filter(
      item =>
        item.name.toLowerCase().includes(q) ||
        item.repo.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        item.summary.toLowerCase().includes(q),
    )
  }, [catalog?.ecosystem, searchQuery])

  const copyText = (text: string, key = text) => {
    const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : undefined
    if (!clipboard) return
    void clipboard.writeText(text).then(
      () => {
        if (lifetime.current.signal.aborted) return
        setCopiedKey(key)
        clearTimeout(copyTimer.current)
        copyTimer.current = setTimeout(() => setCopiedKey(current => (current === key ? '' : current)), 1800)
      },
      () => undefined,
    )
  }

  const applyTemplateToFigure = async (template: PlotTemplateDto) => {
    if (!real || busy) return
    if (activeObjectId) {
      if (!figureObj || figureObj.objectId !== activeObjectId || !figureObj.topicId ||
          (topicId && topicId !== figureObj.topicId) || !Number.isSafeInteger(figureObj.draftRevision)) return
      const affected = snapshot && snapshot.sharedTopicCount > 1
        ? `\n这会影响共享此对象的全部 ${snapshot.sharedTopicCount} 个课题。` : ''
      if (typeof window.confirm !== 'function' || window.confirm(
        `将模板「${template.name}」写入「${snapshot?.title ?? '当前图表'}」的当前稿（修订 ${figureObj.draftRevision}）？同名绘图脚本会被覆盖。${affected}`,
      ) !== true) return
    }
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const filename = activeObjectId ? 'plot.py' : `fig_${template.id.replace(/\./g, '_')}.py`
      const route = activeObjectId
        ? `figure-studio/object/${encodeURIComponent(activeObjectId)}/scaffold`
        : 'figure-studio/scaffold'
      const created = await request<{
        available: boolean
        relativePath: string
        stem: string
        objectId?: string | null
        degraded?: boolean
        reason?: string
      }>(route, {
        templateId: template.id,
        filename,
        journal: journalId,
        palette: paletteId,
        ...(activeObjectId && figureObj
          ? { objectId: activeObjectId, topicId: figureObj.topicId, expectedRevision: figureObj.draftRevision }
          : topicId ? { topicId } : {}),
        ...(nodeId ? { nodeId } : {}),
        ...(sourceObjectId ? { sourceObjectId } : {}),
        ...(inspirationMaterialId ? { inspirationMaterialId } : {}),
        ...(overrideSizeMm ? { widthMm: overrideSizeMm.widthMm, heightMm: overrideSizeMm.heightMm } : {}),
      }, lifetime.current.signal)
      if (lifetime.current.signal.aborted) return
      if (!created.available || !created.relativePath || (activeObjectId && created.objectId !== activeObjectId)) {
        throw new Error(created.reason || '没有收到当前图表的模板写入结果。')
      }
      if (snapshot && onSnapshotChange) {
        onSnapshotChange(created.degraded ? created.reason || '模板写入已降级。' : '已写入模板，正在重读图表。')
        return
      }
      const boundId = created.objectId || activeObjectId
      if (boundId && boundId !== activeObjectId) {
        setActiveObjectId(boundId)
      }
      if (boundId) {
        await loadFigureObject(boundId)
      }
      setNotice(
        created.degraded && created.reason
          ? `已生成 ${created.relativePath}（提示：${created.reason}）`
          : `已按 ${journalId} / ${paletteId} 写入 ${created.relativePath}`,
      )
      if (boundId) {
        setActiveTab('preview')
      } else {
        setActiveTab('studio')
        await startStudio({ restart: true, stem: created.stem })
      }
    } catch (err) {
      if (lifetime.current.signal.aborted) return
      const reason = isRevisionConflict(err) ? '图表修订冲突' : err instanceof Error ? err.message : String(err)
      if (onSnapshotChange) onSnapshotChange(`${reason}。模板套用结果未确认，请核对重读后的当前稿。`)
      else setError(reason)
    } finally {
      setBusy(false)
    }
  }

  const canVersion = real && status?.available && snapshot?.role === 'primary' && snapshot.source !== 'version' &&
    snapshot.topicId === topicId && snapshot.objectId === activeObjectId && figureObj?.draftRevision === snapshot.draftRevision && !!onSnapshotChange
  const saveFigureVersion = async (version?: number) => {
    if (busy || !canVersion || !onSnapshotChange || !figureObj || !snapshot ||
      !confirmObjectChange(snapshot.title, snapshot.sharedTopicCount, snapshot.draftRevision, version)) return
    const signal = lifetime.current.signal
    const action = version === undefined ? 'freeze' : 'rollback'
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const updated = await request<{ available: boolean; objectId: string; version?: number; currentVersion?: number; draftRevision: number; reason?: string }>(
        `figure-studio/object/${encodeURIComponent(snapshot.objectId)}/${action}`,
        { topicId: snapshot.topicId, expectedRevision: snapshot.draftRevision,
          ...(version !== undefined ? { version } : freezeNote.trim() ? { note: freezeNote.trim() } : {}) }, signal,
      )
      if (signal.aborted) return
      const next = version === undefined ? updated.version : updated.currentVersion
      if (!updated.available || updated.objectId !== snapshot.objectId || !next || !Number.isSafeInteger(next) ||
          next <= snapshot.currentVersion || !Number.isSafeInteger(updated.draftRevision) || updated.draftRevision <= snapshot.draftRevision) {
        throw new Error(updated.reason || '未能确认图表版本写入结果。')
      }
      onSnapshotChange(`已生成新版本 v${next}。`)
    } catch (err) {
      if (!signal.aborted) onSnapshotChange(isRevisionConflict(err)
        ? '图表已更新，本次未覆盖。请核对重读后的修订号。'
        : `图表版本写入未确认：${err instanceof Error ? err.message : String(err)}`)
    } finally {
      if (!signal.aborted) setBusy(false)
    }
  }

  if (!real) {
    return (
      <div
        data-slot="tavotto-detail-demo"
        className="flex h-full min-h-0 flex-col items-center justify-center gap-3 p-6 text-center"
      >
        <LayersIcon className="size-8 text-muted-foreground" aria-hidden />
        <h3 className="text-sm font-semibold text-foreground">绘图宿主尚未接通</h3>
        <p className="max-w-sm text-xs/relaxed text-muted-foreground">
          还不能查看 figure 对象的成图、版本快照或 Tavotto 精修。接通宿主桥接后再打开这一页。
        </p>
      </div>
    )
  }

  if (!status?.available || (activeObjectId && !figureObj)) {
    return <div data-slot="tavotto-detail-pane" className="flex min-h-0 flex-1 flex-col">
      {onReturnToPreview && !onStudioChange ? (
        <div className="flex shrink-0 items-center border-b border-border/60 bg-muted/30 px-2.5 py-1.5">
          <Button type="button" variant="ghost" size="xs" onClick={onReturnToPreview}>
            <ArrowLeftIcon aria-hidden />
            返回图面预检
          </Button>
        </div>
      ) : null}
      {error ? <div role="alert" className="p-3 text-sm text-destructive">{error}</div>
        : <Skeleton role="status" aria-label="正在读取图表" className="h-32 w-full" />}
    </div>
  }
  const running = status.installed && status.state === 'running' && Boolean(status.embedUrl) &&
    (!activeObjectId || (Boolean(figureObj?.draftDir && status.figuresDir === figureObj.draftDir) &&
      (status.objectId === undefined || status.objectId === activeObjectId)))
  const canFreeze = canVersion && snapshot?.capabilities.studioFreeze === true && Boolean(figureObj?.draftFiles.length)
  const installed = Boolean(status?.installed)
  const launchLabel = tavottoLaunchLabel(busy, installed)
  const imagePreviews = (figureObj?.previews ?? []).filter(p => p.format === 'svg' || p.format === 'png')
  const pdfAssets = (figureObj?.previews ?? []).filter(p => p.format === 'pdf')
  const activePreview = selectedPreviewUrl ?? figureObj?.primaryPreviewUrl ?? null
  const versionedUrl = (url: string) => figureObj
    ? snapshot ? `${url}?${new URLSearchParams({ rev: String(snapshot.draftRevision), topicId: snapshot.topicId })}` : url
    : undefined
  const cacheBustedPreview = activePreview && versionedUrl(activePreview)
  const onPreviewError = () => (onUnavailable ?? setError)('图表预览不可用或修订已变化，请重读对象。')

  // The object reader owns the only reading tablist. The standalone Tavotto
  // workspace below is entered explicitly, never mounted in history/shared reads.
  if (snapshot && figureObj && renderReading && activeTab === 'preview') {
    const report = figureObj.preflight
    const checks = [
      { label: '几何尺寸', pass: report?.geometry?.pass, detail: report?.geometry?.width_mm != null && report.geometry.height_mm != null
        ? `${report.geometry.width_mm} × ${report.geometry.height_mm} mm` : '' },
      { label: '字号与字体', pass: report?.fonts?.pass, detail: report?.fonts?.min_pt != null ? `最小 ${report.fonts.min_pt} pt` : '' },
      { label: '线宽下限', pass: report?.lines?.pass, detail: report?.lines?.min_pt != null ? `${report.lines.min_pt} pt` : '' },
      { label: '图文重叠', pass: report?.overlap?.pass, detail: '' },
      { label: '坐标标注', pass: report?.axes?.pass, detail: '' },
      { label: '色盲安全 (CVD)', pass: report?.color?.pass, detail: report?.color?.cvd_status || '' },
    ].filter(check => typeof check.pass === 'boolean')
    const warnings = [...new Set([
      figureObj.preflightError, ...(report?.errors ?? []), ...(report?.warnings ?? []),
      ...checks.filter(row => !row.pass).map(row => `${row.label}待修`),
    ].filter(Boolean))]
    if (!warnings.length && report?.pass === false) warnings.push('图表预检未通过')
    if (report?.pass && warnings.length) warnings.unshift('预检声明与记录不一致，请核对')
    const preflightSummary = warnings.length || !report?.pass ? '待核对' : checks.length < 6 ? '部分检查未记录' : '通过'
    const scripts = figureObj.scripts.filter(item => item.content.trim())
    const blank = !snapshot.document && !figureObj.previews.length && !scripts.length && !report && !figureObj.preflightError
    const stages: FigureStage[] = ['preview']
    if (scripts.length) stages.push('sources')
    if (report || figureObj.preflightError) stages.push('quality')
    const alternatives = canVersion ? figureObj.versions.filter(v => v !== figureObj.currentVersion && snapshot.versions.includes(v)) : []
    const versionActions = canFreeze || alternatives.length > 0 ? <>
      {canFreeze && <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void saveFigureVersion()}>
        冻结为 v{snapshot.currentVersion + 1}
      </Button>}
      {alternatives.map(version => <Button key={version} type="button" variant="outline" size="sm" disabled={busy}
        onClick={() => void saveFigureVersion(version)}>从 v{version} 恢复为新版本</Button>)}
    </> : null
    return renderReading({ stages, scriptNames: scripts.map(row => row.filename), versionActions, renderFigure: stage => {
      if (stage === 'sources') return scripts.map(script => <CodeBlock key={script.filename} className="overflow-hidden rounded-xl border border-border/75">
        <CodeBlockHeader className="justify-between gap-2 bg-muted/35">
          <div className="flex min-w-0 items-center gap-1.5">
            <Code2Icon className="size-3.5 shrink-0 text-primary/80" aria-hidden />
            <CodeBlockTitle className="truncate font-mono text-xs">{script.filename}</CodeBlockTitle>
            <span className="shrink-0 rounded bg-background/80 px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-muted-foreground">
              {Math.max(1, Math.round(script.sizeBytes / 1024))} KB
            </span>
          </div>
          <Button type="button" variant="ghost" size="xs" className="shrink-0 gap-1 text-xs text-muted-foreground"
            onClick={() => copyText(script.content, `reading-script:${script.filename}`)}>
            {copiedKey === `reading-script:${script.filename}` ? <CheckIcon className="size-3 text-success" aria-hidden /> : <CopyIcon className="size-3" aria-hidden />}
            {copiedKey === `reading-script:${script.filename}` ? '已复制' : '复制'}
          </Button>
        </CodeBlockHeader>
        <CodeBlockContent wrap>{script.content}</CodeBlockContent>
      </CodeBlock>)
      if (stage === 'quality') {
        const preflightPass = preflightSummary === '通过'
        return <section data-slot="figure-preflight-section" className="werden-detail-card flex flex-col gap-3 rounded-xl border border-border/75 bg-card p-4">
          {warnings.length > 0 && <Alert className="border-warning/35 bg-warning/10"><AlertDescription>{warnings.join('；')}</AlertDescription></Alert>}
          {report && <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldCheckIcon className="size-4 shrink-0 text-primary" aria-hidden />
                <h3 className="text-sm font-semibold text-foreground">工作室预检 · {report.journal}</h3>
              </div>
              <span className={preflightPass
                ? 'inline-flex items-center gap-1 rounded-full border border-success/30 bg-success/12 px-2 py-0.5 text-xs font-medium text-success'
                : 'inline-flex items-center gap-1 rounded-full border border-warning/35 bg-warning/14 px-2 py-0.5 text-xs font-medium text-warning'}>
                {preflightPass ? <CheckCircle2Icon className="size-3" aria-hidden /> : <AlertTriangleIcon className="size-3" aria-hidden />}
                {preflightSummary}
              </span>
            </div>
            {checks.length > 0 && <div className="grid gap-2 @sm/body:grid-cols-2">
              {checks.map(row => (
                <PreflightBadge key={row.label} label={row.label} ok={Boolean(row.pass)} detail={row.detail || (row.pass ? '已核对' : '需人工复查')} />
              ))}
            </div>}
          </>}
        </section>
      }
      const templates = catalog?.templates.length ?? 0
      return <section data-slot="figure-preview-tab" className="flex min-w-0 flex-col gap-3">
        {blank ? <Empty className="rounded-xl border border-dashed border-border/75 bg-muted/20 px-4 py-6 md:px-4 md:py-6">
          <EmptyHeader>
            <EmptyTitle>当前图表尚无可预览的成图。</EmptyTitle>
            {(catalogError || catalog?.reason || status.reason) && <EmptyDescription>{catalogError || catalog?.reason || status.reason}</EmptyDescription>}
          </EmptyHeader>
          {templates > 0 ? <EmptyContent><Button type="button" size="sm" onClick={() => setActiveTab('catalog')}>浏览模板（{templates}）</Button></EmptyContent>
            : !catalog && !catalogError ? <Skeleton role="status" aria-label="读取模板目录" className="h-6 w-24" />
              : !catalogError && !catalog?.reason && <EmptyDescription>暂无可用模板。</EmptyDescription>}
        </Empty> : <>
          {cacheBustedPreview && <div className="werden-detail-card werden-figure-frame overflow-hidden rounded-xl border border-border/80 bg-card p-3">
            <div className="overflow-hidden rounded-lg border border-border/45 bg-background p-2">
              <img src={cacheBustedPreview} onError={onPreviewError} alt={`科研图表对象 ${snapshot.title} 预览`}
                className="mx-auto block h-auto max-h-[62vh] w-full object-contain" />
            </div>
          </div>}
          {warnings.length > 0 && <Alert className="border-warning/35 bg-warning/10"><AlertDescription>{warnings.join('；')}</AlertDescription></Alert>}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/70 bg-muted/30 px-2.5 py-2">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              {imagePreviews.length > 1 && imagePreviews.map(asset => {
                const selected = activePreview === asset.previewUrl
                const shortName = asset.filename.split('/').at(-1) ?? asset.filename
                return <Button key={asset.previewUrl} type="button" variant={selected ? 'secondary' : 'ghost'} size="xs"
                  title={asset.filename}
                  className={selected
                    ? 'h-auto max-w-full border border-border/75 bg-background font-mono text-xs text-foreground shadow-2xs whitespace-normal wrap-anywhere'
                    : 'h-auto max-w-full font-mono text-xs text-muted-foreground whitespace-normal wrap-anywhere hover:text-foreground'}
                  aria-pressed={selected} onClick={() => setSelectedPreviewUrl(asset.previewUrl)}>{shortName}</Button>
              })}
              {pdfAssets.map(file => {
                const shortName = file.filename.split('/').at(-1) ?? file.filename
                return <Button key={file.previewUrl}
                  title={file.filename}
                  className="h-auto max-w-full gap-1 border-border/70 bg-background font-mono text-xs whitespace-normal wrap-anywhere"
                  variant="outline" size="xs" asChild>
                  <a href={versionedUrl(file.previewUrl)} target="_blank" rel="noopener noreferrer">
                    <ExternalLinkIcon className="size-3 shrink-0" aria-hidden />
                    {shortName}
                  </a>
                </Button>
              })}
            </div>
            <Button type="button" variant="outline" size="sm" className="shrink-0 gap-1.5 bg-background" onClick={() => setActiveTab('studio')}>
              <LayersIcon className="size-3.5 shrink-0 text-primary" aria-hidden />
              精修
            </Button>
          </div>
          {status.degraded && status.reason && (
            <p role="status" className="m-0 rounded-lg border border-border/60 bg-muted/25 px-3 py-2 text-xs/relaxed text-muted-foreground">
              {status.reason}
            </p>
          )}
        </>}
      </section>
    } })
  }

  return (
    <div data-slot="tavotto-detail-pane" className="flex h-full min-h-0 w-full flex-col bg-background text-foreground">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border/60 bg-muted/30 px-2.5 py-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {onReturnToPreview && !onStudioChange ? (
            <Button type="button" variant="ghost" size="xs" onClick={onReturnToPreview}>
              <ArrowLeftIcon aria-hidden />
              返回图面预检
            </Button>
          ) : null}
          {(!editing || catalog?.available) && <div role="tablist" aria-label="科研图表详情页签" className="inline-flex flex-wrap items-center rounded-full bg-muted p-0.5">
            {(
              [
                { id: 'preview', label: '预览与预检', icon: EyeIcon },
                { id: 'studio', label: 'Tavotto 矢量精修', icon: LayersIcon },
                {
                  id: 'catalog',
                  label: `图型与调色板目录 (${catalog?.templates.length ?? 0})`,
                  icon: PaletteIcon,
                },
                { id: 'ai-config', label: 'AI 生图与拆解', icon: SparklesIcon },
              ] as const
            ).filter(item => (!(renderReading || onReturnToPreview) || item.id !== 'preview') && (item.id !== 'catalog' || catalog?.available === true)).map(item => {
              const Icon = item.icon
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={activeTab === item.id}
                  onClick={() => setActiveTab(item.id)}
                  className={
                    activeTab === item.id
                      ? 'inline-flex h-6 cursor-pointer items-center gap-1 rounded-full bg-background px-2.5 text-xs font-medium text-foreground shadow-2xs'
                      : 'inline-flex h-6 cursor-pointer items-center gap-1 rounded-full px-2.5 text-xs text-muted-foreground hover:text-foreground'
                  }
                >
                  <Icon className="size-3" aria-hidden />
                  {item.label}
                </button>
              )
            })}
          </div>}
        </div>

        <div className="flex items-center gap-1">
          {activeObjectId ? (
            <span
              className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-xs text-muted-foreground"
              title={`objects/${activeObjectId}/`}
            >
              fig:{activeObjectId.slice(0, 8)}
              {figureObj ? ` · 当前修订 ${figureObj.draftRevision}` : null}
            </span>
          ) : null}
          {activeTab === 'studio' ? (
            running ? (
              <>
                <button
                  type="button"
                  title="重新加载 Tavotto 画布"
                  disabled={busy}
                  onClick={() => setIframeKey(k => k + 1)}
                  className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md border border-border/70 bg-background px-2 text-xs text-foreground hover:bg-accent disabled:opacity-50"
                >
                  <RefreshCwIcon className="size-3" aria-hidden />
                  刷新
                </button>
                <button
                  type="button"
                  title="在外部浏览器窗口打开"
                  onClick={() => {
                    if (status?.embedUrl) window.open(status.embedUrl, '_blank', 'noopener,noreferrer')
                  }}
                  className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md border border-border/70 bg-background px-2 text-xs text-foreground hover:bg-accent"
                >
                  <ExternalLinkIcon className="size-3" aria-hidden />
                  独立窗口
                </button>
                <button
                  type="button"
                  title="重启 Tavotto 引擎并重新扫描当前图目录"
                  disabled={busy}
                  onClick={() => void startStudio({ restart: true })}
                  className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md border border-border/70 bg-background px-2 text-xs text-foreground hover:bg-accent disabled:opacity-50"
                >
                  重启
                </button>
                <button
                  type="button"
                  title="停止 Tavotto 引擎"
                  disabled={busy}
                  onClick={() => void stopStudio()}
                  className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md border border-border/70 bg-background px-2 text-xs text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50"
                >
                  <SquareIcon className="size-3" aria-hidden />
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={() => void startStudio({ restart: true })}
                className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md bg-primary px-2.5 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
              >
                <PlayIcon className="size-3" aria-hidden />
                {launchLabel}
              </button>
            )
          ) : activeObjectId ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => onSnapshotChange ? onSnapshotChange('') : void loadFigureObject(activeObjectId)}
              className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md border border-border/70 bg-background px-2 text-xs text-foreground hover:bg-accent disabled:opacity-50"
            >
              <RefreshCwIcon className="size-3" aria-hidden />
              刷新对象
            </button>
          ) : null}
        </div>
      </div>

      {catalogError && <Alert><AlertDescription>{catalogError}</AlertDescription></Alert>}
      {status.degraded && status.reason && activeTab !== 'studio' ? (
        <div role="status" className="mx-3 mt-2 text-sm text-muted-foreground">{status.reason}</div>
      ) : null}
      {error ? (
        <div role="alert" className="mx-3 mt-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          {error}
        </div>
      ) : null}
      {notice ? (
        <div role="status" className="mx-3 mt-2 rounded-lg border border-info/40 bg-info/12 px-3 py-1.5 text-xs text-info">
          {notice}
        </div>
      ) : null}

      {/* ===================== Tab 1: Preview & Preflight ===================== */}
      {activeTab === 'preview' ? (
        <div data-slot="figure-preview-tab" className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
          {!activeObjectId ? (
            <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-border bg-card/60 p-6 text-center">
              <EyeIcon className="size-7 text-muted-foreground" aria-hidden />
              <div className="space-y-1">
                <h3 className="text-sm font-semibold text-foreground">尚未绑定科研图表对象（figure Object）</h3>
                <p className="max-w-sm text-xs/relaxed text-muted-foreground">
                  点击对话中的科研图表交付卡片（`werden:figure/&lt;objectId&gt;`），或切换到「图型与调色板目录」选取模板在当前课题下创建新的图表对象。
                </p>
                {!installed ? (
                  <p className="text-xs/relaxed text-muted-foreground">
                    点「{busy ? '正在安装并启动…' : '安装并启动'}」后，工作台会从 PyPI 安装未修改的官方包{' '}
                    {status?.installSpec ?? 'tavotto[worker]'}，放到当前数据目录的独立运行时里，再打开画布。
                  </p>
                ) : null}
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('catalog')}
                className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground hover:opacity-90"
              >
                <SparklesIcon className="size-3.5" aria-hidden />
                浏览 58 套科研图型目录
              </button>
            </div>
          ) : (
            <>
              {/* Rendered preview section */}
              <section className="flex flex-col gap-2 rounded-xl border border-border/70 bg-card p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <EyeIcon className="size-4 text-primary" aria-hidden />
                    <h4 className="text-xs font-semibold text-card-foreground">成图预览</h4>
                    <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-muted-foreground">
                      {figureObj?.draftRevision !== undefined ? `修订 ${figureObj.draftRevision}` : null}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    {imagePreviews.map(asset => (
                      <button
                        key={`${asset.location}:${asset.filename}`}
                        type="button"
                        onClick={() => setSelectedPreviewUrl(asset.previewUrl)}
                        className={
                          activePreview === asset.previewUrl
                            ? 'inline-flex h-6 cursor-pointer items-center rounded-md bg-primary px-2 font-mono text-xs text-primary-foreground'
                            : 'inline-flex h-6 cursor-pointer items-center rounded-md bg-muted px-2 font-mono text-xs text-muted-foreground hover:text-foreground'
                        }
                      >
                        {asset.location}/{asset.filename}
                      </button>
                    ))}
                    {pdfAssets.map(pdf => (
                      <a
                        key={`${pdf.location}:${pdf.filename}`}
                        href={versionedUrl(pdf.previewUrl)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex h-6 items-center gap-1 rounded-md border border-border bg-background px-2 font-mono text-xs text-foreground hover:bg-accent"
                      >
                        <ExternalLinkIcon className="size-3" aria-hidden />
                        {pdf.filename}
                      </a>
                    ))}
                  </div>
                </div>

                {cacheBustedPreview ? (
                  <div className="overflow-hidden rounded-lg border border-border/50 bg-muted/25 p-2">
                    <img
                      src={cacheBustedPreview}
                      onError={onPreviewError}
                      alt={`科研图表对象 ${activeObjectId} 预览`}
                      className="mx-auto block max-h-96 w-auto max-w-full rounded object-contain"
                    />
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border/70 bg-muted/20 px-4 py-8 text-center">
                    <p className="text-xs text-muted-foreground">
                      当前图表尚无可预览的成图。
                    </p>
                    <button
                      type="button"
                      onClick={() => setActiveTab('studio')}
                      className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-border bg-background px-2.5 text-xs text-foreground hover:bg-accent"
                    >
                      <LayersIcon className="size-3.5" aria-hidden />
                      前往 Tavotto 矢量精修
                    </button>
                  </div>
                )}
              </section>

              {/* wp.preflight() compliance badges */}
              {figureObj && (figureObj.preflight || figureObj.preflightError) && <section data-slot="figure-preflight-section" className="flex flex-col gap-2 rounded-xl border border-border/70 bg-card p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <ShieldCheckIcon className="size-4 text-primary" aria-hidden />
                    <h4 className="text-xs font-semibold text-card-foreground">投稿前自动预检（wp.preflight）</h4>
                  </div>
                  {figureObj?.preflight ? (
                    <span
                      className={
                        figureObj.preflight.pass
                          ? 'inline-flex items-center gap-1 rounded-full bg-success/12 px-2 py-0.5 text-xs font-medium text-success'
                          : 'inline-flex items-center gap-1 rounded-full bg-warning/15 px-2 py-0.5 text-xs font-medium text-warning'
                      }
                    >
                      {figureObj.preflight.pass ? (
                        <CheckCircle2Icon className="size-3.5" aria-hidden />
                      ) : (
                        <AlertTriangleIcon className="size-3.5" aria-hidden />
                      )}
                      {figureObj.preflight.pass ? '全部通过' : '存在告警'} · {figureObj.preflight.journal}
                    </span>
                  ) : null}
                </div>

                {figureObj?.preflightError ? (
                  <p className="text-xs text-destructive">preflight.json 读取异常：{figureObj.preflightError}</p>
                ) : null}

                {figureObj?.preflight ? (
                  <>
                    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                      {typeof figureObj.preflight.geometry?.pass === 'boolean' && <PreflightBadge
                        label="几何尺寸"
                        ok={figureObj.preflight.geometry.pass}
                        detail={`${figureObj.preflight.geometry.width_mm ?? '?'} × ${figureObj.preflight.geometry.height_mm ?? '?'} mm`}
                      />}
                      {typeof figureObj.preflight.fonts?.pass === 'boolean' && <PreflightBadge
                        label="字号与字体"
                        ok={figureObj.preflight.fonts.pass}
                        detail={`${figureObj.preflight.fonts.min_pt ?? '?'}–${figureObj.preflight.fonts.max_pt ?? '?'} pt (type ${figureObj.preflight.fonts.fonttype ?? '?'})`}
                      />}
                      {typeof figureObj.preflight.lines?.pass === 'boolean' && <PreflightBadge
                        label="线宽下限"
                        ok={figureObj.preflight.lines.pass}
                        detail={`${figureObj.preflight.lines.min_pt ?? '?'}–${figureObj.preflight.lines.max_pt ?? '?'} pt`}
                      />}
                      {typeof figureObj.preflight.color?.pass === 'boolean' && <PreflightBadge
                        label="色盲安全 (CVD)"
                        ok={figureObj.preflight.color.pass}
                        detail={[figureObj.preflight.color.palette, figureObj.preflight.color.cvd_status].filter(Boolean).join(' · ')}
                      />}
                    </div>
                    {(figureObj.preflight.errors?.length ?? 0) > 0 ? (
                      <ul className="space-y-1 rounded-lg border border-destructive/35 bg-destructive/10 p-2 text-xs text-destructive">
                        {figureObj.preflight.errors!.map(item => (
                          <li key={item}>• {item}</li>
                        ))}
                      </ul>
                    ) : null}
                    {(figureObj.preflight.warnings?.length ?? 0) > 0 ? (
                      <ul className="space-y-1 rounded-lg border border-warning/35 bg-warning/10 p-2 text-xs text-warning">
                        {figureObj.preflight.warnings!.map(item => (
                          <li key={item}>• {item}</li>
                        ))}
                      </ul>
                    ) : null}
                  </>
                ) : null}
              </section>}

              {/* Version snapshots & freeze */}
              {(canFreeze || !!figureObj?.versions.length) && <section data-slot="figure-versions-section" className="flex flex-col gap-2 rounded-xl border border-border/70 bg-card p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <HistoryIcon className="size-4 text-primary" aria-hidden />
                    <h4 className="text-xs font-semibold text-card-foreground">不可变版本快照（versions/）</h4>
                    <span className="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                      共 {figureObj?.versions.length ?? 0} 版
                    </span>
                  </div>
                </div>

                {canFreeze && <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={freezeNote}
                    onChange={e => setFreezeNote(e.currentTarget.value)}
                    placeholder="可选：版本备注（如「通过 Nature 89mm 单栏预检」）"
                    className="h-7 min-w-44 flex-1 rounded-md border border-border bg-background px-2.5 text-xs text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void saveFigureVersion()}
                    className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md bg-primary px-2.5 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
                  >
                    <LockIcon className="size-3" aria-hidden />
                    冻结为 v{(figureObj?.currentVersion ?? 0) + 1}
                  </button>
                </div>}

                {(figureObj?.versions.length ?? 0) > 0 ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {[...(figureObj?.versions ?? [])].reverse().map(ver => (
                      <div
                        key={ver}
                        className="inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-muted/40 px-2.5 py-1 text-xs"
                      >
                        <span className="font-mono font-medium text-foreground">v{ver}</span>
                        {ver === figureObj?.currentVersion ? (
                          <span className="rounded bg-success/12 px-1 text-xs text-success">最新</span>
                        ) : canVersion && snapshot?.versions.includes(ver) ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void saveFigureVersion(ver)}
                            title={`恢复 v${ver} 到当前草稿并冻结为新快照`}
                            className="inline-flex cursor-pointer items-center gap-0.5 text-xs text-muted-foreground hover:text-foreground disabled:opacity-50"
                          >
                            <RotateCcwIcon className="size-3" aria-hidden />
                            回滚
                          </button>
                        ) : null}
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    尚未冻结版本。确认草稿（`.py` + `preflight.json` + `.svg`）可复现后点击「冻结为 v1」。
                  </p>
                )}
              </section>}

              {/* Collapsible .py source inspector */}
              <section data-slot="figure-scripts-section" className="flex flex-col gap-2 rounded-xl border border-border/70 bg-card p-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Code2Icon className="size-4 text-primary" aria-hidden />
                    <h4 className="text-xs font-semibold text-card-foreground">
                      可复现绘图脚本（draft/*.py · {figureObj?.scripts.length ?? 0}）
                    </h4>
                  </div>
                </div>
                {(figureObj?.scripts.length ?? 0) === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    当前对象尚无 `.py` 脚本。可前往「图型与调色板目录」一键套用模板生成。
                  </p>
                ) : (
                  <div className="flex flex-col gap-2">
                    {figureObj!.scripts.map(script => {
                      const open = expandedScripts[script.filename] ?? false
                      return (
                        <div key={script.filename} className="overflow-hidden rounded-lg border border-border/60 bg-background">
                          <div className="flex items-center justify-between gap-2 bg-muted/35 px-2.5 py-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedScripts(prev => ({ ...prev, [script.filename]: !open }))
                              }
                              className="inline-flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left font-mono text-xs font-medium text-foreground"
                            >
                              {open ? (
                                <ChevronDownIcon className="size-3.5 shrink-0" aria-hidden />
                              ) : (
                                <ChevronRightIcon className="size-3.5 shrink-0" aria-hidden />
                              )}
                              <span className="truncate">{script.filename}</span>
                              <span className="shrink-0 text-muted-foreground">
                                ({Math.max(1, Math.round(script.sizeBytes / 1024))} KB)
                              </span>
                            </button>
                            <button
                              type="button"
                              onClick={() => copyText(script.content, `script:${script.filename}`)}
                              className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
                            >
                              {copiedKey === `script:${script.filename}` ? (
                                <CheckIcon className="size-3" />
                              ) : (
                                <CopyIcon className="size-3" />
                              )}
                              {copiedKey === `script:${script.filename}` ? '已复制' : '复制源码'}
                            </button>
                          </div>
                          {open ? (
                            <pre className="max-h-80 overflow-auto p-3 font-mono text-xs/relaxed text-foreground">
                              <code>{script.content}</code>
                            </pre>
                          ) : null}
                        </div>
                      )
                    })}
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      ) : null}

      {/* ===================== Tab 2: Tavotto Sidecar Studio ===================== */}
      {activeTab === 'studio' ? (
        <div data-slot="figure-studio-tab" className="flex min-h-0 flex-1 flex-col">
          {status?.figuresDir ? (
            <div className="flex shrink-0 items-center gap-1.5 border-b border-border/40 bg-muted/15 px-3 py-1 text-xs text-muted-foreground">
              <FolderOpenIcon className="size-3.5 shrink-0" aria-hidden />
              <span className="min-w-0 flex-1 truncate font-mono" title={status.figuresDir}>
                {status.figuresDir}
              </span>
              <span className="shrink-0">建议切到右上角「全宽」获得完整排版画布</span>
            </div>
          ) : null}

          {running && status?.embedUrl ? (
            <div className="relative min-h-0 flex-1">
              <iframe
                key={iframeKey}
                data-slot="tavotto-iframe"
                title="Tavotto 科研绘图排版工作室"
                src={status.embedUrl}
                className="h-full w-full border-0 bg-background"
                allow="clipboard-read; clipboard-write"
              />
            </div>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col items-center gap-4 overflow-y-auto p-5">
              <div className="flex w-full max-w-lg flex-col items-center gap-3 rounded-xl border border-border/70 bg-card p-5 text-center">
                <AlertTriangleIcon className="size-7 text-warning" aria-hidden />
                <div className="space-y-1">
                  <h3 className="text-sm font-semibold text-card-foreground">
                    {busy
                      ? '正在启动 Tavotto 科研绘图引擎…'
                      : status?.degraded
                        ? 'Tavotto 尚未就绪（显式降级）'
                        : 'Tavotto 引擎已暂停'}
                  </h3>
                  <p className="text-xs/relaxed text-muted-foreground">
                    {status?.reason || '点击上方「启动 Tavotto」即可挂载当前图表对象草稿目录并进行矢量微调与导出。'}
                  </p>
                </div>
                {status?.installHints && status.installHints.length > 0 ? (
                  <div className="w-full space-y-1.5 text-left">
                    <p className="text-xs font-medium text-muted-foreground">安装命令（完成后点「启动 Tavotto」）：</p>
                    {status.installHints.map(cmd => (
                      <div
                        key={cmd}
                        className="flex items-center justify-between gap-2 rounded-md border border-border/60 bg-muted/50 px-2.5 py-1.5 font-mono text-xs text-foreground"
                      >
                        <span className="min-w-0 flex-1 truncate">{cmd}</span>
                        <button
                          type="button"
                          onClick={() => copyText(cmd)}
                          className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
                        >
                          {copiedKey === cmd ? <CheckIcon className="size-3" /> : <CopyIcon className="size-3" />}
                          {copiedKey === cmd ? '已复制' : '复制'}
                        </button>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>

              {cacheBustedPreview ? (
                <div className="flex w-full max-w-lg flex-col gap-2 rounded-xl border border-border/70 bg-card p-3">
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>静态成图降级预览（Tavotto 不可用时仍可审阅成图）</span>
                    <button
                      type="button"
                      onClick={() => editing ? onSnapshotChange?.('') : setActiveTab('preview')}
                      className="cursor-pointer font-medium text-primary hover:underline"
                    >
                      查看完整预检与脚本
                    </button>
                  </div>
                  <img
                    src={cacheBustedPreview}
                    onError={onPreviewError}
                    alt="当前科研图表对象静态成图预览"
                    className="mx-auto block max-h-72 w-auto max-w-full rounded object-contain"
                  />
                </div>
              ) : null}
            </div>
          )}
        </div>
      ) : null}

      {/* ===================== Tab 3: Templates, Palettes & Journal Presets Catalog ===================== */}
      {activeTab === 'catalog' ? (
        <div data-slot="figure-catalog-tab" className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div role="tablist" aria-label="能力库分类" className="inline-flex flex-wrap items-center rounded-lg bg-muted p-0.5 text-xs">
              {(
                [
                  { id: 'templates', label: `图型瀑布流 (${catalog?.templates.length ?? 0})` },
                  { id: 'palettes', label: `调色板 (${catalog?.palettes?.length ?? 0})` },
                  { id: 'journals', label: `期刊版式 (${catalog?.journalLayouts?.length ?? 0})` },
                  { id: 'ecosystem', label: `开源库 (${catalog?.ecosystem.length ?? 0})` },
                ] as const
              ).map(sec => (
                <button
                  key={sec.id}
                  type="button"
                  role="tab"
                  aria-selected={catalogSection === sec.id}
                  onClick={() => setCatalogSection(sec.id)}
                  className={
                    catalogSection === sec.id
                      ? 'h-7 cursor-pointer rounded-md bg-background px-2.5 font-medium text-foreground shadow-2xs'
                      : 'h-7 cursor-pointer rounded-md px-2.5 text-muted-foreground hover:text-foreground'
                  }
                >
                  {sec.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <label className="flex items-center gap-1">
                期刊
                <select
                  value={journalId}
                  onChange={e => {
                    setJournalId(e.currentTarget.value)
                    setOverrideSizeMm(null)
                  }}
                  className="h-7 rounded-md border border-border bg-background px-2 text-xs text-foreground"
                >
                  {(catalog?.journals ?? []).map(j => (
                    <option key={j.id} value={j.id}>
                      {j.label} ({j.singleColMm}mm)
                    </option>
                  ))}
                </select>
              </label>
              <span className="rounded-md bg-muted px-2 py-1 font-mono text-xs text-foreground">
                色板: {paletteId}
              </span>
              {overrideSizeMm ? (
                <span className="inline-flex items-center gap-1 rounded-md bg-info/12 px-2 py-1 font-mono text-xs text-info">
                  {overrideSizeMm.widthMm}×{overrideSizeMm.heightMm}mm
                  <button
                    type="button"
                    onClick={() => setOverrideSizeMm(null)}
                    className="cursor-pointer underline"
                  >
                    重置
                  </button>
                </span>
              ) : null}
            </div>
          </div>

          <label className="relative flex items-center">
            <SearchIcon className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground" aria-hidden />
            <input
              type="search"
              value={searchQuery}
              onChange={e => setSearchQuery(e.currentTarget.value)}
              placeholder={
                catalogSection === 'templates'
                  ? '搜 58 套图型或应用场景（云雨图 / SHAP / 环形柱 / 动力学 / 流场…）'
                  : catalogSection === 'palettes'
                    ? '搜 32 套 OKLab/CVD 调色板（okabe_ito / batlow / 莫兰迪 / 发散…）'
                    : catalogSection === 'journals'
                      ? '搜 15 套期刊版式预设（Nature / Science / Cell / IEEE / NeurIPS / 中文核心…）'
                      : '搜 48 个开源绘图库（按名称、领域、协议）'
              }
              className="h-8 w-full rounded-lg border border-border bg-background pr-3 pl-8 text-xs text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            />
          </label>

          {catalogSection === 'templates' ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex items-center rounded-lg bg-muted p-0.5 text-xs">
                  {(
                    [
                      { id: 'all', label: '全部' },
                      { id: 'atomic', label: '通用原子图' },
                      { id: 'composite', label: '高阶复合图' },
                    ] as const
                  ).map(opt => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setTemplateKindFilter(opt.id)
                        setTemplateCategory('全部')
                      }}
                      className={
                        templateKindFilter === opt.id
                          ? 'h-6 cursor-pointer rounded-md bg-background px-2 font-medium text-foreground shadow-2xs'
                          : 'h-6 cursor-pointer rounded-md px-2 text-muted-foreground hover:text-foreground'
                      }
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-1" role="radiogroup" aria-label="图型家族筛选">
                  {templateCategories.map(cat => (
                    <button
                      key={cat}
                      type="button"
                      role="radio"
                      aria-checked={templateCategory === cat}
                      onClick={() => setTemplateCategory(cat)}
                      className={
                        templateCategory === cat
                          ? 'inline-flex h-6 cursor-pointer items-center rounded-full bg-primary px-2 text-xs font-medium text-primary-foreground'
                          : 'inline-flex h-6 cursor-pointer items-center rounded-full bg-muted px-2 text-xs text-muted-foreground hover:text-foreground'
                      }
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              </div>

              <Masonry
                columns={{ xs: 1, sm: 2, lg: 3 }}
                gutter={12}
                items={filteredTemplates.map(tpl => ({
                  key: tpl.id,
                  children: (
                    <article
                      data-slot="tavotto-template-card"
                      className="group flex flex-col overflow-hidden rounded-xl border border-border/70 bg-card transition-colors hover:border-primary/50"
                    >
                      <div className="relative overflow-hidden border-b border-border/50 bg-muted/30 p-2">
                        <img
                          src={tpl.previewUrl ?? `/werden/api/figure-studio/preview/${encodeURIComponent(tpl.id)}.png`}
                          alt={tpl.name}
                          loading="lazy"
                          className="block h-auto w-full rounded-md object-contain"
                        />
                        <span className="absolute top-2.5 left-2.5 rounded-md bg-background/90 px-1.5 py-0.5 font-mono text-xs text-muted-foreground shadow-2xs">
                          {tpl.id}
                        </span>
                        <span className="absolute top-2.5 right-2.5 rounded-md bg-background/90 px-1.5 py-0.5 font-mono text-xs text-foreground shadow-2xs">
                          {tpl.defaultWidthMm}×{tpl.defaultHeightMm} mm
                        </span>
                      </div>
                      <div className="flex flex-col gap-2 p-3">
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center justify-between gap-1.5">
                            <h4 className="text-sm font-medium text-card-foreground">{tpl.name}</h4>
                            <span
                              className={
                                tpl.kind === 'composite'
                                  ? 'shrink-0 rounded-full bg-info/12 px-2 py-0.5 text-xs font-medium text-info'
                                  : 'shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground'
                              }
                            >
                              {tpl.kind === 'composite' ? '复合大图' : '通用原子图'}
                            </span>
                          </div>
                          <p className="text-xs/relaxed text-muted-foreground">{tpl.summary}</p>
                          {tpl.scenarios ? (
                            <p className="rounded-md bg-muted/45 px-2 py-1 text-xs/relaxed text-card-foreground">
                              <span className="font-medium text-muted-foreground">应用场景：</span>
                              {tpl.scenarios}
                            </p>
                          ) : null}
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                          <div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
                            <span className="rounded-full bg-muted px-2 py-0.5">{tpl.category}</span>
                            {tpl.recommendedLibraries.slice(0, 2).map(lib => (
                              <span key={lib} className="rounded-full bg-secondary px-2 py-0.5 font-mono text-secondary-foreground">
                                {lib}
                              </span>
                            ))}
                          </div>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void applyTemplateToFigure(tpl)}
                            className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
                          >
                            <SparklesIcon className="size-3.5" aria-hidden />
                            {activeObjectId ? '套用到当前图表' : '生成并排版'}
                          </button>
                        </div>
                      </div>
                    </article>
                  ),
                }))}
              />
            </>
          ) : null}

          {catalogSection === 'palettes' ? (
            <div className="flex flex-col gap-3">
              <div className="overflow-hidden rounded-xl border border-border/70 bg-card p-2">
                <img
                  src="/werden/api/figure-studio/preview/palette_atlas.png"
                  alt="Werden-Science 32 套科研调色板总览图鉴"
                  loading="lazy"
                  className="block h-auto w-full rounded-md object-contain"
                />
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {filteredPalettes.map(pal => {
                  const selected = paletteId === pal.id
                  return (
                    <div
                      key={pal.id}
                      className={
                        selected
                          ? 'flex flex-col gap-2 rounded-xl border border-primary bg-card p-3'
                          : 'flex flex-col gap-2 rounded-xl border border-border/70 bg-card p-3'
                      }
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <PaletteIcon className="size-3.5 text-muted-foreground" aria-hidden />
                          <span className="font-mono text-xs font-semibold text-card-foreground">{pal.id}</span>
                        </div>
                        <span
                          className={
                            pal.cvdSafe === 'yes'
                              ? 'rounded-full bg-success/12 px-2 py-0.5 text-xs font-medium text-success'
                              : 'rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground'
                          }
                        >
                          {pal.cvdSafe === 'yes' ? 'CVD 安全' : PALETTE_KIND_LABEL[pal.kind]}
                        </span>
                      </div>
                      <div className="text-xs font-medium text-foreground">{pal.nameZh}</div>
                      <div className="flex h-5 w-full overflow-hidden rounded-md border border-border/50">
                        {pal.colors.map(swatchColor => (
                          <span
                            key={`${pal.id}-${swatchColor}`}
                            title={swatchColor}
                            style={{ backgroundColor: swatchColor }}
                            className="h-full flex-1"
                          />
                        ))}
                      </div>
                      <p className="text-xs/relaxed text-muted-foreground">{pal.useFor}</p>
                      <div className="flex items-center justify-between gap-2 pt-0.5 text-xs text-muted-foreground">
                        <span>{pal.license}</span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setPaletteId(pal.id)
                              setNotice(`已选定色板 ${pal.id}（${pal.nameZh}），套用图型模板时将自动写入脚本`)
                            }}
                            className={
                              selected
                                ? 'inline-flex cursor-pointer items-center gap-1 rounded bg-primary px-2 py-0.5 text-xs font-medium text-primary-foreground'
                                : 'inline-flex cursor-pointer items-center gap-1 rounded border border-border px-2 py-0.5 text-xs text-foreground hover:bg-accent'
                            }
                          >
                            {selected ? '已选定' : '设为当前色板'}
                          </button>
                          <button
                            type="button"
                            onClick={() => copyText(pal.colors.join(', '), `pal:${pal.id}`)}
                            className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
                          >
                            {copiedKey === `pal:${pal.id}` ? <CheckIcon className="size-3" /> : <CopyIcon className="size-3" />}
                            {copiedKey === `pal:${pal.id}` ? '已复制' : '复制色值'}
                          </button>
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          ) : null}

          {catalogSection === 'journals' ? (
            <div className="grid gap-2 sm:grid-cols-2">
              {filteredJournalLayouts.map(preset => (
                <div key={preset.id} className="flex flex-col gap-2 rounded-xl border border-border/70 bg-card p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-semibold text-card-foreground">{preset.id}</span>
                    <span className="rounded-full bg-muted px-2 py-0.5 font-mono text-xs text-muted-foreground">
                      {preset.widthMm}×{preset.heightMm} mm · {preset.nrows}×{preset.ncols}
                    </span>
                  </div>
                  <div className="text-xs font-medium text-foreground">{preset.name}</div>
                  <p className="text-xs/relaxed text-muted-foreground">{preset.summary}</p>
                  <div className="flex items-center justify-between gap-2 pt-0.5 text-xs text-muted-foreground">
                    <span>栏宽：{preset.column} · 角标：{preset.panelStyle}</span>
                    <button
                      type="button"
                      onClick={() => {
                        setJournalId(preset.journalId)
                        setOverrideSizeMm({ widthMm: preset.widthMm, heightMm: preset.heightMm })
                        setCatalogSection('templates')
                        setNotice(`已选定期刊版式 ${preset.name}（${preset.widthMm}×${preset.heightMm}mm），请选择图型一键套用`)
                      }}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-primary px-2 py-0.5 text-xs font-medium text-primary-foreground hover:opacity-90"
                    >
                      套用此版式尺寸
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : null}

          {catalogSection === 'ecosystem' ? (
            <div className="grid gap-2">
              {filteredRepos.map(repo => (
                <div key={repo.id} className="flex flex-col gap-1.5 rounded-xl border border-border/70 bg-card p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <a
                        href={repo.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-sm font-medium text-primary underline-offset-2 hover:underline"
                      >
                        {repo.name}
                      </a>
                      <span className="font-mono text-xs text-muted-foreground">★ {repo.stars.toLocaleString()}</span>
                    </div>
                    <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${LICENSE_BADGE_CLASS[repo.licenseClass]}`}>
                      {repo.license}
                    </span>
                  </div>
                  <p className="text-xs/relaxed text-card-foreground">{repo.summary}</p>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span className="font-mono">pip install {repo.pipPackage}</span>
                    <span>{repo.boundary}</span>
                  </div>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {activeTab === 'ai-config' ? (
        <div data-slot="figure-ai-config-tab" className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
          <div className="rounded-xl border border-border/70 bg-card p-3">
            <h3 className="text-sm font-semibold text-foreground">AI 科研概念生图通道（OpenAI Images 兼容）</h3>
            <p className="mt-1 text-xs text-muted-foreground">
              用于机理图、方法架构图与 Figure 1 概念底稿生成（支持 Hackstart / CPA Pool / 官方 /v1，自动按参考素材走 images/edits）。定量实测数据图仍严格走 Python 绑定数据。
            </p>
            <div className="mt-3 grid gap-2.5">
              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-foreground">生图接口地址（Base URL）</span>
                <input
                  type="url"
                  value={aiEndpointDraft}
                  onChange={e => setAiEndpointDraft(e.target.value)}
                  placeholder="https://ip2.hackstart.org/v1"
                  disabled={!real || aiSaving}
                  className="h-8 rounded-md border border-input bg-background px-2.5 text-xs text-foreground outline-none focus:border-ring"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-foreground">生图模型名称</span>
                <input
                  type="text"
                  value={aiModelDraft}
                  onChange={e => setAiModelDraft(e.target.value)}
                  placeholder="gpt-image-2.5-sunburst"
                  disabled={!real || aiSaving}
                  className="h-8 rounded-md border border-input bg-background px-2.5 text-xs text-foreground outline-none focus:border-ring"
                />
              </label>
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-foreground">图像生成 API Key</span>
                  <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                    {aiSettings?.imageGenApiKey?.configured
                      ? `已配置 ${aiSettings.imageGenApiKey.maskedHint ?? '••••••••'}`
                      : '未配置'}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={aiKeyDraft}
                    onChange={e => setAiKeyDraft(e.target.value)}
                    placeholder="输入生图密钥（仅存于宿主凭据库，不回显明文）"
                    disabled={!real || aiSaving}
                    className="h-8 flex-1 rounded-md border border-input bg-background px-2.5 text-xs text-foreground outline-none focus:border-ring"
                  />
                  <button
                    type="button"
                    disabled={!real || aiSaving || !aiKeyDraft.trim()}
                    onClick={() => void saveAiKey(aiKeyDraft)}
                    className="inline-flex h-8 cursor-pointer items-center rounded-md border border-border bg-background px-2.5 text-xs font-medium text-foreground hover:bg-accent disabled:opacity-50"
                  >
                    保存密钥
                  </button>
                  {aiSettings?.imageGenApiKey?.configured ? (
                    <button
                      type="button"
                      disabled={!real || aiSaving}
                      onClick={() => void saveAiKey(null)}
                      className="inline-flex h-8 cursor-pointer items-center rounded-md px-2 text-xs text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50"
                    >
                      清除
                    </button>
                  ) : null}
                </div>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-border/70 bg-card p-3">
            <h3 className="text-sm font-semibold text-foreground">分层 SVG 拆解引擎（Codex CLI → Astra）</h3>
            <p className="mt-1 text-xs text-muted-foreground">
              确认概念底稿后，派发 Codex CLI 调用 Astra 暴力拆解为 Tavotto 友好分层 SVG，并自动执行多轮 Playwright 渲染对照自查。
            </p>
            <div className="mt-3 grid gap-2.5">
              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-foreground">拆解模型名</span>
                <input
                  type="text"
                  value={vecModelDraft}
                  onChange={e => setVecModelDraft(e.target.value)}
                  placeholder="auto/gpt-6.3-astra"
                  disabled={!real || aiSaving}
                  className="h-8 rounded-md border border-input bg-background px-2.5 text-xs text-foreground outline-none focus:border-ring"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-foreground">推理档位（reasoning effort）</span>
                <select
                  value={vecEffortDraft}
                  onChange={e =>
                    setVecEffortDraft(e.target.value as 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'ultra')
                  }
                  disabled={!real || aiSaving}
                  className="h-8 max-w-56 rounded-md border border-input bg-background px-2 text-xs text-foreground outline-none focus:border-ring"
                >
                  <option value="low">low（快速）</option>
                  <option value="medium">medium（均衡）</option>
                  <option value="high">high（推荐）</option>
                  <option value="xhigh">xhigh（精细复刻）</option>
                  <option value="max">max（最高精度）</option>
                  <option value="ultra">ultra（极限精度）</option>
                </select>
              </label>
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={!real || aiSaving}
                  onClick={() => void saveAiPrefs()}
                  className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
                >
                  <CheckIcon className="size-3.5" aria-hidden />
                  {aiSaving ? '保存中…' : '保存模型与拆解配置'}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}

export const FigureObjectDetailPane = TavottoDetailPane
