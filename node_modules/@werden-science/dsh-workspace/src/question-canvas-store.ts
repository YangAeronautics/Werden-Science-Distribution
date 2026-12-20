import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type { DatabaseSync } from 'node:sqlite'
import {
  WERDEN_OBJECT_KINDS,
  isObjectQuestionRelation,
  isQuestionFocusTier,
  isQuestionRelationKind,
  type CanvasGhostProposal,
  type CanvasProposalKind,
  type CanvasProposalLevel,
  type ObjectQuestionLink,
  type ObjectQuestionRelation,
  type ObjectStance,
  type QuestionCanvasGraph,
  type QuestionFocusTier,
  type QuestionRelationKind,
  type QuestionTopologyEdge,
  type QuestionTriggerRef,
  type QuestionVersionRecord,
  type ScientificQuestionNode,
  type TopicRuleItem,
} from '@werden-science/dsh-contracts'
import { WorkspaceError, type Document } from './facts.ts'

/** Relations with a direction; together they must stay acyclic. */
const DIRECTED_QUESTION_RELATIONS: ReadonlySet<QuestionRelationKind> = new Set(['generalizes', 'decomposes', 'blocks', 'sparks'])

/** A canvas node from the pre-projection store, kept read-only for one schema version. */
export interface LegacyCanvasObject {
  readonly id: string
  readonly topicId: string
  readonly kind: string
  readonly title: string
  readonly body: Readonly<Record<string, unknown>>
}

export interface UpsertQuestionInput {
  readonly id?: string | undefined
  readonly topicId: string
  readonly code: string
  readonly title: string
  readonly focusTier?: QuestionFocusTier | undefined
  readonly what: string
  readonly why: string
  readonly how: string
  readonly progress: string
  readonly researchGoal?: string
  readonly researchSubject?: string
  readonly position?: { readonly x: number; readonly y: number } | undefined
  readonly shelvedReason?: string | undefined
  readonly updatedAt?: number | undefined
}

export interface ReviseQuestionInput {
  readonly questionId: string
  readonly title?: string | undefined
  readonly what: string
  readonly why: string
  readonly how: string
  readonly progress: string
  readonly researchGoal?: string
  readonly researchSubject?: string
  readonly triggeredBy: readonly QuestionTriggerRef[]
  readonly updatedAt?: number | undefined
}

export interface UpsertQuestionEdgeInput {
  readonly id?: string | undefined
  readonly topicId: string
  readonly fromQuestionId: string
  readonly toQuestionId: string
  readonly relation: QuestionRelationKind
  readonly label?: string | undefined
  readonly rationale?: string | undefined
  readonly createdAt?: number | undefined
}

export interface LinkObjectToQuestionInput {
  readonly id?: string | undefined
  readonly topicId: string
  readonly objectId: string
  readonly questionId: string
  readonly questionVersion?: number | undefined
  readonly relation: ObjectQuestionRelation
  readonly stance?: ObjectStance | undefined
  readonly summary?: string | undefined
  readonly createdAt?: number | undefined
}

export interface CreateProposalInput {
  readonly id?: string | undefined
  readonly topicId: string
  readonly level: CanvasProposalLevel
  readonly kind: CanvasProposalKind
  readonly summary: string
  readonly rationale: string
  readonly targetQuestionId?: string | undefined
  readonly payload: Readonly<Record<string, unknown>>
  readonly createdAt?: number | undefined
}

export interface AcceptProposalOptions {
  readonly focusTier?: QuestionFocusTier | undefined
  readonly resolveStale?: boolean | undefined
}

export interface AcceptProposalResult {
  readonly proposal: CanvasGhostProposal
  readonly question?: ScientificQuestionNode | undefined
  readonly edge?: QuestionTopologyEdge | undefined
  readonly link?: ObjectQuestionLink | undefined
}

export interface AcceptAllProposalsResult {
  readonly accepted: readonly AcceptProposalResult[]
  readonly skipped: readonly { readonly proposalId: string; readonly reason: string }[]
}

function requireNonEmpty(value: unknown, code: string, label: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new WorkspaceError(code, `${label} 不能为空`)
  }
  return value.trim()
}

function cardFields(input: UpsertQuestionInput | ReviseQuestionInput, prior?: QuestionVersionRecord) {
  const goal = input.researchGoal ?? prior?.researchGoal
  const subject = input.researchSubject ?? prior?.researchSubject
  return {
    ...(goal === undefined ? {} : { researchGoal: goal.trim() }),
    ...(subject === undefined ? {} : { researchSubject: subject.trim() }),
  }
}

export class SqlQuestionCanvasStore {
  readonly #db: DatabaseSync

