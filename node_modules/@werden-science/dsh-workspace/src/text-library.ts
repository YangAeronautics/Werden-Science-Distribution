import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import {
  isTextIntentTag,
  isTextSectionTag,
  validateTextTopicTags,
  type DraftSentenceProvenance,
  type ManuscriptDraftRecord,
  type PaperSentenceAnchor,
  type TextIntentTag,
  type TextMaterialEntry,
  type TextRecallQuery,
  type TextSectionTag,
} from '@werden-science/dsh-contracts'
import { WorkspaceError, type Document } from './facts.ts'
import type { SqlPaperCatalog } from './paper-catalog.ts'

export interface UpsertTextMaterialInput {
  readonly entryId?: string | undefined
  readonly sentenceId: string
  readonly originalText: string
  readonly zhTranslation: string
  readonly sectionTag: TextSectionTag
  readonly intentTag: TextIntentTag
  readonly topicTags: readonly string[]
}

export interface UpdateTextMaterialPatch {
  readonly sectionTag?: TextSectionTag | undefined
  readonly intentTag?: TextIntentTag | undefined
  readonly topicTags?: readonly string[] | undefined
  readonly zhTranslation?: string | undefined
}

export interface SaveManuscriptDraftInput {
  readonly draftId: string
  readonly topicId?: string | undefined
  readonly title: string
  readonly content: string
  readonly sentenceProvenance?: readonly DraftSentenceProvenance[] | undefined
}

function normalizeMatchText(text: string): string {
  return text.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase()
}

function buildFtsTerms(entry: TextMaterialEntry, paperTitle?: string): string {
  return [
    entry.originalText,
    entry.zhTranslation,
    entry.sectionTag,
    entry.intentTag,
    ...entry.topicTags,
    paperTitle ?? '',
  ]
    .filter(Boolean)
    .join(' ')
    .normalize('NFKC')
    .toLowerCase()
}

export class SqlTextLibraryStore {
  readonly #db: DatabaseSync

  constructor(
    db: DatabaseSync,
    private readonly transaction: <T>(body: () => T) => T,
    private readonly papers: SqlPaperCatalog,
    private readonly emitEvent?: (type: string, payload: Document) => void,
  ) {
    this.#db = db
    db.exec(`
      CREATE TABLE IF NOT EXISTS paper_sentences (
        sentence_id TEXT PRIMARY KEY,
        paper_id TEXT NOT NULL REFERENCES paper(id),
        parse_id TEXT NOT NULL REFERENCES parse_runs(id),
        block_id TEXT NOT NULL,
        page INTEGER,
        char_start INTEGER NOT NULL,
        char_end INTEGER NOT NULL,
        document_checksum TEXT NOT NULL,
        doc TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS paper_sentences_lookup ON paper_sentences(paper_id, parse_id, char_start);
      CREATE TABLE IF NOT EXISTS text_materials (
        entry_id TEXT PRIMARY KEY,
        paper_id TEXT NOT NULL REFERENCES paper(id),
        parse_id TEXT NOT NULL,
        sentence_id TEXT NOT NULL,
        section_tag TEXT NOT NULL,
        intent_tag TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        doc TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS text_materials_paper ON text_materials(paper_id, updated_at DESC);
      CREATE VIRTUAL TABLE IF NOT EXISTS text_materials_fts USING fts5(entry_id UNINDEXED, terms, tokenize='trigram');
      CREATE TABLE IF NOT EXISTS manuscript_drafts (
        draft_id TEXT PRIMARY KEY,
        topic_id TEXT,
        title TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        doc TEXT NOT NULL
      );
    `)
  }

  private hydrate(raw: TextMaterialEntry): TextMaterialEntry {
    const paper = this.papers.get(raw.paperId)
    if (!paper) return raw
    return {
      ...raw,
      paperTitle: paper.title,
      ...(paper.year !== null ? { year: paper.year } : {}),
    }
  }

