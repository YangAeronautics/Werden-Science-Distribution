import type {
  ResearchExperimentMetricDirection as ExperimentMetricDirection,
  ResearchProvenanceStatus as ProvenanceStatus,
} from "./research-types.ts"

export type TableExtractionMethod =
  | 'mineru_html'
  | 'find_tables_lines'
  | 'find_tables_text'
  | 'cell_grid'

export type TableGridQuality = 'high' | 'low'

export type ExperimentEvidenceKind = 'table_cell' | 'sentence'

export type ExperimentEvidenceStatus = ProvenanceStatus

export type MethodComponentSource = 'explicit' | 'inferred' | 'user'

export type MethodProfileLevel = 'rich' | 'basic' | 'name_only'

export type ExpRunKind = 'main' | 'ablation' | 'efficiency' | 'other'

export type ExpExtractionMode = 'llm' | 'offline' | 'manual'

export type ExpPublishedPrecision = 'month' | 'year' | 'unknown'

export type ExpMetricVerifiedKind = 'exact' | 'rounded' | 'manual'

export type MetricCategory = 'accuracy' | 'efficiency' | 'neutral'

export type MetricUnitKind =
  | 'ratio01'
  | 'percent'
  | 'length'
  | 'time'
  | 'mem'
  | 'db'
  | 'rate'
  | 'count'
  | 'other'

export type MetricDerivationSource = 'paper_explicit' | 'general_knowledge'

export type ExperimentMigrationStatus = 'v2_ready' | 'legacy_pending'

export interface TableCellRecord {
  readonly r: number
  readonly c: number
  readonly rs: number
  readonly cs: number
  readonly text: string
  readonly bbox?: readonly [number, number, number, number] | undefined
  readonly spanInferred?: boolean | undefined
}

export interface TableStructureRecord {
  readonly tableId: string
  readonly paperId: string
  readonly parseId: string
  readonly docChecksum: string
  readonly page: number | null
  readonly caption: string
  readonly footnotes: string
  readonly method: TableExtractionMethod
  readonly headerRows: number
  readonly cells: readonly TableCellRecord[]
  readonly gridQuality: TableGridQuality
  readonly figureMaterialId?: string | undefined
  readonly updatedAt: number
}

export interface ExperimentEvidenceRecord {
  readonly evidenceId: string
  readonly paperId: string
  readonly kind: ExperimentEvidenceKind
  readonly docChecksum: string
  readonly status: ExperimentEvidenceStatus
  readonly rawText: string
  readonly page?: number | null | undefined
  readonly tableId?: string | undefined
  readonly r?: number | undefined
  readonly c?: number | undefined
  readonly rowHeader?: string | undefined
  readonly colHeaderPath?: readonly string[] | undefined
  readonly sentenceId?: string | undefined
  readonly charStart?: number | undefined
  readonly charEnd?: number | undefined
  readonly unanchoredReason?: string | undefined
  readonly updatedAt: number
}

export interface ExpMethodComponent {
  readonly role: string
  readonly name: string
  readonly src: MethodComponentSource
  readonly evidenceId?: string | undefined
}

export interface ExpMethodHyperparam {
  readonly key: string
  readonly label: string
  readonly raw: string
  readonly num?: number | undefined
  readonly unit?: string | undefined
  readonly src: MethodComponentSource
  readonly evidenceId?: string | undefined
}

export interface ExpMethodRecord {
  readonly methodId: string
  readonly paperId: string
  readonly name: string
  readonly isProposed: boolean
  readonly archSummaryZh: string
  readonly components: readonly ExpMethodComponent[]
  readonly hyperparams: readonly ExpMethodHyperparam[]
  readonly archFigureId?: string | undefined
  readonly methodSentenceIds: readonly string[]
  readonly profileLevel: MethodProfileLevel
  readonly migrationStatus: ExperimentMigrationStatus
  readonly updatedAt: number
}

export interface ExpRunRecord {
  readonly runId: string
  readonly paperId: string
  readonly methodId: string
  readonly runKind: ExpRunKind
  readonly variantLabel: string
  readonly taskDomain: string
  readonly dataset: string
  readonly split: string
  readonly modality: string
  readonly resolution: string
  readonly hardware: string
  readonly protocol: string
  readonly extra: Readonly<Record<string, unknown>>
  readonly compareKey: string
  readonly extractionMode: ExpExtractionMode
  readonly publishedYm: string
  readonly publishedPrecision: ExpPublishedPrecision
  readonly migrationStatus: ExperimentMigrationStatus
  readonly updatedAt: number
}

