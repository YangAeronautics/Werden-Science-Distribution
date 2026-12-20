import type { DatabaseSync } from 'node:sqlite'
import {
  baiduBaikeItemUrl,
  normalizeTermKey,
  type GlossarySourceType,
  type GlossaryTermRecord,
  type TableAbbreviation,
} from '@werden-science/dsh-contracts'
import { WorkspaceError } from './facts.ts'

export interface UpsertGlossaryInput {
  readonly canonicalTerm: string
  readonly aliases?: readonly string[] | undefined
  readonly zhShortTitle: string
  readonly zhExplanation: string
  readonly englishFullName?: string | undefined
  readonly formula?: string | undefined
  readonly sourceLabel?: string | undefined
  readonly sourceUrl?: string | undefined
  readonly sourceType: GlossarySourceType
  readonly baiduUrl?: string | undefined
  readonly sourcePaperId?: string | undefined
  readonly sourcePaperTitle?: string | undefined
}

function isAsciiBoundary(ch: string | undefined): boolean {
  if (ch === undefined || ch === '') return true
  return !/[A-Za-z0-9_-]/.test(ch)
}

export class SqlGlossaryStore {
  readonly #db: DatabaseSync

  constructor(
    db: DatabaseSync,
    private readonly transaction: <T>(body: () => T) => T,
  ) {
    this.#db = db
    db.exec(`
      CREATE TABLE IF NOT EXISTS glossary_terms (
        term_key TEXT PRIMARY KEY,
        canonical_term TEXT NOT NULL,
        search_text TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        doc TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS glossary_terms_updated ON glossary_terms(updated_at DESC);
    `)
  }

  upsert(input: UpsertGlossaryInput): GlossaryTermRecord {
    const canonical = input.canonicalTerm.trim()
    const key = normalizeTermKey(canonical)
    if (!key) {
      throw new WorkspaceError('GLOSSARY_TERM_INVALID', '词条名称不能为空')
    }
    const zhShortTitle = input.zhShortTitle.trim() || canonical
    const zhExplanation = input.zhExplanation.trim()
    if (!zhExplanation) {
      throw new WorkspaceError('GLOSSARY_TERM_INVALID', '词条中文解释不能为空')
    }
    return this.transaction(() => {
      const existing = this.get(key)
      const mergedAliases = [
        ...new Set(
          [...(existing?.aliases ?? []), ...(input.aliases ?? [])]
            .map(a => a.trim())
            .filter(a => a.length > 0 && normalizeTermKey(a) !== key),
        ),
      ]
      const updatedAt = Date.now()
      const englishFullName = input.englishFullName?.trim() || existing?.englishFullName
      const formula = input.formula?.trim() || existing?.formula
      const sourceLabel = input.sourceLabel?.trim() || existing?.sourceLabel
      const sourceUrl = input.sourceUrl?.trim() || existing?.sourceUrl
      const record: GlossaryTermRecord = {
        termKey: key,
        canonicalTerm: existing?.canonicalTerm ?? canonical,
        aliases: mergedAliases,
        zhShortTitle,
        zhExplanation,
        ...(englishFullName ? { englishFullName } : {}),
        ...(formula ? { formula } : {}),
        ...(sourceLabel ? { sourceLabel } : {}),
        ...(sourceUrl ? { sourceUrl } : {}),
        sourceType: input.sourceType,
        baiduUrl: input.baiduUrl?.trim() || existing?.baiduUrl || baiduBaikeItemUrl(canonical),
        ...(input.sourcePaperId ?? existing?.sourcePaperId
          ? { sourcePaperId: input.sourcePaperId ?? existing?.sourcePaperId }
          : {}),
        ...(input.sourcePaperTitle ?? existing?.sourcePaperTitle
          ? { sourcePaperTitle: input.sourcePaperTitle ?? existing?.sourcePaperTitle }
          : {}),
        updatedAt,
      }
      const searchText = [
        record.canonicalTerm,
        ...record.aliases,
        record.englishFullName ?? '',
        record.zhShortTitle,
        record.zhExplanation,
      ]
        .join(' ')
        .normalize('NFKC')
        .toLowerCase()
      this.#db
        .prepare(
          `INSERT INTO glossary_terms(term_key, canonical_term, search_text, updated_at, doc)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(term_key) DO UPDATE SET
             canonical_term = excluded.canonical_term,
             search_text = excluded.search_text,
             updated_at = excluded.updated_at,
             doc = excluded.doc`,
        )
        .run(key, record.canonicalTerm, searchText, updatedAt, JSON.stringify(record))
      return record
    })
  }

