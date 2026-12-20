import { realpath, stat } from 'node:fs/promises'
import { basename, resolve } from 'node:path'
import type { Readable, Writable } from 'node:stream'
import { StringDecoder } from 'node:string_decoder'
import { objectPolicy, probeObjectSandbox } from './codex-policy.ts'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { RunProtocol, type RuntimeEvent, type RuntimeResult, type ExternalRuntime } from './protocol.ts'

export interface RuntimeProcessSpec {
  argv: readonly string[]; cwd: string; graceMs: number; signal: AbortSignal
  stdio: {stdin:'ignore'|'pipe'|{data:string};stdout:'pipe';stderr:'pipe'}
}
export interface RuntimeProcess { stdin?:Writable|undefined; stdout:Readable|undefined; stderr:Readable|undefined; done:Promise<{exitCode:number|null;signal:NodeJS.Signals|null}>; terminate():void; waitForExit(signal?:AbortSignal):Promise<boolean> }
export interface RuntimeOptions {
  subprocess?: {resolveExecutable(command:string,env?:Readonly<Record<string,string>>,signal?:AbortSignal):Promise<string>;spawn(spec:RuntimeProcessSpec):RuntimeProcess}
  sandbox?: {confine(argv:readonly string[],policy:{mode:'read-only';workspaceRoot:string},signal?:AbortSignal):Promise<{argv:readonly string[];enforcement:'full'|'partial'}>}
  probeCwd:string; resolveObjectDir(objectId:string):Promise<string>|string; executable?:string; resolveExecutable?:()=>string|undefined
}
export interface StartRun { objectId:string; task:string; systemPrompt?:string; skills?:readonly string[]; signal?:AbortSignal }
export type RuntimeHandler = (event:RuntimeEvent)=>void
export interface Readiness {available:boolean;degraded:boolean;version?:string;reason?:string}
const uuid=/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i
const error=(code:string,message:string,cause?:unknown)=>new HarnessError(message,code,{cause})

export async function eachLine(stream:Readable|undefined,accept:(line:string)=>void) {
  if (!stream) throw error('RUNTIME_STREAM','宿主没有返回要求的输出流')
  const decoder=new StringDecoder('utf8'); let pending='',size=0
  for await (const chunk of stream) {
    const bytes=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk)
    size+=bytes.length
    if(size>8*1024*1024) throw error('RUNTIME_LIMIT','CLI 输出超过 8 MiB')
    pending+=decoder.write(bytes)
    const lines=pending.split('\n'); pending=lines.pop()!
    for(const line of lines) if(line.trim()) accept(line.replace(/\r$/,''))
    if(pending.length>512*1024) throw error('RUNTIME_LIMIT','CLI 事件过长')
  }
  pending+=decoder.end(); if(pending.trim()) accept(pending)
}

