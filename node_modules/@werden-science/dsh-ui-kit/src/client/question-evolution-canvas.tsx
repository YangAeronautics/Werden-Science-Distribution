import * as React from 'react'
import { cn } from './registry/lib/utils.ts'
import { CanvasProposalCard } from './registry/ui/canvas-proposal-card.tsx'
import {
  CANVAS_OBJECT_LABELS,
  OBJECT_RELATION_LABELS,
  QUESTION_RELATION_VISUALS,
  computeQuestionHeadStats,
  deriveEdgeValidity,
  deriveObjectMicroState,
  deriveObjectValidity,
  getHeadQuestionVersion,
  type CanvasGhostProposal,
  type CanvasObjectKind,
  type CanvasObjectProjection,
  type QuestionCanvasSnapshot,
  type QuestionFocusTier,
  type QuestionRelationKind,
  type ScientificQuestionNode,
} from './question-canvas-types.ts'
import {
  BeamEdge,
  CanvasObjectGlyph,
  ObjectMicroBadge,
  QuestionEdgeMarkerDefs,
  QuestionTierGlyph,
  RelationLegendPreviewSvg,
  type BeamKind,
} from './question-canvas-glyphs.tsx'
import {
  computeQuestionCanvasLayout,
  computeFitTransform,
  type CanvasDisplayMode,
  type ObjectEdgeHint,
  type PositionedObject,
  type PositionedQuestion,
} from './question-canvas-layout.ts'

export interface CanvasViewport {
  autoFit?: boolean
  x: number
  y: number
  scale: number
  mode: CanvasDisplayMode
}
type Milestone = { label: string; running: boolean; sessionId: string }

export interface QuestionEvolutionCanvasProps {
  rulesPending?: boolean
  unavailable?: boolean
  milestoneProgress?: Readonly<Record<string, Milestone>>
  onOpenMilestone?: (sessionId: string) => void
  snapshot: QuestionCanvasSnapshot
  topicTitle?: string
  canvasScope?: 'global' | 'topic'
  onCanvasScopeChange?: (scope: 'global' | 'topic') => void
  initialMode?: CanvasDisplayMode
  initialViewport?: CanvasViewport | undefined
  onViewportChange?: (camera: CanvasViewport) => void
  selectedObjectId?: string | undefined
  /** Object-to-Object relations, used only to order each question's chain. */
  objectEdges?: readonly ObjectEdgeHint[]
  onOpenObject?: (object: CanvasObjectProjection) => void
  onOpenQuestionDetail?: (question: ScientificQuestionNode) => void
  onSetFocusTier?: (questionId: string, focusTier: QuestionFocusTier, shelvedReason?: string) => void
  onAcceptProposal?: (proposalId: string, options?: { focusTier?: QuestionFocusTier }) => void | Promise<void>
  onAcceptAllProposals?: () => void | Promise<void | { accepted: number; skipped: number }>
  onRejectProposal?: (proposalId: string) => void | Promise<void>
  onLinkOrphanObject?: (objectId: string, questionId: string) => void
  onExportTopic?: () => void
  onStartConversation?: () => void
  className?: string
}

const LEGEND_ITEMS: readonly { readonly kind: QuestionRelationKind; readonly label: string }[] = [
  { kind: 'generalizes', label: '向上拔高' },
  { kind: 'decomposes', label: '向下细分' },
  { kind: 'blocks', label: '前置阻塞' },
  { kind: 'trades_off', label: '指标权衡' },
  { kind: 'competes', label: '竞争路线' },
  { kind: 'sparks', label: '衍生灵感' },
]

const STRUCTURAL_LEGEND_ITEMS: readonly {
  readonly kind: 'chain' | 'lineage'
  readonly label: string
  readonly meaning: string
}[] = [
  { kind: 'chain', label: '对象挂载', meaning: '挂载到对应科学问题下的调研、实验或图表产物' },
  { kind: 'lineage', label: '对象衍生', meaning: '跨对象证据链条（如调研 → 实验 → 图表）' },
]

/**
 * Scientific Question Evolution + Spatial Question DAG Canvas.
 *
 * Implements:
 * - Orthogonal Time axis (`v1 -> v2 -> ...` inside 3-column Vertical Evolution Track)
 * - Orthogonal Space axis (2D Question DAG with 5+1 visually unmistakable relation edges)
 * - 3-Tier Focus Guardrail (`active`, `horizon`, `spark`, `shelved`)
 * - Two layouts over one snapshot: `条目链表` (questions as rows, Objects chained beside them)
 *   and `图谱` (questions only, layered graph)
 * - Cardless OKLCH SVG Object nodes projected from `object.json#body` (head-version-only stats)
 * - Semi-automated Ghost Proposal review (`采纳为攻坚主线` / `存为灵感种子` / `忽略`)
 */
