import { useCallback, useEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { Pause, Play, Volume2, VolumeX, X } from 'lucide-react'
import type { LiveSession } from './session-client.ts'

export type SkillEffectId = 'paper-whale' | 'whale-ingest'

export interface SkillEffectConfig {
  readonly id: SkillEffectId
  readonly skillName: string
  readonly title: string
  readonly badge: string
  readonly mediaUrl: string
  readonly fallbackDurationSec: number
  readonly phases: readonly { readonly untilSec: number; readonly label: string }[]
}

const WHALE_PHASES = [
  { untilSec: 1.15, label: 'PHASE 00 · 技能激活 // Paper Whale 文献鲸吞法协议启动' },
  { untilSec: 2.15, label: 'PHASE 01 · 潜渊降临 // 构建三概念面术语与布尔检索式' },
  { untilSec: 3.85, label: 'PHASE 02 · 巨口鲸吞 // 检索演示 · 实际篇数以工具回执为准' },
  { untilSec: 5.2, label: 'PHASE 03 · 奇点坍缩 // 发表证据审计与 BibTeX 规范导出' },
  { untilSec: 999, label: 'SKILL ENGAGED · 知识成球 // 切入文献编排与问题骨架' },
] as const

const PAPER_WHALE_CONFIG: SkillEffectConfig = {
  id: 'paper-whale',
  skillName: 'paper-whale',
  title: '鲸吞法 · Paper Whale',
  badge: 'SKILL ACTIVATED · 鲸吞法',
  mediaUrl: '/werden/api/skill-effects/paper-whale',
  fallbackDurationSec: 6.33,
  phases: WHALE_PHASES,
}

/**
 * Beat boundaries follow the trimmed paper-whale clip (6.33s @ 24fps):
 * 0 cut-in slam · 1 潜渊降临 · 2 巨口鲸吞 · 3 奇点坍缩 · 4 知识凝核 & exit.
 * Labels use `HEAD // TAIL` so the cinema bar can style the two halves separately.
 */
export const SKILL_EFFECTS: Readonly<Record<SkillEffectId, SkillEffectConfig>> = Object.freeze({
  'paper-whale': PAPER_WHALE_CONFIG,
  'whale-ingest': {
    ...PAPER_WHALE_CONFIG,
    id: 'whale-ingest',
    skillName: 'whale-ingest',
    mediaUrl: '/werden/api/skill-effects/whale-ingest',
  },
})

interface UltimateCopy {
  readonly glyphs: readonly string[]
  readonly command: string
  readonly subtitleLead: string
  readonly subtitle: string
  readonly ghost: string
  readonly telemetry: readonly string[]
}

const PAPER_WHALE_COPY: UltimateCopy = {
  glyphs: ['鲸', '吞', '法'],
  command: '/paper-whale',
  subtitleLead: 'PAPER WHALE',
  subtitle: '布尔检索 · OpenAlex / DBLP 补全 · BibTeX',
  ghost: 'PAPER WHALE // SKILL 01',
  telemetry: [
    'SKILL PROTOCOL // 01 · PAPER-WHALE · 文献鲸吞检索协议',
    'MODE · ULTIMATE',
    'CORPUS · ARXIV + OPENALEX / DBLP',
    'OUTPUT · 术语库 / 检索式 / BIBTEX / 证据审计',
  ],
}

const ULTIMATE_COPY: Readonly<Record<SkillEffectId, UltimateCopy>> = Object.freeze({
  'paper-whale': PAPER_WHALE_COPY,
  'whale-ingest': PAPER_WHALE_COPY,
})

const EFFECT_BY_SKILL_NAME: Readonly<Record<string, SkillEffectId>> = Object.freeze({
  'paper-whale': 'paper-whale',
  'whale-ingest': 'paper-whale',
})

export interface DetectedSkillActivation {
  readonly key: string
  readonly effectId: SkillEffectId
  readonly skillName: string
  readonly active: boolean
}

function asObj(v: unknown): Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
}

function normalizeSkillName(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined
  const cleaned = raw.trim().toLowerCase()
  return cleaned || undefined
}

