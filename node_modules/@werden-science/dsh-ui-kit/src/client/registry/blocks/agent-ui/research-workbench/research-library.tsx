"use client"

import * as React from "react"
import {
  BookOpenIcon,
  CheckSquareIcon,
  ChevronDownIcon,
  CopyPlusIcon,
  PanelRightOpenIcon,
  PinIcon,
  PlusIcon,
  RotateCcwIcon,
  SearchIcon,
  SparklesIcon,
  SquareIcon,
  UploadIcon,
  XIcon,
} from "lucide-react"

import { libraryViews, type LibraryView } from "./library-contract.ts"
import { DerivedLibrary } from "./derived-library.tsx"
import { IngestStatusPill } from "./ingest-queue.tsx"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../../ui/select.tsx"
import { Skeleton } from "../../../ui/skeleton.tsx"
import { cn } from "../../../lib/utils.ts"
import { Button } from "../../../ui/button.tsx"
import { PaperTable, type PaperTableItem } from "../../../ui/paper-table.tsx"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "../../../ui/empty.tsx"
import { Masonry } from "../../../ui/masonry.tsx"
import { ExperimentLibraryPanel } from "./experiment-library-panel.tsx"
import { PaperPdfStage } from "./paper-pdf-stage.tsx"
import {
  FIGURE_PURPOSE_GROUPS_UI,
  formatMaterialCardMeta,
  formatMaterialCardTitle,
  MATERIAL_VIEW_MODES,
  matchesMaterialViewMode,
  PAPER_TYPE_OPTIONS,
} from "./figure-library-helpers.ts"
import {
  collectMaterialFilterFacets,
  DEFAULT_MATERIAL_SCAN_FILTERS,
  filterMaterialsV3,
  hasActiveMaterialScanFilters,
  type MaterialScanFilterState,
} from "./library-filters.ts"
import {
  ResearchFigureCompareView,
  ResearchFigureLightbox,
} from "./figure-lightbox.tsx"
import { LibraryAutoOrganizeBar } from "./library-auto-organize-bar.tsx"
import { PaperReaderPanel } from "./paper-reader-panel.tsx"
import type {
  ResearchCustomPurposeTagRecord,
  ResearchFigurePurposeL1,
  ResearchLibraryProps,
  ResearchMaterial,
  ResearchMaterialViewMode,
  ResearchPaper,
  ResearchPaperStage,
  ResearchPaperType,
  ResearchRetrieval,
} from "./research-types.ts"

type MaterialFilter = "all" | ResearchMaterial["kind"]

function matchesMaterialFilter(material: ResearchMaterial, filter: MaterialFilter): boolean {
  if (filter === "all" || material.kind === filter) return true
  return filter === "method" && (
    (material.kind === "figure" && (material.figureTaxonomy === "architecture" || material.purposePrimary?.l1 === "method_system")) ||
    (material.kind === "table" && material.figureTaxonomy === "method_table")
  )
}

const FILTERS: { key: MaterialFilter; label: string }[] = [
  { key: "all", label: "全部" },
  { key: "figure", label: "图" },
  { key: "table", label: "表" },
  { key: "method", label: "方法" },
]

function retrievalModeLabel(mode: ResearchRetrieval["mode"]): string {
  switch (mode) {
    case "keyword":
      return "关键词检索"
    case "semantic":
      return "语义检索"
    case "image":
      return "图像检索"
    default: {
      const unreachable: never = mode
      return unreachable
    }
  }
}

function paperTableItem(paper: ResearchPaper): PaperTableItem {
  const base = {
    id: paper.id,
    title: paper.title,
    authors: paper.authors,
    journal: paper.venue,
    year: paper.year ?? "",
  }
  switch (paper.stage) {
    case "ready":
      return { ...base, fullText: "md", hasMd: true, hasPdf: true }
    case "needs-parse":
      return { ...base, fullText: "pdf", hasPdf: true }
    case "needs-fulltext":
      return { ...base, fullText: "none" }
    default: {
      const unreachable: never = paper.stage
      return unreachable
    }
  }
}

function MaterialPreview({ material, failed = false, showCaption = false }: { material: ResearchMaterial; failed?: boolean; showCaption?: boolean }) {
  const [failedSrc, setFailedSrc] = React.useState<string>()
  if (!failed && material.imageSrc?.trim() && failedSrc !== material.imageSrc) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={material.imageSrc}
        alt={material.title}
        onError={() => setFailedSrc(material.imageSrc)}
        className="block max-h-full max-w-full h-auto w-auto object-contain"
      />
    )
  }

  const table = material.kind === "table"
  return (
    <span data-slot={table ? "table-image-missing" : "figure-image-missing"}
      className="flex min-h-28 w-full flex-col items-center justify-center gap-1 p-3 text-center text-xs text-muted-foreground">
      <strong className="font-medium text-foreground">{table ? "表格原图" : "原图"}{material.imageSrc?.trim() ? "加载失败" : "不可用"}</strong>
      {showCaption && <span className="line-clamp-2 leading-relaxed">{material.captionZh?.trim() || material.caption.trim() || "查看图表详情"}</span>}
    </span>
  )
}

