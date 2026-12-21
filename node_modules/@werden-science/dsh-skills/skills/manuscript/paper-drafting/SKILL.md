---
name: paper-drafting
description: 选刊与 Storyboard 确认后，按顶刊/顶会解剖标准与证据门控法起草可编译的出版级论文（LaTeX/Markdown），覆盖六步摘要、三段引言、可复现方法、消融证据链、零泄露文风与视觉截图自查迭代闭环。
license: MIT
---

# 论文写作规范与范本（顶刊解剖 + 证据门控 + 视觉自查闭环版）

一篇优秀的科研论文不是实验记录流水账，而是围绕唯一核心贡献、用可复现证据说服挑剔审稿人的科学论证。试金石是：**审稿人花 5 分钟扫完标题、摘要、主图和核心表，能否准确复述你解决了什么问题、前人卡在哪里、证据为何成立、在何种边界下失效？**

## 1. 受管工具与范例定标

1. **只用受管对象工具读写**：
   - 用 `werden_object_inspect` / `werden_object_read_file` 读取 `manuscript.json`、`references.bib`、预置 `figures/` 与上游 `experiment.json` / `results/*.csv`。
   - 用 `werden_library_search({ query: "", limit: 100 })` → `werden_paper_detail` → `werden_paper_read` 一次性核查本地文献。
   - **范例定标（Exemplar Grounding，按章定向 ≤5 条）**：起草各节前，调用 `werden_text_recall(sectionTag, intentTag)`（`sectionTag`: `Introduction`/`Related Work`/`Method`/`Experiment Setup`/`Results`/`Limitation`；`intentTag`: `背景立意`/`痛点批判`/`方法引出`/`机理解释`/`实验涨点归因`/`局限与折中`）与 `werden_material_search(query, limit<=5)` 召回同领域顶刊真实段落，提炼叙事骨架、术语惯例、hedging 尺度与图注风格（可登记进 `manuscript.json` 的 `libraryExemplars`）；**只学写法不照抄连续原句，绝不挪用他人数据**；空库时按通用顶刊规范起草。
   - 写稿前调用 `werden_manuscript_check_evidence_map` 核验主张证据映射。
   - **写或修改 `.tex` / `.bib` / `.md` 源码一律调用手稿专职工具 `werden_manuscript_write_draft`**（支持多轮覆盖迭代；勿用通用 `werden_object_write_file` 覆盖已有 `.tex`，也严禁对 `objects/` 调用通用 `write`/`edit`/`pwsh`）。
   - **官方会议模板（如 CVPR）与标书扩展**：若投 CVPR 等支持官方模板的会议，先调 `werden_manuscript_list_templates` / `werden_manuscript_import_template` 导入核实过的模板，再按需用 `werden_manuscript_render_project` 生成可插入 LaTeX 片段后接入正文编译；常规论文/ML 消融/基金标书/Markdown 图示另可查阅 `references/paper-writing/guide.md`、`references/ml-paper-writing/guide.md`、`references/research-grants/guide.md`、`references/markdown-mermaid-writing/guide.md`。
2. **用受管编译工具而非 `pwsh`**：写完 `main.tex` 后调用 `werden_manuscript_compile({ objectId, expectedDraftRevision, mode, renderPreview: true })`（自动执行多轮 BibTeX/交叉引用编译、提取 `Overfull`/`Underfull` 与引用告警，并用 `pdftoppm` 渲染逐页 PNG）。

## 2. 六条不可妥协写作底线

1. **三类唯一合法来源**：课题实测产物、已核验文献、无具体数字/名称的学科常识；绝不捏造实验数值、未测项或文献。
2. **交付零占位符**：严禁 `[TODO]`、`[TBD]`、`[CITE]`、`[待补]`、`??`、`[?]`；未测单元格用 `\text{--}` 并在表注说明原因。
3. **零第四面墙泄露**：严禁在正文出现 `the released CSV tables`、`project artifact`、`as recorded in main.csv` 等内部工作流字样。
4. **克制精准，拒绝机械复读**：同一局限或测量口径全篇**最多出现 3 处**（Setup 口径、对应表/图注、Limitations 剖析），避免全篇反复粘贴免责句。
5. **基线归属与统计口径 100% 一致**：每次报告对比增益必须点名具体基线（严格区分同条件控制组与跨范式基线）；Setup 声明的统计检验、置信区间、随机种子与单次硬件计数器口径必须与各表和正文完全吻合；千分位一致。
6. **图文逐面板 100% 一致**：写每条 `\caption` 前对照每个子图实际绘制内容（含所有参考线与横轴缩写全称），准确区分每个面板误差棒口径，严禁在图注中声称画了未绘内容；预置图须全部按序插入并引用。

## 3. 顶会双栏 LaTeX 排版硬规

