import { useEffect, useRef, useState } from 'react'
import { request } from './hub-http.ts'
import type { IngestSnapshot, IngestStage } from './registry/blocks/agent-ui/research-workbench/library-contract.ts'

/** Mirrors the bridge's `knowledge/summary` distillProgress payload. */
export interface KnowledgeDistillProgressDto {
  stage: 'preparing' | 'distilling' | 'checking'
  step: number
  totalSteps: number
  cardCount: number
  checkedCount?: number
  checkTotal?: number
  label: string
  startedAt: number
}

/** Mirrors the bridge's `knowledge/summary` payload. */
export interface KnowledgeSummaryDto {
  ready: boolean
  topicId: string | null
  cardCount: number
  insightCount: number
  deadEndCount: number
  reviewedCount: number
  pendingPaperCount: number
  undistilledCardCount: number
  distilling: boolean
  distillProgress?: KnowledgeDistillProgressDto | null
  degradedReason: string | null
  lastDistilledAt: number | null
}

/** Mirrors the bridge's `POST knowledge/distill` response. */
export interface KnowledgeDistillResultDto {
  status: 'started' | 'running' | 'idle' | 'degraded'
  reason?: string
  topicId: string
}

export interface KnowledgeDistillNotice {
  tone: 'info' | 'success' | 'warning'
  text: string
}

/** Mirrors the bridge's `knowledge/summary` envelope: the route answers `{ summary }`. */
export interface KnowledgeSummaryEnvelope {
  summary: KnowledgeSummaryDto
}

/** Reject a malformed envelope instead of storing it and rendering an invented chip state. */
function summaryOf(payload: unknown): KnowledgeSummaryDto {
  const value = (payload as KnowledgeSummaryEnvelope | null | undefined)?.summary
  if (!value || typeof value !== 'object' || typeof value.ready !== 'boolean') throw new Error('领域知识摘要格式无效')
  return value
}

/** Mirrors the bridge's `sessions/:id/context-options` payload; `domainKnowledge: null` means follow the global default. */
export interface KnowledgeContextOptionsDto {
  domainKnowledge: boolean | null
  effective: { domainKnowledge: boolean }
}

