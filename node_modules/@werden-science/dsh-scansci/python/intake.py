"""Bounded, offline bibliography reader. Input is stdin bytes, never a filename.

Adapted from Rimagination/scansci-pdf commit 0132972fe749aa497fdadba3c1ca76c7ab366916:
src/scansci_pdf/bibparser.py (depth scanner), paperlist.py (year/title and DOI),
pipeline.py (read_table, entries_from_table). No upstream downloader is imported.

MIT License. Copyright (c) 2024-2026 scansci-pdf contributors
Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:
The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.
THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
"""
import csv
import io
import json
import re
import sys
import zipfile
from xml.etree import ElementTree as ET

MAX_BYTES = 1024 * 1024
MAX_ROWS = 1000
MAX_COLS = 128
DOI = re.compile(r'10\.\d{4,9}/[^\s<>"{}]+', re.I)
YEAR = re.compile(r'[（(](?:\d{4}[a-z]?|n\.d\.)[)）]')


def paper(row, doi='', title=''):
    if len(doi) > 1024 or len(title) > 8192:
        return {'row': row, 'error': 'INVALID_FIELD'}
    title = ' '.join(title.split())
    doi = re.sub(r'^(?:https?://(?:dx\.)?doi\.org/|doi:\s*)', '', doi.strip(), flags=re.I)
    if doi and (not DOI.fullmatch(doi) or len(doi) > 512):
        return {'row': row, 'error': 'INVALID_DOI'}
    if len(title) > 2048 or any(ord(c) < 32 for c in doi + title):
        return {'row': row, 'error': 'INVALID_FIELD'}
    return {'row': row, **({'doi': doi} if doi else {}), **({'title': title} if title else {}),
            **({} if doi or title else {'error': 'MISSING_IDENTIFIER_OR_TITLE'})}


def lines(text, fmt):
    for n, raw in enumerate(text.splitlines(), 1):
        raw = raw.strip()
        year = YEAR.search(raw)
        if fmt == 'apa' or (fmt == 'txt' and year):
            doi = DOI.search(raw)
            after = raw[year.end():doi.start() if doi and doi.start() > year.end() else None] if year else ''
            after = re.sub(r'https?://(?:dx\.)?doi\.org/\s*$', '', after, flags=re.I)
            title = re.split(r'\.\s+|。', after.lstrip(' .。'), maxsplit=1)[0].rstrip('.')
            yield paper(n, doi.group().rstrip('.,;:。') if doi else '', title)
        elif fmt == 'doi' or re.match(r'^(?:10\.|doi:|https?://(?:dx\.)?doi\.org/)', raw, re.I):
            yield paper(n, raw)
        else:
            yield paper(n, title=raw)


# As upstream, scan balanced fields rather than splitting on commas in titles.
# Anchor records independently so a malformed entry cannot swallow its successor.
FIELD = re.compile(r'\s*([\w-]+)\s*=\s*')
BARE_FIELD = re.compile(r'[^,}\s)]+')


def bib_record(row, raw):
    head = re.match(r'@(\w+)\s*([{(])([^,{}()]+),', raw)
    if not head:
        return {'row': row, 'error': 'INVALID_BIBTEX'}
    end = '}' if head[2] == '{' else ')'
    pos, fields = head.end(), {}
    while pos < len(raw):
        while pos < len(raw) and raw[pos] in ' \t\r\n,':
            pos += 1
        if pos + 1 == len(raw) and raw[pos] == end:
            return paper(row, fields.get('doi', ''), fields.get('title', ''))
        match = FIELD.match(raw, pos)
        if not match or match.end() >= len(raw):
            break
        start = match.end()
        opener = raw[start]
        if opener in '{"':
            depth, pos = 0, start + 1
            while pos < len(raw):
                c = raw[pos]
                if c == '\\':
                    pos += 2
                    continue
                if not depth and c == ('}' if opener == '{' else '"'):
                    break
                if c == '{':
                    depth += 1
                elif c == '}' and depth:
                    depth -= 1
                pos += 1
            if pos >= len(raw):
                break
            value = raw[start + 1:pos]
            pos += 1
        else:
            match_value = BARE_FIELD.match(raw, start)
            if not match_value:
                break
            value = match_value.group()
            pos = start + len(value)
        fields[match[1].lower()] = value.replace('{', '').replace('}', '').replace(r'\"', '"')
    return {'row': row, 'error': 'INVALID_BIBTEX'}


