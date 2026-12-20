import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, mkdtemp, open, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { BigIntStats } from 'node:fs'
import type { ModelFile } from './download.ts'
import { LocalImportError, localDirectory, requireCanonicalPath, overlapsLocalPath } from './local-path.ts'

const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT'
const sameEntry = (a: BigIntStats, b: BigIntStats) => a.dev === b.dev && a.ino === b.ino && a.ctimeNs === b.ctimeNs && a.mtimeNs === b.mtimeNs && a.size === b.size && a.nlink === b.nlink
const plain = (entry: BigIntStats) => entry.isFile() && entry.nlink === 1n
const chunkBytes = 1 << 20

async function checkSource(path: string, bytes: number) {
  try {
    const entry = await lstat(path,{bigint:true})
    if (!plain(entry)) throw new LocalImportError('DIGUP_LOCAL_INVALID')
    await requireCanonicalPath(path)
    if (entry.size !== BigInt(bytes)) throw new LocalImportError('DIGUP_LOCAL_INTEGRITY')
    return entry
  } catch (cause) {
    if (missing(cause)) throw new LocalImportError('DIGUP_LOCAL_MISSING',cause)
    throw cause
  }
}

async function stageFile(path: string, staged: string, file: ModelFile, signal: AbortSignal) {
  const entry = await checkSource(path,file.bytes)
  signal.throwIfAborted()
  const source = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)).catch(cause => {
    if (missing(cause)) throw new LocalImportError('DIGUP_LOCAL_MISSING',cause)
    if ((cause as NodeJS.ErrnoException).code === 'ELOOP') throw new LocalImportError('DIGUP_LOCAL_INVALID',cause)
    throw cause
  })
  try {
    // The pathname checks are not sufficient on their own: validate the opened file before reading it.
    const opened = await source.stat({bigint:true})
    if (!plain(opened) || !sameEntry(entry,opened)) throw new LocalImportError('DIGUP_LOCAL_INVALID')
    const destination = await open(staged,'wx+',0o600)
    try {
      const buffer = Buffer.allocUnsafe(Math.min(file.bytes,chunkBytes))
      let offset = 0
      while (offset < file.bytes) {
        signal.throwIfAborted()
        const {bytesRead} = await source.read(buffer,0,Math.min(buffer.length,file.bytes-offset),offset)
        if (!bytesRead) throw new LocalImportError('DIGUP_LOCAL_INTEGRITY')
        signal.throwIfAborted()
        await destination.writeFile(buffer.subarray(0,bytesRead))
        offset += bytesRead
      }
      if (!sameEntry(entry,await source.stat({bigint:true}))) throw new LocalImportError('DIGUP_LOCAL_INTEGRITY')
      if ((await destination.stat()).size !== file.bytes) throw new LocalImportError('DIGUP_LOCAL_INTEGRITY')
      const digest = createHash('sha256')
      for (offset = 0; offset < file.bytes;) {
        signal.throwIfAborted()
        const {bytesRead} = await destination.read(buffer,0,Math.min(buffer.length,file.bytes-offset),offset)
        if (!bytesRead) throw new LocalImportError('DIGUP_LOCAL_INTEGRITY')
        digest.update(buffer.subarray(0,bytesRead))
        offset += bytesRead
      }
      if (digest.digest('hex') !== file.sha256) throw new LocalImportError('DIGUP_LOCAL_INTEGRITY')
    } finally { await destination.close() }
  } finally { await source.close() }
}

/** Stage both verified files on the target filesystem; publish only after both pass. */
export async function installLocalModels(root: string, directory: string, files: readonly ModelFile[], signal: AbortSignal) {
  const names = files.map(file => file.name)
  const from = await localDirectory(directory,signal,false,names)
  const to = await localDirectory(root,signal,true,names)
  if (overlapsLocalPath(from,to)) {
    throw new LocalImportError('DIGUP_LOCAL_INVALID')
  }
  for (const file of files) {
    signal.throwIfAborted()
    await checkSource(join(from,file.name),file.bytes)
  }
  signal.throwIfAborted()
  await mkdir(to,{recursive:true})
  await localDirectory(to,signal,false,names)
  const staging = await mkdtemp(join(to,'.digup-import-'))
  const entries = files.map((file,i) => ({file,final:join(to,file.name),staged:join(staging,`stage-${i}`),backup:join(staging,`original-${i}`),backedUp:false,published:false}))
  let retainBackups = false
  try {
    for (const entry of entries) {
      await stageFile(join(from,entry.file.name),entry.staged,entry.file,signal)
    }
    const originals = await Promise.all(entries.map(async ({final}) => {
      try {
        const entry = await lstat(final,{bigint:true})
        if (!plain(entry)) throw new LocalImportError('DIGUP_LOCAL_INVALID')
        await requireCanonicalPath(final)
        return true
      } catch (cause) {
        if (missing(cause)) return false
        throw cause
      }
    }))
    try {
      for (const [i,entry] of entries.entries()) {
        signal.throwIfAborted()
        if (originals[i]) {
          await rename(entry.final,entry.backup)
          entry.backedUp = true
        }
        signal.throwIfAborted()
        await rename(entry.staged,entry.final)
        entry.published = true
      }
      signal.throwIfAborted()
    } catch (cause) {
      const rollbackErrors: unknown[] = []
      for (const entry of [...entries].reverse()) {
        try {
          if (entry.backedUp) await rename(entry.backup,entry.final)
          else if (entry.published) await rm(entry.final,{force:true})
        } catch (error) { rollbackErrors.push(error) }
      }
      if (rollbackErrors.length) {
        retainBackups = true // Do not erase a previous model when the filesystem prevents restoring it.
        throw new LocalImportError('DIGUP_LOCAL_FAILED',new AggregateError([cause,...rollbackErrors]))
      }
      throw cause
    }
  } finally {
    if (!retainBackups) {
      await rm(staging,{recursive:true,force:true,maxRetries:3}).catch(() => {
        // Publication has already been resolved. Keep the original outcome; don't report a failed import after commit.
        process.emitWarning('DigUp local model staging cleanup could not complete', {code:'DIGUP_LOCAL_FAILED'})
      })
    }
  }
}
