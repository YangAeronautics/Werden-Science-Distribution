import type {
  ResearchExperimentEntry,
  ResearchExperimentMetricDirection,
} from "./registry/blocks/agent-ui/research-workbench/research-types.ts"

const TASK_DOMAIN_ZH: Record<string, string> = {
  "3dgs-slam": "三维高斯同步定位与建图（3DGS-SLAM）",
  "slam": "同步定位与建图（SLAM）",
  "3d reconstruction": "三维场景重建（3D Reconstruction）",
  "novel view synthesis": "新视角合成（Novel View Synthesis）",
  "hypersonic aerothermodynamics": "高超声速气动热防护（Hypersonic Aerothermodynamics）",
  "aerothermodynamics": "气动热力学（Aerothermodynamics）",
  "general": "通用科研评测任务",
}

const DATASET_DESC_ZH: Record<string, string> = {
  "replica": "高保真室内三维场景重建与渲染标准数据集",
  "tum-rgbd": "真实室内相机运动轨迹与动态干扰序列数据集",
  "tum": "TUM 室内 RGB-D 视觉里程计标准数据集",
  "scannet": "大规模真实室内 RGB-D 三维扫描基准数据集",
  "kitti": "自动驾驶室外大尺度激光/视觉里程计数据集",
  "euroc": "无人机微小型飞行器视觉惯性导航数据集",
  "mach 6 blowdown tunnel": "马赫 6 暂冲式高超声速风洞气动热实验基准",
}

const METRIC_ZH: Record<string, { zhName: string; briefZh: string }> = {
  "psnr": { zhName: "峰值信噪比", briefZh: "渲染画质" },
  "ate rmse": { zhName: "绝对轨迹误差", briefZh: "定位精度" },
  "ate": { zhName: "绝对轨迹误差", briefZh: "定位精度" },
  "rpe": { zhName: "相对位姿误差", briefZh: "局部漂移" },
  "ssim": { zhName: "结构相似度", briefZh: "图像保真" },
  "lpips": { zhName: "感知差异", briefZh: "视觉失真" },
  "fps": { zhName: "每秒帧数", briefZh: "实时速度" },
  "l/d": { zhName: "升阻比", briefZh: "气动效率" },
  "peak qw": { zhName: "驻点峰值热流", briefZh: "热载荷" },
  "memory": { zhName: "显存占用", briefZh: "资源开销" },
  "params": { zhName: "参数量", briefZh: "模型规模" },
}

const SETTING_TOKEN_ZH: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bMonocular\b/gi, "单目相机"],
  [/\bUncalibrated\b/gi, "免标定"],
  [/\bCompact GS\b/gi, "紧凑高斯"],
  [/\bDynamic\s*\/\s*Motion Filter\b/gi, "动态场景 · 运动滤波"],
  [/\bMotion Filter\b/gi, "运动滤波"],
  [/\breal-world\b/gi, "真实室内序列"],
  [/\b(\d+)-scene avg\b/gi, "$1 场景均值"],
  [/\bOpaque\/Transparent Split\b/gi, "不透明/透明高斯解耦"],
  [/\bAnisotropic 3DGS\b/gi, "各向异性 3DGS"],
  [/\bIsotropic 3DGS\b/gi, "各向同性 3DGS"],
  [/\bRGB-D\b/gi, "RGB-D（彩色+深度）"],
  [/\bStereo\b/gi, "双目相机"],
]

export function formatTaskDomainHeading(domain: string): {
  titleZh: string
  rawTag?: string
} {
  const trimmed = domain.trim() || "General"
  const mapped = TASK_DOMAIN_ZH[trimmed.toLowerCase()]
  if (mapped) return { titleZh: mapped }
  return { titleZh: trimmed, rawTag: "研究任务领域" }
}

export function formatDatasetMeta(dataset: string): {
  name: string
  descZh: string
} {
  const trimmed = dataset.trim() || "Benchmark"
  const descZh = DATASET_DESC_ZH[trimmed.toLowerCase()] ?? "论文定量对比评测基准数据集"
  return { name: trimmed, descZh }
}

export function formatMetricDisplay(metricName: string): {
  primaryLabel: string
  subLabel?: string
} {
  const trimmed = metricName.trim()
  const hit = METRIC_ZH[trimmed.toLowerCase()]
  if (!hit) return { primaryLabel: trimmed }
  return {
    primaryLabel: `${hit.zhName}（${trimmed}）`,
    subLabel: hit.briefZh,
  }
}

