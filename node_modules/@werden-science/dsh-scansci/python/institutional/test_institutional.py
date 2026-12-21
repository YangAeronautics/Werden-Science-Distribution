"""Offline policy tests; real browser fixture never connects to a subscription service."""
import asyncio
import hashlib
import json
import os
from pathlib import Path
import sys
import tempfile
import time
import unittest
from unittest.mock import AsyncMock, patch
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import institutional as channel
from institutional import probe as probe_mod
from institutional.publisher import article_pdf, select_pdf
from institutional.routes import (
    PUBLIC,
    Route,
    approved_login_url,
    approved_url,
    is_login_like_url,
    looks_like_login_html,
    schools,
)


PDF = b'%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n'


class ChannelTests(unittest.TestCase):
    def test_publisher_refusal_is_not_an_identity_mismatch(self):
        target = 'https://pubs.acs.org/doi/10.1234/test'
        for status, code in ((403, 'ACCESS_DENIED'), (429, 'RATE_LIMITED')):
            snapshot = {'url': target, 'text': '', 'title': '', 'login': False}
            page = SimpleNamespace(locator=lambda _: SimpleNamespace(evaluate=AsyncMock(return_value=snapshot)),
                                   goto=AsyncMock(return_value=SimpleNamespace(status=status)))
            context = SimpleNamespace(new_page=AsyncMock(return_value=page), route=AsyncMock())
            with self.assertRaises(channel.ChannelError) as error:
                asyncio.run(channel._publisher_pdf(context, PUBLIC[0], '10.1234/test', target, None))
            self.assertEqual(error.exception.code, code)

    def test_article_links_require_matching_identity_and_publisher(self):
        cases = [
            ('pubs.acs.org', '/jctcce/article/22/17/8783/5335374/title', '10.1021/acs.jctc.6c00735',
             '/jctcce/article-pdf/22/17/8783/67470757/acs.jctc.6c00735.pdf'),
            ('pubs.aip.org', '/jap/article/138/20/205102/3373278/title', '10.1063/5.0294389',
             '/jap/article-pdf/138/20/205102/123/5.0294389.pdf'),
            ('pubs.rsc.org', '/en/content/articlelanding/2026/sc/d5sc09921h', '10.1039/D5SC09921H',
             '/en/content/articlepdf/2026/sc/d5sc09921h'),
            ('onlinelibrary.wiley.com', '/doi/10.1002/test', '10.1002/test', '/doi/pdfdirect/10.1002/test'),
            ('link.springer.com', '/article/10.1007/test', '10.1007/test', '/content/pdf/10.1007/test.pdf'),
            ('www.nature.com', '/articles/test', '10.1038/test', '/articles/test.pdf'),
            ('www.sciencedirect.com', '/science/article/abs/pii/S0264127525002850', '10.1016/j.matdes.2025.113865',
             '/science/article/pii/S0264127525002850/pdfft?isDTMRedir=true'),
        ]
        for host, article, doi, path in cases:
            with self.subTest(host=host):
                base = 'https://' + host
                snapshot = dict(url=base + article, dois=['https://doi.org/' + doi], pdf='', links=[
                    base + '/article-supplement/123/pdf/si_001/', 'https://example.invalid' + path,
                    base + '/science/article/pii/S9999999/pdfft', base + '/doi/pdf/10.1002/other',
                ])
                self.assertIsNone(select_pdf(PUBLIC[0], doi, snapshot))
                snapshot['links'].append(base + path)
                self.assertEqual(select_pdf(PUBLIC[0], doi, snapshot), base + path)
                snapshot['dois'] = []
                self.assertIsNone(select_pdf(PUBLIC[0], doi, snapshot))
                snapshot['dois'] = [doi, '10.1234/unrelated']
                with self.assertRaises(channel.ChannelError) as error:
                    select_pdf(PUBLIC[0], doi, snapshot)
                self.assertEqual(error.exception.code, 'IDENTITY_MISMATCH')

    def test_publisher_challenge_and_missing_pdf_are_distinct(self):
        snapshot = dict(url='https://www.sciencedirect.com/', title='', login=False, links=[], dois=[], pdf='')
        for text, code in [('Are you a robot?', 'HUMAN_VERIFICATION_REQUIRED'), ('', 'SOURCE_UNSUPPORTED')]:
            snapshot['text'] = text
            page = SimpleNamespace(locator=lambda _: SimpleNamespace(evaluate=AsyncMock(return_value=snapshot)))
            with self.assertRaises(channel.ChannelError) as error:
                asyncio.run(article_pdf(page, PUBLIC[0], '10.1016/test', 200, wait_seconds=0))
            self.assertEqual(error.exception.code, code)

    def test_automatic_article_requires_doi_and_official_source(self):
        self.assertEqual(channel._article_url(PUBLIC[0], '10.1234/test', 'https://unknown.invalid/'),
                         'https://doi.org/10.1234/test')
        with self.assertRaises(channel.ChannelError):
            channel._article_url(PUBLIC[0], 'some title', 'https://www.nature.com/')

    def test_gateway_routing(self):
        vpn = Route('webvpn', 'WebVPN', 'https://wpn.pku.edu.cn/')
        with self.assertRaises(channel.ChannelError):
            channel._article_url(vpn, '10.1234/test', 'https://www.nature.com/article')
        link = vpn.url + 'article/1'
        self.assertEqual(channel._article_url(vpn, '10.1234/test', link), link)
        proxy = Route('ezproxy', 'EZproxy', 'https://lib.ezproxy.hkust.edu.hk/login')
        self.assertEqual(channel._article_url(proxy, '10.1234/test', None),
                         proxy.url + '?url=https%3A%2F%2Fdoi.org%2F10.1234%2Ftest')

    def test_login_is_not_authorization(self):
        result = channel.login({})
        self.assertEqual(result['status'], 'action_required')
        self.assertTrue(result['degraded'])
        self.assertEqual(len(result['routes']), 5)
        self.assertTrue(all(r['method'] == 'manual-browser' for r in result['routes']))
        self.assertNotIn('file', result)

    def test_school_and_proxy_selection(self):
        self.assertEqual(len(schools()), 140)
        for method, url in [('webvpn', 'https://wpn.pku.edu.cn/'), ('ezproxy', 'https://lib.ezproxy.hkust.edu.hk/login')]:
            good = channel.login({'institution': {'method': method, 'entryUrl': url}, 'platform': method})
            self.assertEqual(good['routes'][0]['url'], url)
        self.assertEqual(channel.login({'platform': 'webvpn'})['code'], 'INSTITUTION_CONFIG_REQUIRED')
        for url in ['https://foo.invalid', 'https://school.edu.cn.evil.com/', 'https://u:p@school.edu.cn/',
                    'https://school.edu.cn/login?token=x', 'https://school.edu.cn/#secret', 'https://127.0.0.1/']:
            res = channel.login({'institution': {'method': 'ezproxy', 'entryUrl': url}})
            self.assertFalse(res['ok'])
            self.assertNotIn(url, res['reason'])

    def test_no_arbitrary_or_identity_provider_download(self):
        for url in ['file:///etc/passwd', 'blob:https://www.cnki.net/id', 'https://cnki.net.evil.test',
                    'https://passport.example.edu.cn/pdf', 'https://www.cnki.net:8080/pdf', 'https://user@cnki.net/pdf']:
            self.assertFalse(approved_url(url, PUBLIC[1], download=True))
        self.assertTrue(approved_url('https://kns.cnki.net/file?signature=hidden', PUBLIC[1], download=True))
        self.assertTrue(approved_url('https://dl.acm.org/doi/pdf/10.1145/3592433', PUBLIC[0], download=True))
        self.assertTrue(approved_url('https://jaccount.sjtu.edu.cn/jaccount/jalogin', PUBLIC[0], download=False))
        self.assertFalse(approved_url('https://jaccount.sjtu.edu.cn/jaccount/jalogin', PUBLIC[0], download=True))

    def test_no_overwrite_or_partial_pdf(self):
        with tempfile.TemporaryDirectory() as folder:
            base = Path(folder)
            source = base / 'source'
            for data in [b'', b'<html>sign-in</html>', b'CAJ header' * 10, PDF[:-6]]:
                source.write_bytes(data)
                with self.assertRaises(channel.ChannelError):
                    channel._stage(source, base, 'cnki')
                self.assertFalse((base / 'paper.pdf').exists())
            source.write_bytes(PDF)
            first = channel._stage(source, base, 'cnki')
            self.assertEqual(first['sha256'], hashlib.sha256(PDF).hexdigest())
            with self.assertRaises(FileExistsError):
                channel._stage(source, base, 'cnki')

    def test_no_browser_for_invalid_requests(self):
        with patch.object(channel, '_run', side_effect=AssertionError('browser launched')):
            for request in [{}, {'query': 'title', 'platform': 'bad'}, {'platform': 'cnki', 'query': 'a', 'stageDir': '.'}]:
                self.assertFalse(channel.acquire(request)['ok'])

    def test_system_browser_channel_fallback_order(self):
        class FakeError(Exception):
            pass

        attempts = []

        class FakeChromium:
            async def launch(self, **kwargs):
                attempts.append(kwargs)
                if kwargs.get('channel') == 'msedge':
                    return 'SYSTEM_EDGE_BROWSER'
                raise FakeError('missing channel')

        class FakePlaywright:
            chromium = FakeChromium()

        with patch.object(channel, '_preferred_browser_launches', return_value=[{'channel': 'chrome'}, {'channel': 'msedge'}, {}]):
            launched = asyncio.run(channel._launch_visible_browser(FakePlaywright(), FakeError))
        self.assertEqual(launched, 'SYSTEM_EDGE_BROWSER')
        self.assertEqual(attempts, [{'headless': False, 'channel': 'chrome'}, {'headless': False, 'channel': 'msedge'}])

        class AlwaysFailChromium:
            async def launch(self, **kwargs):
                raise FakeError('no browser')

        class AlwaysFailPlaywright:
            chromium = AlwaysFailChromium()

        with patch.object(channel, '_preferred_browser_launches', return_value=[{'channel': 'msedge'}, {}]):
            with self.assertRaises(channel.ChannelError) as ctx:
                asyncio.run(channel._launch_visible_browser(AlwaysFailPlaywright(), FakeError))
            self.assertEqual(ctx.exception.code, 'BROWSER_UNAVAILABLE')

    def test_login_url_and_html_detectors_prevent_false_positives(self):
        # Hostname-rewritten EZProxy URLs keep ezproxy in hostname on authenticated pages (#62).
        self.assertFalse(is_login_like_url('https://onlinelibrary-wiley-com.lib.ezproxy.hkust.edu.hk/doi/10.1002/test'))
        self.assertFalse(is_login_like_url('https://webvpn.tsinghua.edu.cn/portal/#!/service'))
        self.assertTrue(is_login_like_url('https://lib.ezproxy.hkust.edu.hk/login?url=https://www.nature.com'))
        self.assertTrue(is_login_like_url('https://id.tsinghua.edu.cn/do/off/ui/auth/login/form'))
        self.assertTrue(is_login_like_url('https://cas.pku.edu.cn/cas/login'))

        self.assertTrue(looks_like_login_html('<html><body><form><input type="password" name="pw"></form></body></html>'))
        self.assertTrue(looks_like_login_html('<html><title>统一身份认证</title></html>'))
        self.assertTrue(looks_like_login_html('<html><body>EZproxy Login required</body></html>'))
        self.assertFalse(looks_like_login_html('<html><body><h1>Library Portal Dashboard</h1></body></html>'))

    def test_approved_login_url_blocks_pirate_and_private_origins(self):
        webvpn = Route('webvpn', '清华大学 WebVPN', 'https://webvpn.tsinghua.edu.cn/')
        self.assertTrue(approved_login_url('https://id.tsinghua.edu.cn/cas/login', webvpn))
        self.assertTrue(approved_login_url('https://www.sciencedirect.com/science/article/pii/S001', webvpn))
        for bad in [
            'https://sci-hub.se/10.1000/test',
            'https://libgen.is/book',
            'http://webvpn.tsinghua.edu.cn/',
            'https://127.0.0.1/login',
            'https://localhost/login',
            'file:///etc/passwd',
        ]:
            self.assertFalse(approved_login_url(bad, webvpn))

    def test_cookie_login_confirmation_rules(self):
        webvpn = Route('webvpn', '清华大学 WebVPN', 'https://webvpn.tsinghua.edu.cn/')
        future = time.time() + 3600
        self.assertTrue(channel._cookies_confirm_login(
            webvpn,
            [{'name': 'wengine_vpn_ticketwebvpn_tsinghua_edu_cn', 'value': 'abc', 'domain': 'webvpn.tsinghua.edu.cn', 'expires': future}],
            ['https://webvpn.tsinghua.edu.cn/'],
        ))
        self.assertFalse(channel._cookies_confirm_login(
            webvpn,
            [{'name': 'wengine_vpn_ticket', 'value': 'abc', 'domain': 'webvpn.tsinghua.edu.cn', 'expires': future}],
            ['https://id.tsinghua.edu.cn/cas/login'],
        ))

        ez = Route('ezproxy', 'EZProxy', 'https://lib.ezproxy.hkust.edu.hk/login')
        # Publisher cookies without proxy cookie must NOT pass (#62).
        self.assertFalse(channel._cookies_confirm_login(
            ez,
            [{'name': 'sd_session', 'value': '1', 'domain': '.sciencedirect.com', 'expires': future}],
            ['https://www.sciencedirect.com/'],
        ))
        self.assertTrue(channel._cookies_confirm_login(
            ez,
            [{'name': 'ezproxy', 'value': 'tok', 'domain': 'lib.ezproxy.hkust.edu.hk', 'expires': future}],
            ['https://lib.ezproxy.hkust.edu.hk/menu'],
        ))

        carsi = PUBLIC[0]
        # Unauthenticated publisher bounce without Shibboleth/IdP cookie must NOT pass (#29).
        self.assertFalse(channel._cookies_confirm_login(
            carsi,
            [{'name': 'visitor', 'value': '1', 'domain': '.sciencedirect.com', 'expires': future}],
            ['https://www.sciencedirect.com/'],
        ))
        self.assertTrue(channel._cookies_confirm_login(
            carsi,
            [{'name': '_shibsession_abc', 'value': '1', 'domain': '.sciencedirect.com', 'expires': future}],
            ['https://www.sciencedirect.com/'],
        ))
        self.assertFalse(channel._cookies_confirm_login(
            carsi,
            [{'name': '_shibsession_abc', 'value': '1', 'domain': '.carsi.edu.cn', 'expires': future}],
            ['https://www.carsi.edu.cn/resource/index'],
        ))

    def test_probe_institutional_never_treats_login_200_as_authenticated(self):
        with tempfile.TemporaryDirectory() as folder:
            profile = Path(folder)
            req = {
                'platform': 'webvpn',
                'institution': {'method': 'webvpn', 'entryUrl': 'https://webvpn.tsinghua.edu.cn/'},
                'profileDir': str(profile),
            }
            # 1. No saved session -> auth_required (even if gateway returns HTTP 200)
            with patch.object(probe_mod, '_http_probe', return_value={
                'ok': True, 'status': 200, 'final_url': 'https://webvpn.tsinghua.edu.cn/',
                'content_type': 'text/html', 'body_snippet': '<input type="password">', 'latency_ms': 42, 'error': None,
            }):
                ch, authed = probe_mod.probe_institutional(req)
            self.assertEqual(ch['status'], 'auth_required')
            self.assertFalse(authed)

    def test_probe_institutional_cookie_expiry_rules_remain_covered(self):
        with tempfile.TemporaryDirectory() as folder:
            profile = Path(folder)
            req = {
                'platform': 'webvpn',
                'institution': {'method': 'webvpn', 'entryUrl': 'https://webvpn.tsinghua.edu.cn/'},
                'profileDir': str(profile),
            }
            (profile / 'storage-state.json').write_text(json.dumps({
                'cookies': [{'name': 'wengine_vpn_ticket', 'value': 'old', 'domain': 'webvpn.tsinghua.edu.cn', 'path': '/', 'expires': time.time() + 3600}],
            }), encoding='utf-8')
            with patch.object(probe_mod, '_http_probe', return_value={
                'ok': True, 'status': 200, 'final_url': 'https://webvpn.tsinghua.edu.cn/',
                'content_type': 'text/html', 'body_snippet': '<form><input type="password"/></form>', 'latency_ms': 35, 'error': None,
            }):
                ch, authed = probe_mod.probe_institutional(req)
            self.assertEqual(ch['status'], 'expired')
            self.assertFalse(authed)

            with patch.object(probe_mod, '_http_probe', return_value={
                'ok': True, 'status': 200, 'final_url': 'https://webvpn.tsinghua.edu.cn/portal/',
                'body_snippet': '<body>Resources</body>', 'latency_ms': 28,
            }):
                ch, authed = probe_mod.probe_institutional(req)
            self.assertEqual(ch['code'], 'SESSION_VALID')
            self.assertTrue(authed)

    def test_carsi_saved_cookie_alone_cannot_verify_identity(self):
        with tempfile.TemporaryDirectory() as folder:
            state = Path(folder) / 'storage-state.json'
            state.write_text(json.dumps({'cookies': [
                {'name': 'JATrustCookie', 'value': 'ok', 'domain': 'jaccount.sjtu.edu.cn'},
            ]}), encoding='utf-8')
            for status in ('ready', 'degraded', 'auth_required'):
                with patch.object(probe_mod, '_verify_carsi_browser', return_value=status):
                    ch, authed = probe_mod.probe_institutional({'platform': 'carsi', 'profileDir': folder})
                self.assertEqual(ch['status'], status)
                self.assertEqual(authed, status == 'ready')

    def test_probe_channels_checks_oa_credentials_and_never_leaks_secrets(self):
        def fake_http(url, **kwargs):
            if 'api.elsevier.com' in url:
                return {'ok': True, 'status': 200, 'final_url': url, 'content_type': 'application/json', 'body_snippet': '{}', 'latency_ms': 20, 'error': None}
            if 'api.unpaywall.org' in url:
                return {'ok': True, 'status': 200, 'final_url': url, 'content_type': 'application/json', 'body_snippet': '{}', 'latency_ms': 25, 'error': None}
            return {'ok': True, 'status': 200, 'final_url': url, 'content_type': 'text/html', 'body_snippet': 'ok', 'latency_ms': 15, 'error': None}

        # Unconfigured Unpaywall & Elsevier
        with patch.object(probe_mod, '_http_probe', side_effect=fake_http):
            res_unconf = probe_mod.probe_channels({'version': 1, 'action': 'probe_channels', 'platform': 'carsi'})
        self.assertTrue(res_unconf['ok'])
        by_id = {c['id']: c for c in res_unconf['channels']}
        self.assertEqual(by_id['unpaywall']['status'], 'unconfigured')
        self.assertEqual(by_id['elsevier']['status'], 'unconfigured')
        self.assertEqual(by_id['arxiv']['status'], 'ready')
        self.assertIn('runtime-python', by_id)
        self.assertIn('runtime-playwright', by_id)
        self.assertIn('runtime-browser', by_id)

        # Configured Unpaywall & Elsevier -> ready, secret never echoed
        secret_key = 'SUPER_SECRET_ELSEVIER_KEY_999'
        with patch.object(probe_mod, '_http_probe', side_effect=fake_http):
            res_conf = probe_mod.probe_channels({
                'version': 1,
                'action': 'probe_channels',
                'platform': 'carsi',
                'scholarMailto': 'researcher@tsinghua.edu.cn',
                'credentials': {'apiKey': secret_key},
            })
        self.assertTrue(res_conf['ok'])
        by_id_conf = {c['id']: c for c in res_conf['channels']}
        self.assertEqual(by_id_conf['unpaywall']['status'], 'ready')
        self.assertEqual(by_id_conf['elsevier']['status'], 'ready')
        self.assertNotIn(secret_key, json.dumps(res_conf))

    def test_interactive_login_validates_request_before_launching_browser(self):
        with patch.object(channel, '_run_interactive_login', side_effect=AssertionError('browser launched')):
            self.assertEqual(channel.interactive_login({})['code'], 'INVALID_REQUEST')
            self.assertEqual(channel.interactive_login({'platform': 'bad', 'profileDir': str(Path.cwd())})['code'], 'INVALID_REQUEST')
            self.assertEqual(channel.interactive_login({'platform': 'webvpn', 'profileDir': str(Path.cwd())})['code'], 'INSTITUTION_CONFIG_REQUIRED')
            self.assertEqual(channel.interactive_login({'platform': 'carsi', 'profileDir': 'relative/path'})['code'], 'INVALID_REQUEST')
            with tempfile.TemporaryDirectory() as folder:
                self.assertEqual(channel.interactive_login({'platform': 'carsi', 'profileDir': folder, 'maxWaitSeconds': 5})['code'], 'INVALID_REQUEST')

    def test_seed_storage_state_filters_expired_and_restores_session_cookies(self):
        added = []

        class FakeContext:
            async def add_cookies(self, cookies):
                added.extend(cookies)

        with tempfile.TemporaryDirectory() as folder:
            state = Path(folder) / 'storage-state.json'
            state.write_text(json.dumps({
                'cookies': [
                    {'name': 'expired', 'value': '1', 'domain': 'webvpn.tsinghua.edu.cn', 'path': '/', 'expires': time.time() - 10},
                    {'name': 'session_only', 'value': '2', 'domain': 'webvpn.tsinghua.edu.cn', 'path': '/', 'expires': -1},
                    {'name': 'valid_future', 'value': '3', 'domain': 'webvpn.tsinghua.edu.cn', 'path': '/', 'expires': time.time() + 3600},
                ],
            }), encoding='utf-8')
            count = asyncio.run(channel._seed_storage_state(FakeContext(), state))
        self.assertEqual(count, 2)
        names = [c['name'] for c in added]
        self.assertEqual(names, ['session_only', 'valid_future'])
        self.assertNotIn('expires', added[0])
        self.assertIn('expires', added[1])

    def test_session_save_limits_snapshot_to_institutional_origins(self):
        context = AsyncMock()
        context.storage_state.return_value = {
            'cookies': [{'domain': '.carsi.edu.cn'}, {'domain': '.example.com'}],
            'origins': [{'origin': 'https://idp.example.edu.cn'}, {'origin': 'https://example.com'}],
        }
        with tempfile.TemporaryDirectory() as folder:
            state = Path(folder) / 'storage-state.json'
            self.assertEqual(asyncio.run(channel._save_storage_state(context, state, PUBLIC[0])), 1)
            self.assertEqual(json.loads(state.read_text(encoding='utf-8')), {
                'cookies': [{'domain': '.carsi.edu.cn'}], 'origins': [{'origin': 'https://idp.example.edu.cn'}],
            })

    def test_session_save_preserves_last_good_state_when_disk_is_full(self):
        context = AsyncMock()
        context.storage_state.return_value = {'cookies': [], 'origins': []}
        with tempfile.TemporaryDirectory() as folder:
            state = Path(folder) / 'storage-state.json'
            state.write_text('previous', encoding='utf-8')
            with patch.object(os, 'replace', side_effect=OSError(28, 'No space left on device')):
                with self.assertRaises(channel.ChannelError) as failure:
                    asyncio.run(channel._save_storage_state(context, state, PUBLIC[0]))
            self.assertEqual(failure.exception.code, 'SESSION_STORAGE_FULL')
            self.assertEqual(state.read_text(encoding='utf-8'), 'previous')
            self.assertEqual(list(Path(folder).iterdir()), [state])

    def test_detect_system_browsers_shape(self):
        info = probe_mod.detect_system_browsers()
        self.assertIn('available', info)
        self.assertIn('preferred', info)
        self.assertIsInstance(info['candidates'], list)


