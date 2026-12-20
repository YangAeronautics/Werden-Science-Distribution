import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { AutoOrganizeStage, AutoOrganizeStatus, IngestActiveStage, IngestControlAction, IngestJob, IngestStatus, WerdenWorkspaceService } from '@werden-science/dsh-workspace'

type StageDetails = Parameters<WerdenWorkspaceService['materialIngest']['stageDone']>[2]
import { maxLocalParsePdf, missing, paperDirectory, ParseError } from './fulltext.ts'
import { parseUpload } from './upload-segments.ts'
import { scanInbox } from './ingest-inbox.ts'
import { isPaperParseComplete, runPaperParsePipeline, type ParseOptions } from './parse-tools.ts'
import { curatePaperTextMaterials, segmentParseSentences } from './text-curator.ts'
import { extractExperimentEntries } from './experiment-extractor.ts'
import { runExperimentV2Pipeline } from './experiment-v2-pipeline.ts'
import { extractPaperFormalMetadata } from './figure-extractor.ts'
import { enrichPaperFiguresBatch } from './figure-tools.ts'
import { recoverEnrichment, type UnauthorizedFallback } from './enrichment-recovery.ts'

export interface AutoOrganizerOptions extends ParseOptions {
  readonly autoOrganize?: boolean
  readonly autoOrganizeDelayMs?: number
  readonly autoOrganizePollMs?: number
  readonly parsingStageTimeoutMs?: number
  readonly derivingStageTimeoutMs?: number
  readonly embeddingStageTimeoutMs?: number
  readonly llmTimeoutMs?: number
}

async function fingerprint(path: string, signal: AbortSignal) {
  const stat = await lstat(path)
  if (!stat.isFile() || await realpath(path) !== path) throw new ParseError('INVALID_PATH', '仅允许普通文件')
  if (stat.size > maxLocalParsePdf) throw new ParseError('FILE_TOO_LARGE', '本地 PDF 超过 256MB 上限')
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path, { signal })) hash.update(chunk)
  return { blobSha256: hash.digest('hex'), byteSize: stat.size }
}

/** One scanner and one worker per workspace writer. Only the SQLite ledger decides what to run next. */
/** Why an explicit re-parse cannot start; `null` means it can. Pure so the route semantics stay tested without a queue. */
export function reparseGuard(status: Pick<IngestStatus, 'paused' | 'jobs'>, sourceId: string): 'paused' | 'busy' | 'missing' | null {
  if (status.paused) return 'paused'
  const job = status.jobs.find(j => j.sourceId === sourceId)
  if (!job) return 'missing'
  return ['parsing', 'deriving', 'embedding', 'condensing'].includes(job.stage) ? 'busy' : null
}

export class IngestSupervisor {
  private readonly stop = new AbortController()
  private debounce?: ReturnType<typeof setTimeout> | undefined
  private poll?: ReturnType<typeof setInterval> | undefined
  private scanTask?: Promise<void> | undefined
  private worker?: Promise<void> | undefined
  private recovery?: Promise<void> | undefined
  private activeRecovery?: AbortController | undefined
  private readonly unauthorizedFallbacks = new Map<string, UnauthorizedFallback>()
  private active?: AbortController | undefined
  private scanError: string | null = null
  private recoverTimedOutFigures = true
  private stage: AutoOrganizeStage = 'idle'
  private translationLookup?: ((en: string) => string | undefined) | undefined
  /** Topics whose papers got a new knowledge card since the queue last went idle. */
  private readonly condensedTopics = new Set<string>()
  /** Parses where parsing stage skipped V2 LLM extraction so deriving always runs it. */
  private readonly v2SkippedParses = new Set<string>()

  constructor(private readonly ctx: Context, private readonly ws: WerdenWorkspaceService, private readonly options: AutoOrganizerOptions = {}) {
    if (options.autoOrganize !== false) {
      this.scheduleScan()
      const interval = options.autoOrganizePollMs ?? 15000
      if (interval > 0) this.poll = setInterval(() => { if (!this.worker && !this.scanTask) this.scheduleScan(0) }, interval).unref()
    }
  }

