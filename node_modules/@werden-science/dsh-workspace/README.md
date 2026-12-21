# @werden-science/dsh-workspace

## Overview

Question canvas snapshots include only the requested topic’s placement, with its own role, position and revision. Global snapshots do not appropriate a particular placement.

Core Host service (`ctx.werdenWorkspace`) owning the **single unified user science data directory** (`dataRoot`), the **Unified Research Canvas Directed Graph** (`TopicRecord`, `CanvasNode`, `CanvasEdge`, and session-to-topic bindings), and the **Tier 1 working-document store** (`working/`, `werden:doc/<id>`). Replaces the legacy one-folder-per-topic layout so literature PDFs, MinerU parses, and cross-topic inspirations share one deduplicated workspace.

Profile `revision` and `updatedAt` are owned by the store. A legacy profile receives revision 1 on its next write; a caller cannot set either field. The dedicated `contributionRuns(limit)` read looks ahead by one row, caps the receipt window at 5,000 runs and leaves the ordinary 500-row history limit unchanged.

## Model Experience

None, as `@werden-science/dsh-workspace` provides Host-side workspace layout and graph state seams without injecting direct prompt text or tool schemas.

#### KV Cache effect

Preserves existing reusable prompt prefixes.

## Known Limitations and Deferred Work

Facts live in `.werden/werden.db` (Node `node:sqlite`, WAL, full synchronous commits). A separate SQLite writer lease prevents two service instances from running recovery on the same root; OS process exit releases it. Reopening an older database makes a consistent snapshot at `.werden/werden.db.v<old>.backup` (v1 keeps `.backup`) before migration; opening a database newer than this build fails with `UNSUPPORTED_SCHEMA`. This is a local backup, not off-device disaster recovery. Schema v9 adds `working_docs` and `working_docs_fts` on top of the v8 graph/topic layout; the graph migration itself is pinned at v8, so an existing v8 root only gains the new tables and never replays the object/topic migration. The trigram index needs SQLite FTS5, and search degrades to substring matching with an explicit reason when it is unavailable.

`transaction` callbacks must be synchronous. Fact changes, queued effects, and cursor-ordered events commit together; `afterCommit` notifications are not emitted on rollback. The engine claims eligible pending effects before host delivery. A crash while dispatching becomes `needs-confirmation`, not an automatic second delivery. A known non-delivery can return to `pending` with capped exponential backoff. Enqueue keys identify immutable input, not just a human-readable task title.

Management calls operate on typed records, not SQL handles. Pass the last observed `revision` to graph edits, binding rename/archive, and custom preset revisions. New records start at 1 (legacy unversioned records compare as 0); stale writes fail without changing history. Topic/node archive hides descendants from normal queries and prevents new bindings and object writes in that scope. `snapshot(topicId, true)`, `listBindings(true)` and `listCustomPresets(true)` include historical records. Archived session IDs cannot be rebound. Schema v3 replaces the supervisor uniqueness indexes to allow a replacement only after archive, backing up a v2 database to `.werden/werden.db.v2.backup` without replacing the v1 backup.

`ctx.werdenObjects.list(topicId?, includeArchived?)` enumerates committed references. `inspect(id)` returns the topic and optional node, draft revision, published version numbers and draft/asset filenames, not file contents, host paths or database handles. Archive never deletes the published versions. Changing a preset here changes the durable declaration, not the host's already-registered preset or running conversations.

### Working documents (Tier 1)

`ctx.werdenWorkspace.workingDocs` stores process material separately from formal Objects. Metadata (`WorkingDocMeta`) lives in `working_docs` (schema v9), the body lives in `working/<topicId>/<docId>/<filename>`, and `werden:doc/<docId>` is the resource address. `create/read/list/search/update/registerFile` all scope by topic; a cross-topic read raises `DOC_SCOPE_DENIED`. `state` documents are limited to 60 lines and keep one active sheet per `topicId` + `scope`; overwriting a state sheet archives the previous one in the same transaction. Writes are optimistic-locked by `revision` and emit `working-doc-created` / `working-doc-updated` events. Text bodies are capped at 2 MiB, registered files at 64 MiB; both reject symlinks, multi-link files and secret-like content. `registerFile` copies (never links) a data-root-relative file into `working/`. Search uses the trigram FTS index for terms of at least three characters and substring matching otherwise; an unavailable FTS index returns `degraded: true` with a reason. `readWorkingDoc(docId)` returns a document plus its full body for the bridge resource route.