export function QuestionEvolutionCanvas({
  rulesPending,
  unavailable,
  snapshot,
  topicTitle,
  initialViewport,
  onViewportChange,
  selectedObjectId,
  milestoneProgress,
  onOpenMilestone,
  objectEdges = [],
  onOpenObject,
  onOpenQuestionDetail,
  onSetFocusTier,
  onAcceptProposal,
  onAcceptAllProposals,
  onRejectProposal,
  onLinkOrphanObject,
  onExportTopic,
  onStartConversation,
  className,
}: QuestionEvolutionCanvasProps) {
  const markerPrefix = React.useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const mode: CanvasDisplayMode = 'graph'
  const [deepDiveQuestionId, setDeepDiveQuestionId] = React.useState<string | null>(null)
  const [activeRelationFilter, setActiveRelationFilter] = React.useState<QuestionRelationKind | null>(null)
  const [hoveredEdgeId, setHoveredEdgeId] = React.useState<string | null>(null)
  const [tooltipOpenId, setTooltipOpenId] = React.useState<string | null>(null)
  const [hoverAnchor, setHoverAnchor] = React.useState<{ edgeId: string; x: number; y: number } | null>(null)
  const [hoveredLegendKind, setHoveredLegendKind] = React.useState<BeamKind | null>(null)
  const [rulesOpen, setRulesOpen] = React.useState(false)
  const [legendOpen, setLegendOpen] = React.useState(true)
  const manualLegend = React.useRef(false)
  const [collapsed, setCollapsed] = React.useState(false)
  const [decisionNotice, setDecisionNotice] = React.useState('')
  const [deciding, setDeciding] = React.useState(false)
  const decisionLock = React.useRef(false)
  const topRef = React.useRef<HTMLDivElement>(null)
  const bottomRef = React.useRef<HTMLDivElement>(null)
  const [statusNotice, setStatusNotice] = React.useState('')

  // Viewport pan & zoom state
  const viewportRef = React.useRef<HTMLDivElement | null>(null)
  const toolbarRef = React.useRef<HTMLDivElement | null>(null)
  const hoverEnterTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  const hoverLeaveTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  const dragStateRef = React.useRef<{
    x: number
    y: number
    panX: number
    panY: number
    moved: boolean
    hitRelation: QuestionRelationKind | null
  } | null>(null)
  const [isDragging, setIsDragging] = React.useState(false)
  const [transform, setTransform] = React.useState(() => initialViewport
    ? { x: initialViewport.x, y: initialViewport.y, scale: initialViewport.scale }
    : { x: 24, y: 12, scale: 0.88 })
  const autoFit = React.useRef(initialViewport?.autoFit ?? !initialViewport)
  const selected = snapshot.objects.find(obj => obj.objectId === selectedObjectId && obj.state === 'active')

  const layout = React.useMemo(
    () => computeQuestionCanvasLayout(snapshot, mode, objectEdges),
    [snapshot, mode, objectEdges],
  )
  const [hoveredNode, setHoveredNode] = React.useState<string>()
  const [focusedNode, setFocusedNode] = React.useState<string>()
  const nodeEvents = (id: string) => ({
    onMouseEnter: () => setHoveredNode(id),
    onMouseLeave: () => setHoveredNode(undefined),
    onFocus: () => setFocusedNode(id),
    onBlur: () => setFocusedNode(undefined),
  })
  const labelId = hoveredNode ?? focusedNode
  const lowZoom = transform.scale < 0.45
  const labelNode = lowZoom && !isDragging && labelId
    ? layout.questions.find(p => `q:${p.question.id}` === labelId)
      ?? layout.objects.find(p => `o:${p.questionId}:${p.object.id}` === labelId)
    : undefined

  const graphProgress = React.useMemo(() => {
    const grouped = new Map<string, Map<string, Milestone>>()
    if (mode !== 'graph' || !milestoneProgress) return grouped
    const visible = new Set(layout.objects.map(po => `${po.questionId}:${po.object.id}`))
    const objects = new Map(snapshot.objects.map(obj => [obj.id, obj]))
    for (const { questionId, objectId } of snapshot.objectLinks) {
      if (visible.has(`${questionId}:${objectId}`)) continue
      const obj = objects.get(objectId)
      const progress = obj && milestoneProgress[obj.objectId]
      if (!obj || !progress) continue
      const group = grouped.get(questionId) ?? new Map<string, Milestone>()
      group.set(objectId, { ...progress, label: `${progress.label} · ${obj.title}` })
      grouped.set(questionId, group)
    }
    return grouped
  }, [mode, milestoneProgress, layout.objects, snapshot.objects, snapshot.objectLinks])

  const questionById = React.useMemo(
    () => new Map(snapshot.questions.map(q => [q.id, q])),
    [snapshot.questions],
  )
  const pendingProposals = React.useMemo(
    () => snapshot.proposals.filter(p => p.status === 'pending'),
    [snapshot.proposals],
  )
  const activeQuestions = React.useMemo(
    () => snapshot.questions.filter(q => q.focusTier === 'active'),
    [snapshot.questions],
  )
  const mountTargets = React.useMemo(
    () => snapshot.questions.filter(q => q.focusTier !== 'shelved'),
    [snapshot.questions],
  )
  const [orphanTargets, setOrphanTargets] = React.useState<Record<string, string>>({})

  const isEmpty = snapshot.questions.length === 0 && snapshot.objects.length === 0 && pendingProposals.length === 0
  const measure = React.useCallback(() => {
    const vp = viewportRef.current
    if (!vp || !vp.clientWidth || !vp.clientHeight) return
    if (!manualLegend.current) setLegendOpen(vp.clientWidth >= 720)
    if (!autoFit.current) return
    const next = computeFitTransform(vp.clientWidth, vp.clientHeight, layout, {
      left: 12, right: 12, top: (topRef.current?.offsetHeight ?? 0) + 16,
      bottom: (bottomRef.current?.offsetHeight ?? 0) + 16,
    })
    setTransform(prev => prev.x === next.x && prev.y === next.y && prev.scale === next.scale ? prev : next)
  }, [layout.width, layout.height])
  const fitView = () => {
    autoFit.current = true
    measure()
    setStatusNotice('已适配画布全貌视角')
  }
  React.useLayoutEffect(() => {
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    for (const node of [viewportRef.current, topRef.current, bottomRef.current]) if (node) observer.observe(node)
    return () => observer.disconnect()
  }, [measure, isEmpty, legendOpen, collapsed])

  React.useLayoutEffect(() => {
    if (viewportRef.current) onViewportChange?.({ ...transform, mode, autoFit: autoFit.current })
  }, [transform, mode, onViewportChange])

  // Roving-tabindex keyboard fallback for the horizontal toolbar ONLY when native focusgroup is unsupported
  React.useEffect(() => {
    const bar = toolbarRef.current
    if (!bar || typeof HTMLElement === 'undefined' || 'focusGroup' in HTMLElement.prototype) return
    const getItems = () => Array.from(bar.querySelectorAll<HTMLButtonElement>('button:not([disabled])'))
    const items = getItems()
    items.forEach((b, idx) => {
      b.tabIndex = idx === 0 ? 0 : -1
    })
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target as HTMLButtonElement | null
      const current = getItems()
      if (target && current.includes(target)) {
        current.forEach(b => {
          b.tabIndex = b === target ? 0 : -1
        })
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      const current = getItems()
      const idx = current.indexOf(document.activeElement as HTMLButtonElement)
      if (idx < 0) return
      let nextIdx = -1
      if (event.key === 'ArrowRight') nextIdx = (idx + 1) % current.length
      else if (event.key === 'ArrowLeft') nextIdx = (idx - 1 + current.length) % current.length
      else if (event.key === 'Home') nextIdx = 0
      else if (event.key === 'End') nextIdx = current.length - 1
      if (nextIdx >= 0) {
        event.preventDefault()
        current[nextIdx]?.focus()
      }
    }
    bar.addEventListener('focusin', onFocusIn)
    bar.addEventListener('keydown', onKeyDown)
    return () => {
      bar.removeEventListener('focusin', onFocusIn)
      bar.removeEventListener('keydown', onKeyDown)
    }
  }, [rulesOpen, legendOpen])

  const openDeepDive = (q: ScientificQuestionNode) => {
    setDeepDiveQuestionId(q.id)
    setStatusNotice(`已进入 ${q.code} 三栏版本演进轨道`)
  }



  // Native non-passive wheel listener: scroll wheel directly zooms canvas around the cursor pointer
  React.useEffect(() => {
    if (isEmpty) return
    const vp = viewportRef.current
    if (!vp) return
    const onWheel = (event: WheelEvent) => {
      autoFit.current = false
      event.preventDefault()
      const rect = vp.getBoundingClientRect()
      const cursorX = event.clientX - rect.left
      const cursorY = event.clientY - rect.top
      const factor = event.deltaY < 0 ? 1.1 : 1 / 1.1
      setTransform(prev => {
        if (factor < 1 && prev.scale <= 0.15) return prev
        const nextScale = Number(Math.min(2.2, Math.max(0.15, prev.scale * factor)).toFixed(3))
        const ratio = nextScale / prev.scale
        return {
          x: Math.round(cursorX - (cursorX - prev.x) * ratio),
          y: Math.round(cursorY - (cursorY - prev.y) * ratio),
          scale: nextScale,
        }
      })
    }
    vp.addEventListener('wheel', onWheel, { passive: false })
    return () => vp.removeEventListener('wheel', onWheel)
  }, [isEmpty])

  const clearHoverTimers = React.useCallback(() => {
    if (hoverEnterTimerRef.current !== null) {
      clearTimeout(hoverEnterTimerRef.current)
      hoverEnterTimerRef.current = null
    }
    if (hoverLeaveTimerRef.current !== null) {
      clearTimeout(hoverLeaveTimerRef.current)
      hoverLeaveTimerRef.current = null
    }
  }, [])

  React.useEffect(() => clearHoverTimers, [clearHoverTimers])

  const handleEdgePointerEnter = React.useCallback(
    (edgeId: string, event: React.PointerEvent<SVGPathElement>) => {
      if (isDragging) return
      clearHoverTimers()
      setHoveredEdgeId(edgeId)
      const vp = viewportRef.current
      if (vp) {
        const rect = vp.getBoundingClientRect()
        setHoverAnchor({
          edgeId,
          x: Math.round(event.clientX - rect.left),
          y: Math.round(event.clientY - rect.top),
        })
      }
      hoverEnterTimerRef.current = setTimeout(() => {
        setTooltipOpenId(edgeId)
        hoverEnterTimerRef.current = null
      }, 80)
    },
    [clearHoverTimers, isDragging],
  )

  const scheduleEdgeLeave = React.useCallback(
    (edgeId: string) => {
      if (hoverEnterTimerRef.current !== null) {
        clearTimeout(hoverEnterTimerRef.current)
        hoverEnterTimerRef.current = null
      }
      if (hoverLeaveTimerRef.current !== null) clearTimeout(hoverLeaveTimerRef.current)
      hoverLeaveTimerRef.current = setTimeout(() => {
        setHoveredEdgeId(prev => (prev === edgeId ? null : prev))
        setTooltipOpenId(prev => (prev === edgeId ? null : prev))
        setHoverAnchor(prev => (prev?.edgeId === edgeId ? null : prev))
        hoverLeaveTimerRef.current = null
      }, 140)
    },
    [],
  )

  const handleEdgeFocus = React.useCallback(
    (edgeId: string) => {
      clearHoverTimers()
      setHoverAnchor(null)
      setHoveredEdgeId(edgeId)
      setTooltipOpenId(edgeId)
    },
    [clearHoverTimers],
  )

  const handleTooltipPointerEnter = React.useCallback(
    (edgeId: string) => {
      if (hoverLeaveTimerRef.current !== null) {
        clearTimeout(hoverLeaveTimerRef.current)
        hoverLeaveTimerRef.current = null
      }
      setHoveredEdgeId(edgeId)
      setTooltipOpenId(edgeId)
    },
    [],
  )

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    // Only primary (left) mouse button pans the canvas
    if (event.button !== 0) return
    const target = event.target as Element | null
    if (target?.closest('button, a, input, select, textarea, [data-qc-interactive="true"]')) return
    const hitEl = target?.closest('[data-slot="qc-edge-hit"]')
    const hitRelation = (hitEl?.getAttribute('data-edge-relation') ?? null) as QuestionRelationKind | null
    event.preventDefault()
    dragStateRef.current = {
      x: event.clientX,
      y: event.clientY,
      panX: transform.x,
      panY: transform.y,
      moved: false,
      hitRelation,
    }
    if (!hitRelation) {
      setIsDragging(true)
    }
    event.currentTarget.setPointerCapture?.(event.pointerId)
  }

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current
    if (!drag) return
    const dx = event.clientX - drag.x
    const dy = event.clientY - drag.y
    if (!drag.moved && Math.hypot(dx, dy) >= 4) {
      drag.moved = true
      setIsDragging(true)
      clearHoverTimers()
      setHoveredEdgeId(null)
      setTooltipOpenId(null)
      setHoverAnchor(null)
    }
    if (drag.moved) {
      autoFit.current = false
      setTransform(prev => ({
        ...prev,
        x: drag.panX + dx,
        y: drag.panY + dy,
      }))
    }
  }

  const handlePointerUp = () => {
    const drag = dragStateRef.current
    dragStateRef.current = null
    setIsDragging(false)
    if (drag && !drag.moved && drag.hitRelation) {
      const rel = drag.hitRelation
      setActiveRelationFilter(prev => (prev === rel ? null : rel))
    }
  }

  // Highlighted endpoints only dim unrelated nodes under explicit legend filter (never on casual hover)
  const highlightedQuestionIds = React.useMemo(() => {
    const set = new Set<string>()
    if (activeRelationFilter === null) return set
    for (const re of layout.questionEdges) {
      if (re.edge.relation === activeRelationFilter) {
        set.add(re.edge.fromQuestionId)
        set.add(re.edge.toQuestionId)
      }
    }
    return set
  }, [layout.questionEdges, activeRelationFilter])

  const isFiltering = activeRelationFilter !== null
  const deepDiveQuestion = deepDiveQuestionId ? questionById.get(deepDiveQuestionId) ?? null : null

  const proposalTitle = pendingProposals.every(p => p.kind === 'create_object' || p.kind === 'attach_object')
    ? '待审科研对象提议'
    : pendingProposals.every(p => p.kind !== 'create_object' && p.kind !== 'attach_object')
      ? '待审科学问题提议' : '待确认画布变更'
  const decide = async (action: (() => void | Promise<void | { accepted: number; skipped: number }>) | undefined, success: string) => {
    if (decisionLock.current) return
    if (!action) { setDecisionNotice('当前无法提交提议，请刷新后重试。'); return }
    decisionLock.current = true
    setDeciding(true)
    setDecisionNotice('正在提交…')
    try {
      const result = await action()
      setDecisionNotice(result ? `已采纳 ${result.accepted} 条，未应用 ${result.skipped} 条` : success)
    } catch (error) {
      setDecisionNotice(`提交失败：${error instanceof Error ? error.message : String(error)}`)
    } finally {
      decisionLock.current = false
      setDeciding(false)
    }
  }

  if (isEmpty) {
    return (
      <div
        data-slot="question-evolution-canvas"
        className={cn('flex size-full flex-col items-center justify-center gap-3 p-8 text-center', className)}
      >
        <h3 className="text-base font-semibold text-foreground">
          {unavailable ? '暂时无法读取课题画布' : rulesPending ? '正在读取课题画布…' : '当前课题尚未梳理科学问题骨架'}
        </h3>
        {decisionNotice && <p role="status">{decisionNotice}</p>}
        {!unavailable && !rulesPending && <p className="max-w-md text-xs leading-relaxed text-muted-foreground">
          在对话中告诉小准你的科研想法。你确认科学问题、问题关系和关联对象后，它们就会出现在画布上。
        </p>}
        <div className="flex flex-wrap items-center justify-center gap-2">
          {onStartConversation ? (
            <button
              type="button"
              onClick={onStartConversation}
              className="cursor-pointer rounded-full bg-primary px-4 py-2 text-xs font-medium text-primary-foreground hover:opacity-90"
            >
              开始第一轮科研对话
            </button>
          ) : null}
        </div>
      </div>
    )
  }

  return (
    <div
      data-slot="question-evolution-canvas"
      data-mode={mode}
      className={cn('qc-canvas-root relative isolate z-0 flex size-full min-h-0 flex-col overflow-hidden select-none', className)}
    >
      {/* Top Floating Accessible Toolbar */}
      <div ref={topRef} className="pointer-events-none absolute top-3 right-3 left-3 z-20 flex flex-wrap items-center justify-between gap-2">
        <div
          ref={toolbarRef}
          role="toolbar"
          aria-label="科学问题画布控制栏"
          {...({ focusgroup: 'toolbar wrap' } as Record<string, string>)}
          className="qc-toolbar pointer-events-auto inline-flex flex-wrap items-center gap-1.5 rounded-full border border-border bg-background/90 px-2 py-1 shadow-xs backdrop-blur-md"
        >
          <div role="group" aria-label="辅助面板" className="inline-flex items-center gap-0.5">
            <button
              type="button"
              data-slot="qc-toggle-rules"
              aria-pressed={rulesOpen}
              onClick={() => setRulesOpen(prev => !prev)}
              className="qc-toolbar-btn"
            >
              课题铁律 ({unavailable ? '暂不可用' : rulesPending ? '…' : snapshot.rules.length})
            </button>
            <button
              type="button"
              data-slot="qc-toggle-legend"
              aria-pressed={legendOpen}
              onClick={() => { manualLegend.current = true; setLegendOpen(prev => !prev) }}
              className="qc-toolbar-btn"
            >
              关系图例
            </button>
          </div>

          <span role="separator" aria-orientation="vertical" className="qc-toolbar-sep" />

          <div role="group" aria-label="缩放视角" className="inline-flex items-center gap-0.5">
            <button
              type="button"
              aria-label="缩小画布"
              title="缩小画布（或向下滚动滚轮）"
              onClick={() => {
                autoFit.current = false
                setTransform(prev => prev.scale <= 0.15 ? prev : { ...prev, scale: Number(Math.max(0.15, prev.scale - 0.1).toFixed(3)) })
              }}
              className="qc-toolbar-btn font-mono"
            >
              −
            </button>
            <button
              type="button"
              data-slot="qc-zoom-indicator"
              aria-label="适配全貌"
              title="点击适配全貌 · 滚轮缩放 · 左键拖动画布"
              onClick={fitView}
              className="qc-toolbar-btn font-mono"
            >
              {Math.round(transform.scale * 100)}%
            </button>
            <button
              type="button"
              aria-label="放大画布"
              title="放大画布（或向上滚动滚轮）"
              onClick={() => {
                autoFit.current = false
                setTransform(prev => ({ ...prev, scale: Number(Math.min(2.2, prev.scale + 0.1).toFixed(3)) }))
              }}
              className="qc-toolbar-btn font-mono"
            >
              +
            </button>
          </div>
          {onExportTopic ? (
            <>
              <span role="separator" aria-orientation="vertical" className="qc-toolbar-sep" />
              <button
                type="button"
                onClick={onExportTopic}
                className="qc-toolbar-btn"
              >
                导出交付物
              </button>
            </>
          ) : null}
        </div>

        {topicTitle ? (
          <div className="pointer-events-auto hidden items-center gap-2 rounded-full border border-border bg-background/88 px-3 py-1 text-xs text-muted-foreground backdrop-blur-md md:inline-flex">
            <span className="max-w-56 truncate font-medium text-foreground">{topicTitle}</span>
            <span className="font-mono text-[11px]">
              主攻 {activeQuestions.length} · 问题 {snapshot.questions.length} · 对象 {snapshot.objects.length}
            </span>
          </div>
        ) : null}
      </div>

      {/* Single polite live region outside toolbar */}
      <p role="status" aria-live="polite" className="qc-sr-only">
        {statusNotice}
      </p>

      {/* Collapsible Left Persistent Rules Wing */}
      {rulesOpen ? (
        <aside
          data-slot="qc-rules-wing"
          aria-label="课题目标与铁律"
          className="absolute top-16 left-3 z-20 w-72 rounded-2xl border border-border bg-background/95 p-3.5 shadow-sm backdrop-blur-md"
        >
          <div className="mb-2 flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold text-foreground">课题目标与约束铁律</h3>
            <button
              type="button"
              aria-label="收起课题铁律"
              onClick={() => setRulesOpen(false)}
              className="cursor-pointer rounded-md px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              ×
            </button>
          </div>
          {unavailable || rulesPending ? (
            <p className="text-xs text-muted-foreground">{unavailable ? '暂时无法读取课题铁律。' : '正在读取课题铁律…'}</p>
          ) : snapshot.rules.length === 0 ? (
            <p className="text-xs text-muted-foreground">尚未登记课题铁律。</p>
          ) : (
            <ul className="space-y-2 text-xs leading-relaxed text-foreground">
              {snapshot.rules.map(rule => (
                <li key={rule.id} className="rounded-lg border border-border/75 bg-muted/35 px-2.5 py-2">
                  <span className="mr-1.5 inline-block rounded bg-secondary px-1.5 py-0.5 text-[10px] font-semibold text-secondary-foreground">
                    {rule.category === 'goal' ? '目标' : rule.category === 'constraint' ? '铁律' : '规范'}
                  </span>
                  <span>{rule.text}</span>
                </li>
              ))}
            </ul>
          )}
        </aside>
      ) : null}

      {/* Main Interactive Pan/Zoom Spatial DAG Viewport */}
      <div
        ref={viewportRef}
        data-slot="qc-viewport"
        data-scale={transform.scale}
        data-pan-x={transform.x}
        data-pan-y={transform.y}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className={cn(
          'qc-dot-surface relative min-h-0 flex-1 overflow-hidden',
          isDragging ? 'cursor-grabbing' : 'cursor-grab',
        )}
      >
        <div
          className="origin-top-left"
          style={{
            width: layout.width,
            height: layout.height,
            transform: `translate3d(${transform.x}px, ${transform.y}px, 0) scale(${transform.scale})`,
          }}
        >
          {/* SVG Layer: Self-Evident Semantic Animated Beams (6 Question Relations + Object Mount & Lineage) */}
          {(() => {
            const MOTION_CYCLE = 15
            const animatedChainIds = new Set(
              layout.chainEdges
                .filter(ce => (ce.approxLength ?? 40) * transform.scale >= 24)
                .map(ce => ce.id),
            )
            const totalAnimated = Math.max(
              1,
              layout.questionEdges.length + layout.objectRelationEdges.length + animatedChainIds.size,
            )
            let edgeRank = 0
            const nextPhase = () => {
              const phase = -(MOTION_CYCLE * edgeRank) / totalAnimated
              edgeRank += 1
              return phase
            }

            return (
              <svg
                width={layout.width}
                height={layout.height}
                viewBox={`0 0 ${layout.width} ${layout.height}`}
                role="group"
                aria-label="科学问题空间关系与对象挂载连线图"
                className="pointer-events-none absolute inset-0 overflow-visible"
              >
                <QuestionEdgeMarkerDefs idPrefix={markerPrefix} scale={transform.scale} />

                {/* Question-to-Object Structural Mount Threads */}
                {layout.chainEdges.map(ce => {
                  const isLongEnough = animatedChainIds.has(ce.id)
                  const phase = isLongEnough ? nextPhase() : 0
                  const hovered = hoveredEdgeId === ce.id
                  const run = !isDragging && !isFiltering && (hovered || isLongEnough)
                  const tooltipId = `${markerPrefix}-tip-${ce.id.replace(/[^a-zA-Z0-9_-]/g, '_')}`

                  return (
                    <g key={ce.id} style={{ opacity: isFiltering ? 0.14 : 1 }}>
                      <BeamEdge
                        kind="chain"
                        path={ce.d}
                        scale={transform.scale}
                        markerPrefix={markerPrefix}
                        colorOverride={ce.colorVar}
                        emphasized={hovered}
                        run={run}
                        liveReplay={hovered}
                        phase={phase}
                        cycle={MOTION_CYCLE}
                      />
                      {ce.objectId ? (
                        <path
                          data-slot="qc-edge-hit"
                          data-edge-id={ce.id}
                          d={ce.d}
                          fill="none"
                          stroke="var(--qc-edge-hit)"
                          strokeWidth={16 / Math.max(0.3, transform.scale)}
                          strokeLinecap="round"
                          pointerEvents={isDragging ? 'none' : 'stroke'}
                          className="qc-edge-hit"
                          aria-describedby={tooltipId}
                          onPointerEnter={e => handleEdgePointerEnter(ce.id, e)}
                          onPointerLeave={() => scheduleEdgeLeave(ce.id)}
                        />
                      ) : null}
                    </g>
                  )
                })}

                {/* Explicit Object-to-Object Evidence Lineage Streams */}
                {layout.objectRelationEdges.map(oe => {
                  const phase = nextPhase()
                  const hovered = hoveredEdgeId === oe.id
                  const run = !isDragging && !isFiltering
                  const tooltipId = `${markerPrefix}-tip-${oe.id.replace(/[^a-zA-Z0-9_-]/g, '_')}`

                  return (
                    <g
                      key={oe.id}
                      data-slot="qc-object-edge"
                      data-relation={oe.relation ?? 'derives'}
                      style={{ opacity: isFiltering ? 0.14 : 1 }}
                    >
                      <BeamEdge
                        kind="lineage"
                        path={oe.d}
                        scale={transform.scale}
                        markerPrefix={markerPrefix}
                        emphasized={hovered}
                        run={run}
                        liveReplay={hovered}
                        phase={phase}
                        cycle={MOTION_CYCLE}
                      />
                      <path
                        data-slot="qc-edge-hit"
                        data-edge-id={oe.id}
                        d={oe.d}
                        fill="none"
                        stroke="var(--qc-edge-hit)"
                        strokeWidth={16 / Math.max(0.3, transform.scale)}
                        strokeLinecap="round"
                        pointerEvents={isDragging ? 'none' : 'stroke'}
                        className="qc-edge-hit"
                        tabIndex={0}
                        aria-label={`对象衍生关系：${oe.relation ?? '衍生'}`}
                        aria-describedby={tooltipId}
                        onPointerEnter={e => handleEdgePointerEnter(oe.id, e)}
                        onPointerLeave={() => scheduleEdgeLeave(oe.id)}
                        onFocus={() => handleEdgeFocus(oe.id)}
                        onBlur={() => scheduleEdgeLeave(oe.id)}
                        onKeyDown={e => {
                          if (e.key === 'Escape') {
                            clearHoverTimers()
                            setTooltipOpenId(null)
                            setHoveredEdgeId(null)
                          }
                        }}
                      />
                    </g>
                  )
                })}

                {/* Question-to-Question Semantic Animated Beams (clean at rest; hover/focus reveals relation) */}
                {layout.questionEdges.map(re => {
                  const vis = QUESTION_RELATION_VISUALS[re.edge.relation]
                  const phase = nextPhase()
                  const matchesFilter = !activeRelationFilter || re.edge.relation === activeRelationFilter
                  const hovered = hoveredEdgeId === re.edge.id
                  const filtered = activeRelationFilter === re.edge.relation
                  const run = !isDragging && matchesFilter
                  const tooltipId = `${markerPrefix}-tip-${re.edge.id.replace(/[^a-zA-Z0-9_-]/g, '_')}`

                  return (
                    <g
                      key={re.edge.id}
                      data-slot="qc-question-edge"
                      data-relation={re.edge.relation}
                      style={{ opacity: matchesFilter ? 1 : 0.14 }}
                    >
                      <BeamEdge
                        kind={re.edge.relation}
                        path={re.d}
                        scale={transform.scale}
                        markerPrefix={markerPrefix}
                        emphasized={hovered || filtered}
                        run={run}
                        liveReplay={hovered}
                        phase={phase}
                        cycle={MOTION_CYCLE}
                        halo
                      />
                      <path
                        data-slot="qc-edge-hit"
                        data-edge-id={re.edge.id}
                        data-edge-relation={re.edge.relation}
                        d={re.d}
                        fill="none"
                        stroke="var(--qc-edge-hit)"
                        strokeWidth={16 / Math.max(0.3, transform.scale)}
                        strokeLinecap="round"
                        pointerEvents={isDragging ? 'none' : 'stroke'}
                        className="qc-edge-hit"
                        tabIndex={0}
                        role="button"
                        aria-pressed={filtered}
                        aria-label={`${vis.labelZh}关系${re.edge.label ? `：${re.edge.label}` : ''}。${re.edge.rationale ?? vis.meaningZh}`}
                        aria-describedby={tooltipId}
                        onPointerEnter={e => handleEdgePointerEnter(re.edge.id, e)}
                        onPointerLeave={() => scheduleEdgeLeave(re.edge.id)}
                        onFocus={() => handleEdgeFocus(re.edge.id)}
                        onBlur={() => scheduleEdgeLeave(re.edge.id)}
                        onKeyDown={e => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault()
                            setActiveRelationFilter(prev =>
                              prev === re.edge.relation ? null : re.edge.relation,
                            )
                          } else if (e.key === 'Escape') {
                            clearHoverTimers()
                            setTooltipOpenId(null)
                            setHoveredEdgeId(null)
                          }
                        }}
                      />
                    </g>
                  )
                })}
              </svg>
            )
          })()}

          {/* Scientific Question Nodes (3 Focus Tiers: active / horizon / spark / shelved) */}
          {layout.questions.map(pq => {
            const q = pq.question
            const head = getHeadQuestionVersion(q)
            const stats = computeQuestionHeadStats(q, snapshot.objects, snapshot.objectLinks)
            const dimmed = isFiltering && !highlightedQuestionIds.has(q.id)

            return (
              <QuestionNodeCard
                key={q.id}
                pq={pq}
                nodeEvents={nodeEvents(`q:${q.id}`)}
                lowZoom={lowZoom}
                milestones={graphProgress.get(q.id)}
                onOpenMilestone={onOpenMilestone}
                head={head}
                stats={stats}
                dimmed={dimmed}
                onOpenDeepDive={() => openDeepDive(q)}
                onOpenDetail={() => onOpenQuestionDetail?.(q)}
                {...(onSetFocusTier
                  ? {
                      onPromoteToActive: () => {
                        onSetFocusTier(q.id, 'active')
                        setStatusNotice(`已将 ${q.code} 升格为攻坚主线`)
                      },
                    }
                  : {})}
              />
            )
          })}

          {/* Mounted Object Satellite Nodes (Animated Beam 06: double-bordered squircle tile + 2 lines below) */}
          {layout.objects.map(po => {
            const obj = po.object
            const validity = deriveObjectValidity(obj, snapshot.objectLinks, questionById)
            const progress = milestoneProgress?.[obj.objectId]
            const state = deriveObjectMicroState(obj, validity)
            const microState = progress?.running ? 'running' : state === 'running' ? undefined : state
            const meta = CANVAS_OBJECT_LABELS[obj.kind]
            const isHistorical = validity === 'historical'
            const isSelected = selected?.objectId === obj.objectId

            return (
              <div
                key={`${po.questionId}:${obj.id}`}
                data-qc-interactive="true"
                className="qc-beam-node pointer-events-none absolute flex flex-col items-center"
                style={{
                  left: po.x,
                  top: po.y,
                  width: po.w,
                  opacity: isFiltering ? 0.2 : isHistorical ? 0.62 : 1,
                }}
              >
                <button
                  type="button"
                  data-slot="qc-object-node"
                  data-object-kind={obj.kind}
                  data-object-id={obj.objectId}
                  aria-current={isSelected ? 'true' : undefined}
                  data-validity={validity}
                  {...nodeEvents(`o:${po.questionId}:${obj.id}`)}
                  title={lowZoom ? undefined : `${meta.labelZh} · ${obj.title}`}
                  onClick={() => onOpenObject?.(obj)}
                  aria-label={`${meta.labelZh}：${obj.title}${obj.placement?.role === 'shared' ? '，共享只读' : ''}${obj.currentVersion > 0 ? '' : '，暂无版本'}`}
                  className="group w-fit max-w-full pointer-events-auto cursor-pointer flex flex-col items-center gap-2 rounded-2xl text-center focus-visible:outline-2 focus-visible:outline-offset-2"
                >
                  <span
                    className={cn(
                      'qc-beam-tile pointer-events-auto relative inline-flex size-[54px] shrink-0 cursor-pointer items-center justify-center rounded-2xl border bg-card p-1.5',
                      microState === 'running' && 'border-dashed',
                      isSelected && 'ring-2 ring-ring ring-offset-2 ring-offset-background',
                    )}
                    style={{
                      borderColor:
                        isSelected || microState === 'running'
                          ? meta.colorVar
                          : `color-mix(in oklab, ${meta.colorVar} 32%, var(--border))`,
                    }}
                  >
                    <span
                      className="qc-beam-tile-inner inline-flex size-full items-center justify-center rounded-xl"
                      style={{
                        backgroundColor: `color-mix(in oklab, ${meta.colorVar} 14%, transparent)`,
                      }}
                    >
                      <CanvasObjectGlyph kind={obj.kind} size={22} muted={isHistorical} />
                    </span>
                    {microState && <ObjectMicroBadge state={microState} />}
                  </span>
                  <span className="pointer-events-auto flex max-w-full min-w-0 cursor-pointer flex-col items-center gap-0.5 px-1">
                    <span className="max-w-full truncate text-[12px] font-semibold leading-tight text-foreground">
                      {meta.shortZh}
                    </span>
                    <span className="max-w-full truncate text-[11px] leading-tight text-muted-foreground">
                      {obj.placement?.role === 'shared' ? '共享只读 · ' : ''}{obj.title}
                    </span>
                  </span>
                </button>
                {progress ? (
                  <div className="pointer-events-auto mt-1 flex max-w-full justify-center overflow-hidden">
                    <MilestoneLine progress={progress} onOpen={onOpenMilestone} />
                  </div>
                ) : null}
              </div>
            )
          })}

          {/* Chain tails that do not fit: `+k` more Objects behind this chip */}
          {layout.overflowChips.map(chip => {
            const q = questionById.get(chip.questionId)
            return (
              <button
                key={chip.id}
                type="button"
                data-slot="qc-chain-overflow"
                data-qc-interactive="true"
                onClick={() => q && onOpenQuestionDetail?.(q)}
                title={q ? `${q.code} 还有 ${chip.count} 个对象` : undefined}
                className="absolute flex cursor-pointer items-center justify-center rounded-full bg-muted font-mono text-[11px] font-semibold text-muted-foreground hover:bg-accent"
                style={{ left: chip.x, top: chip.y, width: chip.w, height: chip.h }}
              >
                +{chip.count}
              </button>
            )
          })}
        </div>

        {labelNode && <NodeLabel node={labelNode} transform={transform} />}
        {/* Unscaled Screen-Space Floating Edge Tooltips (hidden at rest, revealed on hover / focus / legend filter) */}
        {(() => {
          const vw = viewportRef.current?.clientWidth || 1100
          const placedOpen: { x: number; y: number }[] = []
          const placeTooltip = (rawX: number, rawY: number, isOpen: boolean) => {
            const clampedX = Math.max(128, Math.min(vw - 128, Math.round(rawX)))
            let y = Math.max(58, Math.round(rawY - 14))
            if (isOpen) {
              for (let step = 0; step < 6; step += 1) {
                const clash = placedOpen.some(
                  p => Math.abs(p.x - clampedX) < 180 && Math.abs(p.y - y) < 58,
                )
                if (!clash) break
                y += step % 2 === 0 ? 58 : -58
              }
              placedOpen.push({ x: clampedX, y })
            }
            return { left: clampedX, top: y }
          }

          const activeLineage = layout.objectRelationEdges.find(oe => oe.id === tooltipOpenId)
          const activeChain = layout.chainEdges.find(ce => ce.id === tooltipOpenId && ce.objectId)

          return (
            <>
              {layout.questionEdges.map(re => {
                const vis = QUESTION_RELATION_VISUALS[re.edge.relation]
                const open =
                  !isDragging &&
                  (tooltipOpenId === re.edge.id || activeRelationFilter === re.edge.relation)
                const usePointer = hoverAnchor?.edgeId === re.edge.id && activeRelationFilter === null
                const rawX = usePointer
                  ? hoverAnchor.x
                  : transform.x + re.labelX * transform.scale
                const rawY = usePointer
                  ? hoverAnchor.y
                  : transform.y + re.labelY * transform.scale
                const pos = placeTooltip(rawX, rawY, open)
                const tooltipId = `${markerPrefix}-tip-${re.edge.id.replace(/[^a-zA-Z0-9_-]/g, '_')}`
                const note = re.edge.label || re.edge.rationale || vis.meaningZh

                return (
                  <div
                    key={`pill-${re.edge.id}`}
                    id={tooltipId}
                    role="tooltip"
                    data-slot="qc-edge-pill"
                    data-relation={re.edge.relation}
                    data-open={open ? 'true' : 'false'}
                    aria-hidden={!open}
                    onPointerEnter={() => handleTooltipPointerEnter(re.edge.id)}
                    onPointerLeave={() => scheduleEdgeLeave(re.edge.id)}
                    className="qc-edge-tooltip -translate-x-1/2 -translate-y-full"
                    style={{
                      left: pos.left,
                      top: pos.top,
                      borderColor: `color-mix(in oklch, ${vis.strokeVar} 34%, var(--border))`,
                    }}
                  >
                    <strong className="flex items-center gap-1.5 font-semibold text-foreground">
                      <span
                        aria-hidden="true"
                        className="size-2 shrink-0 rounded-full"
                        style={{ backgroundColor: vis.strokeVar }}
                      />
                      <span>{vis.labelZh}</span>
                    </strong>
                    <span className="text-[11px] text-muted-foreground">{note}</span>
                  </div>
                )
              })}

              {activeLineage && !isDragging ? (() => {
                const usePointer = hoverAnchor?.edgeId === activeLineage.id
                const rawX = usePointer
                  ? hoverAnchor.x
                  : transform.x + activeLineage.labelX * transform.scale
                const rawY = usePointer
                  ? hoverAnchor.y
                  : transform.y + activeLineage.labelY * transform.scale
                const pos = placeTooltip(rawX, rawY, true)
                const tooltipId = `${markerPrefix}-tip-${activeLineage.id.replace(/[^a-zA-Z0-9_-]/g, '_')}`
                const relLabel = activeLineage.relation
                  ? OBJECT_RELATION_LABELS[activeLineage.relation as keyof typeof OBJECT_RELATION_LABELS] ?? activeLineage.relation
                  : '产物演化'

                return (
                  <div
                    id={tooltipId}
                    role="tooltip"
                    data-slot="qc-structural-tooltip"
                    data-open="true"
                    onPointerEnter={() => handleTooltipPointerEnter(activeLineage.id)}
                    onPointerLeave={() => scheduleEdgeLeave(activeLineage.id)}
                    className="qc-edge-tooltip -translate-x-1/2 -translate-y-full"
                    style={{ left: pos.left, top: pos.top }}
                  >
                    <strong className="flex items-center gap-1.5 font-semibold text-foreground">
                      <span
                        aria-hidden="true"
                        className="size-2 shrink-0 rounded-full"
                        style={{ backgroundColor: 'var(--qc-edge-lineage)' }}
                      />
                      <span>对象衍生</span>
                    </strong>
                    <span className="text-[11px] text-muted-foreground">{relLabel}</span>
                  </div>
                )
              })() : null}

              {activeChain && !isDragging ? (() => {
                const usePointer = hoverAnchor?.edgeId === activeChain.id
                const rawX = usePointer
                  ? hoverAnchor.x
                  : transform.x + (activeChain.labelX ?? 0) * transform.scale
                const rawY = usePointer
                  ? hoverAnchor.y
                  : transform.y + (activeChain.labelY ?? 0) * transform.scale
                const pos = placeTooltip(rawX, rawY, true)
                const tooltipId = `${markerPrefix}-tip-${activeChain.id.replace(/[^a-zA-Z0-9_-]/g, '_')}`

                return (
                  <div
                    id={tooltipId}
                    role="tooltip"
                    data-slot="qc-structural-tooltip"
                    data-open="true"
                    onPointerEnter={() => handleTooltipPointerEnter(activeChain.id)}
                    onPointerLeave={() => scheduleEdgeLeave(activeChain.id)}
                    className="qc-edge-tooltip -translate-x-1/2 -translate-y-full"
                    style={{ left: pos.left, top: pos.top }}
                  >
                    <strong className="flex items-center gap-1.5 font-semibold text-foreground">
                      <span
                        aria-hidden="true"
                        className="size-2 shrink-0 rounded-full"
                        style={{ backgroundColor: activeChain.colorVar ?? 'var(--qc-edge-mount)' }}
                      />
                      <span>对象挂载</span>
                    </strong>
                    {activeChain.summary ? (
                      <span className="text-[11px] text-muted-foreground">{activeChain.summary}</span>
                    ) : null}
                  </div>
                )
              })() : null}
            </>
          )
        })()}
      </div>

      {/* Bottom Floating Overlays: Interactive 5-Relation Visual Legend + Orphan Tray + Ghost Proposal Strip */}
      <div ref={bottomRef} className="pointer-events-none absolute right-3 bottom-3 left-3 z-20 flex max-h-[45%] flex-col gap-2 overflow-y-auto">
        {decisionNotice && <div role="status" className="pointer-events-auto self-center rounded-md border bg-card px-3 py-1 text-xs">
          {decisionNotice}
          {!deciding && <button type="button" aria-label="关闭提议回执" className="ml-2" onClick={() => setDecisionNotice('')}>×</button>}
        </div>}
        {pendingProposals.length > 0 ? (
          <div data-slot="qc-ghost-strip" aria-busy={deciding}
            className="pointer-events-auto flex min-h-0 flex-col gap-2 rounded-2xl border border-dashed border-primary/55 bg-background/94 px-3.5 py-2 shadow-sm backdrop-blur-md">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <button type="button" aria-expanded={!collapsed} onClick={() => setCollapsed(prev => !prev)}
                className="cursor-pointer font-semibold text-foreground">
                {proposalTitle}（{pendingProposals.length} 条）{collapsed ? '展开' : '收起'}
              </button>
              {pendingProposals.length > 1 && onAcceptAllProposals ? (
                <button type="button" data-slot="qc-accept-all" disabled={deciding}
                  onClick={() => void decide(onAcceptAllProposals, '已采纳全部提议')}
                  className="cursor-pointer rounded-full bg-primary px-3 py-1 text-[11px] font-medium text-primary-foreground hover:opacity-90">
                  一键采纳全部
                </button>
              ) : null}
            </div>
            {!collapsed && <div inert={deciding} className="flex max-h-72 flex-col gap-2 overflow-y-auto pr-1">
              {pendingProposals.map(proposal => {
                const proposedTier =
                  proposal.kind === 'create_question' &&
                  (proposal.payload.focusTier === 'horizon' ||
                    proposal.payload.focusTier === 'active' ||
                    proposal.payload.focusTier === 'spark' ||
                    proposal.payload.focusTier === 'shelved')
                    ? proposal.payload.focusTier
                    : undefined
                return (
                  <GhostProposalRow
                    key={proposal.id}
                    proposal={proposal}
                    snapshot={snapshot}
                    onAcceptPrimary={() => void decide(onAcceptProposal && (() => proposal.kind === 'create_question'
                      ? onAcceptProposal(proposal.id, { focusTier: proposedTier ?? 'active' })
                      : onAcceptProposal(proposal.id)), '已采纳提议')}
                    onAcceptSpark={() => void decide(onAcceptProposal && (() => onAcceptProposal(proposal.id, { focusTier: 'spark' })), '已存为灵感种子')}
                    onPromoteActive={() => void decide(onAcceptProposal && (() => onAcceptProposal(proposal.id, { focusTier: 'active' })), '已采纳为攻坚主线')}
                    onReject={() => void decide(onRejectProposal && (() => onRejectProposal(proposal.id)), '已忽略提议')}
                  />
                )
              })}
            </div>}
          </div>
        ) : null}

        <div className="flex flex-wrap items-end justify-between gap-2">
          {/* Interactive Visual Relation Legend (Click any relation to spotlight!) */}
          {legendOpen ? (
            <div
              data-slot="qc-relation-legend"
              role="group"
              aria-label="科学问题关系边图例筛选"
              className="pointer-events-auto inline-flex flex-wrap items-center gap-1 rounded-2xl border border-border bg-background/92 px-2.5 py-1.5 shadow-xs backdrop-blur-md"
            >
              <span className="mr-1 text-[11px] font-semibold text-muted-foreground">关系图例</span>
              {LEGEND_ITEMS.map(item => {
                const pressed = activeRelationFilter === item.kind
                const activePreview = hoveredLegendKind === item.kind || pressed
                const vis = QUESTION_RELATION_VISUALS[item.kind]
                return (
                  <button
                    key={item.kind}
                    type="button"
                    data-slot={`qc-legend-${item.kind}`}
                    aria-pressed={pressed}
                    title={vis.meaningZh}
                    onMouseEnter={() => setHoveredLegendKind(item.kind)}
                    onMouseLeave={() => setHoveredLegendKind(prev => (prev === item.kind ? null : prev))}
                    onFocus={() => setHoveredLegendKind(item.kind)}
                    onBlur={() => setHoveredLegendKind(prev => (prev === item.kind ? null : prev))}
                    onClick={() =>
                      setActiveRelationFilter(prev => (prev === item.kind ? null : item.kind))
                    }
                    className="qc-legend-chip inline-flex cursor-pointer items-center gap-1 rounded-full border px-1.5 py-0.5 text-[11px] font-medium"
                  >
                    <RelationLegendPreviewSvg kind={item.kind} active={activePreview} />
                    <span>{item.label}</span>
                  </button>
                )
              })}
              <span aria-hidden="true" className="mx-0.5 h-3.5 w-px bg-border" />
              {STRUCTURAL_LEGEND_ITEMS.map(item => {
                const activePreview = hoveredLegendKind === item.kind
                return (
                  <span
                    key={item.kind}
                    title={item.meaning}
                    onMouseEnter={() => setHoveredLegendKind(item.kind)}
                    onMouseLeave={() => setHoveredLegendKind(prev => (prev === item.kind ? null : prev))}
                    className="inline-flex items-center gap-1 rounded-full px-1 py-0.5 text-[11px] text-muted-foreground"
                  >
                    <RelationLegendPreviewSvg kind={item.kind} active={activePreview} />
                    <span>{item.label}</span>
                  </span>
                )
              })}
              {activeRelationFilter !== null ? (
                <button
                  type="button"
                  onClick={() => setActiveRelationFilter(null)}
                  className="ml-1 cursor-pointer rounded-full px-2 py-0.5 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  清除筛选
                </button>
              ) : null}
            </div>
          ) : (
            <div />
          )}

          {/* Orphan Staging Tray (Unmounted Objects) */}
          {layout.orphanObjects.length > 0 ? (
            <div
              data-slot="qc-orphan-tray"
              className="pointer-events-auto inline-flex flex-wrap items-center gap-2 rounded-2xl border border-dashed border-border bg-background/92 px-3 py-1.5 text-xs shadow-xs backdrop-blur-md"
            >
              <span className="font-medium text-muted-foreground">
                未挂载暂存带 ({layout.orphanObjects.length})
              </span>
              {layout.orphanObjects.map(obj => (
                <div key={obj.id} className="inline-flex items-center gap-1.5 rounded-full border border-border bg-muted/40 py-0.5 pr-1 pl-2">
                  <button
                    type="button"
                    onClick={() => onOpenObject?.(obj)}
                    className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium text-foreground hover:underline"
                  >
                    <CanvasObjectGlyph kind={obj.kind} size={18} />
                    <span className="max-w-36 truncate">
                      {obj.placement?.role === 'shared' ? '共享只读 · ' : ''}{obj.title.replace(/^(?:文献调研|科研构想|实验|表格数据|科研图表|图表|数据集|论文手稿|手稿)\s*[·：:]\s*/, '')}
                    </span>
                  </button>
                  {milestoneProgress?.[obj.objectId] && (
                    <MilestoneLine progress={milestoneProgress[obj.objectId]!} onOpen={onOpenMilestone} />
                  )}
                  {onLinkOrphanObject && mountTargets.length > 0 ? (() => {
                    const defaultTarget = activeQuestions[0] ?? mountTargets[0]!
                    const selectedId = orphanTargets[obj.id] && mountTargets.some(q => q.id === orphanTargets[obj.id])
                      ? orphanTargets[obj.id]!
                      : defaultTarget.id
                    const target = mountTargets.find(q => q.id === selectedId) ?? defaultTarget
                    return (
                      <span className="inline-flex items-center gap-1">
                        {mountTargets.length > 1 ? (
                          <select
                            aria-label={`选择「${obj.title}」的挂载目标问题`}
                            data-slot="qc-orphan-target"
                            value={selectedId}
                            onChange={e => setOrphanTargets(prev => ({ ...prev, [obj.id]: e.target.value }))}
                            className="cursor-pointer rounded-full border border-border bg-background px-1.5 py-0.5 text-[10px] font-medium text-foreground"
                          >
                            {mountTargets.map(q => (
                              <option key={q.id} value={q.id}>{q.code}</option>
                            ))}
                          </select>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => {
                            onLinkOrphanObject(obj.id, target.id)
                            setStatusNotice(`已将「${obj.title}」挂载至 ${target.code}`)
                          }}
                          className="cursor-pointer rounded-full bg-secondary px-2 py-0.5 text-[10px] font-medium text-secondary-foreground hover:bg-secondary/80"
                        >
                          挂到 {target.code}
                        </button>
                      </span>
                    )
                  })() : null}
                </div>
              ))}
            </div>
          ) : null}
        </div>
      </div>

      {/* 3-Column Vertical Evolution Track Overlay (Double-Click or "演进轨道" on any Question) */}
      {deepDiveQuestion ? (
        <EvolutionTrackOverlay
          question={deepDiveQuestion}
          snapshot={snapshot}
          onClose={() => setDeepDiveQuestionId(null)}
          onJumpQuestion={id => setDeepDiveQuestionId(id)}
          {...(onOpenObject ? { onOpenObject } : {})}
        />
      ) : null}
    </div>
  )
}

