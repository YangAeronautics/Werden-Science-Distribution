# 通用原子图型目录与跨学科应用场景（48 种）

> 设计准则：**1 种模板 = 1 类通用视觉编码图型（`family.variant`）**。选图时先看数据结构与统计关系，再结合「典型应用场景」映射到具体学科语言。所有函数均支持传入 `ax=` 嵌入多面板拼版，或独立返回 `(fig, ax)`。

---

## 1. 柱状与排序族（`bar.*` · 5 种）

| 图型 ID | 通用名称 | `werden_plot` 函数 | 输入数据结构 | 典型跨学科应用场景说明 |
|---|---|---|---|---|
| `bar.grouped_sig` | 分组误差柱与显著性图 | `wp.plot_bar_significance(groups, samples, comparisons=...)` | `G` 组样本数组（每组 `n≥3`）+ `(i, j, "***")` 比较对 | 算法消融实验对比；药理/基因敲除组间差异检验（t-test / ANOVA 星号）；材料不同热处理工艺力学性能对比 |
| `bar.stacked_percent` | 堆叠与百分比构成柱状图 | `wp.plot_bar_stacked(categories, components, normalize_percent=True)` | 横轴分类阶段 + `K` 个非负组分序列 | 肠道菌群门/属丰度演变；单细胞测序细胞亚群比例；国家能源消费结构转型；推理延迟各算子耗时占比 |
| `bar.diverging` | 正负双向条形图（龙卷风图） | `wp.plot_bar_diverging(labels, neg_values, pos_values)` | 条目名 + 负向偏移数组 + 正向偏移数组 | 工程单因素参数敏感性龙卷风图；转录组通路富集上调/下调双向对比；政策冲击净收益增减归因 |
| `bar.lollipop` | 排序棒棒糖点柱图 | `wp.plot_bar_lollipop(labels, values, baseline=0)` | 条目名 + 单维连续指标（自动升序排列） | 多基线模型排行榜；Top-20 特征/基因重要性得分；区域/机构效率指标清晰排序（替代拥挤柱图） |
| `bar.broken_axis` | 断轴柱状对比图 | `wp.plot_broken_axis(labels, values, lower_ylim=..., upper_ylim=...)` | 类别名 + 含极端离群值的数值 + 上下两段纵轴范围 | 含极端超时基线的推理耗时对比；高倍基因诱导表达量与微量对照组同图展示（须在图注声明断轴） |

---

## 2. 折线与趋势族（`line.*` · 5 种）

| 图型 ID | 通用名称 | `werden_plot` 函数 | 输入数据结构 | 典型跨学科应用场景说明 |
|---|---|---|---|---|
| `line.ci_band` | 多序列折线与置信带图 | `wp.plot_line_ci(x, series)` | 连续自变量 `x` + `[(名称, y均值, err半宽), ...]` | 化学催化反应动力学曲线；药代动力学血药浓度-时间曲线；气候升温预测置信带；传感器连续动态响应 |
| `line.error_band` | 多序列误差棒趋势图 | `wp.plot_line_errorbar(x, series)` | 离散梯度点 `x` + `[(名称, y均值, sd), ...]` | 超参数离散网格扫描；不同信噪比/马赫数/浓度梯度下的重复实验点对比（自带差异化点型支持黑白印刷） |
| `line.multi_seed` | 多重复实验均值包络曲线 | `wp.plot_training_curves(epochs, runs)` | 步进横轴 `(T,)` + `[(名称, shape=(R, T) 矩阵), ...]` | 深度学习/强化学习多随机种子 Loss 与 Reward 收敛曲线；多批次发酵动力学曲线；蒙特卡洛轨迹包络 |
| `line.dual_axis` | 双纵轴异构量纲趋势图 | `wp.plot_dual_axis(x, y1, y2)` | 共享横轴 `x` + 左轴序列 `y1` + 右轴序列 `y2` | 气动升阻比与表面热流权衡；锂电池充放电电压与温升同步曲线；经济总量与增长率同轴对照 |
| `line.calibration` | 概率校准可靠性曲线 | `wp.plot_calibration(models)` | `[(模型名, 分箱预测概率, 实测阳性率), ...]` | 临床疾病风险预测模型校准度评估；气象概率预报可靠性检验；大模型输出置信度 ECE 诊断 |

---

## 3. 面积与前沿族（`area.*` · 2 种）

