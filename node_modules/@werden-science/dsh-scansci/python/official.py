"""Closed routes only. Inputs and metadata never supply a transport URL or redirect."""
import http.client
import json
import re
import socket
import ssl
import urllib.error
import urllib.request
from urllib.parse import quote, unquote, urlencode, urlsplit, parse_qs

PDF_LIMIT = 48 * 1024 * 1024
META_LIMIT = 2 * 1024 * 1024
HOSTS = {'api.crossref.org', 'api.datacite.org', 'arxiv.org', 'journals.plos.org', 'api.elsevier.com', 'www.ebi.ac.uk', 'europepmc.org'}
DOI = re.compile(r'10\.\d{4,9}/[-._;()/:A-Z0-9]+', re.I | re.ASCII)
ARXIV = re.compile(r'(?:\d{4}\.\d{4,5}|[a-z][a-z.-]+/\d{7})(?:v[1-9]\d*)?', re.I | re.ASCII)
PLOS = re.compile(r'10\.1371/journal\.(pone|pbio|pmed|pgen|ppat|pcbi|pntd|pclm|pdig|pgph|pwat|pmen|psus)\.\d+', re.I)
JOURNALS = dict(pone='plosone', pbio='plosbiology', pmed='plosmedicine', pgen='plosgenetics', ppat='plospathogens', pcbi='ploscompbiol', pntd='plosntds', pclm='climate', pdig='digitalhealth', pgph='globalpublichealth', pwat='water', pmen='mentalhealth', psus='sustainabilitytransformation')

class Failure(Exception):
    def __init__(self, code, reason):
        super().__init__(reason)
        self.code, self.reason = code, reason

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        # PLOS's publicly requested supplement links have a single signed object-store hop.
        # Accept only this tenant, the *same* article and supplement, and a signed URL.
        # Nothing is forwarded (cookies, credentials, Referer, or proxy state).
        if req is not None and code in (302, 303, 307):
            old, dest = urlsplit(req.full_url), urlsplit(newurl)
            params = parse_qs(old.query)
            ident = params.get('id',[''])[0]
            article, sep, suffix = ident.rpartition('.')
            allowed_path = None
            if params.get('type')==['supplementary'] and PLOS.fullmatch(article) and sep and re.fullmatch(r's\d{3}',suffix):
                allowed_path = '/'+re.escape(article)+r'/\d+/'+re.escape(article.split('journal.')[1]+'.'+suffix)+r'\.[a-z0-9]{1,8}'
            elif params.get('type') in (['manuscript'],['printable']) and PLOS.fullmatch(ident):
                ext = 'xml' if params['type']==['manuscript'] else 'pdf'
                allowed_path = '/'+re.escape(ident)+r'/\d+/'+re.escape(ident.split('journal.')[1]+'.'+ext)
            if (old.scheme=='https' and old.netloc=='journals.plos.org' and
                    re.fullmatch(r'/[a-z]+/article/file',old.path) and allowed_path and
                    dest.scheme=='https' and not dest.fragment and
                    dest.netloc=='corpus-prod.f505aadad1e46610c8f8563037eb3c4b.r2.cloudflarestorage.com' and
                    re.fullmatch(allowed_path,dest.path) and
                    re.fullmatch(r'[\da-f]{64}', parse_qs(dest.query).get('X-Amz-Signature',[''])[0])):
                return urllib.request.Request(newurl, headers={'User-Agent':'WerdenScience/1.0','Accept-Encoding':'identity'})
        raise Failure('ACCESS_DENIED', 'Redirect not followed. Use the official user-facing entry.')

CLIENT = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())

def fetch(url, accept, limit, credentials=None):
    # Retry one dropped TLS handshake on the same idempotent GET. Never retry a
    # certificate error, HTTP denial, rate limit, login page or blocked redirect.
    try:
        return _fetch_once(url, accept, limit, credentials)
    except Failure as exc:
        reason = getattr(exc.__cause__, 'reason', exc.__cause__)
        if exc.code != 'NETWORK_ERROR' or not isinstance(reason, (ssl.SSLEOFError, ConnectionResetError)):
            raise
    return _fetch_once(url, accept, limit, credentials)


