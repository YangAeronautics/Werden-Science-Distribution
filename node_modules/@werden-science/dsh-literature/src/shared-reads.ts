import { ToolArgsError, type ToolRunContext } from '@deepseek-ai/dsh-tools'
import { isSharedReader } from '@werden-science/dsh-agents'
import type { WerdenWorkspaceService } from '@werden-science/dsh-workspace'

/** Recheck the live binding when a contributed tool actually runs. Never use for mutations. */
export function sharedReadTopic(ws: WerdenWorkspaceService, exec: ToolRunContext): string {
  exec.signal.throwIfAborted()
  const binding = exec.agent && ws.getBinding(exec.agent.id)
  if (binding && binding.state !== 'archived' && binding.state !== 'pending') {
    if (isSharedReader()) return binding.topicId
  }
  throw new ToolArgsError(['需要已绑定课题且可读取公共素材库的会话'])
}
