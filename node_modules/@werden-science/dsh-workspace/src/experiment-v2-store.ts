import { createHash, randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import {
  BUILTIN_METRIC_REGISTRY,
  canonicalizeMetricValue,
  computeCompareKey,
  computeMetricCompareOutcome,
  evaluateExperimentComparability,
  normalizeExperimentKey,
  type ExpExtractionMode,
  type ExpMethodComponent,
  type ExpMethodHyperparam,
  type ExpMethodRecord,
  type ExpMetricRecord,
  type ExpMetricVerifiedKind,
  type ExpPublishedPrecision,
  type ExpRunKind,
  type ExpRunRecord,
  type ExperimentCompareOutcome,
  type ExperimentEvidenceKind,
  type ExperimentEvidenceRecord,
  type ExperimentMetricDirection,
  type ExperimentMigrationStatus,
  type ExperimentV2CompareCell,
  type ExperimentV2CompareQuery,
  type ExperimentV2CompareResult,
  type ExperimentV2CompareRow,
  type ExperimentV2MethodRecipe,
  type MethodProfileLevel,
  type MetricCategory,
  type MetricDerivationInfo,
  type MetricRegistryEntry,
  type MetricUnitKind,
  type MetricUnitRule,
  type ProvenanceStatus,
  type TableCellRecord,
  type TableExtractionMethod,
  type TableGridQuality,
  type TableStructureRecord,
} from '@werden-science/dsh-contracts'
import { WorkspaceError, type Document } from './facts.ts'
import type { SqlPaperCatalog } from './paper-catalog.ts'

export type {
  ExpExtractionMode,
  ExpMethodComponent,
  ExpMethodHyperparam,
  ExpMethodRecord,
  ExpMetricRecord,
  ExpMetricVerifiedKind,
  ExpPublishedPrecision,
  ExpRunKind,
  ExpRunRecord,
  ExperimentCompareOutcome,
  ExperimentEvidenceKind,
  ExperimentEvidenceRecord,
  ExperimentMigrationStatus,
  ExperimentV2CompareCell,
  ExperimentV2CompareQuery,
  ExperimentV2CompareResult,
  ExperimentV2CompareRow,
  ExperimentV2MethodRecipe,
  MethodProfileLevel,
  MetricCategory,
  MetricDerivationInfo,
  MetricRegistryEntry,
  MetricUnitKind,
  MetricUnitRule,
  TableCellRecord,
  TableExtractionMethod,
  TableGridQuality,
  TableStructureRecord,
}

export interface SaveTableStructureInput {
  readonly tableId?: string | undefined
  readonly paperId: string
  readonly parseId: string
  readonly docChecksum: string
  readonly page?: number | null | undefined
  readonly caption: string
  readonly footnotes?: string | undefined
  readonly method: TableExtractionMethod
  readonly headerRows: number
  readonly cells: readonly TableCellRecord[]
  readonly gridQuality: TableGridQuality
  readonly figureMaterialId?: string | undefined
}

export interface SaveEvidenceInput {
  readonly evidenceId?: string | undefined
  readonly paperId: string
  readonly kind: ExperimentEvidenceKind
  readonly docChecksum: string
  readonly status: ProvenanceStatus
  readonly rawText: string
  readonly page?: number | null | undefined
  readonly tableId?: string | undefined
  readonly r?: number | undefined
  readonly c?: number | undefined
  readonly rowHeader?: string | undefined
  readonly colHeaderPath?: readonly string[] | undefined
  readonly sentenceId?: string | undefined
  readonly charStart?: number | undefined
  readonly charEnd?: number | undefined
  readonly unanchoredReason?: string | undefined
}

export interface UpsertExpMethodInput {
  readonly methodId?: string | undefined
  readonly paperId: string
  readonly name: string
  readonly isProposed: boolean
  readonly archSummaryZh?: string | undefined
  readonly components?: readonly ExpMethodComponent[] | undefined
  readonly hyperparams?: readonly ExpMethodHyperparam[] | undefined
  readonly archFigureId?: string | undefined
  readonly methodSentenceIds?: readonly string[] | undefined
  readonly profileLevel?: MethodProfileLevel | undefined
  readonly migrationStatus?: ExperimentMigrationStatus | undefined
}

export interface UpsertExpRunInput {
  readonly runId?: string | undefined
  readonly paperId: string
  readonly methodId: string
  readonly runKind: ExpRunKind
  readonly variantLabel?: string | undefined
  readonly taskDomain?: string | undefined
  readonly dataset: string
  readonly split?: string | undefined
  readonly modality?: string | undefined
  readonly resolution?: string | undefined
  readonly hardware?: string | undefined
  readonly protocol?: string | undefined
  readonly extra?: Readonly<Record<string, unknown>> | undefined
  readonly extractionMode: ExpExtractionMode
  readonly publishedYm: string
  readonly publishedPrecision?: ExpPublishedPrecision | undefined
  readonly migrationStatus?: ExperimentMigrationStatus | undefined
}

export interface UpsertExpMetricInput {
  readonly metricRowId?: string | undefined
  readonly runId: string
  readonly metricKey: string
  readonly displayName?: string | undefined
  readonly rawValue: number
  readonly rawUnit?: string | undefined
  readonly std?: number | undefined
  readonly direction?: ExperimentMetricDirection | undefined
  readonly evidenceId?: string | null | undefined
  readonly allowRounded?: boolean | undefined
  readonly derivation?: MetricDerivationInfo | undefined
}

export interface LegacyExperimentSummary {
  readonly legacyEntryCount: number
  readonly legacyPendingPaperIds: readonly string[]
  readonly v2ReadyPaperIds: readonly string[]
}

const YM_RE = /^(?:\d{4}-(?:0[1-9]|1[0-2])|\d{4})$/
const RELATIVE_GAIN_RE =
  /(?:improves?\s+by|gains?\s+of|gain\s+by|higher\s+by|lower\s+by|outperforms?\b[^.]{0,36}\bby|increases?\s+by|reduces?\s+by|Δ|∆|\+\s*\d)/iu
const STRUCTURAL_REF_RE = /\b(?:table|fig\.?|figure|section|sec\.?|eq\.?|equation|step|epoch)\s+\d+(?:\.\d+)?\b/giu

const norm = normalizeExperimentKey

function stableHashId(prefix: string, parts: readonly string[]): string {
  const digest = createHash('sha256').update(parts.map(norm).join('|')).digest('hex').slice(0, 20)
  return `${prefix}-${digest}`
}

function parsePrimaryTableCellNumber(rawText: string): number | null {
  const cleaned = rawText
    .normalize('NFKC')
    .replace(/[*_`~]/gu, '')
    .replace(/<[^>]+>/gu, ' ')
    .replace(/[†‡§¶]/gu, '')
    .split(/(?:±|\+\/-|\+-)/u)[0]!
    .trim()
  const match = /(?<![A-Za-z0-9._-])(-?\d+(?:\.\d+)?)(?:\s*(?:%|dB|cm|mm|m|ms|s|FPS|Hz|GB|MB|M|K|B))?(?![A-Za-z0-9.])/iu.exec(cleaned)
  if (!match) return null
  const val = Number.parseFloat(match[1]!)
  return Number.isFinite(val) ? val : null
}

function extractStrictSentenceNumbers(rawText: string): number[] {
  const sanitized = rawText.normalize('NFKC').replace(STRUCTURAL_REF_RE, ' ')
  const nums: number[] = []
  const re = /(?<![A-Za-z0-9._-])(-?\d+(?:\.\d+)?)(?![A-Za-z0-9.])/gu
  for (const m of sanitized.matchAll(re)) {
    const val = Number.parseFloat(m[1]!)
    if (Number.isFinite(val)) nums.push(val)
  }
  return nums
}

function verifyValueInEvidence(
  evidence: ExperimentEvidenceRecord,
  rawValue: number,
  allowRounded: boolean,
): 'exact' | 'rounded' {
  if (evidence.status !== 'live') {
    throw new WorkspaceError('EXPERIMENT_V2_EVIDENCE_STALE', `硬溯源证据 ${evidence.evidenceId} 状态为 ${evidence.status}，禁止作为自动抽取依据`)
  }
  const epsExact = 1e-6
  const epsRounded = 0.015
  if (evidence.kind === 'table_cell') {
    const parsed = parsePrimaryTableCellNumber(evidence.rawText)
    if (parsed === null) {
      throw new WorkspaceError('EXPERIMENT_V2_EVIDENCE_MISMATCH', `单元格 "${evidence.rawText}" 中不含合法主数值`)
    }
    const diff = Math.abs(parsed - rawValue)
    if (diff <= epsExact) return 'exact'
    if (allowRounded && diff <= epsRounded) return 'rounded'
    throw new WorkspaceError('EXPERIMENT_V2_EVIDENCE_MISMATCH', `指标数值 ${rawValue} 与原表单元格 "${evidence.rawText}" 数值 ${parsed} 不一致`)
  }
  if (RELATIVE_GAIN_RE.test(evidence.rawText)) {
    throw new WorkspaceError('EXPERIMENT_V2_RELATIVE_GAIN_REJECTED', `原句包含相对增量表述，拒绝作为绝对指标入库：${evidence.rawText}`)
  }
  const sentenceNums = extractStrictSentenceNumbers(evidence.rawText)
  if (sentenceNums.some(n => Math.abs(n - rawValue) <= epsExact)) return 'exact'
  if (allowRounded && sentenceNums.some(n => Math.abs(n - rawValue) <= epsRounded)) return 'rounded'
  throw new WorkspaceError('EXPERIMENT_V2_EVIDENCE_MISMATCH', `指标数值 ${rawValue} 未在原句中按严格词边界命中：${evidence.rawText}`)
}



export class SqlExperimentV2Store {
  readonly #db: DatabaseSync

  constructor(
    db: DatabaseSync,
    private readonly transaction: <T>(body: () => T) => T,
    private readonly papers?: SqlPaperCatalog,
    private readonly emitEvent?: (type: string, payload: Document) => void,
  ) {
    this.#db = db
    db.exec(`
      CREATE TABLE IF NOT EXISTS table_structures (
        table_id TEXT PRIMARY KEY,
        paper_id TEXT NOT NULL,
        parse_id TEXT NOT NULL,
        doc_checksum TEXT NOT NULL,
        page INTEGER,
        caption TEXT NOT NULL,
        footnotes TEXT NOT NULL DEFAULT '',
        method TEXT NOT NULL,
        header_rows INTEGER NOT NULL,
        cells_json TEXT NOT NULL,
        grid_quality TEXT NOT NULL,
        figure_material_id TEXT,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS table_structures_paper ON table_structures(paper_id, parse_id);

      CREATE TABLE IF NOT EXISTS evidence (
        evidence_id TEXT PRIMARY KEY,
        paper_id TEXT NOT NULL,
        kind TEXT NOT NULL CHECK(kind IN ('table_cell', 'sentence')),
        doc_checksum TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('live', 'stale', 'unanchored')),
        table_id TEXT,
        r INTEGER,
        c INTEGER,
        row_header TEXT,
        col_header_path_json TEXT,
        raw_text TEXT NOT NULL,
        page INTEGER,
        sentence_id TEXT,
        char_start INTEGER,
        char_end INTEGER,
        unanchored_reason TEXT,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS evidence_paper ON evidence(paper_id, status);
      CREATE INDEX IF NOT EXISTS evidence_table ON evidence(table_id);

      CREATE TABLE IF NOT EXISTS exp_methods (
        method_id TEXT PRIMARY KEY,
        paper_id TEXT NOT NULL,
        name TEXT NOT NULL,
        is_proposed INTEGER NOT NULL,
        arch_summary_zh TEXT NOT NULL DEFAULT '',
        components_json TEXT NOT NULL,
        hyperparams_json TEXT NOT NULL,
        arch_figure_id TEXT,
        method_sentence_ids_json TEXT NOT NULL,
        profile_level TEXT NOT NULL,
        migration_status TEXT NOT NULL DEFAULT 'v2_ready',
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS exp_methods_paper ON exp_methods(paper_id, is_proposed DESC);

      CREATE TABLE IF NOT EXISTS exp_runs (
        run_id TEXT PRIMARY KEY,
        paper_id TEXT NOT NULL,
        method_id TEXT NOT NULL REFERENCES exp_methods(method_id) ON DELETE CASCADE,
        run_kind TEXT NOT NULL,
        variant_label TEXT NOT NULL DEFAULT '',
        task_domain TEXT NOT NULL DEFAULT 'General',
        dataset TEXT NOT NULL,
        split TEXT NOT NULL DEFAULT '',
        modality TEXT NOT NULL DEFAULT '',
        resolution TEXT NOT NULL DEFAULT '',
        hardware TEXT NOT NULL DEFAULT '',
        protocol TEXT NOT NULL DEFAULT '',
        extra_json TEXT NOT NULL DEFAULT '{}',
        compare_key TEXT NOT NULL,
        extraction_mode TEXT NOT NULL,
        published_ym TEXT NOT NULL,
        published_precision TEXT NOT NULL DEFAULT 'month',
        migration_status TEXT NOT NULL DEFAULT 'v2_ready',
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS exp_runs_compare ON exp_runs(compare_key, run_kind);
      CREATE INDEX IF NOT EXISTS exp_runs_method ON exp_runs(method_id);
      CREATE INDEX IF NOT EXISTS exp_runs_paper ON exp_runs(paper_id);

      CREATE TABLE IF NOT EXISTS exp_metrics (
        metric_row_id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL REFERENCES exp_runs(run_id) ON DELETE CASCADE,
        metric_key TEXT NOT NULL,
        display_name TEXT NOT NULL,
        raw_value REAL NOT NULL,
        raw_unit TEXT NOT NULL DEFAULT '',
        std REAL,
        canonical_value REAL NOT NULL,
        canonical_unit TEXT NOT NULL DEFAULT '',
        direction TEXT NOT NULL,
        verified TEXT NOT NULL,
        evidence_id TEXT REFERENCES evidence(evidence_id),
        derivation_json TEXT
      );
      CREATE INDEX IF NOT EXISTS exp_metrics_run ON exp_metrics(run_id);
      CREATE INDEX IF NOT EXISTS exp_metrics_key ON exp_metrics(metric_key);

      CREATE TABLE IF NOT EXISTS metric_registry (
        metric_key TEXT PRIMARY KEY,
        display_name TEXT NOT NULL,
        zh_name TEXT NOT NULL,
        category TEXT NOT NULL,
        canonical_unit TEXT NOT NULL,
        direction TEXT NOT NULL,
        kind TEXT NOT NULL,
        aliases_json TEXT NOT NULL,
        unit_rules_json TEXT NOT NULL,
        general_definition_zh TEXT NOT NULL,
        general_formula TEXT
      );
    `)
    this.seedBuiltinRegistry()
  }

  private seedBuiltinRegistry(): void {
    const stmt = this.#db.prepare(`
      INSERT OR IGNORE INTO metric_registry(
        metric_key, display_name, zh_name, category, canonical_unit, direction,
        kind, aliases_json, unit_rules_json, general_definition_zh, general_formula
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    for (const m of BUILTIN_METRIC_REGISTRY) {
      stmt.run(
        m.metricKey,
        m.displayName,
        m.zhName,
        m.category,
        m.canonicalUnit,
        m.direction,
        m.kind,
        JSON.stringify(m.aliases),
        JSON.stringify(m.unitRules),
        m.generalDefinitionZh,
        m.generalFormula ?? null,
      )
    }
  }

  private parseRegistryRow(row: Record<string, unknown>): MetricRegistryEntry {
    return {
      metricKey: String(row.metric_key),
      displayName: String(row.display_name),
      zhName: String(row.zh_name),
      category: String(row.category) as MetricCategory,
      canonicalUnit: String(row.canonical_unit),
      direction: String(row.direction) as ExperimentMetricDirection,
      kind: String(row.kind) as MetricUnitKind,
      aliases: JSON.parse(String(row.aliases_json)) as string[],
      unitRules: JSON.parse(String(row.unit_rules_json)) as MetricUnitRule[],
      generalDefinitionZh: String(row.general_definition_zh),
      ...(row.general_formula ? { generalFormula: String(row.general_formula) } : {}),
    }
  }

  upsertMetricRegistry(entry: MetricRegistryEntry): MetricRegistryEntry {
    const key = norm(entry.metricKey)
    if (!key) throw new WorkspaceError('EXPERIMENT_V2_INVALID', 'metricKey 不能为空')
    return this.transaction(() => {
      this.#db.prepare(`
        INSERT INTO metric_registry(
          metric_key, display_name, zh_name, category, canonical_unit, direction,
          kind, aliases_json, unit_rules_json, general_definition_zh, general_formula
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(metric_key) DO UPDATE SET
          display_name = excluded.display_name,
          zh_name = excluded.zh_name,
          category = excluded.category,
          canonical_unit = excluded.canonical_unit,
          direction = excluded.direction,
          kind = excluded.kind,
          aliases_json = excluded.aliases_json,
          unit_rules_json = excluded.unit_rules_json,
          general_definition_zh = excluded.general_definition_zh,
          general_formula = excluded.general_formula
      `).run(
        key,
        entry.displayName.trim(),
        entry.zhName.trim(),
        entry.category,
        entry.canonicalUnit.trim(),
        entry.direction,
        entry.kind,
        JSON.stringify(entry.aliases),
        JSON.stringify(entry.unitRules),
        entry.generalDefinitionZh.trim(),
        entry.generalFormula?.trim() || null,
      )
      return this.getMetricRegistry(key)!
    })
  }

  getMetricRegistry(metricKey: string): MetricRegistryEntry | undefined {
    const row = this.#db.prepare('SELECT * FROM metric_registry WHERE metric_key = ?').get(norm(metricKey)) as Record<string, unknown> | undefined
    return row ? this.parseRegistryRow(row) : undefined
  }

  listMetricRegistry(): MetricRegistryEntry[] {
    const rows = this.#db.prepare('SELECT * FROM metric_registry ORDER BY metric_key ASC').all() as Record<string, unknown>[]
    return rows.map(r => this.parseRegistryRow(r))
  }

  resolveMetricRegistry(nameOrKey: string): MetricRegistryEntry | undefined {
    const needle = norm(nameOrKey)
    if (!needle) return undefined
    const direct = this.getMetricRegistry(needle)
    if (direct) return direct
    return this.listMetricRegistry().find(
      m => norm(m.displayName) === needle || m.aliases.some(a => norm(a) === needle),
    )
  }

  saveTableStructure(input: SaveTableStructureInput): TableStructureRecord {
    const paperId = input.paperId.trim()
    const parseId = input.parseId.trim()
    const docChecksum = input.docChecksum.trim()
    if (!paperId || !parseId || !docChecksum) {
      throw new WorkspaceError('EXPERIMENT_V2_INVALID', 'table_structures 必须提供 paperId、parseId 与 docChecksum')
    }
    if (!Array.isArray(input.cells) || input.cells.length === 0) {
      throw new WorkspaceError('EXPERIMENT_V2_INVALID', 'table_structures 至少包含 1 个单元格')
    }
    const tableId = input.tableId?.trim() || stableHashId('tbl', [paperId, parseId, input.caption, String(input.page ?? '')])
    const now = Date.now()
    const record: TableStructureRecord = {
      tableId,
      paperId,
      parseId,
      docChecksum,
      page: typeof input.page === 'number' ? input.page : null,
      caption: input.caption.trim(),
      footnotes: (input.footnotes ?? '').trim(),
      method: input.method,
      headerRows: Math.max(0, Math.trunc(input.headerRows)),
      cells: input.cells,
      gridQuality: input.gridQuality,
      ...(input.figureMaterialId?.trim() ? { figureMaterialId: input.figureMaterialId.trim() } : {}),
      updatedAt: now,
    }
    return this.transaction(() => {
      this.#db.prepare(`
        INSERT INTO table_structures(
          table_id, paper_id, parse_id, doc_checksum, page, caption, footnotes,
          method, header_rows, cells_json, grid_quality, figure_material_id, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(table_id) DO UPDATE SET
          parse_id = excluded.parse_id,
          doc_checksum = excluded.doc_checksum,
          page = excluded.page,
          caption = excluded.caption,
          footnotes = excluded.footnotes,
          method = excluded.method,
          header_rows = excluded.header_rows,
          cells_json = excluded.cells_json,
          grid_quality = excluded.grid_quality,
          figure_material_id = excluded.figure_material_id,
          updated_at = excluded.updated_at
      `).run(
        record.tableId,
        record.paperId,
        record.parseId,
        record.docChecksum,
        record.page,
        record.caption,
        record.footnotes,
        record.method,
        record.headerRows,
        JSON.stringify(record.cells),
        record.gridQuality,
        record.figureMaterialId ?? null,
        record.updatedAt,
      )
      return record
    })
  }

  getTableStructure(tableId: string): TableStructureRecord | undefined {
    const row = this.#db.prepare('SELECT * FROM table_structures WHERE table_id = ?').get(tableId.trim()) as Record<string, unknown> | undefined
    if (!row) return undefined
    return {
      tableId: String(row.table_id),
      paperId: String(row.paper_id),
      parseId: String(row.parse_id),
      docChecksum: String(row.doc_checksum),
      page: row.page === null ? null : Number(row.page),
      caption: String(row.caption),
      footnotes: String(row.footnotes),
      method: String(row.method) as TableExtractionMethod,
      headerRows: Number(row.header_rows),
      cells: JSON.parse(String(row.cells_json)) as TableCellRecord[],
      gridQuality: String(row.grid_quality) as TableGridQuality,
      ...(row.figure_material_id ? { figureMaterialId: String(row.figure_material_id) } : {}),
      updatedAt: Number(row.updated_at),
    }
  }

  listTableStructures(paperId: string, parseId?: string): TableStructureRecord[] {
    const rows = parseId
      ? (this.#db.prepare('SELECT table_id FROM table_structures WHERE paper_id = ? AND parse_id = ? ORDER BY page ASC, table_id ASC').all(paperId.trim(), parseId.trim()) as Record<string, unknown>[])
      : (this.#db.prepare('SELECT table_id FROM table_structures WHERE paper_id = ? ORDER BY updated_at DESC').all(paperId.trim()) as Record<string, unknown>[])
    return rows.map(r => this.getTableStructure(String(r.table_id))!).filter(Boolean)
  }

  saveEvidence(input: SaveEvidenceInput): ExperimentEvidenceRecord {
    const paperId = input.paperId.trim()
    const docChecksum = input.docChecksum.trim()
    const rawText = input.rawText.trim()
    if (!paperId || !rawText) {
      throw new WorkspaceError('EXPERIMENT_V2_INVALID', 'evidence 必须提供 paperId 与非空 rawText')
    }
    if (input.status === 'live' && !docChecksum) {
      throw new WorkspaceError('EXPERIMENT_V2_INVALID', 'live 状态 evidence 必须提供 docChecksum')
    }
    let resolvedPage: number | null = typeof input.page === 'number' ? input.page : null

    if (input.kind === 'table_cell') {
      const tableId = input.tableId?.trim() ?? ''
      if (!tableId || typeof input.r !== 'number' || typeof input.c !== 'number') {
        throw new WorkspaceError('EXPERIMENT_V2_INVALID', 'table_cell 证据必须提供 tableId 与行列坐标 (r, c)')
      }
      if (input.status === 'live') {
        const tbl = this.getTableStructure(tableId)
        if (!tbl || tbl.paperId !== paperId) {
          throw new WorkspaceError('EXPERIMENT_V2_EVIDENCE_INVALID', `关联表格不存在：${tableId}`)
        }
        if (tbl.docChecksum !== docChecksum) {
          throw new WorkspaceError('EXPERIMENT_V2_EVIDENCE_INVALID', 'table_cell 证据 docChecksum 与表格不一致')
        }
        const cell = tbl.cells.find(
          cellItem =>
            input.r! >= cellItem.r &&
            input.r! < cellItem.r + Math.max(1, cellItem.rs) &&
            input.c! >= cellItem.c &&
            input.c! < cellItem.c + Math.max(1, cellItem.cs),
        )
        if (!cell) {
          throw new WorkspaceError('EXPERIMENT_V2_EVIDENCE_INVALID', `表格 ${tableId} 不存在坐标 (${input.r}, ${input.c}) 的单元格`)
        }
        if (norm(cell.text) !== norm(rawText)) {
          throw new WorkspaceError('EXPERIMENT_V2_EVIDENCE_MISMATCH', `table_cell 原文 "${rawText}" 与表格单元格 "${cell.text}" 不一致`)
        }
        if (resolvedPage === null) resolvedPage = tbl.page
      }
    } else {
      const sentenceId = input.sentenceId?.trim() ?? ''
      if (!sentenceId) {
        throw new WorkspaceError('EXPERIMENT_V2_INVALID', 'sentence 证据必须提供 sentenceId')
      }
      if (input.status === 'live') {
        const hasSentencesTable = this.#db
          .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'paper_sentences'")
          .get()
        if (!hasSentencesTable) {
          throw new WorkspaceError('EXPERIMENT_V2_EVIDENCE_INVALID', 'paper_sentences 表不存在，无法校验 live 句级证据')
        }
        const sRow = this.#db
          .prepare('SELECT doc, document_checksum, page FROM paper_sentences WHERE sentence_id = ? AND paper_id = ?')
          .get(sentenceId, paperId) as Record<string, unknown> | undefined
        if (!sRow) {
          throw new WorkspaceError('EXPERIMENT_V2_EVIDENCE_INVALID', `句级锚点不存在：${sentenceId}`)
        }
        if (String(sRow.document_checksum) !== docChecksum) {
          throw new WorkspaceError('EXPERIMENT_V2_EVIDENCE_INVALID', 'sentence 证据 docChecksum 与句级锚点不匹配')
        }
        const sDoc = JSON.parse(String(sRow.doc)) as { originalText?: string }
        const originalText = (sDoc.originalText ?? '').trim()
        if (norm(originalText) !== norm(rawText) && !originalText.includes(rawText)) {
          throw new WorkspaceError('EXPERIMENT_V2_EVIDENCE_MISMATCH', 'sentence 证据 rawText 必须与原文句级锚点一致或是其连续原文片段')
        }
        if (resolvedPage === null && sRow.page !== null && sRow.page !== undefined) {
          resolvedPage = Number(sRow.page)
        }
      }
    }

    const evidenceId = input.evidenceId?.trim() || `ev-${randomUUID().slice(0, 16)}`
    const now = Date.now()
    const record: ExperimentEvidenceRecord = {
      evidenceId,
      paperId,
      kind: input.kind,
      docChecksum,
      status: input.status,
      rawText,
      page: resolvedPage,
      ...(input.tableId?.trim() ? { tableId: input.tableId.trim() } : {}),
      ...(typeof input.r === 'number' ? { r: Math.trunc(input.r) } : {}),
      ...(typeof input.c === 'number' ? { c: Math.trunc(input.c) } : {}),
      ...(input.rowHeader?.trim() ? { rowHeader: input.rowHeader.trim() } : {}),
      ...(input.colHeaderPath ? { colHeaderPath: input.colHeaderPath.map(s => s.trim()) } : {}),
      ...(input.sentenceId?.trim() ? { sentenceId: input.sentenceId.trim() } : {}),
      ...(typeof input.charStart === 'number' ? { charStart: Math.trunc(input.charStart) } : {}),
      ...(typeof input.charEnd === 'number' ? { charEnd: Math.trunc(input.charEnd) } : {}),
      ...(input.unanchoredReason?.trim() ? { unanchoredReason: input.unanchoredReason.trim() } : {}),
      updatedAt: now,
    }
    return this.transaction(() => {
      this.#db.prepare(`
        INSERT INTO evidence(
          evidence_id, paper_id, kind, doc_checksum, status, table_id, r, c,
          row_header, col_header_path_json, raw_text, page, sentence_id,
          char_start, char_end, unanchored_reason, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(evidence_id) DO UPDATE SET
          doc_checksum = excluded.doc_checksum,
          status = excluded.status,
          table_id = excluded.table_id,
          r = excluded.r,
          c = excluded.c,
          row_header = excluded.row_header,
          col_header_path_json = excluded.col_header_path_json,
          raw_text = excluded.raw_text,
          page = excluded.page,
          sentence_id = excluded.sentence_id,
          char_start = excluded.char_start,
          char_end = excluded.char_end,
          unanchored_reason = excluded.unanchored_reason,
          updated_at = excluded.updated_at
      `).run(
        record.evidenceId,
        record.paperId,
        record.kind,
        record.docChecksum,
        record.status,
        record.tableId ?? null,
        record.r ?? null,
        record.c ?? null,
        record.rowHeader ?? null,
        record.colHeaderPath ? JSON.stringify(record.colHeaderPath) : null,
        record.rawText,
        record.page ?? null,
        record.sentenceId ?? null,
        record.charStart ?? null,
        record.charEnd ?? null,
        record.unanchoredReason ?? null,
        record.updatedAt,
      )
      return record
    })
  }

  getEvidence(evidenceId: string): ExperimentEvidenceRecord | undefined {
    const row = this.#db.prepare('SELECT * FROM evidence WHERE evidence_id = ?').get(evidenceId.trim()) as Record<string, unknown> | undefined
    if (!row) return undefined
    return {
      evidenceId: String(row.evidence_id),
      paperId: String(row.paper_id),
      kind: String(row.kind) as ExperimentEvidenceKind,
      docChecksum: String(row.doc_checksum),
      status: String(row.status) as ProvenanceStatus,
      rawText: String(row.raw_text),
      page: row.page === null ? null : Number(row.page),
      ...(row.table_id ? { tableId: String(row.table_id) } : {}),
      ...(row.r !== null && row.r !== undefined ? { r: Number(row.r) } : {}),
      ...(row.c !== null && row.c !== undefined ? { c: Number(row.c) } : {}),
      ...(row.row_header ? { rowHeader: String(row.row_header) } : {}),
      ...(row.col_header_path_json ? { colHeaderPath: JSON.parse(String(row.col_header_path_json)) as string[] } : {}),
      ...(row.sentence_id ? { sentenceId: String(row.sentence_id) } : {}),
      ...(row.char_start !== null && row.char_start !== undefined ? { charStart: Number(row.char_start) } : {}),
      ...(row.char_end !== null && row.char_end !== undefined ? { charEnd: Number(row.char_end) } : {}),
      ...(row.unanchored_reason ? { unanchoredReason: String(row.unanchored_reason) } : {}),
      updatedAt: Number(row.updated_at),
    }
  }

  upsertMethod(input: UpsertExpMethodInput): ExpMethodRecord {
    const paperId = input.paperId.trim()
    const name = input.name.trim()
    if (!paperId || !name) {
      throw new WorkspaceError('EXPERIMENT_V2_INVALID', 'exp_methods 必须提供 paperId 与 method name')
    }
    const methodId = input.methodId?.trim() || stableHashId('mth', [paperId, name])
    const components = input.components ?? []
    const hyperparams = input.hyperparams ?? []
    const archSummaryZh = (input.archSummaryZh ?? '').trim()
    const profileLevel: MethodProfileLevel =
      input.profileLevel ??
      (archSummaryZh && (components.length > 0 || hyperparams.length > 0)
        ? 'rich'
        : archSummaryZh || components.length > 0 || hyperparams.length > 0
          ? 'basic'
          : 'name_only')
    const now = Date.now()
    const record: ExpMethodRecord = {
      methodId,
      paperId,
      name,
      isProposed: Boolean(input.isProposed),
      archSummaryZh,
      components,
      hyperparams,
      ...(input.archFigureId?.trim() ? { archFigureId: input.archFigureId.trim() } : {}),
      methodSentenceIds: [...new Set((input.methodSentenceIds ?? []).map(s => s.trim()).filter(Boolean))],
      profileLevel,
      migrationStatus: input.migrationStatus ?? 'v2_ready',
      updatedAt: now,
    }
    return this.transaction(() => {
      this.#db.prepare(`
        INSERT INTO exp_methods(
          method_id, paper_id, name, is_proposed, arch_summary_zh,
          components_json, hyperparams_json, arch_figure_id,
          method_sentence_ids_json, profile_level, migration_status, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(method_id) DO UPDATE SET
          name = excluded.name,
          is_proposed = excluded.is_proposed,
          arch_summary_zh = excluded.arch_summary_zh,
          components_json = excluded.components_json,
          hyperparams_json = excluded.hyperparams_json,
          arch_figure_id = excluded.arch_figure_id,
          method_sentence_ids_json = excluded.method_sentence_ids_json,
          profile_level = excluded.profile_level,
          migration_status = excluded.migration_status,
          updated_at = excluded.updated_at
      `).run(
        record.methodId,
        record.paperId,
        record.name,
        record.isProposed ? 1 : 0,
        record.archSummaryZh,
        JSON.stringify(record.components),
        JSON.stringify(record.hyperparams),
        record.archFigureId ?? null,
        JSON.stringify(record.methodSentenceIds),
        record.profileLevel,
        record.migrationStatus,
        record.updatedAt,
      )
      return record
    })
  }

  getMethod(methodId: string): ExpMethodRecord | undefined {
    const row = this.#db.prepare('SELECT * FROM exp_methods WHERE method_id = ?').get(methodId.trim()) as Record<string, unknown> | undefined
    if (!row) return undefined
    return {
      methodId: String(row.method_id),
      paperId: String(row.paper_id),
      name: String(row.name),
      isProposed: Number(row.is_proposed) === 1,
      archSummaryZh: String(row.arch_summary_zh),
      components: JSON.parse(String(row.components_json)) as ExpMethodComponent[],
      hyperparams: JSON.parse(String(row.hyperparams_json)) as ExpMethodHyperparam[],
      ...(row.arch_figure_id ? { archFigureId: String(row.arch_figure_id) } : {}),
      methodSentenceIds: JSON.parse(String(row.method_sentence_ids_json)) as string[],
      profileLevel: String(row.profile_level) as MethodProfileLevel,
      migrationStatus: String(row.migration_status) as ExperimentMigrationStatus,
      updatedAt: Number(row.updated_at),
    }
  }

  listMethods(paperId?: string): ExpMethodRecord[] {
    const rows = paperId
      ? (this.#db.prepare('SELECT method_id FROM exp_methods WHERE paper_id = ? ORDER BY is_proposed DESC, name ASC').all(paperId.trim()) as Record<string, unknown>[])
      : (this.#db.prepare('SELECT method_id FROM exp_methods ORDER BY updated_at DESC').all() as Record<string, unknown>[])
    return rows.map(r => this.getMethod(String(r.method_id))!).filter(Boolean)
  }

  upsertRun(input: UpsertExpRunInput): ExpRunRecord {
    const paperId = input.paperId.trim()
    const methodId = input.methodId.trim()
    const dataset = input.dataset.trim()
    const publishedYm = input.publishedYm.trim()
    if (!paperId || !methodId || !dataset) {
      throw new WorkspaceError('EXPERIMENT_V2_INVALID', 'exp_runs 必须提供 paperId、methodId 与 dataset')
    }
    if (publishedYm && !YM_RE.test(publishedYm)) {
      throw new WorkspaceError('EXPERIMENT_V2_INVALID', `publishedYm 须为 YYYY-MM 或 YYYY，收到：${input.publishedYm}`)
    }
    const method = this.getMethod(methodId)
    if (!method || method.paperId !== paperId) {
      throw new WorkspaceError('EXPERIMENT_V2_INVALID', `关联方法不存在或不属于论文 ${paperId}：${methodId}`)
    }
    const variantLabel = (input.variantLabel ?? '').trim()
    const split = (input.split ?? '').trim()
    const modality = (input.modality ?? '').trim()
    const runId = input.runId?.trim() || stableHashId('run', [methodId, dataset, split, input.runKind, variantLabel])
    const publishedPrecision: ExpPublishedPrecision =
      input.publishedPrecision ?? (publishedYm.length === 7 ? 'month' : publishedYm.length === 4 ? 'year' : 'unknown')
    const now = Date.now()
    const record: ExpRunRecord = {
      runId,
      paperId,
      methodId,
      runKind: input.runKind,
      variantLabel,
      taskDomain: (input.taskDomain ?? 'General').trim() || 'General',
      dataset,
      split,
      modality,
      resolution: (input.resolution ?? '').trim(),
      hardware: (input.hardware ?? '').trim(),
      protocol: (input.protocol ?? '').trim(),
      extra: input.extra ?? {},
      compareKey: computeCompareKey(dataset, split, modality),
      extractionMode: input.extractionMode,
      publishedYm,
      publishedPrecision,
      migrationStatus: input.migrationStatus ?? 'v2_ready',
      updatedAt: now,
    }
    return this.transaction(() => {
      this.#db.prepare(`
        INSERT INTO exp_runs(
          run_id, paper_id, method_id, run_kind, variant_label, task_domain,
          dataset, split, modality, resolution, hardware, protocol, extra_json,
          compare_key, extraction_mode, published_ym, published_precision, migration_status, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(run_id) DO UPDATE SET
          run_kind = excluded.run_kind,
          variant_label = excluded.variant_label,
          task_domain = excluded.task_domain,
          dataset = excluded.dataset,
          split = excluded.split,
          modality = excluded.modality,
          resolution = excluded.resolution,
          hardware = excluded.hardware,
          protocol = excluded.protocol,
          extra_json = excluded.extra_json,
          compare_key = excluded.compare_key,
          extraction_mode = excluded.extraction_mode,
          published_ym = excluded.published_ym,
          published_precision = excluded.published_precision,
          migration_status = excluded.migration_status,
          updated_at = excluded.updated_at
      `).run(
        record.runId,
        record.paperId,
        record.methodId,
        record.runKind,
        record.variantLabel,
        record.taskDomain,
        record.dataset,
        record.split,
        record.modality,
        record.resolution,
        record.hardware,
        record.protocol,
        JSON.stringify(record.extra),
        record.compareKey,
        record.extractionMode,
        record.publishedYm,
        record.publishedPrecision,
        record.migrationStatus,
        record.updatedAt,
      )
      return record
    })
  }

  getRun(runId: string): ExpRunRecord | undefined {
    const row = this.#db.prepare('SELECT * FROM exp_runs WHERE run_id = ?').get(runId.trim()) as Record<string, unknown> | undefined
    if (!row) return undefined
    return {
      runId: String(row.run_id),
      paperId: String(row.paper_id),
      methodId: String(row.method_id),
      runKind: String(row.run_kind) as ExpRunKind,
      variantLabel: String(row.variant_label),
      taskDomain: String(row.task_domain),
      dataset: String(row.dataset),
      split: String(row.split),
      modality: String(row.modality),
      resolution: String(row.resolution),
      hardware: String(row.hardware),
      protocol: String(row.protocol),
      extra: JSON.parse(String(row.extra_json)) as Record<string, unknown>,
      compareKey: String(row.compare_key),
      extractionMode: String(row.extraction_mode) as ExpExtractionMode,
      publishedYm: String(row.published_ym),
      publishedPrecision: String(row.published_precision) as ExpPublishedPrecision,
      migrationStatus: String(row.migration_status) as ExperimentMigrationStatus,
      updatedAt: Number(row.updated_at),
    }
  }

  listRuns(paperId?: string): ExpRunRecord[] {
    const rows = paperId
      ? (this.#db.prepare('SELECT run_id FROM exp_runs WHERE paper_id = ? ORDER BY updated_at DESC').all(paperId.trim()) as Record<string, unknown>[])
      : (this.#db.prepare('SELECT run_id FROM exp_runs ORDER BY updated_at DESC').all() as Record<string, unknown>[])
    return rows.map(r => this.getRun(String(r.run_id))!).filter(Boolean)
  }

  upsertMetric(input: UpsertExpMetricInput): ExpMetricRecord {
    const run = this.getRun(input.runId)
    if (!run) {
      throw new WorkspaceError('EXPERIMENT_V2_INVALID', `exp_runs 记录不存在：${input.runId}`)
    }
    if (!Number.isFinite(input.rawValue)) {
      throw new WorkspaceError('EXPERIMENT_V2_INVALID', '指标数值 rawValue 必须为有限数字')
    }
    const spec = this.resolveMetricRegistry(input.metricKey)
    const metricKey = spec ? spec.metricKey : norm(input.metricKey)
    if (!metricKey) {
      throw new WorkspaceError('EXPERIMENT_V2_INVALID', 'metricKey 不能为空')
    }
    const rawUnit = (input.rawUnit ?? '').trim()
    const conv = canonicalizeMetricValue(input.rawValue, rawUnit, spec)
    if (!conv.unitCompatible) {
      throw new WorkspaceError(
        'EXPERIMENT_V2_UNIT_INCOMPATIBLE',
        `指标 ${metricKey} 不接受单位 "${rawUnit}"（规范单位：${spec?.canonicalUnit || '无单位'}）`,
      )
    }
    let verified: ExpMetricVerifiedKind = 'manual'
    let evidenceId: string | null = input.evidenceId?.trim() || null
    if (run.extractionMode !== 'manual') {
      if (!evidenceId) {
        throw new WorkspaceError('EXPERIMENT_V2_EVIDENCE_REQUIRED', `自动抽取指标 ${metricKey} 必须绑定 table_cell 或 sentence 硬溯源 evidenceId`)
      }
      const ev = this.getEvidence(evidenceId)
      if (!ev || ev.paperId !== run.paperId) {
        throw new WorkspaceError('EXPERIMENT_V2_EVIDENCE_INVALID', `硬溯源证据不存在或跨论文错绑：${evidenceId}`)
      }
      verified = verifyValueInEvidence(ev, input.rawValue, Boolean(input.allowRounded))
    } else if (evidenceId) {
      const ev = this.getEvidence(evidenceId)
      if (!ev) throw new WorkspaceError('EXPERIMENT_V2_EVIDENCE_INVALID', `硬溯源证据不存在：${evidenceId}`)
      if (ev.status === 'live') {
        verified = verifyValueInEvidence(ev, input.rawValue, Boolean(input.allowRounded))
      }
    }

    const metricRowId = input.metricRowId?.trim() || stableHashId('mtr', [run.runId, metricKey, evidenceId ?? 'manual'])
    const displayName = input.displayName?.trim() || spec?.displayName || input.metricKey.trim()
    const direction: ExperimentMetricDirection = input.direction ?? spec?.direction ?? 'neutral'
    const record: ExpMetricRecord = {
      metricRowId,
      runId: run.runId,
      metricKey,
      displayName,
      rawValue: input.rawValue,
      rawUnit,
      ...(typeof input.std === 'number' && Number.isFinite(input.std) ? { std: input.std } : {}),
      canonicalValue: conv.canonicalValue,
      canonicalUnit: conv.canonicalUnit,
      direction,
      verified,
      evidenceId,
      ...(input.derivation ? { derivation: input.derivation } : {}),
    }
    return this.transaction(() => {
      this.#db.prepare(`
        INSERT INTO exp_metrics(
          metric_row_id, run_id, metric_key, display_name, raw_value, raw_unit,
          std, canonical_value, canonical_unit, direction, verified, evidence_id, derivation_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(metric_row_id) DO UPDATE SET
          display_name = excluded.display_name,
          raw_value = excluded.raw_value,
          raw_unit = excluded.raw_unit,
          std = excluded.std,
          canonical_value = excluded.canonical_value,
          canonical_unit = excluded.canonical_unit,
          direction = excluded.direction,
          verified = excluded.verified,
          evidence_id = excluded.evidence_id,
          derivation_json = excluded.derivation_json
      `).run(
        record.metricRowId,
        record.runId,
        record.metricKey,
        record.displayName,
        record.rawValue,
        record.rawUnit,
        record.std ?? null,
        record.canonicalValue,
        record.canonicalUnit,
        record.direction,
        record.verified,
        record.evidenceId,
        record.derivation ? JSON.stringify(record.derivation) : null,
      )
      this.emitEvent?.('experiment.v2.metric.upserted', { runId: run.runId, metricKey: record.metricKey })
      return record
    })
  }

  listMetricsForRun(runId: string): ExpMetricRecord[] {
    const rows = this.#db.prepare('SELECT * FROM exp_metrics WHERE run_id = ? ORDER BY metric_key ASC').all(runId.trim()) as Record<string, unknown>[]
    return rows.map(row => {
      const parsedDerivation = row.derivation_json ? (JSON.parse(String(row.derivation_json)) as MetricDerivationInfo) : undefined
      return {
        metricRowId: String(row.metric_row_id),
        runId: String(row.run_id),
        metricKey: String(row.metric_key),
        displayName: String(row.display_name),
        rawValue: Number(row.raw_value),
        rawUnit: String(row.raw_unit),
        ...(row.std !== null && row.std !== undefined ? { std: Number(row.std) } : {}),
        canonicalValue: Number(row.canonical_value),
        canonicalUnit: String(row.canonical_unit),
        direction: String(row.direction) as ExperimentMetricDirection,
        verified: String(row.verified) as ExpMetricVerifiedKind,
        evidenceId: row.evidence_id ? String(row.evidence_id) : null,
        ...(parsedDerivation ? { derivation: parsedDerivation } : {}),
      }
    })
  }

  reanchorForPaper(paperId: string, newParseId: string): { liveCount: number; staleCount: number } {
    const pid = paperId.trim()
    const parseId = newParseId.trim()
    const newTables = this.listTableStructures(pid, parseId)
    const hasSentences = Boolean(
      this.#db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'paper_sentences'").get(),
    )
    const newSentences = hasSentences
      ? (this.#db.prepare('SELECT sentence_id, document_checksum, page, doc FROM paper_sentences WHERE paper_id = ? AND parse_id = ?').all(pid, parseId) as Record<string, unknown>[])
      : []

    let liveCount = 0
    let staleCount = 0
    const now = Date.now()
    const allEvRows = this.#db
      .prepare('SELECT evidence_id FROM evidence WHERE paper_id = ?')
      .all(pid) as Record<string, unknown>[]

    return this.transaction(() => {
      for (const row of allEvRows) {
        const ev = this.getEvidence(String(row.evidence_id))
        if (!ev || ev.status === 'unanchored') continue
        if (ev.kind === 'sentence') {
          const targetNorm = norm(ev.rawText)
          const matches = newSentences.filter(s => {
            const doc = JSON.parse(String(s.doc)) as { originalText?: string }
            return norm(doc.originalText ?? '') === targetNorm
          })
          if (matches.length === 1) {
            const hit = matches[0]!
            const hitPage = hit.page === null || hit.page === undefined ? null : Number(hit.page)
            this.#db.prepare(`
              UPDATE evidence SET status = 'live', sentence_id = ?, doc_checksum = ?, page = ?, updated_at = ?
              WHERE evidence_id = ?
            `).run(String(hit.sentence_id), String(hit.document_checksum), hitPage, now, ev.evidenceId)
            liveCount += 1
          } else {
            this.#db.prepare(`UPDATE evidence SET status = 'stale', updated_at = ? WHERE evidence_id = ?`).run(now, ev.evidenceId)
            staleCount += 1
          }
        } else {
          const oldTable = ev.tableId ? this.getTableStructure(ev.tableId) : undefined
          const captionNorm = norm(oldTable?.caption ?? '')
          const rowNorm = norm(ev.rowHeader ?? '')
          const expectedVal = parsePrimaryTableCellNumber(ev.rawText)
          const candidateHits: { tbl: TableStructureRecord; cell: TableCellRecord }[] = []
          for (const tbl of newTables) {
            if (captionNorm && norm(tbl.caption) !== captionNorm) continue
            const rowIndices = rowNorm
              ? new Set(tbl.cells.filter(c => c.c === 0 && norm(c.text) === rowNorm).map(c => c.r))
              : null
            for (const cell of tbl.cells) {
              if (rowIndices && !rowIndices.has(cell.r)) continue
              if (norm(cell.text) === norm(ev.rawText)) {
                candidateHits.push({ tbl, cell })
              } else if (expectedVal !== null && parsePrimaryTableCellNumber(cell.text) === expectedVal && rowIndices) {
                candidateHits.push({ tbl, cell })
              }
            }
          }
          if (candidateHits.length === 1) {
            const hit = candidateHits[0]!
            this.#db.prepare(`
              UPDATE evidence SET status = 'live', table_id = ?, r = ?, c = ?, doc_checksum = ?, page = ?, raw_text = ?, updated_at = ?
              WHERE evidence_id = ?
            `).run(hit.tbl.tableId, hit.cell.r, hit.cell.c, hit.tbl.docChecksum, hit.tbl.page, hit.cell.text, now, ev.evidenceId)
            liveCount += 1
          } else {
            this.#db.prepare(`UPDATE evidence SET status = 'stale', updated_at = ? WHERE evidence_id = ?`).run(now, ev.evidenceId)
            staleCount += 1
          }
        }
      }
      return { liveCount, staleCount }
    })
  }

  private withFallbackDerivation(metric: ExpMetricRecord, spec: MetricRegistryEntry | undefined): ExpMetricRecord {
    if (metric.derivation) return metric
    if (!spec) return metric
    return {
      ...metric,
      derivation: {
        source: 'general_knowledge',
        zhSummary: spec.generalDefinitionZh,
        ...(spec.generalFormula ? { formula: spec.generalFormula } : {}),
      },
    }
  }

  compareCrossPaper(query: ExperimentV2CompareQuery = {}): ExperimentV2CompareResult {
    const cap = Math.max(1, Math.min(200, Math.trunc(query.limit ?? 100)))
    const wantedMetrics = query.metricKeys?.length
      ? new Set(query.metricKeys.map(k => this.resolveMetricRegistry(k)?.metricKey ?? norm(k)))
      : null
    const runs = this.listRuns(query.paperId).filter(run => {
      if (query.taskDomain && norm(run.taskDomain) !== norm(query.taskDomain)) return false
      if (query.dataset && !norm(run.dataset).includes(norm(query.dataset))) return false
      if (query.split && norm(run.split) !== norm(query.split)) return false
      if (query.modality && norm(run.modality) !== norm(query.modality)) return false
      if (query.hardware && !norm(run.hardware).includes(norm(query.hardware))) return false
      if (query.runKind && run.runKind !== query.runKind) return false
      return true
    })

    const oursMap = new Map<string, { canonicalValue: number; canonicalUnit: string; direction: ExperimentMetricDirection; category: MetricCategory }>()
    if (query.ours) {
      for (const om of query.ours.metrics) {
        if (!Number.isFinite(om.value)) {
          throw new WorkspaceError('EXPERIMENT_V2_INVALID', `Ours 指标 ${om.metricKey} 数值无效`)
        }
        const spec = this.resolveMetricRegistry(om.metricKey)
        const key = spec ? spec.metricKey : norm(om.metricKey)
        const conv = canonicalizeMetricValue(om.value, om.unit ?? '', spec)
        if (!conv.unitCompatible) {
          throw new WorkspaceError('EXPERIMENT_V2_UNIT_INCOMPATIBLE', `Ours 指标 ${key} 单位 "${om.unit}" 不兼容`)
        }
        oursMap.set(key, {
          canonicalValue: conv.canonicalValue,
          canonicalUnit: conv.canonicalUnit,
          direction: om.direction ?? spec?.direction ?? 'neutral',
          category: spec?.category ?? 'accuracy',
        })
      }
    }

    const colSet = new Set<string>()
    const rows: ExperimentV2CompareRow[] = []

    for (const run of runs.slice(0, cap)) {
      const method = this.getMethod(run.methodId)
      if (!method) continue
      const rawMetrics = this.listMetricsForRun(run.runId).filter(m => !wantedMetrics || wantedMetrics.has(m.metricKey))
      if (rawMetrics.length === 0) continue

      const cells: Record<string, ExperimentV2CompareCell> = {}
      let hasHardBlocker = false
      let hasDirectMatch = false

      for (const rawMetric of rawMetrics) {
        colSet.add(rawMetric.metricKey)
        const spec = this.getMetricRegistry(rawMetric.metricKey)
        const category: MetricCategory = spec?.category ?? (rawMetric.direction === 'neutral' ? 'neutral' : 'accuracy')
        const evidence = rawMetric.evidenceId ? this.getEvidence(rawMetric.evidenceId) ?? null : null
        const metric = this.withFallbackDerivation(rawMetric, spec)

        const oursMetric = query.ours ? oursMap.get(metric.metricKey) : undefined
        if (query.ours && oursMetric) {
          const comp = evaluateExperimentComparability(
            {
              dataset: query.ours.dataset,
              split: query.ours.split,
              modality: query.ours.modality,
              hardware: query.ours.hardware ?? '',
              metricKey: metric.metricKey,
              canonicalUnit: oursMetric.canonicalUnit,
              hasEvidence: false,
              evidenceStatus: 'unanchored',
              isManualOurs: true,
            },
            {
              dataset: run.dataset,
              split: run.split,
              modality: run.modality,
              hardware: run.hardware,
              metricKey: metric.metricKey,
              canonicalUnit: metric.canonicalUnit,
              hasEvidence: evidence !== null,
              evidenceStatus: evidence?.status ?? 'unanchored',
            },
            category,
          )
          if (!comp.canComputeDelta) {
            hasHardBlocker = true
            cells[metric.metricKey] = {
              metric,
              evidence,
              category,
              comparability: comp,
              oursCanonicalValue: oursMetric.canonicalValue,
              delta: null,
              outcome: 'not_comparable',
            }
          } else {
            hasDirectMatch = true
            const delta = Number((oursMetric.canonicalValue - metric.canonicalValue).toFixed(4))
            const formattedDelta = delta === 0 ? '0' : `${delta > 0 ? '+' : ''}${delta}`
            const dir = oursMetric.direction ?? metric.direction
            const outcome = computeMetricCompareOutcome(delta, dir, category)
            cells[metric.metricKey] = {
              metric,
              evidence,
              category,
              comparability: comp,
              oursCanonicalValue: oursMetric.canonicalValue,
              delta,
              formattedDelta,
              outcome,
            }
          }
        } else {
          const baselineReady =
            Boolean(norm(run.dataset) && norm(run.split) && norm(run.modality)) &&
            evidence !== null &&
            evidence.status === 'live' &&
            (category !== 'efficiency' || Boolean(norm(run.hardware)))
          if (!baselineReady) hasHardBlocker = true
          else hasDirectMatch = true
          cells[metric.metricKey] = {
            metric,
            evidence,
            category,
            comparability: null,
            delta: null,
            outcome: 'not_comparable',
          }
        }
      }

      const paperTitle = this.papers?.get(run.paperId)?.title ?? ''
      rows.push({
        run,
        method,
        paperTitle,
        comparableGroup: !hasHardBlocker && hasDirectMatch ? 'direct' : 'conditional',
        cells,
      })
    }

    const directRows = rows.filter(r => r.comparableGroup === 'direct')
    const conditionalRows = rows.filter(r => r.comparableGroup === 'conditional')
    return {
      metricColumns: [...colSet],
      rows: [...directRows, ...conditionalRows],
      directRows,
      conditionalRows,
    }
  }

  getMethodRecipe(methodId: string): ExperimentV2MethodRecipe | undefined {
    const method = this.getMethod(methodId)
    if (!method) return undefined
    const runs = this.#db
      .prepare('SELECT run_id FROM exp_runs WHERE method_id = ? ORDER BY updated_at DESC')
      .all(method.methodId) as Record<string, unknown>[]
    const hydrated = runs
      .map(r => this.getRun(String(r.run_id))!)
      .filter(Boolean)
      .map(run => ({
        run,
        metrics: this.listMetricsForRun(run.runId).map(raw => {
          const spec = this.getMetricRegistry(raw.metricKey)
          return {
            metric: this.withFallbackDerivation(raw, spec),
            evidence: raw.evidenceId ? this.getEvidence(raw.evidenceId) ?? null : null,
          }
        }),
      }))
    return {
      method,
      paperTitle: this.papers?.get(method.paperId)?.title ?? '',
      mainRuns: hydrated.filter(item => item.run.runKind !== 'ablation'),
      ablationRuns: hydrated.filter(item => item.run.runKind === 'ablation'),
    }
  }

  listMethodRecipes(paperId?: string): ExperimentV2MethodRecipe[] {
    return this.listMethods(paperId)
      .map(m => this.getMethodRecipe(m.methodId))
      .filter((r): r is ExperimentV2MethodRecipe => r !== undefined)
  }

  getLegacyMigrationSummary(): LegacyExperimentSummary {
    const hasLegacyTable = Boolean(
      this.#db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'experiment_entries'").get(),
    )
    const v2PaperRows = this.#db
      .prepare("SELECT DISTINCT paper_id FROM exp_runs WHERE migration_status = 'v2_ready'")
      .all() as Record<string, unknown>[]
    const v2ReadyPaperIds = v2PaperRows.map(r => String(r.paper_id))
    const v2Set = new Set(v2ReadyPaperIds)

    const pendingSet = new Set<string>(
      (this.#db
        .prepare("SELECT DISTINCT paper_id FROM exp_runs WHERE migration_status = 'legacy_pending'")
        .all() as Record<string, unknown>[]).map(r => String(r.paper_id)),
    )

    let legacyEntryCount = 0
    if (hasLegacyTable) {
      const countRow = this.#db.prepare('SELECT COUNT(*) AS n FROM experiment_entries').get() as Record<string, unknown> | undefined
      legacyEntryCount = Number(countRow?.n ?? 0)
      const legacyPapers = this.#db
        .prepare("SELECT DISTINCT paper_id FROM experiment_entries WHERE paper_id != ''")
        .all() as Record<string, unknown>[]
      for (const row of legacyPapers) {
        const pid = String(row.paper_id)
        if (!v2Set.has(pid)) pendingSet.add(pid)
      }
    }

    return {
      legacyEntryCount,
      legacyPendingPaperIds: [...pendingSet],
      v2ReadyPaperIds,
    }
  }

  markPaperMigrationStatus(paperId: string, status: ExperimentMigrationStatus): void {
    const pid = paperId.trim()
    const now = Date.now()
    this.transaction(() => {
      this.#db.prepare('UPDATE exp_methods SET migration_status = ?, updated_at = ? WHERE paper_id = ?').run(status, now, pid)
      this.#db.prepare('UPDATE exp_runs SET migration_status = ?, updated_at = ? WHERE paper_id = ?').run(status, now, pid)
    })
  }
}
