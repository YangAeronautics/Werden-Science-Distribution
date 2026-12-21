import hashlib
import io
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
import zipfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
import official as api
import outputs
import worker

DOI = '10.1371/journal.pone.0000308'
XML = f'<article><front><article-meta><article-id pub-id-type="doi">{DOI}</article-id><title-group><article-title>Test paper</article-title></title-group></article-meta></front><body><sec><title>Results</title><p>Actual body text.</p></sec></body><supplementary-material xmlns:xlink="http://www.w3.org/1999/xlink" xlink:href="info:doi/{DOI}.s001" mimetype="text/plain"/></article>'.encode()

def fixture_pdf():
    # Minimal genuine PDF: catalog -> pages -> page, Helvetica text stream and xref.
    stream = b'BT /F1 12 Tf 25 60 Td (Test paper) Tj ET'
    objs = [b'<< /Type /Catalog /Pages 2 0 R >>',b'<< /Type /Pages /Kids [3 0 R] /Count 1 >>',b'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Contents 5 0 R /Resources << /Font << /F1 4 0 R >> >> >>',b'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',b'<< /Length %d >>\nstream\n'%len(stream)+stream+b'\nendstream']
    data = b'%PDF-1.4\n'; offsets = []
    for i,obj in enumerate(objs,1):
        offsets.append(len(data)); data += b'%d 0 obj\n'%i+obj+b'\nendobj\n'
    start = len(data)
    return data+b'xref\n0 6\n0000000000 65535 f \n'+b''.join(b'%010d 00000 n \n'%off for off in offsets)+b'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n'%start

