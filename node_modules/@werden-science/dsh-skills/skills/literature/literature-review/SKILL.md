---
name: literature-review
description: 围绕研究问题执行有预算的多源文献检索、去重、相关性排序与原文精读，用于窄问题钓鱼调研、相关工作梳理与先例查重；成文规范见 survey-report，单点快查见 research-lookup。
license: MIT
version: 2.0.0
author: Synthetic Sciences
---

# 文献检索与精读工作流

本技能负责**检索策略、候选筛选与全文精读取证**；系统全景布尔检索配合 `paper-whale`，综述级报告成文配合 `survey-report`，横向对比矩阵配合 `compare`，引文核验配合 `citations`。

## 1. 模式与预算（开搜前锁定）

- **鲸吞模式（`whale`）**：面向领域全景与流派分类，优先加载 `paper-whale` 经 `werden_paper_whale` 批量收集题录，再精选代表作精读并建 MECE 分类树。
- **钓鱼模式（`fishing`）**：冻结 1–3 个可回答 RQ、纳入标准与时间窗，按难度定轮次预算：
  - **快速摸底（Fast Scoping）**：1 轮检索，选 5–8 篇代表作，精读 3–5 篇。
  - **常规调研**：2 轮检索（第 2 轮只补首轮暴露的缺口词、缩写或高被引种子）。
  - **系统调研**：≤3 轮，仅在明确要求 PRISMA 级系统综述时扩大范围（数据库检索语法见 [references/database-strategies.md](references/database-strategies.md) 与 [references/search-strategies.md](references/search-strategies.md)）。
- **固定窗口不漂移**：时间窗与优先级在首轮前确定，绝不在中途偷偷放宽窗口迎合某篇预期论文。

## 2. 检索、入库与全文读取链路（Werden 受管工具）

1. **先查本地共享库**：调用 `werden_library_search` 盘点课题与公共库已有积累。
2. **外部定向检索**：调用 `werden_paper_search_external`（可单轮并发 2–3 条互补检索式；若含缩写，单独加一条纯缩写检索）。各学科默认数据源：CS/ML/数学/物理以 OpenAlex + arXiv 为主；生医按需补 PubMed/Europe PMC/bioRxiv；重期刊领域补 Crossref（公共 API 参考见 `citations` 技能的 [references/apis.md](../citations/references/apis.md)）。
3. **去重与相关性排序**：按 `DOI → arXiv ID → 规范化标题` 去重，优先正式发表版本（若读预印本须显式注明）。逐篇检查标题、摘要、载体与年份，按问题契合度排序，绝不跨源直接比较引用次数，也不凑数灌水（5–15 篇强相关优于 40 篇泛相关）。
4. **入库与解析取证**：对入选承重文献依次调用 `werden_paper_import` → `werden_paper_fetch_fulltext` → 先用 `werden_paper_detail` 检查后台是否已产出 `latestParseId`，无则调 `werden_paper_parse`（返回 `jobId` 时先继续其他排序/核查工作，稍后用 `werden_paper_parse_status` 查终态，绝不轮询空等）。**仅当拿到有效 `parseId` 时才调用 `werden_paper_read` 读取原文并记录 `anchorId`**；若无全文（`FULLTEXT_UNAVAILABLE`），断言严格限定在摘要范围内并标注「仅据摘要核实」。
   用户要求学校订阅全文时，优先调 `werden_paper_download`（单篇 `download`，多篇 `batch`），用 `channels` 查看本机授权记录。网页 403 无法判断学校订阅，按下载回执逐篇说明结果。

## 3. 从条件矛盾到经证伪空白

- **条件化处理冲突**：双方分别列版本、锚点、样本/设定、数值与局限，找足以解释分歧的条件差异并给出最小判别检验，绝不求平均抹平。
- **空白验证**：空格先算候选，换别名与邻域术语反向查反例并核查近期顶会/预印本，登记检索式、时间窗、反证与未覆盖范围；发现先例即撤回或缩小差异，仅排查后才可标为候选空白（需经 `werden_survey_confirm_gap` 请研究者确认），严禁宣称“全球无先例”。

## 4. 引用格式与落盘边界

- **统一锚点格式**：面向 Werden 调研报告与证据审计，每句实质论述结尾绑定有效 `[[cite:anchorId]]`（不要仅用裸 URL 替代锚点；无解析锚点时仅作题录线索并明示未读原文）。区分「X 实测表明」「X 主张」「预印本报告」。
- **落盘边界**：`survey` 对象只存论文 ID、锚点与综合认知产物；PDF 与解析全文留在共享 `library/`，不复制到 `survey`。
- **交付自检**：每条归因均已读过摘要/结果段；时间窗与排除理由清晰；覆盖表述克制（「在所查源与窗口内未见」而非「不存在」）；正式报告成文与冻结请配合 `survey-report`。
