import type { WerdenWorkspaceService } from '@werden-science/dsh-workspace'
import { lstat, open, realpath } from 'node:fs/promises'
import { constants } from 'node:fs'
import { join, relative, sep } from 'node:path'

export class ResourceError extends Error { constructor(readonly status:number,readonly code:string,message:string){super(message)} }
export interface ResourceStore {
  read(id: string, name: string, version?: number): Promise<string>
  readSurveyDraftPreview?(id: string): Promise<{ file: string; text: string; draftRevision: number } | undefined>
  readDeliverable?(id: string, version?: number): Promise<{ version: number; files: { name: string; text: string }[] }>
}
const MAX_PREVIEW = 1024 * 1024
const invalidPath = () => new ResourceError(400,'INVALID_RESOURCE_ADDRESS','仅支持已登记交付物的相对路径')
async function filePreview(ws:WerdenWorkspaceService, address:string) {
  const path=address.slice('werden:file/'.length), parts=path.split('/')
  if (!path || path.length>1024 || parts.some(s=>!s || s.startsWith('.') || /[\\:%<>"|?*\x00-\x1f]|[. ]$/.test(s) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(s))) throw invalidPath()
  const graph=ws.snapshot(), node=graph.nodes.find(n=>n.artifactPaths?.includes(path)), topic=graph.topics.find(t=>t.id===node?.topicId)
  if(!node || !topic)throw new ResourceError(404,'RESOURCE_NOT_FOUND','未登记此文件')
  const topicPrefix=relative(ws.dataRoot,ws.topicDir(topic.slug)).split(sep).join('/')+'/'
  if(!path.startsWith(topicPrefix))throw invalidPath()
  if(!/\.(?:md|markdown|txt|csv|tsv|json)$/i.test(path))throw new ResourceError(415,'PREVIEW_UNSUPPORTED','此格式不支持文本预览')
  try {
    const root=await realpath(ws.dataRoot), target=join(root,...parts)
    if(relative(target,await realpath(target))!=='')throw invalidPath()
    const before=await lstat(target)
    if(!before.isFile()||before.nlink!==1)throw invalidPath()
    const handle=await open(target,constants.O_RDONLY|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0))
    try {
      const stat=await handle.stat()
      if (!stat.isFile()||stat.nlink!==1||stat.ino!==before.ino||stat.dev!==before.dev||relative(target,await realpath(target))!=='')throw invalidPath()
      if(stat.size>MAX_PREVIEW)throw new ResourceError(413,'PREVIEW_LIMIT','文件超过预览上限')
      const bytes=Buffer.alloc(stat.size)
      let offset=0
      while(offset<bytes.length){const {bytesRead}=await handle.read(bytes,offset,bytes.length-offset,offset);if(!bytesRead)break;offset+=bytesRead}
      const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,offset))
      if(text.includes('\0'))throw new ResourceError(415,'PREVIEW_UNSUPPORTED','不支持二进制内容')
      return {address,kind:'file' as const,text}
    } finally {await handle.close()}
  }catch(error){
    if(error instanceof ResourceError)throw error
    if(error instanceof TypeError)throw new ResourceError(415,'PREVIEW_UNSUPPORTED','不是有效的 UTF-8 文本')
    throw new ResourceError(404,'RESOURCE_NOT_FOUND','文件不存在或不可安全读取')
  }
}
/** Resolve only addresses backed by a currently registered graph object. */
export async function readManagedResource(workspace:WerdenWorkspaceService, store:ResourceStore, address:string, version:number|undefined) {
  if(address.startsWith('werden:file/')){
    if(version!==undefined)throw new ResourceError(400,'INVALID_RESOURCE_VERSION','文件预览不接受版本号')
    return filePreview(workspace,address)
  }
  const workingDoc=/^werden:doc\/([a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12})$/i.exec(address)
  if(workingDoc){
    if(version!==undefined)throw new ResourceError(400,'INVALID_RESOURCE_VERSION','过程文档不接受版本号')
    const doc=workspace.readWorkingDoc(workingDoc[1]!.toLowerCase())
    if(!doc)throw new ResourceError(404,'RESOURCE_NOT_FOUND','未找到过程文档')
    return {address,kind:'doc' as const,text:doc.text,title:doc.title}
  }
  const evidenceAddress=/^werden:(paper|material|anchor)\/([a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12})$/i.exec(address)
  if(evidenceAddress){
    if(version!==undefined)throw new ResourceError(400,'INVALID_RESOURCE_VERSION','出处绑定解析版本，不使用报告版本号')
    const [,kind,id]=evidenceAddress
    const resource=kind==='paper'?workspace.paperCatalog.get(id!):kind==='material'?workspace.evidence.getMaterial(id!):workspace.evidence.anchor(id!)
    if(!resource)throw new ResourceError(404,'RESOURCE_NOT_FOUND','未找到文献或证据')
    return {address,kind,resource}
  }
  const match=/^werden:(survey|idea|experiment|dataset|figure|table|proof|manuscript|patent|deck)\/([a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12})$/i.exec(address)
  if(!match) throw new ResourceError(400,'INVALID_RESOURCE_ADDRESS','资源地址格式无效')
  const kind = match[1]!.toLowerCase(), id = match[2]!
  if (version !== undefined && (!Number.isSafeInteger(version) || version < 1)) throw new ResourceError(400, 'INVALID_RESOURCE_VERSION', '版本号无效')
  try {
    const scope = await workspace.getActiveObjectScope(id)
    if (!scope || scope.kind !== kind) throw new ResourceError(404, 'RESOURCE_NOT_FOUND', '资源对象未登记、类型不匹配或已归档')
    const filename = kind === 'survey' ? 'report.md' : 'notes.md'
    const readable = store.readDeliverable
      ? await store.readDeliverable(id, version)
      : kind === 'survey' && version === undefined ? { version: 0, files: [] }
      : { version: version ?? 0, files: [{ name: filename, text: await store.read(id, filename, version) }] }
    const file = readable.files[0]
    if (kind === 'survey') {
      if (!file && version === undefined && readable.version === 0) {
        const draft = await store.readSurveyDraftPreview?.(id)
        if (draft) return { address, version: 0, status: 'draft' as const, sourceLabel: '非正式草稿 · 未核验',
          file: draft.file, text: draft.text, draftRevision: draft.draftRevision }
      }
      if (file?.name !== 'report.md' || !Number.isSafeInteger(readable.version) || readable.version < 1 ||
          (version !== undefined && version !== readable.version)) {
        throw new ResourceError(404, 'RESOURCE_NOT_FOUND', '没有可读的调研报告或草稿')
      }
    }
    if (!file) throw new ResourceError(404, 'RESOURCE_NOT_FOUND', '对象没有可读版本内容')
    return { address, version: readable.version, text: file.text }
  } catch (error) {
    if (error instanceof ResourceError) throw error
    const code = (error as { code?: string }).code
    if (code === 'DRAFT_LIMIT') throw new ResourceError(413, 'PREVIEW_LIMIT', '草稿超过预览上限')
    if (code === 'INVALID_DRAFT_TEXT') throw new ResourceError(415, 'PREVIEW_UNSUPPORTED', '草稿不是有效文本')
    if (code === 'OBJECT_LINK' || code === 'INVALID_NAME' || code === 'INVALID_OBJECT' || code === 'OBJECT_ARCHIVED' || code === 'OBJECT_NOT_FOUND' || code === 'VERSION_NOT_FOUND' || code === 'ENOENT') throw new ResourceError(404, 'RESOURCE_NOT_FOUND', '请求的对象或版本不存在')
    throw new ResourceError(500, 'RESOURCE_READ_FAILED', '对象内容读取失败')
  }
}
