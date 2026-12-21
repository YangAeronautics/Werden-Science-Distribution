---
name: brainstorming
description: 从文献空白或模糊方向，用十种透镜生成 10–20 个候选，交独立盲审并按轮修订，不在生产会话评分。
license: MIT
metadata:
  upstream: K-Dense-AI/claude-scientific-writer
  upstream-license: MIT
  adapted-from: Synthetic Sciences brainstorming and the Werden ideation design
---

# 发散、交棒、修订

先画「已知 / 有争议 / 假设」图，关联来源 survey 与 opportunity、资源和时间窗口；动笔发散前先用 `werden_material_search(query="limitations failure mode", limit<=8)` 与 `werden_text_recall(sectionTag="Limitation", intentTag="痛点批判")` 检索已导入论文真实承认的失效边界，让构想长在真实文献裂缝上（空库时显式说明）。只要一个点子尚可表述，不因它昂贵或不寻常而在生成时删除。依次使用十种透镜，每个写明观察对象和一个潜在的反例：

1. 问题优先 vs 方案优先：暂时拿走工具，谁仍有这个问题？
2. 抽象阶梯：上移一个机制、下移一个极端案例、横移到一个同构邻域。
3. 张力猎取：哪一对看似只能二选一的目标可能有共同解？
4. 交叉授粉：邻域结构为何同构，迁移后有何非显然预测？
5. 什么变了：哪些数据、算力、工具或规则使旧结论不再适用？
6. 失效分析与边界探测：换尺度、分布或时间后，哪个假设先破裂？
7. 简洁性检验：删掉哪些机制仍可能解释全部增益？
8. 利益相关者轮换：改由使用者、维护者或被测者定义目标会怎样？
9. 组合与拆解：两个已知效应组合后，什么可区分简单相加和交互？
10. 外行两句话：第一句说问题与后果，第二句说改变与可观察预测。

交付 10–20 条 `id | lens | 起因 | 如果…则… | 潜在否定观察`，记录合并谱系，不排序、不自审。需 SCAMPER、形态矩阵等扩展时读[练习](references/methods.md)；[原方法及来源](METHOD.md)保留供查考，其中筛选步骤改由独立评委执行。

交未评分、去作者标识候选给独立 `werden-ideation-referee`，触发钓鱼核查。R1→R2 每轮按 attack ID 写改动、更新的如果则句、残余风险和待找证据；淘汰也保留死因。评委复核后停在研究者选题/L1 确认，选中后才进入 `hypotheses`。
