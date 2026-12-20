"""Universal chart archetype & high-impact composite figure catalog (`werden_plot`).

Design Principle:
- **1 Template = 1 Universal Visual Archetype (`family.variant`)**, never locked to a single
  narrow domain scenario.
- **Scenario Guidance Attached (`scenarios`)**: Every atomic and composite chart carries a concise
  plain-language description of concrete applications across natural sciences, biomedicine, AI/ML,
  engineering, and empirical social sciences.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Literal

from .themes import JOURNAL_THEMES

ChartKind = Literal["atomic", "composite"]


@dataclass(frozen=True)
class TemplateSpec:
    id: str
    name: str
    name_en: str
    kind: ChartKind
    family: str
    category: str
    task_group: str
    summary: str
    scenarios: str
    data_shape: str
    width_mm: float
    height_mm: float
    snippet: str
    caution: str = ""
    recommended_palette: str = "werden_editorial"

    def to_dict(self) -> dict[str, object]:
        d = asdict(self)
        meta = _infer_4d_metadata(self)
        d.update(meta)
        return d


# 6 Task Routing Groups ("可表达的数据与任务")
TASK_ROUTING_TABLE: tuple[dict[str, str], ...] = (
    {
        "id": "distribution_group",
        "input_or_goal": "多组样本、重复实验",
        "direction": "云雨图、小提琴箱线、层叠山脊、分组显著性柱、ECDF/Q–Q 分布对比",
    },
    {
        "id": "prediction_eval",
        "input_or_goal": "预测、方法比较、训练结果",
        "direction": "回归置信带、Bland–Altman 一致性、混淆矩阵、ROC+PR、校准曲线、多种子收敛包络",
    },
    {
        "id": "feature_explain",
        "input_or_goal": "指标、特征与模型解释",
        "direction": "数值标注热图、双阈值火山图、小提琴+Pearson 矩阵组合、SHAP 贡献与蜂群组合、棒棒糖排序",
    },
    {
        "id": "timeseries_causal",
        "input_or_goal": "时序、实证分析结果",
        "direction": "置信带动态趋势、效应量森林图、干预前后配对哑铃图、正负龙卷风图、双纵轴权衡、生存风险表",
    },
    {
        "id": "spatial_3d_network",
        "input_or_goal": "空间坐标、曲面、网络与优化结果",
        "direction": "等值云图+流线、三元相图、3D 响应曲面、Pareto 前沿、桑基流向、弦图、拓扑与方法框图",
    },
    {
        "id": "figure_set_composite",
        "input_or_goal": "完整论文或整题图集",
        "direction": "按研究主线规划图件清单、锁定全篇统一调色板与字号，选用高阶复合图或 Tavotto 拼版",
    },
)


TEMPLATE_CATALOG: dict[str, TemplateSpec] = {
    # ===================== 1. 柱状与排序族 (`bar.*`, 5) =====================
    "bar.grouped_sig": TemplateSpec(
        id="bar.grouped_sig",
        name="分组误差柱与显著性图",
        name_en="Grouped Error Bar with Significance",
        kind="atomic",
        family="bar",
        category="柱状与排序族",
        task_group="多组样本、重复实验",
        summary="均数柱状 + SD 误差棒 + 叠加原始样本点 + 自动显著性检验星号括号",
        scenarios="算法消融实验对比、药物/基因敲除组间差异检验（t-test / ANOVA）、多材料配方力学均值与离散点同示",
        data_shape="组别名称列表 + 每组重复观测数值数组（建议 n≥3）+ 待标注比较对",
        width_mm=95.0,
        height_mm=70.0,
        recommended_palette="npg",
        snippet="""rng = np.random.default_rng(11)
fig, ax = wp.plot_bar_significance(
    ["Control", "Variant A", "Variant B", "Proposed"],
    [rng.normal(m, 3.0, 12) for m in [68.0, 74.5, 78.2, 86.4]],
    comparisons=[(0, 3, "*** p < 0.001"), (2, 3, "** p < 0.01")],
    ylabel="Metric (%)",
    title="Group comparison with significance",
    width_mm=WIDTH_MM,
    height_mm=HEIGHT_MM,
)""",
    ),
    "bar.stacked_percent": TemplateSpec(
        id="bar.stacked_percent",
        name="堆叠与百分比构成柱状图",
        name_en="Stacked & 100% Composition Bar",
        kind="atomic",
        family="bar",
        category="柱状与排序族",
        task_group="多组样本、重复实验",
        summary="绝对总量或 100% 归一化堆叠柱 + 相邻分组半透明流带连线",
        scenarios="肠道微生物菌群丰度演变、单细胞亚群比例构成、区域能源消费结构、推理耗时算子拆解",
        data_shape="横轴分组标签 + K 个组分的非负数值序列",
        width_mm=102.0,
        height_mm=68.0,
        recommended_palette="werden_sage_ochre",
        snippet="""fig, ax = wp.plot_bar_stacked(
    ["Stage I", "Stage II", "Stage III", "Stage IV"],
    [("Comp A", [42, 35, 26, 18]), ("Comp B", [28, 33, 36, 34]), ("Comp C", [18, 20, 24, 30]), ("Comp D", [12, 12, 14, 18])],
    normalize_percent=True,
    title="Normalized composition across stages",
    width_mm=WIDTH_MM,
    height_mm=HEIGHT_MM,
)""",
    ),
    "bar.diverging": TemplateSpec(
        id="bar.diverging",
        name="正负双向条形图（龙卷风图）",
        name_en="Diverging / Tornado Sensitivity Bar",
        kind="atomic",
        family="bar",
        category="柱状与排序族",
        task_group="时序、实证分析结果",
        summary="以零轴为中心左右对称展开正负效应水平条并标注精确数值",
        scenarios="工程参数敏感性龙卷风分析、通路富集上调/下调双向对比、政策净损益拆解、问卷正负态度净值",
        data_shape="指标名称列表 + 负向偏移数组 + 正向偏移数组",
        width_mm=98.0,
        height_mm=68.0,
        recommended_palette="werden_editorial",
        snippet="""fig, ax = wp.plot_bar_diverging(
    ["Param E", "Param D", "Param C", "Param B", "Param A"],
    neg_values=[2.1, 3.8, 5.4, 7.9, 11.2],
    pos_values=[1.8, 4.2, 6.1, 8.6, 12.8],
    xlabel="Output sensitivity (%)",
    title="One-at-a-time sensitivity tornado",
    width_mm=WIDTH_MM,
    height_mm=HEIGHT_MM,
)""",
    ),
    "bar.lollipop": TemplateSpec(
        id="bar.lollipop",
        name="排序棒棒糖点柱图",
        name_en="Ranked Lollipop Chart",
        kind="atomic",
        family="bar",
        category="柱状与排序族",
        task_group="指标、特征与模型解释",
        summary="细引导杆 + 端头圆点自动升序排列，减少大面积墨水冗余并突出最优项",
        scenarios="多模型基准排行榜、Top-K 差异基因富集得分、特征重要性排序、多城市指标对比",
        data_shape="条目名称列表 + 单维连续得分数组",
        width_mm=92.0,
        height_mm=68.0,
        recommended_palette="werden_coral_teal",
        snippet="""fig, ax = wp.plot_bar_lollipop(
    ["Baseline-1", "Baseline-2", "Variant-A", "Variant-B", "Variant-C", "Proposed"],
    [71.4, 74.8, 78.2, 81.5, 83.9, 88.6],
    baseline=65.0,
    xlabel="Benchmark score",
    title="Ranked method comparison",
    width_mm=WIDTH_MM,
    height_mm=HEIGHT_MM,
)""",
    ),
    "bar.broken_axis": TemplateSpec(
        id="bar.broken_axis",
        name="断轴柱状对比图",
        name_en="Broken-Axis Outlier Bar",
        kind="atomic",
        family="bar",
        category="柱状与排序族",
        task_group="预测、方法比较、训练结果",
        summary="上下双子图斜线断轴折叠跨量级空白，避免极端大值把常规组压成扁线",
        scenarios="极端离群耗时对比、高倍基因表达诱导量与对照组同图呈现、算法最坏复杂度尖峰对比",
        caution="断轴处必须保留清晰双斜线标记，并在图注说明纵轴非连续。",
        data_shape="类别标签 + 含极端值的一维数值列表 + 下段与上段轴范围",
        width_mm=89.0,
        height_mm=68.0,
        snippet="""fig, axes = wp.plot_broken_axis(
    ["Method A", "Method B", "Method C", "Outlier D"],
    [12.4, 18.7, 21.3, 185.0],
    lower_ylim=(0, 28),
    upper_ylim=(150, 205),
    ylabel="Latency (ms)",
    title="Broken-axis comparison",
    width_mm=WIDTH_MM,
    height_mm=HEIGHT_MM,
)""",
    ),
    # ===================== 2. 折线与趋势族 (`line.*`, 5) =====================
    "line.ci_band": TemplateSpec(
        id="line.ci_band",
        name="多序列折线与置信带图",
        name_en="Multi-Series Line with Confidence Band",
        kind="atomic",
        family="line",
        category="折线与趋势族",
        task_group="时序、实证分析结果",
        summary="实线/虚线双通道编码多序列均值趋势，半透明阴影表达标准差或 95% 置信区间",
        scenarios="化学反应动力学转化率曲线、药代动力学血药浓度曲线、气候预测置信区间、传感器连续响应监测",
        data_shape="共享连续自变量 X + 1..N 组 (序列名, 均值 Y, 误差宽度 err)",
        width_mm=89.0,
        height_mm=62.0,
        snippet="""t = np.linspace(0, 60, 120)
