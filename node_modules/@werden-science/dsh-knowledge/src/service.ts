import { HarnessError } from '@deepseek-ai/dsh-error'
import type { MaterialRetriever } from '@werden-science/dsh-contracts'
import {
  resolveSessionDomainKnowledge,
  type CondensePaperResult,
  type DomainInsight,
  type DomainKnowledgeIngestProvider,
  type DomainKnowledgeService,
  type InsightReviewAction,
  type KnowledgeDegradedReason,
  type KnowledgeDistillProgress,
  type KnowledgeDistillResult,
  type KnowledgeModelSelection,
  type KnowledgeSummary,
  type SessionContextBinding,
} from '@werden-science/dsh-contracts'
import type { WerdenWorkspaceService } from '@werden-science/dsh-workspace'
import { checkInsight } from './adversarial-checker.ts'
import { extractCard } from './card-extractor.ts'
import { KnowledgeDegradedError, type KnowledgeLlmRunner } from './llm-runner.ts'
import { distillTopic } from './thread-distiller.ts'

export interface KnowledgeEngineOptions {
  /** New cards needed before an idle queue triggers a strong-model distill. */
  readonly distillThreshold: number
  /** Debounce between the queue going idle and the distill starting. */
  readonly distillDelayMs: number
  /** Upper bound for one topic distill including counter-evidence checks. */
  readonly distillTimeoutMs: number
  /** Counter-evidence checks per distill round. */
  readonly maxChecksPerRound: number
}

export const DEFAULT_ENGINE_OPTIONS: KnowledgeEngineOptions = Object.freeze({
  distillThreshold: 3, distillDelayMs: 4000, distillTimeoutMs: 600_000, maxChecksPerRound: 6,
})

type Timer = ReturnType<typeof setTimeout>

/**
 * The plugin's single engine: the ingest provider for the `condensing` stage, the read/review service for the
 * Bridge, and the topic-level distill scheduler. Everything it writes goes through `ws.knowledge`.
 */
export class KnowledgeEngine implements DomainKnowledgeIngestProvider, DomainKnowledgeService {
  readonly #lifetime = new AbortController()
  readonly #running = new Map<string, Promise<void>>()
  readonly #progress = new Map<string, KnowledgeDistillProgress>()
  readonly #timers = new Map<string, Timer>()
  #lastGlobalReason: KnowledgeDegradedReason | null = null
  #lastCleanCondenseAt = 0

  constructor(
    private readonly ws: WerdenWorkspaceService,
    private readonly runner: KnowledgeLlmRunner,
    private readonly retriever: () => MaterialRetriever | undefined,
    private readonly options: KnowledgeEngineOptions = DEFAULT_ENGINE_OPTIONS,
  ) {}

  // ── ingest provider ──────────────────────────────────────

  autoExtractEnabled(): boolean {
    return this.ws.preferences.getPreferences().domainKnowledgeAutoExtract !== false
  }

