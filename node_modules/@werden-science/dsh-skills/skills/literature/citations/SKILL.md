---
name: citations
description: 实时核验并格式化参考文献（Crossref/OpenAlex/arXiv/PubMed/DBLP），校验 .bib 键值与 DOI，并逐句核对引文语境防错引与幻觉；同时服务文献分身与论文写作分身。
license: MIT
version: 2.0.0
author: Synthetic Sciences
---

# 引文核验与 BibTeX 维护

一条引用代表「某份具体文献确实支持该句陈述」。本技能服务 `werden-literature` 与 `werden-manuscript`，守住两条绝对底线：**未经实时核验的条目绝不入 `.bib`；未经阅读核实的内容绝不归因引用。**

## 1. 双重核验（正式版本 + 句意防错引）

- **书目与版本核验**：优先查本地共享库，再对照 Crossref DOI、OpenAlex 版本关系、arXiv、PubMed（生医）或 DBLP（计算机会议/期刊）交叉核实标题、作者、年份、载体、勘误与撤稿状态（公共 API 请求参考见 [references/apis.md](references/apis.md)）。
  - 优先采用正式发表版而非预印本；若正文数字取自预印本须显式注明，绝不把预印本冒充正式版。
  - 仅凭 DOI 命中只能证明书目存在，绝不证明该论文支持正文句意。
- **归因句意核验**：逐句打开 `[[cite:anchorId]]` 对应原文与上下文，列 `原句 | 原文/版次 | 差异 | 裁决`，重点排查四类错引：
  1. **人群/范围扩缩**：把子组或单数据集结论扩成普适结论；
  2. **术语或方向反转**：混淆升/降、必要/充分、相关/因果；
  3. **脑补机理**：作者仅报告了现象或效果，引文却替其编造了实测机理；
  4. **二手转引**：综述中的转述须追查至一手原文，否则标明间接来源。

## 2. 六条铁律

1. **先查证再引用**：作者、年份、标题、载体、页码与 DOI 必须抄自实时查得的权威记录，绝不凭记忆补全。
2. **先读再归因**：归因发现至少读过摘要，引用具体数字必须读过对应结果表或结果段（仅看标题不可立论）。
3. **单条目单一规范标识**：优先出版商 DOI，无正式 DOI 的预印本用 arXiv ID，生医补 PMID；引用键采用 `firstauthorYEARkeyword` 且正文使用后保持稳定。
4. **不堆砌凑数**：每条主张只引用真正确立它的 1–2 篇核心来源，不堆砌 5 篇泛泛提及的论文。
5. **同一文献不重名双引**：预印本与正式版合并到同一规范键下。
6. **诚实汇报未核实项**：核不到的条目保留并标记 `UNRESOLVED` 交研究者确认，绝不用猜测值糊弄过关。

## 3. `.bib` 格式化与脚本验收

- 条目类型规范使用 `@article`、`@inproceedings`、`@misc`（预印本附 `eprint`、`archivePrefix = {arXiv}`、`primaryClass`）、`@book`、`@techreport`。
- 标题中仅对必要专有名词加花括号保护大写（如 `{BERT}`、`{Transformer}`）；保留 `doi` 与 `url`，去除 `abstract` 与 `keywords`；按键排序，排版外观交由目标期刊 `.bst` / `biblatex` 控制。
- 拥有 shell 权限的写作分身可运行随技能提供的 [scripts/validate_bib.py](scripts/validate_bib.py) 校验 `.bib` 文件中全部 DOI 与标题一致性；无 shell 时通过检索工具逐条核实并记录核验状态。
- **交付前检查**：每个 `\cite` 键均存在于 `.bib`；无孤立未引条目；向用户明示 `verified`、`corrected` 与 `unresolved` 清单。
