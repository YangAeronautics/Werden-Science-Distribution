/**
 * pdf.js worker source for the embedded reader.
 *
 * The synced preview sets `GlobalWorkerOptions.workerSrc` to `${base}/pdf.worker.min.mjs`,
 * a static path this host does not serve, so a real reader always failed with
 * "Setting up fake worker failed". The bridge serves the same pinned worker under its own
 * authenticated prefix; this module maps the synced URL onto that response as a Blob URL.
 */
export const PDF_WORKER_ROUTE = '/werden/api/pdf-worker'
const SYNCED_WORKER_SUFFIX = '/pdf.worker.min.mjs'

export interface PdfWorkerOptions {
  workerSrc: string
}

/**
 * Install a setter that rewrites the synced worker URL. Returns a disposer that restores
 * the original descriptor, and the promise that resolves once the worker bytes are local.
 */
export function installPdfWorkerSource(
  options: PdfWorkerOptions,
  load: () => Promise<Blob | undefined> = defaultLoad,
): { ready: Promise<void>; dispose: () => void } {
  const original = Object.getOwnPropertyDescriptor(options, 'workerSrc')
  let blobUrl: string | undefined
  let assigned = options.workerSrc
  let disposed = false

  const ready = load()
    .then(blob => {
      if (disposed || blob === undefined) return
      blobUrl = URL.createObjectURL(blob)
      // Re-publish the mapped URL once the bytes exist, in case pdf.js already read the placeholder.
      options.workerSrc = assigned
    })
    .catch(() => undefined)
    .then(() => undefined)

  Object.defineProperty(options, 'workerSrc', {
    configurable: true,
    enumerable: true,
    get: () => (assigned.endsWith(SYNCED_WORKER_SUFFIX) ? blobUrl ?? '' : assigned),
    set: (value: string) => {
      assigned = value
    },
  })

  return {
    ready,
    dispose: () => {
      disposed = true
      if (blobUrl !== undefined) URL.revokeObjectURL(blobUrl)
      blobUrl = undefined
      if (original) Object.defineProperty(options, 'workerSrc', original)
      else delete (options as { workerSrc?: string }).workerSrc
    },
  }
}

async function defaultLoad(): Promise<Blob | undefined> {
  try {
    const response = await fetch(PDF_WORKER_ROUTE, { credentials: 'same-origin', headers: { Accept: 'text/javascript' } })
    if (!response.ok) return undefined
    return await response.blob()
  } catch {
    return undefined
  }
}