function MilestoneLine({ progress, onOpen }: {
  progress: Milestone
  onOpen: QuestionEvolutionCanvasProps['onOpenMilestone']
}) {
  const { running, sessionId } = progress
  const label = progress.label.replace(/^(\d+\/\d+) · /u, '第 $1 步 · ')
  const className = cn(
    'inline-flex max-w-full shrink-0 items-center gap-1 rounded-md px-1 text-[11px] text-muted-foreground',
    running && 'border border-dashed border-primary/40 bg-primary/5 text-foreground',
  )
  const content = (
    <>
      {running && (
        <span className="size-3 shrink-0 rounded-full border-2 border-current border-r-transparent motion-safe:animate-spin" aria-hidden="true" />
      )}
      <span className="truncate">{running && <span className="sr-only">运行中：</span>}{label}</span>
    </>
  )
  return onOpen && sessionId ? (
    <button
      type="button"
      data-slot="qc-milestone"
      className={cn(className, 'cursor-pointer hover:underline focus-visible:outline-2')}
      onClick={() => onOpen(sessionId)}
    >
      <span className="sr-only">返回执行会话：</span>
      {content}
    </button>
  ) : (
    <span data-slot="qc-milestone" role="status" className={className}>{content}</span>
  )
}

function NodeLabel({ node, transform }: {
  node: PositionedQuestion | PositionedObject
  transform: Pick<CanvasViewport, 'x' | 'y' | 'scale'>
}) {
  const ref = React.useRef<HTMLDivElement>(null)
  const title = 'question' in node ? node.question.title : node.object.title
  React.useLayoutEffect(() => {
    const label = ref.current
    const viewport = label?.parentElement
    if (!label || !viewport) return
    const position = () => {
      const x = transform.x + (node.x + node.w / 2) * transform.scale
      const y = transform.y + node.y * transform.scale
      const above = y - label.offsetHeight - 14
      const top = above >= 6 ? above : y + node.h * transform.scale + 6
      label.style.left = `${Math.round(Math.max(6, Math.min(x - label.offsetWidth / 2, viewport.clientWidth - label.offsetWidth - 6)))}px`
      label.style.top = `${Math.round(Math.max(6, Math.min(top, viewport.clientHeight - label.offsetHeight - 6)))}px`
    }
    position()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(position)
    observer.observe(viewport)
    observer.observe(label)
    return () => observer.disconnect()
  }, [node, transform])
  return <div ref={ref} data-slot="qc-node-label" aria-hidden="true"
    className="pointer-events-none absolute z-30 w-max rounded-lg border border-border bg-card px-2.5 py-1.5 text-center font-medium leading-snug wrap-anywhere text-foreground shadow-sm"
    style={{ fontSize: 12, maxWidth: 'min(22rem, 100% - 12px)' }}>{title}</div>
}

