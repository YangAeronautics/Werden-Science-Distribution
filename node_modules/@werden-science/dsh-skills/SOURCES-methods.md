# 方法技能：来源、许可与取舍

本清单只覆盖 shared、supervisor、experiment、disciplines 四组。源快照：[synthetic-sciences/openscience，c3aacb5](https://github.com/synthetic-sciences/openscience/tree/c3aacb5da3befeea370d89b2dbde8aadab60128c)。下表源路径相对于该快照的 `backend/cli/skills/`。已核对本地候选目录下各文件；14 个中文入口均为 Werden 重新编写的工作指引，而非上游正文逐字迁入。不需源仓运行时、私有工具或插件自动安装。

| 本包组 / 技能名 | 核对的源目录 | 入口或附属文件的处置 |
|---|---|---|
| shared / sources | core/sources | 原入口声明 MIT，Synthetic Sciences 重写自 K-Dense Claude Scientific Writer 的 `skills/verify`。本地以原创中文逐句举证表替换旧检索命令与跨目录引用。 |
| shared / acceptance-checks | core/acceptance-checks | 原入口署名 Synthetic Sciences、MIT。重写为面向实际交付的核验表，不采用针对隐藏评分器的策略。 |
| shared / scholar-evaluation | scholar-evaluation | K-Dense Scientific Agent Skills 的 MIT 派生。`references/evaluation_framework.md` 原样保留。原 `scripts/calculate_scores.py` 对缺维度加权平均进行了两次归一化，且阈值存在空隙，不迁；不以总分预测录用。 |
| supervisor / delegation | core/delegation | 原入口自述 MIT，另列 alphaXiv OpenResearch 来源。仅按蓝图七要素独立编写；不复制来源未单独核实的文本或私有派发接口。 |
| supervisor / research-workflows | research/research-workflows | 原入口无独立许可字段，按仓根 Apache-2.0 识别。`references/{plan,review,compare,export}.md` 与源仓工作流状态或命令耦合；不搬模板，独立编写阶段交接规则。 |
| experiment / experimental-design | research/experimental-design | **入口与配套按上游正文保留**：快照 `c3aacb5da3befeea370d89b2dbde8aadab60128c`，文件 blob：入口 `35bb4be255b95ffd7c02068fce4294a1b0f8a741`；`references/design_types.md` `f52ebc832b1a87e9bcbebfe5e06ab3ac0f3e4eef`；`factorial_and_doe.md` `5f0574bb11385c349eee77395904754246cd5265`；`randomization_and_blocking.md` `9c9e15e06fe30b9a7f1e9c7c761df6eb86d54d23`；`sequential_and_adaptive.md` `7574996c69bbd761fa8fe27148a84eea8cff76ba`；`scripts/randomization.py` `8f340eeb2080eeef94af85d2fe0265df3303f3f3`；`scripts/doe_designs.py` `036fa4315dc2ce740ededd0df110ed8763ca5a33`。入口 frontmatter 附本仓 provenance；仅将说明从通用受试者/动物场景收窄为安全计算或观察设计，未增加生物、武器或漏洞操作步骤。脚本只做表格分配与矩阵，已加输入校验；全因子生成改为标准库笛卡尔积以免 `pyDOE3.fullfact` 对类别级别的编码误读。上述内容是上游派生/修改，**不是原创**。 |
| experiment / statistical-power | research/statistical-power | K-Dense MIT 派生。`references/effect_sizes.md` 保留并移除未分发引用。已核对 `references/{closed_form_recipes,simulation_based_power}.md` 与 `scripts/{power,simulate_power}.py`；原封装单侧相关功效忽略方向，部分模拟将估计失败与未拒绝混为一类。本地同名 `scripts/power.py` 是独立编写、仅用于简单正态近似的新脚本，不提供原 API。 |
| experiment / statistical-conventions | core/statistical-conventions | 原入口 Synthetic Sciences、MIT；改写为通用检验选型、独立单位和多重比较，不移植领域专用分析。 |
| experiment / execution-hygiene | core/execution-hygiene | 原入口 Synthetic Sciences、MIT；重写为只读输入、新版本输出、失败状态与可选后台能力。 |
| experiment / reproduce | core/reproduce | 原入口 Synthetic Sciences、MIT；去除源仓跟踪 SDK、固定路径与私有命令，仅保留离线定量复核任务。 |
| experiment / autoresearch | core/autoresearch | 原入口 Synthetic Sciences、MIT；重写为已授权、有限预算的离线数据分析，不迁入自动远程执行、持久调度及外传逻辑。 |
| experiment / analysis-report | core/analysis-report | 原入口 Synthetic Sciences、MIT；重新编写通用分析报告，不导入领域处方与强制推断。 |
| disciplines / bayesian-inference | physics/bayesian-inference | 原入口 Synthetic Sciences、MIT；以原创二项玩具算例替代原 MCMC 段落；不把展平样本数当有效样本量。 |
| disciplines / spectral-analysis | physics/spectral-analysis | 原入口 Synthetic Sciences、MIT；重新编写一般时间序列的采样审查和合成校验；无设备控制或专用领域脚本。 |

## 分发归属

OpenScience — Copyright 2026 Synthetic Sciences. This product includes software developed at Synthetic Sciences. 源仓 [LICENSE](https://github.com/synthetic-sciences/openscience/blob/c3aacb5da3befeea370d89b2dbde8aadab60128c/LICENSE) 为 Apache-2.0，含 Copyright 2026 InkVell Inc. (Synthetic Sciences)；不能把仓根许可当作覆盖所有技能的单一条款。上表的 MIT 声明来自各入口及[技能归属表](https://github.com/synthetic-sciences/openscience/blob/c3aacb5da3befeea370d89b2dbde8aadab60128c/backend/cli/skills/ATTRIBUTION.md)。

保留或修改的四份上游配套源自 K-Dense Inc. 的 [Scientific Agent Skills](https://github.com/K-Dense-AI/scientific-agent-skills)，Copyright (c) 2025 K-Dense Inc.，经 Synthetic Sciences 适配。其三个目标目录各附 `LICENSE-K-Dense`（[MIT 原文](https://raw.githubusercontent.com/K-Dense-AI/scientific-agent-skills/main/LICENSE.md)）及 `LICENSE-OpenScience`（快照仓根 LICENSE 全文）；修订过的三个文件在文件内标明变动。源仓 [NOTICE](https://github.com/synthetic-sciences/openscience/blob/c3aacb5da3befeea370d89b2dbde8aadab60128c/NOTICE#L67-L81) 指明原作者与论文：Kassis et al., *Scientific Agent Skills: A Library of Procedural Knowledge for Research Agents*, arXiv:2609.00065。此处记录来源，不将源仓示例或评审量表阈值当作实证结论。上述许可副本对应上游材料，并非为 Werden 的原创内容另行指定许可。

## 发布调整

恢复 `experiment/statistical-conventions` 和 `experiment/analysis-report` 的完整英文通用方法，沿用其上表路径和 Synthetic Sciences MIT 署名；其余入口沿审查版本，`experimental-design` 保留已适配的完整英文方法及离线辅助。已修改的入口、脚本不标记为原样来源。
