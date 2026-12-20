import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ObjectReadingState } from '../object-detail.ts'
import { chooseStage, type ReadingStage } from './records.ts'
import { recordKey } from './render-records.tsx'

const BATCH = 40
interface Bookmark extends ObjectReadingState { focus?: string }

/** Transient data (expanded rows, return target, etc.) is kept inside the keyed snapshot.
 * The host owns only hints, scoped to the conversation/placement/version, never document bytes. */
export function useReading(stages: readonly ReadingStage[], preferred: string | undefined,
  initial?: ObjectReadingState, onChange?: (patch: Partial<ObjectReadingState>) => void) {
  const panel = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState<Bookmark>(() => ({ ...initial }))
  const [back, setBack] = useState<Bookmark>()
  const active = chooseStage(stages.map(s => s.id), position.requestedStageId, position.stageId, preferred)
  const stage = stages.find(s => s.id === active)
  const records = useMemo(() => stage?.records?.() ?? [], [stage])
  const visible = position.visible ?? BATCH
  const expanded = new Set(position.expandedIds)
  const runs = useMemo(() => {
    const rows = stages.find(s => s.id === 'runs')?.records?.() ?? []
    const ids = new Map<string, { key: string; index: number } | null>()
    rows.forEach((row, index) => {
      if (row.block?.kind !== 'run' || !row.block.id) return
      const id = row.block.id
      // Ambiguous IDs cannot identify an evidence source.
      ids.set(id, ids.has(id) ? null : { key: recordKey(row, index), index })
    })
    return ids
  }, [stages])
  const scroller = () => panel.current
  useLayoutEffect(() => {
    const root = scroller()
    if (!root) return
    root.scrollTop = position.scrollTop ?? 0
    if (!position.focus) return
    const button = [...root.querySelectorAll<HTMLElement>('[data-reading-key]')]
      .find(el => el.dataset.readingKey === position.focus)
    button?.focus({ preventScroll: true })
    if (back) button?.scrollIntoView?.({ block: 'nearest' })
  }, [active, position.focus, position.fileAddress])

  function update(patch: Bookmark) {
    setPosition(previous => ({ ...previous, ...patch }))
    // Position memory must not carry a local ref, data, or transient evidence link across snapshots.
    const { focus: _focus, ...hints } = patch
    onChange?.(hints)
  }
  function select(id: string) {
    if (id === active) return
    setBack(undefined)
    update({ stageId: id, requestedStageId: undefined, expandedIds: [], fileAddress: undefined,
      scrollTop: 0, visible: BATCH, focus: '' })
  }
  function jump(runId: string, returnId: string) {
    const target = runs.get(runId)
    if (!target) return
    setBack({ ...position, stageId: active, requestedStageId: undefined, expandedIds: [...expanded], scrollTop: scroller()?.scrollTop ?? 0, focus: returnId })
    update({ stageId: 'runs', requestedStageId: undefined, expandedIds: [target.key], focus: target.key,
      scrollTop: 0, visible: Math.max(BATCH, target.index + 1), fileAddress: undefined })
  }
  function toggle(id: string, open: boolean) {
    const next = new Set(expanded)
    if (open) next.add(id)
    else next.delete(id)
    update({ expandedIds: [...next] })
  }
  return { stage, panel, records, expanded, toggle, select, visible, jump,
    replaceExpansion: (prefix: string, key: string | undefined) => {
      const ids = [...expanded].filter(id => !id.startsWith(prefix))
      if (key) ids.push(key)
      update({ expandedIds: ids })
    },
    runIds: new Set([...runs].filter(([, target]) => !!target).map(([id]) => id)),
    runKeys: new Map([...runs].flatMap(([id, target]) => target ? [[id, target.key] as const] : [])),
    showMore: () => update({ visible: visible + BATCH }),
    fileAddress: position.fileAddress,
    setAddress: (fileAddress: string) => update({ fileAddress, scrollTop: 0, focus: '' }),
    onScroll: (target: EventTarget) => {
      const root = scroller()
      if (root && target === root) onChange?.({ scrollTop: root.scrollTop })
    },
    goBack: back ? () => { setBack(undefined); update({ visible: BATCH, fileAddress: undefined, ...back }) } : undefined,
  }
}
