# @werden-science/dsh-literature

## Overview

`werden_paper_import` accepts exactly one of `paper`, `identifier`, or `identifiers` (1–50). Batch counts are distinct paper IDs in the request, not new records across the whole library. No PDF is downloaded by this tool. Paper Whale returns `importResults` for attempted imports, separately from its sample.

This optional host component registers the `werden-literature` domain with the managed-session orchestrator. Its `werdenIngest` supervisor scans the material inbox and downloaded papers, and claims one heavy stage at a time. Parse, derivation and embedding checkpoints are stored in the workspace database. Pause or plugin disposal aborts the active stage and waits for cleanup. Missing embedding capability leaves a retryable degraded job. The workspace owns catalog persistence and session/topic bindings. Disabling this row removes the domain declaration, not its papers or notes.

## Inbox 与磁盘布局

将 PDF、PNG、JPG/JPEG 或 Markdown 放入 `library/inbox/`。扫描仅处理该目录顶层的普通文件，保留用户原件，按字节的 SHA-256 去重。单个文件上限为 256 MiB。无法导入的文件保留并在扫描结果 `errors` 中列出，取消扫描会传播 `AbortError`。本地 PDF 使用 `inbox` 来源进入共享题录，初始不绑定课题。

`library/.blobs/<sha256>` 保存字节副本。PDF 硬链到 `library/sources/papers/<paperId>/source.pdf`，相邻的 `meta.json` 是可读题录。图片与 Markdown 链到 `library/sources/uploads/<sourceId>/source.<ext>`。成功发布源文件后，扫描器才登记源并排队。新解析版本位于 `library/derived/<paperId>/parse/<parseId>/`，切图位于该版本的 `figures/`。读取 PDF 与切图时优先使用新路径，缺少对应文件时读取 `library/papers/<paperId>/` 下的旧数据，无需搬迁。

直传 Markdown 按 UTF-8 严格解码，单文档解析上限 16 MiB。每个段记录原始字节的半开区间 `[start,end)`，保留 BOM、换行与多字节字符。图片核验摘要和 PNG/JPEG 标头后登记整图字节范围，标题可作检索文本。

## Model Experience

- `werden_paper_search_external` searches external metadata sources and reports each source’s availability.
- `werden_paper_import` imports a selected bibliographic record into the shared catalog, linked to the calling session’s topic.
- `werden_library_search` searches imported metadata; finding a citation does not verify its content.
- `werden_paper_parse({ paperId })` persists the source file identity, session/topic owner and non-secret parse options, then returns `{ queued: true, alreadyActive: false, jobId, paperId, stage: "queued", degraded: false, reason: null }` without reading the entire PDF. An identical active request returns the same ID and current stage with `queued: false, alreadyActive: true`; changed inputs are rejected. The literature Cordis worker leases each job, checks that the source has not changed, records its SHA-256 before parsing, and renews the lease while it runs. Expired leases and transient failures back off between attempts and are capped at three tries. A new parse after a terminal result is a new request/version.
- `werden_paper_parse_status({ jobId })` reads only requests owned by the current session and topic, including retry time, attempts, final parse ID, extractor, quality and degradation reason. Use its parse ID with `werden_paper_read`.
- The originating Werden workbench shows the durable completion notice, including after reconnect. A receipt with `nativeNotice: attached` also registers a live owner-scoped DSH job; the literature preset's official `tool-jobs` controller can deliver the completion to the model while that owner remains live. The durable UUID is the status-tool key; the distinct native ID in the official notice is the `job_output` key. The workbench displays the durable fallback only until the corresponding native notice is visible in that thread, including when older history is loaded. This is not a second parse. If native delivery is unavailable, cancelled, or lost on restart, use the status tool; neither the durable workbench receipt nor the parse request depends on the native job.
- When the optional [ScanSci download component](../scansci/README.md) is enabled, `werden_paper_download` provides the download workflow; `werden_paper_fetch_fulltext` also tries that component after its original authorized channels report `FULLTEXT_UNAVAILABLE`. An explicit local filename never triggers a network fallback.
- `werden_material_search` returns the actual retrieval mode and cause of fallback. `werden_material_pin` links the selected material to the active survey node.
- `werden_survey_card_upsert` accepts `card.md`, a typed SurveyDocument v1, or both. It writes `draft/survey.json` for whale/fishing briefs, MECE taxonomy, comparison matrices, insights and lightweight `paperId` references; the workspace derives `SurveyBody` in the same revision. Fishing mode requires 1–3 research questions, every paper reference must exist in the shared catalog, and non-`ai_suggested` insight ownership cannot be changed by the agent. A `validated_gap` must include three distinct alternative phrasings searched, recent-venue and arXiv checks, and evidence of absence.
- `questionEvidence[]` binds conditions, identified support and opposing anchors (`paperId` + immutable `parseId` + `anchorId`), contradictions and opportunities to a question. Unbound evidence stays unbound. Full-text claims require a matching body anchor, not catalog metadata. Comma-separated `[[cite:id,werden:anchor/id]]` groups use the same bounded parser as the detail reader; code, formulas and link examples are not evidence.
- `werden_survey_confirm_gap` only proposes a specific validated `ai_suggested` gap from an active primary working copy. Native tool permission and the owner's one-time session confirmation are separate. Approval signs that exact opportunity in the draft and invalidates the draft audit; it does not publish, revise frozen versions or authorize the next decision. Missing authority or a changed draft prevents application.
- `werden_evidence_audit` resolves each cited line against immutable source anchors. `werden_survey_report_write` audits before mutation, writes `report.md` and carries or updates `survey.json`, stamps `citationAudit.unverifiedCiteCount: 0` only after a successful audit, then freezes both files in the same version. This audit verifies citation provenance, not interpretation or scientific validity.
- `literature_save_survey_note({objectId, expectedDraftRevision, title, markdown})` writes a Markdown note into the bound object's `draft/` as `note-<turnSeq>-<revision>.md`. Saving a note is a draft edit, not a source audit or a frozen version.

