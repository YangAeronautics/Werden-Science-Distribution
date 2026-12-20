"""User-operated institutional browser channel with private local profile persistence."""
import asyncio
import errno
import hashlib
import html
import json
import os
import re
from pathlib import Path
import shutil
import sys
import tempfile
import time
from urllib.parse import quote, urljoin, urlsplit

from .probe import CARSI_ENTRY, carsi_identity_visible, detect_system_browsers, probe_channels
from .publisher import article_pdf
from .routes import (
    ChannelError,
    RESOURCES,
    approved_login_url,
    approved_url,
    is_login_like_url,
    is_proxy_host,
    matches,
    routes,
)


MAX_BYTES = 64 * 1024 * 1024
SESSION_SECONDS = 300
MIN_WAIT_SECONDS = 30
MAX_WAIT_SECONDS = 600


def failure(code, reason):
    return {'version': 1, 'ok': False, 'code': code, 'reason': reason}


def _emit_login_event(state: str, detected_browser: str | None = None):
    """Emit structured, secret-free login lifecycle progress on stderr for the host."""
    payload = {'state': state}
    if detected_browser:
        payload['detectedBrowser'] = detected_browser
    try:
        sys.stderr.write('WERDEN_LOGIN_EVENT:' + json.dumps(payload, ensure_ascii=True, separators=(',', ':')) + '\n')
        sys.stderr.flush()
    except OSError:
        pass


def login(request):
    """Discovery only. Returning an official route is not evidence of access."""
    try:
        return {'version': 1, 'ok': True, 'status': 'action_required', 'degraded': True,
                'reason': '入口不是授权或下载成功。选择单篇交互获取后，请本人在独立窗口登录并点击官方下载。',
                'routes': [r.public() for r in routes(request)]}
    except ChannelError as exc:
        return failure(exc.code, str(exc))


def _stage(download_path, stage, platform, *, doi=None):
    # Read only the browser-reported finished file, never a caller-specified PDF.
    size = download_path.stat().st_size
    if not 16 < size <= MAX_BYTES:
        raise ChannelError('INVALID_PDF', 'Downloaded file is empty or exceeds 64 MiB.')
    with download_path.open('rb') as source:
        if not source.read(8).startswith(b'%PDF-'):
            raise ChannelError('INVALID_PDF', 'Expected an original PDF, not a login page, CAJ or archive.')
        source.seek(max(0, size - 1024))
        if not source.read().rstrip().endswith(b'%%EOF'):
            raise ChannelError('INVALID_PDF', 'Incomplete PDF; nothing was delivered.')
        source.seek(0)
        digest = hashlib.sha256()
        dest = stage / 'paper.pdf'
        # Stage is a fresh private host-owned directory. Never overwrite an earlier result.
        with dest.open('xb') as output:
            try:
                while chunk := source.read(1024 * 1024):
                    digest.update(chunk)
                    output.write(chunk)
            except BaseException:
                output.close()
                dest.unlink(missing_ok=True)
                raise
    return {'version': 1, 'ok': True, 'file': 'paper.pdf', 'bytes': size,
            'sha256': digest.hexdigest(), 'source': 'institutional-' + platform,
            'metadata': {'doi': doi} if doi else {}, 'artifacts': [],
            'warnings': [] if doi else ['INSTITUTIONAL_USER_CONFIRMED']}


def _ensure_private_dir(path: Path):
    path.mkdir(parents=True, exist_ok=True)
    if path.is_symlink() or not path.is_dir():
        raise ChannelError('INVALID_REQUEST', 'Profile directory must be a private local directory.')
    try:
        os.chmod(path, 0o700)
    except OSError:
        pass


def _validate_profile_dir(raw_dir) -> Path | None:
    if raw_dir is None:
        return None
    if not isinstance(raw_dir, str) or not raw_dir.strip():
        raise ChannelError('INVALID_REQUEST', 'Invalid profile directory.')
    p = Path(raw_dir)
    if not p.is_absolute() or p.is_symlink() or not p.is_dir():
        raise ChannelError('INVALID_REQUEST', 'Profile directory must exist as a private absolute directory.')
    return p


