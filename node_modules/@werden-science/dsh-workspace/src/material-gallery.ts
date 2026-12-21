import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import {
  isFigureAnalysisState,
  isFigurePurposeL1,
  isFigurePurposeStatus,
  isFigurePurposeTag,
  isFigureTaxonomy,
  isMigrationStatus,
  isPaperCategory,
  matchesPublishedYmRange,
  type CustomPurposeTagRecord,
  type DeepExplanation,
  type FigureAnalysisCandidate,
  type FigureAnalysisHistoryEntry,
  type FigureAnalysisSourceRef,
  type FigureAnalysisState,
  type FigureMaterialPatch,
  type FigureMaterialRecord,
  type FigurePurposeL1,
  type FigurePurposeStatus,
  type FigurePurposeTag,
  type FigureTaxonomy,
  type MaterialListQuery,
  type MigrationStatus,
  type OcrBlock,
  type PaperCategory,
  type PaperFigureDialogueRecord,
  type PaperFigureDialogueTurn,
  type QaInsight,
  type StructuredTranslation,
  type TableNotes,
} from '@werden-science/dsh-contracts'
import { WorkspaceError, type Document } from './facts.ts'
import type { SqlPaperCatalog } from './paper-catalog.ts'

export interface UpsertParsedFigureInput {
  readonly materialId: string
  readonly anchorId: string
  readonly paperId: string
  readonly parseId: string
  readonly kind: 'figure' | 'table' | 'method'
  readonly title: string
  readonly caption: string
  readonly captionZh?: string | undefined
  readonly summaryTagZh: string
  readonly summaryTitleZh?: string | undefined
  readonly paperType: PaperCategory
  readonly figureTaxonomy: FigureTaxonomy
  readonly page?: number | null | undefined
  readonly bbox?: readonly number[] | null | undefined
  readonly imageName?: string | undefined
  readonly aspect?: 'tall' | 'wide' | 'square' | 'medium' | undefined
  readonly ocrBlocks?: readonly OcrBlock[] | undefined
  readonly structuredTranslation?: StructuredTranslation | undefined
  readonly tableNotes?: TableNotes | undefined
  readonly deepExplanation?: DeepExplanation | undefined
  readonly domainOverrides?: readonly string[] | undefined
  readonly purposePrimary?: FigurePurposeTag | undefined
  readonly purposeSecondary?: readonly FigurePurposeTag[] | undefined
  readonly purposeStatus?: FigurePurposeStatus | undefined
  readonly analysisState?: FigureAnalysisState | undefined
  readonly analysisModel?: string | undefined
  readonly analysisSources?: readonly FigureAnalysisSourceRef[] | undefined
  readonly migrationStatus?: MigrationStatus | undefined
}

export interface AdoptAnalysisCandidateInput {
  readonly adoptAll?: boolean | undefined
  readonly adoptSummary?: boolean | undefined
  readonly adoptParagraphIndices?: readonly number[] | undefined
  readonly adoptTakeaways?: boolean | undefined
  readonly adoptMetrics?: boolean | undefined
  readonly adoptTitle?: boolean | undefined
  readonly adoptPurpose?: boolean | undefined
  readonly dismissCandidate?: boolean | undefined
}

export interface AppendPaperDialogueTurnInput {
  readonly role: 'user' | 'assistant'
  readonly content: string
  readonly materialId?: string | undefined
  readonly figureLabel?: string | undefined
  readonly model?: string | undefined
  readonly speculative?: boolean | undefined
}

const OVERVIEW_SET: ReadonlySet<FigureTaxonomy> = new Set([
  'architecture',
  'evolution_timeline',
  'taxonomy_tree',
  'hardware_setup',
])

const BENCHMARK_SET: ReadonlySet<FigureTaxonomy> = new Set([
  'result_table',
  'benchmark_bar',
  'ablation_curve',
  'qualitative',
])

const V3_FIGURE_COLUMNS: readonly (readonly [string, string])[] = [
  ['domain_overrides_json', 'TEXT'],
  ['domains_locked', 'INTEGER NOT NULL DEFAULT 0'],
  ['purpose_primary_json', 'TEXT'],
  ['purpose_secondary_json', 'TEXT'],
  ['purpose_status', "TEXT NOT NULL DEFAULT 'pending'"],
  ['purpose_locked', 'INTEGER NOT NULL DEFAULT 0'],
  ['summary_locked', 'INTEGER NOT NULL DEFAULT 0'],
  ['analysis_candidate_json', 'TEXT'],
  ['analysis_state', "TEXT NOT NULL DEFAULT 'idle'"],
  ['analysis_model', 'TEXT'],
  ['analysis_sources_json', 'TEXT'],
  ['migration_status', "TEXT NOT NULL DEFAULT 'legacy_pending'"],
]

function normalizeDomains(domains: readonly string[]): string[] {
  return [...new Set(domains.map(d => d.trim()).filter(Boolean))]
}

function sanitizePurposeTag(tag: FigurePurposeTag): FigurePurposeTag {
  return { l1: tag.l1, l2: tag.l2.trim() }
}

function dedupePurposeTags(tags: readonly FigurePurposeTag[]): FigurePurposeTag[] {
  const seen = new Set<string>()
  const out: FigurePurposeTag[] = []
  for (const tag of tags) {
    const clean = sanitizePurposeTag(tag)
    const key = `${clean.l1}::${clean.l2}`
    if (!seen.has(key)) {
      seen.add(key)
      out.push(clean)
    }
  }
  return out
}

function splitParagraphs(text: string): string[] {
  return text
    .split(/\r?\n\s*\r?\n/u)
    .map(p => p.trim())
    .filter(Boolean)
}

export class SqlMaterialGalleryStore {
  readonly #db: DatabaseSync