abstract class CliAdapter {
  abstract readonly id:ExternalRuntime
  protected abstract command:string
  protected abstract versionPattern:RegExp
  protected abstract args(cwd:string):string[]
  constructor(protected readonly options:RuntimeOptions) {}
  private async executable(signal:AbortSignal) {
    if(!this.options.subprocess) throw error('RUNTIME_UNAVAILABLE','宿主未挂载 subprocess')
    const configured = this.options.resolveExecutable?.()?.trim() || this.options.executable?.trim() || this.command
    const exe=await this.options.subprocess.resolveExecutable(configured,undefined,signal)
    if(process.platform==='win32' && !/\.exe$/i.test(exe)) throw error('RUNTIME_SHIM','请配置 CLI 原生 .exe 绝对路径，Windows 脚本包装器不受支持')
    return exe
  }
  private async invoke(exe:string,args:string[],cwd:string,signal:AbortSignal,input:string|undefined,out:(line:string)=>void,err:(line:string)=>void) {
    signal.throwIfAborted()
    const sandbox=this.options.sandbox
    if(!sandbox) throw error('RUNTIME_SANDBOX','宿主未挂载进程沙箱')
    const confined=await sandbox.confine([exe,...args],{mode:'read-only',workspaceRoot:cwd},signal)
    if(confined.enforcement!=='full' || !confined.argv.length) throw error('RUNTIME_SANDBOX','宿主只能提供部分进程沙箱隔离')
    signal.throwIfAborted()
    const handle=this.options.subprocess!.spawn({argv:confined.argv,cwd,signal,graceMs:1500,stdio:{stdin:input===undefined?'ignore':{data:input},stdout:'pipe',stderr:'pipe'}})
    try {
      const [exit]=await Promise.all([handle.done,eachLine(handle.stdout,out),eachLine(handle.stderr,err)])
      signal.throwIfAborted();return exit.exitCode
    } catch(cause) {
      handle.terminate();await handle.waitForExit();signal.throwIfAborted();throw cause
    }
  }
  private async check(signal:AbortSignal,onVersion?:(version:string)=>void) {
    const exe=await this.executable(signal);let version=''
    const cwd=this.options.probeCwd
    const exit=await this.invoke(exe,['--version'],cwd,signal,undefined,line=>{version=line},()=>{})
    if(exit!==0 || !this.versionPattern.test(version)) throw error('RUNTIME_VERSION',`不支持的 ${this.command} 版本或权限参数`)
    onVersion?.(version)
    let loggedIn=false
    const inspect=(line:string)=>{if(this.id==='codex'){if(/^Logged in\b/i.test(line))loggedIn=true}}
    let auth=''
    const authCode=await this.invoke(exe,this.id==='codex'?['login','status']:['--restricted','--safe-mode','auth','status','--json'],cwd,signal,undefined,line=>{if(this.id==='claude-code')auth+=line;else inspect(line)},inspect)
    if(this.id==='claude-code'){try { loggedIn=JSON.parse(auth)?.loggedIn===true } catch { loggedIn=false }}
    if(authCode!==0 || !loggedIn) throw error('RUNTIME_AUTH',`${this.command} 未登录或无法验证登录状态`)
    if(this.id==='codex') {
      const isolated=await probeObjectSandbox((args,dir,line)=>this.invoke(exe,args,dir,signal,undefined,line,()=>{}))
      if(!isolated) throw error('RUNTIME_SANDBOX','Codex 对象级只读沙箱预检失败，当前宿主无法验证隔离权限')
    }
    return {exe,version}
  }
  async probe(signal?:AbortSignal):Promise<Readiness> {
    let version:string|undefined
    try {const scoped=AbortSignal.timeout(15000); await this.check(signal?AbortSignal.any([signal,scoped]):scoped,value=>{version=value});return {available:true,degraded:false,...(version?{version}:{})}}
    catch(cause){signal?.throwIfAborted();return {available:false,degraded:true,...(version?{version}:{}),reason:cause instanceof HarnessError?cause.message:`无法启动 ${this.command}：请检查原生可执行文件和宿主环境`}}
  }
  async run(req:StartRun,onEvent:RuntimeHandler):Promise<RuntimeResult> {
    const timeout=AbortSignal.timeout(5*60000), signal=req.signal?AbortSignal.any([req.signal,timeout]):timeout
    signal.throwIfAborted()
    if(!uuid.test(req.objectId)) throw error('INVALID_OBJECT_ID','需要有效的科研对象编号')
    if(!req.task.trim()) throw error('EMPTY_TASK','任务不能为空')
    const prompt=[req.systemPrompt,req.skills?.join('\n'),req.task].filter(Boolean).join('\n\n')
    if(Buffer.byteLength(prompt)>128*1024) throw error('RUNTIME_LIMIT','任务上下文过长')
    const requested=await this.options.resolveObjectDir(req.objectId), cwd=await realpath(requested)
    if(resolve(requested)!==cwd || basename(cwd)!==req.objectId || !(await stat(cwd)).isDirectory()) throw error('OBJECT_SCOPE','任务目录不符合已授权对象')
    const {exe}=await this.check(AbortSignal.any([signal,AbortSignal.timeout(15000)]))
    const protocol=new RunProtocol(this.id)
    const code=await this.invoke(exe,this.args(cwd),cwd,signal,prompt,line=>onEvent(protocol.accept(line)),line=>onEvent({stream:'stderr',kind:'stderr',text:line}))
    if(code!==0) throw error('RUNTIME_EXIT',`${this.command} 退出码 ${code}`)
    return protocol.completed()
  }
}

export class ClaudeCodeAdapter extends CliAdapter {
  readonly id='claude-code'; protected command='claude'; protected versionPattern=/^2\.1\.337 \(Claude Code\)$/
  protected args(){return ['-p','--restricted','--safe-mode','--strict-mcp-config','--disable-slash-commands','--no-session-persistence','--permission-mode','dontAsk','--permission-prompts','none','--tools','','--output-format','stream-json','--verbose']}
}
export class CodexCliAdapter extends CliAdapter {
  readonly id='codex'; protected command='codex'; protected versionPattern=/^codex-cli 0\.163\.0$/
  protected args(cwd:string){return ['-a','never','exec','--json','--ephemeral','--ignore-user-config','--ignore-rules','--skip-git-repo-check',...objectPolicy(cwd),'--strict-config','--disable','shell_tool','--disable','unified_exec','--disable','multi_agent','--disable','plugins','--disable','hooks','-c','web_search="disabled"','-C',cwd,'-']}
}