async def _seed_storage_state(context, storage_state_path: Path) -> int:
    """Restore unexpired cookies (including session cookies) from private local storage-state.json."""
    if not storage_state_path.is_file() or storage_state_path.is_symlink():
        return 0
    try:
        data = json.loads(storage_state_path.read_text(encoding='utf-8'))
    except (OSError, ValueError):
        return 0
    raw = data.get('cookies', []) if isinstance(data, dict) else []
    if not isinstance(raw, list):
        return 0
    now = time.time()
    restorable = []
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
        cookie = {
            'name': name,
            'value': value,
            'domain': domain,
            'path': item.get('path') if isinstance(item.get('path'), str) else '/',
            'httpOnly': bool(item.get('httpOnly', False)),
            'secure': bool(item.get('secure', False)),
        }
        same_site = item.get('sameSite')
        if same_site in ('Strict', 'Lax', 'None'):
            cookie['sameSite'] = same_site
        if isinstance(expires, (int, float)) and expires > now:
            cookie['expires'] = expires
        restorable.append(cookie)
    if not restorable:
        return 0
    try:
        await context.add_cookies(restorable)
        return len(restorable)
    except Exception:
        return 0


async def _save_storage_state(context, storage_state_path: Path, route) -> int:
    """Persist Playwright storage state atomically inside the private profile directory."""
    tmp_path = storage_state_path.with_suffix('.tmp')
    try:
        state = await context.storage_state()
        # Edge may also populate its own start-page state in a dedicated profile.
        cookies = [cookie for cookie in state['cookies']
                   if approved_login_url('https://' + cookie['domain'].lstrip('.') + '/', route)]
        origins = [item for item in state['origins'] if approved_login_url(item['origin'], route)]
        payload = json.dumps({'cookies': cookies, 'origins': origins}, ensure_ascii=False, separators=(',', ':'))
        tmp_path.write_text(payload, encoding='utf-8')
        try:
            os.chmod(tmp_path, 0o600)
        except OSError:
            pass
        os.replace(tmp_path, storage_state_path)
        return len(cookies)
    except Exception as exc:
        tmp_path.unlink(missing_ok=True)
        if isinstance(exc, OSError) and exc.errno == errno.ENOSPC:
            raise ChannelError('SESSION_STORAGE_FULL', 'Not enough space to save institutional session.') from exc
        raise ChannelError('STAGE_ERROR', 'Cannot save institutional session.') from exc


async def decision(page, title, message, button):
    # A separate, offline context, never injected into a publisher or SSO document.
    await page.set_content('<!doctype html><html lang="zh"><meta charset="utf-8"><title>ScanSci · 授权交付</title>'
                           '<main style="max-width:45rem;margin:10vh auto;font:18px/1.65 system-ui">'
                           f'<h1>{html.escape(title)}</h1><p style="white-space:pre-wrap">{html.escape(message)}</p>'
                           f'<button id="accept">{html.escape(button)}</button> <button id="cancel">取消</button></main>'
                           '<script>for (const b of document.querySelectorAll("button")) b.onclick=e=>{if(e.isTrusted) document.body.dataset.choice=b.id}</script>')
    await page.bring_to_front()
    handle = await page.wait_for_function('() => document.body.dataset.choice || false', timeout=0)
    if await handle.json_value() != 'accept':
        raise ChannelError('USER_CANCELLED', 'User declined the institutional operation.')


