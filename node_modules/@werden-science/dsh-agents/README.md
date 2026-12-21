# Managed research sessions

## Overview

`ctx.werdenAgents` binds each supervisor and specialist to a DSH session in the shared research root. A dispatch commits the node, binding and launch request before returning. Only the background consumer asks the host to admit the message. A report queues a separate steering message to the initiating supervisor.

The read-only `ctx.werdenCatalog` indexes packaged skill names, groups and descriptions. Selected skills use the native session registry and the official `skill` tool; no checkout, import approval or workspace copy is needed. Set `claudeExecutable` or `codexExecutable` to override executable resolution. External runtime probes require the mounted `subprocess` and `sandbox` services and report their own readiness.

### Internal topic intake

`ctx.werdenAgents.intake.start(runId)` consumes an already committed, separately authorized `ws.intake` task. Ordinary roster, session, dispatch and reporting APIs do not own this identity. Each task gets its own shared-root native `werden-topic-intake` Session and a fixed `werden:<runId>` inbox message containing no source text. Only successful, validated `werden_intake_submit_draft` moves the task to review. Source access, model selection, tool registration and the accepted turn are bound to that Session and revision; `werden_intake_search` returns short excerpts, `werden_intake_read` accepts issued IDs only. Both check the live grant and exact source version. A run may disclose at most 32,000 characters of source text, including repeated reads/excerpts (2,400 per complete part). Credentials, paths, hidden history, ordinary tools and the general research context are not task inputs.

### Linked topic sources in ordinary sessions

Ordinary Werden sessions get a read-only contributor `werden-topic-sources` (order 310). It exposes only the sources the user explicitly linked to the session's topic. Every call re-checks the topic link through `ws.intake.authorizePreview`, refuses an unlinked ID, and re-checks local history consent for session-kind sources. Results never include the private locator, an absolute path, or another topic's link; the per-turn index lists titles only and stays empty when nothing is linked. These tools are not registered for the internal intake identity, and reviewer presets stay restricted by the ordinary role policy.

Reading is layered so a long history does not have to be read end to end:

| 层 | 工具 | 一次调用 | 回答的问题 |
|---|---|---|---|
| L0 索引 | `werden_source_list` | 每项 1 行（含目录名） | 有哪些已关联来源 |
| L1 目录 | `werden_source_outline` | 每回合 1 行，最多 40 行 | 每个会话讲什么、共几回合 |
| L2 窗口 | `werden_source_read{mode:'tail'\|'head'\|'range', turns}` | 2–4k 字符 | 最近或指定回合的原文 |
| L3 全文 | `werden_source_read{pages:2..4, maxChars}` | ≤ 48k 字符 | 确实要通读 |

窗口读取会返回 `window { mode, from, to, of?, partial }`。`partial: true` 表示宿主的向后回溯没有读到会话开头，此时编号是**窗口相对**的、`of` 缺省，`head`/`range` 会以 `WINDOW_PARTIAL` 降级；越界请求裁到边界后以 `WINDOW_CLIPPED` 返回。默认参数（`mode:'all'`、`pages:1`、`maxChars:12000`）与之前的输出一致，多页只在显式要求时附 `budget`。`werden_source_outline` 对目录来源返回 `SOURCE_KIND_UNSUPPORTED`，不会假装成会话。
Pre-dispatch recovery resumes preparation. The `organizing` transition is written **before** inbox delivery; on restart the worker checks admission but never automatically replays this ambiguous interval. An interrupted turn, a missing provider/model, a timeout, or idle without a valid submission is not success. Revocation, cancellation and disposal close the tool registrations and cancel any outstanding turn. The user may need to explicitly authorize a new attempt. Native DSH may retain its own restricted Session history, including disclosed text; cancelling does not retract it. Ordinary supervisor turns receive a short dynamic summary of the current confirmed root and revision, never the selection or citation log.

