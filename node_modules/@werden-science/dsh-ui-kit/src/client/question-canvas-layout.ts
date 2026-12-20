import {
  CANVAS_OBJECT_LABELS,
  deriveObjectValidity,
  type CanvasObjectProjection,
  type QuestionCanvasSnapshot,
  type QuestionTopologyEdge,
  type ScientificQuestionNode,
} from './question-canvas-types.ts'

/**
 * Two layouts over one snapshot, both pure and DOM-free:
 * - `rows`  条目链表: one question per row; its Objects form a chain on the left
 *   (upstream) and on the right (validation, then deliverables). Question relations run
 *   in fixed lanes beside the question column, so they never cross an Object node.
 * - `graph` 图谱: questions only, layered by 拔高 / 细分, with blockers on the left of
 *   their target, 权衡 / 竞争 side by side, sparks on the right and shelved at the bottom.
 */
export type CanvasDisplayMode = 'rows' | 'graph'

/** The viewport is already sized by the split pane. Reserve only overlays inside it. */
export function computeFitTransform(viewportWidth: number, viewportHeight: number,
  bounds: { x?: number; y?: number; width: number; height: number },
  insets: { left?: number; right?: number; top?: number; bottom?: number } = {}) {
  const { left = 0, right = 0, top = 0, bottom = 0 } = insets
  const width = Math.max(1, viewportWidth - left - right)
  const height = Math.max(1, viewportHeight - top - bottom)
  // A very large graph can require less than the manual zoom floor to fit.
  const scale = Math.min(1, width / Math.max(1, bounds.width), height / Math.max(1, bounds.height))
  return {
    scale,
    x: left + (width - bounds.width * scale) / 2 - (bounds.x ?? 0) * scale,
    y: top + (height - bounds.height * scale) / 2 - (bounds.y ?? 0) * scale,
  }
}

