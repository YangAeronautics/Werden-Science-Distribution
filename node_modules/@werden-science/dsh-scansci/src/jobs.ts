import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, open, realpath, rename, rm } from 'node:fs/promises'
import { dirname, join, relative, resolve } from 'node:path'
import { HarnessError } from '@deepseek-ai/dsh-error'

export type JobOptions = { source: string; attachments: boolean; markdown: boolean; citations: boolean; citationFormats?: Array<'bibtex' | 'ris' | 'endnote'> }
export type ItemResult = { paperId: string; sha256: string; bytes: number; degraded: boolean; reason: string; artifacts: string[]; source: string }
export type JobSnapshot = {
  id: string
  topic: string
  status: 'running' | 'completed' | 'failed' | 'cancelled' | 'interrupted'
  options: JobOptions
  items: { input: string; status: 'pending' | 'completed' | 'failed'; result: ItemResult | null; error: string }[]
}
// Internal metadata is not part of the tool schema. Older checkpoints have no exclusions.
type Checkpoint = JobSnapshot & { invalidIndices?: number[] }
function snapshot(job: Checkpoint): JobSnapshot {
  const { id, topic, status, options, items } = job
  return structuredClone({ id, topic, status, options, items })
}
type Runner = (input: string, options: JobOptions, topic: string, signal: AbortSignal) => Promise<ItemResult>
type Live = { stop: AbortController; done: Promise<void>; checkpoint: Checkpoint }
class JobError extends HarnessError {
  constructor(code: string, message: string, cause?: unknown) { super(message, code, { cause }) }
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT'
const notFound = () => new JobError('JOB_NOT_FOUND', 'No such job in this topic')
const unsafe = () => new JobError('INVALID_PATH', 'Unsafe job storage path')
const obj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)
const text = (x: unknown): x is string => typeof x === 'string'
const optionsOK = (x: unknown): x is JobOptions => obj(x) && text(x.source) &&
  ['attachments', 'markdown', 'citations'].every(k => typeof x[k] === 'boolean') &&
  (x.citationFormats === undefined || (Array.isArray(x.citationFormats) && x.citationFormats.every(f => f === 'bibtex' || f === 'ris' || f === 'endnote')))
const resultOK = (x: unknown): x is ItemResult => obj(x) && ['paperId', 'sha256', 'source', 'reason'].every(k => text(x[k])) &&
  typeof x.bytes === 'number' && Number.isSafeInteger(x.bytes) && x.bytes >= 0 && typeof x.degraded === 'boolean' && Array.isArray(x.artifacts) && x.artifacts.every(text)
function validExclusions(indices: unknown, items: unknown[]): boolean {
  return indices === undefined || (Array.isArray(indices) && indices.every(i => {
    const item: unknown = items[i]
    return Number.isSafeInteger(i) && i >= 0 && i < items.length && obj(item) && item.status === 'failed' && item.result === null
  }))
}
function valid(x: unknown, id: string): x is Checkpoint {
  return obj(x) && x.id === id && text(x.topic) && !!x.topic.trim() && optionsOK(x.options) &&
    ['running','completed','failed','cancelled','interrupted'].includes(String(x.status)) && Array.isArray(x.items) && x.items.length > 0 &&
    validExclusions(x.invalidIndices, x.items) && x.items.every(i => obj(i) && text(i.input) && text(i.error) && (i.status === 'completed' ? resultOK(i.result) : (i.status === 'pending' || i.status === 'failed') && (i.result === null || resultOK(i.result))))
}

// Validate existing ancestors before creating a missing child (recursive mkdir alone follows junctions).
async function directory(path: string): Promise<void> {
  try {
    if (relative(path, await realpath(path)) || !(await lstat(path)).isDirectory()) throw unsafe()
  } catch (error) {
    if (!missing(error) || dirname(path) === path) throw error
    await directory(dirname(path))
    await mkdir(path, { mode: 0o700 }).catch(e => { if (e.code !== 'EEXIST') throw e })
    if (relative(path, await realpath(path)) || !(await lstat(path)).isDirectory()) throw unsafe()
  }
}

/** One owner per resolved ledger directory. Sessions share this owner; topic is the authorization boundary. */
export class Jobs {
  private readonly root: string
  private readonly live = new Map<string, Live>()
  private readonly faults = new Map<string, unknown>()
  private tail: Promise<void> = Promise.resolve()
  private closed = false
  private disposal?: Promise<void>
  constructor(root: string, private readonly run: Runner) { this.root = resolve(root) }

  // Serialize short admission/control operations, never run a producer under this lock.
  private control<T>(fn: () => Promise<T>): Promise<T> {
    if (this.closed) return Promise.reject(new JobError('JOBS_DISPOSED', 'Job manager is disposed'))
    const next = this.tail.then(fn)
    this.tail = next.then(() => undefined, () => undefined)
    return next
  }

  private async save(job: Checkpoint) {
    await directory(this.root)
    const target = join(this.root, `${job.id}.json`)
    const temp = join(this.root, `${randomUUID()}.tmp`)
    const fd = await open(temp, 'wx', 0o600)
    try {
      try { await fd.writeFile(JSON.stringify(job)); await fd.sync() } finally { await fd.close() }
      await rename(temp, target)
      const live = this.live.get(job.id)
      if (live) live.checkpoint = structuredClone(job)
    } finally { await rm(temp, { force: true }) }
  }

