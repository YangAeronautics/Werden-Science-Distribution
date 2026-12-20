import { createHash } from 'node:crypto'
import { HarnessError } from '@deepseek-ai/dsh-error'
import {
  validateObjectDocument,
  type ExperimentDocument,
  type ExperimentProtocol,
  type TableDocument,
  type TableKind,
} from '@werden-science/dsh-contracts'

export type ExperimentOperation = 'lock_protocol' | 'record_run' | 'register_result_table' | 'upsert_claim'
type Read = (path: string) => Promise<Buffer>
const hash = (data: Buffer | string) => createHash('sha256').update(data).digest('hex')
const stable = (v: any): string => Array.isArray(v) ? `[${v.map(stable).join(',')}]` : v && typeof v === 'object' ? `{${Object.keys(v).sort().map(k => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}` : JSON.stringify(v)
const obj = (x: any, label: string): any => x && typeof x === 'object' && !Array.isArray(x) ? x : fail(`${label} must be an object`)
const str = (x: any, label: string): string => typeof x === 'string' && x ? x : fail(`${label} must be a non-empty string`)
const fail = (message: string): never => { throw new HarnessError(message, 'INVALID_EXPERIMENT_EVIDENCE') }
const path = (x: any, prefixes: string[]) => { const p = str(x, 'path').replaceAll('\\', '/'); if (!prefixes.some(x => p.startsWith(x)) || p.split('/').some(x => !x || x === '.' || x === '..') || p.startsWith('/')) fail('path must be a safe draft/ or assets/ path'); return p }
const digest = (v: any, label: string) => { const d = str(v, label).toLowerCase(); if (!/^[a-f0-9]{64}$/.test(d)) fail(`${label} must be a SHA-256 hex digest`); return d }
const upsert = (rows: any[], v: any, key: string) => { const i = rows.findIndex(x => x[key] === v[key]); return i < 0 ? [...rows, v] : rows.map((x, n) => n === i ? v : x) }

function parseCsvTable(text: string): { headers: string[]; rows: string[][] } {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean)
  if (!lines.length) fail('result table is empty')
  const parseLine = (s: string): string[] => {
    const out: string[] = []
    let cell = ''
    let quoted = false
    for (let i = 0; i < s.length; i++) {
      const c = s[i]!
      if (c === '"' && quoted && s[i + 1] === '"') {
        cell += '"'
        i++
      } else if (c === '"') {
        quoted = !quoted
      } else if (c === ',' && !quoted) {
        out.push(cell)
        cell = ''
      } else {
        cell += c
      }
    }
    if (quoted) fail('malformed CSV: unclosed quoted field')
    out.push(cell)
    return out
  }
  const headers = parseLine(lines[0]!).map(x => x.trim())
  if (!headers.length || headers.some(x => !x) || new Set(headers).size !== headers.length) {
    fail('CSV header must have unique non-empty columns')
  }
  const rows: string[][] = []
  for (let i = 1; i < lines.length; i++) {
    const row = parseLine(lines[i]!)
    if (row.length !== headers.length) fail(`CSV row ${i + 1} has wrong cell count`)
    rows.push(row)
  }
  return { headers, rows }
}

function parseJsonTable(
  text: string,
  fallbackColumns: readonly ExperimentDocument['resultTables'][number]['columns'][number][] = [],
): { headers: string[]; rows: Record<string, string>[] } {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (cause) {
    throw new HarnessError('result table JSON is invalid', 'INVALID_EXPERIMENT_EVIDENCE', { cause })
  }
  const rawRows = Array.isArray(parsed) ? parsed : obj(parsed, 'JSON').rows
  if (!Array.isArray(rawRows)) fail('JSON table must contain rows')
  if (rawRows.length === 0) {
    const fallbackHeaders = fallbackColumns.map(c => c.name.trim()).filter(Boolean)
    if (new Set(fallbackHeaders).size !== fallbackHeaders.length) {
      fail('result table columns must have unique non-empty names')
    }
    return { headers: fallbackHeaders, rows: [] }
  }
  const headers: string[] = []
  const seen = new Set<string>()
  const rows: Record<string, string>[] = []
  for (let i = 0; i < rawRows.length; i++) {
    const item = obj(rawRows[i], i === 0 ? 'row' : `row[${i}]`) as Record<string, unknown>
    const record: Record<string, string> = {}
    for (const [rawKey, rawVal] of Object.entries(item)) {
      const key = rawKey.trim()
      if (!key) fail(`JSON row ${i + 1} has empty column key`)
      if (!seen.has(key)) {
        seen.add(key)
        headers.push(key)
      }
      record[key] = rawVal === null || rawVal === undefined
        ? ''
        : typeof rawVal === 'object'
          ? JSON.stringify(rawVal)
          : String(rawVal)
    }
    rows.push(record)
  }
  return { headers, rows }
}

