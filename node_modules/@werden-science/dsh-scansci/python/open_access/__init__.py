"""DOI -> explicitly open location -> reviewed public full-text endpoint."""
import json
import re
from urllib.parse import quote, urlencode

from official import DOI, META_LIMIT, PDF_LIMIT, Failure
from . import upstream
from .transport import checked_url, fetch

# Exact authorities and download paths; never accept all .edu, CloudFront, S3,
# GitHub or publisher domains. In particular, none overlap the dedicated adapters.
_ROUTES = {
    'hal.science': r'/(?:hal|inria|inserm|cea|tel)-\d+(?:v\d+)?/document',
    'hal.inria.fr': r'/(?:hal|inria)-\d+(?:v\d+)?/document',
    'dspace.mit.edu': r'/(?:bitstream/(?:handle/)?[\w./%~+-]+\.pdf|server/api/core/bitstreams/[\da-fA-F-]{36}/content)',
    'nora.nerc.ac.uk': r'/id/eprint/\d+/\d+/[\w%+.,()~-]+\.pdf',
    'centaur.reading.ac.uk': r'/\d+/\d+/[\w%+.,()~-]+\.pdf',
    'ora.ox.ac.uk': r'/objects/uuid:[\da-fA-F-]{36}/files/[\w-]+',
    'repository.cam.ac.uk': r'/(?:bitstreams|server/api/core/bitstreams)/[\da-fA-F-]{36}/(?:download|content)',
    'zenodo.org': r'/records?/\d+/files/[\w%+.,()~-]+\.pdf',
    'joss.theoj.org': r'/papers/(?:10\.21105/joss\.\d+|[\da-f]{32})\.pdf',
    'elifesciences.org': r'/articles/\d+(?:v\d+)?\.pdf',
    'peerj.com': r'/articles/(?:cs-)?\d+\.pdf',
}
for _journal in ('acp','amt','bg','cp','esd','essd','gmd','hess','nhess','os','tc'):
    _ROUTES[_journal + '.copernicus.org'] = rf'/articles/\d+/\d+/\d{{4}}/{_journal}-\d+-\d+-\d{{4}}\.pdf'


def _file_route(p):
    route = _ROUTES.get(p.netloc)
    # Reject encoded separators and path traversal; allow safe file-name escapes only.
    return (route is not None and re.fullmatch(route, p.path, re.ASCII | re.I) is not None
            and not re.search(r'(?i)%(?!20|28|29)|(?:^|/)\.{1,2}(?:/|$)', p.path)
            and (not p.query or (p.netloc == 'zenodo.org' and p.query == 'download=1') or
                 (p.netloc == 'dspace.mit.edu' and re.fullmatch(r'sequence=\d+(?:&isAllowed=y)?', p.query))))


def _safe_link(url):
    try:
        checked_url(url, _file_route)
        return True
    except Failure:
        return False


def _lookup(doi, provider, email, key):
    q = quote(doi, safe='')
    if provider == 'unpaywall':
        if not isinstance(email, str) or upstream._is_placeholder_email(email) or not re.fullmatch(r'[^\s@]+@[^\s@]+\.[^\s@]+', email):
            raise Failure('AUTH_REQUIRED', 'Unpaywall requires a configured contact email.')
        host, path, query = 'api.unpaywall.org', '/v2/' + q, urlencode({'email': email})
    else:
        host, path = 'api.openalex.org', '/works/doi:' + q
        query = urlencode({'api_key': key}) if key else ''
    url = f'https://{host}{path}' + ('?' + query if query else '')
    data, mime = fetch(url, 'application/json', META_LIMIT,
                       lambda p: p.netloc == host and p.path == path and p.query == query)
    try:
        if mime != 'application/json' and not mime.endswith('+json'):
            raise ValueError('not JSON')
        row = json.loads(data)
        if not isinstance(row, dict) or str(row.get('doi') or '').lower().removeprefix('https://doi.org/') != doi.lower():
            raise ValueError('identity mismatch')
    except (ValueError, UnicodeError, RecursionError) as exc:
        raise Failure('INVALID_CONTENT', 'Invalid discovery metadata or DOI mismatch.') from exc
    return row


def _candidates(row, provider):
    if provider == 'unpaywall':
        if row.get('is_oa') is not True:
            return []
        # Pass only typed reviewed endpoints to upstream's best/repository-first
        # deduplication. DSpace/Oxford sometimes serve PDF at extensionless paths.
        locations = row.get('oa_locations')
        entries = [row.get('best_oa_location'), *(locations[:128] if isinstance(locations, list) else [])]
        entries = [loc for loc in entries if isinstance(loc, dict) and _safe_link(loc.get('url_for_pdf'))]
        ordered = upstream.extract_unpaywall_pdf_candidates({'oa_locations': entries})
        return upstream.dedupe(ordered + [loc['url_for_pdf'] for loc in entries])
    oa = row.get('open_access')
    if not isinstance(oa, dict) or oa.get('is_oa') is not True:
        return []
    # Adapt try_openalex_oa (works/doi:, open_access.is_oa, oa_url then
    # primary_location.pdf_url); add OA-labelled best/other locations.
    locations = row.get('locations')
    entries = [row.get('best_oa_location'), row.get('primary_location'),
               *(locations[:128] if isinstance(locations, list) else [])]
    links = [oa.get('oa_url')] + [loc.get('pdf_url') for loc in entries if isinstance(loc, dict) and loc.get('is_oa') is True]
    return upstream.dedupe([url for url in links if _safe_link(url)])


def download(doi, source, *, email=None, openalex_key=None):
    if not isinstance(doi, str) or len(doi) > 255 or not DOI.fullmatch(doi):
        raise Failure('INVALID_REQUEST', 'A DOI is required for open-access discovery.')
    if source not in ('auto', 'unpaywall', 'openalex'):
        raise Failure('SOURCE_UNSUPPORTED', 'Not an open-access discovery source.')
    providers = (['unpaywall', 'openalex'] if email else ['openalex']) if source == 'auto' else [source]
    for provider in providers:
        try:
            row = _lookup(doi, provider, email, openalex_key)
        except Failure as exc:
            if exc.code == 'NOT_FOUND':
                continue
            raise
        for url in _candidates(row, provider)[:3]:
            try:
                pdf, mime = fetch(url, 'application/pdf', PDF_LIMIT, _file_route, redirects=3)
            except Failure as exc:
                if exc.code == 'NOT_FOUND':
                    continue
                raise
            if mime not in ('application/pdf', 'application/octet-stream') or not pdf.startswith(b'%PDF-') or b'%%EOF' not in pdf[-2048:]:
                raise Failure('INVALID_CONTENT', 'Not a complete PDF; no challenge or login attempted.')
            return provider, pdf, {}
    raise Failure('NOT_FOUND', 'No matching DOI with a reviewed open full-text location.')
