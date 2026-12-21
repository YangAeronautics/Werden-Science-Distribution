import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'

/** Matches DigUpKit/Platform/Portable.swift AppPaths.applicationSupport. */
export function modelCacheDirectory(env=process.env, home=homedir()) {
  const hub=env.HF_HUB_CACHE || (env.HF_HOME ? join(env.HF_HOME,'hub') : join(home,'.cache','huggingface','hub'))
  return join(hub,'models--ggml-org--embeddinggemma-2-GGUF','snapshots','bfcd298762cc34d0357ece5ebdd31791a3a374d8')
}

export function modelDirectory(env=process.env, platform=process.platform, home=homedir()) {
  if (env.DIGUP_MODELS && isAbsolute(env.DIGUP_MODELS)) return env.DIGUP_MODELS
  if (platform==='win32') return join(env.LOCALAPPDATA || join(home,'AppData','Local'),'DigUp','Models')
  if (platform==='darwin') return join(home,'Library','Application Support','DigUp','Models')
  return join(env.XDG_DATA_HOME || join(home,'.local','share'),'digup','Models')
}
