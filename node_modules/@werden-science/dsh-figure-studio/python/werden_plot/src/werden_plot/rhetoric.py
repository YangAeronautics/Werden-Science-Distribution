"""Rhetorical claim-to-figure routing taxonomy (`werden_plot.rhetoric`).

Inspired by the rhetorical-first paradigm (route by **what the figure argues**, not by topic or
raw data shape alone), generalized across all scientific disciplines (natural sciences, biomedicine,
clinical trials, engineering, materials, empirical social sciences, and AI/ML) with zero external
dataset dependencies.

Contains:
  1. `FIGURE1_ROLES` (8 cross-disciplinary rhetorical roles for Figure 1 / overview / mechanism figures)
  2. `EMPIRICAL_MESSAGES` (20 quantitative argument messages across 7 families, with explicit
     `include_if` / `exclude_if` disambiguation rules, mapped `werden_plot` templates, and
     recommended visual devices)
  3. `route_argument(...)`: Zero-API-key query function for the `werden-plotting` Agent Skill & CLI.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass
from typing import Literal

DrawingMode = Literal["quantitative_py", "schematic_svg", "hybrid_panels"]


@dataclass(frozen=True)
class FigureRoleSpec:
    """Rhetorical role for a paper's Figure 1, teaser, or conceptual overview figure."""

    id: str
    name_zh: str
    name_en: str
    argues: str
    include_if: str
    exclude_if: str
    drawing_mode: DrawingMode
    layout_archetypes: tuple[str, ...]
    paired_templates: tuple[str, ...]
    recommended_devices: tuple[str, ...]

    def to_dict(self) -> dict[str, object]:
        return asdict(self)


@dataclass(frozen=True)
class EmpiricalMessageSpec:
    """Rhetorical claim made by an empirical / quantitative figure panel."""

    id: str
    family: str
    name_zh: str
    name_en: str
    argues: str
    include_if: str
    exclude_if: str
    recommended_templates: tuple[str, ...]
    recommended_devices: tuple[str, ...]
    keywords: tuple[str, ...]

    def to_dict(self) -> dict[str, object]:
        return asdict(self)


