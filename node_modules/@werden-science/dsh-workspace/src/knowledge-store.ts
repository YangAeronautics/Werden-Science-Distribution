import { createHash, randomUUID } from 'node:crypto'
import type { DatabaseSync, SQLOutputValue } from 'node:sqlite'
import { HarnessError } from '@deepseek-ai/dsh-error'
import {
  DOMAIN_INSIGHT_KINDS,
  DOMAIN_INSIGHT_STATUSES,
  INSIGHT_EVIDENCE_SOURCES,
  insightDraftDefects,
  scanSecretsLinear,
  type CounterEvidenceStatus,
  type DomainInsight,
  type DomainInsightDoc,
  type DomainInsightDraft,
  type DomainInsightKind,
  type DomainInsightStatus,
  type InsightEvidence,
  type InsightEvidenceSource,
  type InsightHistoryEntry,
  type InsightReviewAction,
  type PaperCard,
  type PaperCardDoc,
  type PaperReadDepth,
  type ResearchThread,
  type ResearchThreadDoc,
} from '@werden-science/dsh-contracts'

const schema = `
CREATE TABLE IF NOT EXISTS paper_cards (
  card_id TEXT PRIMARY KEY, paper_id TEXT NOT NULL REFERENCES paper(id), parse_id TEXT NOT NULL REFERENCES parse_runs(id),
  model_id TEXT NOT NULL, distilled INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL, doc TEXT NOT NULL,
  UNIQUE(paper_id, parse_id)
);
CREATE INDEX IF NOT EXISTS paper_cards_pending ON paper_cards(distilled, updated_at);
CREATE VIRTUAL TABLE IF NOT EXISTS paper_cards_fts USING fts5(card_id UNINDEXED, terms, tokenize='trigram');
CREATE TABLE IF NOT EXISTS research_threads (
  thread_id TEXT PRIMARY KEY, topic_id TEXT NOT NULL REFERENCES topics(id), name TEXT NOT NULL,
  updated_at INTEGER NOT NULL, doc TEXT NOT NULL, UNIQUE(topic_id, name)
);
CREATE TABLE IF NOT EXISTS domain_insights (
  insight_id TEXT PRIMARY KEY, topic_id TEXT REFERENCES topics(id),
  kind TEXT NOT NULL CHECK(kind IN ('method','taste','dead_end','anomaly','tension')),
  status TEXT NOT NULL CHECK(status IN ('draft','reviewed','disputed','needs_review','archived')),
  confidence REAL NOT NULL CHECK(confidence >= 0 AND confidence <= 1), valid_as_of TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK(revision > 0), statement_key TEXT NOT NULL, updated_at INTEGER NOT NULL, doc TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS domain_insights_scope ON domain_insights(topic_id, status, kind);
CREATE INDEX IF NOT EXISTS domain_insights_statement ON domain_insights(kind, statement_key);
CREATE VIRTUAL TABLE IF NOT EXISTS domain_insights_fts USING fts5(insight_id UNINDEXED, terms, tokenize='trigram');
CREATE TABLE IF NOT EXISTS insight_evidence (
  evidence_id TEXT PRIMARY KEY, insight_id TEXT NOT NULL REFERENCES domain_insights(insight_id),
  stance TEXT NOT NULL CHECK(stance IN ('support','contradict')),
  source_kind TEXT NOT NULL CHECK(source_kind IN ('paper','local-experiment','author-claim')),
  paper_id TEXT REFERENCES paper(id), anchor_id TEXT REFERENCES anchors(id),
  read_depth TEXT CHECK(read_depth IS NULL OR read_depth IN ('abstract','body','full')),
  claim TEXT NOT NULL, excerpt TEXT NOT NULL, condition TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS insight_evidence_owner ON insight_evidence(insight_id, stance);
CREATE TABLE IF NOT EXISTS knowledge_distill_state (topic_id TEXT PRIMARY KEY REFERENCES topics(id), doc TEXT NOT NULL);`

const CARD_TEXT_LIMIT = 2000
const EVIDENCE_TEXT_LIMIT = 1200
const READ_DEPTHS: readonly PaperReadDepth[] = ['abstract', 'body', 'full']
const ABLATION: readonly PaperCardDoc['ablationSupportsBet'][] = ['yes', 'partial', 'no', 'unknown']
const THREAD_ROLES = ['origin', 'advance', 'challenge', 'refine', 'survey'] as const

export class KnowledgeStoreError extends HarnessError {
  constructor(code: string, message: string, cause?: unknown) { super(message, code, { cause }) }
}

export interface PaperCardInput {
  readonly paperId: string
  readonly parseId: string
  readonly modelId: string
  readonly doc: PaperCardDoc
}

export interface InsightEvidenceInput {
  readonly stance: 'support' | 'contradict'
  readonly sourceKind: InsightEvidenceSource
  readonly paperId?: string | null
  readonly anchorId?: string | null
  readonly readDepth?: PaperReadDepth | null
  readonly claim: string
  readonly excerpt?: string
  readonly condition?: string
}

export interface CreateInsightInput {
  readonly topicId: string | null
  readonly kind: DomainInsightKind
  readonly draft: DomainInsightDraft & { readonly counterEvidenceStatus: CounterEvidenceStatus }
  readonly confidence: number
  readonly evidence?: readonly InsightEvidenceInput[]
  readonly actor?: 'auto' | 'user'
}

