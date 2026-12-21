# 完整论文 / 整课题图集规划协议（Figure Set Planner）

当用户要求「为整篇论文规划配图」「把这批实验结果整理成一套论文图集」或课题包含 ≥3 张关联图表时，严禁逐张临时换风格、换色板，必须执行以下四步协议：

---

## 第一步：建立全局视觉宪章（Style Charter）

在落笔写第一张图代码前，先锁定全篇共享的 4 项全局参数：
1. **目标期刊版式（`journal`）**：如 `nature`（单栏 `89 mm` / 双栏 `183 mm`）、`ieee`（衬线字体 + 闭合边框）或 `cngb_zh`（中文核心双栏 `165 mm`）。
2. **全篇统一分类色板与语义身份映射（Semantic Color Map）**：
   - 将**本文提出的方法（Proposed / Ours）**永久绑定到色板第 1 主色（如 `werden_editorial[0] = #2868B7`）；
   - 将**最强对比基线（Strongest Baseline）**永久绑定到第 2 主色（如 `#C85A32`）；
   - 将**对照组 / 未启用消融项（Control / Disabled）**统一绑定到中性灰（`#9CA3AF`）；
   - 禁止在 Fig. 2 把蓝色给本文方法、到了 Fig. 4 又把蓝色换成基线！
3. **连续与发散色阶配对**：全篇连续强度热图共用同一套连续板（如 `batlow`），全篇正负偏离/相关性热图共用同一套发散板（如 `crameri_vik` 或 `werden_slate_rose`）。
4. **图内语言**：全英文投稿或中文学位论文/中文期刊保持全篇统一，专业缩写首次在图注展开。

---

## 第二步：输出结构化图件规划台账（`FIGURE_PLAN.md`）

在课题 `topics/<slug>/figures/FIGURE_PLAN.md` 记录全篇图件清单，供用户确认或后续补图对齐：

| 图号 | 角色定位 | 核心科学论点（一句话结论） | 选用模板 ID（原子 / 复合） | 栏宽规格 (mm) | 数据来源文件与核验状态 |
|---|---|---|---|---|---|
| **Fig. 1** | 方法与问题总览 | 揭示现有方法瓶颈并展示本文整体工作流 | `network.workflow_blocks` + `area.pareto_front` | `183 × 72` (双栏) | `benchmark_summary.csv`（已核对） |
| **Fig. 2** | 主实验全景对比 | 在 12 项基准上全面超越基线且分布更稳健 | `composite.radial_grouped_bar` 或 `dist.raincloud` | `183 × 92` (双栏) | `main_runs_5seeds.csv`（已核对） |
| **Fig. 3** | 机理归因与相关性 | 关键物理特征对预测贡献占比与耦合规律 | `composite.shap_explain` / `composite.violin_corr_matrix` | `174 × 86` (双栏) | `shap_matrix.npz`（已核对） |
| **Fig. 4** | 消融与边界敏感性 | 各核心模块贡献拆解与极端工况稳定性 | `bar.grouped_sig` + `line.ci_band`（`FigureGrid` 双联） | `156 × 74` (双栏) | `ablation_logs.csv`（已核对） |
| **Fig. S1** | 补充诊断（附录） | 残差正态性与概率校准可靠性检验 | `dist.ecdf_qq` + `line.calibration` | `150 × 65` | `val_predictions.csv`（已核对） |

---

## 第三步：逐图生成独立可复现 `.py` 脚本并视觉自检

- 每张图对应一个命名规范的独立脚本：`fig01_overview.py`、`fig02_main_benchmark.py`、`fig03_attribution.py`……
- 共用课题目录下的轻量 `style_charter.py`（或统一调用 `wp.use_journal_theme(...)` 传入相同 `palette`），保证任意单张脚本皆可独立重跑复现 `.pdf` + `.png`。
- 每生成一张，实际打开 `.png` 检查字号、图例遮挡、轴标题单位及面板角标 `(a)(b)` 位置。

---

## 第四步：右侧栏 Tavotto 终稿拼版与期刊投稿预检

- 全套单图或初拼图就绪后，调用 `werden_tavotto_open(topicId=...)` 在工作台右侧栏启动本机 Tavotto 工作室：
  1. 将多张 `.py` 脚本导入同一 Tavotto 项目页面，按毫米标尺与参考线吸附对齐；
  2. 双击任意子图微调重叠文字或图例锚点；
  3. 运行期刊规范预检（最小字号、线宽、DPI、RGB/CMYK 色彩模式），一键导出投稿终稿矢量 PDF 与 600 dpi PNG/TIFF。