export function formatDirectionNoteZh(dir: ResearchExperimentMetricDirection): string {
  if (dir === "higher_better") return "越高越优 ↑"
  if (dir === "lower_better") return "越低越优 ↓"
  return "参考指标 —"
}

export function formatSettingZh(setting: string): string {
  const trimmed = setting.trim()
  if (!trimmed) return ""
  let out = trimmed
  for (const [pattern, replacement] of SETTING_TOKEN_ZH) {
    out = out.replace(pattern, replacement)
  }
  return out
}

export function describeExperimentOrigin(entry: ResearchExperimentEntry): {
  sourceKindLabel: string
  detailZh: string
  isAutoExtracted: boolean
} {
  if (entry.provenanceStatus === "live" || entry.provenanceStatus === "stale") {
    const pagePart = entry.page !== null ? `第 ${entry.page} 页` : "正文"
    const paperPart = entry.paperTitle ? `《${entry.paperTitle}》` : "本库已导入论文"
    return {
      sourceKindLabel: "论文原文自动抽取",
      detailZh: `自动抽取自 ${paperPart} ${pagePart}`,
      isAutoExtracted: true,
    }
  }
  const cite = entry.sourceCitation || entry.paperTitle || "外部文献"
  return {
    sourceKindLabel: "手动快速录入",
    detailZh: entry.unanchoredReason ? `${cite}（${entry.unanchoredReason}）` : `手动录入自 ${cite}`,
    isAutoExtracted: false,
  }
}


import {
  canonicalizeMetricValue,
  computeCompareKey,
  computeMetricCompareOutcome,
  evaluateExperimentComparability,
  findMetricRegistryEntry,
  normalizeExperimentKey,
  type ExpMethodRecord,
  type ExpMetricRecord,
  type ExpRunRecord,
  type ExperimentComparabilityResult,
  type ExperimentEvidenceRecord,
  type ExperimentV2CompareCell,
  type ExperimentV2CompareResult,
  type ExperimentV2CompareRow,
  type ExperimentV2MethodRecipe,
  type ExperimentV2OursInput,
  type MetricCategory,
  type MetricDerivationInfo,
} from "@werden-science/dsh-contracts"

export interface ComparabilityBadgeView {
  readonly label: string
  readonly tone: "success" | "warning" | "muted"
  readonly detailZh: string
}

export function formatComparabilityBadge(
  comp: ExperimentComparabilityResult | null | undefined,
): ComparabilityBadgeView {
  if (!comp) {
    return { label: "原值", tone: "muted", detailZh: "未开启 Ours 同条件比对" }
  }
  if (comp.status === "comparable") {
    return { label: "同条件可比", tone: "success", detailZh: "全部硬门槛一致，可直接比较差值" }
  }
  if (comp.status === "comparable_with_warning") {
    return {
      label: "硬件有差异",
      tone: "warning",
      detailZh: comp.warnings.map((w) => w.reason).join("；") || "硬件存在差异（精度类仅提示）",
    }
  }
  return {
    label: "条件不可比",
    tone: "muted",
    detailZh: comp.mismatches.map((m) => m.reason).join("；") || "缺少必需条件或硬溯源，禁止计算差值",
  }
}

export interface FormattedConditionItem {
  readonly key: string
  readonly label: string
  readonly value: string
  readonly disclosed: boolean
}

export function formatRunConditions(run: Pick<ExpRunRecord, "split" | "modality" | "resolution" | "hardware" | "protocol">): FormattedConditionItem[] {
  const fields: readonly [string, string, string][] = [
    ["split", "划分", run.split],
    ["modality", "模态", run.modality],
    ["resolution", "分辨率", run.resolution],
    ["hardware", "硬件", run.hardware],
    ["protocol", "协议", run.protocol],
  ]
  return fields.map(([key, label, raw]) => {
    const trimmed = raw.trim()
    return {
      key,
      label,
      value: trimmed || "未披露",
      disclosed: trimmed.length > 0,
    }
  })
}

export interface MetricDerivationView {
  readonly sourceBadge: "论文披露" | "通用参考"
  readonly isPaperExplicit: boolean
  readonly zhSummary: string
  readonly formula: string
  readonly inputPreprocessing: string
  readonly aggregation: string
  readonly evalProtocol: string
  readonly evidenceSentenceIds: readonly string[]
}