function QuestionNodeCard({
  pq,
  nodeEvents,
  lowZoom,
  milestones,
  onOpenMilestone,
  dimmed,
  onOpenDeepDive,
  onOpenDetail,
  onPromoteToActive,
}: {
  pq: PositionedQuestion
  nodeEvents: Pick<React.HTMLAttributes<HTMLElement>, 'onMouseEnter' | 'onMouseLeave' | 'onFocus' | 'onBlur'>
  lowZoom: boolean
  milestones: ReadonlyMap<string, Milestone> | undefined
  onOpenMilestone: QuestionEvolutionCanvasProps['onOpenMilestone']
  head: ReturnType<typeof getHeadQuestionVersion>
  stats: ReturnType<typeof computeQuestionHeadStats>
  dimmed: boolean
  onOpenDeepDive: () => void
  onOpenDetail: () => void
  onPromoteToActive?: () => void
}) {
  const q = pq.question
  const isHorizon = q.focusTier === 'horizon'
  const isSpark = q.focusTier === 'spark'
  const isShelved = q.focusTier === 'shelved'
  const hasHistory = q.versions.length > 1
  const tierAccent = isHorizon
    ? 'var(--qc-edge-horizon)'
    : isSpark
      ? 'var(--qc-edge-spark)'
      : isShelved
        ? 'var(--muted-foreground)'
        : 'var(--primary)'
  const categoryLabel = isHorizon ? '北极星' : isSpark ? '灵感' : isShelved ? '搁置' : '问题'

  return (
    <article
      {...nodeEvents}
      data-slot="qc-question-node"
      data-question-id={q.id}
      data-focus-tier={q.focusTier}
      data-qc-interactive="true"
      className="qc-question-card qc-beam-node group pointer-events-none absolute flex flex-col items-center text-center"
      style={{
        left: pq.x,
        top: pq.y,
        width: pq.w,
        opacity: dimmed ? 0.2 : isShelved ? 0.68 : 1,
      }}
    >
      {/* Floating hover quick action tucked unobtrusively above the icon tile */}
      <div className="pointer-events-none absolute -top-6 left-1/2 z-20 flex -translate-x-1/2 items-center gap-1 opacity-0 transition-opacity group-focus-within:pointer-events-auto group-focus-within:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100">
        {(isSpark || isShelved) && onPromoteToActive ? (
          <button
            type="button"
            data-slot={`qc-promote-${q.id}`}
            onClick={event => {
              event.stopPropagation()
              onPromoteToActive()
            }}
            className="cursor-pointer whitespace-nowrap rounded-full border border-border bg-card/95 px-2 py-0.5 text-[10px] font-medium text-foreground shadow-xs hover:bg-accent"
          >
            {isSpark ? '升格主线' : '恢复主线'}
          </button>
        ) : null}
        {q.focusTier === 'active' ? (
          <button
            type="button"
            data-slot={`qc-deepdive-btn-${q.id}`}
            onClick={event => {
              event.stopPropagation()
              onOpenDeepDive()
            }}
            title="打开三栏版本演进轨道"
            className="cursor-pointer whitespace-nowrap rounded-full border border-border bg-card/95 px-2 py-0.5 text-[10px] font-medium text-muted-foreground shadow-xs hover:bg-accent hover:text-foreground"
          >
            演进轨道
          </button>
        ) : null}
      </div>

      {/* Animated Beam 06 centered double-bordered squircle tile + 2 lines below */}
      <button
        type="button"
        onClick={onOpenDetail}
        title={lowZoom ? undefined : `${categoryLabel} · ${q.code} · ${q.title}`}
        className="w-fit max-w-full pointer-events-auto cursor-pointer flex flex-col items-center gap-2 rounded-2xl text-center focus-visible:outline-2 focus-visible:outline-offset-2"
      >
        <span
          className={cn(
            'qc-beam-tile pointer-events-auto relative inline-flex size-[58px] shrink-0 cursor-pointer items-center justify-center rounded-2xl border bg-card p-1.5',
            (isHorizon || isSpark) && 'border-dashed',
          )}
          style={{
            borderColor:
              q.focusTier === 'active'
                ? `color-mix(in oklab, ${tierAccent} 55%, var(--border))`
                : `color-mix(in oklab, ${tierAccent} 45%, var(--border))`,
          }}
        >
          <span
            className="qc-beam-tile-inner inline-flex size-full items-center justify-center rounded-xl"
            style={{
              backgroundColor: `color-mix(in oklab, ${tierAccent} 14%, transparent)`,
            }}
          >
            <QuestionTierGlyph tier={q.focusTier} size={23} />
          </span>
          {hasHistory && q.focusTier === 'active' ? (
            <span
              aria-hidden="true"
              title={`共 ${q.versions.length} 个认知版本`}
              className="absolute -top-1.5 -right-1.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full border border-border bg-background px-1 font-mono text-[9px] font-semibold text-muted-foreground"
            >
              v{q.currentVersion}
            </span>
          ) : null}
        </span>

        {/* Strictly 2 centered lines underneath: Line 1 = category · ID, Line 2 = concise title */}
        <span className="pointer-events-auto flex max-w-full min-w-0 cursor-pointer flex-col items-center gap-0.5 px-1">
          <h4 className="m-0 max-w-full truncate text-[12px] font-semibold leading-tight text-foreground">
            {categoryLabel} · {q.code}
          </h4>
          <span className="max-w-full truncate text-[11px] leading-tight text-muted-foreground">
            {q.title}
          </span>
        </span>
      </button>

      {milestones ? (
        <div className="pointer-events-auto mt-1 flex max-w-full justify-center gap-1 overflow-x-auto">
          {Array.from(milestones, ([id, progress]) => (
            <MilestoneLine key={id} progress={progress} onOpen={onOpenMilestone} />
          ))}
        </div>
      ) : null}
    </article>
  )
}