  setTranslationLookup(lookup: typeof this.translationLookup) { this.translationLookup = lookup }
  private enabled() { return this.options.autoOrganize !== false && this.ws.preferences?.getPreferences().autoIngest !== false }
  scheduleScan(delay = this.options.autoOrganizeDelayMs ?? 1200) {
    if (this.stop.signal.aborted || this.options.autoOrganize === false) return
    clearTimeout(this.debounce)
    this.debounce = setTimeout(() => {
      this.debounce = undefined
      if (!this.stop.signal.aborted) void this.backgroundScan()
    }, delay).unref()
  }
  notifyPdfAvailable(_paperId: string) { this.scheduleScan() }
  private async backgroundScan() {
    try { if (this.enabled() && !this.ws.materialIngest.isPaused()) await this.scan() }
    catch (err) { if (!this.stop.signal.aborted) this.scanError = errorMessage(err) }
  }
  private *papers(id?: string) {
    if (id) {
      const paper = this.ws.paperCatalog.get(id)
      if (paper) yield paper
      return
    }
    for (let offset = 0; ; offset += 500) {
      const page = this.ws.paperCatalog.list(null, 500, offset)
      yield* page
      if (page.length < 500) return
    }
  }
  private scan(signal?: AbortSignal, onlyPaperId?: string) {
    const combined = signal ? AbortSignal.any([this.stop.signal, signal]) : this.stop.signal
    const task = (this.scanTask ?? Promise.resolve()).catch(() => undefined).then(async () => {
      combined.throwIfAborted()
      this.scanError = null
      for (const paper of this.papers(onlyPaperId)) {
        combined.throwIfAborted()
        try {
          const dir = await paperDirectory(this.ws, paper.paperId)
          const file = await fingerprint(join(dir, 'source.pdf'), combined)
          combined.throwIfAborted()
          this.ws.materialIngest.enqueue({ sourceId: paper.paperId, sourceKind: 'paper', fileExt: '.pdf', title: paper.title, ...file })
        } catch (err) {
          combined.throwIfAborted()
          if (!missing(err)) this.scanError = `${paper.title}：${errorMessage(err)}`
        }
      }
      if (!onlyPaperId) {
        const result = await scanInbox(this.ws, combined)
        if (this.recoverTimedOutFigures && this.enabled() && !this.ws.materialIngest.isPaused()) {
          const store = this.ws.materialIngest
          const interrupted = store.list().filter(job => job.stage === 'failed' && job.errorCode === 'INGEST_TIMEOUT' && job.parseDone && !job.deriveDone)
          if (interrupted.length) {
            const pending = new Set(this.ws.materialGallery.listForRetrieval({})
              .filter(item => ['queued', 'running', 'failed'].includes(item.analysisState ?? 'idle'))
              .map(item => item.paperId))
            for (const job of interrupted) if (pending.has(job.sourceId)) store.retry(job.sourceId)
          }
          this.recoverTimedOutFigures = false
        }
        if (result.errors.length) this.scanError = result.errors.map(e => `${e.filename}：${e.message}`).join('\n')
      }
      combined.throwIfAborted()
      this.wake()
    }).finally(() => { if (this.scanTask === task) this.scanTask = undefined })
    this.scanTask = task
    return task
  }

