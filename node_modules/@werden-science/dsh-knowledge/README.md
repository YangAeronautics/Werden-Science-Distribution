# @werden-science/dsh-knowledge

## Overview

Independently switchable local domain knowledge for Werden research sessions. It condenses parsed papers into three layers stored in the science workspace database: one contribution card per paper parse, research threads per topic, and living domain insights (`method`, `taste`, `dead_end`, `anomaly`, `tension`) with two-way evidence. The library and results stay in the workspace. Model calls send selected excerpts and cards to the configured DSH model provider, which may be remote.

- **Ingest stage.** The literature queue runs an optional `condensing` stage after embedding. This plugin provides `werdenKnowledgeIngest`: a weak-model call extracts the paper's card, bound to immutable anchors. When the queue goes idle and a topic has at least `distillThreshold` new cards, a strong-model call distills threads and insights, then a weak-model pass searches the local library for counter-evidence.
- **Model calls.** Background calls use the host `ctx.llm` directly (host contract H63), without creating DSH sessions. Weak calls use the least reasoning effort unless the user picked one. Model choice: the per-tier preference, then (weak only) the strong preference, then the host default from `modelCatalog()` (H52). The plugin executes the route's captured retry policy itself, bounded by `maxAttempts`.
- **Session context.** Registers the `werden-knowledge` context contributor with `dsh-agents`. Werden sessions receive a per-turn index and five tools; ordinary DSH sessions receive nothing.
- **Service.** Provides `werdenKnowledge` for the Bridge (`knowledge/*` routes): summary, insight list and detail, human review, and manual distill.

Config: `enabled` (default `true`), `distillThreshold` (3), `distillDelayMs` (4000), `maxChecksPerRound` (6), `maxAttempts` (3). User switches live in workspace preferences: `domainKnowledgeAutoExtract` and `domainKnowledgeDefaultInChat` (both on when unset), `knowledgeWeakModel`, `knowledgeStrongModel` (`null` follows the host). Each session can override the default through `sessions/:id/context-options` or the composer's prompt flag.

Manual distillation accepts one pending card; only automatic scheduling requires the configured threshold. A one-paper prompt asks for no more than two findings scoped to that paper, not cross-paper consensus. Missing, truncated or unusable output degrades the round without consuming pending cards or replacing threads. A valid repeated finding can still merge evidence without creating another draft. After a successful write, an error in the counter-check does not roll back the saved drafts: the degraded receipt keeps the actual creation count. The last failed round's reason remains visible after plugin reload.

Disable the `werden-knowledge` bundle row to remove all of this; papers then finish ingest with `condenseStatus: 'skipped'` and the workbench keeps working.

## Model Experience

When the session's switch is on, a context entry `werden:contrib:werden-knowledge` (order 320, not interpolated) is rendered each turn:

```text
## 领域知识索引（本地 12 篇贡献卡 · 5 条洞察 · 1 条死胡同）
使用纪律：以下是从本地文献浓缩出的二手索引，不是原文。引用具体数值、公式或原话前，先用 werden_knowledge_inspect 展开并回查 anchorId 对应原文；有争议（disputed）或待复核（needs_review）的条目只能作为线索。
- [3f2a9c1e | 死胡同 | reviewed | +2/-0 | 本课题] 20 步以下加大引导系数无效（复活条件：步数蒸馏成熟后）
- [8b0d44a7 | 方法 | draft | +3/-1 | 通用] 无分类器引导在高步数下稳定提升保真度（采样步数不少于 50）
研究脉络 2 条：引导强度、少步采样。用 werden_knowledge_threads 查看趋势与异常。
```

The index never exceeds 1,600 estimated tokens and is the empty string when the topic has no insights or threads. Tools, whose topic always comes from the session binding:

| Tool | Purpose |
| --- | --- |
| `werden_knowledge_search` | Search insights (topic plus general, or all) and contribution cards |
| `werden_knowledge_inspect` | Expand an insight (full ID or 8-character prefix) or card, with evidence, anchor pages and precision |
| `werden_knowledge_threads` | Read the topic's research threads and trend notes |
| `werden_knowledge_record_dead_end` | Record a failed local experiment as a `dead_end` insight, or as counter-evidence on an existing one |
| `werden_knowledge_distill` | Start a topic distill in the background and return its status immediately |

When the switch is off, the context renders empty and these tools return `CONTEXT_FEATURE_DISABLED` with instructions to re-enable the composer switch.

#### KV Cache effect

The index is a dynamic `context` entry, not a system-prefix `section`, so stable prompt prefixes stay reusable. Its text changes only when insights, threads or the session switch change. Registering the five tools changes the tool list once when the plugin mounts or the session is decorated.

## Known Limitations and Deferred Work

- Token budgets use a conservative local estimate (CJK characters count as one token, other text as one per four characters), not the host tokenizer.
- Counter-evidence search is local keyword search over materials and cards, optionally re-ranked by the R1 vector tier. The searched scope is recorded in `counterEvidenceStatus.scope` (long query labels are abbreviated there, not in the searches themselves); "none in scope" never claims that no counter-example exists.
- Cards read at most a 24,000-character excerpt of each parse and report `readDepth` honestly. Distill considers up to 24 cards per round, undistilled ones first.
- [Real-host public PDF acceptance](../../../docs/agents/science-host-smoke.md) requires explicit upload consent and dedicated test credentials. It checks automatic ingestion, distillation, source quotes and semantic recall. The offline scripted smoke does not cover live model behavior or establish scientific validity.
- The composer chip and the settings card are delivered through Agent-UI and `ui:sync`; until that lock lands, the Bridge routes are the only user-facing surface.
