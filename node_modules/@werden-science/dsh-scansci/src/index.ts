import type { Context } from '@deepseek-ai/cordis'
import { defineTool, ToolArgsError } from '@deepseek-ai/dsh-tools'
import Schema from '@deepseek-ai/schemastery'
import type {} from '@werden-science/dsh-agents'
import { normalizeDoi } from '@werden-science/dsh-workspace'
import { assetDirectory, searchSources } from '@werden-science/dsh-literature'
import { citationFiles, createDownloader, defaults, localInput, safeInput, sources, type DownloadConfig } from './download.ts'
import { Jobs, type ItemResult, type JobOptions, type JobSnapshot } from './jobs.ts'
import { INTAKE_MAX_BYTES, parseIntake } from './intake.ts'
import { searchSchools, selectedSchool } from './schools.ts'
import { resolveScansciPython } from './python-resolver.ts'
import {
  InstitutionSessionManager,
  type InstitutionTargetInput,
  type ProbeChannelsInput,
  type StartInstitutionLoginInput,
} from './session-manager.ts'
import { runLoginWorker } from './worker.ts'

export type {
  InstitutionProbeReceipt,
  InstitutionStatusSnapshot,
  InstitutionTargetInput,
  ProbeChannelsInput,
  StartInstitutionLoginInput,
} from './session-manager.ts'
export { InstitutionSessionError, InstitutionSessionManager, computeProfileSafeKey } from './session-manager.ts'

