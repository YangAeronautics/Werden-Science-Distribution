import { createHash } from 'node:crypto'
import { MessageId, boundContextSummary, freezeMessage, type UserMessage } from '@deepseek-ai/dsh-llm'
import type { SpecialistReport } from '@werden-science/dsh-contracts'

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    werden: {
      kind: 'werden'
      form: 'task' | 'instruction' | 'relay' | 'notice'
      summary?: string
    }
  }
}

export const TASK_CHAR_LIMIT = 1500
export const ACCEPTED_NOTICE = '分身已接收任务'
export const MESSAGE_PREFIX = 'werden:'
export type DeliveryKind = 'launch' | 'delivery' | 'relay' | 'notice'
export type DeliveryForm = 'task' | 'instruction' | 'relay' | 'notice'
export type DeliveryMode = 'queue' | 'steer' | 'inject'

type Obj = Record<string, unknown>
const obj = (value: unknown): Obj => (value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Obj : {})

export type Admission = 'present' | 'absent' | 'unreadable'

const WIRE: Record<DeliveryKind, { form: DeliveryForm; mode: DeliveryMode }> = {
  launch: { form: 'task', mode: 'queue' },
  delivery: { form: 'instruction', mode: 'steer' },
  relay: { form: 'relay', mode: 'steer' },
  notice: { form: 'notice', mode: 'inject' },
}

export function isDeliveryKind(kind: string): kind is DeliveryKind {
  return kind === 'launch' || kind === 'delivery' || kind === 'relay' || kind === 'notice'
}

export function deliveryWire(kind: DeliveryKind): { form: DeliveryForm; mode: DeliveryMode } {
  return WIRE[kind]
}

/** Stable inbox identity. A retry of the same request id is the same message. */
export function messageIdFor(requestId: string): string {
  return `${MESSAGE_PREFIX}${requestId}`
}

export interface TaskCardInput {
  sessionId: string
  objectAddress?: string
  objectId?: string
  title: string
  task: string
  opId: string
}

/** First queue body. Overlong task text stays in the launch operation and is named by `taskRead`. */
export function taskCard(input: TaskCardInput): string {
  const truncated = input.task.length > TASK_CHAR_LIMIT
  const body: Record<string, unknown> = {
    kind: 'task',
    sessionId: input.sessionId,
    ...(input.objectAddress ? { objectAddress: input.objectAddress } : {}),
    ...(input.objectId ? { objectId: input.objectId } : {}),
    title: input.title,
    task: truncated ? input.task.slice(0, TASK_CHAR_LIMIT) : input.task,
  }
  if (truncated) {
    body.taskChars = input.task.length
    body.taskRead = input.opId
  }
  return JSON.stringify(body)
}

export function acceptedNotice(sessionId: string): string {
  return JSON.stringify({ kind: 'notice', sessionId, status: 'accepted' })
}

/**
 * Relay id for a report that must wake the supervisor.
 * Ordinary progress without a question returns undefined and is not queued.
 * The same session, status, summary, artifacts and question always yield the same id.
 */
export function reportOpId(sessionId: string, report: Pick<SpecialistReport, 'status' | 'summary' | 'artifacts' | 'question'>): string | undefined {
  const question = report.question?.trim() ?? ''
  if (report.status === 'progress' && !question) return undefined
  const digest = createHash('sha256').update(JSON.stringify({
    status: report.status,
    summary: report.summary,
    artifacts: [...report.artifacts],
    question,
  })).digest('hex').slice(0, 16)
  return question ? `attention:${sessionId}:${digest}` : `report:${sessionId}:${report.status}:${digest}`
}

function messageData(record: unknown): Obj | undefined {
  const row = obj(record)
  const event = obj(row.event)
  const carrier = Object.keys(event).length > 0 ? event : row
  if (carrier.type && carrier.type !== 'user/message') return undefined
  const data = obj(carrier.data ?? carrier)
  if (data.id || data.source || data.content) return data
  return undefined
}

/** Request id carried by a werden message, or by a legacy user RPC. */
export function requestIdOf(record: unknown): string | undefined {
  const data = messageData(record)
  if (!data) return undefined
  const source = obj(data.source)
  if (typeof source.rpcId === 'string' && source.rpcId) return source.rpcId
  if (typeof data.id === 'string' && data.id.startsWith(MESSAGE_PREFIX)) return data.id.slice(MESSAGE_PREFIX.length)
  return undefined
}

/** Sequence number on a session event page row, when the page actually carries one. */
export function recordSeq(record: unknown): number | undefined {
  const row = obj(record)
  const event = obj(row.event)
  const seq = event.seq ?? row.seq
  return typeof seq === 'number' && Number.isSafeInteger(seq) ? seq : undefined
}

/** True when history or an inbox item already contains this delivery. */
export function recordHolds(record: unknown, requestId: string): boolean {
  const data = messageData(record)
  if (!data) return false
  if (data.id === messageIdFor(requestId)) return true
  return obj(data.source).rpcId === requestId
}

export function werdenMessage(request: { requestId: string; form: DeliveryForm; text: string; summary?: string }): UserMessage {
  const source = request.form === 'notice'
    ? { kind: 'werden' as const, form: 'notice' as const, summary: boundContextSummary(request.summary?.trim() || ACCEPTED_NOTICE) }
    : { kind: 'werden' as const, form: request.form }
  return freezeMessage({
    id: MessageId(messageIdFor(request.requestId)),
    role: 'user',
    content: [{ type: 'text', text: request.text }],
    source,
  })
}
