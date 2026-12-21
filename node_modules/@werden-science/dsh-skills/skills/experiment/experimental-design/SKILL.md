---
name: experimental-design
description: 在收集数据或运行实验前规划无混杂研究设计：依据 Fisher 三原则选型、生成带种子随机化与 DOE 排程、锁定验证性协议，并含比较机制试验前置校准门控。
license: MIT
version: 2.0.0
author: K-Dense Inc. (adapted by Werden-Science)
---

# 实验设计指南（Lock Before You Run）

实验结构决定了数据能回答什么问题——混杂或伪重复的设计无法靠事后分析挽救。样本量功效与统计检验配合 `statistical-rigor`，数据防泄漏切分配合 `dataset-hygiene`，受管执行配合 `execution-hygiene`，结果链登记配合 `evidence-chain`，贝叶斯与频谱分析可按需配合 `bayesian-inference` / `spectral-analysis`。

## 1. 运行前先锁定协议与轨道

- **验证性 vs 探索性**：锁定 `confirmatory`（验证性）前，先调用 `werden_experiment_list` + `werden_text_recall(sectionTag="Experiment Setup")` / `werden_material_search(query, limit<=5)` 核对本领域已导入论文的数据集、切分、主流基线、超参与指标口径（若偏离惯例须说明理由，空库则显式声明）；随后在首个正式结果可见前调用 `werden_experiment_lock_protocol` 冻结 H1/H0、主指标与方向、Kill Criterion、独立样本与重复数、切分、基线调优预算、检验/容差与停止条件；未锁定或看过结果后重挑指标/阈值的分析一律标 `exploratory`；锁后修订记日期、原因与差异，另版验证，绝不追认预注册。
- **双轨运行边界**：
  - `agent_run`：仅在当前授权、预算和可用环境下运行安全计算任务；
  - `external_import`：接纳研究者在湿实验、物理装置或超算上已有的授权记录，登记来源、操作者、日期、环境、参数、原始文件及 SHA-256 哈希（导入不等于本会话复现）；重型外部仓库记录 `repoPath + gitCommitSha + configDiff` 与 dirty 状态。缺环境时标未执行，不擅自安装或补造结果。

## 2. Fisher 三原则与选型决策树

- **随机化（Randomization）**：随机分配处理组，在期望意义上平衡已知与未知混杂，是因果推断的基础。
- **真重复（Replication）**：必须在随机化施加的真实层级独立重复，严防**伪重复（Pseudoreplication）**（如 3 只小鼠各测 100 个细胞，处理施加在小鼠层，独立样本数是 `n=3` 而非 `n=300`；多任务测试题不能冒充独立随机种子）。
- **区组控制（Blocking）**：对已知干扰因子（批次、日期、站点、孔板位置、设备）分区组并在组内随机化，把干扰方差从误差项中剔除。

```text
你想回答什么问题？
├─ 比较少量预设条件（A vs B vs C）？
│  ├─ 独立单元 + 存在已知干扰因子（批次/日期/站点）→ 完全随机或随机区组设计（Randomized Block）
│  ├─ 同一单元可依次接受全部条件且可洗脱 → 交叉 / 重复测量设计（注意残留效应）
│  └─ 只能整组随机（医院/学校/集群）→ 整群随机设计（按群层级分析）
├─ 筛选大量因子（≥5 个）找关键主效应 → 部分析因（Fractional Factorial）或 Plackett-Burman
├─ 同时估计主效应与交互作用 → 完全 2^k 析因设计（Full Factorial）
├─ 存在曲率、寻找连续因子最优区间 → 响应面设计（Central Composite / Box-Behnken）
└─ 探索计算机仿真或连续超参空间 → 空间填充设计（Latin Hypercube）
```

深度参考手册：
- 随机化、区组、分层与对照：[references/randomization_and_blocking.md](references/randomization_and_blocking.md)
- 析因、部分析因、混杂别名结构与响应面：[references/factorial_and_doe.md](references/factorial_and_doe.md)
- 交叉、裂区、拉丁方、整群与嵌套设计（含伪重复详解）：[references/design_types.md](references/design_types.md)
- 序贯、成组序贯与自适应中期分析设计：[references/sequential_and_adaptive.md](references/sequential_and_adaptive.md)