fig, ax = wp.plot_line_ci(
    t,
    series=[
        ("Condition A", 1 - np.exp(-0.125 * t), 0.03 * np.ones_like(t)),
        ("Condition B", 1 - np.exp(-0.042 * t), 0.02 * np.ones_like(t)),
    ],
    xlabel="Continuous variable X",
    ylabel="Normalized response Y",
    title="Multi-series trend with 95% CI",
    width_mm=WIDTH_MM,
    height_mm=HEIGHT_MM,
)""",
    ),
    "line.error_band": TemplateSpec(
        id="line.error_band",
        name="多序列误差棒趋势图",
        name_en="Multi-Series Point & Error-Bar Line",
        kind="atomic",
        family="line",
        category="折线与趋势族",
        task_group="预测、方法比较、训练结果",
        summary="离散采样点配差异化几何标记与上下误差帽，黑白打印仍可精准区分序列",
        scenarios="超参数离散网格扫描、不同温度/浓度梯度实验测定点、跨信噪比鲁棒性退化曲线",
        data_shape="离散横坐标数组 + 多组 (名称, 均值, 标准差/标准误)",
        width_mm=89.0,
        height_mm=62.0,
        recommended_palette="okabe_ito",
        snippet="""fig, ax = wp.plot_line_errorbar(
    [2, 4, 6, 8, 10],
    [("Method A", [72, 80, 86, 90, 92], [2.1, 1.8, 1.5, 1.2, 1.1]),
     ("Method B", [68, 73, 76, 78, 79], [2.5, 2.2, 2.0, 1.9, 1.8])],
    xlabel="Control parameter",
    ylabel="Score (%)",
    title="Discrete sweep with error bars",
    width_mm=WIDTH_MM,
    height_mm=HEIGHT_MM,
)""",
    ),
    "line.multi_seed": TemplateSpec(
        id="line.multi_seed",
        name="多重复实验均值包络曲线",
        name_en="Multi-Replicate Mean ± SD Curve",
        kind="atomic",
        family="line",
        category="折线与趋势族",
        task_group="预测、方法比较、训练结果",
        summary="直接输入多次独立重复实验矩阵，自动计算步进均值与 ±1 SD 阴影带",
        scenarios="强化学习/深度学习多随机种子收敛曲线、发酵批次重复动力学曲线、蒙特卡洛仿真轨迹包络",
        data_shape="步进横轴 (T,) + 多组形状为 (n_replicates, T) 的二维数组",
        width_mm=92.0,
        height_mm=64.0,
        snippet="""rng = np.random.default_rng(42)
steps = np.arange(1, 51)
run_a = np.array([1.2 * np.exp(-0.08 * steps) + 0.12 + rng.normal(0, 0.03, 50) for _ in range(5)])
run_b = np.array([1.2 * np.exp(-0.05 * steps) + 0.24 + rng.normal(0, 0.04, 50) for _ in range(5)])
fig, ax = wp.plot_training_curves(steps, [("Proposed (5 runs)", run_a), ("Baseline (5 runs)", run_b)], width_mm=WIDTH_MM, height_mm=HEIGHT_MM)""",
    ),
    "line.dual_axis": TemplateSpec(
        id="line.dual_axis",
        name="双纵轴异构量纲趋势图",
        name_en="Twin-Axis Coupled Trend",
        kind="atomic",
        family="line",
        category="折线与趋势族",
        task_group="时序、实证分析结果",
        summary="左右双纵轴刻度与轴标题色彩严格绑定对应曲线，消除哪条线读哪侧轴的歧义",
        scenarios="气动升阻比与驻点热流权衡、电池充放电电压与温升同步曲线、经济产出与通胀率同轴演变",
        caution="仅限展示同一自变量下两个耦合量的协同趋势，切勿通过缩放右轴捏造虚假重合。",
        data_shape="共享横轴 X + 左轴序列 Y1 + 右轴序列 Y2",
        width_mm=94.0,
        height_mm=64.0,
        snippet="""x = np.linspace(1, 10, 12)
fig, axes = wp.plot_dual_axis(x, np.log1p(x) * 14, 95 * np.exp(-0.2 * x), xlabel="Operating point", y1_label="Efficiency", y2_label="Thermal load", width_mm=WIDTH_MM, height_mm=HEIGHT_MM)""",
    ),
    "line.calibration": TemplateSpec(
        id="line.calibration",
        name="概率校准可靠性曲线",
        name_en="Reliability / Calibration Curve",
        kind="atomic",
        family="line",
        category="折线与趋势族",
        task_group="预测、方法比较、训练结果",
        summary="对比模型预测概率分箱均值与真实事件发生频率，以理想 45° 对角线检验过自信或欠自信",
        scenarios="医学疾病风险评分校准、气象降水概率预报检验、大模型输出置信度（ECE）评估",
        data_shape="多组 (模型名, 分箱预测概率均值, 实测阳性比例)",
        width_mm=89.0,
        height_mm=68.0,
        snippet="""fig, ax = wp.plot_calibration(
    [("Calibrated", [0.1, 0.3, 0.5, 0.7, 0.9], [0.11, 0.29, 0.52, 0.69, 0.89]),
     ("Raw model", [0.1, 0.3, 0.5, 0.7, 0.9], [0.04, 0.17, 0.42, 0.79, 0.96])],
    width_mm=WIDTH_MM, height_mm=HEIGHT_MM,
)""",
    ),
    # ===================== 3. 面积与前沿族 (`area.*`, 2) =====================
    "area.stacked_stream": TemplateSpec(
        id="area.stacked_stream",
        name="层叠面积与对称流图",
        name_en="Stacked Area & Streamgraph",
        kind="atomic",
        family="area",
        category="面积与前沿族",
        task_group="时序、实证分析结果",
        summary="沿时间轴堆叠或围绕中心基线对称展开多组分连续流带",
        scenarios="学科关键词年度发文热度流变、多电源日内出力消纳曲线、生态群落生物量时序更替",
        data_shape="时间轴数组 X + 多组等长非负序列",
        width_mm=104.0,
        height_mm=66.0,
        recommended_palette="tol_muted",
        snippet="""t = np.linspace(2016, 2026, 40)
s1 = 18 + 10 * np.sin((t - 2016) * 0.6) + 8
s2 = 14 + 9 * np.cos((t - 2017) * 0.5) + 6
s3 = 10 + 1.4 * (t - 2016)
fig, ax = wp.plot_area_stream(t, [("Topic A", s1), ("Topic B", s2), ("Topic C", s3)], xlabel="Year", ylabel="Share", title="Temporal streamgraph", width_mm=WIDTH_MM, height_mm=HEIGHT_MM)""",
    ),
    "area.pareto_front": TemplateSpec(
        id="area.pareto_front",
        name="多目标 Pareto 前沿与可行域图",
        name_en="Pareto Frontier & Dominated Region",
        kind="atomic",
        family="area",
        category="面积与前沿族",
        task_group="空间坐标、曲面、网络与优化结果",
        summary="自动筛选非支配解并连成折线前沿，与灰化受支配候选解拉开视觉层级",
        scenarios="模型精度-推理延迟权衡前沿、高强轻质合金多目标寻优、工程成本-碳排双目标规划",
        data_shape="候选方案目标 1 数组 + 目标 2 数组 + 可选方案标签",
        width_mm=94.0,
        height_mm=68.0,
        snippet="""rng = np.random.default_rng(14)
cost = rng.uniform(5, 55, 36)
acc = 94 - 16 * np.exp(-0.07 * cost) - rng.uniform(0, 6.5, 36)
fig, ax = wp.plot_pareto_front(cost, acc, xlabel="Latency (ms)", ylabel="Accuracy (%)", title="Multi-objective Pareto frontier", width_mm=WIDTH_MM, height_mm=HEIGHT_MM)""",
    ),
    # ===================== 4. 散点与相关族 (`scatter.*`, 5) =====================
    "scatter.reg_ci": TemplateSpec(
        id="scatter.reg_ci",
        name="回归散点与置信带图",
        name_en="Regression Scatter with 95% CI",
        kind="atomic",
        family="scatter",
        category="散点与相关族",
        task_group="预测、方法比较、训练结果",
        summary="实测散点 + 最小二乘线性/多项式拟合线 + 95% 置信阴影 + 样本量与 R² 统计标注",
        scenarios="传感器载荷-响应标定、预测值 vs 实测值对齐验证、剂量-反应关系拟合、经验标度律检验",
        data_shape="等长连续数组 X 与 Y",
        width_mm=89.0,
        height_mm=64.0,
        snippet="""rng = np.random.default_rng(7)
x = rng.normal(0.0, 0.9, 60)
y = 0.75 * x + rng.normal(0.0, 0.42, 60)
fig, ax = wp.plot_scatter_regression(x, y, xlabel="Predictor X", ylabel="Response Y", title="Linear regression fit", width_mm=WIDTH_MM, height_mm=HEIGHT_MM)""",
    ),
    "scatter.cluster_ellipse": TemplateSpec(
        id="scatter.cluster_ellipse",
        name="聚类散点与协方差置信椭圆图",
        name_en="Cluster Scatter with Confidence Ellipses",
        kind="atomic",
        family="scatter",
        category="散点与相关族",
        task_group="空间坐标、曲面、网络与优化结果",
        summary="按组别赋予差异化点型与色彩，自动叠加 2σ 协方差椭圆与簇质心十字标",
        scenarios="PCA / t-SNE / UMAP 高维特征降维可视化、单细胞转录组分群、工况故障模式聚类辨识",
        data_shape="多组 (簇名称, X 坐标数组, Y 坐标数组)",
        width_mm=92.0,
        height_mm=74.0,
        recommended_palette="okabe_ito",
        snippet="""rng = np.random.default_rng(3)
clusters = [
    ("Cluster A", rng.normal(-1.4, 0.55, 45), rng.normal(0.8, 0.45, 45)),
    ("Cluster B", rng.normal(1.2, 0.65, 45), rng.normal(1.1, 0.50, 45)),
    ("Cluster C", rng.normal(0.1, 0.60, 45), rng.normal(-1.3, 0.48, 45)),
]
fig, ax = wp.plot_scatter_cluster(clusters, xlabel="PC1 (41.2%)", ylabel="PC2 (23.8%)", title="Latent space clustering", width_mm=WIDTH_MM, height_mm=HEIGHT_MM)""",
    ),
    "scatter.bubble": TemplateSpec(
        id="scatter.bubble",
        name="四维编码气泡散点图",
        name_en="4D Multivariate Bubble Plot",
        kind="atomic",
        family="scatter",
        category="散点与相关族",
        task_group="指标、特征与模型解释",
        summary="在二维坐标基础上用圆面积编码规模量、连续感知色带编码第四维强度",
        scenarios="GO/KEGG 富集分析气泡图（GeneRatio × 通路 × 基因数 × -log10P）、大模型参数量-吞吐-精度全景对比",
        data_shape="X 数组 + Y 数组 + 正数面积规模数组 + 连续色标数组",
        width_mm=98.0,
        height_mm=72.0,
        recommended_palette="batlow",
        snippet="""rng = np.random.default_rng(21)