  private async load(id: string, topic: string): Promise<Checkpoint> {
    if (!uuid.test(id) || id.length !== 36 || !topic?.trim()) throw notFound()
    const live = this.live.get(id)
    if (live) {
      if (live.checkpoint.topic !== topic) throw notFound()
      return structuredClone(live.checkpoint)
    }
    await directory(this.root)
    const path = join(this.root, `${id}.json`)
    const prior = await lstat(path).catch(e => { if (missing(e)) throw notFound(); throw e })
    if (!prior.isFile() || prior.nlink !== 1) throw unsafe()
    const fd = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
    let value: unknown
    try {
      const stat = await fd.stat()
      if (!stat.isFile() || stat.nlink !== 1 || prior.ino !== stat.ino || prior.dev !== stat.dev) throw unsafe()
      value = JSON.parse(await fd.readFile('utf8'))
    } finally { await fd.close() }
    if (!valid(value, id)) throw new JobError('JOB_CORRUPT', 'Invalid job checkpoint')
    if (value.topic !== topic) throw notFound()
    if (this.faults.has(id)) throw new JobError('JOB_CHECKPOINT_FAILED', 'Job checkpoint write failed', this.faults.get(id))
    if (value.status === 'running') {
      value.status = 'interrupted'
      await this.save(value)
    }
    return value
  }

  private async execute(job: Checkpoint, stop: AbortController, signal: AbortSignal) {
    for (const item of job.items) {
      if (signal.aborted) break
      if (item.status !== 'pending') continue
      try {
        const result = await this.run(item.input, structuredClone(job.options), job.topic, signal)
        if (!resultOK(result)) throw new JobError('INVALID_RESULT', 'Invalid producer result')
        const retryable = result.degraded || result.bytes === 0
        Object.assign(item, { status: retryable ? 'failed' : 'completed', result, error: retryable ? result.reason || 'EMPTY_DOWNLOAD' : '' })
      } catch (error) {
        if (signal.aborted) break
        // Raw network/CLI diagnostics may contain credentials: store only stable business codes.
        const code = obj(error) && text(error.code) && /^[A-Z][A-Z0-9_]{0,79}$/.test(error.code) ? error.code : 'ITEM_FAILED'
        Object.assign(item, { status: 'failed', error: code })
      }
      await this.save(job)
    }
    job.status = signal.aborted ? (stop.signal.reason === 'unload' ? 'interrupted' : 'cancelled') :
      job.items.some(i => i.status === 'failed') ? 'failed' : 'completed'
    await this.save(job)
  }

  private async launch(job: Checkpoint, external: AbortSignal) {
    external.throwIfAborted()
    job.status = 'running'
    await this.save(job)
    const initial = snapshot(job)
    const stop = new AbortController()
    const signal = AbortSignal.any([stop.signal, external])
    if (this.closed) stop.abort('unload')
    const done = Promise.resolve().then(() => this.execute(job, stop, signal))
      .catch(e => { this.faults.set(job.id, e) }).finally(() => this.live.delete(job.id))
    this.live.set(job.id, { stop, done, checkpoint: structuredClone(job) })
    return initial
  }

  start(inputs: string[], options: JobOptions, topic: string, signal: AbortSignal, invalid?: ReadonlyMap<number, string>) {
    return this.control(async () => {
      const excluded = new Map(invalid)
      if (!topic?.trim() || !Array.isArray(inputs) || !inputs.length || !inputs.every((x,i) => text(x) && (x.trim() || excluded.has(i))) || !optionsOK(options))
        throw new JobError('INVALID_JOB', 'A topic, nonempty inputs and download options are required')
      for (const [i, reason] of excluded) {
        if (!Number.isSafeInteger(i) || i < 0 || i >= inputs.length || !text(reason) || !reason.trim())
          throw new JobError('INVALID_JOB', 'Invalid row index or empty validation error')
      }
      return this.launch({ id: randomUUID(), topic, status: 'running', options: structuredClone(options),
        ...(excluded.size ? {invalidIndices: [...excluded.keys()]} : {}),
        items: inputs.map((input,i) => ({ input, status: excluded.has(i) ? 'failed' : 'pending', result: null, error: excluded.get(i) ?? '' })) }, signal)
    })
  }
  status(id: string, topic: string) { return this.control(async () => snapshot(await this.load(id, topic))) }
  cancel(id: string, topic: string) {
    return this.control(async () => {
      const job = await this.load(id, topic)
      const worker = this.live.get(id)
      if (!worker) return snapshot(job)
      worker.stop.abort('cancel'); await worker.done
      return snapshot(await this.load(id, topic))
    })
  }
  resume(id: string, topic: string, signal: AbortSignal) {
    return this.control(async () => {
      signal.throwIfAborted()
      const job = await this.load(id, topic)
      if (job.status === 'running' || job.status === 'completed') return snapshot(job)
      // A terminal checkpoint may be visible just before the previous worker releases its slot.
      await this.live.get(id)?.done
      const excluded = new Set(job.invalidIndices)
      for (const [i,item] of job.items.entries()) {
        if (item.status === 'failed' && !excluded.has(i)) { item.status = 'pending'; item.error = '' }
      }
      if (job.status === 'failed' && !job.items.some(i => i.status === 'pending')) return snapshot(job)
      return this.launch(job, signal)
    })
  }
  dispose(): Promise<void> {
    if (this.disposal) return this.disposal
    this.closed = true
    for (const worker of this.live.values()) worker.stop.abort('unload')
    this.disposal = this.tail.then(async () => {
      await Promise.all([...this.live.values()].map(w => w.done))
      if (this.faults.size) throw new JobError('JOB_CHECKPOINT_FAILED', 'Job checkpoint write failed', this.faults.values().next().value)
    })
    return this.disposal
  }
}
