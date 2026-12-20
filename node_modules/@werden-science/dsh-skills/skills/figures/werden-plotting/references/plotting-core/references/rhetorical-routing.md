# 修辞论点路由、消歧规则与三种画法手册（`rhetorical-routing.md`）

> 核心思想：**好图不是按「数据长什么样」选出来的，而是按「这张图要替论文证明哪一句话（Rhetorical Claim）」设计出来的。**  
> 同一份 `(x, y)` 数据，证明「全面碾压」「低成本打平」「临界点翻转」还是「对超参数极稳健」，所用的图型、配色重心与视觉机关截然不同。

可通过零依赖 CLI 快速检索：
```bash
python -m werden_plot route --q "传统方法早期错误累积，同预算下修正"
python -m werden_plot route --role prior-vs-ours,teaser-result
python -m werden_plot route --message tradeoff.pareto,regime.crossover
```

---

## 一、论文首图 / 机理总览图的 8 类修辞角色（Figure 1 Roles）

设计 Figure 1 或章节总览图时，**每张图只能承担 1 个主角色**（次要信息降级为局部小插图 `inset` 或底部薄指标条带，切忌把 3 个平级结论硬塞成一锅粥）：

| Role ID | 这张图在论证什么 | 适用条件 (`include_if`) | 互斥消歧 (`exclude_if`) | 首选画法模式 | 典型版式与搭配模板 |
|---|---|---|---|---|---|
| `pipeline` | 我们的方法/实验/工艺按这几个关键步骤闭环推进 | 核心创新在于多阶段流程、合成协议或数据流转管道 | 若卖点是与旧范式对照（旧错 vs 新对）改用 `prior-vs-ours`；若无具体模块仅画数学直觉改用 `concept` | `schematic_svg` / `hybrid_panels` | 左→右 3–5 模块流（`wp.emit_schematic_svg`）；或上层流程 SVG + 下层实测增益条带 |
| `prior-vs-ours` | 传统范式受限于 X 导致失败；本文用 Y 直接破局 | 立意建立在修正既有缺陷上，需审稿人一眼看清「✗ 旧瓶颈 vs ✓ 新机制」 | 若展示的是真实图像/光谱/波形的前后样本网格，改用 `before-after` | `hybrid_panels` | `(a)` 传统受限路径（赤陶红标失效点） vs `(b)` 本文路径（蔚蓝标突破点）+ 底部/右侧同预算实测对比柱 |
| `before-after` | 同一输入/样品下，处理前（或基线）失真，本文恢复清晰准确 | 有肉眼可辨的显微图、流场、光谱、生成样本或临床影像改善 | 若无真实样本对比、仅画抽象框图，改用 `prior-vs-ours` | `hybrid_panels` | `N×3` 样本网格（输入 · 基线 · 本文 + `add_inset_zoom` 放大细节）+ 右侧全样本配对哑铃图 `interval.dumbbell_slope` |
| `teaser-result` | 只看这一张旗舰定量图，就足以看清我们在前沿上的决定性突破 | 有一组统治级定量结果（速度-精度 Pareto 最优、数量级加速、十余基准全胜） | 若定量图旨在揭示客观自然现象而非推销新方法，改用 `analysis-finding` | `quantitative_py` | `area.pareto_front`（理想角落高亮 Ours + `add_gap_callout` 标倍率）或 `composite.radial_grouped_bar` |
| `problem-setup` | 界定此前被忽视的新科学问题、极端工况或失效靶点 | 提出新任务、新临床分型、新威胁模型，需先确立「问题真存在且严重」 | 若旨在展示大型基准或多子系统全貌，改用 `overview-framework` | `hybrid_panels` | 左 `(a)` 失效工况示意 SVG + 右 `(b)` 现有方法跨过阈值后崩塌曲线（`line.ci_band` + `add_regime_band`） |
| `concept` | 用低维几何流形、势阱、相空间或玩具函数揭示定理/物理直觉 | 理论、数学物理或机理论文，可用 1D/2D 精确数学曲线把公式翻译成直觉 | 若包含具体工程软件模块与文件流向，改用 `pipeline` | `quantitative_py` | 双面板玩具函数/场对比（`vector.contour_stream` / `line.simple`） |
| `overview-framework` | 展示平台、大型数据集/队列或多组学图谱的模块组成与覆盖度 | 数据集/Benchmark、综述、多中心大队列或多子系统工程论文 | 若是单一线性实验协议，改用 `pipeline` | `hybrid_panels` | 左架构分层 SVG + 右数据构成 `part.nested_donut` 或 `flow.sankey` |
| `analysis-finding` | 通过受控观测发现反直觉标度律、相变拐点或潜变量耦合规律 | 自然科学发现、实证经管、流行病学论文，主贡献是「揭示现象」 | 若主旨是证明自家算法刷榜第一，改用 `teaser-result` | `quantitative_py` | 左标度/趋势主图（标拐点）+ 右 `composite.violin_corr_matrix` 或 `dist.raincloud` |