/**
 * Pure detector: inspect a LiveSession for skill activations that carry a cinematic visual effect.
 * Matches both model-invoked `skill({ name })` tool calls (including streaming `preparing` calls)
 * and user `/skill-name` `skill-invocation` context injections.
 */
export function detectSkillActivations(session: LiveSession | null): DetectedSkillActivation[] {
  if (!session) return []
  const sessionId = session.binding.sessionId
  const found: DetectedSkillActivation[] = []
  const seen = new Set<string>()

  for (const message of session.messages) {
    for (const part of message.parts) {
      if (part.type === 'tool' && part.name === 'skill') {
        const inputName = normalizeSkillName(asObj(part.input).name)
        const outputName = normalizeSkillName(asObj(part.output).name)
        const skillName = inputName ?? outputName
        const effectId = skillName ? EFFECT_BY_SKILL_NAME[skillName] : undefined
        if (!effectId || !skillName) continue
        const key = `${sessionId}:tool:${part.callId}`
        if (seen.has(key)) continue
        seen.add(key)
        const active = part.status === 'preparing' || part.status === 'called' || part.status === 'running'
        found.push({ key, effectId, skillName, active })
        continue
      }

      if (part.type === 'context-injection' && part.kind === 'skill-invocation') {
        const fromProducer = normalizeSkillName(part.producer)
        const summaryMatch = /激活技能[：:]\s*([a-z0-9]+(?:-[a-z0-9]+)*)/i.exec(part.summary)
        const skillName = fromProducer ?? normalizeSkillName(summaryMatch?.[1])
        const effectId = skillName ? EFFECT_BY_SKILL_NAME[skillName] : undefined
        if (!effectId || !skillName) continue
        const key = `${sessionId}:ctx:${part.key ?? message.id}`
        if (seen.has(key)) continue
        seen.add(key)
        found.push({ key, effectId, skillName, active: Boolean(session.running) })
      }
    }
  }

  return found
}

export function phaseLabelForTime(config: SkillEffectConfig, currentTimeSec: number): string {
  for (const phase of config.phases) {
    if (currentTimeSec < phase.untilSec) return phase.label
  }
  return config.phases.at(-1)?.label ?? config.title
}

/** Zero-based beat index for a playback time; drives `data-beat` on the fullscreen overlay. */
export function skillEffectBeatForTime(config: SkillEffectConfig, currentTimeSec: number): number {
  const index = config.phases.findIndex(phase => currentTimeSec < phase.untilSec)
  return index === -1 ? Math.max(0, config.phases.length - 1) : index
}

function splitPhaseLabel(label: string): { readonly head: string; readonly tail: string } {
  const at = label.indexOf(' // ')
  return at === -1 ? { head: label, tail: '' } : { head: label.slice(0, at), tail: label.slice(at + 4) }
}

export interface ActiveSkillEffect {
  readonly triggerKey: string
  readonly effectId: SkillEffectId
}

/**
 * Watch `live` session snapshots/deltas and fire a skill visual effect once per fresh activation.
 * Historical completed activations already present when opening a session are seeded silently.
 */
export function useSkillEffectTrigger(live: LiveSession | null): {
  readonly activeEffect: ActiveSkillEffect | null
  readonly dismissEffect: () => void
  readonly replayEffect: (effectId: SkillEffectId) => void
} {
  const initializedSessionsRef = useRef<Set<string>>(new Set())
  const seenKeysRef = useRef<Set<string>>(new Set())
  const manualSeqRef = useRef(0)
  const [activeEffect, setActiveEffect] = useState<ActiveSkillEffect | null>(null)

  useEffect(() => {
    if (!live) return
    const sessionId = live.binding.sessionId
    const activations = detectSkillActivations(live)

    if (!initializedSessionsRef.current.has(sessionId)) {
      initializedSessionsRef.current.add(sessionId)
      let liveCandidate: DetectedSkillActivation | undefined
      for (const act of activations) {
        seenKeysRef.current.add(act.key)
        if (act.active) liveCandidate = act
      }
      if (liveCandidate) {
        setActiveEffect({ triggerKey: liveCandidate.key, effectId: liveCandidate.effectId })
      }
      return
    }

    let freshCandidate: DetectedSkillActivation | undefined
    for (const act of activations) {
      if (!seenKeysRef.current.has(act.key)) {
        seenKeysRef.current.add(act.key)
        freshCandidate = act
      }
    }
    if (freshCandidate) {
      setActiveEffect({ triggerKey: freshCandidate.key, effectId: freshCandidate.effectId })
    }
  }, [live])

  const dismissEffect = useCallback(() => {
    setActiveEffect(null)
  }, [])

  const replayEffect = useCallback((effectId: SkillEffectId) => {
    manualSeqRef.current += 1
    setActiveEffect({ triggerKey: `manual:${effectId}:${manualSeqRef.current}`, effectId })
  }, [])

  return { activeEffect, dismissEffect, replayEffect }
}

