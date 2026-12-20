# @werden-science/dsh-contracts

## Overview

Bridge citations optionally carry a paper ID for stable numbering. Canvas placements are scoped to one topic; timeline messages distinguish queued and steering inputs. The supervisor asks about research type before narrowing an unclear request.

Shared pure contracts for research objects, their placement on topic canvases, managed sessions, reports, material sources, ingest jobs, and the five universal domain-agent primitives (`ResearchBoard`, `CompactStateSheet`, `StaticGate`, `TieredVerifier`, `CitedMemory` plus linear-time secret scanning). Each session belongs to a topic and pins a preset; object versions point back to the producing conversation turn through `ObjectProvenance`, and `IngestSupervisorProvider` describes queue status and control for `werdenIngest`.

`normalizeBearerToken` defines a pure, shared boundary for host settings and outbound API requests: trim surrounding whitespace and accept exactly one RFC 6750 token with an optional Bearer scheme. It never resolves, records, or verifies a credential.

Agent declarations can carry optional `hierarchy`, `visibility`, `runtimeConfig` and `packageMeta` fields. Legacy definitions without those fields remain valid. The workspace resolves effective depth and parentage; merely setting package or runtime metadata does not install a package or activate a runtime.

`TimelineSnapshot` separates live main/child activity from historical messages. `TimelineCall` exposes only the tool name, event sequence and optional host timestamp; the bridge never sends call parameters through the activity strip. Trusted relay receipts retain their own progress state and validated resource addresses. Missing start times are not reconstructed from playback.

`ObjectDetail` is a discriminated, single-source snapshot for the eight scoped workbench detail kinds. Six carry optional validated documents; `deck` and `patent` are file-only, and the independent `proof` reader is unchanged. `projectObjectDocument` derives a summary from the same validated document. `protectedObjectState` projects decisions and registered evidence for the host to compare before a generic edit or restore. A preview address is an in-memory key, not authorization to read a workspace path.

The six typed detail kinds may include `snapshotKey`, `fileIndex` and `issues`. Inline previews include a service-issued `fileId` and the SHA-256 of the actual file. `available` means the file was deferred and its content has not yet been validated, not that it is verified. `paperRefs` resolves the survey's catalog IDs independently of text anchors; `parseObjectCitations` tracks explicit occurrences in UTF-16 offsets, excluding fenced code and math, and exposes incomplete or truncated parsing. Structured records are additive v1 fields; old writers must not rewrite new records. In particular an overlap count is not evidence of a completed split scan.

The `experiment-report` and `object-decision` contracts are distinct from generic object writes. A report layout orders signed references, not measurement values. A proposal, host tool permission, and a human decision are three different facts; only an applied receipt represents a committed domain change.

`BridgeDossierMetrics.ledger` is an owner-only metadata snapshot, not an event transcript. Rows keep the nullable measurements separate from observed zeroes, and `unknown` is a valid historical outcome. `indexedAnchorCount` counts locators; the audited contribution counters cannot be inferred from that inventory or from the number of topics.

`MaterialRetriever.importLocalModels` is optional. Its receipt distinguishes a checksum-verified, local two-package install from an executable probe, an embedding or an actual search. No source directory is persisted in research preferences.

## Model Experience

None, as `@werden-science/dsh-contracts` contributes no direct model-visible prompt or tool schema yet.

#### KV Cache effect

Preserves existing reusable prompt prefixes.

## Known Limitations and Deferred Work

Bindings identify one managed session; they do not establish host delivery. Only an explicit completed report maps to a completed node. A turn that ended without reporting requires review. No transport or database handle belongs in this package.

## Topic intake

`TopicSources` describes the optional host provider. `SourceRecord.locator` is private; browser and model data use opaque references only. `IntakeRun` describes a model-authorized batch, not a user conversation. `INTAKE_PRESET` is reserved but not part of the public agent roster. Root card metadata is optional on `QuestionVersionRecord` to preserve old scientific versions. Source references are not literature `SourceAnchor`s. Only a newly confirmed question and explicit source processing change model context; browsing and linking do not.