/** Reject malformed payloads instead of rendering an invented switch state. */
function isContextOptions(value: unknown): value is KnowledgeContextOptionsDto {
  if (!value || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  if (record.domainKnowledge !== null && typeof record.domainKnowledge !== 'boolean') return false
  const effective = record.effective as Record<string, unknown> | null | undefined
  return !!effective && typeof effective === 'object' && typeof effective.domainKnowledge === 'boolean'
}

interface Options {
  enabled: boolean
  topicId: string | undefined
  sessionId: string | undefined
  refreshKey?: unknown
}

const unavailable = '领域知识状态不可用。'

/** Degraded reasons come from `KNOWLEDGE_DEGRADED_REASONS`; unknown codes are shown verbatim. */
const REASON_TEXT: Record<string, string> = {
  KNOWLEDGE_DISABLED: '领域知识插件未启用。',
  KNOWLEDGE_LLM_UNAVAILABLE: '没有可用的模型，领域知识暂时无法抽取。',
  MISSING_CREDENTIAL: '缺少模型凭据，领域知识暂时无法抽取。',
  KNOWLEDGE_OUTPUT_INVALID: '模型输出无效，本次抽取已降级。',
  KNOWLEDGE_PARSE_MISSING: '缺少解析产物，无法抽取领域知识。',
  NO_ADAPTER: '没有可用的模型适配器。',
}
export function knowledgeReasonText(reason: string | null): string {
  return reason ? REASON_TEXT[reason] ?? reason : ''
}

/** Formats the immediate user feedback shown right after clicking `立即蒸馏` / `重新蒸馏`. */
export function knowledgeDistillFeedback(result: KnowledgeDistillResultDto): KnowledgeDistillNotice {
  switch (result.status) {
    case 'started':
      return { tone: 'info', text: '已开始后台蒸馏，可继续对话，完成后自动更新。' }
    case 'running':
      return { tone: 'info', text: '后台蒸馏正在进行中，可继续对话，完成后自动更新。' }
    case 'idle':
      return { tone: 'info', text: '当前暂无可蒸馏的论文贡献卡。' }
    case 'degraded':
      return { tone: 'warning', text: knowledgeReasonText(result.reason ?? null) || '后台蒸馏未能启动。' }
  }
}

const ACTIVE_INGEST_STAGES = new Set<IngestStage>(['queued', 'parsing', 'deriving', 'embedding', 'condensing'])

/** The composer chip's four states; `pending` also covers "not loaded yet" and "no insights yet". */
export function knowledgeChipState(
  summary: KnowledgeSummaryDto | undefined,
  error: string,
  effective: boolean | undefined,
  options?: { degraded?: boolean },
): 'on' | 'off' | 'pending' | 'unavailable' {
  if (error || (summary !== undefined && !summary.ready)) return 'unavailable'
  if (summary === undefined) return 'pending'
  if (effective === false) return 'off'
  if (summary.insightCount > 0) return 'on'
  if (summary.degradedReason?.trim() || options?.degraded) return 'unavailable'
  return 'pending'
}

export interface KnowledgeDisplayInput {
  summary: KnowledgeSummaryDto | undefined
  error: string
  contextError: string
  effective: boolean | undefined
  ingest: IngestSnapshot | undefined
}

export interface KnowledgeDisplayState {
  state: 'on' | 'off' | 'pending' | 'unavailable'
  progress?: { done: number; total: number }
  reason: string
}

/**
 * Derives honest composer chip state, active extraction progress, and degraded reason.
 * Never fabricates `抽取中 (0/N)` when the ingest queue is paused, idle, or all jobs failed/degraded,
 * and always surfaces `summary.degradedReason` even when `summary.ready === true`.
 */
export function deriveKnowledgeDisplay({
  summary,
  error,
  contextError,
  effective,
  ingest,
}: KnowledgeDisplayInput): KnowledgeDisplayState {
  const jobs = ingest?.jobs ?? []
  const condenseJobs = jobs.filter(job => job.condenseStatus !== undefined)
  const paused = Boolean(ingest?.paused)
  const activeCondenseJobs = paused
    ? []
    : condenseJobs.filter(
        job =>
          ACTIVE_INGEST_STAGES.has(job.stage) &&
          !job.condenseDone &&
          job.condenseStatus !== 'skipped' &&
          job.condenseStatus !== 'degraded',
      )
  const failedCondenseJobs = condenseJobs.filter(job => job.stage === 'failed')
  const degradedCondenseJobs = condenseJobs.filter(job => job.condenseStatus === 'degraded')
  const allCondenseFailed =
    condenseJobs.length > 0 && activeCondenseJobs.length === 0 && failedCondenseJobs.length === condenseJobs.length
  const condenseDegradedWithoutInsights =
    activeCondenseJobs.length === 0 &&
    (allCondenseFailed ||
      (degradedCondenseJobs.length > 0 && !condenseJobs.some(job => job.condenseDone)))

  const reasons: string[] = []
  const pushReason = (message: string) => {
    const trimmed = message.trim()
    if (trimmed && !reasons.includes(trimmed)) reasons.push(trimmed)
  }

  if (summary?.degradedReason) pushReason(knowledgeReasonText(summary.degradedReason))
  for (const job of degradedCondenseJobs) {
    if (job.condenseReason) pushReason(knowledgeReasonText(job.condenseReason))
  }
  if (degradedCondenseJobs.length > 0 && reasons.length === 0) {
    pushReason('部分论文领域知识抽取已降级，请检查模型配置后重试。')
  }
  if (allCondenseFailed) {
    const codes = [...new Set(failedCondenseJobs.map(job => job.errorCode?.trim()).filter(Boolean))]
    pushReason(
      codes.length > 0
        ? `入库抽取全部失败（${codes.join('、')}），领域知识暂不可用。`
        : '入库队列中的论文均已失败，领域知识暂不可用。',
    )
  }
  if (paused && condenseJobs.length > 0 && (summary?.insightCount ?? 0) === 0 && !allCondenseFailed) {
    pushReason('入库队列已暂停，恢复后将继续抽取领域知识。')
  }
  pushReason(error)
  pushReason(contextError)

  const state = knowledgeChipState(summary, error, effective, {
    degraded: condenseDegradedWithoutInsights,
  })

  const eligibleProgressJobs = condenseJobs.filter(
    job =>
      job.stage !== 'failed' &&
      job.stage !== 'paused' &&
      job.condenseStatus !== 'skipped' &&
      job.condenseStatus !== 'degraded',
  )
  const progress =
    summary &&
    summary.insightCount === 0 &&
    state === 'pending' &&
    !paused &&
    activeCondenseJobs.length > 0 &&
    eligibleProgressJobs.length > 0
      ? {
          done: eligibleProgressJobs.filter(job => job.condenseDone).length,
          total: eligibleProgressJobs.length,
        }
      : undefined

  return {
    state,
    ...(progress ? { progress } : {}),
    reason: reasons.join(' '),
  }
}

/**
 * Reads the topic summary and the per-session knowledge switch. Every state is reported as-is:
 * a missing route or a disabled plugin yields `ready: false` instead of an invented default.
 */
export function useKnowledge(options: Options) {
  const { enabled, topicId, sessionId, refreshKey } = options
  const [summary, setSummary] = useState<KnowledgeSummaryDto>()
  const [context, setContext] = useState<KnowledgeContextOptionsDto>()
  const [error, setError] = useState('')
  const [contextError, setContextError] = useState('')
  const [distillNotice, setDistillNotice] = useState<KnowledgeDistillNotice | null>(null)
  const [busy, setBusy] = useState(false)
  const [revision, reload] = useState(0)
  const life = useRef<AbortController | null>(null)
  const summaryVersion = useRef(0)
  const contextVersion = useRef(0)
  const pending = useRef(new Set<string>())
  const wasDistilling = useRef(false)

  useEffect(() => {
    setDistillNotice(null)
    wasDistilling.current = false
  }, [enabled, topicId])

  useEffect(() => {
    if (!distillNotice || distillNotice.tone !== 'success') return
    const timer = setTimeout(() => setDistillNotice(null), 6_000)
    return () => clearTimeout(timer)
  }, [distillNotice])

  const activeSummary = enabled && summary?.topicId === (topicId ?? null) ? summary : undefined

  // Fallback progress poll while a background distillation is active so stage transitions and
  // completion still refresh promptly even if an SSE event is coalesced or delayed.
  useEffect(() => {
    if (!enabled || !activeSummary?.distilling) return
    const timer = setInterval(() => reload(n => n + 1), 2_000)
    return () => clearInterval(timer)
  }, [enabled, activeSummary?.distilling])

  useEffect(() => {
    const ac = new AbortController()
    life.current = enabled ? ac : null
    setError('')
    if (!enabled) { setSummary(undefined); return () => { ac.abort(); life.current = null; pending.current.clear() } }
    const version = ++summaryVersion.current
    const route = topicId ? `knowledge/summary?topicId=${encodeURIComponent(topicId)}` : 'knowledge/summary'
    let retry: ReturnType<typeof setTimeout> | undefined
    let attempts = 0
    // A host client re-sync can abort the first read; never let one abort leave the panel
    // permanently empty. Retry a few times, then poll slowly until a summary arrives.
    const load = () => {
      if (ac.signal.aborted) return
      void request<KnowledgeSummaryEnvelope>(route, undefined, ac.signal).then(envelope => {
        if (ac.signal.aborted || summaryVersion.current !== version) return
        const value = summaryOf(envelope)
        attempts = 0
        if (value.distilling) {
          wasDistilling.current = true
        } else if (wasDistilling.current) {
          wasDistilling.current = false
          setDistillNotice(value.degradedReason ? null : { tone: 'success', text: '后台蒸馏已完成，洞察已自动更新。' })
        }
        setSummary(value)
        setError('')
      }).catch((failure: unknown) => {
        if (ac.signal.aborted || summaryVersion.current !== version) return
        attempts += 1
        // Keep any previous summary; only report a hard error after the retry budget.
        if (attempts >= 3) setError(failure instanceof Error && failure.message ? `${unavailable}（${failure.message}）` : unavailable)
        const delay = attempts >= 3 ? 5_000 : attempts * 700
        retry = setTimeout(load, delay)
      })
    }
    load()
    return () => { ac.abort(); life.current = null; pending.current.clear(); if (retry) clearTimeout(retry) }
  }, [enabled, topicId, revision])

  // `refreshKey` changes on every workspace event. Aborting the read on each one left the
  // panel permanently empty, so coalesce bursts and refetch instead of racing them.
  useEffect(() => {
    if (!enabled) return
    const timer = setTimeout(() => reload(n => n + 1), 400)
    return () => clearTimeout(timer)
  }, [enabled, refreshKey])

  useEffect(() => {
    setContext(undefined)
    setContextError('')
    if (!enabled || !sessionId) return
    const ac = new AbortController()
    const version = ++contextVersion.current
    void request<KnowledgeContextOptionsDto>(`sessions/${encodeURIComponent(sessionId)}/context-options`, undefined, ac.signal)
      .then(value => { if (!ac.signal.aborted && contextVersion.current === version) setContext(isContextOptions(value) ? value : undefined) })
      .catch(() => { if (!ac.signal.aborted && contextVersion.current === version) setContextError('本会话开关状态不可用。') })
    return () => ac.abort()
  }, [enabled, sessionId])

  function run(key: string, action: (signal: AbortSignal) => Promise<void>) {
    const controller = life.current
    if (!enabled || !controller || controller.signal.aborted) return
    if (pending.current.has(key)) return
    pending.current.add(key)
    setBusy(true)
    void action(controller.signal).catch(() => {
      if (!controller.signal.aborted) setError(unavailable)
    }).finally(() => {
      if (!controller.signal.aborted) {
        pending.current.delete(key)
        setBusy(false)
      }
    })
  }

  function setOverride(value: boolean | null) {
    const id = sessionId
    if (!id) return
    run('override', async signal => {
      const next = await request<KnowledgeContextOptionsDto>(
        `sessions/${encodeURIComponent(id)}/context-options`,
        { domainKnowledge: value },
        signal,
        'PUT',
      )
      if (!signal.aborted) setContext(isContextOptions(next) ? next : undefined)
    })
  }

  function distill(distillOptions?: { force?: boolean }) {
    const id = topicId
    if (!id) return
    const controller = life.current
    if (!enabled || !controller || controller.signal.aborted) return
    if (pending.current.has('distill')) return
    pending.current.add('distill')
    setBusy(true)
    const body = distillOptions?.force ? { topicId: id, force: true } : { topicId: id }
    void request<KnowledgeDistillResultDto>('knowledge/distill', body, controller.signal)
      .then(result => {
        if (controller.signal.aborted) return
        setDistillNotice(knowledgeDistillFeedback(result))
        if (result.status === 'started' || result.status === 'running') {
          wasDistilling.current = true
          setSummary(prev => prev ? {
            ...prev,
            distilling: true,
            distillProgress: prev.distillProgress ?? {
              stage: 'preparing',
              step: 1,
              totalSteps: 3,
              cardCount: prev.cardCount,
              label: prev.cardCount > 0 ? `归拢 ${prev.cardCount} 篇贡献卡` : '准备蒸馏上下文',
              startedAt: Date.now(),
            },
          } : prev)
        }
        reload(n => n + 1)
      })
      .catch((failure: unknown) => {
        if (controller.signal.aborted) return
        setDistillNotice({
          tone: 'warning',
          text: failure instanceof Error && failure.message ? `启动后台蒸馏失败：${failure.message}` : '启动后台蒸馏失败。',
        })
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          pending.current.delete('distill')
          setBusy(false)
        }
      })
  }

  return { summary: activeSummary, context, error, contextError, distillNotice, busy, setOverride, distill }
}

export function topicKnowledgeProgress(topicId: string | undefined, summary: KnowledgeSummaryDto | undefined,
  papers: readonly { id: string; topicIds?: readonly string[] }[],
  jobs: readonly { sourceId: string; condenseStatus?: string; condenseDone?: boolean }[]) {
  if (!topicId || !summary?.ready || summary.topicId !== topicId || summary.insightCount) return
  const ids = new Set(papers.filter(p => p.topicIds?.includes(topicId)).map(p => p.id))
  const scoped = jobs.filter(job => ids.has(job.sourceId) && (job.condenseStatus === 'pending' || job.condenseStatus === 'done'))
  const done = scoped.filter(job => job.condenseDone).length
  if (done < scoped.length) return { done, total: scoped.length }
}
