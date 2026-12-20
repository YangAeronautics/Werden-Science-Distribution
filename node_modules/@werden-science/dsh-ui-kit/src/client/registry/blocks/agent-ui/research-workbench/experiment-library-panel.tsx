"use client"

import * as React from "react"
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CopyIcon,
  ExternalLinkIcon,
  FlaskConicalIcon,
  GitCompareIcon,
  LayersIcon,
  PlusIcon,
  RotateCcwIcon,
  SearchIcon,
  SparklesIcon,
  XIcon,
} from "lucide-react"
import type {
  ExperimentV2CompareCell,
  ExperimentV2CompareQuery,
  ExperimentV2CompareResult,
  ExperimentV2CompareRow,
  ExperimentV2MethodRecipe,
  ExperimentV2OursInput,
} from "./experiment-v2-model.ts"
import { cn } from "../../../lib/utils.ts"
import { Button } from "../../../ui/button.tsx"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "../../../ui/empty.tsx"
import {
  applyOursToV2Compare,
  formatComparabilityBadge,
  formatEvidenceBadge,
  formatMetricDerivationView,
  formatMetricDisplay,
  formatRunConditions,
  projectLegacyEntriesToV2Compare,
  projectLegacyEntriesToV2Recipes,
} from "./experiment-library-helpers.ts"
import type {
  ResearchExperimentCompareInput,
  ResearchExperimentCompareRow,
  ResearchExperimentCreateInput,
  ResearchExperimentEntry,
  ResearchExperimentLandscape,
  ResearchExperimentMetricDirection,
  ResearchSentenceDetailPayload,
  ResearchTextMaterialEntry,
} from "./research-types.ts"

export type ExperimentSubView = "compare" | "recipes"

interface SelectedCellDetail {
  readonly row: ExperimentV2CompareRow
  readonly cell: ExperimentV2CompareCell
}

function directionSymbol(dir: ResearchExperimentMetricDirection): "↑" | "↓" | "—" {
  if (dir === "higher_better") return "↑"
  if (dir === "lower_better") return "↓"
  return "—"
}

function badgeToneClass(tone: "success" | "warning" | "muted"): string {
  if (tone === "success") return "border-success/35 bg-success/15 text-foreground"
  if (tone === "warning") return "border-warning/40 bg-warning/15 text-foreground"
  return "border-border bg-muted/60 text-muted-foreground"
}

function outcomeToneClass(outcome: ExperimentV2CompareCell["outcome"]): string {
  if (outcome === "win") return "text-foreground font-semibold"
  if (outcome === "loss") return "text-muted-foreground"
  return "text-muted-foreground"
}

function buildSentencePayloadFromCell(
  row: ExperimentV2CompareRow,
  cell: ExperimentV2CompareCell,
): ResearchSentenceDetailPayload {
  const ev = cell.evidence
  const textEntry: ResearchTextMaterialEntry = {
    entryId: `exp-v2-ev-${cell.metric.metricRowId}`,
    paperId: row.run.paperId,
    paperTitle: row.paperTitle || row.method.name,
    parseId: "",
    sentenceId: ev?.sentenceId ?? ev?.evidenceId ?? "",
    documentChecksum: ev?.docChecksum ?? "",
    originalText: ev?.rawText ?? `${row.method.name}: ${cell.metric.displayName}=${cell.metric.rawValue}${cell.metric.rawUnit}`,
    zhTranslation: `${row.method.name} 在 ${row.run.dataset} 取得 ${cell.metric.displayName}=${cell.metric.canonicalValue}${cell.metric.canonicalUnit ? ` ${cell.metric.canonicalUnit}` : ""}`,
    sectionTag: "Results",
    intentTag: "实验涨点归因",
    topicTags: [row.run.dataset, row.method.name, cell.metric.displayName].filter(Boolean),
    page: ev?.page ?? null,
    rects: null,
    provenanceStatus: ev?.status ?? "unanchored",
    createdAt: row.run.updatedAt,
    updatedAt: row.run.updatedAt,
  }
  return {
    title: `${row.method.name} · ${cell.metric.displayName}`,
    entries: [textEntry],
    activeEntryId: textEntry.entryId,
  }
}

export interface ExperimentLibraryPanelProps {
  experiments?: readonly ResearchExperimentEntry[]
  landscape?: ResearchExperimentLandscape
  statusPill?: React.ReactNode
  v2Compare?: ExperimentV2CompareResult
  v2Recipes?: readonly ExperimentV2MethodRecipe[]
  legacyPendingCount?: number
  onSelectProvenance?: (payload: ResearchSentenceDetailPayload) => void
  onCreateExperiment?: (input: ResearchExperimentCreateInput) => Promise<ResearchExperimentEntry>
  onUpdateExperimentTags?: (entryId: string, tags: readonly string[]) => Promise<ResearchExperimentEntry>
  onCompareExperiments?: (input: ResearchExperimentCompareInput) => Promise<readonly ResearchExperimentCompareRow[]>
  onCompareV2?: (query: ExperimentV2CompareQuery) => Promise<ExperimentV2CompareResult>
  onOpenArchitectureFigure?: (figureMaterialId: string) => void
  onUpgradeLegacy?: () => Promise<void> | void
}

