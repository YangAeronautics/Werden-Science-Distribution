// CLI protocol: YangAeronautics/DigUp@dc2651a, Sources/digup/{WorkerService,DownloadModel,main}.swift.
export type DigupRun = (argv: readonly string[], stdin: string | undefined, signal: AbortSignal, env?: Record<string, string>, onLine?: (line: string) => void) => Promise<string>
export type DigupDownloadProgress = { name: string, bytes: number, total: number, allBytes: number, allTotal: number }

type JsonObject = Record<string, unknown>
const ready = { degraded: false, reason: null }
const dimension = 768 // LlamaEmbedder.modelInfo.dim

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}
function object(value: unknown): value is JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
function text(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}
function records(output: string): JsonObject[] {
  return output.trim().split(/\r?\n/).map(line => {
    const item: unknown = JSON.parse(line)
    check(object(item), 'Invalid DigUp JSON line')
    return item
  })
}
function failure(error: unknown, signal: AbortSignal) {
  if (object(error) && error.name === 'AbortError') throw error
  signal.throwIfAborted()
  return { degraded: true, reason: error instanceof Error && error.message ? error.message : 'DigUp command failed' }
}
function downloadProgress(event: JsonObject): DigupDownloadProgress {
  function byteCount(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
  }
  const { name, bytes, total, all_bytes: allBytes, all_total: allTotal } = event
  check(text(name) && byteCount(bytes) && byteCount(total) && byteCount(allBytes) && byteCount(allTotal)
    && bytes <= total && allBytes <= allTotal, 'Invalid DigUp download progress')
  return { name, bytes, total, allBytes, allTotal }
}
function fingerprint(handshake: JsonObject | undefined, textOnly: boolean) {
  check(handshake?.ready === true, text(handshake?.error) ? handshake.error : 'DigUp worker did not become ready')
  const info = handshake.info
  check(object(info) && text(info.model) && text(info.revision) && text(info.runtime) && text(info.dtype)
    && info.dim === dimension && info.text_only === textOnly, 'Invalid DigUp worker metadata')
  // DigUpKit/Worker.swift: WorkerInfo.vectorSource
  return `${info.model}@${info.revision.slice(0, 7)} ${info.runtime} ${info.dtype}`
}
function decode(reply: JsonObject | undefined, count: number): number[][] {
  check(reply?.id === 1 && reply.ok === true, text(reply?.error) ? reply.error : 'Missing DigUp embedding reply')
  check(reply.count === count && reply.dim === dimension && Array.isArray(reply.errors) && reply.errors.length === count,
    'Invalid DigUp embedding shape')
  for (const error of reply.errors) check(error === null, text(error) ? error : 'Invalid DigUp row error')
  const length = count * dimension * 4
  check(typeof reply.vectors === 'string' && reply.vectors.length === 4 * Math.ceil(length / 3), 'Invalid DigUp vector length')
  const bytes = Buffer.from(reply.vectors, 'base64')
  check(bytes.length === length && bytes.toString('base64') === reply.vectors, 'Invalid DigUp vector encoding')
  return Array.from({ length: count }, (_, row) => Array.from({ length: dimension }, (_, column) => {
    const value = bytes.readFloatLE(4 * (row * dimension + column))
    check(Number.isFinite(value), 'Non-finite DigUp embedding')
    return value
  }))
}

type DigupStatus = { tier: 'R0' | 'R1' | 'R2', mode: 'keyword' | 'semantic' | 'image', degraded: boolean, reason: string | null, fingerprint: string | null }