FIGURE1_ROLES: dict[str, FigureRoleSpec] = {
    "pipeline": FigureRoleSpec(
        id="pipeline",
        name_zh="方法/实验步进流程",
        name_en="Step-by-Step Pipeline / Protocol",
        argues="我们的方法/合成/实验流程按这几个关键阶段推进，数据或样品在模块间如此流转。",
        include_if="核心创新在于多步工艺、算法流水线、实验协议或闭环工作流。",
        exclude_if="若核心卖点是与传统方法的鲜明对照（传统错 vs 我们对），优先用 prior-vs-ours；若只是抽象几何直觉且无具体模块，用 concept。",
        drawing_mode="schematic_svg",
        layout_archetypes=(
            "单行左→右 3–5 阶段模块流（wp.emit_schematic_svg 或 network.workflow_blocks）",
            "上层流程框图 + 下层关键阶段实测中间产物/定量指标小条带（hybrid_panels）",
        ),
        paired_templates=("network.workflow_blocks", "flow.sankey", "composite.multipanel_ab"),
        recommended_devices=("ours_highlighted_stage", "panel_labels_8pt"),
    ),
    "prior-vs-ours": FigureRoleSpec(
        id="prior-vs-ours",
        name_zh="传统局限 vs 本文突破对照",
        name_en="Prior Limitation vs. Our Breakthrough",
        argues="传统方法/机理存在 X 瓶颈并导致失败；本文通过 Y 改动直接消除该瓶颈。",
        include_if="论文立意建立在对既有范式缺陷的修正上，需要审稿人一眼看清『旧范式错在哪 vs 新范式怎么赢』。",
        exclude_if="若展示的是同一输入样本在基线与本文下的真实输出图像/波形对比，用 before-after。",
        drawing_mode="hybrid_panels",
        layout_archetypes=(
            "(a) 左/上：传统方法瓶颈路径（赤陶色标 ✗ 失效点） | (b) 右/下：本文修正路径（蔚蓝色标 ✓）",
            "上方 Prior vs Ours 双栏机理对照 SVG + 下方同预算/同条件实测核心提升柱线条带",
        ),
        paired_templates=("bar.grouped_sig", "interval.dumbbell_slope", "area.pareto_front", "composite.multipanel_ab"),
        recommended_devices=("focus_palette", "add_gap_callout", "add_direction_hint"),
    ),
    "before-after": FigureRoleSpec(
        id="before-after",
        name_zh="干预/处理前后定性定量对比",
        name_en="Before vs. After / Input-Baseline-Ours Grid",
        argues="面对同一真实样本/工况，处理前（或基线）出现明显伪影/误差，处理后恢复清晰/准确。",
        include_if="有肉眼可见的显微图像、光谱、流场、生成样本或临床影像改善。",
        exclude_if="若无具体样本展示而只是抽象模块框对比，用 prior-vs-ours。",
        drawing_mode="hybrid_panels",
        layout_archetypes=(
            "N×3 样本矩阵（列 = 输入/原始 · 基线结果 · 本文结果），局部放大框（add_inset_zoom）指出关键细节",
            "左 (a) 典型样本前后对比 + 右 (b) 全队列配对哑铃图或误差分布云雨图",
        ),
        paired_templates=("interval.dumbbell_slope", "dist.raincloud", "vector.contour_stream"),
        recommended_devices=("add_scalebar", "add_inset_zoom", "focus_palette"),
    ),
    "teaser-result": FigureRoleSpec(
        id="teaser-result",
        name_zh="破纪录首图 / 旗舰定量结论",
        name_en="Headline Teaser Result",
        argues="只看这一张定量图，就能看到我们在精度-成本前沿或跨多基准上取得了决定性突破。",
        include_if="有一组极其亮眼的实测前沿数据（Pareto 最优、数量级加速、十余个赛道全面占优）足以直接撑起论文门面。",
        exclude_if="若定量图展示的是一个客观自然现象而非『我们的方法赢了』，用 analysis-finding。",
        drawing_mode="quantitative_py",
        layout_archetypes=(
            "单张高表现力 Pareto 前沿气泡图（左上/右上黄金角高亮 Ours + 标倍率箭头）",
            "环形多赛道分组对比柱（composite.radial_grouped_bar）或 左 Pareto + 右消融瀑布双联图",
        ),
        paired_templates=("area.pareto_front", "composite.radial_grouped_bar", "scatter.bubble", "flow.waterfall"),
        recommended_devices=("focus_palette", "add_direction_hint", "add_gap_callout"),
    ),
    "problem-setup": FigureRoleSpec(
        id="problem-setup",
        name_zh="科学问题 / 失效场景界定",
        name_en="Problem Setup & Failure Mode Definition",
        argues="这是此前被忽视的新科学问题、极端工况或典型失效模式，也是全文要解决的靶点。",
        include_if="提出新任务、新威胁模型、新临床分型，或需要先让读者承认『问题确实存在且严重』。",
        exclude_if="若重点是展示包含多个子模块的大型基准或数据集全貌，用 overview-framework。",
        drawing_mode="hybrid_panels",
        layout_archetypes=(
            "左 (a) 真实失效案例/工况示意 SVG + 右 (b) 实测现有方法在该工况下崩塌的阈值曲线（line.ci_band + add_regime_band）",
        ),
        paired_templates=("line.ci_band", "bar.diverging", "heat.confusion"),
        recommended_devices=("add_regime_band", "add_threshold_line"),
    ),
    "concept": FigureRoleSpec(
        id="concept",
        name_zh="理论 / 几何 / 物理直觉图",
        name_en="Conceptual / Geometric Intuition",
        argues="用低维几何流形、能量势阱、相空间或玩具函数直观揭示定理或物理机制背后的核心直觉。",
        include_if="理论、数学物理或机理驱动型论文，能用 1D/2D 精确数学曲线或流场把抽象公式画成视觉直觉。",
        exclude_if="若画的是具体工程软件模块与数据管道，用 pipeline。",
        drawing_mode="quantitative_py",
        layout_archetypes=(
            "双面板玩具机理对比：(a) 传统势阱/流形发散 vs (b) 本文约束下收敛到流形（vector.contour_stream / line.simple）",
        ),
        paired_templates=("vector.contour_stream", "three_d.surface_proj", "scatter.cluster_ellipse", "line.simple"),
        recommended_devices=("add_threshold_line", "add_regime_band"),
    ),
    "overview-framework": FigureRoleSpec(
        id="overview-framework",
        name_zh="系统 / 数据集 / 多组学全景架构",
        name_en="System, Dataset, or Multi-Omics Overview",
        argues="展示整个科研平台、大规模数据集/队列或多组学图谱由哪些维度组成及其层级覆盖关系。",
        include_if="数据集/Benchmark 论文、综述/观点论文、多中心大队列或多子系统工程论文。",
        exclude_if="若是单一线性实验步骤，用 pipeline。",
        drawing_mode="hybrid_panels",
        layout_archetypes=(
            "左/上：系统模块或数据采集分层架构 SVG | 右/下：数据集构成嵌套环图（part.nested_donut）或桑基流转图（flow.sankey）",
        ),
        paired_templates=("part.nested_donut", "flow.sankey", "network.chord", "composite.radial_grouped_bar"),
        recommended_devices=("panel_labels_8pt",),
    ),
    "analysis-finding": FigureRoleSpec(
        id="analysis-finding",
        name_zh="反直觉实证规律 / 科学新发现",
        name_en="Empirical Phenomenon & Scientific Finding",
        argues="通过系统性观测或控制变量实验，我们发现了此前未知的标度律、相变点或结构相关性。",
        include_if="实证分析、自然科学发现、流行病学归因论文，主贡献是『揭示规律』而非『推销新算法』。",
        exclude_if="若主旨是证明自家模型分数最高，用 teaser-result。",
        drawing_mode="quantitative_py",
        layout_archetypes=(
            "左 (a) 标度律/剂量响应主曲线（标出相变拐点） + 右 (b) 分层分布云雨图或相关性矩阵（composite.violin_corr_matrix）",
        ),
        paired_templates=("line.ci_band", "scatter.reg_ci", "composite.violin_corr_matrix", "composite.joint_marginal"),
        recommended_devices=("add_regime_band", "add_threshold_line"),
    ),
}


