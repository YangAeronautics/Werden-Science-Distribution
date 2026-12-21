"use client"

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangleIcon,
  CheckIcon,
  CopyIcon,
  ExternalLinkIcon,
  FolderOpenIcon,
  LayersIcon,
  PaletteIcon,
  PlayIcon,
  RefreshCwIcon,
  SearchIcon,
  SparklesIcon,
  SquareIcon,
} from 'lucide-react'
import { Masonry } from "../../../ui/masonry.tsx"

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
}

export interface PlotJournalDto {
  id: string
  label: string
  singleColMm: number
  doubleColMm: number
  baseFontPt: number
  dpi: number
}

export interface PlotPaletteDto {
  id: string
  nameZh: string
  kind: 'categorical_cvd' | 'categorical_journal' | 'categorical_vivid' | 'sequential' | 'diverging'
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
  templates: PlotTemplateDto[]
  palettes?: PlotPaletteDto[]
  ecosystem: PlotEcosystemRepoDto[]
}

export interface TavottoDetailPaneProps {
  real: boolean
  request: <T>(route: string, input?: Record<string, unknown>) => Promise<T>
  previewUrl?: (id: string) => string
  topicId?: string
  openStem?: string
}

export function buildTavottoTabId(openStem?: string): string {
  return openStem ? `figure-studio:tavotto:${openStem}` : 'figure-studio:tavotto'
}

export function extractOpenStemFromAddress(address?: string): string | undefined {
  if (!address || !address.startsWith('werden:tavotto/')) return undefined
  const rest = decodeURIComponent(address.slice('werden:tavotto/'.length)).trim()
  if (!rest || rest === 'workspace') return undefined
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
  categorical_vivid: '稳重与鲜明双基调',
  sequential: '感知均匀连续',
  diverging: '零点对称发散/周期',
}