export function ExperimentLibraryPanel({
  experiments = [],
  statusPill,
  v2Compare,
  v2Recipes,
  legacyPendingCount = 0,
  onSelectProvenance,
  onCreateExperiment,
  onCompareV2,
  onOpenArchitectureFigure,
  onUpgradeLegacy,
}: ExperimentLibraryPanelProps) {
  const [localAdded, setLocalAdded] = React.useState<ResearchExperimentEntry[]>([])
  const [subView, setSubView] = React.useState<ExperimentSubView>("compare")
  const [focusedMethodId, setFocusedMethodId] = React.useState<string | null>(null)

  // Single-row compare filters
  const [taskFilter, setTaskFilter] = React.useState("all")
  const [datasetFilter, setDatasetFilter] = React.useState("all")
  const [metricFilter, setMetricFilter] = React.useState("all")
  const [conditionQuery, setConditionQuery] = React.useState("")
  const [searchQuery, setSearchQuery] = React.useState("")

  // Inline Ours compare bar
  const [oursOpen, setOursOpen] = React.useState(false)
  const [oursMethodName, setOursMethodName] = React.useState("Ours")
  const [oursDataset, setOursDataset] = React.useState("")
  const [oursSplit, setOursSplit] = React.useState("")
  const [oursModality, setOursModality] = React.useState("")
  const [oursHardware, setOursHardware] = React.useState("")
  const [oursMetricKey, setOursMetricKey] = React.useState("PSNR")
  const [oursMetricVal, setOursMetricVal] = React.useState("")
  const [oursMetricUnit, setOursMetricUnit] = React.useState("")
  const [activeOurs, setActiveOurs] = React.useState<ExperimentV2OursInput | null>(null)
  const [remoteCompare, setRemoteCompare] = React.useState<ExperimentV2CompareResult | null>(null)
  const [compareCopied, setCompareCopied] = React.useState(false)

  // Right detail drawer for clicked metric cell + collapsible derivation
  const [selectedCell, setSelectedCell] = React.useState<SelectedCellDetail | null>(null)
  const [derivationOpen, setDerivationOpen] = React.useState(true)

  // Quick-add drawer (kept compact and hidden by default for backward compatibility)
  const [quickAddOpen, setQuickAddOpen] = React.useState(false)
  const [qaMethod, setQaMethod] = React.useState("")
  const [qaDataset, setQaDataset] = React.useState("")
  const [qaDomain, setQaDomain] = React.useState("General")
  const [qaSetting, setQaSetting] = React.useState("")
  const [qaYm, setQaYm] = React.useState(new Date().toISOString().slice(0, 7))
  const [qaMetricName, setQaMetricName] = React.useState("PSNR")
  const [qaMetricVal, setQaMetricVal] = React.useState("")
  const [qaMetricUnit, setQaMetricUnit] = React.useState("dB")
  const [qaMetricDir, setQaMetricDir] = React.useState<ResearchExperimentMetricDirection>("higher_better")
  const [qaQuote, setQaQuote] = React.useState("")
  const [qaCitation, setQaCitation] = React.useState("")
  const [formError, setFormError] = React.useState("")
  const [panelError, setPanelError] = React.useState("")
  const [upgradingLegacy, setUpgradingLegacy] = React.useState(false)

  const mergedLegacy = React.useMemo(() => {
    const map = new Map<string, ResearchExperimentEntry>()
    for (const item of [...localAdded, ...experiments]) map.set(item.entryId, item)
    return [...map.values()]
  }, [experiments, localAdded])

  const baseCompare: ExperimentV2CompareResult = React.useMemo(() => {
    if (remoteCompare && Array.isArray(remoteCompare.rows)) return remoteCompare
    if (v2Compare && Array.isArray(v2Compare.rows)) {
      return activeOurs ? applyOursToV2Compare(v2Compare, activeOurs) : v2Compare
    }
    return projectLegacyEntriesToV2Compare(mergedLegacy, activeOurs ?? undefined)
  }, [remoteCompare, v2Compare, mergedLegacy, activeOurs])

  const recipes: readonly ExperimentV2MethodRecipe[] = React.useMemo(() => {
    if (v2Recipes && v2Recipes.length > 0) return v2Recipes
    return projectLegacyEntriesToV2Recipes(mergedLegacy)
  }, [v2Recipes, mergedLegacy])

  React.useEffect(() => {
    const firstRow = baseCompare.rows[0]
    if (!firstRow) return
    if (!oursDataset) setOursDataset(firstRow.run.dataset)
    if (!oursSplit && firstRow.run.split) setOursSplit(firstRow.run.split)
    if (!oursModality && firstRow.run.modality) setOursModality(firstRow.run.modality)
    if (!oursHardware && firstRow.run.hardware) setOursHardware(firstRow.run.hardware)
    const firstCol = baseCompare.metricColumns[0]
    if (firstCol && oursMetricKey === "PSNR" && firstCol !== "psnr") {
      setOursMetricKey(firstRow.cells[firstCol]?.metric.displayName ?? firstCol)
    }
  }, [baseCompare, oursDataset, oursSplit, oursModality, oursHardware, oursMetricKey])

  const availableTasks = React.useMemo(
    () => [...new Set(baseCompare.rows.map((r) => r.run.taskDomain).filter(Boolean))],
    [baseCompare.rows],
  )
  const availableDatasets = React.useMemo(
    () => [...new Set(baseCompare.rows.map((r) => r.run.dataset).filter(Boolean))],
    [baseCompare.rows],
  )
  const visibleMetricColumns = React.useMemo(() => {
    if (metricFilter === "all") return baseCompare.metricColumns
    return baseCompare.metricColumns.filter((k) => k === metricFilter)
  }, [baseCompare.metricColumns, metricFilter])

  const hasActiveFilters =
    taskFilter !== "all" ||
    datasetFilter !== "all" ||
    metricFilter !== "all" ||
    conditionQuery.trim() !== "" ||
    searchQuery.trim() !== ""

  const resetFilters = () => {
    setTaskFilter("all")
    setDatasetFilter("all")
    setMetricFilter("all")
    setConditionQuery("")
    setSearchQuery("")
  }

  const filterRow = React.useCallback(
    (row: ExperimentV2CompareRow): boolean => {
      if (taskFilter !== "all" && row.run.taskDomain !== taskFilter) return false
      if (datasetFilter !== "all" && row.run.dataset !== datasetFilter) return false
      if (metricFilter !== "all" && !row.cells[metricFilter]) return false
      if (conditionQuery.trim()) {
        const needle = conditionQuery.trim().toLowerCase()
        const hay = [row.run.split, row.run.modality, row.run.resolution, row.run.hardware, row.run.protocol]
          .join(" ")
          .toLowerCase()
        if (!hay.includes(needle)) return false
      }
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase()
        const hay = [row.method.name, row.paperTitle, row.run.dataset, row.method.archSummaryZh].join(" ").toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    },
    [taskFilter, datasetFilter, metricFilter, conditionQuery, searchQuery],
  )

  const filteredDirectRows = React.useMemo(
    () => baseCompare.directRows.filter(filterRow),
    [baseCompare.directRows, filterRow],
  )
  const filteredConditionalRows = React.useMemo(
    () => baseCompare.conditionalRows.filter(filterRow),
    [baseCompare.conditionalRows, filterRow],
  )
  const totalFilteredRows = filteredDirectRows.length + filteredConditionalRows.length

  const handleRunOursCompare = async () => {
    const val = Number(oursMetricVal)
    if (!oursMethodName.trim() || !oursDataset.trim() || !oursMetricKey.trim() || !Number.isFinite(val)) {
      setPanelError("请填写方法名、数据集、指标名和有效数值。")
      return
    }
    setPanelError("")
    const oursInput: ExperimentV2OursInput = {
      methodName: oursMethodName.trim(),
      dataset: oursDataset.trim(),
      split: oursSplit.trim(),
      modality: oursModality.trim(),
      ...(oursHardware.trim() ? { hardware: oursHardware.trim() } : {}),
      metrics: [{ metricKey: oursMetricKey.trim(), value: val, ...(oursMetricUnit.trim() ? { unit: oursMetricUnit.trim() } : {}) }],
    }
    setActiveOurs(oursInput)
    setCompareCopied(false)
    if (onCompareV2) {
      try {
        const res = await onCompareV2({
          ...(datasetFilter !== "all" ? { dataset: datasetFilter } : {}),
          ...(taskFilter !== "all" ? { taskDomain: taskFilter } : {}),
          ours: oursInput,
        })
        if (res && Array.isArray(res.rows)) setRemoteCompare(res)
      } catch (err) {
        setPanelError(err instanceof Error ? err.message : "跨论文对比请求失败")
      }
    }
  }

  const handleClearOurs = () => {
    setActiveOurs(null)
    setRemoteCompare(null)
    setCompareCopied(false)
    setPanelError("")
  }

  const copyCompareSummary = () => {
    if (!activeOurs) return
    const lines = [...filteredDirectRows, ...filteredConditionalRows].map((row) => {
      const parts = Object.values(row.cells)
        .filter((c) => c.comparability !== null)
        .map((c) => {
          if (c.delta === null) return `${c.metric.displayName}: 条件不可比`
          return `${c.metric.displayName} ${c.formattedDelta ?? c.delta}${c.metric.canonicalUnit ? ` ${c.metric.canonicalUnit}` : ""} (${c.outcome})`
        })
      return `- ${row.method.name} (${row.run.publishedYm}): ${parts.join("，") || "无匹配指标"}`
    })
    const text = `${activeOurs.methodName} @ ${activeOurs.dataset} 跨论文对比：\n${lines.join("\n")}`
    void navigator.clipboard?.writeText(text).then(() => setCompareCopied(true), () => setCompareCopied(false))
  }

  const handleQuickAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const val = Number(qaMetricVal)
    if (!qaMethod.trim() || !qaDataset.trim() || !qaQuote.trim() || !Number.isFinite(val)) {
      setFormError("请填写方法名、数据集、有效指标数值与原文依据。")
      return
    }
    setFormError("")
    const input: ResearchExperimentCreateInput = {
      methodName: qaMethod.trim(),
      dataset: qaDataset.trim(),
      taskDomain: qaDomain.trim() || "General",
      setting: qaSetting.trim(),
      publishedYm: /^\d{4}-\d{2}$/.test(qaYm.trim()) ? qaYm.trim() : new Date().toISOString().slice(0, 7),
      provenanceStatus: "unanchored",
      unanchoredReason: "外部快录实验记录",
      sourceCitation: qaCitation.trim() || `${qaMethod.trim()} (${qaYm.trim()})`,
      sentenceQuote: qaQuote.trim(),
      metrics: [
        {
          metricName: qaMetricName.trim() || "Score",
          value: val,
          ...(qaMetricUnit.trim() ? { unit: qaMetricUnit.trim() } : {}),
          direction: qaMetricDir,
        },
      ],
      tags: [],
      conclusionZh: `${qaMethod.trim()} 在 ${qaDataset.trim()} 取得 ${qaMetricName.trim() || "Score"}=${val}${qaMetricUnit.trim() ? ` ${qaMetricUnit.trim()}` : ""}。`,
    }
    try {
      const created: ResearchExperimentEntry = onCreateExperiment
        ? await onCreateExperiment(input)
        : {
            entryId: `exp-local-${Date.now()}`,
            paperId: "",
            paperTitle: input.sourceCitation || "外部快录",
            parseId: "",
            sentenceId: "",
            sentenceQuote: input.sentenceQuote,
            page: null,
            documentChecksum: "",
            provenanceStatus: "unanchored",
            ...(input.sourceCitation ? { sourceCitation: input.sourceCitation } : {}),
            ...(input.unanchoredReason ? { unanchoredReason: input.unanchoredReason } : {}),
            publishedYm: input.publishedYm,
            updatedAt: Date.now(),
            taskDomain: input.taskDomain ?? "General",
            methodName: input.methodName,
            dataset: input.dataset,
            setting: input.setting ?? "",
            metrics: input.metrics,
            tags: [],
            conclusionZh: input.conclusionZh ?? "",
          }
      setLocalAdded((prev) => [created, ...prev])
      setQuickAddOpen(false)
      setQaMethod("")
      setQaMetricVal("")
      setQaQuote("")
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "保存实验记录失败")
    }
  }

  const handleOpenMethodRecipe = (methodId: string) => {
    setFocusedMethodId(methodId)
    setSubView("recipes")
  }

  const renderCompareRow = (row: ExperimentV2CompareRow) => {
    const condParts = [row.run.split, row.run.modality, row.run.hardware].filter(Boolean)
    return (
      <tr
        key={row.run.runId}
        data-slot="experiment-compare-row"
        data-comparable-group={row.comparableGroup}
        className="border-b border-border/60 transition-colors hover:bg-muted/30"
      >
        <td className="py-2.5 pr-4 align-top">
          <button
            type="button"
            data-slot="experiment-row-method-btn"
            onClick={() => handleOpenMethodRecipe(row.method.methodId)}
            className="cursor-pointer text-left text-sm font-semibold text-foreground underline-offset-4 hover:underline"
          >
            {row.method.name}
          </button>
          <div className="mt-0.5 text-xs text-muted-foreground">
            {row.paperTitle ? `${row.paperTitle} · ` : ""}
            <span className="font-mono">{row.run.publishedYm || "未披露"}</span>
            {row.run.variantLabel ? ` · ${row.run.variantLabel}` : ""}
          </div>
        </td>
        <td className="py-2.5 pr-4 align-top text-xs text-muted-foreground">
          <div className="font-medium text-foreground">{row.run.dataset}</div>
          <div className="mt-0.5">
            {condParts.length > 0 ? condParts.join(" · ") : "条件未披露"}
          </div>
        </td>
        {visibleMetricColumns.map((colKey) => {
          const cell = row.cells[colKey]
          if (!cell) {
            return (
              <td key={colKey} className="px-3 py-2.5 text-right font-mono text-xs text-muted-foreground/60">
                —
              </td>
            )
          }
          const isSelected =
            selectedCell?.row.run.runId === row.run.runId &&
            selectedCell.cell.metric.metricRowId === cell.metric.metricRowId
          const compBadge = cell.comparability ? formatComparabilityBadge(cell.comparability) : null
          return (
            <td key={colKey} className="px-2 py-2 text-right align-top">
              <button
                type="button"
                data-slot="experiment-metric-cell"
                data-metric-key={cell.metric.metricKey}
                data-comparability={cell.comparability?.status ?? "none"}
                onClick={() => {
                  setSelectedCell({ row, cell })
                  setDerivationOpen(true)
                }}
                className={cn(
                  "inline-flex w-full cursor-pointer flex-col items-end rounded-md border px-2.5 py-1.5 text-right transition-colors",
                  isSelected
                    ? "border-foreground/50 bg-accent"
                    : "border-transparent hover:border-border hover:bg-muted/50",
                )}
              >
                <span className="font-mono text-sm font-medium tabular-nums text-foreground">
                  {cell.metric.canonicalValue}
                  {cell.metric.canonicalUnit ? ` ${cell.metric.canonicalUnit}` : ""}
                </span>
                {cell.comparability ? (
                  cell.delta !== null ? (
                    <span className={cn("mt-0.5 font-mono text-xs tabular-nums", outcomeToneClass(cell.outcome))}>
                      {cell.formattedDelta ?? String(cell.delta)}
                      {cell.comparability.status === "comparable_with_warning" ? " · 硬件差异" : ""}
                    </span>
                  ) : (
                    <span
                      data-slot="experiment-cell-not-comparable"
                      className={cn("mt-0.5 rounded border px-1.5 py-0.5 text-xs", badgeToneClass(compBadge!.tone))}
                    >
                      {compBadge!.label}
                    </span>
                  )
                ) : null}
              </button>
            </td>
          )
        })}
      </tr>
    )
  }

  const selectedDerivation = selectedCell
    ? formatMetricDerivationView(selectedCell.cell.metric.derivation, selectedCell.cell.metric.metricKey)
    : null
  const selectedConditions = selectedCell ? formatRunConditions(selectedCell.row.run) : []

  return (
    <div data-slot="experiment-library-panel" data-subview={subView} className="flex min-h-0 flex-1 flex-col text-foreground">
      <div className="flex min-h-11 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border/60 px-4 py-1.5">
        <div role="tablist" aria-label="实验库视图" data-slot="experiment-subview-tabs" className="inline-flex items-center rounded-lg bg-muted/65 p-0.5 ring-1 ring-border/60">
          {([
            { id: "compare", label: "跨论文对比", icon: GitCompareIcon },
            { id: "recipes", label: "方法配方", icon: FlaskConicalIcon },
          ] as const).map((tab) => {
            const Icon = tab.icon
            const active = subView === tab.id
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-experiment-view={tab.id}
                onClick={() => setSubView(tab.id)}
                className={cn(
                  "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md px-2.5 text-xs transition-colors",
                  active ? "bg-card font-medium text-card-foreground shadow-2xs" : "text-muted-foreground hover:text-foreground"
                )}
              >
                <Icon strokeWidth={1.5} className="size-3.5" aria-hidden />
                {tab.label}
              </button>
            )
          })}
        </div>
        <div className="flex items-center gap-2">
          {statusPill}
          {subView === "compare" ? (
            <Button
              type="button"
              variant={oursOpen || activeOurs ? "default" : "outline"}
              size="xs"
              data-slot="experiment-ours-toggle"
              onClick={() => setOursOpen((v) => !v)}
            >
              <PlusIcon strokeWidth={1.5} className="size-3.5" aria-hidden />
              加入我的结果 (Ours)
            </Button>
          ) : null}
          <Button
            type="button"
            variant={quickAddOpen ? "secondary" : "outline"}
            size="xs"
            data-slot="experiment-quick-add-toggle"
            onClick={() => setQuickAddOpen((v) => !v)}
          >
            快速录入
          </Button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-5 py-4">
      {/* Optional single-line legacy migration prompt */}
      {legacyPendingCount > 0 ? (
        <div
          data-slot="experiment-legacy-banner"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground"
        >
          <span>检测到 {legacyPendingCount} 篇存量旧版实验记录待补全方法条件与单元格溯源。</span>
          {onUpgradeLegacy ? (
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={upgradingLegacy}
              data-slot="experiment-legacy-upgrade-btn"
              onClick={async () => {
                setUpgradingLegacy(true)
                try {
                  await onUpgradeLegacy()
                } finally {
                  setUpgradingLegacy(false)
                }
              }}
            >
              <SparklesIcon className="size-3" aria-hidden />
              {upgradingLegacy ? "升级队列处理中…" : "升级存量记录"}
            </Button>
          ) : null}
        </div>
      ) : null}

      {panelError ? (
        <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          {panelError}
        </div>
      ) : null}

      {/* Compact quick-add form */}
      {quickAddOpen ? (
        <form
          data-slot="experiment-quick-add-drawer"
          onSubmit={(e) => void handleQuickAddSubmit(e)}
          className="grid grid-cols-1 gap-2 rounded-lg border border-border bg-card p-3 text-xs sm:grid-cols-4"
        >
          <input type="text" value={qaMethod} onChange={(e) => setQaMethod(e.target.value)} placeholder="方法名" aria-label="方法名" className="h-8 rounded-md border border-border bg-background px-2.5 outline-none" />
          <input type="text" value={qaDataset} onChange={(e) => setQaDataset(e.target.value)} placeholder="数据集" aria-label="数据集" className="h-8 rounded-md border border-border bg-background px-2.5 outline-none" />
          <input type="text" value={qaDomain} onChange={(e) => setQaDomain(e.target.value)} placeholder="研究任务" aria-label="研究任务" className="h-8 rounded-md border border-border bg-background px-2.5 outline-none" />
          <input type="text" value={qaSetting} onChange={(e) => setQaSetting(e.target.value)} placeholder="实验条件" aria-label="实验设置" className="h-8 rounded-md border border-border bg-background px-2.5 outline-none" />
          <input type="text" value={qaMetricName} onChange={(e) => setQaMetricName(e.target.value)} placeholder="指标名" aria-label="指标名" className="h-8 rounded-md border border-border bg-background px-2.5 outline-none" />
          <input type="number" step="any" value={qaMetricVal} onChange={(e) => setQaMetricVal(e.target.value)} placeholder="指标数值" aria-label="指标数值" className="h-8 rounded-md border border-border bg-background px-2.5 outline-none" />
          <input type="text" value={qaMetricUnit} onChange={(e) => setQaMetricUnit(e.target.value)} placeholder="单位" aria-label="单位" className="h-8 rounded-md border border-border bg-background px-2.5 outline-none" />
          <select value={qaMetricDir} onChange={(e) => setQaMetricDir(e.target.value as ResearchExperimentMetricDirection)} aria-label="指标方向" className="h-8 rounded-md border border-border bg-background px-2 outline-none">
            <option value="higher_better">越高越优 ↑</option>
            <option value="lower_better">越低越优 ↓</option>
            <option value="neutral">参考指标 —</option>
          </select>
          <input type="text" value={qaYm} onChange={(e) => setQaYm(e.target.value)} placeholder="YYYY-MM" aria-label="发表年月" className="h-8 rounded-md border border-border bg-background px-2.5 outline-none" />
          <input type="text" value={qaCitation} onChange={(e) => setQaCitation(e.target.value)} placeholder="来源引文" aria-label="来源引文" className="h-8 rounded-md border border-border bg-background px-2.5 outline-none" />
          <input type="text" value={qaQuote} onChange={(e) => setQaQuote(e.target.value)} placeholder="原文结果依据句子" aria-label="原文结果依据句子" className="h-8 rounded-md border border-border bg-background px-2.5 outline-none sm:col-span-2" />
          <div className="flex items-center justify-between gap-2 sm:col-span-4">
            {formError ? <span role="alert" className="text-destructive">{formError}</span> : <span className="text-muted-foreground">快速录入标记为 unanchored，不替代论文硬溯源。</span>}
            <div className="flex items-center gap-2">
              <Button type="button" variant="ghost" size="xs" onClick={() => setQuickAddOpen(false)}>取消</Button>
              <Button type="submit" variant="default" size="xs" data-slot="experiment-quick-add-submit">保存记录</Button>
            </div>
          </div>
        </form>
      ) : null}

      {/* Primary View 1: Cross-paper comparison table */}
      {subView === "compare" ? (
        <div data-slot="experiment-compare-view" className="flex min-h-0 flex-1 flex-col gap-3">
          {/* Single-row filter bar */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select aria-label="按研究任务筛选" value={taskFilter} onChange={(e) => setTaskFilter(e.target.value)} className="h-8 rounded-md border border-border bg-background px-2 outline-none">
              <option value="all">全部任务</option>
              {availableTasks.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
            <select aria-label="按数据集筛选" value={datasetFilter} onChange={(e) => setDatasetFilter(e.target.value)} className="h-8 rounded-md border border-border bg-background px-2 outline-none">
              <option value="all">全部数据集</option>
              {availableDatasets.map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
            <select aria-label="按指标筛选" value={metricFilter} onChange={(e) => setMetricFilter(e.target.value)} className="h-8 rounded-md border border-border bg-background px-2 outline-none">
              <option value="all">全部指标</option>
              {baseCompare.metricColumns.map((m) => <option key={m} value={m}>{formatMetricDisplay(m).primaryLabel}</option>)}
            </select>
            <input
              type="text"
              value={conditionQuery}
              onChange={(e) => setConditionQuery(e.target.value)}
              placeholder="条件筛选（如 RGB-D / 4090）"
              aria-label="筛选实验条件"
              className="h-8 w-44 rounded-md border border-border bg-background px-2.5 outline-none"
            />
            <div className="flex h-8 min-w-40 flex-1 items-center gap-1.5 rounded-md border border-border bg-background px-2.5">
              <SearchIcon className="size-3.5 text-muted-foreground" aria-hidden />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="搜方法或论文…"
                aria-label="搜方法或论文"
                className="min-w-0 flex-1 bg-transparent outline-none"
              />
            </div>
            {hasActiveFilters ? (
              <Button type="button" variant="ghost" size="xs" data-slot="experiment-filters-reset" onClick={resetFilters}>
                <RotateCcwIcon className="size-3" aria-hidden />
                清空筛选
              </Button>
            ) : null}
          </div>

          {/* Inline Ours comparison strip */}
          {oursOpen ? (
            <div data-slot="experiment-ours-bar" className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/30 p-2.5 text-xs">
              <input type="text" value={oursMethodName} onChange={(e) => setOursMethodName(e.target.value)} placeholder="方法名" aria-label="我的方法名" className="h-8 w-24 rounded-md border border-border bg-background px-2 outline-none" />
              <input type="text" value={oursDataset} onChange={(e) => setOursDataset(e.target.value)} placeholder="数据集" aria-label="对比数据集" className="h-8 w-28 rounded-md border border-border bg-background px-2 outline-none" />
              <input type="text" value={oursSplit} onChange={(e) => setOursSplit(e.target.value)} placeholder="划分 (split)" aria-label="对比划分" className="h-8 w-24 rounded-md border border-border bg-background px-2 outline-none" />
              <input type="text" value={oursModality} onChange={(e) => setOursModality(e.target.value)} placeholder="模态 (RGB-D)" aria-label="对比模态" className="h-8 w-24 rounded-md border border-border bg-background px-2 outline-none" />
              <input type="text" value={oursHardware} onChange={(e) => setOursHardware(e.target.value)} placeholder="硬件 (RTX 4090)" aria-label="对比硬件" className="h-8 w-28 rounded-md border border-border bg-background px-2 outline-none" />
              <input type="text" value={oursMetricKey} onChange={(e) => setOursMetricKey(e.target.value)} placeholder="指标" aria-label="对比指标名" className="h-8 w-24 rounded-md border border-border bg-background px-2 outline-none" />
              <input type="number" step="any" value={oursMetricVal} onChange={(e) => setOursMetricVal(e.target.value)} placeholder="数值" aria-label="我的数值" className="h-8 w-20 rounded-md border border-border bg-background px-2 outline-none" />
              <input type="text" value={oursMetricUnit} onChange={(e) => setOursMetricUnit(e.target.value)} placeholder="单位" aria-label="对比单位" className="h-8 w-16 rounded-md border border-border bg-background px-2 outline-none" />
              <Button type="button" variant="default" size="xs" data-slot="experiment-compare-run" onClick={() => void handleRunOursCompare()}>
                计算对比
              </Button>
              {activeOurs ? (
                <>
                  <Button type="button" variant="outline" size="xs" data-slot="experiment-compare-copy" onClick={copyCompareSummary}>
                    {compareCopied ? <CheckIcon className="size-3" aria-hidden /> : <CopyIcon className="size-3" aria-hidden />}
                    {compareCopied ? "已复制" : "复制摘要"}
                  </Button>
                  <Button type="button" variant="ghost" size="xs" onClick={handleClearOurs}>清除</Button>
                </>
              ) : null}
            </div>
          ) : null}

          {/* Table + Right Cell Detail Drawer */}
          <div className="flex min-h-0 flex-1 gap-4 overflow-hidden">
            <div className="min-w-0 flex-1 overflow-auto">
              {totalFilteredRows === 0 ? (
                <Empty className="border border-dashed border-border py-12">
                  <EmptyHeader>
                    <EmptyTitle>{baseCompare.rows.length === 0 ? "暂无实验对比数据" : "当前筛选条件无匹配记录"}</EmptyTitle>
                    <EmptyDescription>
                      {baseCompare.rows.length === 0
                        ? "导入并解析论文后将自动提取结构化指标与实验条件，或点击右上角「快速录入」。"
                        : "可调整任务、数据集、指标或实验条件筛选。"}
                    </EmptyDescription>
                  </EmptyHeader>
                  {hasActiveFilters ? (
                    <EmptyContent>
                      <Button type="button" variant="outline" size="xs" onClick={resetFilters}>清空筛选条件</Button>
                    </EmptyContent>
                  ) : null}
                </Empty>
              ) : (
                <table data-slot="experiment-compare-table" className="w-full border-collapse text-left">
                  <thead>
                    <tr className="border-b border-border text-xs font-medium text-muted-foreground">
                      <th className="py-2 pr-4">方法 · 论文 · 年月</th>
                      <th className="py-2 pr-4">数据集与实验条件</th>
                      {visibleMetricColumns.map((colKey) => {
                        const sample = baseCompare.rows.find((r) => r.cells[colKey])?.cells[colKey]?.metric
                        const label = sample?.displayName ?? colKey.toUpperCase()
                        const sym = sample ? directionSymbol(sample.direction) : "—"
                        return (
                          <th key={colKey} className="px-3 py-2 text-right font-mono">
                            {label} {sym}
                          </th>
                        )
                      })}
                    </tr>
                  </thead>
                  <tbody>
                    {filteredDirectRows.length > 0 ? (
                      <>
                        <tr data-slot="experiment-group-direct" className="border-b border-border/60 bg-muted/40">
                          <td colSpan={2 + visibleMetricColumns.length} className="px-2 py-1.5 text-xs font-medium text-foreground">
                            同条件可直接比（{filteredDirectRows.length}）
                          </td>
                        </tr>
                        {filteredDirectRows.map(renderCompareRow)}
                      </>
                    ) : null}
                    {filteredConditionalRows.length > 0 ? (
                      <>
                        <tr data-slot="experiment-group-conditional" className="border-b border-border/60 bg-muted/25">
                          <td colSpan={2 + visibleMetricColumns.length} className="px-2 py-1.5 text-xs font-medium text-muted-foreground">
                            条件未核实 / 存在差异（{filteredConditionalRows.length}）
                          </td>
                        </tr>
                        {filteredConditionalRows.map(renderCompareRow)}
                      </>
                    ) : null}
                  </tbody>
                </table>
              )}
            </div>

            {/* Right Cell Detail Drawer */}
            {selectedCell && selectedDerivation ? (
              <aside
                data-slot="experiment-cell-drawer"
                className="flex w-80 shrink-0 flex-col gap-3 overflow-y-auto rounded-lg border border-border bg-card p-4 text-xs"
              >
                <div className="flex items-start justify-between gap-2 border-b border-border pb-2.5">
                  <div>
                    <div className="text-sm font-semibold text-foreground">
                      {selectedCell.row.method.name} · {selectedCell.cell.metric.displayName}
                    </div>
                    <div className="mt-0.5 font-mono text-base font-semibold text-foreground">
                      {selectedCell.cell.metric.canonicalValue}
                      {selectedCell.cell.metric.canonicalUnit ? ` ${selectedCell.cell.metric.canonicalUnit}` : ""}
                      {selectedCell.cell.metric.std !== undefined ? ` ± ${selectedCell.cell.metric.std}` : ""}
                    </div>
                  </div>
                  <button
                    type="button"
                    aria-label="关闭指标详情"
                    onClick={() => setSelectedCell(null)}
                    className="cursor-pointer rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    <XIcon className="size-3.5" aria-hidden />
                  </button>
                </div>

                {/* 1. Conditions */}
                <div className="space-y-1.5">
                  <div className="font-medium text-foreground">实验条件与原表位置</div>
                  <div className="grid grid-cols-2 gap-x-2 gap-y-1 text-muted-foreground">
                    <span>数据集：{selectedCell.row.run.dataset}</span>
                    <span>证据：{formatEvidenceBadge(selectedCell.cell.evidence)}</span>
                    {selectedConditions.map((c) => (
                      <span key={c.key}>
                        {c.label}：<span className={c.disclosed ? "text-foreground" : "text-muted-foreground"}>{c.value}</span>
                      </span>
                    ))}
                  </div>
                </div>

                {/* 2. Comparability gates (when Ours active) */}
                {selectedCell.cell.comparability ? (
                  <div className="space-y-1 border-t border-border/60 pt-2.5">
                    <div className="font-medium text-foreground">
                      可比性核查（{selectedCell.cell.comparability.requiredGates.length} 项门槛）
                    </div>
                    {selectedCell.cell.comparability.mismatches.length > 0 ? (
                      <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground">
                        {selectedCell.cell.comparability.mismatches.map((m, idx) => (
                          <li key={`${m.gate}-${idx}`}>{m.reason}</li>
                        ))}
                      </ul>
                    ) : selectedCell.cell.comparability.warnings.length > 0 ? (
                      <ul className="list-disc space-y-0.5 pl-4 text-foreground">
                        {selectedCell.cell.comparability.warnings.map((w, idx) => (
                          <li key={`${w.gate}-${idx}`}>{w.reason}</li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-muted-foreground">所有必需条件与硬证据核验一致，可直接计算差值。</p>
                    )}
                  </div>
                ) : null}

                {/* 3. Collapsible "指标怎么来的" */}
                <div className="border-t border-border/60 pt-2.5">
                  <button
                    type="button"
                    data-slot="experiment-derivation-toggle"
                    onClick={() => setDerivationOpen((v) => !v)}
                    className="flex w-full cursor-pointer items-center justify-between text-left font-medium text-foreground"
                  >
                    <span className="inline-flex items-center gap-1">
                      {derivationOpen ? <ChevronDownIcon className="size-3.5" aria-hidden /> : <ChevronRightIcon className="size-3.5" aria-hidden />}
                      指标怎么来的
                    </span>
                    <span
                      data-slot="experiment-derivation-source"
                      className={cn(
                        "rounded border px-1.5 py-0.5 text-xs font-normal",
                        selectedDerivation.isPaperExplicit
                          ? "border-success/35 bg-success/15 text-foreground"
                          : "border-border bg-muted text-muted-foreground",
                      )}
                    >
                      {selectedDerivation.sourceBadge}
                    </span>
                  </button>
                  {derivationOpen ? (
                    <div data-slot="experiment-derivation-body" className="mt-2 space-y-1.5 text-muted-foreground">
                      <p className="text-foreground">{selectedDerivation.zhSummary}</p>
                      <div>计算公式：<span className="font-mono text-foreground">{selectedDerivation.formula}</span></div>
                      <div>输入预处理：<span className="text-foreground">{selectedDerivation.inputPreprocessing}</span></div>
                      <div>汇总口径：<span className="text-foreground">{selectedDerivation.aggregation}</span></div>
                      <div>评测脚本/协议：<span className="text-foreground">{selectedDerivation.evalProtocol}</span></div>
                    </div>
                  ) : null}
                </div>

                {/* 4. Raw evidence & jump */}
                <div className="space-y-2 border-t border-border/60 pt-2.5">
                  <div className="font-medium text-foreground">原始证据摘录</div>
                  <p className="rounded-md bg-muted/50 p-2 font-mono text-xs text-foreground">
                    {selectedCell.cell.evidence?.rawText || "无原文锚点（手动录入）"}
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    data-slot="experiment-provenance-btn"
                    onClick={() => onSelectProvenance?.(buildSentencePayloadFromCell(selectedCell.row, selectedCell.cell))}
                  >
                    <ExternalLinkIcon className="size-3" aria-hidden />
                    查看原文出处
                  </Button>
                </div>
              </aside>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Secondary View 2: Method recipes */}
      {subView === "recipes" ? (
        <div data-slot="experiment-recipes-view" className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto">
          {recipes.length === 0 ? (
            <Empty className="border border-dashed border-border py-12">
              <EmptyHeader>
                <EmptyTitle>暂无方法配方档案</EmptyTitle>
                <EmptyDescription>论文解析完成后将自动汇总方法骨架、核心组件、超参与同方法消融行。</EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            recipes.map((recipe) => {
              const focused = focusedMethodId === recipe.method.methodId
              const sampleRun = recipe.mainRuns[0]?.run ?? recipe.ablationRuns[0]?.run
              return (
                <article
                  key={recipe.method.methodId}
                  data-slot="experiment-recipe-card"
                  data-focused={focused ? "true" : "false"}
                  className={cn(
                    "flex flex-col gap-2.5 rounded-lg border bg-card p-4 text-xs",
                    focused ? "border-foreground/50" : "border-border",
                  )}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-2">
                    <div>
                      <span className="text-sm font-semibold text-foreground">{recipe.method.name}</span>
                      <span className="ml-2 text-muted-foreground">
                        {recipe.method.isProposed ? "本文方法" : "基线方法"}
                        {recipe.paperTitle ? ` · ${recipe.paperTitle}` : ""}
                      </span>
                    </div>
                    {recipe.method.archFigureId && onOpenArchitectureFigure ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        data-slot="experiment-recipe-arch-btn"
                        onClick={() => onOpenArchitectureFigure(recipe.method.archFigureId!)}
                      >
                        <LayersIcon className="size-3" aria-hidden />
                        查看架构图
                      </Button>
                    ) : null}
                  </div>

                  <p className="text-sm text-foreground">
                    {recipe.method.archSummaryZh || "未披露架构骨架（离线或基线仅录名称）。"}
                  </p>

                  {recipe.method.components.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-muted-foreground">核心组件：</span>
                      {recipe.method.components.map((comp, i) => (
                        <span key={`${comp.role}-${i}`} className="rounded border border-border bg-muted/40 px-2 py-0.5 text-foreground">
                          {comp.role}: {comp.name}
                        </span>
                      ))}
                    </div>
                  ) : null}

                  {recipe.method.hyperparams.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-muted-foreground">关键超参：</span>
                      {recipe.method.hyperparams.map((hp, i) => (
                        <span key={`${hp.key}-${i}`} className="rounded border border-border bg-background px-2 py-0.5 font-mono text-foreground">
                          {hp.label}={hp.raw}
                        </span>
                      ))}
                    </div>
                  ) : null}

                  {sampleRun ? (
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground">
                      <span>数据集：<span className="text-foreground">{sampleRun.dataset}</span></span>
                      {formatRunConditions(sampleRun).map((c) => (
                        <span key={c.key}>{c.label}：<span className={c.disclosed ? "text-foreground" : ""}>{c.value}</span></span>
                      ))}
                    </div>
                  ) : null}

                  {recipe.ablationRuns.length > 0 ? (
                    <div className="border-t border-border/60 pt-2">
                      <div className="mb-1 font-medium text-foreground">同方法消融行（{recipe.ablationRuns.length}）</div>
                      <div className="space-y-1">
                        {recipe.ablationRuns.map((ab) => (
                          <div key={ab.run.runId} data-slot="experiment-ablation-row" className="flex flex-wrap items-center justify-between gap-2 rounded bg-muted/30 px-2.5 py-1.5">
                            <span className="font-medium text-foreground">{ab.run.variantLabel || "消融变体"}</span>
                            <span className="font-mono text-muted-foreground">
                              {ab.metrics.map((m) => `${m.metric.displayName}=${m.metric.canonicalValue}${m.metric.canonicalUnit ? ` ${m.metric.canonicalUnit}` : ""}`).join(" · ")}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </article>
              )
            })
          )}
        </div>
      ) : null}
      </div>
    </div>
  )
}
