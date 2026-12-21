"""Bounded live connectivity, runtime, and institutional session validity probes."""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
import asyncio
import http.client
import importlib.util
import ipaddress
import json
import os
from pathlib import Path
import re
import shutil
import socket
import ssl
import sys
import time
from urllib.parse import quote, urlencode, urljoin, urlsplit

from .routes import (
    ChannelError,
    RESOURCES,
    is_login_like_url,
    is_proxy_host,
    looks_like_login_html,
    matches,
    routes,
)

_BROWSER_USER_AGENT = (
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) '
    'AppleWebKit/537.36 (KHTML, like Gecko) '
    'Chrome/130.0.0.0 Safari/537.36'
)
_API_USER_AGENT = 'WerdenScience/1.0 (channel-connectivity-probe)'
_BODY_LIMIT = 24 * 1024
_EMAIL_RE = re.compile(r'^[^\s@]+@[^\s@]+\.[^\s@]+$')


def _is_placeholder_email(email: str) -> bool:
    low = (email or '').strip().lower()
    return (
        not low
        or '@example.invalid' in low
        or '@example.com' in low
        or low.startswith('mailto:')
        or not _EMAIL_RE.fullmatch(low)
    )


def _is_public_ip(address: str) -> bool:
    try:
        ip = ipaddress.ip_address(address)
    except ValueError:
        return False
    if ip.is_multicast or ip.is_reserved or not ip.is_global:
        return False
    if ip.version == 6:
        v6_global = ipaddress.ip_network('2000::/3')
        v6_special = tuple(
            ipaddress.ip_network(cidr)
            for cidr in ('2001::/23', '2001:db8::/32', '2002::/16', '3fff::/20')
        )
        return ip in v6_global and not any(ip in net for net in v6_special)
    return True


def _windows_default_browser_order() -> list[str]:
    order = ['msedge', 'chrome']
    if sys.platform != 'win32':
        return ['chrome', 'msedge']
    try:
        import winreg
        with winreg.OpenKey(
            winreg.HKEY_CURRENT_USER,
            r'Software\Microsoft\Windows\Shell\Associations\UrlAssociations\https\UserChoice',
        ) as key:
            prog_id = str(winreg.QueryValueEx(key, 'ProgId')[0]).lower()
        if 'chrome' in prog_id:
            return ['chrome', 'msedge']
        if 'edge' in prog_id:
            return ['msedge', 'chrome']
    except OSError:
        pass
    return order


def _windows_app_path(exe_name: str) -> str | None:
    if sys.platform != 'win32':
        return None
    try:
        import winreg
        subkey = rf'SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\{exe_name}'
        for root in (winreg.HKEY_CURRENT_USER, winreg.HKEY_LOCAL_MACHINE):
            try:
                with winreg.OpenKey(root, subkey) as key:
                    val = str(winreg.QueryValueEx(key, None)[0]).strip().strip('"')
                    if val and Path(val).is_file():
                        return val
            except OSError:
                continue
    except OSError:
        pass
    return None


