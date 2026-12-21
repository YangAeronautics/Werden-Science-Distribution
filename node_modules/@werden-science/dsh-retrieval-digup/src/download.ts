import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { copyFile, lstat, mkdir, open, realpath, rename, rm, stat } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { installLocalModels } from './local-import.ts'
import { LocalImportError, localPathKey, type LocalImportFailure } from './local-path.ts'

export type ModelPackage = 'text' | 'media'
export type DownloadSource = 'official' | 'mirror' | 'hf-mirror'
export interface ModelFile { id:ModelPackage; name:string; bytes:number; sha256:string }
export interface PackageStatus {
  id:ModelPackage; name:string; bytes:number; total:number; reason:string|null
  state:'missing'|'partial'|'downloading'|'verifying'|'ready'|'failed'
}

// https://github.com/YangAeronautics/DigUp/blob/dc2651ad8299160bbe91e972f857e1a1599a8419/Sources/DigUpKit/ModelFiles.swift#L12-L34
const modelPath = 'ggml-org/embeddinggemma-2-GGUF/resolve/bfcd298762cc34d0357ece5ebdd31791a3a374d8'
export const modelManifest: readonly ModelFile[] = [
  { id:'text', name:'embeddinggemma-2-Q8_0.gguf', bytes:309855456, sha256:'2188ac1deca4b77dffefd603c2776a9d76d9d74ec01841392982ebb840b09135' },
  { id:'media', name:'mmproj-embeddinggemma-2-Q8_0.gguf', bytes:554821024, sha256:'c4a8a52691ecef40618438928bdf9e68379b854e24166f292592353db0aab64f' },
]
const writers = new Set<string>()
const success = { degraded:false, reason:null }
const failed = (reason:string) => ({ degraded:true, reason })
export type LocalImportResult =
  | {degraded:false; reason:null; verified:true; packages:PackageStatus[]}
  | {degraded:true; reason:LocalImportFailure; verified:false; packages?:never}
export const localFailure = (reason:LocalImportFailure):LocalImportResult => ({degraded:true,reason,verified:false})
const message = (error:unknown) => error instanceof Error ? error.message : String(error)
const invalid = (reason:string) => new HarnessError(reason, 'DIGUP_DOWNLOAD_INVALID')

