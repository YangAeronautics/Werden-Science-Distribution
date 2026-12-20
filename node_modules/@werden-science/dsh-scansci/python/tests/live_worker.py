"""Opt-in real public internet check. Failed or incomplete artifacts produce nonzero exit."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile

parser=argparse.ArgumentParser()
parser.add_argument('--query',default='10.1371/journal.pone.0000308')
parser.add_argument('--source',default='plos')
parser.add_argument('--all-artifacts',action='store_true')
parser.add_argument('--enrich',action='store_true',help='Download PDF only, then enrich the staged artifact by hash.')
args=parser.parse_args()
worker=Path(__file__).resolve().parents[1]/'worker.py'
with tempfile.TemporaryDirectory() as target:
    req={'version':1,'query':args.query,'source':args.source,'stageDir':target,
         'markdown':True,'citations':args.all_artifacts,'attachments':args.all_artifacts}
    if args.enrich:
        plain=dict(req,markdown=False,citations=False,attachments=False)
        proc=subprocess.run([sys.executable,'-I','-B','-S',str(worker)],input=json.dumps(plain).encode(),capture_output=True,timeout=180,check=True)
        first=json.loads(proc.stdout)
        if not first['ok']:
            print(json.dumps(first));sys.exit(1)
        req.update(action='enrich',existingSha256=first['sha256'])
    proc=subprocess.run([sys.executable,'-I','-B','-S',str(worker)],input=json.dumps(req).encode(),capture_output=True,timeout=180,check=True)
    reply=json.loads(proc.stdout)
    print(json.dumps(reply,ensure_ascii=True))
    if not reply['ok'] or reply['warnings']:
        sys.exit(1)
    for row in [reply,*reply['artifacts']]:
        data=(Path(target)/row['file']).read_bytes()
        assert len(data)==row['bytes'] and hashlib.sha256(data).hexdigest()==row['sha256']
    assert (Path(target)/'paper.pdf').read_bytes().startswith(b'%PDF-')
    if args.all_artifacts:
        assert {a['file'] for a in reply['artifacts']}=={'paper.md','citation.bib','citation.ris','citation.enw','supplements.zip'}
