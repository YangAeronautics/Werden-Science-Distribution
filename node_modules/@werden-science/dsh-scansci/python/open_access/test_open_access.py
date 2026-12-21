"""Offline adapter and transport regression. Run this file directly with -I -B."""
import http.client
import json
import socket
import sys
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import open_access as oa
from open_access import transport as net
from official import Failure

DOI = '10.21105/joss.00024'
JOSS = 'https://joss.theoj.org/papers/10.21105/joss.00024.pdf'
HAL = 'https://hal.science/hal-123456/document'
PDF = b'%PDF-1.4\n%%EOF'  # minimal bytes for mocked transport, not a live article


class Adapter(unittest.TestCase):
    def test_unpaywall_order_and_config(self):
        row = {'doi': DOI, 'is_oa': True, 'best_oa_location': {'url_for_pdf': JOSS, 'host_type': 'publisher'},
               'oa_locations': [{'url_for_pdf': HAL, 'host_type': 'repository'}, {'url_for_pdf': HAL}]}
        with patch.object(oa, 'fetch', side_effect=[(json.dumps(row).encode(), 'application/json'), (PDF, 'application/pdf')]) as fetch:
            self.assertEqual(oa.download(DOI, 'auto', email='test@fixture.invalid'), ('unpaywall', PDF, {}))
            self.assertIn('email=test%40fixture.invalid', fetch.call_args_list[0].args[0])
            self.assertEqual(fetch.call_args_list[1].args[0], HAL)
        with patch.object(oa, 'fetch') as fetch, self.assertRaises(Failure) as caught:
            oa.download(DOI, 'unpaywall')
        self.assertEqual(caught.exception.code, 'AUTH_REQUIRED')
        fetch.assert_not_called()

    def test_openalex_identity_and_oa(self):
        for row, code in [({'doi':'10.1234/other'}, 'INVALID_CONTENT'), ({'doi': DOI, 'open_access':{'is_oa':False}}, 'NOT_FOUND')]:
            with self.subTest(code), patch.object(oa, 'fetch', return_value=(json.dumps(row).encode(), 'application/json')) as invoke, self.assertRaises(Failure) as caught:
                oa.download(DOI, 'openalex')
            self.assertEqual(caught.exception.code, code)
            self.assertEqual(invoke.call_count, 1)
        row = {'doi': 'https://doi.org/' + DOI, 'open_access':{'is_oa':True}, 'best_oa_location':{'pdf_url':JOSS, 'is_oa':True}}
        with patch.object(oa, 'fetch', side_effect=[(json.dumps(row).encode(), 'application/json'), (PDF, 'application/pdf')]) as invoke:
            self.assertEqual(oa.download(DOI, 'auto', openalex_key='test'), ('openalex', PDF, {}))
            self.assertEqual(invoke.call_args_list[1].args[0], JOSS)
            self.assertNotIn('headers', invoke.call_args_list[1].kwargs)

    def test_no_rerouting_on_denial(self):
        for code in ['ACCESS_DENIED', 'RATE_LIMITED', 'INVALID_CONTENT', 'NETWORK_ERROR']:
            with self.subTest(code), patch.object(oa, '_lookup', side_effect=Failure(code, 'fixture')) as lookup, self.assertRaises(Failure):
                oa.download(DOI, 'auto', email='test@fixture.invalid')
            self.assertEqual(lookup.call_count, 1)
        with patch.object(oa, '_lookup', side_effect=[Failure('NOT_FOUND', 'fixture'), {}]) as lookup, self.assertRaises(Failure):
            oa.download(DOI, 'auto', email='test@fixture.invalid')
        self.assertEqual(lookup.call_count, 2)

    def test_no_html_interstitial_or_truncated_pdf(self):
        for result in [(b'<html>Login required</html>', 'text/html'), (b'%PDF-1.4', 'application/pdf')]:
            with self.subTest(result), patch.object(oa, '_lookup', return_value={}), patch.object(oa, '_candidates', return_value=[JOSS, HAL]), patch.object(oa, 'fetch', return_value=result) as fetch, self.assertRaises(Failure) as caught:
                oa.download(DOI, 'auto')
            self.assertEqual(caught.exception.code, 'INVALID_CONTENT')
            self.assertEqual(fetch.call_count, 1)

    def test_exact_authority_and_public_download_paths(self):
        for link in [JOSS, HAL, 'https://dspace.mit.edu/bitstream/handle/1721.1/12/article.pdf?sequence=1', 'https://zenodo.org/records/142/files/paper.pdf?download=1']:
            self.assertTrue(oa._safe_link(link), link)
        for link in [None, 'http://hal.science/hal-1/document', 'https://[::1]/file.pdf', HAL + '?to=http://other', JOSS + '#fragment', 'https://docs.unknown.edu/paper.pdf', 'https://journals.plos.org/pdf', HAL.replace('hal.science', 'hal.science.other.org'), HAL.replace('hal.science','user@hal.science'), HAL.replace('hal.science','hal.science:443'), 'https://dspace.mit.edu/bitstream/../private.pdf', 'https://dspace.mit.edu/bitstream/%2e%2e/private.pdf']:
            self.assertFalse(oa._safe_link(link), link)


