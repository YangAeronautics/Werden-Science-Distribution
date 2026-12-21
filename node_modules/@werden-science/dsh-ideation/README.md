# @werden-science/dsh-ideation

独立可启停的构想漏斗插件：发散候选、独立盲审与对抗迭代、研究者签字及多胜出裂变。

## Overview

`@werden-science/dsh-ideation` 提供一个具备明确角色边界的科研构想漏斗：候选发散、盲审评分、Steel-man/Attack 对抗迭代，以及研究者确认后的胜出构想提交。所有状态保存在工作区的结构化 `idea.json` 中，并使用草稿修订号避免覆盖并发更新。

## Model Experience

`werden-ideation` 先产出 10–20 个可证伪的 if…then 候选，再由独立 `werden-ideation-referee` 评估 L0、FINER、L2 先例差异与 L1 重要性线索。插件服务端计算分数及黑马保送、拒绝不合规轮次；作者逐轮回应攻击后，可向研究者提交一个或多个具有完整假设契约的胜出建议。签字前草稿仍保持迭代状态。

## 角色边界

- `werden-ideation`：只写发散候选、回应审稿攻击、提请研究者确认胜出项；不能通过布尔值代签。
- `werden-ideation-referee`：只能提交盲审评分卡或 Steel-man/Attack 轮次；由 Agents 角色策略独占审稿工具。
- commit 执行前宿主可要求审批；工具自身不绕过宿主审批策略。

## 五个工具

1. `werden_idea_upsert_candidates`：首次调用提供 `goal` 与 10–20 项 `candidates`，之后在攻击轮次提供 `candidateId`、`round`、`revisionResponse`。
2. `werden_idea_referee_submit`：提供 `scorecards` 或 `iteration`。服务端核算 FINER 平均/最低分、L0/L2 熔断和黑马保送。
3. `werden_idea_commit_winners`：提交未签字的 `winners`（不提供 `confirmedByUser` 或仅传 `false`，也不得代填 `criteriaConfirmed: true`）。宿主准许运行后，研究者仍须在对话中单次确认；只有原生会话、活跃主挂载、原摘要与修订仍有效时才写入 L1 签字（若提案已含完整验证标准则一并锁定）。`splitIntoSeparateObjects: true` 在摘要中单列第二项起各胜出者名称与建点数；签字后向画布批量登记去重的 `create_object` 建议。不自动建点、不复制签字或预写连线。
4. `werden_idea_draft_criteria`：为已签字构想起草或修订验证标准（`dataset`、`metric`、`method`），每次写入自动将 `criteriaConfirmed` 置为 `false`，确保改动后必须重新确认。
5. `werden_idea_confirm_criteria`：将当前已签字构想的完整验证标准提交至 `ObjectDecisions`（`idea-criteria`）供研究者在对话中单次确认锁定；未锁定验证标准的构想不得派发实验。

所有写入都需 `expectedDraftRevision`，以避免覆盖并发更新；工具仅允许已绑定角色修改本课题活跃 idea。结构化文档遵循 contracts 中的 IdeaDocument codec。

#### KV Cache effect

仅负责构想的已绑定会话获得提交建议的提示和工具；确认详情通过专属决定记录读取，不注入普通会话前缀。

## Known Limitations and Deferred Work

- L2 查新由独立审稿角色提交检索核验结果与先例差异轴；本插件不直接执行外部文献检索，也不替代人工确认其真实性。
- 签字只原子提交原构想。额外建点建议是单独的画布事务；采纳后只生成空白对象，原签字和审查保留在来源对象中。
- 若签字已落盘而建点建议未提交，核对画布后可在原会话、相同已签修订显式调用同一工具，传 `resumeSplitDecisionId`、`winners: []`、`splitIntoSeparateObjects: true`。再次核实宿主许可和签字收据，确定性提案 ID 保证已有或已拒绝项不会重新打开；不会代用户重试。
