import type { WerdenWorkspaceService } from '@werden-science/dsh-workspace'

// rc.5 tool-jobs supplies authenticated source.kind/form, but no structured job id
// on the notice. Match the entire official first-line producer identity, never an
// id substring, inline result, summary alone, or text supplied by a human.
const nativeHeader = /^background job (werden-paper-parse-[a-f0-9]{16}) \(werden-paper-parse: Paper parse ([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})\) finished \[status: (completed|failed)(?:[;,:][^\]\r\n]*)?\]/

export function correlatedParseNotice(source: Record<string, unknown>, text: string, owner: { sessionId: string; topicId: string },
  requests: Pick<WerdenWorkspaceService['parseRequests'], 'get'> | undefined) {
  if (source.kind !== 'tool-jobs' || source.form !== 'notice' || !requests || !owner.sessionId || !owner.topicId) return undefined
  const match = nativeHeader.exec(text)
  if (!match) return undefined
  const [, nativeJobId, jobId, status] = match
  if (!nativeJobId || !jobId) return undefined
  // Do not ask the owner-scoped throwing lookup about a foreign request. We
  // explicitly validate both owner fields before projecting any correlation.
  const request = requests.get(jobId)
  if (!request || request.sessionId !== owner.sessionId || request.topicId !== owner.topicId) return undefined
  if (status === 'failed' ? request.status !== 'failed' : request.status !== 'completed' && request.status !== 'degraded') return undefined
  return { jobId, nativeJobId }
}
