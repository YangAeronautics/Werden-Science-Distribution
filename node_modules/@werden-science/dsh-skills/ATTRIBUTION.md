# Skill attribution

This package contains reviewed research skills and companion resources. Each entry is either an adapted method, an approved upstream resource retained under its original license, or a new Werden-Science workflow. Detailed path-level records, fixed source commit identifiers, transformations, exclusions, and checksums are in `SOURCES-methods.md`, `SOURCES-graphics.md`, and `SOURCES-evidence.md`.

For current locations after consolidation, read the [release routing table](SOURCES-migration.md). The three original source reviews preserve their historical paths.

## License handling

- Upstream OpenScience materials retain their applicable MIT or Apache-2.0 notices and author attribution; the package does not treat a repository-level license as silently covering third-party materials.
- New Werden-Science workflow text and templates are distributed under MIT unless a companion source record states otherwise.
- The four proprietary document-parsing bundles described in the blueprint are intentionally excluded.
- The release allowlist is `scripts/reviewed-files.json`. Each row locks the LF-normalized shipped file; `sourcePath` is included only where that file matches a pinned upstream Git blob. Adapted and original files rebuild from this package’s reviewed copies. `scripts/import-reviewed.mjs` preflights every byte against the lock before writing to a new output directory; it never reads an upstream checkout’s working tree or executes upstream code.
- Conference templates and embedded third-party styles, generated outputs, proprietary parsing bundles, network image-service scripts, and examples outside the reviewed scope are not admitted. Adding an asset requires a human source, license and safety review before updating the allowlist.

## Safety and reproducibility

Shipped scripts are offline, bounded helpers for bibliography checking, allocation tables, design matrices, figure auditing, and format checks. Private service names, credentials, local machine paths, automatic downloads, and operational dual-use material are excluded. Every adapted method states its source and cleaning boundary beside the relevant skill.