## 3. 生成可复现排程脚本（带固定种子）

若需生成可归档重跑的分配表或 DOE 矩阵，可直接调用本技能自带的离线脚本（需本地已装 `numpy`/`pandas`/`pyDOE3`，缺失时如实降级）：
- 随机化与区组分配：[scripts/randomization.py](scripts/randomization.py)（提供 `simple_randomization`、`block_randomization`、`stratified_block_randomization`、`cluster_randomization`、`assign_factorial_runs`、`arm_balance`）
- 真实物理量纲 DOE 矩阵：[scripts/doe_designs.py](scripts/doe_designs.py)（提供 `full_factorial`、`two_level_factorial`、`fractional_factorial`、`plackett_burman`、`central_composite`、`box_behnken`、`latin_hypercube`）

## 4. 八大不可挽回的设计致命伤

1. **伪重复**：把同一实验单元的多次读数或子样本充当独立样本 `n`（须聚合到单元层或用混合效应模型）。
2. **干扰因子完全混杂**：如处理组周一测、对照组周二测，或批次与实验条件完全重合。
3. **无随机化或便利分组**：先到先分破坏可比性；必须按带种子随机表执行。
4. **缺同期对照**：缺少阳性/阴性或空白对照，无法剥离时间漂移与流程效应。
5. **计算实验预算不对等**：对比组与消融必须共享同一数据切分、同一评价口径与对等算力/调参预算。
6. **孔板/空间边缘效应**：随机化或区组化空间位置与运行次序，防漂移。
7. **忽略部分析因的别名（Aliasing）结构**：低分辨设计中主效应与交互作用混叠，不可轻断“无效应”。
8. **忽略曲率**：两水平析因无法检测内部极值，优化连续空间需用响应面设计。

## 5. 比较机制试验专项门控（Pre-Pilot Difficulty Calibration Gate，按需适用）

仅当本实验属于**比较机制试点（如记忆注入/自我进化/策略机制对比）**时，在锁定协议前强制执行以下门控；普通计算、经典统计或外部导入实验不适用时，在 `payload.protocol.calibration` 中写明 `required: false` 与 `notApplicableReason`：

1. **三组严格隔离**：按任务 ID 隔离三组——Calibration 只选难度，Dev 才可诊断和编译记忆，Holdout 只用于最终评分；隐藏检查绝不进入提示词或记忆编译。
2. **检查器校验与独立 A0 探针**：校准前先用 `sanity_check` 及已知正确解、扰动反例验证检查器；再做 2–4 个独立 A0 探针（从 2 个起步）。至少一个失败须可渲染、可诊断并能触发目标机制；全过则增加组合约束；全为语法/依赖/API 崩溃则先修复；两轮后仍无有效失败，停止并报告 `CALIBRATION_INCONCLUSIVE`。
3. **锁定门槛**：校准处于 `pending`、`redesign` 或 `inconclusive` 时**绝不调用 `werden_experiment_lock_protocol`**；仅 `pass` 后将 `objective` 与 `calibration`（`required`、`baseline`、`calibrationTaskIds`、`attempted`、`passed`、`actionableFailures`、`checkerValidated`、`holdoutIsolated`、`decision`、可用 `evidenceHash`）写入嵌套 `payload.protocol` 锁定。校准未通过时登记结果、交独立评委审计并冻结 `inconclusive`。
4. **预算、截断与复用记账**：`apiBudget.maxCalls/maxTokens` 合计覆盖校准、生成、反馈、编译与重试，下一次可能超限即停；生成脚本遇致命异常必须非零退出；大模型生成代码时设 `max_tokens >= 3000`（复杂视觉任务 `4096`），提取代码前检查 `finish_reason === 'length'`，命中记 `generation_truncated` 不算机制失败；仅当 `injectedEntryIds` 非空时才计一次记忆复用，非零版本号不算复用。
5. **标准收尾链路**：按 `sync_evidence → verify_claim → audit/verdict → freeze` 收尾（`werden_run_sync_evidence` → 结果表 → `werden_experiment_upsert_claim` → 独立评委 `werden_audit_submit_report` → `werden_object_freeze`）；证据链 `verified` 不自动升级为 `supported`，正式试验存在天花板或机制未触发时保留真实数据并冻结 `inconclusive`。