async def _render_login_control_tab(page, route, warning=''):
    warn_html = (
        f'<p id="warn" style="color:#b42318;background:#fef3f2;border:1px solid #fecdca;padding:12px 14px;border-radius:8px">{html.escape(warning)}</p>'
        if warning
        else ''
    )
    await page.set_content(
        '<!doctype html><html lang="zh"><meta charset="utf-8"><title>Werden · 机构登录引导</title>'
        '<main style="max-width:44rem;margin:8vh auto;padding:24px;font:16px/1.65 system-ui;color:#111827">'
        f'<h1 style="margin:0 0 12px;font-size:22px">机构授权登录 · {html.escape(route.label)}</h1>'
        f'<p style="margin:0 0 16px;color:#4b5563">官方入口：<code>{html.escape(route.url)}</code></p>'
        '<ol style="margin:0 0 20px;padding-left:20px;color:#374151">'
        '<li>请在相邻标签页中使用本人学校/机构账号完成登录（支持统一身份认证、扫码与二次验证）。</li>'
        '<li>登录完成后，程序会自动识别会话并保存；若自动检测未触发，可点击下方按钮手动确认保存。</li>'
        '<li>密码仅在官方校园页面输入，不会经过或保存于 Werden。</li>'
        '</ol>'
        f'{warn_html}'
        '<div style="display:flex;gap:12px;margin-top:20px">'
        '<button id="confirm-login" style="padding:10px 18px;font-size:15px;font-weight:600;border:none;border-radius:8px;background:#111827;color:#fff;cursor:pointer">我已完成登录，保存会话</button>'
        '<button id="cancel-login" style="padding:10px 16px;font-size:15px;border:1px solid #d1d5db;border-radius:8px;background:#fff;color:#374151;cursor:pointer">取消登录</button>'
        '</div>'
        '</main>'
        '<script>document.body.dataset.choice="";'
        'for (const b of document.querySelectorAll("button")) '
        'b.onclick=e=>{if(e.isTrusted) document.body.dataset.choice=b.id}</script>'
    )


async def _page_has_password_form(page) -> bool:
    try:
        return bool(await page.evaluate(
            '() => Boolean(document.querySelector(\'input[type="password"]\'))'
        ))
    except Exception:
        return False


def _cookies_confirm_login(route, cookies: list[dict], active_urls: list[str]) -> bool:
    """Return True when cookies + current non-login URL prove an authenticated institutional session."""
    route_host = (urlsplit(route.url).hostname or '').lower()
    now = time.time()
    valid = [
        c for c in cookies
        if isinstance(c, dict)
        and c.get('name')
        and c.get('domain')
        and not (isinstance(c.get('expires'), (int, float)) and c['expires'] > 0 and c['expires'] <= now)
    ]
    non_login_urls = [u for u in active_urls if u.startswith('https://') and not is_login_like_url(u)]
    if not non_login_urls:
        return False

    if route.platform == 'webvpn':
        on_gateway = any(matches((urlsplit(u).hostname or '').lower(), route_host) for u in non_login_urls)
        if not on_gateway:
            return False
        gw_cookies = [c for c in valid if matches(c.get('domain', ''), route_host)]
        if any(
            (c.get('name') or '').lower().startswith(('wengine_vpn_ticket', 'show_vpn', 'refresh', 'sid', 'session'))
            or 'ticket' in (c.get('name') or '').lower()
            or 'token' in (c.get('name') or '').lower()
            for c in gw_cookies
        ):
            return True
        return bool(gw_cookies) and any(
            any(seg in urlsplit(u).path.lower() for seg in ('/portal/', '/https/', '/http/'))
            for u in non_login_urls
        )

    if route.platform == 'ezproxy':
        has_proxy_cookie = any(is_proxy_host(c.get('domain', ''), route_host) for c in valid)
        if not has_proxy_cookie:
            return False
        return any(
            is_proxy_host((urlsplit(u).hostname or '').lower(), route_host)
            for u in non_login_urls
        )

    # Only accept a publisher's own federated session on that publisher.
    return any(
        matches(urlsplit(url).hostname, resource)
        and matches(cookie['domain'], resource)
        and 'shibsession' in cookie['name'].lower()
        for url in non_login_urls for resource in RESOURCES for cookie in valid
    )