x = np.linspace(1.2, 4.8, 12) + rng.normal(0, 0.18, 12)
y = np.arange(1, 13, dtype=float)
sz = rng.uniform(15, 120, 12)
cv = np.linspace(1.5, 6.2, 12)
fig, ax = wp.plot_scatter_bubble(x, y, sz, cv, cbar_label=r"$-\\log_{10}(p)$", xlabel="Enrichment factor", ylabel="Pathway index", title="4D enrichment bubble chart", width_mm=WIDTH_MM, height_mm=HEIGHT_MM)""",
    ),
    "scatter.volcano": TemplateSpec(
        id="scatter.volcano",
        name="双阈值火山散点图",
        name_en="Dual-Threshold Volcano Plot",
        kind="atomic",
        family="scatter",
        category="散点与相关族",
        task_group="指标、特征与模型解释",
        summary="横轴效应变化倍数、纵轴统计显著性，按十字阈值切分上下调显著点并自动标注 Top 条目",
        scenarios="转录组/蛋白组/代谢组差异表达分析、药物高通量筛选活性命中点、多变量效应显著性全筛",
        data_shape="log2FC 效应数组 + 原始 p 值数组 + 可选条目名称列表",
        caution="需在图注说明多重假设检验校正方法（如 BH-FDR）与 FC/p 阈值来源。",
        width_mm=89.0,
        height_mm=72.0,
        snippet="""rng = np.random.default_rng(19)
fc = rng.normal(0, 1.4, 300)
pv = 10.0 ** (-np.abs(fc) * rng.uniform(0.6, 2.0, 300) - rng.uniform(0, 1.0, 300))
fig, ax = wp.plot_volcano(fc, pv, labels=[f"Feat_{i}" for i in range(300)], width_mm=WIDTH_MM, height_mm=HEIGHT_MM)""",
    ),
    "scatter.bland_altman": TemplateSpec(
        id="scatter.bland_altman",
        name="Bland–Altman 一致性界限图",
        name_en="Bland–Altman Agreement Plot",
        kind="atomic",
        family="scatter",
        category="散点与相关族",
        task_group="预测、方法比较、训练结果",
        summary="以两方法均值作横轴、差值作纵轴，标出系统偏倚均值与 ±1.96 SD 一致性区间（LoA）",
        scenarios="新检测仪器与金标准方法一致性临床验证、代理模型与高保真有限元/风洞实测误差偏倚核查",
        data_shape="同批受试样本在方法 A 与方法 B 下的配对测量数组",
        width_mm=89.0,
        height_mm=64.0,
        snippet="""rng = np.random.default_rng(13)
m1 = rng.uniform(40, 120, 55)
fig, ax = wp.plot_bland_altman(m1, m1 + rng.normal(1.2, 4.1, 55), width_mm=WIDTH_MM, height_mm=HEIGHT_MM)""",
    ),
    # ===================== 5. 统计分布族 (`dist.*`, 4) =====================
    "dist.raincloud": TemplateSpec(
        id="dist.raincloud",
        name="云雨分布图（半小提琴+箱线+散点）",
        name_en="Raincloud Distribution Plot",
        kind="atomic",
        family="dist",
        category="统计分布族",
        task_group="多组样本、重复实验",
        summary="集核密度曲线（云）、四分位箱线（伞）与个体抖动点（雨）于一体，杜绝均值柱掩盖双峰偏态",
        scenarios="临床与神经科学多队列对比、心理学重复实验、算法跨测试集表现分布、材料批次强度分布",
        data_shape="组别标签列表 + 每组一维样本观测数组（建议每组 n≥15）",
        caution="图注须注明每组样本量 n 及所采用的非参数/参数检验方法。",
        width_mm=105.0,
        height_mm=72.0,
        recommended_palette="npg",
        snippet="""rng = np.random.default_rng(42)
fig, ax = wp.plot_raincloud(
    ["Control", "Group A", "Group B", "Group C"],
    [rng.normal(m, s, 45) for m, s in [(0.62, 0.09), (0.71, 0.08), (0.76, 0.07), (0.85, 0.05)]],
    ylabel="Observed score",
    title="Raincloud distribution comparison",
    width_mm=WIDTH_MM,
    height_mm=HEIGHT_MM,
)""",
    ),
    "dist.box_violin": TemplateSpec(
        id="dist.box_violin",
        name="小提琴嵌套箱线图",
        name_en="Violin with Embedded IQR Box",
        kind="atomic",
        family="dist",
        category="统计分布族",
        task_group="多组样本、重复实验",
        summary="对称核密度轮廓内嵌深色四分位区间粗条与白色中位数圆点，适合大样本紧凑对比",
        scenarios="预测误差分布对比、单细胞基因表达小提琴图、大规模仿真输出不确定性分布",
        data_shape="组别标签列表 + 每组连续样本数组",
        width_mm=95.0,
        height_mm=68.0,
        recommended_palette="werden_rose_slate",
        snippet="""rng = np.random.default_rng(8)
fig, ax = wp.plot_box_violin(
    ["Baseline", "Model A", "Model B", "Ours"],
    [rng.normal(loc, sd, 80) for loc, sd in [(12.0, 2.8), (9.8, 2.2), (8.4, 1.9), (6.1, 1.3)]],
    ylabel="Prediction error",
    title="Error distribution (Violin + IQR)",
    width_mm=WIDTH_MM,
    height_mm=HEIGHT_MM,
)""",
    ),
    "dist.ridgeline": TemplateSpec(
        id="dist.ridgeline",
        name="层叠山脊核密度图",
        name_en="Stacked Ridgeline / Joyplot",
        kind="atomic",
        family="dist",
        category="统计分布族",
        task_group="多组样本、重复实验",
        summary="多组核密度曲线沿纵轴适度层叠错位排列，高效呈现分布随有序维度的漂移",
        scenarios="季节/年代气温分布漂移、不同深度地层孔隙度分布、深度网络各层激活值分布演化",
        data_shape="有序分组标签（通常 4~10 层）+ 各层连续样本数组",
        width_mm=94.0,
        height_mm=84.0,
        recommended_palette="tol_muted",
        snippet="""rng = np.random.default_rng(2026)
fig, ax = wp.plot_ridgeline(
    ["Layer 1", "Layer 2", "Layer 3", "Layer 4", "Layer 5", "Layer 6"],
    [rng.normal(loc, 1.1, 90) for loc in [1.5, 3.2, 5.4, 7.8, 6.1, 4.0]],
    xlabel="Value",
    title="Ridgeline density progression",
    width_mm=WIDTH_MM,
    height_mm=HEIGHT_MM,
)""",
    ),
    "dist.ecdf_qq": TemplateSpec(
        id="dist.ecdf_qq",
        name="经验累积分布与正态 Q–Q 双联图",
        name_en="ECDF & Normal Q–Q Diagnostic",
        kind="atomic",
        family="dist",
        category="统计分布族",
        task_group="预测、方法比较、训练结果",
        summary="左图无分箱偏倚读取任意分位数，右图对照理论正态分位线诊断偏度与重尾",
        scenarios="回归模型残差正态性检验、系统响应延迟长尾分位数（P95/P99）诊断、测量噪声高斯性核验",
        data_shape="一维连续样本或残差数组",
        width_mm=148.0,
        height_mm=64.0,
        snippet="""rng = np.random.default_rng(99)
fig, axes = wp.plot_ecdf_qq(rng.normal(0.0, 1.0, 120), label="Residuals", width_mm=WIDTH_MM, height_mm=HEIGHT_MM)""",
    ),
    # ===================== 6. 区间与配对族 (`interval.*`, 2) =====================
    "interval.forest": TemplateSpec(
        id="interval.forest",
        name="效应量与置信区间森林图",
        name_en="Effect-Size Forest Plot",
        kind="atomic",
        family="interval",
        category="区间与配对族",
        task_group="时序、实证分析结果",
        summary="点估计 + 横向 95% CI 区间 + 无效参考虚线 + 底部汇总菱形 + 右侧对齐数值文本列",
        scenarios="循证医学 Meta 分析风险比（HR/OR）、经济学多规格回归系数稳健性对比、亚组异质性分析",
        data_shape="研究/变量标签 + 点估计数组 + 置信下限数组 + 置信上限数组",
        width_mm=132.0,
        height_mm=76.0,
        snippet="""fig, ax = wp.plot_forest(
    ["Cohort A", "Cohort B", "Cohort C", "Cohort D", "Pooled"],
    [0.74, 0.82, 0.68, 0.91, 0.77],
    [0.58, 0.67, 0.51, 0.72, 0.68],
    [0.94, 1.01, 0.90, 1.15, 0.87],
    title="Effect size forest plot",
    width_mm=WIDTH_MM,
    height_mm=HEIGHT_MM,
)""",
    ),
    "interval.dumbbell_slope": TemplateSpec(
        id="interval.dumbbell_slope",
        name="配对前后哑铃区间图",
        name_en="Paired Before–After Dumbbell Chart",
        kind="atomic",
        family="interval",
        category="区间与配对族",
        task_group="时序、实证分析结果",
        summary="以双色端点和细连杆清晰表达同一对象在干预/优化前后的跃迁幅度",
        scenarios="治疗前后患者配对指标变化、编译/硬件加速前后各算子耗时缩减、政策实施前后各省指标对比",
        data_shape="对象标签列表 + 干预前数值数组 + 干预后数值数组",
        width_mm=96.0,
        height_mm=68.0,
        snippet="""fig, ax = wp.plot_dumbbell_slope(
    ["Module E", "Module D", "Module C", "Module B", "Module A"],
    [42.0, 55.0, 61.0, 74.0, 82.0],
    [64.0, 73.0, 79.0, 88.0, 94.0],
    before_label="Pre-opt",
    after_label="Post-opt",
    xlabel="Throughput score",
    title="Paired improvement dumbbell",
    width_mm=WIDTH_MM,
    height_mm=HEIGHT_MM,
)""",
    ),
    # ===================== 7. 热图、矩阵与集合族 (`heat.*` / `matrix.*`, 3) =====================
    "heat.annotated": TemplateSpec(
        id="heat.annotated",
        name="数值标注矩阵热图",
        name_en="Annotated Matrix Heatmap",
        kind="atomic",
        family="heat_matrix",
        category="热图、矩阵与集合族",
        task_group="指标、特征与模型解释",
        summary="感知均匀或零点对称发散色阶映射二维矩阵，按背景明度自动切换黑白数值标签",
        scenarios="多特征 Pearson/Spearman 相关矩阵、消融超参数二维网格表、基因/蛋白表达矩阵、注意力权重图",
        data_shape="二维数值矩阵 (R, C) + 行标签列表 + 列标签列表",
        width_mm=94.0,
        height_mm=82.0,
        recommended_palette="crameri_vik",
        snippet="""rng = np.random.default_rng(5)
