# @werden-science/dsh-skills

## Overview

This package ships a reviewed catalog of 33 research skills in 11 groups and exposes them through scoped Cordis providers. The catalog is bundled, deterministic, and does not scan project or user filesystems.

## Model Experience

Models see compact skill descriptions on discovery and retrieve instructions on demand with a package-local resource base. The locally authored `project-manager` entry belongs to the supervisor only: it routes handoffs, turning points and unverified clues to the continuity tools. It adds no permanent prompt section, model call, filesystem workflow or approval right. Native custom revisions and external delegation cannot mount this bundled entry; unrelated user-installed skills remain outside this catalog. Providers may expose all skills in configured groups or an exact `skills` whitelist constrained to those groups. Listing and retrieval use the same selection; companion resources are read through bounded, path-confined APIs. Skills describe methods, not permissions.

## Scoped research skills

The catalog ships 33 named skills in 11 groups. Listing loads compact descriptions; loading a skill returns its instructions and local directory resource base. Presets mount a Cordis provider with required `providerName` and `groups`, and optionally an exact `skills` whitelist. A name is the globally unique kebab-case basename, **not** a path. If omitted, all skills from configured groups are selected; if supplied, it narrows those groups to exactly the listed names. Every whitelisted skill must belong to one of the configured groups. `shared` is itself a group: include it to whitelist shared skills. Unknown groups and names fail registration. The same union controls listing and retrieval, with no project or user filesystem scan. Disposal removes the provider.

| Group | Intended use |
| --- | --- |
| supervisor / shared | Research playbook, delegation, evidence discipline and acceptance |
| audit | Independent reviews; select individual audit skills rather than granting the whole group to each referee |
| literature / ideation | Survey and collision search, idea generation and falsifiable hypotheses |
| experiment | Dataset hygiene, design, replication, statistics, bounded execution and evidence chains |
| figures / manuscript | Quantitative plotting, concept illustration, venue/story, drafting, polish and rebuttal |
| patent / presentation / disciplines | Patent and market research, slides/posters and optional quantitative methods |

```yaml
providerName: werden-audit-referee-skills
groups: [shared]
skills: [paper-and-eval-check, pre-submission-review]
```

Use `skills: [idea-referee]` instead for the ideation referee. A producer's provider selects only its own group and `shared`; a provider controls visibility in its own layer, not other mounted providers. Skills describe methods, not additional tool permissions. Missing data, software, licenses or external runs are reported rather than inferred. `disciplines` is selected explicitly by the presets that need it.

## Known Limitations and Deferred Work

Skills are bundled static guidance: they do not guarantee that external services, software, data, licenses, or experiments are available. Missing inputs and unavailable tools must be reported, not inferred. User- or project-installed skill discovery is intentionally out of scope. New source material requires attribution and explicit lock review before release.

## Resource and source maintenance

Merged skills keep their previous reviewed material below their new entry points. See [source routing](SOURCES-migration.md) and the original source reviews for attribution. Keep the workspace plotting skill in sync with the bundled `references/plotting-core` tree (root `SKILL.md` becomes `guide.md`); package tests verify the mirror. New workflow instructions belong in the bundled entry point, not in the copied guide.

From this package, run `node scripts/update-reviewed.mjs` to list changed, new and removed paths. Review each change, license, links and security boundary. Run `node scripts/update-reviewed.mjs --fingerprint`, then `node scripts/update-reviewed.mjs --approve <that digest>` to update the allowlist. Do not refresh the lock merely to turn a failing test green. Byte-identical moved assets retain an unambiguous pinned upstream source. Adapted files are rebuilt from the reviewed local copy. For a clean offline reconstruction, `node scripts/import-reviewed.mjs <local-openscience-git-repo> <new-output-directory>` verifies every input before writing any output. Run the skills integrity suite after updating.