/** Explains how a metric is computed/sourced, explicitly separating paper disclosure from general reference. */
export interface MetricDerivationInfo {
  readonly source: MetricDerivationSource
  readonly zhSummary?: string | undefined
  readonly formula?: string | undefined
  readonly inputPreprocessing?: string | undefined
  readonly aggregation?: string | undefined
  readonly evalProtocol?: string | undefined
  readonly evidenceSentenceIds?: readonly string[] | undefined
}

export interface ExpMetricRecord {
  readonly metricRowId: string
  readonly runId: string
  readonly metricKey: string
  readonly displayName: string
  readonly rawValue: number
  readonly rawUnit: string
  readonly std?: number | undefined
  readonly canonicalValue: number
  readonly canonicalUnit: string
  readonly direction: ExperimentMetricDirection
  readonly verified: ExpMetricVerifiedKind
  readonly evidenceId: string | null
  readonly derivation?: MetricDerivationInfo | undefined
}

export interface MetricUnitRule {
  readonly fromUnit: string
  readonly scale: number
  readonly offset?: number | undefined
  readonly note?: string | undefined
}

export interface MetricRegistryEntry {
  readonly metricKey: string
  readonly displayName: string
  readonly zhName: string
  readonly category: MetricCategory
  readonly canonicalUnit: string
  readonly direction: ExperimentMetricDirection
  readonly kind: MetricUnitKind
  readonly aliases: readonly string[]
  readonly unitRules: readonly MetricUnitRule[]
  readonly generalDefinitionZh: string
  readonly generalFormula?: string | undefined
}

export type ComparabilityStatus = 'comparable' | 'comparable_with_warning' | 'not_comparable'

export type ComparabilityGateKey =
  | 'dataset'
  | 'split'
  | 'modality'
  | 'metric_unit'
  | 'hard_evidence'
  | 'hardware'

export interface ComparabilityMismatch {
  readonly gate: ComparabilityGateKey
  readonly reason: string
  readonly leftValue?: string | undefined
  readonly rightValue?: string | undefined
}

export interface ExperimentComparabilityResult {
  readonly status: ComparabilityStatus
  readonly canComputeDelta: boolean
  readonly category: MetricCategory
  readonly requiredGates: readonly ComparabilityGateKey[]
  readonly mismatches: readonly ComparabilityMismatch[]
  readonly warnings: readonly ComparabilityMismatch[]
}

export interface ComparabilityTarget {
  readonly dataset: string
  readonly split: string
  readonly modality: string
  readonly hardware: string
  readonly resolution?: string | undefined
  readonly metricKey: string
  readonly canonicalUnit: string
  readonly evidenceStatus: ExperimentEvidenceStatus
  readonly hasEvidence: boolean
  readonly isManualOurs?: boolean | undefined
}

export interface ExperimentV2OursMetricInput {
  readonly metricKey: string
  readonly value: number
  readonly unit?: string | undefined
  readonly direction?: ExperimentMetricDirection | undefined
}

export interface ExperimentV2OursInput {
  readonly methodName: string
  readonly dataset: string
  readonly split: string
  readonly modality: string
  readonly hardware?: string | undefined
  readonly resolution?: string | undefined
  readonly metrics: readonly ExperimentV2OursMetricInput[]
}

export interface ExperimentV2CompareQuery {
  readonly taskDomain?: string | undefined
  readonly dataset?: string | undefined
  readonly split?: string | undefined
  readonly modality?: string | undefined
  readonly hardware?: string | undefined
  readonly runKind?: ExpRunKind | undefined
  readonly metricKeys?: readonly string[] | undefined
  readonly paperId?: string | undefined
  readonly ours?: ExperimentV2OursInput | undefined
  readonly limit?: number | undefined
}

export type ExperimentCompareOutcome = 'win' | 'loss' | 'tie' | 'neutral' | 'not_comparable'