无外部私有 `.sty` 时使用 `\documentclass[10pt,twocolumn]{article}`（`geometry` 设 `margin=0.72in, columnsep=0.24in`、`microtype`、`amsmath`、`amssymb`、`booktabs`、`graphicx`、`natbib`、`algorithm`、`algpseudocode`、`hyperref`、`\usepackage[raggedright]{titlesec}`，**导言区必写 `\raggedbottom`** 防双栏断空；`natbib[numbers]` 下统一用 `\cite{...}` 禁 `\citealp{...}`）：

1. **公式不溢出、编号不孤立**：单栏宽度有限，超过 ~42 字符的编号公式用 `align`/`multline` 手动折行。
2. **表格清晰零越界**：≥5 列宽表用跨双栏 `\begin{table*}[t]`（`\footnotesize` + 紧凑 `\tabcolsep` + 精简表头，绝不在单栏 `table` 中强压到 <7pt）；4–5 列精简表可用单栏 `table[t]` 减少堆车；逐行核对列数与 `&` 个数；用 `booktabs` 三线表、表题置于表上方、带方向箭头（`$\uparrow$`/`$\downarrow$`），加粗规则与实际加粗单元格完全一致，表注无元话语。
3. **浮动体均匀排布**：勿盲目用 `\FloatBarrier` 挤出纯图页或半栏空洞；将图/表/算法分散插入对应小节，确保全部 Results 图表在 `Conclusion`/`References` 之前落地。
4. **标题、宏与算法伪代码洁癖**：第 6 节 `Discussion and Limitations` 与第 7 节 `Conclusion` 独立不重复；标题含数学公式时用 `\texorpdfstring`；自定义命令后加 `{}` 防粘连；`Algorithm 1` 阶段小标题用无编号 `\Statex \textbf{...}`（禁 `\State \Comment` 造空白编号行），`\Return` 须前置 `\State`，所有输入输出变量前后闭环。

## 4. 八大章节顶刊蓝图（IMRaD + C-C-C）

1. **Title**：简洁亮明核心机制与对象。
2. **Abstract（*Nature* 六步，170–220 词）**：大背景 → 具体瓶颈 → 核心机制 → 量化主结果（点名基线）→ 消融/尺度核心发现 → 克制的方法论启示与边界。
3. **Introduction**：漏斗背景 → 主诊断图（Fig. 1）定位瓶颈 → 核心洞察 → 3 条粗体引导的可证伪贡献。
4. **Related Work**：按 3 条概念脉络分组评述全部相关文献，每组结尾点明与本文差异，避免复述引言。
5. **Method（独立可复现与物理真实性）**：嵌入架构图与完整伪代码（正文与伪代码 100% 一致），明确定义问题形式化、核心算法、复杂度与资源核算；**系统/物理量级自检**：严禁违背底层硬件或物理常识的表述（如不存在的硬件绑定、显存低于权重+状态之和、吞吐超出硬件带宽天花板）。
6. **Experimental Setup**：完整交代软硬件栈、模型/数据切分、基线公平配置、指标换算公式、随机种子与统计检验口径。
7. **Results & Ablation**：小节标题即结论句，区分同条件控制与跨范式基线，深挖消融归因、交互效应、开销拐点与尺度边界。
8. **Discussion and Limitations / Conclusion / Reproducibility & Ethics**：首段回应引言不重抄表格；与最强对手对话；剖析具体局限及偏差方向；凝练结论并附规范可复现与伦理声明。

## 5. 编译 → 逐页截图视觉自查 → 多轮调优闭环（强制）

交付终稿前必须完成视觉闭环（至少 1–2 轮直到全页清爽）：

1. **编译并渲染逐页截图**：调用 `werden_manuscript_compile({ objectId, expectedDraftRevision, mode: "blind", renderPreview: true })`（终稿用 `"camera_ready"`），检查 `pageCount` 与 `layoutWarnings`（含 `Overfull \hbox >= 6pt`、`Underfull \vbox >= 5000`、`Underfull \hbox >= 2500`、未定义引用）。
2. **用 `read_image` 亲自逐页看图**：对全部 `previewPaths` 分批并发调用 `read_image`，目视核查 7 项红线：① 公式溢出/孤立编号；② 表格越界/裁切/字号过小；③ 图内遮挡与图注逐面板一致性；④ 纯图堆砌页或浮动体漂移至结论/参考文献后；⑤ 半栏大空白/孤行/异常断词；⑥ `[?]`/`??`/算法排版错误；⑦ 双盲匿名与零内部文件名。
3. **据图修改并重编译复核**：只要 `layoutWarnings` 非空或目视发现任一缺陷，立即用 `werden_manuscript_write_draft`（传最新 `draftRevision`）修改 `main.tex`，重新调用 `werden_manuscript_compile(..., renderPreview: true)` 并用 `read_image` 复查修改页，直至零致命告警且全页平衡。若编译或截图环境缺失，诚实报告降级原因，绝不伪装已看图。

方法思想参考：国际论文写作权威准则（Mensh & Kording 2017、Whitesides 2004、Rougier et al. 2014、NeurIPS Paper Checklist、ICMJE）与 [HKUSTDIAL Supervisor-Skills](https://github.com/hkustdial/supervisor-skills)。
