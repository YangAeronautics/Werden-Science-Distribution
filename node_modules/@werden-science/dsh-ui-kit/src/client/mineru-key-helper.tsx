import * as React from 'react'
import { createPortal } from 'react-dom'
import { ExternalLinkIcon, SparklesIcon } from 'lucide-react'
import { MINERU_OFFICIAL_API_KEY_URL, type BridgeRuntimeBootstrapStatus } from '@werden-science/dsh-contracts'
import { Badge } from './registry/ui/badge.tsx'
import { Button } from './registry/ui/button.tsx'

/**
 * Non-invasive React portal enhancer for the synced `EngineSettings` ("文献解析与检索") tab.
 * Keeps `registry/.../model-settings.tsx` 100% untouched for `ui:sync --check` while injecting:
 *  1. A one-click "去官网申请 Key ↗" button (`https://mineru.net/apiManage`) right beside the MinerU API Key input;
 *  2. A live background auto-scan / auto-download status pill inside the DigUp retrieval card.
 */
export function EngineSettingsAutoEnhancer({
  rootContainer,
  bootstrapStatus,
}: {
  rootContainer: HTMLElement | null
  bootstrapStatus: BridgeRuntimeBootstrapStatus | null
}) {
  const [mineruSlot, setMineruSlot] = React.useState<HTMLElement | null>(null)
  const [digupSlot, setDigupSlot] = React.useState<HTMLElement | null>(null)

  React.useEffect(() => {
    const observeRoot = rootContainer?.ownerDocument?.body ?? (typeof document !== 'undefined' ? document.body : null)
    if (!observeRoot) return

    let createdMineru: HTMLElement | null = null
    let createdDigup: HTMLElement | null = null

    const syncTargets = () => {
      const section = observeRoot.querySelector<HTMLElement>('[data-slot="research-engine-settings"]')
      if (!section) {
        if (createdMineru) {
          createdMineru.remove()
          createdMineru = null
        }
        if (createdDigup) {
          createdDigup.remove()
          createdDigup = null
        }
        setMineruSlot(prev => (prev === null ? prev : null))
        setDigupSlot(prev => (prev === null ? prev : null))
        return
      }

      const keyInput = section.querySelector<HTMLInputElement>('input[aria-label="MinerU API Key"]')
      const actionBar = keyInput?.closest('[data-slot="settings-row"]')?.querySelector<HTMLElement>('div.flex.items-center.gap-2')
      if (actionBar) {
        let host = actionBar.querySelector<HTMLElement>('[data-slot="mineru-apply-key-portal"]')
        if (!host) {
          host = observeRoot.ownerDocument.createElement('span')
          host.setAttribute('data-slot', 'mineru-apply-key-portal')
          host.className = 'inline-flex shrink-0'
          actionBar.appendChild(host)
          createdMineru = host
        }
        setMineruSlot(prev => (prev === host ? prev : host))
      }

      const cards = section.querySelectorAll<HTMLElement>('[data-slot="settings-card"]')
      const digupCard = cards.length >= 2 ? cards[1] ?? null : null
      if (digupCard) {
        let host = digupCard.querySelector<HTMLElement>('[data-slot="digup-auto-bootstrap-portal"]')
        if (!host) {
          host = observeRoot.ownerDocument.createElement('div')
          host.setAttribute('data-slot', 'digup-auto-bootstrap-portal')
          host.className = 'border-b border-border/80 py-2.5 pe-5'
          digupCard.insertBefore(host, digupCard.firstChild)
          createdDigup = host
        }
        setDigupSlot(prev => (prev === host ? prev : host))
      }
    }

    syncTargets()
    const observer = new MutationObserver(() => syncTargets())
    observer.observe(observeRoot, { childList: true, subtree: true })
    return () => {
      observer.disconnect()
      createdMineru?.remove()
      createdDigup?.remove()
      setMineruSlot(null)
      setDigupSlot(null)
    }
  }, [rootContainer])

  const digupItem = Array.isArray(bootstrapStatus?.items)
    ? bootstrapStatus.items.find(item => item.id === 'digup')
    : undefined

  return (
    <>
      {mineruSlot
        ? createPortal(
            <Button asChild size="sm" variant="outline">
              <a
                href={MINERU_OFFICIAL_API_KEY_URL}
                target="_blank"
                rel="noopener noreferrer"
                data-slot="mineru-apply-key-link"
                aria-label="去 MinerU 官网申请 API Key"
              >
                去官网申请 Key
                <ExternalLinkIcon aria-hidden className="size-3.5" />
              </a>
            </Button>,
            mineruSlot,
          )
        : null}
      {digupSlot
        ? createPortal(
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="flex items-center gap-1.5 text-muted-foreground">
                <SparklesIcon aria-hidden className="size-3.5 text-primary" />
                开机自动扫描与后台下载已托管：缺失的 DigUp 程序与语义/图文权重会自动通过镜像补齐，无需手动下载。
              </span>
              {digupItem ? (
                <Badge variant={digupItem.state === 'ready' ? 'secondary' : 'outline'}>
                  {digupItem.summary}
                </Badge>
              ) : null}
            </div>,
            digupSlot,
          )
        : null}
    </>
  )
}
