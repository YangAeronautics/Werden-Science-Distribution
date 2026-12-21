---
name: werden-plotting
description: 为 Figure 1、方法图或实测图选择论证方式，从结果表生成可编辑毫米级矢量图并移交 Tavotto；用于设计、渲染或预检论文图集。
---

# 先决定读者应该看出什么

方法架构图（Method Architecture）、Teaser 和多面板诊断图（Multi-Panel Diagnostic）转 `publication-vector-figure`，用 HTML/SVG → Chromium 真矢量 PDF，禁止用 Matplotlib `FancyBboxPatch` 拼流程图。

1. 有稿件时以 `manuscript.json` 的 `figureTableStoryboard` 为唯一图表台账，取槽位编号、目标章节和唯一 Claim。参考手册中的 `FIGURE_PLAN.md` 仅是可选导出，不另建或双写；无稿件也可直接画图。Fig.1 与引言共用同一个有实据的 Running Example；可从公共素材库挑同领域图作构图参照，只借视觉编码，记下 material ID，不挪用图像、文字或数据。读 `experiment#RES-*` 结果表或 dataset 的实际版本，记录表 ID、对象 ID 和输入哈希；绝不把论文截图或正文里四舍五入的数字当数据源。
2. 按[绘图主流程](references/plotting-core/guide.md)选车道。目的尚不明确时走慢车道：给出 2–3 种不同论证版式、用户真实变量到面板的映射和 ASCII 草图，标出缺什么，等研究者选定。图型与数据已定则走快车道直接渲染。缺数据只能交 `placeholder_skeleton`，不输出伪实测图。
3. 定量图直接用 Python/matplotlib 读真实 CSV、TSV、JSON 或 JSONL，不走生图。可用 `werden_plot_catalog` 选型，`werden_plot_scaffold` 推断列，或传 `columnMapping: {x: "epoch", y: "loss", series: "model", error: "std"}`。气泡大小用 `size`，分布用 `group/value`，长矩阵用 `row/col/value`。`dataFileLinked` 只表示找到文件；核对 `autoMapped`、实际列与误差口径，降级时修正映射或手写脚本，不把演示数据当结果。概念图可直接组装 SVG/Tavotto，按需参考素材或生成底稿。混合图保持同一方法跨图同色，配线型或点型。图注首句写发现，其后交代单位、重复、区间与排除条件。
4. `wp.preflight()` 对照声明宽高、字号、字体及色觉等级；再由可用的读图/VLM 工具以成品尺寸检查轴、标注、遮挡与灰度可辨性。两项分别留证；没有渲染/读图工具就说明未检。交付可重跑源文件、输入绑定、矢量稿与预览；Tavotto 只精修排版，修改数值或统计口径应先改源并重出，不把排版稿当数据真身。重跑哈希变化标记 `upstreamStale`，通知对应稿件槽位重核。 有槽位时对齐 `slotLabel` 和 `brief.linkedManuscriptObjectId`；`werden_figure_freeze` 后核对 `syncedManuscriptSlot` 与预检告警，冻结不等于通过出版审核。

## 按问题读取受审资源

- 选比较、曲线、Pareto、矩阵或 scaling 的论证方式与模板：[实验图](references/figures/guide.md)。
- 核验投稿物理规格、色觉、元数据和导出：[出版图形与本地检查脚本](references/scientific-visualization/guide.md)。
- 调多轴版式或分布估计：[Matplotlib](references/matplotlib/guide.md)、[Seaborn](references/seaborn/guide.md)。
- 矢量框图可读性与裁边：[示意图](references/schematics/guide.md)。交互补充件与离线静态回退：[Plotly](references/plotly/guide.md)。

引用的资源保留各自原作者与许可。方法设计参考：[HKUSTDIAL Supervisor Skills](https://github.com/hkustdial/supervisor-skills)（Figure 1 与正文共享示例）；绘图引擎与 Tavotto 交接为 Werden-Science 工作流。