export interface SkillEffectOverlayProps {
  readonly effect: ActiveSkillEffect | null
  readonly portalTarget: HTMLElement | null
  readonly colorMode: 'light' | 'dark'
  readonly onDone: () => void
}

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
    : false
}

/** Seconds before the clip end where the bloom + zoom-through dissolve begins. */
const EXIT_LEAD_SEC = 0.42
const EXIT_ANIMATION_NAME = 'werden-skill-ult-bloom'

/** Only exit motion (transitions + the bloom keyframe) gates `onDone`; infinite loops never settle. */
function isExitAnimation(animation: Animation): boolean {
  if ('transitionProperty' in animation) return true
  return 'animationName' in animation && (animation as CSSAnimation).animationName === EXIT_ANIMATION_NAME
}

// ---------------------------------------------------------------------------
// Canvas FX: perimeter-to-core suction streaks, paper shards and flare sparks.
// Polar particles make the beat-3 spiral collapse a single `swirl` knob.
// ---------------------------------------------------------------------------

interface FxMote {
  angle: number
  radius: number
  speed: number
  spin: number
  len: number
  width: number
  kind: 0 | 1 | 2
  hue: number
  alpha: number
  tilt: number
}

interface FxEnvelope {
  readonly flow: number
  readonly speed: number
  readonly swirl: number
  readonly spark: number
  readonly core: number
}

const FX_POOL = 240

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v
}

function ramp(t: number, from: number, to: number): number {
  return clamp01((t - from) / (to - from))
}

function fxEnvelope(t: number): FxEnvelope {
  const descend = ramp(t, 1.15, 2.15)
  const inhale = ramp(t, 2.0, 3.3)
  const collapse = ramp(t, 3.85, 4.6)
  const condense = ramp(t, 5.2, 5.9)
  return {
    flow: (0.14 + 0.16 * descend + 0.7 * inhale - 0.12 * collapse) * (1 - condense),
    speed: Math.max(0.35, 0.6 + 1.5 * inhale + 1.7 * collapse - 1.6 * condense),
    swirl: 0.08 + 0.22 * inhale + 1.6 * collapse,
    spark: 0.34 * collapse * (1 - condense),
    core: (0.3 * inhale + 0.7 * collapse) * (1 - 0.5 * condense),
  }
}

function makeMote(): FxMote {
  return { angle: 0, radius: 0, speed: 0, spin: 0, len: 0, width: 0, kind: 0, hue: 220, alpha: 0, tilt: 0 }
}

function respawnMote(m: FxMote, maxR: number, sparkChance: number, dpr: number): void {
  const roll = Math.random()
  m.kind = roll < sparkChance ? 2 : roll < sparkChance + 0.26 ? 1 : 0
  m.angle = Math.random() * Math.PI * 2
  m.radius = maxR * (0.88 + Math.random() * 0.22)
  m.speed = 0.08 + Math.random() * 0.14
  m.spin = 0.55 + Math.random() * 0.9
  m.len = (18 + Math.random() * 64) * dpr
  m.width = (0.6 + Math.random() * 1.5) * dpr
  m.hue = m.kind === 2 ? 25 + Math.random() * 32 : 208 + Math.random() * 28
  m.alpha = m.kind === 1 ? 0.5 + Math.random() * 0.4 : 0.35 + Math.random() * 0.55
  m.tilt = Math.random() * Math.PI
}