  constructor(
    db: DatabaseSync,
    private readonly transaction: <T>(body: () => T) => T,
    private readonly emitEvent?: (type: string, payload: Document) => void,
    /** Whether a real Object is currently placed on the topic. */
    private readonly objectScope: (objectId: string, topicId: string) => boolean = () => false,
  ) {
    this.#db = db
    db.exec(`
      CREATE TABLE IF NOT EXISTS question_nodes (
        id TEXT PRIMARY KEY,
        topic_id TEXT NOT NULL,
        focus_tier TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        doc TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS question_nodes_topic ON question_nodes(topic_id, updated_at DESC);

      CREATE TABLE IF NOT EXISTS question_edges (
        id TEXT PRIMARY KEY,
        topic_id TEXT NOT NULL,
        from_question_id TEXT NOT NULL,
        to_question_id TEXT NOT NULL,
        relation TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        doc TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS question_edges_topic ON question_edges(topic_id, created_at ASC);

      CREATE TABLE IF NOT EXISTS object_question_links (
        id TEXT PRIMARY KEY,
        topic_id TEXT NOT NULL,
        object_id TEXT NOT NULL,
        question_id TEXT NOT NULL,
        question_version INTEGER NOT NULL,
        relation TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        doc TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS object_question_links_topic ON object_question_links(topic_id, created_at ASC);
      CREATE INDEX IF NOT EXISTS object_question_links_object ON object_question_links(object_id);
      CREATE INDEX IF NOT EXISTS object_question_links_question ON object_question_links(question_id);

      CREATE TABLE IF NOT EXISTS canvas_proposals (
        id TEXT PRIMARY KEY,
        topic_id TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        doc TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS canvas_proposals_topic ON canvas_proposals(topic_id, status, created_at DESC);

      CREATE TABLE IF NOT EXISTS topic_canvas_rules (
        topic_id TEXT PRIMARY KEY,
        doc TEXT NOT NULL
      );
    `)
  }

  private emit(action: string, topicId: string, id?: string): void {
    this.emitEvent?.('question-canvas-updated', { action, topicId, ...(id ? { id } : {}) })
  }

  getQuestion(id: string): ScientificQuestionNode | undefined {
    const row = this.#db.prepare('SELECT doc FROM question_nodes WHERE id = ?').get(id)
    return row ? (JSON.parse(String(row.doc)) as ScientificQuestionNode) : undefined
  }

  private hasLegacyObjects(): boolean {
    return this.#db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='canvas_objects'").get() !== undefined
  }

  /** Pre-projection canvas nodes that have not been adopted by a real Object yet. */
  legacyObjects(): readonly LegacyCanvasObject[] {
    if (!this.hasLegacyObjects()) return []
    const rows = this.#db.prepare('SELECT id, topic_id, kind, doc FROM canvas_objects ORDER BY rowid ASC').all()
    const out: LegacyCanvasObject[] = []
    for (const row of rows) {
      const doc = JSON.parse(String(row.doc)) as Record<string, unknown>
      if (typeof doc._adoptedObjectId === 'string') continue
      const kind = String(row.kind)
      if (!(WERDEN_OBJECT_KINDS as readonly string[]).includes(kind)) continue
      const body: Record<string, unknown> = {}
      if (typeof doc.metricLine === 'string' && doc.metricLine) body.metricLine = doc.metricLine
      out.push({
        id: String(row.id),
        topicId: String(row.topic_id),
        kind,
        title: typeof doc.title === 'string' && doc.title ? doc.title : String(row.id),
        body,
      })
    }
    return out
  }

  /**
   * Point every canvas record that referenced a legacy node at the real Object.
   * The legacy row stays for one schema version as a read-only trail.
   */
  adoptLegacyObject(legacyId: string, objectId: string): void {
    this.transaction(() => {
      const legacy = this.hasLegacyObjects()
        ? this.#db.prepare('SELECT topic_id, doc FROM canvas_objects WHERE id = ?').get(legacyId)
        : undefined
      const topicId = legacy ? String(legacy.topic_id) : undefined
      const links = this.#db.prepare('SELECT id, doc FROM object_question_links WHERE object_id = ?').all(legacyId)
      for (const row of links) {
        const link = { ...(JSON.parse(String(row.doc)) as ObjectQuestionLink), objectId }
        this.#db.prepare('UPDATE object_question_links SET object_id = ?, doc = ? WHERE id = ?').run(objectId, JSON.stringify(link), String(row.id))
      }
      const questions = this.#db.prepare('SELECT id, doc FROM question_nodes ORDER BY rowid ASC').all()
      for (const row of questions) {
        const question = JSON.parse(String(row.doc)) as ScientificQuestionNode
        if (!question.versions.some(v => v.triggeredBy.some(t => t.objectId === legacyId))) continue
        const next: ScientificQuestionNode = {
          ...question,
          versions: question.versions.map(v => ({
            ...v,
            triggeredBy: v.triggeredBy.map(t => (t.objectId === legacyId ? { ...t, objectId } : t)),
          })),
        }
        this.#db.prepare('UPDATE question_nodes SET doc = ? WHERE id = ?').run(JSON.stringify(next), String(row.id))
      }
      if (legacy) {
        const doc = { ...(JSON.parse(String(legacy.doc)) as Record<string, unknown>), _adoptedObjectId: objectId }
        this.#db.prepare('UPDATE canvas_objects SET doc = ? WHERE id = ?').run(JSON.stringify(doc), legacyId)
      }
      if (topicId) this.emit('legacy-object-adopted', topicId, objectId)
    })
  }

  getProposal(id: string): CanvasGhostProposal | undefined {
    const row = this.#db.prepare('SELECT doc FROM canvas_proposals WHERE id = ?').get(id)
    return row ? (JSON.parse(String(row.doc)) as CanvasGhostProposal) : undefined
  }