export function createDigupCommands(run: DigupRun) {
  async function execute(args: string[], stdin: string | undefined, signal: AbortSignal, onLine?: (line: string) => void) {
    signal.throwIfAborted()
    const output = onLine ? await run(args, stdin, signal, undefined, onLine) : await run(args, stdin, signal)
    signal.throwIfAborted()
    return records(output)
  }
  function worker(textOnly: boolean, stdin: string, signal: AbortSignal) {
    return execute(textOnly ? ['worker', '--text-only'] : ['worker'], stdin, signal)
  }
  async function probe(textOnly: boolean, signal: AbortSignal) {
    const lines = await worker(textOnly, '', signal) // EOF closes the worker after its ready handshake.
    check(lines.length === 1, 'Unexpected DigUp probe response')
    return fingerprint(lines[0], textOnly)
  }
  return {
    async status(signal: AbortSignal): Promise<DigupStatus> {
      let fullReason = ''
      try {
        return { fingerprint: await probe(false, signal), tier: 'R2', mode: 'image', ...ready }
      } catch (error) {
        fullReason = failure(error, signal).reason
      }
      try {
        return { fingerprint: await probe(true, signal), tier: 'R1', mode: 'semantic', degraded: false, reason: fullReason }
      } catch (error) {
        const textReason = failure(error, signal).reason
        const reason = `Full worker: ${fullReason}; text worker: ${textReason}`
        if (/not found|enoent|not recognized|cannot find|no such file/i.test(reason)) return { tier: 'R0', mode: 'keyword', fingerprint: null, degraded: true, reason: `未找到 DigUp 可执行文件：${reason}` }
        return { tier: 'R0', mode: 'keyword', fingerprint: null, degraded: true, reason: `DigUp worker 握手失败：${reason}` }
      }
    },
    async embed(op: 'text' | 'image', inputs: string[], signal: AbortSignal, role: 'document' | 'query' = 'document', tier?: 'R1' | 'R2') {
      try {
        check(inputs.length > 0 && inputs.every(text), 'DigUp embedding requires nonempty inputs')
        // DigUpKit/Model.swift: Prompts.query and Prompts.document(title: nil, text:).
        const payload = op === 'image' ? inputs : inputs.map(input => role === 'query'
          ? `task: search result | query: ${input}` : `title: none | text: ${input}`)
        const textOnly = op === 'text' && tier !== 'R2'
        const lines = await worker(textOnly, JSON.stringify({ id: 1, op, inputs: payload }) + '\n', signal)
        const source = fingerprint(lines[0], textOnly)
        check(lines.length === 2, 'Unexpected DigUp embedding response')
        return { ...ready, fingerprint: source, vectors: decode(lines[1], inputs.length) }
      } catch (error) {
        return { ...failure(error, signal), fingerprint: null, vectors: [] as number[][] }
      }
    },
    async download({ source }: { source: 'official' | 'mirror' }, signal: AbortSignal, onProgress?: (progress: DigupDownloadProgress) => void) {
      try {
        // ModelFiles.File.url pins huggingface.co; HF_HOME changes the cache, not the endpoint.
        check(source === 'official', 'This DigUp CLI does not support a mirror download source')
        let observerFailure: { error: unknown } | undefined
        const lines = await execute(['download-model'], undefined, signal, onProgress && (line => {
          if (observerFailure || signal.aborted) return
          // Never throw into a stdout data listener; report protocol/observer errors from the promise.
          try {
            const event: unknown = JSON.parse(line)
            if (object(event) && event.event === 'progress') onProgress(downloadProgress(event))
          } catch (error) {
            observerFailure = { error }
          }
        }))
        if (observerFailure) throw observerFailure.error
        const last = lines.at(-1)
        for (const event of lines.slice(0, -1)) {
          check(['file', 'progress', 'waiting', 'verifying', 'retry'].includes(String(event.event)), 'Unexpected DigUp download event')
          if (event.event === 'progress') downloadProgress(event)
        }
        check(last?.event === 'done' && text(last.folder), text(last?.message) ? last.message : 'Missing DigUp download completion')
        return { ...ready, folder: last.folder }
      } catch (error) {
        return { ...failure(error, signal), folder: null }
      }
    },
    async speed(signal: AbortSignal) {
      try {
        // --measure-only avoids writing costs.json in DigUp's index folder.
        const lines = await execute(['speed', '--model', '--measure-only', '--json', '--index', '.'], undefined, signal)
        const event = lines[0]
        check(lines.length === 1 && event?.event === 'speed' && object(event.seconds), 'Missing DigUp measured speed')
        const seconds: Record<string, number> = {}
        for (const kind of ['text', 'picture', 'screen', 'frame', 'sound']) {
          const value = event.seconds[kind]
          check(typeof value === 'number' && Number.isFinite(value) && value > 0, `Invalid DigUp timing for ${kind}`)
          seconds[kind] = value
        }
        return { ...ready, seconds }
      } catch (error) {
        return { ...failure(error, signal), seconds: null }
      }
    },
  }
}