---

## 二、定量实验图的 7 大家族 · 20 种论证意图（Empirical Plot Messages）

选定量模板前先做**意图消歧**：

| 家族 | Message ID | 一句话论点 | 互斥消歧重点 | 首选 `werden_plot` 模板 | 必配视觉论证机关 |
|---|---|---|---|---|---|
| **1. 对比 (`compare`)** | `compare.superiority_gap` | 本文显著超越各基线 | 强调差距高低；若强调持平省成本转 `parity` | `bar.grouped_sig`, `dist.raincloud`, `bar.lollipop`, `composite.radial_grouped_bar` | `focus_palette`, `add_gap_callout`, `add_direction_hint` |
| | `compare.parity` | 低成本方案在允许误差内打平金标准 | 强调等效/非劣；若对自身参数不敏感转 `insensitivity` | `scatter.bland_altman`, `interval.forest`, `bar.simple` | `add_regime_band`（等效带）, `add_threshold_line` |
| | `compare.fidelity_to_truth` | 预测/测量最贴近真实值或解析解 | 必有 `y=x` 或零残差真值参考线 | `scatter.reg_ci`, `line.calibration`, `dist.ecdf_qq` | `add_threshold_line` |
| **2. 趋势 (`trend`)** | `trend.monotone` | 随剂量/时间增加呈单调响应 | 无突变悬崖；若双对数看幂律转 `scaling` | `line.ci_band`, `line.error_band`, `dist.ridgeline` | `add_direction_hint` |
| | `trend.scaling` | 双对数/半对数下的幂律标度与复杂度增长阶 | 关注斜率；若两线中途交叉互换名次转 `crossover` | `line.simple`, `scatter.reg_ci`, `signal.bode` | `add_threshold_line`（理论斜率线）, `focus_palette` |
| | `trend.saturation` | 超过拐点后边际收益饱和，无需继续堆资源 | 单曲线平台期；若多方法比预算效率转 `budget_curve` | `line.error_band`, `line.ci_band`, `line.multi_seed` | `add_threshold_line`（Knee 拐点）, `add_regime_band` |
| **3. 相区 (`regime`)** | `regime.crossover` | 两方法在临界点 `x*` 发生优劣反转 | 交点及左右分区是核心信息 | `line.ci_band`, `line.simple`, `line.dual_axis` | `add_threshold_line`（`x*`）, `add_regime_band` |
| | `regime.failure_onset` | 跨过阈值后传统方案断崖崩塌，本文仍稳 | 连续横轴悬崖；若是静态错误分类表转 `failure_taxonomy` | `line.ci_band`, `survival.km`, `composite.survival_risk` | `add_regime_band`（失效区）, `focus_palette` |
| | `regime.interior_optimum` | 存在内部最佳配比窗口（U 型谷 / 催化火山峰） | 强调内部极值点；若宽区间平坦转 `insensitivity` | `line.error_band`, `ternary.phase`, `three_d.surface_proj` | `add_regime_band`（最佳窗口）, `add_threshold_line` |
| **4. 权衡 (`tradeoff`)** | `tradeoff.pareto` | 双冲突目标平面上推进非支配前沿 | 二维散点/气泡占领理想角 | `area.pareto_front`, `scatter.bubble` | `focus_palette`, `add_direction_hint`, `add_gap_callout` |
| | `tradeoff.budget_curve` | 任意资源预算下质量更高（或同质省 k 倍预算） | 横轴为连续成本旋钮 | `line.error_band`, `line.ci_band`, `eval.roc`, `eval.pr` | `focus_palette`, `add_gap_callout`, `add_direction_hint` |
| | `tradeoff.cost_advantage` | 纯耗时/显存/能耗数量级削减 | 常含跨量级差距 | `bar.broken_axis`, `bar.lollipop`, `bar.simple` | `focus_palette`, `add_gap_callout`, `add_direction_hint` |
| **5. 归因 (`attribute`)** | `attribute.ablation` | 拆解各模块正负增量与不可替代性 | `w/o X` 或逐步叠加 `+Module` | `flow.waterfall`, `interval.dumbbell_slope`, `bar.grouped_sig` | `focus_palette`, `add_gap_callout` |
| | `attribute.decomposition` | 非负分量构成 100% 整体或层级守恒流 | 加和守恒；有正负抵消转 `waterfall` | `bar.stacked_percent`, `part.nested_donut`, `flow.sankey` | `focus_palette` |
| | `attribute.feature_importance` | 高维变量重要度排序与正负作用方向 | 特征归因 / 回归效应量 | `composite.shap_explain`, `interval.forest`, `scatter.volcano` | `add_threshold_line`（零效应线） |
| **6. 稳健 (`robustness`)** | `robustness.insensitivity` | 超参数或噪声宽区间内指标几乎不变 | 刻意展示平坦低波动带 | `line.error_band`, `heat.annotated`, `multivar.parallel` | `add_regime_band`（安全工作区） |
| | `robustness.variance` | 多随机种子/多受试者离散度更窄、无长尾异常 | 方差/分布收窄是主论据 | `dist.raincloud`, `dist.box_violin`, `dist.box`, `line.multi_seed` | `focus_palette`, `add_direction_hint` |
| **7. 刻画 (`characterize`)** | `characterize.distribution` | 刻画原始分布偏态、正态性或群间漂移 | 描述分布本身而非比胜负 | `dist.histogram`, `dist.ridgeline`, `dist.ecdf_qq`, `flow.funnel` | `add_threshold_line` |
| | `characterize.latent_structure` | 揭示隐空间分群、相关块或网络社区结构 | 嵌入、相关矩阵、集合交集、拓扑图 | `scatter.cluster_ellipse`, `composite.violin_corr_matrix`, `matrix.upset`, `network.chord` | `panel_labels_8pt` |
| | `characterize.failure_taxonomy` | 诊断哪几类最易混淆及错误类型谱系 | 混淆矩阵与错误分项 | `heat.confusion`, `composite.roc_pr_suite`, `bar.diverging` | `add_threshold_line` |

