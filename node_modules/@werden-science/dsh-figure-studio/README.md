# `@werden-science/dsh-figure-studio`

## Overview

Independently toggleable Scientific Figure Studio sub-plugin for Werden Science. It provides two cohesive capabilities without introducing any AGPL-3.0 source code into this MIT repository:

1. **Managed Local Tavotto Sidecar (`TavottoSidecarManager`)**:
   - Uses an unmodified local `tavotto` when one is already present (`Config.tavottoCommand`, `PATH`, `uv`/`pipx` tool binaries, or Tavotto Desktop `install.json`).
   - When none is usable and `autoProvision` is on (the default), installs the pinned official PyPI requirement `tavotto[worker]==0.21.3` into `<UserScienceRoot>/.werden/runtimes/tavotto`. The wheel is downloaded at runtime and is not committed to this MIT tree. The bundled `python/werden_plot` library is installed into that same interpreter so generated figure scripts can import it. It is part of this package's tarball, so a registry install does not need the source checkout.
   - Launches `tavotto --desktop-sidecar --figures <dir>` pointed at `<UserScienceRoot>/topics/<slug>/figures` or `<UserScienceRoot>/library/materials/figures`, passing the one-time bootstrap nonce over stdin and relying on stdin-EOF auto-exit (DSH H38).
   - Runs a minimal loopback-only (`127.0.0.1`) reverse proxy that preserves Tavotto's nonce/cookie authentication while rewriting `SameSite=Strict` to `SameSite=None; Secure` so Tavotto's full web studio embeds reliably inside the workbench right-side detail tab (`ResearchDetail`) across both Web and Electron Desktop hosts.
   - Surfaces explicit degraded diagnostics and copyable install hints whenever Tavotto is not installed.
2. **Curated Python Plotting Catalog & Template Scaffolder**:
   - Exposes 16+ standalone, Tavotto-compatible journal figure `.py` templates (Nature, Science, Cell, IEEE, PNAS, ACS, Chinese core journals) and a license-verified catalog of 46 open-source GitHub Python plotting libraries, paired with the bundled `python/werden_plot/` package.
3. **Material-Guided AI Concept Generation & Codex/Astra Layered SVG Vectorizer**:
   - Resolves Material Library figure crops safely (`werden_material_image_resolve`), generates publication-style concept rasters via any OpenAI Images-compatible endpoint (`/v1/images/generations` and reference-guided `/v1/images/edits`, `werden_figure_generate_concept`), and dispatches Codex CLI (`auto/gpt-6.3-astra`) with an isolated Playwright render-and-compare self-check loop (`werden_figure_vectorize_svg`) to emit Tavotto-editable layered SVG (`draft/*.svg`) with static editability auditing.

## Model Experience

The `werden-figures` domain provides nine figure workflow tools: `werden_tavotto_status`, `werden_tavotto_open`, `werden_plot_catalog`, `werden_plot_scaffold`, `werden_figure_record_audit`, `werden_figure_freeze`, `werden_material_image_resolve`, `werden_figure_generate_concept`, and `werden_figure_vectorize_svg`. The package also registers the uniquely named `werden-experiment-figures` addon with `extendsPreset: 'werden-experiment'`; this lets experiment agents inherit the six quantitative figure scaffolding and quality-audit tools without competing with the core `werden-experiment` domain.

Scaffolding can bind a dataset or a registered experiment result table. Experiment bindings resolve the table by `resultTableId`, read its bytes through the Werden object store, verify its registered SHA-256, preserve `l1InputHash`, and emit source paths plus binding metadata into `figure.json`. The document stores the single-claim brief, semantic color-charter reference, data bindings, and quality-audit state. Unbound scaffolds are explicitly marked `placeholder_skeleton`/degraded rather than presented as measured data.

`werden_figure_record_audit` records the rendering preflight geometry, font embedding and color-vision checks, with an optional visual self-check; incomplete or unavailable checks remain visible as warning/degraded state. Figure metadata is persisted through the structured-document API so the derived FigureBody stays synchronized.

