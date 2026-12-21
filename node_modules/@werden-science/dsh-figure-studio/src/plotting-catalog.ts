import {
  JOURNAL_LAYOUT_PRESETS,
  JOURNAL_SPECS,
  OPEN_SOURCE_PLOT_REPOS,
  PLOT_PALETTES,
  PLOT_TEMPLATES,
  PLOT_TEMPLATE_ALIASES,
  searchJournalLayouts,
  searchPlotEcosystem,
  searchPlotPalettes,
  searchPlotTemplates,
  type JournalLayoutPreset,
  type JournalSpec,
  type OpenSourcePlotRepo,
  type PlotPaletteInfo,
  type PlotTemplateInfo,
} from './plot-catalog.ts'

export type PlotRhetoricalRoleId =
  | 'pipeline'
  | 'prior-vs-ours'
  | 'before-after'
  | 'teaser-result'
  | 'problem-setup'
  | 'concept'
  | 'overview-framework'
  | 'analysis-finding'

export interface PlotRhetoricalRoleInfo {
  readonly id: PlotRhetoricalRoleId
  readonly nameZh: string
  readonly nameEn: string
  readonly argues: string
  readonly includeIf: string
  readonly excludeIf: string
  readonly drawingMode: 'quantitative_py' | 'schematic_svg' | 'hybrid_panels'
  readonly layoutArchetypes: readonly string[]
  readonly pairedTemplates: readonly string[]
  readonly recommendedDevices: readonly string[]
}