---

## 三、「我们可以怎么画？」——三种可编辑矢量画法与同源拼装

严禁使用不可改字、拼写易错、字号失控的位图文生图模型来画定量图表或模块架构框图！本系统统一采用**毫米级真矢量三模式**，终稿 100% 可在右侧栏 **Tavotto** 双击编辑：

### 画法 A：定量数据图 + 视觉论证机关（`quantitative_py`）
适用于全部实证结果图及 `teaser-result` / `analysis-finding` / `concept` 首图：
1. 用 `wp.journal_context("nature")` + `wp.create_journal_figure("nature.single")`（或 `create_journal_grid`）锁定精确毫米画布；
2. 调用 58 套 `werden_plot` 模板函数传入 `ax=`；
3. **叠加 `werden_plot.devices` 视觉论证机关**，把普通图表升级为「自带论点」的顶刊图：
   ```python
   cols = wp.focus_palette("werden_editorial", n=4, highlight_indices=(0,))  # 主方法高亮，3 个基线自动退为有序灰蓝
   wp.add_direction_hint(ax, y="higher", x="lower")                          # 轴标题附 (↑ higher is better)
   wp.add_gap_callout(ax, x=64, y_from=0.71, y_to=0.86, label="+15.0% (1.8×)")
   wp.add_regime_band(ax, 32, 96, label="Optimal operating window")
   wp.add_threshold_line(ax, 128, label="Memory cliff")
   ```
