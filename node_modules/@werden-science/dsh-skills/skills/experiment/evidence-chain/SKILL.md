---
name: evidence-chain
description: 实验结果交给图表、论文或审计前，为每条主张登记可重跑的 L1→L2→L3 链、结果文件及证据强度上限。
---

# 从原始运行到可引用的主张

1. **L1 原始事实**：给每次运行独立 runId，保留数据版本、参数、独立重复单位、环境/提交、原始产物 SHA-256。失败与失效运行保留原因，不参与有效汇总。为同一主张对有序的来源标识与摘要生成可重算的组合哈希；记录计算顺序。
2. **L2 加工事实**：用版本化脚本从 L1 唯一生成 `draft/results/*.csv`、`.parquet` 或 `.json`，不要手填表格。登记 `RES-*`、相对路径、列名/单位/角色、行数、来源 runIds、脚本路径/哈希、`l1InputHash`、产物 SHA-256。重读产物，以同参数重跑并核对精度、单位、舍入和缺失值。表和图均引用同一 RES，不另造 Markdown 数字真身。
3. **纸本例外**：仅在无电子导出时使用 `manual_lab_log`；保留原始记录本扫描件、研究者核对签字及时间，逐条对应录入值。无签字或已有电子数据却手填，记 `manual_unbacked`，阻断签收。原始数据、配置或提交变动先重新核算 L1；哈希不符即 `STALE_AFTER_RERUN`，通知引用的 figure/manuscript，重新生成 L2 并审查后才解除。
4. **L3 主张句**：逐条建立 `CLM-* → runIds/L1 → RES 表/行/列及脚本 → 陈述、条件、强度`。记录 `settingsCount` 与 `replicatesCount`（独立种子、试次等，不把同一样本的重复读数当独立）。加载共享技能 `evidence-discipline`，按其「Claim 强度」8 级阶梯从实际证据推导 `computedMaxLevel`，对照 `claimedLevel` 与动词，越级记 `OVERCLAIM` 并给受限改写。没有有效链的数字不可进入正文。
5. **移交**：报告 supported / falsified / inconclusive 或复现差距；触及 Kill Criterion 把失败证据回传 idea/protocol。独立 `werden-audit-referee` 核实后再报 verified。需说明参数、敏感性、排除与替代决策时，取[原分析留痕方法](resources/analysis-report/METHOD.md)；旧报告骨架仅作说明，真值始终是上述结构化产物。