  /**
   * Resolve a question reference by exact UUID (`q-...`), topic-scoped `code` (case-insensitive,
   * e.g. `Q0`, `Q1`, `Q2a`), or an accepted `create_question` proposalId (`prop-...`).
   */
  resolveQuestionRef(topicId: string | undefined, ref: string): ScientificQuestionNode | undefined {
    const trimmed = ref.trim()
    if (!trimmed) return undefined
    const direct = this.getQuestion(trimmed)
    if (direct && (!topicId || direct.topicId === topicId)) return direct

    const rows = topicId
      ? this.#db.prepare('SELECT doc FROM question_nodes WHERE topic_id = ? ORDER BY rowid DESC').all(topicId)
      : this.#db.prepare('SELECT doc FROM question_nodes ORDER BY rowid DESC').all()
    const needle = trimmed.toLowerCase()
    for (const row of rows) {
      const q = JSON.parse(String(row.doc)) as ScientificQuestionNode
      if (q.code.trim().toLowerCase() === needle) return q
    }

    const prop = this.getProposal(trimmed)
    const acceptedId = prop && typeof prop.payload._acceptedQuestionId === 'string' ? prop.payload._acceptedQuestionId : undefined
    if (acceptedId) {
      const resolved = this.getQuestion(acceptedId)
      if (resolved && (!topicId || resolved.topicId === topicId)) return resolved
    }
    return undefined
  }

  setTopicRules(topicId: string, rules: readonly TopicRuleItem[]): readonly TopicRuleItem[] {
    const tid = requireNonEmpty(topicId, 'QUESTION_INVALID', 'topicId')
    return this.transaction(() => {
      const sanitized: TopicRuleItem[] = rules
        .filter(r => r && typeof r.text === 'string' && r.text.trim().length > 0)
        .map(r => ({
          id: r.id?.trim() || randomUUID(),
          text: r.text.trim(),
          category: r.category === 'goal' || r.category === 'constraint' || r.category === 'protocol' ? r.category : 'constraint',
        }))
      this.#db
        .prepare('INSERT INTO topic_canvas_rules(topic_id, doc) VALUES (?, ?) ON CONFLICT(topic_id) DO UPDATE SET doc = excluded.doc')
        .run(tid, JSON.stringify(sanitized))
      this.emit('rules-updated', tid)
      return sanitized
    })
  }

  getTopicRules(topicId?: string): readonly TopicRuleItem[] {
    if (topicId) {
      const row = this.#db.prepare('SELECT doc FROM topic_canvas_rules WHERE topic_id = ?').get(topicId)
      return row ? (JSON.parse(String(row.doc)) as TopicRuleItem[]) : []
    }
    const rows = this.#db.prepare('SELECT doc FROM topic_canvas_rules ORDER BY rowid ASC').all()
    return rows.flatMap(r => JSON.parse(String(r.doc)) as TopicRuleItem[])
  }

  upsertQuestion(input: UpsertQuestionInput): ScientificQuestionNode {
    const topicId = requireNonEmpty(input.topicId, 'QUESTION_INVALID', 'topicId')
    const code = requireNonEmpty(input.code, 'QUESTION_INVALID', 'code')
    const title = requireNonEmpty(input.title, 'QUESTION_INVALID', 'title')
    const focusTier = input.focusTier ?? 'active'
    if (!isQuestionFocusTier(focusTier)) {
      throw new WorkspaceError('QUESTION_INVALID', `无效 focusTier: ${String(focusTier)}`)
    }
    const now = input.updatedAt ?? Date.now()
    const id = input.id?.trim() || `q-${randomUUID()}`

    return this.transaction(() => {
      const existing = this.getQuestion(id)
      if (existing && existing.topicId !== topicId) throw new WorkspaceError('QUESTION_SCOPE', '问题与课题不匹配')
      const prior = existing?.versions.find(v => v.version === existing.currentVersion)
      const headVersion: QuestionVersionRecord = {
        ...cardFields(input, prior),
        version: existing ? existing.currentVersion : 1,
        status: 'active',
        what: input.what.trim() || title,
        why: input.why.trim(),
        how: input.how.trim(),
        progress: input.progress.trim(),
        triggeredBy: existing
          ? (existing.versions.find(v => v.version === existing.currentVersion)?.triggeredBy ?? [])
          : [],
        createdAt: existing
          ? (existing.versions.find(v => v.version === existing.currentVersion)?.createdAt ?? now)
          : now,
      }
      const versions: QuestionVersionRecord[] = existing
        ? existing.versions.map(v => (v.version === existing.currentVersion ? headVersion : v))
        : [headVersion]

      const record: ScientificQuestionNode = {
        id,
        topicId,
        code,
        title,
        focusTier,
        currentVersion: existing ? existing.currentVersion : 1,
        versions,
        ...(input.position !== undefined
          ? { position: input.position }
          : existing?.position !== undefined
            ? { position: existing.position }
            : {}),
        ...(input.shelvedReason !== undefined
          ? { shelvedReason: input.shelvedReason }
          : existing?.shelvedReason !== undefined
            ? { shelvedReason: existing.shelvedReason }
            : {}),
        revision: (existing?.revision ?? 0) + 1,
        updatedAt: now,
      }
      this.#db
        .prepare(
          'INSERT INTO question_nodes(id, topic_id, focus_tier, updated_at, doc) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET focus_tier = excluded.focus_tier, updated_at = excluded.updated_at, doc = excluded.doc',
        )
        .run(record.id, record.topicId, record.focusTier, record.updatedAt, JSON.stringify(record))
      this.emit('question-upserted', record.topicId, record.id)
      return record
    })
  }