export interface ExperimentV2CompareCell {
  readonly metric: ExpMetricRecord
  readonly evidence: ExperimentEvidenceRecord | null
  readonly category: MetricCategory
  readonly comparability: ExperimentComparabilityResult | null
  readonly oursCanonicalValue?: number | undefined
  readonly delta: number | null
  readonly formattedDelta?: string | undefined
  readonly outcome: ExperimentCompareOutcome
}

export interface ExperimentV2CompareRow {
  readonly run: ExpRunRecord
  readonly method: ExpMethodRecord
  readonly paperTitle: string
  readonly comparableGroup: 'direct' | 'conditional'
  readonly cells: Readonly<Record<string, ExperimentV2CompareCell>>
}

export interface ExperimentV2CompareResult {
  readonly metricColumns: readonly string[]
  readonly rows: readonly ExperimentV2CompareRow[]
  readonly directRows: readonly ExperimentV2CompareRow[]
  readonly conditionalRows: readonly ExperimentV2CompareRow[]
}

export interface ExperimentV2MethodRecipe {
  readonly method: ExpMethodRecord
  readonly paperTitle: string
  readonly mainRuns: readonly {
    readonly run: ExpRunRecord
    readonly metrics: readonly {
      readonly metric: ExpMetricRecord
      readonly evidence: ExperimentEvidenceRecord | null
    }[]
  }[]
  readonly ablationRuns: readonly {
    readonly run: ExpRunRecord
    readonly metrics: readonly {
      readonly metric: ExpMetricRecord
      readonly evidence: ExperimentEvidenceRecord | null
    }[]
  }[]
}

export const ACCURACY_COMPARABILITY_GATES = Object.freeze([
  'dataset',
  'split',
  'modality',
  'metric_unit',
  'hard_evidence',
] as const satisfies readonly ComparabilityGateKey[])

export const EFFICIENCY_COMPARABILITY_GATES = Object.freeze([
  'dataset',
  'split',
  'modality',
  'metric_unit',
  'hard_evidence',
  'hardware',
] as const satisfies readonly ComparabilityGateKey[])

