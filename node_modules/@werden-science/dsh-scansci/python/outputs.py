"""Bounded, optional artifacts. Never unpack provider archives or execute their contents."""
import hashlib
import io
import re
import sys
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path
from urllib.parse import quote

import official as api
from vendor.bibtex import _crossref_to_bibtex
from vendor.citation import _metadata_to_ris, _metadata_to_endnote

WHEEL = Path(__file__).resolve().parent/'vendor/pypdf-7.3.1-py3-none-any.whl'
WHEEL_SHA = '2068a8b29c28e498eb1c1fe531c53ef8f9be323252cb42fb9b3d1d3190ea91c3'
SUPP_LIMIT = 24*1024*1024

def save(stage, name, data, kind=None):
    with (stage/name).open('xb') as file:
        file.write(data)
    details = {'file':name,'bytes':len(data),'sha256':hashlib.sha256(data).hexdigest()}
    if kind:
        details['kind'] = kind
    return details

def jats(url, doi):
    data, mime = api.fetch(url, 'application/xml', 6*1024*1024)
    if mime not in ('application/xml','text/xml') or b'<!ENTITY' in data.upper():
        raise ValueError('not standalone XML')
    root = ET.fromstring(data)
    if not any((el.text or '').strip().lower()==doi for el in root.findall('./front/article-meta/article-id[@pub-id-type="doi"]')):
        raise ValueError('JATS identity mismatch')
    return root

def text(node):
    return ' '.join(''.join(node.itertext()).split())

def markdown(root):
    body = root.find('body')
    if body is None:
        raise ValueError('no article body')
    title = root.find('./front/article-meta/title-group/article-title')
    chunks = ['# '+text(title)] if title is not None else []
    for node in body.iter():
        if node.tag in ('title','p') and text(node):
            chunks.append(('## ' if node.tag=='title' else '')+text(node))
    if len(chunks)<2:
        raise ValueError('no body text')
    return '\n\n'.join(chunks)+'\n'

def pdf_markdown(pdf):
    if hashlib.sha256(WHEEL.read_bytes()).hexdigest() != WHEEL_SHA:
        raise ValueError('unverified PDF dependency')
    sys.path.insert(0,str(WHEEL))
    try:
        from pypdf import PdfReader
        from pypdf import overwrite_configuration
        overwrite_configuration(zlib_maximum_output_length=8*1024*1024,
                                lzw_maximum_output_length=8*1024*1024,
                                run_length_maximum_output_length=8*1024*1024,
                                page_tree_maximum_page_entries=151)
        reader = PdfReader(io.BytesIO(pdf),strict=True)
        if reader.is_encrypted or len(reader.pages)>150:
            raise ValueError('unsupported document')
        chunks, total = [], 0
        for i,page in enumerate(reader.pages,1):
            body = page.extract_text().strip()
            if body:
                total += len(body)
                if total>2_000_000:
                    raise ValueError('extraction too large')
                chunks.append(f'## Page {i}\n\n{body}')
        if not chunks:
            raise ValueError('no text layer')
        return '\n\n'.join(chunks)+'\n'
    finally:
        sys.path.remove(str(WHEEL))

def supplements(supp, root, doi):
    if supp.get('zip'):
        data, mime = api.fetch(supp['zip'], 'application/zip', SUPP_LIMIT)
        if mime not in ('application/octet-stream','application/zip','application/x-zip-compressed') or not zipfile.is_zipfile(io.BytesIO(data)):
            raise ValueError('not an archive')
        return data
    if root is None or not api.PLOS.fullmatch(doi):
        raise ValueError('no eligible supplementary materials')
    journal = api.JOURNALS[api.PLOS.fullmatch(doi)[1]]
    entries = {}
    for el in root.iter('supplementary-material'):
        href = el.get('{http://www.w3.org/1999/xlink}href','')
        match = re.fullmatch(r'info:doi/'+re.escape(doi)+r'\.(s\d{3})', href, re.I)
        if match:
            entries[match[1]] = el.get('mimetype','')
    if not 0<len(entries)<=12:
        raise ValueError('no bounded official supplement set')
    total, buffer = 0, io.BytesIO()
    with zipfile.ZipFile(buffer,'w',zipfile.ZIP_STORED) as archive:
        for key, expected in entries.items():
            url = f'https://journals.plos.org/{journal}/article/file?type=supplementary&id='+quote(doi+'.'+key,safe='/.')
            raw, mime = api.fetch(url, '*/*', SUPP_LIMIT-total)
            if not raw or mime in ('text/html','application/xhtml+xml') or raw[:1024].lstrip().lower().startswith((b'<!doctype html',b'<html')):
                raise ValueError('unexpected supplement')
            total += len(raw)
            ext = {'application/msword':'.doc','application/pdf':'.pdf','text/plain':'.txt','application/x-excel':'.xls','image/png':'.png','image/tiff':'.tif','application/zip':'.zip'}.get(expected,'.bin')
            # Fixed timestamps keep identical publisher bytes content-addressable across enrich calls.
            archive.writestr(zipfile.ZipInfo(key+ext,date_time=(1980,1,1,0,0,0)),raw)
    return buffer.getvalue()

def extras(req, stage, metadata, record, pdf, supp, local_markdown=False):
    artifacts, warnings = [], []
    doi = metadata.get('doi','')
    if req.get('citations'):
        try:
            if not doi and metadata.get('arxiv'):
                doi, record = api.arxiv_record(metadata['arxiv'])
                metadata['doi'] = doi
            record = record or api.crossref(doi)
            if not record.get('title'):
                raise ValueError('no citation title')
            metadata['title'] = record['title'][0]
            rendered = [('citation.bib', _crossref_to_bibtex(record,doi)),('citation.ris',_metadata_to_ris(record,doi)),('citation.enw',_metadata_to_endnote(record,doi))]
            artifacts.extend(save(stage,n,v.encode(),'citation') for n,v in rendered)
        except (api.Failure,ValueError,KeyError,IndexError,AttributeError,TypeError):
            warnings.append('CITATIONS_UNAVAILABLE')
    root = None
    if (req.get('markdown') or req.get('attachments')) and supp.get('xml'):
        try:
            root = jats(supp['xml'],doi)
        except (api.Failure,ValueError,ET.ParseError):
            root = None
    if req.get('markdown'):
        try:
            md = markdown(root) if root is not None and not local_markdown else pdf_markdown(pdf)
        except Exception:
            # Untrusted malformed PDF errors differ across parsers; don't expose their text.
            warnings.append('MARKDOWN_UNAVAILABLE')
        else:
            artifacts.append(save(stage,'paper.md',md.encode(),'markdown'))
    if req.get('attachments'):
        try:
            data = supplements(supp,root,doi)
        except (api.Failure,ValueError,zipfile.BadZipFile):
            warnings.append('ATTACHMENTS_UNAVAILABLE')
        else:
            artifacts.append(save(stage,'supplements.zip',data,'attachment'))
    return artifacts,warnings