names = ["Var 1", "Var 2", "Var 3", "Var 4", "Var 5", "Var 6"]
corr = np.corrcoef(rng.normal(0, 1, (6, 80)))
fig, ax = wp.plot_annotated_heatmap(corr, names, names, cmap="crameri_vik", vmin=-1, vmax=1, cbar_label="Correlation r", title="Annotated matrix heatmap", width_mm=WIDTH_MM, height_mm=HEIGHT_MM)""",
    ),
    "heat.confusion": TemplateSpec(
        id="heat.confusion",
        name="归一化双标注混淆矩阵",
        name_en="Row-Normalized Confusion Matrix",
        kind="atomic",
        family="heat_matrix",
        category="热图、矩阵与集合族",
        task_group="预测、方法比较、训练结果",
        summary="按真实类别行归一化映射召回率色深，格内同时展示百分比与原始样本计数",
        scenarios="多分类识别结果诊断、医学病理分级误判模式分析、遥感地表覆盖分类精度验证",
        data_shape="方阵计数矩阵 (K, K) + K 个类别名称",
        caution="类别极度不平衡时，务必使用行归一化召回率并同时标注原始样本计数。",
        width_mm=88.0,
        height_mm=78.0,
        recommended_palette="cmasher_ocean",
        snippet="""cm = np.array([[84, 6, 3, 1], [5, 79, 8, 2], [2, 7, 86, 5], [1, 2, 4, 91]])
fig, ax = wp.plot_confusion_matrix(cm, ["Class A", "Class B", "Class C", "Class D"], cmap="cmasher_ocean", width_mm=WIDTH_MM, height_mm=HEIGHT_MM)""",
    ),
    "matrix.upset": TemplateSpec(
        id="matrix.upset",
        name="多集合 UpSet 交集矩阵图",
        name_en="UpSet Set-Intersection Matrix",
        kind="atomic",
        family="heat_matrix",
        category="热图、矩阵与集合族",
        task_group="指标、特征与模型解释",
        summary="顶部柱状图表达交集规模，底部点阵连线指明参与交集的集合组合，完美替代 ≥4 集合韦恩图",
        scenarios="多组学差异基因交集筛选、多文献数据库检索去重统计、多传感器故障共现模式分析",
        data_shape="集合名称列表 + (成员下标元组, 交集基数) 列表",
        width_mm=115.0,
        height_mm=82.0,
        snippet="""fig, axes = wp.plot_upset_matrix(
    ["Set A", "Set B", "Set C", "Set D"],
    [([0], 42), ([0, 1], 31), ([0, 1, 2], 19), ([1, 2], 15), ([0, 1, 2, 3], 11), ([2, 3], 8)],
    width_mm=WIDTH_MM, height_mm=HEIGHT_MM,
)""",
    ),
    # ===================== 8. 极坐标与层级构成族 (`polar.*` / `part.*`, 3) =====================
    "polar.radar": TemplateSpec(
        id="polar.radar",
        name="多维廓线雷达图",
        name_en="Multi-Axis Profile Radar",
        kind="atomic",
        family="polar_part",
        category="极坐标与层级构成族",
        task_group="预测、方法比较、训练结果",
        summary="极坐标等角多轴闭合多边形与低透明填充，直观呈现多维能力均衡性或短板",
        scenarios="大模型六维能力评测画像、工程材料综合服役指标（强度/韧性/耐蚀/成本）对比、算法消融全景",
        caution="建议对比序列 ≤4 条且各轴统一归一化到同向优劣区间。",
        data_shape="维度名称列表（5~8 维最佳）+ 多组归一化得分序列",
        width_mm=90.0,
        height_mm=86.0,
        recommended_palette="npg",
        snippet="""fig, ax = wp.plot_radar(
    ["Accuracy", "F1", "Calibration", "Throughput", "Robustness", "Efficiency"],
    [("Proposed", [0.92, 0.90, 0.88, 0.84, 0.91, 0.86]), ("Baseline", [0.81, 0.78, 0.72, 0.89, 0.74, 0.80])],
    width_mm=WIDTH_MM, height_mm=HEIGHT_MM,
)""",
    ),
    "polar.rose": TemplateSpec(
        id="polar.rose",
        name="极坐标玫瑰扇形图",
        name_en="Polar Nightingale Rose Chart",
        kind="atomic",
        family="polar_part",
        category="极坐标与层级构成族",
        task_group="空间坐标、曲面、网络与优化结果",
        summary="等角扇区以径向长度和连续色阶编码方位或周期分布强度",
        scenarios="气象风向风速频率玫瑰图、地质构造裂隙走向统计、生物昼夜节律 24h 活动相位分布",
        data_shape="方位/时段扇区标签 + 非负强度数组",
        width_mm=88.0,
        height_mm=84.0,
        recommended_palette="batlow",
        snippet="""fig, ax = wp.plot_polar_rose(["N", "NE", "E", "SE", "S", "SW", "W", "NW"], [18, 32, 26, 14, 11, 19, 28, 22], title="Directional rose diagram", width_mm=WIDTH_MM, height_mm=HEIGHT_MM)""",
    ),
    "part.nested_donut": TemplateSpec(
        id="part.nested_donut",
        name="双层嵌套环形构成图",
        name_en="Hierarchical Nested Donut",
        kind="atomic",
        family="polar_part",
        category="极坐标与层级构成族",
        task_group="多组样本、重复实验",
        summary="内环表达一级大类占比、外环同色系明度递变展开二级子类构成，中心标注总量",
        scenarios="语料库/基准数据集多级领域构成、碳排放部门与子行业拆解、物种门纲分类丰度占比",
        data_shape="[(一级类名, [(二级子类名, 数值), ...]), ...]",
        width_mm=96.0,
        height_mm=84.0,
        recommended_palette="werden_rose_slate",
        snippet="""fig, ax = wp.plot_nested_donut(
    [("STEM", [("Physics", 24), ("Chem", 18)]), ("BioMed", [("Clinical", 22), ("Omics", 14)]), ("CS", [("AI", 15), ("Sys", 7)])],
    center_label="Dataset",
    title="Two-tier dataset composition",
    width_mm=WIDTH_MM,
    height_mm=HEIGHT_MM,
)""",
    ),
    # ===================== 9. 物理场、三元与三维族 (`ternary.*` / `three_d.*` / `vector.*` / `signal.*`, 4) =====================
    "vector.contour_stream": TemplateSpec(
        id="vector.contour_stream",
        name="二维等值云图叠加流线场",
        name_en="2D Scalar Contour + Vector Streamlines",
        kind="atomic",
        family="space_field",
        category="物理场、三元与三维族",
        task_group="空间坐标、曲面、网络与优化结果",
        summary="底层连续等值填充云图编码标量场，上层带箭头白流线编码二维矢量方向与拓扑",
        scenarios="CFD 气动/水动绕流速度压力场、传热对流温度流场、电磁感应场分布、非线性动力系统相图",
        data_shape="二维网格 X, Y + 矢量分量 U, V + 可选独立标量场 Z",
        width_mm=110.0,
        height_mm=74.0,
        recommended_palette="viridis",
        snippet="""gx, gy = np.meshgrid(np.linspace(-2.0, 2.0, 100), np.linspace(-1.2, 1.2, 70))
r2 = np.maximum((gx**2 + gy**2) ** 2, 0.25)
u = 1.0 - (gx**2 - gy**2) / r2
v = -2.0 * gx * gy / r2
fig, ax = wp.plot_contour_streamline(gx, gy, u, v, width_mm=WIDTH_MM, height_mm=HEIGHT_MM)""",
    ),
    "ternary.phase": TemplateSpec(
        id="ternary.phase",
        name="三元组分相图",
        name_en="Equilateral Ternary Composition Plot",
        kind="atomic",
        family="space_field",
        category="物理场、三元与三维族",
        task_group="空间坐标、曲面、网络与优化结果",
        summary="纯 Matplotlib 精确投影满足 A+B+C=1 约束的等边三角形网格与目标性质色标",
        scenarios="高熵合金/陶瓷三元相图、化学三溶剂配比优化、地质岩石矿物分类、电池电解液三元配方寻优",
        data_shape="三组分非负比例数组 A, B, C + 目标性能数值数组",
        width_mm=92.0,
        height_mm=84.0,
        recommended_palette="cividis",
        snippet="""rng = np.random.default_rng(9)