export function ResearchLibrary({
  materials,
  papers = [],
  libraryData: providedLibrary,
  onModels,
  glossaryTerms = [],
  experiments = [],
  experimentLandscape,
  textMaterials = [],
  topics = [],
  activeTopicId,
  activePaperId: controlledPaperId,
  onActivePaperChange,
  retrieval,
  view: controlledView,
  onViewChange,
  materialViewMode: controlledMode,
  onMaterialViewModeChange,
  hideViewSwitch = false,
  detailOpen = false,
  onOpenDetail,
  onOpenMaterial,
  onOpenPaper,
  onImitate,
  onPin,
  onImport,
  onUpdateMaterial,
  onUpdateFigureV3,
  onAdoptCandidate,
  onReEnrichMaterial,
  onResolveGlossaryTerm,
  onDefineGlossaryTerm,
  onAskMaterialQuestion,
  onLoadPaperDialogue,
  onSendPaperDialogue,
  onDistillMaterialQa,
  onCompareWithAi,
  onAttachToPpt,
  onLoadPaperReader,
  onLoadPaperPdf,
  onCuratePaperText,
  onSelectSentence,
  onCreateExperiment,
  onUpdateExperimentTags,
  onCompareExperiments,
  experimentV2Compare,
  experimentV2Recipes,
  onCompareExperimentsV2,
  autoOrganize,
  onTriggerAutoOrganize,
  customPurposeTags = [],
  onAddCustomPurposeTag,
  upgradeStatus,
  onUpgradeLegacyPapers,
  onOpenWritingPanel,
  className,
}: ResearchLibraryProps) {
  const libraryData = providedLibrary ?? {}
  const [internalView, setInternalView] = React.useState<LibraryView>("papers")
  const view = controlledView ?? internalView
  const setView = (next: LibraryView) => {
    if (controlledView === undefined) setInternalView(next)
    onViewChange?.(next)
  }

  const [internalPaperId, setInternalPaperId] = React.useState<string | undefined>(undefined)
  const isControlledPaper = onActivePaperChange !== undefined
  const selectedPaperId = isControlledPaper ? controlledPaperId : internalPaperId
  const setSelectedPaperId = (next: string | undefined) => {
    if (!isControlledPaper) setInternalPaperId(next)
    onActivePaperChange?.(next)
  }

  const [internalMode, setInternalMode] = React.useState<ResearchMaterialViewMode>("overview")
  const mode = controlledMode ?? internalMode
  const setMode = (next: ResearchMaterialViewMode) => {
    if (controlledMode === undefined) setInternalMode(next)
    onMaterialViewModeChange?.(next)
  }

  const [localPatches, setLocalPatches] = React.useState<Record<string, Partial<ResearchMaterial>>>({})
  const mergedMaterials = React.useMemo(
    () => materials.map((m) => (localPatches[m.id] ? { ...m, ...localPatches[m.id] } : m)),
    [materials, localPatches]
  )
  const applyMaterialPatch = (materialId: string, patch: Partial<ResearchMaterial> & { topicId?: string }) => {
    setLocalPatches((prev) => ({ ...prev, [materialId]: { ...prev[materialId], ...patch } }))
    onUpdateMaterial?.(materialId, patch)
  }
  const handleReEnrichWithPatchReset = onReEnrichMaterial
    ? async (materialId: string) => {
        await onReEnrichMaterial(materialId)
        setLocalPatches((prev) => {
          const existing = prev[materialId]
          if (!existing) return prev
          const rest = { ...existing }
          delete rest.summaryTagZh
          delete rest.title
          delete rest.captionZh
          delete rest.deepExplanation
          delete rest.tableNotes
          delete rest.ocrBlocks
          return { ...prev, [materialId]: rest }
        })
      }
    : undefined
  const activeTopicTitle = topics.find((t) => t.id === activeTopicId)?.title
  const selectedPaper = selectedPaperId ? papers.find((p) => p.id === selectedPaperId) : undefined
  const [paperSurface, setPaperSurface] = React.useState<"sentences" | "pdf">("sentences")
  const [pdfOrigin, setPdfOrigin] = React.useState<ResearchMaterial>()
  React.useEffect(() => {
    if (selectedPaperId === undefined) setPaperSurface("sentences")
  }, [selectedPaperId])
  const openSentences = (paperId: string) => {
    setPaperSurface("sentences")
    setSelectedPaperId(paperId)
    onOpenPaper?.(paperId)
  }
  const openPdf = (paperId: string, origin?: ResearchMaterial) => {
    setPdfOrigin(origin)
    setPaperSurface("pdf")
    setSelectedPaperId(paperId)
  }

  const [queries, setQueries] = React.useState<Partial<Record<LibraryView, string>>>({})
  const query = queries[view] ?? ""
  const setQuery = (value: string) => {
    setQueries(previous => ({ ...previous, [view]: value }))
    libraryData.onSearch?.(view, value)
  }
  const [section, setSection] = React.useState("")
  const [intent, setIntent] = React.useState("")
  const [filter, setFilter] = React.useState<MaterialFilter>("all")
  const [scanFilters, setScanFilters] = React.useState<MaterialScanFilterState>(DEFAULT_MATERIAL_SCAN_FILTERS)
  const [advancedOpen, setAdvancedOpen] = React.useState(false)
  const [localCustomTags, setLocalCustomTags] = React.useState<ResearchCustomPurposeTagRecord[]>([])
  const [newPurposeL2, setNewPurposeL2] = React.useState("")
  const [upgradingLegacy, setUpgradingLegacy] = React.useState(false)
  const [includeSurveyFigures, setIncludeSurveyFigures] = React.useState(false)
  const [compareIds, setCompareIds] = React.useState<string[]>([])
  const [comparing, setComparing] = React.useState(false)
  const [lightboxId, setLightboxId] = React.useState<string | null>(null)
  const [paperFilter, setPaperFilter] = React.useState<"all" | ResearchPaperStage>("all")

  const mergedCustomPurposeTags = React.useMemo(() => {
    const byKey = new Map<string, ResearchCustomPurposeTagRecord>()
    for (const tag of [...customPurposeTags, ...localCustomTags]) {
      byKey.set(`${tag.l1}::${tag.l2}`, tag)
    }
    return [...byKey.values()]
  }, [customPurposeTags, localCustomTags])

  const papersById = React.useMemo(() => new Map(papers.map((p) => [p.id, p])), [papers])
  const facets = React.useMemo(
    () => collectMaterialFilterFacets(mergedMaterials, papers),
    [mergedMaterials, papers]
  )
  const legacyPendingCount = React.useMemo(() => {
    if (upgradeStatus) {
      return (upgradeStatus.pendingPaperIds?.length ?? 0) || ((upgradeStatus.legacyPaperCount ?? 0) + (upgradeStatus.legacyFigureCount ?? 0))
    }
    const pendingPaperIds = new Set<string>()
    for (const p of papers) {
      if (p.migrationStatus === "legacy_pending") pendingPaperIds.add(p.id)
    }
    for (const m of mergedMaterials) {
      if (m.migrationStatus === "legacy_pending") pendingPaperIds.add(m.paperId ?? m.id)
    }
    return pendingPaperIds.size
  }, [upgradeStatus, papers, mergedMaterials])

  const degradedReason = retrieval.degraded
    ? (retrieval.reason?.replace("DigUp 未就绪，使用关键词检索", "语义检索暂不可用，当前按关键词搜索") ?? "检索已降级，当前结果可能不完整")
    : ""
  const [feedback, setFeedback] = React.useState("")
  const [addingPurpose, setAddingPurpose] = React.useState(false)

  const allManualTags = React.useMemo(() => {
    const set = new Set<string>()
    for (const item of mergedMaterials) {
      for (const t of item.manualTags ?? []) if (t.trim()) set.add(t.trim())
    }
    return [...set]
  }, [mergedMaterials])

  const recentSurveys = React.useMemo(
    () => papers.filter((p) => p.paperType === "survey" || /survey|综述|review/i.test(p.title)),
    [papers]
  )

  const needle = libraryData.onSearch ? "" : query.trim().toLowerCase()
  const standard = React.useMemo(() => filterMaterialsV3(
    mergedMaterials, DEFAULT_MATERIAL_SCAN_FILTERS, papersById, needle
  ), [mergedMaterials, papersById, needle])
  const custom = React.useMemo(() => filterMaterialsV3(
    mergedMaterials, scanFilters, papersById, needle
  ), [mergedMaterials, scanFilters, papersById, needle])
  function rowsFor(target: ResearchMaterialViewMode, kind: MaterialFilter) {
    const rows = target === "custom" ? custom : standard
    return rows.filter(item => {
      if (target === "compare" && compareIds.includes(item.id)) return false
      return matchesMaterialViewMode(item, target, includeSurveyFigures) && matchesMaterialFilter(item, kind)
    })
  }
  const shownMaterials = rowsFor(mode, filter)
  React.useEffect(() => {
    if (filter !== "all" && !shownMaterials.length) setFilter("all")
  }, [filter, shownMaterials.length])

  const shownPapers = papers.filter(
    (paper) =>
      (paperFilter === "all" || paper.stage === paperFilter) &&
      (needle === "" ||
        paper.title.toLowerCase().includes(needle) ||
        paper.authors.toLowerCase().includes(needle))
  )

  const hasCustomFilter = hasActiveMaterialScanFilters(scanFilters, needle)

  const resetMaterialFilters = () => {
    setFilter("all")
    if (!mergedMaterials.some(item => matchesMaterialViewMode(item, mode, includeSurveyFigures))) {
      if (mode === "overview" && mergedMaterials.some(item => matchesMaterialViewMode(item, mode, true))) setIncludeSurveyFigures(true)
      else setMode("custom")
    }
    setScanFilters(DEFAULT_MATERIAL_SCAN_FILTERS)
    setQuery("")
  }

  const toggleDomain = (domain: string) => {
    setScanFilters((prev) => ({
      ...prev,
      domains: prev.domains.includes(domain)
        ? prev.domains.filter((d) => d !== domain)
        : [...prev.domains, domain],
    }))
  }

  const toggleVenue = (abbr: string) => {
    setScanFilters((prev) => ({
      ...prev,
      venues: prev.venues.includes(abbr)
        ? prev.venues.filter((v) => v !== abbr)
        : [...prev.venues, abbr],
    }))
  }

  const handleAddCustomPurpose = async () => {
    const clean = newPurposeL2.trim()
    if (!clean || scanFilters.purposeL1 === "all") return
    const l1: ResearchFigurePurposeL1 = scanFilters.purposeL1
    if (addingPurpose) return
    setAddingPurpose(true)
    try {
      const created = await onAddCustomPurposeTag?.(l1, clean)
      const record: ResearchCustomPurposeTagRecord = created ?? {
        tagId: `local-${l1}-${clean}`,
        l1,
        l2: clean,
        createdAt: Date.now(),
      }
      setLocalCustomTags((prev) => [...prev, record])
      setScanFilters((prev) => ({ ...prev, purposeL2: clean }))
      setNewPurposeL2("")
      setFeedback("")
    } catch {
      setFeedback("用途添加失败，请重试")
    } finally {
      setAddingPurpose(false)
    }
  }

  const handleUpgradeLegacy = async () => {
    if (upgradingLegacy || !onUpgradeLegacyPapers) return
    setUpgradingLegacy(true)
    try {
      await onUpgradeLegacyPapers(upgradeStatus?.pendingPaperIds)
      setFeedback("已提交论文信息补全请求")
    } catch {
      setFeedback("补全请求失败，请稍后重试")
    } finally {
      setUpgradingLegacy(false)
    }
  }

  const validCompareIds = React.useMemo(() => {
    const ids = new Set(mergedMaterials.map((m) => m.id))
    return compareIds.filter((id) => ids.has(id))
  }, [compareIds, mergedMaterials])

  React.useEffect(() => {
    if (validCompareIds.length !== compareIds.length) {
      setCompareIds(validCompareIds)
    }
  }, [compareIds.length, validCompareIds])

  const toggleCompare = (materialId: string) => {
    setCompareIds((prev) => {
      const ids = new Set(mergedMaterials.map((m) => m.id))
      const cleaned = prev.filter((id) => ids.has(id))
      return cleaned.includes(materialId)
        ? cleaned.filter((id) => id !== materialId)
        : cleaned.length >= 4
          ? cleaned
          : [...cleaned, materialId]
    })
  }

  const activeLightboxMaterial =
    lightboxId !== null ? mergedMaterials.find((m) => m.id === lightboxId) ?? null : null
  const [paperDialogues, setPaperDialogues] = React.useState<
    Record<string, readonly import("./research-types.ts").ResearchPaperFigureDialogueTurn[]>
  >({})
  const activeLightboxPaperId = activeLightboxMaterial?.paperId
  React.useEffect(() => {
    if (!activeLightboxPaperId || !onLoadPaperDialogue) return
    let cancelled = false
    void onLoadPaperDialogue(activeLightboxPaperId)
      .then((turns) => {
        if (!cancelled) {
          setPaperDialogues((prev) => ({ ...prev, [activeLightboxPaperId]: turns }))
        }
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [activeLightboxPaperId, onLoadPaperDialogue])
  const selectedCompareMaterials = validCompareIds
    .map((id) => mergedMaterials.find((m) => m.id === id))
    .filter((m): m is ResearchMaterial => m !== undefined)

  const paperCount = (key: "all" | ResearchPaperStage) =>
    key === "all" ? papers.length : papers.filter((p) => p.stage === key).length

  const typeFilters = (
    <div role="tablist" aria-label="素材类型" className="flex min-w-0 items-center gap-0.5 overflow-x-auto">
      {FILTERS.map((option) => {
        const active = filter === option.key
        const count = rowsFor(mode, option.key).length
        const alternate = mode === "overview" ? "benchmark" : "overview"
        const switchView = (mode === "overview" || mode === "benchmark") && option.key !== "all" &&
          count === 0 && rowsFor(alternate, option.key).length > 0
        const destination = alternate === "overview" ? "主图" : "结果基准图"
        return (
          <button
            key={option.key}
            type="button"
            role="tab"
            aria-selected={active}
            data-material-filter={option.key}
            disabled={!count && !switchView && option.key !== "all"}
            onClick={() => {
              if (switchView) setMode(alternate)
              setFilter(option.key)
            }}
            className={cn(
              "disabled:cursor-not-allowed disabled:opacity-50",
              "inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 text-xs whitespace-nowrap outline-none transition-colors",
              active
                ? "bg-accent/80 font-medium text-foreground"
                : "text-muted-foreground hover:bg-accent/50 hover:text-foreground"
            )}
          >
            <span>{option.label}</span>
            <span className="text-muted-foreground/80 tabular-nums">{switchView ? "→ " + destination : count}</span>
          </button>
        )
      })}
    </div>
  )

  return (
    <div
      data-slot="research-library"
      data-view={view}
      data-material-mode={mode}
      className={cn(
        "@container/library relative flex h-full min-h-0 min-w-0 flex-1 flex-col bg-background text-foreground",
        className
      )}
    >
      {!hideViewSwitch ? (
        <div className="grid h-11 shrink-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 border-b border-border/60 px-3">
          <span className="truncate text-sm font-medium text-foreground">素材库</span>
          <div className="flex justify-center">
            <div
              role="radiogroup"
              aria-label="素材库视图"
              data-slot="research-library-switch"
              className="inline-flex h-8 items-center rounded-full border border-border/60 bg-muted/85 p-0.5"
            >
              {libraryViews.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  role="radio"
                  aria-checked={view === option.id}
                  onClick={() => setView(option.id)}
                  className={cn(
                    "inline-flex h-7 cursor-pointer items-center rounded-full px-3.5 text-xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 motion-reduce:transition-none",
                    view === option.id
                      ? "bg-card text-card-foreground shadow-2xs"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-end gap-2">
            <span className="shrink-0 text-xs text-muted-foreground">
              {retrievalModeLabel(retrieval.mode)}
            </span>
            {!detailOpen && onOpenDetail ? (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="展开右侧详情栏"
                title="展开右侧详情栏"
                data-slot="research-library-open-detail"
                onClick={onOpenDetail}
              >
                <PanelRightOpenIcon aria-hidden />
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* 统一单行主工具栏（四视图各自收敛为清爽的一行筛选 + 搜索 + 紧凑入库状态胶囊） */}
      {(() => {
        const hasExperimentWorkspace =
          !providedLibrary ||
          experiments.length > 0 ||
          experimentLandscape !== undefined ||
          onCreateExperiment !== undefined ||
          onCompareExperiments !== undefined ||
          onUpdateExperimentTags !== undefined
        return view !== "experiments" || !hasExperimentWorkspace
      })() ? (
      <div className="flex min-h-11 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border/60 px-4 py-1.5">
        {view === "materials" ? (
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <div
              role="tablist"
              aria-label="图表库扫图视图"
              data-slot="figure-view-modes"
              className="inline-flex items-center rounded-lg bg-muted/65 p-0.5 ring-1 ring-border/60"
            >
              {MATERIAL_VIEW_MODES.map((m) => {
                const active = mode === m.key
                return (
                  <button
                    key={m.key}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    data-gallery-view={m.key}
                    onClick={() => {
                      if (m.key === "compare" || (filter !== "all" && !rowsFor(m.key, filter).length)) setFilter("all")
                      setMode(m.key)
                    }}
                    className={cn(
                      "inline-flex h-7 cursor-pointer items-center gap-1 rounded-md px-2.5 text-xs whitespace-nowrap transition-colors",
                      active ? "bg-card font-medium text-card-foreground shadow-2xs" : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    <span>{m.label}</span>
                    {m.key === "compare" && validCompareIds.length > 0 ? (
                      <span className="rounded-full bg-primary/15 px-1.5 text-xs tabular-nums">{validCompareIds.length}</span>
                    ) : null}
                  </button>
                )
              })}
            </div>
            {mode !== "compare" && typeFilters}
          </div>
        ) : view === "papers" ? (
          <div
            role="tablist"
            aria-label="论文状态"
            className="inline-flex min-w-0 items-center overflow-x-auto rounded-lg bg-muted/65 p-0.5 ring-1 ring-border/60"
          >
            {(
              [
                { key: "all", label: "全部" },
                { key: "ready", label: "已就绪" },
                { key: "needs-fulltext", label: "待补全文" },
                { key: "needs-parse", label: "待转换" },
              ] as const
            ).map((option) => {
              const active = paperFilter === option.key
              return (
                <button
                  key={option.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setPaperFilter(option.key)}
                  className={cn(
                    "inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-2.5 text-xs whitespace-nowrap outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 motion-reduce:transition-none",
                    active
                      ? "bg-card font-medium text-card-foreground shadow-2xs"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  <span>{option.label}</span>
                  <span className="text-muted-foreground/80 tabular-nums">
                    {paperCount(option.key)}
                  </span>
                </button>
              )
            })}
          </div>
        ) : view === "sentences" ? (
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {(
              [
                ["section", "章节", section, setSection],
                ["intent", "写作意图", intent, setIntent],
              ] as const
            ).map(([key, label, value, setValue]) => {
              const options = Array.from(
                new Set([value, ...(libraryData.sentences ?? []).map((s) => s[key])])
              ).filter(Boolean)
              return (
                <Select
                  key={key}
                  value={value || "__all__"}
                  onValueChange={(next) => setValue(next === "__all__" ? "" : next)}
                >
                  <SelectTrigger size="sm" aria-label={label} className="w-auto min-w-28">
                    <SelectValue placeholder={`全部${label}`} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__all__">全部{label}</SelectItem>
                    {options.map((v) => (
                      <SelectItem key={v} value={v}>
                        {v}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )
            })}
          </div>
        ) : (
          <span className="text-xs font-medium text-muted-foreground">实验指标</span>
        )}

        <div className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-2 @3xl/library:flex-none">
          <label
            data-slot="research-library-search"
            className="flex h-8 min-w-36 flex-1 items-center gap-2 rounded-lg border border-border/75 bg-card px-2.5 text-xs transition-colors focus-within:border-ring/60 focus-within:ring-2 focus-within:ring-ring/30 @3xl/library:w-60 @3xl/library:flex-none"
          >
            <SearchIcon aria-hidden strokeWidth={1.5} className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="sr-only">搜索</span>
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={
                view === "materials"
                  ? "检索标签、图注、论文…"
                  : view === "papers"
                    ? "按标题或作者找论文…"
                    : view === "sentences"
                      ? "描述要找的原句…"
                      : "检索实验指标…"
              }
              className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground/70"
            />
            {query.length > 0 ? (
              <button
                type="button"
                aria-label="清空搜索"
                onClick={() => setQuery("")}
                className="cursor-pointer rounded p-0.5 text-muted-foreground hover:text-foreground"
              >
                <XIcon className="size-3" aria-hidden />
              </button>
            ) : null}
          </label>
          {providedLibrary ? (
            <IngestStatusPill
              data={libraryData}
              retrieval={retrieval}
              {...(onModels ? { onModels } : {})}
            />
          ) : retrieval.degraded ? (
            <span
              role="status"
              data-slot="research-library-degraded"
              title={retrieval.reason ?? "检索已降级，当前结果可能不完整"}
              className="inline-flex h-8 shrink-0 items-center rounded-lg border border-warning/30 bg-warning/10 px-2.5 text-xs text-warning"
            >
              关键词降级
            </span>
          ) : null}
          {view === "papers" && onOpenWritingPanel ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-slot="research-library-open-writing"
              onClick={onOpenWritingPanel}
            >
              论文写作与句级溯源
            </Button>
          ) : null}
          {view === "papers" && onImport ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-slot="research-library-import"
              onClick={onImport}
            >
              <UploadIcon aria-hidden strokeWidth={1.5} className="size-3.5" />
              导入文献
            </Button>
          ) : null}
        </div>
      </div>
      ) : null}

      {view === "materials" && recentSurveys.length > 0 ? (
        <div
          data-slot="recent-surveys-banner"
          className="flex flex-wrap items-center justify-between gap-2 border-b border-border/50 bg-muted/25 px-4 py-1.5 text-xs"
        >
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <BookOpenIcon strokeWidth={1.5} className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            <span className="text-muted-foreground">含 {recentSurveys.length} 篇综述：</span>
            {recentSurveys.slice(0, 2).map((s) => (
              <button
                key={s.id}
                type="button"
                data-slot="recent-survey-open"
                onClick={() => {
                  setView("papers")
                  setPaperSurface("sentences")
                  setSelectedPaperId(s.id)
                  onOpenPaper?.(s.id)
                }}
                className="max-w-xs cursor-pointer truncate rounded-md bg-card px-2 py-0.5 font-medium text-foreground ring-1 ring-border/70 transition-colors hover:bg-accent"
              >
                精读《{s.title}》
              </button>
            ))}
          </div>
          {mode === "overview" || mode === "compare" ? (
            <button
              type="button"
              aria-pressed={includeSurveyFigures}
              data-slot="toggle-include-surveys"
              onClick={() => setIncludeSurveyFigures((v) => !v)}
              className={cn(
                "shrink-0 cursor-pointer rounded-md px-2 py-0.5 text-xs ring-1 transition-colors",
                includeSurveyFigures
                  ? "bg-primary/10 font-medium text-foreground ring-primary/40"
                  : "bg-card text-muted-foreground ring-border/70 hover:bg-accent hover:text-foreground"
              )}
            >
              {includeSurveyFigures ? "隐藏综述单图" : "包含综述图"}
            </button>
          ) : null}
        </div>
      ) : null}

      {view === "materials" && mode !== "compare" && legacyPendingCount > 0 ? (
        <div
          data-slot="legacy-upgrade-banner"
          className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 bg-muted/40 px-4 py-1.5 text-xs"
        >
          <span className="flex items-center gap-1.5 text-muted-foreground">
            <SparklesIcon className="size-3.5 shrink-0 text-primary" aria-hidden />
            <span>
              <strong className="font-medium text-foreground tabular-nums">{legacyPendingCount}</strong> 篇论文待补全领域、发表时间或研究用途
            </span>
          </span>
          {onUpgradeLegacyPapers ? (
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={upgradingLegacy}
              data-slot="legacy-upgrade-trigger"
              onClick={handleUpgradeLegacy}
            >
              {upgradingLegacy ? "正在提交…" : "补全论文信息"}
            </Button>
          ) : null}
        </div>
      ) : null}

      {view === "materials" && mode === "custom" ? (
        <div
          data-slot="custom-scan-filters"
          className="flex flex-col gap-2 border-b border-border/60 bg-card/40 px-4 py-2.5 text-xs"
        >
          {/* 主筛选区 Row 1：领域多选 OR + 期刊/会议搜索与多选分列 */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            {facets.domains.length > 0 ? (
              <div data-slot="filter-domains" className="flex flex-wrap items-center gap-1.5">
                <span className="shrink-0 text-muted-foreground">领域</span>
                {facets.domains.map((domain) => {
                  const active = scanFilters.domains.includes(domain)
                  return (
                    <button
                      key={domain}
                      type="button"
                      aria-pressed={active}
                      data-domain-option={domain}
                      onClick={() => toggleDomain(domain)}
                      className={cn(
                        "cursor-pointer rounded-full border px-2.5 py-0.5 text-xs transition-colors",
                        active
                          ? "border-primary bg-primary/15 font-medium text-foreground"
                          : "border-border/80 bg-background text-muted-foreground hover:text-foreground"
                      )}
                    >
                      {domain}
                    </button>
                  )
                })}
              </div>
            ) : null}

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="shrink-0 text-muted-foreground">期刊/会议</span>
              <input
                type="search"
                aria-label="搜索期刊或会议"
                data-slot="filter-venue-search"
                value={scanFilters.venueQuery}
                onChange={(e) => setScanFilters((prev) => ({ ...prev, venueQuery: e.target.value }))}
                placeholder="搜 CVPR / Nature / arXiv…"
                className="h-7 w-40 rounded-md border border-border/80 bg-background px-2 text-xs outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
              />
              {facets.venues.length > 0 ? (
                <div data-slot="filter-venues" className="flex flex-wrap items-center gap-1">
                  {facets.venues.map((v) => {
                    const active = scanFilters.venues.includes(v.abbr)
                    return (
                      <button
                        key={v.abbr}
                        type="button"
                        aria-pressed={active}
                        title={v.full ?? v.abbr}
                        data-venue-option={v.abbr}
                        onClick={() => toggleVenue(v.abbr)}
                        className={cn(
                          "cursor-pointer rounded-md border px-2 py-0.5 text-xs transition-colors",
                          active
                            ? "border-primary bg-primary/15 font-medium text-foreground"
                            : "border-border/80 bg-background text-muted-foreground hover:text-foreground"
                        )}
                      >
                        {v.abbr}
                      </button>
                    )
                  })}
                </div>
              ) : null}
            </div>
          </div>

          {/* 主筛选区 Row 2：正式发表年月区间 + 未知月份开关 + 预印本开关 */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="shrink-0 text-muted-foreground">正式发表年月</span>
              <input
                type="text"
                aria-label="起始发表年月"
                data-slot="filter-published-from"
                value={scanFilters.publishedFromYm}
                onChange={(e) => setScanFilters((prev) => ({ ...prev, publishedFromYm: e.target.value }))}
                placeholder="2024-01"
                className="h-7 w-24 rounded-md border border-border/80 bg-background px-2 text-xs tabular-nums outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
              />
              <span className="text-muted-foreground">至</span>
              <input
                type="text"
                aria-label="结束发表年月"
                data-slot="filter-published-to"
                value={scanFilters.publishedToYm}
                onChange={(e) => setScanFilters((prev) => ({ ...prev, publishedToYm: e.target.value }))}
                placeholder="2025-12"
                className="h-7 w-24 rounded-md border border-border/80 bg-background px-2 text-xs tabular-nums outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
              />
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-muted-foreground hover:text-foreground">
                <input
                  type="checkbox"
                  data-slot="toggle-unknown-month"
                  checked={scanFilters.includeUnknownMonth}
                  onChange={(e) => setScanFilters((prev) => ({ ...prev, includeUnknownMonth: e.target.checked }))}
                  className="size-3.5 accent-primary"
                />
                <span>包含月份未知</span>
              </label>
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-muted-foreground hover:text-foreground">
                <input
                  type="checkbox"
                  data-slot="toggle-include-preprints"
                  checked={scanFilters.includePreprints}
                  onChange={(e) => setScanFilters((prev) => ({ ...prev, includePreprints: e.target.checked }))}
                  className="size-3.5 accent-primary"
                />
                <span>包含预印本（按预印年月）</span>
              </label>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                aria-expanded={advancedOpen}
                data-slot="custom-scan-advanced-toggle"
                onClick={() => setAdvancedOpen((v) => !v)}
                className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-border/80 bg-background px-2 text-xs text-muted-foreground transition-colors hover:text-foreground"
              >
                <span>高级筛选</span>
                <ChevronDownIcon className={cn("size-3.5 transition-transform", advancedOpen && "rotate-180")} aria-hidden />
              </button>
              {hasCustomFilter ? (
                <Button type="button" variant="ghost" size="xs" data-slot="custom-scan-reset" onClick={resetMaterialFilters}>
                  <RotateCcwIcon aria-hidden />
                  重置筛选
                </Button>
              ) : null}
            </div>
          </div>

          {/* 主筛选区 Row 3：两级研究用途（6 组一级 + 预设与自定义二级） */}
          <div className="flex flex-col gap-1.5">
            <div data-slot="filter-purpose-l1" className="flex flex-wrap items-center gap-1.5">
              <span className="shrink-0 text-muted-foreground">研究用途</span>
              <button
                type="button"
                aria-pressed={scanFilters.purposeL1 === "all"}
                data-purpose-l1="all"
                onClick={() => setScanFilters((prev) => ({ ...prev, purposeL1: "all", purposeL2: "" }))}
                className={cn(
                  "cursor-pointer rounded-md border px-2 py-0.5 text-xs transition-colors",
                  scanFilters.purposeL1 === "all"
                    ? "border-primary bg-primary/15 font-medium text-foreground"
                    : "border-border/80 bg-background text-muted-foreground hover:text-foreground"
                )}
              >
                全部用途
              </button>
              {FIGURE_PURPOSE_GROUPS_UI.map((group) => {
                const active = scanFilters.purposeL1 === group.id
                return (
                  <button
                    key={group.id}
                    type="button"
                    aria-pressed={active}
                    data-purpose-l1={group.id}
                    onClick={() =>
                      setScanFilters((prev) => ({
                        ...prev,
                        purposeL1: prev.purposeL1 === group.id ? "all" : group.id,
                        purposeL2: "",
                      }))
                    }
                    className={cn(
                      "cursor-pointer rounded-md border px-2 py-0.5 text-xs transition-colors",
                      active
                        ? "border-primary bg-primary/15 font-medium text-foreground"
                        : "border-border/80 bg-background text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {group.labelZh}
                  </button>
                )
              })}
            </div>
            {scanFilters.purposeL1 !== "all" ? (() => {
              const activeGroup = FIGURE_PURPOSE_GROUPS_UI.find((g) => g.id === scanFilters.purposeL1)
              const customInGroup = mergedCustomPurposeTags
                .filter((t) => t.l1 === scanFilters.purposeL1)
                .map((t) => t.l2)
              const l2Options = [...new Set([...(activeGroup?.presets ?? []), ...customInGroup])]
              return (
                <div data-slot="filter-purpose-l2" className="flex flex-wrap items-center gap-1.5 pl-14">
                  {l2Options.map((l2) => {
                    const active = scanFilters.purposeL2 === l2
                    return (
                      <button
                        key={l2}
                        type="button"
                        aria-pressed={active}
                        data-purpose-l2={l2}
                        onClick={() =>
                          setScanFilters((prev) => ({ ...prev, purposeL2: prev.purposeL2 === l2 ? "" : l2 }))
                        }
                        className={cn(
                          "cursor-pointer rounded-full border px-2.5 py-0.5 text-xs transition-colors",
                          active
                            ? "border-primary bg-primary/15 font-medium text-foreground"
                            : "border-border/80 bg-background text-muted-foreground hover:text-foreground"
                        )}
                      >
                        {l2}
                      </button>
                    )
                  })}
                  <span className="inline-flex items-center gap-1">
                    <input
                      type="text"
                      aria-label="新增二级研究用途"
                      data-slot="custom-purpose-l2-input"
                      value={newPurposeL2}
                      onChange={(e) => setNewPurposeL2(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                          e.preventDefault()
                          void handleAddCustomPurpose()
                        }
                      }}
                      placeholder="新增二级用途…"
                      className="h-6 w-28 rounded-md border border-border/80 bg-background px-2 text-xs outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
                    />
                    <button
                      type="button"
                      aria-label="添加自定义二级用途"
                      data-slot="custom-purpose-l2-add"
                      disabled={addingPurpose || !newPurposeL2.trim()}
                      onClick={() => void handleAddCustomPurpose()}
                      className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md border px-2 text-xs disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <PlusIcon className="size-3" aria-hidden />
                      添加
                    </button>
                  </span>
                </div>
              )
            })() : null}
          </div>

          {/* 高级筛选（默认折叠）：论文类型 + 手工标签 */}
          {advancedOpen ? (
            <div
              data-slot="custom-scan-advanced-panel"
              className="flex flex-wrap items-center gap-3 border-t border-border/50 pt-2"
            >
              <label className="flex items-center gap-1.5">
                <span className="shrink-0 text-muted-foreground">论文类型</span>
                <select
                  aria-label="按论文类型筛选"
                  data-slot="filter-paper-type"
                  value={scanFilters.paperType}
                  onChange={(e) =>
                    setScanFilters((prev) => ({ ...prev, paperType: e.target.value as "all" | ResearchPaperType }))
                  }
                  className="h-7 rounded-md border border-border/80 bg-background px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                >
                  {PAPER_TYPE_OPTIONS.map((opt) => (
                    <option key={opt.key} value={opt.key}>{opt.label}</option>
                  ))}
                </select>
              </label>
              {allManualTags.length > 0 ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-muted-foreground">我的标签</span>
                  {allManualTags.map((t) => (
                    <button
                      key={t}
                      type="button"
                      aria-pressed={scanFilters.manualTag === t}
                      data-tag-filter={t}
                      onClick={() =>
                        setScanFilters((prev) => ({ ...prev, manualTag: prev.manualTag === t ? "all" : t }))
                      }
                      className={cn(
                        "cursor-pointer rounded-full border px-2.5 py-0.5 text-xs transition-colors",
                        scanFilters.manualTag === t
                          ? "border-primary bg-primary/15 font-medium text-foreground"
                          : "border-border/80 bg-background text-muted-foreground hover:text-foreground"
                      )}
                    >
                      #{t}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {degradedReason && <p role="status" className="px-4 py-1 text-xs text-muted-foreground">{degradedReason}</p>}
      {feedback && (
        <div role="status" className="flex items-center justify-between px-4 py-1 text-xs">
          {feedback}
          <button type="button" onClick={() => setFeedback("")} className="cursor-pointer underline">关闭提示</button>
        </div>
      )}
      {libraryData.feedback && <p role="status" className="border-b border-border/50 px-4 py-1.5 text-xs text-foreground">{libraryData.feedback}</p>}

      <div
        className={cn(
          "min-h-0 flex-1",
          view === "experiments" ? "flex flex-col overflow-hidden" : "p-5",
          view === "papers" && selectedPaper !== undefined && paperSurface === "pdf"
            ? "flex flex-col overflow-hidden"
            : view !== "experiments" && "overflow-y-auto"
        )}
      >
        {libraryData.renderView?.(view, query) ?? (libraryData.loading ? (
          <div aria-label="正在加载素材" role="status"><Skeleton className="h-20 w-full" /></div>
        ) : view === "sentences" || (view === "experiments" && ((!providedLibrary || experiments.length > 0 || experimentLandscape !== undefined || onCreateExperiment !== undefined || onCompareExperiments !== undefined || onUpdateExperimentTags !== undefined) ? (query.trim() !== "" && libraryData.experiments !== undefined) : true)) ? (
          <DerivedLibrary data={libraryData} view={view} query={query} section={section} intent={intent} />
        ) : <>
        {view === "materials" && mode === "compare" ? (
          <div className="mb-5">
            <ResearchFigureCompareView
              selected={selectedCompareMaterials}
              renderPreview={(item) => <MaterialPreview material={item} />}
              onRemove={toggleCompare}
              onClearAll={() => setCompareIds([])}
              onOpen={(id) => { setComparing(true); setLightboxId(id) }}
              {...(onCompareWithAi ? { onCompareWithAi } : {})}
            />
            <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-border pt-4">
              <h3 className="text-sm font-medium">其他候选图表 · {shownMaterials.length}</h3>
              {typeFilters}
            </div>
          </div>
        ) : null}
        {view === "materials" ? (
          mode === "compare" && !shownMaterials.length && !query && validCompareIds.length ? null : shownMaterials.length === 0 ? (
            <Empty className="rounded-2xl border border-dashed border-border bg-card/40 p-8">
              <EmptyHeader>
                <EmptyTitle>
                  {materials.length === 0 ? "还没有素材" : "没有匹配的素材"}
                </EmptyTitle>
                <EmptyDescription>
                  {materials.length === 0
                    ? "收藏的图、表和方法摘要会以瀑布流呈现在这里。"
                    : "可切换至「自定义扫图」或清空筛选条件。"}
                </EmptyDescription>
              </EmptyHeader>
              {materials.length > 0 ? (
                <EmptyContent>
                  <Button type="button" variant="outline" size="sm" onClick={resetMaterialFilters}>
                    <RotateCcwIcon aria-hidden />
                    清空筛选条件
                  </Button>
                </EmptyContent>
              ) : null}
            </Empty>
          ) : (() => {
            const renderMaterialCard = (material: ResearchMaterial) => {
              const checked = validCompareIds.includes(material.id)
              const paper = material.paperId ? papersById.get(material.paperId) : undefined
              const cardMeta = formatMaterialCardMeta(material, paper)
              const cardTitle = formatMaterialCardTitle(material)
              return (
                <div className="group/material flex flex-col overflow-hidden rounded-2xl border border-border/80 bg-card text-card-foreground shadow-xs transition-colors hover:border-ring/50">
                  <div className="flex items-center justify-between gap-2 border-b border-border/50 bg-muted/20 px-3 py-2">
                    <button
                      type="button"
                      aria-label={checked ? "移出对比看图" : validCompareIds.length >= 4 ? "已满 4 幅" : "加入对比看图"}
                      aria-pressed={checked}
                      data-compare-check={material.id}
                      disabled={!checked && validCompareIds.length >= 4}
                      onClick={() => toggleCompare(material.id)}
                      className={cn(
                        "disabled:cursor-not-allowed disabled:opacity-50",
                        "inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md border px-2 py-0.5 text-xs transition-colors",
                        checked
                          ? "border-primary bg-primary/15 font-medium text-foreground"
                          : "border-border/80 bg-background text-muted-foreground hover:text-foreground"
                      )}
                    >
                      {checked ? <CheckSquareIcon strokeWidth={1.5} className="size-3.5 text-primary" aria-hidden /> : <SquareIcon strokeWidth={1.5} className="size-3.5 text-muted-foreground" aria-hidden />}
                      <span>{checked ? "已选对比" : validCompareIds.length >= 4 ? "已满 4 幅" : "对比"}</span>
                    </button>
                    {(onImitate && material.imageSrc?.trim()) || onPin ? (
                      <span className="flex shrink-0 items-center gap-1">
                        {onImitate && material.imageSrc?.trim() ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="xs"
                            onClick={() => onImitate(material.id)}
                          >
                            <CopyPlusIcon aria-hidden />
                            参考模仿
                          </Button>
                        ) : null}
                        {onPin ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="xs"
                            onClick={() => onPin(material.id)}
                          >
                            <PinIcon aria-hidden />
                            挂入课题
                          </Button>
                        ) : null}
                      </span>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    data-slot="research-library-card"
                    data-material-id={material.id}
                    data-kind={material.kind}
                    onClick={() => { setComparing(false); setLightboxId(material.id) }}
                    className="flex w-full min-w-0 cursor-pointer flex-col text-left outline-none transition-colors hover:bg-accent/25 focus-visible:ring-2 focus-visible:ring-ring/50 motion-reduce:transition-none"
                  >
                    <span
                      data-slot="research-library-preview"
                      className="flex min-h-28 w-full items-center justify-center overflow-hidden border-b border-border/50 bg-muted/35"
                    >
                      <MaterialPreview material={material} showCaption />
                    </span>
                    <span className="flex min-w-0 flex-col gap-1 p-3">
                      <span
                        data-slot="material-card-meta"
                        className="truncate text-xs text-muted-foreground tabular-nums"
                      >
                        {cardMeta}
                      </span>
                      <span
                        data-slot="material-card-title"
                        title={cardTitle}
                        className="text-sm leading-snug font-medium break-words text-foreground"
                      >
                        {cardTitle}
                      </span>
                    </span>
                  </button>
                </div>
              )
            }
            if (shownMaterials.length <= 2) {
              return (
                <div
                  data-slot="research-library-wall"
                  className="grid max-w-4xl grid-cols-1 gap-3.5 @lg/library:grid-cols-2"
                >
                  {shownMaterials.map((material) => (
                    <React.Fragment key={material.id}>
                      {renderMaterialCard(material)}
                    </React.Fragment>
                  ))}
                </div>
              )
            }
            return (
              <div data-slot="research-library-wall">
                <Masonry
                  fresh
                  columns={{ xs: 1, sm: 2, md: 3, lg: 3, xl: 4 }}
                  gutter={14}
                  items={shownMaterials.map((material) => ({
                    key: material.id,
                    data: { material },
                  }))}
                  itemRender={({ data }) => {
                    if (!data) return null
                    return renderMaterialCard(data.material)
                  }}
                />
              </div>
            )
          })()
        ) : view === "experiments" ? (
          <ExperimentLibraryPanel
            experiments={experiments}
            {...(providedLibrary ? { statusPill: (
              <IngestStatusPill
                data={libraryData}
                retrieval={retrieval}
                {...(onModels ? { onModels } : {})}
              />
            ) } : {})}
            {...(experimentLandscape ? { landscape: experimentLandscape } : {})}
            {...(experimentV2Compare ? { v2Compare: experimentV2Compare } : {})}
            {...(experimentV2Recipes ? { v2Recipes: experimentV2Recipes } : {})}
            legacyPendingCount={legacyPendingCount}
            {...(onSelectSentence ? { onSelectProvenance: onSelectSentence } : {})}
            {...(onCreateExperiment ? { onCreateExperiment } : {})}
            {...(onUpdateExperimentTags ? { onUpdateExperimentTags } : {})}
            {...(onCompareExperiments ? { onCompareExperiments } : {})}
            {...(onCompareExperimentsV2 ? { onCompareV2: onCompareExperimentsV2 } : {})}
            onOpenArchitectureFigure={(figureMaterialId) => {
              setView("materials")
              setComparing(false)
              setLightboxId(figureMaterialId)
            }}
            {...(onUpgradeLegacyPapers ? { onUpgradeLegacy: () => handleUpgradeLegacy() } : {})}
          />
        ) : (
          <div data-slot="research-library-papers" className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
            {selectedPaper ? (
              paperSurface === "pdf" ? (
                <PaperPdfStage
                  paper={selectedPaper}
                  initialPage={pdfOrigin?.page ?? 1}
                  backLabel={pdfOrigin ? "返回图表详情" : "返回论文列表"}
                  onBack={() => {
                    setPaperSurface("sentences")
                    setSelectedPaperId(undefined)
                    if (pdfOrigin) {
                      setView("materials")
                      setLightboxId(pdfOrigin.id)
                      setPdfOrigin(undefined)
                    }
                  }}
                  {...(onLoadPaperPdf ? { onLoad: onLoadPaperPdf } : {})}
                />
              ) : (
                <PaperReaderPanel
                  paper={selectedPaper}
                  initialTextMaterials={textMaterials}
                  onBack={() => setSelectedPaperId(undefined)}
                  {...(onLoadPaperReader ? { onLoadReader: onLoadPaperReader } : {})}
                  {...(onCuratePaperText ? { onCuratePaperText } : {})}
                  {...(onSelectSentence ? { onSelectSentence } : {})}
                />
              )
            ) : (
            <>
            {!providedLibrary || autoOrganize ? (
              <LibraryAutoOrganizeBar
                papers={papers}
                {...(autoOrganize ? { status: autoOrganize } : {})}
                {...(onTriggerAutoOrganize ? { onTrigger: onTriggerAutoOrganize } : {})}
              />
            ) : null}
            {shownPapers.length === 0 ? (
              <Empty>
                <EmptyHeader>
                  <EmptyTitle>
                    {papers.length === 0 ? "论文库是空的" : "没有匹配的论文"}
                  </EmptyTitle>
                  <EmptyDescription>
                    {papers.length === 0
                      ? "用 DOI、arXiv 号或本地 PDF 导入第一篇。"
                      : "换个关键词，或清除筛选。"}
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : null}
            {papers.length > 0 ? (
              <PaperTable
                items={shownPapers.map(paperTableItem)}
                total={papers.length}
                filtered={shownPapers.length !== papers.length}
                highlight={needle}
                onClearFilters={() => {
                  setPaperFilter("all")
                  setQuery("")
                }}
                onSelect={(item) => openSentences(item.id)}
                onOpenPdf={(item) => openPdf(item.id)}
                onOpenArtifact={(item, kind) => {
                  if (kind === "pdf") openPdf(item.id)
                  else openSentences(item.id)
                }}
              />
            ) : null}
            </>
            )}
          </div>
        )}
        </>)}
      </div>
      {activeLightboxMaterial ? (
        <ResearchFigureLightbox
          material={activeLightboxMaterial}
          allMaterials={comparing ? selectedCompareMaterials : shownMaterials.includes(activeLightboxMaterial) ? shownMaterials : mergedMaterials}
          glossaryTerms={glossaryTerms}
          customPurposeTags={mergedCustomPurposeTags}
          {...(activeLightboxPaperId && paperDialogues[activeLightboxPaperId]
            ? { paperDialogueTurns: paperDialogues[activeLightboxPaperId] }
            : {})}
          {...(activeTopicTitle ? { activeTopicTitle } : {})}
          {...(activeTopicId ? { activeTopicId } : {})}
          renderPreview={(item, failed) => <MaterialPreview material={item} failed={Boolean(failed)} />}
          onSelectMaterial={(item) => setLightboxId(item.id)}
          onClose={() => setLightboxId(null)}
          onOpenOrigin={(materialId) => {
            setLightboxId(null)
            if (activeLightboxPaperId && onLoadPaperPdf && papersById.get(activeLightboxPaperId)?.hasPdf) {
              setView("papers")
              openPdf(activeLightboxPaperId, activeLightboxMaterial)
            } else {
              onOpenMaterial(materialId)
            }
          }}
          onUpdateMaterial={applyMaterialPatch}
          {...(onUpdateFigureV3 ? { onUpdateFigureV3 } : {})}
          {...(onAdoptCandidate ? { onAdoptCandidate } : {})}
          {...(handleReEnrichWithPatchReset ? { onReEnrichMaterial: handleReEnrichWithPatchReset } : {})}
          {...(onResolveGlossaryTerm ? { onResolveGlossaryTerm } : {})}
          {...(onDefineGlossaryTerm ? { onDefineGlossaryTerm } : {})}
          {...(onAskMaterialQuestion ? { onAskMaterialQuestion } : {})}
          {...(onSendPaperDialogue ? { onSendPaperDialogue } : {})}
          {...(onAddCustomPurposeTag
            ? { onCreateCustomPurposeTag: async (l1, l2) => await onAddCustomPurposeTag(l1, l2) }
            : {})}
          {...(onModels ? { onOpenModelSettings: onModels } : {})}
          {...(onDistillMaterialQa ? { onDistillMaterialQa } : {})}
          {...(onAttachToPpt ? { onAttachToPpt } : {})}
          {...(onImitate ? { onImitate } : {})}
        />
      ) : null}
    </div>
  )
}