  /**
   * Advance a scientific question to `currentVersion + 1`.
   * Enforces traceable scientific provenance (`triggeredBy.length > 0`) and never
   * silently rewrites historical `object_question_links` from prior versions.
   */
  reviseQuestionVersion(input: ReviseQuestionInput): ScientificQuestionNode {
    const questionId = requireNonEmpty(input.questionId, 'QUESTION_INVALID', 'questionId')
    if (!Array.isArray(input.triggeredBy) || input.triggeredBy.length === 0) {
      throw new WorkspaceError('QUESTION_TRIGGER_REQUIRED', '问题版本演进 (v≥2) 必须引用至少一个触发对象 (triggeredBy)')
    }
    const now = input.updatedAt ?? Date.now()
    return this.transaction(() => {
      const existing = this.getQuestion(questionId)
      if (!existing) {
        throw new WorkspaceError('QUESTION_NOT_FOUND', `未找到科学问题 ${questionId}`)
      }
      const nextVersion = existing.currentVersion + 1
      const priorVersions: QuestionVersionRecord[] = existing.versions.map(v => ({
        ...v,
        status: 'superseded',
      }))
      const newVersion: QuestionVersionRecord = {
        ...cardFields(input, existing.versions.find(v => v.version === existing.currentVersion)),
        version: nextVersion,
        status: 'active',
        what: requireNonEmpty(input.what, 'QUESTION_INVALID', 'what'),
        why: input.why.trim(),
        how: input.how.trim(),
        progress: input.progress.trim(),
        triggeredBy: input.triggeredBy.map(t => ({
          objectId: t.objectId,
          objectTitle: t.objectTitle,
          objectKind: t.objectKind,
          ...(t.summary !== undefined ? { summary: t.summary } : {}),
        })),
        createdAt: now,
      }
      const updated: ScientificQuestionNode = {
        ...existing,
        title: input.title?.trim() || existing.title,
        currentVersion: nextVersion,
        versions: [...priorVersions, newVersion],
        revision: (existing.revision ?? 0) + 1,
        updatedAt: now,
      }
      this.#db
        .prepare('UPDATE question_nodes SET updated_at = ?, doc = ? WHERE id = ?')
        .run(updated.updatedAt, JSON.stringify(updated), updated.id)
      this.emit('question-revised', updated.topicId, updated.id)
      return updated
    })
  }

  setQuestionFocusTier(
    questionId: string,
    focusTier: QuestionFocusTier,
    shelvedReason?: string,
  ): ScientificQuestionNode {
    if (!isQuestionFocusTier(focusTier)) {
      throw new WorkspaceError('QUESTION_INVALID', `无效 focusTier: ${String(focusTier)}`)
    }
    return this.transaction(() => {
      const existing = this.getQuestion(questionId)
      if (!existing) {
        throw new WorkspaceError('QUESTION_NOT_FOUND', `未找到科学问题 ${questionId}`)
      }
      const now = Date.now()
      const updated: ScientificQuestionNode = {
        ...existing,
        focusTier,
        ...(focusTier === 'shelved' && shelvedReason?.trim()
          ? { shelvedReason: shelvedReason.trim() }
          : focusTier !== 'shelved'
            ? {}
            : existing.shelvedReason !== undefined
              ? { shelvedReason: existing.shelvedReason }
              : {}),
        revision: (existing.revision ?? 0) + 1,
        updatedAt: now,
      }
      // Strip shelvedReason if promoted back out of shelved
      if (focusTier !== 'shelved' && 'shelvedReason' in updated) {
        const { shelvedReason: _removed, ...rest } = updated
        this.#db
          .prepare('UPDATE question_nodes SET focus_tier = ?, updated_at = ?, doc = ? WHERE id = ?')
          .run(rest.focusTier, rest.updatedAt, JSON.stringify(rest), rest.id)
        this.emit('question-focus-changed', rest.topicId, rest.id)
        return rest
      }
      this.#db
        .prepare('UPDATE question_nodes SET focus_tier = ?, updated_at = ?, doc = ? WHERE id = ?')
        .run(updated.focusTier, updated.updatedAt, JSON.stringify(updated), updated.id)
      this.emit('question-focus-changed', updated.topicId, updated.id)
      return updated
    })
  }

  /**
   * Directed relations form a DAG: an edge may not close a loop. Symmetric relations
   * (`competes`, `trades_off`) describe a tension between two questions and never count.
   * `decomposes` (parent → child) and `generalizes` (child → parent) are the same hierarchy
   * seen from two sides, so both are compared child → parent: saying "A is under B" twice is
   * redundant, not a loop, while "A is under B" and "B is under A" is a loop.
   * `ignoreEdgeId` skips the row an upsert is about to replace.
   */
  private wouldCycle(topicId: string, fromId: string, toId: string, relation: QuestionRelationKind, ignoreEdgeId?: string): boolean {
    if (!DIRECTED_QUESTION_RELATIONS.has(relation)) return false
    const orient = (from: string, to: string, rel: string): [string, string] => (rel === 'decomposes' ? [to, from] : [from, to])
    const adjacency = new Map<string, string[]>()
    for (const row of this.#db
      .prepare('SELECT id, from_question_id, to_question_id, relation FROM question_edges WHERE topic_id = ?')
      .all(topicId)) {
      if (ignoreEdgeId !== undefined && String(row.id) === ignoreEdgeId) continue
      if (!DIRECTED_QUESTION_RELATIONS.has(String(row.relation) as QuestionRelationKind)) continue
      const [source, target] = orient(String(row.from_question_id), String(row.to_question_id), String(row.relation))
      const list = adjacency.get(source) ?? []
      list.push(target)
      adjacency.set(source, list)
    }
    // The new edge closes a loop exactly when its target already reaches its source.
    const [source, target] = orient(fromId, toId, relation)
    const seen = new Set<string>()
    const pending = [target]
    while (pending.length > 0) {
      const current = pending.pop()!
      if (current === source) return true
      if (seen.has(current)) continue
      seen.add(current)
      for (const next of adjacency.get(current) ?? []) pending.push(next)
    }
    return false
  }

