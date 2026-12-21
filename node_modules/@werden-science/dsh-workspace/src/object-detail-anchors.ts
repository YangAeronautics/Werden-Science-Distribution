import {
  parseObjectCitations, type CitationOccurrence, type DetailIssue, type ObjectDetail,
  type ObjectDetailAnchor, type PaperReference,
} from '@werden-science/dsh-contracts'
import type { Facts } from './facts.ts'

/** Only resolve explicit references in this snapshot. A locator is not a verdict on a claim. */
export function detailAnchors(detail: ObjectDetail, facts: Pick<Facts, 'evidence' | 'paperCatalog'>, issues: DetailIssue[]) {
  const ids = new Set<string>(), positions = new Map<string, CitationOccurrence[]>()
  const expected = new Map<string, { paperId: string; parseId?: string }>()
  const conflicting = new Set<string>(), reported = new Set<string>()
  const warn = (code: string, message: string) => {
    if (!reported.has(code)) issues.push({ code, message, scope: 'evidence' })
    reported.add(code)
  }
  const add = (id?: string, ref?: { paperId: string; parseId?: string }) => {
    if (!id) return
    if (!ids.has(id) && ids.size >= 128) { warn('ANCHOR_LIMIT', '仅载入前 128 个出处锚点'); return }
    ids.add(id)
    if (ref) {
      const previous = expected.get(id)
      if (previous && (previous.paperId !== ref.paperId || (previous.parseId && ref.parseId && previous.parseId !== ref.parseId))) conflicting.add(id)
      if (!previous?.parseId) expected.set(id, ref)
    }
  }
  for (const file of detail.files) {
    if (!file.text || !['markdown', 'tex', 'text'].includes(file.format)) continue
    const parsed = parseObjectCitations(file.text)
    if (parsed.truncated) warn('CITATION_LIMIT', '引用超出解析上限，未全部载入')
    if (parsed.malformed) warn('INVALID_CITATION', '部分引用标记不完整，无法定位')
    for (const occurrence of parsed.occurrences) {
      add(occurrence.anchorId)
      if (detail.kind === 'survey' && ids.has(occurrence.anchorId)) {
        const rows = positions.get(occurrence.anchorId) ?? []
        rows.push(occurrence)
        positions.set(occurrence.anchorId, rows)
      }
    }
  }
  const scanTextCitations = (text: string) => {
    if (!text) return
    const parsed = parseObjectCitations(text)
    if (parsed.truncated) warn('CITATION_LIMIT', '引用超出解析上限，未全部载入')
    if (parsed.malformed) warn('INVALID_CITATION', '部分引用标记不完整，无法定位')
    for (const occurrence of parsed.occurrences) add(occurrence.anchorId)
    for (const match of text.matchAll(/werden:anchor\/([a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12})/gi)) {
      add(match[1])
    }
  }
  const depths = new Map<string, 'abstract_only' | 'fulltext' | 'pending_fulltext'>()
  if (detail.kind === 'survey' && detail.document) {
    const { comparison, insights } = detail.document.cognition
    for (const paper of detail.document.papers) depths.set(paper.paperId, paper.readDepth)
    for (const row of comparison.rows) for (const value of Object.values(row.values)) add(value.anchorId, row.targetKind === 'paper' ? { paperId: row.targetId } : undefined)
    for (const item of insights.consensus) for (const id of item.anchorIds) add(id)
    for (const item of detail.document.questionEvidence ?? []) {
      for (const ref of [...item.support, ...item.oppose]) add(ref.anchorId, ref)
    }
  } else if (detail.kind === 'experiment' && detail.document?.reproductionTarget) {
    const { paperId, claimedMetrics } = detail.document.reproductionTarget
    for (const metric of claimedMetrics) add(metric.sourceAnchorId, { paperId })
  } else if (detail.kind === 'table' && detail.document) {
    const doc = detail.document
    scanTextCitations(doc.headlineFinding)
    scanTextCitations(doc.captionDraft.title)
    scanTextCitations(doc.captionDraft.footnotes)
    for (const row of doc.rows) {
      const rowAnchor = (row as { sourceAnchorId?: unknown }).sourceAnchorId
      if (typeof rowAnchor === 'string' && rowAnchor.trim()) add(rowAnchor.trim())
      scanTextCitations(row.label)
      for (const cellValue of Object.values(row.values)) scanTextCitations(cellValue)
    }
  } else if (detail.kind === 'figure' && detail.document) {
    const doc = detail.document
    scanTextCitations(doc.brief.singleClaim)
    scanTextCitations(doc.captionDraft.firstSentenceFinding)
    scanTextCitations(doc.captionDraft.detailsAndStats)
    for (const binding of doc.dataBindings) {
      const bindingAnchor = (binding as { sourceAnchorId?: unknown }).sourceAnchorId
      if (typeof bindingAnchor === 'string' && bindingAnchor.trim()) add(bindingAnchor.trim())
    }
    for (const panel of doc.panels ?? []) {
      const panelAnchor = (panel as { sourceAnchorId?: unknown }).sourceAnchorId
      if (typeof panelAnchor === 'string' && panelAnchor.trim()) add(panelAnchor.trim())
      scanTextCitations(panel.label)
    }
  } else if (detail.kind === 'manuscript') {
    for (const claim of detail.document?.evidenceMap ?? []) for (const witness of claim.witnesses) {
      add(witness.sourceAnchorId, witness.kind === 'library_paper' ? { paperId: witness.refId } : undefined)
    }
  }
  const anchors: ObjectDetailAnchor[] = []
  const references = new Map<string, CitationOccurrence[]>()
  for (const paperId of depths.keys()) {
    if (references.size >= 512) { warn('PAPER_REF_LIMIT', '仅载入前 512 篇论文题录'); break }
    references.set(paperId, [])
  }
  for (const id of ids) {
    const anchor = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(id) ? facts.evidence.anchor(id) : undefined
    const paper = anchor && facts.paperCatalog.get(anchor.paperId), ref = expected.get(id)
    if (!paper || !anchor?.text.trim() || anchor.anchorId !== id || !anchor.parseId || paper.paperId !== anchor.paperId ||
      conflicting.has(id) || (ref && (ref.paperId !== anchor.paperId || (ref.parseId && ref.parseId !== anchor.parseId)))) {
      warn('ANCHOR_UNAVAILABLE', '部分出处锚点无法定位到对应论文和解析版原文')
      continue
    }
    const readDepth = depths.get(paper.paperId)
    if (detail.kind === 'survey' && detail.document && (!readDepth ||
        (readDepth === 'abstract_only' && !/^(?:abstract|abstract_only|摘要)$/iu.test(anchor.kind)))) {
      warn('ANCHOR_SCOPE_MISMATCH', '部分出处与此版登记的文献或阅读深度不符')
      continue
    }
    if (detail.kind === 'survey') {
      const found = references.get(paper.paperId) ?? []
      found.push(...(positions.get(id) ?? []))
      references.set(paper.paperId, found)
    }
    anchors.push({ id, address: `werden:anchor/${id}`, paperId: paper.paperId, paperTitle: paper.title,
      parseId: anchor.parseId, precision: anchor.precision, page: anchor.page, quote: anchor.text.trim().slice(0, 480),
      ...(readDepth ? { readDepth } : {}) })
  }
  const paperRefs: PaperReference[] = []
  for (const [paperId, occurrences] of references) {
    const paper = facts.paperCatalog.get(paperId), readDepth = depths.get(paperId)
    if (!paper) warn('PAPER_UNAVAILABLE', '部分引用文献缺少可核对题录')
    paperRefs.push({ paperId, ...(readDepth ? { readDepth } : {}), occurrences: occurrences.sort((a, b) => a.start - b.start),
      ...(paper ? { title: paper.title, authors: paper.authors, year: paper.year } : {}) })
  }
  return { anchors, ...(detail.kind === 'survey' && paperRefs.length ? { paperRefs } : {}) }
}