export function computeExperimentL1InputHash(doc: ExperimentDocument, sourceRunIds: readonly string[]): string {
  const input = sourceRunIds.flatMap(runId => {
    const run = doc.runs.find(r => r.runId === runId)
    if (!run) return fail(`unknown runId: ${runId}`)
    return run.rawArtifacts.map(a => a.sha256)
  }).sort().join(':')
  return hash(input)
}

export function createEmptyExperimentDocument(objective = '', assetIds: readonly string[] = []): ExperimentDocument {
  return {
    schemaVersion: 1,
    protocol: {
      kind: 'exploratory',
      ...(assetIds.length ? { linkedAssetIds: [...assetIds] } : {}),
      objective,
      variables: { independent: ['variant'], dependent: ['primary_metric'], controlled: ['seed'] },
      baselines: [],
      successAndKillCriteria: {
        primaryMetric: 'primary_metric',
        expectedDirection: 'higher',
        killThreshold: '待按实验方案补充',
      },
      lock: { locked: false, postLockAmendments: [] },
    },
    repoRefs: [],
    runs: [],
    resultTables: [],
    evidenceChain: {
      evalIntegrityAudit: {
        auditorAgentId: 'werden-audit-referee',
        overallStatus: 'pending',
        checks: {
          dataLeakage: { status: 'na', note: '' },
          metricSemantics: { status: 'na', note: '' },
          alignmentAndEdgeCases: { status: 'na', note: '' },
          formulaVsCode: { status: 'na', note: '' },
          conversionPenaltyChecks: [],
        },
      },
      claims: [],
      finalVerdict: { status: 'pending', summary: '' },
    },
  }
}

function checkPilot(protocol: ExperimentProtocol) {
  const { calibration: c, apiBudget } = protocol
  if (apiBudget?.maxCalls === 0 || apiBudget?.maxTokens === 0) {
    throw new HarnessError('API 预算已耗尽，请停止试验。', 'API_BUDGET_EXHAUSTED')
  }
  // Older and independent experiments need no calibration record.
  if (!c) return
  if (!c.required) {
    if (!c.notApplicableReason?.trim()) fail('calibration.notApplicableReason is required')
    return
  }
  if (c.decision === 'inconclusive') {
    throw new HarnessError('两轮校准未观察到可利用失败，停止比较试验。', 'CALIBRATION_INCONCLUSIVE')
  }
  const ids = c.calibrationTaskIds.map(id => id.trim())
  if (c.decision !== 'pass' || c.baseline.trim() !== 'A0' || !c.checkerValidated || !c.holdoutIsolated ||
      c.attempted < 2 || c.attempted > 4 || ids.length !== c.attempted || ids.includes('') ||
      new Set(ids).size !== ids.length || c.actionableFailures < 1 || c.passed + c.actionableFailures > c.attempted) {
    throw new HarnessError('锁定前需验证检查器，用独立于留出集的 2–4 个 A0 探针确认可利用失败。', 'CALIBRATION_REDESIGN')
  }
  if (apiBudget?.maxCalls !== undefined && c.attempted >= apiBudget.maxCalls) {
    throw new HarnessError('校准已用完 API 调用预算，无法开始正式比较。', 'API_BUDGET_EXHAUSTED')
  }
}