async function info(path:string) {
  try {
    const stat = await lstat(path, { bigint:true })
    if (!stat.isFile()) throw invalid('模型路径不是普通文件')
    return { bytes:Number(stat.size), key:`${stat.dev}:${stat.ino}:${stat.size}:${stat.ctimeNs}:${stat.mtimeNs}` }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}
async function hash(path:string, signal:AbortSignal) {
  const digest = createHash('sha256')
  for await (const chunk of createReadStream(path, { signal, highWaterMark:1 << 20 })) digest.update(chunk)
  return digest.digest('hex')
}
/** Stat timestamps can stay put across a same-length rewrite, so the cache key also samples bytes. */
async function contentStamp(path:string, size:number, signal:AbortSignal) {
  if (size <= 1024 * 1024) return hash(path, signal)
  const handle = await open(path, 'r')
  try {
    const head = Buffer.alloc(Math.min(65536, size))
    const tail = Buffer.alloc(Math.min(65536, Math.max(0, size - head.length)))
    await handle.read(head, 0, head.length, 0)
    if (tail.length) await handle.read(tail, 0, tail.length, size - tail.length)
    signal.throwIfAborted()
    return createHash('sha256').update(head).update(tail).digest('hex')
  } finally { await handle.close() }
}

interface Options {
  cacheFolder?:string // optional upstream HF snapshot; its entries can be symlinks to cache blobs
  fetch?:typeof fetch
  manifest?:readonly ModelFile[] // dependency injection for offline tests; production uses the pinned list
  onProgress?:(status:PackageStatus)=>void
}
export function createModelDownloads(folder:string, options:Options = {}) {
  const root = resolve(folder)
  const writerKey = localPathKey(root)
  const files = options.manifest ?? modelManifest
  const request = options.fetch ?? globalThis.fetch
  const lifetime = new AbortController()
  const verified = new Map<ModelPackage, string>()
  const failures = new Map<ModelPackage, string>()
  let current:PackageStatus|undefined
  let active:{ controller:AbortController; done:Promise<{degraded:boolean; reason:string|null}> }|undefined
  let localImport:Promise<LocalImportResult>|undefined
  const scope = (signal?:AbortSignal) => signal ? AbortSignal.any([signal,lifetime.signal]) : lifetime.signal
  const row = (f:ModelFile, state:PackageStatus['state'], bytes:number, reason:string|null = null):PackageStatus => ({id:f.id,name:f.name,state,bytes,total:f.bytes,reason})
  let lastReport = 0
  function progress(next:PackageStatus) {
    const notify = next.state !== current?.state || Date.now()-lastReport >= 200 || next.bytes === next.total
    current = next
    if (notify) { lastReport=Date.now(); options.onProgress?.({...next}) }
  }

  async function inspect(f:ModelFile, signal:AbortSignal, force:boolean):Promise<PackageStatus> {
    signal.throwIfAborted()
    const final = join(root,f.name)
    const entry = await info(final)
    if (entry) {
      if (entry.bytes === f.bytes) {
        const mark = `${entry.key}:${await contentStamp(final, entry.bytes, signal)}`
        if (!force && verified.get(f.id) === mark) return row(f,'ready',entry.bytes)
        if (await hash(final,signal) === f.sha256 && (await info(final))?.key === entry.key) {
          verified.set(f.id, mark)
          return row(f,'ready',entry.bytes)
        }
      }
      return row(f,'failed',entry.bytes,'已安装文件与清单的大小或 SHA-256 不一致')
    }
    const partial = await info(final+'.partial')
    const reason = failures.get(f.id)
    return row(f, reason ? 'failed' : partial ? 'partial' : 'missing',partial?.bytes ?? 0,reason)
  }

  async function fetchModel(url:string, sourceHost:string, headers:Headers, signal:AbortSignal) {
    const allowed = new Set([sourceHost, 'huggingface.co', 'cdn-lfs.huggingface.co', 'cdn-lfs.hf.co', 'cdn-lfs-us-1.hf.co', 'cdn-lfs-eu-1.hf.co', 'cas-bridge.xethub.hf.co'])
    for (let hop=0; hop<=5; hop++) {
      signal.throwIfAborted()
      const response = await request(url,{headers,signal,redirect:'manual',credentials:'omit'})
      if (![301,302,303,307,308].includes(response.status)) return response
      await response.body?.cancel()
      const location = response.headers.get('location')
      if (!location) throw invalid('模型源重定向缺少目标')
      const next = new URL(location,url)
      if (next.protocol !== 'https:' || next.port || next.username || next.password || !allowed.has(next.hostname)) {
        throw invalid('模型源重定向不在 HTTPS 白名单内')
      }
      url = next.href
    }
    throw invalid('模型源重定向次数超限')
  }

  async function transfer(f:ModelFile, source:DownloadSource, partial:string, offset:number, signal:AbortSignal) {
    const host = source === 'official' ? 'huggingface.co' : 'hf-mirror.com'
    const headers = new Headers({'Accept-Encoding':'identity'})
    if (offset) headers.set('Range',`bytes=${offset}-`)
    const res = await fetchModel(`https://${host}/${modelPath}/${f.name}`,host,headers,signal)
    const reader = res.body?.getReader()
    try {
      if (res.status === 200) offset = 0
      else if (res.status !== 206) throw invalid(`模型源返回 HTTP ${res.status}`)
      else if (res.headers.get('content-range') !== `bytes ${offset}-${f.bytes-1}/${f.bytes}`) throw invalid('模型源返回了不匹配的 Content-Range')
      if (!reader) throw invalid('模型源返回空响应体')
      const handle = await open(partial,offset ? 'a' : 'w')
      try {
        progress(row(f,'downloading',offset))
        while (true) {
          signal.throwIfAborted()
          const chunk = await reader.read()
          if (chunk.done) break
          signal.throwIfAborted()
          if (offset+chunk.value.length > f.bytes) throw invalid('模型响应超过清单大小')
          await handle.writeFile(chunk.value)
          offset += chunk.value.length
          progress(row(f,'downloading',offset))
        }
        if (offset !== f.bytes) throw invalid('下载提前结束，可继续下载')
      } finally { await handle.close() }
    } finally { if (reader) { try { await reader.cancel() } finally { reader.releaseLock() } } }
  }
  async function install(f:ModelFile,source:DownloadSource,signal:AbortSignal) {
    failures.delete(f.id)
    const existing = await inspect(f,signal,false)
    if (existing.state === 'ready') return
    const final = join(root,f.name), partial = final+'.partial'
    let offset = (await info(partial))?.bytes ?? 0
    if (offset > f.bytes) { await rm(partial); offset=0 }
    if (!offset && options.cacheFolder) {
      const cached = join(options.cacheFolder,f.name)
      const actual = await realpath(cached).catch((error:NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return null
        throw error
      })
      const revision = actual && await realpath(options.cacheFolder)
      const allowed = actual && revision && (actual === join(revision,f.name) || dirname(actual) === resolve(revision,'../../blobs'))
      const candidate = allowed ? await stat(actual) : null
      if (actual && candidate?.isFile() && candidate.size === f.bytes && await hash(actual,signal) === f.sha256) {
        signal.throwIfAborted()
        await copyFile(actual,partial)
        offset = f.bytes // the destination is independently verified below
      }
    }
    progress(row(f,'downloading',offset))
    if (offset < f.bytes) await transfer(f,source,partial,offset,signal)
    // A partial from a different or corrupt origin may pass Range validation but fail SHA-256.
    // Retry once without Range after discarding the prefix, not on every network failure.
    if (offset > 0 && offset < f.bytes && await hash(partial, signal) !== f.sha256) {
      signal.throwIfAborted()
      await rm(partial, {force:true})
      await transfer(f,source,partial,0,signal)
    }
    progress(row(f,'verifying',f.bytes))
    if ((await info(partial))?.bytes !== f.bytes || await hash(partial,signal) !== f.sha256) {
      await rm(partial,{force:true})
      throw invalid('模型大小或 SHA-256 校验失败')
    }
    signal.throwIfAborted()
    await rename(partial,final)
    const entry = await info(final)
    if (!entry) throw invalid('校验后的模型文件缺失')
    verified.set(f.id, `${entry.key}:${await contentStamp(final, entry.bytes, signal)}`)
    progress(row(f,'ready',entry.bytes))
  }
  async function snapshot(force:boolean, input?:AbortSignal) {
    const signal = scope(input)
    signal.throwIfAborted()
    return Promise.all(files.map(async f => {
      if (current?.id === f.id) return {...current}
      try { return await inspect(f,signal,force) }
      catch (error) { signal.throwIfAborted(); return row(f,'failed',0,message(error)) }
    }))
  }
  return {
    status:(signal?:AbortSignal) => snapshot(false,signal),
    verify:(signal?:AbortSignal) => snapshot(true,signal),
    async importLocalModels(directory:string, external?:AbortSignal):Promise<LocalImportResult> {
      const signal = scope(external)
      signal.throwIfAborted()
      if (writers.has(writerKey)) return localFailure('DIGUP_LOCAL_BUSY')
      // Tests may supply smaller fixture bytes/digests; the accepted filenames never change.
      if (files.length !== modelManifest.length || !modelManifest.every(model => files.some(file => file.id === model.id && file.name === model.name))) {
        return localFailure('DIGUP_LOCAL_INVALID')
      }
      writers.add(writerKey)
      const work = (async ():Promise<LocalImportResult> => {
        try {
          await installLocalModels(root,directory,files,signal)
          for (const file of files) {
            failures.delete(file.id)
            verified.delete(file.id)
          }
          return {...success,verified:true,packages:files.map(file => row(file,'ready',file.bytes)),degraded:false}
        } catch (cause) {
          signal.throwIfAborted()
          if (cause instanceof Error && cause.name === 'AbortError') throw cause
          return localFailure(cause instanceof LocalImportError ? cause.code : 'DIGUP_LOCAL_FAILED')
        } finally { writers.delete(writerKey); localImport=undefined }
      })()
      localImport = work
      return work
    },
    async download(input:{source:DownloadSource; package?:ModelPackage},external?:AbortSignal) {
      const parent = scope(external)
      parent.throwIfAborted()
      if (!['official','mirror','hf-mirror'].includes(input.source)) return failed('未知模型源')
      const selected = files.filter(f => input.package === undefined || input.package === f.id)
      if (!selected.length) return failed('未知模型包')
      if (writers.has(writerKey)) return failed('已有模型下载进行中')
      writers.add(writerKey)
      const controller = new AbortController(), signal = AbortSignal.any([controller.signal,parent])
      const done = (async () => {
        try {
          await mkdir(root,{recursive:true})
          for (const f of selected) {
            signal.throwIfAborted()
            try { await install(f,input.source,signal) }
            catch (error) {
              if (!signal.aborted) failures.set(f.id,message(error))
              throw error
            }
          }
          return success
        } catch (error) {
          parent.throwIfAborted()
          return failed(controller.signal.aborted ? '下载已暂停' : message(error))
        } finally { writers.delete(writerKey); current=undefined; active=undefined }
      })()
      active = {controller,done}
      return done
    },
    async pause(signal?:AbortSignal) {
      scope(signal).throwIfAborted()
      if (!active) return failed('没有正在进行的模型下载')
      active.controller.abort()
      await active.done
      return success
    },
    async dispose() {
      lifetime.abort()
      await Promise.allSettled([active?.done,localImport])
    },
  }
}
