---
name: academic-polish
description: 已有论文需忠实润色、消除套话或中译英时，直接修正语言，将任何影响含义或证据强度的修改单列待作者决定。
---

# 润色不替作者改结论

1. 锁住所有数值（含单位、符号和区间）、公式与引文键。记录读者、目标期刊语域；优先用 `werden_text_recall(sectionTag, intentTag)`（如 `Results`×`实验涨点归因`、`Limitation`×`局限与折中`）或 `werden_material_search(query, limit<=5)` 检索同领域已导入顶刊句段作为语域、句长、动词偏好与 hedging 尺度标尺（若空库则说明按通用学术语域润色）；严禁照抄原句或挪用数据。
2. 纯语言层可直改：修主谓指向，删无内容的强化词；把 em-dash 改成明确的从属关系或另起一句；拆分超过 30 词且叠从句的长句。中译英先列“主体—动作—条件—结论”，再以目标语序重建，不补进原文没有的因果。保留必要被动、作者的 we 与有依据的 hedging（Layer 3）；例如 `is consistent with` 不等于 `establishes`。
3. 可能改变范围、比较对象、因果、时态或动词强度的改动只进 `meaningRiskDiffs`：记录 diffId、章节、原文、候选、原因、风险与 pending。例：把“在该样本中可能改善”改作“可以改善”既丢失样本范围又提高确定性，不能直接写回。待作者逐条 accepted/rejected 后仅应用接受项；发现疑似数值错误另开问题，不在润色时纠数。
4. 对照前后逐项核验数字/公式/引文键序列与归属均未变，追查限定语未丢失。交回语言修订稿与待决清单，标注需独立证据审查之处；不以检测器分数代替审阅。

方法参考：[Academic Humanizer，Layers 1–5](https://github.com/AIScientists-Dev/academic-humanizer)、[HKUSTDIAL paper-polish](https://github.com/hkustdial/supervisor-skills)。