export interface ThreadInput {
  readonly name: string
  readonly doc: ResearchThreadDoc
}

export interface InsightQuery {
  /** `undefined`：全部；`null`：只看跨课题通用洞察；课题 ID：该课题与通用洞察。 */
  readonly topicId?: string | null
  readonly kind?: DomainInsightKind
  readonly status?: DomainInsightStatus
  readonly includeArchived?: boolean
  readonly limit?: number
}

export interface KnowledgeStats {
  readonly cardCount: number
  readonly undistilledCardCount: number
  readonly insightCount: number
  readonly deadEndCount: number
  readonly reviewedCount: number
}

export interface DistillState {
  readonly at: number
  readonly status: 'done' | 'degraded' | 'skipped'
  readonly reason: string | null
  readonly insightsCreated: number
}

const text = (value: SQLOutputValue | undefined) => value == null ? null : String(value)
const clampLimit = (limit: number | undefined, fallback: number, max: number) => Math.min(max, Math.max(1, Math.trunc(limit ?? fallback) || fallback))
const isoDate = (at: number) => new Date(at).toISOString().slice(0, 10)
/** 去掉标点与大小写差异后比较陈述，避免同一洞察被重复归纳。 */
export function insightStatementKey(statement: string): string {
  return statement.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
}
function boundedText(value: unknown, limit: number): value is string {
  return typeof value === 'string' && value.length <= limit
}
function stringList(value: unknown, maxItems: number, maxLength: number): value is readonly string[] {
  return Array.isArray(value) && value.length <= maxItems && value.every(item => boundedText(item, maxLength))
}
function assertNoSecrets(value: unknown) {
  const scan = scanSecretsLinear(JSON.stringify(value))
  if (!scan.clean) throw new KnowledgeStoreError('KNOWLEDGE_SECRET_DETECTED', `领域知识里疑似包含凭据（${scan.findings.map(f => f.rule).join('、')}），已拒绝写入`)
}
/** 把用户或模型的检索词拆成最多 8 个片段；长片段走 trigram 全文索引，短片段退回子串匹配。 */
function searchPlan(query: string) {
  const terms = [...new Set(query.normalize('NFKC').toLowerCase().split(/[\s,，;；、|]+/u).map(t => t.trim()).filter(Boolean))].slice(0, 8)
  const fts = terms.length > 0 && terms.every(t => [...t].length >= 3)
  return { terms, fts, match: terms.map(t => `"${t.replaceAll('"', '""')}"`).join(' OR ') }
}

/**
 * 领域知识的单一事实表。只由 `Facts` 持有写租约；所有写入走同一个同步事务。
 * 防漂移：自动流程只能追加证据、调整置信度、追加衍生 ID、写反例检索结论或标记待复核；
 * 改写结论、范围、排除项与人工状态只能经 `review()`，并递增修订号、写入历史。
 */
export class SqlKnowledgeStore {
  readonly #db: DatabaseSync

  constructor(
    db: DatabaseSync,
    private readonly transaction: <T>(body: () => T) => T,
    private readonly notify: (payload: Record<string, unknown>) => void,
  ) {
    this.#db = db
    db.exec(schema)
  }

  // ── 贡献卡 ────────────────────────────────────────────────