def _fetch_once(url, accept, limit, credentials=None):
    parts = urlsplit(url)
    if parts.scheme != 'https' or parts.netloc not in HOSTS or parts.fragment:
        raise Failure('SOURCE_UNSUPPORTED', 'Endpoint is not allowlisted.')
    headers = {'User-Agent':'WerdenScience/1.0 (research literature acquisition)', 'Accept':accept, 'Accept-Encoding':'identity'}
    if credentials:
        if parts.netloc != 'api.elsevier.com':
            raise Failure('INVALID_REQUEST', 'Credential scope mismatch.')
        headers['X-ELS-APIKey'] = credentials['apiKey']
        if credentials.get('instToken'):
            headers['X-ELS-Insttoken'] = credentials['instToken']
    try:
        with CLIENT.open(urllib.request.Request(url, headers=headers), timeout=18) as response:
            if response.status != 200:
                raise Failure('INVALID_CONTENT', 'Unexpected HTTP status.')
            if int(response.headers.get('Content-Length', 0)) > limit:
                raise Failure('SIZE_LIMIT', 'Remote content exceeds the byte limit.')
            data = response.read(limit + 1)
            if len(data) > limit:
                raise Failure('SIZE_LIMIT', 'Remote content exceeds the byte limit.')
            return data, response.headers.get_content_type()
    except urllib.error.HTTPError as exc:
        exc.close()
        if exc.code in (401, 403, 407, 451):
            raise Failure('ACCESS_DENIED', 'Access denied; no alternative route attempted.') from exc
        if exc.code == 429:
            raise Failure('RATE_LIMITED', 'Provider rate limit reached; no automatic retry.') from exc
        if exc.code in (404, 410):
            raise Failure('NOT_FOUND', 'No article found at this official endpoint.') from exc
        raise Failure('NETWORK_ERROR', 'Official endpoint returned an HTTP error.') from exc
    except (OSError, socket.timeout, ValueError, http.client.HTTPException) as exc:
        raise Failure('NETWORK_ERROR', 'Official endpoint or TLS connection unavailable.') from exc

def get_json(url):
    data, mime = fetch(url, 'application/json', META_LIMIT)
    if not (mime == 'application/json' or mime.endswith('+json')):
        raise Failure('INVALID_CONTENT', 'Expected official API JSON, not an interstitial page.')
    try:
        value = json.loads(data)
        if not isinstance(value, dict):
            raise ValueError('object expected')
        return value
    except (ValueError, UnicodeError) as exc:
        raise Failure('INVALID_CONTENT', 'Malformed official API response.') from exc

def key(title):
    return ' '.join(title.casefold().split()).rstrip('.')

def identify(query):
    q = query.strip()
    if '://' in q:
        p = urlsplit(q)
        if p.scheme != 'https' or p.fragment or p.username or p.password:
            raise Failure('SOURCE_UNSUPPORTED', 'Only recognized official article URLs are accepted.')
        if p.netloc in ('doi.org', 'dx.doi.org') and not p.query:
            q = unquote(p.path.lstrip('/'))
        elif p.netloc == 'arxiv.org' and p.path.startswith(('/abs/', '/pdf/')) and not p.query:
            q = p.path[5:].removesuffix('.pdf')
        elif p.netloc == 'journals.plos.org' and re.fullmatch(r'/[a-z]+/article(?:/file)?', p.path):
            q = parse_qs(p.query).get('id', [''])[0]
        else:
            raise Failure('SOURCE_UNSUPPORTED', 'No reviewed adapter for this article URL; supply a DOI.')
        if not (DOI.fullmatch(q) or ARXIV.fullmatch(q)):
            raise Failure('INVALID_REQUEST', 'Official URL contains no supported identifier.')
    if q.lower().startswith('arxiv:'):
        q = q[6:].strip()
    if q.lower().startswith('10.48550/arxiv.'):
        q = q[len('10.48550/arxiv.'):]
    if ARXIV.fullmatch(q):
        return {'arxiv': q.lower()}, None
    if DOI.fullmatch(q) and len(q) <= 255:
        return {'doi':q.lower()}, None
    if len(q) < 5 or q.startswith(('10.', '/', '\\')) or any(ord(c)<32 for c in q):
        raise Failure('INVALID_REQUEST', 'Expected a DOI, arXiv identifier or complete title.')
    rows = get_json('https://api.crossref.org/works?' + urlencode({'query.title':q,'rows':5})).get('message', {}).get('items', [])
    matches = {row['DOI'].lower():row for row in rows if isinstance(row, dict) and isinstance(row.get('DOI'), str) and DOI.fullmatch(row['DOI']) and any(key(t)==key(q) for t in row.get('title', []))}
    if len(matches) != 1:
        raise Failure('AMBIGUOUS_TITLE' if rows else 'NOT_FOUND', 'No unique exact title match. Supply a DOI or arXiv identifier.')
    doi, row = next(iter(matches.items()))
    return {'doi':doi, 'title':row['title'][0]}, row