#### KV Cache effect

The literature session receives the full domain, including all write/import tools and its prompt. Seven read-only tools (`werden_library_search`, `werden_paper_detail`, `werden_paper_read`, `werden_material_search`, `werden_figure_list`, `werden_text_recall`, `werden_experiment_list`) are also shared with the ideation, ideation-referee, experiment, figures, manuscript and audit-referee readers. Each shared tool revalidates the caller's active topic binding and reader role; write tools remain literature-only. Unrelated DSH sessions do not acquire the domain’s prompt prefix or shared tools.

## Known Limitations and Deferred Work

Shared read-only retrieval, including `werden_paper_search_external`, is available to every managed session; import, download, parse and survey writes remain limited to literature sessions.

Saving a note is not a source audit or a completed-assignment receipt. Metadata retrieval is not full-text retrieval; neither an unavailable endpoint nor missing evidence is reported as success. No grey full-text channels or private service addresses are used.

After a translation request returns HTTP 401 during automatic curation, an explicit single-paper scan can retry that enrichment in the same supervisor instance. It keeps the source PDF and parse/checkpoints, fills only missing figure caption translations, and replaces only unchanged offline translations this instance recorded writing. Later edits and uncertain provenance are left alone. Full scans and background polling do not retry translation, and after a restart the supervisor does not try to infer which existing translations are fallbacks.

MinerU cloud polling and result downloads retry transient failures; task submission and PDF upload are not replayed automatically. The ingestion worker only reuses a matching PDF parse after extraction and derivation complete. An interrupted run may still be readable by its immutable parse ID, but it is not adopted as the active ingestion checkpoint.

### MinerU verification evidence

Production parsing and the sample test both resolve `MINERU_API_KEY` from DSH on each operation ([H37](../../../docs/architecture/dsh-host-contract.md)). The active stored key overrides the launch environment, then project and user environment files. Use a bare API token or one `Bearer` prefix. Blank values mean `MINERU_NOT_CONFIGURED`; malformed credentials (`MINERU_CREDENTIAL_INVALID`) and provider read failures (`MINERU_CREDENTIAL_UNAVAILABLE`) do not initiate a cloud request. API HTTP 401/403 means `MINERU_AUTH`: check the token's validity and parser permissions in MinerU, replace it if needed, and run the sample again. HTTP 429 is `MINERU_QUOTA`. These failures retain the PDF.js fallback for readable papers, never for sample verification. Authorization is sent only to MinerU task endpoints, never the signed upload or download URL.

`werden_parse_health` checks credential presence only; it does not contact MinerU. The explicit settings test resolves the active credential and sends a generated one-page PDF containing only verification text, never a user's paper. It submits, uploads, polls, and downloads the cloud ZIP through the production MinerU client. Verification requires that the expected text appear in Markdown and in a first-page layout block with a nonempty bounding box. There is no PDF.js fallback for this test, and it publishes no library records. The receipt stays in memory and is only shown for the credential tested; an observed credential change or plugin disposal clears it.

[`mineru-probe.spec.ts`](tests/mineru-probe.spec.ts) verifies the flow with mocked HTTP responses; its checks include decoding the actual uploaded PDF with PDF.js. Passing this test does not demonstrate live MinerU connectivity or host compatibility. A live settings test with a configured credential provides evidence for that sample and account at that time, not successful parsing of a user's papers. The separate [host smoke procedure](../../../scripts/mineru-host-smoke.mjs) checks ingestion of a public PDF in real DSH and requires external credentials and services; it is not implied by a passing protocol test.


**解析通道变更**：论文 PDF 的正常解析固定使用配置的 MinerU 云端服务；不再支持本地 MinerU CLI。云端无凭据、鉴权失败、额度不足、超时或不可用时，唯一降级为 PDF.js `pdfjs-basic` 纯文本（页级锚点），并在解析结果与入库队列显式标注稳定 `reason`。若 PDF.js 也无法读取或没有文本层，作业失败且不发布解析版本。旧 preferences 中的 `allowCloudUpload`、`mineruChannel` 与 `localMineruCommand` 键为兼容保留但已停用；解析路径不读取这些键。