  private wake() {
    if (this.worker || this.recovery || this.stop.signal.aborted || this.ws.materialIngest.isPaused()) return
    this.worker = Promise.resolve().then(() => this.drain()).catch(err => { this.scanError = errorMessage(err) }).finally(() => { this.worker = undefined; this.stage = 'idle' })
  }
  private async drain() {
    const store = this.ws.materialIngest
    while (!this.stop.signal.aborted && !store.isPaused()) {
      const job = store.claim()
      if (!job) { this.notifyKnowledgeIdle(); return }
      const controller = this.active = new AbortController()
      const limit =
        job.stage === 'embedding'
          ? (this.options.embeddingStageTimeoutMs ?? 600_000)
          : job.stage === 'condensing'
            ? 120_000
            : job.stage === 'deriving'
              ? (this.options.derivingStageTimeoutMs ?? 240_000)
              : (this.options.parsingStageTimeoutMs ?? 180_000)
      const watchdog = setTimeout(() => controller.abort(new ParseError('INGEST_TIMEOUT', '素材入库阶段超时')), limit).unref()
      const signal = AbortSignal.any([controller.signal, this.stop.signal])
      try {
        const result = await this.runStage(job, signal, () => {
          // A large paper may need many model calls. Bound inactivity between completed steps.
          const explicitLimit = job.stage === 'parsing' ? this.options.parsingStageTimeoutMs : this.options.derivingStageTimeoutMs
          if (!signal.aborted && explicitLimit === undefined) watchdog.refresh()
        })
        signal.throwIfAborted()
        store.stageDone(job.sourceId, result.stage, result.details, job.sourceSha256)
      } catch (err) {
        const cause = signal.aborted ? signal.reason : err
        const code = typeof cause?.code === 'string' ? cause.code : 'INGEST_FAILED'
        if (this.stop.signal.aborted || (controller.signal.aborted && !(cause instanceof ParseError))) store.release(job.sourceId, job.sourceSha256)
        // Knowledge extraction is optional: its failure or timeout never marks the paper itself as failed.
        else if (job.stage === 'condensing') store.stageDone(job.sourceId, 'condensing', { condenseStatus: 'degraded', condenseReason: code === 'INGEST_TIMEOUT' ? 'TIMEOUT' : code }, job.sourceSha256)
        else if (job.stage === 'embedding' && (code === 'EMBEDDING_UNAVAILABLE' || code === 'INGEST_TIMEOUT')) store.degradeEmbedding(job.sourceId, code, errorMessage(cause), job.sourceSha256)
        else store.fail(job.sourceId, code, errorMessage(cause), code === 'EMBEDDING_UNAVAILABLE' || code === 'SOURCE_PARSER_UNAVAILABLE', job.sourceSha256)
      } finally { clearTimeout(watchdog); this.active = undefined }
    }
  }
  private async runStage(job: IngestJob, signal: AbortSignal, progress: () => void): Promise<{ stage: IngestActiveStage; details?: StageDetails }> {
    signal.throwIfAborted()
    const { sourceId, stage } = job
    if (stage === 'condensing') return { stage, details: await this.condense(job, signal) }
    if (stage === 'embedding') {
      const retriever = this.ctx.get('werdenRetriever')
      if (!retriever?.indexSource) throw new ParseError('EMBEDDING_UNAVAILABLE', '向量检索组件未启用，可使用关键词检索')
      const result = await retriever.indexSource(sourceId, signal)
      if (result.degraded) throw new ParseError('EMBEDDING_UNAVAILABLE', result.reason || '向量索引尚未就绪')
      return { stage }
    }
    if (job.sourceKind !== 'paper') {
      if (stage === 'parsing') return { stage, details: await parseUpload(this.ws, job, signal) }
      if (stage === 'deriving' && this.ws.materialIngest.uploadSegments(sourceId).length) return { stage }
      throw new ParseError('UPLOAD_SEGMENTS_MISSING', '直传原件缺少可追溯段落')
    }
    const options = this.options
    if (stage === 'parsing') {
      // An explicit re-parse must run the pipeline again; adopting the same-SHA parse would keep the
      // retired extractor forever. The flag is cleared when the new parse is published.
      if (job.forceReparse !== true) {
        // Prefer an existing completed layout (mineru-precise) parse matching source_sha256 over any
        // degraded or incomplete attempt so we never redundantly re-upload to MinerU.
        const candidates = this.ws.textLibrary.listParsesForSource(sourceId, job.sourceSha256)
        for (const candidate of candidates) {
          if (await isPaperParseComplete(this.ws, sourceId, candidate.parseId)) {
            return {
              stage,
              details: {
                parseId: candidate.parseId,
                extractor: candidate.extractor,
                ...(candidate.parseReason ? { parseReason: candidate.parseReason } : {}),
              },
            }
          }
        }
      }
      const parsed = await runPaperParsePipeline({
        ctx: this.ctx,
        ws: this.ws,
        paperId: sourceId,
        expectedSourceSha256: job.sourceSha256,
        skipExperimentV2: true,
        options,
        signal,
        onProgress: progress,
        onStage: st => { this.stage = st },
        onParsed: ({ extractor, reason }) => {
          this.ws.materialIngest.noteExtractor(sourceId, extractor, reason || undefined, job.sourceSha256)
        },
      })
      this.v2SkippedParses.add(`${sourceId}:${parsed.parseId}`)
      return { stage, details: { parseId: parsed.parseId, extractor: parsed.extractor, ...(parsed.reason ? { parseReason: parsed.reason } : {}) } }
    }
    if (stage !== 'deriving') throw new ParseError('INGEST_STAGE_INVALID', '未领取可执行的入库阶段')
    this.stage = 'texts'
    const source = this.ws.materialIngest.getSource(sourceId)
    const latestSentences = this.ws.textLibrary.listSentencesForPaper(sourceId)
    const latestSentenceParseId = latestSentences[0]?.parseId
    const matchedSourceParse =
      this.ws.textLibrary.listParsesForSource(sourceId, job.sourceSha256)[0]?.parseId ??
      this.ws.evidence.parseForSource(sourceId, job.sourceSha256)?.parseId
    const parseId = latestSentenceParseId ?? source?.activeParseId ?? matchedSourceParse ?? undefined
    let sentences = parseId ? this.ws.textLibrary.listSentences(parseId) : []
    if (sentences.length === 0 && parseId) {
      const anchors = this.ws.evidence.anchors(parseId)
      if (anchors.length > 0) {
        const seg = segmentParseSentences(sourceId, parseId, anchors)
        if (seg.sentences.length > 0) {
          sentences = this.ws.textLibrary.saveSentences(parseId, seg.documentChecksum, seg.sentences)
        }
      }
    }
    if (parseId && source && source.activeParseId !== parseId) {
      this.ws.textLibrary.syncActiveParseId(sourceId, parseId)
    }
    if (parseId && sentences.length > 0) {
      const effectiveFetch = options.fetchImpl ?? options.fetch
      // Sub-step 1: Curate text_materials (LLM with per-request timeout + offline heuristic fallback)
      try {
        this.stage = 'texts'
        await curatePaperTextMaterials(this.ws, sourceId, {
          ...options,
          preserveExisting: true,
          ctx: this.ctx,
          parseId,
          ...(this.translationLookup ? { translationLookup: this.translationLookup } : {}),
          signal,
          onUnauthorizedFallback: (entries, eventSeq) => {
            if (entries.length) this.unauthorizedFallbacks.set(sourceId, { parseId, sourceSha256: job.sourceSha256, entries, eventSeq })
          },
        })
      } catch (err) {
        signal.throwIfAborted()
        this.ctx.logger.warn('Text curation degraded for %s: %s', sourceId, errorMessage(err))
      }

      // Sub-step 2: V1 regex + V2 LLM experiment extraction (decoupled from parsing stage)
      progress()
      try {
        this.stage = 'experiments'
        extractExperimentEntries(this.ws, sourceId, { parseId, signal })
        const needExperimentV2 =
          this.v2SkippedParses.delete(`${sourceId}:${parseId}`) ||
          (this.ws.experimentV2.listTableStructures(sourceId, parseId).length === 0 &&
            !this.ws.experimentV2.listMethods(sourceId).some(m => m.migrationStatus === 'v2_ready'))
        if (needExperimentV2) {
          const paperMeta = this.ws.paperCatalog.get(sourceId)
          await runExperimentV2Pipeline({
            ctx: this.ctx,
            ws: this.ws,
            paperId: sourceId,
            parseId,
            ...(paperMeta?.publishedYm ? { publishedYm: paperMeta.publishedYm } : {}),
            ...(paperMeta?.publishedPrecision ? { publishedPrecision: paperMeta.publishedPrecision } : {}),
            ...(effectiveFetch ? { fetch: effectiveFetch } : {}),
            ...(options.llmTimeoutMs !== undefined ? { llmTimeoutMs: options.llmTimeoutMs } : {}),
            signal,
          })
          this.ws.experimentV2.markPaperMigrationStatus(sourceId, 'v2_ready')
        }
      } catch (err) {
        signal.throwIfAborted()
        this.ctx.logger.warn('Experiment V2 extraction degraded for %s: %s', sourceId, errorMessage(err))
      }

      // Sub-step 3: Figure enrichment (visual analysis if configured)
      progress()
      try {
        const pendingFigures = this.ws.materialGallery
          .listForRetrieval({})
          .filter(m => m.paperId === sourceId && m.parseId === parseId &&
            ['queued', 'idle', 'running', 'failed', 'unconfigured'].includes(m.analysisState ?? 'idle'))
        if (pendingFigures.length > 0) {
          this.stage = 'figures'
          await enrichPaperFiguresBatch({
            ctx: this.ctx,
            ws: this.ws,
            paperId: sourceId,
            materialIds: pendingFigures.map(m => m.materialId),
            onProgress: progress,
            options: { ...options, ...(effectiveFetch ? { fetchImpl: effectiveFetch } : {}) },
            signal,
          })
        }
      } catch (err) {
        signal.throwIfAborted()
        this.ctx.logger.warn('Figure enrichment degraded for %s: %s', sourceId, errorMessage(err))
      }

      this.ws.paperCatalog.updateMetadataExt(sourceId, { migrationStatus: 'v3_ready' }, { source: 'auto' })
    }
    return { stage }
  }

