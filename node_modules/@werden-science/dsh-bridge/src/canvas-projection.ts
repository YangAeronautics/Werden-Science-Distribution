import type { WerdenWorkspaceService } from '@werden-science/dsh-workspace'

type JsonRecord = Readonly<Record<string, unknown>>

const MANUSCRIPT_STAGE_META: Readonly<Record<string, string>> = {
  story_and_venue: '立意中',
  drafting: '起草中',
  polishing: '润色中',
  auditing: '审计中',
  submitted: '已投稿',
  rebuttal: '返修中',
  camera_ready: '终稿',
}

function isRecord(value: unknown): value is JsonRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function nonEmptyText(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function mapFigureSubtype(renderMode: unknown): string | undefined {
  switch (renderMode) {
    case 'quantitative_py':
    case 'hybrid_panels':
      return '定量数据图'
    case 'schematic_svg':
    case 'ai_raster_to_svg':
      return '概念示意图'
    case 'microscopy_panel':
      return '实拍图像拼版'
    default:
      return undefined
  }
}

function deriveNodeSubtype(kind: string, body: JsonRecord | undefined): string | undefined {
  if (!body) return undefined
  switch (kind) {
    case 'survey':
      return body.mode === 'whale' || body.mode === 'fishing' ? body.mode : undefined
    case 'idea': {
      if ((typeof body.selectedCount === 'number' && body.selectedCount > 0) || Boolean(body.parentSelectionObjectId)) {
        return 'single'
      }
      if (body.mode === 'refine') return 'single'
      if (body.mode === 'explore' || (typeof body.candidateCount === 'number' && body.candidateCount > 1)) {
        return 'exploration'
      }
      if (typeof body.stage === 'string') return 'single'
      return undefined
    }
    case 'experiment': {
      const expKind = body.kind
      return expKind === 'confirmatory' || expKind === 'ablation' || expKind === 'reproduction' || expKind === 'exploratory'
        ? expKind
        : undefined
    }
    case 'figure':
      return mapFigureSubtype(body.renderMode)
    default:
      return undefined
  }
}

function deriveNodeMetaLabel(kind: string, body: JsonRecord | undefined): string | undefined {
  if (!body) return undefined
  switch (kind) {
    case 'table': {
      const slot = nonEmptyText(body.slotLabel)
      if (slot) return slot
      if (body.upstreamStale === true) return '待更新'
      if (typeof body.rowCount === 'number' && typeof body.colCount === 'number') {
        return `${body.rowCount}×${body.colCount}`
      }
      return undefined
    }
    case 'figure': {
      const slot = nonEmptyText(body.slotLabel)
      if (slot) return slot
      if (body.preflightStatus === 'pass') return '预检通过'
      if (body.preflightStatus === 'fail') return '预检未通过'
      return undefined
    }
    case 'dataset': {
      const countLabel = nonEmptyText(body.primaryCountLabel)
      if (countLabel) return countLabel
      if (body.storageMode === 'external_pointer') return '外部引用'
      if (body.storageMode === 'bundled_assets') return '仓内托管'
      return undefined
    }
    case 'manuscript': {
      const venue = nonEmptyText(body.primaryVenueName)
      if (venue) return venue
      const stage = nonEmptyText(body.stage)
      return stage ? (MANUSCRIPT_STAGE_META[stage] ?? stage) : undefined
    }
    case 'survey':
      return typeof body.paperCount === 'number' ? `${body.paperCount} 篇` : undefined
    case 'idea':
      if (body.stage === 'committed') return '已定稿'
      return typeof body.candidateCount === 'number' ? `${body.candidateCount} 候选` : undefined
    case 'experiment':
      return typeof body.totalRuns === 'number' && body.totalRuns > 0
        ? `${typeof body.completedRuns === 'number' ? body.completedRuns : 0}/${body.totalRuns} 运行`
        : undefined
    default:
      return undefined
  }
}

export function projectCanvas(
  ws: WerdenWorkspaceService,
  topicId?: string,
  bodies?: ReadonlyMap<string, JsonRecord>,
) {
  const { topics, objects, objectEdges, ghostObjects, topicCanvases } = ws.canvasObjectGraph(topicId)
  const titles = new Map(topics.map(topic => [topic.id, topic.title]))
  const allTopics = topicId === undefined ? topics : ws.snapshot().topics
  for (const topic of allTopics) titles.set(topic.id, topic.title)
  const active = new Set(ws.listOperations().flatMap(op =>
    op.status === 'dispatching' && typeof op.payload.objectId === 'string' ? [op.payload.objectId] : []))
  for (const objectId of ws.runs.runningObjectIds()) active.add(objectId)

  const readMemoryBody = (object: (typeof objects)[number]): JsonRecord | undefined => {
    const provided = bodies?.get(object.objectId)
    if (isRecord(provided)) return provided
    const extra = object as { readonly body?: unknown; readonly shell?: { readonly body?: unknown } }
    if (isRecord(extra.body)) return extra.body
    if (isRecord(extra.shell?.body)) return extra.shell.body
    return undefined
  }

  const placements = objects.flatMap(object => object.placements.filter(placement => topicId === undefined || placement.topicId === topicId))
  const nodes = objects.flatMap(object => {
    const body = readMemoryBody(object)
    const subtype = deriveNodeSubtype(object.kind, body)
    const metaLabel = deriveNodeMetaLabel(object.kind, body)
    return object.placements
      .filter(placement => topicId === undefined || placement.topicId === topicId)
      .map(placement => ({
        id: object.objectId, objectId: object.objectId, topicId: placement.topicId, kind: object.kind, title: object.title,
        role: placement.role,
        ...(subtype !== undefined ? { subtype } : {}),
        ...(metaLabel !== undefined ? { metaLabel } : {}),
        status: active.has(object.objectId) ? 'updating' : 'idle',
        position: { x: placement.x, y: placement.y }, placementRevision: placement.revision,
        sharedTopicCount: object.activeReferenceCount,
        sharedTopics: object.placements.map(p => ({ id: p.topicId, title: titles.get(p.topicId) ?? p.topicId })),
        artifactPaths: [`werden:${object.kind}/${object.objectId}`], updatedAt: 0,
      }))
  })
  const edges = objectEdges.map(edge => ({ ...edge, fromNodeId: edge.fromObjectId, toNodeId: edge.toObjectId }))
  const overview = new Map<string, { id: string; fromTopicId: string; toTopicId: string; sharedObjectIds: Set<string>; crossEdgeIds: Set<string>; crossObjectIds: Set<string> }>()
  function pair(left: string, right: string) {
    const [fromTopicId, toTopicId] = left < right ? [left, right] : [right, left]
    const id = JSON.stringify([fromTopicId, toTopicId])
    const current = overview.get(id) ?? { id, fromTopicId, toTopicId, sharedObjectIds: new Set<string>(), crossEdgeIds: new Set<string>(), crossObjectIds: new Set<string>() }
    overview.set(id, current)
    return current
  }
  if (topicId === undefined) {
    const byId = new Map(objects.map(object => [object.objectId, object]))
    for (const object of objects) {
      for (const [i, left] of object.placements.entries()) {
        for (const right of object.placements.slice(i + 1)) pair(left.topicId, right.topicId).sharedObjectIds.add(object.objectId)
      }
    }
    for (const edge of objectEdges) {
      if (!edge.crossTopic) continue
      for (const left of byId.get(edge.fromObjectId)?.placements ?? []) {
        for (const right of byId.get(edge.toObjectId)?.placements ?? []) {
          if (left.topicId === right.topicId) continue
          const aggregate = pair(left.topicId, right.topicId)
          aggregate.crossEdgeIds.add(edge.id)
          aggregate.crossObjectIds.add(edge.fromObjectId)
          aggregate.crossObjectIds.add(edge.toObjectId)
        }
      }
    }
  }
  const topicEdges = [...overview.values()].map(edge => ({
    ...edge, sharedObjectIds: [...edge.sharedObjectIds], crossEdgeIds: [...edge.crossEdgeIds], crossObjectIds: [...edge.crossObjectIds],
  }))
  return { topics, nodes, edges, placements, ghostObjects, topicEdges, topicCanvases, ...(topicId === undefined ? {} : { topicId }) }
}
