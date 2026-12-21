# 文献、构想与专利三组：来源与准入记录

核对蓝图 §4.2 的 6 + 3 + 2 个目录名。对照对象是蓝图指明的本地 OpenScience 检出，对应[固定提交](https://github.com/synthetic-sciences/openscience/tree/c3aacb5da3befeea370d89b2dbde8aadab60128c)。下表上游路径均相对于该提交的 `backend/cli/skills/`。这是离线来源审查，不是对第三方 API 或运行环境的可用性承诺。

**许可依据。** OpenScience 的[仓库许可](https://github.com/synthetic-sciences/openscience/blob/c3aacb5da3befeea370d89b2dbde8aadab60128c/LICENSE)是 Apache-2.0，不能概括到每个技能。其[分项归属](https://github.com/synthetic-sciences/openscience/blob/c3aacb5da3befeea370d89b2dbde8aadab60128c/backend/cli/skills/ATTRIBUTION.md)将下表 W 项追溯到 K-Dense Inc. 的 `claude-scientific-writer`（MIT），S 项追溯到 `scientific-agent-skills`（MIT）；O 项为未列入该第三方表的 OpenScience 条目。这些标记是来源，不是将新写中文正文标成上游作品。

| 本包技能 | 上游目录 | 处理与未携入内容 |
| --- | --- | --- |
| literature-review | core/literature-review (W) | 正文为清洗重写，并在正文附方法章节 provenance；不复制专有工具。上游也在元数据记载 alphaXiv OpenResearch 灵感来源。 |
| research-lookup | core/research-lookup (S) | 正文为清洗重写，并在正文附方法章节 provenance；移除旧检索工具名。 |
| paper-lookup | research/paper-lookup (S) | 正文为清洗重写，并在正文附方法章节 provenance；不打包旧脚本、凭据或批量执行。 |
| compare | research/compare (O) | 正文为安全重写；方法段明确标注 Werden provenance。 |
| citations | core/citations (W) | 正文为清洗重写，引用上游方法章节；仅保留 MIT 许可的书目核验脚本。 |
| liteparse | document-parsing/liteparse (S) | 正文为清洗重写，移除安装命令与云端依赖宣称；方法章节附 provenance。 |
| brainstorming | core/brainstorming (W) | 正文为清洗重写，保留上游发散—筛选方法并移除旧工具。 |
| hypotheses | core/hypotheses (W) | 正文为清洗重写，移除具体湿实验示例；参考章节 provenance 已附。 |
| research-grants | research/research-grants (W) | 正文为清洗重写；移除机构专用提交工具与具体实验示例，保留提案结构方法。 |
| patent-mining | research/patent-mining (O) | 正文为安全重写并标注 Werden provenance；仅公开资料、权利要求证据与边界声明。 |
| market-research-reports | research/market-research-reports (S) | 正文为清洗重写；移除生图、专有服务和旧模板依赖，保留情景分析。 |

**唯一原样保留的上游资产**：[validate_bib.py 原文](https://github.com/synthetic-sciences/openscience/blob/c3aacb5da3befeea370d89b2dbde8aadab60128c/backend/cli/skills/core/citations/scripts/validate_bib.py) → `skills/literature/citations/scripts/validate_bib.py`。Git blob `0d115fd67456b97cc26709e23e2b292d37801988`；规范 LF 内容的 SHA-256 `0dc28d9cf21e7001e0ccb13f803e68944895ebc9ab74b1458ae661ad2560c8a9`。该目录的[条目许可与作者声明](https://github.com/synthetic-sciences/openscience/blob/c3aacb5da3befeea370d89b2dbde8aadab60128c/backend/cli/skills/core/citations/SKILL.md#L8-L18)标明 MIT、Synthetic Sciences 及 K-Dense 的来源关系；[仓库 NOTICE](https://github.com/synthetic-sciences/openscience/blob/c3aacb5da3befeea370d89b2dbde8aadab60128c/NOTICE)列 OpenScience 版权。分发时保留本地 [MIT 许可与署名](skills/literature/citations/LICENSE)。未将其他目录无关署名的 LICENSE 冒充原件。

## 本轮扩充：安全参考与模板

以下文件按固定提交逐项从本地 OpenScience 读取；均保留为参考资料或模板，未执行上游命令。许可链沿其 `ATTRIBUTION.md`：K-Dense `claude-scientific-writer` 与 `scientific-agent-skills` 条目为 MIT；本仓新增模板均标为原创。所有原样副本只在本节列出原路径；引用链接固定到提交，便于复核。

| 本地落点 | 原始路径 | 处置 | 许可证/边界 |
| --- | --- | --- | --- |
| `literature/citations/references/apis.md` | `core/citations/references/apis.md` | 原样参考副本 | W / K-Dense Scientific Writer，MIT；仅元数据查询说明，不含凭据。 |
| `literature/literature-review/references/database-strategies.md` | `core/literature-review/references/database-strategies.md` | 原样参考副本 | W / K-Dense，MIT；保留检索数据库比较，运行仍需逐项核实。 |
| `literature/literature-review/references/search-strategies.md` | `core/literature-review/references/search-strategies.md` | 原样参考副本 | W / K-Dense，MIT；仅检索策略，不承诺穷尽性。 |
| `ideation/hypotheses/references/upstream-design-patterns.md` | `core/hypotheses/references/design-patterns.md` | 原样参考副本 | W / K-Dense，MIT；含通用判别设计，未带操作性病原/武器步骤。 |
| `ideation/hypotheses/references/upstream-quality-criteria.md` | `core/hypotheses/references/quality-criteria.md` | 原样参考副本 | W / K-Dense，MIT；质量检查参考。 |
| `ideation/research-grants/references/{broader-impacts,nsf-guidelines}.md` | `research/research-grants/references/{broader_impacts,nsf_guidelines}.md` | 原样参考副本 | W / K-Dense，MIT；仅作写作参考，公告以当前官方版本为准。 |
| `ideation/research-grants/assets/nsf-project-summary-template.md` | `research/research-grants/assets/nsf_project_summary_template.md` | 原样模板副本 | W / K-Dense，MIT；不是 NSF 官方表格，不代替当期要求。 |
| `patent/patent-mining/references/evidence-matrix.md` | 无 | Werden 原创 | 安全证据矩阵；不提供法律结论。 |
| `patent/market-research-reports/assets/scenario-table.md` | 无 | Werden 原创 | 公开资料情景估算模板；不把专利量或报价当成交额。 |
| `ideation/research-grants/assets/generic-project-summary-template.md` | 无 | Werden 原创 | 非机构模板；不构成资助承诺。 |

本轮未迁入 `experimental-design.md`、NIH 特定目标和预算示例等含具体湿实验/临床/动物操作内容；也未迁入专利目录之外的任何生物、武器、漏洞或私有路径命令材料。此前的脚本只读给定的 BibTeX 文件；离线模式不联网，联网模式发起 DOI 核验。字段、非拉丁题名与复杂 BibTeX 解析都有边界；脚本状态或退出码不能替代逐条题录与原文核查。

## 发布调整

在上述安全资产基线之上，恢复 `literature/{citations,literature-review,research-lookup}` 与 `ideation/{brainstorming,hypotheses}` 的完整英文方法，沿用表中固定路径和 MIT 归属；入口只引用已分发的参考，并使用 Werden 文献导入、解析和读取契约。`search-strategies.md` 的一组例子改为城市热岛；它是适配文本，不再属于原样副本。NIH、DARPA 及未核实模板不随包。