export const PLOT_RHETORICAL_ROLES: readonly PlotRhetoricalRoleInfo[] = [
  {
    id: 'pipeline',
    nameZh: '方法/实验步进流程',
    nameEn: 'Step-by-Step Pipeline / Protocol',
    argues: '我们的方法/合成/实验流程按这几个关键阶段推进，数据或样品在模块间如此流转。',
    includeIf: '核心创新在于多步工艺、算法流水线、实验协议或闭环工作流。',
    excludeIf: '若核心卖点是与传统方法的鲜明对照（传统错 vs 我们对），优先用 prior-vs-ours；若只是抽象几何直觉且无具体模块，用 concept。',
    drawingMode: 'schematic_svg',
    layoutArchetypes: [
      '单行左→右 3–5 阶段模块流（wp.emit_schematic_svg 或 network.workflow_blocks）',
      '上层流程框图 + 下层关键阶段实测中间产物/定量指标小条带（hybrid_panels）',
    ],
    pairedTemplates: ['network.workflow_blocks', 'flow.sankey', 'composite.multipanel_ab'],
    recommendedDevices: ['ours_highlighted_stage', 'panel_labels_8pt'],
  },
  {
    id: 'prior-vs-ours',
    nameZh: '传统局限 vs 本文突破对照',
    nameEn: 'Prior Limitation vs. Our Breakthrough',
    argues: '传统方法/机理存在 X 瓶颈并导致失败；本文通过 Y 改动直接消除该瓶颈。',
    includeIf: '论文立意建立在对既有范式缺陷的修正上，需要审稿人一眼看清「旧范式错在哪 vs 新范式怎么赢」。',
    excludeIf: '若展示的是同一输入样本在基线与本文下的真实输出图像/波形对比，用 before-after。',
    drawingMode: 'hybrid_panels',
    layoutArchetypes: [
      '(a) 左/上：传统方法瓶颈路径（赤陶色标 ✗ 失效点） | (b) 右/下：本文修正路径（蔚蓝色标 ✓）',
      '上方 Prior vs Ours 双栏机理对照 SVG + 下方同预算/同条件实测核心提升柱线条带',
    ],
    pairedTemplates: ['bar.grouped_sig', 'interval.dumbbell_slope', 'area.pareto_front', 'composite.multipanel_ab'],
    recommendedDevices: ['focus_palette', 'add_gap_callout', 'add_direction_hint'],
  },
  {
    id: 'before-after',
    nameZh: '干预/处理前后定性定量对比',
    nameEn: 'Before vs. After / Input-Baseline-Ours Grid',
    argues: '面对同一真实样本/工况，处理前（或基线）出现明显伪影/误差，处理后恢复清晰/准确。',
    includeIf: '有肉眼可见的显微图像、光谱、流场、生成样本或临床影像改善。',
    excludeIf: '若无具体样本展示而只是抽象模块框对比，用 prior-vs-ours。',
    drawingMode: 'hybrid_panels',
    layoutArchetypes: [
      'N×3 样本矩阵（列 = 输入/原始 · 基线结果 · 本文结果），局部放大框（add_inset_zoom）指出关键细节',
      '左 (a) 典型样本前后对比 + 右 (b) 全队列配对哑铃图或误差分布云雨图',
    ],
    pairedTemplates: ['interval.dumbbell_slope', 'dist.raincloud', 'vector.contour_stream'],
    recommendedDevices: ['add_scalebar', 'add_inset_zoom', 'focus_palette'],
  },
  {
    id: 'teaser-result',
    nameZh: '破纪录首图 / 旗舰定量结论',
    nameEn: 'Headline Teaser Result',
    argues: '只看这一张定量图，就能看到我们在精度-成本前沿或跨多基准上取得了决定性突破。',
    includeIf: '有一组极其亮眼的实测前沿数据（Pareto 最优、数量级加速、十余个赛道全面占优）足以直接撑起论文门面。',
    excludeIf: '若定量图展示的是一个客观自然现象而非「我们的方法赢了」，用 analysis-finding。',
    drawingMode: 'quantitative_py',
    layoutArchetypes: [
      '单张高表现力 Pareto 前沿气泡图（左上/右上黄金角高亮 Ours + 标倍率箭头）',
      '环形多赛道分组对比柱（composite.radial_grouped_bar）或左 Pareto + 右消融瀑布双联图',
    ],
    pairedTemplates: ['area.pareto_front', 'composite.radial_grouped_bar', 'scatter.bubble', 'flow.waterfall'],
    recommendedDevices: ['focus_palette', 'add_direction_hint', 'add_gap_callout'],
  },
  {
    id: 'problem-setup',
    nameZh: '科学问题 / 失效场景界定',
    nameEn: 'Problem Setup & Failure Mode Definition',
    argues: '这是此前被忽视的新科学问题、极端工况或典型失效模式，也是全文要解决的靶点。',
    includeIf: '提出新任务、新威胁模型、新临床分型，或需要先让读者承认「问题确实存在且严重」。',
    excludeIf: '若重点是展示包含多个子模块的大型基准或数据集全貌，用 overview-framework。',
    drawingMode: 'hybrid_panels',
    layoutArchetypes: [
      '左 (a) 真实失效案例/工况示意 SVG + 右 (b) 实测现有方法在该工况下崩塌的阈值曲线（line.ci_band + add_regime_band）',
    ],
    pairedTemplates: ['line.ci_band', 'bar.diverging', 'heat.confusion'],
    recommendedDevices: ['add_regime_band', 'add_threshold_line'],
  },
  {
    id: 'concept',
    nameZh: '理论 / 几何 / 物理直觉图',
    nameEn: 'Conceptual / Geometric Intuition',
    argues: '用低维几何流形、能量势阱、相空间或玩具函数直观揭示定理或物理机制背后的核心直觉。',
    includeIf: '理论、数学物理或机理驱动型论文，能用 1D/2D 精确数学曲线或流场把抽象公式画成视觉直觉。',
    excludeIf: '若画的是具体工程软件模块与数据管道，用 pipeline。',
    drawingMode: 'quantitative_py',
    layoutArchetypes: [
      '双面板玩具机理对比：(a) 传统势阱/流形发散 vs (b) 本文约束下收敛到流形（vector.contour_stream / line.simple）',
    ],
    pairedTemplates: ['vector.contour_stream', 'three_d.surface_proj', 'scatter.cluster_ellipse', 'line.simple'],
    recommendedDevices: ['add_threshold_line', 'add_regime_band'],
  },
  {
    id: 'overview-framework',
    nameZh: '系统 / 数据集 / 多组学全景架构',
    nameEn: 'System, Dataset, or Multi-Omics Overview',
    argues: '展示整个科研平台、大规模数据集/队列或多组学图谱由哪些维度组成及其层级覆盖关系。',
    includeIf: '数据集/Benchmark 论文、综述/观点论文、多中心大队列或多子系统工程论文。',
    excludeIf: '若是单一线性实验步骤，用 pipeline。',
    drawingMode: 'hybrid_panels',
    layoutArchetypes: [
      '左/上：系统模块或数据采集分层架构 SVG | 右/下：数据集构成嵌套环图（part.nested_donut）或桑基流转图（flow.sankey）',
    ],
    pairedTemplates: ['part.nested_donut', 'flow.sankey', 'network.chord', 'composite.radial_grouped_bar'],
    recommendedDevices: ['panel_labels_8pt'],
  },
  {
    id: 'analysis-finding',
    nameZh: '反直觉实证规律 / 科学新发现',
    nameEn: 'Empirical Phenomenon & Scientific Finding',
    argues: '通过系统性观测或控制变量实验，我们发现了此前未知的标度律、相变点或结构相关性。',
    includeIf: '实证分析、自然科学发现、流行病学归因论文，主贡献是「揭示规律」而非「推销新算法」。',
    excludeIf: '若主旨是证明自家模型分数最高，用 teaser-result。',
    drawingMode: 'quantitative_py',
    layoutArchetypes: [
      '左 (a) 标度律/剂量响应主曲线（标出相变拐点） + 右 (b) 分层分布云雨图或相关性矩阵（composite.violin_corr_matrix）',
    ],
    pairedTemplates: ['line.ci_band', 'scatter.reg_ci', 'composite.violin_corr_matrix', 'composite.joint_marginal'],
    recommendedDevices: ['add_regime_band', 'add_threshold_line'],
  },
]

