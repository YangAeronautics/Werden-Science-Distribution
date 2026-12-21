import { useId, useLayoutEffect, useState } from 'react'
import { createPortal } from 'react-dom'

const DAY_ORBIT = [
  ['3%', 'oklch(0.8703 0.0725 238.12)'], ['22%', 'oklch(0.8257 0.0957 241.88)'], ['36%', 'oklch(0.7391 0.1421 247.55)'], ['54%', 'oklch(0.6439 0.1845 255.66)'],
  ['70%', 'oklch(0.5459 0.2143 260.71)'], ['80%', 'oklch(0.4934 0.2162 262.17)'], ['94%', 'oklch(0.4667 0.1980 261.96)'],
] as const

const NIGHT_ORBIT = [
  ['3%', 'oklch(1.0000 0 0)'], ['22%', 'oklch(0.9558 0.0235 240.08)'], ['36%', 'oklch(0.8863 0.0604 243.22)'], ['54%', 'oklch(0.8120 0.1037 241.92)'],
  ['70%', 'oklch(0.7305 0.1505 244.39)'], ['80%', 'oklch(0.6654 0.1769 248.90)'], ['94%', 'oklch(0.6396 0.1901 251.87)'],
] as const

const DAY_RISE = [
  ['0%', 'oklch(0.6384 0.1831 250.50)', 1], ['45%', 'oklch(0.5469 0.2106 259.41)', 1], ['70%', 'oklch(0.4963 0.1960 261.86)', 0.73],
  ['88%', 'oklch(0.5063 0.1921 260.31)', 0.31], ['100%', 'oklch(0.5026 0.1853 260.04)', 0.04],
] as const

const NIGHT_RISE = [
  ['0%', 'oklch(0.7123 0.1656 241.42)', 1], ['40%', 'oklch(0.6782 0.1794 247.47)', 1], ['56%', 'oklch(0.6191 0.1834 251.65)', 0.98],
  ['73%', 'oklch(0.5317 0.1616 253.22)', 0.74], ['87%', 'oklch(0.4478 0.1376 253.88)', 0.37], ['100%', 'oklch(0.4175 0.1378 256.04)', 0.04],
] as const

// The synced sidebar has no brand slot. Only replace its label, never the host toggle.
export function SidebarBrand({ host, dark }: { host: HTMLElement; dark: boolean }) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const orbitId = `werden-orbit-${uid}`
  const riseId = `werden-rise-${uid}`
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  useLayoutEffect(() => {
    const locate = () => {
      const header = host.querySelector<HTMLElement>('[data-slot="research-sidebar"]:not([data-collapsed]) > div:first-child')
      const candidate = header?.firstElementChild as HTMLElement | null
      setSlot(candidate?.textContent?.trim() === '科研工作台' ? candidate : null)
    }
    locate()
    const observer = new MutationObserver(locate)
    observer.observe(host, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [host])
  useLayoutEffect(() => {
    if (!slot) return
    const prior = slot.style.display
    slot.style.display = 'none'
    return () => { slot.style.display = prior }
  }, [slot])
  if (!slot?.parentElement) return null
  const orbitStops = dark ? NIGHT_ORBIT : DAY_ORBIT
  const riseStops = dark ? NIGHT_RISE : DAY_RISE
  return createPortal(
    <span
      data-werden-brand=""
      style={{
        order: -1,
        minWidth: 0,
        display: 'inline-flex',
        alignItems: 'center',
        gap: 8,
        whiteSpace: 'nowrap',
        color: dark ? 'oklch(1 0 0)' : 'oklch(0.205 0.056 260)',
        font: "600 15px/1.2 'Inter', 'Segoe UI', Arial, sans-serif",
        letterSpacing: '-0.025em',
      }}
    >
      {/* WERDEN IDENTITY 03 — A · Flow (渐宽连弧) */}
      <svg
        width="26"
        height="26"
        viewBox="0 0 360 360"
        aria-hidden="true"
        style={{ flexShrink: 0, display: 'block' }}
      >
        <defs>
          <radialGradient
            id={orbitId}
            gradientUnits="userSpaceOnUse"
            cx="0"
            cy="0"
            r="242"
            gradientTransform="translate(270 83) scale(1 2.2)"
          >
            {orbitStops.map(([offset, color]) => (
              <stop key={offset} offset={offset} stopColor={color} />
            ))}
          </radialGradient>
          <linearGradient id={riseId} x1="0" y1="0" x2="0" y2="1">
            {riseStops.map(([offset, color, opacity]) => (
              <stop key={offset} offset={offset} stopColor={color} stopOpacity={opacity} />
            ))}
          </linearGradient>
        </defs>
        <path
          fill={`url(#${orbitId})`}
          d="M274 79C311 107 335 151 335 199C335 283 266 350 180 350C94 350 25 283 25 199C25 154 45 113 76 86L103 124C83 144 72 170 72 199C72 265 123 317 186 317C258 317 316 264 316 199C316 155 296 115 266 89Z"
        />
        <path
          fill={`url(#${riseId})`}
          d="M114 71C137 59 158 39 178 13H213V297L164 271V80Q143 102 116 111Z"
        />
      </svg>
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>WerdenScience</span>
    </span>,
    slot.parentElement,
  )
}
