import { useEffect, useMemo, useState } from 'react'
import {
  AlertCircleIcon,
  ArrowUpRightIcon,
  CheckCircle2Icon,
  CheckIcon,
  ChevronDownIcon,
  CopyIcon,
  DatabaseIcon,
  HistoryIcon,
  LayoutGridIcon,
  MicroscopeIcon,
  RefreshCwIcon,
  SparklesIcon,
} from 'lucide-react'
import type { FigureDocument, ObjectAskRequest, ObjectDetail, ObjectDetailFile } from '@werden-science/dsh-contracts'
import { DocumentPreview } from '../registry/blocks/agent-ui/research-workbench/document-preview.tsx'
import { Badge } from '../registry/ui/badge.tsx'
import { Button } from '../registry/ui/button.tsx'
import { Carousel, CarouselItem } from '../registry/ui/carousel.tsx'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '../registry/ui/collapsible.tsx'
import { Popover, PopoverContent, PopoverTrigger } from '../registry/ui/popover.tsx'
import { snapshotReader } from './files.ts'
import {
  FALLBACK_JOURNAL_PRESETS,
  FALLBACK_PALETTE_PRESETS,
  FIGURE_ROLE_LABELS,
  FIGURE_SOURCE_KIND_LABELS,
  FIGURE_SUBTYPE_LABELS,
} from './figure.ts'
import type { ExtendedFigureCatalogDto } from '../object-detail-actions.ts'

function askBase(detail: ObjectDetail<'figure'>) {
  return {
    topicId: detail.topicId,
    objectId: detail.objectId,
    source: detail.source,
    ...(detail.source === 'version' ? { version: detail.version } : { draftRevision: detail.draftRevision }),
  }
}

function bindingAddress(sourceKind: FigureDocument['dataBindings'][number]['sourceKind'], sourceObjectId: string): string {
  switch (sourceKind) {
    case 'experiment_result_table':
      return `werden:experiment/${sourceObjectId}`
    case 'table':
      return `werden:table/${sourceObjectId}`
    case 'dataset':
      return `werden:dataset/${sourceObjectId}`
    case 'idea':
      return `werden:idea/${sourceObjectId}`
    case 'material_image':
      return `werden:material/${sourceObjectId}`
  }
}