function drawFx(
  ctx: CanvasRenderingContext2D,
  motes: readonly FxMote[],
  w: number,
  h: number,
  dpr: number,
  env: FxEnvelope,
  dt: number,
): void {
  ctx.clearRect(0, 0, w, h)
  const cx = w * 0.5
  const cy = h * 0.48
  const maxR = Math.hypot(w, h) * 0.56
  ctx.globalCompositeOperation = 'lighter'
  ctx.lineCap = 'round'

  if (env.core > 0.01) {
    const coreR = maxR * (0.07 + 0.1 * env.core)
    const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, coreR)
    glow.addColorStop(0, `oklch(0.98 0.03 215 / ${(0.5 * env.core).toFixed(3)})`)
    glow.addColorStop(0.35, `oklch(0.82 0.13 232 / ${(0.22 * env.core).toFixed(3)})`)
    glow.addColorStop(1, 'oklch(0.6 0.17 252 / 0)')
    ctx.fillStyle = glow
    ctx.fillRect(cx - coreR, cy - coreR, coreR * 2, coreR * 2)
  }

  const active = Math.round(FX_POOL * clamp01(env.flow))
  motes.forEach((m, index) => {
    if (m.radius <= 0) {
      if (index >= active) return
      respawnMote(m, maxR, env.spark, dpr)
    }
    const depth = 1 - m.radius / maxR
    m.radius -= m.speed * env.speed * (1 + depth * 2.6) * dt * maxR
    m.angle += m.spin * env.swirl * (0.6 + depth * 2.4) * dt
    if (m.radius < maxR * 0.015) {
      m.radius = 0
      return
    }
    const fade = clamp01(m.radius / (maxR * 0.08)) * clamp01((maxR * 1.08 - m.radius) / (maxR * 0.18))
    const alpha = m.alpha * fade
    if (alpha < 0.01) return
    const x = cx + Math.cos(m.angle) * m.radius
    const y = cy + Math.sin(m.angle) * m.radius

    if (m.kind === 1) {
      m.tilt += dt * m.spin * 1.6
      const s = m.width * 3.4
      ctx.save()
      ctx.translate(x, y)
      ctx.rotate(m.tilt + m.angle)
      ctx.fillStyle = `oklch(0.96 0.03 225 / ${(alpha * 0.5).toFixed(3)})`
      ctx.fillRect(-s * 0.75, -s, s * 1.5, s * 2)
      ctx.strokeStyle = `oklch(0.88 0.12 220 / ${(alpha * 0.8).toFixed(3)})`
      ctx.lineWidth = 0.6 * dpr
      ctx.strokeRect(-s * 0.75, -s, s * 1.5, s * 2)
      ctx.restore()
      return
    }

    const tail = m.len * (0.5 + env.speed * 0.6) * (0.4 + depth)
    const tailAngle = m.angle - m.spin * env.swirl * 0.12
    const tx = cx + Math.cos(tailAngle) * (m.radius + tail)
    const ty = cy + Math.sin(tailAngle) * (m.radius + tail)
    ctx.strokeStyle = m.kind === 2
      ? `oklch(0.74 0.2 ${m.hue.toFixed(1)} / ${alpha.toFixed(3)})`
      : `oklch(0.9 0.1 ${m.hue.toFixed(1)} / ${alpha.toFixed(3)})`
    ctx.lineWidth = m.width
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(tx, ty)
    ctx.stroke()
  })

  ctx.globalCompositeOperation = 'source-over'
}

// ---------------------------------------------------------------------------
// Vector emblems (stroke/fill colours come from scoped CSS classes only).
// ---------------------------------------------------------------------------