d = rng.dirichlet([1.6, 1.4, 1.8], 70)
prop = 20 + 60 * d[:, 0] + 30 * d[:, 1] - 15 * d[:, 2]
fig, ax = wp.plot_ternary_phase(d[:, 0], d[:, 1], d[:, 2], prop, cbar_label="Property", width_mm=WIDTH_MM, height_mm=HEIGHT_MM)""",
    ),
    "three_d.surface_proj": TemplateSpec(
        id="three_d.surface_proj",
        name="三维响应曲面与底面等值投影图",
        name_en="3D Response Surface with Contour Projection",
        kind="atomic",
        family="space_field",
        category="物理场、三元与三维族",
        task_group="空间坐标、曲面、网络与优化结果",
        summary="光滑三维曲面配合底部平面等高线投影，兼顾空间曲率直观性与极值坐标可读性",
        scenarios="响应面法（RSM）双因素工艺寻优、分子势能面（PES）能垒展示、神经网络损失地形可视化",
        data_shape="二维网格矩阵 X, Y, Z",
        width_mm=104.0,
        height_mm=86.0,
        recommended_palette="viridis",
        snippet="""sx, sy = np.meshgrid(np.linspace(-2.5, 2.5, 45), np.linspace(-2.5, 2.5, 45))
sz = np.sin(np.hypot(sx, sy)) / np.maximum(np.hypot(sx, sy), 0.25)
fig, ax = wp.plot_surface_3d(sx, sy, sz, width_mm=WIDTH_MM, height_mm=HEIGHT_MM)""",
    ),
    "signal.bode": TemplateSpec(
        id="signal.bode",
        name="对数频率幅相频响图（Bode）",
        name_en="Log-Frequency Bode Magnitude & Phase",
        kind="atomic",
        family="space_field",
        category="物理场、三元与三维族",
        task_group="空间坐标、曲面、网络与优化结果",
        summary="共享对数频率横轴，上子图展示幅频增益（dB 与 -3dB 截止线），下子图展示相移角度",
        scenarios="自动控制系统裕度分析、声学/射频滤波器频响测量、电化学阻抗谱（EIS）频域表征",
        data_shape="频率数组 (Hz) + 幅值数组 (dB) + 相位数组 (deg)",
        width_mm=92.0,
        height_mm=82.0,
        snippet="""freq = np.logspace(0, 4, 100)
mag = -20.0 * np.log10(np.sqrt(1.0 + (freq / 120.0) ** 2))
phase = -np.degrees(np.arctan(freq / 120.0))
fig, axes = wp.plot_bode_response(freq, mag, phase, width_mm=WIDTH_MM, height_mm=HEIGHT_MM)""",
    ),
    # ===================== 10. 流向、多维与网络族 (`flow.*` / `multivar.*` / `network.*`, 5) =====================
    "flow.sankey": TemplateSpec(
        id="flow.sankey",
        name="桑基 / 冲积流向守恒图",
        name_en="Sankey / Alluvial Flow Diagram",
        kind="atomic",
        family="flow_network",
        category="流向、多维与网络族",
        task_group="空间坐标、曲面、网络与优化结果",
        summary="三次贝塞尔曲线带宽精确正比于流量大小，直观表达源节点到汇节点的分流与汇合",
        scenarios="能源/碳流平衡核算、临床患者队列入组转归（PRISMA/随访流转）、文献研究方法与任务映射",
        data_shape="左侧源节点名 + 右侧汇节点名 + (源下标, 汇下标, 流量值) 列表",
        width_mm=116.0,
        height_mm=72.0,
        recommended_palette="npg",
        snippet="""fig, ax = wp.plot_sankey_flow(
    ["Source A", "Source B", "Source C"],
    ["Target X", "Target Y", "Loss"],
    [(0, 0, 32), (0, 1, 14), (0, 2, 6), (1, 0, 26), (1, 1, 10), (2, 0, 28), (2, 2, 8)],
    width_mm=WIDTH_MM, height_mm=HEIGHT_MM,
)""",
    ),
    "multivar.parallel": TemplateSpec(
        id="multivar.parallel",
        name="多维归一化平行坐标图",
        name_en="Normalized Parallel Coordinates",
        kind="atomic",
        family="flow_network",
        category="流向、多维与网络族",
        task_group="指标、特征与模型解释",
        summary="多根竖直平行轴独立归一化，半透明折线展示个体样本轨迹并用粗实线叠加各组均值廓线",
        scenarios="高维超参数组合筛选、多目标工程设计候选集权衡对比、多理化指标水样/土壤分型",
        data_shape="维度名称列表 D + 多组形状为 (N_i, D) 的样本矩阵",
        width_mm=116.0,
        height_mm=68.0,
        recommended_palette="werden_plum_amber",
        snippet="""rng = np.random.default_rng(31)
g1 = rng.normal([0.82, 0.78, 0.35, 0.88, 0.74], 0.08, (18, 5))
g2 = rng.normal([0.58, 0.62, 0.76, 0.54, 0.49], 0.09, (18, 5))
fig, ax = wp.plot_parallel_coords(["Dim 1", "Dim 2", "Dim 3", "Dim 4", "Dim 5"], [("Regime A", g1), ("Regime B", g2)], width_mm=WIDTH_MM, height_mm=HEIGHT_MM)""",
    ),
    "network.chord": TemplateSpec(
        id="network.chord",
        name="环形弦图（双向耦合交互）",
        name_en="Circular Chord Interaction Diagram",
        kind="atomic",
        family="flow_network",
        category="流向、多维与网络族",
        task_group="空间坐标、曲面、网络与优化结果",
        summary="节点沿圆周分布，二次贝塞尔弦线粗细编码两两交互通量或共现强度",
        scenarios="脑区功能连接组耦合、单细胞配体-受体细胞通讯、跨区域贸易/人口迁移矩阵、跨学科交叉引用",
        data_shape="节点名称列表 N + 对称/有向交互权重矩阵 (N, N)",
        width_mm=94.0,
        height_mm=94.0,
        recommended_palette="npg",
        snippet="""mat = np.array([[0, 5, 2, 1, 4], [5, 0, 6, 3, 2], [2, 6, 0, 5, 4], [1, 3, 5, 0, 5], [4, 2, 4, 5, 0]])
fig, ax = wp.plot_circular_chord(["Node A", "Node B", "Node C", "Node D", "Node E"], mat, width_mm=WIDTH_MM, height_mm=HEIGHT_MM)""",
    ),
    "network.nodelink": TemplateSpec(
        id="network.nodelink",
        name="加权社区网络拓扑图",
        name_en="Weighted Community Network Graph",
        kind="atomic",
        family="flow_network",
        category="流向、多维与网络族",
        task_group="空间坐标、曲面、网络与优化结果",
        summary="节点面积映射加权度中心性、颜色映射模块社区、边宽映射连接权重",
        scenarios="蛋白质相互作用网络（PPI）、文献共词/引文网络、电力/通信基础设施拓扑图",
        data_shape="节点列表 + (起点下标, 终点下标, 权重) 边列表 + 可选社区分组",
        width_mm=94.0,
        height_mm=84.0,
        recommended_palette="npg",
        snippet="""fig, ax = wp.plot_network_graph(
    ["N1", "N2", "N3", "N4", "N5", "N6", "N7"],
    [(0, 1, 3), (1, 2, 2), (2, 0, 2.5), (2, 3, 1.5), (3, 4, 3.2), (4, 5, 2.1), (5, 6, 2.8), (6, 3, 1.9)],
    groups=[0, 0, 0, 1, 1, 2, 2],
    width_mm=WIDTH_MM, height_mm=HEIGHT_MM,
)""",
    ),
    "network.workflow_blocks": TemplateSpec(
        id="network.workflow_blocks",
        name="横向研究方法流程框图",
        name_en="Horizontal Methodology Pipeline Diagram",
        kind="atomic",
        family="flow_network",
        category="流向、多维与网络族",
        task_group="空间坐标、曲面、网络与优化结果",
        summary="圆角双层边框模块卡片与精确有向箭头串联关键阶段与子标题",
        scenarios="论文总览方法流水线（Pipeline）、数据处理与质控步骤示意、实验技术路线框图",
        data_shape="[(阶段主标题, 简短副标题说明), ...]",
        width_mm=158.0,
        height_mm=54.0,
        snippet="""fig, ax = wp.plot_block_diagram(
    [("1. Data Ingest", "QC & Filtering"), ("2. Modeling", "Representation"), ("3. Inference", "Uncertainty"), ("4. Validation", "Benchmark")],
    width_mm=WIDTH_MM, height_mm=HEIGHT_MM,
)""",
    ),
    # ===================== 11. 高阶复合与顶刊拼版 (`composite.*`, 10) =====================
    "composite.radial_grouped_bar": TemplateSpec(
        id="composite.radial_grouped_bar",
        name="环形分组对比柱状图",
        name_en="Circular Grouped Radial Benchmark Bar",
        kind="composite",
        family="composite",
        category="高阶复合与顶刊拼版",
        task_group="复合大图与整题拼版",
        summary="极坐标多赛道分组对比柱 + 外圈大类扇弧分段 + 柱端精确读数 + 中心标题环",
        scenarios="AI 基础模型/多模态算法在 10~15 个细分基准上的首页大图对比、全球多维指标综合对标",
        caution="开启按任务内缩放时，柱长仅用于同一子任务内横向比高低，跨任务对比请读柱端原始数值。",
        data_shape="[(大类名称, [(子任务名, [模型1得分, 模型2得分, ...]), ...]), ...] + 模型名列表",
        width_mm=124.0,
        height_mm=124.0,
        recommended_palette="werden_rose_slate",
        snippet="""clusters = [
    ("Reasoning", [("Math", [88.4, 81.2]), ("Logic", [91.0, 84.5]), ("Code", [86.2, 79.8])]),
    ("Perception", [("OCR", [94.1, 89.0]), ("Chart", [87.6, 80.4]), ("Doc", [92.3, 86.1])]),
    ("Science", [("Phys", [83.5, 74.2]), ("Chem", [85.0, 76.9]), ("Bio", [89.2, 82.1])]),
]
fig, ax = wp.plot_radial_grouped_bar(clusters, ["Proposed", "Best Baseline"], center_title="OmniBench", width_mm=WIDTH_MM, height_mm=HEIGHT_MM)""",
    ),
    "composite.radar_ridgeline": TemplateSpec(
        id="composite.radar_ridgeline",
        name="极坐标雷达山脊融合图",
        name_en="Polar Radar–Ridgeline Fusion",
        kind="composite",
        family="composite",
        category="高阶复合与顶刊拼版",
        task_group="复合大图与整题拼版",
        summary="将极坐标多维轴向与同心核密度山脊波峰环融合，呈现多层级工况的多维起伏轮廓",
        scenarios="不同强度等级/年龄层/季节在 8~10 个评价维度上的连续响应波峰对比、多传感器环向场强融合",
        data_shape="维度名称列表（6~12 维）+ 多层同心环 (层名, 各维强度列表)",
        width_mm=102.0,
        height_mm=94.0,
        recommended_palette="werden_rose_slate",
        snippet="""dims = ["Dim A", "Dim B", "Dim C", "Dim D", "Dim E", "Dim F", "Dim G", "Dim H"]