function GhostProposalRow({
  snapshot,
  proposal,
  onAcceptPrimary,
  onAcceptSpark,
  onPromoteActive,
  onReject,
}: {
  proposal: CanvasGhostProposal
  snapshot: QuestionCanvasSnapshot
  onAcceptPrimary: () => void
  onAcceptSpark: () => void
  onPromoteActive: () => void
  onReject: () => void
}) {
  // Resolve both endpoints in this proposal’s topic, even on the global overview.
  const clean = (text: string) => text.replace(/(?:prop-[\w-]+|[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})/giu, '上级待审问题')
  const questionLabel = (ref: unknown) => {
    if (typeof ref !== 'string' || !ref.trim()) return '上级待审问题'
    const parent = snapshot.proposals.find(p => p.topicId === proposal.topicId && p.kind === 'create_question' &&
      (p.id === ref || p.payload.code === ref))
    const question = snapshot.questions.find(q => q.topicId === proposal.topicId &&
      (q.id === ref || q.id === parent?.payload._acceptedQuestionId || q.code.toLowerCase() === ref.toLowerCase()))
    if (question) return clean([question.code, question.title].filter(Boolean).join(' · '))
    const code = typeof parent?.payload.code === 'string' ? parent.payload.code : ''
    const title = typeof parent?.payload.title === 'string' ? parent.payload.title : parent?.summary
    return clean([code, title].filter(Boolean).join(' · ') || '上级待审问题')
  }
  // Object creation uses the full confirmation card.
  if (proposal.kind === 'create_object') {
    const objectKind = String(proposal.payload.kind ?? '')
    const objectTitle = String(proposal.payload.title ?? proposal.summary)
    return (
      <div data-slot="qc-ghost-proposal" data-proposal-kind="create_object">
        <CanvasProposalCard
          kind="create-object"
          title={clean(objectTitle)}
          summary={clean(proposal.rationale)}
          highlights={[
            { label: '类型', value: CANVAS_OBJECT_LABELS[objectKind as CanvasObjectKind]?.labelZh ?? objectKind },
            { label: '级别', value: proposal.level },
          ]}
          state="pending"
          onAccept={onAcceptPrimary}
          onDismiss={onReject}
        />
      </div>
    )
  }

  const proposedTier =
    proposal.kind === 'create_question' &&
    (proposal.payload.focusTier === 'horizon' ||
      proposal.payload.focusTier === 'active' ||
      proposal.payload.focusTier === 'spark' ||
      proposal.payload.focusTier === 'shelved')
      ? proposal.payload.focusTier
      : 'active'

  const primaryLabel =
    proposal.kind === 'create_question'
      ? proposedTier === 'horizon'
        ? '采纳为北极星'
        : proposedTier === 'spark'
          ? '采纳为灵感种子'
          : '采纳为攻坚主线'
      : proposal.kind === 'link_questions'
        ? '采纳关系边'
        : proposal.kind === 'attach_object'
          ? '采纳挂载对象'
          : proposal.kind === 'revise_question'
            ? '采纳认知演进'
            : '采纳搁置'

  const relationTag =
    proposal.kind === 'link_questions' && typeof proposal.payload.relation === 'string'
      ? `${questionLabel(proposal.payload.fromQuestionId)} · ${QUESTION_RELATION_VISUALS[proposal.payload.relation as QuestionRelationKind]?.labelZh ?? proposal.payload.relation} · ${questionLabel(proposal.payload.toQuestionId)}`
      : proposal.kind === 'create_question' && typeof proposal.payload.fromQuestionId === 'string' && typeof proposal.payload.relation === 'string'
        ? `连自 ${questionLabel(proposal.payload.fromQuestionId)} · ${QUESTION_RELATION_VISUALS[proposal.payload.relation as QuestionRelationKind]?.labelZh ?? proposal.payload.relation}`
        : null

  return (
    <div data-slot="qc-ghost-proposal" data-proposal-kind={proposal.kind} className="flex flex-wrap items-center justify-between gap-2 text-xs">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="rounded-full bg-primary/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-foreground">
            小准提议 · {proposal.level}
          </span>
          {relationTag ? (
            <span className="rounded-full border border-border bg-muted/60 px-2 py-0.5 font-mono text-[10px] text-muted-foreground">
              {relationTag}
            </span>
          ) : null}
          <span className="truncate font-semibold text-foreground">{clean(proposal.summary)}</span>
        </div>
        <p className="mt-0.5 truncate text-[11px] text-muted-foreground">{clean(proposal.rationale)}</p>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {proposal.kind === 'create_question' && proposedTier === 'spark' ? (
          <>
            <button
              type="button"
              data-slot="qc-accept-spark"
              onClick={onAcceptSpark}
              className="cursor-pointer rounded-full bg-primary px-2.5 py-1 text-[11px] font-medium text-primary-foreground hover:opacity-90"
            >
              采纳为灵感种子
            </button>
            <button
              type="button"
              data-slot="qc-accept-active"
              onClick={onPromoteActive}
              className="cursor-pointer rounded-full border border-border bg-secondary px-2.5 py-1 text-[11px] font-medium text-secondary-foreground hover:bg-secondary/80"
            >
              升格为攻坚主线
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              data-slot="qc-accept-active"
              onClick={onAcceptPrimary}
              className="cursor-pointer rounded-full bg-primary px-2.5 py-1 text-[11px] font-medium text-primary-foreground hover:opacity-90"
            >
              {primaryLabel}
            </button>
            {proposal.kind === 'create_question' ? (
              <button
                type="button"
                data-slot="qc-accept-spark"
                onClick={onAcceptSpark}
                className="cursor-pointer rounded-full border border-border bg-secondary px-2.5 py-1 text-[11px] font-medium text-secondary-foreground hover:bg-secondary/80"
              >
                存为灵感种子
              </button>
            ) : null}
          </>
        )}
        <button
          type="button"
          data-slot="qc-reject-proposal"
          onClick={onReject}
          className="cursor-pointer rounded-full border border-border px-2.5 py-1 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          忽略
        </button>
      </div>
    </div>
  )
}

