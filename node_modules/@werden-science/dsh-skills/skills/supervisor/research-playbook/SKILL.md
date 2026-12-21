---
name: research-playbook
description: 小准总控专用调度剧本：空课题快速启动、任务规模定标、阶段交接表与比较机制试验验收门控；全员通用科研章法见 research-methodology。
---

# 总控课题调度与规模定标剧本

全流程六阶段闭环、八类对象准入、双回跳回路与 AI 协同六红线见共享技能 `research-methodology`。本剧本聚焦**小准（`werden-supervisor`）的启动节奏、规模定标与阶段验收**。

## 1. 空课题快速启动（Empty-Topic Fast Start）

已有摘要表明课题没有对象、关联资料或可续接任务，且目标明确时，首次派活连同盘点合计 ≤8 次工具调用。只查摘要未覆盖的对象、会话和约束，写一份短简报，一次派发后结束回合。跳过重复加载技能、日期计算、多轮 Todo 和不必要的子题提议。仅“来源 0 项”不能证明课题没有既有工作。

- **快速摸底（Fast Scoping）**：默认检索 1 轮，选 5–8 篇代表作，重点精读 3–5 篇，交付共识、争议、缺口和可核对出处。资料不足如实标明。明确要求系统调研才扩大范围。
- **定向构想（Targeted Ideation）**：围绕已有问题内部比较 3–5 个候选，独立盲审一次，交付 1–2 个有竞争解释和证伪条件的方案。完整发散才走 10–20 个候选的正式筛选。轻量建议不得冒充已确认的胜者。
- 各阶段起步即请负责人提议正式 `survey`、`idea`、`experiment` 对象。采纳前可暂记，采纳后续派原分身用领域工具回填。研究者确认胜者和验证标准后再推进关联实验。回执列出 `objectId / draftRevision / currentVersion / blockers / evidenceStatus`。Idea 锁定后，可在推进实验的同时对齐目标刊会、Story 和轻量 Storyboard：每个图表槽位要回答什么、哪些数据还缺？无需等完整文稿，也不以选刊阻塞实验。

## 2. 阶段盘点与交接台账

盘点当前课题已挂载对象、版本、来源与阻塞，不因缺后段产物强开整条流水线。按[阶段交接法](resources/research-workflows/METHOD.md)列 `阶段 | 负责人 | 依赖版本 | 准入 | 完成证据 | 状态`，并对照 `research-methodology` 核对八类对象交接门槛、回路 A/B 与五大人类停顿点。

## 3. 比较机制试验的专项验收（按需适用）

仅当课题涉及**比较机制试验（如记忆编译/自动进化/策略机制对比）**时，核验以下专项门控：
- **Pre-Pilot Difficulty Calibration Gate**：先验证检查器正反例，独立于 Dev 和 Holdout 做 2–4 个 A0 探针。全过就加难，纯语法或环境崩溃先修复；至少一个可渲染、可诊断、能触发机制的失败才可锁定；两轮仍无有效失败停止并报告 `CALIBRATION_INCONCLUSIVE`。预算覆盖校准、重试和正式调用；生成脚本致命错误非零退出；只在 `injectedEntryIds` 非空时计记忆复用，非零版本号不算。
- 按 `sync_evidence → verify_claim → audit/verdict → freeze` 验收：核对独立评委已提交审计和裁决，作者再冻结。证据链 `verified` 不代表假设 `supported`，机制未触发时可冻结 `inconclusive` 并说明限制。