export interface RectBox {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

export interface PositionedQuestion extends RectBox {
  readonly question: ScientificQuestionNode
}

export interface PositionedObject extends RectBox {
  readonly object: CanvasObjectProjection
  readonly questionId: string
  readonly side: 'left' | 'right'
}

/** Tail of a chain that does not fit: `+k` more Objects behind this chip. */
export interface OverflowChip extends RectBox {
  readonly id: string
  readonly questionId: string
  readonly count: number
}

export interface RoutedQuestionEdge {
  readonly edge: QuestionTopologyEdge
  readonly d: string
  readonly labelX: number
  readonly labelY: number
}

export interface ChainConnector {
  readonly id: string
  readonly d: string
  readonly colorVar?: string | undefined
  readonly questionId?: string | undefined
  readonly objectId?: string | undefined
  readonly summary?: string | undefined
  readonly labelX?: number | undefined
  readonly labelY?: number | undefined
  readonly approxLength?: number | undefined
}

/** An Object-to-Object relation, used to order chains and project cross-object derivation links. */
export interface ObjectEdgeHint {
  readonly fromObjectId: string
  readonly toObjectId: string
  readonly relation?: string | undefined
}

export interface RoutedObjectEdge {
  readonly id: string
  readonly fromObjectId: string
  readonly toObjectId: string
  readonly relation?: string | undefined
  readonly d: string
  readonly labelX: number
  readonly labelY: number
}

export interface QuestionCanvasLayout {
  readonly width: number
  readonly height: number
  readonly questions: readonly PositionedQuestion[]
  readonly objects: readonly PositionedObject[]
  readonly overflowChips: readonly OverflowChip[]
  readonly chainEdges: readonly ChainConnector[]
  readonly objectRelationEdges: readonly RoutedObjectEdge[]
  readonly questionEdges: readonly RoutedQuestionEdge[]
  readonly orphanObjects: readonly CanvasObjectProjection[]
}

const ROW = { H: 88, GAP: 28, W: 380, PAD: 48, TOP: 40, GUTTER: 96 } as const
const NODE = { W: 160, H: 64, GAP: 26, MAX: 3, CHIP_W: 40, CHIP_H: 28 } as const
const GRAPH = { W: 168, H: 100, TILE: 58, DX: 224, DY: 164, PAD: 84 } as const
const GRAPH_OBJ = { W: 148, H: 94, TILE: 54, GAP: 24, TOP_GAP: 36, MAX: 5, CHIP_W: 36, CHIP_H: 28, ROW_GAP: 68 } as const
const PITCH = ROW.H + ROW.GAP
const KIND_ORDER = ['survey', 'dataset', 'idea', 'experiment', 'proof', 'figure', 'manuscript', 'deck', 'patent'] as const
const LANE: Readonly<Record<string, number>> = { decomposes: -18, blocks: -62, generalizes: 18, competes: 38, trades_off: 38, sparks: 62 }

/** Keep edge semantic pills from landing on the exact same coordinates. */
function separateEdgePills(edges: RoutedQuestionEdge[], minDx = 32, minDy = 26): RoutedQuestionEdge[] {
  const placed: { x: number; y: number }[] = []
  return edges.map(edge => {
    let x = edge.labelX
    let y = edge.labelY
    for (let step = 0; step < 8; step += 1) {
      const clash = placed.some(p => Math.abs(p.x - x) < minDx && Math.abs(p.y - y) < minDy)
      if (!clash) break
      const dir = step % 2 === 0 ? 1 : -1
      const dist = Math.ceil((step + 1) / 2) * minDy
      y = edge.labelY + dir * dist
    }
    placed.push({ x, y })
    return x === edge.labelX && y === edge.labelY ? edge : { ...edge, labelX: x, labelY: y }
  })
}

/** Route explicit Object-to-Object derivation edges cleanly along outer margins without crossing cards or question edges. */
function routeObjectRelationEdges(
  objects: readonly PositionedObject[],
  objectEdges: readonly ObjectEdgeHint[],
  mode: CanvasDisplayMode = 'rows',
): RoutedObjectEdge[] {
  if (!objectEdges.length || !objects.length) return []
  const posByObjectId = new Map<string, PositionedObject>()
  for (const po of objects) {
    if (!posByObjectId.has(po.object.objectId)) posByObjectId.set(po.object.objectId, po)
  }
  const seen = new Set<string>()
  const routed: RoutedObjectEdge[] = []
  let lane = 0
  for (const edge of objectEdges) {
    if (edge.fromObjectId === edge.toObjectId) continue
    const key = `${edge.fromObjectId}->${edge.toObjectId}:${edge.relation ?? ''}`
    if (seen.has(key)) continue
    seen.add(key)
    const a = posByObjectId.get(edge.fromObjectId)
    const b = posByObjectId.get(edge.toObjectId)
    if (!a || !b) continue
    const ay = mode === 'graph' ? a.y + GRAPH_OBJ.TILE / 2 : a.y + a.h / 2
    const by = mode === 'graph' ? b.y + GRAPH_OBJ.TILE / 2 : b.y + b.h / 2
    let d: string
    let labelX: number
    let labelY: number
    if (a.questionId === b.questionId && Math.abs(ay - by) < 8) {
      // Same horizontal chain: arch gently below both nodes so it never collides with the chain stem.
      const ax = a.x + a.w / 2
      const bx = b.x + b.w / 2
      const dip = Math.max(a.y + a.h, b.y + b.h) + 16 + lane * 10
      d = `M${ax} ${a.y + a.h} Q${(ax + bx) / 2} ${dip} ${bx} ${b.y + b.h}`
      labelX = (ax + bx) / 2
      labelY = (a.y + a.h + dip) / 2
    } else if (mode === 'graph') {
      // Anchor to the centered squircle icon tiles and keep a dedicated outer lane clear of question-edge medallions.
      const tileHalf = GRAPH_OBJ.TILE / 2
      const ax = a.x + a.w / 2 - tileHalf - 4
      const bx = b.x + b.w / 2 - tileHalf - 4
      const corridorX = Math.max(16, Math.min(a.x, b.x) - 52 - (lane % 4) * 14)
      d = elbow([[ax, ay], [corridorX, ay], [corridorX, by], [bx, by]], 12)
      labelX = corridorX
      labelY = (ay + by) / 2
    } else {
      // Cross-row/cross-question object link: route along the left outer margin of the pair.
      const corridorX = Math.max(12, Math.min(a.x, b.x) - 22 - (lane % 4) * 12)
      d = elbow([[a.x, ay], [corridorX, ay], [corridorX, by], [b.x, by]], 10)
      labelX = corridorX
      labelY = (ay + by) / 2
    }
    lane += 1
    routed.push({
      id: `obj-edge:${key}`,
      fromObjectId: edge.fromObjectId,
      toObjectId: edge.toObjectId,
      ...(edge.relation ? { relation: edge.relation } : {}),
      d,
      labelX,
      labelY,
    })
  }
  return routed
}

function elbow(points: readonly (readonly [number, number])[], radius: number): string {
  let d = `M${points[0]![0]} ${points[0]![1]}`
  for (let i = 1; i < points.length - 1; i += 1) {
    const [x0, y0] = points[i - 1]!
    const [x1, y1] = points[i]!
    const [x2, y2] = points[i + 1]!
    const l1 = Math.hypot(x1 - x0, y1 - y0)
    const l2 = Math.hypot(x2 - x1, y2 - y1)
    if (!l1 || !l2) continue
    const r = Math.min(radius, l1 / 2, l2 / 2)
    d += ` L${x1 - ((x1 - x0) / l1) * r} ${y1 - ((y1 - y0) / l1) * r} Q${x1} ${y1} ${x1 + ((x2 - x1) / l2) * r} ${y1 + ((y2 - y1) / l2) * r}`
  }
  const last = points[points.length - 1]!
  return `${d} L${last[0]} ${last[1]}`
}

/** Questions top to bottom: horizon, active in decomposition order (blockers before their target), spark, shelved. */
function rowOrder(snapshot: QuestionCanvasSnapshot): readonly ScientificQuestionNode[] {
  const byId = new Map(snapshot.questions.map(q => [q.id, q]))
  const pick = (tier: ScientificQuestionNode['focusTier']) => snapshot.questions.filter(q => q.focusTier === tier)
  const kids = new Map<string, string[]>()
  const hasParent = new Set<string>()
  for (const edge of snapshot.questionEdges) {
    if (edge.relation !== 'decomposes') continue
    const list = kids.get(edge.fromQuestionId) ?? []
    list.push(edge.toQuestionId)
    kids.set(edge.fromQuestionId, list)
    hasParent.add(edge.toQuestionId)
  }
  const seen = new Set<string>()
  const active: ScientificQuestionNode[] = []
  const walk = (q: ScientificQuestionNode) => {
    if (seen.has(q.id)) return
    seen.add(q.id)
    active.push(q)
    for (const childId of kids.get(q.id) ?? []) {
      const child = byId.get(childId)
      if (child && child.focusTier === 'active') walk(child)
    }
  }
  for (const q of pick('active')) if (!hasParent.has(q.id)) walk(q)
  for (const q of pick('active')) if (!seen.has(q.id)) walk(q)
  for (const edge of snapshot.questionEdges) {
    if (edge.relation !== 'blocks') continue
    const from = active.findIndex(q => q.id === edge.fromQuestionId)
    const to = active.findIndex(q => q.id === edge.toQuestionId)
    if (from >= 0 && to >= 0 && from > to) {
      const [blocker] = active.splice(from, 1)
      active.splice(active.findIndex(q => q.id === edge.toQuestionId), 0, blocker!)
    }
  }
  return [...pick('horizon'), ...active, ...pick('spark'), ...pick('shelved')]
}

/** Stable topological order along Object relations; kind order, then the newest link, breaks ties. */
function orderChain(
  ids: readonly string[],
  kindOf: (id: string) => string,
  edges: readonly ObjectEdgeHint[],
  priorityOf: (id: string) => number = () => 0,
): readonly string[] {
  const inChain = new Set(ids)
  const indegree = new Map(ids.map(id => [id, 0]))
  const outgoing = new Map<string, string[]>()
  for (const edge of edges) {
    if (edge.fromObjectId === edge.toObjectId || !inChain.has(edge.fromObjectId) || !inChain.has(edge.toObjectId)) continue
    const list = outgoing.get(edge.fromObjectId) ?? []
    list.push(edge.toObjectId)
    outgoing.set(edge.fromObjectId, list)
    indegree.set(edge.toObjectId, (indegree.get(edge.toObjectId) ?? 0) + 1)
  }
  const rank = (id: string) => {
    const index = KIND_ORDER.indexOf(kindOf(id) as (typeof KIND_ORDER)[number])
    return index < 0 ? KIND_ORDER.length : index
  }
  const compare = (a: string, b: string) => rank(a) - rank(b) || priorityOf(b) - priorityOf(a) || a.localeCompare(b)
  const ready = ids.filter(id => indegree.get(id) === 0).sort(compare)
  const ordered: string[] = []
  while (ready.length > 0) {
    const id = ready.shift()!
    ordered.push(id)
    for (const next of outgoing.get(id) ?? []) {
      indegree.set(next, (indegree.get(next) ?? 0) - 1)
      if (indegree.get(next) === 0) {
        ready.push(next)
        ready.sort(compare)
      }
    }
  }
  // A relation cycle among these Objects must not drop any of them.
  if (ordered.length < ids.length) ordered.push(...ids.filter(id => !ordered.includes(id)).sort(compare))
  return ordered
}

function layoutRows(snapshot: QuestionCanvasSnapshot, objectEdges: readonly ObjectEdgeHint[]): QuestionCanvasLayout {
  const questionById = new Map(snapshot.questions.map(q => [q.id, q]))
  const objectById = new Map(snapshot.objects.map(o => [o.id, o]))
  const order = rowOrder(snapshot)
  const kindOf = (id: string) => objectById.get(id)?.kind ?? ''
  const chains = new Map<string, { left: readonly string[]; right: readonly string[] }>()
  let leftSlots = 0
  let rightSlots = 0
  let leftOverflow = false
  let rightOverflow = false
  for (const q of order) {
    const ids = [...new Set(snapshot.objectLinks.filter(l => l.questionId === q.id && objectById.has(l.objectId)).map(l => l.objectId))]
    // Same-kind Objects: the link bound to the newest question version, then the newest link, sits nearest.
    const priority = new Map<string, number>()
    for (const link of snapshot.objectLinks) {
      if (link.questionId !== q.id) continue
      priority.set(link.objectId, Math.max(priority.get(link.objectId) ?? 0, link.questionVersion * 1e15 + link.createdAt))
    }
    const newest = (id: string) => priority.get(id) ?? 0
    const left = orderChain(ids.filter(id => CANVAS_OBJECT_LABELS[objectById.get(id)!.kind].roleGroup === 'upstream'), kindOf, objectEdges, newest)
    const right = orderChain(ids.filter(id => CANVAS_OBJECT_LABELS[objectById.get(id)!.kind].roleGroup !== 'upstream'), kindOf, objectEdges, newest)
    chains.set(q.id, { left, right })
    leftSlots = Math.max(leftSlots, Math.min(left.length, NODE.MAX))
    rightSlots = Math.max(rightSlots, Math.min(right.length, NODE.MAX))
    leftOverflow = leftOverflow || left.length > NODE.MAX
    rightOverflow = rightOverflow || right.length > NODE.MAX
  }
  const sideWidth = (slots: number, overflow: boolean) =>
    slots === 0 ? 0 : slots * NODE.W + (slots - 1) * NODE.GAP + (overflow ? NODE.GAP + NODE.CHIP_W : 0)
  const questionX = ROW.PAD + sideWidth(leftSlots, leftOverflow) + ROW.GUTTER

  const questions: PositionedQuestion[] = []
  const objects: PositionedObject[] = []
  const overflowChips: OverflowChip[] = []
  const chainEdges: ChainConnector[] = []
  const yOf = new Map<string, number>()
  order.forEach((q, index) => {
    const y = ROW.TOP + index * PITCH
    const cy = y + ROW.H / 2
    yOf.set(q.id, y)
    questions.push({ question: q, x: questionX, y, w: ROW.W, h: ROW.H })
    const chain = chains.get(q.id)!
    for (const side of ['left', 'right'] as const) {
      // Left reads toward the question, so the most downstream Object sits nearest to it.
      const ids = side === 'left' ? [...chain.left].reverse() : chain.right
      const shown = ids.slice(0, NODE.MAX)
      shown.forEach((id, j) => {
        const x = side === 'left'
          ? questionX - ROW.GUTTER - NODE.W - j * (NODE.W + NODE.GAP)
          : questionX + ROW.W + ROW.GUTTER + j * (NODE.W + NODE.GAP)
        objects.push({ object: objectById.get(id)!, questionId: q.id, side, x, y: cy - NODE.H / 2, w: NODE.W, h: NODE.H })
        const from = side === 'left' ? x + NODE.W : j === 0 ? questionX + ROW.W : x - NODE.GAP
        const to = side === 'left' ? (j === 0 ? questionX : x + NODE.W + NODE.GAP) : x
        chainEdges.push({ id: `${q.id}:${side}:${j}`, d: `M${from} ${cy} L${to} ${cy}` })
      })
      const hidden = ids.length - shown.length
      if (hidden > 0) {
        const x = side === 'left'
          ? questionX - ROW.GUTTER - NODE.MAX * (NODE.W + NODE.GAP) - NODE.CHIP_W
          : questionX + ROW.W + ROW.GUTTER + NODE.MAX * (NODE.W + NODE.GAP)
        overflowChips.push({ id: `${q.id}:${side}`, questionId: q.id, count: hidden, x, y: cy - NODE.CHIP_H / 2, w: NODE.CHIP_W, h: NODE.CHIP_H })
        const from = side === 'left' ? x + NODE.CHIP_W : x - NODE.GAP
        const to = side === 'left' ? x + NODE.CHIP_W + NODE.GAP : x
        chainEdges.push({ id: `${q.id}:${side}:chip`, d: `M${from} ${cy} L${to} ${cy}` })
      }
    }
  })

  // Question relations stay in fixed lanes beside the question column.
  const questionEdges: RoutedQuestionEdge[] = []
  const laneCount = new Map<string, number>()
  for (const edge of snapshot.questionEdges) {
    const ya = yOf.get(edge.fromQuestionId)
    const yb = yOf.get(edge.toQuestionId)
    if (ya === undefined || yb === undefined) continue
    const ca = ya + ROW.H / 2
    const cb = yb + ROW.H / 2
    const base = LANE[edge.relation] ?? 16
    const seen = (laneCount.get(edge.relation) ?? 0) + 1
    laneCount.set(edge.relation, seen)
    const offset = base + ((seen - 1) % 3) * (base < 0 ? -12 : 12)
    const left = offset < 0
    const laneX = left ? questionX + offset : questionX + ROW.W + offset
    const edgeX = left ? questionX : questionX + ROW.W
    questionEdges.push({
      edge,
      d: elbow([[edgeX, ca], [laneX, ca], [laneX, cb], [edgeX, cb]], 8),
      labelX: laneX,
      labelY: (ca + cb) / 2,
    })
  }

  return {
    width: questionX + ROW.W + ROW.GUTTER + sideWidth(rightSlots, rightOverflow) + ROW.PAD,
    height: ROW.TOP + order.length * PITCH - ROW.GAP + ROW.PAD,
    questions,
    objects,
    overflowChips,
    chainEdges,
    objectRelationEdges: routeObjectRelationEdges(objects, objectEdges, 'rows'),
    questionEdges: separateEdgePills(questionEdges),
    orphanObjects: snapshot.objects.filter(o => deriveObjectValidity(o, snapshot.objectLinks, questionById) === 'orphan'),
  }
}

function layoutGraph(snapshot: QuestionCanvasSnapshot, objectEdges: readonly ObjectEdgeHint[]): QuestionCanvasLayout {
  const byId = new Map(snapshot.questions.map(q => [q.id, q]))
  const objectById = new Map(snapshot.objects.map(o => [o.id, o]))
  const kindOf = (id: string) => objectById.get(id)?.kind ?? ''
  const mountedByQuestion = new Map<string, readonly string[]>()
  for (const q of snapshot.questions) {
    const ids = [...new Set(snapshot.objectLinks.filter(l => l.questionId === q.id && objectById.has(l.objectId)).map(l => l.objectId))]
    if (!ids.length) continue
    const priority = new Map<string, number>()
    for (const link of snapshot.objectLinks) {
      if (link.questionId !== q.id) continue
      priority.set(link.objectId, Math.max(priority.get(link.objectId) ?? 0, link.questionVersion * 1e15 + link.createdAt))
    }
    mountedByQuestion.set(q.id, orderChain(ids, kindOf, objectEdges, id => priority.get(id) ?? 0))
  }

  const parents = new Map<string, string[]>()
  const addParent = (child: string, parent: string) => {
    const list = parents.get(child) ?? []
    list.push(parent)
    parents.set(child, list)
  }
  for (const edge of snapshot.questionEdges) {
    if (edge.relation === 'decomposes') addParent(edge.toQuestionId, edge.fromQuestionId)
    if (edge.relation === 'generalizes') addParent(edge.fromQuestionId, edge.toQuestionId)
  }
  const layer = new Map<string, number>()
  const guard = new Set<string>()
  const depth = (q: ScientificQuestionNode): number => {
    const known = layer.get(q.id)
    if (known !== undefined) return known
    if (guard.has(q.id)) return 1
    guard.add(q.id)
    let value = q.focusTier === 'horizon' ? 0 : 1
    for (const parentId of parents.get(q.id) ?? []) {
      const parent = byId.get(parentId)
      if (parent) value = Math.max(value, depth(parent) + 1)
    }
    layer.set(q.id, value)
    return value
  }
  for (const q of snapshot.questions) depth(q)
  let maxLayer = Math.max(0, ...layer.values())
  for (const q of snapshot.questions) if (q.focusTier === 'shelved') layer.set(q.id, ++maxLayer)

  const placed = new Map<string, { x: number; level: number }>()
  for (let level = 0; level <= maxLayer; level += 1) {
    const list = snapshot.questions.filter(q => layer.get(q.id) === level)
    const wanted = (q: ScientificQuestionNode) => {
      const xs = (parents.get(q.id) ?? []).map(id => placed.get(id)?.x).filter((x): x is number => x !== undefined)
      return xs.length > 0 ? xs.reduce((sum, x) => sum + x, 0) / xs.length : null
    }
    list.sort((a, b) => {
      const wa = wanted(a)
      const wb = wanted(b)
      if (wa !== null && wb !== null && wa !== wb) return wa - wb
      if (wa !== null && wb === null) return -1
      if (wa === null && wb !== null) return 1
      return a.code.localeCompare(b.code)
    })
    let previous = -Infinity
    for (const q of list) {
      const want = wanted(q)
      const x = Math.max(want === null ? (previous === -Infinity ? 0 : previous + GRAPH.DX) : want, previous + GRAPH.DX)
      placed.set(q.id, { x, level })
      previous = x
    }
  }
  // Keep blockers immediately left of their target and sparks immediately right of their source,
  // avoiding splitting a connected pair across unrelated siblings on the same row.
  for (const edge of snapshot.questionEdges) {
    const from = placed.get(edge.fromQuestionId)
    const to = placed.get(edge.toQuestionId)
    if (!from || !to) continue
    if (edge.relation === 'blocks') placed.set(edge.fromQuestionId, { x: to.x - 1, level: to.level })
    if (edge.relation === 'sparks') placed.set(edge.toQuestionId, { x: from.x + 1, level: from.level })
  }
  const rows = new Map<number, { id: string; x: number }[]>()
  for (const [id, p] of placed) {
    const row = rows.get(p.level) ?? []
    row.push({ id, x: p.x })
    rows.set(p.level, row)
  }
  const fanExtent = (questionId: string) => {
    const total = mountedByQuestion.get(questionId)?.length ?? 0
    const shownCount = Math.min(total, GRAPH_OBJ.MAX)
    if (shownCount === 0) return { leftOverhang: 0, rightOverhang: 0 }
    const fanW = shownCount * GRAPH_OBJ.W + (shownCount - 1) * GRAPH_OBJ.GAP
    const overflowExtra = total > GRAPH_OBJ.MAX ? GRAPH_OBJ.CHIP_W + 14 : 0
    const halfExtra = Math.max(0, (fanW - GRAPH.W) / 2)
    return {
      leftOverhang: halfExtra,
      rightOverhang: halfExtra + overflowExtra,
    }
  }
  for (const row of rows.values()) {
    row.sort((a, b) => a.x - b.x)
    for (let i = 1; i < row.length; i += 1) {
      const prevExt = fanExtent(row[i - 1]!.id)
      const currExt = fanExtent(row[i]!.id)
      const minStep = GRAPH.W + 52 + prevExt.rightOverhang + currExt.leftOverhang
      const step = Math.max(GRAPH.DX, minStep)
      if (row[i]!.x < row[i - 1]!.x + step) row[i]!.x = row[i - 1]!.x + step
    }
    for (const item of row) placed.set(item.id, { x: item.x, level: placed.get(item.id)!.level })
  }
  const levels = [...rows.keys()].sort((a, b) => a - b)
  const levelY = new Map<number, number>()
  let cursorY = 0
  for (const level of levels) {
    levelY.set(level, cursorY)
    const row = rows.get(level) ?? []
    const hasMounted = row.some(item => (mountedByQuestion.get(item.id)?.length ?? 0) > 0)
    cursorY += hasMounted ? GRAPH.H + GRAPH_OBJ.TOP_GAP + GRAPH_OBJ.H + GRAPH_OBJ.ROW_GAP : GRAPH.DY
  }

  const minLeft = Math.min(
    0,
    ...[...placed.entries()].map(([id, p]) => p.x - fanExtent(id).leftOverhang),
  )
  const at = (id: string) => {
    const p = placed.get(id)!
    return { x: p.x - minLeft + GRAPH.PAD, y: (levelY.get(p.level) ?? 0) + GRAPH.PAD }
  }
  const questions: PositionedQuestion[] = []
  const objects: PositionedObject[] = []
  const overflowChips: OverflowChip[] = []
  const chainEdges: ChainConnector[] = []
  for (const q of snapshot.questions) {
    const p = at(q.id)
    questions.push({ question: q, x: p.x, y: p.y, w: GRAPH.W, h: GRAPH.H })
    const ids = mountedByQuestion.get(q.id) ?? []
    const shown = ids.slice(0, GRAPH_OBJ.MAX)
    if (shown.length > 0) {
      const fanW = shown.length * GRAPH_OBJ.W + (shown.length - 1) * GRAPH_OBJ.GAP
      const startX = p.x + (GRAPH.W - fanW) / 2
      const qcx = p.x + GRAPH.W / 2
      const qb = p.y + GRAPH.H
      const objY = qb + GRAPH_OBJ.TOP_GAP
      const midY = qb + GRAPH_OBJ.TOP_GAP * 0.55
      shown.forEach((id, j) => {
        const obj = objectById.get(id)!
        const objX = startX + j * (GRAPH_OBJ.W + GRAPH_OBJ.GAP)
        objects.push({
          object: obj,
          questionId: q.id,
          side: j === 0 ? 'left' : 'right',
          x: objX,
          y: objY,
          w: GRAPH_OBJ.W,
          h: GRAPH_OBJ.H,
        })
        const ocx = objX + GRAPH_OBJ.W / 2
        const linkSummary = snapshot.objectLinks.find(
          l => l.questionId === q.id && l.objectId === obj.id,
        )?.summary
        const approxLength = Math.hypot(ocx - qcx, objY - (qb + 4))
        // Smooth Shadcn Animated Beam cubic Bezier fan-out from below question caption into top center of object tile
        chainEdges.push({
          id: `${q.id}:graph:${j}`,
          d: `M${qcx} ${qb + 4} C${qcx} ${midY}, ${ocx} ${midY}, ${ocx} ${objY}`,
          colorVar: CANVAS_OBJECT_LABELS[obj.kind].colorVar,
          questionId: q.id,
          objectId: obj.objectId,
          ...(linkSummary ? { summary: linkSummary } : {}),
          labelX: (qcx + ocx) / 2,
          labelY: (qb + 4 + objY) / 2,
          approxLength,
        })
      })
      const hidden = ids.length - shown.length
      if (hidden > 0) {
        const lastRight = startX + fanW
        const chipX = lastRight + 10
        const chipY = objY + (GRAPH_OBJ.H - GRAPH_OBJ.CHIP_H) / 2
        overflowChips.push({ id: `${q.id}:graph:chip`, questionId: q.id, count: hidden, x: chipX, y: chipY, w: GRAPH_OBJ.CHIP_W, h: GRAPH_OBJ.CHIP_H })
        chainEdges.push({ id: `${q.id}:graph:chip`, d: `M${lastRight} ${chipY + GRAPH_OBJ.CHIP_H / 2} L${chipX} ${chipY + GRAPH_OBJ.CHIP_H / 2}` })
      }
    }
  }
  const boxes = [
    ...questions.map(q => ({ id: q.question.id, x: q.x, y: q.y, w: q.w, h: q.h })),
    ...objects.map(o => ({ id: `${o.questionId}:${o.object.id}`, x: o.x, y: o.y, w: o.w, h: o.h })),
    ...overflowChips.map(c => ({ id: c.id, x: c.x, y: c.y, w: c.w, h: c.h })),
  ]
  const questionEdges: RoutedQuestionEdge[] = []
  let horizDetours = 0
  for (const edge of snapshot.questionEdges) {
    if (!placed.has(edge.fromQuestionId) || !placed.has(edge.toQuestionId)) continue
    const a = at(edge.fromQuestionId)
    const b = at(edge.toQuestionId)
    let d: string
    let labelX = (a.x + b.x) / 2 + GRAPH.W / 2
    let labelY = (a.y + b.y) / 2 + GRAPH.H / 2
    if (edge.relation === 'decomposes' || edge.relation === 'generalizes') {
      const down = b.y > a.y
      const start: [number, number] = [a.x + GRAPH.W / 2, down ? a.y + GRAPH.H + 4 : a.y]
      const end: [number, number] = [b.x + GRAPH.W / 2, down ? b.y : b.y + GRAPH.H + 4]
      const dir = down ? 1 : -1
      const y1 = start[1] + dir * 18
      const y2 = end[1] - dir * 20
      const top = Math.min(y1, y2)
      const bottom = Math.max(y1, y2)
      const blocked = (x: number) =>
        boxes.some(box => box.id !== edge.fromQuestionId && box.id !== edge.toQuestionId && x > box.x - 10 && x < box.x + box.w + 10 && box.y + box.h + 10 > top && box.y - 10 < bottom)
      let corridor: number | null = null
      if (blocked(start[0])) {
        for (let offset = 20; offset <= 320 && corridor === null; offset += 10) {
          for (const side of [-1, 1]) {
            if (!blocked(start[0] + side * offset)) {
              corridor = start[0] + side * offset
              break
            }
          }
        }
      }
      if (corridor === null) {
        const mid = (start[1] + end[1]) / 2
        d = `M${start[0]} ${start[1]} C${start[0]} ${mid}, ${end[0]} ${mid}, ${end[0]} ${end[1]}`
        labelY = mid
      } else {
        d = elbow([start, [start[0], y1], [corridor, y1], [corridor, y2], [end[0], y2], end], 12)
        labelX = corridor
        labelY = top + (bottom - top) * 0.25
      }
    } else {
      const rightward = b.x >= a.x
      const tileHalf = GRAPH.TILE / 2
      const tileCenterY = GRAPH.TILE / 2
      // Anchor horizontal beams directly to the centered squircle icon tiles (Animated Beam 06 style)
      const start: [number, number] = [
        a.x + GRAPH.W / 2 + (rightward ? tileHalf + 4 : -(tileHalf + 4)),
        a.y + tileCenterY,
      ]
      const end: [number, number] = [
        b.x + GRAPH.W / 2 + (rightward ? -(tileHalf + 4) : tileHalf + 4),
        b.y + tileCenterY,
      ]
      const minEdgeX = Math.min(start[0], end[0])
      const maxEdgeX = Math.max(start[0], end[0])
      const minEdgeY = Math.min(start[1], end[1])
      const maxEdgeY = Math.max(start[1], end[1])
      const crossesBox = boxes.some(
        box =>
          box.id !== edge.fromQuestionId &&
          box.id !== edge.toQuestionId &&
          box.x + box.w > minEdgeX + 6 &&
          box.x < maxEdgeX - 6 &&
          box.y < maxEdgeY + 12 &&
          box.y + box.h > minEdgeY - 12,
      )
      if (crossesBox) {
        horizDetours += 1
        const laneY = Math.min(a.y, b.y) - 24 - (horizDetours - 1) * 22
        const ax = a.x + GRAPH.W / 2
        const bx = b.x + GRAPH.W / 2
        d = elbow([[ax, a.y], [ax, laneY], [bx, laneY], [bx, b.y]], 12)
        labelX = (ax + bx) / 2
        labelY = laneY
      } else {
        const mid = (start[0] + end[0]) / 2
        d = `M${start[0]} ${start[1]} C${mid} ${start[1]}, ${mid} ${end[1]}, ${end[0]} ${end[1]}`
        labelX = mid
        labelY = (start[1] + end[1]) / 2
      }
    }
    questionEdges.push({ edge, d, labelX, labelY })
  }
  const allBoxes = [...questions, ...objects, ...overflowChips]
  const questionById = new Map(snapshot.questions.map(q => [q.id, q]))
  return {
    width: Math.max(...allBoxes.map(b => b.x + b.w), GRAPH.W + GRAPH.PAD) + GRAPH.PAD,
    height: Math.max(...allBoxes.map(b => b.y + b.h), GRAPH.H + GRAPH.PAD) + GRAPH.PAD,
    questions,
    objects,
    overflowChips,
    chainEdges,
    objectRelationEdges: routeObjectRelationEdges(objects, objectEdges, 'graph'),
    questionEdges: separateEdgePills(questionEdges),
    orphanObjects: snapshot.objects.filter(o => deriveObjectValidity(o, snapshot.objectLinks, questionById) === 'orphan'),
  }
}

export function computeQuestionCanvasLayout(
  snapshot: QuestionCanvasSnapshot,
  mode: CanvasDisplayMode,
  objectEdges: readonly ObjectEdgeHint[] = [],
): QuestionCanvasLayout {
  return mode === 'graph' ? layoutGraph(snapshot, objectEdges) : layoutRows(snapshot, objectEdges)
}