  upsertQuestionEdge(input: UpsertQuestionEdgeInput): QuestionTopologyEdge {
    const topicId = requireNonEmpty(input.topicId, 'QUESTION_EDGE_INVALID', 'topicId')
    const fromRef = requireNonEmpty(input.fromQuestionId, 'QUESTION_EDGE_INVALID', 'fromQuestionId')
    const toRef = requireNonEmpty(input.toQuestionId, 'QUESTION_EDGE_INVALID', 'toQuestionId')
    if (!isQuestionRelationKind(input.relation)) {
      throw new WorkspaceError('QUESTION_EDGE_INVALID', `不支持的问题关系类型: ${String(input.relation)}`)
    }
    return this.transaction(() => {
      const fromQ = this.resolveQuestionRef(topicId, fromRef)
      const toQ = this.resolveQuestionRef(topicId, toRef)
      if (!fromQ || !toQ) {
        throw new WorkspaceError('QUESTION_NOT_FOUND', `关系边引用的科学问题不存在 (${fromRef} -> ${toRef})`)
      }
      if (fromQ.id === toQ.id) {
        throw new WorkspaceError('QUESTION_EDGE_INVALID', '科学问题关系边不能自连')
      }
      if (fromQ.topicId !== topicId || toQ.topicId !== topicId) {
        throw new WorkspaceError('QUESTION_EDGE_INVALID', '关系边两端问题必须属于同一课题')
      }
      const existingRow = this.#db
        .prepare('SELECT id FROM question_edges WHERE topic_id = ? AND from_question_id = ? AND to_question_id = ? AND relation = ?')
        .get(topicId, fromQ.id, toQ.id, input.relation)
      const record: QuestionTopologyEdge = {
        id: input.id?.trim() || (existingRow ? String(existingRow.id) : `qe-${randomUUID()}`),
        topicId,
        fromQuestionId: fromQ.id,
        toQuestionId: toQ.id,
        relation: input.relation,
        ...(input.label?.trim() ? { label: input.label.trim() } : {}),
        ...(input.rationale?.trim() ? { rationale: input.rationale.trim() } : {}),
        createdAt: input.createdAt ?? Date.now(),
      }
      if (this.wouldCycle(topicId, record.fromQuestionId, record.toQuestionId, record.relation, record.id)) {
        throw new WorkspaceError('QUESTION_EDGE_CYCLE', `关系边会形成环路 (${fromRef} -> ${toRef})`)
      }
      this.#db
        .prepare(
          'INSERT INTO question_edges(id, topic_id, from_question_id, to_question_id, relation, created_at, doc) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET relation = excluded.relation, doc = excluded.doc',
        )
        .run(
          record.id,
          record.topicId,
          record.fromQuestionId,
          record.toQuestionId,
          record.relation,
          record.createdAt,
          JSON.stringify(record),
        )
      this.emit('question-edge-upserted', record.topicId, record.id)
      return record
    })
  }

  linkObjectToQuestion(input: LinkObjectToQuestionInput): ObjectQuestionLink {
    const topicId = requireNonEmpty(input.topicId, 'CANVAS_LINK_INVALID', 'topicId')
    const objectId = requireNonEmpty(input.objectId, 'CANVAS_LINK_INVALID', 'objectId')
    const questionId = requireNonEmpty(input.questionId, 'CANVAS_LINK_INVALID', 'questionId')
    if (!isObjectQuestionRelation(input.relation)) {
      throw new WorkspaceError('CANVAS_LINK_INVALID', `不支持的对象挂载关系: ${String(input.relation)}`)
    }
    return this.transaction(() => {
      const q = this.getQuestion(questionId)
      if (!q) throw new WorkspaceError('QUESTION_NOT_FOUND', `未找到科学问题 ${questionId}`)
      if (q.topicId !== topicId) {
        throw new WorkspaceError('CANVAS_LINK_INVALID', '对象与科学问题必须属于同一课题')
      }
      if (!this.objectScope(objectId, topicId)) {
        throw new WorkspaceError('CANVAS_OBJECT_NOT_FOUND', `对象 ${objectId} 不存在或未挂载在当前课题`)
      }
      const version = input.questionVersion ?? q.currentVersion
      if (!Number.isSafeInteger(version) || version < 1 || version > q.currentVersion) {
        throw new WorkspaceError('CANVAS_LINK_INVALID', `无效的问题版本号 v${version}`)
      }
      const record: ObjectQuestionLink = {
        id: input.id?.trim() || `oql-${randomUUID()}`,
        topicId,
        objectId,
        questionId,
        questionVersion: version,
        relation: input.relation,
        ...(input.stance !== undefined ? { stance: input.stance } : {}),
        ...(input.summary?.trim() ? { summary: input.summary.trim() } : {}),
        createdAt: input.createdAt ?? Date.now(),
      }
      this.#db
        .prepare(
          'INSERT INTO object_question_links(id, topic_id, object_id, question_id, question_version, relation, created_at, doc) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET relation = excluded.relation, doc = excluded.doc',
        )
        .run(
          record.id,
          record.topicId,
          record.objectId,
          record.questionId,
          record.questionVersion,
          record.relation,
          record.createdAt,
          JSON.stringify(record),
        )
      this.emit('object-linked', record.topicId, record.id)
      return record
    })
  }