export const BUILTIN_METRIC_REGISTRY: readonly MetricRegistryEntry[] = Object.freeze([
  {
    metricKey: 'psnr',
    displayName: 'PSNR',
    zhName: '峰值信噪比',
    category: 'accuracy',
    canonicalUnit: 'dB',
    direction: 'higher_better',
    kind: 'db',
    aliases: ['psnr', 'peak signal-to-noise ratio'],
    unitRules: [{ fromUnit: 'db', scale: 1 }],
    generalDefinitionZh: '衡量重建图像与真实图像像素级均方误差的对数比值，越高代表画质越接近真值。',
    generalFormula: '10 * log10(MAX^2 / MSE)',
  },
  {
    metricKey: 'ssim',
    displayName: 'SSIM',
    zhName: '结构相似性',
    category: 'accuracy',
    canonicalUnit: '',
    direction: 'higher_better',
    kind: 'ratio01',
    aliases: ['ssim', 'structural similarity'],
    unitRules: [],
    generalDefinitionZh: '从亮度、对比度与结构三方面衡量图像相似度，通常位于 [0, 1]（绝不按百分比自动换算）。',
    generalFormula: '(2*mu_x*mu_y + c1)(2*sigma_xy + c2) / ((mu_x^2 + mu_y^2 + c1)(sigma_x^2 + sigma_y^2 + c2))',
  },
  {
    metricKey: 'lpips',
    displayName: 'LPIPS',
    zhName: '感知图像块距离',
    category: 'accuracy',
    canonicalUnit: '',
    direction: 'lower_better',
    kind: 'ratio01',
    aliases: ['lpips', 'learned perceptual image patch similarity'],
    unitRules: [],
    generalDefinitionZh: '基于深度网络特征计算的感知距离，越低代表视觉感知越接近真值（不按百分比换算）。',
    generalFormula: 'sum_l w_l * ||phi_l(x) - phi_l(y)||_2^2',
  },
  {
    metricKey: 'iou',
    displayName: 'IoU',
    zhName: '交并比',
    category: 'accuracy',
    canonicalUnit: '%',
    direction: 'higher_better',
    kind: 'percent',
    aliases: ['iou', 'miou', 'mean iou'],
    unitRules: [
      { fromUnit: '%', scale: 1 },
      { fromUnit: 'ratio01', scale: 100, note: '0..1 比例转为百分比' },
    ],
    generalDefinitionZh: '预测区域与真值区域的交集除以并集，广泛用于分割与检测定位评测。',
    generalFormula: 'TP / (TP + FP + FN)',
  },
  {
    metricKey: 'dice',
    displayName: 'Dice',
    zhName: 'Dice 相似系数',
    category: 'accuracy',
    canonicalUnit: '%',
    direction: 'higher_better',
    kind: 'percent',
    aliases: ['dice', 'dsc', 'dice score'],
    unitRules: [
      { fromUnit: '%', scale: 1 },
      { fromUnit: 'ratio01', scale: 100 },
    ],
    generalDefinitionZh: '衡量医学或三维分割预测与标注的重叠程度，对前景小目标较敏感。',
    generalFormula: '2 * TP / (2 * TP + FP + FN)',
  },
  {
    metricKey: 'accuracy',
    displayName: 'Accuracy',
    zhName: '准确率',
    category: 'accuracy',
    canonicalUnit: '%',
    direction: 'higher_better',
    kind: 'percent',
    aliases: ['accuracy', 'acc', 'top-1 acc', 'top-1'],
    unitRules: [
      { fromUnit: '%', scale: 1 },
      { fromUnit: 'ratio01', scale: 100 },
    ],
    generalDefinitionZh: '预测正确的样本数占总测试样本数的比例。',
    generalFormula: '(TP + TN) / N',
  },
  {
    metricKey: 'f1',
    displayName: 'F1',
    zhName: 'F1 分数',
    category: 'accuracy',
    canonicalUnit: '%',
    direction: 'higher_better',
    kind: 'percent',
    aliases: ['f1', 'f1-score', 'macro-f1', 'micro-f1'],
    unitRules: [
      { fromUnit: '%', scale: 1 },
      { fromUnit: 'ratio01', scale: 100 },
    ],
    generalDefinitionZh: '精确率与召回率的调和平均，平衡查准率与查全率。',
    generalFormula: '2 * Precision * Recall / (Precision + Recall)',
  },
  {
    metricKey: 'map',
    displayName: 'mAP',
    zhName: '平均精度均值',
    category: 'accuracy',
    canonicalUnit: '%',
    direction: 'higher_better',
    kind: 'percent',
    aliases: ['map', 'ap', 'mean average precision'],
    unitRules: [
      { fromUnit: '%', scale: 1 },
      { fromUnit: 'ratio01', scale: 100 },
    ],
    generalDefinitionZh: '多类别或多 IoU 阈值下 PR 曲线下面积（AP）的平均值。',
    generalFormula: '(1 / C) * sum_c AP_c',
  },
  {
    metricKey: 'ate_rmse',
    displayName: 'ATE RMSE',
    zhName: '绝对轨迹均方根误差',
    category: 'accuracy',
    canonicalUnit: 'cm',
    direction: 'lower_better',
    kind: 'length',
    aliases: ['ate rmse', 'ate', 'rmse ate'],
    unitRules: [
      { fromUnit: 'cm', scale: 1 },
      { fromUnit: 'm', scale: 100 },
      { fromUnit: 'mm', scale: 0.1 },
    ],
    generalDefinitionZh: 'SLAM 估计轨迹经刚体对齐后与真值轨迹的绝对位姿均方根误差，越低越准。',
    generalFormula: 'sqrt((1 / N) * sum_i ||T_est_i - T_gt_i||_2^2)',
  },
  {
    metricKey: 'fps',
    displayName: 'FPS',
    zhName: '帧率',
    category: 'efficiency',
    canonicalUnit: 'FPS',
    direction: 'higher_better',
    kind: 'rate',
    aliases: ['fps', 'frame rate', 'hz'],
    unitRules: [
      { fromUnit: 'fps', scale: 1 },
      { fromUnit: 'hz', scale: 1 },
    ],
    generalDefinitionZh: '系统每秒能够处理或渲染的帧数，强依赖硬件平台与输入分辨率。',
    generalFormula: 'Frames / Second',
  },
  {
    metricKey: 'latency',
    displayName: 'Latency',
    zhName: '推理延迟',
    category: 'efficiency',
    canonicalUnit: 'ms',
    direction: 'lower_better',
    kind: 'time',
    aliases: ['latency', 'runtime', 'inference time'],
    unitRules: [
      { fromUnit: 'ms', scale: 1 },
      { fromUnit: 's', scale: 1000 },
      { fromUnit: 'us', scale: 0.001 },
    ],
    generalDefinitionZh: '单次前向推理或单帧处理耗时，强依赖硬件平台与批量配置。',
    generalFormula: 'Time_per_step (ms)',
  },
  {
    metricKey: 'memory',
    displayName: 'Memory',
    zhName: '显存/内存占用',
    category: 'efficiency',
    canonicalUnit: 'GB',
    direction: 'lower_better',
    kind: 'mem',
    aliases: ['memory', 'vram', 'gpu memory', 'peak memory'],
    unitRules: [
      { fromUnit: 'gb', scale: 1 },
      { fromUnit: 'mb', scale: 0.001 },
      { fromUnit: 'gib', scale: 1.073741824 },
    ],
    generalDefinitionZh: '训练或推理阶段的峰值显存/内存占用量。',
  },
  {
    metricKey: 'params',
    displayName: 'Params',
    zhName: '参数量',
    category: 'neutral',
    canonicalUnit: 'M',
    direction: 'neutral',
    kind: 'count',
    aliases: ['params', 'parameters', '#params'],
    unitRules: [
      { fromUnit: 'm', scale: 1 },
      { fromUnit: 'k', scale: 0.001 },
      { fromUnit: 'b', scale: 1000 },
    ],
    generalDefinitionZh: '模型可学习参数规模，作结构规模参考，不单独参与极值竞优。',
  },
])