function SkillSigil({ className }: { readonly className: string }) {
  return (
    <svg viewBox="0 0 120 120" className={`skill-ult-sigil ${className}`} aria-hidden="true" focusable="false">
      <circle className="skill-ult-sigil-halo" cx="60" cy="60" r="54" />
      <g className="skill-ult-sigil-orbit-g">
        <ellipse className="skill-ult-sigil-orbit" cx="60" cy="60" rx="57" ry="19" transform="rotate(-28 60 60)" />
      </g>
      <polygon className="skill-ult-sigil-gem" points="60,12 98,60 60,108 22,60" />
      <polygon className="skill-ult-sigil-facet" points="60,26 84,60 60,94 36,60" />
      <path className="skill-ult-sigil-facet" d="M60 12 L60 26 M98 60 L84 60 M60 108 L60 94 M22 60 L36 60" />
      <path
        className="skill-ult-sigil-fin"
        d="M40 62 C48 50 54 54 60 64 C66 54 72 50 80 62 C72 58 66 62 62 72 L58 72 C54 62 48 58 40 62 Z"
      />
      <path className="skill-ult-sigil-wave" d="M42 81 Q51 75 60 81 T78 81" />
    </svg>
  )
}

function LockOnReticle() {
  return (
    <div className="skill-ult-reticle" aria-hidden="true">
      <svg viewBox="0 0 200 200" focusable="false">
        <g className="skill-ult-ring-outer">
          <circle cx="100" cy="100" r="86" strokeDasharray="3 9" />
          <path d="M100 14 A86 86 0 0 1 172 54" className="skill-ult-ring-arc" />
          <path d="M100 186 A86 86 0 0 1 28 146" className="skill-ult-ring-arc" />
        </g>
        <g className="skill-ult-ring-inner">
          <circle cx="100" cy="100" r="62" strokeDasharray="110 36 18 36" />
        </g>
        <circle cx="100" cy="100" r="34" className="skill-ult-ring-core" />
        <path d="M100 4 V18 M100 182 V196 M4 100 H18 M182 100 H196" className="skill-ult-ring-tick" />
        <g className="skill-ult-brackets">
          <path d="M22 50 V22 H50" />
          <path d="M150 22 H178 V50" />
          <path d="M178 150 V178 H150" />
          <path d="M50 178 H22 V150" />
        </g>
      </svg>
      <span className="skill-ult-lock-label">LOCK-ON · KNOWLEDGE CORE</span>
    </div>
  )
}

