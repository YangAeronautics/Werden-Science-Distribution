import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { basename, join, relative, sep } from 'node:path'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import type { Context } from '@deepseek-ai/cordis'
import { assetDirectory, boundedFile, hash, importPaper, linkSource, lookupIdentifier, missing, paperDirectory, saveUploadedPdf, sourcePdf, storeBlob } from '@werden-science/dsh-literature'
import { normalizeArxiv, normalizeDoi } from '@werden-science/dsh-workspace'
import type { ItemResult, JobOptions } from './jobs.ts'
import { resolveScansciPython } from './python-resolver.ts'
import {
  INTERACTIVE_DEFAULT_WAIT_SECONDS,
  INTERACTIVE_MIN_TIMEOUT_MS,
  runInstitutionalWorker,
  runWorker,
  type InstitutionalWorkerRequest,
} from './worker.ts'
export type Interactive = Pick<InstitutionalWorkerRequest,'platform'|'institution'|'profileDir'|'maxWaitSeconds'|'background'|'targetUrl'>

export const sources = ['auto', 'arxiv', 'plos', 'europepmc', 'elsevier', 'unpaywall', 'openalex'] as const
export const citationFiles={bibtex:'citation.bib',ris:'citation.ris',endnote:'citation.enw'} as const
export const defaults: JobOptions = { source: 'auto', attachments: false, markdown: false, citations: false }
const max = 64 * 1024 * 1024
export interface DownloadConfig { pythonCommand:string; timeoutMs:number; importDirectory:string; unpaywallEmail?:string }
export function failure(code:string):never { throw new HarnessError(code, code) }
export function safeInput(input:string) {
  const value=input.trim()
  if (!value || value.length>2048 || /[\x00-\x1f\x7f]/.test(value)) failure('INVALID_QUERY')
  if (/^[a-z][\w+.-]*:\/\//i.test(value)) {
    const url=URL.parse(value)
    if (!url || url.protocol!=='https:' || url.username || url.password || url.port || url.hash) failure('UNSAFE_ARTICLE_URL')
    if(url.hostname==='journals.plos.org' && /^\/[a-z]+\/article(?:\/file)?$/.test(url.pathname)) {
      const ids=url.searchParams.getAll('id'), type=url.searchParams.get('type')
      if(ids.length===1 && /^10\.1371\/journal\.[a-z]+\.\d+$/i.test(ids[0]!) && [...url.searchParams.keys()].every(k=>k==='id'||k==='type') && (!type||type==='printable')) return ids[0]!.toLowerCase()
    }
    if(['kns.cnki.net','kns.cnki.com.cn'].includes(url.hostname) && /^\/kcms2?\/article\/abstract$/i.test(url.pathname)) {
      const params=new URLSearchParams();for(const [key,val] of url.searchParams){const k=key.toLowerCase();if(!['dbcode','dbname','filename'].includes(k)||params.has(k)||!/^[a-zA-Z0-9_-]{1,80}$/.test(val)) failure('UNSAFE_ARTICLE_URL');params.set(k,val)}
      if(!params.has('filename')) failure('UNSAFE_ARTICLE_URL');params.sort();url.search=params.toString();return url.href
    }
    if(url.search) failure('UNSAFE_ARTICLE_URL')
    if(['doi.org','dx.doi.org'].includes(url.hostname)) {const id=normalizeDoi(decodeURIComponent(url.pathname.slice(1))); if(id) return id}
    const arxiv=normalizeArxiv(url.href);if(arxiv) return arxiv
  }
  return value
}
export async function localInput(root:string, name:string, limit:number, signal:AbortSignal) {
  if (!root || basename(name)!==name || !/^[^<>:"/\\|?*\x00-\x1f]{1,180}$/.test(name) || /[. ]$/.test(name) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) failure('INVALID_IMPORT_FILE')
  return boundedFile(join(await realpath(root),name),limit,signal)
}
function unavailable(paperId:string,reason:string):ItemResult {return {paperId,source:'',bytes:0,sha256:'',artifacts:[],degraded:true,reason}}
export function createDownloader(ctx:Context, config:DownloadConfig, worker=runWorker, institutionalWorker=runInstitutionalWorker) {
  const ws=ctx.werdenWorkspace
  function publish(paper:{paperId:string,title:string},saved:{bytes:Buffer,sha256:string}) {
    ws.materialIngest.enqueue({sourceId:paper.paperId,sourceKind:'paper',fileExt:'.pdf',title:paper.title,byteSize:saved.bytes.length,blobSha256:saved.sha256})
    ctx.get('werdenLiterature')?.autoOrganizer.notifyPdfAvailable(paper.paperId)
  }
  async function fetch(input:string,opts:JobOptions,topic:string,signal:AbortSignal,filename?:string,interactive?:Interactive):Promise<ItemResult> {
    signal.throwIfAborted()
    let query=safeInput(input), paper=ws.paperCatalog.get(query)
    if(!paper && topic) {
      const doi=normalizeDoi(query), arxiv=normalizeArxiv(query)
      if(doi||arxiv) paper=ws.paperCatalog.search(doi??arxiv!,null,100).find(p=>(doi && normalizeDoi(p.doi)===doi)||(arxiv && normalizeArxiv(p.arxiv)===arxiv))
    }
    if (paper && topic && !paper.topicIds.includes(topic)) paper=ws.paperCatalog.linkTopic(paper.paperId,topic)
    let existing:ItemResult|undefined, cachedPdf:Buffer|undefined
    if (paper) {
      const dir=await paperDirectory(ws,paper.paperId)
      if (filename) {
        if (!filename.toLowerCase().endsWith('.pdf')) failure('INVALID_IMPORT_FILE')
        const raw=await localInput(config.importDirectory,filename,max,signal)
        const saved=await saveUploadedPdf(ws,dir,raw,signal,max)
        publish(paper,saved)
        cachedPdf=saved.bytes
        existing={paperId:paper.paperId,bytes:saved.bytes.length,sha256:saved.sha256,degraded:false,reason:'',source:'manual',artifacts:[]}
      } else {
        try { const pdf=await sourcePdf(dir,signal,256*1024*1024); cachedPdf=pdf; existing={paperId:paper.paperId,bytes:pdf.length,sha256:hash(pdf),degraded:false,reason:'',artifacts:[],source:'library'} }
        catch(err) { if(!missing(err)) throw err }
      }
      if (existing && cachedPdf && !filename && ws.materialIngest.getSource(paper.paperId)?.blobSha256 !== existing.sha256) {
        publish(paper, { bytes: cachedPdf, sha256: existing.sha256 })
      }
      if(existing && !opts.attachments && !opts.citations && !opts.markdown) return existing
      const preferPreprint = !interactive && opts.source === 'arxiv'
      query = (preferPreprint ? paper.arxiv : undefined) ?? paper.doi ?? paper.arxiv ?? (interactive || cachedPdf ? paper.title : paper.url)
      if (!query) return existing ? {...existing,degraded:true,reason:'SOURCE_IDENTIFIER_MISSING'} : unavailable(paper.paperId,'SOURCE_IDENTIFIER_MISSING')
    } else if (filename || !topic || (interactive && !(interactive.background && normalizeDoi(query)))) failure('PAPER_NOT_FOUND')
    if (!sources.some(s=>s===opts.source)) return existing ? {...existing,degraded:true,reason:'SOURCE_UNSUPPORTED'} : unavailable(paper?.paperId??'','SOURCE_UNSUPPORTED')
    const stageDir=await mkdtemp(join(await assetDirectory(ws,'runLogsRoot','scansci','staging'),'run-'))
    try {
      const keys: {apiKey?:string;instToken?:string}={}
      if (!interactive && (opts.source==='elsevier'||opts.source==='auto')) {
        const credentials=ctx.get('credentials')
        const key=await credentials?.resolve(credentialRef('ELSEVIER_API_KEY')), token=await credentials?.resolve(credentialRef('ELSEVIER_INST_TOKEN'))
        if(key) keys.apiKey=key.value
        if(token) keys.instToken=token.value
      }
      const prefs=ws.preferences?.getPreferences()
      const openAccess:{email?:string,apiKey?:string}={}
      if(!interactive && ['auto','unpaywall','openalex'].includes(opts.source)) {
        const email=prefs?.scholarMailto?.trim()||config.unpaywallEmail
        if(email) openAccess.email=email
        const key=await ctx.get('credentials')?.resolve(credentialRef('OPENALEX_API_KEY'))
        if(key) openAccess.apiKey=key.value
      }
      if(existing && cachedPdf) await writeFile(join(stageDir,'paper.pdf'),cachedPdf,{flag:'wx',mode:0o600,signal})
      const pythonCmd=await resolveScansciPython(prefs?.pythonCommand,config.pythonCommand,Boolean(interactive))
      const interactiveTimeoutMs=interactive && !interactive.background?Math.max(config.timeoutMs,INTERACTIVE_MIN_TIMEOUT_MS,((interactive.maxWaitSeconds??INTERACTIVE_DEFAULT_WAIT_SECONDS)+30)*1000):config.timeoutMs
      const r=interactive?await institutionalWorker({version:1,action:'institutional',query:safeInput(query),stageDir,...interactive},pythonCmd,interactiveTimeoutMs,signal):await worker({version:1,...(existing?{action:'enrich' as const,existingSha256:existing.sha256}:{}),query:safeInput(query),stageDir,source:opts.source,citations:opts.citations,markdown:opts.markdown,attachments:opts.attachments,credentials:keys,openAccess},pythonCmd,config.timeoutMs,signal)
      const pdf=await boundedFile(join(stageDir,'paper.pdf'),max,signal)
      if (r.file!=='paper.pdf' || pdf.length!==r.bytes || hash(pdf)!==r.sha256 || !pdf.subarray(0,1024).includes('%PDF-')) failure('INVALID_WORKER_PDF')
      const doi=normalizeDoi(r.metadata.doi??null),arxiv=normalizeArxiv(r.metadata.arxiv??null)
      const expectDoi=normalizeDoi(query),expectArxiv=normalizeArxiv(query)
      const confirmed=!!paper && interactive && !interactive.background && r.source===`institutional-${interactive.platform}` && r.warnings.includes('INSTITUTIONAL_USER_CONFIRMED')
      if(existing && (r.source!=='library' || r.sha256!==existing.sha256)) failure('SOURCE_CONFLICT')
      if(existing ? ((doi && expectDoi && doi!==expectDoi)||(arxiv && expectArxiv && arxiv!==expectArxiv)) : confirmed ? ((doi && paper?.doi && doi!==normalizeDoi(paper.doi)) || (arxiv && paper?.arxiv && arxiv!==normalizeArxiv(paper.arxiv))) : ((!doi && !arxiv) || (expectDoi && doi!==expectDoi) || (expectArxiv && arxiv!==expectArxiv))) failure('IDENTITY_MISMATCH')
      if(!paper) {
        const meta=await lookupIdentifier(doi??arxiv!,signal)
        if(!meta.paper) return unavailable('','CATALOG_LOOKUP_FAILED')
        const imported=importPaper(ws,meta.paper,topic,signal)
        if(imported.degraded) return unavailable(imported.paper.paperId,'METADATA_WRITE_FAILED')
        paper=imported.paper
      }
      const dir=await paperDirectory(ws,paper.paperId)
      const saved=await saveUploadedPdf(ws,dir,pdf,signal,max)
      publish(paper,saved)
      existing={paperId:paper.paperId,sha256:saved.sha256,bytes:pdf.length,source:r.source,artifacts:[],degraded:false,reason:''}
      const warnings=new Set(r.warnings.filter(w=>w!=='INSTITUTIONAL_USER_CONFIRMED' && /^[A-Z][A-Z0-9_]{0,79}$/.test(w)))
      if(r.warnings.some(w=>!/^([A-Z][A-Z0-9_]{0,79})$/.test(w))) warnings.add('SUPPLEMENT_UNAVAILABLE')
      const citationNames:readonly string[]=opts.citationFormats?.map(f=>citationFiles[f])??Object.values(citationFiles)
      let total=0
      for(const a of r.artifacts) {
        if(a.kind==='citation' && (!opts.citations || !citationNames.includes(a.file))) continue
        if(a.kind==='markdown' && !opts.markdown || a.kind==='attachment' && !opts.attachments) continue
        try {
          if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,119}$/.test(a.file) || !['citation','markdown','attachment'].includes(a.kind) || !/^[a-f0-9]{64}$/.test(a.sha256) || (total+=a.bytes)>max) failure('INVALID_ARTIFACT')
          const bytes=await boundedFile(join(stageDir,a.file),Math.min(max,a.bytes),signal)
          if(bytes.length!==a.bytes || hash(bytes)!==a.sha256) failure('INVALID_ARTIFACT')
          const blob=await storeBlob(await assetDirectory(ws,'libraryBlobs'),bytes,a.sha256,signal)
          const out=await assetDirectory(ws,'librarySourcePapers',paper.paperId,'supplements',a.kind,a.sha256)
          const target=join(out,a.file); await linkSource(blob,target,bytes,signal)
          existing.artifacts.push(relative(ws.dataRoot,target).split(sep).join('/'))
        } catch(err) { signal.throwIfAborted(); warnings.add(`${a.kind.toUpperCase()}_PUBLICATION_FAILED`) }
      }
      const names=new Set(existing.artifacts.map(p=>basename(p)))
      if(opts.citations && citationNames.some(f=>!names.has(f))) warnings.add('CITATIONS_UNAVAILABLE')
      if(opts.attachments && !names.has('supplements.zip')) warnings.add('ATTACHMENTS_UNAVAILABLE')
      if(opts.markdown && !names.has('paper.md')) warnings.add('MARKDOWN_UNAVAILABLE')
      existing.reason=[...warnings].join('; '); existing.degraded=warnings.size>0
      return existing
    } catch(err) {
      signal.throwIfAborted()
      const reason=(err instanceof HarnessError && /^[A-Z_0-9]+$/.test(err.code))?err.code:'DOWNLOAD_FAILED'
      return existing ? {...existing,degraded:true,reason} : unavailable(paper?.paperId??'',reason)
    } finally { await rm(stageDir,{recursive:true,force:true}) }
  }
  return fetch
}
