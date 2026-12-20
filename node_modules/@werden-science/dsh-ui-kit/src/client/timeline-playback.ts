import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { TimelineEvent } from '@werden-science/dsh-contracts'
import type { TimelineLayout } from './timeline-geometry.ts'

export const FILTERS = { all: '全部', dispatch: '派发', reply: '回传', need: '需你留意' } as const
export type TimelineFilter = keyof typeof FILTERS
export const needsAttention = (event: TimelineEvent) => event.state === 'failed' || event.kind === 'approval'

export function matchesFilter(event: TimelineEvent, filter: TimelineFilter) {
  if ((event.kind === 'message' && !event.inputMode) || (event.kind === 'status' && !needsAttention(event) && !event.artifacts?.length)) return false
  return filter === 'all' || (filter === 'need' ? needsAttention(event) : event.kind === filter)
}

/** 不把失败或待审批藏进普通消息。折叠只影响展示，不修改原始快照。 */
export function groupTimeline(events: readonly TimelineEvent[]) {
  const groups: TimelineEvent[][] = []
  for (const event of events) {
    const group = groups.at(-1)
    const first = group?.[0]
    if (group && first && group.length < 40 && !needsAttention(event) && !event.artifacts?.length && !first.artifacts?.length &&
        event.kind !== 'message' && first.progress === event.progress && first.kind === event.kind && first.state === event.state && first.actor === event.actor && first.target === event.target) {
      group.push(event)
    } else groups.push([event])
  }
  return groups.flatMap(group => group.length >= 3 ? [group] : group.map(event => [event]))
}

/** 时间单位只表示演示节奏，不冒充真实耗时。时钟仅跟随事件集合，不依赖像素布局。 */
export function useTimelinePlayback(events: readonly TimelineEvent[], layout: TimelineLayout, autoplay: boolean, reduced: boolean, live: boolean) {
  const { total, cardT0 } = layout
  const cues = useMemo(() => events.flatMap((event, i) => needsAttention(event)
    ? [cardT0[i]! + (event.kind === 'status' ? 0.43 : 0.56)] : []), [cardT0, events])
  const [now, setNow] = useState(autoplay && !reduced ? 0 : total)
  const [playing, setPlaying] = useState(autoplay && !reduced)
  const [speed, setSpeed] = useState(1)
  const [auto, setAuto] = useState(true)
  const pause = useCallback(() => setPlaying(false), [])
  const previous = useRef({ events, total })
  const clock = useRef(now)
  const holdUntil = useRef(0)
  const setTime = useCallback((time: number) => {
    clock.current = time
    setNow(time)
  }, [])

  useLayoutEffect(() => {
    const before = previous.current
    previous.current = { events, total }
    if (reduced) {
      setPlaying(false)
      setTime(total)
      return
    }
    if (before.events === events) return
    const appended = events.length > before.events.length && before.events.every((e, index) => e.id === events[index]?.id)
    const unchanged = before.events.length === events.length && before.events.every((e, index) => e.id === events[index]?.id)
    if (unchanged) return
    if (appended && live) {
      // 暂停、拖动或查看旧消息时，后台刷新不抢走用户的播放位置。
      if (clock.current >= before.total) setPlaying(true)
    } else {
      holdUntil.current = 0
      setPlaying(false)
      setTime(total)
    }
  }, [events, total, reduced, setTime, live])

  useEffect(() => {
    if (!playing || !total) return
    let last = performance.now()
    let frame: number
    const tick = (ts: number) => {
      const elapsed = Math.min(0.1, Math.max(0, (ts - last) / 1000))
      last = ts
      if (ts >= holdUntil.current) {
        const t = clock.current
        const next = Math.min(total, t + elapsed * speed)
        // 先让卡片和轨迹出现，再停在需要处理的位置；继续播放时不会重复命中。
        const stop = live ? undefined : cues.find(cue => t < cue && next >= cue)
        if (stop !== undefined) {
          setTime(stop)
          if (!auto) { setPlaying(false); return }
          holdUntil.current = ts + 1600
        } else {
          setTime(next)
          if (next >= total) { setPlaying(false); return }
        }
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playing, speed, auto, total, cues, setTime, live])

  const seek = useCallback((time: number) => {
    holdUntil.current = 0
    setTime(Math.max(0, Math.min(total, time)))
    if (time >= total) setPlaying(false)
  }, [total, setTime])
  function play(restart = false) {
    holdUntil.current = 0
    if (restart || clock.current >= total) seek(0)
    setPlaying(true)
  }
  const index = layout.cardT1.findIndex(end => now < end)
  return { now, playing, index, play, pause, seek, speed, setSpeed, auto, setAuto }
}