class Worker(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(); self.addCleanup(self.tmp.cleanup)
        self.stage = Path(self.tmp.name)
        self.req = {'version':1,'query':DOI,'stageDir':str(self.stage)}
    def test_full_bundle(self):
        def fetch(url,*args):
            if 'printable' in url: return fixture_pdf(),'application/pdf'
            if 'manuscript' in url: return XML,'text/xml'
            if 'supplementary' in url: return b'measurement','text/plain'
            if 'api.crossref.org' in url: return json.dumps({'message':{'DOI':DOI,'title':['Test paper'],'author':[{'family':'Li'}]}}).encode(),'application/json'
            self.fail(url)
        with patch.object(api,'fetch',side_effect=fetch):
            reply = worker.run(dict(self.req,markdown=True,citations=True,attachments=True))
        self.assertEqual(reply['warnings'],[]); self.assertEqual(reply['metadata']['doi'],DOI)
        self.assertEqual(len(reply['artifacts']),5)
        self.assertIn('Actual body text.',(self.stage/'paper.md').read_text())
        for item in [reply,*reply['artifacts']]:
            self.assertEqual(item['sha256'],hashlib.sha256((self.stage/item['file']).read_bytes()).hexdigest())
        with zipfile.ZipFile(self.stage/'supplements.zip') as archive:
            self.assertEqual(archive.read('s001.txt'),b'measurement')
    def test_enrich_library_offline(self):
        pdf=fixture_pdf(); (self.stage/'paper.pdf').write_bytes(pdf)
        req=dict(self.req,action='enrich',existingSha256=hashlib.sha256(pdf).hexdigest(),markdown=True,citations=True,attachments=True)
        with patch.object(api,'pdf_route',side_effect=AssertionError), patch.object(api,'fetch',side_effect=api.Failure('NETWORK_ERROR','offline')):
            reply=worker.run(req)
        self.assertEqual(reply['source'],'library'); self.assertTrue(reply['ok'])
        self.assertEqual(reply['warnings'],['CITATIONS_UNAVAILABLE','ATTACHMENTS_UNAVAILABLE'])
        self.assertIn('Test paper',(self.stage/'paper.md').read_text())
    def test_enrich_checks_hash_before_network(self):
        (self.stage/'paper.pdf').write_bytes(fixture_pdf())
        with patch.object(api,'fetch',side_effect=AssertionError),self.assertRaises(api.Failure) as ctx:
            worker.run(dict(self.req,action='enrich',existingSha256='0'*64))
        self.assertEqual(ctx.exception.code,'INVALID_CONTENT')
    def test_signed_hop_requires_tenant_and_same_article(self):
        request=api.urllib.request.Request('https://journals.plos.org/plosone/article/file?id='+DOI+'&type=manuscript',headers={'Cookie':'secret'})
        url='https://corpus-prod.f505aadad1e46610c8f8563037eb3c4b.r2.cloudflarestorage.com/'+DOI+'/1/pone.0000308.xml?X-Amz-Signature='+'a'*64
        dest=api.NoRedirect().redirect_request(request,None,302,None,None,url)
        self.assertNotIn('Cookie',dest.headers)
        for bad in [url.replace('corpus-prod','other'),url.replace('/1/','/../'),url.replace('.xml?','.pdf?')]:
            with self.assertRaises(api.Failure): api.NoRedirect().redirect_request(request,None,302,None,None,bad)
    def test_pdf_dependency_offline(self):
        self.assertIn('Test paper',outputs.pdf_markdown(fixture_pdf()))
    def test_missing_attachment_and_citations_visible(self):
        with patch.object(api,'fetch',return_value=(fixture_pdf(),'application/pdf')):
            out = worker.run(dict(self.req,query='https://arxiv.org/abs/1706.03762',citations=True,attachments=True,markdown=True))
        self.assertEqual(out['warnings'],['CITATIONS_UNAVAILABLE','ATTACHMENTS_UNAVAILABLE']); self.assertEqual(out['artifacts'][0]['file'],'paper.md')
    def test_foreign_urls_and_local_files_block_before_io(self):
        for q in ['http://doi.org/'+DOI, 'https://arxiv.org.evil/abs/1706.03762','https://arxiv.org@localhost/abs/1706.03762','file:///etc/passwd','https://127.0.0.1/private','https://arxiv.org:8443/pdf/1706.03762']:
            with self.subTest(q=q), patch.object(api,'fetch',side_effect=AssertionError), self.assertRaises(api.Failure):
                worker.run(dict(self.req,query=q))
    def test_denials_are_terminal(self):
        for code in ['ACCESS_DENIED','RATE_LIMITED','INVALID_CONTENT']:
            with patch.object(api,'pdf_route',side_effect=api.Failure(code,'refused')) as call,self.assertRaisesRegex(api.Failure,'refused'):
                worker.run(self.req)
            self.assertEqual(call.call_count,1); self.assertEqual(list(self.stage.iterdir()),[])
    def test_retries_only_an_interrupted_tls_handshake(self):
        dropped = api.Failure('NETWORK_ERROR', 'dropped')
        dropped.__cause__ = api.urllib.error.URLError(api.ssl.SSLEOFError('EOF'))
        with patch.object(api, '_fetch_once', side_effect=[dropped, (b'ok', 'text/plain')]) as send:
            self.assertEqual(api.fetch('https://arxiv.org/pdf/1706.03762','text/plain',10)[0], b'ok')
            self.assertEqual(send.call_count, 2)
        with patch.object(api, '_fetch_once', side_effect=api.Failure('ACCESS_DENIED', 'no')) as send, self.assertRaises(api.Failure):
            api.fetch('https://arxiv.org/pdf/1706.03762','text/plain',10)
        self.assertEqual(send.call_count, 1)

    def test_html_rejected(self):
        with patch.object(api,'fetch',return_value=(b'<html>login</html>','text/html')), self.assertRaises(api.Failure) as ctx:
            worker.run(self.req)
        self.assertEqual(ctx.exception.code,'INVALID_CONTENT'); self.assertFalse((self.stage/'paper.pdf').exists())
    def test_no_credential_forward_or_redirect(self):
        with self.assertRaisesRegex(api.Failure,'scope mismatch'):
            api.fetch('https://arxiv.org/pdf/1706.03762','application/pdf',1,{'apiKey':'secret'})
        with self.assertRaisesRegex(api.Failure,'Redirect not followed'):
            api.NoRedirect().redirect_request(None,None,302,None,None,'https://other.org')
        with patch.object(api,'fetch',return_value=(fixture_pdf(),'application/pdf')) as call:
            worker.run(dict(self.req,credentials={'apiKey':'secret'}))
        self.assertIsNone(call.call_args.args[-1])
    def test_arxiv_citations_from_verified_record(self):
        attrs={'doi':'10.48550/arXiv.1706.03762','titles':[{'title':'Attention Is All You Need'}],'creators':[{'familyName':'Vaswani','givenName':'Ashish'}],'publicationYear':2017}
        with patch.object(api,'fetch',return_value=(fixture_pdf(),'application/pdf')),patch.object(api,'get_json',return_value={'data':{'attributes':attrs}}):
            result=worker.run(dict(self.req,query='1706.03762',citations=True))
        self.assertEqual(result['metadata']['doi'],'10.48550/arxiv.1706.03762'); self.assertEqual(len(result['artifacts']),3)
    def test_refuse_ambiguous_titles(self):
        rows=[{'DOI':'10.1111/a','title':['Same published title']},{'DOI':'10.1111/b','title':['Same published title']}]
        with patch.object(api,'get_json',return_value={'message':{'items':rows}}), self.assertRaises(api.Failure) as ctx:
            worker.run(dict(self.req,query='same published title'))
        self.assertEqual(ctx.exception.code,'AMBIGUOUS_TITLE')
    def test_stage_no_overwrite(self):
        (self.stage/'paper.pdf').write_bytes(b'existing')
        with self.assertRaisesRegex(api.Failure,'staging directory'):
            worker.run(self.req)
        self.assertEqual((self.stage/'paper.pdf').read_bytes(),b'existing')
    def test_wire(self):
        for body,code in [(b'bad','INVALID_REQUEST'),(b'1'*65537,'INVALID_REQUEST'),(json.dumps(dict(self.req,source='unrecognized')).encode(),'SOURCE_UNSUPPORTED'),(json.dumps(dict(self.req,source='elsevier')).encode(),'AUTH_REQUIRED')]:
            result=subprocess.run([sys.executable,'-I','-B','-S',str(ROOT/'worker.py')],input=body,capture_output=True,check=True,cwd=self.stage)
            self.assertEqual(result.stderr,b''); self.assertEqual(len(result.stdout.splitlines()),1)
            self.assertEqual(json.loads(result.stdout)['code'],code)

if __name__=='__main__': unittest.main()
