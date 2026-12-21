# Original works, rights-holder authorization and service marks

This file supplements `THIRD-PARTY-NOTICES.txt` and `UI-DERIVATIONS.md` for
`@werden-science/dsh-ui-kit`. It does not relicense third-party packages or
third-party trademarks: those remain governed by their own licenses and notices.

## Project license

Original works identified below are distributed under the MIT License of the
Werden-Science project, Copyright (c) 2026 Werden Science Contributors. The
full MIT permission notice is reproduced at the end of this file.

## Rights-holder confirmation (2026-12-20)

The project rights holder confirmed that the following assets are their own
original works and may be publicly distributed under the project's MIT License:

- **A. Research agent avatars** — the 64 PNG avatar assets (16 roles ×
  32/64/128/256 px) served by `@werden-science/dsh-bridge` from
  `packages/core/bridge/assets/research-agent-avatars/` and catalogued by
  `src/client/registry/assets/research-agent-avatars/manifest.json`. Source:
  Werden self-designed avatars. Image bytes are unchanged.
- **C. Social sign-in button colour logos** — the coloured logo set in
  `src/client/registry/ui/social-color-logos.ts`. The existing upstream
  provenance note in that file is retained unchanged for traceability.
- **D. Agent-UI synchronized component code** — the synchronized component
  sources under `src/client/registry/**`, except material explicitly attributed
  to a third party in a source header, `UI-DERIVATIONS.md` or
  `THIRD-PARTY-NOTICES.txt`. This confirmation does not extend to third-party
  dependencies bundled into the client, nor to third-party trademarks or
  service marks.

## Public-visible service marks (confirmed 2026-12-21)

The rights holder/lead confirmed on 2026-12-21 that the service marks for
Xiaomi, ZCode (`zcode`), TeleAgent (`teleagent`) and `mimo-code` are publicly
visible service identifiers usable to identify the corresponding services,
with no endorsement or partnership implied. They are not a distribution
blocker. The self-drawn generic monogram / single-letter fallbacks introduced
by the 2026-12-20 review remain in place, and existing mark shapes were not
altered. Original source notes (LobeHub Icons MIT; Simple Icons CC0) are
retained in the synced file headers. No third-party base64 PNG brand mark
remains in the ui-kit client sources.

## Clean-room replacements

Two previously adapted third-party snippets were identified during the
2026-12-20 review: a colour-conversion helper in the bundled animation runtime
and a Content-Disposition filename parser in the bundled PDF.js client. Both
have been replaced by Werden-Science clean-room implementations under the
project's MIT License in `src/client/clean-room/` (`hsla-to-rgba.ts` and
`content-disposition.ts`), injected at bundle time by
`scripts/ui-clean-room.mjs`. The shipped client and its source map no longer
contain those third-party source copies or their attribution comments. The
surrounding third-party packages retain their own licenses (see
`THIRD-PARTY-NOTICES.txt`). Behavior is covered by
`tests/clean-room-vendor.spec.ts`.

## MIT License

Copyright (c) 2026 Werden Science Contributors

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