class Transport(unittest.TestCase):
    def test_private_and_transition_addresses_never_connected(self):
        for addr in ['127.0.0.1', '169.254.169.254', '100.64.1.2', '10.0.0.1', '192.168.0.1', '198.18.0.1', '::1', 'fd01::1', 'fe80::1', '::ffff:127.0.0.1', '64:ff9b::c0a8:1', '2002:7f00:1::1', 'ff05::1']:
            with self.subTest(addr):
                self.assertFalse(net._public(addr))
        good = (socket.AF_INET, socket.SOCK_STREAM, 6, '', ('1.1.1.1', 443))
        bad = (socket.AF_INET, socket.SOCK_STREAM, 6, '', ('127.0.0.1', 443))
        with patch.object(socket, 'getaddrinfo', return_value=[good, bad]), patch.object(socket, 'socket') as sock, self.assertRaises(Failure):
            net.PublicHTTPS('hal.science').connect()
        sock.assert_not_called()
        conn = net.PublicHTTPS('hal.science')
        with patch.object(socket, 'getaddrinfo', return_value=[good]) as dns, patch.object(socket, 'socket') as sock, patch.object(conn._context, 'wrap_socket') as tls:
            conn.connect()
            sock.return_value.connect.assert_called_once_with(good[-1])
            tls.assert_called_once_with(sock.return_value, server_hostname='hal.science')
            self.assertEqual(dns.call_count, 1)

    def test_status_limits_and_transfers(self):
        for status, length, data, expected in [(403, None, b'', 'ACCESS_DENIED'), (429, None, b'', 'RATE_LIMITED'), (404, None, b'', 'NOT_FOUND'), (200, '100', b'', 'SIZE_LIMIT'), (200, '4', b'x', 'INVALID_CONTENT'), (200, None, b'12345', 'SIZE_LIMIT')]:
            response = Mock(spec=http.client.HTTPResponse)
            response.status = status
            response.getheader.side_effect = lambda key, default=None: length if key == 'Content-Length' else default
            response.read.return_value = data
            with self.subTest(status=status, length=length), patch.object(net, 'PublicHTTPS') as conn, self.assertRaises(Failure) as caught:
                conn.return_value.getresponse.return_value.__enter__.return_value = response
                net.fetch(HAL, 'application/pdf', 4, oa._file_route, redirects=3)
            self.assertEqual(caught.exception.code, expected)
            conn.return_value.close.assert_called_once()

    def test_redirect_checked_before_another_connection(self):
        response = Mock(spec=http.client.HTTPResponse)
        response.status = 302
        response.getheader.return_value = 'https://localhost/file.pdf'
        with patch.object(net, 'PublicHTTPS') as conn, self.assertRaises(Failure) as caught:
            conn.return_value.getresponse.return_value.__enter__.return_value = response
            net.fetch(HAL, 'application/pdf', 1024, oa._file_route, redirects=3)
        self.assertEqual(caught.exception.code, 'ACCESS_DENIED')
        self.assertEqual(conn.call_count, 1)


if __name__ == '__main__':
    unittest.main()
