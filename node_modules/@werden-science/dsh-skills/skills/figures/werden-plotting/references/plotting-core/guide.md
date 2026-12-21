---
name: werden-plotting
description: >-
  Rhetorical-first scientific figure design and quantitative plotting skill for Werden-Science.
  Routes by what the figure must argue (8 cross-disciplinary Figure-1 roles + 20 empirical plot
  messages with disambiguation rules) rather than raw chart names alone; proposes concrete panel
  mappings and an ASCII layout sketch before drafting complex figures, then renders millimeter-exact
  editable vector figures via `werden_plot` (58 chart archetypes, 5 visual rhetorical devices,
  `emit_schematic_svg`, 32 OKLab/CVD-audited palettes, 15 journal layout presets, and `wp.preflight()`)
  ready for Tavotto refinement. Use whenever the user asks to design a Figure 1 / overview / method
  figure, plot experimental data, plan a paper's figure set, choose palettes/journal presets, or
  refine figures in Tavotto.
---

# Werden Scientific Plotting & Figure Design Skill (`werden-plotting`)

本技能的核心理念：**科研配图的本质是「视觉论证（Visual Rhetoric）」，图库里的 58 套模板只是底层的弹药，而不是直接丢给用户的菜单。**  
在动笔写绘图代码前，先搞清楚**「这张图要替论文立住哪一句论点（Claim）」**，再用正确的版式、模板与**视觉论证机关（Visual Devices）**让审稿人扫一眼就能读出这句结论。

---

## 1. 先判车道：设计慢车道 vs 直出快车道

收到用户的绘图请求后，第一步判断走哪条车道，**既不闷头乱画，也不对明确指令过度盘问**：

| 车道 | 触发场景 | 执行策略 |
|---|---|---|
| **A. 设计慢车道（Propose → Map → Stop → Draft）** | 用户给出一篇论文草稿/摘要/实验小结；要求设计 **Figure 1 / Teaser / 方法总览图 / 核心实验主图**；或者只给了数据和研究结论、尚未敲定怎么画最好 | **必须分两步走**：先提炼一句话论点 → 查修辞路由 → 给出 **2–3 套差异化版式 + 填入用户真实变量的内容映射 + 推荐方案的 ASCII 骨架草图 + 数据缺口诚实核对** → **停下等用户拍板**，选定后再落盘出图 |
| **B. 直出快车道（Direct Render & Preflight）** | 用户已明确指定数据与具体图型（如「把这份 CSV 画成 Nature 单栏云雨图」「按方案 1 开画」） | **不拦路追问**：直接匹配期刊版式、调色板与对应的视觉论证机关 → 生成独立 `.py` / `.svg` → 跑 `wp.preflight()` 与 PNG 视觉读图自检 → 交付并移交 Tavotto |

---

## 2. 按需渐进读取路由表（切忌一次性全读）

| 当前阶段 / 需求 | 按需查阅的参考手册 / 命令 | 用途 |
|---|---|---|
| **提炼论点、区分易混角色与决定怎么画** | [references/rhetorical-routing.md](references/rhetorical-routing.md) 或运行 `python -m werden_plot route --q "<论点关键词>"` | 查阅 **8 类首图 Role** 与 **20 种定量论证 Message**（含 `include_if / exclude_if` 消歧）、三种矢量画法与提案输出模板 |
| **挑选具体定量原子图函数（48 种）** | [references/atomic-archetypes.md](references/atomic-archetypes.md) | 核对 48 种 `family.variant` 通用原子图的输入签名与跨学科应用场景 |
| **挑选多维/多面板复合图函数（10 种）** | [references/composite-figures.md](references/composite-figures.md) | 核对 10 套 `composite.*` 净室复合图的统计前提与审稿注意事项 |
| **锁定调色板（32 套）与期刊版式（15 套）** | [references/palettes-and-themes.md](references/palettes-and-themes.md) | 选定 `restrained` / `vivid` 基调、诚实色盲/灰度分级与 `nature.single` / `nature.double_2x2` 等物理画布 |
| **整篇论文图集统筹（≥3 张图）** | [references/figure-set-planner.md](references/figure-set-planner.md) | 先建全局语义色宪章与 `FIGURE_PLAN.md`，严防跨图颜色串味 |
| **投稿硬规范与自动预检门禁** | [references/figure-standards.md](references/figure-standards.md) | 对照 Nature/Science/IEEE 字号上限、线宽、精确毫米导出与 `wp.preflight()` |

---

## 3. 设计慢车道五步工作流（借鉴修辞优先范式）

### Step 1：逼出唯一主论点（Single Claim）
- 阅读用户的草稿、方法描述或数据表，写出两行判断：
  1. **一句话核心论点（Claim）**：审稿人花 3 秒看这张图必须带走的**唯一主结论**；
  2. **修辞角色 / 论证意图**：从 8 类 Figure-1 Roles（`pipeline` / `prior-vs-ours` / `before-after` / `teaser-result` / `problem-setup` / `concept` / `overview-framework` / `analysis-finding`）或 20 种定量 Messages（如 `compare.superiority_gap`、`compare.parity`、`regime.crossover`、`regime.failure_onset`、`tradeoff.pareto`、`attribute.ablation`、`robustness.insensitivity`）中选定 1 个主角色。
- 如果用户想在一张图里同时讲 3 件事（例如既讲流水线、又讲基准全胜、又讲参数不敏感），主动帮他裁剪：**主视觉只扛第 1 主论点**，其余降为局部小插图（`inset` / 底部薄指标条带）或拆到下一张图。