function verbAudit(text: string) {
  const flaggedPhrases = ['proves', 'demonstrates', 'paves the way for', 'for the first time', 'to the best of our knowledge'].filter(p => new RegExp(`\\b${p.replaceAll(' ', '\\s+')}\\b`, 'i').test(text))
  if (/\bsignificantly\b/i.test(text) && !/\bsignificantly\b.{0,100}\b(?:p\s*[=<]|paired\s+t|wilcoxon|anova|mann[ -]whitney)\b/i.test(text)) flaggedPhrases.push('significantly (missing test and value)')
  return flaggedPhrases.length ? { status: 'overclaim' as const, flaggedPhrases, suggestedRewrite: text.replace(/\b(?:proves|demonstrates)\b/gi, 'provides evidence for') } : { status: 'pass' as const, flaggedPhrases }
}
function maxLevel(m: any, locked: boolean): number {
  const replicates = Math.min(m.replicatesCount, m.independentRuns ?? m.replicatesCount)
  let n = 1
  if (m.settingsCount >= 1 && replicates >= 1) n = 2
  if (n >= 2 && replicates >= 3 && m.hasFairlyTunedBaseline) n = 3
  if (n >= 3 && m.settingsCount >= 2 && replicates >= 3 && m.hasStatisticalCI && m.hasFairlyTunedBaseline) n = 4
  if (n >= 4 && m.hasControlledAblation) n = 5
  if (n >= 5 && m.hasMechanisticEvidence) n = 6
  if (n >= 6 && m.hasBoundsAnalysis) n = 7
  if (n >= 7 && m.hasPreregisteredReplication && locked) n = 8
  return n
}