  resolveLinkForVersion(linkId: string, resolvedAtVersion: number): ObjectQuestionLink {
    return this.transaction(() => {
      const row = this.#db.prepare('SELECT doc FROM object_question_links WHERE id = ?').get(linkId)
      if (!row) throw new WorkspaceError('CANVAS_LINK_NOT_FOUND', `未找到挂载连线 ${linkId}`)
      const existing = JSON.parse(String(row.doc)) as ObjectQuestionLink
      const updated: ObjectQuestionLink = { ...existing, resolvedAtVersion }
      this.#db.prepare('UPDATE object_question_links SET doc = ? WHERE id = ?').run(JSON.stringify(updated), linkId)
      this.emit('object-link-resolved', updated.topicId, updated.id)
      return updated
    })
  }

  createProposal(input: CreateProposalInput): CanvasGhostProposal {
    const topicId = requireNonEmpty(input.topicId, 'PROPOSAL_INVALID', 'topicId')
    const summary = requireNonEmpty(input.summary, 'PROPOSAL_INVALID', 'summary')
    const rationale = requireNonEmpty(input.rationale, 'PROPOSAL_INVALID', 'rationale')
    const record: CanvasGhostProposal = {
      id: input.id?.trim() || `prop-${randomUUID()}`,
      topicId,
      level: input.level,
      kind: input.kind,
      status: 'pending',
      summary,
      rationale,
      ...(input.targetQuestionId?.trim() ? { targetQuestionId: input.targetQuestionId.trim() } : {}),
      payload: input.payload,
      createdAt: input.createdAt ?? Date.now(),
    }
    return this.transaction(() => {
      const existing = this.getProposal(record.id)
      if (existing && (existing.kind === 'create_object' || record.kind === 'create_object')) {
        // Deterministic split suggestion IDs are immutable, including a rejection after restart.
        const { _acceptedObjectId: _accepted, ...original } = existing.payload
        if (record.kind !== existing.kind || record.topicId !== existing.topicId || record.level !== existing.level ||
            record.summary !== existing.summary || record.rationale !== existing.rationale || record.targetQuestionId !== existing.targetQuestionId ||
            !isDeepStrictEqual(original, record.payload)) throw new WorkspaceError('PROPOSAL_CONFLICT', '该建点提案编号已用于其他内容')
        return existing
      }
      this.#db
        .prepare(
          'INSERT INTO canvas_proposals(id, topic_id, status, created_at, doc) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET status = excluded.status, doc = excluded.doc',
        )
        .run(record.id, record.topicId, record.status, record.createdAt, JSON.stringify(record))
      this.emit('proposal-created', record.topicId, record.id)
      return record
    })
  }