Host evidence (both `0.2.2-rc.5` and `0.2.3-alpha.3`; see [H71–H72](../../../docs/architecture/dsh-host-contract.md)): `@deepseek-ai/dsh-agent/lib/types/runtime-types.d.ts:46–63,116–124,169–170,321–340` and `model-selection.js:81–92` expose `agent.model.select/current` and scoped `agent/pre-step` rejection. This avoids `dsh-api-session-controller/lib/types/commands.js:163–180` changing the global default. `dsh-agent-preset-registry/lib/types/index.d.ts:42–49` exposes `presetForSession` (the creation header alone may be stale). `dsh-tools/lib/types/index.d.ts:50–58,136` (alpha: `110–121,233`) exposes scoped `restrict` and the final execution `guard`: a zero inherited allowlist does not replace checks on local tools. A successful draft submission calls `exec.concludeTurn()` (`dsh-tools/lib/types/contracts.d.ts:240–247`, alpha: `256–263`), marking the native tool result terminal rather than requesting another model step.

## Model Experience

Only bound sessions receive the role prompt, domain-scoped skills, and scoped tools. Supervisor sessions get node, dispatch, follow-up, listing and cancellation tools; L1 coordinators additionally receive bounded same-topic dispatch/steer/stop/list tools. Dispatch admits only active native L2 children owned by that coordinator or legacy unparented subagents declared by that coordinator's own domain. The current hierarchy and opt-outs control new dispatches even when the session's instructions are pinned to an older revision; assigned specialists can report progress, blockers, completion or a question, and can read the full assignment when its card was truncated. A question, completion, blocker or failure steers a report card back to the initiating parent session. Ordinary progress updates the run state and does not wake the parent. The first message on a specialist session is a task card; later instructions steer into that same session. A disabled domain rejects new assignments and is automatically omitted from supervisor/coordinator rosters.

Shared read-only retrieval is available to every managed session, not only to literature readers: local library, material, figure, text and experiment reads plus external bibliographic search. The literature plugin still registers those tools, so disabling it withdraws them everywhere; their policy owner stays `werden-literature`, so a capability override still restricts or denies them. Import, download, parse and survey writes remain literature-session only. Independent reviewer roles (`werden-ideation-referee`, `werden-audit-referee`) keep read-only tools and their own review submission tool on `allow`, require explicit researcher confirmation (`ask`) for non-read host tools such as `write`, `terminal_send`, and `web_search`, and keep domain write tools (such as `werden_object_write_file` and `werden_idea_commit_winners`) strictly `deny`.

`delegate_agent` returns a durable run ID. Native members use the same session dispatch queue. External runs capture the selected member revision and wait for an owner approval bound to that run and object. The run record, token counts (when reported), and relay to the initiating supervisor survive service restarts. A restart interrupts outstanding external approvals and processes. Re-submit and approve a new run to retry. Each external run retains its last two 256 KiB log segments. Credential fields are redacted and stderr is replaced by a diagnostic marker.

`experimentalExternalChat` defaults to false. When enabled, direct external sessions use managed stdio with a complete host read-only sandbox. Claude uses bidirectional `stream-json`; Codex uses the app-server protocol. User and assistant text and the external continuation ID live in workspace storage. Cancel and plugin disposal terminate the managed process. Login and sandbox errors surface before a new conversation opens.

An active, native, managed session also discovers workspace skills from `pathFor('skillsRoot')`, using one `<name>/SKILL.md` per skill. The native `skill` tool loads the body on demand. The provider accepts matching kebab-case folder and frontmatter names, a short description, and a UTF-8 body of at most 64 KiB including frontmatter. Frontmatter uses single-line fields. It supports `name`, `description`, `license`, `version`, `when-to-use`, `disable-model-invocation`, and `user-invocable`. Unsafe, malformed, and unreadable files are skipped. The provider watches the workspace skill directory so creation, edits, and rollback are reflected in open sessions. Closing or archiving a managed session, or unloading the plugin, removes its provider. A plain DSH session keeps its own discovery sources.

