# Open-access adapter provenance

Pinned [Rimagination/scansci-pdf, commit 0132972](https://github.com/Rimagination/scansci-pdf/tree/0132972fe749aa497fdadba3c1ca76c7ab366916). Upstream software is [MIT](https://github.com/Rimagination/scansci-pdf/blob/0132972fe749aa497fdadba3c1ca76c7ab366916/LICENSE), copyright (c) 2024–2026 scansci-pdf contributors. The full notice is distributed at [../vendor/LICENSE](../vendor/LICENSE). This software license does **not** license the retrieved papers, supplements, or API services.

| Upstream (pinned) | What actually executes |
| --- | --- |
| [sources/unpaywall.py](https://github.com/Rimagination/scansci-pdf/blob/0132972fe749aa497fdadba3c1ca76c7ab366916/src/scansci_pdf/sources/unpaywall.py#L14-L61) • LF SHA-256 `2f71a1bf4751b57e56547adc1892f31848ef4993033fa65dc733f92a2d356135` | `_is_placeholder_email` and `extract_unpaywall_pdf_candidates` copied into [upstream.py](upstream.py); selects repository and publisher locations. Additions: require matching DOI and `is_oa`, validate each candidate, also accept explicitly reviewed extensionless repository endpoints. No invented email. |
| [pdf_utils.py](https://github.com/Rimagination/scansci-pdf/blob/0132972fe749aa497fdadba3c1ca76c7ab366916/src/scansci_pdf/pdf_utils.py#L37-L58) • LF SHA-256 `ab1eee8ebe82c96b5f5ebd32fe838a3714d058796074db6c1e3c6670222655a6` | `is_plausible_pdf_url` and `dedupe` copied without the modules' network or optional parser dependencies. Plausibility is **not** an authorization check. |
| [sources/openalex.py](https://github.com/Rimagination/scansci-pdf/blob/0132972fe749aa497fdadba3c1ca76c7ab366916/src/scansci_pdf/sources/openalex.py#L15-L42) | Adapted DOI Works lookup, `open_access.is_oa`, `oa_url`, `primary_location.pdf_url`; extends discovery to matching work's explicitly OA best/other locations. No paid content export API, temporary storage redirects or metadata-to-arbitrary-host download. |

## Network and selection contract

[download](./__init__.py) takes a validated DOI and `auto`, `unpaywall` or `openalex`. `auto` probes Unpaywall only when supplied a contact email, then OpenAlex; explicit sources never switch. Unpaywall contact and optional OpenAlex key go only to the fixed corresponding API endpoint, never to a file URL, redirect or log. Non-OA, 404 or no eligible PDF may fall through; challenges, provider errors, TLS failures and rate limits stop the attempt. No credential solicitation, institutional login or anti-bot handling here. A known repository being public is not itself proof that an arbitrary work is OA: discovery must mark it as open and bind it to the DOI.

Exact authority **and download path** rules cover reviewed DSpace MIT, Cambridge, Oxford, UK NERC, Reading, HAL and Zenodo endpoints and selected open publishers (JOSS, eLife, PeerJ, Copernicus). No wildcard institution, publisher, CDN or DOI redirector. This is intentionally incomplete. arXiv, PLOS, PMC and Elsevier have independent worker adapters and are not re-downloaded through these hosts. Metadata requests do not redirect; up to three PDF redirects, each independently revalidated. The [transport](transport.py) connects directly to validated public DNS addresses, preserving hostname TLS/SNI; a mixed public/private response fails before any connection. This code does not import the upstream proxy, browser, scraping or fallback machinery. Content type, byte limit, PDF signature and end marker are checked. They are not proof that all pages or a specific article version were indexed correctly.

## Observed acceptance (2026-12-08)

`python -I -B test_open_access.py`: 8 offline tests passed. The live verifier returned the following actual complete PDF responses (digests may change if publishers update files):

| DOI | Discovery → eligible source | Bytes | SHA-256 |
| --- | --- | ---: | --- |
| `10.21105/joss.00024` | OpenAlex → JOSS publisher | 713815 | `0569cd3d34fd1dcab25b8e39a6c1052280dfc2e71c51b9ae9d80724426fbe5aa` |
| `10.5194/gmd-8-1509-2015` | OpenAlex → institutional repository (metadata listed NERC NORA and Reading CentAUR PDF endpoints) | 8305044 | `f4871e721387f1fb07f09549c2013bd419670c0266914296dc246a95e8091149` |

Unpaywall live: **EXTERNAL_REQUIRED** (no operator contact email supplied). Its ordering, config requirement, metadata and transfer handoff were exercised offline; that is not a live pass. An initial lookup for `10.5194/gmd-12-2465-2019` returned `NOT_FOUND`; the worker did not report success.

## Reproduce

From this directory run `python -I -B test_open_access.py` (offline) and `python -I -B live_doi.py 10.21105/joss.00024 openalex` (real publisher). `python -I -B live_doi.py 10.5194/gmd-8-1509-2015 openalex` exercises repository discovery. To check Unpaywall, provide **your own** `UNPAYWALL_EMAIL` only to the verifier; `OPENALEX_API_KEY` is optional and only read by the manual verifier. The worker receives settings per operation; it never reads those environment variables. A live pass reports actual bytes and SHA-256; no live PDF is committed or replaced with a fixture.