export function normalizeExperimentKey(value: string): string {
  return value.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase()
}

export function computeCompareKey(dataset: string, split: string, modality: string): string {
  return `${normalizeExperimentKey(dataset)}|${normalizeExperimentKey(split)}|${normalizeExperimentKey(modality)}`
}

export function findMetricRegistryEntry(
  nameOrKey: string,
  registry: readonly MetricRegistryEntry[] = BUILTIN_METRIC_REGISTRY,
): MetricRegistryEntry | undefined {
  const needle = normalizeExperimentKey(nameOrKey)
  if (!needle) return undefined
  return registry.find(
    entry =>
      normalizeExperimentKey(entry.metricKey) === needle ||
      normalizeExperimentKey(entry.displayName) === needle ||
      entry.aliases.some(alias => normalizeExperimentKey(alias) === needle),
  )
}

export interface CanonicalizedMetricResult {
  readonly canonicalValue: number
  readonly canonicalUnit: string
  readonly converted: boolean
  readonly unitCompatible: boolean
}

export function canonicalizeMetricValue(
  rawValue: number,
  rawUnit: string,
  spec: MetricRegistryEntry | undefined,
): CanonicalizedMetricResult {
  const cleanUnit = rawUnit.trim()
  if (!spec) {
    return {
      canonicalValue: rawValue,
      canonicalUnit: cleanUnit,
      converted: false,
      unitCompatible: true,
    }
  }
  const canonicalNorm = normalizeExperimentKey(spec.canonicalUnit)
  const rawNorm = normalizeExperimentKey(cleanUnit)
  if (!rawNorm) {
    return {
      canonicalValue: rawValue,
      canonicalUnit: spec.canonicalUnit,
      converted: false,
      unitCompatible: true,
    }
  }
  if (rawNorm === canonicalNorm) {
    return {
      canonicalValue: rawValue,
      canonicalUnit: spec.canonicalUnit,
      converted: false,
      unitCompatible: true,
    }
  }
  const rule = spec.unitRules.find(r => normalizeExperimentKey(r.fromUnit) === rawNorm)
  if (!rule) {
    return {
      canonicalValue: rawValue,
      canonicalUnit: cleanUnit,
      converted: false,
      unitCompatible: false,
    }
  }
  const canonicalValue = Number(((rawValue * rule.scale) + (rule.offset ?? 0)).toFixed(6))
  return {
    canonicalValue,
    canonicalUnit: spec.canonicalUnit,
    converted: true,
    unitCompatible: true,
  }
}

