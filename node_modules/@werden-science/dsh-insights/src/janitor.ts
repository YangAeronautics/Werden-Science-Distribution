import type { CleanupOptions, TelemetryStore } from './telemetry-store.ts'

export interface JanitorOptions extends CleanupOptions {
  initialDelayMs?: number
  intervalMs?: number
}

/** Start only after store activation; dispose before closing the SQLite handles. */
export function startJanitor(store: Pick<TelemetryStore, 'cleanup'>, options: JanitorOptions, onError: (error: unknown) => void): () => void {
  let stopped = false
  const tick = () => {
    if (stopped) return
    try { store.cleanup(options) } catch (error) { onError(error) }
    finally {
      if (!stopped) timer = setTimeout(tick, options.intervalMs ?? 6 * 60 * 60 * 1000).unref()
    }
  }
  let timer = setTimeout(tick, options.initialDelayMs ?? 30_000).unref()
  return () => { stopped = true; clearTimeout(timer) }
}
