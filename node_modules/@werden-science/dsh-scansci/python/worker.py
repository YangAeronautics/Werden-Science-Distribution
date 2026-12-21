"""One isolated process, one UTF-8 JSON request and exactly one JSON reply."""
import contextlib
import hashlib
import json
import re
from pathlib import Path
import sys

# -I removes script directory. Add only this installed package, never cwd or PYTHONPATH.
sys.path.insert(0, str(Path(__file__).resolve().parent))
import official
from official import Failure
from outputs import extras, save

SOURCES = {'auto','arxiv','plos','elsevier','europepmc','unpaywall','openalex'}

def reject():
    raise Failure('INVALID_REQUEST','Invalid worker request.')

def validate_secret_map(value, allowed):
    if not isinstance(value,dict) or value.keys()-allowed:
        reject()
    if any(not isinstance(v,str) or not v or len(v)>2048 or not v.isascii() or not v.isprintable() for v in value.values()):
        reject()
    return value

def run(req):
    if not isinstance(req,dict) or type(req.get('version')) is not int or req['version'] != 1:
        reject()
    action = req.get('action','download')
    if action in ('login','institutional','interactive_login','probe_channels'):
        from institutional import acquire, interactive_login, login, probe_channels
        if action=='login':
            return login(req)
        if action=='institutional':
            return acquire(req)
        if action=='interactive_login':
            return interactive_login(req)
        return probe_channels(req)
    if action not in ('download','enrich') or req.keys()-{'action','version','doi','query','source','stageDir','credentials','openAccess','attachments','markdown','citations','existingSha256'}:
        reject()
    if any(type(req.get(k,False)) is not bool for k in ('attachments','markdown','citations')):
        reject()
    query = req.get('query',req.get('doi'))
    source = req.get('source','auto')
    if not isinstance(query,str) or not 1<=len(query.strip())<=1500 or not isinstance(source,str) or not isinstance(req.get('stageDir'),str):
        reject()
    if source not in SOURCES:
        raise Failure('SOURCE_UNSUPPORTED','No reviewed provider is enabled for this source.')
    stage = Path(req['stageDir'])
    if not stage.is_absolute() or not stage.is_dir() or stage.is_symlink():
        raise Failure('STAGE_ERROR','A private absolute staging directory is required.')
    if action=='enrich':
        local = stage/'paper.pdf'
        if list(stage.iterdir())!=[local] or not local.is_file() or local.is_symlink() or local.stat().st_size>official.PDF_LIMIT:
            raise Failure('STAGE_ERROR','Expected only a private staged library PDF.')
        if not isinstance(req.get('existingSha256'),str) or not re.fullmatch('[0-9a-f]{64}',req['existingSha256']):
            reject()
        pdf = local.read_bytes()
        if hashlib.sha256(pdf).hexdigest()!=req['existingSha256'] or not pdf.startswith(b'%PDF-') or b'%%EOF' not in pdf[-2048:]:
            raise Failure('INVALID_CONTENT','Staged library PDF does not match its recorded hash or format.')
        # Do not search titles or guess identity during enrichment; trust only the host's previously verified ID.
        if not (official.DOI.fullmatch(query) or official.ARXIV.fullmatch(query.removeprefix('arXiv:').removeprefix('arxiv:'))):
            reject()
        metadata,record = official.identify(query)
        supp = {}
        doi = metadata.get('doi','')
        if req.get('attachments') and doi:
            plos = official.PLOS.fullmatch(doi)
            if plos:
                journal = official.JOURNALS[plos[1]]
                supp['xml'] = f'https://journals.plos.org/{journal}/article/file?' + official.urlencode({'id':doi}) + '&type=manuscript'
            else:
                try:
                    row = official.europe_record(doi)
                    if row.get('hasSuppl')=='Y':
                        supp['zip'] = 'https://www.ebi.ac.uk/europepmc/webservices/rest/'+row['pmcid']+'/supplementaryFiles'
                except Failure:
                    supp = {}
        artifacts,warnings = extras(req,stage,metadata,record,pdf,supp,local_markdown=True)
        return {'version':1,'ok':True,'file':'paper.pdf','bytes':len(pdf),'sha256':req['existingSha256'],'source':'library','metadata':metadata,'artifacts':artifacts,'warnings':warnings}
    if any(stage.iterdir()):
        raise Failure('STAGE_ERROR','An empty private absolute staging directory is required.')
    creds = validate_secret_map(req.get('credentials',{}),{'apiKey','instToken','email','openalexKey'})
    oa = validate_secret_map(req.get('openAccess',{}),{'apiKey','email'})
    pub = {k:v for k,v in creds.items() if k in ('apiKey','instToken')}
    metadata, record = official.identify(query)
    def open_access():
        if 'doi' not in metadata:
            raise Failure('SOURCE_UNSUPPORTED','This open-access route requires a DOI.')
        from open_access import download
        return download(metadata['doi'],source,email=creds.get('email',oa.get('email')),openalex_key=creds.get('openalexKey',oa.get('apiKey')))
    if source in ('unpaywall','openalex'):
        used, pdf, supp = open_access()
    else:
        try:
            used, pdf, supp = official.pdf_route(metadata,source,pub)
        except Failure as exc:
            if exc.code!='NOT_FOUND' or source!='auto' or 'doi' not in metadata:
                raise
            used, pdf, supp = open_access()
    details = save(stage,'paper.pdf',pdf)
    artifacts,warnings = extras(req,stage,metadata,record,pdf,supp)
    return {'version':1,'ok':True,**details,'source':used,'metadata':metadata,'artifacts':artifacts,'warnings':warnings}

def main():
    try:
        # Reserve stdout even when an optional library prints diagnostics.
        with contextlib.redirect_stdout(sys.stderr):
            data = sys.stdin.buffer.read(64*1024+1)
            if len(data)>64*1024:
                reject()
            response = run(json.loads(data.decode('utf-8-sig')))
    except Failure as exc:
        response = {'version':1,'ok':False,'code':exc.code,'reason':exc.reason}
    except (ValueError, UnicodeError, RecursionError):
        response = {'version':1,'ok':False,'code':'INVALID_REQUEST','reason':'Invalid JSON or worker input.'}
    except OSError:
        response = {'version':1,'ok':False,'code':'STAGE_ERROR','reason':'Unable to access the private staging directory.'}
    except Exception:
        response = {'version':1,'ok':False,'code':'INVALID_CONTENT','reason':'Unsupported response or worker dependency unavailable.'}
    sys.stdout.buffer.write((json.dumps(response,ensure_ascii=True,separators=(',',':'))+'\n').encode())

if __name__ == '__main__':
    main()