def detect_system_browsers() -> dict:
    """Detect real system Chrome/Edge/Chromium executables without launching a browser."""
    preferred_order = _windows_default_browser_order()
    candidates: list[dict[str, str]] = []
    seen: set[str] = set()

    def add_candidate(kind: str, path_str: str | None, source: str) -> None:
        if not path_str:
            return
        norm = str(Path(path_str))
        key = norm.lower() if sys.platform == 'win32' else norm
        if key in seen:
            return
        if Path(norm).is_file():
            seen.add(key)
            candidates.append({'browser': kind, 'executablePath': norm, 'source': source})

    local_app_data = os.environ.get('LOCALAPPDATA', '')
    program_files = os.environ.get('ProgramFiles', r'C:\Program Files')
    program_files_x86 = os.environ.get('ProgramFiles(x86)', r'C:\Program Files (x86)')

    browser_specs = {
        'chrome': {
            'reg': 'chrome.exe',
            'win': [
                str(Path(program_files) / 'Google' / 'Chrome' / 'Application' / 'chrome.exe'),
                str(Path(program_files_x86) / 'Google' / 'Chrome' / 'Application' / 'chrome.exe'),
                str(Path(local_app_data) / 'Google' / 'Chrome' / 'Application' / 'chrome.exe') if local_app_data else '',
            ],
            'darwin': ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'],
            'which': ['google-chrome', 'google-chrome-stable', 'chrome'],
        },
        'msedge': {
            'reg': 'msedge.exe',
            'win': [
                str(Path(program_files) / 'Microsoft' / 'Edge' / 'Application' / 'msedge.exe'),
                str(Path(program_files_x86) / 'Microsoft' / 'Edge' / 'Application' / 'msedge.exe'),
                str(Path(local_app_data) / 'Microsoft' / 'Edge' / 'Application' / 'msedge.exe') if local_app_data else '',
            ],
            'darwin': ['/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'],
            'which': ['microsoft-edge', 'microsoft-edge-stable', 'msedge'],
        },
        'chromium': {
            'reg': '',
            'win': [],
            'darwin': ['/Applications/Chromium.app/Contents/MacOS/Chromium'],
            'which': ['chromium', 'chromium-browser'],
        },
    }

    for kind in [*preferred_order, 'chromium']:
        spec = browser_specs[kind]
        if sys.platform == 'win32':
            if spec['reg']:
                add_candidate(kind, _windows_app_path(spec['reg']), 'registry')
            for path_str in spec['win']:
                add_candidate(kind, path_str, 'standard-path')
        elif sys.platform == 'darwin':
            for path_str in spec['darwin']:
                add_candidate(kind, path_str, 'standard-path')
        for cmd in spec['which']:
            add_candidate(kind, shutil.which(cmd), 'path')

    # Also inspect Playwright's cached Chromium directory (never launching anything).
    pw_dirs: list[Path] = []
    if os.environ.get('PLAYWRIGHT_BROWSERS_PATH'):
        pw_dirs.append(Path(os.environ['PLAYWRIGHT_BROWSERS_PATH']))
    if sys.platform == 'win32' and local_app_data:
        pw_dirs.append(Path(local_app_data) / 'ms-playwright')
    elif sys.platform == 'darwin':
        pw_dirs.append(Path.home() / 'Library' / 'Caches' / 'ms-playwright')
    else:
        xdg = os.environ.get('XDG_CACHE_HOME')
        pw_dirs.append((Path(xdg) if xdg else Path.home() / '.cache') / 'ms-playwright')

    for pw_dir in pw_dirs:
        if not pw_dir.is_dir():
            continue
        try:
            for entry in sorted(pw_dir.glob('chromium-*'), reverse=True):
                for rel in (
                    Path('chrome-win') / 'chrome.exe',
                    Path('chrome-win64') / 'chrome.exe',
                    Path('chrome-mac') / 'Chromium.app' / 'Contents' / 'MacOS' / 'Chromium',
                    Path('chrome-linux') / 'chrome',
                ):
                    add_candidate('chromium', str(entry / rel), 'playwright-cache')
        except OSError:
            continue

    first = candidates[0] if candidates else None
    return {
        'available': bool(first),
        'preferred': first['browser'] if first else None,
        'executablePath': first['executablePath'] if first else None,
        'source': first['source'] if first else None,
        'candidates': candidates,
    }


def _load_valid_cookies(profile_dir: str | None) -> tuple[list[dict], int]:
    """Load non-expired cookies from profileDir/storage-state.json. Returns (valid, total_in_file)."""
    if not profile_dir:
        return [], 0
    state_file = Path(profile_dir) / 'storage-state.json'
    if not state_file.is_file() or state_file.is_symlink():
        return [], 0
    try:
        data = json.loads(state_file.read_text(encoding='utf-8'))
    except (OSError, ValueError):
        return [], 0
    raw = data.get('cookies', []) if isinstance(data, dict) else []
    if not isinstance(raw, list):
        return [], 0
    now = time.time()
    valid: list[dict] = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        name = item.get('name')
        value = item.get('value')
        domain = item.get('domain')
        if not isinstance(name, str) or not name or not isinstance(value, str) or not isinstance(domain, str) or not domain:
            continue
        expires = item.get('expires', -1)
        if isinstance(expires, (int, float)) and expires > 0 and expires <= now:
            continue
        valid.append(item)
    return valid, len(raw)


def _cookie_header_for_url(cookies: list[dict], url: str) -> str:
    parts = urlsplit(url)
    host = (parts.hostname or '').lower()
    path = parts.path or '/'
    pairs: list[str] = []
    for c in cookies:
        dom = (c.get('domain') or '').lower().lstrip('.')
        cpath = c.get('path') or '/'
        if dom and matches(host, dom) and path.startswith(cpath):
            pairs.append(f"{c['name']}={c['value']}")
    return '; '.join(pairs)