function CheckRow({
  label,
  value,
  failed = false,
  action,
}: {
  readonly label: string
  readonly value: string
  readonly failed?: boolean
  readonly action?: React.ReactNode
}) {
  return (
    <div className="flex items-center justify-between gap-2 py-2.5 text-xs">
      <span className="inline-flex min-w-0 items-center gap-2 text-foreground">
        {failed ? (
          <AlertCircleIcon className="size-3.5 shrink-0 text-destructive" aria-hidden />
        ) : (
          <CheckCircle2Icon className="size-3.5 shrink-0 text-foreground/75" aria-hidden />
        )}
        <span className="truncate">{label}</span>
      </span>
      <span className="inline-flex shrink-0 items-center gap-1.5">
        <span
          className={
            failed
              ? 'font-mono font-medium whitespace-nowrap text-destructive tabular-nums'
              : 'font-mono whitespace-nowrap text-muted-foreground tabular-nums'
          }
        >
          {value}
        </span>
        {action}
      </span>
    </div>
  )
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

export interface Batch2FigurePanelProps {
  readonly detail: ObjectDetail<'figure'>
  readonly stageId: string
  readonly files: readonly ObjectDetailFile[]
  readonly catalog?: ExtendedFigureCatalogDto | null
  readonly studioUnavailableReason?: string
  readonly objectTitleMap?: ReadonlyMap<string, string>
  readonly onOpenObject?: (address: string, opts?: { newTab?: boolean }) => void
  readonly onEnterTavottoStudio?: (opts?: { initialSubview?: 'studio' | 'catalog'; initialCategory?: string }) => void
  readonly onAskFragment?: (request: ObjectAskRequest) => void
}

export function Batch2FigurePanel({
  detail,
  stageId,
  files,
  catalog,
  studioUnavailableReason,
  objectTitleMap,
  onOpenObject,
  onEnterTavottoStudio,
  onAskFragment,
}: Batch2FigurePanelProps) {
  const doc = detail.document
  const [slideIndex, setSlideIndex] = useState(0)
  const [captionOpen, setCaptionOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const [journalPop, setJournalPop] = useState(false)
  const [palettePop, setPalettePop] = useState(false)

  useEffect(() => {
    setSlideIndex(0)
    setCaptionOpen(false)
    setCopied(false)
  }, [detail.objectId, detail.version, detail.draftRevision])

  const imageFiles = useMemo(
    () => files.filter(f => f.format === 'svg' || f.format === 'image' || f.format === 'pdf'),
    [files],
  )
  const scriptFiles = useMemo(
    () => files.filter(f => f.format === 'code' || /\.(py|r)$/i.test(f.name)),
    [files],
  )

  if (!doc) return null

  const canMutate = detail.role === 'primary' && detail.source === 'draft'
  const canAsk = Boolean(onAskFragment && detail.role === 'primary')
  const isSkeleton = doc.dataBindingMode === 'placeholder_skeleton'
  const isMicroscopy = doc.renderMode === 'microscopy_panel'
  const isSchematic = doc.renderMode === 'schematic_svg' || doc.renderMode === 'ai_raster_to_svg'
  const stalePanelIds = new Set((doc.panels ?? []).filter(p => p.stale === true).map(p => p.panelId))
  const hasStale = Boolean(doc.upstreamStale || stalePanelIds.size > 0 || detail.staleReasons?.length)
  const preflight = doc.qualityAudit.preflight
  const visualSelfCheck = doc.qualityAudit.visualSelfCheck
  const imagingAudit = doc.qualityAudit.imagingComplianceAudit

  const figLabel = doc.slotLabel?.trim() || detail.title
  const subtypeLabel = FIGURE_SUBTYPE_LABELS[doc.renderMode]
  const roleLabel = FIGURE_ROLE_LABELS[doc.brief.rhetoricalRole] ?? '机理与数据论证'
  const sizeLabel = `${doc.declaredSizeMm.width} × ${doc.declaredSizeMm.height} mm`

  const journalOptions = catalog?.journalLayouts?.length
    ? catalog.journalLayouts.slice(0, 15).map(j => ({
        id: j.id,
        label: j.name,
        size: `${j.widthMm} × ${j.heightMm} mm`,
      }))
    : FALLBACK_JOURNAL_PRESETS.map(j => ({ id: j.id, label: j.label, size: j.size }))

  const activeJournal =
    journalOptions.find(j => j.id === doc.styling.journalPresetId) ??
    FALLBACK_JOURNAL_PRESETS.find(j => j.id === doc.styling.journalPresetId) ?? {
      id: doc.styling.journalPresetId,
      label: doc.styling.journalPresetId,
      size: sizeLabel,
    }

  const paletteOptions = catalog?.palettes?.length
    ? catalog.palettes.map(p => ({
        id: p.id,
        label: p.nameZh,
        note: p.useFor,
        colors: p.colors,
      }))
    : FALLBACK_PALETTE_PRESETS.map(p => ({
        id: p.id,
        label: p.label,
        note: p.note,
        colors: [] as readonly string[],
      }))

  const activePalette = paletteOptions.find(p => p.id === doc.styling.paletteId) ?? {
    id: doc.styling.paletteId,
    label: doc.styling.paletteId,
    note: doc.styling.inheritedSemanticColorCharterRef ? '继承论文语义色宪章' : '当前图表色板',
    colors: [] as readonly string[],
  }

  const captionFull = [doc.captionDraft.firstSentenceFinding, doc.captionDraft.detailsAndStats]
    .filter(Boolean)
    .join('\n')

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

  const copyCaption = () => {
    if (!captionFull.trim()) return
    void navigator.clipboard?.writeText(captionFull).catch(() => undefined)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1400)
  }

  const preflightFailed =
    preflight?.status === 'fail' ||
    imagingAudit?.status === 'fail' ||
    visualSelfCheck?.noTextOverlap === false ||
    visualSelfCheck?.honestAxisRange === false

  const preflightSummary = isSkeleton
    ? '未出图'
    : preflight?.status === 'pass' && !hasStale && imagingAudit?.status !== 'fail'
      ? '通过'
      : preflightFailed || hasStale
        ? (hasStale ? `${Math.max(1, stalePanelIds.size)} 处待刷新` : '未通过')
        : preflight?.status === 'warning' || imagingAudit?.status === 'warning'
          ? '有告警'
          : '待执行预检'

  /* ---------------------------- Tab 2: 子板与溯源 ---------------------------- */
  if (stageId === 'spec' || stageId === 'sources' || stageId === 'quality') {
    const panels = doc.panels ?? []
    return (
      <div data-slot="batch2-figure-spec" className="flex min-w-0 flex-col gap-5 text-xs">
        <section className="flex flex-col">
          <div className="flex items-center justify-between gap-2 border-b pb-2">
            <span className="font-medium text-muted-foreground">子板映射与数据源</span>
            <span className="font-mono text-muted-foreground tabular-nums">
              {panels.length > 0 ? `${panels.length} 子板` : `${doc.dataBindings.length} 绑定`}
            </span>
          </div>
          {panels.length > 0 ? (
            <div className="flex flex-col divide-y">
              {panels.map(panel => {
                const isStale = Boolean(panel.stale)
                const addr = panel.sourceKind && panel.sourceObjectId
                  ? bindingAddress(panel.sourceKind, panel.sourceObjectId)
                  : undefined
                return (
                  <div key={panel.panelId} className="flex items-start justify-between gap-2 py-2.5">
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <div className="flex items-center gap-1.5">
                        <span className="rounded-sm bg-muted px-1.5 py-0.5 font-mono font-semibold text-foreground">
                          {panel.panelId}
                        </span>
                        <span className="truncate font-medium text-foreground">{panel.label}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 font-mono text-muted-foreground">
                        {panel.templateId ? <span>{panel.templateId}</span> : null}
                        {panel.scaleBarMicrons !== undefined ? (
                          <span>比例尺 {panel.scaleBarMicrons} μm</span>
                        ) : null}
                        {panel.channelLabels?.length ? (
                          <span>通道：{panel.channelLabels.join(' / ')}</span>
                        ) : null}
                      </div>
                      <span className={isStale ? 'text-destructive' : 'text-muted-foreground'}>
                        {isStale
                          ? '上游数据已更新 · 待重绘同步'
                          : panel.sourceKind
                            ? `来源：${FIGURE_SOURCE_KIND_LABELS[panel.sourceKind]} · 已同步`
                            : '已同步'}
                      </span>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      {addr && onOpenObject ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          onClick={() => onOpenObject(addr, { newTab: true })}
                        >
                          查看上游
                          <ArrowUpRightIcon aria-hidden />
                        </Button>
                      ) : null}
                      {canMutate && onEnterTavottoStudio && !studioUnavailableReason ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          onClick={() => onEnterTavottoStudio({ initialSubview: 'catalog' })}
                        >
                          换图型
                        </Button>
                      ) : null}
                    </div>
                  </div>
                )
              })}
            </div>
          ) : doc.dataBindings.length > 0 ? (
            <div className="flex flex-col divide-y">
              {doc.dataBindings.map(binding => {
                const addr = bindingAddress(binding.sourceKind, binding.sourceObjectId)
                return (
                  <div key={binding.bindingId} className="flex items-center justify-between gap-2 py-2.5">
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <span className="font-medium text-foreground">
                        {FIGURE_SOURCE_KIND_LABELS[binding.sourceKind]} · {binding.bindingId}
                      </span>
                      <span className="truncate font-mono text-muted-foreground">
                        指纹 {binding.boundInputHash.slice(0, 12)}
                      </span>
                    </div>
                    {onOpenObject ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        onClick={() => onOpenObject(addr, { newTab: true })}
                      >
                        打开上游
                        <ArrowUpRightIcon aria-hidden />
                      </Button>
                    ) : null}
                  </div>
                )
              })}
            </div>
          ) : (
            <p className="py-3 text-muted-foreground">当前图件尚未登记上游数据绑定。</p>
          )}
        </section>

        <section className="flex flex-col">
          <div className="flex items-center justify-between gap-2 border-b pb-2">
            <span className="font-medium text-muted-foreground">生成规格与引用</span>
            <span className="text-muted-foreground">{subtypeLabel} · {roleLabel}</span>
          </div>
          <div className="flex flex-col divide-y">
            <MetaRow label="期刊规格" value={`${activeJournal.label} · ${sizeLabel}`} />
            {doc.styling.inheritedSemanticColorCharterRef ? (
              <MetaRow label="语义色宪章" value={doc.styling.inheritedSemanticColorCharterRef} mono />
            ) : (
              <MetaRow label="语义色板" value={activePalette.label} />
            )}
            <MetaRow
              label="入口脚本"
              value={scriptFiles.length > 0 ? scriptFiles.map(s => s.name).join(' · ') : (isSchematic ? '矢量分层画稿' : '尚未记录脚本')}
              mono={scriptFiles.length > 0}
            />
            {doc.brief.linkedManuscriptObjectId ? (
              <MetaRow
                label="下游手稿"
                value={
                  onOpenObject ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      onClick={() =>
                        onOpenObject(`werden:manuscript/${doc.brief.linkedManuscriptObjectId}`, { newTab: true })
                      }
                    >
                      打开关联手稿
                      <ArrowUpRightIcon aria-hidden />
                    </Button>
                  ) : (
                    doc.brief.linkedManuscriptObjectId
                  )
                }
              />
            ) : null}
          </div>
        </section>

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
                  {hasStale ? '存在上游数据过期标记' : preflight ? `预检状态：${preflightSummary}` : '等待预检'}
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

  /* ---------------------------- Tab 1: 图面与预检 ---------------------------- */
  const slides: Array<{
    readonly id: string
    readonly tag: string
    readonly label: string
    readonly stale: boolean
    readonly file?: ObjectDetailFile
    readonly rawPath?: string
  }> = []

  if (imageFiles.length > 0) {
    imageFiles.forEach((file, idx) => {
      const matchedPanel = doc.panels?.find(
        p => p.rawImagePath === file.name || file.name.toLowerCase().includes(p.panelId.toLowerCase()),
      )
      slides.push({
        id: file.address,
        tag: idx === 0 ? figLabel : `${figLabel}${matchedPanel?.panelId ?? idx}`,
        label: matchedPanel?.label ?? file.name,
        stale: Boolean(matchedPanel?.stale || (idx === 0 && hasStale)),
        file,
      })
    })
  } else if ((doc.panels?.length ?? 0) > 0) {
    for (const panel of doc.panels ?? []) {
      slides.push({
        id: panel.panelId,
        tag: `${figLabel}${panel.panelId}`,
        label: panel.label,
        stale: Boolean(panel.stale),
        ...(panel.rawImagePath ? { rawPath: panel.rawImagePath } : {}),
      })
    }
  }

  return (
    <div data-slot="batch2-figure-preview" className="flex min-w-0 flex-col gap-4">
      {/* 上游过期或预检阻断警示条 */}
      {hasStale ? (
        <div className="flex items-center justify-between gap-2 rounded-lg bg-destructive/10 px-3 py-2 text-xs">
          <span className="inline-flex min-w-0 items-center gap-1.5 text-destructive">
            <AlertCircleIcon className="size-3.5 shrink-0" aria-hidden />
            <span className="truncate">
              {stalePanelIds.size > 0
                ? `子板 ${[...stalePanelIds].join('、')} 上游数据已更新，当前图面待重绘同步`
                : '上游关联数据已更新，当前图面待重绘同步'}
            </span>
          </span>
          {canAsk ? (
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={() =>
                emitAsk(
                  'redraw',
                  `${figLabel} · 重绘同步`,
                  'redraw_figure',
                  `基于最新上游数据重绘 ${figLabel}，同步更新绑定指纹并复跑预检。`,
                )
              }
            >
              <RefreshCwIcon aria-hidden />
              重绘同步
            </Button>
          ) : null}
        </div>
      ) : null}

      {/* Zone 1: 占位骨架双车道空态 OR Carousel 图面轮播 */}
      {isSkeleton && slides.length === 0 ? (
        <div className="flex flex-col gap-3 rounded-lg border border-dashed bg-muted/20 p-4 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="rounded-sm bg-muted px-1.5 py-0.5 font-mono font-semibold text-foreground">
              {figLabel}
            </span>
            <span className="rounded-sm bg-destructive/10 px-1.5 py-0.5 font-medium text-destructive">
              未出图 · 占位骨架
            </span>
          </div>
          <p className="text-sm font-semibold leading-snug text-foreground">
            {doc.brief.singleClaim || detail.title}
          </p>
          <p className="leading-relaxed text-muted-foreground">
            当前尚未生成图面资产。可先绑定课题内的数据表/实验结果，或直接从概念示意/拼版模板起步。
          </p>
          <div className="grid grid-cols-2 gap-2 pt-1">
            <Button
              type="button"
              size="xs"
              disabled={!canAsk}
              onClick={() =>
                emitAsk(
                  'bind-data',
                  `${figLabel} · 绑定数据源`,
                  'redraw_figure',
                  `为 ${figLabel} 绑定当前课题中的表格数据或实验结果，确定主对照与置信区间口径后再出图。`,
                )
              }
            >
              <DatabaseIcon aria-hidden />
              绑定数据源
            </Button>
            {canMutate && onEnterTavottoStudio && !studioUnavailableReason ? (
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={() => onEnterTavottoStudio({ initialSubview: 'catalog' })}
              >
                <LayoutGridIcon aria-hidden />
                概念/拼版起步
              </Button>
            ) : (
              <Button
                type="button"
                variant="outline"
                size="xs"
                disabled={!canAsk}
                title={studioUnavailableReason || undefined}
                onClick={() =>
                  emitAsk(
                    'concept-start',
                    `${figLabel} · 概念/拼版起步`,
                    'spawn_figure',
                    `按「${roleLabel}」为 ${figLabel} 规划版面结构与图文骨架，并准备初始绘图或拼版。`,
                  )
                }
              >
                <SparklesIcon aria-hidden />
                概念/拼版起步
              </Button>
            )}
          </div>
        </div>
      ) : slides.length > 0 ? (
        <Carousel
          aria-label={`${figLabel} 图面与子板轮播`}
          showArrows={slides.length > 1}
          showDots={slides.length > 1}
          gap={12}
          index={slideIndex}
          onIndexChange={setSlideIndex}
        >
          {slides.map(slide => (
            <CarouselItem key={slide.id}>
              <div className="flex flex-col gap-2.5 rounded-lg bg-muted/35 p-3">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="rounded-sm bg-card px-1.5 py-0.5 font-mono font-semibold text-foreground">
                      {slide.tag}
                    </span>
                    <span className="truncate font-medium text-foreground">{slide.label}</span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {slide.stale ? <Badge variant="destructive">待刷新</Badge> : null}
                    <span className="font-mono text-muted-foreground tabular-nums">{sizeLabel}</span>
                  </div>
                </div>
                {slide.file ? (
                  (slide.file.format === 'svg' && slide.file.text) || (slide.file.format === 'image' && slide.file.base64) ? (
                    <div className="flex min-h-48 max-h-72 min-w-0 items-center justify-center overflow-hidden rounded-md bg-background p-2">
                      <img
                        src={
                          slide.file.format === 'svg' && slide.file.text
                            ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(slide.file.text)}`
                            : `data:${/\.jpe?g$/i.test(slide.file.name) ? 'image/jpeg' : /\.webp$/i.test(slide.file.name) ? 'image/webp' : 'image/png'};base64,${slide.file.base64 ?? ''}`
                        }
                        alt={`${slide.tag} ${slide.label}`}
                        className="max-h-64 max-w-full object-contain"
                      />
                    </div>
                  ) : (
                    <div className="flex h-64 min-w-0 flex-col overflow-hidden rounded-md bg-background">
                      <DocumentPreview address={slide.file.address} reader={snapshotReader(slide.file)} />
                    </div>
                  )
                ) : (
                  <div className="flex flex-col items-center justify-center gap-1.5 rounded-md border border-dashed bg-background/60 px-4 py-8 text-center text-xs text-muted-foreground">
                    <span>{slide.label}</span>
                    {slide.rawPath ? <span className="font-mono">{slide.rawPath}</span> : null}
                    <span>当前版本未附带独立子板图像文件</span>
                  </div>
                )}
              </div>
            </CarouselItem>
          ))}
        </Carousel>
      ) : (
        <div className="flex flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed bg-muted/20 px-4 py-6 text-center text-xs text-muted-foreground">
          <span>当前图件尚未产出可预览的矢量或图像文件</span>
          <span>可进入 Tavotto 精修或插入 @引用 指令生成图稿</span>
        </div>
      )}

      {/* Zone 2: 核心论点 + 可折叠图注草稿 + dataBindings @引用标签 */}
      <div className="flex flex-col gap-2 text-xs">
        <p className="text-sm font-semibold leading-snug text-foreground">
          {doc.brief.singleClaim || detail.title}
        </p>
        <Collapsible open={captionOpen} onOpenChange={setCaptionOpen}>
          <div className="flex items-center justify-between gap-2">
            <CollapsibleTrigger asChild>
              <Button type="button" variant="ghost" size="xs">
                {captionOpen ? '收起图注草稿' : '展开图注草稿'}
                <ChevronDownIcon aria-hidden />
              </Button>
            </CollapsibleTrigger>
            <div className="flex shrink-0 items-center gap-1">
              <Button type="button" variant="ghost" size="xs" disabled={!captionFull.trim()} onClick={copyCaption}>
                {copied ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}
                {copied ? '已复制' : '复制'}
              </Button>
              {canAsk ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={() =>
                    emitAsk(
                      'caption',
                      `${figLabel} · 带入手稿`,
                      'insert_into_manuscript',
                      `将 ${figLabel} 及其图注草稿同步插入论文手稿的对应章节。`,
                    )
                  }
                >
                  带入手稿
                </Button>
              ) : null}
            </div>
          </div>
          <CollapsibleContent className="mt-1.5 rounded-md bg-muted/35 p-2.5 leading-relaxed text-muted-foreground">
            {captionFull.trim() ? captionFull : '尚未撰写图注草稿。'}
          </CollapsibleContent>
        </Collapsible>

        {doc.dataBindings.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            <span className="text-muted-foreground">绑定来源：</span>
            {doc.dataBindings.map(binding => {
              const kindLabel = FIGURE_SOURCE_KIND_LABELS[binding.sourceKind]
              const resolvedName = objectTitleMap?.get(binding.sourceObjectId)
              const bindingLabel = resolvedName ?? binding.resultTableId ?? binding.bindingId
              return (
                <button
                  key={binding.bindingId}
                  type="button"
                  onClick={() => {
                    if (onOpenObject) {
                      onOpenObject(bindingAddress(binding.sourceKind, binding.sourceObjectId), { newTab: true })
                    } else if (canAsk) {
                      emitAsk(
                        `binding-${binding.bindingId}`,
                        `${figLabel} · ${bindingLabel}`,
                        'ask',
                        `核对 ${figLabel} 中绑定 ${bindingLabel}（${kindLabel}）的口径与最新数值。`,
                      )
                    }
                  }}
                  className="inline-flex max-w-full cursor-pointer items-center gap-1 rounded-sm bg-muted px-1.5 py-0.5 text-foreground transition-colors hover:bg-accent"
                >
                  <span className="truncate font-medium">{bindingLabel}</span>
                  <ArrowUpRightIcon className="size-3 shrink-0 text-muted-foreground" aria-hidden />
                </button>
              )
            })}
          </div>
        ) : null}
      </div>

      {/* Zone 3: 3 栏规格与轻量预设切换 */}
      <div className="grid grid-cols-3 divide-x border-y text-xs">
        <div className="flex min-w-0 flex-col gap-0.5 py-2.5 pr-2">
          <span className="text-muted-foreground">期刊画幅</span>
          <Popover open={journalPop} onOpenChange={setJournalPop}>
            <PopoverTrigger asChild>
              <button
                type="button"
                disabled={!canAsk}
                className="inline-flex min-w-0 cursor-pointer items-center gap-0.5 text-left font-semibold text-foreground transition-colors hover:text-primary disabled:cursor-default"
              >
                <span className="truncate">{activeJournal.label}</span>
                {canAsk ? <ChevronDownIcon className="size-3 shrink-0 text-muted-foreground" aria-hidden /> : null}
              </button>
            </PopoverTrigger>
            <PopoverContent align="start">
              <div className="flex max-h-60 w-56 flex-col gap-1 overflow-y-auto text-xs">
                {journalOptions.map(preset => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => {
                      setJournalPop(false)
                      emitAsk(
                        `layout-${preset.id}`,
                        `${figLabel} · 切换画幅 ${preset.label}`,
                        'switch_layout',
                        `按「${preset.label}（${preset.size}）」重绘 ${figLabel}，并复跑出版预检。`,
                      )
                    }}
                    className="flex cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-muted"
                  >
                    <span className="truncate font-medium text-foreground">{preset.label}</span>
                    <span className="shrink-0 font-mono text-muted-foreground tabular-nums">{preset.size}</span>
                  </button>
                ))}
              </div>
            </PopoverContent>
          </Popover>
        </div>

        <div className="flex min-w-0 flex-col gap-0.5 px-2.5 py-2.5">
          <span className="text-muted-foreground">色板宪章</span>
          <Popover open={palettePop} onOpenChange={setPalettePop}>
            <PopoverTrigger asChild>
              <button
                type="button"
                disabled={!canAsk}
                className="inline-flex min-w-0 cursor-pointer items-center gap-0.5 text-left font-semibold text-foreground transition-colors hover:text-primary disabled:cursor-default"
              >
                <span className="truncate">{activePalette.label}</span>
                {canAsk ? <ChevronDownIcon className="size-3 shrink-0 text-muted-foreground" aria-hidden /> : null}
              </button>
            </PopoverTrigger>
            <PopoverContent align="center">
              <div className="flex max-h-64 w-60 flex-col gap-1 overflow-y-auto text-xs">
                {paletteOptions.map(pal => (
                  <button
                    key={pal.id}
                    type="button"
                    onClick={() => {
                      setPalettePop(false)
                      emitAsk(
                        `palette-${pal.id}`,
                        `${figLabel} · 换色板 ${pal.label}`,
                        'switch_palette',
                        `将 ${figLabel} 切换至「${pal.label}」，保持语义色一致并复查色盲安全。`,
                      )
                    }}
                    className="flex cursor-pointer flex-col gap-1 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-muted"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-foreground">{pal.label}</span>
                      {pal.colors.length > 0 ? (
                        <span className="inline-flex h-2.5 w-10 overflow-hidden rounded-sm border border-border/50">
                          {pal.colors.slice(0, 5).map(c => (
                            <span key={c} style={{ backgroundColor: c }} className="h-full flex-1" />
                          ))}
                        </span>
                      ) : null}
                    </div>
                    <span className="truncate text-muted-foreground">{pal.note}</span>
                  </button>
                ))}
              </div>
            </PopoverContent>
          </Popover>
        </div>

        <div className="flex min-w-0 flex-col gap-0.5 py-2.5 pl-2.5">
          <span className="text-muted-foreground">出版预检</span>
          <span
            className={
              preflightFailed || hasStale
                ? 'truncate font-semibold text-destructive tabular-nums'
                : 'truncate font-semibold text-foreground tabular-nums'
            }
          >
            {preflightSummary}
          </span>
        </div>
      </div>

      {/* Zone 4: 实拍图像拼版合规检查轨（仅 microscopy_panel） */}
      {isMicroscopy ? (
        <div className="flex flex-col divide-y">
          <div className="flex items-center justify-between gap-2 pb-1.5 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <MicroscopeIcon className="size-3.5" aria-hidden />
              <span>图像合规检查</span>
            </span>
            {imagingAudit?.auditedAt ? (
              <span className="font-mono tabular-nums">{imagingAudit.auditedAt}</span>
            ) : null}
          </div>
          <CheckRow
            label="比例尺与标定完整"
            value={
              (doc.panels ?? []).some(p => p.scaleBarMicrons !== undefined)
                ? (doc.panels ?? [])
                    .filter(p => p.scaleBarMicrons !== undefined)
                    .map(p => `${p.panelId}: ${p.scaleBarMicrons} μm`)
                    .join(' · ')
                : imagingAudit?.scaleBarPresent
                  ? '已标定'
                  : '未标注比例尺'
            }
            failed={imagingAudit?.scaleBarPresent === false}
          />
          <CheckRow
            label="导出分辨率（≥ 300 DPI）"
            value={imagingAudit?.minDpiOk === undefined ? '待核验' : imagingAudit.minDpiOk ? '达标' : '分辨率不足'}
            failed={imagingAudit?.minDpiOk === false}
          />
          <CheckRow
            label="原图未篡改与无非线性拉伸"
            value={
              imagingAudit?.rawUneditedAttached === false || imagingAudit?.noNonlinearContrast === false
                ? '异常'
                : imagingAudit?.rawUneditedAttached && imagingAudit?.noNonlinearContrast
                  ? '已核实'
                  : '待核验'
            }
            failed={imagingAudit?.rawUneditedAttached === false || imagingAudit?.noNonlinearContrast === false}
          />
          {(doc.panels ?? []).some(p => p.channelLabels?.length) ? (
            <CheckRow
              label="成像通道标签"
              value={(doc.panels ?? []).flatMap(p => p.channelLabels ?? []).join(' / ')}
            />
          ) : null}
        </div>
      ) : null}

      {/* Zone 4b: 出版预检轨 */}
      <div className="flex flex-col divide-y">
        {preflight ? (
          <>
            <CheckRow
              label="色盲与灰度安全"
              value={preflight.cvdGrade === 'pass' ? '通过' : preflight.cvdGrade === 'warning' ? '告警' : '未通过'}
              failed={preflight.cvdGrade === 'fail'}
            />
            <CheckRow
              label={`物理画幅与字号（误差 ${preflight.sizeErrorMm} mm）`}
              value={`≥ ${preflight.minFontPt} pt · ${preflight.fontType42 ? 'Type 42' : '非矢量字体'}`}
              failed={!preflight.fontType42 || preflight.status === 'fail'}
            />
          </>
        ) : !isMicroscopy ? (
          <CheckRow
            label="出版预检（画幅 / 字号 / 色盲安全）"
            value={isSkeleton ? '需先生成图稿' : '尚未执行'}
          />
        ) : null}
        {visualSelfCheck ? (
          <CheckRow
            label="视觉自检（无遮挡 / 坐标诚实）"
            value={visualSelfCheck.noTextOverlap && visualSelfCheck.honestAxisRange ? '已核查' : '待修'}
            failed={!visualSelfCheck.noTextOverlap || !visualSelfCheck.honestAxisRange}
          />
        ) : null}
        <CheckRow
          label={hasStale ? '上游数据源新鲜度' : `${Math.max(1, doc.panels?.length ?? doc.dataBindings.length)} 项来源绑定状态`}
          value={hasStale ? '有上游更新' : '全部同步'}
          failed={hasStale}
        />
      </div>

      {/* Zone 5: 动作底栏 */}
      <div className="grid grid-cols-2 gap-2 border-t pt-3">
        {hasStale ? (
          <Button
            type="button"
            size="xs"
            disabled={!canAsk}
            onClick={() =>
              emitAsk(
                'redraw-footer',
                `${figLabel} · 重绘同步`,
                'redraw_figure',
                `基于最新上游数据重绘 ${figLabel}，同步更新绑定指纹并复跑预检。`,
              )
            }
          >
            <RefreshCwIcon aria-hidden />
            重绘同步
          </Button>
        ) : (
          <Button
            type="button"
            size="xs"
            disabled={!canAsk}
            onClick={() =>
              emitAsk(
                'export-vector',
                `${figLabel} · 导出矢量终稿`,
                'ask',
                `核查 ${figLabel} 预检与尺寸精度后导出出版级矢量 SVG 与 PDF。`,
              )
            }
          >
            导出矢量 / 复跑预检
          </Button>
        )}
        <Button
          type="button"
          variant="outline"
          size="xs"
          disabled={!canMutate || !onEnterTavottoStudio || Boolean(studioUnavailableReason)}
          title={
            !canMutate
              ? '仅主课题当前稿支持 Tavotto 精修'
              : studioUnavailableReason || '打开 Tavotto 矢量精修工作台'
          }
          onClick={() => onEnterTavottoStudio?.({ initialSubview: 'studio' })}
        >
          {canMutate ? 'Tavotto 精修' : '只读快照'}
        </Button>
      </div>
      {canMutate && studioUnavailableReason ? (
        <p className="text-xs text-muted-foreground">{studioUnavailableReason}</p>
      ) : null}
    </div>
  )
}