export function TavottoDetailPane({ real, topicId, openStem, request, previewUrl }: TavottoDetailPaneProps) {
  const [subview, setSubview] = useState<'studio' | 'templates' | 'palettes' | 'ecosystem'>('studio')
  const [status, setStatus] = useState<FigureStudioStatusDto | null>(null)
  const [catalog, setCatalog] = useState<FigureStudioCatalogDto | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [iframeKey, setIframeKey] = useState(0)
  const [searchQuery, setSearchQuery] = useState('')
  const [templateKindFilter, setTemplateKindFilter] = useState<'all' | 'atomic' | 'composite'>('all')
  const [templateCategory, setTemplateCategory] = useState('全部')
  const [journalId, setJournalId] = useState('nature')
  const [copiedCmd, setCopiedCmd] = useState('')

  const startStudio = useCallback(
    async (opts: { restart?: boolean; stem?: string } = {}) => {
      if (!real) return
      setBusy(true)
      setError('')
      try {
        const next = await request<FigureStudioStatusDto>('figure-studio/start', {
          ...(topicId ? { topicId } : {}),
          ...(opts.stem ?? openStem ? { openStem: opts.stem ?? openStem } : {}),
          ...(opts.restart ? { restart: true } : {}),
        })
        setStatus(next)
        if (next.state === 'running' && next.embedUrl) {
          setIframeKey(k => k + 1)
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setBusy(false)
      }
    },
    [real, request, topicId, openStem],
  )

  const refreshStatus = useCallback(async () => {
    if (!real) return
    setBusy(true)
    setError('')
    try {
      const next = await request<FigureStudioStatusDto>('figure-studio/status')
      setStatus(next)
      if (next.available && next.installed && next.state === 'stopped') {
        await startStudio()
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }, [real, request, startStudio])

  const stopStudio = useCallback(async () => {
    if (!real) return
    setBusy(true)
    setError('')
    try {
      const next = await request<FigureStudioStatusDto>('figure-studio/stop', {})
      setStatus(next)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }, [real, request])

  const loadCatalog = useCallback(async () => {
    if (!real) return
    try {
      const next = await request<FigureStudioCatalogDto>('figure-studio/catalog')
      setCatalog(next)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [real, request])

  useEffect(() => {
    if (!real) return
    void refreshStatus()
    void loadCatalog()
  }, [real, refreshStatus, loadCatalog])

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

  const copyCommand = (cmd: string) => {
    const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : undefined
    if (!clipboard) return
    void clipboard.writeText(cmd).then(
      () => {
        setCopiedCmd(cmd)
        setTimeout(() => setCopiedCmd(current => (current === cmd ? '' : current)), 1800)
      },
      () => undefined,
    )
  }

  const scaffoldAndOpen = async (template: PlotTemplateDto) => {
    if (!real) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const filename = `fig_${template.id.replace(/\./g, '_')}.py`
      const created = await request<{ relativePath: string; stem: string }>('figure-studio/scaffold', {
        templateId: template.id,
        filename,
        journal: journalId,
        ...(topicId ? { topicId } : {}),
      })
      setNotice(`已生成 ${created.relativePath}，正在在 Tavotto 中打开…`)
      setSubview('studio')
      await startStudio({ restart: true, stem: created.stem })
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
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
          还不能打开 Tavotto 或挂载课题的 figures 目录。接通宿主桥接后再打开这一页。
        </p>
      </div>
    )
  }

  const running = status?.state === 'running' && Boolean(status.embedUrl)

  return (
    <div data-slot="tavotto-detail-pane" className="flex h-full min-h-0 w-full flex-col bg-background text-foreground">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border/60 bg-muted/30 px-2.5 py-1.5">
        <div role="tablist" aria-label="绘图工作室子视图" className="inline-flex flex-wrap items-center rounded-full bg-muted p-0.5">
          {(
            [
              { id: 'studio', label: 'Tavotto 画布' },
              { id: 'templates', label: `图型瀑布流 (${catalog?.templates.length ?? 0})` },
              { id: 'palettes', label: `调色板 (${catalog?.palettes?.length ?? 0})` },
              { id: 'ecosystem', label: `开源库 (${catalog?.ecosystem.length ?? 0})` },
            ] as const
          ).map(item => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={subview === item.id}
              onClick={() => setSubview(item.id)}
              className={
                subview === item.id
                  ? 'inline-flex h-6 cursor-pointer items-center rounded-full bg-background px-2.5 text-xs font-medium text-foreground shadow-2xs'
                  : 'inline-flex h-6 cursor-pointer items-center rounded-full px-2.5 text-xs text-muted-foreground hover:text-foreground'
              }
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1">
          {status?.version ? (
            <span className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-xs text-muted-foreground">
              v{status.version}
            </span>
          ) : null}
          {running ? (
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
              {busy ? '启动中…' : '启动 Tavotto'}
            </button>
          )}
        </div>
      </div>

      {status?.figuresDir ? (
        <div className="flex shrink-0 items-center gap-1.5 border-b border-border/40 bg-muted/15 px-3 py-1 text-xs text-muted-foreground">
          <FolderOpenIcon className="size-3.5 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1 truncate font-mono" title={status.figuresDir}>
            {status.figuresDir}
          </span>
          <span className="shrink-0">建议切到右上角「全宽」获得完整排版画布</span>
        </div>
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

      {subview === 'studio' ? (
        running && status?.embedUrl ? (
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
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-4 overflow-y-auto p-6">
            <div className="flex max-w-md flex-col items-center gap-3 rounded-xl border border-border/70 bg-card p-5 text-center">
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
                  {status?.reason || '点击上方「启动 Tavotto」即可在本页签内嵌打开完整画布与期刊预检面板。'}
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
                        onClick={() => copyCommand(cmd)}
                        className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
                      >
                        {copiedCmd === cmd ? <CheckIcon className="size-3" /> : <CopyIcon className="size-3" />}
                        {copiedCmd === cmd ? '已复制' : '复制'}
                      </button>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          </div>
        )
      ) : null}

      {subview === 'templates' ? (
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
          <div className="flex flex-wrap items-center gap-2">
            <label className="relative flex min-w-44 flex-1 items-center">
              <SearchIcon className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground" aria-hidden />
              <input
                type="search"
                value={searchQuery}
                onChange={e => setSearchQuery(e.currentTarget.value)}
                placeholder="搜通用图型或应用场景（云雨图 / SHAP / 环形柱 / 动力学 / 流场…）"
                className="h-8 w-full rounded-lg border border-border bg-background pr-3 pl-8 text-xs text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
              />
            </label>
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
                      ? 'h-7 cursor-pointer rounded-md bg-background px-2 font-medium text-foreground shadow-2xs'
                      : 'h-7 cursor-pointer rounded-md px-2 text-muted-foreground hover:text-foreground'
                  }
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
              期刊预设
              <select
                value={journalId}
                onChange={e => setJournalId(e.currentTarget.value)}
                className="h-8 rounded-lg border border-border bg-background px-2 text-xs text-foreground"
              >
                {(catalog?.journals ?? []).map(j => (
                  <option key={j.id} value={j.id}>
                    {j.label} ({j.singleColMm}mm)
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label="图型家族筛选">
            {templateCategories.map(cat => (
              <button
                key={cat}
                type="button"
                role="radio"
                aria-checked={templateCategory === cat}
                onClick={() => setTemplateCategory(cat)}
                className={
                  templateCategory === cat
                    ? 'inline-flex h-6 cursor-pointer items-center rounded-full bg-primary px-2.5 text-xs font-medium text-primary-foreground'
                    : 'inline-flex h-6 cursor-pointer items-center rounded-full bg-muted px-2.5 text-xs text-muted-foreground hover:text-foreground'
                }
              >
                {cat}
              </button>
            ))}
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
                      src={tpl.previewUrl ?? previewUrl?.(tpl.id)}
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
                        onClick={() => void scaffoldAndOpen(tpl)}
                        className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
                      >
                        <SparklesIcon className="size-3.5" aria-hidden />
                        生成并排版
                      </button>
                    </div>
                  </div>
                </article>
              ),
            }))}
          />
        </div>
      ) : null}

      {subview === 'palettes' ? (
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="relative flex min-w-44 flex-1 items-center">
              <SearchIcon className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground" aria-hidden />
              <input
                type="search"
                value={searchQuery}
                onChange={e => setSearchQuery(e.currentTarget.value)}
                placeholder="筛选 32 套科研调色板（okabe_ito / batlow / 莫兰迪 / 发散 / 色盲…）"
                className="h-8 w-full rounded-lg border border-border bg-background pr-3 pl-8 text-xs text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
              />
            </label>
          </div>

          <div className="overflow-hidden rounded-xl border border-border/70 bg-card p-2">
            <img
              src={previewUrl?.("palette_atlas")}
              alt="Werden-Science 32 套科研调色板总览图鉴"
              loading="lazy"
              className="block h-auto w-full rounded-md object-contain"
            />
          </div>

          <div className="grid gap-2 sm:grid-cols-2">
            {filteredPalettes.map(pal => (
              <div key={pal.id} className="flex flex-col gap-2 rounded-xl border border-border/70 bg-card p-3">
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
                  {pal.colors.map(hexValue => (
                    <span
                      key={`${pal.id}-${hexValue}`}
                      title={hexValue}
                      style={{ backgroundColor: hexValue }}
                      className="h-full flex-1"
                    />
                  ))}
                </div>
                <p className="text-xs/relaxed text-muted-foreground">{pal.useFor}</p>
                <div className="flex items-center justify-between gap-2 pt-0.5 text-xs text-muted-foreground">
                  <span>{pal.license}</span>
                  <button
                    type="button"
                    onClick={() => copyCommand(pal.colors.join(', '))}
                    className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
                  >
                    {copiedCmd === pal.colors.join(', ') ? <CheckIcon className="size-3" /> : <CopyIcon className="size-3" />}
                    {copiedCmd === pal.colors.join(', ') ? '已复制色值' : '复制 HEX'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {subview === 'ecosystem' ? (
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
          <label className="relative flex items-center">
            <SearchIcon className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground" aria-hidden />
            <input
              type="search"
              value={searchQuery}
              onChange={e => setSearchQuery(e.currentTarget.value)}
              placeholder="搜索 48 个 GitHub 开源与参考绘图项目（按名称、领域、协议）"
              className="h-8 w-full rounded-lg border border-border bg-background pr-3 pl-8 text-xs text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            />
          </label>
          <div className="grid gap-2">
            {filteredRepos.map(repo => (
              <div
                key={repo.id}
                className="flex flex-col gap-1.5 rounded-xl border border-border/70 bg-card p-3"
              >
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
        </div>
      ) : null}
    </div>
  )
}