export async function transformExperiment(op: ExperimentOperation, doc: ExperimentDocument, payload: Record<string, unknown>, reader: Read, signal?: AbortSignal): Promise<ExperimentDocument> {
  signal?.throwIfAborted()
  let remaining = 24 * 1024 * 1024, countFiles = 128
  const read = async (path: string) => {
    signal?.throwIfAborted()
    if (--countFiles < 0 || /(?:^|\/)report-layout\.json$/i.test(path)) fail('evidence path or file count exceeds limits')
    const bytes = await reader(path)
    signal?.throwIfAborted()
    if ((remaining -= bytes.length) < 0) fail('evidence exceeds operation byte budget')
    return bytes
  }
  const d: any = structuredClone(doc), now = typeof payload.timestamp === 'string' ? payload.timestamp : new Date().toISOString()
  if (op === 'lock_protocol') {
    const old = doc.protocol.lock
    const changes = obj(payload.protocol, 'payload.protocol')
    if (!Object.keys(changes).some(key => key !== 'lock')) fail('payload.protocol must contain protocol fields')
    if (!old.locked && (typeof changes.objective !== 'string' || !changes.objective.trim())) {
      fail('payload.protocol.objective is required for the first lock')
    }
    const { protocol } = validateObjectDocument('experiment', { ...doc, protocol: { ...doc.protocol, ...changes, lock: old } })
    if (!protocol.objective.trim()) fail('payload.protocol.objective cannot be blank')
    checkPilot(protocol)
    const hashValue = hash(stable({ ...protocol, lock: { ...old, locked: false, lockedAt: undefined, protocolHash: undefined } }))
    if (!old.locked) d.protocol = { ...protocol, lock: { ...old, locked: true, lockedAt: now, protocolHash: hashValue } }
    else d.protocol = { ...protocol, lock: { ...old, protocolHash: hashValue, postLockAmendments: [...old.postLockAmendments, { amendedAt: now, reason: str(payload.amendmentReason, 'amendmentReason'), diffSummary: str(payload.diffSummary, 'diffSummary') }] } }
    return d
  }
  if (op === 'record_run') {
    const run = { ...obj(payload.run, 'run') }
    run.runId = str(run.runId, 'run.runId')
    const old = d.runs.find((r: any) => r.runId === run.runId)
    const artifacts = []
    for (const item of run.rawArtifacts ?? []) {
      const p = path(item.pathOrDatasetId, ['draft/', 'assets/']), actual = hash(await read(p))
      if (item.sha256 && digest(item.sha256, 'sha256') !== actual) fail(`SHA-256 mismatch for ${p}`)
      artifacts.push({ ...item, pathOrDatasetId: p, sha256: actual })
    }
    run.rawArtifacts = artifacts
    d.runs = upsert(d.runs, run, 'runId')
    if (old && stable(old) !== stable(run)) d.evidenceChain.claims = d.evidenceChain.claims.map((c: any) => c.l1Sources.runIds.includes(run.runId) ? { ...c, chainStatus: 'stale_after_rerun' } : c)
    return d
  }
  if (op === 'register_result_table') {
    const t = { ...obj(payload.table, 'table') }, p = path(t.filePath, ['draft/results/']), bytes = await read(p), actual = hash(bytes)
    if (t.sha256 && digest(t.sha256, 'sha256') !== actual) fail(`SHA-256 mismatch for ${p}`)
    let names: string[] = [], count = 0
    if (t.format === 'json') { const parsed = JSON.parse(bytes.toString()); const rows = Array.isArray(parsed) ? parsed : obj(parsed, 'JSON').rows; if (!Array.isArray(rows)) fail('JSON table must contain rows'); count = rows.length; names = rows.length ? Object.keys(obj(rows[0], 'row')) : (t.columns ?? []).map((c: any) => c.name) }
    else if (t.format === 'csv') { const parsedCsv = parseCsvTable(bytes.toString()); names = parsedCsv.headers; count = parsedCsv.rows.length }
    else fail('parquet parsing is not supported by the deterministic engine')
    if (t.generatedByScriptPath) {
      const sp = path(t.generatedByScriptPath, ['draft/']), sh = hash(await read(sp))
      if (t.scriptSha256 !== undefined && digest(t.scriptSha256, 'scriptSha256') !== sh) fail('script SHA-256 mismatch')
      t.generatedByScriptPath = sp
      t.scriptSha256 = sh
    } else if (t.scriptSha256 !== undefined) fail('script SHA-256 requires a registered script')
    t.tableId = str(t.tableId, 'tableId'); t.filePath = p; t.sha256 = actual; t.rowCount = count; t.columns = t.columns ?? names.map(name => ({ name, role: 'meta' }))
    const existingTable = d.resultTables.find((x: any) => x.tableId === t.tableId)
    if (t.tableObjectId === undefined && existingTable?.tableObjectId !== undefined) {
      t.tableObjectId = existingTable.tableObjectId
    }
    const ih = computeExperimentL1InputHash(d, t.sourceRunIds ?? []); if (t.l1InputHash && digest(t.l1InputHash, 'l1InputHash') !== ih) fail('l1InputHash does not match source runs'); t.l1InputHash = ih
    d.resultTables = upsert(d.resultTables, t, 'tableId'); return d
  }
  const c = { ...obj(payload.claim, 'claim') }; c.claimId = str(c.claimId, 'claimId')
  const ids = [...new Set((c.l1Sources?.runIds ?? []).map((x: any) => str(x, 'runId')))].sort() as string[]
  const runs = ids.map(id => d.runs.find((r: any) => r.runId === id) ?? fail(`unknown runId: ${id}`))
  const l1Hash = hash(runs.flatMap((r: any) => r.rawArtifacts.map((a: any) => a.sha256)).sort().join(':'))
  c.l1Sources = { ...c.l1Sources, runIds: ids, l1CombinedHash: l1Hash }
  // Copy nested input before normalization: tool arguments may be frozen by the host.
  const l2 = { ...obj(c.l2Derived, 'l2Derived') }
  if (l2.generationMode === 'script_generated') { const sp = path(l2.scriptPath, ['draft/']), sh = hash(await read(sp)); if (l2.scriptSha256 && digest(l2.scriptSha256, 'scriptSha256') !== sh) fail('script SHA-256 mismatch'); l2.scriptPath = sp; l2.scriptSha256 = sh; l2.computedAgainstL1Hash = l1Hash }
  // A boolean, an uploaded scan, and approval to run the tool are not a researcher signature.
  // Until there is a dedicated lab-log signing flow, preserve existing signed claims read-only.
  if (l2.generationMode === 'manual_lab_log' || l2.manualLabLogEvidence !== undefined ||
      d.evidenceChain.claims.some((old: any) => old.claimId === c.claimId && old.l2Derived.manualLabLogEvidence !== undefined)) {
    throw new HarnessError('人工实验记录须由研究者专属签字流程确认，不能由模型登记或替换', 'LAB_LOG_SIGNATURE_REQUIRED')
  }
  c.l2Derived = l2
  const l3 = { ...obj(c.l3Statement, 'l3Statement') }
  l3.basisMetrics = { ...obj(l3.basisMetrics, 'basisMetrics') }
  const level = maxLevel(l3.basisMetrics, d.protocol.lock.locked), audit = verbAudit(str(l3.text, 'statement'))
  l3.computedMaxLevel = level; l3.verbAudit = audit
  c.l3Statement = l3
  const hasL1 = runs.length > 0 && runs.every((r: any) => r.status === 'completed' && r.rawArtifacts.length > 0)
  c.chainStatus = !hasL1 ? 'unverified_l1' : l2.generationMode === 'manual_unbacked' ? 'manual_unbacked_warning' : audit.status === 'overclaim' || l3.claimedLevel > level ? 'overclaim_violation' : l2.generationMode === 'script_generated' && l2.computedAgainstL1Hash !== l1Hash ? 'stale_after_rerun' : 'verified'
  d.evidenceChain.claims = upsert(d.evidenceChain.claims, c, 'claimId'); return d
}

