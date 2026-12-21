import {
  isObjectQuestionRelation,
  isQuestionFocusTier,
  isQuestionRelationKind,
  type CanvasProposalKind,
  type CanvasProposalLevel,
  type QuestionFocusTier,
} from '@werden-science/dsh-contracts'
import type { WerdenWorkspaceService } from '@werden-science/dsh-workspace'

export class QuestionCanvasRouteError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message)
  }
}

type Obj = Record<string, unknown>

const PROPOSAL_KINDS: ReadonlySet<CanvasProposalKind> = new Set([
  'create_question',
  'revise_question',
  'link_questions',
  'attach_object',
  'shelve_question',
  'create_object',
])

const PROPOSAL_LEVELS: ReadonlySet<CanvasProposalLevel> = new Set(['L3', 'L4', 'L5'])

function reqString(v: unknown, label: string): string {
  if (typeof v !== 'string' || !v.trim()) {
    throw new QuestionCanvasRouteError(400, 'QUESTION_CANVAS_INVALID', `${label} 不能为空`)
  }
  return v.trim()
}

export async function handleQuestionCanvas(
  ws: WerdenWorkspaceService,
  route: string,
  method: string,
  query: URLSearchParams,
  readBody: () => Promise<Obj>,
  readOptionalBody: () => Promise<Obj>,
): Promise<unknown> {
  if (!ws.questionCanvas) {
    throw new QuestionCanvasRouteError(503, 'QUESTION_CANVAS_UNAVAILABLE', '科学问题画布存储未就绪')
  }

  // GET /werden/api/question-canvas(?topicId=...)
  if (method === 'GET' && route === 'question-canvas') {
    const topicId = query.get('topicId')?.trim() || undefined
    return ws.questionCanvasSnapshot(topicId)
  }

  // POST /werden/api/question-canvas/proposals
  if (method === 'POST' && route === 'question-canvas/proposals') {
    const data = await readBody()
    const topicId = reqString(data.topicId, 'topicId')
    const kind = reqString(data.kind, 'kind') as CanvasProposalKind
    if (!PROPOSAL_KINDS.has(kind)) {
      throw new QuestionCanvasRouteError(400, 'PROPOSAL_INVALID', `不支持的提议类型: ${kind}`)
    }
    const levelRaw = typeof data.level === 'string' ? data.level : 'L4'
    const level: CanvasProposalLevel = PROPOSAL_LEVELS.has(levelRaw as CanvasProposalLevel)
      ? (levelRaw as CanvasProposalLevel)
      : 'L4'
    const summary = reqString(data.summary, 'summary')
    const rationale = reqString(data.rationale, 'rationale')
    const payload =
      data.payload !== null && typeof data.payload === 'object' && !Array.isArray(data.payload)
        ? (data.payload as Obj)
        : {}
    const proposal = ws.questionCanvas.createProposal({
      topicId,
      level,
      kind,
      summary,
      rationale,
      ...(typeof data.targetQuestionId === 'string' && data.targetQuestionId.trim()
        ? { targetQuestionId: data.targetQuestionId.trim() }
        : {}),
      payload,
    })
    return { proposal, snapshot: await ws.questionCanvasSnapshot(topicId) }
  }

  // POST /werden/api/question-canvas/proposals/accept-all
  if (method === 'POST' && route === 'question-canvas/proposals/accept-all') {
    const data = await readBody()
    const topicId = reqString(data.topicId, 'topicId')
    const result = await ws.acceptAllCanvasProposals(topicId)
    return { ...result, snapshot: await ws.questionCanvasSnapshot(topicId) }
  }

  // POST /werden/api/question-canvas/proposals/:id/accept
  const acceptMatch = /^question-canvas\/proposals\/([^/]+)\/accept$/.exec(route)
  if (method === 'POST' && acceptMatch) {
    const id = decodeURIComponent(acceptMatch[1]!)
    const data = await readOptionalBody()
    let focusTier: QuestionFocusTier | undefined
    if (data.focusTier !== undefined) {
      if (!isQuestionFocusTier(data.focusTier)) {
        throw new QuestionCanvasRouteError(400, 'QUESTION_INVALID', `无效 focusTier: ${String(data.focusTier)}`)
      }
      focusTier = data.focusTier
    }
    const resolveStale = data.resolveStale === true
    const result = await ws.acceptCanvasProposal(id, {
      ...(focusTier !== undefined ? { focusTier } : {}),
      ...(resolveStale ? { resolveStale } : {}),
    })
    return { ...result, snapshot: await ws.questionCanvasSnapshot(result.proposal.topicId) }
  }

  // POST /werden/api/question-canvas/proposals/:id/reject
  const rejectMatch = /^question-canvas\/proposals\/([^/]+)\/reject$/.exec(route)
  if (method === 'POST' && rejectMatch) {
    const id = decodeURIComponent(rejectMatch[1]!)
    const proposal = ws.questionCanvas.rejectProposal(id)
    return { proposal, snapshot: await ws.questionCanvasSnapshot(proposal.topicId) }
  }

  // PATCH /werden/api/question-canvas/questions/:id/focus
  const focusMatch = /^question-canvas\/questions\/([^/]+)\/focus$/.exec(route)
  if (method === 'PATCH' && focusMatch) {
    const id = decodeURIComponent(focusMatch[1]!)
    const data = await readBody()
    if (!isQuestionFocusTier(data.focusTier)) {
      throw new QuestionCanvasRouteError(400, 'QUESTION_INVALID', `无效 focusTier: ${String(data.focusTier)}`)
    }
    const reason = typeof data.shelvedReason === 'string' ? data.shelvedReason : undefined
    const question = ws.questionCanvas.setQuestionFocusTier(id, data.focusTier, reason)
    return { question, snapshot: await ws.questionCanvasSnapshot(question.topicId) }
  }

  // POST /werden/api/question-canvas/edges
  if (method === 'POST' && route === 'question-canvas/edges') {
    const data = await readBody()
    const topicId = reqString(data.topicId, 'topicId')
    const fromQuestionId = reqString(data.fromQuestionId, 'fromQuestionId')
    const toQuestionId = reqString(data.toQuestionId, 'toQuestionId')
    if (!isQuestionRelationKind(data.relation)) {
      throw new QuestionCanvasRouteError(400, 'QUESTION_EDGE_INVALID', `不支持的关系边类型: ${String(data.relation)}`)
    }
    const edge = ws.questionCanvas.upsertQuestionEdge({
      topicId,
      fromQuestionId,
      toQuestionId,
      relation: data.relation,
      ...(typeof data.label === 'string' ? { label: data.label } : {}),
      ...(typeof data.rationale === 'string' ? { rationale: data.rationale } : {}),
    })
    return { edge, snapshot: await ws.questionCanvasSnapshot(topicId) }
  }

  // POST /werden/api/question-canvas/links
  // Links an Object that already exists to a question. Creating an Object goes through a
  // `create_object` proposal so the researcher confirms it first.
  if (method === 'POST' && route === 'question-canvas/links') {
    const data = await readBody()
    const topicId = reqString(data.topicId, 'topicId')
    const questionId = reqString(data.questionId, 'questionId')
    const objectId = reqString(data.objectId, 'objectId')
    if (!isObjectQuestionRelation(data.relation)) {
      throw new QuestionCanvasRouteError(400, 'CANVAS_LINK_INVALID', `不支持的挂载关系: ${String(data.relation)}`)
    }
    const link = ws.questionCanvas.linkObjectToQuestion({
      topicId,
      objectId,
      questionId,
      ...(typeof data.questionVersion === 'number' ? { questionVersion: data.questionVersion } : {}),
      relation: data.relation,
      ...(typeof data.summary === 'string' ? { summary: data.summary } : {}),
    })
    return { link, snapshot: await ws.questionCanvasSnapshot(topicId) }
  }

  throw new QuestionCanvasRouteError(405, 'METHOD_NOT_ALLOWED', '不支持此画布路由操作')
}
