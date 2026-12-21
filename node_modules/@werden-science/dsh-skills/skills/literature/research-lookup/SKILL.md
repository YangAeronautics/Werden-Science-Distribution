---
name: research-lookup
description: 针对单个明确事实、定义、数值、方法出处或指定论文执行快速一手查证并返回精确来源链接；不做全景调研（全景调研见 literature-review / survey-report）。
license: MIT
version: 2.0.0
author: Synthetic Sciences
---

# 单点快速查证（Research Lookup）

单点查证用最小检索步数回答一个具体问题，规避两类常见失误：**凭记忆自信作答**，以及**把两分钟查证膨胀成文献综述**。

## 1. 两条短路径

- **事实 / 定义 / 数值查证**：先用一句话写明「什么一手证据能定论」（定义查首发论文、数值查原表、软件行为查官方文档或源码），再定向查询（每源 1 次、最多 2 个源）。若问题存在争议或涉及关键数值，尽量核对两处独立来源，分歧如实汇报。
- **已知论文精确定位**：优先按 DOI / PMID / arXiv ID 或「题名 + 第一作者 + 年份」查重，区分预印本、正式版、勘误与撤稿；多候选时请用户确认不擅自导入；仅取合法开放或授权全文并核首页与版本。单篇完整核对见 [resources/paper-lookup/METHOD.md](resources/paper-lookup/METHOD.md)；需验收本地解析顺序、表格与坐标精度时再读 [resources/liteparse/METHOD.md](resources/liteparse/METHOD.md)。

## 2. 执行与工具规范

1. **先本地后外部**：先查共享库（`werden_library_search`），再查外部题录（`werden_paper_search_external`）或官方文档（`tool-web`）；公共学术元数据 API 参考见 `citations` 技能的 [references/apis.md](../citations/references/apis.md)。
2. **读原文不看摘要片段**：提取原句、精确数值、单位、日期与成立条件（全文解析取证按 `literature-review` 的导入-解析-读取链路执行）。
3. **答完即止**：若核查发现问题实为领域综述需求，直接说明并转入 `literature-review` / `survey-report`，不在本流程中无限扩张。
4. **绝不把记忆当查证**：未实际检索或未命中时，如实报告「在所查来源中未找到」或明示仅属背景知识及其置信度。

## 3. 交付格式

用 1–3 句直接给出答案（含精确数值、单位、条件与版本），紧跟来源锚点（`[[cite:anchorId]]`）或官方链接，并标注预印本/博客/旧版本等局限说明。
