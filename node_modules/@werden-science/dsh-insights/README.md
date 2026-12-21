# @werden-science/dsh-insights

## Overview

Independently switchable local research telemetry. The collector observes committed DSH events only for Werden-bound sessions, skips the internal analyst preset, and never writes to DSH session history. It replays eligible history through a durable sequence cursor, stores searchable step metadata in a dedicated SQLite WAL database, and stores sanitized step payloads in JSONL files under the workspace's `.werden/insights` layout key. This phase makes no model calls.

Disable the `werden-insights` bundle row to stop collection without disabling the research workbench. Plugin config defaults to `enabled: true`, `captureReasoning: true`, `toolPayloadBytes: 16384` (10 KiB head and 6 KiB tail budgets, including truncation overhead), `retentionDays: 90`, and `maxDiskMb: 512`. Reasoning capture includes only public blocks exposed in committed assistant messages. Turning collection or reasoning capture off does not erase earlier data or modify the original DSH session logs. Redaction reduces exposure to recognizable secrets: local traces can still contain private research prose, so do not share the database or JSONL directory. POSIX files and folders are created with private modes; Windows inherits the science workspace's ACL.

Owner-only routes at `/werden/api/insights/` expose `settings`, `stats`, paged `traces`, trace detail/tree, pin/delete, structured turn `feedback`, and `export`. The only export mode is `anonymous` (default): JSONL or Markdown containing ordered tool events, recognized error codes, rounded durations, degradation, and known friction signals, with per-export aliases for custom tool names. No message text, file names, trace identifiers, exact dates, or topic/preset names are exported. Export is explicit and local; nothing is uploaded. The response marks bounded/truncated output. Counts and token totals describe retained observations, not all model usage; unknown token fields are `null`.

`werdenInsights.contributionTurns(limit)` returns the newest retained, paired native turns (maximum 5,000, with a truncation flag) from SQLite metadata only. This owner-local projection neither reads message blobs nor replays the host. It uses committed assistant provider/model identities only when all messages agree, and DSH input/output readings only when both fields are available for every captured assistant message in the turn. Input excludes separately accounted cache reads/writes. Older unindexed outcomes remain `unknown` unless a recorded terminal error proves failure. Pausing collection retains existing rows; deletion and retention remove the associated metadata with the trace.

Verified counts are citation checks reported by successful matched survey audits or frozen reports, not unique sources or proof of scientific claims. Each object counts once per turn (latest frozen report preferred over a separate audit); only frozen, verified reports count as deliverables. Absent attestations remain `null`; multiple distinct objects have no single object link. The projection never includes summaries, error messages, free-text degradation reasons, hidden blocks, external run logs or guessed live states.

## Model Experience

Capture adds no tools or prompt sections to research sessions. Optional background analysis is off by default; enabling it sends bounded, redacted evidence summaries to the configured default model via an isolated native DSH Preset. The runner has no tools or filesystem/network capabilities and archives its native sessions, which are not a guarantee of transcript deletion. One review at a time; daily shared budget 12 calls, with five reserved for draft and paired evaluation. Skill/Preset adoption requires a passing measured candidate and another owner confirmation. Structural and lexical gates are not a substitute for scientific review.

#### KV Cache effect

Preserves existing reusable prompt prefixes.

## Known Limitations and Deferred Work

- Cold recovery depends on the host exposing the corresponding readable history page. If a session log is unavailable, capture reports degradation rather than fabricating steps or token counts.
- Workspace events without exact session attribution are not guessed onto a trace. External run logs are sourced from the bounded, already scrubbed RunLog and cannot restore events it rotated out.
- The storage target is best-effort when traces are pinned or the database overhead exceeds the target. Automatic cleanup does not modify native DSH history.
- Local redaction is not anonymization. Only the explicit diagnostic export is designed for sharing. Runtime controls are saved in the same local Insights database. A capture pause, change to reasoning privacy, or clear permanently switches that database to live-only capture: a new complete turn must have been observed from its start. This deliberately skips uncertain cold history, including turns spanning a setting change or restart. Disable capture in the workbench settings before an interval that should not be backfilled later; disabling the plugin row itself opens no storage and cannot persist a new privacy boundary.
- The capture core does not yet persist complete execution configuration snapshots or claim that an evidence anchor verifies the associated scientific assertion. The workbench renders local suggestions and gated draft review. Independent background model selection and real-browser verification are still deferred.