The workbench still uses the dedicated figure freeze and rollback methods. The owner bridge sends its `topicId` and observed `expectedRevision`; the service passes these to the object queue, which rejects stale or non-primary writes. Existing domain callers retain the service API. A missing or malformed preflight is not a successful check, and a revision change during inspection requires reloading the figure.

#### KV Cache effect

The registered prompt section and six tool schemas are deterministic and static per plugin configuration; they do not inject dynamic timestamps or per-turn environment probes into the system prompt, preserving prompt prefix KV cache stability.

## Measured-data smoke check

From the built workspace, run `node --import tsx scripts/smoke-figure-data.mjs` with Python 3.10+, NumPy and Matplotlib (`PYTHON` may name a specific interpreter). This creates a fresh temporary science root, prints its path, measures two CPU workloads over 16 seeds, and verifies actual scatter coordinates before and after changing one group's latency. It restores the measured inputs before freezing v1. The retained `evidence.json` and `self-check.png` are headless service/renderer evidence, not a desktop session. The immutable draft snapshot includes the script, SVG and preflight report; source CSV and PNG/PDF exports remain separate object assets.

Use one UTF-8 CSV, TSV, JSON (records, `rows`/`records`/`data` wrappers or equal-length column arrays), or JSONL file. `dataFileLinked` means a file was located; `autoMapped` means the scaffold resolved a compatible set of columns, not that Python ran. Inspect `columnMapping` before running the script. Override e.g. `{x: 'epoch', y: 'loss', series: 'model', error: 'std'}`. Errors are symmetric half-widths. Distribution plots use `group/value`, bubbles accept `size`, matrices take `row/col/value` or wide numeric columns. Missing matrix cells remain blank. A live script draws family-level marks, not inferred significance, model fits or specialist analyses from the catalog examples. It exports SVG, PDF and 300 dpi PNG. Ambiguous files, missing roles and unsupported specialist layouts return a degraded scaffold with the detected columns; no example observations are substituted. Without a source, examples are marked **DEMO / example data**.

Qualified errors such as `accuracy_std` follow their own metric. A generic `std` binds automatically only when a single metric is plausible. A two-column table such as `seed,drift` uses the identifier for x. With `seed,epoch,loss`, the series are grouped by seed. ROC, precision–recall and calibration plots require matching axis names or explicit column mappings. The calibration template accepts both `line.calibration` and `eval.calibration`.

Freezing saves a snapshot independently of publication readiness. For a unique writable storyboard match, `syncedManuscriptSlot.status` reports `ready`, `drafting` or `stale_after_rerun`, with a reason when the figure is still pending. A failed writeback returns the snapshot version with `degraded: true` and a reason. Updating a slot invalidates an existing manuscript audit and preserves the recorded revisions of upstream inputs.

The SVG audit distinguishes reported rounds from visual comparison evidence. Concept generation is optional. Measured charts never require it.

Set `WERDEN_PLOT_TEST_PYTHON` to a Python executable with NumPy and Matplotlib, then run `pnpm exec vitest run packages/experiment/figure-studio/tests/plot-datamap.spec.ts` to include the headless coordinate and three-format export check. Without this variable the tests check mapping and object lifecycles without requiring Python.

## Known Limitations and Deferred Work

- Tavotto itself (`Tavotto/Tavotto`, `AGPL-3.0-only`) stays an unmodified external process. The first launch can download the pinned PyPI wheel into the data-root runtime; this package never vendors Tavotto source or binaries. Provisioning needs network access and a Python 3.10–3.14 interpreter. An explicit `tavottoCommand` is never replaced by that runtime. `werden_plot` is copied into that runtime at install time; deleting `.werden/runtimes/tavotto` forces a clean reinstall.
- Switching between two topic figure directories currently restarts the `--desktop-sidecar` child process against the target `--figures` directory rather than hot-switching projects over Tavotto's internal project API.
- Optional third-party Python plotting packages in the 46-repo catalog (such as `SciencePlots`, `marsilea`, `pyvista`, `cartopy`) must be installed in the user's Python environment when their specialized adapters are used; the built-in templates and `werden_plot` core require only `matplotlib` and `numpy`.
