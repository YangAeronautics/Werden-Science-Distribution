import { HarnessError } from '@deepseek-ai/dsh-error'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { SessionBinding } from '@werden-science/dsh-contracts'

/** Attribute nested tool calls to the root call's host turn, never the latest turn. */
export function turnProvenance(binding: SessionBinding, exec: ToolRunContext) {
  const events = exec.agent?.id === binding.sessionId ? exec.agent.session.snapshotEvents() : []
  const call = events.findLast(e => e.type === 'tool/call' && e.data.callId === exec.rootCallId)
  const turn = call?.type === 'tool/call' && events.findLast(e =>
    e.type === 'turn/start' && e.seq <= call.seq && e.data.turn === call.data.turn)
  if (!turn) throw new HarnessError('无法定位产出所属的宿主回合', 'TURN_PROVENANCE_UNAVAILABLE')
  return { topicId: binding.topicId, sessionId: binding.sessionId, agentId: binding.presetId, turnSeq: turn.seq, createdAt: Date.now() }
}