def _http_probe(
    url: str,
    *,
    headers: dict[str, str] | None = None,
    cookies: list[dict] | None = None,
    timeout: float = 6.0,
    follow_redirects: bool = True,
    max_redirects: int = 5,
    user_agent: str = _API_USER_AGENT,
) -> dict:
    """Bounded HTTPS probe that resolves DNS to public IPs and returns latency, status, final URL, and body snippet."""
    start = time.monotonic()
    current = url
    visited: set[str] = set()
    hops = max_redirects if follow_redirects else 0
    for _ in range(hops + 1):
        if current in visited:
            return {
                'ok': False,
                'status': 0,
                'final_url': current,
                'content_type': '',
                'body_snippet': '',
                'latency_ms': int((time.monotonic() - start) * 1000),
                'error': 'REDIRECT_LOOP',
            }
        visited.add(current)
        parts = urlsplit(current)
        host = (parts.hostname or '').lower()
        if parts.scheme != 'https' or not host or parts.username is not None or parts.password is not None:
            return {
                'ok': False,
                'status': 0,
                'final_url': current,
                'content_type': '',
                'body_snippet': '',
                'latency_ms': int((time.monotonic() - start) * 1000),
                'error': 'UNSAFE_URL',
            }
        port = parts.port or 443
        if port not in (443, 8443):
            return {
                'ok': False,
                'status': 0,
                'final_url': current,
                'content_type': '',
                'body_snippet': '',
                'latency_ms': int((time.monotonic() - start) * 1000),
                'error': 'UNSAFE_URL',
            }
        try:
            addr_rows = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM, proto=socket.IPPROTO_TCP)
            if not addr_rows or any(
                family not in (socket.AF_INET, socket.AF_INET6) or not _is_public_ip(addr[0])
                for family, _, _, _, addr in addr_rows
            ):
                return {
                    'ok': False,
                    'status': 0,
                    'final_url': current,
                    'content_type': '',
                    'body_snippet': '',
                    'latency_ms': int((time.monotonic() - start) * 1000),
                    'error': 'NON_PUBLIC_HOST',
                }
            req_headers = {
                'User-Agent': user_agent,
                'Accept': 'text/html,application/json,*/*;q=0.8',
                'Accept-Encoding': 'identity',
                'Connection': 'close',
            }
            if headers:
                req_headers.update(headers)
            if cookies:
                cookie_val = _cookie_header_for_url(cookies, current)
                if cookie_val:
                    req_headers['Cookie'] = cookie_val

            sock = None
            last_exc: Exception | None = None
            for family, kind, proto, _, addr in addr_rows[:3]:
                s = socket.socket(family, kind, proto)
                try:
                    s.settimeout(timeout)
                    s.connect(addr)
                    sock = s
                    break
                except OSError as exc:
                    s.close()
                    last_exc = exc
            if sock is None:
                raise OSError('Connection failed') from last_exc

            ssl_ctx = ssl.create_default_context()
            wrapped = ssl_ctx.wrap_socket(sock, server_hostname=host)
            conn = http.client.HTTPSConnection(host, port, timeout=timeout, context=ssl_ctx)
            conn.sock = wrapped
            try:
                target_path = (parts.path or '/') + ('?' + parts.query if parts.query else '')
                conn.request('GET', target_path, headers=req_headers)
                with conn.getresponse() as res:
                    status = res.status
                    location = res.getheader('Location')
                    content_type = res.headers.get_content_type()
                    if status in (301, 302, 303, 307, 308) and location and follow_redirects:
                        next_url = urljoin(current, location)
                        # Drop sensitive headers on cross-origin redirect.
                        if urlsplit(next_url).hostname != host and headers:
                            headers = {k: v for k, v in headers.items() if k.lower() in ('accept',)}
                        current = next_url
                        continue
                    raw = res.read(_BODY_LIMIT)
                    body_snippet = raw.decode('utf-8', errors='replace')
                    return {
                        'ok': True,
                        'status': status,
                        'final_url': current,
                        'content_type': content_type,
                        'body_snippet': body_snippet,
                        'latency_ms': int((time.monotonic() - start) * 1000),
                        'error': None,
                    }
            finally:
                conn.close()
        except (OSError, socket.timeout, ssl.SSLError, http.client.HTTPException, ValueError) as exc:
            return {
                'ok': False,
                'status': 0,
                'final_url': current,
                'content_type': '',
                'body_snippet': '',
                'latency_ms': int((time.monotonic() - start) * 1000),
                'error': type(exc).__name__,
            }
    return {
        'ok': False,
        'status': 0,
        'final_url': current,
        'content_type': '',
        'body_snippet': '',
        'latency_ms': int((time.monotonic() - start) * 1000),
        'error': 'TOO_MANY_REDIRECTS',
    }