def crossref(doi):
    row = get_json('https://api.crossref.org/works/' + quote(doi,safe='')).get('message')
    if not isinstance(row, dict) or str(row.get('DOI','')).lower() != doi:
        raise Failure('INVALID_CONTENT', 'Crossref identity does not match the requested DOI.')
    return row

def arxiv_record(identifier):
    # DataCite registers arXiv DOIs. The identifier on its response, not the input, proves registration.
    # Versioned preprints must not be silently cited as the unversioned record.
    if re.search(r'v\d+$',identifier):
        raise Failure('NOT_FOUND','No separately verified citation record for this arXiv version.')
    doi = '10.48550/arxiv.'+identifier
    attrs = get_json('https://api.datacite.org/dois/'+quote(doi,safe='/')).get('data',{}).get('attributes',{})
    if str(attrs.get('doi','')).lower()!=doi or not attrs.get('titles'):
        raise Failure('NOT_FOUND','No registered matching DataCite arXiv citation.')
    authors = [{'family':a.get('familyName') or a.get('name',''),'given':a.get('givenName','')} for a in attrs.get('creators',[])]
    msg = {'DOI':doi,'title':[attrs['titles'][0]['title']],'author':authors,'type':'posted-content','publisher':'arXiv'}
    if attrs.get('publicationYear'):
        msg['published-online']={'date-parts':[[attrs['publicationYear']]]}
    return doi,msg

def europe_record(doi):
    rows = get_json('https://www.ebi.ac.uk/europepmc/webservices/rest/search?' + urlencode({'query':f'DOI:"{doi}"','format':'json','pageSize':5})).get('resultList', {}).get('result', [])
    for row in rows:
        if str(row.get('doi','')).lower()==doi and re.fullmatch(r'PMC\d+', row.get('pmcid','')) and row.get('isOpenAccess')=='Y':
            return row
    raise Failure('NOT_FOUND', 'No matching open-access Europe PMC record.')

def pdf_route(metadata, source, creds):
    doi = metadata.get('doi','')
    plos = PLOS.fullmatch(doi)
    if source == 'auto':
        source = 'arxiv' if 'arxiv' in metadata else 'plos' if plos else 'elsevier' if doi.startswith('10.1016/') and creds else 'europepmc'
    supplemental = {}
    if source == 'arxiv' and 'arxiv' in metadata:
        url = 'https://arxiv.org/pdf/' + metadata['arxiv']
    elif source == 'plos' and plos:
        base = 'https://journals.plos.org/' + JOURNALS[plos[1]] + '/article/file?' + urlencode({'id':doi})
        url = base + '&type=printable'
        supplemental['xml'] = base + '&type=manuscript'
    elif source == 'europepmc' and doi:
        record = europe_record(doi)
        pmc = record['pmcid']
        url = f'https://europepmc.org/articles/{pmc}?pdf=render'
        base = f'https://www.ebi.ac.uk/europepmc/webservices/rest/{pmc}/'
        supplemental['xml'] = base+'fullTextXML'
        if record.get('hasSuppl')=='Y':
            supplemental['zip'] = base+'supplementaryFiles'
        if record.get('title'):
            metadata['title'] = record['title']
    elif source == 'elsevier' and doi:
        if not creds.get('apiKey'):
            raise Failure('AUTH_REQUIRED', 'An authorized Elsevier API key is required.')
        url = 'https://api.elsevier.com/content/article/doi/' + quote(doi,safe='')
    else:
        raise Failure('SOURCE_UNSUPPORTED', 'Identifier and selected provider do not match.')
    pdf, mime = fetch(url, 'application/pdf', PDF_LIMIT, creds if source=='elsevier' else None)
    if mime not in ('application/pdf','application/octet-stream') or not pdf.startswith(b'%PDF-') or b'%%EOF' not in pdf[-2048:]:
        raise Failure('INVALID_CONTENT', 'Provider did not return a complete PDF; no challenge or login attempted.')
    return source, pdf, supplemental