| 图型 ID | 通用名称 | `werden_plot` 函数 | 输入数据结构 | 典型跨学科应用场景说明 |
|---|---|---|---|---|
| `area.stacked_stream` | 层叠面积与对称流图 | `wp.plot_area_stream(x, series, symmetric=True)` | 时间轴 `x` + 多组非负时间序列 | 文献研究主题十年演替流图（Streamgraph）；风光水火储日内出力层叠曲线；种群规模时序消长 |
| `area.pareto_front` | 多目标 Pareto 前沿与可行域图 | `wp.plot_pareto_front(cost_x, score_y, labels)` | 候选点目标 1 + 目标 2（自动提取非支配前沿） | 模型精度-延迟/显存多目标权衡前沿；高强韧轻质合金成分寻优前沿；成本-减排工程规划可行域 |

---

## 4. 散点与相关族（`scatter.*` · 5 种）

| 图型 ID | 通用名称 | `werden_plot` 函数 | 输入数据结构 | 典型跨学科应用场景说明 |
|---|---|---|---|---|
| `scatter.reg_ci` | 回归散点与置信带图 | `wp.plot_scatter_regression(x, y, degree=1)` | 等长连续向量 `x`, `y` | 传感器载荷-响应线性标定；模型预测值 vs 实验真值对齐散点；剂量-效应回归与 $R^2$ 检验 |
| `scatter.cluster_ellipse` | 聚类散点与协方差置信椭圆图 | `wp.plot_scatter_cluster(clusters)` | `[(簇名, x数组, y数组), ...]` | PCA / t-SNE / UMAP 嵌入空间表征分群；代谢组学样本组间分离检验；多工况故障特征空间聚类 |
| `scatter.bubble` | 四维编码气泡散点图 | `wp.plot_scatter_bubble(x, y, sizes, color_vals)` | `x` + `y` + 气泡规模数组 + 连续颜色值数组 | GO / KEGG 通路富集气泡图；基础模型参数量-推理速度-能耗-得分四维对比；城市多维经济生态画像 |
| `scatter.volcano` | 双阈值火山散点图 | `wp.plot_volcano(log2fc, pvalues, labels=...)` | 效应倍数数组 + 原始 `p` 值数组 + 候选标签 | RNA-seq / 蛋白质组差异表达基因筛选；全基因组关联分析（GWAS）；高通量化合物筛选显著命中点 |
| `scatter.bland_altman` | Bland–Altman 一致性界限图 | `wp.plot_bland_altman(method_a, method_b)` | 同一批对象的两套测量值数组 | 临床新检验手段与金标准一致性验证；数值仿真结果与风洞/台架实测的系统偏倚与 ±1.96 SD 界限核查 |

---

## 5. 统计分布族（`dist.*` · 4 种）

| 图型 ID | 通用名称 | `werden_plot` 函数 | 输入数据结构 | 典型跨学科应用场景说明 |
|---|---|---|---|---|
| `dist.raincloud` | 云雨分布图 | `wp.plot_raincloud(groups, samples)` | 组名列表 + 每组样本数组（推荐 `n≥15`） | 生命科学/认知心理多组分布全息对比；揭示均值柱掩盖的双峰或偏态分布；跨数据集泛化误差分布 |
| `dist.box_violin` | 小提琴嵌套箱线图 | `wp.plot_box_violin(groups, samples)` | 组名列表 + 每组中大样本数组 | 大规模仿真残差分布；单细胞基因表达分布对比；传感器长时采样噪声分布对比 |
| `dist.ridgeline` | 层叠山脊核密度图 | `wp.plot_ridgeline(labels, samples, overlap=0.55)` | 有序层级标签（4~10 层）+ 各层样本数组 | 跨季节/年代温度分布漂移；海洋不同深度水团盐度分布；神经网络逐层激活值分布演化 |
| `dist.ecdf_qq` | 经验累积分布与正态 Q–Q 图 | `wp.plot_ecdf_qq(sample)` | 一维连续残差或测量样本数组 | 参数检验前残差正态性诊断；分布式系统长尾延迟分位数（P50/P95/P99）无分箱偏倚读取 |

---

## 6. 区间与配对族（`interval.*` · 2 种）

| 图型 ID | 通用名称 | `werden_plot` 函数 | 输入数据结构 | 典型跨学科应用场景说明 |
|---|---|---|---|---|
| `interval.forest` | 效应量与置信区间森林图 | `wp.plot_forest(labels, estimates, ci_low, ci_high)` | 条目名 + 点估计 + 95% CI 上下限 | 循证医学 Meta 分析（HR/OR/RR）；实证经济学事件研究/多控制变量回归系数稳健性与亚组异质性 |
| `interval.dumbbell_slope` | 配对前后哑铃区间图 | `wp.plot_dumbbell_slope(labels, before_vals, after_vals)` | 对象名 + 干预前数组 + 干预后数组 | 患者治疗前后配对指标改善；代码/硬件优化前后各模块吞吐提升；政策干预前后地区指标对比 |