async def _detect_auto_login(context, portal_pages, route) -> bool:
    urls = []
    for page in portal_pages:
        if page.is_closed():
            continue
        url = page.url
        if not approved_login_url(url, route) or await _page_has_password_form(page):
            continue
        if route.platform == 'carsi':
            if await carsi_identity_visible(page):
                return True
            # CARSI often redirects to a publisher/resource shell after SSO.
            # Accept only a verified federated session cookie on that official resource.
            if _cookies_confirm_login(route, await context.cookies(), [url]):
                return True
            continue
        urls.append(url)
    return bool(urls) and _cookies_confirm_login(route, await context.cookies(), urls)


async def _receive(browser, route, query, stage):
    control = await browser.new_context(offline=True)
    portal = await browser.new_context(accept_downloads=True, service_workers='block')
    try:
        confirm = await control.new_page()
        await decision(confirm, '单篇机构下载', f'目标：{query}\n入口：{route.label} · {route.url}\n仅使用本人有权访问的官方服务。请手动登录、查找这篇文献并点击 PDF 下载；未订阅或被拦截时请停止。', '打开官方入口')
        async def restrict(request_route):
            if approved_url(request_route.request.url, route):
                await request_route.continue_()
            else:
                await request_route.abort('blockedbyclient')
        await portal.route('**/*', restrict)
        future = asyncio.get_running_loop().create_future()

        def capture(item):
            if not future.done():
                future.set_result(item)
        portal.on('page', lambda p: p.on('download', capture))
        page = await portal.new_page()
        await page.goto(CARSI_ENTRY if route.platform == 'carsi' else route.url, wait_until='commit', timeout=30000)
        await page.bring_to_front()
        # A download can originate on another tab opened by a publisher.
        while not future.done():
            if not portal.pages or confirm.is_closed():
                raise ChannelError('USER_CANCELLED', 'The institutional browser was closed.')
            await asyncio.wait((future,), timeout=.25)
        download = future.result()
        if not approved_url(download.url, route, download=True):
            raise ChannelError('UNAPPROVED_SOURCE', 'File was not supplied by an approved official source.')
        path = await download.path()  # waits for completion; throws if cancelled/failed
        if not path:
            raise ChannelError('DOWNLOAD_FAILED', 'Browser did not deliver a completed download.')
        await decision(confirm, '确认文献与入库目标一致',
                       f'目标：{query}\n文件：{download.suggested_filename[:250]}\n来源：{urlsplit(download.url).hostname}\n请对照刚才查看的题名、作者或 DOI。若不一致或不确定，请取消，此文件不会交付。', '确认是目标论文，交付入库')
        return _stage(Path(path), stage, route.platform)
    finally:
        await portal.close()
        await control.close()


async def _receive_persistent(context, route, query, stage, storage_state_path: Path):
    """Single-paper institutional acquisition reusing the saved persistent browser session."""
    confirm = context.pages[0] if context.pages else await context.new_page()
    await decision(
        confirm,
        '单篇机构下载（复用已保存会话）',
        f'目标：{query}\n入口：{route.label} · {route.url}\n将自动复用本机保存的机构登录状态；若会话已过期，可在浏览器内直接重新登录并点击 PDF 下载。',
        '打开官方入口',
    )

    async def restrict(request_route):
        req_url = request_route.request.url
        if req_url.startswith('about:') or req_url.startswith('data:'):
            await request_route.continue_()
            return
        if request_route.request.is_navigation_request() and request_route.request.frame == request_route.request.frame.page.main_frame:
            if approved_login_url(req_url, route):
                await request_route.continue_()
            else:
                await request_route.abort('blockedbyclient')
            return
        if req_url.startswith('https://'):
            await request_route.continue_()
        else:
            await request_route.abort('blockedbyclient')

    await context.route('**/*', restrict)
    future = asyncio.get_running_loop().create_future()

    def capture(item):
        if not future.done():
            future.set_result(item)

    def attach(p):
        if p != confirm:
            p.on('download', capture)

    context.on('page', attach)
    page = await context.new_page()
    page.on('download', capture)
    await page.goto(CARSI_ENTRY if route.platform == 'carsi' else route.url, wait_until='commit', timeout=30000)
    await page.bring_to_front()

    while not future.done():
        portal_pages = [p for p in context.pages if p != confirm and not p.is_closed()]
        if not portal_pages or confirm.is_closed():
            raise ChannelError('USER_CANCELLED', 'The institutional browser was closed.')
        await asyncio.wait((future,), timeout=.25)

    download = future.result()
    if not approved_url(download.url, route, download=True):
        raise ChannelError('UNAPPROVED_SOURCE', 'File was not supplied by an approved official source.')
    path = await download.path()
    if not path:
        raise ChannelError('DOWNLOAD_FAILED', 'Browser did not deliver a completed download.')
    await decision(
        confirm,
        '确认文献与入库目标一致',
        f'目标：{query}\n文件：{download.suggested_filename[:250]}\n来源：{urlsplit(download.url).hostname}\n请对照刚才查看的题名、作者或 DOI。若不一致或不确定，请取消，此文件不会交付。',
        '确认是目标论文，交付入库',
    )
    await _save_storage_state(context, storage_state_path, route)
    return _stage(Path(path), stage, route.platform)


