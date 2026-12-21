import { mkdirSync } from 'node:fs'
import type { Context } from '@deepseek-ai/cordis'
import { HarnessError } from '@deepseek-ai/dsh-error'
import Schema from '@deepseek-ai/schemastery'
import { createDigupCommands } from './commands.ts'
import { resolveDefaultDigupExecutable, type ResolveDigupExecutableOptions } from './executable.ts'
import { managedRunner } from './process.ts'
import { createRetriever } from './service.ts'
import { createWorkerPool } from './worker-pool.ts'
import { createModelDownloads } from './download.ts'
import { modelDirectory, modelCacheDirectory } from './model-dir.ts'

export { resolveDefaultDigupExecutable, type ResolveDigupExecutableOptions }

export const name = 'werden-retrieval-digup'
export interface Config { enabled:boolean; executable:string }
export const Config: Schema<Config> = Schema.object({ enabled:Schema.boolean().default(true), executable:Schema.string().default('digup') })
export function apply(ctx:Context, config:Config={enabled:true,executable:'digup'}) {
  if (!config.enabled) return
  const workspace=()=>ctx.get('werdenWorkspace')
  const provider=()=>ctx.get('subprocess')
  const cwd=()=>{
    const ws=workspace()
    if (!ws) throw new HarnessError('工作区未就绪','DIGUP_WORKSPACE_MISSING')
    const dir=ws.pathFor('digupIndex')
    mkdirSync(dir,{recursive:true})
    return dir
  }
  const executable = () => resolveDefaultDigupExecutable(config.executable, {
    preference: workspace()?.preferences?.getPreferences().digupCommand,
  })
  const runner=managedRunner(provider,executable,cwd)
  const pool=createWorkerPool(provider,executable,cwd,runner.run)
  const folder=modelDirectory()
  const models=createModelDownloads(folder,{cacheFolder:modelCacheDirectory(),onProgress(status){ workspace()?.appendEvent('digup-model-progress',{...status}) }})
  const commands=createDigupCommands((argv,stdin,signal,env,onLine)=>pool.run(argv,stdin,signal,{...env,DIGUP_MODELS:folder},onLine))
  const service = createRetriever(commands,workspace,includePreviouslyReady=>{
    const ingest = ctx.get('werdenIngest')
    if (includePreviouslyReady) ingest?.reindex()
    else ingest?.retryEmbedding()
  },models)
  const probes = new Set<ReturnType<typeof managedRunner>>()
  const lifetime = new AbortController()
  const probeExecutable = async (command: string, signal: AbortSignal) => {
    const active = AbortSignal.any([signal, lifetime.signal])
    active.throwIfAborted()
    const candidate = command.trim()
    if (!candidate || candidate.length > 1024) throw new HarnessError('DigUp 可执行文件路径无效','DIGUP_EXECUTABLE_INVALID')
    const probeRunner = managedRunner(provider,candidate,cwd)
    probes.add(probeRunner)
    const probeCommands = createDigupCommands((argv,stdin,probeSignal,env,onLine)=>probeRunner.run(argv,stdin,probeSignal,{...env,DIGUP_MODELS:folder},onLine))
    try {
      for (const tier of ['R2', 'R1'] as const) {
        const result = await probeCommands.embed('text', ['Werden Science retrieval verification sample'], active, 'query', tier)
        const vector = result.vectors[0]
        if (!result.degraded && vector?.some(value => value !== 0)) {
          return { tier, mode: tier === 'R2' ? 'image' as const : 'semantic' as const,
            degraded: false, reason: null, executable: candidate, embeddingDimensions: vector.length }
        }
      }
      return { tier: 'R0' as const, mode: 'keyword' as const, degraded: true,
        reason: 'DIGUP_EMBEDDING_FAILED', executable: candidate }
    } finally {
      await probeRunner.dispose()
      probes.delete(probeRunner)
    }
  }
  ctx.provide('werdenRetriever',{...service,probeExecutable})
  ctx.effect(() => async () => {
    lifetime.abort()
    await Promise.all([...probes].map(probe => probe.dispose()))
    service.dispose()
    await models.dispose()
    await pool.dispose()
    await runner.dispose()
  })
}
