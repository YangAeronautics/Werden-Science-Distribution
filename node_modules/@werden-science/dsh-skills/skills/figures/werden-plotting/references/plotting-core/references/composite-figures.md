# 高阶复合图式与多面板拼版指南（10 种）

> 复合图通过在同一张物理画布内有机组合互补视图（如「分布 + 相关性矩阵」「全局重要性 + 个体蜂群」「极坐标分组 + 外环聚类」），适合作为**论文首页主图（Hero Figure）**或**综合实验总结图**。全部由 `werden_plot` 纯净室 MIT 代码原生生成，保留标准 Matplotlib 矢量图层。

---

## 1. 何时使用复合图 vs 原子图？

- **优先用复合图**：两个或多个统计视角共享同一组变量/队列/时间轴（例如左看各变量残差分布，右看两两 Pearson 相关与星号；或上看生存曲线，下看同一时间点在险人数）。
- **优先用独立原子图或 `FigureGrid` 拼版**：各子图讨论的是不同实验阶段（如 `(a)` 合成表征、`(b)` 催化活性、`(c)` 循环寿命），用 `wp.FigureGrid` 按 `(a)(b)(c)` 清晰拼版并交由 Tavotto 微调。
- **严禁强凑复合模板**：若用户仅有汇总均值而无个体样本，不得强套 `composite.violin_corr_matrix` 或 `composite.shap_explain`。

---

## 2. 内置 10 套复合图式契约与审稿注意事项

| 复合图 ID | 图式名称 | `werden_plot` 函数 | 适用场景与视觉优势 | 审稿与可读性注意事项 |
|---|---|---|---|---|
| `composite.radial_grouped_bar` | **环形分组对比柱状图** | `wp.plot_radial_grouped_bar(clusters, series_names, center_title=...)` | 大模型/多算法在 9~15 个细分评测基准（按 3~5 个能力大类归组）上的全景首页图；中心留白放方法名，外圈弧段标能力域 | 开启 `normalize_per_task=True` 时，柱长仅代表**同一子任务内**的相对领先幅度，必须在图注说明跨任务请读柱端精确数值 |
| `composite.radar_ridgeline` | **极坐标雷达山脊融合图** | `wp.plot_radar_ridgeline(dimensions, rings)` | 多强度等级/多人群分层在 6~10 个评价维度上的同心波峰轮廓融合，兼具极坐标全景感与山脊层次感 | 同心环层数控制在 3~4 层以内，避免内圈过密挤压文字 |
| `composite.violin_corr_matrix` | **小提琴分布 + Pearson 显著性矩阵组合图** | `wp.plot_violin_corr_matrix(var_names, data)` | 结构方程模型（SEM）、问卷潜变量、多传感器残差与两两耦合检验：左 `(a)` 横向小提琴+抖动点，右 `(b)` 下三角散点+对角直方+上三角 `r` 与 `*/**/***` 热图 | 变量数建议 **5~8 个**（双栏宽 `174–183 mm`）；超过 9 个变量时上三角格内字号会低于 5.5 pt，应改用独立 `heat.annotated` |
| `composite.shap_explain` | **SHAP 特征重要性环图 + 蜂群贡献组合图** | `wp.plot_shap_suite(feature_names, shap_values, feature_values, feature_groups)` | 机器学习与 AI4Science 可解释性归因：左 `(a)` 平均 `\|SHAP\|` 排序水平条并在右下空白内嵌特征大类占比环图，右 `(b)` 特征高低值渐变着色的个体蜂群图 | 需传入真实 `(N, F)` 的 SHAP 矩阵与原始特征矩阵；特征数建议取 Top 6~10 |
| `composite.joint_marginal` | **联合回归散点 + 双边际核密度组合图** | `wp.plot_joint_marginal(groups)` | 同时揭示多组样本的双变量线性趋势及各自在 X、Y 单轴上的边缘分布偏移与双峰特征 | 分组数建议 2~3 组，过多分组会导致边际核密度重叠难辨 |
| `composite.grouped_bar_3d` | **三维分组渐变柱状图** | `wp.plot_grouped_bar_3d(row_labels, col_labels, heights)` | 双因子梯度实验（如掺量 × 龄期抗压强度、温度 × 压力产率）的阶梯跃升展示，配连续高度色阶与柱顶读数 | **审稿提示**：三维透视存在遮挡风险，仅当矩阵沿视线呈单调阶梯上升时使用；若高低交错或需严格定量比较，改用 `bar.grouped_sig` 或 `heat.annotated` |
| `composite.relief_corr` | **立体方块浮雕相关性热图** | `wp.plot_relief_corr(labels, corr_matrix)` | 用柱高编码 `\|r\|`、顶面发散色阶编码正负号，适合综述导读、项目汇报与海报视觉焦点 | 正文精确定量分析建议搭配二维 `heat.annotated` |
| `composite.survival_risk` | **Kaplan–Meier 生存曲线 + 风险人数表** | `wp.plot_kaplan_meier(times, curves, pvalue_text=...)` | 医学临床随访与工程可靠性分析标准图式：上方阶梯生存率与 Log-rank `p` 值，下方时间刻度严格对齐 `Number at risk` | 随访时间刻度点建议取 5~9 个等距节点，防止底部风险表数字横向碰撞 |
| `composite.roc_pr_suite` | **多模型 ROC 与 PR 双联评估图** | `wp.plot_roc_pr(roc_curves, pr_curves)` | 分类器全面评估：左 `(a)` ROC-AUC 衡量整体排序力，右 `(b)` PR-AP 揭示正负样本悬殊时的真实精确率 | 图例自动附带积分计算的 `AUC` 与 `AP` 数值 |
| `composite.multipanel_ab` | **标准期刊 `(a)(b)` 双联拼版图** | `wp.FigureGrid(rows, cols, width_mm=..., height_mm=...)` | 任意组合 `werden_plot` 原子图（传入 `ax=grid.add_panel(r, c)`），一键添加左上角粗体 `(a)(b)` 角标 | 双栏通栏推荐宽度 `150–183 mm`，生成后可在右侧栏 Tavotto 中继续像素级对齐 |