EMPIRICAL_MESSAGES: dict[str, EmpiricalMessageSpec] = {
    # 1. Compare family
    "compare.superiority_gap": EmpiricalMessageSpec(
        id="compare.superiority_gap",
        family="compare",
        name_zh="显著领先差距",
        name_en="Head-to-Head Superiority Gap",
        argues="本文方法/处理组在核心指标上显著且稳定地优于基线对照。",
        include_if="核心诉求是展示组间均值/中位数差距及统计显著性（p 值 / 效应量）。",
        exclude_if="若诉求是『效果持平但成本极低』用 compare.parity；若横轴是连续资源预算用 tradeoff.budget_curve。",
        recommended_templates=("bar.grouped_sig", "dist.raincloud", "bar.lollipop", "composite.radial_grouped_bar"),
        recommended_devices=("focus_palette", "add_gap_callout", "add_direction_hint"),
        keywords=("优于", "领先", "sota", "对比", "显著", "gap", "outperform", "better", "benchmark"),
    ),
    "compare.parity": EmpiricalMessageSpec(
        id="compare.parity",
        family="compare",
        name_zh="等效性 / 低成本打平金标准",
        name_en="Equivalence / Non-Inferiority Parity",
        argues="轻量化/新方法与昂贵金标准（或高保真测量）在允许误差带内表现一致。",
        include_if="论证无显著差异、非劣效（non-inferiority）或新旧仪器测量一致性。",
        exclude_if="若只是对自身超参数变化不敏感，用 robustness.insensitivity。",
        recommended_templates=("scatter.bland_altman", "interval.forest", "bar.simple", "line.calibration"),
        recommended_devices=("add_regime_band", "add_threshold_line"),
        keywords=("等效", "一致", "打平", "非劣", "金标准", "parity", "agreement", "bland-altman", "equivalent"),
    ),
    "compare.fidelity_to_truth": EmpiricalMessageSpec(
        id="compare.fidelity_to_truth",
        family="compare",
        name_zh="逼近真实值 / 理论解析解",
        name_en="Fidelity to Ground Truth / Exact Reference",
        argues="在已知真值（Ground Truth / 实验标定值 / 解析解）对照下，我们的估计误差最小。",
        include_if="存在明确的真值参考线（y=x 对角线或解析曲线）或残差零线。",
        exclude_if="若无外部真值、仅方法间互比高低，用 compare.superiority_gap。",
        recommended_templates=("scatter.reg_ci", "line.calibration", "dist.ecdf_qq", "line.error_band"),
        recommended_devices=("add_threshold_line", "focus_palette"),
        keywords=("真值", "标定", "拟合", "误差", "解析解", "ground truth", "calibration", "residual", "oracle"),
    ),
    # 2. Trend family
    "trend.monotone": EmpiricalMessageSpec(
        id="trend.monotone",
        family="trend",
        name_zh="单调剂量/时间响应趋势",
        name_en="Monotone Dose / Time Response",
        argues="随着自变量（时间、浓度、温度、载荷）增加，响应量呈稳定的单调上升或衰减。",
        include_if="强调『越多 X 带来越多/越少 Y』的连续演化规律，曲线上无突变悬崖或交叉反转。",
        exclude_if="若双对数坐标下检验幂律增长率，用 trend.scaling；若有急剧崩塌点，用 regime.failure_onset。",
        recommended_templates=("line.ci_band", "line.error_band", "line.simple", "dist.ridgeline"),
        recommended_devices=("add_direction_hint",),
        keywords=("趋势", "动力学", "剂量", "随时间", "单调", "trend", "dose", "kinetics", "time-series"),
    ),
    "trend.scaling": EmpiricalMessageSpec(
        id="trend.scaling",
        family="trend",
        name_zh="幂律标度律 / 规模增长率",
        name_en="Power-Law Scaling / Complexity Growth",
        argues="性能或开销随规模（参数量、样本数、网格数、雷诺数）在对数轴上呈幂律标度关系。",
        include_if="横轴或双轴为对数尺度（log-log / semilog），核心论点是斜率/增长阶数。",
        exclude_if="若两条标度曲线在中途交叉互换名次，用 regime.crossover。",
        recommended_templates=("line.simple", "scatter.reg_ci", "signal.bode"),
        recommended_devices=("add_threshold_line", "focus_palette"),
        keywords=("标度律", "对数", "复杂度", "规模", "幂律", "scaling", "log-log", "power-law", "complexity"),
    ),
    "trend.saturation": EmpiricalMessageSpec(
        id="trend.saturation",
        family="trend",
        name_zh="边际收益递减与饱和平台",
        name_en="Saturation & Diminishing Returns",
        argues="超过某一投入拐点（knee point）后曲线趋于平坦，继续堆叠资源不再带来显著收益。",
        include_if="核心论点是『达到饱和平台』或证明无需无限增加采样/迭代次数。",
        exclude_if="若同时对比多个方法在预算轴上的性价比选型，用 tradeoff.budget_curve。",
        recommended_templates=("line.error_band", "line.ci_band", "line.multi_seed"),
        recommended_devices=("add_threshold_line", "add_regime_band"),
        keywords=("饱和", "收敛平台", "边际递减", "拐点", "saturation", "plateau", "knee", "diminishing"),
    ),
    # 3. Regime family
    "regime.crossover": EmpiricalMessageSpec(
        id="regime.crossover",
        family="regime",
        name_zh="区间优劣翻转（交叉点）",
        name_en="Regime Crossover / Order Flip",
        argues="两条曲线在临界点 x* 处发生交叉：低区间方法 A 占优，高区间方法 B 反超。",
        include_if="曲线存在明确交点，且论点是『最优选择随工况区间切换』。",
        exclude_if="若一条曲线全程压制另一条，用 compare.superiority_gap。",
        recommended_templates=("line.ci_band", "line.simple", "line.dual_axis"),
        recommended_devices=("add_threshold_line", "add_regime_band", "focus_palette"),
        keywords=("交叉", "反超", "翻转", "分界", "crossover", "flip", "regime", "switch"),
    ),
    "regime.failure_onset": EmpiricalMessageSpec(
        id="regime.failure_onset",
        family="regime",
        name_zh="临界崩塌 / 悬崖失效",
        name_en="Critical Collapse / Failure Cliff",
        argues="跨过某一应力/噪声/长度阈值后，传统系统出现断崖式崩塌或发散，而本文保持稳定。",
        include_if="存在陡峭下跌或爆炸发散的悬崖点（cliff / breakdown）。",
        exclude_if="若无连续横轴阈值、仅按错误类别统计占比，用 characterize.failure_taxonomy。",
        recommended_templates=("line.ci_band", "survival.km", "composite.survival_risk", "bar.broken_axis"),
        recommended_devices=("add_regime_band", "add_threshold_line", "focus_palette"),
        keywords=("崩塌", "失效", "悬崖", "阈值", "发散", "collapse", "cliff", "breakdown", "survival"),
    ),
    "regime.interior_optimum": EmpiricalMessageSpec(
        id="regime.interior_optimum",
        family="regime",
        name_zh="内部最优窗口（U 型 / 倒 U 峰值）",
        name_en="Interior Optimum / Sweet-Spot Peak",
        argues="目标指标在中间配比/参数处取得极值（U 型谷或火山型峰），过高或过低均劣化。",
        include_if="存在内部极值点（最优温度、催化火山峰、最佳正则系数、三元最佳配比区）。",
        exclude_if="若只是证明在宽范围内随便取都差不多，用 robustness.insensitivity。",
        recommended_templates=("line.error_band", "ternary.phase", "three_d.surface_proj", "vector.contour_stream"),
        recommended_devices=("add_regime_band", "add_threshold_line"),
        keywords=("最优", "极值", "峰值", "最佳配比", "U型", "optimum", "sweet-spot", "peak", "ternary"),
    ),
    # 4. Tradeoff family
    "tradeoff.pareto": EmpiricalMessageSpec(
        id="tradeoff.pareto",
        family="tradeoff",
        name_zh="双目标 Pareto 前沿突破",
        name_en="Pareto Frontier Dominance",
        argues="在相互冲突的两个目标（如成本-精度、强度-韧性、能量-功率）平面上，本文推进了非支配前沿。",
        include_if="多个方法/材料分布在二维权衡平面上，核心诉求是占据『理想角落（good corner）』。",
        exclude_if="若仅对单一方法扫描连续预算旋钮，用 tradeoff.budget_curve。",
        recommended_templates=("area.pareto_front", "scatter.bubble", "polar.radar"),
        recommended_devices=("focus_palette", "add_direction_hint", "add_gap_callout"),
        keywords=("pareto", "前沿", "权衡", "性价比", "双目标", "tradeoff", "frontier", "cost-quality"),
    ),
    "tradeoff.budget_curve": EmpiricalMessageSpec(
        id="tradeoff.budget_curve",
        family="tradeoff",
        name_zh="同等预算更高质 / 同等质量更省预算",
        name_en="Quality-vs-Budget Operating Curve",
        argues="在任意给定的计算/时间/剂量预算下，本文曲线均位于上方（或达到同等指标仅需 1/k 预算）。",
        include_if="横轴是可控成本旋钮（步数、比特率、采样率、耗时），对比多条质量-预算曲线。",
        exclude_if="若不涉及多方法效率对比、仅看单曲线何时收敛，用 trend.saturation。",
        recommended_templates=("line.error_band", "line.ci_band", "eval.roc", "eval.pr"),
        recommended_devices=("focus_palette", "add_gap_callout", "add_direction_hint"),
        keywords=("预算", "效率", "加速", "采样步数", "压缩率", "budget", "efficiency", "speedup"),
    ),
    "tradeoff.cost_advantage": EmpiricalMessageSpec(
        id="tradeoff.cost_advantage",
        family="tradeoff",
        name_zh="纯开销/耗时数量级削减",
        name_en="Pure Overhead / Latency Reduction",
        argues="显存、能耗、反应时间或经费开销比既有方案降低数倍至数个数量级。",
        include_if="仅展示开销指标（常见跨数量级对比），强调轻量化或高速。",
        exclude_if="若与规模变量的渐近增长阶有关，用 trend.scaling。",
        recommended_templates=("bar.broken_axis", "bar.lollipop", "bar.simple"),
        recommended_devices=("focus_palette", "add_gap_callout", "add_direction_hint"),
        keywords=("耗时", "延迟", "显存", "能耗", "数量级", "latency", "memory", "overhead", "faster"),
    ),
    # 5. Attribute family
    "attribute.ablation": EmpiricalMessageSpec(
        id="attribute.ablation",
        family="attribute",
        name_zh="模块消融与逐项贡献拆解",
        name_en="Component Ablation & Stepwise Attribution",
        argues="去掉任一核心组件都会导致性能显著回落（或各模块逐步累加构成了最终总增益）。",
        include_if="实验组包含 `w/o X`、逐项叠加 `+Module` 或干预前后配对差值。",
        exclude_if="若是静态总体占比（加和为 100%）而非增益拆解，用 attribute.decomposition。",
        recommended_templates=("flow.waterfall", "interval.dumbbell_slope", "bar.diverging", "bar.grouped_sig"),
        recommended_devices=("focus_palette", "add_threshold_line", "add_gap_callout"),
        keywords=("消融", "归因", "贡献", "增量", "去掉", "ablation", "waterfall", "contribution", "w/o"),
    ),
    "attribute.decomposition": EmpiricalMessageSpec(
        id="attribute.decomposition",
        family="attribute",
        name_zh="总体构成比例与层级拆解",
        name_en="Part-to-Whole & Hierarchical Composition",
        argues="总体（总耗时、物种丰度、碳排总量、特征重要性份额）由哪几部分主导及其演进比例。",
        include_if="各分量非负且加和构成整体（100% 构成、二级层级或源汇守恒流）。",
        exclude_if="若分量有正有负（增益与负作用抵消），用 flow.waterfall 或 bar.diverging。",
        recommended_templates=("bar.stacked_percent", "part.nested_donut", "flow.sankey", "area.stacked_stream"),
        recommended_devices=("focus_palette",),
        keywords=("构成", "占比", "百分比", "丰度", "拆解", "composition", "share", "stacked", "sankey"),
    ),
    "attribute.feature_importance": EmpiricalMessageSpec(
        id="attribute.feature_importance",
        family="attribute",
        name_zh="高维特征归因与方向解释",
        name_en="Feature Attribution & Directional Impact",
        argues="哪些关键变量驱动了模型预测或实证效应，以及高特征值究竟推高还是拉低输出。",
        include_if="需要同时呈现特征全局重要度排序与个体级正负边际效应（SHAP / 回归森林图）。",
        exclude_if="若是模块级开关消融，用 attribute.ablation。",
        recommended_templates=("composite.shap_explain", "interval.forest", "bar.diverging", "scatter.volcano"),
        recommended_devices=("add_threshold_line",),
        keywords=("shap", "特征重要性", "可解释", "回归系数", "森林图", "attribution", "forest", "volcano"),
    ),
    # 6. Robustness family
    "robustness.insensitivity": EmpiricalMessageSpec(
        id="robustness.insensitivity",
        family="robustness",
        name_zh="超参数/扰动稳健不变性",
        name_en="Hyperparameter & Perturbation Invariance",
        argues="在宽广的超参数区间或外部噪声扰动下，本文指标保持平坦稳定，无需精细调参。",
        include_if="论点是『几乎不变 / 极不敏感 / 宽容度高』。",
        exclude_if="若是两个不同方法得分接近，用 compare.parity；若是寻找唯一最佳峰值，用 regime.interior_optimum。",
        recommended_templates=("line.error_band", "heat.annotated", "multivar.parallel"),
        recommended_devices=("add_regime_band", "focus_palette"),
        keywords=("稳健", "鲁棒", "不敏感", "超参数", "平坦", "robust", "insensitive", "invariance", "stable"),
    ),
    "robustness.variance": EmpiricalMessageSpec(
        id="robustness.variance",
        family="robustness",
        name_zh="重复实验离散度与分布稳定性",
        name_en="Replicate Variance & Distribution Stability",
        argues="不仅均值更优，而且跨随机种子/受试者/批次的方差更小、无极端长尾离群失效。",
        include_if="分布宽度、四分位距、双峰偏态或多种子包络窄度本身就是核心论据。",
        exclude_if="若仅关心均值高低，用 compare.superiority_gap。",
        recommended_templates=("dist.raincloud", "dist.box_violin", "dist.box", "line.multi_seed"),
        recommended_devices=("focus_palette", "add_direction_hint"),
        keywords=("方差", "稳定性", "离散", "分布", "种子", "离群", "variance", "spread", "raincloud", "seeds"),
    ),
    # 7. Characterize family
    "characterize.distribution": EmpiricalMessageSpec(
        id="characterize.distribution",
        family="characterize",
        name_zh="数据分布形态、偏态与群间漂移",
        name_en="Distribution Shape, Skew & Covariate Shift",
        argues="揭示总体或残差的真实概率密度形态（正态性、多峰、长尾）或训练/测试集分布偏移。",
        include_if="核心诉求是刻画数据本身的统计分布特征或检验正态/偏倚假设。",
        exclude_if="若是为了证明某实验组指标高于对照组，用 compare.superiority_gap。",
        recommended_templates=("dist.histogram", "dist.ridgeline", "dist.ecdf_qq", "flow.funnel"),
        recommended_devices=("add_threshold_line",),
        keywords=("直方图", "正态", "偏态", "漂移", "偏倚", "histogram", "kde", "qq", "shift", "funnel"),
    ),
    "characterize.latent_structure": EmpiricalMessageSpec(
        id="characterize.latent_structure",
        family="characterize",
        name_zh="隐空间分群、耦合矩阵与拓扑块结构",
        name_en="Latent Clustering, Correlation & Network Structure",
        argues="高维表征、基因模块或复杂系统内部呈现出清晰的聚类边界、相关块或社区网络拓扑。",
        include_if="展示降维嵌入分群、相关系数矩阵、多集合交集或节点交互网络。",
        exclude_if="若是类别预测对错矩阵，用 characterize.failure_taxonomy。",
        recommended_templates=(
            "scatter.cluster_ellipse",
            "composite.violin_corr_matrix",
            "heat.annotated",
            "matrix.upset",
            "network.chord",
            "network.nodelink",
        ),
        recommended_devices=("panel_labels_8pt",),
        keywords=("聚类", "相关性", "热图", "网络", "交集", "umap", "tsne", "cluster", "correlation", "upset"),
    ),
    "characterize.failure_taxonomy": EmpiricalMessageSpec(
        id="characterize.failure_taxonomy",
        family="characterize",
        name_zh="误判模式与错误谱系诊断",
        name_en="Confusion & Error Mode Taxonomy",
        argues="精确拆解系统在哪些具体类别间容易混淆，或各类错误原因分别占多少比例。",
        include_if="输入为分类混淆矩阵、假阳性/假阴性权衡或错误类型分项统计。",
        exclude_if="若是随连续压力阈值出现的崩溃，用 regime.failure_onset。",
        recommended_templates=("heat.confusion", "composite.roc_pr_suite", "eval.roc", "eval.pr", "bar.diverging"),
        recommended_devices=("add_threshold_line",),
        keywords=("混淆矩阵", "误判", "错误类型", "假阳性", "分类诊断", "confusion", "error", "roc", "pr"),
    ),
}