export function formatMetricDerivationView(
  derivation: MetricDerivationInfo | undefined,
  metricKey: string,
): MetricDerivationView {
  if (derivation && derivation.source === "paper_explicit") {
    return {
      sourceBadge: "论文披露",
      isPaperExplicit: true,
      zhSummary: derivation.zhSummary?.trim() || "论文正文披露该指标口径",
      formula: derivation.formula?.trim() || "未披露",
      inputPreprocessing: derivation.inputPreprocessing?.trim() || "未披露",
      aggregation: derivation.aggregation?.trim() || "未披露",
      evalProtocol: derivation.evalProtocol?.trim() || "未披露",
      evidenceSentenceIds: derivation.evidenceSentenceIds ?? [],
    }
  }
  const reg = findMetricRegistryEntry(metricKey)
  return {
    sourceBadge: "通用参考",
    isPaperExplicit: false,
    zhSummary: derivation?.zhSummary?.trim() || reg?.generalDefinitionZh || "论文未披露该指标的具体计算口径。",
    formula: derivation?.formula?.trim() || reg?.generalFormula || "未披露",
    inputPreprocessing: "未披露",
    aggregation: "未披露",
    evalProtocol: "未披露",
    evidenceSentenceIds: [],
  }
}

export function formatEvidenceBadge(evidence: ExperimentEvidenceRecord | null | undefined): string {
  if (!evidence) return "手动 / 未锚定"
  if (evidence.kind === "table_cell") {
    const coord =
      typeof evidence.r === "number" && typeof evidence.c === "number"
        ? `R${evidence.r}C${evidence.c}`
        : "单元格"
    const pagePart = evidence.page !== null && evidence.page !== undefined ? `P.${evidence.page} · ` : ""
    return `${pagePart}表 ${coord}${evidence.status === "live" ? " ✓" : "（旧版）"}`
  }
  const pagePart = evidence.page !== null && evidence.page !== undefined ? `P.${evidence.page} ` : ""
  return `${pagePart}原句${evidence.status === "live" ? " ✓" : "（旧版）"}`
}

function inferModalityFromSetting(setting: string): string {
  if (/\bRGB-?D\b/iu.test(setting)) return "RGB-D"
  if (/\bMonocular\b/iu.test(setting)) return "Monocular"
  if (/\bStereo\b/iu.test(setting)) return "Stereo"
  return ""
}