  /** Zero-import probe: the knowledge plugin may be absent, disabled, or switched off by the user. */
  private async condense(job: IngestJob, signal: AbortSignal) {
    if (job.sourceKind !== 'paper') return { condenseStatus: 'skipped' as const, condenseReason: 'NOT_A_PAPER' }
    const knowledge = this.ctx.get('werdenKnowledgeIngest')
    if (!knowledge) return { condenseStatus: 'skipped' as const, condenseReason: 'KNOWLEDGE_DISABLED' }
    if (!knowledge.autoExtractEnabled()) return { condenseStatus: 'skipped' as const, condenseReason: 'AUTO_EXTRACT_OFF' }
    const parseId =
      this.ws.materialIngest.getSource(job.sourceId)?.activeParseId ??
      this.ws.textLibrary.listSentencesForPaper(job.sourceId)[0]?.parseId ??
      this.ws.evidence.parseForSource(job.sourceId, job.sourceSha256)?.parseId
    if (!parseId) return { condenseStatus: 'degraded' as const, condenseReason: 'KNOWLEDGE_PARSE_MISSING' }
    const result = await knowledge.condensePaper({ paperId: job.sourceId, parseId, signal })
    if (result.status === 'done') for (const topicId of result.topicIds) this.condensedTopics.add(topicId)
    return { condenseStatus: result.status, ...(result.reason ? { condenseReason: result.reason } : {}) }
  }
  private notifyKnowledgeIdle() {
    if (!this.condensedTopics.size) return
    const touched = [...this.condensedTopics]
    this.condensedTopics.clear()
    try {
      this.ctx.get('werdenKnowledgeIngest')?.onQueueIdle(touched)
    } catch (cause) {
      // Topic-level distilling is a separate rhythm; a scheduler fault must not stop paper ingest.
      this.scanError = `领域知识调度失败：${errorMessage(cause)}`
    }
  }

