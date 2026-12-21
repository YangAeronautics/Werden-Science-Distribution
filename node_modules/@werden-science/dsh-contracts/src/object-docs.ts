/** Version 1 structured drafts. Patent and deck deliberately remain file-only. */
import { surveyDocument, type SurveyDocument, type SurveyBody } from './object-docs/survey.ts'
import { ideaDocument, canDispatchHypothesis, criteriaBlocker, type IdeaDocument, type IdeaBody } from './object-docs/idea.ts'
import { experimentDocument, type ExperimentDocument, type ExperimentBody } from './object-docs/experiment.ts'
import { manuscriptDocument, type ManuscriptDocument, type ManuscriptBody } from './object-docs/manuscript.ts'
import { figureDocument, deriveFigureBody, type FigureDocument, type FigureBody } from './object-docs/figure.ts'
import { tableDocument, tableKind, tableSourceMode, deriveTableBody, type TableDocument, type TableBody } from './object-docs/table.ts'
import { datasetDocument, type DatasetDocument, type DatasetBody } from './object-docs/dataset.ts'
import { ObjectDocumentError, toToolValueSchema, type ToolValueSchema } from './object-docs/schema.ts'

export type * from './object-docs/survey.ts'
export type * from './object-docs/idea.ts'
export { canDispatchHypothesis, criteriaBlocker } from './object-docs/idea.ts'
export type * from './object-docs/experiment.ts'
export type * from './object-docs/manuscript.ts'
export { cvprSections, isManuscriptSourceRange, manuscriptSectionPaths } from './object-docs/manuscript.ts'
export type * from './object-docs/figure.ts'
export { deriveFigureBody }
export type * from './object-docs/table.ts'
export { tableKind, tableSourceMode, deriveTableBody }
export type * from './object-docs/dataset.ts'
export { ObjectDocumentError, toToolValueSchema, type ToolValueSchema }
export { surveyDocument, ideaDocument, experimentDocument, manuscriptDocument, figureDocument, tableDocument, datasetDocument }

const DOCUMENT_CODECS = {
  survey: surveyDocument,
  idea: ideaDocument,
  experiment: experimentDocument,
  manuscript: manuscriptDocument,
  figure: figureDocument,
  table: tableDocument,
  dataset: datasetDocument,
} as const

export function objectDocumentToolSchema(kind: StructuredObjectKind): ToolValueSchema {
  return toToolValueSchema(DOCUMENT_CODECS[kind])
}

export interface ObjectDocumentMap {
  survey: SurveyDocument; idea: IdeaDocument; experiment: ExperimentDocument
  manuscript: ManuscriptDocument; figure: FigureDocument; table: TableDocument; dataset: DatasetDocument
}
export interface ObjectBodyMap {
  survey: SurveyBody; idea: IdeaBody; experiment: ExperimentBody
  manuscript: ManuscriptBody; figure: FigureBody; table: TableBody; dataset: DatasetBody
}
export type StructuredObjectKind = keyof ObjectDocumentMap
function uniqueIds(values: readonly string[], path: string, allowed?: ReadonlySet<string>) {
  const ids = new Set(values)
  if (ids.size !== values.length || values.some(id => !id.trim() || id.trim() !== id || (allowed && !allowed.has(id)))) {
    throw new ObjectDocumentError(path, 'distinct, non-blank identifiers referring to this document')
  }
  return ids
}

