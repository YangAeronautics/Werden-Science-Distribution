import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** A complete replacement profile. A read-only legacy sandbox still grants broad reads. */
export function objectPolicy(cwd:string) {
  const filesystem=`{ ":minimal" = "read", ${JSON.stringify(cwd)} = "read" }`
  return ['-c','default_permissions="werden_object"','-c',`permissions={ werden_object={ filesystem=${filesystem}, network={enabled=false} } }`]
}
const canary=`const fs=require('node:fs');if(fs.readFileSync('allowed','utf8')!=='probe')process.exit(2);for(const op of [()=>fs.readFileSync('../peer'),()=>fs.writeFileSync('write-check','probe')]){try{op();process.exit(3)}catch(e){if(!['EACCES','EPERM','EROFS'].includes(e.code))process.exit(4)}}console.log('werden-object-scope-ok')`
export async function probeObjectSandbox(run:(argv:string[],cwd:string,onLine:(s:string)=>void)=>Promise<number|null>) {
  const root=await mkdtemp(join(tmpdir(),'werden-codex-'))
  try {
    const cwd=join(root,'object');await mkdir(cwd);await writeFile(join(cwd,'allowed'),'probe');await writeFile(join(root,'peer'),'probe')
    let seen=false
    const code=await run(['sandbox',...objectPolicy(cwd),'-P','werden_object','-C',cwd,'--',process.execPath,'-e',canary],cwd,line=>{if(line==='werden-object-scope-ok')seen=true})
    return code===0 && seen
  } finally { await rm(root,{recursive:true,force:true}) }
}
