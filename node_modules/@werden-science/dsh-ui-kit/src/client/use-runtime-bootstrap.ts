import * as React from 'react'
import type { BridgeRuntimeBootstrapStatus, BridgeRuntimeItemId } from '@werden-science/dsh-contracts'
import { request } from './hub-http.ts'

export interface UseRuntimeBootstrapResult {
  status: BridgeRuntimeBootstrapStatus | null
  busy: boolean
  trigger: (autoDownload?: boolean, only?: readonly BridgeRuntimeItemId[]) => Promise<void>
}

function isValidBootstrapStatus(value: unknown): value is BridgeRuntimeBootstrapStatus {
  return Boolean(
    value &&
      typeof value === 'object' &&
      typeof (value as BridgeRuntimeBootstrapStatus).running === 'boolean' &&
      Array.isArray((value as BridgeRuntimeBootstrapStatus).items),
  )
}

export function useRuntimeBootstrap(
  enabled: boolean,
  options: { autoStart?: boolean; onSettled?: (() => void) | undefined } = {},
): UseRuntimeBootstrapResult {
  const { autoStart = false, onSettled } = options
  const [status, setStatus] = React.useState<BridgeRuntimeBootstrapStatus | null>(null)
  const [busy, setBusy] = React.useState(false)
  const life = React.useRef<AbortController | null>(null)
  const settledRef = React.useRef(onSettled)
  settledRef.current = onSettled

  const pollUntilDone = React.useCallback(async (signal: AbortSignal) => {
    for (let i = 0; i < 180; i++) {
      await new Promise(resolve => setTimeout(resolve, 1800))
      if (signal.aborted) return
      try {
        const next = await request<unknown>('runtime/bootstrap', undefined, signal)
        if (signal.aborted || !isValidBootstrapStatus(next)) {
          if (!signal.aborted) setBusy(false)
          return
        }
        setStatus(next)
        if (!next.running) {
          setBusy(false)
          settledRef.current?.()
          return
        }
      } catch (_ignore) {
        if (!signal.aborted) setBusy(false)
        return
      }
    }
    if (!signal.aborted) setBusy(false)
  }, [])

  const trigger = React.useCallback(
    async (autoDownload = true, only?: readonly BridgeRuntimeItemId[]) => {
      if (!enabled) return
      const signal = life.current?.signal
      if (!signal || signal.aborted) return
      setBusy(true)
      try {
        const body = only?.length ? { autoDownload, only } : { autoDownload }
        const next = await request<unknown>('runtime/bootstrap', body, signal, 'POST')
        if (signal.aborted || !isValidBootstrapStatus(next)) {
          if (!signal.aborted) setBusy(false)
          return
        }
        setStatus(next)
        if (next.running) {
          void pollUntilDone(signal)
        } else {
          setBusy(false)
          settledRef.current?.()
        }
      } catch (_ignore) {
        if (!signal.aborted) setBusy(false)
      }
    },
    [enabled, pollUntilDone],
  )

  React.useEffect(() => {
    if (!enabled) {
      setStatus(null)
      setBusy(false)
      return
    }
    const ac = new AbortController()
    life.current = ac
    if (autoStart) {
      void (async () => {
        try {
          const cur = await request<unknown>('runtime/bootstrap', undefined, ac.signal)
          if (ac.signal.aborted || !isValidBootstrapStatus(cur)) return
          setStatus(cur)
          if (cur.running) {
            setBusy(true)
            void pollUntilDone(ac.signal)
          } else if (cur.lastRunAt === null) {
            setBusy(true)
            const started = await request<unknown>('runtime/bootstrap', { autoDownload: true }, ac.signal, 'POST')
            if (ac.signal.aborted || !isValidBootstrapStatus(started)) {
              if (!ac.signal.aborted) setBusy(false)
              return
            }
            setStatus(started)
            if (started.running) void pollUntilDone(ac.signal)
            else {
              setBusy(false)
              settledRef.current?.()
            }
          }
        } catch (_ignore) {
          if (!ac.signal.aborted) setBusy(false)
        }
      })()
    }
    return () => {
      ac.abort()
      life.current = null
    }
  }, [enabled, autoStart, pollUntilDone])

  return { status, busy, trigger }
}