@unittest.skipUnless(os.environ.get('SCANSCI_BROWSER_TEST') == '1', 'opt-in real local Chromium fixture')
class BrowserTests(unittest.IsolatedAsyncioTestCase):
    async def test_delayed_sciencedirect_link_uses_current_article_and_checks_redirects(self):
        from playwright.async_api import async_playwright, APIRequestContext
        target = 'https://www.sciencedirect.com/science/article/pii/S0264127525002850'
        doi = '10.1016/j.matdes.2025.113865'
        markup = f'''<meta name="prism.doi" content="{doi}">
            <a href="/science/article/pii/S999999/pdfft">Other paper</a>
            <script>setTimeout(() => document.body.insertAdjacentHTML('beforeend',
                '<a href="{target}/pdfft">View PDF</a>'), 120)</script>'''
        async with async_playwright() as pw:
            browser = await pw.chromium.launch(headless=True, channel=os.getenv('SCANSCI_TEST_CHANNEL'))
            try:
                for redirect, expected in [('https://pdf.sciencedirectassets.com/test.pdf', None),
                                           ('https://unapproved.invalid/test.pdf', 'UNAPPROVED_SOURCE'),
                                           ('https://auth.elsevier.com/login', 'LOGIN_REQUIRED')]:
                    context = await browser.new_context()
                    page = await context.new_page()
                    await page.route(target, lambda r: r.fulfill(content_type='text/html', body=markup))
                    responses = [SimpleNamespace(status=302, headers={'location': redirect}),
                                 SimpleNamespace(status=200, headers={}, body=AsyncMock(return_value=PDF))]
                    with tempfile.TemporaryDirectory() as folder, patch.object(context, 'new_page', return_value=page), \
                            patch.object(APIRequestContext, 'get', side_effect=responses) as get:
                        stage = Path(folder)
                        task = channel._publisher_pdf(context, PUBLIC[0], doi, target, stage)
                        if expected:
                            with self.assertRaises(channel.ChannelError) as error:
                                await task
                            self.assertEqual(error.exception.code, expected)
                            self.assertFalse((stage / 'paper.pdf').exists())
                            self.assertEqual(get.await_count, 1)
                        else:
                            self.assertEqual((await task)['metadata']['doi'], doi)
                            self.assertEqual((stage / 'paper.pdf').read_bytes(), PDF)
                        self.assertEqual(get.await_args_list[0].args[0], target + '/pdfft')
                    await context.close()
            finally:
                await browser.close()

    async def test_automatic_publisher_pdf_checks_identity_before_publication(self):
        from playwright.async_api import async_playwright, APIRequestContext
        from types import SimpleNamespace
        target = 'https://www.nature.com/articles/test'
        async with async_playwright() as pw:
            browser = await pw.chromium.launch(headless=True, channel=os.getenv('SCANSCI_TEST_CHANNEL'))
            try:
                for doi in ('10.1234/test', '10.1234/other'):
                    context = await browser.new_context()
                    markup = f'<meta name="citation_doi" content="{doi}"><meta name="citation_pdf_url" content="/test.pdf">'
                    page = await context.new_page()
                    await page.route(target, lambda route: route.fulfill(content_type='text/html', body=markup))
                    response = SimpleNamespace(status=200, headers={}, body=AsyncMock(return_value=PDF))
                    with tempfile.TemporaryDirectory() as folder, patch.object(APIRequestContext, 'get', return_value=response) as get:
                        stage = Path(folder)
                        with patch.object(context, 'new_page', AsyncMock(return_value=page)):
                            task = channel._publisher_pdf(context, PUBLIC[0], '10.1234/test', target, stage)
                            if doi.endswith('other'):
                                with self.assertRaises(channel.ChannelError) as error:
                                    await task
                                self.assertEqual(error.exception.code, 'IDENTITY_MISMATCH')
                                get.assert_not_called()
                                self.assertFalse((stage / 'paper.pdf').exists())
                            else:
                                result = await task
                                self.assertEqual(result['metadata'], {'doi': doi})
                                self.assertEqual(result['warnings'], [])
                                self.assertEqual((stage / 'paper.pdf').read_bytes(), PDF)
                    await context.close()
            finally:
                await browser.close()

    async def test_background_download_reuses_persistent_profile_context(self):
        """Background acquisition must keep the interactive browser profile intact."""
        from unittest.mock import AsyncMock
        with tempfile.TemporaryDirectory() as folder:
            profile = Path(folder)
            (profile / 'browser-data').mkdir()
            stage = profile / 'stage'
            stage.mkdir()
            with patch.object(channel, '_publisher_pdf', new=AsyncMock(return_value={'ok': True})), \
                 patch.object(channel, '_launch_persistent_context', wraps=channel._launch_persistent_context) as launch:
                result = await channel._run(
                    PUBLIC[0], '10.1234/test', stage, profile_dir=profile,
                    background_url='https://www.nature.com/articles/test', max_wait_seconds=30,
                )
            self.assertEqual(result, {'ok': True})
            self.assertTrue(launch.called)
            self.assertTrue(launch.call_args.kwargs['headless'])

    async def test_carsi_visible_identity_and_fresh_browser_recheck(self):
        from playwright.async_api import BrowserContext
        original = BrowserContext.new_page

        async def launch(pw, directory, error_cls, **kwargs):
            context = await pw.chromium.launch_persistent_context(
                str(directory), channel=os.getenv('SCANSCI_TEST_CHANNEL'), headless=True, **kwargs)
            return context, 'msedge'

        async def portal(context):
            page = await original(context)

            async def respond(route):
                # The public root still offers school selection after a successful SSO.
                catalogue = route.request.url == 'https://ds.carsi.edu.cn/resource/resource.php'
                signed_in = catalogue and await route.request.header_value('cookie') == 'fixture=ok'
                label = '测试大学同学' if signed_in else '用户登录'
                await route.fulfill(content_type='text/html; charset=utf-8', body=(
                    f'<div id="loginDomain"><div id="userlogin"><a>{label}</a></div>EN</div>'
                    '应用资源 资源详情 浏览全部资源 资源类型 学科分类'))
            await page.route('**/*', respond)
            return page

        with tempfile.TemporaryDirectory() as folder, patch.object(BrowserContext, 'new_page', portal), \
                patch.object(channel, '_launch_visible_persistent_context', side_effect=launch):
            state = Path(folder) / 'storage-state.json'
            detect = channel._detect_auto_login

            async def simulate_sign_in(context, pages, route):
                page = pages[0]
                self.assertFalse(await detect(context, pages, route))
                self.assertFalse(state.exists())
                await page.set_content('<main>应用资源 资源详情 浏览全部资源 资源类型 学科分类</main>')
                self.assertFalse(await detect(context, pages, route))
                await page.set_content('<div id="userlogin">测试大学同学</div><form id="idpForm">登录</form>')
                self.assertFalse(await detect(context, pages, route))
                await page.goto('https://www.elsevier.com/')
                await page.set_content('<div id="loginDomain">测试大学同学</div>')
                self.assertFalse(await detect(context, pages, route))
                await context.add_cookies([{'name': 'fixture', 'value': 'ok', 'url': probe_mod.CARSI_ENTRY}])
                await page.goto('https://ds.carsi.edu.cn/')
                self.assertFalse(await detect(context, pages, route))
                await page.goto(probe_mod.CARSI_ENTRY)
                return await detect(context, pages, route)

            with patch.object(channel, '_detect_auto_login', side_effect=simulate_sign_in):
                result = await channel._run_interactive_login(PUBLIC[0], Path(folder), 15)
            self.assertEqual(result['verificationMethod'], 'auto')
            self.assertTrue(state.exists())
            self.assertEqual(await probe_mod._verify_carsi_browser(state, 5), 'ready')
            state.write_text('{"cookies":[],"origins":[]}', encoding='utf-8')
            self.assertEqual(await probe_mod._verify_carsi_browser(state, 1), 'degraded')

    async def test_carsi_identity_accepts_authenticated_shell_without_login_domain(self):
        from playwright.async_api import async_playwright
        async with async_playwright() as pw:
            browser = await pw.chromium.launch(headless=True, channel=os.getenv('SCANSCI_TEST_CHANNEL'))
            try:
                page = await browser.new_page()
                await page.route('**/*', lambda route: route.fulfill(content_type='text/html', body='<main></main>'))
                await page.goto('https://ds.carsi.edu.cn/', wait_until='domcontentloaded')
                await page.set_content('<main>上海交通大学同学 退出登录 应用资源</main>')
                self.assertTrue(await probe_mod.carsi_identity_visible(page))
                await page.set_content('<main>用户登录 请选择学校</main>')
                self.assertFalse(await probe_mod.carsi_identity_visible(page))
                await page.goto('https://ds.carsi.edu.cn/login/index.html')
                await page.set_content('<div id="loginDomain">测试大学同学</div>')
                self.assertFalse(await probe_mod.carsi_identity_visible(page))
            finally:
                await browser.close()

    async def test_carsi_auto_login_accepts_verified_publisher_federation_cookie(self):
        from playwright.async_api import async_playwright
        async with async_playwright() as pw:
            browser = await pw.chromium.launch(headless=True, channel=os.getenv('SCANSCI_TEST_CHANNEL'))
            try:
                context = await browser.new_context()
                page = await context.new_page()
                await page.route('**/*', lambda route: route.fulfill(content_type='text/html', body='<main></main>'))
                await page.goto('https://www.sciencedirect.com/', wait_until='domcontentloaded')
                await context.add_cookies([{
                    'name': '_shibsession_fixture', 'value': 'ok', 'domain': '.sciencedirect.com', 'path': '/',
                }])
                self.assertTrue(await channel._detect_auto_login(context, [page], PUBLIC[0]))
            finally:
                await browser.close()

    async def test_real_completed_download_and_manual_confirmation(self):
        from playwright.async_api import async_playwright
        from institutional.routes import Route
        # A real TCP download, private to this test. The production policy has no loopback override.
        async def serve(reader, writer):
            headers = await reader.readuntil(b'\r\n\r\n')
            is_pdf = headers.startswith(b'GET /paper ')
            data = PDF if is_pdf else b'<a href="/paper">PDF</a>'
            meta = b'Content-Type: application/pdf\r\nContent-Disposition: attachment; filename="fixture.pdf"' if is_pdf else b'Content-Type: text/html'
            writer.write(b'HTTP/1.1 200 OK\r\n' + meta + b'\r\nConnection: close\r\nContent-Length: ' + str(len(data)).encode() + b'\r\n\r\n' + data)
            await writer.drain()
            writer.close()
        server = await asyncio.start_server(serve, '127.0.0.1', 0)
        origin = 'http://127.0.0.1:' + str(server.sockets[0].getsockname()[1]) + '/'
        demo = Route('cnki', 'Offline test fixture', origin)
        async with server, async_playwright() as p:
            browser = await p.chromium.launch(headless=True, channel=os.getenv('SCANSCI_TEST_CHANNEL'))
            try:
                with tempfile.TemporaryDirectory() as folder, patch.object(channel, 'approved_url', lambda u, r, **kw: u.startswith(origin)):
                    stage = Path(folder)
                    task = asyncio.create_task(channel._receive(browser, demo, 'Test 文献', stage))
                    async with asyncio.timeout(75):
                        while not any(c.pages for c in browser.contexts):
                            if task.done():
                                await task
                            await asyncio.sleep(.05)
                        control = next(c for c in browser.contexts if c.pages)
                        portal = next(c for c in browser.contexts if c != control)
                        tab = control.pages[0]
                        await tab.locator('#accept').click()
                        while not portal.pages:
                            await asyncio.sleep(.02)
                        await portal.pages[0].get_by_text('PDF', exact=True).click()
                        await tab.get_by_role('button', name='确认是目标论文，交付入库').wait_for()
                        self.assertFalse((stage / 'paper.pdf').exists())
                        await tab.locator('#accept').click()
                        result = await task
                    self.assertEqual(result['source'], 'institutional-cnki')
                    self.assertEqual(result['bytes'], len(PDF))
                    self.assertEqual((stage / 'paper.pdf').read_bytes(), PDF)
                    self.assertEqual(browser.contexts, [])
            finally:
                await browser.close()


if __name__ == '__main__':
    unittest.main()