/** Deterministic fallback projection when caller only passes legacy `experiments` entries. */
export function projectLegacyEntriesToV2Compare(
  entries: readonly ResearchExperimentEntry[],
  ours?: ExperimentV2OursInput,
): ExperimentV2CompareResult {
  const colSet = new Set<string>()
  const rows: ExperimentV2CompareRow[] = []

  const oursMap = new Map<
    string,
    { canonicalValue: number; canonicalUnit: string; direction: ResearchExperimentMetricDirection; category: MetricCategory }
  >()
  if (ours) {
    for (const om of ours.metrics) {
      const spec = findMetricRegistryEntry(om.metricKey)
      const key = spec ? spec.metricKey : normalizeExperimentKey(om.metricKey)
      const conv = canonicalizeMetricValue(om.value, om.unit ?? "", spec)
      oursMap.set(key, {
        canonicalValue: conv.canonicalValue,
        canonicalUnit: conv.canonicalUnit,
        direction: om.direction ?? spec?.direction ?? "neutral",
        category: spec?.category ?? "accuracy",
      })
    }
  }

  for (const entry of entries) {
    const modality = inferModalityFromSetting(entry.setting)
    const split = entry.setting.trim()
    const method: ExpMethodRecord = {
      methodId: `legacy-mth-${entry.entryId}`,
      paperId: entry.paperId,
      name: entry.methodName,
      isProposed: false,
      archSummaryZh: entry.conclusionZh || "",
      components: [],
      hyperparams: [],
      methodSentenceIds: entry.sentenceId ? [entry.sentenceId] : [],
      profileLevel: "name_only",
      migrationStatus: "legacy_pending",
      updatedAt: entry.updatedAt,
    }
    const run: ExpRunRecord = {
      runId: `legacy-run-${entry.entryId}`,
      paperId: entry.paperId,
      methodId: method.methodId,
      runKind: /ablation/iu.test(entry.setting) ? "ablation" : "main",
      variantLabel: "",
      taskDomain: entry.taskDomain || "General",
      dataset: entry.dataset,
      split,
      modality,
      resolution: "",
      hardware: "",
      protocol: "",
      extra: {},
      compareKey: computeCompareKey(entry.dataset, split, modality),
      extractionMode: entry.provenanceStatus === "live" ? "offline" : "manual",
      publishedYm: entry.publishedYm,
      publishedPrecision: entry.publishedYm.length === 7 ? "month" : entry.publishedYm.length === 4 ? "year" : "unknown",
      migrationStatus: "legacy_pending",
      updatedAt: entry.updatedAt,
    }
    const evidence: ExperimentEvidenceRecord | null = entry.sentenceQuote
      ? {
          evidenceId: `legacy-ev-${entry.entryId}`,
          paperId: entry.paperId,
          kind: "sentence",
          docChecksum: entry.documentChecksum,
          status: entry.provenanceStatus,
          rawText: entry.sentenceQuote,
          page: entry.page,
          ...(entry.sentenceId ? { sentenceId: entry.sentenceId } : {}),
          ...(entry.unanchoredReason ? { unanchoredReason: entry.unanchoredReason } : {}),
          updatedAt: entry.updatedAt,
        }
      : null

    const cells: Record<string, ExperimentV2CompareCell> = {}
    let hasHardBlocker = false
    let hasDirectMatch = false

    for (const m of entry.metrics) {
      const spec = findMetricRegistryEntry(m.metricName)
      const metricKey = spec ? spec.metricKey : normalizeExperimentKey(m.metricName)
      const conv = canonicalizeMetricValue(m.value, m.unit ?? "", spec)
      const category: MetricCategory = spec?.category ?? (m.direction === "neutral" ? "neutral" : "accuracy")
      colSet.add(metricKey)

      const metricRec: ExpMetricRecord = {
        metricRowId: `legacy-mtr-${entry.entryId}-${metricKey}`,
        runId: run.runId,
        metricKey,
        displayName: spec?.displayName ?? m.metricName,
        rawValue: m.value,
        rawUnit: m.unit ?? "",
        canonicalValue: conv.canonicalValue,
        canonicalUnit: conv.canonicalUnit,
        direction: m.direction,
        verified: entry.provenanceStatus === "live" ? "exact" : "manual",
        evidenceId: evidence?.evidenceId ?? null,
        ...(spec
          ? {
              derivation: {
                source: "general_knowledge",
                zhSummary: spec.generalDefinitionZh,
                ...(spec.generalFormula ? { formula: spec.generalFormula } : {}),
              },
            }
          : {}),
      }

      const oursMetric = ours ? oursMap.get(metricKey) : undefined
      if (ours && oursMetric) {
        const comp = evaluateExperimentComparability(
          {
            dataset: ours.dataset,
            split: ours.split,
            modality: ours.modality,
            hardware: ours.hardware ?? "",
            metricKey,
            canonicalUnit: oursMetric.canonicalUnit,
            hasEvidence: false,
            evidenceStatus: "unanchored",
            isManualOurs: true,
          },
          {
            dataset: run.dataset,
            split: run.split,
            modality: run.modality,
            hardware: run.hardware,
            metricKey,
            canonicalUnit: metricRec.canonicalUnit,
            hasEvidence: evidence !== null,
            evidenceStatus: evidence?.status ?? "unanchored",
          },
          category,
        )
        if (!comp.canComputeDelta) {
          hasHardBlocker = true
          cells[metricKey] = {
            metric: metricRec,
            evidence,
            category,
            comparability: comp,
            oursCanonicalValue: oursMetric.canonicalValue,
            delta: null,
            outcome: "not_comparable",
          }
        } else {
          hasDirectMatch = true
          const delta = Number((oursMetric.canonicalValue - metricRec.canonicalValue).toFixed(4))
          const formattedDelta = delta === 0 ? "0" : `${delta > 0 ? "+" : ""}${delta}`
          const outcome = computeMetricCompareOutcome(delta, oursMetric.direction ?? metricRec.direction, category)
          cells[metricKey] = {
            metric: metricRec,
            evidence,
            category,
            comparability: comp,
            oursCanonicalValue: oursMetric.canonicalValue,
            delta,
            formattedDelta,
            outcome,
          }
        }
      } else {
        const ready =
          Boolean(run.dataset.trim() && run.split.trim() && run.modality.trim()) &&
          evidence !== null &&
          evidence.status === "live" &&
          (category !== "efficiency" || Boolean(run.hardware.trim()))
        if (!ready) hasHardBlocker = true
        else hasDirectMatch = true
        cells[metricKey] = {
          metric: metricRec,
          evidence,
          category,
          comparability: null,
          delta: null,
          outcome: "not_comparable",
        }
      }
    }

    rows.push({
      run,
      method,
      paperTitle: entry.paperTitle,
      comparableGroup: !hasHardBlocker && hasDirectMatch ? "direct" : "conditional",
      cells,
    })
  }

  const directRows = rows.filter((r) => r.comparableGroup === "direct")
  const conditionalRows = rows.filter((r) => r.comparableGroup === "conditional")
  return {
    metricColumns: [...colSet],
    rows: [...directRows, ...conditionalRows],
    directRows,
    conditionalRows,
  }
}