  async condensePaper(request: { readonly paperId: string; readonly parseId: string; readonly signal: AbortSignal }): Promise<CondensePaperResult> {
    const signal = AbortSignal.any([request.signal, this.#lifetime.signal])
    try {
      const result = await extractCard(this.ws, this.runner, { paperId: request.paperId, parseId: request.parseId, signal })
      this.#lastGlobalReason = null
      this.#lastCleanCondenseAt = Date.now()
      return { status: 'done', topicIds: result.topicIds, cardId: result.cardId }
    } catch (cause) {
      request.signal.throwIfAborted()
      // Disposed mid-extraction: the in-flight paper settles as degraded instead of surfacing the lifetime abort.
      if (this.#lifetime.signal.aborted) return { status: 'degraded', topicIds: this.ws.paperCatalog.get(request.paperId)?.topicIds ?? [], reason: 'KNOWLEDGE_DISABLED' }
      if (cause instanceof KnowledgeDegradedError) {
        if (cause.reason !== 'KNOWLEDGE_PARSE_MISSING') this.#lastGlobalReason = cause.reason
        return { status: 'degraded', topicIds: this.ws.paperCatalog.get(request.paperId)?.topicIds ?? [], reason: cause.reason }
      }
      this.#lastGlobalReason = cause instanceof HarnessError && cause.code === 'KNOWLEDGE_OUTPUT_INVALID'
        ? 'KNOWLEDGE_OUTPUT_INVALID'
        : 'KNOWLEDGE_LLM_FAILED'
      throw cause
    }
  }

  onQueueIdle(touchedTopicIds: readonly string[]): void {
    for (const topicId of new Set(touchedTopicIds)) {
      if (this.ws.knowledge.stats(topicId).undistilledCardCount >= this.options.distillThreshold) this.schedule(topicId, this.options.distillDelayMs)
    }
  }

  // ── read / review service ───────────────────────────────

  summary(topicId: string | null): KnowledgeSummary {
    const stats = this.ws.knowledge.stats(topicId)
    const state = topicId ? this.ws.knowledge.distillState(topicId) : null
    const lastDistillFailure = state?.status === 'degraded' && state.at > this.#lastCleanCondenseAt ? state.reason : null
    const persistedCondenseFailure = this.latestPersistedCondenseFailure(topicId)
    const reason = this.#lastGlobalReason ?? lastDistillFailure ?? persistedCondenseFailure ?? (this.runner.available() ? null : 'KNOWLEDGE_LLM_UNAVAILABLE')
    const distillProgress = topicId
      ? (this.#progress.get(topicId) ?? null)
      : ([...this.#progress.values()][0] ?? null)
    return {
      ready: true, topicId, ...stats,
      pendingPaperCount: this.ws.materialIngest.condensePendingCount(),
      distilling: topicId ? this.#running.has(topicId) : this.#running.size > 0,
      distillProgress,
      degradedReason: reason,
      lastDistilledAt: state?.at ?? null,
    }
  }

  private latestPersistedCondenseFailure(topicId: string | null): KnowledgeDegradedReason | null {
    const jobs = this.ws.materialIngest?.list?.()
    if (!jobs?.length) return null
    let latest: { reason: string; updatedAt: number } | undefined
    for (const job of jobs) {
      if (job.sourceKind !== 'paper' || job.condenseStatus !== 'degraded' || !job.condenseReason) continue
      if (job.updatedAt <= this.#lastCleanCondenseAt) continue
      if (topicId) {
        const paper = this.ws.paperCatalog?.get?.(job.sourceId)
        if (!paper || !paper.topicIds.includes(topicId)) continue
      }
      if (!latest || job.updatedAt > latest.updatedAt) {
        latest = { reason: job.condenseReason, updatedAt: job.updatedAt }
      }
    }
    return latest ? (latest.reason as KnowledgeDegradedReason) : null
  }

  listInsights(query: { readonly topicId?: string | null; readonly kind?: DomainInsight['kind']; readonly status?: DomainInsight['status']; readonly limit?: number }) {
    return this.ws.knowledge.listInsights(query)
  }

  inspectInsight(insightId: string) {
    const insight = this.ws.knowledge.getInsight(insightId)
    return insight ? { insight, evidence: this.ws.knowledge.listEvidence(insightId) } : null
  }

  review(insightId: string, action: InsightReviewAction, expectedRevision: number) {
    return this.ws.knowledge.review(insightId, action, expectedRevision)
  }

  listThreads(topicId: string) {
    return this.ws.knowledge.listThreads(topicId)
  }

  /** Starts a distill now (or reports why not). Never awaits the model; progress shows up through summary(). */
  distill(topicId: string, options: { readonly force?: boolean } = {}): KnowledgeDistillResult {
    if (this.#lifetime.signal.aborted) return { status: 'degraded', reason: 'KNOWLEDGE_DISABLED', topicId }
    if (!this.ws.snapshot(topicId).topics.length) return { status: 'degraded', reason: 'UNKNOWN_TOPIC', topicId }
    if (this.#running.has(topicId)) return { status: 'running', topicId }
    const stats = this.ws.knowledge.stats(topicId)
    // A manual request distills any new card; `force` re-distills even when every card was already used.
    if (!stats.cardCount || (!options.force && stats.undistilledCardCount === 0)) return { status: 'idle', topicId }
    if (!this.runner.available()) return { status: 'degraded', reason: 'KNOWLEDGE_LLM_UNAVAILABLE', topicId }
    const pendingTimer = this.#timers.get(topicId)
    if (pendingTimer) { clearTimeout(pendingTimer); this.#timers.delete(topicId) }
    this.start(topicId)
    return { status: 'started', topicId }
  }

  /** Waits for every scheduled and running distill. Tests and graceful shutdown use this. */
  async idle(): Promise<void> {
    while (this.#timers.size || this.#running.size) {
      if (this.#timers.size && !this.#running.size) {
        for (const [topicId, timer] of this.#timers) { clearTimeout(timer); this.#timers.delete(topicId); this.start(topicId) }
      }
      await Promise.allSettled([...this.#running.values()])
    }
  }

  async dispose(): Promise<void> {
    this.#lifetime.abort(new KnowledgeDegradedError('KNOWLEDGE_DISABLED', '领域知识插件已停用'))
    for (const timer of this.#timers.values()) clearTimeout(timer)
    this.#timers.clear()
    await Promise.allSettled([...this.#running.values()])
    this.#progress.clear()
  }

  // ── distill scheduling ─────────────────────────────────

  private emitProgress(topicId: string, progress: KnowledgeDistillProgress | null) {
    if (progress) {
      this.#progress.set(topicId, progress)
    } else {
      this.#progress.delete(topicId)
    }
    if (this.#lifetime.signal.aborted) return
    this.ws.appendEvent?.('knowledge-updated', progress
      ? {
          topicId,
          phase: progress.stage,
          step: progress.step,
          totalSteps: progress.totalSteps,
          cardCount: progress.cardCount,
          ...(progress.checkedCount !== undefined ? { checkedCount: progress.checkedCount } : {}),
          ...(progress.checkTotal !== undefined ? { checkTotal: progress.checkTotal } : {}),
        }
      : { topicId, phase: 'idle' })
  }

  private schedule(topicId: string, delay: number) {
    if (this.#lifetime.signal.aborted || this.#running.has(topicId)) return
    clearTimeout(this.#timers.get(topicId))
    const timer = setTimeout(() => { this.#timers.delete(topicId); this.start(topicId) }, delay)
    timer.unref?.()
    this.#timers.set(topicId, timer)
  }

  private start(topicId: string) {
    if (this.#lifetime.signal.aborted || this.#running.has(topicId)) return
    const startedAt = Date.now()
    const cardCount = this.ws.knowledge.stats(topicId).cardCount
    this.emitProgress(topicId, {
      stage: 'preparing',
      step: 1,
      totalSteps: 3,
      cardCount,
      label: cardCount > 0 ? `归拢 ${cardCount} 篇贡献卡` : '准备蒸馏上下文',
      startedAt,
    })
    const task = this.runDistill(topicId, startedAt, cardCount).finally(() => {
      this.#running.delete(topicId)
      this.emitProgress(topicId, null)
    })
    this.#running.set(topicId, task)
  }

  private async runDistill(topicId: string, startedAt = Date.now(), initialCardCount = this.ws.knowledge.stats(topicId).cardCount): Promise<void> {
    const signal = AbortSignal.any([this.#lifetime.signal, AbortSignal.timeout(this.options.distillTimeoutMs)])
    let failureReason: KnowledgeDegradedReason = 'KNOWLEDGE_LLM_FAILED'
    let insightsCreated = 0
    try {
      await Promise.resolve()
      signal.throwIfAborted()
      this.emitProgress(topicId, {
        stage: 'distilling',
        step: 2,
        totalSteps: 3,
        cardCount: initialCardCount,
        label: '强模型提炼洞察与脉络',
        startedAt,
      })
      const { cards, output } = await distillTopic(this.ws, this.runner, topicId, signal)
      if (!cards.length) { this.ws.knowledge.recordDistill(topicId, { at: Date.now(), status: 'skipped', reason: null, insightsCreated: 0 }); return }
      // No usable candidate is different from deduplication of a valid candidate during persistence.
      if (!output.insights.length) throw new KnowledgeDegradedError('KNOWLEDGE_NO_VALID_INSIGHTS', '未产出可用洞察，贡献卡保留待蒸馏')
      failureReason = 'KNOWLEDGE_STORE_FAILED'
      const fresh: string[] = []
      // Persist the whole round in one transaction so a crash never leaves threads without their insights.
      this.ws.transaction(() => {
        if (output.threads.length) this.ws.knowledge.replaceThreads(topicId, output.threads)
        for (const insight of output.insights) {
          const evidence = [
            ...insight.support.map(e => ({ stance: 'support' as const, sourceKind: e.anchorId ? 'paper' as const : 'author-claim' as const, paperId: e.card.paperId, anchorId: e.anchorId, readDepth: e.card.doc.readDepth, claim: e.claim, ...(e.excerpt ? { excerpt: e.excerpt } : {}) })),
            ...insight.contradict.map(e => ({ stance: 'contradict' as const, sourceKind: e.anchorId ? 'paper' as const : 'author-claim' as const, paperId: e.card.paperId, anchorId: e.anchorId, readDepth: e.card.doc.readDepth, claim: e.claim, ...(e.excerpt ? { excerpt: e.excerpt } : {}) })),
          ]
          const { insight: stored, created } = this.ws.knowledge.createInsight({
            topicId, kind: insight.kind, confidence: insight.confidence, evidence,
            draft: { ...insight.draft, counterEvidenceStatus: { state: 'not-searched', scope: '等待反例审查', checkedAt: Date.now() } },
          })
          if (created) fresh.push(stored.insightId)
        }
        this.ws.knowledge.markCardsDistilled(cards.filter(card => !card.distilled).map(card => card.cardId))
      })
      // A failure after commit must not erase the count or report rolled-back rows as created.
      insightsCreated = fresh.length
      failureReason = 'KNOWLEDGE_COUNTER_CHECK_FAILED'
      const checkTargets = fresh.slice(0, this.options.maxChecksPerRound)
      for (let index = 0; index < checkTargets.length; index++) {
        signal.throwIfAborted()
        this.emitProgress(topicId, {
          stage: 'checking',
          step: 3,
          totalSteps: 3,
          cardCount: cards.length,
          checkedCount: index,
          checkTotal: checkTargets.length,
          label: `反证核查 ${index}/${checkTargets.length}`,
          startedAt,
        })
        await checkInsight(this.ws, this.runner, checkTargets[index]!, { retriever: this.retriever(), signal })
        this.emitProgress(topicId, {
          stage: 'checking',
          step: 3,
          totalSteps: 3,
          cardCount: cards.length,
          checkedCount: index + 1,
          checkTotal: checkTargets.length,
          label: `反证核查 ${index + 1}/${checkTargets.length}`,
          startedAt,
        })
      }
      signal.throwIfAborted()
      failureReason = 'KNOWLEDGE_STORE_FAILED'
      this.ws.knowledge.recordDistill(topicId, { at: Date.now(), status: 'done', reason: output.rejected ? `${output.rejected} 条洞察未通过准入校验` : null, insightsCreated })
      this.#lastGlobalReason = null
    } catch (cause) {
      if (this.#lifetime.signal.aborted) return
      const reason = signal.aborted ? 'TIMEOUT' : cause instanceof KnowledgeDegradedError ? cause.reason : failureReason
      this.#lastGlobalReason = reason
      this.ws.knowledge.recordDistill(topicId, { at: Date.now(), status: 'degraded', reason, insightsCreated })
    }
  }

  // ── session switch ─────────────────────────────────────

  sessionEnabled(binding: SessionContextBinding): boolean {
    const override = this.ws.getSessionContextOptions(binding.sessionId).domainKnowledge
    return resolveSessionDomainKnowledge(override, this.ws.preferences.getPreferences().domainKnowledgeDefaultInChat)
  }
}

/** Tracks the host default model from the documented catalog (H52) so synchronous checks can use it. */
export class HostDefaultModel {
  #selection: KnowledgeModelSelection | undefined
  #pending: Promise<void> | undefined

  constructor(private readonly catalog: () => Promise<{ default?: { provider?: unknown; model?: unknown; reasoningEffort?: unknown } } | undefined>) {}

  current(): KnowledgeModelSelection | undefined {
    if (!this.#selection) void this.refresh()
    return this.#selection
  }

  async ensureReady(signal?: AbortSignal): Promise<KnowledgeModelSelection | undefined> {
    signal?.throwIfAborted()
    if (this.#selection) return this.#selection
    const pending = this.refresh()
    if (!signal) {
      await pending
      return this.#selection
    }
    await new Promise<void>((resolve, reject) => {
      if (signal.aborted) { reject(signal.reason); return }
      const onAbort = () => reject(signal.reason)
      signal.addEventListener('abort', onAbort, { once: true })
      pending.then(
        () => { signal.removeEventListener('abort', onAbort); resolve() },
        error => { signal.removeEventListener('abort', onAbort); reject(error) },
      )
    })
    signal.throwIfAborted()
    return this.#selection
  }

  refresh(): Promise<void> {
    this.#pending ??= this.catalog().then(catalog => {
      const picked = catalog?.default
      if (picked && typeof picked.provider === 'string' && picked.provider && typeof picked.model === 'string' && picked.model) {
        this.#selection = { provider: picked.provider, model: picked.model, ...(typeof picked.reasoningEffort === 'string' && picked.reasoningEffort ? { reasoningEffort: picked.reasoningEffort } : {}) }
      }
    }, (_catalogUnavailable: unknown) => {
      // The host catalog is optional on older baselines: keep the previous selection and report unavailability upstream.
    }).finally(() => { this.#pending = undefined })
    return this.#pending
  }
}
