import type { BridgeMessage, BridgeSession, SessionBinding } from '@werden-science/dsh-contracts'
import type { WerdenWorkspaceService } from '@werden-science/dsh-workspace'
import { ResourceError } from './resources.ts'

export function isExternalSession(binding: SessionBinding): boolean {
  return binding.runtime !== undefined && binding.runtime !== 'dsh-native'
}

export function externalChatUnsupported(feature: string): never {
  throw new ResourceError(422, 'EXTERNAL_CHAT_UNSUPPORTED', `外部纯文本会话不支持${feature}`)
}

/** Keep provider IDs, internal fences and provider protocol details on the host. */
export function buildExternalSessionSnapshot(
  ws: WerdenWorkspaceService,
  binding: SessionBinding,
  cursor: number,
  beforeSeq?: number,
): BridgeSession {
  const history = ws.externalChat.get(binding.sessionId, true)
  if (!history) throw new ResourceError(404, 'NOT_FOUND', '未找到外部直聊会话')
  const current = ws.getBinding(binding.sessionId, true) ?? binding
  const messages: BridgeMessage[] = []
  for (const turn of history.turns) {
    // External history cursors refer to turn generations, independent of the SSE journal.
    if (beforeSeq !== undefined && turn.generation >= beforeSeq) continue
    const id = `external:${turn.generation}`
    messages.push({
      id: `${id}:user`, turn: turn.generation, role: 'user', text: turn.userText,
      parts: [{ type: 'text', text: turn.userText }],
    })
    if (turn.status === 'running' && !turn.assistantText) continue
    const text = turn.assistantText + (turn.assistantTruncated ? '\n\n〔外部回复过长，后续内容已截断〕' : '')
    const outcome = turn.status === 'completed' ? 'worked'
      : turn.status === 'cancelled' ? 'stopped'
      : turn.status === 'failed' || turn.status === 'interrupted' ? 'failed'
      : undefined
    const error = turn.status === 'failed' ? { code: 'EXTERNAL_CHAT_FAILED', message: '外部对话执行失败' }
      : turn.status === 'interrupted' ? { code: 'EXTERNAL_CHAT_INTERRUPTED', message: '外部对话已中断' }
      : undefined
    messages.push({
      id: `${id}:assistant`, turn: turn.generation, role: 'assistant', text,
      parts: text ? [{ type: 'text', text }] : [],
      ...(outcome ? { outcome } : {}), ...(error ? { error } : {}),
    })
  }
  return {
    binding: current,
    running: current.state !== 'archived' && history.turns.at(-1)?.status === 'running',
    messages,
    hasMore: false,
    beforeSeq: null,
    cursor,
  }
}
