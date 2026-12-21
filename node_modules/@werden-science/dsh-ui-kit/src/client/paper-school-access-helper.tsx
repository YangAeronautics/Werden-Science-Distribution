import * as React from 'react'
import { createPortal } from 'react-dom'
import { GraduationCapIcon } from 'lucide-react'
import { Button } from './registry/ui/button.tsx'
import type { ResearchPaper } from './registry/blocks/agent-ui/research-workbench/research-types.ts'

interface PortalSlot {
  readonly key: string
  readonly host: HTMLElement
  readonly paper: ResearchPaper
}

/**
 * Non-invasive React portal enhancer for `素材库 -> 论文库`.
 * Keeps `registry/.../research-library.tsx` untouched for `ui:sync --check` while rendering
 * a one-click "学校授权下载" shortcut beside every `待补全文` row.
 */
export function PaperLibrarySchoolAccessEnhancer({
  rootContainer,
  papers,
  onRequestSchoolDownload,
}: {
  rootContainer: HTMLElement | null
  papers: readonly ResearchPaper[]
  onRequestSchoolDownload: (paper: ResearchPaper) => void
}) {
  const [slots, setSlots] = React.useState<readonly PortalSlot[]>([])
  const papersRef = React.useRef(papers)
  papersRef.current = papers

  React.useEffect(() => {
    const observeRoot = rootContainer?.ownerDocument?.body ?? (typeof document !== 'undefined' ? document.body : null)
    if (!observeRoot) return

    const createdHosts = new Set<HTMLElement>()

    const syncTargets = () => {
      const library = observeRoot.querySelector<HTMLElement>('[data-slot="research-library"][data-view="papers"]')
      if (!library) {
        for (const host of createdHosts) host.remove()
        createdHosts.clear()
        setSlots(prev => (prev.length === 0 ? prev : []))
        return
      }

      const nextSlots: PortalSlot[] = []
      const activeHosts = new Set<HTMLElement>()
      const rows = library.querySelectorAll<HTMLTableRowElement>('tr[data-slot="research-library-paper-row"]')

      rows.forEach((row, index) => {
        const titleBtn = row.querySelector<HTMLElement>('[data-slot="research-library-paper"]')
        const cells = row.querySelectorAll('td')
        const statusCell = cells.length > 0 ? cells[cells.length - 1] ?? null : null
        const title = titleBtn?.textContent?.trim() ?? ''
        const statusText = statusCell?.textContent ?? ''
        if (!statusCell || !title || !statusText.includes('待补全文')) return

        const matched =
          papersRef.current.find(p => p.title.trim() === title && p.stage === 'needs-fulltext') ??
          papersRef.current.find(p => p.title.trim() === title)
        if (!matched) return

        let host = statusCell.querySelector<HTMLElement>('[data-slot="paper-school-download-portal"]')
        if (!host) {
          host = observeRoot.ownerDocument.createElement('span')
          host.setAttribute('data-slot', 'paper-school-download-portal')
          host.className = 'ms-2 inline-flex align-middle'
          statusCell.appendChild(host)
          createdHosts.add(host)
        }
        activeHosts.add(host)
        nextSlots.push({ key: `${matched.id}:${index}`, host, paper: matched })
      })

      for (const host of [...createdHosts]) {
        if (!activeHosts.has(host)) {
          host.remove()
          createdHosts.delete(host)
        }
      }

      setSlots(prev => {
        if (prev.length === nextSlots.length && prev.every((item, idx) => item.host === nextSlots[idx]?.host && item.paper.id === nextSlots[idx]?.paper.id)) {
          return prev
        }
        return nextSlots
      })
    }

    syncTargets()
    const observer = new MutationObserver(() => syncTargets())
    observer.observe(observeRoot, { childList: true, subtree: true })
    return () => {
      observer.disconnect()
      for (const host of createdHosts) host.remove()
      createdHosts.clear()
      setSlots([])
    }
  }, [rootContainer, papers])

  return (
    <>
      {slots.map(slot =>
        createPortal(
          <Button
            key={slot.key}
            type="button"
            size="xs"
            variant="outline"
            data-slot="paper-school-download-btn"
            data-paper-id={slot.paper.id}
            onClick={event => {
              event.stopPropagation()
              onRequestSchoolDownload(slot.paper)
            }}
          >
            <GraduationCapIcon aria-hidden className="size-3" />
            学校授权下载
          </Button>,
          slot.host,
        ),
      )}
    </>
  )
}