export function SkillEffectOverlay({ effect, portalTarget, colorMode, onDone }: SkillEffectOverlayProps) {
  const veilRef = useRef<HTMLDivElement | null>(null)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const closingRef = useRef(false)
  const beatRef = useRef(0)
  const [closing, setClosing] = useState(false)
  const [paused, setPaused] = useState(false)
  const [muted, setMuted] = useState(false)
  const [progress, setProgress] = useState(0)
  const [currentSec, setCurrentSec] = useState(0)
  const [durationSec, setDurationSec] = useState(0)
  const [beat, setBeat] = useState(0)
  const [optInVideo, setOptInVideo] = useState(false)
  const [loadError, setLoadError] = useState(false)

  const reduced = prefersReducedMotion()
  const showVideo = !reduced || optInVideo
  const config = effect ? SKILL_EFFECTS[effect.effectId] : null

  const commitBeat = useCallback((next: number) => {
    if (beatRef.current === next) return
    beatRef.current = next
    setBeat(next)
  }, [])

  const beginClose = useCallback(() => {
    if (closingRef.current) return
    closingRef.current = true
    setClosing(true)
    const finish = () => {
      onDone()
    }
    const el = veilRef.current
    if (!el || typeof el.getAnimations !== 'function') {
      window.setTimeout(finish, 180)
      return
    }
    // Next frame: `[data-closing="true"]` has started the bloom keyframe and zoom-through transitions.
    window.requestAnimationFrame(() => {
      const animations = el.getAnimations({ subtree: true }).filter(isExitAnimation)
      if (animations.length === 0) {
        finish()
        return
      }
      let settled = false
      const doneOnce = () => {
        if (settled) return
        settled = true
        finish()
      }
      const guard = window.setTimeout(doneOnce, 640)
      void Promise.allSettled(animations.map(a => a.finished)).then(() => {
        window.clearTimeout(guard)
        doneOnce()
      })
    })
  }, [onDone])

  // Reset per-trigger playback state whenever a new activation arrives.
  useEffect(() => {
    if (!effect) return
    closingRef.current = false
    beatRef.current = 0
    setClosing(false)
    setPaused(false)
    setProgress(0)
    setCurrentSec(0)
    setBeat(0)
    setDurationSec(SKILL_EFFECTS[effect.effectId].fallbackDurationSec)
    setOptInVideo(false)
    setLoadError(false)
  }, [effect])

  // Escape key immediately dismisses the overlay.
  useEffect(() => {
    if (!effect) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        beginClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [effect, beginClose])

  // Auto-dismiss reduced-motion static banner after 5.5s if user does not opt into video.
  useEffect(() => {
    if (!effect || showVideo) return
    const timer = window.setTimeout(() => beginClose(), 5500)
    return () => window.clearTimeout(timer)
  }, [effect, showVideo, beginClose])

  // Attempt playback (unmuted first, automatic silent fallback if autoplay with audio is blocked).
  useEffect(() => {
    if (!effect || !showVideo) return
    const video = videoRef.current
    if (!video) return
    let cancelled = false
    video.currentTime = 0
    video.muted = false
    setMuted(false)

    const startPlayback = async () => {
      try {
        await video.play()
      } catch (_audioBlocked) {
        if (cancelled) return
        video.muted = true
        setMuted(true)
        try {
          await video.play()
        } catch (_playbackError) {
          if (!cancelled) setLoadError(true)
        }
      }
    }
    void startPlayback()

    return () => {
      cancelled = true
      video.pause()
    }
  }, [effect, showVideo])

  // Frame loop: video-clock beat tracking + fullscreen canvas FX (skipped where 2D context is unavailable).
  useEffect(() => {
    if (!effect || !showVideo) return
    if (typeof window.requestAnimationFrame !== 'function' || typeof window.cancelAnimationFrame !== 'function') return
    const raf = window.requestAnimationFrame.bind(window)
    const caf = window.cancelAnimationFrame.bind(window)
    const cfg = SKILL_EFFECTS[effect.effectId]
    const canvas = canvasRef.current
    const ctx = canvas && !reduced ? canvas.getContext('2d') : null
    const motes = Array.from({ length: FX_POOL }, makeMote)
    let dpr = 1
    let width = 0
    let height = 0

    const resize = () => {
      if (!canvas) return
      dpr = Math.min(2, window.devicePixelRatio || 1)
      width = Math.max(1, Math.round(window.innerWidth * dpr))
      height = Math.max(1, Math.round(window.innerHeight * dpr))
      canvas.width = width
      canvas.height = height
    }
    if (ctx) {
      resize()
      window.addEventListener('resize', resize)
    }

    const wallStart = performance.now()
    let last = wallStart
    let frame = 0
    const tick = (now: number) => {
      frame = raf(tick)
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000))
      last = now
      const video = videoRef.current
      const t = video ? video.currentTime : (now - wallStart) / 1000
      commitBeat(skillEffectBeatForTime(cfg, t))
      if (!ctx) return
      if (video && video.paused) return
      drawFx(ctx, motes, width, height, dpr, fxEnvelope(t), dt)
    }
    frame = raf(tick)

    return () => {
      caf(frame)
      if (ctx) window.removeEventListener('resize', resize)
    }
  }, [effect, showVideo, reduced, commitBeat])

  // Failsafe ceiling so a stalled stream never traps the workbench.
  useEffect(() => {
    if (!effect || !showVideo || paused) return
    const timer = window.setTimeout(() => beginClose(), 11_000)
    return () => window.clearTimeout(timer)
  }, [effect, showVideo, paused, beginClose])

  if (!effect || !config || !portalTarget) return null
  const copy = ULTIMATE_COPY[config.id]

  const togglePause = () => {
    const video = videoRef.current
    if (!video) return
    if (paused) {
      setPaused(false)
      void video.play().catch(err => {
        if (err instanceof Error && err.name !== 'AbortError') setLoadError(true)
      })
    } else {
      video.pause()
      setPaused(true)
    }
  }

  const toggleMute = () => {
    const video = videoRef.current
    if (!video) return
    const next = !muted
    video.muted = next
    setMuted(next)
  }

  const rootClassName = colorMode === 'dark' ? 'dark pointer-events-auto' : 'pointer-events-auto'

  if (!showVideo) {
    return createPortal(
      <div data-werden-ui data-slot="skill-effect-root" className={rootClassName}>
        <div
          ref={veilRef}
          role="status"
          aria-live="polite"
          data-slot="skill-effect-reduced-banner"
          className="skill-ult-reduced"
        >
          <SkillSigil className="skill-ult-reduced-sigil" />
          <span className="skill-ult-reduced-text">
            <span className="skill-ult-reduced-kicker">SKILL ACTIVATED</span>
            <span>已激活技能：{config.title}</span>
          </span>
          <button type="button" className="skill-ult-btn" onClick={() => setOptInVideo(true)}>
            <Play className="skill-ult-icon" aria-hidden="true" />
            播放鲸吞动效
          </button>
          <button type="button" className="skill-ult-btn" onClick={beginClose} aria-label="关闭技能激活提示">
            <X className="skill-ult-icon" aria-hidden="true" />
            关闭
          </button>
        </div>
      </div>,
      portalTarget,
    )
  }

  const caption = phaseLabelForTime(config, currentSec)
  const { head, tail } = splitPhaseLabel(caption)
  const totalSec = durationSec || config.fallbackDurationSec
  const beatCount = config.phases.length

  const content = (
    <div data-werden-ui data-slot="skill-effect-root" className={rootClassName}>
      <div
        ref={veilRef}
        role="dialog"
        aria-modal="false"
        aria-label={`${config.title} 技能激活动效`}
        data-slot="skill-effect-overlay"
        data-effect-id={config.id}
        data-beat={beat}
        data-docked={beat >= 1 ? 'true' : 'false'}
        data-paused={paused ? 'true' : undefined}
        data-closing={closing ? 'true' : undefined}
        className="skill-ult"
      >
        <div className="skill-ult-quake" data-slot="skill-effect-stage">
          <div className="skill-ult-media">
            {!loadError ? (
              <video
                ref={videoRef}
                key={effect.triggerKey}
                src={config.mediaUrl}
                playsInline
                preload="auto"
                className="skill-ult-video"
                onLoadedMetadata={event => {
                  const dur = event.currentTarget.duration
                  if (Number.isFinite(dur) && dur > 0) setDurationSec(dur)
                }}
                onTimeUpdate={event => {
                  const v = event.currentTarget
                  const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : config.fallbackDurationSec
                  setCurrentSec(v.currentTime)
                  setProgress(Math.min(1, Math.max(0, v.currentTime / dur)))
                  commitBeat(skillEffectBeatForTime(config, v.currentTime))
                  if (v.currentTime >= dur - EXIT_LEAD_SEC && !closingRef.current) {
                    beginClose()
                  }
                }}
                onEnded={beginClose}
                onError={() => {
                  setLoadError(true)
                  window.setTimeout(beginClose, 1800)
                }}
              />
            ) : (
              <div className="skill-ult-fallback" role="status">
                <span>{config.title}（{config.skillName}）技能已激活，正在切入工作流…</span>
              </div>
            )}
          </div>

          <div className="skill-ult-grade" aria-hidden="true" />
          <div className="skill-ult-tunnel" aria-hidden="true" />
          <canvas ref={canvasRef} className="skill-ult-canvas" aria-hidden="true" />

          <span className="skill-ult-ghost" data-edge="top" aria-hidden="true">{copy.ghost}</span>
          <span className="skill-ult-ghost" data-edge="right" aria-hidden="true">{copy.ghost}</span>

          <div className="skill-ult-impact" aria-hidden="true" />
          <div className="skill-ult-slash" aria-hidden="true" />
          <div className="skill-ult-shock" aria-hidden="true" />
          <div className="skill-ult-flare" aria-hidden="true" />
          <LockOnReticle />

          <div className="skill-ult-hero" aria-hidden="true">
            <div className="skill-ult-hero-slam">
              <div className="skill-ult-hero-band">
                <div className="skill-ult-hero-sigil">
                  <SkillSigil className="skill-ult-sigil-hero" />
                </div>
                <div className="skill-ult-hero-copy">
                  <div className="skill-ult-kicker">
                    <span className="skill-ult-chip" data-tone="hot">SKILL ACTIVATED</span>
                    <span className="skill-ult-chip">{copy.command}</span>
                    <span className="skill-ult-chip" data-tone="warm">ULTIMATE</span>
                  </div>
                  <div className="skill-ult-title">
                    {copy.glyphs.map((glyph, index) => (
                      <span key={glyph} className="skill-ult-glyph" style={{ '--i': index } as CSSProperties}>
                        {glyph}
                      </span>
                    ))}
                  </div>
                  <div className="skill-ult-subtitle">
                    <span className="skill-ult-subtitle-lead">{copy.subtitleLead}</span>
                    <span className="skill-ult-subtitle-slash">{'//'}</span>
                    <span>{copy.subtitle}</span>
                  </div>
                </div>
                <span className="skill-ult-hero-rule" />
              </div>
            </div>
          </div>

          <div className="skill-ult-crest" aria-hidden="true">
            <SkillSigil className="skill-ult-crest-sigil" />
            <div className="skill-ult-crest-meta">
              <span className="skill-ult-crest-kicker">ULTIMATE · ACTIVE</span>
              <span className="skill-ult-crest-name">{copy.glyphs.join('')}</span>
              <span className="skill-ult-crest-cmd">{copy.command}</span>
              <span className="skill-ult-meter">
                {config.phases.map((phase, index) => (
                  <span
                    key={phase.label}
                    className="skill-ult-meter-seg"
                    data-lit={index <= beat ? 'true' : 'false'}
                    data-current={index === beat ? 'true' : undefined}
                  />
                ))}
              </span>
            </div>
          </div>
        </div>

        <div className="skill-ult-bar" data-edge="top">
          <span className="skill-ult-badge" data-slot="skill-effect-badge">
            <span className="skill-ult-dot" aria-hidden="true" />
            {config.badge}
          </span>
          <div className="skill-ult-ticker" aria-hidden="true">
            <div className="skill-ult-ticker-track">
              {[0, 1].map(loop => (
                <span key={loop} className="skill-ult-ticker-run">
                  {copy.telemetry.map(item => (
                    <span key={item} className="skill-ult-ticker-item">{item}</span>
                  ))}
                </span>
              ))}
            </div>
          </div>
          <div className="skill-ult-controls">
            <button type="button" className="skill-ult-btn" data-slot="skill-effect-pause" onClick={togglePause}>
              {paused ? <Play className="skill-ult-icon" aria-hidden="true" /> : <Pause className="skill-ult-icon" aria-hidden="true" />}
              {paused ? '继续' : '暂停'}
            </button>
            <button type="button" className="skill-ult-btn" data-slot="skill-effect-mute" onClick={toggleMute}>
              {muted ? <VolumeX className="skill-ult-icon" aria-hidden="true" /> : <Volume2 className="skill-ult-icon" aria-hidden="true" />}
              {muted ? '开启音效' : '静音'}
            </button>
            <button
              type="button"
              className="skill-ult-btn"
              data-tone="warm"
              data-slot="skill-effect-skip"
              onClick={beginClose}
            >
              <X className="skill-ult-icon" aria-hidden="true" />
              跳过 (Esc)
            </button>
          </div>
        </div>

        <div className="skill-ult-bar" data-edge="bottom">
          <div className="skill-ult-track" aria-hidden="true">
            <div className="skill-ult-progress" style={{ transform: `scaleX(${progress})` }} />
          </div>
          <span className="skill-ult-index" aria-hidden="true">
            {String(beat).padStart(2, '0')} / {String(beatCount - 1).padStart(2, '0')}
          </span>
          <span className="skill-ult-caption" data-slot="skill-effect-caption" aria-live="polite">
            <span key={caption} className="skill-ult-caption-line">
              <span className="skill-ult-caption-head">{head}</span>
              {tail ? <span className="skill-ult-caption-tail">{` // ${tail}`}</span> : null}
            </span>
          </span>
          <span className="skill-ult-time">
            {currentSec.toFixed(1)}s / {totalSec.toFixed(1)}s
          </span>
        </div>

        <div className="skill-ult-bloom" aria-hidden="true" />
      </div>
    </div>
  )

  return createPortal(content, portalTarget)
}