  upsertFromTableAbbreviations(
    abbreviations: readonly TableAbbreviation[],
    context: { readonly paperId?: string | undefined; readonly paperTitle?: string | undefined } = {},
  ): GlossaryTermRecord[] {
    return this.transaction(() => {
      const saved: GlossaryTermRecord[] = []
      for (const item of abbreviations) {
        const abbr = item.abbr.trim()
        const expEn = item.expansionEn.trim()
        if (abbr.length < 2 || !expEn) continue
        const existing = this.get(abbr)
        if (
          existing &&
          (existing.sourceType === 'baidu_baike' ||
            existing.sourceType === 'ai_global' ||
            existing.sourceType === 'user_manual')
        ) {
          saved.push(existing)
          continue
        }
        const zhTitle = item.expansionZh?.trim() || expEn
        saved.push(
          this.upsert({
            canonicalTerm: abbr,
            aliases: [expEn],
            englishFullName: expEn,
            zhShortTitle: zhTitle,
            zhExplanation: `${abbr} 全称为 ${expEn}${item.expansionZh ? `（${item.expansionZh}）` : ''}，提取自论文表格底部 Notes 缩写定义。`,
            sourceLabel: context.paperTitle ? `${context.paperTitle} · 表注` : '论文表格 Notes',
            sourceType: 'table_notes',
            baiduUrl: baiduBaikeItemUrl(expEn),
            ...(context.paperId !== undefined ? { sourcePaperId: context.paperId } : {}),
            ...(context.paperTitle !== undefined ? { sourcePaperTitle: context.paperTitle } : {}),
          }),
        )
      }
      return saved
    })
  }

  get(termOrKey: string): GlossaryTermRecord | undefined {
    const key = normalizeTermKey(termOrKey)
    if (!key) return undefined
    const row = this.#db.prepare('SELECT doc FROM glossary_terms WHERE term_key = ?').get(key)
    if (row) return JSON.parse(String(row.doc)) as GlossaryTermRecord
    const all = this.list(500)
    return all.find(t => t.aliases.some(a => normalizeTermKey(a) === key))
  }

  list(limit = 200): GlossaryTermRecord[] {
    const cap = Math.max(1, Math.min(500, Math.trunc(limit)))
    return this.#db
      .prepare('SELECT doc FROM glossary_terms ORDER BY updated_at DESC, term_key ASC LIMIT ?')
      .all(cap)
      .map(r => JSON.parse(String(r.doc)) as GlossaryTermRecord)
  }

  search(query: string, limit = 50): GlossaryTermRecord[] {
    const q = query.trim().normalize('NFKC').toLowerCase()
    if (!q) return this.list(limit)
    const cap = Math.max(1, Math.min(200, Math.trunc(limit)))
    return this.#db
      .prepare(
        'SELECT doc FROM glossary_terms WHERE instr(search_text, ?) > 0 ORDER BY updated_at DESC LIMIT ?',
      )
      .all(q, cap)
      .map(r => JSON.parse(String(r.doc)) as GlossaryTermRecord)
  }

  matchInText(text: string): GlossaryTermRecord[] {
    if (!text.trim()) return []
    const lower = text.toLowerCase()
    const terms = this.list(500)
    const matched = new Map<string, GlossaryTermRecord>()
    for (const term of terms) {
      const needles = [
        term.canonicalTerm,
        ...(term.englishFullName ? [term.englishFullName] : []),
        ...term.aliases,
      ].filter(s => s.trim().length >= 2)
      for (const needle of needles) {
        const clean = needle.trim().toLowerCase()
        let idx = lower.indexOf(clean)
        while (idx >= 0) {
          const ascii = /^[a-z0-9]/.test(clean)
          const prev = idx > 0 ? text[idx - 1] : undefined
          const next = text[idx + clean.length]
          if (!ascii || (isAsciiBoundary(prev) && isAsciiBoundary(next))) {
            matched.set(term.termKey, term)
            break
          }
          idx = lower.indexOf(clean, idx + 1)
        }
        if (matched.has(term.termKey)) break
      }
    }
    return [...matched.values()]
  }
}