def _preferred_browser_launches():
    channels = ['chrome', 'msedge']
    if sys.platform == 'win32':
        channels = ['msedge', 'chrome']
        try:
            import winreg
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r'Software\Microsoft\Windows\Shell\Associations\UrlAssociations\https\UserChoice') as key:
                prog_id = str(winreg.QueryValueEx(key, 'ProgId')[0]).lower()
            if 'chrome' in prog_id:
                channels = ['chrome', 'msedge']
            elif 'edge' in prog_id:
                channels = ['msedge', 'chrome']
        except OSError:
            pass
    specs = [{'channel': ch} for ch in channels]
    seen_paths = set()
    for item in detect_system_browsers().get('candidates', []):
        exe = item.get('executablePath')
        if exe and exe not in seen_paths and item.get('source') != 'playwright-cache':
            seen_paths.add(exe)
            specs.append({'executable_path': exe})
    for binary in ('google-chrome', 'chromium', 'chromium-browser', 'microsoft-edge'):
        found = shutil.which(binary)
        if found and found not in seen_paths:
            seen_paths.add(found)
            specs.append({'executable_path': found})
    specs.append({})
    return specs


def _browser_label_from_spec(kwargs: dict) -> str:
    if kwargs.get('channel'):
        return str(kwargs['channel'])
    exe = str(kwargs.get('executable_path') or '').lower()
    if 'edge' in exe or 'msedge' in exe:
        return 'msedge'
    if 'chrome' in exe:
        return 'chrome'
    return 'chromium'


async def _launch_visible_browser(playwright, error_cls):
    last_exc = None
    for kwargs in _preferred_browser_launches():
        try:
            return await playwright.chromium.launch(headless=False, **kwargs)
        except error_cls as exc:
            last_exc = exc
    raise ChannelError('BROWSER_UNAVAILABLE', 'A visible system browser (Chrome/Edge) and desktop are required.') from last_exc


async def _launch_persistent_context(playwright, user_data_dir: Path, error_cls, *, accept_downloads=True, headless=False):
    last_exc = None
    for kwargs in _preferred_browser_launches():
        try:
            ctx = await playwright.chromium.launch_persistent_context(
                user_data_dir=str(user_data_dir),
                headless=headless,
                accept_downloads=accept_downloads,
                service_workers='block',
                **kwargs,
            )
            return ctx, _browser_label_from_spec(kwargs)
        except error_cls as exc:
            last_exc = exc
    raise ChannelError('BROWSER_UNAVAILABLE', 'A visible system browser (Chrome/Edge) and desktop are required.') from last_exc


async def _launch_visible_persistent_context(playwright, user_data_dir: Path, error_cls, *, accept_downloads=True):
    return await _launch_persistent_context(
        playwright, user_data_dir, error_cls, accept_downloads=accept_downloads, headless=False,
    )


