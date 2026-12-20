# @werden-science/dsh-math

## Overview

`@werden-science/dsh-math` is Werden-Science's first vertical domain-agent specialist architecture exemplar. It implements the five universal domain-agent primitives from `@werden-science/dsh-contracts` (`ResearchBoard`, `CompactStateSheet`, `StaticGate`, `TieredVerifier`, `CitedMemory`) and registers three strictly isolated mathematical roles with `ctx.werdenAgents`:

- **`werden-math`（数学研究总控 / Coordinator）**: triages informal exploration vs. formal proof, dispatches whitelisted `werden-math-explorer` / `werden-math-referee` subagents via bounded depth-2 delegation, runs end-of-budget salvage, distills citation-ranked topic memory, and emits KaTeX proof cards.
- **`werden-math-explorer`（证明探索者 / Explorer）**: registers proof directions with active + dead-end deduplication, posts lemmas/counterexamples/dead-ends to the shared discovery board, publishes deduplicated proof plans, maintains `STATE.md` (≤60 lines), and runs static/tiered verification (explicitly **without** referee verdict permission).
- **`werden-math-referee`（数学审稿人 / Referee）**: audits candidate proofs using structured rubrics (`complete` | `minor_gap` | `fatal_gap` | `unverified_claim`), enforces the 2-strike abandonment rule, and seals winning directions with `finish: true` to halt sibling explorer branches.

Disabling the `werden-math` row in `cordis.patch.yml` (`disabled: true`) cleanly removes all three domains and their domain-scoped skills without breaking core orchestration, literature, figure studio, or the workbench.

## Model Experience

Only bound math sessions receive their role-specific tools and domain-scoped skills (`math-proof-protocol`, `lean-anti-gaming`). Ordinary DSH sessions and other specialists (`werden-supervisor`, `werden-literature`, etc.) never receive math tools or prompt prefixes. Board, plan, STATE, salvage and digest bodies are now mirrored into Tier 1 process documents in `working/`; the shared `werden_doc_search` tool and per-turn process-document directory keep them available across compaction and sibling sessions. Proof cards and other heavy outputs have `werden:doc/<uuid>` resource addresses.

- **Coordinator tools (`werden-math`)**: `werden_domain_dispatch` / `werden_domain_send` / `werden_domain_stop` / `werden_domain_list_children` (scoped to `werden-math-explorer` & `werden-math-referee`), `werden_math_board_read`, `werden_math_plans_read`, `werden_math_salvage`, `werden_math_memory_distill`, `werden_math_proof_card_emit`.
- **Explorer tools (`werden-math-explorer`)**: `werden_math_register_direction`, `werden_math_board_post`, `werden_math_board_read`, `werden_math_plan_publish`, `werden_math_plans_read`, `werden_math_state_write`, `werden_math_static_check`, `werden_math_verify`, `werden_math_counterexample_check`.
- **Referee tools (`werden-math-referee`)**: `werden_math_board_read`, `werden_math_plans_read`, `werden_math_static_check`, `werden_math_verify`, `werden_math_referee_submit`.

#### KV Cache effect

Role-scoped tools, prompt sections, and runtime skills are injected strictly into bound `werden-math*` sessions via `decorate.ts`; ordinary DSH sessions and non-math Werden sessions keep their reusable prompt prefixes intact.

## Provenance

Clean-room TypeScript architecture (zero upstream code copied):

- `src/static-gate.ts`: inspired by `openmathmodel/open-math-harness@687f2a20` (`interfaces/lean/src/rules.rs`, Apache-2.0), hardened with blanked-code frozen statement checks, preamble preservation, duplicate theorem checks, and `admit` blocking.
- `src/sketch-scorer.ts`: inspired by `openmathmodel/open-math-harness@687f2a20` (`program-files/lean/src/sketch.rs` + `interfaces/discovery/src/scoring.rs`, Apache-2.0).
- `src/board-store.ts` & `src/plan-and-memory.ts`: inspired by `openmathmodel/open-math-harness@687f2a20` (`Ultramath` swarm board, plan dedup, 60-line `STATE.md`, citation-ranked memory, publish secret rules) and `frenzymath/Rethlas` (`verification_output.schema.json` rubric classes).

## Known Limitations and Deferred Work

- **Tier 1 / process-document migration**: The math layer keeps its 44 KiB board and 60-line STATE limits, while the canonical bodies live in the topic-scoped Tier 1 store. Legacy-readable compatibility files remain in the `working/` partition during migration; older `topics/<slug>/math/<scope>/` files need an explicit idempotent import before retirement. Process documents are not canvas Objects and promotion remains explicit.
- **P7 Un-Audited Inference Redline**: Without a local Lean 4 kernel (`leanCommand` / `lakeProjectDir`), Tier 1 and Tier 2 verification ALWAYS report `degraded: true`, `verified: false`, `evidenceClass !== 'formal_verified'`, and cap scores at `<= 0.9`. Informal mathematical derivations must never fabricate literature `SourceAnchor`s (`[[cite:...]]`).
- **Tier 2 Symbolic / Numerical Counterexample Probing**: Uses runtime zero-import lookup of `calc_eval` (`@werden-science/dsh-calc`, tracked in Issue `#18`); degrades transparently to Tier 1 with `CALC_TOOL_UNAVAILABLE` when absent.
- **Tier 3 Real Lean 4 / Mathlib Project Compilation**: Optional and gated on administrator-configured `leanCommand` / `lakeProjectDir`; live Mathlib/Lean integration tests are classified as `EXTERNAL_REQUIRED`.