4. 执行 `wp.preflight(fig, journal="nature", declared_width_mm=..., declared_height_mm=...)` 校验，并用 `exact_size=True` 导出真矢量 `.pdf` + `.svg` + `600 dpi .png`。

### 画法 B：纯机理 / 流程 / 对照架构框图（`schematic_svg`）
适用于 `pipeline` 或纯框图形式的 `prior-vs-ours`：
- 调用 `wp.emit_schematic_svg(boxes, arrows, panel_tags, width_mm=183.0, height_mm=62.0, journal="nature", palette="werden_editorial", out_path=...)`（或针对复杂自定义几何结构直接手写同规范毫米级 `<svg width="183mm" ...>`）。
- **同源规范**：画布坐标直接以毫米（`mm`）为单位；字体强制与期刊主题一致（如 Nature 用 `Arial, Helvetica`、`7 pt` 正文、`8 pt bold` 角标）；边框与底色直接取 `wp.get_palette(...)` 的主色与 10% 透明度浅底，所有节点按 `<g id="node-...">` 独立成组，方便用户在 Tavotto 中拖拽微调。

### 画法 C：左机理 + 右实测数据的顶刊混合首图（`hybrid_panels`）
这是顶刊 Figure 1 最有杀伤力的形态（例如：`左 110 mm 画 Prior vs Ours 机理对比 SVG` + `右 73 mm 画实测 Pareto 前沿/消融瀑布 SVG`，合起来恰好是 Nature `183 mm` 通栏！）：
1. **锁死统一语义色**：先规定同一个实体在左右两半用同一个 HEX（例如「传统冻结错误」在左半框图和右半曲线中统一用 `#C85A32`，「本文方法」统一用 `#2868B7`）；
2. **分面板按精确毫米出矢量件**：
   - `fig01a_mechanism.svg`（宽 `108 mm × 高 68 mm`，角标 `a` `8 pt bold`）；
   - `fig01b_pareto.py` → `fig01b_pareto.svg` / `.pdf`（宽 `71 mm × 高 68 mm`，角标 `b` `8 pt bold`，同为 `nature` 主题 `7 pt` 字号）；
3. **送入右侧栏 Tavotto 合龙**：两块矢量面板字号、线宽、色板天生 1:1 咬合，在 `183 × 70 mm` 页面上一键吸附并排，彻底告别「左半边 PPT 味、右半边默认 Matplotlib 味」的拼贴割裂感！

---

## 四、设计慢车道的提案输出模板（Propose → Map → Stop）

在进入写代码画图前，向用户展示的方案对比应精炼、具体，直接填入用户的真实概念与指标：

```markdown
**本图必须立住的唯一主论点（Claim）：** <一句话写出审稿人扫一眼必须读出的结论>
**修辞角色定位：** `<role 或 message ID>`（次要信息处理为：<inset / 底部薄条带 / 拆入下一张图>）

### 候选版式与内容映射
1. **方案 1（推荐）：<版式名，如「左右双路径对照 + 底部同预算实测条带」>**
   - **为什么契合**：<说明该结构如何直观托出上述论点，以及如何避开同赛道俗套画法>
   - **面板内容映射**：`(a)` 放……；`(b)` 放……；底部条带放……
   - **画法与模板**：左 `wp.emit_schematic_svg` + 右 `area.pareto_front`（配 `focus_palette` + `add_gap_callout`）
2. **方案 2：<备选版式名>**
   - **面板内容映射**：……
   - **取舍**：<相比方案 1 更突出什么、牺牲了什么>

### 推荐方案 1 的版式草图
(在此用 8~14 行干净的 ASCII 框线画出面板排布，填入用户真实的实验组名与变量名；若有占位数字，明确注明「此处为示意占位，请提供实测值或确认先用占位渲染框架」)

👉 请告诉我选哪套方案（或直接回「按方案 1 画」），并确认目标期刊（默认 Nature 栏宽），我立即生成可编辑矢量图！
```