export function evaluateExperimentComparability(
  left: ComparabilityTarget,
  right: ComparabilityTarget,
  category: MetricCategory,
): ExperimentComparabilityResult {
  const requiredGates: readonly ComparabilityGateKey[] =
    category === 'efficiency' ? EFFICIENCY_COMPARABILITY_GATES : ACCURACY_COMPARABILITY_GATES
  const mismatches: ComparabilityMismatch[] = []
  const warnings: ComparabilityMismatch[] = []

  const checkRequiredText = (
    gate: ComparabilityGateKey,
    label: string,
    lv: string,
    rv: string,
  ): void => {
    const ln = normalizeExperimentKey(lv)
    const rn = normalizeExperimentKey(rv)
    if (!ln || !rn) {
      mismatches.push({
        gate,
        reason: `${label}未披露，无法确认同条件对比`,
        leftValue: lv || '未披露',
        rightValue: rv || '未披露',
      })
      return
    }
    if (ln !== rn) {
      mismatches.push({
        gate,
        reason: `${label}不一致（${lv} vs ${rv}）`,
        leftValue: lv,
        rightValue: rv,
      })
    }
  }

  checkRequiredText('dataset', '数据集', left.dataset, right.dataset)
  checkRequiredText('split', '测试划分/子集', left.split, right.split)
  checkRequiredText('modality', '输入模态', left.modality, right.modality)

  const leftKey = normalizeExperimentKey(left.metricKey)
  const rightKey = normalizeExperimentKey(right.metricKey)
  const leftUnit = normalizeExperimentKey(left.canonicalUnit)
  const rightUnit = normalizeExperimentKey(right.canonicalUnit)
  if (!leftKey || !rightKey || leftKey !== rightKey || leftUnit !== rightUnit) {
    mismatches.push({
      gate: 'metric_unit',
      reason: `指标口径或单位不一致（${left.metricKey}[${left.canonicalUnit || '无单位'}] vs ${right.metricKey}[${right.canonicalUnit || '无单位'}]）`,
      leftValue: `${left.metricKey}:${left.canonicalUnit}`,
      rightValue: `${right.metricKey}:${right.canonicalUnit}`,
    })
  }

  const leftEvidenceOk = left.isManualOurs ? true : left.hasEvidence && left.evidenceStatus === 'live'
  const rightEvidenceOk = right.isManualOurs ? true : right.hasEvidence && right.evidenceStatus === 'live'
  if (!leftEvidenceOk || !rightEvidenceOk) {
    mismatches.push({
      gate: 'hard_evidence',
      reason: '缺少 live 状态的逐值硬溯源证据，禁止自动算差值与标优',
      leftValue: left.isManualOurs ? 'manual_ours' : `${left.evidenceStatus}:${left.hasEvidence}`,
      rightValue: right.isManualOurs ? 'manual_ours' : `${right.evidenceStatus}:${right.hasEvidence}`,
    })
  }

  if (category === 'efficiency') {
    checkRequiredText('hardware', '硬件平台', left.hardware, right.hardware)
  } else {
    const lh = normalizeExperimentKey(left.hardware)
    const rh = normalizeExperimentKey(right.hardware)
    if (!lh || !rh || lh !== rh) {
      warnings.push({
        gate: 'hardware',
        reason: !lh || !rh ? '硬件平台未完全披露（精度类仅提示）' : `硬件平台不同（${left.hardware} vs ${right.hardware}）`,
        leftValue: left.hardware || '未披露',
        rightValue: right.hardware || '未披露',
      })
    }
  }

  if (mismatches.length > 0) {
    return {
      status: 'not_comparable',
      canComputeDelta: false,
      category,
      requiredGates,
      mismatches,
      warnings,
    }
  }

  return {
    status: warnings.length > 0 ? 'comparable_with_warning' : 'comparable',
    canComputeDelta: true,
    category,
    requiredGates,
    mismatches: [],
    warnings,
  }
}

export function computeMetricCompareOutcome(
  delta: number,
  direction: ExperimentMetricDirection,
  category: MetricCategory,
): Exclude<ExperimentCompareOutcome, 'not_comparable'> {
  if (category === 'neutral' || direction === 'neutral') return 'neutral'
  if (delta === 0) return 'tie'
  if (direction === 'higher_better') return delta > 0 ? 'win' : 'loss'
  return delta < 0 ? 'win' : 'loss'
}
