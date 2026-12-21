import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type {
  ExperimentCompareInput,
  ExperimentCompareMetricDelta,
  ExperimentCompareRow,
  ExperimentEntryRecord,
  ExperimentLandscapeDatasetSummary,
  ExperimentLandscapeSummary,
  ExperimentListQuery,
  ExperimentMetricDirection,
  ExperimentMetricValue,
  PaperSentenceAnchor,
  ProvenanceStatus,
} from '@werden-science/dsh-contracts'
import { WorkspaceError, type Document } from './facts.ts'
import type { SqlPaperCatalog } from './paper-catalog.ts'

export interface UpsertExperimentInput {
  readonly entryId?: string | undefined
  readonly paperId?: string | undefined
  readonly paperTitle?: string | undefined
  readonly parseId?: string | undefined
  readonly sentenceId?: string | undefined
  readonly sentenceQuote: string
  readonly page?: number | null | undefined
  readonly documentChecksum?: string | undefined
  readonly provenanceStatus: ProvenanceStatus
  readonly sourceCitation?: string | undefined
  readonly sourceUrl?: string | undefined
  readonly unanchoredReason?: string | undefined
  readonly publishedYm: string
  readonly taskDomain?: string | undefined
  readonly methodName: string
  readonly dataset: string
  readonly setting?: string | undefined
  readonly metrics: readonly ExperimentMetricValue[]
  readonly tags?: readonly string[] | undefined
  readonly conclusionZh?: string | undefined
}

const YM_RE = /^\d{4}-(?:0[1-9]|1[0-2])$/
const VALID_DIRECTIONS: ReadonlySet<ExperimentMetricDirection> = new Set([
  'higher_better',
  'lower_better',
  'neutral',
])

function normKey(value: string): string {
  return value.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase()
}

function buildExperimentFtsTerms(entry: ExperimentEntryRecord): string {
  return [
    entry.methodName,
    entry.dataset,
    entry.setting,
    entry.taskDomain,
    entry.paperTitle,
    entry.conclusionZh,
    entry.sentenceQuote,
    ...entry.tags,
    ...entry.metrics.map(m => m.metricName),
  ]
    .filter(Boolean)
    .join(' ')
    .normalize('NFKC')
    .toLowerCase()
}

export class SqlExperimentStore {
  readonly #db: DatabaseSync

  constructor(
    db: DatabaseSync,
    private readonly transaction: <T>(body: () => T) => T,
    private readonly papers: SqlPaperCatalog,
    private readonly emitEvent?: (type: string, payload: Document) => void,
  ) {
    this.#db = db
    db.exec(`
      CREATE TABLE IF NOT EXISTS experiment_entries (
        entry_id TEXT PRIMARY KEY,
        paper_id TEXT NOT NULL,
        parse_id TEXT NOT NULL,
        sentence_id TEXT NOT NULL,
        task_domain TEXT NOT NULL,
        dataset TEXT NOT NULL,
        published_ym TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        doc TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS experiment_entries_paper ON experiment_entries(paper_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS experiment_entries_domain_dataset ON experiment_entries(task_domain, dataset, published_ym DESC);
      CREATE VIRTUAL TABLE IF NOT EXISTS experiment_fts USING fts5(entry_id UNINDEXED, terms, tokenize='trigram');
    `)
  }

  private hydrate(raw: ExperimentEntryRecord): ExperimentEntryRecord {
    const paper = raw.paperId ? this.papers.get(raw.paperId) : undefined
    if (!paper) return raw
    return {
      ...raw,
      paperTitle: raw.paperTitle || paper.title,
      topicIds: paper.topicIds,
    }
  }

