import { isDeepStrictEqual } from 'node:util'
import { ToolArgsError } from '@deepseek-ai/dsh-tools'
import { objectDocumentToolSchema, validateObjectDocument, type SurveyDocument } from '@werden-science/dsh-contracts'
import type { WerdenWorkspaceService } from '@werden-science/dsh-workspace'

export const documentParameter = {
  ...objectDocumentToolSchema('survey'),
  description:
    '完整 SurveyDocument v1：brief（whale 或 fishing，钓鱼 1–3 个研究问题）、cognition.taxonomy/comparison/insights 与 papers。逐问 questionEvidence[] 使用 questionId、conditions[]、support/oppose[{paperId,parseId,anchorId}]、contradictionIds[] 和 opportunityIds[]。只列实际关系；citationAudit 由服务器签发。\n' +
    '注意 taxonomy.cells[].coords 与 emptyCells[].coords 键须精确覆盖全部 taxonomy.axes[].name 且 cells/emptyCells 坐标互不重叠。\n' +
    '注意 comparison.rows[].values 映射 comparison.fields[].key → { text, status: "reported"|"not_reported"|"uncertain"|"pending", anchorId? }。',
} as unknown as { readonly type: 'object'; readonly additionalProperties: true; readonly description: string }

/** User decisions cannot be fabricated, revised or removed by an agent tool. */
function decisions(doc?: SurveyDocument) {
  const insights = doc?.cognition.insights
  return [insights?.contradictions ?? [], insights?.opportunities ?? []].map(rows => rows.filter(r => r.ownership !== 'ai_suggested'))
}

/** Validate references at the write boundary, not by assuming a title or a newer parse is equivalent. */
function checkSources(ws: WerdenWorkspaceService, doc: SurveyDocument, reportSources: readonly string[], strictPublish: boolean) {
  const papers = new Map(doc.papers.map(row => [row.paperId, row]))
  if (papers.size !== doc.papers.length) throw new ToolArgsError(['论文 ID 必须唯一'])
  for (const p of doc.papers) {
    if (!ws.paperCatalog.get(p.paperId)) throw new ToolArgsError([`素材库中无论文 ${p.paperId}`])
  }
  const requirePaper = (id: string) => {
    const paper = papers.get(id)
    if (!paper) throw new ToolArgsError([`所引用论文未登记在本调研：${id}`])
    return paper
  }
  const full = new Set<string>()
  const check = (id: string, allowed?: readonly string[], parseId?: string, inReport = false) => {
    const anchor = ws.evidence.anchor(id)
    if (!anchor?.text.trim() || anchor.anchorId !== id || !anchor.parseId || (parseId !== undefined && parseId !== anchor.parseId)
      || (allowed && !allowed.includes(anchor.paperId))) throw new ToolArgsError([`锚点与论文或解析版本不符：${id}`])
    const paper = requirePaper(anchor.paperId)
    if (inReport && paper.readDepth === 'pending_fulltext') {
      throw new ToolArgsError([`待补全文论文不能作为已发布报告引文：${paper.paperId}`])
    }
    const isAbstract = /^(?:abstract|abstract_only|摘要)$/iu.test(anchor.kind)
    if (paper.readDepth === 'abstract_only' && !isAbstract) throw new ToolArgsError([`仅据摘要的论文不能引用正文锚点：${id}`])
    if (!isAbstract) full.add(anchor.paperId)
  }
  const { taxonomy, comparison, insights } = doc.cognition
  for (const branch of taxonomy.branches) branch.paperIds.forEach(requirePaper)
  for (const milestone of taxonomy.milestones) milestone.keyPaperIds.forEach(requirePaper)
  for (const row of taxonomy.straddlers) requirePaper(row.paperId)
  for (const cell of taxonomy.cells ?? []) cell.paperIds.forEach(requirePaper)
  for (const row of comparison.rows) {
    if (row.targetKind === 'paper') requirePaper(row.targetId)
    const allowed = row.targetKind === 'paper' ? [row.targetId] : taxonomy.branches.find(b => b.id === row.targetId)?.paperIds
    if (!allowed) throw new ToolArgsError([`对比行指向未知流派：${row.targetId}`])
    for (const cell of Object.values(row.values)) {
      if (strictPublish && cell.status === 'pending') {
        throw new ToolArgsError([`发布报告前必须补齐或降级所有待补对比单元格（行：${row.targetId}）`])
      }
      if (cell.anchorId !== undefined) check(cell.anchorId, allowed)
    }
  }
  for (const row of insights.consensus) {
    row.paperIds.forEach(requirePaper)
    for (const id of row.anchorIds) check(id, row.paperIds)
  }
  for (const row of insights.contradictions) {
    row.sideA.paperIds.forEach(requirePaper)
    row.sideB.paperIds.forEach(requirePaper)
  }
  for (const row of doc.questionEvidence ?? []) {
    for (const source of [...row.support, ...row.oppose]) check(source.anchorId, [source.paperId], source.parseId)
  }
  for (const id of reportSources) check(id, undefined, undefined, strictPublish)
  if (strictPublish) {
    for (const paper of doc.papers) {
      if (paper.readDepth === 'fulltext' && !full.has(paper.paperId)) throw new ToolArgsError([`全文阅读需提供该论文的正文锚点：${paper.paperId}`])
    }
  }
}

export async function prepareSurvey(ws: WerdenWorkspaceService, id: string, input: unknown, auditedAnchors?: readonly string[]) {
  const shell = await ws.objects.inspect(id)
  const previous = shell.draftFiles.includes('survey.json')
    ? validateObjectDocument('survey', JSON.parse(await ws.objects.read(id, 'survey.json'))) : undefined
  const doc = input === undefined ? previous : validateObjectDocument('survey', input)
  if (!doc) return undefined // Legacy Markdown-only draft.
  if (!isDeepStrictEqual(decisions(previous), decisions(doc))) throw new ToolArgsError(['不得代替用户确认、修订或排除调研洞察'])
  const strictPublish = !!auditedAnchors?.length
  checkSources(ws, doc, auditedAnchors ?? [], strictPublish)
  for (const rows of [doc.cognition.insights.opportunities, doc.cognition.insights.contradictions]) {
    if (new Set(rows.map(row => row.id)).size !== rows.length || rows.some(row => !row.id.trim())) throw new ToolArgsError(['洞察 ID 必须非空、唯一'])
  }
  for (const gap of doc.cognition.insights.opportunities) {
    if (gap.kind !== 'validated_gap') continue
    const v = gap.validation
    if (!v?.recentVenuesChecked || !v.arxivChecked || !v.evidenceOfAbsence.trim() || new Set(v.altPhrasingsSearched.map(s => s.trim().toLowerCase()).filter(Boolean)).size < 3) {
      throw new ToolArgsError([`空白 ${gap.id} 需要三种不同表述的反搜、顶会与 arXiv 排查和缺席证据`])
    }
  }
  const { citationAudit: _untrusted, ...data } = doc
  return auditedAnchors?.length ? { ...data, citationAudit: { unverifiedCiteCount: 0 } } : data
}