  upsertCard(input: PaperCardInput): PaperCard {
    const doc = this.validateCard(input)
    return this.transaction(() => {
      if (!this.#db.prepare('SELECT 1 FROM parse_runs WHERE id=? AND paper=?').get(input.parseId, input.paperId)) {
        throw new KnowledgeStoreError('KNOWLEDGE_PARSE_MISSING', '贡献卡对应的解析版本不存在')
      }
      for (const anchorId of doc.anchorIds) {
        const owner = this.#db.prepare('SELECT b.parse FROM anchors a JOIN blocks b ON b.id=a.block WHERE a.id=?').get(anchorId)
        if (owner?.parse !== input.parseId) throw new KnowledgeStoreError('KNOWLEDGE_ANCHOR_INVALID', `锚点 ${anchorId} 不属于该解析版本`)
      }
      const existing = this.#db.prepare('SELECT card_id, doc, model_id FROM paper_cards WHERE paper_id=? AND parse_id=?').get(input.paperId, input.parseId)
      const raw = JSON.stringify(doc)
      const now = Date.now()
      const cardId = existing ? String(existing.card_id) : randomUUID()
      if (existing && String(existing.doc) === raw && String(existing.model_id) === input.modelId) return this.getCardById(cardId)!
      this.#db.prepare(`INSERT INTO paper_cards(card_id,paper_id,parse_id,model_id,distilled,updated_at,doc) VALUES(?,?,?,?,0,?,?)
        ON CONFLICT(paper_id,parse_id) DO UPDATE SET model_id=excluded.model_id,distilled=0,updated_at=excluded.updated_at,doc=excluded.doc`)
        .run(cardId, input.paperId, input.parseId, input.modelId, now, raw)
      this.#db.prepare('DELETE FROM paper_cards_fts WHERE card_id=?').run(cardId)
      this.#db.prepare('INSERT INTO paper_cards_fts(card_id, terms) VALUES (?, ?)').run(cardId, cardTerms(doc))
      this.notify({ action: 'card-upserted', cardId, paperId: input.paperId })
      return this.getCardById(cardId)!
    })
  }

  getCardById(cardId: string): PaperCard | null {
    const row = this.#db.prepare('SELECT * FROM paper_cards WHERE card_id=?').get(cardId)
    return row ? this.readCard(row) : null
  }

  /** 读取一篇论文当前生效解析版本的贡献卡；不传 parseId 时取最新一张。 */
  getCard(paperId: string, parseId?: string): PaperCard | null {
    const row = parseId
      ? this.#db.prepare('SELECT * FROM paper_cards WHERE paper_id=? AND parse_id=?').get(paperId, parseId)
      : this.#db.prepare('SELECT * FROM paper_cards WHERE paper_id=? ORDER BY updated_at DESC, rowid DESC LIMIT 1').get(paperId)
    return row ? this.readCard(row) : null
  }

  listCards(query: { readonly topicId?: string | null; readonly distilled?: boolean; readonly limit?: number } = {}): PaperCard[] {
    const limit = clampLimit(query.limit, 100, 500)
    const topic = query.topicId ?? null
    return this.#db.prepare(`SELECT c.* FROM paper_cards c WHERE (? IS NULL OR EXISTS(SELECT 1 FROM membership m WHERE m.topic=? AND m.id=c.paper_id))
      AND (? IS NULL OR c.distilled=?) ORDER BY c.updated_at DESC, c.rowid DESC LIMIT ?`)
      .all(topic, topic, query.distilled === undefined ? null : 1, Number(query.distilled ?? 0), limit).map(row => this.readCard(row))
  }

  searchCards(query: string, options: { readonly topicId?: string | null; readonly limit?: number } = {}): PaperCard[] {
    const plan = searchPlan(query)
    if (!plan.terms.length) return []
    const limit = clampLimit(options.limit, 10, 50)
    const topic = options.topicId ?? null
    const predicate = plan.fts ? 'paper_cards_fts MATCH ?' : plan.terms.map(() => 'instr(f.terms, ?) > 0').join(' OR ')
    const args = plan.fts ? [plan.match] : plan.terms
    return this.#db.prepare(`SELECT c.* FROM paper_cards_fts f JOIN paper_cards c ON c.card_id=f.card_id
      WHERE (${predicate}) AND (? IS NULL OR EXISTS(SELECT 1 FROM membership m WHERE m.topic=? AND m.id=c.paper_id))
      ORDER BY ${plan.fts ? 'f.rank,' : ''} c.updated_at DESC LIMIT ?`)
      .all(...args, topic, topic, limit).map(row => this.readCard(row))
  }

  markCardsDistilled(cardIds: readonly string[]): number {
    if (!cardIds.length) return 0
    return this.transaction(() => {
      const update = this.#db.prepare('UPDATE paper_cards SET distilled=1 WHERE card_id=? AND distilled=0')
      let changed = 0
      for (const id of new Set(cardIds)) changed += Number(update.run(id).changes)
      return changed
    })
  }

  // ── 研究脉络 ──────────────────────────────────────────────

  /** 蒸馏结果整体替换该课题的脉络；同名脉络保持 ID 稳定。 */
  replaceThreads(topicId: string, threads: readonly ThreadInput[]): ResearchThread[] {
    if (threads.length > 12) throw new KnowledgeStoreError('KNOWLEDGE_OUTPUT_INVALID', '单个课题最多保留 12 条研究脉络')
    for (const thread of threads) this.validateThread(thread)
    assertNoSecrets(threads)
    return this.transaction(() => {
      if (!this.#db.prepare('SELECT 1 FROM topics WHERE id=?').get(topicId)) throw new KnowledgeStoreError('UNKNOWN_TOPIC', '课题不存在')
      const now = Date.now()
      const keep = new Set<string>()
      for (const thread of threads) {
        const name = thread.name.trim()
        const existing = this.#db.prepare('SELECT thread_id FROM research_threads WHERE topic_id=? AND name=?').get(topicId, name)
        const id = existing ? String(existing.thread_id) : randomUUID()
        keep.add(id)
        this.#db.prepare(`INSERT INTO research_threads(thread_id,topic_id,name,updated_at,doc) VALUES(?,?,?,?,?)
          ON CONFLICT(thread_id) DO UPDATE SET updated_at=excluded.updated_at,doc=excluded.doc`).run(id, topicId, name, now, JSON.stringify(thread.doc))
      }
      for (const row of this.#db.prepare('SELECT thread_id FROM research_threads WHERE topic_id=?').all(topicId)) {
        if (!keep.has(String(row.thread_id))) this.#db.prepare('DELETE FROM research_threads WHERE thread_id=?').run(String(row.thread_id))
      }
      this.notify({ action: 'threads-replaced', topicId, count: threads.length })
      return this.listThreads(topicId)
    })
  }

  listThreads(topicId: string): ResearchThread[] {
    return this.#db.prepare('SELECT * FROM research_threads WHERE topic_id=? ORDER BY rowid').all(topicId).map(row => ({
      threadId: String(row.thread_id), topicId: String(row.topic_id), name: String(row.name),
      doc: JSON.parse(String(row.doc)) as ResearchThreadDoc, updatedAt: Number(row.updated_at),
    }))
  }

  // ── 领域洞察 ──────────────────────────────────────────────

  /**
   * 新建一条草稿洞察。陈述与已有洞察重复时不新建，只把证据并入原条目，
   * 这样自动蒸馏反复运行也不会改写人工确认过的文本。
   */
  createInsight(input: CreateInsightInput): { readonly insight: DomainInsight; readonly created: boolean } {
    const defects = insightDraftDefects(input.kind, input.draft)
    if (defects.length) throw new KnowledgeStoreError('KNOWLEDGE_OUTPUT_INVALID', `洞察未通过准入校验：${defects.join('；')}`)
    if (!Number.isFinite(input.confidence) || input.confidence < 0 || input.confidence > 1) throw new KnowledgeStoreError('KNOWLEDGE_OUTPUT_INVALID', '置信度须在 0 到 1 之间')
    const evidence = (input.evidence ?? []).map(item => this.validateEvidence(item))
    const doc: DomainInsightDoc = {
      statement: input.draft.statement.trim(), scope: input.draft.scope.trim(),
      ...optionalFields(input.draft),
      implies: [...input.draft.implies], searchHooks: input.draft.searchHooks, counterEvidenceStatus: input.draft.counterEvidenceStatus,
      spawnedIdeaIds: [], spawnedVetoIds: [], history: [],
      ...(input.draft.modelId ? { modelId: input.draft.modelId } : {}),
    }
    assertNoSecrets({ doc, evidence })
    const key = insightStatementKey(doc.statement)
    return this.transaction(() => {
      if (input.topicId !== null && !this.#db.prepare('SELECT 1 FROM topics WHERE id=?').get(input.topicId)) throw new KnowledgeStoreError('UNKNOWN_TOPIC', '课题不存在')
      const duplicate = this.#db.prepare(`SELECT insight_id FROM domain_insights WHERE kind=? AND statement_key=? AND status!='archived'
        AND ((? IS NULL AND topic_id IS NULL) OR topic_id=?) LIMIT 1`).get(input.kind, key, input.topicId, input.topicId)
      if (duplicate) {
        const insight = this.appendEvidence(String(duplicate.insight_id), evidence)
        return { insight, created: false }
      }
      const now = Date.now()
      const insightId = randomUUID()
      const history: InsightHistoryEntry[] = [{ revision: 1, at: now, actor: input.actor ?? 'auto', action: 'created' }]
      const stored = { ...doc, history }
      this.#db.prepare(`INSERT INTO domain_insights(insight_id,topic_id,kind,status,confidence,valid_as_of,revision,statement_key,updated_at,doc)
        VALUES(?,?,?,'draft',?,?,1,?,?,?)`).run(insightId, input.topicId, input.kind, input.confidence, isoDate(now), key, now, JSON.stringify(stored))
      this.indexInsight(insightId, stored)
      this.insertEvidence(insightId, evidence, now)
      this.notify({ action: 'insight-created', insightId, topicId: input.topicId, kind: input.kind })
      return { insight: this.getInsight(insightId)!, created: true }
    })
  }

  getInsight(insightId: string): DomainInsight | null {
    const row = this.#db.prepare(`SELECT i.*,
      (SELECT count(*) FROM insight_evidence e WHERE e.insight_id=i.insight_id AND e.stance='support') AS support_count,
      (SELECT count(*) FROM insight_evidence e WHERE e.insight_id=i.insight_id AND e.stance='contradict') AS contradict_count
      FROM domain_insights i WHERE i.insight_id=?`).get(insightId)
    return row ? readInsight(row) : null
  }

  listInsights(query: InsightQuery = {}): DomainInsight[] {
    const { where, args } = insightFilter(query)
    return this.#db.prepare(`SELECT i.*,
      (SELECT count(*) FROM insight_evidence e WHERE e.insight_id=i.insight_id AND e.stance='support') AS support_count,
      (SELECT count(*) FROM insight_evidence e WHERE e.insight_id=i.insight_id AND e.stance='contradict') AS contradict_count
      FROM domain_insights i WHERE ${where} ORDER BY i.updated_at DESC, i.rowid DESC LIMIT ?`)
      .all(...args, clampLimit(query.limit, 100, 500)).map(readInsight)
  }

  searchInsights(text: string, query: InsightQuery = {}): DomainInsight[] {
    const plan = searchPlan(text)
    if (!plan.terms.length) return []
    const { where, args } = insightFilter(query)
    const predicate = plan.fts ? 'domain_insights_fts MATCH ?' : plan.terms.map(() => 'instr(f.terms, ?) > 0').join(' OR ')
    return this.#db.prepare(`SELECT i.*,
      (SELECT count(*) FROM insight_evidence e WHERE e.insight_id=i.insight_id AND e.stance='support') AS support_count,
      (SELECT count(*) FROM insight_evidence e WHERE e.insight_id=i.insight_id AND e.stance='contradict') AS contradict_count
      FROM domain_insights_fts f JOIN domain_insights i ON i.insight_id=f.insight_id
      WHERE (${predicate}) AND ${where} ORDER BY ${plan.fts ? 'f.rank,' : ''} i.updated_at DESC LIMIT ?`)
      .all(...(plan.fts ? [plan.match] : plan.terms), ...args, clampLimit(query.limit, 10, 50)).map(readInsight)
  }

  listEvidence(insightId: string): InsightEvidence[] {
    return this.#db.prepare('SELECT * FROM insight_evidence WHERE insight_id=? ORDER BY created_at, rowid').all(insightId).map(row => ({
      evidenceId: String(row.evidence_id), insightId: String(row.insight_id), stance: row.stance as InsightEvidence['stance'],
      sourceKind: row.source_kind as InsightEvidenceSource, paperId: text(row.paper_id), anchorId: text(row.anchor_id),
      readDepth: text(row.read_depth) as PaperReadDepth | null, claim: String(row.claim), excerpt: String(row.excerpt),
      condition: String(row.condition), createdAt: Number(row.created_at),
    }))
  }

  /** 自动流程可用：追加证据。已确认的洞察一旦出现反例，转入待复核，但不改写文本。 */
  appendEvidence(insightId: string, evidence: readonly InsightEvidenceInput[]): DomainInsight {
    const validated = evidence.map(item => this.validateEvidence(item))
    assertNoSecrets(validated)
    return this.transaction(() => {
      const current = this.requireInsight(insightId)
      const now = Date.now()
      const added = this.insertEvidence(insightId, validated, now)
      if (!added.length) return current
      const contradicted = added.some(item => item.stance === 'contradict')
      const nextStatus: DomainInsightStatus = contradicted && current.status === 'reviewed' ? 'needs_review' : current.status
      const history = nextStatus === current.status ? current.doc.history
        : [...current.doc.history, { revision: current.revision, at: now, actor: 'auto' as const, action: 'needs_review', note: '新增反例证据' }]
      this.writeAuto(current, { status: nextStatus, doc: { ...current.doc, history }, validAsOf: isoDate(now) }, now)
      this.notify({ action: 'insight-evidence', insightId, added: added.length, contradicted })
      return this.getInsight(insightId)!
    })
  }

  /** 自动流程可用：只更新置信度。 */
  adjustConfidence(insightId: string, confidence: number): DomainInsight {
    if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) throw new KnowledgeStoreError('INVALID_ARGS', '置信度须在 0 到 1 之间')
    return this.transaction(() => {
      const current = this.requireInsight(insightId)
      this.writeAuto(current, { confidence }, Date.now())
      return this.getInsight(insightId)!
    })
  }

  /** 自动流程可用：写入反例检索结论；找到反例的已确认洞察转入待复核。 */
  recordCounterEvidence(insightId: string, status: CounterEvidenceStatus): DomainInsight {
    if (!['found', 'none-in-scope', 'not-searched'].includes(status.state) || !boundedText(status.scope, 600) || !status.scope.trim() || !Number.isSafeInteger(status.checkedAt)) {
      throw new KnowledgeStoreError('INVALID_ARGS', '反例检索结论需要明确状态、范围与时间')
    }
    return this.transaction(() => {
      const current = this.requireInsight(insightId)
      const now = Date.now()
      const flag = status.state === 'found' && current.status === 'reviewed'
      const history = flag ? [...current.doc.history, { revision: current.revision, at: now, actor: 'auto' as const, action: 'needs_review', note: '反例检索找到冲突证据' }] : current.doc.history
      this.writeAuto(current, { status: flag ? 'needs_review' : current.status, doc: { ...current.doc, counterEvidenceStatus: status, history }, validAsOf: isoDate(now) }, now)
      return this.getInsight(insightId)!
    })
  }

  /** 自动流程可用：追加由这条洞察衍生出的构想或否决记录。 */
  appendSpawned(insightId: string, spawned: { readonly ideaIds?: readonly string[]; readonly vetoIds?: readonly string[] }): DomainInsight {
    const ideas = spawned.ideaIds ?? [], vetoes = spawned.vetoIds ?? []
    if (!stringList(ideas, 32, 200) || !stringList(vetoes, 32, 200)) throw new KnowledgeStoreError('INVALID_ARGS', '衍生记录 ID 无效')
    return this.transaction(() => {
      const current = this.requireInsight(insightId)
      const doc = {
        ...current.doc,
        spawnedIdeaIds: [...new Set([...current.doc.spawnedIdeaIds, ...ideas])],
        spawnedVetoIds: [...new Set([...current.doc.spawnedVetoIds, ...vetoes])],
      }
      this.writeAuto(current, { doc }, Date.now())
      return this.getInsight(insightId)!
    })
  }

  /** 自动流程可用：标记待复核。已归档与人工判为有争议的条目保持原状。 */
  markNeedsReview(insightId: string, note: string): DomainInsight {
    return this.transaction(() => {
      const current = this.requireInsight(insightId)
      if (current.status === 'archived' || current.status === 'disputed' || current.status === 'needs_review') return current
      const now = Date.now()
      const history = [...current.doc.history, { revision: current.revision, at: now, actor: 'auto' as const, action: 'needs_review', note: note.slice(0, 200) }]
      this.writeAuto(current, { status: 'needs_review', doc: { ...current.doc, history } }, now)
      return this.getInsight(insightId)!
    })
  }

  /** 人工确认：唯一可以改写结论、范围、排除项与人工状态的入口。 */
  review(insightId: string, action: InsightReviewAction, expectedRevision: number): DomainInsight {
    return this.transaction(() => {
      const current = this.requireInsight(insightId)
      if (!Number.isSafeInteger(expectedRevision) || expectedRevision !== current.revision) throw new KnowledgeStoreError('VERSION_CONFLICT', '洞察已更新，请重新读取')
      const now = Date.now()
      const revision = current.revision + 1
      const note = 'note' in action && typeof action.note === 'string' ? action.note.trim().slice(0, 400) : undefined
      let status: DomainInsightStatus
      let doc = current.doc
      if (action.action === 'accept') status = 'reviewed'
      else if (action.action === 'dispute') status = 'disputed'
      else if (action.action === 'archive') status = 'archived'
      else if (action.action === 'edit') {
        const patch: { statement?: string; scope?: string; rulesOut?: string } = {}
        for (const key of ['statement', 'scope', 'rulesOut'] as const) {
          const value = action[key]
          if (value === undefined) continue
          if (typeof value !== 'string') throw new KnowledgeStoreError('INVALID_ARGS', `${key} 必须是文本`)
          patch[key] = value.trim()
        }
        if (!Object.keys(patch).length) throw new KnowledgeStoreError('INVALID_ARGS', '编辑动作至少修改一个字段')
        doc = { ...doc, ...patch }
        const defects = insightDraftDefects(current.kind, doc)
        if (defects.length) throw new KnowledgeStoreError('INVALID_ARGS', `编辑后的洞察未通过准入校验：${defects.join('；')}`)
        assertNoSecrets(patch)
        status = 'reviewed'
      } else throw new KnowledgeStoreError('INVALID_ARGS', '未知的确认动作')
      const history = [...doc.history, { revision, at: now, actor: 'user' as const, action: action.action, ...(note ? { note } : {}) }]
      const stored = { ...doc, history }
      this.#db.prepare(`UPDATE domain_insights SET status=?,revision=?,statement_key=?,updated_at=?,doc=? WHERE insight_id=? AND revision=?`)
        .run(status, revision, insightStatementKey(stored.statement), now, JSON.stringify(stored), insightId, current.revision)
      this.indexInsight(insightId, stored)
      this.notify({ action: 'insight-reviewed', insightId, review: action.action, revision })
      return this.getInsight(insightId)!
    })
  }

  // ── 汇总与蒸馏状态 ────────────────────────────────────────

  stats(topicId: string | null): KnowledgeStats {
    const cards = this.#db.prepare(`SELECT count(*) AS total, coalesce(sum(distilled=0),0) AS pending FROM paper_cards c
      WHERE (? IS NULL OR EXISTS(SELECT 1 FROM membership m WHERE m.topic=? AND m.id=c.paper_id))`).get(topicId, topicId)!
    const insights = this.#db.prepare(`SELECT count(*) AS total, coalesce(sum(kind='dead_end'),0) AS dead_ends, coalesce(sum(status='reviewed'),0) AS reviewed
      FROM domain_insights WHERE status!='archived' AND (? IS NULL OR topic_id=? OR topic_id IS NULL)`).get(topicId, topicId)!
    return {
      cardCount: Number(cards.total), undistilledCardCount: Number(cards.pending),
      insightCount: Number(insights.total), deadEndCount: Number(insights.dead_ends), reviewedCount: Number(insights.reviewed),
    }
  }

  recordDistill(topicId: string, state: DistillState): void {
    this.transaction(() => {
      this.#db.prepare('INSERT INTO knowledge_distill_state(topic_id, doc) VALUES(?,?) ON CONFLICT(topic_id) DO UPDATE SET doc=excluded.doc')
        .run(topicId, JSON.stringify(state))
      this.notify({ action: 'distill-recorded', topicId, status: state.status })
    })
  }

  distillState(topicId: string): DistillState | null {
    const row = this.#db.prepare('SELECT doc FROM knowledge_distill_state WHERE topic_id=?').get(topicId)
    return row ? JSON.parse(String(row.doc)) as DistillState : null
  }

  // ── 内部 ──────────────────────────────────────────────────

  private requireInsight(insightId: string): DomainInsight {
    const current = this.getInsight(insightId)
    if (!current) throw new KnowledgeStoreError('KNOWLEDGE_INSIGHT_NOT_FOUND', '洞察不存在')
    return current
  }

  /** 自动写入不递增修订号，也不允许触碰陈述文本，人工确认的乐观锁因此不会被后台流程打断。 */
  private writeAuto(current: DomainInsight, patch: { status?: DomainInsightStatus; confidence?: number; doc?: DomainInsightDoc; validAsOf?: string }, now: number) {
    const doc = patch.doc ?? current.doc
    if (doc.statement !== current.doc.statement || doc.scope !== current.doc.scope || doc.rulesOut !== current.doc.rulesOut) {
      throw new KnowledgeStoreError('KNOWLEDGE_REVIEW_REQUIRED', '改写洞察文本必须经人工确认')
    }
    this.#db.prepare('UPDATE domain_insights SET status=?,confidence=?,valid_as_of=?,updated_at=?,doc=? WHERE insight_id=?')
      .run(patch.status ?? current.status, patch.confidence ?? current.confidence, patch.validAsOf ?? current.validAsOf, now, JSON.stringify(doc), current.insightId)
  }

  private indexInsight(insightId: string, doc: DomainInsightDoc) {
    this.#db.prepare('DELETE FROM domain_insights_fts WHERE insight_id=?').run(insightId)
    this.#db.prepare('INSERT INTO domain_insights_fts(insight_id, terms) VALUES (?, ?)').run(insightId, insightTerms(doc))
  }

  private insertEvidence(insightId: string, evidence: readonly ValidEvidence[], now: number): ValidEvidence[] {
    const added: ValidEvidence[] = []
    const insert = this.#db.prepare(`INSERT OR IGNORE INTO insight_evidence(evidence_id,insight_id,stance,source_kind,paper_id,anchor_id,read_depth,claim,excerpt,condition,created_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?)`)
    for (const item of evidence) {
      if (item.paperId && !this.#db.prepare('SELECT 1 FROM paper WHERE id=?').get(item.paperId)) throw new KnowledgeStoreError('KNOWLEDGE_EVIDENCE_INVALID', `证据引用的论文 ${item.paperId} 不在文献库里`)
      if (item.anchorId) {
        const owner = this.#db.prepare('SELECT p.paper FROM anchors a JOIN blocks b ON b.id=a.block JOIN parse_runs p ON p.id=b.parse WHERE a.id=?').get(item.anchorId)
        if (!owner || String(owner.paper) !== item.paperId) throw new KnowledgeStoreError('KNOWLEDGE_ANCHOR_INVALID', `锚点 ${item.anchorId} 不属于论文 ${item.paperId ?? '（缺失）'}`)
      }
      const id = `evidence-${createHash('sha256').update(JSON.stringify([insightId, item.stance, item.sourceKind, item.paperId, item.anchorId, item.claim])).digest('hex').slice(0, 32)}`
      const result = insert.run(id, insightId, item.stance, item.sourceKind, item.paperId, item.anchorId, item.readDepth, item.claim, item.excerpt, item.condition, now)
      if (result.changes) added.push(item)
    }
    return added
  }

  private validateEvidence(item: InsightEvidenceInput): ValidEvidence {
    if (!item || typeof item !== 'object') throw new KnowledgeStoreError('KNOWLEDGE_EVIDENCE_INVALID', '证据格式无效')
    if (item.stance !== 'support' && item.stance !== 'contradict') throw new KnowledgeStoreError('KNOWLEDGE_EVIDENCE_INVALID', '证据立场须为 support 或 contradict')
    if (!(INSIGHT_EVIDENCE_SOURCES as readonly string[]).includes(item.sourceKind)) throw new KnowledgeStoreError('KNOWLEDGE_EVIDENCE_INVALID', '未知证据来源')
    const claim = typeof item.claim === 'string' ? item.claim.trim() : ''
    if (!claim || claim.length > EVIDENCE_TEXT_LIMIT) throw new KnowledgeStoreError('KNOWLEDGE_EVIDENCE_INVALID', '证据须写明不超过 1200 字的主张')
    const paperId = item.paperId?.trim() || null
    const anchorId = item.anchorId?.trim() || null
    if (item.sourceKind === 'paper' && (!paperId || !anchorId)) throw new KnowledgeStoreError('KNOWLEDGE_EVIDENCE_INVALID', '论文证据必须绑定论文与原文锚点')
    if (item.sourceKind === 'author-claim' && !paperId) throw new KnowledgeStoreError('KNOWLEDGE_EVIDENCE_INVALID', '作者主张必须注明论文')
    if (anchorId && !paperId) throw new KnowledgeStoreError('KNOWLEDGE_EVIDENCE_INVALID', '锚点必须同时注明论文')
    const readDepth = item.readDepth ?? null
    if (readDepth !== null && !READ_DEPTHS.includes(readDepth)) throw new KnowledgeStoreError('KNOWLEDGE_EVIDENCE_INVALID', '阅读深度无效')
    const excerpt = item.excerpt ?? '', condition = item.condition ?? ''
    if (!boundedText(excerpt, EVIDENCE_TEXT_LIMIT) || !boundedText(condition, 600)) throw new KnowledgeStoreError('KNOWLEDGE_EVIDENCE_INVALID', '证据摘录或条件过长')
    return { stance: item.stance, sourceKind: item.sourceKind, paperId, anchorId, readDepth, claim, excerpt, condition }
  }

  private validateCard(input: PaperCardInput): PaperCardDoc {
    const doc = input?.doc as PaperCardDoc | undefined
    if (!input?.paperId?.trim() || !input.parseId?.trim() || !input.modelId?.trim() || !doc || typeof doc !== 'object') {
      throw new KnowledgeStoreError('KNOWLEDGE_OUTPUT_INVALID', '贡献卡缺少论文、解析版本或模型标识')
    }
    const fields = ['problem', 'priorAssumption', 'authorBet', 'methodGist', 'keyResult', 'surprise', 'enables', 'obsoletes'] as const
    for (const key of fields) if (!boundedText(doc[key], CARD_TEXT_LIMIT)) throw new KnowledgeStoreError('KNOWLEDGE_OUTPUT_INVALID', `贡献卡字段 ${key} 须为不超过 ${CARD_TEXT_LIMIT} 字的文本`)
    if (!doc.problem.trim() || !doc.keyResult.trim()) throw new KnowledgeStoreError('KNOWLEDGE_OUTPUT_INVALID', '贡献卡至少要写明研究问题与关键结果')
    if (!ABLATION.includes(doc.ablationSupportsBet)) throw new KnowledgeStoreError('KNOWLEDGE_OUTPUT_INVALID', 'ablationSupportsBet 取值无效')
    if (!stringList(doc.negativeFindings, 12, 600)) throw new KnowledgeStoreError('KNOWLEDGE_OUTPUT_INVALID', 'negativeFindings 最多 12 条')
    if (!stringList(doc.anchorIds, 32, 200)) throw new KnowledgeStoreError('KNOWLEDGE_OUTPUT_INVALID', 'anchorIds 最多 32 个')
    if (!READ_DEPTHS.includes(doc.readDepth)) throw new KnowledgeStoreError('KNOWLEDGE_OUTPUT_INVALID', 'readDepth 取值无效')
    const normalized: PaperCardDoc = {
      problem: doc.problem.trim(), priorAssumption: doc.priorAssumption.trim(), authorBet: doc.authorBet.trim(), methodGist: doc.methodGist.trim(),
      keyResult: doc.keyResult.trim(), ablationSupportsBet: doc.ablationSupportsBet, negativeFindings: doc.negativeFindings.map(s => s.trim()).filter(Boolean),
      surprise: doc.surprise.trim(), enables: doc.enables.trim(), obsoletes: doc.obsoletes.trim(), anchorIds: [...new Set(doc.anchorIds)], readDepth: doc.readDepth,
    }
    assertNoSecrets(normalized)
    return normalized
  }

  private validateThread(thread: ThreadInput) {
    const doc = thread?.doc
    const note = doc?.trendNote
    const valid = boundedText(thread?.name, 120) && thread.name.trim().length > 0 && doc && boundedText(doc.question, 600) && boundedText(doc.modelId, 256)
      && Array.isArray(doc.paperRoles) && doc.paperRoles.length <= 60
      && doc.paperRoles.every(r => boundedText(r?.paperId, 200) && (THREAD_ROLES as readonly string[]).includes(r.role) && boundedText(r.note, 600))
      && note && (['whatChanges', 'whatStays', 'abandoned', 'tensions', 'whatWorks'] as const).every(k => boundedText(note[k], CARD_TEXT_LIMIT))
      && stringList(note.anomalies, 12, 600) && stringList(note.nextUnclaimed, 12, 600)
    if (!valid) throw new KnowledgeStoreError('KNOWLEDGE_OUTPUT_INVALID', `研究脉络「${String(thread?.name ?? '')}」字段不完整或过长`)
  }

  private readCard(row: Record<string, SQLOutputValue>): PaperCard {
    const paperId = String(row.paper_id)
    const topicIds = this.#db.prepare('SELECT topic FROM membership WHERE id=? ORDER BY topic').all(paperId).map(r => String(r.topic))
    return {
      cardId: String(row.card_id), paperId, parseId: String(row.parse_id), topicIds, modelId: String(row.model_id),
      doc: JSON.parse(String(row.doc)) as PaperCardDoc, distilled: Boolean(row.distilled), updatedAt: Number(row.updated_at),
    }
  }
}

type ValidEvidence = {
  stance: 'support' | 'contradict'; sourceKind: InsightEvidenceSource; paperId: string | null; anchorId: string | null
  readDepth: PaperReadDepth | null; claim: string; excerpt: string; condition: string
}

function optionalFields(draft: DomainInsightDraft) {
  const out: Partial<Record<'priorBelief' | 'worksWhen' | 'cost' | 'expectation' | 'discrepancy' | 'attribution' | 'rulesOut' | 'revivalCondition', string>> = {}
  for (const key of ['priorBelief', 'worksWhen', 'cost', 'expectation', 'discrepancy', 'attribution', 'rulesOut', 'revivalCondition'] as const) {
    const value = draft[key]?.trim()
    if (value) out[key] = value
  }
  return out
}

function insightFilter(query: InsightQuery) {
  const clauses: string[] = []
  const args: (string | null)[] = []
  if (query.topicId === null) clauses.push('i.topic_id IS NULL')
  else if (query.topicId !== undefined) { clauses.push('(i.topic_id=? OR i.topic_id IS NULL)'); args.push(query.topicId) }
  if (query.kind !== undefined) {
    if (!DOMAIN_INSIGHT_KINDS.includes(query.kind)) throw new KnowledgeStoreError('INVALID_ARGS', '未知洞察类型')
    clauses.push('i.kind=?'); args.push(query.kind)
  }
  if (query.status !== undefined) {
    if (!DOMAIN_INSIGHT_STATUSES.includes(query.status)) throw new KnowledgeStoreError('INVALID_ARGS', '未知洞察状态')
    clauses.push('i.status=?'); args.push(query.status)
  } else if (!query.includeArchived) clauses.push("i.status!='archived'")
  return { where: clauses.length ? clauses.join(' AND ') : '1=1', args }
}

function readInsight(row: Record<string, SQLOutputValue>): DomainInsight {
  return {
    insightId: String(row.insight_id), topicId: text(row.topic_id), kind: row.kind as DomainInsightKind, status: row.status as DomainInsightStatus,
    confidence: Number(row.confidence), validAsOf: String(row.valid_as_of), revision: Number(row.revision),
    doc: JSON.parse(String(row.doc)) as DomainInsightDoc, supportCount: Number(row.support_count ?? 0),
    contradictCount: Number(row.contradict_count ?? 0), updatedAt: Number(row.updated_at),
  }
}

const fold = (parts: readonly (string | undefined)[]) => parts.filter(Boolean).join(' ').normalize('NFKC').toLowerCase()
function cardTerms(doc: PaperCardDoc) {
  return fold([doc.problem, doc.priorAssumption, doc.authorBet, doc.methodGist, doc.keyResult, ...doc.negativeFindings, doc.surprise, doc.enables, doc.obsoletes])
}
function insightTerms(doc: DomainInsightDoc) {
  return fold([doc.statement, doc.priorBelief, doc.worksWhen, doc.cost, doc.expectation, doc.discrepancy, doc.attribution, doc.rulesOut, doc.revivalCondition,
    doc.scope, ...doc.implies, ...doc.searchHooks.keywords, ...doc.searchHooks.subClaims])
}