def probe_local_runtime() -> dict:
    """Inspect local Python, Playwright, and real system Chrome/Edge/Chromium availability."""
    t0 = time.monotonic()
    py_ver = f'{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}'
    py_ok = sys.version_info >= (3, 11)
    has_pw = importlib.util.find_spec('playwright') is not None
    browser_info = detect_system_browsers()
    elapsed = int((time.monotonic() - t0) * 1000)

    items = [
        {
            'id': 'runtime-python',
            'category': 'runtime',
            'label': 'Python 3.11+ 运行时',
            'status': 'ready' if py_ok else 'failed',
            'latencyMs': elapsed,
            'code': 'OK' if py_ok else 'PYTHON_VERSION_UNSUPPORTED',
            'summary': f'Python {py_ver} 就绪' if py_ok else f'Python {py_ver} 版本过低（需 3.11+）',
            'detail': f'当前解释器版本 {py_ver}',
        },
        {
            'id': 'runtime-playwright',
            'category': 'runtime',
            'label': 'Playwright 浏览器驱动',
            'status': 'ready' if has_pw else 'failed',
            'latencyMs': elapsed,
            'code': 'OK' if has_pw else 'PLAYWRIGHT_MISSING',
            'summary': 'Playwright Python 驱动已就绪' if has_pw else '未安装 Playwright 驱动',
            'detail': '已检测到 playwright 模块' if has_pw else '请运行 pip install playwright 以启用机构浏览器登录',
        },
        {
            'id': 'runtime-browser',
            'category': 'runtime',
            'label': '本机 Chrome / Edge 浏览器',
            'status': 'ready' if browser_info['available'] else 'failed',
            'latencyMs': elapsed,
            'code': 'OK' if browser_info['available'] else 'BROWSER_UNAVAILABLE',
            'summary': (
                f"已检测到本机浏览器（{browser_info['preferred']}）"
                if browser_info['available']
                else '未检测到可用的 Chrome / Edge / Chromium'
            ),
            'detail': (
                f"来源：{browser_info['source']}"
                if browser_info['available']
                else '请安装 Google Chrome 或 Microsoft Edge，或运行 python -m playwright install chromium'
            ),
        },
    ]

    return {
        'pythonOk': py_ok,
        'pythonVersion': py_ver,
        'playwrightInstalled': has_pw,
        'browserAvailable': browser_info['available'],
        'detectedBrowser': browser_info['preferred'],
        'ready': py_ok and has_pw and browser_info['available'],
        'channels': items,
    }


def _relevant_session_cookies(method: str, route_host: str, cookies: list[dict]) -> list[dict]:
    if method == 'webvpn':
        return [c for c in cookies if matches(c.get('domain', ''), route_host)]
    if method == 'ezproxy':
        return [c for c in cookies if is_proxy_host(c.get('domain', ''), route_host)]
    # CARSI: federated Shibboleth/SAML/IdP/CARSI or publisher resource cookies
    matched = []
    for c in cookies:
        name = (c.get('name') or '').lower()
        dom = (c.get('domain') or '').lower().lstrip('.')
        if (
            'shibsession' in name
            or 'saml' in name
            or 'carsi' in name
            or matches(dom, 'carsi.edu.cn')
            or dom.endswith('.edu.cn')
            or any(matches(dom, res) for res in RESOURCES)
        ):
            matched.append(c)
    return matched


# The site root shows the public school picker even with a live federation
# session. This protected catalogue redirects anonymous visitors to the picker.
CARSI_ENTRY = 'https://ds.carsi.edu.cn/resource/resource.php'


async def carsi_identity_visible(page):
    """Use the same rendered identity for interactive login and saved-state probes."""
    try:
        return await page.evaluate(r"""() => {
            if (!['https://ds.carsi.edu.cn', 'https://www.carsi.edu.cn',
                  'https://carsi.edu.cn'].includes(location.origin)) return false;
            if (/^\/login(?:\/|$)/i.test(location.pathname)) return false;
            const visible = el => el.checkVisibility({visibilityProperty: true}) && el.getClientRects().length;
            const challenges = document.querySelectorAll('#idpForm, form[action*="login" i], input[type="password"]');
            if ([...challenges].some(visible)) return false;

            // #userlogin is also the account menu after SSO. Check its label,
            // never the mere presence of a menu, resource list or cookie.
            const header = [...document.querySelectorAll('#userlogin, #loginDomain')].find(visible);
            const text = (header || document.body)?.innerText.trim().replace(/\s+/g, ' ') || '';
            const label = text.replace(/退出登录|退出登入/g, '退出');
            if (/登录|登入|选择学校|選校/.test(label)) return false;
            if (!header && !/退出/.test(label)) return false;
            return /^.{2,80}?(?:同学|老师|教职工|用户)(?:\s|退出|$)/u.test(label);
        }""")
    except Exception:
        # A redirect can replace the execution context between checks.
        return False


async def _verify_carsi_browser(state_file, timeout):
    from playwright.async_api import async_playwright
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(headless=True, channel=detect_system_browsers()['preferred'] or None,
                                           timeout=7000)
        try:
            context = await browser.new_context(storage_state=str(state_file), service_workers='block')
            page = await context.new_page()
            response = await page.goto(CARSI_ENTRY, wait_until='domcontentloaded', timeout=timeout * 1000)
            if not response or not response.ok:
                return 'degraded'
            deadline = time.monotonic() + min(timeout, 4)
            while time.monotonic() < deadline:
                if await carsi_identity_visible(page):
                    return 'ready'
                await asyncio.sleep(.2)
            parts = urlsplit(page.url)
            if (parts.hostname == 'ds.carsi.edu.cn' and parts.path.startswith('/login/')
                    and await page.locator('#userlogin').is_visible()):
                return 'auth_required'
            return 'degraded'
        finally:
            await browser.close()