---

## 7. 热图、矩阵与集合族（`heat.*` / `matrix.*` · 3 种）

| 图型 ID | 通用名称 | `werden_plot` 函数 | 输入数据结构 | 典型跨学科应用场景说明 |
|---|---|---|---|---|
| `heat.annotated` | 数值标注矩阵热图 | `wp.plot_annotated_heatmap(matrix, row_labels, col_labels)` | `(R, C)` 矩阵 + 行列名（自动切换反差字色） | 多变量相关系数矩阵；双超参数网格消融表；基因表达热图；Transformer 注意力耦合矩阵 |
| `heat.confusion` | 归一化双标注混淆矩阵 | `wp.plot_confusion_matrix(cm, class_names)` | `(K, K)` 整数计数方阵 + 类别名 | 多分类识别召回率与误判流向诊断（格内同时标注行百分比与原始样本数，兼顾不平衡类别） |
| `matrix.upset` | 多集合 UpSet 交集矩阵图 | `wp.plot_upset_matrix(set_names, intersections)` | 集合名列表 + `[([集合下标], 交集数量), ...]` | 4 组及以上多组学共有靶点交集（替代混乱的四圆/五圆韦恩图）；多检索库文献覆盖交集统计 |

---

## 8. 极坐标与层级构成族（`polar.*` / `part.*` · 3 种）

| 图型 ID | 通用名称 | `werden_plot` 函数 | 输入数据结构 | 典型跨学科应用场景说明 |
|---|---|---|---|---|
| `polar.radar` | 多维廓线雷达图 | `wp.plot_radar(metrics, series)` | 5~8 个评价维度名 + `[(方法名, 归一化得分), ...]` | 大模型多维能力画像；工程材料综合性能包络对比；多方案综合评价指标均衡性展示 |
| `polar.rose` | 极坐标玫瑰扇形图 | `wp.plot_polar_rose(sector_labels, values)` | 等角方位/周期扇区标签 + 强度数组 | 气象风向频率玫瑰图；地质节理裂隙走向分布；24 小时生物钟节律或交通流量周期分布 |
| `part.nested_donut` | 双层嵌套环形构成图 | `wp.plot_nested_donut(outer_groups)` | `[(大类名, [(子类名, 数值), ...]), ...]` | 训练语料/评测集多级学科构成；科研经费或算力能耗二级科目占比；生物分类门-纲双层比例 |

---

## 9. 物理场、三元与三维族（`space_field` · 4 种）

| 图型 ID | 通用名称 | `werden_plot` 函数 | 输入数据结构 | 典型跨学科应用场景说明 |
|---|---|---|---|---|
| `vector.contour_stream` | 二维等值云图叠加流线场 | `wp.plot_contour_streamline(x, y, u, v, scalar=...)` | 二维网格 `X, Y` + 速度/场分量 `U, V` | CFD 翼型/圆柱绕流速度压力云图；热对流温度流线场；电磁场分布；二维相平面轨线 |
| `ternary.phase` | 三元组分相图 | `wp.plot_ternary_phase(a, b, c, values)` | 三组分非负比例 `a, b, c` + 性质数组 | 高熵合金/陶瓷三元相图；三溶剂化学萃取配比寻优；锂电正极三元材料组分-比容量映射 |
| `three_d.surface_proj` | 三维响应曲面与底面投影图 | `wp.plot_surface_3d(x, y, z)` | 二维网格矩阵 `X, Y, Z` | 响应面法（RSM）双参数交互寻优；量子化学分子势能面（PES）；二元函数极值与鞍点展示 |
| `signal.bode` | 对数频率幅相频响图（Bode） | `wp.plot_bode_response(freq_hz, mag_db, phase_deg)` | 频率数组 + 幅频增益 `dB` + 相频角度 `deg` | 伺服控制系统开环/闭环频域响应；滤波器通带衰减特性；电化学阻抗谱（EIS）Bode 表征 |

---

## 10. 流向、多维与网络族（`flow_network` · 5 种）