export function projectLegacyEntriesToV2Recipes(
  entries: readonly ResearchExperimentEntry[],
): ExperimentV2MethodRecipe[] {
  const projected = projectLegacyEntriesToV2Compare(entries)
  return projected.rows.map((row) => ({
    method: row.method,
    paperTitle: row.paperTitle,
    mainRuns:
      row.run.runKind !== "ablation"
        ? [{ run: row.run, metrics: Object.values(row.cells).map((c) => ({ metric: c.metric, evidence: c.evidence })) }]
        : [],
    ablationRuns:
      row.run.runKind === "ablation"
        ? [{ run: row.run, metrics: Object.values(row.cells).map((c) => ({ metric: c.metric, evidence: c.evidence })) }]
        : [],
  }))
}

/** Re-evaluates a V2 compare table locally against an inline Ours row under the 5/6-gate rules. */
export function applyOursToV2Compare(
  base: ExperimentV2CompareResult,
  ours: ExperimentV2OursInput,
): ExperimentV2CompareResult {
  const oursMap = new Map<
    string,
    { canonicalValue: number; canonicalUnit: string; direction: ResearchExperimentMetricDirection; category: MetricCategory }
  >()
  for (const om of ours.metrics) {
    const spec = findMetricRegistryEntry(om.metricKey)
    const key = spec ? spec.metricKey : normalizeExperimentKey(om.metricKey)
    const conv = canonicalizeMetricValue(om.value, om.unit ?? "", spec)
    oursMap.set(key, {
      canonicalValue: conv.canonicalValue,
      canonicalUnit: conv.canonicalUnit,
      direction: om.direction ?? spec?.direction ?? "neutral",
      category: spec?.category ?? "accuracy",
    })
  }

  const nextRows: ExperimentV2CompareRow[] = base.rows.map((row) => {
    const nextCells: Record<string, ExperimentV2CompareCell> = {}
    let hasHardBlocker = false
    let hasDirectMatch = false

    for (const [key, cell] of Object.entries(row.cells)) {
      const oursMetric = oursMap.get(key)
      if (!oursMetric) {
        nextCells[key] = cell
        continue
      }
      const comp = evaluateExperimentComparability(
        {
          dataset: ours.dataset,
          split: ours.split,
          modality: ours.modality,
          hardware: ours.hardware ?? "",
          metricKey: key,
          canonicalUnit: oursMetric.canonicalUnit,
          hasEvidence: false,
          evidenceStatus: "unanchored",
          isManualOurs: true,
        },
        {
          dataset: row.run.dataset,
          split: row.run.split,
          modality: row.run.modality,
          hardware: row.run.hardware,
          metricKey: key,
          canonicalUnit: cell.metric.canonicalUnit,
          hasEvidence: cell.evidence !== null,
          evidenceStatus: cell.evidence?.status ?? "unanchored",
        },
        cell.category,
      )
      if (!comp.canComputeDelta) {
        hasHardBlocker = true
        nextCells[key] = {
          ...cell,
          comparability: comp,
          oursCanonicalValue: oursMetric.canonicalValue,
          delta: null,
          formattedDelta: undefined,
          outcome: "not_comparable",
        }
      } else {
        hasDirectMatch = true
        const delta = Number((oursMetric.canonicalValue - cell.metric.canonicalValue).toFixed(4))
        const formattedDelta = delta === 0 ? "0" : `${delta > 0 ? "+" : ""}${delta}`
        const outcome = computeMetricCompareOutcome(delta, oursMetric.direction ?? cell.metric.direction, cell.category)
        nextCells[key] = {
          ...cell,
          comparability: comp,
          oursCanonicalValue: oursMetric.canonicalValue,
          delta,
          formattedDelta,
          outcome,
        }
      }
    }

    return {
      ...row,
      comparableGroup: !hasHardBlocker && hasDirectMatch ? "direct" : "conditional",
      cells: nextCells,
    }
  })

  const directRows = nextRows.filter((r) => r.comparableGroup === "direct")
  const conditionalRows = nextRows.filter((r) => r.comparableGroup === "conditional")
  return {
    metricColumns: base.metricColumns,
    rows: [...directRows, ...conditionalRows],
    directRows,
    conditionalRows,
  }
}