  acceptProposal(proposalId: string, options: AcceptProposalOptions = {}): AcceptProposalResult {
    return this.transaction(() => {
      const existing = this.getProposal(proposalId)
      if (!existing) throw new WorkspaceError('PROPOSAL_NOT_FOUND', `未找到待确认提议 ${proposalId}`)
      if (existing.status !== 'pending') {
        throw new WorkspaceError('PROPOSAL_ALREADY_DECIDED', `提议 ${proposalId} 已处理 (${existing.status})`)
      }
      const p = existing.payload
      let question: ScientificQuestionNode | undefined
      let edge: QuestionTopologyEdge | undefined
      let link: ObjectQuestionLink | undefined

      if (existing.kind === 'create_question') {
        const chosenTier =
          options.focusTier ??
          (isQuestionFocusTier(p.focusTier) ? p.focusTier : 'active')
        question = this.upsertQuestion({
          ...(typeof p.id === 'string' ? { id: p.id } : {}),
          topicId: existing.topicId,
          code: typeof p.code === 'string' && p.code.trim() ? p.code : 'Q?',
          title: typeof p.title === 'string' && p.title.trim() ? p.title : existing.summary,
          focusTier: chosenTier,
          what: typeof p.what === 'string' ? p.what : existing.summary,
          why: typeof p.why === 'string' ? p.why : existing.rationale,
          how: typeof p.how === 'string' ? p.how : '',
          progress: typeof p.progress === 'string' ? p.progress : '已采纳，待启动验证',
        })
        const parentRef =
          typeof p.fromQuestionId === 'string' && p.fromQuestionId.trim()
            ? p.fromQuestionId.trim()
            : typeof p.fromQuestionCode === 'string' && p.fromQuestionCode.trim()
              ? p.fromQuestionCode.trim()
              : undefined
        if (parentRef && isQuestionRelationKind(p.relation)) {
          const parentQ = this.resolveQuestionRef(existing.topicId, parentRef)
          if (parentQ && parentQ.id !== question.id) {
            edge = this.upsertQuestionEdge({
              topicId: existing.topicId,
              fromQuestionId: parentQ.id,
              toQuestionId: question.id,
              relation: p.relation,
              ...(typeof p.edgeLabel === 'string'
                ? { label: p.edgeLabel }
                : typeof p.label === 'string'
                  ? { label: p.label }
                  : {}),
              rationale: existing.rationale,
            })
          }
        }
      } else if (existing.kind === 'revise_question') {
        const qRef = existing.targetQuestionId ?? (typeof p.questionId === 'string' ? p.questionId : '')
        const resolvedQ = this.resolveQuestionRef(existing.topicId, qRef)
        const qId = resolvedQ?.id ?? qRef
        const triggers = Array.isArray(p.triggeredBy) ? (p.triggeredBy as QuestionTriggerRef[]) : []
        question = this.reviseQuestionVersion({
          questionId: qId,
          ...(typeof p.title === 'string' ? { title: p.title } : {}),
          what: typeof p.what === 'string' ? p.what : existing.summary,
          why: typeof p.why === 'string' ? p.why : existing.rationale,
          how: typeof p.how === 'string' ? p.how : '',
          progress: typeof p.progress === 'string' ? p.progress : '',
          triggeredBy: triggers,
        })
        if (options.resolveStale === true) {
          const rows = this.#db
            .prepare('SELECT doc FROM object_question_links WHERE question_id = ? AND question_version < ?')
            .all(question.id, question.currentVersion)
          for (const row of rows) {
            const oldLink = JSON.parse(String(row.doc)) as ObjectQuestionLink
            this.resolveLinkForVersion(oldLink.id, question.currentVersion)
          }
        }
      } else if (existing.kind === 'link_questions') {
        edge = this.upsertQuestionEdge({
          topicId: existing.topicId,
          fromQuestionId: String(p.fromQuestionId ?? p.fromQuestionCode ?? ''),
          toQuestionId: String(p.toQuestionId ?? p.toQuestionCode ?? ''),
          relation: p.relation as QuestionRelationKind,
          ...(typeof p.label === 'string'
            ? { label: p.label }
            : typeof p.edgeLabel === 'string'
              ? { label: p.edgeLabel }
              : {}),
          rationale: existing.rationale,
        })
      } else if (existing.kind === 'attach_object') {
        // The canvas never creates objects: attach only links an Object that already exists.
        if (typeof p.objectId !== 'string' || !p.objectId.trim()) {
          throw new WorkspaceError('CANVAS_LINK_INVALID', 'attach_object 需要已存在的 objectId；新建对象请用 create_object 提议')
        }
        const qRef = existing.targetQuestionId ?? (typeof p.questionId === 'string' ? p.questionId : '')
        const resolvedQ = qRef ? this.resolveQuestionRef(existing.topicId, qRef) : undefined
        const qId = resolvedQ?.id ?? qRef
        if (!qId) throw new WorkspaceError('CANVAS_LINK_INVALID', 'attach_object 需要目标问题')
        link = this.linkObjectToQuestion({
          topicId: existing.topicId,
          objectId: p.objectId.trim(),
          questionId: qId,
          ...(typeof p.questionVersion === 'number' ? { questionVersion: p.questionVersion } : {}),
          relation: isObjectQuestionRelation(p.relation) ? p.relation : 'validates',
          ...(typeof p.linkSummary === 'string' ? { summary: p.linkSummary } : {}),
        })
      } else if (existing.kind === 'create_object') {
        throw new WorkspaceError('PROPOSAL_KIND_UNSUPPORTED', 'create_object 需经对象创建流程采纳（WerdenWorkspaceService.acceptCanvasProposal）')
      } else if (existing.kind === 'shelve_question') {
        const qRef = existing.targetQuestionId ?? (typeof p.questionId === 'string' ? p.questionId : '')
        const resolvedQ = this.resolveQuestionRef(existing.topicId, qRef)
        const qId = resolvedQ?.id ?? qRef
        question = this.setQuestionFocusTier(qId, 'shelved', existing.rationale)
      }

      const decided: CanvasGhostProposal = {
        ...existing,
        payload:
          existing.kind === 'create_question' && question
            ? { ...existing.payload, _acceptedQuestionId: question.id }
            : existing.payload,
        status: 'accepted',
        decidedAt: Date.now(),
      }
      this.#db
        .prepare('UPDATE canvas_proposals SET status = ?, doc = ? WHERE id = ?')
        .run(decided.status, JSON.stringify(decided), decided.id)
      this.emit('proposal-accepted', decided.topicId, decided.id)

      return {
        proposal: decided,
        ...(question ? { question } : {}),
        ...(edge ? { edge } : {}),
        ...(link ? { link } : {}),
      }
    })
  }

  /** Mark a proposal decided by a caller that completed its side effect (for example object creation). */
  completeProposal(proposalId: string, patch: Readonly<Record<string, unknown>> = {}): CanvasGhostProposal {
    return this.transaction(() => {
      const existing = this.getProposal(proposalId)
      if (!existing) throw new WorkspaceError('PROPOSAL_NOT_FOUND', `未找到待确认提议 ${proposalId}`)
      if (existing.status !== 'pending') {
        throw new WorkspaceError('PROPOSAL_ALREADY_DECIDED', `提议 ${proposalId} 已处理 (${existing.status})`)
      }
      const decided: CanvasGhostProposal = {
        ...existing,
        payload: { ...existing.payload, ...patch },
        status: 'accepted',
        decidedAt: Date.now(),
      }
      this.#db
        .prepare('UPDATE canvas_proposals SET status = ?, doc = ? WHERE id = ?')
        .run(decided.status, JSON.stringify(decided), decided.id)
      this.emit('proposal-accepted', decided.topicId, decided.id)
      return decided
    })
  }