rings = [
    ("Inner Tier", [0.4, 0.7, 0.5, 0.8, 0.4, 0.6, 0.5, 0.7]),
    ("Mid Tier", [0.6, 0.8, 0.9, 0.5, 0.7, 0.8, 0.6, 0.5]),
    ("Outer Tier", [0.9, 0.6, 0.7, 0.9, 0.8, 0.5, 0.9, 0.8]),
]
fig, ax = wp.plot_radar_ridgeline(dims, rings, title="Polar radar–ridgeline fusion", width_mm=WIDTH_MM, height_mm=HEIGHT_MM)""",
    ),
    "composite.violin_corr_matrix": TemplateSpec(
        id="composite.violin_corr_matrix",
        name="小提琴分布 + Pearson 显著性矩阵组合图",
        name_en="Violin Residual + Pairwise Pearson Matrix",
        kind="composite",
        family="composite",
        category="高阶复合与顶刊拼版",
        task_group="指标、特征与模型解释",
        summary="左 (a) 横向小提琴与散点展示各变量集中度，右 (b) 下三角散点+对角直方+上三角显著性星号热图",
        scenarios="结构方程模型（SEM）潜变量检验、心理学/管理学量表信效度分析、多物理参量残差与耦合相关性联合诊断",
        data_shape="变量名列表 K + 样本观测矩阵 (N, K)",
        width_mm=176.0,
        height_mm=96.0,
        recommended_palette="werden_rose_slate",
        snippet="""rng = np.random.default_rng(17)
z = rng.normal(0, 1, (140, 1))
mat = np.hstack([0.6 * z + rng.normal(0, 0.8, (140, 1)) for _ in range(6)])
mat[:, 3] = -0.55 * mat[:, 0] + rng.normal(0, 0.7, 140)
fig, axes = wp.plot_violin_corr_matrix(["V1", "V2", "V3", "V4", "V5", "V6"], mat, width_mm=WIDTH_MM, height_mm=HEIGHT_MM)""",
    ),
    "composite.shap_explain": TemplateSpec(
        id="composite.shap_explain",
        name="SHAP 特征重要性环图 + 蜂群贡献组合图",
        name_en="SHAP Importance Donut + Beeswarm Suite",
        kind="composite",
        family="composite",
        category="高阶复合与顶刊拼版",
        task_group="指标、特征与模型解释",
        summary="左 (a) 平均 |SHAP| 水平条嵌套特征大类贡献环图，右 (b) 特征高低值渐变着色的个体蜂群散点图",
        scenarios="树模型/深度网络科学预测可解释性归因、临床预后风险因子正负向边际作用拆解、材料性质关键描述符识别",
        data_shape="特征名列表 F + SHAP 值矩阵 (N, F) + 原始特征值矩阵 (N, F) + 可选特征所属大类",
        width_mm=172.0,
        height_mm=84.0,
        recommended_palette="werden_rose_slate",
        snippet="""rng = np.random.default_rng(23)
fv = rng.normal(0, 1, (160, 7))
weights = np.array([0.85, -0.62, 0.51, 0.38, -0.29, 0.21, 0.14])
sv = fv * weights + rng.normal(0, 0.12, (160, 7))
fig, axes = wp.plot_shap_suite(["Feat A", "Feat B", "Feat C", "Feat D", "Feat E", "Feat F", "Feat G"], sv, fv, ["Physical", "Physical", "Chemical", "Chemical", "Process", "Process", "Env"], width_mm=WIDTH_MM, height_mm=HEIGHT_MM)""",
    ),
    "composite.joint_marginal": TemplateSpec(
        id="composite.joint_marginal",
        name="联合回归散点 + 顶/右双边际核密度图",
        name_en="Joint Scatter Regression with KDE Marginals",
        kind="composite",
        family="composite",
        category="高阶复合与顶刊拼版",
        task_group="多组样本、重复实验",
        summary="主画布展示多组散点与各自线性拟合趋势，上方与右侧共享坐标轴同步绘出 X/Y 边际核密度波峰",
        scenarios="双变量协同变化与单维分布偏移同图验证、不同工况区间的输入-输出耦合分布诊断",
        data_shape="多组 (组名, X 样本数组, Y 样本数组)",
        width_mm=102.0,
        height_mm=96.0,
        recommended_palette="werden_coral_teal",
        snippet="""rng = np.random.default_rng(33)
x1 = rng.normal(2.2, 0.6, 65)
x2 = rng.normal(3.6, 0.65, 65)
fig, axes = wp.plot_joint_marginal([("Regime A", x1, 1.4 * x1 + rng.normal(0, 0.5, 65)), ("Regime B", x2, 1.1 * x2 + 1.2 + rng.normal(0, 0.55, 65))], xlabel="Input X", ylabel="Output Y", title="Joint coupling & marginals", width_mm=WIDTH_MM, height_mm=HEIGHT_MM)""",
    ),
    "composite.grouped_bar_3d": TemplateSpec(
        id="composite.grouped_bar_3d",
        name="三维分组渐变柱状图",
        name_en="3D Isometric Gradient Grouped Bar",
        kind="composite",
        family="composite",
        category="高阶复合与顶刊拼版",
        task_group="空间坐标、曲面、网络与优化结果",
        summary="双因子网格上的等轴测三维柱阵，融合连续高度色阶与柱顶精确数值标注",
        scenarios="复合材料掺量×养护龄期抗压强度梯度、温度×压力双参数催化剂产率阶梯展示",
        caution="三维透视存在前后遮挡，适合单调递增梯度造型；若数据高低交错且需精确比值，优先选用二维分组柱或标注热图。",
        data_shape="行因子标签 R + 列因子标签 C + 非负高度矩阵 (R, C)（建议按梯度升序排列避免前排遮挡）",
        width_mm=118.0,
        height_mm=92.0,
        recommended_palette="werden_rose_seq",
        snippet="""r_lbl = ["A1", "A2", "A3", "A4", "A5"]
c_lbl = ["B1", "B2", "B3", "B4", "B5"]
ri, ci = np.meshgrid(np.arange(1, 6), np.arange(1, 6), indexing="ij")
z = 4.5 + 2.2 * ri * ci * 0.65
fig, ax = wp.plot_grouped_bar_3d(r_lbl, c_lbl, z, zlabel="Strength (MPa)", title="Two-factor 3D gradient bars", width_mm=WIDTH_MM, height_mm=HEIGHT_MM)""",
    ),
    "composite.relief_corr": TemplateSpec(
        id="composite.relief_corr",
        name="立体方块浮雕相关性热图",
        name_en="3D Extruded Relief Correlation Matrix",
        kind="composite",
        family="composite",
        category="高阶复合与顶刊拼版",
        task_group="指标、特征与模型解释",
        summary="三维方块柱高度编码相关系数绝对值 |r|，顶面发散色阶编码正负相关性方向",
        scenarios="汇报演示、综述配图或高维传感器网络耦合模式的立体视觉强调表达",
        caution="定量审稿正文优先配合 `heat.annotated` 或 `composite.violin_corr_matrix` 提供精确数值。",
        data_shape="变量标签列表 N + 相关系数方阵 (N, N)",
        width_mm=108.0,
        height_mm=92.0,
        recommended_palette="werden_slate_rose",
        snippet="""rng = np.random.default_rng(41)
corr = np.corrcoef(rng.normal(0, 1, (8, 90)))
fig, ax = wp.plot_relief_corr([f"F{i}" for i in range(1, 9)], corr, title="3D relief correlation matrix", width_mm=WIDTH_MM, height_mm=HEIGHT_MM)""",
    ),
    "composite.survival_risk": TemplateSpec(
        id="composite.survival_risk",
        name="Kaplan–Meier 生存曲线 + 风险人数表组合图",
        name_en="Kaplan–Meier Survival with Number-at-Risk Table",
        kind="composite",
        family="composite",
        category="高阶复合与顶刊拼版",
        task_group="时序、实证分析结果",
        summary="上方右连续阶梯生存率曲线与 Log-rank p 值，下方共享时间轴严格对齐各随访节点在险人数",
        scenarios="肿瘤/心血管临床试验随访生存分析、工业关键部件寿命可靠性删失试验",
        data_shape="随访时间节点数组 + 多组 (队列名, 生存率序列, 各时间点在险人数列表)",
        width_mm=98.0,
        height_mm=84.0,
        recommended_palette="lancet",
        snippet="""t_km = [0, 6, 12, 18, 24, 30, 36]
fig, axes = wp.plot_kaplan_meier(
    t_km,
    [("Treatment", [1.0, 0.94, 0.88, 0.82, 0.77, 0.73, 0.70], [80, 75, 70, 64, 59, 53, 48]),
     ("Control", [1.0, 0.86, 0.74, 0.63, 0.54, 0.47, 0.42], [80, 69, 59, 50, 42, 35, 29])],
    pvalue_text="Log-rank p = 0.0018",
    width_mm=WIDTH_MM, height_mm=HEIGHT_MM,
)""",
    ),
    "composite.roc_pr_suite": TemplateSpec(
        id="composite.roc_pr_suite",
        name="多模型 ROC 与 Precision–Recall 双联评估图",
        name_en="Dual-Panel ROC & Precision–Recall Suite",
        kind="composite",
        family="composite",
        category="高阶复合与顶刊拼版",
        task_group="预测、方法比较、训练结果",
        summary="左图展示整体阈值判别力（ROC-AUC），右图展示类别不平衡下的精确率-召回率权衡（AP）",
        scenarios="医学影像/疾病筛查分类器评估、罕见异常检测、风控与检索排序模型全面对标",
        data_shape="多组 ROC (名称, FPR, TPR) + 多组 PR (名称, Recall, Precision)",
        width_mm=164.0,
        height_mm=70.0,
        snippet="""fpr = np.linspace(0, 1, 100)