function validateQuestionEvidence(doc: SurveyDocument) {
  if (!doc.questionEvidence?.length) return
  const questions = uniqueIds(doc.brief.researchQuestions.map(q => q.id), 'survey.brief.researchQuestions')
  const papers = uniqueIds(doc.papers.map(p => p.paperId), 'survey.papers')
  const { contradictions, opportunities } = doc.cognition.insights
  const issues = uniqueIds(contradictions.map(c => c.id), 'survey.cognition.insights.contradictions')
  const gaps = uniqueIds(opportunities.map(o => o.id), 'survey.cognition.insights.opportunities')
  uniqueIds(doc.questionEvidence.map(row => row.questionId), 'survey.questionEvidence', questions)
  for (const [index, row] of doc.questionEvidence.entries()) {
    const path = `survey.questionEvidence[${index}]`
    uniqueIds(row.contradictionIds, `${path}.contradictionIds`, issues)
    uniqueIds(row.opportunityIds, `${path}.opportunityIds`, gaps)
    if (row.conditions.some(c => !c.trim())) throw new ObjectDocumentError(`${path}.conditions`, 'non-blank conditions')
    const sources = [...row.support, ...row.oppose]
    uniqueIds(sources.map(s => s.anchorId), `${path}.anchorId`)
    for (const source of sources) {
      if (!papers.has(source.paperId) || !source.parseId.trim()) throw new ObjectDocumentError(path, 'declared paper and immutable parse identity')
    }
  }
}

function validateDatasetMetadata(doc: DatasetDocument) {
  if (doc.datasheet.rowUnit !== undefined && !doc.datasheet.rowUnit.trim()) throw new ObjectDocumentError('dataset.datasheet.rowUnit', 'non-blank row unit')
  for (const [index, column] of doc.columns.entries()) {
    if (column.description !== undefined && !column.description.trim()) throw new ObjectDocumentError(`dataset.columns[${index}].description`, 'non-blank description')
  }
  const split = doc.splitManifest, scan = split?.scan
  if (!scan || !split) return // Old v1 records may have only a declared overlap count.
  const path = 'dataset.splitManifest.scan'
  const when = Date.parse(scan.scannedAt)
  if (!Number.isFinite(when) || new Date(when).toISOString() !== scan.scannedAt) throw new ObjectDocumentError(`${path}.scannedAt`, 'ISO UTC timestamp')
  if (!/^(?:draft|assets)\//.test(scan.indexPath) || /[\\:\u0000-\u001f]/.test(scan.indexPath) || scan.indexPath.split('/').some(s => !s || s === '.' || s === '..')) {
    throw new ObjectDocumentError(`${path}.indexPath`, 'relative split index path in this object')
  }
  uniqueIds(split.splits.map(s => s.name), 'dataset.splitManifest.splits')
  if (split.splits.filter(s => s.count > 0).length < 2 || scan.rowCount !== split.splits.reduce((n, row) => n + row.count, 0)
    || scan.overlapCount !== split.crossSplitOverlapCount || scan.overlapCount > Math.floor(scan.rowCount / 2)) {
    throw new ObjectDocumentError(path, 'complete split counts and consistent overlap result')
  }
}