export interface ProjectExperimentTableColumnMeta {
  readonly key: string
  readonly label?: string
  readonly unit?: string
  readonly role?: TableDocument['columns'][number]['role']
}

export interface ProjectExperimentTableInput {
  readonly experimentObjectId: string
  readonly resultTable: ExperimentDocument['resultTables'][number]
  readonly dataBytes: Buffer
  readonly existingTable?: TableDocument
  readonly kind?: TableKind
  readonly slotLabel?: string
  readonly headlineFinding?: string
  readonly captionTitle?: string
  readonly footnotes?: string
  readonly decimals?: 1 | 2 | 3
  readonly highlightBest?: boolean
  readonly baselineRowId?: string
  readonly bestRowId?: string
  readonly columnMeta?: readonly ProjectExperimentTableColumnMeta[]
  readonly upstreamStale?: boolean
}

function mapExperimentColumnRole(
  role: ExperimentDocument['resultTables'][number]['columns'][number]['role'],
): TableDocument['columns'][number]['role'] {
  if (role === 'group') return 'group'
  if (role === 'y_metric') return 'metric'
  if (role === 'p_value') return 'p_value'
  return 'meta'
}

function mapExperimentTableKind(
  kind: ExperimentDocument['resultTables'][number]['kind'],
  existingKind?: TableKind,
): TableKind {
  if (kind === 'parameter_sweep') return 'parameter_sweep'
  if (kind === 'reproduction_diff') return 'reproduction_diff'
  return existingKind ?? 'summary_table'
}

/**
 * Deterministically project an experiment resultTable (plus its verified CSV/JSON bytes)
 * into a first-class `script_generated` TableDocument.
 */
