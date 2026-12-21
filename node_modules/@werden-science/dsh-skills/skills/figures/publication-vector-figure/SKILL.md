---
name: publication-vector-figure
description: 论文 Teaser、方法架构、流程总览、范式对照和多面板诊断图。用可替换的 HTML5 + 内联 SVG 模板，经 Chromium 输出可搜索的矢量 PDF、300 DPI PNG 和七项审计回执；纯统计图转 werden-plotting。
---

# Publication vector figure · 三轨分工，先过素材门禁，再填证据

按图型走**三轨协同**：① 纯统计或高密度数值图（loss curves、散点云、热图）走 `werden-plotting`（`quantitative_py`）；② **Teaser / Method Architecture / Pipeline Overview / Paradigm Contrast / Multi-Panel Diagnostic & Telemetry** 走本技能：HTML5 + Precision Inline SVG → Headless Chromium True-Vector PDF（**禁止用 Matplotlib `FancyBboxPatch` 拼论文架构图或 Teaser**）；③ 需要高表现力 3D/物理场景/拟人视觉或复杂视觉隐喻的旗舰概念图，可走 **素材库参考 → 高精度生图（`werden_figure_generate_concept`，如 GPT Image 2.6，慢车道经研究者确认底稿）→ 分层可编辑 SVG 矢量化（`werden_figure_vectorize_svg`）→ `werden_tavotto_open` 精修**，或把生成插画嵌入本技能/Tavotto 与精准矢量文字混排。

## 1. 叙事对齐与素材库充足度门禁

开工前先锁定唯一 `singleClaim`、目标栏宽（单栏/双栏）及关联 `figureTableStoryboard` 槽位（有稿件时）。随后**必须检查素材库覆盖度**：将下例替换为目标刊会与领域，调用 `werden_figure_list({ venues: ["CVPR"], domains: ["Computer Vision"], kind: "figure", hasImage: true, allTopics: true, limit: 20 })`（命中偏少时可用 `venueQuery` 模糊查或放宽 `domains` 复查）。

- **素材充足（命中 ≥ 3 张目标刊会/方向带图样例）**：挑 1–3 张高质样例，调 `werden_material_image_resolve` 取切图并实看，逐张记 `materialId` 与三项视觉语法（版式、低饱和色对、局部微组件）；只借视觉语法，不复制原画、文字或数据。
- **素材不足（命中 < 3 张）**：**禁止静默跳过或假称已对标**。必须显式标出 `exemplarCoverage: "insufficient"` 及当前可用张数，建议先补充抓取 3–5 篇目标刊会代表论文并走 MinerU 解析切图；若研究者确认不等补库，再降级使用下列内置起手模板，并在交付说明中如实注明未对标实图。

## 2. 复制一个模板，绑定真实输入

先读[设计规则](references/design-system.md)，按需复制[16 个内联图标](references/svg-icons.md)。在工作副本里搜索 `<!-- SLOT:`，先只改内容和 SVG 数据坐标，保留网格、边距、字号和定位 ID。不要从空白 CSS 开始。

| 要讲的关系 | 只读起点 | 依次填入 |
|---|---|---|
| 两种范式在哪个具体细节上不同 | [左右对照](references/archetype-contrast-teaser.html) | 左失效情境、代码差异、局部尺；右同口径样本、阈值与判定 |
| 方法怎样执行、反馈并停止 | [三层架构](references/archetype-multitier-architecture.html) | 输入和操作、四步闭环与退出条件、三组受控对照 |
| 预算花在哪、验证了什么 | [诊断三联图](references/archetype-telemetry-triptych.html) | 累计曲线与上限、分项成本与延迟、逐项通过和未决数 |

**每个实测数、点、条长和格子都直接读真实实验文件**（`results.csv`、`calls.csv`、`experiment.json` 等）。记下对象版本、文件哈希、行键/列名、单位、分母及聚合公式。按键对齐结果与调用，复算累计值、分项之和、纳入/排除数；不一致就停。示意路径、占位条和 `—` 不是数据，缺证据只交标清的草稿。构造反例或对照必须在图内保留 **Control example only**；不能说成模型修复前后。真实帧按同一样本、时间点、裁剪矩形和缩放成对处理，原件留档；以 `data:image/png;base64,...` 嵌入胶片边框，不能拿不同裁剪制造差异。

