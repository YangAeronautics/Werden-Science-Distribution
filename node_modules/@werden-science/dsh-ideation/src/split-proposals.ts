import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { IdeaDocument, ObjectDecisionRecord } from '@werden-science/dsh-contracts'
import type { WerdenWorkspaceService } from '@werden-science/dsh-workspace'
import { AUTHOR, winnerTool } from './funnel.ts'

/** A selection signature is not permission to create additional objects or to copy signed content. */
export function stageSplitProposals(ws: WerdenWorkspaceService, doc: IdeaDocument, record: ObjectDecisionRecord, signal: AbortSignal) {
  signal.throwIfAborted()
  const { objectId, sessionId, topicId } = record
  const binding = ws.getBinding(sessionId)
  const stamp = ws.objects.decisionStamp(objectId)
  const payload = record.payload as { winners?: unknown; splitIntoSeparateObjects?: unknown }
  const unsigned = doc.selected.map(row => ({ ...row, l1ResearcherSignoff: { ...row.l1ResearcherSignoff, confirmedByUser: false } }))
  const placement = ws.objectDetailPlacement(objectId, topicId)
  if (!binding || binding.state === 'pending' || binding.state === 'archived' || binding.presetId !== AUTHOR || binding.topicId !== topicId || binding.agentRevision !== record.agentRevision
      || placement?.role !== 'primary' || placement.kind !== 'idea' || record.action !== 'idea-winner' || record.toolName !== winnerTool
      || !['applying', 'applied'].includes(record.status) || record.decision !== 'accept' || record.decidedBy !== 'owner'
      || !stamp || stamp.id !== record.id || stamp.digest !== record.digest || stamp.revision !== record.expectedRevision + 1
      || stamp.revision !== ws.objects.inputStamp(objectId).revision || payload.splitIntoSeparateObjects !== true
      || doc.context.stage !== 'committed' || !isDeepStrictEqual(unsigned, payload.winners)
      || !doc.selected.every(row => row.l1ResearcherSignoff.confirmedByUser)) {
    throw new HarnessError('不能用其他会话、未核准或已变化的选拔结果提请建点', 'SPLIT_PROPOSAL_CONFLICT')
  }
  // All secondary suggestions appear together or not at all. Never reopen an accepted/declined proposal.
  return ws.transaction(() => doc.selected.slice(1).map(row => {
    const key = createHash('sha256').update(JSON.stringify([objectId, record.id, row.candidateId])).digest('hex')
    const id = `prop-idea-${key}`
    const existing = ws.questionCanvas.getProposal(id)
    if (existing && (existing.topicId !== topicId || existing.kind !== 'create_object' || existing.payload.parentSelectionObjectId !== objectId
      || existing.payload.candidateId !== row.candidateId || existing.payload.title !== row.title || existing.payload.kind !== 'idea')) {
      throw new HarnessError('建点提案身份冲突，请核对画布', 'SPLIT_PROPOSAL_CONFLICT')
    }
    const proposal = existing ?? ws.questionCanvas.createProposal({ id, topicId, kind: 'create_object', level: 'L4',
      summary: `为胜出构想「${row.title}」新建独立对象`,
      rationale: `来源构想 ${objectId} · 候选 ${row.candidateId}。仅新建空白构想；签字、审查和假设保留在原对象，不自动复制或连线。`,
      payload: { kind: 'idea', title: row.title, parentSelectionObjectId: objectId, candidateId: row.candidateId },
    })
    return { proposalId: proposal.id, status: proposal.status }
  }))
}
