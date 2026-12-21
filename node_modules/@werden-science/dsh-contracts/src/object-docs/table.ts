import { type Codec, type Value, ObjectDocumentError, array, bool, dict, hash, obj, text, values } from './schema.ts'

export const tableKind = values(
  'summary_table',
  'parameter_sweep',
  'reproduction_diff',
  'literature_comparison',
)

export const tableSourceMode = values('script_generated', 'survey_extracted', 'manual_entry')

const rawTableDocument = obj({
  schemaVersion: values(1),
  kind: tableKind,
  sourceMode: tableSourceMode,
  'slotLabel?': text,
  headlineFinding: text,
  captionDraft: obj({
    title: text,
    footnotes: text,
  }),
  presentation: obj({
    decimals: values(1, 2, 3),
    highlightBest: bool,
    'baselineRowId?': text,
    'bestRowId?': text,
  }),
  provenance: obj({
    sourceKind: values('experiment', 'survey', 'dataset', 'manual'),
    'sourceObjectId?': text,
    sourceRunIds: array(text),
    'generatedByScriptPath?': text,
    'scriptSha256?': hash,
    'l1InputHash?': hash,
    'contentSha256?': hash,
  }),
  columns: array(obj({
    key: text,
    label: text,
    'unit?': text,
    role: values('group', 'metric', 'delta', 'p_value', 'meta'),
  })),
  rows: array(obj({
    id: text,
    label: text,
    values: dict(text),
    'stale?': bool,
  })),
  'upstreamStale?': bool,
})

export type TableKind = Value<typeof tableKind>
export type TableSourceMode = Value<typeof tableSourceMode>
export interface TableDocument extends Value<typeof rawTableDocument> {}

export const tableDocument: Codec<TableDocument> = {
  schema: rawTableDocument.schema,
  read(input, path) {
    const doc = rawTableDocument.read(input, path)
    if (
      doc.sourceMode === 'manual_entry'
      && (doc.provenance.scriptSha256 !== undefined || doc.provenance.l1InputHash !== undefined)
    ) {
      throw new ObjectDocumentError(
        `${path}.provenance`,
        'manual_entry tables must not set scriptSha256 or l1InputHash',
      )
    }
    const columnKeys = new Set<string>()
    for (const [colIndex, column] of doc.columns.entries()) {
      if (!column.key.trim() || column.key.trim() !== column.key || columnKeys.has(column.key)) {
        throw new ObjectDocumentError(`${path}.columns[${colIndex}].key`, 'unique non-empty column key')
      }
      columnKeys.add(column.key)
    }
    for (const [rowIndex, row] of doc.rows.entries()) {
      for (const valueKey of Object.keys(row.values)) {
        if (!columnKeys.has(valueKey)) {
          throw new ObjectDocumentError(`${path}.rows[${rowIndex}].values.${valueKey}`, 'declared column key')
        }
      }
    }
    return doc
  },
}

export interface TableBody {
  readonly kind: TableKind
  readonly sourceMode: TableSourceMode
  readonly slotLabel?: string
  readonly headlineFinding: string
  readonly rowCount: number
  readonly colCount: number
  readonly columnLabels: readonly string[]
  readonly hasScriptProvenance: boolean
  readonly upstreamStale?: boolean
}

export function deriveTableBody(doc: TableDocument): TableBody {
  return {
    kind: doc.kind,
    sourceMode: doc.sourceMode,
    ...(doc.slotLabel !== undefined ? { slotLabel: doc.slotLabel } : {}),
    headlineFinding: doc.headlineFinding,
    rowCount: doc.rows.length,
    colCount: doc.columns.length,
    columnLabels: doc.columns.map(c => c.label),
    hasScriptProvenance: Boolean(doc.provenance.scriptSha256 && doc.provenance.l1InputHash),
    ...(doc.upstreamStale !== undefined ? { upstreamStale: doc.upstreamStale } : {}),
  }
}
