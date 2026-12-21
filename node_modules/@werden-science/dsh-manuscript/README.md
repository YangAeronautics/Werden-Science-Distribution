# @werden-science/dsh-manuscript

## Overview

Scientific manuscript planning and revision tools for the Werden Science workspace. The plugin registers a `werden-manuscript` domain and a read-only `werden-audit-referee` specialist preset.

## Tools

- `werden_manuscript_list_templates` lists the two pinned author kits and `local-custom`. `werden_manuscript_import_template` accepts an object ID, template ID and optionally `localPath` (trusted directory or ZIP containing `main.tex`). Remote imports use the pinned URL only, with HTTPS/HTTP proxy environment support. The import is one revision; existing nonempty sections, preambles and bibliographies are preserved by default. Switching to a CVPR kit or importing a custom kit backs up a different main file as `previous-main-<revision>.tex`. Custom kits keep their own layout and must fit the workspace file limits.
- `werden_manuscript_sync_storyboard` creates figures or links an existing or newly created table for selected `planned` slots. `werden_manuscript_sync_assets` prefers PDF/PNG and warns about SVG-only figures. The workspace limits draft files to 2 MiB, so larger figures up to 12 MiB use content-addressed files in `assets/figures/`. The manifest stores the exact attachment path in `targetRelPath` (also returned as `stagedAttachmentPath` on sync). Compilation checks `sourceSha256` before staging the original `figures/<slug>.<ext>` path. For external export, include these attachments; draft snapshots alone do not contain them.
- `werden_manuscript_render_project` returns a read-only outline and insertion snippets, not invented citations or generated prose. `werden_manuscript_compile` switches the staged copy to review or camera-ready, runs BibTeX from the output directory when the AUX requests it, and reports final-pass missing references, citations and total pages. Tectonic handles its own passes. Blind compilation requires a recognized blind switch or CVPR package. Verify the resulting PDF for identifying details and unresolved citations.
- `werden_manuscript_check_evidence_map` reads each evidence-map witness against experiment claim documents, figure documents, paper catalog entries, and evidence reading records. It reports missing witnesses, stale claims, overclaims, and citation-depth overstatements without changing the manuscript.
- `werden_manuscript_propose_diffs` registers pending changes to `main` or a named section, matching the literal text once and computing a SHA-256 and UTF-16 source offsets server-side. The source text stays unchanged. The workbench's selection in a prompt is discussion context only, never a stored edit.
- `werden_manuscript_resolve_meaning_diffs` proposes a treatment of already registered records. Native permission does not sign the proposal. The original session owner confirms once; identical source hashes, a unique match and non-overlapping source ranges are rechecked before a recoverable single-revision change. Rejection of the entire proposal writes nothing. Explicitly confirmed rejection of one diff records that result without editing its section. Editing a reviewed manuscript marks the audit outdated until a fresh independent review.
- `werden_manuscript_rebuttal_spawn` creates a protocol skeleton for a reviewer-requested experiment, links it to the manuscript with `tests`/`evidences` relations, and records the spawned object ID. A pre-dispatch approval prompt is required.

Object operations require an active manuscript-bound session and an active manuscript object in that session's topic. Mutating calls check the draft revision. The referee preset receives only the evidence-map checker.

## CVPR template evidence and verification

Q: What should be kept from the official author kits? A: The pinned [2025 main.tex](https://raw.githubusercontent.com/cvpr-org/author-kit/CVPR2025-v3.1%28latex%29/main.tex) and [2026 main.tex](https://raw.githubusercontent.com/cvpr-org/author-kit/CVPR2026-v1%28latex%29/main.tex) both select `\usepackage[review]{cvpr}` beside commented alternatives, load `\input{preamble}`, and use `\bibliographystyle{ieeenat_fullname}`. Keep the preamble and supporting files, change only active mode commands in staging, and replace the sample body with six project sections. The six sections and eight-page warning are project settings, not a determination of submission eligibility. Total pages include references. Source check: AnySearch returned HTTP 403; both tagged files were read directly. No live archive availability or local TeX installation is inferred from that check.

The separate live download check on 2026-12-14 retrieved both tagged ZIPs, validated the expected files, imported the six sections, and verified each mode in memory. This does not verify PDF output.

For opt-in live checks, set `WERDEN_CVPR_SMOKE=download` to exercise both official archives or `WERDEN_CVPR_SMOKE=texlive` to additionally compile both modes with a synthetic citation. Then run `pnpm exec vitest run packages/manuscript/core/tests/manuscript-assets-compile.spec.ts -t "live official"`. The real compile requires a host able to launch `pdflatex` and `bibtex` with the CVPR package dependencies installed.

## Installation and configuration

Install `@werden-science/dsh-manuscript` alongside `@werden-science/dsh-workspace` and `@werden-science/dsh-agents`, then load the plugin after those providers. The plugin has no user configuration options.

## Model Experience

The author preset receives concise workflow guidance to validate evidence before writing claims, synchronize only validated storyboard slots, seek researcher confirmation for meaning-sensitive edits, and avoid promising unrun rebuttal experiments. The referee preset is restricted to read-only evidence checks.

#### KV Cache effect

Only the manuscript author's bound sessions receive the extra drafting tool. Decision content is fetched on demand for the proposing session, not added to a global prompt.

## Known Limitations and Deferred Work

- Automatic edits require one unambiguous plain-prose span in an available UTF-8 Markdown or TeX section. Unmapped PDFs, unbound legacy diffs, ambiguous matches, math, code and multi-line selections require manual re-location and a new proposal. Current-draft evidence checks do not certify frozen editions.

- Storyboard figure objects start as placeholder skeletons; rendering, data binding, and final figure quality review are handled by the figure workflow.
- Citation depth is conservative: only a matching non-abstract source anchor supports full-text access. Checks report `checkedAt`, `source: draft` and revision/hash stamps for inspected upstream drafts. If sources or visibility change during the check, the user must retry instead of relying on a mixed snapshot.
- Rebuttal experiment objects are unapproved protocol skeletons, not evidence that an experiment has been run.