def bib_rows(text):
    # A logical record may span multiple lines; retain its original start line.
    block, start = [], 1
    for n, line in enumerate(text.splitlines(), 1):
        if line.lstrip().startswith('@') and block:
            yield bib_record(start, '\n'.join(block).strip())
            block = []
        if not block and (not line.strip() or line.lstrip().startswith('%')):
            continue
        if not block:
            start = n
        block.append(line)
    if block:
        yield bib_record(start, '\n'.join(block).strip())


def table(rows):
    header = None
    ident, title = None, None
    for n, cells in rows:
        if len(cells) > MAX_COLS:
            raise ValueError('COLUMN_LIMIT')
        if header is None:
            header = [c.strip().lower() for c in cells]
            ident = next((i for i, c in enumerate(header) if c in ('doi', 'identifier', '标识符') or re.search(r'\bdoi\b', c)), None)
            title = next((i for i, c in enumerate(header) if 'title' in c or c in ('标题', '题名', '论文名称')), None)
            if title is not None or ident is not None:
                continue
            ident = 0  # Headerless queue: identifier, channel, oa_url; never route from cells.
        get = lambda i: cells[i].strip() if i is not None and i < len(cells) else ''
        value = get(ident)
        if re.fullmatch(r'(?:arxiv:|https?://arxiv\.org/abs/)?\d{4}\.\d{4,5}(?:v\d+)?', value, re.I):
            yield paper(n, title=value)
        else:
            yield paper(n, value, get(title))


def safe_xml(archive, name):
    data = archive.read(name)
    # Only UTF-8 XML is accepted: a byte-level declaration check must not be
    # bypassable through UTF-16. ElementTree never resolves external links.
    text = data.decode('utf-8-sig')
    if '\x00' in text or re.search(r'<!\s*(?:DOCTYPE|ENTITY)', text, re.I):
        raise ValueError('UNSAFE_XLSX_XML')
    parser = ET.XMLPullParser(events=('start', 'end'))
    root, nodes, depth = None, 0, 0
    for i in range(0, len(text), 16384):
        parser.feed(text[i:i + 16384])
        for event, el in parser.read_events():
            if event == 'start':
                nodes += 1
                depth += 1
                if root is None:
                    root = el
                if nodes > 100000 or depth > 64:
                    raise ValueError('XLSX_XML_LIMIT')
            else:
                depth -= 1
    parser.close()
    return root


def member(name):
    if not name or any(p in ('', '.', '..') for p in name.split('/')) or re.search(r'[:\\%\x00]', name):
        raise ValueError('UNSAFE_XLSX_PATH')
    return name