function coordKey(coords: Readonly<Record<string, string>>) {
  return JSON.stringify(Object.entries(coords).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
}

function validateSurveyTaxonomy(doc: SurveyDocument) {
  const { axes, cells, emptyCells } = doc.cognition.taxonomy
  const axisNames = new Set(axes.map(axis => axis.name))
  const expectedAxes = JSON.stringify([...axisNames])
  const emptyKeys = new Set<string>()
  for (const [index, cell] of emptyCells.entries()) {
    const path = `survey.cognition.taxonomy.emptyCells[${index}]`
    const keys = Object.keys(cell.coords)
    if (axisNames.size && (keys.length !== axisNames.size || keys.some(k => !axisNames.has(k)))) {
      throw new ObjectDocumentError(
        `${path}.coords`,
        'coordinates matching declared taxonomy axes',
        `${path}.coords: expected axis keys ${expectedAxes}, received ${JSON.stringify(keys)}`,
      )
    }
    emptyKeys.add(coordKey(cell.coords))
  }
  if (!cells?.length) return
  const papers = uniqueIds(doc.papers.map(p => p.paperId), 'survey.papers')
  const seenCells = new Set<string>()
  for (const [index, cell] of cells.entries()) {
    const path = `survey.cognition.taxonomy.cells[${index}]`
    const keys = Object.keys(cell.coords)
    if (axisNames.size && (keys.length !== axisNames.size || keys.some(k => !axisNames.has(k)))) {
      throw new ObjectDocumentError(
        `${path}.coords`,
        'coordinates matching declared taxonomy axes',
        `${path}.coords: expected axis keys ${expectedAxes}, received ${JSON.stringify(keys)}`,
      )
    }
    const key = coordKey(cell.coords)
    if (seenCells.has(key)) {
      throw new ObjectDocumentError(
        `${path}.coords`,
        'distinct coordinates not colliding with emptyCells',
        `${path}.coords: duplicate coordinates ${JSON.stringify(cell.coords)}`,
      )
    }
    if (emptyKeys.has(key)) {
      throw new ObjectDocumentError(
        `${path}.coords`,
        'distinct coordinates not colliding with emptyCells',
        `${path}.coords: coordinates ${JSON.stringify(cell.coords)} collide with emptyCells`,
      )
    }
    seenCells.add(key)
    uniqueIds(cell.paperIds, `${path}.paperIds`, papers)
  }
}

const readers: { [K in StructuredObjectKind]: (input: unknown) => ObjectDocumentMap[K] } = {
  survey(input) {
    const doc = surveyDocument.read(input, 'survey')
    if (doc.brief.mode === 'fishing' && ![1, 2, 3].includes(doc.brief.researchQuestions.length)) {
      throw new ObjectDocumentError('survey.brief.researchQuestions', '1 to 3 questions for fishing mode')
    }
    validateQuestionEvidence(doc)
    validateSurveyTaxonomy(doc)
    return doc
  },
  idea(v) {
    const doc = ideaDocument.read(v, 'idea')
    const candidates = uniqueIds(doc.candidates.map(c => c.id), 'idea.candidates')
    uniqueIds(doc.scorecards.map(c => c.id), 'idea.scorecards')
    uniqueIds(doc.selected.map(row => row.candidateId), 'idea.selected', candidates)
    for (const group of ['scorecards', 'iterations'] as const) {
      const seen = new Set<string>()
      for (const row of doc[group]) {
        const key = JSON.stringify([row.candidateId, row.round])
        if (!candidates.has(row.candidateId) || seen.has(key)) throw new ObjectDocumentError(`idea.${group}`, 'one record per known candidate and round')
        seen.add(key)
      }
    }
    return doc
  },
  experiment(v) {
    const doc = experimentDocument.read(v, 'experiment')
    if (doc.protocol.lock.locked && !(doc.protocol.lock.lockedAt && doc.protocol.lock.protocolHash)) {
      throw new ObjectDocumentError('experiment.protocol.lock', 'timestamp and protocol hash when locked')
    }
    return doc
  },
  figure(v) {
    const doc = figureDocument.read(v, 'figure')
    if (doc.dataBindingMode === 'live_bound' && !doc.dataBindings.length) throw new ObjectDocumentError('figure.dataBindings', 'at least one live source')
    for (const [i, binding] of doc.dataBindings.entries()) {
      if (binding.sourceKind === 'experiment_result_table' && !binding.resultTableId) throw new ObjectDocumentError(`figure.dataBindings[${i}].resultTableId`, 'result table ID')
    }
    return doc
  },
  table(v) {
    return tableDocument.read(v, 'table')
  },
  dataset(v) {
    const doc = datasetDocument.read(v, 'dataset')
    if (doc.storage.mode === 'external_pointer' && !doc.storage.externalPointer?.uriOrPath) throw new ObjectDocumentError('dataset.storage.externalPointer', 'external storage location')
    validateDatasetMetadata(doc)
    return doc
  },
  manuscript(v) {
    const doc = manuscriptDocument.read(v, 'manuscript')
    uniqueIds((doc.sectionPlans ?? []).map(plan => plan.sectionId), 'manuscript.sectionPlans')
    for (const plan of doc.sectionPlans ?? []) uniqueIds(plan.paragraphs.map(item => item.paragraphId), 'manuscript.sectionPlans.paragraphs')
    uniqueIds(doc.meaningRiskDiffs.map(d => d.diffId), 'manuscript.meaningRiskDiffs')
    for (const [i, diff] of doc.meaningRiskDiffs.entries()) {
      const { sourceSha256, sourceStart, sourceEnd } = diff
      if (sourceSha256 === undefined && sourceStart === undefined && sourceEnd === undefined) continue
      if (!sourceSha256 || sourceStart === undefined || sourceEnd === undefined || !diff.before.trim() || sourceEnd - sourceStart !== diff.before.length) {
        throw new ObjectDocumentError(`manuscript.meaningRiskDiffs[${i}]`, 'source hash and exact UTF-16 range')
      }
    }
    return doc
  },
}
export function isStructuredObjectKind(kind: unknown): kind is StructuredObjectKind {
  return typeof kind === 'string' && Object.hasOwn(readers, kind)
}
export function validateObjectDocument<K extends StructuredObjectKind>(kind: K, doc: unknown): ObjectDocumentMap[K] {
  if (!isStructuredObjectKind(kind)) throw new ObjectDocumentError('kind', 'supported structured object kind')
  return readers[kind](doc)
}
export function manuscriptSubmission(doc: ManuscriptDocument, staleUpstream = false) {
  const reasons: string[] = []
  const audit = doc.preSubmissionAudit
  if (!audit || audit.auditorAgentId !== 'werden-audit-referee' || !audit.auditedAt.trim()) reasons.push('尚无独立审计')
  if (doc.auditOutdated) reasons.push('审计已过期')
  if (audit?.findings.some(item => !item.resolved && item.severity === 'CRITICAL')) reasons.push('仍有严重问题未解决')
  if (audit && Object.values(audit.paperCheck7).includes('fail')) reasons.push('投稿七项检查未通过')
  const unverified = doc.evidenceMap.some(entry => entry.status !== 'supported' || !entry.witnesses.length ||
    entry.witnesses.some(witness => witness.staleWarning || !witness.refId.trim() ||
      (witness.kind === 'library_paper' && witness.citationDepth === 'L1_fulltext' && !witness.sourceAnchorId?.trim())))
  if (unverified) reasons.push('存在未核实或过期的论据')
  if (doc.figureTableStoryboard.some(slot => slot.status === 'stale_after_rerun') || doc.managedAssetsManifest?.some(asset => asset.stale)) reasons.push('图表已过期')
  if (staleUpstream) reasons.push('上游来源已变化')
  if (doc.meaningRiskDiffs.some(diff => diff.decision === 'pending')) reasons.push('有待处理的含义修改')
  return { readyToSubmit: !reasons.length, reasons }
}

const projections: { [K in StructuredObjectKind]: (doc: ObjectDocumentMap[K]) => ObjectBodyMap[K] } = {
  survey({ brief, cognition, papers, citationAudit }) {
    const { opportunities, contradictions } = cognition.insights
    return { mode: brief.mode, headline: brief.angle || brief.domain, paperCount: papers.length,
      fulltextCount: papers.filter(p => p.readDepth === 'fulltext').length, branchCount: cognition.taxonomy.branches.length,
      confirmedGapCount: opportunities.filter(o => o.ownership === 'user_confirmed' || o.ownership === 'user_revised').length,
      contradictionCount: contradictions.length, unverifiedCiteCount: citationAudit?.unverifiedCiteCount ?? null }
  },
  idea({ context, candidates, iterations, selected, parentSelectionObjectId }) {
    const signed = selected.filter(row => row.l1ResearcherSignoff.confirmedByUser)
    const shortlisted = candidates.filter(c => ['shortlisted', 'wildcard', 'iterating', 'selected'].includes(c.status))
    const stage = context.stage === 'committed' && !signed.length ? 'iterating' : context.stage
    const chosen = signed[0]
    return { stage, headline: chosen?.title ?? shortlisted[0]?.title ?? context.goal,
      candidateCount: candidates.length, shortlistedCount: shortlisted.length, iterationRounds: new Set(iterations.map(i => i.round)).size,
      selectedCount: signed.length, verdictState: chosen?.outcomeState ?? 'pending',
      criteriaBlocker: chosen ? criteriaBlocker(chosen.hypothesisContract) : null,
      dispatchable: chosen !== undefined && canDispatchHypothesis(chosen.hypothesisContract),
      ...(parentSelectionObjectId !== undefined && { parentSelectionObjectId }) }
  },
  experiment({ protocol, runs, resultTables, evidenceChain: { claims, finalVerdict } }) {
    const verified = claims.filter(c => c.chainStatus === 'verified').length
    return { kind: protocol.kind, headline: protocol.objective, isProtocolLocked: protocol.lock.locked,
      ...(protocol.lock.lockedAt !== undefined && { lockedAt: protocol.lock.lockedAt }), totalRuns: runs.length,
      completedRuns: runs.filter(r => r.status === 'completed').length, resultTableCount: resultTables.length,
      claimSummary: { total: claims.length, verified, staleOrBroken: claims.length - verified,
        maxEvidenceLevel: claims.reduce((highest, c) => Math.max(highest, c.l3Statement.computedMaxLevel), 0) }, hypothesisVerdict: finalVerdict.status }
  },
  manuscript(doc) {
    const { stage, venueSelection, story, figureTableStoryboard: slots, preSubmissionAudit: audit } = doc
    const { docType, sourceFormat, outputLanguage, primaryVenueName = venueSelection.primaryVenue } = venueSelection
    const open = audit?.findings.filter(f => !f.resolved) ?? []
    const count = (severity: 'CRITICAL' | 'MAJOR' | 'MINOR') => open.filter(f => f.severity === severity).length
    return { docType, stage, sourceFormat, outputLanguage, ...(primaryVenueName !== undefined && { primaryVenueName }),
      headline: story.paperLevel.tensionAndInsight, storyboardProgress: { planned: slots.filter(s => s.status === 'planned').length,
        ready: slots.filter(s => s.status === 'ready').length, stale: slots.filter(s => s.status === 'stale_after_rerun').length },
      auditSummary: { critical: count('CRITICAL'), major: count('MAJOR'), minor: count('MINOR'),
        readyToSubmit: manuscriptSubmission(doc).readyToSubmit } }
  },
  figure(doc) {
    return deriveFigureBody(doc)
  },
  table(doc) {
    return deriveTableBody(doc)
  },
  dataset({ datasheet, storage, cohortCounts, splitManifest }) {
    return { originKind: datasheet.originKind, releasePolicy: datasheet.releasePolicy, ...(datasheet.license !== undefined && { license: datasheet.license }),
      storageMode: storage.mode, manifestSha256: storage.manifestSha256,
      primaryCountLabel: cohortCounts.map(c => `${c.count} ${c.unitName}`).join(' · '),
      leakageCheckStatus: splitManifest && splitManifest.crossSplitOverlapCount > 0 ? 'fail' : splitManifest?.scan ? 'pass' : 'pending' }
  },
}
/** Validate once so a detail document and its summary always have the same source. */
export function projectObjectDocument<K extends StructuredObjectKind>(kind: K, doc: unknown) {
  const document = validateObjectDocument(kind, doc)
  return { kind, document, summary: { ...projections[kind](document) } }
}

/** Pure: validates unknown JSON before deriving the canvas projection, never reads live files. */
export function deriveBodyFromDoc<K extends StructuredObjectKind>(kind: K, doc: unknown): ObjectBodyMap[K] {
  return projectObjectDocument(kind, doc).summary
}