## 3. 强制打印并读七项回执

从技能资源根运行[渲染器](scripts/render_vector_figure.py)，输入与输出换成工作副本路径。需要 Python 3.10+、Playwright 和 PyMuPDF；缺包时 `python -m pip install playwright pymupdf`，无浏览器时 `python -m playwright install chromium`。也可用已装 Chrome / Edge 或 `--browser-path` 指定。离线静态 HTML，不依赖页面脚本、外链或本地相对图片。

```sh
python scripts/render_vector_figure.py --html <file.html> --out-prefix <out> --width-in 6.875 --dpi 300
```

`--venue` 可选 `cvpr-double`（默认）、`cvpr-single`、`neurips`、`icml-double`、`nature-double`、`nature-single`。`--width-in` 优先；改栏宽时按设计规则重排，不缩整张图。`--min-font-pt` 只能提高下限；`--max-height-in` 只在稿件确有额外空间时覆盖。`--json-only` 只输出 JSON。

1. `no_overflow`：根贴合纸宽，横纵 `scrollWidth <= clientWidth`、`scrollHeight <= clientHeight`；无滚动条、越界或裁切。
2. `no_text_overlap`：逐行比较 DOM/SVG 文字框和 `.badge`、`.pill`、`.tag`、`[data-badge]`，禁止相撞；徽章自身文字除外。
3. `min_font_pt`：检查可见文字与 PDF 实际字号，至少 7.0 pt（96 dpi 下约 9.33 px，模板底线 9.6 px）。
4. `valid_media`：每张 `img` 都须 `complete && naturalWidth > 0`，图片和每个 `svg` 都有非零宽高。
5. `vector_pdf`：按 `.figure-root`（否则 `body > :first-child`）实测高度设零边距纸张。恰好一页，目标宽度误差 ≤ 0.03 in，`text_chars > 0` 且有矢量路径。照片仍是位图，禁止把整图截图塞进 PDF。
6. `aspect_and_density`：默认 CVPR 通栏高 ≤ 4.5 in。96 DPI 灰度预览中亮度 ≥ 225 的面积须为 20%–98%；连续近空带（≥ 99% 亮）小于对应边长 45%，文字框总面积 ≤ 65%。这是排版筛查，不替代看图。
7. `honest_audit_receipt`：写出 `<out>.pdf`、从 PDF 渲染的 `<out>.png` 和 `<out>.audit.json`。读 `pass`、`gates`、`issues[]`、`repairHints[]`。仅全过退出 0；未过退出 2，保留失败预览。若环境故障无法出图，报告未运行，不能复用旧文件充当通过。

## 4. 有界修复与交付

`pass: false` 时按同一索引读 `issues[i].selector`、实测偏差和 `repairHints[i]`，只做提示指定的局部修改，原参数重跑。优先消除越界，再调冲突，通常 1–2 轮；**最多修复 3 轮**。仍失败就列出选择器、剩余偏差和需要人工决定的删减；不交付、不放宽门禁。

通过后，有视觉能力就按最终尺寸检查 PNG 的阅读顺序、箭头落点、断轴、图例、灰度区分和裁切；无视觉能力写明未检，等待人工确认。按工作区返回的 figure 对象路径保存 `draft/` 下的 HTML 源和 `assets/` 下的 PDF、PNG、审计 JSON；将同一回执作为本图 `draft/preflight.json`，不覆盖其他图的预检。它只证明机械检查，不证明数据真实性、色觉安全或图像合规。

调用 `werden_figure_record_audit`，传 `objectId` 和真实检查结果（`noTextOverlap`、`honestAxisRange`、`noChartjunk`、`notes`），未检不填通过。核对 `degraded`、`reason` 和 `preflightStatus`；证据、视觉与审批均就绪才用最新 `expectedDraftRevision` 调 `werden_figure_freeze`，核对版本、预检告警及稿件槽位。冻结不等于投稿审核通过。