def _probe_carsi(route, profile_dir, timeout):
    start = time.monotonic()
    state = Path(profile_dir) / 'storage-state.json'
    try:
        status = asyncio.run(_verify_carsi_browser(state, timeout))
    except Exception:
        # Browser errors can include sensitive SSO URLs.
        status = 'degraded'
    code, summary = {
        'ready': ('SESSION_VALID', 'CARSI 已确认学校身份，具体论文权限以出版方为准'),
        'auth_required': ('LOGIN_REQUIRED', 'CARSI 仍显示选校登录页，请在机构窗口完成学校认证'),
        'degraded': ('BROWSER_VERIFY_REQUIRED', '暂时无法核实 CARSI 身份，已保留本机会话，请稍后再检测'),
    }[status]
    return {
        'id': 'institutional', 'category': 'institutional', 'label': route.label,
        'status': status, 'code': code, 'summary': summary, 'detail': summary,
        'latencyMs': int((time.monotonic() - start) * 1000),
    }, status == 'ready'


def probe_institutional(req: dict, *, timeout: float = 6.0) -> tuple[dict, bool]:
    """Probe gateway reachability and saved institutional session validity.

    Returns (channel_result, session_authenticated).
    Never reports an HTTP 200 login/SSO screen as authenticated.
    """
    platform = req.get('platform') or 'carsi'
    profile_dir = req.get('profileDir')
    try:
        route, = routes({
            'platform': platform,
            **({'institution': req['institution']} if req.get('institution') is not None else {}),
        })
    except ChannelError as exc:
        return (
            {
                'id': 'institutional',
                'category': 'institutional',
                'label': '机构授权通道',
                'status': 'unconfigured' if exc.code == 'INSTITUTION_CONFIG_REQUIRED' else 'failed',
                'latencyMs': 0,
                'code': exc.code,
                'summary': '尚未配置学校网关入口' if exc.code == 'INSTITUTION_CONFIG_REQUIRED' else '机构配置无效',
                'detail': str(exc),
            },
            False,
        )

    route_host = (urlsplit(route.url).hostname or '').lower()
    if route.platform == 'carsi' and profile_dir:
        state = Path(profile_dir) / 'storage-state.json'
        if state.is_file() and not state.is_symlink():
            return _probe_carsi(route, profile_dir, timeout)
    valid_cookies, total_cookies = _load_valid_cookies(profile_dir)
    relevant = _relevant_session_cookies(route.platform, route_host, valid_cookies)

    if not relevant:
        # Still probe gateway reachability to distinguish unreachable network vs missing/expired session.
        probe_url = f'https://{route_host}/login' if route.platform == 'ezproxy' else route.url
        res = _http_probe(probe_url, timeout=timeout, user_agent=_BROWSER_USER_AGENT)
        if not res['ok']:
            return (
                {
                    'id': 'institutional',
                    'category': 'institutional',
                    'label': route.label,
                    'status': 'failed',
                    'latencyMs': res['latency_ms'],
                    'code': 'GATEWAY_UNREACHABLE',
                    'summary': f'{route.label} 无法连接',
                    'detail': f'网络探测失败（{res["error"] or "NETWORK_ERROR"}）',
                },
                False,
            )
        expired = total_cookies > 0
        return (
            {
                'id': 'institutional',
                'category': 'institutional',
                'label': route.label,
                'status': 'expired' if expired else 'auth_required',
                'latencyMs': res['latency_ms'],
                'code': 'SESSION_EXPIRED' if expired else 'SESSION_MISSING',
                'summary': (
                    f'{route.label} 已保存的登录凭证已过期，请重新登录'
                    if expired
                    else f'{route.label} 入口可达，尚未完成登录'
                ),
                'detail': f'入口响应 HTTP {res["status"]}；需由本人在可见浏览器完成校园认证',
            },
            False,
        )

    # Real authenticated probe with saved cookies.
    if route.platform == 'ezproxy':
        probe_url = f'https://{route_host}/login'
        res = _http_probe(probe_url, cookies=valid_cookies, timeout=timeout, user_agent=_BROWSER_USER_AGENT)
        if not res['ok']:
            return (
                {
                    'id': 'institutional',
                    'category': 'institutional',
                    'label': route.label,
                    'status': 'failed',
                    'latencyMs': res['latency_ms'],
                    'code': 'GATEWAY_UNREACHABLE',
                    'summary': f'{route.label} 无法连接',
                    'detail': f'网络探测失败（{res["error"] or "NETWORK_ERROR"}）',
                },
                False,
            )
        final_host = (urlsplit(res['final_url']).hostname or '').lower()
        if (
            res['status'] in (401, 403)
            or is_login_like_url(res['final_url'])
            or looks_like_login_html(res['body_snippet'])
            or (not is_proxy_host(final_host, route_host) and any(x in final_host for x in ('idp.', 'sso.', 'shibboleth', 'auth.')))
        ):
            return (
                {
                    'id': 'institutional',
                    'category': 'institutional',
                    'label': route.label,
                    'status': 'expired',
                    'latencyMs': res['latency_ms'],
                    'code': 'SESSION_EXPIRED',
                    'summary': f'{route.label} 会话已失效，需要重新登录',
                    'detail': '使用已保存会话访问代理入口时仍被要求登录认证',
                },
                False,
            )
        if res['status'] == 200:
            return (
                {
                    'id': 'institutional',
                    'category': 'institutional',
                    'label': route.label,
                    'status': 'ready',
                    'latencyMs': res['latency_ms'],
                    'code': 'SESSION_VALID',
                    'summary': f'{route.label} 会话有效',
                    'detail': f'已核验代理会话有效（{len(relevant)} 条有效 Cookie）',
                },
                True,
            )
        return (
            {
                'id': 'institutional',
                'category': 'institutional',
                'label': route.label,
                'status': 'degraded',
                'latencyMs': res['latency_ms'],
                'code': 'SESSION_UNVERIFIED',
                'summary': f'{route.label} 返回异常状态 HTTP {res["status"]}',
                'detail': '无法确认代理会话是否有效，建议重新登录验证',
            },
            False,
        )

    if route.platform == 'webvpn':
        res = _http_probe(route.url, cookies=valid_cookies, timeout=timeout, user_agent=_BROWSER_USER_AGENT)
        if not res['ok']:
            return (
                {
                    'id': 'institutional',
                    'category': 'institutional',
                    'label': route.label,
                    'status': 'failed',
                    'latencyMs': res['latency_ms'],
                    'code': 'GATEWAY_UNREACHABLE',
                    'summary': f'{route.label} 无法连接',
                    'detail': f'网络探测失败（{res["error"] or "NETWORK_ERROR"}）',
                },
                False,
            )
        final_host = (urlsplit(res['final_url']).hostname or '').lower()
        if (
            res['status'] in (401, 403)
            or is_login_like_url(res['final_url'])
            or looks_like_login_html(res['body_snippet'])
            or not matches(final_host, route_host)
        ):
            return (
                {
                    'id': 'institutional',
                    'category': 'institutional',
                    'label': route.label,
                    'status': 'expired',
                    'latencyMs': res['latency_ms'],
                    'code': 'SESSION_EXPIRED',
                    'summary': f'{route.label} 会话已失效，需要重新登录',
                    'detail': '访问校园 WebVPN 时被重定向至认证页或返回登录表单',
                },
                False,
            )
        if res['status'] == 200:
            return (
                {
                    'id': 'institutional',
                    'category': 'institutional',
                    'label': route.label,
                    'status': 'ready',
                    'latencyMs': res['latency_ms'],
                    'code': 'SESSION_VALID',
                    'summary': f'{route.label} 会话有效',
                    'detail': f'已核验校园 WebVPN 会话有效（{len(relevant)} 条有效 Cookie）',
                },
                True,
            )
        return (
            {
                'id': 'institutional',
                'category': 'institutional',
                'label': route.label,
                'status': 'degraded',
                'latencyMs': res['latency_ms'],
                'code': 'SESSION_UNVERIFIED',
                'summary': f'{route.label} 返回异常状态 HTTP {res["status"]}',
                'detail': '网关返回非 200 响应，建议重新登录验证',
            },
            False,
        )

    raise ChannelError('INVALID_REQUEST', 'Unsupported platform.')


