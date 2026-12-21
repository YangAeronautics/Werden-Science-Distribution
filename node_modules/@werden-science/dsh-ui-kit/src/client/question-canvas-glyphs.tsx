import * as React from 'react'
import {
  BanIcon,
  BookOpenIcon,
  ChevronsUpIcon,
  CompassIcon,
  CrosshairIcon,
  DatabaseIcon,
  FileTextIcon,
  FlaskConicalIcon,
  GitBranchIcon,
  LightbulbIcon,
  LineChartIcon,
  PauseCircleIcon,
  PresentationIcon,
  ScaleIcon,
  ShieldCheckIcon,
  SigmaIcon,
  SparklesIcon,
  SwordsIcon,
  Table2Icon,
} from 'lucide-react'
import {
  CANVAS_OBJECT_LABELS,
  type CanvasObjectKind,
  type CanvasObjectSubtype,
  type ObjectMicroState,
  type QuestionFocusTier,
  type QuestionRelationKind,
} from './question-canvas-types.ts'

/**
 * Clean Shadcn Animated Beam 06-style Lucide line iconography for Scientific
 * Question tiers, 10 Research Object kinds, and 6 Relation Edge badges.
 *
 * Pure OKLCH token-driven styling — zero raw literal colors.
 */

export function QuestionTierGlyph({
  tier,
  size = 22,
  className,
}: {
  tier: QuestionFocusTier
  size?: number
  className?: string
}) {
  const accent =
    tier === 'horizon'
      ? 'var(--qc-edge-horizon)'
      : tier === 'spark'
        ? 'var(--qc-edge-spark)'
        : tier === 'shelved'
          ? 'var(--muted-foreground)'
          : 'var(--primary)'
  const Icon =
    tier === 'horizon'
      ? CompassIcon
      : tier === 'spark'
        ? SparklesIcon
        : tier === 'shelved'
          ? PauseCircleIcon
          : CrosshairIcon

  return (
    <Icon
      width={size}
      height={size}
      strokeWidth={1.9}
      aria-hidden="true"
      className={className}
      style={{ color: accent }}
    />
  )
}

export function CanvasObjectGlyph({
  kind,
  size = 22,
  muted = false,
  className,
}: {
  kind: CanvasObjectKind
  size?: number
  muted?: boolean
  className?: string
}) {
  const accent = CANVAS_OBJECT_LABELS[kind].colorVar
  const opacity = muted ? 0.52 : 1
  const Icon =
    kind === 'survey'
      ? BookOpenIcon
      : kind === 'idea'
        ? LightbulbIcon
        : kind === 'dataset'
          ? DatabaseIcon
          : kind === 'experiment'
            ? FlaskConicalIcon
            : kind === 'figure'
              ? LineChartIcon
              : kind === 'table'
                ? Table2Icon
                : kind === 'proof'
                  ? SigmaIcon
                  : kind === 'manuscript'
                    ? FileTextIcon
                    : kind === 'deck'
                      ? PresentationIcon
                      : ShieldCheckIcon

  return (
    <Icon
      width={size}
      height={size}
      strokeWidth={1.9}
      aria-hidden="true"
      className={className}
      style={{ color: accent, opacity }}
    />
  )
}

export function RelationEdgeIcon({
  kind,
  size = 13,
  className,
}: {
  kind: QuestionRelationKind
  size?: number
  className?: string
}) {
  const Icon =
    kind === 'generalizes'
      ? ChevronsUpIcon
      : kind === 'decomposes'
        ? GitBranchIcon
        : kind === 'blocks'
          ? BanIcon
          : kind === 'trades_off'
            ? ScaleIcon
            : kind === 'competes'
              ? SwordsIcon
              : SparklesIcon

  return <Icon width={size} height={size} strokeWidth={2.1} aria-hidden="true" className={className} />
}