  private writeFts(entry: ExperimentEntryRecord): void {
    this.#db.prepare('DELETE FROM experiment_fts WHERE entry_id = ?').run(entry.entryId)
    this.#db.prepare('INSERT INTO experiment_fts(entry_id, terms) VALUES (?, ?)').run(
      entry.entryId,
      buildExperimentFtsTerms(entry),
    )
  }

  upsert(input: UpsertExperimentInput): ExperimentEntryRecord {
    const methodName = input.methodName.trim()
    const dataset = input.dataset.trim()
    const publishedYm = input.publishedYm.trim()
    const taskDomain = (input.taskDomain ?? 'General').trim() || 'General'
    const setting = (input.setting ?? '').trim()
    if (!methodName || !dataset) {
      throw new WorkspaceError('EXPERIMENT_INVALID', 'methodName 与 dataset 不能为空')
    }
    if (!YM_RE.test(publishedYm)) {
      throw new WorkspaceError('EXPERIMENT_INVALID', `publishedYm 须为 YYYY-MM 格式，收到：${input.publishedYm}`)
    }
    if (!Array.isArray(input.metrics) || input.metrics.length === 0) {
      throw new WorkspaceError('EXPERIMENT_INVALID', '实验记录至少需要 1 项结构化指标')
    }
    const cleanMetrics: ExperimentMetricValue[] = input.metrics.map(m => {
      const name = m.metricName.trim()
      if (!name || !Number.isFinite(m.value) || !VALID_DIRECTIONS.has(m.direction)) {
        throw new WorkspaceError('EXPERIMENT_INVALID', `指标定义无效：${String(m.metricName)}`)
      }
      if (m.baselineValue !== undefined && !Number.isFinite(m.baselineValue)) {
        throw new WorkspaceError('EXPERIMENT_INVALID', `基线指标数值无效：${name}`)
      }
      return {
        metricName: name,
        value: m.value,
        ...(m.unit?.trim() ? { unit: m.unit.trim() } : {}),
        direction: m.direction,
        ...(m.baselineName?.trim() ? { baselineName: m.baselineName.trim() } : {}),
        ...(m.baselineValue !== undefined ? { baselineValue: m.baselineValue } : {}),
      }
    })
    if (typeof input.sentenceQuote !== 'string' || !input.sentenceQuote.trim()) {
      throw new WorkspaceError('EXPERIMENT_INVALID', '实验记录必须包含非空原文句级引用 sentenceQuote')
    }

    return this.transaction(() => {
      const paperId = (input.paperId ?? '').trim()
      const parseId = (input.parseId ?? '').trim()
      const sentenceId = (input.sentenceId ?? '').trim()
      const documentChecksum = (input.documentChecksum ?? '').trim()
      let resolvedPage: number | null = typeof input.page === 'number' ? input.page : null
      let resolvedChecksum = documentChecksum

      if (input.provenanceStatus === 'live') {
        if (!paperId || !parseId || !sentenceId || !documentChecksum) {
          throw new WorkspaceError('EXPERIMENT_INVALID', 'live 溯源记录必须提供 paperId、parseId、sentenceId 与 documentChecksum')
        }
        const row = this.#db
          .prepare('SELECT doc FROM paper_sentences WHERE sentence_id = ? AND paper_id = ? AND parse_id = ?')
          .get(sentenceId, paperId, parseId)
        if (!row) {
          throw new WorkspaceError('EXPERIMENT_INVALID', `句级锚点不存在：${sentenceId}`)
        }
        const anchor = JSON.parse(String(row.doc)) as PaperSentenceAnchor
        if (anchor.documentChecksum !== documentChecksum) {
          throw new WorkspaceError('EXPERIMENT_INVALID', 'documentChecksum 与句级锚点不匹配')
        }
        if (input.sentenceQuote !== anchor.originalText) {
          throw new WorkspaceError('EXPERIMENT_INVALID', 'sentenceQuote 必须与原文句级锚点逐字一致')
        }
        resolvedPage = anchor.page
        resolvedChecksum = anchor.documentChecksum
      } else if (input.provenanceStatus === 'unanchored') {
        const reason = input.unanchoredReason?.trim() ?? ''
        const citation = input.sourceCitation?.trim() ?? ''
        const url = input.sourceUrl?.trim() ?? ''
        if (!reason || (!citation && !url)) {
          throw new WorkspaceError('EXPERIMENT_INVALID', 'unanchored 预印本快速录入必须提供 unanchoredReason 与 sourceCitation/sourceUrl')
        }
      } else {
        throw new WorkspaceError('EXPERIMENT_INVALID', `不允许直接写入 provenanceStatus=${String(input.provenanceStatus)}`)
      }

      const paper = paperId ? this.papers.get(paperId) : undefined
      const paperTitle = (input.paperTitle ?? '').trim() || paper?.title || input.sourceCitation?.trim() || methodName
      const tags = [...new Set((input.tags ?? []).map(t => t.trim()).filter(Boolean))]
      const entryId = input.entryId?.trim() || randomUUID()
      const updatedAt = Date.now()

      const record: ExperimentEntryRecord = {
        entryId,
        paperId,
        paperTitle,
        parseId,
        sentenceId,
        sentenceQuote: input.sentenceQuote,
        page: resolvedPage,
        documentChecksum: resolvedChecksum,
        provenanceStatus: input.provenanceStatus,
        ...(input.sourceCitation?.trim() ? { sourceCitation: input.sourceCitation.trim() } : {}),
        ...(input.sourceUrl?.trim() ? { sourceUrl: input.sourceUrl.trim() } : {}),
        ...(input.unanchoredReason?.trim() ? { unanchoredReason: input.unanchoredReason.trim() } : {}),
        publishedYm,
        updatedAt,
        taskDomain,
        methodName,
        dataset,
        setting,
        metrics: cleanMetrics,
        tags,
        conclusionZh: (input.conclusionZh ?? '').trim(),
      }

      this.#db
        .prepare(
          `INSERT INTO experiment_entries(
             entry_id, paper_id, parse_id, sentence_id, task_domain, dataset, published_ym, updated_at, doc
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(entry_id) DO UPDATE SET
             paper_id = excluded.paper_id,
             parse_id = excluded.parse_id,
             sentence_id = excluded.sentence_id,
             task_domain = excluded.task_domain,
             dataset = excluded.dataset,
             published_ym = excluded.published_ym,
             updated_at = excluded.updated_at,
             doc = excluded.doc`,
        )
        .run(
          record.entryId,
          record.paperId,
          record.parseId,
          record.sentenceId,
          record.taskDomain,
          record.dataset,
          record.publishedYm,
          record.updatedAt,
          JSON.stringify(record),
        )
      this.writeFts(record)
      this.emitEvent?.('experiment-upserted', { entryId: record.entryId })
      return this.hydrate(record)
    })
  }

  get(entryId: string): ExperimentEntryRecord | undefined {
    const row = this.#db.prepare('SELECT doc FROM experiment_entries WHERE entry_id = ?').get(entryId)
    return row ? this.hydrate(JSON.parse(String(row.doc)) as ExperimentEntryRecord) : undefined
  }

  updateTags(entryId: string, tags: readonly string[]): ExperimentEntryRecord {
    return this.transaction(() => {
      const row = this.#db.prepare('SELECT doc FROM experiment_entries WHERE entry_id = ?').get(entryId)
      if (!row) throw new WorkspaceError('EXPERIMENT_NOT_FOUND', `未找到实验条目：${entryId}`)
      const prev = JSON.parse(String(row.doc)) as ExperimentEntryRecord
      const next: ExperimentEntryRecord = {
        ...prev,
        tags: [...new Set(tags.map(t => t.trim()).filter(Boolean))],
        updatedAt: Date.now(),
      }
      this.#db
        .prepare('UPDATE experiment_entries SET updated_at = ?, doc = ? WHERE entry_id = ?')
        .run(next.updatedAt, JSON.stringify(next), entryId)
      this.writeFts(next)
      this.emitEvent?.('experiment-updated', { entryId })
      return this.hydrate(next)
    })
  }

  list(query: ExperimentListQuery = {}): ExperimentEntryRecord[] {
    const cap = Math.max(1, Math.min(300, Math.trunc(query.limit ?? 100)))
    return this.listForRetrieval(query).slice(0, cap)
  }

  listForRetrieval(query: Omit<ExperimentListQuery, 'limit'>): ExperimentEntryRecord[] {
    const q = query.query?.trim().normalize('NFKC').toLowerCase() ?? ''
    const rows = q
      ? (() => {
          const fts = [...q].length >= 3
          const predicate = fts ? 'experiment_fts MATCH ?' : 'instr(terms, ?) > 0'
          const param = fts ? `"${q.replaceAll('"', '""')}"` : q
          return this.#db
            .prepare(
              `SELECT ee.doc FROM experiment_fts fts
               JOIN experiment_entries ee ON ee.entry_id = fts.entry_id
               WHERE ${predicate}
               ORDER BY ${fts ? 'rank,' : ''} ee.published_ym DESC, ee.updated_at DESC`,
            )
            .all(param)
        })()
      : this.#db.prepare('SELECT doc FROM experiment_entries ORDER BY published_ym DESC, updated_at DESC').all()

    const domainFilter = query.taskDomain ? normKey(query.taskDomain) : ''
    const datasetFilter = query.dataset ? normKey(query.dataset) : ''
    const metricFilter = query.metricName ? normKey(query.metricName) : ''
    const tagFilter = query.tag ? normKey(query.tag) : ''
    const ymFilter = query.publishedYm?.trim() ?? ''

    return rows
      .map(r => this.hydrate(JSON.parse(String(r.doc)) as ExperimentEntryRecord))
      .filter(item => {
        if (query.topicId && !(item.topicIds ?? []).includes(query.topicId)) return false
        if (query.paperId && item.paperId !== query.paperId) return false
        if (query.provenanceStatus && query.provenanceStatus !== 'all' && item.provenanceStatus !== query.provenanceStatus) return false
        if (domainFilter && normKey(item.taskDomain) !== domainFilter) return false
        if (datasetFilter && normKey(item.dataset) !== datasetFilter) return false
        if (ymFilter && !item.publishedYm.startsWith(ymFilter)) return false
        if (metricFilter && !item.metrics.some(m => normKey(m.metricName) === metricFilter)) return false
        if (tagFilter && !item.tags.some(t => normKey(t) === tagFilter)) return false
        return true
      })
  }

  landscape(query: Pick<ExperimentListQuery, 'topicId' | 'taskDomain' | 'query'> = {}): ExperimentLandscapeSummary {
    const entries = this.list({ ...query, limit: 300 })
    const domainMap = new Map<string, Map<string, ExperimentEntryRecord[]>>()
    for (const entry of entries) {
      let dsMap = domainMap.get(entry.taskDomain)
      if (!dsMap) {
        dsMap = new Map()
        domainMap.set(entry.taskDomain, dsMap)
      }
      const list = dsMap.get(entry.dataset)
      if (list) list.push(entry)
      else dsMap.set(entry.dataset, [entry])
    }

    const domains = [...domainMap.entries()].map(([taskDomain, dsMap]) => {
      const datasets: ExperimentLandscapeDatasetSummary[] = [...dsMap.entries()].map(([dataset, list]) => {
        const sorted = [...list].sort((a, b) => b.publishedYm.localeCompare(a.publishedYm) || b.updatedAt - a.updatedAt)
        const bestByMetric = new Map<
          string,
          {
            metricName: string
            bestValue: number
            unit?: string | undefined
            direction: ExperimentMetricDirection
            methodName: string
            publishedYm: string
          }
        >()
        for (const item of sorted) {
          for (const m of item.metrics) {
            const key = normKey(m.metricName)
            const cur = bestByMetric.get(key)
            const isBetter =
              !cur ||
              (m.direction === 'lower_better' ? m.value < cur.bestValue : m.value > cur.bestValue)
            if (isBetter) {
              bestByMetric.set(key, {
                metricName: m.metricName,
                bestValue: m.value,
                ...(m.unit !== undefined ? { unit: m.unit } : {}),
                direction: m.direction,
                methodName: item.methodName,
                publishedYm: item.publishedYm,
              })
            }
          }
        }
        return {
          dataset,
          entryCount: sorted.length,
          latestYm: sorted[0]?.publishedYm ?? '',
          representativeMethods: sorted.slice(0, 5),
          topMetrics: [...bestByMetric.values()],
        }
      })
      datasets.sort((a, b) => b.latestYm.localeCompare(a.latestYm) || a.dataset.localeCompare(b.dataset))
      return { taskDomain, datasets }
    })

    domains.sort((a, b) => a.taskDomain.localeCompare(b.taskDomain))
    return { totalEntries: entries.length, domains }
  }

  compare(input: ExperimentCompareInput): ExperimentCompareRow[] {
    const myMethodName = input.myMethodName.trim()
    const dataset = input.dataset.trim()
    if (!myMethodName || !dataset || !Array.isArray(input.myMetrics) || input.myMetrics.length === 0) {
      throw new WorkspaceError('EXPERIMENT_INVALID', '对比分析需提供 myMethodName、dataset 及至少 1 项指标')
    }
    for (const m of input.myMetrics) {
      if (!m.metricName.trim() || !Number.isFinite(m.value)) {
        throw new WorkspaceError('EXPERIMENT_INVALID', `对比指标无效：${String(m.metricName)}`)
      }
    }

    const cap = Math.max(1, Math.min(50, Math.trunc(input.limit ?? 20)))
    const settingKey = input.setting ? normKey(input.setting) : ''
    const idSet = input.baselineEntryIds?.length ? new Set(input.baselineEntryIds) : null
    const candidates = this.list({
      dataset,
      ...(input.taskDomain ? { taskDomain: input.taskDomain } : {}),
      ...(input.topicId ? { topicId: input.topicId } : {}),
      limit: 200,
    }).filter(item => {
      if (idSet && !idSet.has(item.entryId)) return false
      if (settingKey && normKey(item.setting) !== settingKey) return false
      return true
    })

    return candidates.slice(0, cap).map(row => {
      const deltas: ExperimentCompareMetricDelta[] = []
      for (const mine of input.myMetrics) {
        const match = row.metrics.find(m => normKey(m.metricName) === normKey(mine.metricName))
        if (!match) continue
        const direction = mine.direction ?? match.direction
        const delta = Number((mine.value - match.value).toFixed(4))
        const formattedDelta = `${delta > 0 ? '+' : ''}${delta}`
        const outcome: ExperimentCompareMetricDelta['outcome'] =
          direction === 'neutral'
            ? 'neutral'
            : delta === 0
              ? 'tie'
              : (direction === 'higher_better' && delta > 0) || (direction === 'lower_better' && delta < 0)
                ? 'win'
                : 'loss'
        const badge: ExperimentCompareMetricDelta['badge'] = delta > 0 ? '↑' : delta < 0 ? '↓' : '—'
        deltas.push({
          metricName: match.metricName,
          myValue: mine.value,
          baselineValue: match.value,
          delta,
          formattedDelta,
          ...(mine.unit ?? match.unit ? { unit: mine.unit ?? match.unit } : {}),
          direction,
          outcome,
          badge,
        })
      }
      return {
        entryId: row.entryId,
        paperId: row.paperId,
        paperTitle: row.paperTitle,
        methodName: row.methodName,
        dataset: row.dataset,
        setting: row.setting,
        publishedYm: row.publishedYm,
        sentenceId: row.sentenceId,
        sentenceQuote: row.sentenceQuote,
        page: row.page,
        provenanceStatus: row.provenanceStatus,
        metrics: row.metrics,
        deltas,
      }
    })
  }

  reanchorAfterParse(
    paperId: string,
    newParseId: string,
  ): { readonly reanchored: number; readonly stale: number; readonly entries: readonly ExperimentEntryRecord[] } {
    return this.transaction(() => {
      const newSentences = this.#db
        .prepare('SELECT doc FROM paper_sentences WHERE paper_id = ? AND parse_id = ? ORDER BY char_start ASC, sentence_id ASC')
        .all(paperId, newParseId)
        .map(r => JSON.parse(String(r.doc)) as PaperSentenceAnchor)

      const priorRows = this.#db
        .prepare('SELECT doc FROM experiment_entries WHERE paper_id = ? ORDER BY updated_at ASC, entry_id ASC')
        .all(paperId)
        .map(r => JSON.parse(String(r.doc)) as ExperimentEntryRecord)
        .filter(item => item.provenanceStatus !== 'unanchored')

      if (priorRows.length === 0) {
        return { reanchored: 0, stale: 0, entries: [] }
      }

      const byNorm = new Map<string, PaperSentenceAnchor[]>()
      for (const s of newSentences) {
        const key = normKey(s.originalText)
        const bucket = byNorm.get(key)
        if (bucket) bucket.push(s)
        else byNorm.set(key, [s])
      }

      const oldCharStartOf = (sentenceId: string): number => {
        if (!sentenceId) return 0
        const row = this.#db.prepare('SELECT char_start FROM paper_sentences WHERE sentence_id = ?').get(sentenceId)
        return row ? Number(row.char_start) : 0
      }

      const now = Date.now()
      let reanchored = 0
      let stale = 0
      const updatedEntries: ExperimentEntryRecord[] = []
      const updateStmt = this.#db.prepare(
        'UPDATE experiment_entries SET parse_id = ?, sentence_id = ?, updated_at = ?, doc = ? WHERE entry_id = ?',
      )

      for (const prev of priorRows) {
        const candidates = byNorm.get(normKey(prev.sentenceQuote)) ?? []
        const prevCharStart = oldCharStartOf(prev.sentenceId)
        const ranked = [...candidates].sort((a, b) => {
          const aPagePenalty = prev.page !== null && a.page === prev.page ? 0 : 1
          const bPagePenalty = prev.page !== null && b.page === prev.page ? 0 : 1
          if (aPagePenalty !== bPagePenalty) return aPagePenalty - bPagePenalty
          const aDist = Math.abs(a.charStart - prevCharStart)
          const bDist = Math.abs(b.charStart - prevCharStart)
          if (aDist !== bDist) return aDist - bDist
          return a.charStart - b.charStart || a.sentenceId.localeCompare(b.sentenceId)
        })

        const match = ranked[0]
        if (match) {
          reanchored += 1
          const next: ExperimentEntryRecord = {
            ...prev,
            parseId: match.parseId,
            sentenceId: match.sentenceId,
            sentenceQuote: match.originalText,
            page: match.page,
            documentChecksum: match.documentChecksum,
            provenanceStatus: 'live',
            updatedAt: now,
          }
          updateStmt.run(next.parseId, next.sentenceId, next.updatedAt, JSON.stringify(next), next.entryId)
          this.writeFts(next)
          updatedEntries.push(this.hydrate(next))
        } else {
          stale += 1
          const next: ExperimentEntryRecord = { ...prev, provenanceStatus: 'stale', updatedAt: now }
          updateStmt.run(next.parseId, next.sentenceId, next.updatedAt, JSON.stringify(next), next.entryId)
          updatedEntries.push(this.hydrate(next))
        }
      }
      return { reanchored, stale, entries: updatedEntries }
    })
  }
}