  constructor(
    db: DatabaseSync,
    private readonly transaction: <T>(body: () => T) => T,
    private readonly papers: SqlPaperCatalog,
    private readonly emitEvent?: (type: string, payload: Document) => void,
  ) {
    this.#db = db
    db.exec(`
      CREATE TABLE IF NOT EXISTS figure_assets (
        material_id TEXT PRIMARY KEY REFERENCES materials(id),
        paper_id TEXT NOT NULL REFERENCES paper(id),
        parse_id TEXT NOT NULL REFERENCES parse_runs(id),
        updated_at INTEGER NOT NULL,
        doc TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS figure_assets_paper ON figure_assets(paper_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS figure_assets_updated ON figure_assets(updated_at DESC);
      CREATE TABLE IF NOT EXISTS custom_purpose_tags (
        tag_id TEXT PRIMARY KEY,
        l1 TEXT NOT NULL,
        l2 TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        UNIQUE(l1, l2)
      );
      CREATE INDEX IF NOT EXISTS custom_purpose_tags_l1 ON custom_purpose_tags(l1, created_at DESC);
      CREATE TABLE IF NOT EXISTS figure_analysis_history (
        history_id TEXT PRIMARY KEY,
        material_id TEXT NOT NULL REFERENCES figure_assets(material_id) ON DELETE CASCADE,
        reason TEXT NOT NULL,
        model TEXT,
        created_at INTEGER NOT NULL,
        doc TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS figure_analysis_history_mat ON figure_analysis_history(material_id, created_at DESC);
      CREATE TABLE IF NOT EXISTS paper_figure_dialogues (
        paper_id TEXT PRIMARY KEY REFERENCES paper(id) ON DELETE CASCADE,
        updated_at INTEGER NOT NULL,
        doc TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS paper_figure_dialogues_updated ON paper_figure_dialogues(updated_at DESC);
    `)
    const existingCols = new Set(
      (db.prepare('SELECT name FROM pragma_table_info(?)').all('figure_assets') as { name: string }[]).map(
        r => String(r.name),
      ),
    )
    for (const [col, def] of V3_FIGURE_COLUMNS) {
      if (!existingCols.has(col)) {
        db.exec(`ALTER TABLE figure_assets ADD COLUMN ${col} ${def}`)
      }
    }
    db.exec('CREATE INDEX IF NOT EXISTS figure_assets_migration ON figure_assets(migration_status)')
  }

  private writeRecordRow(record: FigureMaterialRecord): void {
    this.#db
      .prepare(
        `INSERT INTO figure_assets (
           material_id, paper_id, parse_id, updated_at, doc,
           domain_overrides_json, domains_locked, purpose_primary_json, purpose_secondary_json,
           purpose_status, purpose_locked, summary_locked, analysis_candidate_json,
           analysis_state, analysis_model, analysis_sources_json, migration_status
         )
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(material_id) DO UPDATE SET
           paper_id = excluded.paper_id,
           parse_id = excluded.parse_id,
           updated_at = excluded.updated_at,
           doc = excluded.doc,
           domain_overrides_json = excluded.domain_overrides_json,
           domains_locked = excluded.domains_locked,
           purpose_primary_json = excluded.purpose_primary_json,
           purpose_secondary_json = excluded.purpose_secondary_json,
           purpose_status = excluded.purpose_status,
           purpose_locked = excluded.purpose_locked,
           summary_locked = excluded.summary_locked,
           analysis_candidate_json = excluded.analysis_candidate_json,
           analysis_state = excluded.analysis_state,
           analysis_model = excluded.analysis_model,
           analysis_sources_json = excluded.analysis_sources_json,
           migration_status = excluded.migration_status`,
      )
      .run(
        record.materialId,
        record.paperId,
        record.parseId,
        record.updatedAt,
        JSON.stringify(record),
        record.domainOverrides !== undefined ? JSON.stringify(record.domainOverrides) : null,
        record.domainsLocked ? 1 : 0,
        record.purposePrimary !== undefined ? JSON.stringify(record.purposePrimary) : null,
        record.purposeSecondary !== undefined ? JSON.stringify(record.purposeSecondary) : null,
        record.purposeStatus ?? 'pending',
        record.purposeLocked ? 1 : 0,
        record.summaryLocked ? 1 : 0,
        record.analysisCandidate !== undefined ? JSON.stringify(record.analysisCandidate) : null,
        record.analysisState ?? 'idle',
        record.analysisModel ?? null,
        record.analysisSources !== undefined ? JSON.stringify(record.analysisSources) : null,
        record.migrationStatus ?? 'legacy_pending',
      )
  }

