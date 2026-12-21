import { randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, sep } from 'node:path'
import type { LibraryPaper, WerdenWorkspaceService } from '@werden-science/dsh-workspace'
import { ToolArgsError } from '@deepseek-ai/dsh-tools'
import type { Candidate } from './sources.ts'
export { identity, normalizeArxiv, normalizeDoi, normalizePmid } from '@werden-science/dsh-workspace'

/** The database is authoritative. A failed readable copy can be repaired by an idempotent re-import. */
export function importPaper(workspace:WerdenWorkspaceService,p:Candidate,topic:string,signal:AbortSignal) {
  signal.throwIfAborted()
  if (!p.title.trim() || !p.sourceId.trim() || p.title.length>8192 || p.sourceId.length>2048 || p.authors.length>2048) throw new ToolArgsError(['无效的题录或来源标识'])
  const paper=workspace.paperCatalog.import(p,topic)
  return publishPaper(workspace, paper)
}
export function publishPaper(workspace: WerdenWorkspaceService, paper: LibraryPaper) {
  // Publish synchronously after the transaction so a later import cannot be overwritten by stale metadata.
  try {
    const root=realpathSync(workspace.dataRoot), rel=relative(workspace.dataRoot,workspace.pathFor('librarySourcePapers'))
    if(isAbsolute(rel)||rel.split(sep).includes('..')||!/^[A-Za-z0-9_-]+$/.test(paper.paperId))throw new Error('Unsafe catalog publication path')
    let dir=root
    for (const part of [...rel.split(sep),paper.paperId]) {
      dir=join(dir,part)
      if(!existsSync(dir))mkdirSync(dir)
      const st=lstatSync(dir);if(st.isSymbolicLink()||!st.isDirectory()||realpathSync(dir)!==dir)throw new Error('Catalog directory must not traverse links')
    }
    const tmp=join(dir,`.${randomUUID()}.tmp`), path=join(dir,'meta.json')
    try{writeFileSync(tmp,JSON.stringify(paper,null,2)+'\n',{flag:'wx'});renameSync(tmp,path)}finally{rmSync(tmp,{force:true})}
    return {paper,path:relative(root,path).split(sep).join('/'),degraded:false,reason:''}
  }catch(error){return {paper,path:'',degraded:true,reason:`题录已入库，但未能发布可读副本：${error instanceof Error?error.message:String(error)}`}}
}
