"""Identify publisher-declared full text in an authorized article page."""
import asyncio
import re
from urllib.parse import unquote, urljoin, urlsplit

from .routes import ChannelError, approved_url, is_login_like_url, matches


def _doi(value):
    return re.sub(r'^(?:https?://(?:dx\.)?doi\.org/|doi:\s*)', '', value.strip().casefold())


def _article_link(host, article, path, doi):
    # Match the article identifier as well as the path. Related papers, previews
    # and supplementary files often appear before the main download button.
    if matches(host, 'sciencedirect.com'):
        pii = re.search(r'/science/article/(?:abs/)?pii/([a-z0-9]+)(?:/|$)', article)
        return bool(pii and path.endswith('/pii/' + pii[1] + '/pdfft'))
    if matches(host, 'wiley.com') or matches(host, 'acs.org'):
        if path.endswith(('/doi/pdfdirect/' + doi, '/doi/pdf/' + doi)):
            return True
    if matches(host, 'springer.com'):
        return path.endswith('/content/pdf/' + doi + '.pdf')
    suffix = doi.partition('/')[2]
    if matches(host, 'nature.com'):
        return path.endswith('/articles/' + suffix + '.pdf')
    if matches(host, 'rsc.org') and '/content/articlepdf/' in path:
        return path.rstrip('/').endswith('/' + suffix)
    if any(matches(host, domain) for domain in ('acs.org', 'aip.org', 'rsc.org')):
        # Silverchair URLs share journal, volume, issue and first page/article number.
        prefix, marker, tail = article.partition('/article/')
        parts = tail.split('/')
        if marker and len(parts) >= 4:
            base = prefix + '/article-pdf/' + '/'.join(parts[:3]) + '/'
            return path.startswith(base) and path.endswith('/' + suffix + '.pdf')
    return False


def select_pdf(route, doi, snapshot):
    declared = {_doi(v) for v in snapshot['dois'] if v.strip()}
    if not declared:
        return None
    if declared != {doi.casefold()}:
        raise ChannelError('IDENTITY_MISMATCH', 'Could not verify publisher DOI.')
    article = urlsplit(snapshot['url'])
    path = unquote(article.path).casefold()
    # Prefer an explicit main download over an embedded viewer (e.g. Wiley ePDF).
    for url in snapshot['links']:
        if not approved_url(url, route, download=True):
            continue
        candidate = urlsplit(url)
        if candidate.hostname == article.hostname and _article_link(
                article.hostname, path, unquote(candidate.path).casefold(), doi.casefold()):
            return url
    if snapshot['pdf']:
        return urljoin(snapshot['url'], snapshot['pdf'])
    return None


async def article_pdf(page, route, doi, status, wait_seconds=10):
    # DOI redirects and client-rendered landing pages may replace the document
    # after DOMContentLoaded. Read identity and links in the same DOM snapshot.
    deadline = asyncio.get_running_loop().time() + wait_seconds
    while True:
        snapshot = await page.locator('html').evaluate('''() => {
            const values = selector => Array.from(document.querySelectorAll(selector), m => m.content.trim());
            const dois = values('meta[name="citation_doi" i], meta[name="dc.identifier.doi" i], meta[name="prism.doi" i]');
            const pdf = values('meta[name="citation_pdf_url" i]')[0] || '';
            return {
                url: location.href, dois, pdf,
                links: dois.length ? Array.from(document.links, a => a.href).filter(u => /pdf/i.test(u)) : [],
                title: document.title, text: (document.body?.innerText || '').slice(0, 700),
                login: Array.from(document.querySelectorAll('input[type="password"]')).some(e => e.getClientRects().length)
            };
        }''')
        current = snapshot['url']
        if is_login_like_url(current) or snapshot['login']:
            raise ChannelError('LOGIN_REQUIRED', 'Sign in through the institution first.')
        if not approved_url(current, route, download=True):
            raise ChannelError('UNAPPROVED_SOURCE', 'Unsupported article origin.')
        challenge = snapshot['title'].lower().startswith('just a moment') or re.search(
            r'are you a robot\?|performing security verification|verify you are human|complete the captcha',
            snapshot['text'], re.I)
        if challenge:
            # The browser may replace a temporary challenge document. Its HTTP
            # status belongs to that document, not to the eventual article.
            status = None
        else:
            if status in (401, 403):
                raise ChannelError('ACCESS_DENIED', 'Publisher denied access to the article.')
            pdf = select_pdf(route, doi, snapshot)
            if pdf:
                return pdf
        if asyncio.get_running_loop().time() >= deadline:
            if challenge:
                raise ChannelError('HUMAN_VERIFICATION_REQUIRED', 'Publisher verification required.')
            raise ChannelError('SOURCE_UNSUPPORTED', 'Could not identify the article and its PDF link.')
        await asyncio.sleep(.4)