### Versioned object files

`writeDraft` and `writeAsset` accept portable relative paths of up to four components (including the filename). File listings recurse but omit links; freezing rejects trees containing links or unsafe names. `readBytes(id, path, version?)` preserves binary draft/snapshot data. Attachments are not copied into versions.

`writeStructuredDoc(id, kind, doc, revision, provenance?)` validates the six supported canonical documents. Direct `writeDraft` to the canonical filename uses the same validation. A single replayable intent publishes both the source and its derived shell summary; failed validation or a conflicting revision changes neither. Rollback creates a fresh milestone, restoring the selected draft, summary, and input baselines. `updateBody` cannot override the summary of an existing canonical document.

`computeUpstreamStale(id, { topicId?, maxDepth? })` walks active incoming object edges up to three hops (default three) and compares each hop with the baseline recorded in the downstream shell or edge stamp. Direct changes keep `untracked`, `version_changed`, or `content_changed`; deeper changes report `upstream_stale`. Every reason carries its hop `depth` and object-id `path`, while `edgeId` is the first edge from the inspected object so a topic-scoped caller can filter a whole path. Traversal skips cycles, clamps `maxDepth` to 1..3, and with `topicId` ignores cross-topic edges and objects not placed on that topic. This tracks dependency baselines, not claim-level scientific evidence.

### Single-source object details

`ctx.werdenObjects.readDetail(id, { topicId, kind }, version?, signal?)` checks the active placement, object type, shell and version inside the object queue. A positive version reads only its immutable directory, including its own summary and conversation provenance. Default reads prefer the current draft, then a frozen snapshot, then assets. Surveys never use drafts or attachments: only a frozen `report.md` and its own validated `survey.json` are eligible. A default figure never falls back to an old rendering. A missing snapshot cannot borrow current content.

The service validates six canonical documents, resolves immutable citation anchors and reports topic-scoped upstream changes only for current drafts. It returns at most eight preview files (4 MiB aggregate, 2 MiB per text file); oversized, unreadable and unsupported files are reported rather than silently treated as successful previews. Current bundled dataset samples require a matching full attachment manifest. Manuscripts, decks and patents can also show a current-revision PDF, explicitly labelled `assets/…`; only draft files are frozen. Historical snapshots never substitute current attachments. Preview keys belong to the response, not to the workspace file reader. External storage pointers are not dereferenced.

`applyDetailAction` rechecks the same capabilities in the serialized write, including the primary placement, protected domain state and `expectedRevision`. Recovery restores the historical provenance or clears it if none was recorded. A restored snapshot becomes a new version without modifying the original. Figure-studio writes supply an additional topic guard at the same queue boundary.

### Scoped previews, report sources and reviewed changes

`readDetailPreview(id, scope, {snapshotKey,fileId,version?}, signal?)` reselects the same source and active role in the writer queue. Each file identifier is bound to this process, topic, object, selected snapshot and file metadata. It is not a disk path or an authorization token. Reopening the service invalidates old keys. The normal 8-file / 4 MiB bound on inline bytes remains; one additional file can be requested (UTF-8 up to 2 MiB, PNG/JPEG/WebP or PDF up to 8 MiB). A manifest mismatch or unreadable type is never a verified result. The read path downgrades obsolete cached dataset `pass` values if the scan cannot be checked against the same index and storage manifest. No migration writes occur on ordinary reads.

Experiment report layouts live in the draft and freeze with it. The ordinary file list, export and generic tools never publish `report-layout.json` as a result table. Captured evidence stays in its source object's hidden `.report-sources` area, not its assets, and is never garbage-collected merely because an edit was cancelled. Generic restoration cannot replace a signed reference set. Authorization, revision, source bytes and decision digests are rechecked before publishing.

A reviewed manuscript change validates exact section contents, offsets, immutable suggestions and a synchronous decision guard, then stages a complete draft. One recovery intent switches the directory and document together and advances the draft once; the original is retained until its replacement is durable. `decisionStamp` is internal recovery evidence, not a model- or preview-visible field. Before downgrading, stop writes and preserve the database, manifest and object tree together; a database-only backup is not a safe rollback for these files.

### Material ingest queue

`ws.materialIngest.enqueue({sourceId, sourceKind, blobSha256, fileExt, byteSize, title})` registers the source and job in one transaction. Enqueuing the same content preserves progress, including failure state. Replacing its digest clears the old parse pointer and creates a fresh job. `getSource(sourceId)` returns the current metadata and `list()` returns jobs in priority and FIFO order.