def xlsx(data, limit):
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        entries = archive.infolist()
        if len(entries) > 256 or sum(e.file_size for e in entries) > 8 * MAX_BYTES:
            raise ValueError('XLSX_ARCHIVE_LIMIT')
        names = set()
        for e in entries:
            name = member(e.filename.rstrip('/'))
            if name in names or e.file_size > 4 * MAX_BYTES or e.flag_bits & 1 or e.compress_type not in (0, 8):
                raise ValueError('UNSUPPORTED_XLSX_ARCHIVE')
            names.add(name)
        workbook = safe_xml(archive, 'xl/workbook.xml')
        sheets = workbook.findall('./{*}sheets/{*}sheet')
        # Refuse rather than silently omit data on unselected worksheets.
        if len(sheets) != 1:
            raise ValueError('XLSX_REQUIRES_SINGLE_SHEET')
        sid = sheets[0].get('{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id')
        rels = safe_xml(archive, 'xl/_rels/workbook.xml.rels')
        parts = {}
        for rel in rels:
            typ = rel.get('Type', '').split('/')[-1]
            if typ not in ('worksheet', 'sharedStrings') or (typ == 'worksheet' and rel.get('Id') != sid):
                continue
            if rel.get('TargetMode', 'Internal') != 'Internal' or typ in parts:
                raise ValueError('UNSAFE_XLSX_RELATION')
            dest = rel.get('Target', '')
            parts[typ] = member(dest[1:] if dest.startswith('/xl/') else 'xl/' + dest)
        shared = [''.join(t.text or '' for t in s.findall('.//{*}t'))
                  for s in safe_xml(archive, parts['sharedStrings']).findall('{*}si')] if 'sharedStrings' in parts else []
        sheet = safe_xml(archive, parts['worksheet'])
        prev = 0
        for row in sheet.findall('./{*}sheetData/{*}row'):
            n = int(row.get('r', str(prev + 1)))
            if n <= prev or n > limit + 1:
                raise ValueError('ROW_LIMIT')
            for gap in range(prev + 1, n):
                yield gap, []
            cells = []
            for c in row.findall('{*}c'):
                coord = re.fullmatch(r'([A-Z]{1,3})([1-9]\d{0,6})', c.get('r', ''))
                if not coord or int(coord[2]) != n:
                    raise ValueError('INVALID_CELL_ADDRESS')
                col = 0
                for ch in coord[1]:
                    col = col * 26 + ord(ch) - 64
                if not len(cells) < col <= MAX_COLS:
                    raise ValueError('COLUMN_LIMIT')
                cells.extend([''] * (col - len(cells)))
                v = c.findtext('{*}v', '')
                if c.find('{*}f') is not None:
                    raise ValueError('XLSX_FORMULA_NOT_SUPPORTED')
                if c.get('t') == 's':
                    if not v.isdecimal() or int(v) >= len(shared):
                        raise ValueError('INVALID_SHARED_STRING')
                    v = shared[int(v)]
                elif c.get('t') == 'inlineStr':
                    v = ''.join(t.text or '' for t in c.findall('./{*}is//{*}t'))
                if len(v) > 8192:
                    raise ValueError('XLSX_CELL_LIMIT')
                cells[-1] = v
            yield n, cells
            prev = n


def parse(fmt, data, limit):
    if not 1 <= limit <= MAX_ROWS or len(data) > MAX_BYTES:
        raise ValueError('INTAKE_LIMIT')
    if fmt == 'xlsx':
        rows = table(xlsx(data, limit))
    else:
        text = data.decode('utf-8-sig')
        if fmt in ('csv', 'tsv'):
            reader = csv.reader(io.StringIO(text, newline=''), delimiter=',' if fmt == 'csv' else '\t', strict=True)
            def records():
                start = 1
                for values in reader:
                    yield start, values
                    start = reader.line_num + 1
            rows = table(records())
        elif fmt == 'bibtex':
            rows = bib_rows(text)
        elif fmt in ('doi', 'apa', 'txt'):
            rows = lines(text, fmt)
        else:
            raise ValueError('UNKNOWN_FORMAT')
    result = []
    for row in rows:
        if len(result) >= limit:
            raise ValueError('ROW_LIMIT')
        result.append(row)
    return result


if __name__ == '__main__':
    try:
        result = parse(sys.argv[1], sys.stdin.buffer.read(MAX_BYTES + 1), int(sys.argv[2]))
        sys.stdout.buffer.write(json.dumps({'rows': result}, ensure_ascii=False).encode('utf-8'))
    except (ValueError, KeyError, OSError, csv.Error, zipfile.BadZipFile, ET.ParseError, RuntimeError) as exc:
        # Only internal stable codes, never arbitrary spreadsheet contents or paths.
        code = str(exc) if re.fullmatch('[A-Z_]{3,48}', str(exc)) else 'INVALID_MANIFEST'
        print(json.dumps({'error': code}))