def route_argument(
    query: str = "",
    *,
    role: str | None = None,
    message: str | None = None,
    limit: int = 5,
) -> dict[str, object]:
    """Match a paper claim or draft description to Figure-1 roles and empirical plot messages."""
    q_tokens = [tok.strip().lower() for tok in query.replace(",", " ").replace("，", " ").split() if tok.strip()]

    matched_roles: list[FigureRoleSpec] = []
    if role:
        wanted = {r.strip().lower() for r in role.split(",") if r.strip()}
        matched_roles = [spec for rid, spec in FIGURE1_ROLES.items() if rid in wanted]
    elif q_tokens:
        scored_r: list[tuple[int, FigureRoleSpec]] = []
        for spec in FIGURE1_ROLES.values():
            hay = f"{spec.id} {spec.name_zh} {spec.name_en} {spec.argues} {spec.include_if}".lower()
            score = sum(2 if tok in spec.id else (1 if tok in hay else 0) for tok in q_tokens)
            if score > 0:
                scored_r.append((score, spec))
        scored_r.sort(key=lambda item: item[0], reverse=True)
        matched_roles = [s for _, s in scored_r[: max(1, min(limit, 4))]]
    else:
        matched_roles = list(FIGURE1_ROLES.values())

    matched_msgs: list[EmpiricalMessageSpec] = []
    if message:
        wanted_m = {m.strip().lower() for m in message.split(",") if m.strip()}
        matched_msgs = [
            spec
            for mid, spec in EMPIRICAL_MESSAGES.items()
            if mid in wanted_m or spec.family in wanted_m
        ]
    elif q_tokens:
        scored_m: list[tuple[int, EmpiricalMessageSpec]] = []
        for spec in EMPIRICAL_MESSAGES.values():
            kw_text = " ".join(spec.keywords).lower()
            hay = f"{spec.id} {spec.family} {spec.name_zh} {spec.name_en} {spec.argues} {spec.include_if} {kw_text}".lower()
            score = sum(3 if tok in kw_text else (1 if tok in hay else 0) for tok in q_tokens)
            if score > 0:
                scored_m.append((score, spec))
        scored_m.sort(key=lambda item: item[0], reverse=True)
        matched_msgs = [s for _, s in scored_m[: max(1, limit)]]
    else:
        matched_msgs = list(EMPIRICAL_MESSAGES.values())[:limit]

    return {
        "query": query,
        "roles": [r.to_dict() for r in matched_roles],
        "messages": [m.to_dict() for m in matched_msgs],
    }
