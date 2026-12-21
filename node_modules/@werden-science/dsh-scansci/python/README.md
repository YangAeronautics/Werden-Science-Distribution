# ScanSci Python worker (wire v1)

A one-shot request runner, not an upstream MCP server or an installer. Start with `python -I -B /absolute/package/python/worker.py`. Python **3.11+**, working TLS trust store and HTTPS network access are required. The official-PDF/citation/Markdown path also works with `-S` (no site packages). The parent creates a private, empty staging directory for each request, closes stdin after one UTF-8 JSON object (64 KiB max), imposes a wall timeout, kills the child on abort, and removes the entire staging directory on all exits. Business failures return one JSON line with `ok:false`, `code` and a safe `reason`; an interrupted process is not a successful reply.

```json
{"version":1,"action":"download","query":"10.1371/journal.pone.0000308","source":"plos","stageDir":"/absolute/private/empty-directory","attachments":true,"citations":true,"markdown":true}
```

Success: `ok:true,version:1,file:"paper.pdf",source,bytes,sha256,metadata,artifacts,warnings`. All filenames are relative and fixed; citation files are `citation.bib`, `citation.ris`, `citation.enw`, supplementary files `supplements.zip`, text `paper.md`. Hashes are over the exact saved bytes. A missing requested output has a specific `*_UNAVAILABLE` warning. A true PDF is required; no HTML or URL shortcut is saved as a PDF. Full bibliographic metadata is **not guaranteed**. Bibliographic input doesn't imply redistribution permissions for a downloaded publication.

For an existing verified library PDF, `action:"enrich"` takes `query` as an existing DOI/arXiv identifier and `existingSha256` as the host's stored 64-digit digest. The host stages only `paper.pdf` in the private directory; the worker verifies its bytes and returns `source:"library"` without fetching the PDF again. Markdown is extracted from the local file even if all remote metadata and supplement calls fail. No model-supplied local filename or URL is accepted.

## Fixed upstream and actual runtime dependencies

* [ScanSci v1.21.0, commit 0132972](https://github.com/Rimagination/scansci-pdf/tree/0132972fe749aa497fdadba3c1ca76c7ab366916). Its [production entry](https://github.com/Rimagination/scansci-pdf/blob/0132972fe749aa497fdadba3c1ca76c7ab366916/src/scansci_pdf/server.py) imports the general downloader, network and Tor modules; it is **not** imported/installed/shipped. Blanket-installing the upstream project would reintroduce prohibited routes. The pure formatters are vendored from that revision with its [MIT notice](vendor/LICENSE). [Lock](upstream.lock.json) includes complete input digests and exact function allowlist. [Verifier](tests/verify_upstream.py) compares actual function source and license byte content, not just a version string. The intake and institutional adapters document their own limited upstream derivations. Network adapters are independently constrained to official/public or explicitly authorized APIs.
* [pypdf 7.3.1](https://pypi.org/project/pypdf/7.3.1/) unmodified portable wheel, SHA-256 `2068a8b29c28e498eb1c1fe531c53ef8f9be323252cb42fb9b3d1d3190ea91c3`, includes upstream BSD-3-Clause license in `pypdf-7.3.1.dist-info/licenses/LICENSE`. Distributed *inside the npm package*, verified before `zipimport`, no `pip install`/network at runtime. [Exact wheel](https://files.pythonhosted.org/packages/0c/27/855f823c6d03844599493065fe6128070150f623bd009eb1cb6c5aa9f7b3/pypdf-7.3.1-py3-none-any.whl). Python 3.11+ requires no additional dependency for basic unencrypted PDFs. Extraction uses a text layer with page markers, **not OCR** or guaranteed layout preservation; encrypted, oversize, image-only or malformed documents can be unavailable.
* No Python interpreter is bundled. Institutional interactive capabilities have separate browser requirements and explicit unavailable states; they are not required for open downloads. Never auto-install a browser, capture browser credentials, or treat a manual login link as a completed subscription download.

## Boundary

* Exact article IDs map to fixed HTTPS GET endpoints. PLOS and arXiv article/DOI URLs are interpreted as identifiers rather than arbitrary links. Crossref title matches must be unique and exact among the returned rows, not merely the highest ranking. Trusted metadata DOI must agree before citations/JATS are accepted. Europe PMC requires an exact DOI match and explicit `isOpenAccess=Y`. Elsevier uses only `api.elsevier.com` and the current operation's `X-ELS-APIKey`/optional `X-ELS-Insttoken`; no credentials leave that origin. Unpaywall/OpenAlex and institutional modules have separate stricter source checks.
* No general redirect handling. Only a PLOS article file (XML, PDF or supplement) redirect to its exact signed storage tenant and corresponding DOI/object path is accepted, once, without forwarding headers. Rate limits and access challenges end the affected route; no browser disguise, login attempts, CAPTCHA, proxy/Tor cascade or arbitrary network URL. Optional supplements are an archive for the user: never executed, opened as code, or extracted onto the filesystem. PDF <=48 MiB, official structured metadata <=2 MiB, supplementary content <=24 MiB, bounded JATS <=6 MiB.
* Attachments depend on actual official JATS links or Europe PMC OA supplementary archives. Unsupported publishers do not promise attachments. Service outages, unsupported identifiers, ambiguous titles and insufficient permissions yield explicit failures. No keys/cookies are persisted by this worker.

## Repeatable verification (from repository root)

```sh
python -I -S -B packages/literature/scansci/python/tests/test_worker.py -v
python -I -B packages/literature/scansci/python/tests/verify_upstream.py
python -I -S -B packages/literature/scansci/python/tests/live_worker.py --all-artifacts
python -I -S -B packages/literature/scansci/python/tests/live_worker.py --all-artifacts --enrich
python -I -S -B packages/literature/scansci/python/tests/live_worker.py --query arXiv:1706.03762 --source arxiv
```

The first is offline; the remaining commands require internet. The real smoke checks exit nonzero on any absent requested artifact. In the package directory `npm pack --dry-run --ignore-scripts --json` must list the worker, vendored functions, lock, license and wheel. A licensed institutional account is needed to test an actual subscription download (`EXTERNAL_REQUIRED` without one). Local fake providers are contract tests, not evidence of real institutional access.
