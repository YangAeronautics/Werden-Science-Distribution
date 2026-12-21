"""Opt-in live acceptance; no credentials echoed and no article persisted.

python -I -B live_doi.py <DOI> [openalex|unpaywall]
Only this manual verifier reads OPENALEX_API_KEY and UNPAYWALL_EMAIL from env.
"""
import hashlib
import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from official import Failure
from open_access import download

if __name__ == '__main__':
    if len(sys.argv) not in (2, 3):
        raise SystemExit(__doc__)
    doi = sys.argv[1]
    try:
        source, pdf, _ = download(doi, sys.argv[2] if len(sys.argv) == 3 else 'openalex',
                                  email=os.getenv('UNPAYWALL_EMAIL'), openalex_key=os.getenv('OPENALEX_API_KEY'))
    except Failure as exc:
        print(json.dumps({'doi': doi, 'ok': False, 'code': exc.code, 'reason': exc.reason}))
        raise SystemExit(1)
    print(json.dumps({'doi': doi, 'ok': True, 'source': source, 'bytes': len(pdf),
                      'sha256': hashlib.sha256(pdf).hexdigest()}))