def _article_url(route, doi, target):
    if not re.fullmatch(r'10\.\d{4,9}/[^\s?#]+', doi, re.ASCII):
        raise ChannelError('INVALID_REQUEST', 'A DOI is required for automatic acquisition.')
    article = 'https://doi.org/' + quote(doi, safe='/')
    if target and approved_url(target, route, download=True) and not urlsplit(target).query:
        article = target
        if matches(urlsplit(target).hostname, urlsplit(route.url).hostname):
            return target
    if route.platform == 'webvpn':
        raise ChannelError('SOURCE_UNSUPPORTED', 'A library-provided WebVPN article link is required.')
    if route.platform == 'ezproxy':
        return urljoin(route.url, '/login?url=' + quote(article, safe=''))
    return article


async def _publisher_pdf(context, route, doi, target, stage):
    # Follow only an official article whose declared identifier matches the catalog.
    page = await context.new_page()
    async def restrict(request_route):
        url = request_route.request.url
        if url == target or approved_login_url(url, route):
            await request_route.continue_()
        else:
            await request_route.abort('blockedbyclient')

    await context.route('**/*', restrict)
    article_response = await page.goto(target, wait_until='domcontentloaded', timeout=30000)
    if article_response and article_response.status == 429:
        raise ChannelError('RATE_LIMITED', 'Publisher rate limit reached.')
    url = await article_pdf(page, route, doi, article_response.status if article_response else None)
    for _ in range(6):
        if is_login_like_url(url):
            raise ChannelError('LOGIN_REQUIRED', 'Publisher requested authentication.')
        if not approved_url(url, route, download=True):
            raise ChannelError('UNAPPROVED_SOURCE', 'Unsupported PDF origin.')
        response = await context.request.get(url, max_redirects=0, timeout=30000)
        if response.status in (301, 302, 303, 307, 308) and response.headers.get('location'):
            url = urljoin(url, response.headers['location'])
            continue
        if response.status == 429:
            raise ChannelError('RATE_LIMITED', 'Publisher rate limit reached.')
        if response.status in (401, 403):
            raise ChannelError('ACCESS_DENIED', 'Publisher denied access to the PDF.')
        if response.status != 200:
            raise ChannelError('DOWNLOAD_FAILED', 'Publisher did not return a PDF.')
        data = await response.body()
        if len(data) > MAX_BYTES or not data.startswith(b'%PDF-'):
            raise ChannelError('INVALID_PDF', 'Invalid publisher PDF.')
        with tempfile.TemporaryDirectory(dir=stage) as folder:
            path = Path(folder) / 'publisher.pdf'
            path.write_bytes(data)
            return _stage(path, stage, route.platform, doi=doi)
    raise ChannelError('DOWNLOAD_FAILED', 'Too many publisher redirects.')


async def _run(route, query, stage, profile_dir: Path | None = None, max_wait_seconds: int = SESSION_SECONDS,
               background_url=None):
    try:
        from playwright.async_api import Error, async_playwright
    except ImportError as exc:
        raise ChannelError('BROWSER_UNAVAILABLE', 'Install Playwright Python driver for interactive system-browser acquisition.') from exc
    try:
        async with async_playwright() as playwright:
            if background_url:
                browser_data_dir = profile_dir / 'browser-data'
                if not browser_data_dir.is_dir() or browser_data_dir.is_symlink():
                    raise ChannelError('LOGIN_REQUIRED', 'Institutional login required.')
                # Reuse the persistent profile used by interactive login. A fresh
                # context seeded from storage-state.json can drop SSO-local state.
                context, _ = await _launch_persistent_context(
                    playwright, browser_data_dir, Error, accept_downloads=True, headless=True,
                )
                try:
                    async with asyncio.timeout(max_wait_seconds):
                        return await _publisher_pdf(context, route, query, background_url, stage)
                finally:
                    await context.close()
            if profile_dir is not None:
                browser_data_dir = profile_dir / 'browser-data'
                storage_state_path = profile_dir / 'storage-state.json'
                _ensure_private_dir(browser_data_dir)
                context, _ = await _launch_visible_persistent_context(playwright, browser_data_dir, Error, accept_downloads=True)
                try:
                    await _seed_storage_state(context, storage_state_path)
                    async with asyncio.timeout(max_wait_seconds):
                        return await _receive_persistent(context, route, query, stage, storage_state_path)
                finally:
                    await context.close()
            browser = await _launch_visible_browser(playwright, Error)
            try:
                async with asyncio.timeout(max_wait_seconds):
                    return await _receive(browser, route, query, stage)
            finally:
                await browser.close()
    except TimeoutError as exc:
        raise ChannelError('INTERACTIVE_TIMEOUT', 'Timed out waiting for a completed user-authorized PDF.') from exc
    except Error as exc:
        # Driver errors can contain complete SSO URLs. Do not cross the IPC boundary with those.
        raise ChannelError('DOWNLOAD_FAILED', 'The browser closed, the official site was unavailable, or download did not finish.') from exc