### Step 2：修辞消歧与检索（Route & Disambiguate）
- 运行 `python -m werden_plot route --q "<关键词>"` 或对照 [references/rhetorical-routing.md](references/rhetorical-routing.md) 的 `include_if / exclude_if` 规则做交叉校验：
  - 例：同样是方法创新，若创新点在于**推翻旧范式的某个致命假设**，优先选 `prior-vs-ours`（左右/上下正反对照），而不要画成平铺直叙的 `pipeline`！
  - 例：同样是两条折线，若论点是**在临界点 `x*` 发生优劣翻转**，必须按 `regime.crossover` 标出 `x*` 竖线与左右占优区间带，而不能按普通 `trend.monotone` 平淡画完。

### Step 3：输出 2–3 套版式方案 + 真实变量映射 + ASCII 骨架 → **停下等拍板**
按 [references/rhetorical-routing.md](references/rhetorical-routing.md) 第四节的模板向用户提案：
1. **给出 2–3 套结构真正不同的候选方案**，每套写明各面板 `(a)(b)` 填入用户自己的哪些实验组、变量、模块名，以及搭配哪套 `werden_plot` 模板与视觉机关；
2. **反俗套 / 防撞车提醒**：指出哪种画法太像同赛道常见套路或容易引发审稿人误读（例如小样本纯均值柱、无归一化混淆矩阵、过度拥挤的 8 序列雷达图），说明推荐方案如何把本文的独特优势（如「同算力预算」「零微调」「物理守恒」）显性化；
3. **画出推荐方案的 ASCII 版式草图**（8–14 行框线，填入用户的真实术语）；
4. **数据诚实门禁**：若某面板所需的实测曲线、样本量 `n`、标准差或检验 `p` 值用户尚未提供，**必须在草图旁显式标明「此处为示意占位，请提供实测数据或确认先生成代码骨架」**，严禁偷偷编造实验结果充当真实发现；
5. **停下（STOP）**，请用户选定方案（及目标期刊，默认 `nature`）。

### Step 4：四种真矢量画法落地（「我们怎么画」）
用户拍板后，按图件性质选择以下四种**100% 矢量可编辑、毫米尺寸精确锁定**的画法落地（详见 [references/rhetorical-routing.md](references/rhetorical-routing.md) 第三节）：
1. **定量数据图（`quantitative_py`）**：用 `wp.journal_context(...)` + `wp.create_journal_figure(...)` 调用 58 套 `werden_plot` 模板，**并叠加 `werden_plot.devices` 五大视觉论证机关**：
   - `wp.focus_palette(palette, n, highlight_indices=(0,))`：主角高对比着色，多基线在 OKLab 空间自动有序退灰；
   - `wp.add_direction_hint(ax, y="higher" | "lower")`：轴标题标明优劣方向；
   - `wp.add_gap_callout(ax, x, y_base, y_ours, "+8.4% (2.3×)")`：直接在差距处拉双箭头标出增益/倍率；
   - `wp.add_regime_band(ax, lo, hi, "Optimal window")` / `wp.add_threshold_line(ax, val, "Cliff")`：标出相变区、等效带或临界阈值。
2. **轻量机理 / 流程框图（`schematic_svg`）**：用 `wp.emit_schematic_svg(...)`（或同规范毫米级 `<g>` 分组原生 SVG）生成与目标期刊同字体（如 `Arial` `7 pt`、角标 `8 pt bold`）、同调色板 HEX 的干净矢量框图；**严禁以位图替代定量实测图**。
3. **素材参考 AI 概念底稿 + 分层 SVG 拆解（`ai_raster_to_svg`）**：适用于复杂方法架构图、机理示意图、多模块系统总览或 Figure 1 概念面板。先用 `werden_figure_list` 与 `werden_material_image_resolve` 从素材库挑选同领域参考原图（仅借构图与视觉编码，严禁抄字抄数据），调用 `werden_figure_generate_concept` 生成纯白底概念底稿（慢车道先展示底稿等用户确认构图），确认后调用 `werden_figure_vectorize_svg` 派 Codex/Astra 拆解为 Tavotto 友好分层 SVG（显式毫米尺寸、语义 `<g>` 分组、可编辑 `<text>`、零内嵌位图）并完成多轮渲染对照自查。
4. **左机理 + 右实测混合首图（`hybrid_panels`）**：锁定同一套期刊字号与跨面板统一语义色（同一方法在左框图/分层 SVG 与右曲线中严守同一 HEX），按双栏总宽（如 Nature `183 mm = 左 108 mm SVG + 右 71 mm werden_plot SVG`）分出真矢量面板后合龙。

### Step 5：自动预检、成图读图自检与 Tavotto 移交（必做闭环）
1. **代码预检**：所有 Matplotlib 图件导出必须带 `exact_size=True`（严禁 `bbox_inches="tight"` 破坏标称毫米栏宽），并调用 `wp.preflight(fig, journal=..., declared_width_mm=..., declared_height_mm=...)` 确认几何尺寸误差 ≤ 0.5 mm、字号合规、`pdf.fonttype == 42`。
2. **真实视觉读图检查**：脚本 `exit 0` 不等于合格！必须用读图工具打开导出的 `.png` / `.svg` 检查是否有文字碰撞、图例压线、发散热图零点偏移或标签截断，发现瑕疵当场微调重出。
3. **移交右侧栏 Tavotto 精修**：在 DSH 会话中可调用 `werden_tavotto_open` 将独立 `.py` / `.svg` 送入右侧栏 **Tavotto** 工作室，供用户双击拖拽标注、毫米吸附拼版与一键导出投稿终稿。
