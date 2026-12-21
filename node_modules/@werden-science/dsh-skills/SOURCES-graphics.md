# 图表、论文与演示技能来源

蓝图 §4.2 的 15 个名称来自本地 [OpenScience 固定快照](https://github.com/synthetic-sciences/openscience/tree/c3aacb5da3befeea370d89b2dbde8aadab60128c)。以下上游路径均相对此快照的 `backend/cli/skills/`，本包路径相对 `skills/`。目录同名不代表文件相同。以 `2ccab79` 的审查清单为基准；下文“发布调整”覆盖此前的入口及白名单说明。不执行上游代码，不分发外部生成器或自动安装步骤。

|本包目录|上游同名位置|取舍（除白名单外均不复制）|
|---|---|---|
|figures/figures|core/figures|图型选择直接写进入口。原助手默认写出并可能覆盖文件，另有 alphaXiv 归属；本包同名助手仅创建固定尺寸画布。|
|figures/scientific-visualization|core/scientific-visualization|保留有明确归属、可本地运行的导出与审计工具及所需数据，见白名单。|
|figures/schematics|core/schematics|本地节点与边核验替代在线生图；原裁边默认原位写，本包同名助手只写新 PNG。|
|figures/generate-image|core/generate-image|改为获授权的概念插图简报与未渲染降级，不分发服务适配器。|
|figures/infographics|visualization/infographics|以数据卡和同口径复算替代服务脚本。|
|figures/matplotlib|visualization/matplotlib|自写面板、轴与导出说明；无需脚手架。|
|figures/seaborn|visualization/seaborn|自写长表、观测单位和分面核验；不使用远程数据。|
|figures/plotly|visualization/plotly|自写离线 HTML 与披露范围检查。|
|manuscript/paper-writing|core/paper-writing|自写中性 TeX 骨架、按当前刊物核验表和只读页数检查；不继承历史规则及简化的版式合规判定。|
|manuscript/ml-paper-writing|core/ml-paper-writing|自写实验台账，不随包分发第三方会议模板、样式、题录和 PDF。|
|manuscript/peer-review|core/peer-review|自写证据定位与回复矩阵，不使用预置录用分数。|
|manuscript/markdown-mermaid-writing|writing/markdown-mermaid-writing|自写内联静态例子；部分上游模板另署第三方作者与许可，不复制。|
|presentation/scientific-slides|writing/scientific-slides|本地分镜与试讲替代在线生成，保留时间规划参考。|
|presentation/pptx-posters|writing/pptx-posters|自写单页可编辑排版与印前检查，不分发网页模板。|
|presentation/latex-posters|writing/latex-posters|自写单页 TeX 排版检查，不附审稿 shell 脚本和第三方模板。|

## 逐文件复制白名单

以下每一行都表示 **上游前缀 / 相对路径 → 本包前缀 / 同一相对路径**。判定依据为快照中的 [ATTRIBUTION](https://github.com/synthetic-sciences/openscience/blob/c3aacb5da3befeea370d89b2dbde8aadab60128c/backend/cli/skills/ATTRIBUTION.md)、[NOTICE](https://github.com/synthetic-sciences/openscience/blob/c3aacb5da3befeea370d89b2dbde8aadab60128c/NOTICE) 与对应入口的 upstream 元数据；不以仓根 Apache-2.0 代替第三方许可。

**`core/scientific-visualization` → `figures/scientific-visualization`**：[K-Dense Scientific Agent Skills](https://github.com/K-Dense-AI/scientific-agent-skills)，v1.2，Copyright (c) 2025 K-Dense Inc.，均为 [MIT](skills/figures/werden-plotting/references/scientific-visualization/LICENSE)。

|相对路径|范围|
|---|---|
|`scripts/_common.py`|本地输入与输出检查及 JSON 报告|
|`scripts/export_plan.py`|使用有日期的本地规格，不联网|
|`scripts/image_metadata.py`|检查自有导出文件；不会获取 SVG 外部资源|
|`scripts/figure_export.py`|导出调用者的图；默认拒绝覆盖|
|`scripts/style_presets.py`|本地样式与演示导出所需模块|
|`scripts/palette_audit.py`|只加载本包固定相对路径的色板，不加载用户代码|
|`assets/color_palettes.py`|上项所需色表与来源说明|
|`assets/publication.mplstyle`|印刷起始样式|
|`assets/nature.mplstyle`|特定版面起始样式，非合规认证|
|`assets/presentation.mplstyle`|展示样式|
|`assets/publisher_profiles.json`|有日期、范围与原始网页出处的历史数据|

**`writing/scientific-slides` → `presentation/scientific-slides`**：[K-Dense Claude Scientific Writer](https://github.com/K-Dense-AI/claude-scientific-writer)，Copyright (c) 2025-2026 K-Dense Inc.，[MIT](skills/presentation/scientific-slides/LICENSE)。仅 `assets/timing_guidelines.md` 原样保留，用于制订试讲时间表，不是硬性页数规则。

两份 LICENSE 均依据该快照 NOTICE 对应版权行附完整 MIT 条款；它们是随包许可声明，不是声称上游技能目录自带同名文件。未列入白名单的上游文件均未分发。除 15 个原创入口外，`figures/figures/assets/figstyle.py`、`figures/schematics/scripts/trim_margins.py`、`manuscript/paper-writing/assets/report-template.tex`、`manuscript/paper-writing/scripts/validate_format.py`、`manuscript/paper-writing/references/venue-check.md` 均为本包原创，不与上游同名文件共享实现。

## 方法学正文迁入

15 个入口各自新增 `references/upstream-method.md`，来自固定快照中的同名 OpenScience SKILL.md，按 [ATTRIBUTION](https://github.com/synthetic-sciences/openscience/blob/c3aacb5da3befeea370d89b2dbde8aadab60128c/backend/cli/skills/ATTRIBUTION.md) 的 MIT 归属记录。正文保留方法、检查表和推理步骤；清除了私有路径、凭据、自动安装/下载、联网执行和宿主专有工具名。原样资源白名单仍仅限前文逐文件表；新增方法文件均为 MIT 许可的适配副本，不声称字节级原样。

## 发布调整

- `figures/figures`：以 `core/figures/SKILL.md` 完整英文方法作为入口，保留 Synthetic Sciences 的 MIT 署名和 alphaXiv OpenResearch/orx-figures 归属；恢复五种图型的本地参考和绘图助手。助手的来源为同一快照的 `core/figures/assets/figstyle.py`，回填版本改为拒绝覆盖已有输出。入口以本地可用工具与已授权记录代替源宿主能力，生成不可用时明确报告。旧审查副本留在参考目录，入口不依赖该副本。
- `figures/scientific-visualization`：按同一 K-Dense MIT 归属恢复完整英文入口、五份参考和 `scripts/style_preview.py`，保留本地离线导出与审计工具。
- 其余图表、论文与演示条目以审查入口及附带英文方法为准；未核实的会议模板、样式、题录、编译成品、远端生图脚本均不分发。逐文件锁见 `scripts/reviewed-files.json`。