  private recordAnalysisHistory(entry: Omit<FigureAnalysisHistoryEntry, 'historyId' | 'createdAt'>): void {
    const full: FigureAnalysisHistoryEntry = {
      historyId: randomUUID(),
      ...entry,
      createdAt: Date.now(),
    }
    this.#db
      .prepare(
        `INSERT INTO figure_analysis_history (history_id, material_id, reason, model, created_at, doc)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(full.historyId, full.materialId, full.reason, full.model ?? null, full.createdAt, JSON.stringify(full))
  }

  private hydrate(raw: FigureMaterialRecord): FigureMaterialRecord {
    const paper = this.papers.get(raw.paperId)
    const effectiveDomains = raw.domainsLocked
      ? [...(raw.domainOverrides ?? [])]
      : [...(paper?.domains ?? [])]
    const summaryTitleZh = raw.summaryTitleZh ?? raw.summaryTagZh
    const migrationStatus: MigrationStatus = raw.migrationStatus ?? 'legacy_pending'
    if (!paper) {
      return {
        ...raw,
        summaryTitleZh,
        effectiveDomains,
        migrationStatus,
      }
    }
    return {
      ...raw,
      summaryTitleZh,
      effectiveDomains,
      migrationStatus,
      paperTitle: paper.title,
      ...(paper.year !== null ? { year: paper.year } : {}),
      ...(raw.venue ?? paper.venueAbbr ? { venue: raw.venue ?? paper.venueAbbr } : {}),
      ...(paper.venueAbbr !== undefined ? { venueAbbr: paper.venueAbbr } : {}),
      ...(paper.venueFull !== undefined ? { venueFull: paper.venueFull } : {}),
      ...(paper.publicationKind !== undefined ? { publicationKind: paper.publicationKind } : {}),
      ...(paper.publishedYm !== undefined ? { publishedYm: paper.publishedYm } : {}),
      ...(paper.publishedPrecision !== undefined ? { publishedPrecision: paper.publishedPrecision } : {}),
      ...(paper.volumeYm !== undefined ? { volumeYm: paper.volumeYm } : {}),
      ...(paper.preprintYm !== undefined ? { preprintYm: paper.preprintYm } : {}),
      topicIds: paper.topicIds,
    }
  }

  upsertParsedFigure(input: UpsertParsedFigureInput): FigureMaterialRecord {
    if (!isFigureTaxonomy(input.figureTaxonomy)) {
      throw new WorkspaceError('MATERIAL_TAXONOMY_INVALID', `无效的图表分类：${String(input.figureTaxonomy)}`)
    }
    if (!isPaperCategory(input.paperType)) {
      throw new WorkspaceError('MATERIAL_PAPER_TYPE_INVALID', `无效的论文分类：${String(input.paperType)}`)
    }
    if (input.purposePrimary !== undefined && !isFigurePurposeTag(input.purposePrimary)) {
      throw new WorkspaceError('MATERIAL_PURPOSE_INVALID', '无效的图表主要研究用途')
    }
    if (input.purposeSecondary?.some(tag => !isFigurePurposeTag(tag))) {
      throw new WorkspaceError('MATERIAL_PURPOSE_INVALID', '无效的图表次要研究用途')
    }
    if (input.purposeStatus !== undefined && !isFigurePurposeStatus(input.purposeStatus)) {
      throw new WorkspaceError('MATERIAL_PURPOSE_INVALID', `无效的用途确认状态：${String(input.purposeStatus)}`)
    }
    if (input.analysisState !== undefined && !isFigureAnalysisState(input.analysisState)) {
      throw new WorkspaceError('MATERIAL_ANALYSIS_INVALID', `无效的解读状态：${String(input.analysisState)}`)
    }
    if (input.migrationStatus !== undefined && !isMigrationStatus(input.migrationStatus)) {
      throw new WorkspaceError('MATERIAL_MIGRATION_INVALID', `无效的迁移状态：${String(input.migrationStatus)}`)
    }
    return this.transaction(() => {
      const priorById = this.#db
        .prepare('SELECT doc FROM figure_assets WHERE material_id = ?')
        .get(input.materialId)
      const priorSamePaper =
        priorById ??
        this.#db
          .prepare('SELECT doc FROM figure_assets WHERE paper_id = ? ORDER BY updated_at DESC')
          .all(input.paperId)
          .map(r => JSON.parse(String(r.doc)) as FigureMaterialRecord)
          .find(
            prev =>
              prev.kind === input.kind &&
              prev.page === (input.page ?? undefined) &&
              prev.caption.trim() === input.caption.trim(),
          )
      const prev: FigureMaterialRecord | undefined =
        priorById && 'doc' in priorById
          ? (JSON.parse(String(priorById.doc)) as FigureMaterialRecord)
          : (priorSamePaper as FigureMaterialRecord | undefined)

      const updatedAt = Date.now()
      const finalTaxonomy = prev?.manualTaxonomyLocked ? prev.figureTaxonomy : input.figureTaxonomy
      const summaryLocked = Boolean(prev?.summaryLocked)
      const incomingSummary = input.summaryTitleZh?.trim() || input.summaryTagZh.trim()
      const finalSummaryTagZh =
        (summaryLocked || prev?.manualTaxonomyLocked) && (prev?.summaryTitleZh || prev?.summaryTagZh)
          ? (prev.summaryTitleZh ?? prev.summaryTagZh)
          : input.summaryTagZh
      const finalSummaryTitleZh =
        summaryLocked && (prev?.summaryTitleZh || prev?.summaryTagZh)
          ? (prev.summaryTitleZh ?? prev.summaryTagZh)
          : incomingSummary || finalSummaryTagZh

      const domainsLocked = Boolean(prev?.domainsLocked)
      const domainOverrides = domainsLocked
        ? prev?.domainOverrides
        : input.domainOverrides !== undefined
          ? normalizeDomains(input.domainOverrides)
          : prev?.domainOverrides

      const purposeLocked = Boolean(prev?.purposeLocked)
      const purposePrimary = purposeLocked
        ? prev?.purposePrimary
        : input.purposePrimary !== undefined
          ? sanitizePurposeTag(input.purposePrimary)
          : prev?.purposePrimary
      const purposeSecondary = purposeLocked
        ? prev?.purposeSecondary
        : input.purposeSecondary !== undefined
          ? dedupePurposeTags(input.purposeSecondary)
          : prev?.purposeSecondary
      const purposeStatus = purposeLocked
        ? prev?.purposeStatus
        : input.purposeStatus ?? (purposePrimary ? 'confirmed' : prev?.purposeStatus ?? 'pending')

      const analysisLocked = Boolean(prev?.analysisLocked)
      const hasIncomingAnalysis = Boolean(input.deepExplanation)
      let finalDeepExplanation = prev?.deepExplanation
      let analysisCandidate = prev?.analysisCandidate
      let archivePreviousExplanation: DeepExplanation | undefined

      if (hasIncomingAnalysis) {
        if (analysisLocked) {
          finalDeepExplanation = prev?.deepExplanation
          analysisCandidate = {
            candidateId: randomUUID(),
            generatedAt: updatedAt,
            ...(input.analysisModel !== undefined ? { model: input.analysisModel } : {}),
            ...(incomingSummary ? { summaryTitleZh: incomingSummary } : {}),
            ...(input.purposePrimary ? { purposePrimary: sanitizePurposeTag(input.purposePrimary) } : {}),
            ...(input.purposeSecondary ? { purposeSecondary: dedupePurposeTags(input.purposeSecondary) } : {}),
            deepExplanation: input.deepExplanation,
            ...(input.analysisSources ? { sources: input.analysisSources } : {}),
          }
        } else {
          if (
            prev?.deepExplanation &&
            prev.deepExplanation.summaryZh.trim() &&
            prev.deepExplanation.summaryZh !== input.deepExplanation?.summaryZh
          ) {
            archivePreviousExplanation = prev.deepExplanation
          }
          finalDeepExplanation = input.deepExplanation
        }
      }

      const finalMigrationStatus: MigrationStatus =
        input.migrationStatus ?? (input.purposePrimary ? 'v3_ready' : prev?.migrationStatus ?? 'legacy_pending')

      const record: FigureMaterialRecord = {
        materialId: input.materialId,
        anchorId: input.anchorId,
        paperId: input.paperId,
        parseId: input.parseId,
        kind: input.kind,
        title: input.title.trim() || finalSummaryTitleZh || '科研图表',
        caption: input.caption,
        ...(input.captionZh ?? prev?.captionZh ? { captionZh: input.captionZh ?? prev?.captionZh } : {}),
        summaryTagZh: finalSummaryTagZh,
        summaryTitleZh: finalSummaryTitleZh,
        ...(summaryLocked ? { summaryLocked: true } : {}),
        paperType: input.paperType,
        figureTaxonomy: finalTaxonomy,
        ...(prev?.manualTaxonomyLocked ? { manualTaxonomyLocked: true } : {}),
        ...(domainOverrides !== undefined ? { domainOverrides } : {}),
        ...(domainsLocked ? { domainsLocked: true } : {}),
        ...(purposePrimary !== undefined ? { purposePrimary } : {}),
        ...(purposeSecondary !== undefined ? { purposeSecondary } : {}),
        ...(purposeStatus !== undefined ? { purposeStatus } : {}),
        ...(purposeLocked ? { purposeLocked: true } : {}),
        ...(analysisLocked ? { analysisLocked: true } : {}),
        ...(analysisCandidate !== undefined ? { analysisCandidate } : {}),
        ...(input.analysisState ?? prev?.analysisState
          ? { analysisState: input.analysisState ?? prev?.analysisState }
          : {}),
        ...(input.analysisModel ?? prev?.analysisModel
          ? { analysisModel: input.analysisModel ?? prev?.analysisModel }
          : {}),
        ...(input.analysisSources ?? prev?.analysisSources
          ? { analysisSources: input.analysisSources ?? prev?.analysisSources }
          : {}),
        migrationStatus: finalMigrationStatus,
        starred: prev?.starred ?? false,
        manualTags: prev?.manualTags ?? [],
        ...(typeof input.page === 'number' ? { page: input.page } : {}),
        ...(input.bbox !== undefined ? { bbox: input.bbox } : {}),
        ...(input.imageName !== undefined ? { imageName: input.imageName } : {}),
        ...(input.aspect !== undefined ? { aspect: input.aspect } : {}),
        ...(input.ocrBlocks ?? prev?.ocrBlocks ? { ocrBlocks: input.ocrBlocks ?? prev?.ocrBlocks } : {}),
        ...(input.structuredTranslation ?? prev?.structuredTranslation
          ? { structuredTranslation: input.structuredTranslation ?? prev?.structuredTranslation }
          : {}),
        ...(input.tableNotes ?? prev?.tableNotes ? { tableNotes: input.tableNotes ?? prev?.tableNotes } : {}),
        ...(finalDeepExplanation ? { deepExplanation: finalDeepExplanation } : {}),
        qaInsights: prev?.qaInsights ?? [],
        updatedAt,
      }
      this.writeRecordRow(record)
      if (archivePreviousExplanation) {
        this.recordAnalysisHistory({
          materialId: record.materialId,
          reason: 'reparse_archive',
          previousExplanation: archivePreviousExplanation,
          previousSummaryTitleZh: prev?.summaryTitleZh ?? prev?.summaryTagZh,
          ...(prev?.purposePrimary ? { previousPurposePrimary: prev.purposePrimary } : {}),
          ...(prev?.analysisModel ? { model: prev.analysisModel } : {}),
        })
      }
      return this.hydrate(record)
    })
  }

  get(materialId: string): FigureMaterialRecord | undefined {
    const row = this.#db.prepare('SELECT doc FROM figure_assets WHERE material_id = ?').get(materialId)
    if (!row) return undefined
    return this.hydrate(JSON.parse(String(row.doc)) as FigureMaterialRecord)
  }

  /** Total extracted figure/material rows, for the honest index counters in the settings panel. */
  count(): number { const row = this.#db.prepare('SELECT COUNT(*) AS n FROM figure_assets').get(); return Number(row?.n ?? 0) }

  list(query: MaterialListQuery = {}): FigureMaterialRecord[] {
    const cap = Math.max(1, Math.min(300, Math.trunc(query.limit ?? 120)))
    const rows = this.listForRetrieval(query)
    return query.viewMode === 'compare' && query.ids?.length ? rows : rows.slice(0, cap)
  }

  /** Filter the whole current gallery before the retriever ranks or limits its hits. */
  listForRetrieval(query: Omit<MaterialListQuery, 'limit'>): FigureMaterialRecord[] {
    let rows = this.#db
      .prepare(
        `SELECT fa.doc FROM figure_assets fa
         WHERE fa.parse_id = (
           SELECT fa2.parse_id FROM figure_assets fa2
           WHERE fa2.paper_id = fa.paper_id ORDER BY fa2.updated_at DESC LIMIT 1
         )
         ORDER BY fa.updated_at DESC`,
      )
      .all()
      .map(r => this.hydrate(JSON.parse(String(r.doc)) as FigureMaterialRecord))

    if (query.viewMode === 'compare' && query.ids && query.ids.length > 0) {
      const byId = new Map(rows.map(item => [item.materialId, item]))
      rows = query.ids.map(id => byId.get(id)).filter((x): x is FigureMaterialRecord => x !== undefined)
    }

    const domainNeedles = (query.domains ?? []).map(d => d.trim().normalize('NFKC').toLowerCase()).filter(Boolean)
    const venueNeedles = (query.venues ?? []).map(v => v.trim().normalize('NFKC').toLowerCase()).filter(Boolean)
    const venueQuery = query.venueQuery?.trim().normalize('NFKC').toLowerCase() ?? ''
    const pubKinds = query.publicationKinds && query.publicationKinds.length > 0 ? new Set(query.publicationKinds) : null
    const needle = query.query?.trim().normalize('NFKC').toLowerCase() ?? ''
    return rows
      .filter(item => {
        if (query.topicId && !(item.topicIds ?? []).includes(query.topicId)) return false
        if (query.starred === true && !item.starred) return false
        if (query.kind && query.kind !== 'all' && item.kind !== query.kind) return false
        if (query.viewMode === 'overview') {
          if (!query.includeSurveys && item.paperType === 'survey') return false
          if (!OVERVIEW_SET.has(item.figureTaxonomy)) return false
        } else if (query.viewMode === 'benchmark') {
          if (item.kind !== 'table' && !BENCHMARK_SET.has(item.figureTaxonomy)) return false
        }
        if (query.paperType && query.paperType !== 'all' && item.paperType !== query.paperType) return false
        if (query.figureTaxonomy && query.figureTaxonomy !== 'all' && item.figureTaxonomy !== query.figureTaxonomy) return false
        if (query.tag && !item.manualTags.includes(query.tag)) return false
        if (query.migrationStatus && query.migrationStatus !== 'all' && item.migrationStatus !== query.migrationStatus) {
          return false
        }
        if (domainNeedles.length > 0) {
          const itemDomains = (item.effectiveDomains ?? []).map(d => d.normalize('NFKC').toLowerCase())
          if (!domainNeedles.some(d => itemDomains.includes(d))) return false
        }
        if (venueNeedles.length > 0) {
          const itemAbbr = (item.venueAbbr ?? item.venue ?? '').normalize('NFKC').toLowerCase()
          if (!venueNeedles.includes(itemAbbr)) return false
        }
        if (venueQuery) {
          const vHay = `${item.venueAbbr ?? ''} ${item.venueFull ?? ''} ${item.venue ?? ''}`
            .normalize('NFKC')
            .toLowerCase()
          if (!vHay.includes(venueQuery)) return false
        }
        if (pubKinds && !pubKinds.has(item.publicationKind ?? 'unknown')) return false
        if (
          query.publishedFromYm !== undefined ||
          query.publishedToYm !== undefined ||
          query.includePreprints !== undefined
        ) {
          if (
            !matchesPublishedYmRange(
              {
                publicationKind: item.publicationKind,
                publishedYm: item.publishedYm,
                publishedPrecision: item.publishedPrecision,
                preprintYm: item.preprintYm,
              },
              {
                publishedFromYm: query.publishedFromYm,
                publishedToYm: query.publishedToYm,
                includeUnknownMonth: query.includeUnknownMonth,
                includePreprints: query.includePreprints,
              },
            )
          ) {
            return false
          }
        }
        const allPurposes: FigurePurposeTag[] = [
          ...(item.purposePrimary ? [item.purposePrimary] : []),
          ...(item.purposeSecondary ?? []),
        ]
        if (query.purposeTags && query.purposeTags.length > 0) {
          const hit = query.purposeTags.some(target =>
            allPurposes.some(p => p.l1 === target.l1 && (!target.l2.trim() || p.l2 === target.l2.trim())),
          )
          if (!hit) return false
        }
        if (query.purposeL1 && query.purposeL1 !== 'all') {
          const l2 = query.purposeL2?.trim()
          const hit = allPurposes.some(p => p.l1 === query.purposeL1 && (!l2 || p.l2 === l2))
          if (!hit) return false
        } else if (query.purposeL2?.trim()) {
          const l2 = query.purposeL2.trim()
          if (!allPurposes.some(p => p.l2 === l2)) return false
        }
        if (!needle) return true
        const hay = [
          item.title,
          item.summaryTitleZh ?? '',
          item.summaryTagZh,
          item.captionZh ?? '',
          item.caption,
          item.paperTitle ?? '',
          item.venueAbbr ?? '',
          item.venueFull ?? '',
          ...(item.effectiveDomains ?? []),
          ...allPurposes.map(p => p.l2),
          ...item.manualTags,
          ...(item.ocrBlocks?.map(b => b.text) ?? []),
          item.tableNotes?.notesOriginal ?? '',
          item.tableNotes?.notesZh ?? '',
        ]
          .join(' ')
          .normalize('NFKC')
          .toLowerCase()
        return hay.includes(needle)
      })
  }

  updateMeta(
    materialId: string,
    patch: FigureMaterialPatch,
    options: { readonly source?: 'manual' | 'auto' | undefined } = {},
  ): FigureMaterialRecord {
    if (patch.figureTaxonomy !== undefined && !isFigureTaxonomy(patch.figureTaxonomy)) {
      throw new WorkspaceError('MATERIAL_TAXONOMY_INVALID', `无效的图表分类：${String(patch.figureTaxonomy)}`)
    }
    if (patch.paperType !== undefined && !isPaperCategory(patch.paperType)) {
      throw new WorkspaceError('MATERIAL_PAPER_TYPE_INVALID', `无效的论文分类：${String(patch.paperType)}`)
    }
    if (patch.purposePrimary !== undefined && patch.purposePrimary !== null && !isFigurePurposeTag(patch.purposePrimary)) {
      throw new WorkspaceError('MATERIAL_PURPOSE_INVALID', '无效的图表主要研究用途')
    }
    if (patch.purposeSecondary?.some(tag => !isFigurePurposeTag(tag))) {
      throw new WorkspaceError('MATERIAL_PURPOSE_INVALID', '无效的图表次要研究用途')
    }
    if (patch.purposeStatus !== undefined && !isFigurePurposeStatus(patch.purposeStatus)) {
      throw new WorkspaceError('MATERIAL_PURPOSE_INVALID', `无效的用途确认状态：${String(patch.purposeStatus)}`)
    }
    if (patch.analysisState !== undefined && !isFigureAnalysisState(patch.analysisState)) {
      throw new WorkspaceError('MATERIAL_ANALYSIS_INVALID', `无效的解读状态：${String(patch.analysisState)}`)
    }
    if (patch.migrationStatus !== undefined && !isMigrationStatus(patch.migrationStatus)) {
      throw new WorkspaceError('MATERIAL_MIGRATION_INVALID', `无效的迁移状态：${String(patch.migrationStatus)}`)
    }
    return this.transaction(() => {
      const row = this.#db.prepare('SELECT doc FROM figure_assets WHERE material_id = ?').get(materialId)
      if (!row) throw new WorkspaceError('MATERIAL_NOT_FOUND', `未找到图表素材：${materialId}`)
      const prev = JSON.parse(String(row.doc)) as FigureMaterialRecord
      const updatedAt = Date.now()
      const isAuto = options.source === 'auto'
      const draft: Record<string, unknown> = { ...prev, updatedAt }

      const incomingSummaryRaw = patch.summaryTitleZh ?? patch.summaryTagZh
      if (incomingSummaryRaw !== undefined && !(isAuto && prev.summaryLocked)) {
        const cleanSummary = incomingSummaryRaw.trim() || prev.summaryTitleZh || prev.summaryTagZh
        draft.summaryTagZh = cleanSummary
        draft.summaryTitleZh = cleanSummary
        if (!isAuto) draft.summaryLocked = patch.summaryLocked ?? true
      } else if (!isAuto && patch.summaryLocked !== undefined) {
        if (patch.summaryLocked) draft.summaryLocked = true
        else delete draft.summaryLocked
      }

      if (patch.captionZh !== undefined) draft.captionZh = patch.captionZh
      if (patch.paperType !== undefined) draft.paperType = patch.paperType
      if (patch.figureTaxonomy !== undefined && !(isAuto && prev.manualTaxonomyLocked)) {
        draft.figureTaxonomy = patch.figureTaxonomy
        if (!isAuto) draft.manualTaxonomyLocked = true
      }
      if (patch.starred !== undefined) draft.starred = patch.starred
      if (patch.manualTags !== undefined) {
        draft.manualTags = [...new Set(patch.manualTags.map(t => t.trim()).filter(Boolean))]
      }
      if (patch.ocrBlocks !== undefined) draft.ocrBlocks = patch.ocrBlocks
      if (patch.structuredTranslation !== undefined) draft.structuredTranslation = patch.structuredTranslation
      if (patch.tableNotes !== undefined) draft.tableNotes = patch.tableNotes

      if (patch.domainOverrides !== undefined && !(isAuto && prev.domainsLocked)) {
        if (patch.domainOverrides === null) {
          delete draft.domainOverrides
          if (!isAuto) {
            if (patch.domainsLocked) draft.domainsLocked = true
            else delete draft.domainsLocked
          }
        } else {
          draft.domainOverrides = normalizeDomains(patch.domainOverrides)
          if (!isAuto) draft.domainsLocked = patch.domainsLocked ?? true
        }
      } else if (!isAuto && patch.domainsLocked !== undefined) {
        if (patch.domainsLocked) draft.domainsLocked = true
        else delete draft.domainsLocked
      }

      const purposeEdited = patch.purposePrimary !== undefined || patch.purposeSecondary !== undefined
      if (purposeEdited && !(isAuto && prev.purposeLocked)) {
        if (patch.purposePrimary === null) delete draft.purposePrimary
        else if (patch.purposePrimary !== undefined) draft.purposePrimary = sanitizePurposeTag(patch.purposePrimary)
        if (patch.purposeSecondary !== undefined) draft.purposeSecondary = dedupePurposeTags(patch.purposeSecondary)
        if (patch.purposeStatus !== undefined) draft.purposeStatus = patch.purposeStatus
        else if (patch.purposePrimary !== undefined && patch.purposePrimary !== null) draft.purposeStatus = 'confirmed'
        if (!isAuto) draft.purposeLocked = patch.purposeLocked ?? true
      } else {
        if (patch.purposeStatus !== undefined && !(isAuto && prev.purposeLocked)) {
          draft.purposeStatus = patch.purposeStatus
        }
        if (!isAuto && patch.purposeLocked !== undefined) {
          if (patch.purposeLocked) draft.purposeLocked = true
          else delete draft.purposeLocked
        }
      }

      let historyReason: FigureAnalysisHistoryEntry['reason'] | undefined
      if (patch.deepExplanation !== undefined) {
        if (isAuto && prev.analysisLocked) {
          const candidate: FigureAnalysisCandidate = {
            candidateId: randomUUID(),
            generatedAt: updatedAt,
            ...(typeof patch.analysisModel === 'string' ? { model: patch.analysisModel } : {}),
            ...(incomingSummaryRaw?.trim() ? { summaryTitleZh: incomingSummaryRaw.trim() } : {}),
            ...(patch.purposePrimary ? { purposePrimary: sanitizePurposeTag(patch.purposePrimary) } : {}),
            ...(patch.purposeSecondary ? { purposeSecondary: dedupePurposeTags(patch.purposeSecondary) } : {}),
            deepExplanation: patch.deepExplanation,
            ...(patch.analysisSources ? { sources: patch.analysisSources } : {}),
          }
          draft.analysisCandidate = candidate
        } else {
          if (
            prev.deepExplanation &&
            prev.deepExplanation.summaryZh.trim() &&
            prev.deepExplanation.summaryZh !== patch.deepExplanation.summaryZh
          ) {
            historyReason = isAuto ? 'auto_analysis' : 'manual_edit'
          }
          draft.deepExplanation = patch.deepExplanation
          if (!isAuto) draft.analysisLocked = patch.analysisLocked ?? true
        }
      } else if (!isAuto && patch.analysisLocked !== undefined) {
        if (patch.analysisLocked) draft.analysisLocked = true
        else delete draft.analysisLocked
      }

      if (patch.analysisCandidate !== undefined) {
        if (patch.analysisCandidate === null) delete draft.analysisCandidate
        else draft.analysisCandidate = patch.analysisCandidate
      }
      if (patch.analysisState !== undefined) draft.analysisState = patch.analysisState
      if (patch.analysisModel !== undefined) {
        if (patch.analysisModel === null || !patch.analysisModel.trim()) delete draft.analysisModel
        else draft.analysisModel = patch.analysisModel.trim()
      }
      if (patch.analysisSources !== undefined) draft.analysisSources = patch.analysisSources
      if (patch.migrationStatus !== undefined) draft.migrationStatus = patch.migrationStatus

      const next = draft as unknown as FigureMaterialRecord
      this.writeRecordRow(next)
      if (historyReason && prev.deepExplanation) {
        this.recordAnalysisHistory({
          materialId,
          reason: historyReason,
          previousExplanation: prev.deepExplanation,
          previousSummaryTitleZh: prev.summaryTitleZh ?? prev.summaryTagZh,
          ...(prev.purposePrimary ? { previousPurposePrimary: prev.purposePrimary } : {}),
          ...(prev.analysisModel ? { model: prev.analysisModel } : {}),
        })
      }
      this.emitEvent?.('material-updated', { materialId })
      return this.hydrate(next)
    })
  }

  adoptAnalysisCandidate(materialId: string, selection: AdoptAnalysisCandidateInput): FigureMaterialRecord {
    return this.transaction(() => {
      const row = this.#db.prepare('SELECT doc FROM figure_assets WHERE material_id = ?').get(materialId)
      if (!row) throw new WorkspaceError('MATERIAL_NOT_FOUND', `未找到图表素材：${materialId}`)
      const prev = JSON.parse(String(row.doc)) as FigureMaterialRecord
      const candidate = prev.analysisCandidate
      if (!candidate) {
        throw new WorkspaceError('MATERIAL_CANDIDATE_NOT_FOUND', `图表素材无待采纳候选：${materialId}`)
      }
      const updatedAt = Date.now()
      const draft: Record<string, unknown> = { ...prev, updatedAt }
      if (selection.dismissCandidate) {
        delete draft.analysisCandidate
        const next = draft as unknown as FigureMaterialRecord
        this.writeRecordRow(next)
        this.emitEvent?.('material-updated', { materialId })
        return this.hydrate(next)
      }

      const adopted = new Set<string>(candidate.adoptedSegments ?? [])
      const prevExp: DeepExplanation = prev.deepExplanation ?? { summaryZh: '' }
      const candExp = candidate.deepExplanation
      let nextSummaryZh = prevExp.summaryZh
      let nextTakeaways = prevExp.keyTakeaways
      let nextMetrics = prevExp.metricDirections

      if (candExp) {
        if (selection.adoptAll || selection.adoptSummary) {
          nextSummaryZh = candExp.summaryZh
          adopted.add('summary')
        } else if (selection.adoptParagraphIndices && selection.adoptParagraphIndices.length > 0) {
          const prevParas = splitParagraphs(prevExp.summaryZh)
          const candParas = splitParagraphs(candExp.summaryZh)
          const merged = [...prevParas]
          for (const idx of selection.adoptParagraphIndices) {
            if (!Number.isInteger(idx) || idx < 0 || idx >= candParas.length) continue
            if (idx < merged.length) merged[idx] = candParas[idx]!
            else merged.push(candParas[idx]!)
            adopted.add(`para:${idx}`)
          }
          nextSummaryZh = merged.join('\n\n')
        }
        if (selection.adoptAll || selection.adoptTakeaways) {
          if (candExp.keyTakeaways !== undefined) {
            nextTakeaways = candExp.keyTakeaways
            adopted.add('takeaways')
          }
        }
        if (selection.adoptAll || selection.adoptMetrics) {
          if (candExp.metricDirections !== undefined) {
            nextMetrics = candExp.metricDirections
            adopted.add('metrics')
          }
        }
        draft.deepExplanation = {
          ...prevExp,
          summaryZh: nextSummaryZh,
          ...(nextTakeaways !== undefined ? { keyTakeaways: nextTakeaways } : {}),
          ...(nextMetrics !== undefined ? { metricDirections: nextMetrics } : {}),
        }
      }

      if ((selection.adoptAll || selection.adoptTitle) && candidate.summaryTitleZh?.trim()) {
        draft.summaryTitleZh = candidate.summaryTitleZh.trim()
        draft.summaryTagZh = candidate.summaryTitleZh.trim()
        draft.summaryLocked = true
        adopted.add('title')
      }
      if ((selection.adoptAll || selection.adoptPurpose) && candidate.purposePrimary) {
        draft.purposePrimary = sanitizePurposeTag(candidate.purposePrimary)
        if (candidate.purposeSecondary !== undefined) {
          draft.purposeSecondary = dedupePurposeTags(candidate.purposeSecondary)
        }
        draft.purposeStatus = 'confirmed'
        draft.purposeLocked = true
        adopted.add('purpose')
      }
      if (selection.adoptAll) {
        if (candidate.sources !== undefined) draft.analysisSources = candidate.sources
        if (candidate.model !== undefined) draft.analysisModel = candidate.model
        delete draft.analysisCandidate
      } else {
        draft.analysisCandidate = { ...candidate, adoptedSegments: [...adopted] }
      }

      const next = draft as unknown as FigureMaterialRecord
      this.writeRecordRow(next)
      this.recordAnalysisHistory({
        materialId,
        reason: 'candidate_adopt',
        ...(prev.deepExplanation ? { previousExplanation: prev.deepExplanation } : {}),
        previousSummaryTitleZh: prev.summaryTitleZh ?? prev.summaryTagZh,
        ...(prev.purposePrimary ? { previousPurposePrimary: prev.purposePrimary } : {}),
        ...(candidate.model ? { model: candidate.model } : {}),
      })
      this.emitEvent?.('material-updated', { materialId })
      return this.hydrate(next)
    })
  }

  listAnalysisHistory(materialId: string, limit = 20): FigureAnalysisHistoryEntry[] {
    const cap = Math.max(1, Math.min(100, Math.trunc(limit)))
    return this.#db
      .prepare('SELECT doc FROM figure_analysis_history WHERE material_id = ? ORDER BY created_at DESC LIMIT ?')
      .all(materialId, cap)
      .map(r => JSON.parse(String(r.doc)) as FigureAnalysisHistoryEntry)
  }

  appendQaInsight(
    materialId: string,
    input: { readonly requestKey: string; readonly questionSummary: string; readonly distilledZh: string },
  ): { readonly record: FigureMaterialRecord; readonly deduplicated: boolean } {
    const key = input.requestKey.trim()
    const distilledZh = input.distilledZh.trim()
    if (!key || !distilledZh) {
      throw new WorkspaceError('MATERIAL_QA_INVALID', '问答沉淀的 requestKey 与结论不能为空')
    }
    return this.transaction(() => {
      const row = this.#db.prepare('SELECT doc FROM figure_assets WHERE material_id = ?').get(materialId)
      if (!row) throw new WorkspaceError('MATERIAL_NOT_FOUND', `未找到图表素材：${materialId}`)
      const prev = JSON.parse(String(row.doc)) as FigureMaterialRecord
      if (prev.qaInsights.some(item => item.requestKey === key)) {
        return { record: this.hydrate(prev), deduplicated: true }
      }
      const insight: QaInsight = {
        id: randomUUID(),
        requestKey: key,
        questionSummary: input.questionSummary.trim() || '图表追问',
        distilledZh,
        createdAt: Date.now(),
      }
      const updatedAt = Date.now()
      const next: FigureMaterialRecord = { ...prev, qaInsights: [...prev.qaInsights, insight], updatedAt }
      this.writeRecordRow(next)
      this.emitEvent?.('material-qa-distilled', { materialId, insightId: insight.id })
      return { record: this.hydrate(next), deduplicated: false }
    })
  }

  addCustomPurposeTag(l1: FigurePurposeL1, l2: string): CustomPurposeTagRecord {
    if (!isFigurePurposeL1(l1)) {
      throw new WorkspaceError('MATERIAL_PURPOSE_INVALID', `无效的研究用途一级分组：${String(l1)}`)
    }
    const cleanL2 = l2.trim()
    if (!cleanL2) {
      throw new WorkspaceError('MATERIAL_PURPOSE_INVALID', '自定义二级研究用途标签不能为空')
    }
    return this.transaction(() => {
      const existing = this.#db
        .prepare('SELECT tag_id, l1, l2, created_at FROM custom_purpose_tags WHERE l1 = ? AND l2 = ?')
        .get(l1, cleanL2)
      if (existing) {
        return {
          tagId: String(existing.tag_id),
          l1: existing.l1 as FigurePurposeL1,
          l2: String(existing.l2),
          createdAt: Number(existing.created_at),
        }
      }
      const record: CustomPurposeTagRecord = {
        tagId: randomUUID(),
        l1,
        l2: cleanL2,
        createdAt: Date.now(),
      }
      this.#db
        .prepare('INSERT INTO custom_purpose_tags (tag_id, l1, l2, created_at) VALUES (?, ?, ?, ?)')
        .run(record.tagId, record.l1, record.l2, record.createdAt)
      this.emitEvent?.('custom-purpose-tag-added', { tagId: record.tagId, l1: record.l1, l2: record.l2 })
      return record
    })
  }

  listCustomPurposeTags(l1?: FigurePurposeL1): CustomPurposeTagRecord[] {
    if (l1 !== undefined && !isFigurePurposeL1(l1)) {
      throw new WorkspaceError('MATERIAL_PURPOSE_INVALID', `无效的研究用途一级分组：${String(l1)}`)
    }
    const rows =
      l1 !== undefined
        ? this.#db
            .prepare('SELECT tag_id, l1, l2, created_at FROM custom_purpose_tags WHERE l1 = ? ORDER BY created_at DESC')
            .all(l1)
        : this.#db
            .prepare('SELECT tag_id, l1, l2, created_at FROM custom_purpose_tags ORDER BY l1 ASC, created_at DESC')
            .all()
    return rows.map(r => ({
      tagId: String(r.tag_id),
      l1: r.l1 as FigurePurposeL1,
      l2: String(r.l2),
      createdAt: Number(r.created_at),
    }))
  }

  removeCustomPurposeTag(tagId: string): boolean {
    const clean = tagId.trim()
    if (!clean) return false
    return this.transaction(() => {
      const res = this.#db.prepare('DELETE FROM custom_purpose_tags WHERE tag_id = ?').run(clean)
      return Number(res.changes) > 0
    })
  }

  getPaperDialogue(paperId: string): PaperFigureDialogueRecord {
    const row = this.#db
      .prepare('SELECT doc FROM paper_figure_dialogues WHERE paper_id = ?')
      .get(paperId)
    if (!row) {
      return { paperId, turns: [], updatedAt: 0 }
    }
    return JSON.parse(String(row.doc)) as PaperFigureDialogueRecord
  }

  appendPaperDialogueTurn(paperId: string, input: AppendPaperDialogueTurnInput): PaperFigureDialogueRecord {
    const pid = paperId.trim()
    const content = input.content.trim()
    if (!pid || !content) {
      throw new WorkspaceError('MATERIAL_DIALOGUE_INVALID', '论文编号与对话内容不能为空')
    }
    if (input.role !== 'user' && input.role !== 'assistant') {
      throw new WorkspaceError('MATERIAL_DIALOGUE_INVALID', `无效的对话角色：${String(input.role)}`)
    }
    return this.transaction(() => {
      if (!this.papers.get(pid)) {
        throw new WorkspaceError('PAPER_NOT_FOUND', `未找到论文：${pid}`)
      }
      const prev = this.getPaperDialogue(pid)
      const now = Date.now()
      const turn: PaperFigureDialogueTurn = {
        turnId: randomUUID(),
        role: input.role,
        content,
        ...(input.materialId?.trim() ? { materialId: input.materialId.trim() } : {}),
        ...(input.figureLabel?.trim() ? { figureLabel: input.figureLabel.trim() } : {}),
        ...(input.model?.trim() ? { model: input.model.trim() } : {}),
        ...(input.speculative ? { speculative: true } : {}),
        createdAt: now,
      }
      const next: PaperFigureDialogueRecord = {
        paperId: pid,
        turns: [...prev.turns, turn],
        updatedAt: now,
      }
      this.#db
        .prepare(
          `INSERT INTO paper_figure_dialogues (paper_id, updated_at, doc)
           VALUES (?, ?, ?)
           ON CONFLICT(paper_id) DO UPDATE SET
             updated_at = excluded.updated_at,
             doc = excluded.doc`,
        )
        .run(pid, now, JSON.stringify(next))
      this.emitEvent?.('paper-dialogue-updated', { paperId: pid, turnId: turn.turnId })
      return next
    })
  }

  clearPaperDialogue(paperId: string): void {
    this.transaction(() => {
      this.#db.prepare('DELETE FROM paper_figure_dialogues WHERE paper_id = ?').run(paperId)
    })
  }

  listLegacyPending(limit = 200): FigureMaterialRecord[] {
    const cap = Math.max(1, Math.min(500, Math.trunc(limit)))
    return this.#db
      .prepare(
        `SELECT fa.doc FROM figure_assets fa
         WHERE fa.parse_id = (
           SELECT fa2.parse_id FROM figure_assets fa2
           WHERE fa2.paper_id = fa.paper_id ORDER BY fa2.updated_at DESC LIMIT 1
         )
         AND COALESCE(fa.migration_status, 'legacy_pending') = 'legacy_pending'
         ORDER BY fa.updated_at DESC LIMIT ?`,
      )
      .all(cap)
      .map(r => this.hydrate(JSON.parse(String(r.doc)) as FigureMaterialRecord))
  }
}
