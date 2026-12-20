"""Release maintainer check (online); never imported or run at worker startup."""
import ast
import hashlib
import json
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REV = '0132972fe749aa497fdadba3c1ca76c7ab366916'
BASE = f'https://raw.githubusercontent.com/Rimagination/scansci-pdf/{REV}/'
ALLOW = {
    'bibtex': ['_crossref_to_bibtex', '_detect_entry_type', '_make_cite_key', '_clean', '_format_bibtex'],
    'citation': ['_extract_fields', '_clean_html', '_format_authors_ris', '_metadata_to_ris', '_metadata_to_endnote'],
}

def check(generate=False):
    digests = {}
    for name in ['LICENSE', *ALLOW]:
        path = 'LICENSE' if name == 'LICENSE' else f'src/scansci_pdf/{name}.py'
        with urllib.request.urlopen(BASE + path, timeout=20) as response:
            raw = response.read()
        digests[path] = hashlib.sha256(raw).hexdigest()
        if name == 'LICENSE':
            target, data = ROOT / 'vendor/LICENSE', raw
        else:
            text = raw.decode('utf-8')
            funcs = {node.name: node for node in ast.parse(text).body if isinstance(node, ast.FunctionDef)}
            chunks = [ast.get_source_segment(text, funcs[key]) for key in ALLOW[name]]
            data = ('# MIT; see LICENSE. Exact selected function bodies; do not edit.\nfrom __future__ import annotations\nimport re\nfrom typing import Any\n\n\n' + '\n\n\n'.join(chunks) + '\n').encode()
            target = ROOT / f'vendor/{name}.py'
        if generate:
            target.write_bytes(data)
        assert target.read_text(encoding='utf-8') == data.decode().replace('\r\n', '\n'), target
    lock = {'project':'Rimagination/scansci-pdf','version':'1.21.0','revision':REV,'sha256':digests,'functions':ALLOW}
    lockfile = ROOT / 'upstream.lock.json'
    if generate:
        lockfile.write_text(json.dumps(lock, indent=2) + '\n', encoding='utf-8')
    assert json.loads(lockfile.read_text(encoding='utf-8')) == lock
    print('Pinned license, files, and pure function bodies verified.')

if __name__ == '__main__':
    check(sys.argv[1:] == ['--generate'])