async def _run_interactive_login(route, profile_dir: Path, max_wait_seconds: int):
    try:
        from playwright.async_api import Error, async_playwright
    except ImportError as exc:
        raise ChannelError('BROWSER_UNAVAILABLE', 'Install Playwright Python driver for interactive institutional login.') from exc

    browser_data_dir = profile_dir / 'browser-data'
    storage_state_path = profile_dir / 'storage-state.json'
    _ensure_private_dir(browser_data_dir)

    try:
        async with async_playwright() as playwright:
            context, detected_browser = await _launch_visible_persistent_context(
                playwright,
                browser_data_dir,
                Error,
                accept_downloads=False,
            )
            try:
                await _seed_storage_state(context, storage_state_path)
                restored_pages = list(context.pages)
                control = await context.new_page()
                for restored in restored_pages:
                    await restored.close()
                await _render_login_control_tab(control, route)

                async def restrict(request_route):
                    req_url = request_route.request.url
                    if req_url.startswith('about:') or req_url.startswith('data:'):
                        await request_route.continue_()
                        return
                    try:
                        is_main = request_route.request.is_navigation_request() and request_route.request.frame == request_route.request.frame.page.main_frame
                    except Exception:
                        is_main = False
                    if is_main:
                        if approved_login_url(req_url, route):
                            await request_route.continue_()
                        else:
                            await request_route.abort('blockedbyclient')
                        return
                    if req_url.startswith('https://'):
                        await request_route.continue_()
                    else:
                        await request_route.abort('blockedbyclient')

                await context.route('**/*', restrict)

                portal = await context.new_page()
                _emit_login_event('waiting_user', detected_browser)
                try:
                    await portal.goto(CARSI_ENTRY if route.platform == 'carsi' else route.url, wait_until='domcontentloaded', timeout=30000)
                except Error:
                    # Campus SSO redirects or slow networks can time out domcontentloaded while still interactive.
                    pass
                try:
                    await portal.bring_to_front()
                except Error:
                    pass

                started = time.monotonic()
                async with asyncio.timeout(max_wait_seconds):
                    while True:
                        await asyncio.sleep(0.5)
                        portal_pages = [p for p in context.pages if p != control and not p.is_closed()]
                        if not portal_pages:
                            raise ChannelError('USER_CANCELLED', 'Institutional login browser was closed by user.')

                        choice = ''
                        if not control.is_closed():
                            try:
                                choice = str(await control.evaluate('() => document.body?.dataset?.choice || ""') or '')
                            except Exception:
                                choice = ''
                        if choice == 'cancel-login':
                            raise ChannelError('USER_CANCELLED', 'Institutional login was cancelled by user.')

                        manual = choice == 'confirm-login'
                        if not manual and time.monotonic() - started < 2.0:
                            continue
                        detected = await _detect_auto_login(context, portal_pages, route)
                        if not detected:
                            if manual:
                                await _render_login_control_tab(
                                    control, route, warning='尚未识别到学校身份，请在相邻标签页完成认证。',
                                )
                            continue
                        _emit_login_event('verifying', detected_browser)
                        saved_count = await _save_storage_state(context, storage_state_path, route)
                        return {
                            'version': 1, 'ok': True, 'status': 'authenticated',
                            'method': route.platform, 'entryUrl': route.url,
                            'detectedBrowser': detected_browser, 'cookieCount': saved_count,
                            'verificationMethod': 'user_confirmed' if manual else 'auto',
                        }
            finally:
                await context.close()
    except TimeoutError as exc:
        raise ChannelError('INTERACTIVE_TIMEOUT', 'Timed out waiting for institutional login completion.') from exc
    except Error as exc:
        raise ChannelError('LOGIN_FAILED', 'The institutional login browser closed unexpectedly or could not load the portal.') from exc