With DSH rc.5, the closest scope wins a name collision. Within the same scope, ranks sort ascending, so a runtime entry (250) takes precedence over a workspace skill (400), which in turn takes precedence over a packaged provider candidate (600). Workspace skill bodies are instructions and should come from a trusted source.

### Managed object tools

Generic document edits and restores compare the shared `protectedObjectState` projection on both sides. The owner detail API applies the same decision boundary; it does not replace native approvals or managed session checks. Generic writes recheck the real primary placement inside the object writer. Existing manuscript sources, evidence, signed or pending changes, survey publication and report layout have dedicated producers. The native default approval set now includes survey-gap and experiment-report tools. Authorizing a tool is not a signature on a research decision. An `ObjectDecisions` handler is registered only by the active domain, never exposed as a model approval tool; an interrupted operation without a matching object receipt is not automatically replayed.

Bound sessions can `list`, `inspect` and `read_file` against their topic placements. Production sessions also get `create`, `write_file`, `link`, `freeze` and `rollback` (all names prefixed `werden_object_`). Reads of binary files return Base64; writes and version changes require the observed draft revision. Creation checks the entire requested initialization before reserving an object. The create card references the live object; it is not a milestone until frozen. Freezing records the actual host turn and defaults to approval, as does rollback.

Only the supervisor can explicitly list cross-topic summaries or share a locally owned object into another topic. Knowing a foreign UUID, or seeing a ghost on the canvas, does not authorize opening the object. A mounted shared object is a live reference, not a copy. Generic operations cannot sign off Idea winners, submit referee findings, amend locked protocols, or overwrite citation-audited survey reports. For these use dedicated domain tools; a rollback cannot resurrect or erase protected decisions either.

### Topic continuity

`continuity` contributes the current topic's short background, phase, latest confirmed change, pending/review flags, blockers and suggested next step. An active top-level supervisor may call `werden_continuity_read` to inspect recent reviews and their available version references, then use `werden_continuity_propose` with those references, source sequences and an idempotency key. The result is a candidate, **not** approval. Only the owner can resolve it outside model tools. Absent or lagging projections are marked degraded. Neither tool accepts a topic or session selector. Specialist/child sessions get the phase only; unrelated sessions get neither tools nor continuity context.

The supervisor reads the cached background (falling back to the topic summary), labels spoken background `provisional`, and separates unresolved clues from confirmed changes. Explain the goal and reason for a change on resumption; do not recite the whole brief every turn. `werden_continuity_read` provides up to ten unprocessed clues and minimal source pointers. A clue's `sourceSeq` is **not** version evidence. Linking it via optional `clueId` in a proposal still requires `sourceSeqs` and `refs` from `sources`. For an explicit dismissal use `werden_continuity_dismiss` with `clueId` and `expectedRevision`; this neither approves a proposal nor alters prior decisions. A missing cache, extraction failure or unavailable store is reported without injecting internal errors or replaying conversation text.

#### KV Cache effect

The dynamic brief is capped at 1,200 UTF-16 units. It reads the local topic summary and a bounded set of review records, without transcript replay, new model calls or a full project snapshot. Full records and available references are queried only on demand.

Scoped role instructions and tool lists change the model-visible prefix only for managed sessions; ordinary sessions keep their usual tools.

## Known Limitations and Deferred Work

External chat currently accepts text only. Write approvals, external delegation via the interactive driver, and feature fallback for older CLI versions are deferred. A CLI may need to write its own conversation history to resume. If the host's read-only sandbox blocks that, the turn fails and the stored transcript remains available. Protocol fixtures verify the wire behavior independently of production CLI and sandbox compatibility.

The dispatch test covers admission and relay with a substitute session controller. It is not evidence of model-driven routing, automatic idle reports, OS-level file confinement or complete preset activation on the target host. It also does not show that `inject` leaves a real host session idle. Ambiguous delivery is not silently repeated.