export function ObjectMicroBadge({ state }: { state: ObjectMicroState }) {
  if (state === 'unversioned') {
    return <span className="qc-micro-badge bg-background text-muted-foreground" data-state={state} title="暂无版本">—</span>
  }
  const tone =
    state === 'ok'
      ? 'var(--qc-state-ok)'
      : state === 'running'
        ? 'var(--qc-state-running)'
        : state === 'warn'
          ? 'var(--qc-state-warn)'
          : 'var(--qc-state-error)'
  const label =
    state === 'ok'
      ? '当前版本有效'
      : state === 'running'
        ? '运行中'
        : state === 'warn'
          ? '需复测或待挂载'
          : '执行失败'

  return (
    <span
      className="qc-micro-badge"
      data-state={state}
      title={label}
      aria-label={label}
      style={{
        backgroundColor: 'var(--background)',
        borderColor: tone,
        color: tone,
      }}
    >
      <svg width="10" height="10" viewBox="0 0 12 12" fill="none" aria-hidden="true">
        {state === 'ok' ? (
          <path d="M2.5 6.3L5 8.8L9.6 3.4" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
        ) : null}
        {state === 'running' ? (
          <path d="M9.8 6A3.8 3.8 0 1 1 6 2.2M6 2.2L8.2 3.4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        ) : null}
        {state === 'warn' ? (
          <>
            <path d="M6 2.6V6.7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            <circle cx="6" cy="9.2" r="1" fill="currentColor" />
          </>
        ) : null}
        {state === 'error' ? (
          <path d="M3.2 3.2L8.8 8.8M8.8 3.2L3.2 8.8" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
        ) : null}
      </svg>
    </span>
  )
}

export function ObjectSubtypeBadge({ subtype }: { subtype: CanvasObjectSubtype }) {
  const label =
    subtype === 'code'
      ? '代码实现'
      : subtype === 'compute'
        ? '算力训练'
        : subtype === 'simulation'
          ? '仿真计算'
          : subtype === 'wetlab'
            ? '湿实验'
            : subtype === 'theorem'
              ? '数学定理'
              : '实验方案'

  return (
    <span className="qc-subtype-badge" title={label} aria-label={label}>
      <svg width="11" height="11" viewBox="0 0 14 14" fill="none" aria-hidden="true">
        {subtype === 'code' ? (
          <path d="M4.8 4.2L2 7L4.8 9.8M9.2 4.2L12 7L9.2 9.8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        ) : subtype === 'compute' ? (
          <path d="M7.8 1.8L3.4 7.6H7L6.2 12.2L10.6 6.4H7L7.8 1.8Z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
        ) : subtype === 'theorem' ? (
          <path d="M9.5 4.2C8.8 2.8 7.2 2.4 5.8 3.2C4.6 3.9 4.2 5.4 4.8 6.8C5.3 8 6.4 8.6 7.5 8.6C8.6 8.6 9.4 7.8 9.4 6.7C9.4 5.5 8.5 4.9 7.3 5.1C6.1 5.3 5.4 6.5 5.4 8C5.4 9.7 6.5 11.2 8.3 11.2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        ) : (
          <circle cx="7" cy="7" r="3.6" stroke="currentColor" strokeWidth="1.5" />
        )}
      </svg>
    </span>
  )
}

export type BeamKind = QuestionRelationKind | 'chain' | 'lineage'

export interface BeamMotionProfile {
  readonly kind: BeamKind
  readonly strokeVar: string
  readonly trackWidth: number
  readonly trackOpacity: number
  readonly peak: number
  readonly motion: string
  readonly liveMotion: string
  readonly liveCycle: string
  readonly ease: string
  readonly dashPattern?: string
  readonly lineCap?: 'round' | 'butt'
}

export const BEAM_PROFILES: Readonly<Record<BeamKind, BeamMotionProfile>> = Object.freeze({
  decomposes: {
    kind: 'decomposes',
    strokeVar: 'var(--qc-edge-decompose)',
    trackWidth: 1.35,
    trackOpacity: 0.42,
    peak: 0.34,
    motion: 'werden-qc-pass',
    liveMotion: 'werden-qc-pass-live',
    liveCycle: '2.2s',
    ease: 'linear',
  },
  generalizes: {
    kind: 'generalizes',
    strokeVar: 'var(--qc-edge-horizon)',
    trackWidth: 3.6,
    trackOpacity: 0.5,
    peak: 0.46,
    motion: 'werden-qc-pass',
    liveMotion: 'werden-qc-pass-live',
    liveCycle: '2.2s',
    ease: 'cubic-bezier(0.22, 0.61, 0.36, 1)',
  },
  blocks: {
    kind: 'blocks',
    strokeVar: 'var(--qc-edge-blocker)',
    trackWidth: 1.9,
    trackOpacity: 0.72,
    peak: 0.72,
    motion: 'werden-qc-block',
    liveMotion: 'werden-qc-block-live',
    liveCycle: '2.4s',
    ease: 'cubic-bezier(0.25, 0.1, 0.45, 1)',
  },
  trades_off: {
    kind: 'trades_off',
    strokeVar: 'var(--qc-edge-tradeoff)',
    trackWidth: 1.6,
    trackOpacity: 0.55,
    peak: 0.54,
    motion: 'werden-qc-balance',
    liveMotion: 'werden-qc-balance-live',
    liveCycle: '2.6s',
    ease: 'cubic-bezier(0.45, 0, 0.55, 1)',
  },
  competes: {
    kind: 'competes',
    strokeVar: 'var(--qc-edge-compete)',
    trackWidth: 1.7,
    trackOpacity: 0.58,
    peak: 0.62,
    motion: 'werden-qc-clash',
    liveMotion: 'werden-qc-clash-live',
    liveCycle: '2.1s',
    ease: 'cubic-bezier(0.4, 0, 0.7, 1)',
  },
  sparks: {
    kind: 'sparks',
    strokeVar: 'var(--qc-edge-spark)',
    trackWidth: 1.5,
    trackOpacity: 0.52,
    peak: 0.68,
    motion: 'werden-qc-ember',
    liveMotion: 'werden-qc-ember-live',
    liveCycle: '1.8s',
    ease: 'cubic-bezier(0.16, 0.72, 0.3, 1)',
    dashPattern: '1.5 4.5 5 4.5',
    lineCap: 'round',
  },
  chain: {
    kind: 'chain',
    strokeVar: 'var(--qc-edge-mount)',
    trackWidth: 1.1,
    trackOpacity: 0.28,
    peak: 0.22,
    motion: 'werden-qc-pass',
    liveMotion: 'werden-qc-pass-live',
    liveCycle: '2.2s',
    ease: 'linear',
  },
  lineage: {
    kind: 'lineage',
    strokeVar: 'var(--qc-edge-lineage)',
    trackWidth: 1.35,
    trackOpacity: 0.45,
    peak: 0.4,
    motion: 'werden-qc-pass',
    liveMotion: 'werden-qc-pass-live',
    liveCycle: '2.2s',
    ease: 'linear',
    dashPattern: '5 3',
  },
})

function scaleDashArray(pattern: string | undefined, scale: number): string | undefined {
  if (!pattern) return undefined
  if (Math.abs(scale - 1) < 0.01) return pattern
  return pattern
    .split(' ')
    .map(v => (Number(v) / scale).toFixed(2))
    .join(' ')
}

/**
 * SVG `<defs>` markers powering the 6 Question-to-Question semantic edges and
 * Object lineage edges. Normalized by `1 / scale` so endpoints stay razor-sharp
 * at constant screen size regardless of canvas zoom.
 */
export function QuestionEdgeMarkerDefs({ idPrefix, scale = 1 }: { idPrefix: string; scale?: number }) {
  const s = Math.max(0.3, scale)
  const sz = (px: number) => Number((px / s).toFixed(2))

  return (
    <defs>
      {/* generalizes: upward double open chevron ≫ */}
      <marker
        id={`${idPrefix}-generalizes`}
        viewBox="0 0 14 12"
        refX="11.5"
        refY="6"
        markerWidth={sz(12)}
        markerHeight={sz(10.5)}
        markerUnits="userSpaceOnUse"
        orient="auto"
      >
        <path
          d="M1.8 2L6.6 6L1.8 10M6.8 2L11.6 6L6.8 10"
          fill="none"
          stroke="var(--qc-edge-horizon)"
          strokeWidth="1.65"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </marker>

      {/* decomposes: small refined solid arrowhead ▶ */}
      <marker
        id={`${idPrefix}-decomposes`}
        viewBox="0 0 10 10"
        refX="8.6"
        refY="5"
        markerWidth={sz(8.5)}
        markerHeight={sz(8.5)}
        markerUnits="userSpaceOnUse"
        orient="auto"
      >
        <path d="M1.2 1.8L8.8 5L1.2 8.2L2.8 5Z" fill="var(--qc-edge-decompose)" />
      </marker>

      {/* blocks: pure perpendicular hard stop-bar ┫ (no arrow before barrier) */}
      <marker
        id={`${idPrefix}-blocks`}
        viewBox="0 0 4 12"
        refX="2"
        refY="6"
        markerWidth={sz(4)}
        markerHeight={sz(12)}
        markerUnits="userSpaceOnUse"
        orient="auto"
      >
        <path
          d="M2 1V11"
          stroke="var(--qc-edge-blocker)"
          strokeWidth="2.2"
          strokeLinecap="round"
        />
      </marker>

      {/* trades_off: outward open arrows ‹───› */}
      <marker
        id={`${idPrefix}-trades_off-end`}
        viewBox="0 0 10 10"
        refX="8.8"
        refY="5"
        markerWidth={sz(9)}
        markerHeight={sz(9)}
        markerUnits="userSpaceOnUse"
        orient="auto"
      >
        <path
          d="M2.2 1.8L8.8 5L2.2 8.2"
          fill="none"
          stroke="var(--qc-edge-tradeoff)"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </marker>
      <marker
        id={`${idPrefix}-trades_off-start`}
        viewBox="0 0 10 10"
        refX="1.2"
        refY="5"
        markerWidth={sz(9)}
        markerHeight={sz(9)}
        markerUnits="userSpaceOnUse"
        orient="auto"
      >
        <path
          d="M7.8 1.8L1.2 5L7.8 8.2"
          fill="none"
          stroke="var(--qc-edge-tradeoff)"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </marker>

      {/* competes: inward-facing sharp opposing chevrons ›── ──‹ */}
      <marker
        id={`${idPrefix}-competes-start`}
        viewBox="0 0 10 10"
        refX="1.8"
        refY="5"
        markerWidth={sz(9)}
        markerHeight={sz(9)}
        markerUnits="userSpaceOnUse"
        orient="auto"
      >
        <path
          d="M2.2 1.8L8.4 5L2.2 8.2"
          fill="none"
          stroke="var(--qc-edge-compete)"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </marker>
      <marker
        id={`${idPrefix}-competes-end`}
        viewBox="0 0 10 10"
        refX="8.2"
        refY="5"
        markerWidth={sz(9)}
        markerHeight={sz(9)}
        markerUnits="userSpaceOnUse"
        orient="auto"
      >
        <path
          d="M7.8 1.8L1.6 5L7.8 8.2"
          fill="none"
          stroke="var(--qc-edge-compete)"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </marker>

      {/* sparks: sleek lightweight open arrowhead (no permanent 4-point star) */}
      <marker
        id={`${idPrefix}-sparks-end`}
        viewBox="0 0 10 10"
        refX="8.6"
        refY="5"
        markerWidth={sz(9)}
        markerHeight={sz(9)}
        markerUnits="userSpaceOnUse"
        orient="auto"
      >
        <path
          d="M2.2 2L8.6 5L2.2 8"
          fill="none"
          stroke="var(--qc-edge-spark)"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </marker>

      {/* lineage: fine open chevron for Object-to-Object derivation */}
      <marker
        id={`${idPrefix}-lineage-end`}
        viewBox="0 0 10 10"
        refX="8.4"
        refY="5"
        markerWidth={sz(8.5)}
        markerHeight={sz(8.5)}
        markerUnits="userSpaceOnUse"
        orient="auto"
      >
        <path
          d="M2.4 2L8.4 5L2.4 8"
          fill="none"
          stroke="var(--qc-edge-lineage)"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </marker>
    </defs>
  )
}

export interface BeamEdgeProps {
  readonly kind: BeamKind
  readonly path: string
  readonly scale?: number
  readonly markerPrefix: string
  readonly colorOverride?: string | undefined
  readonly emphasized?: boolean
  readonly run?: boolean
  readonly liveReplay?: boolean
  readonly phase?: number
  readonly cycle?: number
  readonly preview?: boolean
  readonly halo?: boolean
}

/**
 * Shared SVG renderer for all 8 semantic research edges (6 question relations +
 * object mount + object derivation), used identically on the main canvas and
 * inside the interactive bottom legend previews.
 */
export function BeamEdge({
  kind,
  path,
  scale = 1,
  markerPrefix,
  colorOverride,
  emphasized = false,
  run = true,
  liveReplay = false,
  phase = 0,
  cycle = 15,
  preview = false,
  halo = false,
}: BeamEdgeProps) {
  const s = Math.max(0.3, scale)
  const profile = BEAM_PROFILES[kind]
  const strokeColor =
    kind === 'chain' && colorOverride
      ? `color-mix(in oklch, ${profile.strokeVar} 80%, ${colorOverride})`
      : colorOverride ?? profile.strokeVar
  const baseWidth = emphasized ? profile.trackWidth + 0.5 : profile.trackWidth
  const trackOpacity = emphasized ? Math.max(0.85, profile.trackOpacity) : profile.trackOpacity
  const peak = emphasized ? Math.min(0.95, profile.peak + 0.14) : profile.peak

  const motionStyle = {
    '--motion': liveReplay ? profile.liveMotion : profile.motion,
    '--cycle': liveReplay ? profile.liveCycle : `${cycle}s`,
    '--ease': profile.ease,
    '--phase': liveReplay ? '0s' : `${phase.toFixed(2)}s`,
    '--peak': peak,
    '--loops': 'infinite',
  } as React.CSSProperties

  const renderPulse = (
    key: string,
    dash: string,
    from: number,
    to: number,
    recoil = to,
    cap: 'butt' | 'round' = 'butt',
    widthOverride?: number,
  ) => (
    <path
      key={key}
      data-slot={preview ? undefined : 'qc-beam-pulse'}
      className="qc-beam-pulse"
      d={path}
      pathLength={100}
      fill="none"
      stroke={strokeColor}
      strokeWidth={((widthOverride ?? baseWidth) + 0.6) / s}
      strokeDasharray={dash}
      strokeLinecap={cap}
      pointerEvents="none"
      style={
        {
          '--from': from,
          '--to': to,
          '--back': recoil,
        } as React.CSSProperties
      }
    />
  )

  const mStart =
    kind === 'trades_off'
      ? `url(#${markerPrefix}-trades_off-start)`
      : kind === 'competes'
        ? `url(#${markerPrefix}-competes-start)`
        : undefined
  const mEnd =
    kind === 'generalizes'
      ? `url(#${markerPrefix}-generalizes)`
      : kind === 'decomposes'
        ? `url(#${markerPrefix}-decomposes)`
        : kind === 'blocks'
          ? `url(#${markerPrefix}-blocks)`
          : kind === 'trades_off'
            ? `url(#${markerPrefix}-trades_off-end)`
            : kind === 'competes'
              ? `url(#${markerPrefix}-competes-end)`
              : kind === 'sparks'
                ? `url(#${markerPrefix}-sparks-end)`
                : kind === 'lineage'
                  ? `url(#${markerPrefix}-lineage-end)`
                  : undefined

  return (
    <g
      fill="none"
      pointerEvents="none"
      data-run={run ? 'true' : 'false'}
      style={motionStyle}
    >
      {halo ? (
        <path
          d={path}
          fill="none"
          stroke="var(--background)"
          strokeWidth={(baseWidth + 3.6) / s}
          strokeLinecap="round"
          opacity={0.72}
        />
      ) : null}

      {kind === 'generalizes' ? (
        <>
          <path
            d={path}
            fill="none"
            stroke={strokeColor}
            strokeWidth={baseWidth / s}
            opacity={trackOpacity}
            className="qc-beam-track"
          />
          {renderPulse('gen', '16 110', 0, -84, -84, 'butt', baseWidth)}
          {/* Inner background cut creates the crisp dual parallel rail */}
          <path
            d={path}
            fill="none"
            stroke="var(--background)"
            strokeWidth={1.4 / s}
          />
          <path
            d={path}
            fill="none"
            stroke="var(--qc-edge-hit)"
            strokeWidth={1 / s}
            markerEnd={mEnd}
          />
        </>
      ) : kind === 'competes' ? (
        <>
          <path
            d={path}
            pathLength={100}
            fill="none"
            stroke={strokeColor}
            strokeWidth={baseWidth / s}
            strokeDasharray="47 6 47 110"
            strokeLinecap="butt"
            opacity={trackOpacity}
            markerStart={mStart}
            markerEnd={mEnd}
            className="qc-beam-track"
          />
          {renderPulse('comp-a', '10 110', 0, -37, -34, 'butt')}
          {renderPulse('comp-b', '10 110', -90, -53, -56, 'butt')}
        </>
      ) : (
        <>
          <path
            d={path}
            fill="none"
            stroke={strokeColor}
            strokeWidth={baseWidth / s}
            strokeDasharray={scaleDashArray(profile.dashPattern, s)}
            strokeLinecap={profile.lineCap ?? 'round'}
            opacity={trackOpacity}
            markerStart={mStart}
            markerEnd={mEnd}
            className="qc-beam-track"
          />
          {kind === 'decomposes' ? renderPulse('dec', '12 110', 0, -88) : null}
          {kind === 'blocks' ? renderPulse('blk', '12 110', 0, -88) : null}
          {kind === 'trades_off' ? renderPulse('trd', '14 110', -6, -80) : null}
          {kind === 'sparks' ? renderPulse('spk', '1 4 2 3 8 110', 18, -82, -82, 'round') : null}
          {kind === 'chain' ? renderPulse('chn', '20 110', 0, -80) : null}
          {kind === 'lineage' ? renderPulse('lin', '4 5 9 110', 0, -82) : null}
        </>
      )}
    </g>
  )
}

/**
 * Live miniature edge preview rendered inside the interactive Relation Legend bar.
 * Displays the authentic static line geometry at rest and replays the exact
 * physical beam motion on hover, focus, or active filter selection.
 */
export function RelationLegendPreviewSvg({
  kind,
  active = false,
}: {
  kind: BeamKind
  active?: boolean
}) {
  const prefix = React.useId().replace(/:/g, '')
  return (
    <svg
      width="30"
      height="16"
      viewBox="0 0 30 16"
      aria-hidden="true"
      className="pointer-events-none shrink-0 overflow-visible"
    >
      <QuestionEdgeMarkerDefs idPrefix={prefix} scale={1} />
      <BeamEdge
        kind={kind}
        path="M3 8 H27"
        scale={1}
        markerPrefix={prefix}
        preview
        emphasized={active}
        run={active}
        liveReplay={active}
        phase={0}
      />
    </svg>
  )
}
