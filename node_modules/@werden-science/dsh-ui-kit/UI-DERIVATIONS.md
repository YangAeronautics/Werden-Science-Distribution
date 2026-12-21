# Embedded client attribution and remaining reviews

`THIRD-PARTY-NOTICES.txt` lists installed npm packages whose code or styles reach this client. The per-package SPDX identifier is the publisher's declaration, not a relicensing of material inside that package. Keep the full texts, this file, `ASSET-LICENSES.md` and the client source map together in every distribution. The original source map retains the source-specific authorship and modification comments, including those of Mozilla, Opera, Adobe and Joe Bell. Werden bundles and transforms these sources, but does not claim their authorship. JS/CSS notice verification alone is **not** release clearance.

## Additional source notices

The following references document attributions in the locked client sources. Where an adaptation does not name an exact original revision, a pinned license reference below is evidence for the notice text, **not** a claim to have established the exact lineage of the adapted code.

- `tailwind-merge/src/lib/tw-join.ts` credits [clsx v1.2.1](https://github.com/lukeed/clsx/blob/6da37d67472ea9eb177a4ea9a9fa2f3f4a3c445e/license), Copyright (c) Luke Edwards. Its MIT terms are also included with the embedded `clsx` package.
- `@radix-ui/primitive/src/primitive.tsx`, getActiveElement: MIT License, Copyright (c) AriaKit. [Ariakit utils](https://github.com/ariakit/ariakit/blob/491be53e884f7c2eb459f59a7f926fb9e76ebcc0/packages/ariakit-utils/license): Copyright (c) 2025-present Ariakit FZ-LLC.
- `react-aria` isElementVisible credits [jest-dom](https://github.com/testing-library/jest-dom/blob/657f78feb109c014964bf33c9cac88b788a7021a/LICENSE), Copyright (c) 2017 Kent C. Dodds, and [Vue Test Utils](https://github.com/vuejs/test-utils/blob/05dd806974b99025f5ef7fcac4f9a3f13093aa3a/LICENSE), Copyright (c) 2021-present vuejs. Both are MIT.
- Radix menu/tooltip polygon tests cite substack/point-in-polygon. The [point-in-polygon 1.1.0 npm archive](https://registry.npmjs.org/point-in-polygon/-/point-in-polygon-1.1.0.tgz) contains the MIT license, Copyright (c) 2016 James Halliday.
- `motion-utils/src/array.ts` credits [array-move](https://github.com/sindresorhus/array-move/blob/eb93aa311a97bb9b40e96440e05c9121021c9130/license), MIT, Copyright (c) Sindre Sorhus <sindresorhus@gmail.com> (https://sindresorhus.com).
- KaTeX identifies hyphenate and escape as adapted from Facebook's React under Apache License 2.0. The Apache terms in the accompanying notices apply to that attribution; this is separate from the current bundled React MIT license. KaTeX font-face declarations are removed; this client does not package KaTeX font files.

The MIT permission notice for the above MIT attributions is reproduced here:

```text
Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Original works and rights-holder confirmation

On 2026-12-20 the project rights holder confirmed that the following are their own original works and may be publicly distributed under the project's MIT License: the 64 research-agent avatar PNGs (scope A), the social sign-in button colour logos in `social-color-logos.ts` (scope C), and the Agent-UI synchronized component code in `src/client/registry/**` except material attributed to third parties (scope D). `ASSET-LICENSES.md` records the authorization and the MIT text. This confirmation does not relicense third-party packages, third-party trademarks or content explicitly attributed below.

On 2026-12-21 the rights holder/lead confirmed that scope B service marks — Xiaomi, ZCode (`zcode`), TeleAgent (`teleagent`) and `mimo-code` — are publicly visible service identifiers usable to identify the corresponding services, with no endorsement or partnership implied; they are not a distribution blocker. The synced files are still passed through `scripts/ui-rights-policy.mjs` during `pnpm run ui:sync`: the 2026-12-20 self-drawn generic monogram / single-letter fallbacks are retained and readable names preserved, without altering mark shapes. The lock file records the upstream `sha256` and the transformed `synced` hash. No third-party base64 PNG remains in the client sources.

## Clean-room replacements (no third-party adapted code remains)

- The bundled animation runtime's `hslaToRgba` helper was an adaptation of a third-party colour-conversion snippet with no verified license. It has been replaced with the Werden-Science clean-room implementation in `src/client/clean-room/hsla-to-rgba.ts` (MIT). `scripts/ui-clean-room.mjs` aliases the dependency module to this implementation at bundle time. `lib/client.js` and `lib/client.js.map` contain the clean-room source, not the adapted snippet or its attribution comment.
- The PDF.js `content_disposition` module's `getFilenameFromContentDispositionHeader` parser was adapted from an MPL-2.0 project. It has been replaced with the Werden-Science clean-room implementation in `src/client/clean-room/content-disposition.ts` (MIT), injected by `scripts/ui-clean-room.mjs`; the `content_disposition.js` source-map entry now carries the clean-room implementation under the PDF.js Apache-2.0 file header. PDF.js's own license and notice remain in `THIRD-PARTY-NOTICES.txt`; the surrounding client bundle no longer contains the adapted parser.
- `scripts/ui-distribution-notices.mjs` fails the build/prepack audit if either attribution marker or source copy returns to the shipped client bundle or source map. Behavior is covered by `tests/clean-room-vendor.spec.ts` (colour conversion ranges/illegal input; filename, `filename*`, continuations, quoting, escapes, path separators, RFC 2047 and invalid encodings).
- No unresolved third-party code attribution remains for these two items. Any future third-party code with unknown or missing rights still blocks distribution.

## Maintainer procedure (source repository only)

Use the repository's frozen pnpm installation and normal `pnpm run build`. From the workspace root run `node scripts/ui-distribution-notices.mjs --check`. The package's prepack hook runs the same check without changing the audited sources. To update a reviewed dependency, run `node scripts/ui-distribution-notices.mjs --write`, inspect the notice diff and the mapped source-specific attributions, then rerun the check and the full gate. `pnpm run ui:sync` applies the reviewed rights changes in `scripts/ui-rights-policy.mjs`; `scripts/ui-clean-room.mjs` supplies the clean-room bundle replacements. Do not hand-edit synced files or bypass the lock check. After `pnpm run release:pack -- --dsh <target>`, run `node scripts/ui-distribution-notices.mjs --tarball <actual-ui-kit.tgz>` against that same build. Never replace a missing license with the repository's MIT license or modify a released tarball. Missing or unknown rights block distribution even if structural checks pass.