function EvolutionTrackOverlay({
  question,
  snapshot,
  onClose,
  onJumpQuestion,
  onOpenObject,
}: {
  question: ScientificQuestionNode
  snapshot: QuestionCanvasSnapshot
  onClose: () => void
  onJumpQuestion: (questionId: string) => void
  onOpenObject?: (object: CanvasObjectProjection) => void
}) {
  const qById = React.useMemo(() => new Map(snapshot.questions.map(q => [q.id, q])), [snapshot.questions])
  const objById = React.useMemo(() => new Map(snapshot.objects.map(o => [o.id, o])), [snapshot.objects])

  const myLinks = React.useMemo(
    () => snapshot.objectLinks.filter(l => l.questionId === question.id),
    [snapshot.objectLinks, question.id],
  )
  const upstreamLinks = myLinks.filter(l => l.relation === 'motivates' || l.relation === 'informs')
  const downstreamLinks = myLinks.filter(l => l.relation !== 'motivates' && l.relation !== 'informs')

  const incomingQEdges = snapshot.questionEdges.filter(e => e.toQuestionId === question.id)
  const outgoingQEdges = snapshot.questionEdges.filter(e => e.fromQuestionId === question.id)

  return (
    <div
      data-slot="qc-evolution-track"
      role="dialog"
      aria-label={`${question.code} 版本演进轨道`}
      className="absolute inset-0 z-30 flex flex-col bg-background/97 backdrop-blur-md"
    >
      <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <span className="rounded-md bg-primary/15 px-2 py-0.5 font-mono text-xs font-semibold text-foreground">
            {question.code}
          </span>
          <h3 className="truncate text-sm font-semibold text-foreground">{question.title}</h3>
          <span className="shrink-0 rounded-full border border-border px-2 py-0.5 font-mono text-[11px] text-muted-foreground">
            共 {question.versions.length} 个认知版本
          </span>
        </div>
        <button
          type="button"
          data-slot="qc-close-track"
          onClick={onClose}
          className="cursor-pointer rounded-full border border-border bg-secondary px-3 py-1 text-xs font-medium text-secondary-foreground hover:bg-secondary/80"
        >
          返回问题图谱
        </button>
      </header>

      {/* 3-Column Layout: Left ~21% | Center Evolution Spine ~58% | Right ~21% (fr units prevent right-edge clip!) */}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 overflow-y-auto p-4 lg:grid-cols-[minmax(200px,1fr)_minmax(0,2.75fr)_minmax(200px,1fr)]">
        {/* Left Column: Upstream Evidence & Incoming Question DAG Edges */}
        <aside className="space-y-4">
          <section className="space-y-2">
            <h4 className="text-xs font-semibold text-muted-foreground">上游依据对象</h4>
            {upstreamLinks.length === 0 ? (
              <p className="text-xs text-muted-foreground">暂无上游文献或基准数据。</p>
            ) : (
              <div className="space-y-2">
                {upstreamLinks.map(link => {
                  const obj = objById.get(link.objectId)
                  if (!obj) return null
                  return (
                    <button
                      key={link.id}
                      type="button"
                      onClick={() => onOpenObject?.(obj)}
                      className="flex w-full cursor-pointer items-center gap-2.5 rounded-xl border border-border/80 bg-card p-2 text-left hover:bg-accent/50"
                    >
                      <CanvasObjectGlyph kind={obj.kind} size={30} />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-medium text-foreground">{obj.title}</div>
                        <div className="text-[10px] text-muted-foreground">
                          v{link.questionVersion} · {OBJECT_RELATION_LABELS[link.relation]}
                        </div>
                      </div>
                    </button>
                  )
                })}
              </div>
            )}
          </section>

          <section className="space-y-2">
            <h4 className="text-xs font-semibold text-muted-foreground">前置 / 上游问题跳板</h4>
            {incomingQEdges.length === 0 ? (
              <p className="text-xs text-muted-foreground">无前置入边。</p>
            ) : (
              <div className="space-y-1.5">
                {incomingQEdges.map(edge => {
                  const fromQ = qById.get(edge.fromQuestionId)
                  const vis = QUESTION_RELATION_VISUALS[edge.relation]
                  return (
                    <button
                      key={edge.id}
                      type="button"
                      onClick={() => fromQ && onJumpQuestion(fromQ.id)}
                      className="w-full cursor-pointer rounded-xl border border-border bg-card p-2 text-left text-xs hover:bg-accent/50"
                    >
                      <div className="font-semibold" style={{ color: vis.strokeVar }}>
                        {vis.symbol} {vis.labelZh}
                      </div>
                      <div className="mt-0.5 truncate text-foreground">
                        {fromQ ? `${fromQ.code} · ${fromQ.title}` : edge.fromQuestionId}
                      </div>
                    </button>
                  )
                })}
              </div>
            )}
          </section>
        </aside>

        {/* Center Column (58%): Vertical Version Evolution Spine */}
        <section className="space-y-4 border-x border-border/60 px-4">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-semibold text-muted-foreground">
              核心认知演进主轨（自上而下 · 历史版本折叠为虚线胶囊）
            </h4>
          </div>

          <div className="relative space-y-4 pl-5">
            <span aria-hidden="true" className="absolute top-2 bottom-2 left-2 w-0.5 bg-border" />
            {question.versions.map(ver => {
              const isHead = ver.version === question.currentVersion
              return (
                <div
                  key={ver.version}
                  data-slot="qc-version-card"
                  data-version={ver.version}
                  className={cn(
                    'relative rounded-2xl border p-4',
                    isHead
                      ? 'border-primary/50 bg-card shadow-xs'
                      : 'border-dashed border-border bg-muted/35 opacity-85',
                  )}
                >
                  <span
                    aria-hidden="true"
                    className="absolute top-5 -left-[18px] size-2.5 rounded-full border-2 border-background"
                    style={{ backgroundColor: isHead ? 'var(--primary)' : 'var(--muted-foreground)' }}
                  />

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="rounded-md bg-secondary px-2 py-0.5 font-mono text-xs font-semibold text-secondary-foreground">
                        v{ver.version}
                      </span>
                      <span className="text-xs font-medium text-muted-foreground">
                        {isHead ? '当前活跃版本' : '历史认知版本（已迭代）'}
                      </span>
                    </div>
                  </div>

                  {ver.triggeredBy.length > 0 ? (
                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5 rounded-xl border border-border/75 bg-muted/40 px-2.5 py-2 text-[11px]">
                      <span className="font-semibold text-muted-foreground">由以下证据触发演进：</span>
                      {ver.triggeredBy.map(trig => {
                        const targetObj = objById.get(trig.objectId)
                        return (
                          <button
                            key={trig.objectId}
                            type="button"
                            onClick={() => targetObj && onOpenObject?.(targetObj)}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-border bg-background px-2 py-0.5 font-medium text-foreground hover:bg-accent"
                          >
                            <CanvasObjectGlyph kind={trig.objectKind} size={14} />
                            <span>{trig.objectTitle}</span>
                          </button>
                        )
                      })}
                    </div>
                  ) : null}

                  <div className="mt-3 grid grid-cols-1 gap-2 text-xs leading-relaxed sm:grid-cols-2">
                    <div className="rounded-lg bg-muted/25 p-2.5">
                      <div className="font-semibold text-muted-foreground">是什么</div>
                      <p className="mt-0.5 text-foreground">{ver.what}</p>
                      {ver.researchGoal && <p className="mt-1 text-foreground">研究目标：{ver.researchGoal}</p>}
                      {ver.researchSubject && <p className="mt-1 text-foreground">研究对象：{ver.researchSubject}</p>}
                    </div>
                    <div className="rounded-lg bg-muted/25 p-2.5">
                      <div className="font-semibold text-muted-foreground">为什么</div>
                      <p className="mt-0.5 text-foreground">{ver.why}</p>
                    </div>
                    <div className="rounded-lg bg-muted/25 p-2.5">
                      <div className="font-semibold text-muted-foreground">怎么验证</div>
                      <p className="mt-0.5 text-foreground">{ver.how}</p>
                    </div>
                    <div className="rounded-lg bg-muted/25 p-2.5">
                      <div className="font-semibold text-muted-foreground">当前进展</div>
                      <p className="mt-0.5 text-foreground">{ver.progress}</p>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </section>

        {/* Right Column: Downstream Validation/Deliverables & Outgoing Question DAG Jumps */}
        <aside className="space-y-4">
          <section className="space-y-2">
            <h4 className="text-xs font-semibold text-muted-foreground">下游验证与交付对象</h4>
            {downstreamLinks.length === 0 ? (
              <p className="text-xs text-muted-foreground">暂无挂载的实验、图表或交付物。</p>
            ) : (
              <div className="space-y-2">
                {downstreamLinks.map(link => {
                  const obj = objById.get(link.objectId)
                  if (!obj) return null
                  const validity = deriveEdgeValidity(link, question, obj)
                  return (
                    <button
                      key={link.id}
                      type="button"
                      onClick={() => onOpenObject?.(obj)}
                      className="flex w-full cursor-pointer items-center gap-2.5 rounded-xl border border-border/80 bg-card p-2 text-left hover:bg-accent/50"
                    >
                      <CanvasObjectGlyph kind={obj.kind} size={30} muted={validity === 'historical'} />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-medium text-foreground">{obj.title}</div>
                        <div className="flex items-center gap-1.5 text-[10px]">
                          <span className="font-mono text-muted-foreground">v{link.questionVersion}</span>
                          {validity === 'needs_retest' ? (
                            <span style={{ color: 'var(--qc-state-warn)' }} className="font-semibold">
                              需复测 !
                            </span>
                          ) : (
                            <span className="text-muted-foreground">{OBJECT_RELATION_LABELS[link.relation]}</span>
                          )}
                        </div>
                      </div>
                    </button>
                  )
                })}
              </div>
            )}
          </section>

          <section className="space-y-2">
            <h4 className="text-xs font-semibold text-muted-foreground">下游 / 衍生问题跳板</h4>
            {outgoingQEdges.length === 0 ? (
              <p className="text-xs text-muted-foreground">无衍生出边。</p>
            ) : (
              <div className="space-y-1.5">
                {outgoingQEdges.map(edge => {
                  const toQ = qById.get(edge.toQuestionId)
                  const vis = QUESTION_RELATION_VISUALS[edge.relation]
                  return (
                    <button
                      key={edge.id}
                      type="button"
                      onClick={() => toQ && onJumpQuestion(toQ.id)}
                      className="w-full cursor-pointer rounded-xl border border-border bg-card p-2 text-left text-xs hover:bg-accent/50"
                    >
                      <div className="font-semibold" style={{ color: vis.strokeVar }}>
                        {vis.symbol} {vis.labelZh}
                      </div>
                      <div className="mt-0.5 truncate text-foreground">
                        {toQ ? `${toQ.code} · ${toQ.title}` : edge.toQuestionId}
                      </div>
                    </button>
                  )
                })}
              </div>
            )}
          </section>
        </aside>
      </div>
    </div>
  )
}