def interactive_login(request):
    """Launch a visible system browser with a persistent local profile for user-operated login."""
    try:
        if not isinstance(request, dict):
            raise ChannelError('INVALID_REQUEST', 'Invalid interactive login request.')
        allowed = {'version', 'action', 'platform', 'institution', 'profileDir', 'maxWaitSeconds'}
        if request.keys() - allowed:
            raise ChannelError('INVALID_REQUEST', 'Unexpected interactive login request fields.')
        platform = request.get('platform')
        if platform not in ('carsi', 'webvpn', 'ezproxy'):
            raise ChannelError('INVALID_REQUEST', 'Platform must be carsi, webvpn, or ezproxy.')
        route, = routes(request)
        profile_dir = _validate_profile_dir(request.get('profileDir'))
        if profile_dir is None:
            raise ChannelError('INVALID_REQUEST', 'A private profile directory is required for interactive login.')
        raw_wait = request.get('maxWaitSeconds', SESSION_SECONDS)
        if not isinstance(raw_wait, int) or isinstance(raw_wait, bool) or not (MIN_WAIT_SECONDS <= raw_wait <= MAX_WAIT_SECONDS):
            raise ChannelError('INVALID_REQUEST', 'maxWaitSeconds must be between 30 and 600.')
        return asyncio.run(_run_interactive_login(route, profile_dir, raw_wait))
    except ChannelError as exc:
        return failure(exc.code, str(exc))
    except OSError:
        return failure('STAGE_ERROR', 'Could not access the private institutional profile directory.')


def acquire(request):
    try:
        platform, query, directory = (request.get(k) for k in ('platform', 'query', 'stageDir'))
        if not platform or not isinstance(query, str) or not query.strip() or len(query) > 2048:
            raise ChannelError('INVALID_REQUEST', 'One explicit platform and one paper identifier or title are required.')
        route, = routes(request)
        if not isinstance(directory, str) or not Path(directory).is_absolute():
            raise ChannelError('INVALID_REQUEST', 'A private staging directory is required.')
        stage = Path(directory)
        if stage.is_symlink() or not stage.is_dir() or any(stage.iterdir()):
            raise ChannelError('INVALID_REQUEST', 'The host must provide a new empty staging directory.')
        profile_dir = _validate_profile_dir(request.get('profileDir'))
        raw_wait = request.get('maxWaitSeconds', SESSION_SECONDS)
        if not isinstance(raw_wait, int) or isinstance(raw_wait, bool) or not (MIN_WAIT_SECONDS <= raw_wait <= MAX_WAIT_SECONDS):
            raise ChannelError('INVALID_REQUEST', 'maxWaitSeconds must be between 30 and 600.')
        background_url = None
        if request.get('background'):
            if not profile_dir or request['background'] is not True:
                raise ChannelError('INVALID_REQUEST', 'An institutional profile is required.')
            background_url = _article_url(route, query, request.get('targetUrl'))
        return asyncio.run(_run(route, query, stage, profile_dir=profile_dir, max_wait_seconds=raw_wait,
                                background_url=background_url))
    except ChannelError as exc:
        return failure(exc.code, str(exc))
    except OSError:
        return failure('ARTIFACT_ERROR', 'Could not store the downloaded PDF in staging.')


__all__ = [
    'ChannelError',
    'MAX_BYTES',
    'SESSION_SECONDS',
    'acquire',
    'decision',
    'detect_system_browsers',
    'failure',
    'interactive_login',
    'login',
    'probe_channels',
]