  getStatus(): IngestStatus {
    const jobs = this.ws.materialIngest.list()
    return { jobs, total: jobs.length, done: jobs.filter(j => j.stage === 'ready').length, paused: this.ws.materialIngest.isPaused(), running: !!this.active, lastError: this.scanError ?? jobs.find(j => j.stage === 'failed')?.errorMessage ?? null }
  }
  async control(action: IngestControlAction, sourceId?: string, signal?: AbortSignal): Promise<IngestStatus> {
    signal?.throwIfAborted()
    this.stop.signal.throwIfAborted()
    const store = this.ws.materialIngest
    if (action === 'scan') await this.scan(signal)
    else if (action === 'pause') {
      store.setPaused(true)
      this.active?.abort()
      this.activeRecovery?.abort()
      await Promise.allSettled([this.worker, this.recovery])
    }
    else {
      if (action === 'resume') store.setPaused(false)
      else if (action === 'retry-failed') store.retry()
      else if (sourceId && action === 'prioritize') store.prioritize(sourceId)
      else if (sourceId && action === 'retry-one') store.retry(sourceId)
      else if (action === 'requeue-condensing') store.requeueCondensing(sourceId)
      else throw new ParseError('INVALID_ARGS', '入库控制动作或源 ID 无效')
      this.wake()
    }
    return this.getStatus()
  }
  /**
   * Explicit re-parse (not a silent retry): requires an idle queue, no in-flight job for this
   * source, and a stored PDF. The current parse version stays published until the new one lands.
   */
  reparse(sourceId: string) {
    this.stop.signal.throwIfAborted()
    const store = this.ws.materialIngest
    const blocked = reparseGuard(this.getStatus(), sourceId)
    if (blocked === 'paused') throw new ParseError('INGEST_PAUSED', '入库已暂停，请先继续队列再重新解析')
    if (blocked === 'missing') throw new ParseError('INGEST_JOB_NOT_FOUND', '这篇文献还没有入库作业')
    if (blocked === 'busy') throw new ParseError('INGEST_BUSY', '这篇文献正在解析中，请等它结束')
    const result = store.reparse(sourceId)
    if (result.queued) this.wake()
    return { ...result, sourceId }
  }
  reindex() {
    this.stop.signal.throwIfAborted()
    const queued = this.ws.materialIngest.requeueEmbedding()
    this.wake()
    return queued
  }
  retryEmbedding() {
    if (this.stop.signal.aborted) return
    for (const job of this.ws.materialIngest.list()) if (job.stage === 'degraded' && (job.errorCode === 'EMBEDDING_UNAVAILABLE' || (job.errorCode === 'INGEST_TIMEOUT' && job.deriveDone && !job.embedDone))) this.ws.materialIngest.retry(job.sourceId)
    this.wake()
  }
  legacyStatus(): AutoOrganizeStatus {
    const { jobs, running, lastError } = this.getStatus()
    const papers = jobs.filter(j => j.sourceKind === 'paper')
    const current = papers.find(j => ['parsing', 'deriving', 'embedding', 'condensing'].includes(j.stage))
    return { enabled: this.enabled(), running, stage: running ? this.stage : this.scanTask ? 'scanning' : 'idle', totalPdfPapers: papers.length, completedPapers: papers.filter(j => j.deriveDone).length, queuedPapers: papers.filter(j => ['queued','parsing','deriving','embedding','condensing'].includes(j.stage)).length, failedPapers: papers.filter(j => j.stage === 'failed').length, currentPaperId: current?.sourceId ?? null, currentPaperTitle: current?.title ?? null, lastError, updatedAt: Date.now() }
  }
  async triggerScan(paperId?: string, signal?: AbortSignal) {
    // Capture only fallbacks that were already known when the owner asked for a retry.
    const fallback = paperId ? this.unauthorizedFallbacks.get(paperId) : undefined
    await this.scan(signal, paperId)
    if (paperId && fallback) {
      const combined = signal ? AbortSignal.any([this.stop.signal, signal]) : this.stop.signal
      const priorRecovery = this.recovery
      const task = Promise.allSettled([priorRecovery, this.worker]).then(async () => {
        combined.throwIfAborted()
        if (this.ws.materialIngest.isPaused() || this.unauthorizedFallbacks.get(paperId) !== fallback) return
        const controller = this.activeRecovery = new AbortController()
        const recoverySignal = AbortSignal.any([combined, controller.signal, AbortSignal.timeout(180000)])
        try {
          if (!await recoverEnrichment(this.ctx, this.ws, paperId, fallback, this.options, recoverySignal)) {
            this.unauthorizedFallbacks.delete(paperId)
          }
        } finally { this.activeRecovery = undefined }
      }).finally(() => {
        if (this.recovery === task) { this.recovery = undefined; this.wake() }
      })
      this.recovery = task
      await task
    }
    return this.legacyStatus()
  }
  async waitForIdle() {
    if (this.debounce) { clearTimeout(this.debounce); this.debounce = undefined; await this.backgroundScan() }
    while (this.scanTask || this.worker || this.recovery) await (this.scanTask ?? this.worker ?? this.recovery)
    return this.legacyStatus()
  }
  async dispose() {
    this.stop.abort()
    clearTimeout(this.debounce); clearInterval(this.poll)
    this.debounce = undefined; this.poll = undefined
    await Promise.allSettled([this.scanTask, this.worker, this.recovery])
    this.unauthorizedFallbacks.clear()
    this.condensedTopics.clear()
    this.v2SkippedParses.clear()
  }
}
function errorMessage(error: unknown) { return error instanceof Error ? error.message : String(error) }