rec = np.linspace(0, 1, 100)
fig, axes = wp.plot_roc_pr(
    [("Proposed", fpr, 1 - (1 - fpr) ** 4.8), ("Baseline", fpr, 1 - (1 - fpr) ** 2.6)],
    [("Proposed", rec, np.clip(0.95 - 0.35 * rec**2.5, 0.2, 1)), ("Baseline", rec, np.clip(0.88 - 0.48 * rec**1.8, 0.2, 1))],
    width_mm=WIDTH_MM, height_mm=HEIGHT_MM,
)""",
    ),
    "composite.multipanel_ab": TemplateSpec(
        id="composite.multipanel_ab",
        name="标准期刊 (a)(b) 双联拼版图",
        name_en="Two-Panel Journal Figure (a)(b)",
        kind="composite",
        family="composite",
        category="高阶复合与顶刊拼版",
        task_group="复合大图与整题拼版",
        summary="通过毫米级 `FigureGrid` 将任意两类原子图组合为等高对齐横版双联图并自动加粗体角标",
        scenarios="论文主图将时序机理曲线 (a) 与横截面回归/消融验证 (b) 拼成双栏通栏图，并支持进 Tavotto 二次微调",
        data_shape="任意两组传入 `ax=` 的 `werden_plot` 原子图数据",
        width_mm=156.0,
        height_mm=74.0,
        snippet="""rng = np.random.default_rng(7)
t = np.linspace(0, 60, 100)
x = rng.normal(0, 0.9, 55)
y = 0.74 * x + rng.normal(0, 0.4, 55)
grid = wp.FigureGrid(1, 2, width_mm=WIDTH_MM, height_mm=HEIGHT_MM, wspace=0.34)
ax_a, ax_b = grid.add_panel(0, 0), grid.add_panel(0, 1)
wp.plot_line_ci(t, [("Series A", 1 - np.exp(-0.12 * t), 0.03 * np.ones_like(t)), ("Series B", 1 - np.exp(-0.04 * t), None)], ax=ax_a, xlabel="Time", ylabel="Response", title="Dynamic trend")
wp.plot_scatter_regression(x, y, ax=ax_b, xlabel="Factor X", ylabel="Outcome Y", title="Cross-sectional fit")
grid.label_panels("(a)")
fig = grid.fig""",
    ),
    # ===================== 11. 高频基础通用图（10） =====================
    "bar.simple": TemplateSpec(
        id="bar.simple",
        name="单系列柱状与误差棒图",
        name_en="Simple Bar Chart with Error Bars",
        kind="atomic",
        family="bar",
        category="柱状与排序族",
        task_group="多组样本、重复实验",
        summary="单序列均值柱 + SD/SEM 误差棒 + 可选原始散点，严格从 0 基线起步",
        scenarios="论文中最常见的单因素均值比较、各实验组指标对比、器件参数性能柱状图",
        data_shape="类别标签列表 + 每组数值数组或均值列表",
        width_mm=89.0,
        height_mm=64.0,
        recommended_palette="okabe_ito",
        snippet="""rng = np.random.default_rng(7)
fig, ax = wp.plot_bar_simple(
    ["Ctrl", "Low", "Mid", "High"],
    [rng.normal(m, 2.4, 10) for m in [24.0, 31.5, 42.0, 51.2]],
    ylabel="Response (a.u.)",
    title="Single-series bar with SD & dots",
    width_mm=WIDTH_MM,
    height_mm=HEIGHT_MM,
)""",
    ),
    "line.simple": TemplateSpec(
        id="line.simple",
        name="通用折线与阶梯趋势图",
        name_en="Simple Line & Step Trend Chart",
        kind="atomic",
        family="line",
        category="折线与趋势族",
        task_group="时序、实证分析结果",
        summary="干净的单/多序列折线或阶梯线（step），不强制附加置信带",
        scenarios="常规物理/工程响应曲线、离散状态阶跃演化、多条件对比折线",
        data_shape="横轴数组 x + 若干 (序列名, y 数组)",
        width_mm=89.0,
        height_mm=64.0,
        recommended_palette="okabe_ito",
        snippet="""x = np.linspace(0, 10, 40)
fig, ax = wp.plot_line_simple(
    x,
    [("Model A", np.sin(x) + 1.2), ("Model B", 0.7 * np.cos(x) + 1.1)],
    markers=True,
    xlabel="Time (s)",
    ylabel="Amplitude",
    title="Multi-series line chart",
    width_mm=WIDTH_MM,
    height_mm=HEIGHT_MM,
)""",
    ),
    "scatter.plain": TemplateSpec(
        id="scatter.plain",
        name="通用散点与 Hexbin 密度图",
        name_en="Plain Scatter & Hexbin Density",
        kind="atomic",
        family="scatter",
        category="散点与相关族",
        task_group="预测、方法比较、训练结果",
        summary="纯二维散点或大样本六边形分箱密度（hexbin），不强制叠加回归直线",
        scenarios="原始二维观测点分布查看、百万级样本防过绘 hexbin 密度图、非线性关系探索",
        data_shape="等长 x 数组 + y 数组",
        width_mm=89.0,
        height_mm=64.0,
        recommended_palette="cmasher_ocean",
        snippet="""rng = np.random.default_rng(14)
x = rng.normal(0, 1, 900)
y = 0.65 * x + rng.normal(0, 0.6, 900)
fig, ax = wp.plot_scatter_plain(x, y, mode="hexbin", cmap="cmasher_ocean", title="Hexbin 2D density", width_mm=WIDTH_MM, height_mm=HEIGHT_MM)""",
    ),
    "dist.histogram": TemplateSpec(
        id="dist.histogram",
        name="直方图 + KDE + 地毯图",
        name_en="Histogram with KDE & Rug",
        kind="atomic",
        family="dist",
        category="统计分布族",
        task_group="多组样本、重复实验",
        summary="频数/密度直方图叠加高斯核密度估计曲线与底部样本刻度（rug）",
        scenarios="单变量分布偏态检查、两样本分布重叠对比、误差分布直方图",
        data_shape="若干 (组名, 一维样本数组)",
        width_mm=89.0,
        height_mm=64.0,
        recommended_palette="okabe_ito",
        snippet="""rng = np.random.default_rng(21)
fig, ax = wp.plot_histogram_kde(
    [("Train", rng.normal(0.0, 1.0, 220)), ("Test", rng.normal(0.6, 1.15, 220))],
    title="Histogram + KDE + rug",
    width_mm=WIDTH_MM,
    height_mm=HEIGHT_MM,
)""",
    ),
    "dist.box": TemplateSpec(
        id="dist.box",
        name="独立箱线与散点图",
        name_en="Standalone Boxplot with Dots",
        kind="atomic",
        family="dist",
        category="统计分布族",
        task_group="多组样本、重复实验",
        summary="Tukey/凹槽箱线图叠加抖动原始观测点，自动标注每组样本量 n",
        scenarios="中位数与四分位距对比、离群值筛查、小到中等样本多组实验统计",
        data_shape="组名列表 + 每组数值数组",
        width_mm=89.0,
        height_mm=64.0,
        recommended_palette="tol_muted",
        snippet="""rng = np.random.default_rng(19)
fig, ax = wp.plot_boxplot(
    ["A", "B", "C", "D"],
    [rng.normal(m, 0.8, 24) for m in [4.1, 4.9, 5.6, 6.2]],
    ylabel="Score",
    title="Standalone boxplot with n",
    width_mm=WIDTH_MM,
    height_mm=HEIGHT_MM,
)""",
    ),
    "eval.roc": TemplateSpec(
        id="eval.roc",
        name="独立 ROC 评估曲线",
        name_en="Atomic ROC Curve (AUC & CI)",
        kind="atomic",
        family="eval",
        category="预测与模型评估",
        task_group="预测、方法比较、训练结果",
        summary="单面板独立 ROC 曲线，含 AUC 标注、随机基线与可选 95% Bootstrap 置信带",
        scenarios="二分类医学诊断模型对比、风险评分区分度汇报、消融模型 AUC 对比",
        data_shape="若干 (模型名, FPR 数组, TPR 数组, AUC 值)",
        width_mm=89.0,
        height_mm=72.0,
        recommended_palette="okabe_ito",
        snippet="""fpr = np.linspace(0, 1, 80)
fig, ax = wp.plot_roc_curve(
    [("Proposed", fpr, np.clip(fpr ** 0.25, 0, 1), 0.912), ("Baseline", fpr, np.clip(fpr ** 0.45, 0, 1), 0.804)],
    ci_band=(fpr, np.clip(fpr ** 0.25 - 0.05, 0, 1), np.clip(fpr ** 0.25 + 0.04, 0, 1)),
    width_mm=WIDTH_MM,
    height_mm=HEIGHT_MM,
)""",
    ),
    "eval.pr": TemplateSpec(
        id="eval.pr",
        name="独立 Precision–Recall 曲线",
        name_en="Atomic Precision–Recall Curve",
        kind="atomic",
        family="eval",
        category="预测与模型评估",
        task_group="预测、方法比较、训练结果",
        summary="单面板 PR 曲线与 Average Precision（AP）及正样本流行率基线",
        scenarios="极度不平衡分类任务（罕见病筛查、异常检测、欺诈识别）性能汇报",
        data_shape="若干 (模型名, Recall 数组, Precision 数组, AP 值) + 正例基线比例",
        caution="正负样本不平衡时优先使用 PR 曲线配合基线流行率，避免仅报 ROC AUC 虚高。",
        width_mm=89.0,
        height_mm=72.0,
        recommended_palette="okabe_ito",
        snippet="""rec = np.linspace(0, 1, 80)
