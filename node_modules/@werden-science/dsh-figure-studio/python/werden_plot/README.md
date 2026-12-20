# `werden_plot` — Werden-Science Universal Python Scientific Plotting Library

`werden_plot`（MIT 许可）是 `Werden-Science` 的零锁定科研绘图核心库，采用 **「1 种模板 = 1 类通用视觉图型（`family.variant`）+ 跨学科应用场景说明 + 高阶复合图式」** 架构，底层 100% 基于原生 `matplotlib + numpy` 构建，所有产出矢量 PDF/SVG 均可直接在工作台右侧栏 **Tavotto** 中双击进入图内精修与毫米级多图拼版。

## 核心组成

1. **10 大原子图家族 · 38 种通用原子图型（`kind="atomic"`）**
   - `bar.*`（柱状与排序族 5 种）：`bar.grouped_sig`、`bar.stacked_percent`、`bar.diverging`、`bar.lollipop`、`bar.broken_axis`
   - `line.*`（折线与趋势族 5 种）：`line.ci_band`、`line.error_band`、`line.multi_seed`、`line.dual_axis`、`line.calibration`
   - `area.*`（面积与前沿族 2 种）：`area.stacked_stream`、`area.pareto_front`
   - `scatter.*`（散点与相关族 5 种）：`scatter.reg_ci`、`scatter.cluster_ellipse`、`scatter.bubble`、`scatter.volcano`、`scatter.bland_altman`
   - `dist.*`（统计分布族 4 种）：`dist.raincloud`、`dist.box_violin`、`dist.ridgeline`、`dist.ecdf_qq`
   - `interval.*`（区间与配对族 2 种）：`interval.forest`、`interval.dumbbell_slope`
   - `heat.*` / `matrix.*`（热图与集合族 3 种）：`heat.annotated`、`heat.confusion`、`matrix.upset`
   - `polar.*` / `part.*`（极坐标与层级构成族 3 种）：`polar.radar`、`polar.rose`、`part.nested_donut`
   - `space_field`（物理场、三元与三维族 4 种）：`vector.contour_stream`、`ternary.phase`、`three_d.surface_proj`、`signal.bode`
   - `flow_network`（流向、多维与网络族 5 种）：`flow.sankey`、`multivar.parallel`、`network.chord`、`network.nodelink`、`network.workflow_blocks`
2. **10 套净室高阶复合图式（`composite.*`）**
   - `composite.radial_grouped_bar`（环形分组对比柱状图）
   - `composite.radar_ridgeline`（极坐标雷达山脊融合图）
   - `composite.violin_corr_matrix`（小提琴分布 + Pearson 显著性矩阵组合图）
   - `composite.shap_explain`（SHAP 特征重要性环图 + 蜂群贡献组合图）
   - `composite.joint_marginal`（联合回归散点 + 双边际核密度组合图）
   - `composite.grouped_bar_3d`（三维分组渐变柱状图）
   - `composite.relief_corr`（立体方块浮雕相关性热图）
   - `composite.survival_risk`（Kaplan–Meier 生存曲线 + 在险人数表）
   - `composite.roc_pr_suite`（多模型 ROC 与 PR 双联评估图）
   - `composite.multipanel_ab`（标准期刊 `(a)(b)` 双联拼版图）
3. **32 套经 OKLab / 色盲 / 灰度实测审计的科研调色板**
   - 覆盖色盲安全分类板（`okabe_ito`、`tol_bright`、`tol_muted`、`tol_high_contrast`）、顶刊经典色板（`npg`、`aaas`、`lancet`、`nejm`、`jama`、`ibm_carbon`）、Werden 原创稳重/鲜明双基调色板（`werden_editorial`、`werden_coral_teal`、`werden_sage_ochre`、`werden_rose_slate`、`werden_ocean_mist`、`werden_plum_amber`）、感知均匀连续色阶（`batlow`、`cividis`、`lipari`、`cubehelix`、`cmasher_ocean`、`werden_rose_seq`）与零点对称发散/周期色阶（`crameri_vik`、`brewer_brbg`、`werden_slate_rose`、`crameri_romao`）。
   - 支持 `wp.get_palette(name, tone="restrained" | "vivid")` 动态色度控制与 `wp.audit_palette(name)` 实时无障碍审计。
4. **10 套期刊物理尺寸与排版主题**
   - `nature`、`science`、`cell`、`ieee`、`pnas`、`acs`、`lancet`、`neurips`、`cngb_zh`、`dark_editorial`。

## 快速命令

```bash
# 查看全部通用图型与跨学科应用场景
PYTHONPATH=packages/experiment/figure-studio/python/werden_plot/src python -m werden_plot list

# 查看并审计 32 套科研调色板
PYTHONPATH=packages/experiment/figure-studio/python/werden_plot/src python -m werden_plot palettes
PYTHONPATH=packages/experiment/figure-studio/python/werden_plot/src python -m werden_plot palettes --audit werden_rose_slate

# 生成独立可运行的期刊级 .py 脚本
PYTHONPATH=packages/experiment/figure-studio/python/werden_plot/src python -m werden_plot emit composite.violin_corr_matrix -o fig_corr.py --journal nature
```