`claim()` reserves one active stage across the queue. Pass its `sourceSha256` as the last argument to `stageDone`, `fail`, and `release` to ignore callbacks for replaced content. A completed stage saves its checkpoint. A release or workspace restart makes the unfinished stage eligible again. `setPaused(true)` persists across restarts and stops further claims. The worker can release active work after cancellation. `retry(sourceId?)` resumes failed or degraded jobs from their checkpoints. `prioritize(sourceId)` moves a waiting job to the front. `requeueEmbedding()` returns the number of derived terminal jobs scheduled for fresh vectors and keeps their parse and derive checkpoints.

For Markdown and image uploads, `saveUploadSegments(sourceId, expectedSha, segments)` atomically replaces segments for the current digest. `uploadSegments(sourceId)` returns current segments ordered by original byte offset. Text uses UTF-8 byte ranges `[start,end)`. An image spans `[0,byteSize)`. IDs and anchor IDs remain stable across retries for the same source, digest, modality and range.

State changes and `ingest-updated` events share the workspace transaction and notification cursor. Both tables use additive initialization within the existing database version.

### Agent revision API

Use `const agents = ctx.werdenWorkspace.agents`. Methods are synchronous and participate in the enclosing `workspace.transaction`. `WerdenAgentSpec` and the returned `AgentRevision` come from `@werden-science/dsh-contracts`.

| Operation | Method | Result |
| --- | --- | --- |
| Directory | `list(includeArchived = false)` | Latest revision per member |
| Look up | `get(id, revision?)` | Current or specified immutable revision, including archived members, or `undefined` |
| Placement | `getHierarchy(id)` / `getHierarchyFor(spec)` | Effective parent, depth and visibility using current ancestors. The ID lookup omits missing and archived members. |
| Create or edit | `save(spec, expectedRevision)` | Use `0` to create, or the displayed revision to update. Stale edits throw `VERSION_CONFLICT`. |
| Clone | `clone(sourceId, newId, name)` | Independent custom member starting at revision 1 |
| Restore defaults | `resetBuiltin(id, expectedRevision)` | New revision from the bundled template |
| Archive | `archive(id, expectedRevision)` | Custom or external member removed from default listing. History remains accessible. |
| Export | `exportMarkdown(id, revision?)` | YAML frontmatter and full prompt body as a string |

The supervisor is L0; non-supervisor members without a parent, or with the supervisor as parent, are L1. An L1 member can own an L2 child. L2 is normalized to `subagent` / `roster-only` and cannot declare any child dispatch configuration. A write that would introduce a missing/archived parent, cycle or L3 is rejected; both `archive` and legacy `archiveCustomPreset` reject an active parent with `HAS_ACTIVE_CHILDREN`. Built-ins stay DSH-native and the two math subagents stay under `werden-math`. Startup appends repair revisions for old built-in heads, retaining user edits and leaving historical pins unchanged. A clone retains placement but does not inherit dispatch lists or clone descendants.

`bindSession` fixes `agentRevision` and `runtime` at admission and records `updatedAt`. `noteSessionActivity` moves that stamp forward when later activity is at least one second newer, without bumping `revision` or appending an event. Rename and activation refresh it too. Older bindings omit the field, and the home card then says `暂无活动`.

The home card title starts as the preset name (`titleOrigin: 'preset'`). When the host title service accepts a `session/title` event — the built-in first-message fallback, or the configured LLM title provider — `adoptHostTitle` copies that string onto the binding and emits `session-retitled`. A Werden rename, or a host title whose source is `user`, sets `titleOrigin: 'user'` and later automatic titles do not replace it. Cold sessions are not opened to hunt for a title. New L2 bindings require a same-topic session of the declared parent; unparented legacy domain subagents still use the orchestrator’s registered allowlist. Resolve the pinned definition with `agents.get(binding.presetId, binding.agentRevision)`. Saving, restoring, or archiving leaves existing bindings intact. Schema v4 snapshots the old database before migration (`.v3.backup` for v3). Migration replays the legacy preset and binding events in order. When the admission event is missing, it pins the surviving declaration at migration time. Old bindings whose preset has no surviving declaration have no reconstructible pin.

The SQLite history is authoritative. Latest custom members and built-in overrides are published as `.werden/agents/<id>.md` after the outermost commit. Reset and archive remove the active projection. Publication failures produce an `agent-projection-failed` event, and startup reconstructs current files. Use the API to edit or restore members. Direct filesystem edits are replaced on startup.