export function projectExperimentResultTable(input: ProjectExperimentTableInput): TableDocument {
  const actualSha = hash(input.dataBytes)
  if (actualSha !== input.resultTable.sha256.toLowerCase()) {
    fail(`SHA-256 mismatch for ${input.resultTable.filePath}`)
  }
  const text = input.dataBytes.toString('utf8')
  let headers: string[] = []
  let rowRecords: Record<string, string>[] = []
  if (input.resultTable.format === 'csv') {
    const parsed = parseCsvTable(text)
    headers = parsed.headers
    rowRecords = parsed.rows.map(cells => {
      const rec: Record<string, string> = {}
      for (let i = 0; i < headers.length; i++) {
        const key = headers[i]!
        rec[key] = cells[i] ?? ''
      }
      return rec
    })
  } else if (input.resultTable.format === 'json') {
    const parsed = parseJsonTable(text, input.resultTable.columns)
    headers = parsed.headers
    rowRecords = parsed.rows
  } else {
    return fail('parquet parsing is not supported by the deterministic engine')
  }

  const expColMap = new Map(input.resultTable.columns.map(col => [col.name.trim(), col]))
  const prevColMap = new Map((input.existingTable?.columns ?? []).map(col => [col.key, col]))
  const metaColMap = new Map((input.columnMeta ?? []).map(col => [col.key.trim(), col]))

  const columns: Array<TableDocument['columns'][number]> = headers.map(key => {
    const expCol = expColMap.get(key)
    const prevCol = prevColMap.get(key)
    const metaCol = metaColMap.get(key)
    const label = metaCol?.label?.trim() || prevCol?.label || key
    const unit = metaCol?.unit !== undefined
      ? metaCol.unit
      : expCol?.unit !== undefined
        ? expCol.unit
        : prevCol?.unit
    const role = metaCol?.role
      ?? (expCol ? mapExperimentColumnRole(expCol.role) : undefined)
      ?? prevCol?.role
      ?? 'meta'
    return {
      key,
      label,
      ...(unit !== undefined && unit !== '' ? { unit } : {}),
      role,
    }
  })

  const primaryGroupCol = columns.find(c => c.role === 'group') ?? columns[0]
  const rows: Array<TableDocument['rows'][number]> = rowRecords.map((rec, index) => {
    const id = `row-${index + 1}`
    const groupCell = primaryGroupCol ? (rec[primaryGroupCol.key] ?? '').trim() : ''
    const firstCell = columns[0] ? (rec[columns[0].key] ?? '').trim() : ''
    const label = groupCell || firstCell || id
    const values: Record<string, string> = {}
    for (const col of columns) {
      values[col.key] = rec[col.key] ?? ''
    }
    return { id, label, values }
  })

  const slotLabel = input.slotLabel ?? input.existingTable?.slotLabel
  const baselineRowId = input.baselineRowId ?? input.existingTable?.presentation.baselineRowId
  const bestRowId = input.bestRowId ?? input.existingTable?.presentation.bestRowId
  const defaultFootnotes = input.resultTable.sourceRunIds.length
    ? `来源运行：${input.resultTable.sourceRunIds.join(', ')}`
    : ''

  const candidate: TableDocument = {
    schemaVersion: 1,
    kind: input.kind ?? mapExperimentTableKind(input.resultTable.kind, input.existingTable?.kind),
    sourceMode: 'script_generated',
    ...(slotLabel !== undefined ? { slotLabel } : {}),
    headlineFinding: input.headlineFinding ?? input.existingTable?.headlineFinding ?? input.resultTable.title,
    captionDraft: {
      title: input.captionTitle ?? input.existingTable?.captionDraft.title ?? input.resultTable.title,
      footnotes: input.footnotes ?? input.existingTable?.captionDraft.footnotes ?? defaultFootnotes,
    },
    presentation: {
      decimals: input.decimals ?? input.existingTable?.presentation.decimals ?? 2,
      highlightBest: input.highlightBest ?? input.existingTable?.presentation.highlightBest ?? false,
      ...(baselineRowId !== undefined ? { baselineRowId } : {}),
      ...(bestRowId !== undefined ? { bestRowId } : {}),
    },
    provenance: {
      sourceKind: 'experiment',
      sourceObjectId: input.experimentObjectId,
      sourceRunIds: [...input.resultTable.sourceRunIds],
      ...(input.resultTable.generatedByScriptPath !== undefined
        ? { generatedByScriptPath: input.resultTable.generatedByScriptPath }
        : {}),
      ...(input.resultTable.scriptSha256 !== undefined
        ? { scriptSha256: input.resultTable.scriptSha256 }
        : {}),
      l1InputHash: input.resultTable.l1InputHash,
      contentSha256: input.resultTable.sha256,
    },
    columns,
    rows,
    ...(input.upstreamStale !== undefined ? { upstreamStale: input.upstreamStale } : {}),
  }

  return validateObjectDocument('table', candidate)
}
