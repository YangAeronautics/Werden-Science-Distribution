"""Fixed official entries, never a generic URL launcher or proxy rewriter."""
from dataclasses import dataclass
from functools import lru_cache
import ipaddress
import json
from pathlib import Path
import re
from urllib.parse import urlsplit


class ChannelError(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


@dataclass(frozen=True)
class Route:
    platform: str
    label: str
    url: str

    def public(self):
        return {**vars(self), 'method': 'manual-browser'}


PUBLIC = (
    Route('carsi', 'CARSI 联邦资源门户', 'https://www.carsi.edu.cn/'),
    Route('cnki', '中国知网', 'https://www.cnki.net/'),
    Route('wanfang', '万方数据', 'https://www.wanfangdata.com.cn/'),
    Route('cqvip', '维普', 'https://www.cqvip.com/'),
    Route('ncpssd', '国家哲学社会科学文献中心', 'https://www.ncpssd.cn/'),
)
EDU = ('edu.cn', 'edu', 'edu.hk', 'ac.uk', 'edu.au', 'ac.jp', 'edu.tw', 'ac.nz', 'edu.sg', 'ac.cn')


@lru_cache(maxsize=1)
def schools():
    return json.loads(Path(__file__).with_name('webvpn-schools.json').read_text(encoding='utf8'))


def matches(host, suffix):
    h = (host or '').lower().lstrip('.')
    s = (suffix or '').lower().lstrip('.')
    return bool(h and s and (h == s or h.endswith('.' + s)))


def institution_route(config):
    if not isinstance(config, dict):
        raise ChannelError('INVALID_REQUEST', 'Institution must be supplied by host configuration.')
    method, url = config.get('method'), config.get('entryUrl')
    # No userinfo, ports, queries, tokenised SSO links, URL templates or escapes.
    if method not in ('webvpn', 'ezproxy') or not isinstance(url, str) or not re.fullmatch(
            r'https://(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(?:/[a-zA-Z0-9/_-]*)?', url):
        raise ChannelError('INVALID_REQUEST', 'Configure an official HTTPS gateway entry, not a session URL.')
    host = urlsplit(url).hostname
    if method == 'webvpn':
        name = next((name for name, gateway in schools().items() if host == gateway), None)
        if not name:
            raise ChannelError('INSTITUTION_CONFIG_REQUIRED', 'Select a gateway in the pinned WebVPN school list.')
        label = name + ' WebVPN'
    else:
        if not any(host.endswith('.' + suffix) for suffix in EDU):
            raise ChannelError('INSTITUTION_CONFIG_REQUIRED', 'Configure your university’s official EZProxy entry.')
        label = '学校配置的 EZProxy'
    return Route(method, label, url)


def routes(req):
    candidates = list(PUBLIC)
    if req.get('institution') is not None:
        candidates.append(institution_route(req['institution']))
    platform = req.get('platform')
    if platform is None:
        return candidates
    result = [r for r in candidates if r.platform == platform]
    if not result:
        if platform in ('webvpn', 'ezproxy'):
            raise ChannelError('INSTITUTION_CONFIG_REQUIRED', 'Configure the official school gateway before opening it.')
        raise ChannelError('INVALID_REQUEST', 'Unknown institutional platform.')
    return result


# Bounded, reviewed official origins, including publisher CARSI resource portals.
RESOURCES = ('cnki.net', 'wanfangdata.com.cn', 'cqvip.com', 'ncpssd.cn',
             'sciencedirect.com', 'elsevier.com', 'springer.com', 'springernature.com',
             'wiley.com', 'ieee.org', 'tandfonline.com', 'nature.com', 'cnpereading.com',
             'sagepub.com', 'sciencedirectassets.com', 'springerlink.com',
             'acs.org', 'oup.com', 'acm.org', 'iop.org', 'aps.org', 'aip.org',
             'rsc.org', 'cambridge.org', 'webofknowledge.com', 'clarivate.com',
             'clinicalkey.com', 'elsevierhealth.com')

# Official identity federation and campus SSO helpers (never allowed for PDF downloads).
IDENTITY_PROVIDERS = (
    'carsi.edu.cn', 'openathens.net', 'seamlessaccess.org', 'shibboleth.net',
    'weixin.qq.com', 'work.weixin.qq.com', 'dingtalk.com',
    'microsoftonline.com', 'okta.com', 'duosecurity.com',
)

# Explicitly denied unauthorized/grey origins.
BLOCKED_DOMAINS = ('sci-hub', 'libgen', 'z-lib', 'annas-archive')


def _is_non_public_ip_literal(host):
    if not host:
        return True
    if host.lower() == 'localhost' or host.lower().endswith('.local'):
        return True
    try:
        ip = ipaddress.ip_address(host.strip('[]'))
        return not (ip.is_global and not ip.is_multicast and not ip.is_reserved)
    except ValueError:
        return False


def approved_url(url, route, *, download=False):
    try:
        parts = urlsplit(url)
        host = (parts.hostname or '').lower()
        if parts.scheme != 'https' or parts.username is not None or parts.password is not None or parts.port not in (None, 443):
            return False
        if '\\' in url or any(ord(c) < 32 for c in url) or _is_non_public_ip_literal(host):
            return False
        if any(bad in host for bad in BLOCKED_DOMAINS):
            return False
        if any(matches(host, s) for s in RESOURCES):
            return True
        if route.platform in ('webvpn', 'ezproxy') and matches(host, urlsplit(route.url).hostname):
            return True
        # Federated identity origins can handle login but cannot supply a PDF.
        return not download and (matches(host, 'carsi.edu.cn') or any(host.endswith('.' + s) for s in EDU))
    except (TypeError, ValueError):
        return False


def approved_login_url(url, route):
    """Allow legitimate HTTPS campus SSO / federation / publisher navigation during login."""
    if approved_url(url, route, download=False):
        return True
    try:
        parts = urlsplit(url)
        host = (parts.hostname or '').lower()
        if parts.scheme != 'https' or parts.username is not None or parts.password is not None or parts.port not in (None, 443):
            return False
        if '\\' in url or any(ord(c) < 32 for c in url) or _is_non_public_ip_literal(host):
            return False
        if any(bad in host for bad in BLOCKED_DOMAINS):
            return False
        return any(matches(host, idp) for idp in IDENTITY_PROVIDERS)
    except (TypeError, ValueError):
        return False


def is_proxy_host(host, configured_host=''):
    """True when host/cookie domain belongs to an EZProxy/LibProxy gateway."""
    h = (host or '').lower().lstrip('.')
    if not h:
        return False
    if configured_host and matches(h, configured_host):
        return True
    return 'ezproxy' in h or 'libproxy' in h


_LOGIN_PATH_MARKERS = (
    '/login', '/signin', '/sign-in', '/auth/', '/cas/', '/sso/', '/oauth',
    '/wayf', '/shibboleth', '/idp/', '/wengine-auth', '/users/sign_in',
    '/authserver', 'login.jsp', 'login.aspx', 'login.php', 'login.html',
    'service=', 'samlrequest=',
)
_LOGIN_HOST_PREFIXES = (
    'idp.', 'cas.', 'sso.', 'auth.', 'authserver.', 'passport.', 'login.',
    'ids.', 'id.tsinghua.', 'iaaa.pku.', 'jaccount.', 'zjuam.', 'wayf.',
    'ds.carsi.edu.cn', 'unifiedlogin.', 'uac.', 'pass.',
)


def is_login_like_url(url):
    """Detect whether a URL is a login/SSO/IdP challenge without misclassifying EZProxy/WebVPN hosts."""
    try:
        parts = urlsplit(url)
    except ValueError:
        return True
    host = (parts.hostname or '').lower()
    path_q = f'{parts.path}?{parts.query}'.lower()
    if any(host.startswith(prefix) or ('.' + prefix) in host for prefix in _LOGIN_HOST_PREFIXES):
        return True
    return any(marker in path_q for marker in _LOGIN_PATH_MARKERS)


_PASSWORD_INPUT_RE = re.compile(r'<input\b[^>]*\btype\s*=\s*["\']?password\b', re.I)
_LOGIN_HTML_MARKERS = (
    'ezproxy login',
    'shibboleth authentication request',
    'wengine-auth',
    '统一身份认证',
    '统一认证',
    '扫码登录',
    '账号密码登录',
    'central authentication service',
    'sign in through your institution',
    'institutional sign in',
    'select your institution',
    'access through your institution',
    'please sign in',
)


def looks_like_login_html(html_text):
    """Detect login challenge HTML so an HTTP 200 login screen is never reported as authenticated."""
    if not html_text:
        return False
    snippet = html_text[:16384]
    if _PASSWORD_INPUT_RE.search(snippet):
        return True
    lower = snippet.lower()
    return any(marker in lower for marker in _LOGIN_HTML_MARKERS)