  private writeFts(entry: TextMaterialEntry): void {
    const paperTitle = this.papers.get(entry.paperId)?.title
    this.#db.prepare('DELETE FROM text_materials_fts WHERE entry_id = ?').run(entry.entryId)
    this.#db.prepare('INSERT INTO text_materials_fts(entry_id, terms) VALUES (?, ?)').run(
      entry.entryId,
      buildFtsTerms(entry, paperTitle),
    )
  }

  saveSentences(parseId: string, documentChecksum: string, sentences: readonly PaperSentenceAnchor[]): PaperSentenceAnchor[] {
    const pid = parseId.trim()
    const checksum = documentChecksum.trim()
    if (!pid || !checksum) {
      throw new WorkspaceError('TEXT_SENTENCE_INVALID', 'parseId 与 documentChecksum 不能为空')
    }
    return this.transaction(() => {
      const runRow = this.#db.prepare('SELECT paper FROM parse_runs WHERE id = ?').get(pid)
      if (!runRow) {
        throw new WorkspaceError('TEXT_PARSE_NOT_FOUND', `未找到解析记录：${pid}`)
      }
      const paperId = String(runRow.paper)
      for (const s of sentences) {
        if (s.parseId !== pid || s.paperId !== paperId || s.documentChecksum !== checksum) {
          throw new WorkspaceError('TEXT_SENTENCE_INVALID', `句级锚点 ${s.sentenceId} 与解析归属或校验和不一致`)
        }
        if (!s.sentenceId.trim() || !s.blockId.trim() || typeof s.originalText !== 'string' || s.originalText.length === 0) {
          throw new WorkspaceError('TEXT_SENTENCE_INVALID', '句级锚点缺少标识或原文内容')
        }
        if (!Number.isSafeInteger(s.charStart) || !Number.isSafeInteger(s.charEnd) || s.charStart < 0 || s.charStart >= s.charEnd) {
          throw new WorkspaceError('TEXT_SENTENCE_INVALID', `句级锚点偏移无效：[${s.charStart}, ${s.charEnd})`)
        }
        if (s.page !== null && (!Number.isSafeInteger(s.page) || s.page < 1)) {
          throw new WorkspaceError('TEXT_SENTENCE_INVALID', `句级锚点页码无效：${String(s.page)}`)
        }
        if (s.rects !== null && (!Array.isArray(s.rects) || !s.rects.every(r => Array.isArray(r) && r.length === 4 && r.every(Number.isFinite)))) {
          throw new WorkspaceError('TEXT_SENTENCE_INVALID', '句级锚点坐标框格式无效')
        }
      }

      const existing = this.listSentences(pid)
      if (existing.length > 0 && existing[0]!.documentChecksum !== checksum) {
        throw new WorkspaceError('VERSION_CONFLICT', `解析版本 ${pid} 的句级校验和不可覆盖`)
      }

      const stmt = this.#db.prepare(
        `INSERT OR IGNORE INTO paper_sentences(
          sentence_id, paper_id, parse_id, block_id, page, char_start, char_end, document_checksum, doc
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      for (const s of sentences) {
        stmt.run(s.sentenceId, s.paperId, s.parseId, s.blockId, s.page, s.charStart, s.charEnd, s.documentChecksum, JSON.stringify(s))
      }
      return this.listSentences(pid)
    })
  }

  listSentences(parseId: string): PaperSentenceAnchor[] {
    return this.#db
      .prepare('SELECT doc FROM paper_sentences WHERE parse_id = ? ORDER BY char_start ASC, sentence_id ASC')
      .all(parseId)
      .map(r => JSON.parse(String(r.doc)) as PaperSentenceAnchor)
  }

  listSentencesForPaper(paperId: string): PaperSentenceAnchor[] {
    return this.#db
      .prepare(
        `SELECT ps.doc FROM paper_sentences ps
         WHERE ps.paper_id = ?
           AND ps.parse_id = (
             SELECT pr.id FROM parse_runs pr
             WHERE pr.paper = ?
               AND EXISTS (SELECT 1 FROM paper_sentences ps2 WHERE ps2.parse_id = pr.id)
             ORDER BY pr.rowid DESC LIMIT 1
           )
         ORDER BY ps.char_start ASC, ps.sentence_id ASC`,
      )
      .all(paperId, paperId)
      .map(r => JSON.parse(String(r.doc)) as PaperSentenceAnchor)
  }

  getSentence(sentenceId: string): PaperSentenceAnchor | undefined {
    const row = this.#db.prepare('SELECT doc FROM paper_sentences WHERE sentence_id = ?').get(sentenceId)
    return row ? (JSON.parse(String(row.doc)) as PaperSentenceAnchor) : undefined
  }

  /**
   * Keep `material_sources.active_parse_id` aligned with a valid `parse_runs` row so standalone
   * parses and deriving runs never leave `active_parse_id` null or stale.
   */
  syncActiveParseId(paperId: string, parseId: string, expectedSha256?: string): boolean {
    const pid = paperId.trim()
    const runId = parseId.trim()
    if (!pid || !runId) return false
    return this.transaction(() => {
      const hasTable = this.#db
        .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'material_sources'")
        .get()
      if (!hasTable) return false
      const runRow = this.#db
        .prepare('SELECT id FROM parse_runs WHERE id = ? AND paper = ?')
        .get(runId, pid)
      if (!runRow) return false
      const sourceRow = this.#db
        .prepare('SELECT blob_sha256, active_parse_id FROM material_sources WHERE source_id = ?')
        .get(pid) as { blob_sha256?: string; active_parse_id?: string | null } | undefined
      if (!sourceRow) return false
      if (
        expectedSha256 &&
        String(sourceRow.blob_sha256 ?? '').toLowerCase() !== expectedSha256.trim().toLowerCase()
      ) {
        return false
      }
      if (sourceRow.active_parse_id === runId) return true
      this.#db
        .prepare('UPDATE material_sources SET active_parse_id = ?, updated_at = ? WHERE source_id = ?')
        .run(runId, Date.now(), pid)
      return true
    })
  }

  /**
   * List all recorded parses matching `(paperId, sha256)`, prioritizing `layout` (e.g. `mineru-precise`)
   * parses before text-only fallbacks and ordering newest first within each tier.
   */
  listParsesForSource(
    paperId: string,
    sha256: string,
  ): { readonly parseId: string; readonly extractor: string; readonly quality: string; readonly parseReason?: string }[] {
    const sha = sha256.trim().toLowerCase()
    if (!paperId.trim() || !sha) return []
    const rows = this.#db
      .prepare(
        `SELECT p.id, p.quality, m.extractor, m.parse_reason
         FROM parse_source_metadata m
         JOIN parse_runs p ON p.id = m.parse
         WHERE p.paper = ? AND lower(m.source_sha256) = ?
         ORDER BY CASE WHEN p.quality = 'layout' THEN 0 ELSE 1 END ASC, p.rowid DESC`,
      )
      .all(paperId, sha)
    return rows.map(row => ({
      parseId: String(row.id),
      extractor: String(row.extractor),
      quality: String(row.quality),
      ...(typeof row.parse_reason === 'string' && row.parse_reason ? { parseReason: row.parse_reason } : {}),
    }))
  }

  upsertCuratedEntries(
    paperId: string,
    parseId: string,
    entries: readonly UpsertTextMaterialInput[],
  ): TextMaterialEntry[] {
    return this.transaction(() => {
      const runRow = this.#db.prepare('SELECT id FROM parse_runs WHERE id = ? AND paper = ?').get(parseId, paperId)
      if (!runRow) {
        throw new WorkspaceError('TEXT_PARSE_NOT_FOUND', `未找到论文 ${paperId} 的解析记录 ${parseId}`)
      }
      const sentences = this.listSentences(parseId)
      const bySentenceId = new Map(sentences.map(s => [s.sentenceId, s]))
      const existingRows = this.#db
        .prepare('SELECT doc FROM text_materials WHERE paper_id = ?')
        .all(paperId)
        .map(r => JSON.parse(String(r.doc)) as TextMaterialEntry)
      const existingBySentence = new Map(existingRows.map(e => [e.sentenceId, e]))
      const existingById = new Map(existingRows.map(e => [e.entryId, e]))

      const now = Date.now()
      const saved: TextMaterialEntry[] = []
      const upsertStmt = this.#db.prepare(
        `INSERT INTO text_materials(entry_id, paper_id, parse_id, sentence_id, section_tag, intent_tag, updated_at, doc)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(entry_id) DO UPDATE SET
           parse_id = excluded.parse_id,
           sentence_id = excluded.sentence_id,
           section_tag = excluded.section_tag,
           intent_tag = excluded.intent_tag,
           updated_at = excluded.updated_at,
           doc = excluded.doc`,
      )

      for (const input of entries) {
        const sentence = bySentenceId.get(input.sentenceId)
        if (!sentence) {
          throw new WorkspaceError('TEXT_SENTENCE_NOT_FOUND', `未找到句级锚点：${input.sentenceId}`)
        }
        if (input.originalText !== sentence.originalText) {
          throw new WorkspaceError('TEXT_QUOTE_MISMATCH', '原句必须与原文句级锚点逐字一致，禁止改写')
        }
        if (!isTextSectionTag(input.sectionTag)) {
          throw new WorkspaceError('TEXT_TAG_INVALID', `无效的章节标签：${String(input.sectionTag)}`)
        }
        if (!isTextIntentTag(input.intentTag)) {
          throw new WorkspaceError('TEXT_TAG_INVALID', `无效的写作意图标签：${String(input.intentTag)}`)
        }
        const topicValidation = validateTextTopicTags(input.topicTags)
        if (!topicValidation.ok) {
          throw new WorkspaceError(topicValidation.code, topicValidation.message)
        }
        const zhTranslation = input.zhTranslation.trim()
        if (!zhTranslation) {
          throw new WorkspaceError('TEXT_TRANSLATION_REQUIRED', '中文翻译不能为空')
        }

        const prev = (input.entryId ? existingById.get(input.entryId) : undefined) ?? existingBySentence.get(sentence.sentenceId)
        const entryId = input.entryId?.trim() || prev?.entryId || randomUUID()
        const entry: TextMaterialEntry = {
          entryId,
          paperId,
          parseId,
          sentenceId: sentence.sentenceId,
          documentChecksum: sentence.documentChecksum,
          originalText: sentence.originalText,
          zhTranslation,
          sectionTag: input.sectionTag,
          intentTag: input.intentTag,
          topicTags: topicValidation.tags,
          page: sentence.page,
          rects: sentence.rects,
          provenanceStatus: 'live',
          createdAt: prev?.createdAt ?? now,
          updatedAt: now,
        }
        upsertStmt.run(entry.entryId, entry.paperId, entry.parseId, entry.sentenceId, entry.sectionTag, entry.intentTag, entry.updatedAt, JSON.stringify(entry))
        this.writeFts(entry)
        saved.push(this.hydrate(entry))
      }

      if (saved.length > 0) {
        this.emitEvent?.('text-materials-curated', { paperId, parseId, count: saved.length })
      }
      return saved
    })
  }

  updateEntry(entryId: string, patch: UpdateTextMaterialPatch): TextMaterialEntry {
    return this.transaction(() => {
      const row = this.#db.prepare('SELECT doc FROM text_materials WHERE entry_id = ?').get(entryId)
      if (!row) throw new WorkspaceError('TEXT_MATERIAL_NOT_FOUND', `未找到文字素材：${entryId}`)
      const prev = JSON.parse(String(row.doc)) as TextMaterialEntry
      if (patch.sectionTag !== undefined && !isTextSectionTag(patch.sectionTag)) {
        throw new WorkspaceError('TEXT_TAG_INVALID', `无效的章节标签：${String(patch.sectionTag)}`)
      }
      if (patch.intentTag !== undefined && !isTextIntentTag(patch.intentTag)) {
        throw new WorkspaceError('TEXT_TAG_INVALID', `无效的写作意图标签：${String(patch.intentTag)}`)
      }
      let nextTopicTags = prev.topicTags
      if (patch.topicTags !== undefined) {
        const res = validateTextTopicTags(patch.topicTags)
        if (!res.ok) throw new WorkspaceError(res.code, res.message)
        nextTopicTags = res.tags
      }
      let nextZh = prev.zhTranslation
      if (patch.zhTranslation !== undefined) {
        const trimmed = patch.zhTranslation.trim()
        if (!trimmed) throw new WorkspaceError('TEXT_TRANSLATION_REQUIRED', '中文翻译不能为空')
        nextZh = trimmed
      }
      const next: TextMaterialEntry = {
        ...prev,
        ...(patch.sectionTag !== undefined ? { sectionTag: patch.sectionTag } : {}),
        ...(patch.intentTag !== undefined ? { intentTag: patch.intentTag } : {}),
        topicTags: nextTopicTags,
        zhTranslation: nextZh,
        updatedAt: Date.now(),
      }
      this.#db
        .prepare('UPDATE text_materials SET section_tag = ?, intent_tag = ?, updated_at = ?, doc = ? WHERE entry_id = ?')
        .run(next.sectionTag, next.intentTag, next.updatedAt, JSON.stringify(next), entryId)
      this.writeFts(next)
      this.emitEvent?.('text-material-updated', { entryId })
      return this.hydrate(next)
    })
  }

  getEntry(entryId: string): TextMaterialEntry | undefined {
    const row = this.#db.prepare('SELECT doc FROM text_materials WHERE entry_id = ?').get(entryId)
    return row ? this.hydrate(JSON.parse(String(row.doc)) as TextMaterialEntry) : undefined
  }

  listForPaper(paperId: string, parseId?: string): TextMaterialEntry[] {
    const rows = parseId
      ? this.#db.prepare('SELECT doc FROM text_materials WHERE paper_id = ? AND parse_id = ? ORDER BY updated_at DESC').all(paperId, parseId)
      : this.#db.prepare('SELECT doc FROM text_materials WHERE paper_id = ? ORDER BY updated_at DESC').all(paperId)
    return rows.map(r => this.hydrate(JSON.parse(String(r.doc)) as TextMaterialEntry))
  }

  reanchorAfterParse(
    paperId: string,
    newParseId: string,
  ): { readonly reanchored: number; readonly stale: number; readonly entries: readonly TextMaterialEntry[] } {
    return this.transaction(() => {
      const newSentences = this.listSentences(newParseId)
      const priorRows = this.#db
        .prepare('SELECT doc FROM text_materials WHERE paper_id = ? ORDER BY updated_at ASC, entry_id ASC')
        .all(paperId)
        .map(r => JSON.parse(String(r.doc)) as TextMaterialEntry)
      if (priorRows.length === 0) {
        return { reanchored: 0, stale: 0, entries: [] }
      }

      const byNorm = new Map<string, PaperSentenceAnchor[]>()
      for (const s of newSentences) {
        const key = normalizeMatchText(s.originalText)
        const bucket = byNorm.get(key)
        if (bucket) bucket.push(s)
        else byNorm.set(key, [s])
      }

      const oldCharStartOf = (entry: TextMaterialEntry): number => {
        const oldAnchor = this.getSentence(entry.sentenceId)
        return oldAnchor?.charStart ?? 0
      }

      const usedSentenceIds = new Set<string>()
      const sortedPrior = [...priorRows].sort(
        (a, b) => oldCharStartOf(a) - oldCharStartOf(b) || a.entryId.localeCompare(b.entryId),
      )

      const now = Date.now()
      let reanchored = 0
      let stale = 0
      const updatedEntries: TextMaterialEntry[] = []
      const updateStmt = this.#db.prepare(
        'UPDATE text_materials SET parse_id = ?, sentence_id = ?, updated_at = ?, doc = ? WHERE entry_id = ?',
      )

      for (const prev of sortedPrior) {
        const candidates = byNorm.get(normalizeMatchText(prev.originalText)) ?? []
        const prevCharStart = oldCharStartOf(prev)
        const ranked = [...candidates].sort((a, b) => {
          const aUsed = usedSentenceIds.has(a.sentenceId) ? 1 : 0
          const bUsed = usedSentenceIds.has(b.sentenceId) ? 1 : 0
          if (aUsed !== bUsed) return aUsed - bUsed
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
          usedSentenceIds.add(match.sentenceId)
          reanchored += 1
          const next: TextMaterialEntry = {
            ...prev,
            parseId: match.parseId,
            sentenceId: match.sentenceId,
            documentChecksum: match.documentChecksum,
            originalText: match.originalText,
            page: match.page,
            rects: match.rects,
            provenanceStatus: 'live',
            updatedAt: now,
          }
          updateStmt.run(next.parseId, next.sentenceId, next.updatedAt, JSON.stringify(next), next.entryId)
          this.writeFts(next)
          updatedEntries.push(this.hydrate(next))
        } else {
          stale += 1
          const next: TextMaterialEntry = { ...prev, provenanceStatus: 'stale', updatedAt: now }
          updateStmt.run(next.parseId, next.sentenceId, next.updatedAt, JSON.stringify(next), next.entryId)
          updatedEntries.push(this.hydrate(next))
        }
      }
      return { reanchored, stale, entries: updatedEntries }
    })
  }

  recall(query: TextRecallQuery = {}): TextMaterialEntry[] {
    const cap = Math.max(1, Math.min(200, Math.trunc(query.limit ?? 50)))
    return this.listForRetrieval(query).slice(0, cap)
  }

  /** Total curated sentence rows, for the honest index counters in the settings panel. */
  count(): number { const row = this.#db.prepare('SELECT COUNT(*) AS n FROM text_materials').get(); return Number(row?.n ?? 0) }

  listForRetrieval(query: Omit<TextRecallQuery, 'limit'>): TextMaterialEntry[] {
    const q = query.query?.trim().normalize('NFKC').toLowerCase() ?? ''
    const rawRows = q
      ? (() => {
          const fts = [...q].length >= 3
          const predicate = fts ? 'text_materials_fts MATCH ?' : 'instr(terms, ?) > 0'
          const param = fts ? `"${q.replaceAll('"', '""')}"` : q
          return this.#db
            .prepare(
              `SELECT tm.doc FROM text_materials_fts fts
               JOIN text_materials tm ON tm.entry_id = fts.entry_id
               WHERE ${predicate}
               ORDER BY ${fts ? 'rank,' : ''} tm.updated_at DESC`,
            )
            .all(param)
        })()
      : this.#db.prepare('SELECT doc FROM text_materials ORDER BY updated_at DESC').all()

    const singleTag = query.topicTag?.trim().normalize('NFKC').toLowerCase()
    const multiTags = (query.topicTags ?? [])
      .map(t => t.trim().normalize('NFKC').toLowerCase())
      .filter(Boolean)

    const filtered: { readonly entry: TextMaterialEntry; readonly overlap: number }[] = []
    for (const row of rawRows) {
      const entry = this.hydrate(JSON.parse(String(row.doc)) as TextMaterialEntry)
      if (query.paperId && entry.paperId !== query.paperId) continue
      if (query.topicId) {
        const paper = this.papers.get(entry.paperId)
        if (!paper || !paper.topicIds.includes(query.topicId)) continue
      }
      if (query.sectionTag && query.sectionTag !== 'all' && entry.sectionTag !== query.sectionTag) continue
      if (query.intentTag && query.intentTag !== 'all' && entry.intentTag !== query.intentTag) continue
      if (query.provenanceStatus && query.provenanceStatus !== 'all' && entry.provenanceStatus !== query.provenanceStatus) continue

      const entryTags = entry.topicTags.map(t => t.normalize('NFKC').toLowerCase())
      if (singleTag && !entryTags.includes(singleTag)) continue

      let overlap = 0
      if (multiTags.length > 0) {
        overlap = multiTags.filter(t => entryTags.includes(t)).length
        if (overlap === 0) continue
      }
      filtered.push({ entry, overlap })
    }

    if (multiTags.length > 0) {
      filtered.sort((a, b) => b.overlap - a.overlap || b.entry.updatedAt - a.entry.updatedAt)
    }
    return filtered.map(item => item.entry)
  }

  saveDraft(input: SaveManuscriptDraftInput): ManuscriptDraftRecord {
    const draftId = input.draftId.trim()
    if (!draftId) throw new WorkspaceError('DRAFT_INVALID', 'draftId 不能为空')
    return this.transaction(() => {
      const title = input.title.trim() || '未命名文稿'
      const record: ManuscriptDraftRecord = {
        draftId,
        ...(input.topicId?.trim() ? { topicId: input.topicId.trim() } : {}),
        title,
        content: input.content,
        ...(input.sentenceProvenance !== undefined ? { sentenceProvenance: input.sentenceProvenance } : {}),
        updatedAt: Date.now(),
      }
      this.#db
        .prepare(
          `INSERT INTO manuscript_drafts(draft_id, topic_id, title, updated_at, doc)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(draft_id) DO UPDATE SET
             topic_id = excluded.topic_id,
             title = excluded.title,
             updated_at = excluded.updated_at,
             doc = excluded.doc`,
        )
        .run(record.draftId, record.topicId ?? null, record.title, record.updatedAt, JSON.stringify(record))
      this.emitEvent?.('manuscript-draft-saved', { draftId: record.draftId })
      return record
    })
  }

  getDraft(draftId: string): ManuscriptDraftRecord | undefined {
    const row = this.#db.prepare('SELECT doc FROM manuscript_drafts WHERE draft_id = ?').get(draftId)
    return row ? (JSON.parse(String(row.doc)) as ManuscriptDraftRecord) : undefined
  }

  listDrafts(topicId?: string, limit = 50): ManuscriptDraftRecord[] {
    const cap = Math.max(1, Math.min(200, Math.trunc(limit)))
    const rows = topicId
      ? this.#db.prepare('SELECT doc FROM manuscript_drafts WHERE topic_id = ? ORDER BY updated_at DESC LIMIT ?').all(topicId, cap)
      : this.#db.prepare('SELECT doc FROM manuscript_drafts ORDER BY updated_at DESC LIMIT ?').all(cap)
    return rows.map(r => JSON.parse(String(r.doc)) as ManuscriptDraftRecord)
  }
}