export const name='werden-scansci'
export const inject=['werdenWorkspace','werdenAgents']
export interface Config extends DownloadConfig { institutionMethod:'webvpn'|'ezproxy'|'carsi'; institutionEntry:string; allowInteractive:boolean }
export const Config: Schema<Config>=Schema.object({
  pythonCommand:Schema.string().default('python').description('Python interpreter with the packaged worker requirements installed.'),
  unpaywallEmail:Schema.string().default('').description('Real contact email used only for the official Unpaywall API.'),
  timeoutMs:Schema.number().min(1000).max(600000).default(90000),
  importDirectory:Schema.string().default('').description('Administrator-approved folder for bibliography lists and manually obtained PDFs.'),
  institutionMethod:Schema.union(['webvpn','ezproxy','carsi'] as const).default('carsi'),
  institutionEntry:Schema.string().default('').description('Administrator supplied HTTPS institutional sign-in page; never include secrets or session parameters.'),
  allowInteractive:Schema.boolean().default(false).description('Allow a single foreground download to launch a visible institutional sign-in browser.'),
})
const str={type:'string',required:true} as const, n={type:'integer',required:true} as const, bool={type:'boolean',required:true} as const
const strings={type:'array',items:{type:'string'},required:true} as const
const supplement={type:'object',additionalProperties:false,properties:{kind:str,status:str,path:str}} as const
function supplements(out:ItemResult|null, options:JobOptions){
  const names:string[]=[]
  if(options.citations) names.push(...(options.citationFormats?.map(f=>citationFiles[f])??Object.values(citationFiles)))
  if(options.markdown) names.push('paper.md'); if(options.attachments) names.push('supplements.zip')
  return names.map(kind=>{const path=out?.artifacts.find(p=>p.endsWith('/'+kind))??'';return {kind,status:path?'available':out?'unavailable':'pending',path}})
}
const item={type:'object',additionalProperties:false,properties:{paperId:str,sha256:str,bytes:n,degraded:bool,reason:str,artifacts:strings,supplements:{type:'array',items:supplement,required:true},source:str}} as const
const row={type:'object',additionalProperties:false,properties:{input:str,status:str,reason:str,paperId:str,bytes:n,artifacts:strings,supplements:{type:'array',items:supplement,required:true}}} as const
const route={type:'object',additionalProperties:false,properties:{label:str,url:str,platform:str,method:str}} as const
const actions=['download','batch','status','cancel','resume','channels','schools','login'] as const
const formats=['bibtex','apa','doi','txt','tsv','csv','xlsx'] as const
const platforms=['webvpn','ezproxy','carsi','cnki','wanfang','cqvip','ncpssd'] as const
const optional={type:'string'} as const
function bad(message:string):never {throw new ToolArgsError([message])}
const blank=()=>({action:'',status:'',degraded:false,reason:'',jobId:'',total:0,completed:0,offset:0,nextOffset:-1,schools:[] as {schoolId:string,entryUrl:string}[],downloads:[] as (ItemResult & {supplements:ReturnType<typeof supplements>})[],items:[] as {input:string,status:string,reason:string,paperId:string,bytes:number,artifacts:string[],supplements:ReturnType<typeof supplements>}[],routes:[] as {label:string,url:string,platform:string,method:string}[],channels:[] as string[],candidates:[] as string[]})
function page(job:JobSnapshot,offset:number) {
  if(!Number.isSafeInteger(offset)||offset<0) bad('offset 必须是非负整数')
  const rows=job.items.slice(offset,offset+25)
  return {...blank(),status:job.status,degraded:['failed','interrupted','cancelled'].includes(job.status),reason:job.status==='failed'?'ONE_OR_MORE_DOWNLOADS_FAILED':'',jobId:job.id,total:job.items.length,completed:job.items.filter(i=>i.status==='completed').length,offset,nextOffset:offset+rows.length<job.items.length?offset+rows.length:-1,items:rows.map(i=>({input:i.input,status:i.status,reason:i.error||i.result?.reason||'',paperId:i.result?.paperId??'',bytes:i.result?.bytes??0,artifacts:i.result?.artifacts??[],supplements:supplements(i.result,job.options)}))}
}
export async function apply(ctx:Context,config:Config) {
  const ws = ctx.werdenWorkspace
  const acquire = createDownloader(ctx, config)
  // Share the saved institution channel across DOI, catalog, batch and whale requests.
  const download: typeof acquire = async (input, options, topic, signal, filename, interactive) => {
    const result = await acquire(input, options, topic, signal, filename, interactive)
    if (filename || interactive || options.source !== 'auto' || result.bytes) return result
    if (!['NOT_FOUND', 'AUTH_REQUIRED', 'ACCESS_DENIED', 'SOURCE_UNSUPPORTED', 'DOWNLOAD_FAILED', 'NETWORK_ERROR', 'INVALID_CONTENT', 'WORKER_TIMEOUT'].includes(result.reason)) return result
    const paper = result.paperId ? ws.paperCatalog.get(result.paperId) : undefined
    const doi = paper?.doi || normalizeDoi(safeInput(input))
    if (!doi || !(ws.preferences?.getPreferences().institutionAllowInteractive ?? config.allowInteractive)) return result
    const { session, degraded } = await sessions.getStatus(undefined, signal)
    if (degraded) return { ...result, reason: 'INSTITUTION_CONFIG_REQUIRED' }
    if (!session.authenticated || session.loginState !== 'authenticated') return { ...result, reason: 'LOGIN_REQUIRED' }
    const platform = session.method
    const institution = platform !== 'carsi' && session.entryUrl
      ? { method: platform, entryUrl: session.entryUrl } : undefined
    const profileDir = await sessions.resolveProfileDirForDownload(platform, institution, session.schoolId ?? undefined, signal)
    if (!profileDir) return { ...result, reason: 'INSTITUTION_CONFIG_REQUIRED' }
    return acquire(paper?.paperId ?? doi, options, topic, signal, undefined, {
      platform, profileDir, background: true,
      ...(paper?.url ? { targetUrl: paper.url } : {}),
      ...(institution ? { institution } : {}),
    })
  }
  const jobs=new Jobs(await assetDirectory(ws,'runLogsRoot','scansci','jobs'),download)
  const sessions=new InstitutionSessionManager(ctx,config)
  const fulltextJobs=new Jobs(await assetDirectory(ws,'runLogsRoot','scansci','paper-whale-fulltext'), async (paperId, _options, topic, signal) => {
    const paper = ws.paperCatalog.get(paperId)
    if (!paper) return { paperId, source: '', bytes: 0, sha256: '', artifacts: [], degraded: true, reason: 'PAPER_NOT_FOUND' }
    let result = await download(paperId, paper.arxiv ? { ...defaults, source: 'arxiv' } : defaults, topic, signal)
    if (!result.bytes && paper.arxiv && paper.doi && ['NOT_FOUND', 'SOURCE_UNSUPPORTED', 'DOWNLOAD_FAILED', 'AUTH_REQUIRED', 'ACCESS_DENIED', 'NETWORK_ERROR', 'INVALID_CONTENT', 'WORKER_TIMEOUT'].includes(result.reason)) {
      result = await download(paperId, defaults, topic, signal)
    }
    return result
  })
  // Keep both existing ledgers readable, including UUIDs issued before this change.
  async function ledger(id: string, topic: string) {
    try {
      await jobs.status(id, topic)
      return jobs
    } catch (error) {
      if ((error as { code?: string })?.code !== 'JOB_NOT_FOUND') throw error
      return fulltextJobs
    }
  }
  const stop=new AbortController(), active=new Set<Promise<unknown>>()
  function track<T>(task:Promise<T>) {active.add(task); void task.then(()=>active.delete(task),()=>active.delete(task));return task}
  const executeDownload=(paperId:string,signal:AbortSignal)=>track(download(paperId,defaults,'',AbortSignal.any([stop.signal,signal])))
  const querySchools=(query:string,offset:number,signal:AbortSignal)=>track(searchSchools(query,offset,AbortSignal.any([stop.signal,signal])))
  ctx.provide('werdenScansci',{
    fetchFulltext:executeDownload,
    searchSchools:querySchools,
    getStatus:(input?:InstitutionTargetInput,signal?:AbortSignal)=>track(sessions.getStatus(input,signal)),
    startLogin:(input?:StartInstitutionLoginInput,signal?:AbortSignal)=>track(sessions.startLogin(input,signal)),
    cancelLogin:(input?:InstitutionTargetInput,signal?:AbortSignal)=>track(sessions.cancelLogin(input,signal)),
    clearSession:(input?:InstitutionTargetInput,signal?:AbortSignal)=>track(sessions.clearSession(input,signal)),
    probeChannels:(input?:ProbeChannelsInput,signal?:AbortSignal)=>track(sessions.probeChannels(input,signal)),
    queueFulltext:(paperIds: readonly string[], topicId: string, signal: AbortSignal) => track((async()=>{
      const snapshot=await fulltextJobs.start([...paperIds],defaults,topicId,AbortSignal.any([stop.signal,signal]))
      return {jobId:snapshot.id,total:snapshot.items.length,status:snapshot.status}
    })()),
  })
  const tool=defineTool({name:'werden_paper_download',description:'获取并入库获授权的论文正文、附件和引用；鲸吞的 fulltextJobId 和批量 jobId 均可用 status、cancel、resume 查询、取消、续跑。LOGIN_REQUIRED 时请用户在机构设置认证一次后 resume。机构登录只由用户在浏览器完成，不接受密码或 Cookie。',
    parameters:{action:{type:'string',enum:actions,required:true},query:{...optional,description:'已入库 paperId、DOI、arXiv ID、官方文章链接或标题。'},paperId:optional,queries:{type:'array',items:{type:'string'}},format:{type:'string',enum:formats},content:optional,filename:{...optional,description:'管理员导入目录内的文件名；batch 读清单，download 配 paperId 导入本人获授权的 PDF。'},source:{type:'string',enum:sources},citations:{type:'boolean'},citationFormats:{type:'array',items:{type:'string',enum:['bibtex','ris','endnote'] as const}},attachments:{type:'boolean'},markdown:{type:'boolean'},jobId:optional,offset:{type:'integer'},schoolQuery:{...optional,description:'schools 按中文校名或网关域名筛选，用 offset 翻页。'},schoolId:{...optional,description:'schools 返回的完整校名。仅本次 login 或 interactive download 使用该 WebVPN 入口。'},platform:{type:'string',enum:platforms},interactive:{type:'boolean',description:'仅在用户要求本人交互获取时设置；浏览器内完成登录、下载和文件身份确认。'}},
    output:{schema:{type:'object',additionalProperties:false,properties:{action:str,status:str,degraded:bool,reason:str,jobId:str,total:n,completed:n,offset:n,nextOffset:n,downloads:{type:'array',items:item,required:true},items:{type:'array',items:row,required:true},schools:{type:'array',items:{type:'object',additionalProperties:false,properties:{schoolId:str,entryUrl:str}},required:true},routes:{type:'array',items:route,required:true},channels:strings,candidates:strings}},render:(_a,v)=>{
      const cap = <T,>(arr: readonly T[], n: number, fmt: (x: T) => string) => {
        const lines = arr.slice(0, n).map(fmt)
        if (arr.length > n) lines.push(`... (+${arr.length - n} 更多)`)
        return lines
      }
      return [{type:'text',text:[
        `${v.action}: ${v.status}${v.jobId?' · '+v.jobId+' · '+v.completed+'/'+v.total:''}`,
        v.reason,
        ...cap(v.downloads, 8, d=>`${d.paperId} · ${d.bytes} bytes · ${d.source}${d.artifacts.length?`\n${d.artifacts.slice(0, 4).join('\n')}${d.artifacts.length>4?`\n... (+${d.artifacts.length-4} 产物)`:''}`:''}`),
        ...cap(v.items, 10, i=>`${i.input}: ${i.status}${i.reason?' '+i.reason:''}`),
        ...cap(v.schools, 10, s=>`${s.schoolId}: ${s.entryUrl}`),
        ...cap(v.routes, 6, r=>`${r.label}: ${r.url}`),
        ...v.candidates.slice(0, 5),
        ...v.channels,
      ].filter(Boolean).join('\n')}]
    },presentationMeta:(_a,v)=>({status:v.status,jobId:v.jobId,completed:v.completed,total:v.total,degraded:v.degraded,reason:v.reason})},
    async execute(a,e) { const signal=AbortSignal.any([e.signal,stop.signal]); signal.throwIfAborted()
      const binding=e.agent && ws.getBinding(e.agent.id), topic=binding && ws.topicOfSession(binding.sessionId)
      if(!topic || binding?.state==='archived' || (binding?.presetId!=='werden-literature' && ws.agents.get(binding!.presetId,binding!.agentRevision)?.baseBuiltinId!=='werden-literature')) bad('需要已绑定课题的 Werden 文献会话')
      return track((async()=>{
        if(a.citationFormats && (!a.citationFormats.length || a.citations===false)) bad('citationFormats 需要至少选择一种引用格式')
        const options:JobOptions={source:a.source??'auto',attachments:a.attachments??false,markdown:a.markdown??false,citations:a.citations??!!a.citationFormats,...(a.citationFormats?{citationFormats:[...new Set(a.citationFormats)]}:{})}
        const input=a.paperId||a.query||'', result=blank()
        if(a.interactive && a.action!=='download') bad('批量、后台和登录路线查询不会打开浏览器')
        if(a.schoolId!==undefined && (!(a.action==='login'||(a.action==='download' && a.interactive)) || (a.platform && a.platform!=='webvpn'))) bad('schoolId 仅用于单次 WebVPN 登录或交互下载')
        const prefs=ws.preferences?.getPreferences()
        const effAllowInteractive=prefs?.institutionAllowInteractive??config.allowInteractive
        const effMethod=prefs?.institutionMethod??config.institutionMethod
        const effEntry=prefs?.institutionEntry?.trim()||config.institutionEntry
        const prefSchoolId=effMethod==='webvpn'?prefs?.institutionSchoolId?.trim()||undefined:undefined
        const resolvedSchoolId=a.schoolId??((a.action==='login'||(a.action==='download' && a.interactive)) && (!a.platform||a.platform==='webvpn')?prefSchoolId:undefined)
        const school=resolvedSchoolId!==undefined?await selectedSchool(resolvedSchoolId,signal):undefined
        const platform=school?'webvpn':(a.platform??(a.interactive?effMethod:undefined))
        const institution=school??(effEntry && effMethod!=='carsi'?{method:effMethod,entryUrl:effEntry}:undefined)
        switch(a.action){
          case 'schools': Object.assign(result,{status:'directory',...await searchSchools(a.schoolQuery??a.query??'',a.offset??0,signal)});break
          case 'channels': {
            const { session } = await sessions.getStatus(undefined, signal)
            const state = session.authenticated ? '已保存学校认证，全文权限以出版方为准' : session.lastErrorSummary || '尚未确认学校身份'
            const policy = effAllowInteractive ? '已允许交互下载' : '交互下载已关闭'
            result.status = 'configured'
            result.channels = [...sources, `institutional: ${session.method} · ${state} · ${policy}`]
            result.reason = '本机最近一次认证记录，未实时检测全文权限'
            break
          }
          case 'login': {
            const p=a.paperId?ws.paperCatalog.get(a.paperId):undefined
            const pythonCmd=await resolveScansciPython(prefs?.pythonCommand,config.pythonCommand,false)
            const r=await runLoginWorker({action:'login',version:1,...(platform?{platform}:{}),...(p?.doi?{doi:p.doi}:{}),...((p?.title||a.query)?{title:p?.title||a.query!}:{}),...(institution?{institution}:{})},pythonCmd,config.timeoutMs,signal)
            Object.assign(result,{status:r.status,degraded:r.degraded,reason:r.reason,routes:r.routes}); break
          }
          case 'download': {
            if(a.paperId && !ws.paperCatalog.get(a.paperId)) bad('paperId 不在文献库')
            if(!input || (a.query && a.paperId) || (a.filename && !a.paperId)) bad('提供 query 或 paperId；手动 PDF 须指定 paperId')
            if(a.interactive && (!effAllowInteractive || !a.paperId || !platform || a.filename || a.source || options.attachments || options.citations || options.markdown)) bad('交互采集须由管理员启用，单独指定已入库 paperId 和 platform；附属产物请在后续普通下载中请求')
            const profileDir=a.interactive && platform?await sessions.resolveProfileDirForDownload(platform,institution,resolvedSchoolId,signal):undefined
            const interactive=a.interactive && platform?{platform,...(institution?{institution}:{}),...(profileDir?{profileDir}:{})}:undefined
            const d=await download(input,options,topic.id,signal,a.filename,interactive); result.downloads=[{...d,supplements:supplements(d,options)}]; result.degraded=d.degraded; result.reason=d.reason; result.status=d.bytes?'available':'unavailable'
            if(d.reason==='AMBIGUOUS_TITLE'){ const hits=await searchSources(input,signal,{limit:5}); result.candidates=[...new Set(hits.papers.filter(p=>p.doi||p.arxiv).map(p=>`${p.title} · ${p.doi??p.arxiv}`))].slice(0,5) }
            break
          }
          case 'batch': {
            if([a.queries,a.filename,a.content].filter(v=>v!==undefined).length!==1) bad('queries、filename、content 只可提供一项')
            let inputs=a.queries
            const invalid=new Map<number,string>()
            if(!inputs){if(!a.format || (a.format==='xlsx'&&!a.filename)) bad('清单必须给出 format；XLSX 只接收文件')
              const bytes=a.filename?await localInput(config.importDirectory,a.filename,INTAKE_MAX_BYTES,signal):a.content!
              const pythonCmd=await resolveScansciPython(prefs?.pythonCommand,config.pythonCommand,false)
              const parsed=await parseIntake(a.format,bytes,{maxRows:500,signal,python:pythonCmd})
              inputs=parsed.map((r,index)=>{if(r.error||!(r.doi||r.title)){invalid.set(index,'INVALID_INTAKE_ROW');return `清单第 ${r.row} 行`}return r.doi||r.title!})
            }
            if(!inputs.length||inputs.length>500) bad('批量需要 1–500 条')
            const checked=inputs.map((v,index)=>{try{return safeInput(v)}catch(error){if(!(error instanceof Error)) throw error;invalid.set(index,'INVALID_INTAKE_ROW');return `清单第 ${index+1} 项`}})
            Object.assign(result,page(await jobs.start(checked,options,topic.id,signal,invalid),0));break
          }
          case 'cancel': case 'status': case 'resume': {
            if (!a.jobId) bad('需要 jobId')
            const queue = await ledger(a.jobId, topic.id)
            const snapshot = a.action === 'resume' ? await queue.resume(a.jobId, topic.id, signal)
              : a.action === 'cancel' ? await queue.cancel(a.jobId, topic.id) : await queue.status(a.jobId, topic.id)
            Object.assign(result, page(snapshot, a.offset ?? 0))
            break
          }
        }
        result.action=a.action; return result
      })())
    },
  })
  ctx.effect(()=>{const off=ctx.werdenAgents.registerSpecialistDomain({presetId:'werden-scansci',extendsPreset:'werden-literature',nodeKind:'survey',promptSection:'用 werden_paper_download 获取授权全文或发起可续跑的批量下载；只以已入库的 PDF 为获取成功。',skills:[],tools:[tool]});return async()=>{off();const disposing=Promise.allSettled([jobs.dispose(),fulltextJobs.dispose(),sessions.dispose()]);stop.abort();try {await disposing} finally {await Promise.allSettled([...active])}}})
}