| 图型 ID | 通用名称 | `werden_plot` 函数 | 输入数据结构 | 典型跨学科应用场景说明 |
|---|---|---|---|---|
| `flow.sankey` | 桑基 / 冲积流向守恒图 | `wp.plot_sankey_flow(left_labels, right_labels, flows)` | 源节点名 + 汇节点名 + `(源, 汇, 流量)` | 能量/碳流/物质平衡核算；临床试验受试者筛选分流；跨阶段状态转移流向展示 |
| `multivar.parallel` | 多维归一化平行坐标图 | `wp.plot_parallel_coords(axis_names, groups)` | `D` 个维度名 + 多组 `(N, D)` 样本矩阵 | 5~10 维超参数/材料配比方案集同步筛选；多指标地理区域或临床亚型廓线分型 |
| `network.chord` | 环形弦图（双向耦合交互） | `wp.plot_circular_chord(nodes, matrix)` | 节点列表 + `(N, N)` 交互权重矩阵 | 大脑功能连接组耦合；单细胞配体-受体通讯强度；跨国贸易/人口流动或跨课题引用耦合 |
| `network.nodelink` | 加权社区网络拓扑图 | `wp.plot_network_graph(nodes, edges, groups=...)` | 节点名 + `(u, v, weight)` 边列表 + 社区分组 | 蛋白质互作网络（PPI）；基因共表达模块网络；引文共现或基础设施拓扑图 |
| `network.workflow_blocks` | 横向研究方法流程框图 | `wp.plot_block_diagram(stages)` | `[(主阶段标题, 副标题要点), ...]` | 论文引言/方法章的技术路线流水线框图；数据清洗质控与建模验证闭环示意 |

---

## 11. 高频基础定量图与独立评估图（10 种）

| 图型 ID | 通用名称 | `werden_plot` 函数 | 输入数据结构 | 典型跨学科应用场景说明 |
|---|---|---|---|---|
| `bar.simple` | 单系列柱状与误差棒图 | `wp.plot_bar_simple(categories, values, error="sd")` | 类别名 + 每组观测数组（或均值列表） | 单因素均值对比、各实验组基础指标对比（严格零基线 + 可选叠加原始散点） |
| `line.simple` | 通用折线与阶梯趋势图 | `wp.plot_line_simple(x, series, step="none")` | 横轴 `x` + `[(序列名, y), ...]` | 常规物理/工程响应曲线、离散状态阶跃演化（不强制带置信阴影） |
| `scatter.plain` | 通用散点与 Hexbin 密度图 | `wp.plot_scatter_plain(x, y, mode="scatter"\|"hexbin")` | 等长 `x`, `y` 向量 | 原始二维散点探索、大样本防过绘六边形分箱密度图（不强制加回归线） |
| `dist.histogram` | 直方图 + KDE + 地毯图 | `wp.plot_histogram_kde(samples)` | `[(组名, 一维样本), ...]` | 单变量分布偏态核查、训练/测试集分布重叠对比、残差直方图 |
| `dist.box` | 独立箱线与散点图 | `wp.plot_boxplot(groups, samples)` | 组名列表 + 每组数值数组 | 中位数与四分位距对比、离群点筛查（自动标注每组 `n`） |
| `eval.roc` | 独立 ROC 评估曲线 | `wp.plot_roc_curve(curves, ci_band=...)` | `[(模型名, fpr, tpr, auc), ...]` | 二分类诊断区分度对比、单栏独立 ROC 与 Bootstrap 95% CI |
| `eval.pr` | 独立 Precision–Recall 曲线 | `wp.plot_pr_curve(curves, prevalence=...)` | `[(模型名, recall, precision, ap), ...]` | 罕见病筛查、异常检测等正负样本极不平衡场景评估（必配流行率基线） |
| `survival.km` | 独立 Kaplan–Meier 生存曲线 | `wp.plot_km_atomic(times, curves, censor_times=...)` | 时间轴 + `(组名, 生存率, lo, hi)` | 轻量化单面板生存与可靠性衰减曲线（临床主文仍推荐带风险表的 `composite.survival_risk`） |
| `flow.waterfall` | 正负贡献拆解瀑布图 | `wp.plot_waterfall(labels, deltas)` | 因素名 + 有符号增量列表 | 模块消融逐项增益累加、特征正负归因、临床靶病灶体积响应、碳排收支核算 |
| `flow.funnel` | 发表偏倚检验漏斗图 | `wp.plot_funnel(effects, standard_errors)` | 各研究效应量 + 标准误 | 系统综述与 Meta 分析发表偏倚直观核查（含倒置标准误轴与 95% 伪置信锥） |
