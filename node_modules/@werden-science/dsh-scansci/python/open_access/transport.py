"""Direct, bounded HTTPS. Resolve once per hop and connect to the vetted sockaddr.

The OS trust store authenticates the original hostname, not the pinned IP.
No proxy, cookie jar, ambient credentials, automatic retries or automatic redirects.
"""
import http.client
import ipaddress
import socket
import ssl
from urllib.parse import urljoin, urlsplit

from official import Failure


def checked_url(url, allowed):
    if (not isinstance(url, str) or len(url) > 4096 or not url.isascii() or
            any(ord(ch) <= 32 or ord(ch) == 127 for ch in url) or '\\' in url or '#' in url):
        raise Failure('ACCESS_DENIED', 'Untrusted destination.')
    try:
        parts = urlsplit(url)
    except ValueError as exc:
        raise Failure('ACCESS_DENIED', 'Invalid destination.') from exc
    if parts.scheme != 'https' or not allowed(parts):
        raise Failure('ACCESS_DENIED', 'Destination is outside the reviewed routes.')
    return parts


# Reject IPv6 transition/translation routes even on versions where is_global
# considers the prefix routable. Only native global unicast IPv6 is eligible.
_V6_GLOBAL = ipaddress.ip_network('2000::/3')
_V6_SPECIAL = tuple(map(ipaddress.ip_network, ('2001::/23', '2001:db8::/32', '2002::/16', '3fff::/20')))


def _public(address):
    ip = ipaddress.ip_address(address)
    return ip.is_global and not ip.is_multicast and not ip.is_reserved and (
        ip.version == 4 or (ip in _V6_GLOBAL and not any(ip in n for n in _V6_SPECIAL)))


class PublicHTTPS(http.client.HTTPSConnection):
    def connect(self):
        rows = socket.getaddrinfo(self.host, 443, type=socket.SOCK_STREAM, proto=socket.IPPROTO_TCP)
        if not rows or any(family not in (socket.AF_INET, socket.AF_INET6) or not _public(addr[0])
                           for family, _, _, _, addr in rows):
            raise Failure('ACCESS_DENIED', 'DNS returned a non-public destination.')
        last = None
        for family, kind, proto, _, addr in rows[:4]:
            sock = socket.socket(family, kind, proto)
            try:
                sock.settimeout(self.timeout)
                sock.connect(addr)
            except OSError as exc:
                sock.close()
                last = exc
                continue
            try:
                self.sock = self._context.wrap_socket(sock, server_hostname=self.host)
                return
            except BaseException:
                sock.close()
                raise
        raise OSError('Connection unavailable') from last


def fetch(url, accept, limit, allowed, *, redirects=0, headers=None):
    """allowed checks the exact authority and endpoint on every hop. Secrets never redirect."""
    for hop in range(redirects + 1):
        p = checked_url(url, allowed)
        try:
            conn = PublicHTTPS(p.hostname, timeout=12, context=ssl.create_default_context())
            try:
                conn.request('GET', p.path + ('?' + p.query if p.query else ''), headers={
                    'User-Agent': 'WerdenScience/1.0 (open research literature)',
                    'Accept': accept, 'Accept-Encoding': 'identity', **(headers or {})})
                with conn.getresponse() as res:
                    status = res.status
                    if status in (301, 302, 303, 307, 308):
                        target = res.getheader('Location')
                        if not target or hop == redirects or headers:
                            raise Failure('ACCESS_DENIED', 'Redirect not permitted.')
                        url = urljoin(url, target)
                        continue
                    if status in (401, 403, 407, 451):
                        raise Failure('ACCESS_DENIED', 'Provider denied access.')
                    if status == 429:
                        raise Failure('RATE_LIMITED', 'Rate limited; no retry attempted.')
                    if status in (404, 410):
                        raise Failure('NOT_FOUND', 'No open article at this endpoint.')
                    if status == 422:
                        raise Failure('INVALID_REQUEST', 'Provider rejected the request configuration.')
                    if status != 200:
                        raise Failure('NETWORK_ERROR', 'Unexpected provider response.')
                    if res.getheader('Content-Encoding', 'identity').lower() != 'identity':
                        raise Failure('INVALID_CONTENT', 'Unexpected transfer encoding.')
                    length = res.getheader('Content-Length')
                    if length is not None and (not length.isdigit() or len(length) > 12 or int(length) > limit):
                        raise Failure('SIZE_LIMIT', 'Invalid or excessive content length.')
                    data = res.read(limit + 1)
                    if len(data) > limit:
                        raise Failure('SIZE_LIMIT', 'Provider content exceeds the size limit.')
                    if length is not None and int(length) != len(data):
                        raise Failure('INVALID_CONTENT', 'Incomplete provider response.')
                    return data, res.headers.get_content_type()
            finally:
                conn.close()
        except (OSError, ValueError, http.client.HTTPException) as exc:
            raise Failure('NETWORK_ERROR', 'Secure connection to provider unavailable.') from exc