def _probe_single_oa(channel_id: str, req: dict, timeout: float) -> dict:
    if channel_id == 'arxiv':
        res = _http_probe(
            'https://export.arxiv.org/api/query?id_list=1706.03762&max_results=1',
            headers={'Accept': 'application/atom+xml'},
            timeout=timeout,
        )
        if not res['ok']:
            return _oa_result('arxiv', 'arXiv', 'failed', res['latency_ms'], 'NETWORK_ERROR', 'arXiv 无法连接', f'网络错误：{res["error"]}')
        if res['status'] == 200:
            return _oa_result('arxiv', 'arXiv', 'ready', res['latency_ms'], 'OK', 'arXiv 开放接口连通', 'HTTP 200')
        if res['status'] == 429:
            return _oa_result('arxiv', 'arXiv', 'degraded', res['latency_ms'], 'RATE_LIMITED', 'arXiv 当前限流', 'HTTP 429')
        return _oa_result('arxiv', 'arXiv', 'failed', res['latency_ms'], 'HTTP_ERROR', f'arXiv 返回 HTTP {res["status"]}', f'HTTP {res["status"]}')

    if channel_id == 'plos':
        res = _http_probe(
            'https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0000308',
            headers={'Accept': 'text/html'},
            timeout=timeout,
        )
        if not res['ok']:
            return _oa_result('plos', 'PLOS', 'failed', res['latency_ms'], 'NETWORK_ERROR', 'PLOS 无法连接', f'网络错误：{res["error"]}')
        if res['status'] == 200:
            return _oa_result('plos', 'PLOS', 'ready', res['latency_ms'], 'OK', 'PLOS 开放获取连通', 'HTTP 200')
        if res['status'] == 429:
            return _oa_result('plos', 'PLOS', 'degraded', res['latency_ms'], 'RATE_LIMITED', 'PLOS 当前限流', 'HTTP 429')
        return _oa_result('plos', 'PLOS', 'failed', res['latency_ms'], 'HTTP_ERROR', f'PLOS 返回 HTTP {res["status"]}', f'HTTP {res["status"]}')

    if channel_id == 'europepmc':
        res = _http_probe(
            'https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=DOI%3A%2210.1371%2Fjournal.pone.0000308%22&format=json&pageSize=1',
            headers={'Accept': 'application/json'},
            timeout=timeout,
        )
        if not res['ok']:
            return _oa_result('europepmc', 'Europe PMC', 'failed', res['latency_ms'], 'NETWORK_ERROR', 'Europe PMC 无法连接', f'网络错误：{res["error"]}')
        if res['status'] == 200:
            return _oa_result('europepmc', 'Europe PMC', 'ready', res['latency_ms'], 'OK', 'Europe PMC 开放接口连通', 'HTTP 200')
        if res['status'] == 429:
            return _oa_result('europepmc', 'Europe PMC', 'degraded', res['latency_ms'], 'RATE_LIMITED', 'Europe PMC 当前限流', 'HTTP 429')
        return _oa_result('europepmc', 'Europe PMC', 'failed', res['latency_ms'], 'HTTP_ERROR', f'Europe PMC 返回 HTTP {res["status"]}', f'HTTP {res["status"]}')

    if channel_id == 'openalex':
        creds = req.get('credentials') if isinstance(req.get('credentials'), dict) else {}
        key = creds.get('openalexKey') if isinstance(creds.get('openalexKey'), str) else ''
        url = 'https://api.openalex.org/works/doi:10.1371/journal.pone.0000308'
        if key:
            url += '?' + urlencode({'api_key': key})
        res = _http_probe(url, headers={'Accept': 'application/json'}, timeout=timeout)
        if not res['ok']:
            return _oa_result('openalex', 'OpenAlex', 'failed', res['latency_ms'], 'NETWORK_ERROR', 'OpenAlex 无法连接', f'网络错误：{res["error"]}')
        if res['status'] == 200:
            return _oa_result('openalex', 'OpenAlex', 'ready', res['latency_ms'], 'OK', 'OpenAlex 开放接口连通', 'HTTP 200')
        if res['status'] in (401, 403):
            return _oa_result('openalex', 'OpenAlex', 'auth_required', res['latency_ms'], 'ACCESS_DENIED', 'OpenAlex API Key 鉴权失败', f'HTTP {res["status"]}')
        if res['status'] == 429:
            return _oa_result('openalex', 'OpenAlex', 'degraded', res['latency_ms'], 'RATE_LIMITED', 'OpenAlex 当前限流', 'HTTP 429')
        return _oa_result('openalex', 'OpenAlex', 'failed', res['latency_ms'], 'HTTP_ERROR', f'OpenAlex 返回 HTTP {res["status"]}', f'HTTP {res["status"]}')

    if channel_id == 'unpaywall':
        email = req.get('scholarMailto') if isinstance(req.get('scholarMailto'), str) else ''
        if _is_placeholder_email(email):
            return _oa_result(
                'unpaywall',
                'Unpaywall',
                'unconfigured',
                0,
                'UNPAYWALL_EMAIL_REQUIRED',
                '未配置真实联系邮箱（scholarMailto）',
                'Unpaywall 官方 API 要求提供真实联系邮箱',
            )
        url = 'https://api.unpaywall.org/v2/' + quote('10.1371/journal.pone.0000308', safe='') + '?' + urlencode({'email': email.strip()})
        res = _http_probe(url, headers={'Accept': 'application/json'}, timeout=timeout)
        if not res['ok']:
            return _oa_result('unpaywall', 'Unpaywall', 'failed', res['latency_ms'], 'NETWORK_ERROR', 'Unpaywall 无法连接', f'网络错误：{res["error"]}')
        if res['status'] == 200:
            return _oa_result('unpaywall', 'Unpaywall', 'ready', res['latency_ms'], 'OK', 'Unpaywall 开放接口连通', 'HTTP 200')
        if res['status'] == 422:
            return _oa_result('unpaywall', 'Unpaywall', 'failed', res['latency_ms'], 'INVALID_EMAIL', 'Unpaywall 拒绝了当前联系邮箱', 'HTTP 422')
        if res['status'] == 429:
            return _oa_result('unpaywall', 'Unpaywall', 'degraded', res['latency_ms'], 'RATE_LIMITED', 'Unpaywall 当前限流', 'HTTP 429')
        return _oa_result('unpaywall', 'Unpaywall', 'failed', res['latency_ms'], 'HTTP_ERROR', f'Unpaywall 返回 HTTP {res["status"]}', f'HTTP {res["status"]}')

    if channel_id == 'elsevier':
        creds = req.get('credentials') if isinstance(req.get('credentials'), dict) else {}
        api_key = creds.get('apiKey') if isinstance(creds.get('apiKey'), str) else ''
        inst_token = creds.get('instToken') if isinstance(creds.get('instToken'), str) else ''
        if not api_key:
            return _oa_result(
                'elsevier',
                'Elsevier TDM API',
                'unconfigured',
                0,
                'ELSEVIER_KEY_REQUIRED',
                '未配置 ELSEVIER_API_KEY',
                '在凭据中配置 Elsevier API Key 后可启用官方 TDM 全文通道',
            )
        headers = {'Accept': 'application/json', 'X-ELS-APIKey': api_key}
        if inst_token:
            headers['X-ELS-Insttoken'] = inst_token
        res = _http_probe(
            'https://api.elsevier.com/content/article/doi/10.1016/j.cell.2020.02.052',
            headers=headers,
            timeout=timeout,
            follow_redirects=False,
        )
        if not res['ok']:
            return _oa_result('elsevier', 'Elsevier TDM API', 'failed', res['latency_ms'], 'NETWORK_ERROR', 'Elsevier API 无法连接', f'网络错误：{res["error"]}')
        if res['status'] == 200:
            return _oa_result('elsevier', 'Elsevier TDM API', 'ready', res['latency_ms'], 'OK', 'Elsevier 官方 API 鉴权连通', 'HTTP 200')
        if res['status'] in (401, 403):
            return _oa_result('elsevier', 'Elsevier TDM API', 'auth_required', res['latency_ms'], 'ACCESS_DENIED', 'Elsevier API Key 鉴权被拒', f'HTTP {res["status"]}')
        if res['status'] == 429:
            return _oa_result('elsevier', 'Elsevier TDM API', 'degraded', res['latency_ms'], 'RATE_LIMITED', 'Elsevier API 当前限流', 'HTTP 429')
        return _oa_result('elsevier', 'Elsevier TDM API', 'failed', res['latency_ms'], 'HTTP_ERROR', f'Elsevier API 返回 HTTP {res["status"]}', f'HTTP {res["status"]}')

    raise ChannelError('INVALID_REQUEST', f'Unknown OA channel: {channel_id}')