export function searchRhetoricalRoles(query = ''): PlotRhetoricalRoleInfo[] {
  const q = query.trim().toLowerCase()
  if (!q) return [...PLOT_RHETORICAL_ROLES]
  return PLOT_RHETORICAL_ROLES.filter(
    role =>
      role.id.toLowerCase().includes(q) ||
      role.nameZh.toLowerCase().includes(q) ||
      role.nameEn.toLowerCase().includes(q) ||
      role.argues.toLowerCase().includes(q) ||
      role.includeIf.toLowerCase().includes(q) ||
      role.pairedTemplates.some(tpl => tpl.toLowerCase().includes(q)),
  )
}

export interface FigurePlottingCatalog {
  readonly counts: {
    readonly rhetoricalRoles: number
    readonly templates: number
    readonly palettes: number
    readonly journalLayouts: number
    readonly journals: number
    readonly repos: number
  }
  readonly rhetoricalRoles: readonly PlotRhetoricalRoleInfo[]
  readonly journals: readonly JournalSpec[]
  readonly journalLayouts: readonly JournalLayoutPreset[]
  readonly templates: readonly (PlotTemplateInfo & { readonly previewUrl: string })[]
  readonly palettes: readonly PlotPaletteInfo[]
  readonly ecosystem: readonly OpenSourcePlotRepo[]
}

export function getFigurePlottingCatalog(query = '', category?: string): FigurePlottingCatalog {
  const rhetoricalRoles = searchRhetoricalRoles(query)
  const journals = Object.values(JOURNAL_SPECS)
  const journalLayouts = searchJournalLayouts(query)
  const templates = searchPlotTemplates(query).map(tpl => ({
    ...tpl,
    previewUrl: `/werden/api/figure-studio/preview/${encodeURIComponent(tpl.id)}.png`,
  }))
  const palettes = searchPlotPalettes(query)
  const ecosystem = searchPlotEcosystem(query, category)
  return {
    counts: {
      rhetoricalRoles: rhetoricalRoles.length,
      templates: templates.length,
      palettes: palettes.length,
      journalLayouts: journalLayouts.length,
      journals: journals.length,
      repos: ecosystem.length,
    },
    rhetoricalRoles,
    journals,
    journalLayouts,
    templates,
    palettes,
    ecosystem,
  }
}

export {
  JOURNAL_LAYOUT_PRESETS,
  JOURNAL_SPECS,
  OPEN_SOURCE_PLOT_REPOS,
  PLOT_PALETTES,
  PLOT_TEMPLATES,
  PLOT_TEMPLATE_ALIASES,
  searchJournalLayouts,
  searchPlotEcosystem,
  searchPlotPalettes,
  searchPlotTemplates,
}