export interface LegacyPaperUpgradeItem {
  readonly paperId: string
  readonly upgraded: boolean
  readonly figuresTotal: number
  readonly figuresDone: number
  readonly experimentMetricsSaved: number
  readonly reason?: string | undefined
}

export interface LegacyPapersUpgradeResult {
  readonly queuedCount: number
  readonly upgradedCount: number
  readonly paperIds: readonly string[]
  readonly items: readonly LegacyPaperUpgradeItem[]
  readonly message: string
}

export async function upgradeLegacyPapersBatch(params: {
  readonly ctx: Context
  readonly ws: WerdenWorkspaceService
  readonly paperIds?: readonly string[] | undefined
  readonly options?: AutoOrganizerOptions | undefined
  readonly signal: AbortSignal
}): Promise<LegacyPapersUpgradeResult> {
  const { ctx, ws, options, signal } = params
  signal.throwIfAborted()
  const targetSet = new Set<string>()
  if (params.paperIds && params.paperIds.length > 0) {
    for (const id of params.paperIds) {
      if (id.trim()) targetSet.add(id.trim())
    }
  } else {
    for (const p of ws.paperCatalog.listLegacyPending(200)) targetSet.add(p.paperId)
    for (const m of ws.materialGallery.listLegacyPending(200)) targetSet.add(m.paperId)
    for (const pid of ws.experimentV2.getLegacyMigrationSummary().legacyPendingPaperIds) targetSet.add(pid)
  }
  const targets = [...targetSet]
  const effectiveFetch = options?.fetchImpl ?? options?.fetch
  const items: LegacyPaperUpgradeItem[] = []
  let upgradedCount = 0

  for (const paperId of targets) {
    signal.throwIfAborted()
    const paper = ws.paperCatalog.get(paperId)
    if (!paper) {
      items.push({ paperId, upgraded: false, figuresTotal: 0, figuresDone: 0, experimentMetricsSaved: 0, reason: 'PAPER_NOT_FOUND' })
      continue
    }
    try {
      const formalMeta = extractPaperFormalMetadata({
        source: paper.source,
        venue: paper.venueFull ?? paper.venueAbbr,
        year: paper.year,
        arxiv: paper.arxiv,
        doi: paper.doi,
      })
      ws.paperCatalog.updateMetadataExt(
        paperId,
        {
          ...(formalMeta.venueAbbr ? { venueAbbr: formalMeta.venueAbbr } : {}),
          ...(formalMeta.venueFull ? { venueFull: formalMeta.venueFull } : {}),
          publicationKind: formalMeta.publicationKind,
          ...(formalMeta.publishedYm ? { publishedYm: formalMeta.publishedYm } : {}),
          publishedPrecision: formalMeta.publishedPrecision,
          ...(formalMeta.volumeYm ? { volumeYm: formalMeta.volumeYm } : {}),
          ...(formalMeta.preprintYm ? { preprintYm: formalMeta.preprintYm } : {}),
        },
        { source: 'auto' },
      )
      const figBatch = await enrichPaperFiguresBatch({
        ctx,
        ws,
        paperId,
        options: { ...options, ...(effectiveFetch ? { fetchImpl: effectiveFetch } : {}) },
        signal,
      })
      const parseId =
        ws.materialIngest.getSource(paperId)?.activeParseId ??
        ws.materialGallery.list({ limit: 300 }).find(m => m.paperId === paperId)?.parseId ??
        ws.textLibrary.listSentencesForPaper(paperId)[0]?.parseId
      let experimentMetricsSaved = 0
      if (parseId) {
        const expRes = await runExperimentV2Pipeline({
          ctx,
          ws,
          paperId,
          parseId,
          ...(formalMeta.publishedYm ? { publishedYm: formalMeta.publishedYm } : {}),
          publishedPrecision: formalMeta.publishedPrecision,
          ...(effectiveFetch ? { fetch: effectiveFetch } : {}),
          signal,
        })
        experimentMetricsSaved = expRes.metricsSaved
      }
      ws.paperCatalog.updateMetadataExt(paperId, { migrationStatus: 'v3_ready' }, { source: 'auto' })
      ws.experimentV2.markPaperMigrationStatus(paperId, 'v2_ready')
      upgradedCount += 1
      items.push({
        paperId,
        upgraded: true,
        figuresTotal: figBatch.total,
        figuresDone: figBatch.done + figBatch.doneNoAddition,
        experimentMetricsSaved,
      })
    } catch (err) {
      signal.throwIfAborted()
      items.push({
        paperId,
        upgraded: false,
        figuresTotal: 0,
        figuresDone: 0,
        experimentMetricsSaved: 0,
        reason: errorMessage(err),
      })
    }
  }
  return {
    queuedCount: targets.length,
    upgradedCount,
    paperIds: targets,
    items,
    message: targets.length > 0 ? `已完成 ${upgradedCount}/${targets.length} 篇存量论文 V3 升级（已保留全部人工锁定项）` : '当前无待升级的存量论文',
  }
}
