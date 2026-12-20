import type { IncomingHttpHeaders } from 'node:http'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { INTAKE_FIELDS, type IntakeModel, type IntakeValues } from '@werden-science/dsh-contracts'

export class IntakeRouteError extends HarnessError {
  constructor(readonly status: number, code: string, message: string, cause?: unknown) {
    super(message, code, { cause })
  }
}

// Never echo provider messages, JSON keys, locators, parser inputs or filesystem causes.
const failures: Record<string, [number, string]> = {
  PLUGIN_ABSENT: [503, '来源服务未启用，仍可手动填写课题'],
  AGENT_UNAVAILABLE: [503, '整理智能体未就绪，请检查科研插件'],
  PICKER_UNAVAILABLE: [503, '当前宿主不支持选择文件夹'],
  MODEL_UNAVAILABLE: [422, '默认模型已变更或不可用，请核对后再整理'],
  SOURCE_PERMISSION_REQUIRED: [403, '缺少读取许可或选择已过期，请重新授权或选择来源'],
  SOURCE_FORBIDDEN: [403, '此来源不允许读取'],
  SOURCE_CHANGED: [409, '来源已变更，请重新选择'],
  SOURCE_UNREADABLE: [422, '暂时无法读取该来源'],
  SOURCE_UNAVAILABLE: [503, '此来源当前不可用'],
  SOURCE_SIZE_LIMIT: [413, '来源超出本地读取上限'],
  SOURCE_UNSUPPORTED: [422, '此客户端格式尚未支持'],
  NO_TEXT: [422, '没有可读取的文字'],
  MIGRATION_REQUIRED: [422, '此会话需要先由宿主迁移'],
  UNSUPPORTED_FILE: [422, '暂不支持此文件格式'],
  FILE_TOO_LARGE: [413, '文件超出读取上限'],
  LINKED_LOCATION_UNSUPPORTED: [403, '不支持链接目录或文件'],
  UNSUPPORTED_STORAGE: [422, '此历史存储格式暂不可读'],
  UNSUPPORTED_COMPRESSION: [422, '不支持此历史压缩格式'],
  DAMAGED_RECORD: [422, '此历史记录损坏，无法读取'],
  DB_ACTIVE: [409, '历史库仍被占用，请关闭来源客户端后重试'],
  DB_WAL_UNSUPPORTED: [422, '暂不支持此历史库格式'],
  SOURCE_OFFLINE: [503, '来源离线，请检查后重试'],
  SOURCE_TIMEOUT: [504, '读取来源超时，请缩小范围后重试'],
  SOURCE_NOT_FOUND: [404, '当前范围没有此来源，可能已解除关联'],
  SOURCE_INVALID: [400, '来源或版本无效'],
  SOURCE_LIMIT: [400, '来源或排除项过多'],
  INVALID_CURSOR: [400, '分页已过期，请重新读取'],
  INTAKE_NOT_FOUND: [404, '未找到导入草稿或整理任务'],
  INTAKE_STALE: [409, '导入已发生变化，请重新核对或先停止整理'],
  DRAFT_INVALID: [400, '请检查问题卡、课题名称及所选来源'],
  VERSION_CONFLICT: [409, '记录已更新，请重新读取后再操作'],
  IDEMPOTENCY_CONFLICT: [409, '同一个请求编号不能用于不同内容'],
  TOPIC_NOT_FOUND: [404, '课题不存在或已归档'],
  SESSION_SCOPE: [404, '会话不属于本次整理'],
  QUESTION_NOT_FOUND: [404, '未找到本课题的问题'],
  QUESTION_SCOPE: [400, '所选问题与课题或现有根问题不符'],
  QUESTION_INVALID: [400, '请检查科学问题和版本'],
  QUESTION_CHOICE_REQUIRED: [409, '请选择已有根问题或明确新建'],
  QUESTION_TRIGGER_REQUIRED: [409, '请指定本课题的真实触发对象以修订科学问题'],
}
export function intakeFailure(cause: unknown): IntakeRouteError {
  if (cause instanceof IntakeRouteError) return cause
  if (cause instanceof Error && cause.name === 'AbortError') return new IntakeRouteError(499, 'ABORTED', '请求已取消', cause)
  const code = (cause as { code?: unknown } | null)?.code
  if (typeof code === 'string' && Object.hasOwn(failures, code)) {
    const [status, message] = failures[code]!
    return new IntakeRouteError(status, code, message, cause)
  }
  return new IntakeRouteError(500, 'INTAKE_FAILED', '课题导入操作失败，请稍后重试', cause)
}
export function fail(code: string): never { throw intakeFailure({ code }) }
export function invalid(): never { throw new IntakeRouteError(400, 'INVALID_ARGS', '无效的课题导入参数') }

/** Additional browser fence after connection.admit; absent Origin is valid for host clients. */
export function checkOrigin(headers: IncomingHttpHeaders) {
  const { origin, host } = headers
  if (headers['sec-fetch-site'] !== 'cross-site') {
    if (origin === undefined) return
    const url = URL.parse(origin)
    if (url && host && (url.protocol === 'https:' || url.protocol === 'http:') &&
        url.origin === origin && URL.parse(`${url.protocol}//${host}`)?.origin === origin) return
  }
  throw new IntakeRouteError(403, 'FORBIDDEN', '只允许宿主同源请求')
}

export function fields(value: unknown, keys: readonly string[]) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !keys.includes(key))) invalid()
  return value as Record<string, unknown>
}
export function text(value: unknown, max: number): string {
  if (typeof value !== 'string' || value.includes('\0') || value.length > max) invalid()
  return value
}
export function flag(value: unknown): boolean {
  if (typeof value !== 'boolean') invalid()
  return value
}
export function revision(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) invalid()
  return value
}
export function key(value: unknown, pattern = /^[A-Za-z0-9:_-]{1,160}$/): string {
  if (typeof value !== 'string' || !pattern.test(value)) invalid()
  return value
}
/** Provider-issued IDs, folder browser tokens and cursors are not filenames or paths. */
export function handle(value: unknown) { return key(value, /^[A-Za-z0-9_-]{20,96}$/) }
export function sessionTicket(value: unknown) { return key(value, /^[A-Za-z0-9_-]{43}$/) }
/** A ticket can only describe a selected source, not add extra reads to the request. */
export function sessionTickets(value: unknown, ids: string[]) {
  const entries = value === undefined ? {} : fields(value, ids)
  return new Map(Object.entries(entries).map(([id, ticket]) => [id, sessionTicket(ticket)]))
}
export function handles(value: unknown, max = 100): string[] {
  if (!Array.isArray(value) || value.length > max || new Set(value).size !== value.length) invalid()
  return value.map(handle)
}
export function values(value: unknown): IntakeValues {
  const card = fields(value, INTAKE_FIELDS)
  return { title: text(card.title, 120), coreQuestion: text(card.coreQuestion, 2000), goal: text(card.goal, 2000), subject: text(card.subject, 2000) }
}
export function model(value: unknown): IntakeModel {
  const selection = fields(value, ['provider', 'model'])
  const provider = text(selection.provider, 256), name = text(selection.model, 256)
  if (!provider.trim() || !name.trim()) invalid()
  return { provider, model: name }
}