def _oa_result(
    channel_id: str,
    label: str,
    status: str,
    latency_ms: int,
    code: str,
    summary: str,
    detail: str,
) -> dict:
    return {
        'id': channel_id,
        'category': 'oa',
        'label': label,
        'status': status,
        'latencyMs': latency_ms,
        'code': code,
        'summary': summary,
        'detail': detail,
    }


def probe_channels(request: dict) -> dict:
    """Execute bounded local runtime, institutional, and OA/API channel probes."""
    if not isinstance(request, dict):
        return {'version': 1, 'ok': False, 'code': 'INVALID_REQUEST', 'reason': 'Invalid probe request.'}
    allowed_keys = {'version', 'action', 'platform', 'institution', 'profileDir', 'scholarMailto', 'credentials', 'timeoutSeconds'}
    if request.keys() - allowed_keys:
        return {'version': 1, 'ok': False, 'code': 'INVALID_REQUEST', 'reason': 'Unexpected probe request fields.'}

    raw_timeout = request.get('timeoutSeconds', 6)
    if not isinstance(raw_timeout, (int, float)) or not (1 <= float(raw_timeout) <= 20):
        return {'version': 1, 'ok': False, 'code': 'INVALID_REQUEST', 'reason': 'timeoutSeconds must be between 1 and 20.'}
    timeout = float(raw_timeout)

    profile_dir = request.get('profileDir')
    if profile_dir is not None:
        if not isinstance(profile_dir, str) or not Path(profile_dir).is_absolute() or Path(profile_dir).is_symlink():
            return {'version': 1, 'ok': False, 'code': 'INVALID_REQUEST', 'reason': 'Invalid profile directory.'}

    runtime = probe_local_runtime()
    oa_ids = ('arxiv', 'plos', 'europepmc', 'openalex', 'unpaywall', 'elsevier')

    with ThreadPoolExecutor(max_workers=7) as pool:
        inst_future = pool.submit(probe_institutional, request, timeout=timeout)
        oa_futures = [(cid, pool.submit(_probe_single_oa, cid, request, timeout)) for cid in oa_ids]
        inst_channel, session_authenticated = inst_future.result()
        oa_channels = [fut.result() for _, fut in oa_futures]

    return {
        'version': 1,
        'ok': True,
        'probedAt': int(time.time() * 1000),
        'sessionAuthenticated': session_authenticated,
        'runtime': {
            'pythonOk': runtime['pythonOk'],
            'pythonVersion': runtime['pythonVersion'],
            'playwrightInstalled': runtime['playwrightInstalled'],
            'browserAvailable': runtime['browserAvailable'],
            'detectedBrowser': runtime['detectedBrowser'],
            'ready': runtime['ready'],
        },
        'channels': [*runtime['channels'], inst_channel, *oa_channels],
    }