  listPendingProposals(topicId: string): readonly CanvasGhostProposal[] {
    const rows = this.#db
      .prepare('SELECT doc FROM canvas_proposals WHERE topic_id = ? AND status = ? ORDER BY created_at ASC')
      .all(requireNonEmpty(topicId, 'PROPOSAL_INVALID', 'topicId'), 'pending')
    return rows.map(r => JSON.parse(String(r.doc)) as CanvasGhostProposal)
  }

  /**
   * Pending proposals in dependency-safe order:
   * 1) `create_question` (`horizon` -> `active` -> `spark` -> `shelved`, oldest first, honoring each proposal's focusTier)
   * 2) `link_questions` (all endpoints now exist and resolve by UUID, question code, or proposalId)
   * 3) `create_object`
   * 4) `attach_object`
   * 5) `revise_question` / `shelve_question`
   */
  pendingProposalsInOrder(topicId: string): readonly CanvasGhostProposal[] {
    const pending = [...this.listPendingProposals(topicId)]
    const kindRank = (kind: CanvasProposalKind): number =>
      kind === 'create_question'
        ? 0
        : kind === 'link_questions'
          ? 1
          : kind === 'create_object'
            ? 2
            : kind === 'attach_object'
              ? 3
              : 4
    const tierRank = (tier: unknown): number =>
      tier === 'horizon' ? 0 : tier === 'active' ? 1 : tier === 'spark' ? 2 : 3

    return pending.sort((a, b) => {
      const kr = kindRank(a.kind) - kindRank(b.kind)
      if (kr !== 0) return kr
      if (a.kind === 'create_question' && b.kind === 'create_question') {
        // Respect creation order first if a child references an earlier parent; otherwise horizon before active
        const aHasParent = typeof a.payload.fromQuestionId === 'string' || typeof a.payload.fromQuestionCode === 'string'
        const bHasParent = typeof b.payload.fromQuestionId === 'string' || typeof b.payload.fromQuestionCode === 'string'
        if (aHasParent !== bHasParent) return aHasParent ? 1 : -1
        const tr = tierRank(a.payload.focusTier) - tierRank(b.payload.focusTier)
        if (tr !== 0) return tr
      }
      return a.createdAt - b.createdAt
    })
  }

  /**
   * Accept every pending canvas-only proposal in dependency-safe order.
   * `create_object` needs the object store, so it is reported as skipped here.
   */
  acceptAllPendingProposals(topicId: string): AcceptAllProposalsResult {
    const accepted: AcceptProposalResult[] = []
    const skipped: { proposalId: string; reason: string }[] = []
    for (const prop of this.pendingProposalsInOrder(topicId)) {
      if (prop.kind === 'create_object') {
        skipped.push({ proposalId: prop.id, reason: 'create_object 需经对象创建流程采纳' })
        continue
      }
      try {
        accepted.push(this.acceptProposal(prop.id))
      } catch (err) {
        skipped.push({
          proposalId: prop.id,
          reason: err instanceof Error ? err.message : String(err),
        })
      }
    }
    return { accepted, skipped }
  }

  rejectProposal(proposalId: string): CanvasGhostProposal {
    return this.transaction(() => {
      const existing = this.getProposal(proposalId)
      if (!existing) throw new WorkspaceError('PROPOSAL_NOT_FOUND', `未找到待确认提议 ${proposalId}`)
      if (existing.status !== 'pending') {
        throw new WorkspaceError('PROPOSAL_ALREADY_DECIDED', `提议 ${proposalId} 已处理 (${existing.status})`)
      }
      const decided: CanvasGhostProposal = {
        ...existing,
        status: 'rejected',
        decidedAt: Date.now(),
      }
      this.#db
        .prepare('UPDATE canvas_proposals SET status = ?, doc = ? WHERE id = ?')
        .run(decided.status, JSON.stringify(decided), decided.id)
      this.emit('proposal-rejected', decided.topicId, decided.id)
      return decided
    })
  }

  /** The canvas's own records for a topic. Objects are projected separately by the workspace service. */
  snapshot(topicId?: string): QuestionCanvasGraph {
    const query = <T>(table: string, orderClause: string): T[] => {
      const rows = topicId
        ? this.#db.prepare(`SELECT doc FROM ${table} WHERE topic_id = ? ${orderClause}`).all(topicId)
        : this.#db.prepare(`SELECT doc FROM ${table} ${orderClause}`).all()
      return rows.map(r => JSON.parse(String(r.doc)) as T)
    }

    return {
      ...(topicId !== undefined ? { topicId } : {}),
      rules: this.getTopicRules(topicId),
      questions: query<ScientificQuestionNode>('question_nodes', 'ORDER BY rowid ASC'),
      questionEdges: query<QuestionTopologyEdge>('question_edges', 'ORDER BY created_at ASC'),
      objectLinks: query<ObjectQuestionLink>('object_question_links', 'ORDER BY created_at ASC'),
      proposals: query<CanvasGhostProposal>('canvas_proposals', 'ORDER BY created_at DESC'),
    }
  }
}