The database requires a local filesystem with working SQLite locking and a Node build that provides `node:sqlite`. DSH-native session history and model messages remain with the host.

### External direct chat

`ctx.werdenWorkspace.externalChat` stores plain user and assistant text for admitted, unparented Claude Code and Codex session bindings. Use the binding's pinned runtime and agent revision. The store does not invoke either the external runner or DSH. It accepts no tool events, credential fields, or provider error payloads.

- `get(sessionId, includeArchived = false)` returns the latest 32 turns in generation order and the provider session ID once assigned. A new eligible binding returns an empty transcript. Unknown, pending, native, and delegated bindings return `undefined`. Pass `true` to read archived session or topic history when authorized.
- `begin(sessionId, userText)` records the prompt and returns a `{ sessionId, generation, token }` fence. Empty prompts and prompts over 16 KiB of UTF-8 fail with `INVALID_EXTERNAL_CHAT_TEXT`. A second concurrent turn fails with `EXTERNAL_CHAT_BUSY`.
- `assignProviderSession(fence, providerSessionId)` writes the provider's opaque identifier once for the lifetime of the binding. Repeating the same ID is safe. Replacing it fails with `PROVIDER_SESSION_CONFLICT`.
- `appendAssistant(fence, delta)` appends assistant text up to 64 KiB of UTF-8 per turn. Once the limit cuts off text, the store keeps the intact prefix and sets `assistantTruncated`. Callers should batch streamed deltas to limit commits and notification frequency.
- `finish(fence, { status })` records `completed`, `failed`, or `cancelled`. Fenced mutations return `false` for late or mismatched callbacks. Archiving the binding or its topic cancels an in-flight turn. Reopening the database marks leftover running turns `interrupted`, retaining partial text and any provider ID and leaving retries to the caller.

The transcript table is initialized and recovered transactionally under the writer lease without increasing the database schema version. Transcript changes publish a durable `external-chat-updated` event containing only `sessionId` after commit. The store exposes no turn tokens on reads or events.

### Continuity capture and review boundaries

`werdenWorkspace.continuityCapture` is a derived cache in the workspace SQLite database. The bridge advances a global durable `events` cursor after processing each page. A candidate requires a bound, active supervisor session and the exact `turn/end` pointer (`sessionId`, `hostSeq`, `sourceSeq`). Replayed turns cannot recreate a dismissed or linked clue. Persist only a one-line summary (320 characters), safe reason code and identifiers, never the extraction prompt or turn transcript. Dismissal and linkage clear the summary. The ID is not evidence: `continuityReview.propose({ ..., clueId })` still requires current, independently verified versions and owner approval. Failed proposals leave the clue open.

`backgroundInput` is available only on a cache miss or definition/confirmed decision change. `saveBackground` rechecks the fingerprint before saving a maximum 800-character digest. Without a project summary, an explicit oral introduction may seed a provisional digest, not an approved goal. Reads are topic-scoped, perform no model calls, and expose `degraded`/`reason`. Reopening a topic never authorizes its sibling sessions or grants agent approval privileges.

## 课题导入和共享工作区（schema 9）

工作区在打开事实库之前决定数据根。显式配置优先；无配置时，现有旧库沿用原位，首次安装使用宿主的 `data/werden-science/workspace`。双库和不明布局拒绝自动切换。`locations.root` 仅限宿主，设置只展示不含本机用户名的符号位置。详见[存储分工](../../../docs/architecture/science-storage-layout.md)。

`ws.intake` 的草稿、授权快照、课题引用、根问题指针、修订历史和提交回执均在同一单写者事务中。内部整理绑定不进入普通会话列表；未确认的临时课题不是活跃研究范围。提交前可以放弃，提交后只能通过明确的课题操作更新关联。启动、保存请求键冲突会拒绝重用。过期任务不能发布结果。选择票据不得写入来源表；`manualReset` 仅在本轮已停止且选材和排除清单都为空时重置草稿，不清除既有课题关联或已确认的根。核心问题为空时暂存待补字段，不以课题名代替问题，之后补全不另开会话。目录和历史原件始终由原位置管理，模型原文片段不保存在课题表或事件中。

科学问题沿用 `question_nodes`。卡片确认附研究目标、研究对象与出处；已有科研产物关系时，改变核心问题仍须真实的本课题触发对象。修订历史和科学版本不是同一个计数器。清理源索引、撤销访问及解除关联都不是删除研究结论。
