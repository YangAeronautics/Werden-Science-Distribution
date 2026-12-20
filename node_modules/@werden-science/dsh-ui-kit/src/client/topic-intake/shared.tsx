import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { IntakeDraft, IntakeRoot, IntakeStage, IntakeValues, SourceRef } from '@werden-science/dsh-contracts'
import { request } from '../hub-http.ts'
import { getAgentBrand } from '../registry/lib/agent-brands.ts'
import { Button } from '../registry/ui/button.tsx'
import {
  Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '../registry/ui/dialog.tsx'

export type IntakeScreen = 'topics' | 'sessions' | 'library' | 'create' | 'folders' | 'root'
export interface TopicIntakeProps {
  screen: IntakeScreen
  topicId?: string | undefined
  onOpenTopic: (topicId: string) => void
  onNavigate: (next: IntakeScreen, topicId?: string) => void
  onClose: () => void
  onExit: () => void
  onChat: (topicId: string, sessionId?: string, signal?: AbortSignal) => Promise<void>
  onEnvironment?: () => void
  onModelSettings?: () => void
  setupPanel?: ReactNode
  onRefresh: () => Promise<void>
}
export interface Topic {
  id: string; title: string; updatedAt: number; summary?: string; sessionCount: number
  objectCount: number; question: string; folderNames: string[]
}
export interface Overview { topics: Topic[]; drafts: IntakeDraft[] }
export interface Sources { revision: number; items: SourceRef[] }
export interface RootInfo {
  root: IntakeRoot | null
  candidates: { id: string; title: string; values: IntakeValues; revision: number }[]
  objects: { id: string; title: string }[]
}
export interface Locations {
  origin: string; workspace: string; user: string; history: string | null; degraded: boolean; reason: string | null
}
export type Editor = { mode: 'create' } | { mode: 'resume'; draft: IntakeDraft }
  | { mode: 'root' | 'folders'; topicId: string }
  | { mode: 'organize'; topicId: string; selection: SourceRef[] }
export const stageText: Record<IntakeStage, string> = {
  editing: '待整理', queued: '准备资料', reading: '阅读选中片段', organizing: '生成问题卡',
  review: '待核对', blocked: '整理受阻', failed: '整理失败', cancelled: '已停止', stale: '需要重新核对',
  committed: '已保存', discarded: '已放弃',
}
export const topicPath = (id: string) => `topics/${encodeURIComponent(id)}`
export const draftPath = (id: string) => `intake/drafts/${encodeURIComponent(id)}`
/** Only attach ephemeral catalog tickets to the selection write, never the commit. */
export function selectionTickets(items: SourceRef[]) {
  const entries = items.flatMap(item => item.kind === 'session' && item.ticket ? [[item.id, item.ticket] as const] : [])
  return entries.length ? { tickets: Object.fromEntries(entries) } : {}
}
const BRAND_ALIASES: Record<string, string> = {
  dsh: 'deepseek',
  grok: 'grok-cli',
  'kilo-code': 'kilo',
  mimocode: 'mimo-code',
  omp: 'oh-my-pi',
  agy: 'antigravity',
  'workbuddy-ai': 'workbuddy',
}

const CLIENT_NAMES: Record<string, string> = {
  dsh: 'DeepSeek Harness',
  agy: 'Antigravity CLI',
  'workbuddy-ai': 'WorkBuddy AI',
}

/** Map topic-source adapter IDs to AgentMark brand IDs so official logos always resolve. */
export function brandIdFor(source: string): string {
  return BRAND_ALIASES[source] ?? source
}

/** Human-readable client label for rows, headers and source filters. */
export function clientLabel(source: string, fallback?: string): string {
  if (Object.hasOwn(CLIENT_NAMES, source)) return CLIENT_NAMES[source]!
  if (fallback && fallback !== source) return fallback
  const brand = getAgentBrand(brandIdFor(source))
  return brand.monogram === '?' ? (fallback || source) : brand.name
}

export const isRunning = (stage?: IntakeStage) => stage === 'queued' || stage === 'reading' || stage === 'organizing'
export const message = (error: unknown) => error instanceof Error ? error.message : '无法连接科研服务，请重试。'
const reasons: Record<string, string> = {
  SOURCE_PERMISSION_REQUIRED: '读取许可已失效，请重新授权。', SOURCE_CHANGED: '原文已变化，请重新选择。',
  PDF_NO_TEXT: 'PDF 没有可读取的文本层。', PDF_PARTIAL_TEXT: '部分 PDF 页面没有可读取的文本层。',
  PDF_READ_FAILED: '无法读取此 PDF。', UNSUPPORTED_BINARY: '暂不支持此二进制文件。',
  SOURCE_INCOMPLETE: '仅列出部分历史。', UNSUPPORTED_FILE: '此文件类型暂不支持。',
  PRIVATE_LOG_UNSUPPORTED: '不读取私有日志。', UNVERIFIED_FORMAT: '尚未核实此客户端的会话格式。',
  NO_TRANSCRIPT: '未提供可读原文。', UNSUPPORTED_STORAGE: '不支持此存储格式。', SOURCE_UNSUPPORTED: '未支持此客户端。',
  SOURCE_FORBIDDEN: '没有权限读取此来源。', FILE_TOO_LARGE: '文件超出读取上限。',
  SOURCE_SIZE_LIMIT: '部分超大历史文件已跳过。',
  EXPERIMENTAL_FORMAT: '按实验性格式只读解析。',
  SESSION_OPEN_FAILED: '无法打开小准会话，请检查宿主状态后重试。', MIGRATION_REQUIRED: '此会话需要先由宿主迁移。',
  SOURCE_TRUNCATED: '已达到读取上限，部分内容未覆盖。', SOURCE_OFFLINE: '来源离线，请重新连接。',
  SOURCE_UNAVAILABLE: '来源暂不可用。', SOURCE_UNREADABLE: '来源不可读。', SOURCE_TIMEOUT: '读取超时，请缩小范围。',
  NO_TEXT: '没有可读取的文本。', PLUGIN_ABSENT: '来源插件未启用。', MODEL_UNAVAILABLE: '模型不可用，请检查默认模型。',
  AGENT_UNAVAILABLE: '整理智能体未就绪。', PICKER_UNAVAILABLE: '宿主不支持选择目录。',
  CANCELLED: '已停止，保留了本次选材。', INTAKE_FAILED: '整理失败，可重试或手填问题卡。',
  INTAKE_NO_DRAFT: '模型未提交有效草稿，请重试或手填。', INTAKE_INTERRUPTED: '模型回合中断，如需继续请重新确认。',
  DELIVERY_UNCERTAIN: '无法确认投递，为避免重复计费未自动重发。', SESSION_MISMATCH: '预设或会话不符。',
  INTAKE_TIMEOUT: '本轮超时，请缩小范围或手填。', INTAKE_PARTIAL: '仅部分候选片段已读。',
}
export function explanation(code: string | null | undefined, fallback: string): string {
  if (!code) return fallback
  return Object.hasOwn(reasons, code) ? reasons[code]! : /^[A-Z_]+$/.test(code) ? `${fallback}（${code}）` : code
}

function validPage(route: string, data: unknown) {
  if (!data || typeof data !== 'object') return false
  if (route === 'intake/overview') return 'topics' in data && Array.isArray(data.topics) && 'drafts' in data && Array.isArray(data.drafts)
  if (route.endsWith('/sources')) return 'items' in data && Array.isArray(data.items) && 'revision' in data
  if (route.endsWith('/preview')) return 'fragments' in data && Array.isArray(data.fragments)
  if (route.endsWith('/root-question')) return 'candidates' in data && Array.isArray(data.candidates) && 'objects' in data && Array.isArray(data.objects)
  if (route === 'source-catalog/search') return 'items' in data && Array.isArray(data.items) && 'sources' in data && Array.isArray(data.sources)
  if (route.startsWith('intake/drafts')) return 'id' in data && 'values' in data && 'sources' in data && Array.isArray(data.sources)
  if (route.startsWith('sessions?')) return Array.isArray(data)
  return true
}

/** Do not show the last topic's data, even for the frame before an effect runs. */
export function useRead<T>(route: string | null, body?: unknown, keepDuringRefresh = false) {
  const payload = JSON.stringify(body)
  const [attempt, setAttempt] = useState(0)
  const reload = useCallback(() => setAttempt(n => n + 1), [])
  const [result, setResult] = useState<{
    route: string; payload: string | undefined; attempt: number; data?: T; error?: string
  }>()
  useEffect(() => {
    if (!route) { setResult(undefined); return }
    if (!keepDuringRefresh) setResult(undefined)
    const ctl = new AbortController()
    const key = { route, payload, attempt }
    void request<T>(route, payload ? JSON.parse(payload) : undefined, ctl.signal).then(data => {
      if (ctl.signal.aborted) return
      if (!validPage(route, data)) {
        setResult({ ...key, error: '科研服务返回的数据不完整，请检查版本。' })
      } else setResult({ ...key, data })
    }, error => {
      if (!ctl.signal.aborted) setResult({ ...key, error: message(error) })
    })
    return () => ctl.abort()
  }, [route, payload, attempt, keepDuringRefresh])
  const current = result && result.route === route && result.payload === payload &&
    (result.attempt === attempt || (keepDuringRefresh && result.data)) ? result : null
  return { data: current?.data, error: current?.error, reload, loading: !!route && !current }
}

/** Serialize explicit actions. Changing topic/unmounting invalidates their continuations. */
export function useAction() {
  const pending = useRef<AbortController | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useLayoutEffect(() => () => pending.current?.abort(), [])
  const cancel = useCallback(() => {
    if (!pending.current) return
    pending.current.abort()
    pending.current = null
    setBusy(false)
  }, [])
  const run = useCallback(async (action: (signal: AbortSignal) => Promise<void>) => {
    if (pending.current) return
    const ctl = new AbortController()
    pending.current = ctl
    setBusy(true)
    setError('')
    try {
      await action(ctl.signal)
    } catch (reason) {
      if (!ctl.signal.aborted) setError(message(reason))
    } finally {
      if (pending.current === ctl) pending.current = null
      if (!ctl.signal.aborted) setBusy(false)
    }
  }, [])
  return { busy, error, setError, run, cancel }
}

export function Notice({ error, retry }: { error?: string | undefined; retry?: () => void }) {
  if (!error) return null
  return <div className="wi-line wi-error" role="alert"><span>{error}</span>
    {retry && <Button size="sm" variant="outline" onClick={retry}>重试</Button>}
  </div>
}

/** Radix's global modal mode mutates the host's scroll and pointer state. Use a local
 * backdrop and keyboard loop instead, in the scoped PortalContainerProvider. */
export function Panel({ title, description, wide, busy, children, footer, close }: {
  title: string; description?: string; wide?: boolean; busy?: boolean; children: ReactNode
  footer?: ReactNode; close: () => void
}) {
  const opener = useRef(document.activeElement)
  const panelBody = useRef<HTMLDivElement>(null)
  const positions = useRef(new Map<string, number>())
  useLayoutEffect(() => {
    const node = panelBody.current
    if (!node) return
    node.scrollTop = positions.current.get(title) ?? 0
    node.querySelector<HTMLElement>('input:not([disabled]),textarea:not([disabled])')?.focus({ preventScroll: true })
  }, [title])
  return <Dialog open modal={false} onOpenChange={open => { if (!open && !busy) close() }}>
    <div className="wi-shade" aria-hidden="true" />
    <DialogContent className="wi-panel" data-wide={!!wide} aria-modal="true" showCloseButton={!busy}
      onInteractOutside={event => event.preventDefault()}
      onCloseAutoFocus={event => {
        event.preventDefault()
        if (opener.current instanceof HTMLElement && opener.current.isConnected) opener.current.focus({ preventScroll: true })
      }}>
      <DialogHeader><DialogTitle>{title}</DialogTitle>{description ? <DialogDescription>{description}</DialogDescription> : null}</DialogHeader>
      <DialogBody ref={panelBody} onScroll={event => positions.current.set(title, event.currentTarget.scrollTop)}>{children}</DialogBody>
      {footer && <DialogFooter>{footer}</DialogFooter>}
    </DialogContent>
  </Dialog>
}