fig, ax = wp.plot_pr_curve(
    [("Proposed", rec, np.clip(1 - 0.55 * rec ** 2.2, 0.1, 1), 0.864), ("Baseline", rec, np.clip(1 - 0.82 * rec ** 1.5, 0.1, 1), 0.672)],
    prevalence=0.18,
    width_mm=WIDTH_MM,
    height_mm=HEIGHT_MM,
)""",
    ),
    "survival.km": TemplateSpec(
        id="survival.km",
        name="独立 Kaplan–Meier 生存曲线",
        name_en="Atomic Kaplan–Meier Curve",
        kind="atomic",
        family="survival",
        category="时序与生存分析",
        task_group="时序、实证分析结果",
        summary="单面板阶梯生存曲线，含删失十字标记（+）、95% 置信带与 log-rank p 值",
        scenarios="临床预后分组生存对比、工业设备寿命/可靠性衰减曲线（无底部风险表轻量化版）",
        data_shape="时间轴 + (组名, 生存率, CI 下限, CI 上限) + 删失时间点",
        caution="若用于临床主文投稿，建议优先选用含 Number-at-Risk 表的 composite.survival_risk。",
        width_mm=89.0,
        height_mm=68.0,
        recommended_palette="lancet",
        snippet="""t = np.linspace(0, 48, 30)
s1 = np.exp(-0.014 * t)
s2 = np.exp(-0.031 * t)
fig, ax = wp.plot_km_atomic(
    t,
    [("Treatment", s1, s1 - 0.05, np.clip(s1 + 0.05, 0, 1)), ("Control", s2, s2 - 0.06, np.clip(s2 + 0.06, 0, 1))],
    censor_times=[[12, 24, 38], [9, 19, 31]],
    pvalue_text="Log-rank p = 0.004",
    width_mm=WIDTH_MM,
    height_mm=HEIGHT_MM,
)""",
    ),
    "flow.waterfall": TemplateSpec(
        id="flow.waterfall",
        name="正负贡献拆解瀑布图",
        name_en="Contribution Waterfall Chart",
        kind="atomic",
        family="flow",
        category="流向与网络族",
        task_group="指标、特征与模型解释",
        summary="展示各因素正负增量如何逐步累积为最终净效应",
        scenarios="模型特征归因拆解、消融模块逐项增益、临床肿瘤靶病灶体积变化、碳排/能耗收支核算",
        data_shape="因素名称列表 + 有符号增量数组",
        width_mm=95.0,
        height_mm=64.0,
        recommended_palette="werden_editorial",
        snippet="""fig, ax = wp.plot_waterfall(
    ["Base", "+Attn", "+Align", "-Prune", "+Distill"],
    [62.0, 8.4, 5.1, -2.3, 4.6],
    ylabel="Accuracy (%)",
    title="Ablation waterfall",
    width_mm=WIDTH_MM,
    height_mm=HEIGHT_MM,
)""",
    ),
    "flow.funnel": TemplateSpec(
        id="flow.funnel",
        name="发表偏倚检验漏斗图",
        name_en="Meta-Analysis Funnel Plot",
        kind="atomic",
        family="flow",
        category="区间与配对族",
        task_group="时序、实证分析结果",
        summary="以效应量为横轴、标准误倒置纵轴并叠加 95% 伪置信漏斗三角区",
        scenarios="系统综述与 Meta 分析发表偏倚直观核查、多中心研究小样本效应检验",
        data_shape="各研究效应量数组 + 对应标准误数组",
        width_mm=89.0,
        height_mm=68.0,
        recommended_palette="werden_editorial",
        snippet="""rng = np.random.default_rng(31)
se = rng.uniform(0.04, 0.28, 26)
eff = 0.35 + rng.normal(0, se * 0.85)
fig, ax = wp.plot_funnel(eff, se, pooled_effect=0.35, width_mm=WIDTH_MM, height_mm=HEIGHT_MM)""",
    ),
}


def _infer_4d_metadata(tpl: TemplateSpec) -> dict[str, object]:
    """Derive orthogonal 4D metadata (grammar, task, domain, form) for filtering & routing."""
    tid = tpl.id
    grammar_map = {
        "bar": "categorical",
        "line": "continuous",
        "area": "continuous",
        "scatter": "continuous",
        "dist": "distribution",
        "interval": "interval",
        "heat_matrix": "matrix",
        "polar_part": "categorical",
        "space_field": "field",
        "flow_network": "flow",
        "eval": "continuous",
        "survival": "temporal",
        "flow": "flow",
        "composite": "matrix",
    }
    form_map = {
        "bar": "bar",
        "line": "line",
        "area": "area",
        "scatter": "scatter",
        "dist": "dist",
        "interval": "interval",
        "heat_matrix": "heat",
        "polar_part": "polar",
        "space_field": "field",
        "flow_network": "network",
        "eval": "line",
        "survival": "line",
        "flow": "flow",
        "composite": "composite",
    }
    if tid == "matrix.upset":
        grammar, form = "set", "matrix"
    elif tid == "part.nested_donut":
        grammar, form = "hierarchy", "part"
    elif tid == "flow.funnel":
        grammar, form = "distribution", "scatter"
    elif tid == "flow.waterfall":
        grammar, form = "categorical", "bar"
    else:
        grammar = grammar_map.get(tpl.family, "continuous")
        form = form_map.get(tpl.family, tpl.family)

    tasks: list[str] = []
    if tpl.family in ("bar", "dist", "interval"):
        tasks.append("compare")
    if tpl.family in ("line", "area", "survival"):
        tasks.append("evolution")
    if tpl.family in ("scatter", "heat_matrix"):
        tasks.append("relationship")
    if tpl.family in ("eval",):
        tasks.append("evaluation")
    if "ci" in tid or "error" in tid or "forest" in tid or "funnel" in tid or "raincloud" in tid:
        tasks.append("uncertainty")
    if "shap" in tid or "volcano" in tid:
        tasks.append("explanation")
    if not tasks:
        tasks.append("compare")

    domains: list[str] = ["general"]
    if any(k in tid for k in ("roc", "pr", "confusion", "calibration", "shap", "multi_seed")):
        domains.append("ml")
    if any(k in tid for k in ("km", "survival", "forest", "bland_altman", "funnel")):
        domains.append("clinical")
    if any(k in tid for k in ("volcano", "upset", "bubble", "violin_corr")):
        domains.append("omics")
    if any(k in tid for k in ("ternary", "bode", "contour", "surface")):
        domains.extend(["physics", "materials", "engineering"])

    return {
        "grammar": grammar,
        "task": list(dict.fromkeys(tasks)),
        "domain": list(dict.fromkeys(domains)),
        "form": form,
    }

# Backward-compatible aliases from v0.1 scenario names -> v0.2 universal archetype IDs
TEMPLATE_ALIASES: dict[str, str] = {
    "kinetics_ci": "line.ci_band",
    "scatter_regression": "scatter.reg_ci",
    "raincloud": "dist.raincloud",
    "bar_significance": "bar.grouped_sig",
    "annotated_heatmap": "heat.annotated",
    "volcano": "scatter.volcano",
    "kaplan_meier": "composite.survival_risk",
    "roc_pr_curves": "composite.roc_pr_suite",
    "confusion_matrix": "heat.confusion",
    "radar_ablation": "polar.radar",
    "broken_axis": "bar.broken_axis",
    "contour_streamline": "vector.contour_stream",
    "ternary_phase": "ternary.phase",
    "bland_altman": "scatter.bland_altman",
    "forest_plot": "interval.forest",
    "multipanel_ab": "composite.multipanel_ab",
}


def resolve_template(template_id: str) -> TemplateSpec:
    clean = template_id.strip()
    canonical = TEMPLATE_ALIASES.get(clean, clean)
    if canonical not in TEMPLATE_CATALOG:
        raise ValueError(f"Unknown template '{template_id}'. Available: {', '.join(sorted(TEMPLATE_CATALOG))}")
    return TEMPLATE_CATALOG[canonical]


def list_templates(*, kind: ChartKind | None = None, family: str | None = None) -> list[TemplateSpec]:
    items = list(TEMPLATE_CATALOG.values())
    if kind is not None:
        items = [t for t in items if t.kind == kind]
    if family is not None:
        items = [t for t in items if t.family == family]
    return items


def emit_standalone_script(
    template_id: str,
    *,
    journal: str = "nature",
    palette: str | None = None,
    output_path: str | Path | None = None,
    width_mm: float | None = None,
    height_mm: float | None = None,
) -> str:
    """Generate a runnable `.py` plotting script using `werden_plot` and standard Matplotlib."""
    tpl = resolve_template(template_id)
    if journal not in JOURNAL_THEMES:
        raise ValueError(f"Unknown journal '{journal}'. Available: {', '.join(sorted(JOURNAL_THEMES))}")
    w = width_mm or tpl.width_mm
    h = height_mm or tpl.height_mm
    pal_arg = f', palette="{palette}"' if palette else ""
    script = f'''"""{tpl.name} ({tpl.id}) — generated by werden_plot ({journal} preset).

Universal Chart Archetype: {tpl.name_en} [{tpl.category}]
Applicable Scenarios: {tpl.scenarios}
Open this script in Tavotto to visually refine layout, typography, and journal preflight.
"""

from pathlib import Path
import numpy as np
import werden_plot as wp

wp.use_journal_theme("{journal}"{pal_arg})
WIDTH_MM = {w}
HEIGHT_MM = {h}

{tpl.snippet}

out_stem = Path(__file__).resolve().with_suffix("")
written = wp.save_publication_figure(fig, out_stem, formats=("pdf", "svg", "png"), dpi=600, exact_size=True)
report = wp.preflight(fig, journal="{journal}", declared_width_mm=WIDTH_MM, declared_height_mm=HEIGHT_MM)
if __name__ == "__main__":
    print("Exported:", ", ".join(str(p) for p in written))
    print("Preflight pass:", report["pass"], "| size (mm):", report["geometry"]["width_mm"], "x", report["geometry"]["height_mm"])
'''
    if output_path is not None:
        target = Path(output_path)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(script, encoding="utf-8")
    return script
