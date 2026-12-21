import { isManuscriptSourceRange, type ManuscriptDocument, type ObjectDetailFile } from '@werden-science/dsh-contracts'
import { auditStatus, confidence, type ReadingRecord, type ReadingStage } from './records.ts'

export type ManuscriptViewId =
  | 'plan-story'
  | 'plan-figures'
  | 'plan-exemplars'
  | 'body-visual'
  | 'body-source'
  | 'body-pdf-blind'
  | 'body-pdf-final'
  | 'body-polish'
  | 'check-audit'
  | 'check-rebuttal'

export const PAPER_CHECK7_LABELS: ReadonlyArray<{
  key: keyof NonNullable<ManuscriptDocument['preSubmissionAudit']>['paperCheck7']
  label: string
}> = [
  { key: 'numbers', label: '正文数字与实验表格一致' },
  { key: 'terminology', label: '专业术语与物理符号统一' },
  { key: 'codeVsPaper', label: '实验参数与代码提交一致' },
  { key: 'formulasVsCode', label: '文中公式与计算脚本一致' },
  { key: 'citations', label: '引用文献核实与表述克制' },
  { key: 'evalIntegrityInherited', label: '数据与实验完整性继承' },
  { key: 'submissionAndAnonymity', label: '双盲匿名与篇幅规范' },
]

export const REBUTTAL_CONCERN_LABELS: Record<string, string> = {
  misunderstanding: '理解澄清',
  evidence_gap: '需补实验',
  novelty: '创新性说明',
  baseline_fairness: '对照公平性',
  scope_claim: '边界限定',
  writing_clarity: '表述清晰度',
  theory: '理论推导',
  efficiency: '计算效率',
  other: '其他意见',
}

export function defaultManuscriptViewFor(doc: ManuscriptDocument): ManuscriptViewId {
  if (doc.stage === 'story_and_venue') return 'plan-story'
  if (doc.stage === 'rebuttal') return 'check-rebuttal'
  if (doc.stage === 'auditing' && (doc.auditOutdated || doc.preSubmissionAudit?.findings.some(f => !f.resolved))) {
    return 'check-audit'
  }
  return 'body-visual'
}

const phase = { story_and_venue: '叙事与选刊', drafting: '起草', polishing: '润色', auditing: '审计',
  submitted: '已投稿', rebuttal: '返修', camera_ready: '终稿' }
const progress = { planned: '待出图', drafting: '制作中', ready: '就绪', stale_after_rerun: '数据已更新' }
const support = { supported: '有支持', weak_evidence: '证据薄弱', overclaim: '越级声称', missing: '缺失', stale: '已过期' }
const depth = { L0_common_knowledge: '常识', L1_fulltext: '全文', L2_abstract: '仅据摘要', L3_metadata_only: '仅题录' }
const witness = { experiment_claim: '实验主张', figure: '图表', library_paper: '文献', common_knowledge: '常识' }
const fit = { strong_fit: '匹配', borderline: '边界匹配', mismatch: '不匹配' }
const response = { planned: '计划中', drafted: '已起草', verified: '已完成' }
const decision = { major_revision: '大修', minor_revision: '小修', rebuttal_open: '可提交回复', rejected_transfer: '拒稿改投' }
const change = { pending: '待确认', accepted: '已接受', rejected: '已忽略' }

function storyRecords(doc: ManuscriptDocument): ReadingRecord[] {
  const { venueSelection: venue, story, figureTableStoryboard: slots } = doc
  const { skeleton: s, grantBlueprint: grant } = story
  const checks = s.consistencyChecks
  return [
    ...venue.candidates.map(c => ({ title: `候选 · ${c.venueName}`, description: c.rationale,
      fields: { 范围匹配: confidence[c.scopeFit], 页数限制: c.pageLimit, 双盲: c.doubleBlind,
        截止日期: c.deadline, 主要风险: c.keyRisk, 模板: c.latexTemplateId } })),
    { title: '叙事骨架', fields: { 背景: s.background, 局限: s.limitations, 核心思路: s.keyIdeaOrGoal,
      贯穿案例: story.runningExample?.description, 案例有数据依据: story.runningExample?.groundedInExperimentOrData } },
    ...s.challenges.map(c => ({ title: `挑战 · ${c.id}`, description: c.statement, fields: { 技术根因: c.technicalRootCause } })),
    ...s.methodModules.map(m => ({ title: `${m.id} · ${m.name}`, description: m.designSummary,
      fields: { 对应挑战: m.addressesChallengeId, 动机: m.motivation, 技术优势: m.technicalAdvantage } })),
    ...s.contributions.map(c => ({ title: `贡献 · ${c.targetSection}`, description: c.falsifiableStatement,
      fields: { 主张: c.boundClaimIds } })),
    { title: '叙事一致性', fields: { 局限到思路: auditStatus[checks.limitationsToKeyIdea], 思路到挑战: auditStatus[checks.keyIdeaToChallenges],
      挑战到模块: auditStatus[checks.challengesToModules], 模块到贡献: auditStatus[checks.modulesToContributions],
      首句因果链: auditStatus[checks.introFirstSentenceCausalChain] } },
    ...story.antiPatternFlags.map(flag => ({ title: `叙事风险 · ${flag.location}`, description: flag.detail })),
    ...(grant ? [{ title: `申请计划 · ${grant.agency}`, description: grant.longTermVision,
      fields: { 核心假设: grant.centralHypothesis, 目标: grant.aims.map(a => `${a.id} · ${a.questionOrOutcome}`) } }] : []),
    ...slots.map(slot => ({ title: `${slot.kind === 'figure' ? '图' : '表'} · ${slot.slotId}`, badge: progress[slot.status],
      description: slot.rhetoricalMessage, fields: { 所属章节: slot.targetSection, 主张: slot.boundClaimIds,
        图表对象: slot.linkedFigureObjectId ?? slot.linkedTableObjectId, 参考素材: slot.referenceMaterialIds } })),
    ...doc.libraryExemplars.map(e => ({ title: `写法参考 · ${e.section}`, description: e.whatToLearn,
      fields: { 文献: e.paperId, 素材: e.materialId } })),
  ]
}

function manuscriptRecords(doc: ManuscriptDocument, files: readonly ObjectDetailFile[]): ReadingRecord[] {
  const extension = doc.venueSelection.sourceFormat === 'latex' ? 'tex' : 'md'
  return [
    ...doc.meaningRiskDiffs.map((d): ReadingRecord => {
      const name = `${d.section === 'main' ? 'main' : `sections/${d.section}`}.${extension}`
      const source = files.find(file => file.name === name)
      const { sourceStart: start, sourceEnd: end } = d
      const matched = d.sourceSha256 && d.sourceSha256 === source?.sha256 && source?.text && start !== undefined && end !== undefined
        && isManuscriptSourceRange(source.text, start, end) && source.text.slice(start, end) === d.before
        && source.text.indexOf(d.before) === start && source.text.lastIndexOf(d.before) === start
      const location = matched ? `${name} · 第 ${source!.text!.slice(0, start).split(/\r\n?|\n/).length} 行`
        : d.decision === 'pending' ? '无法唯一核对本版原文，需重新定位' : '保留原修订记录'
      return { title: `含义变化 · ${d.section}`, badge: change[d.decision], description: location,
        block: { kind: 'revision', before: d.before, after: d.after }, fields: { 理由: d.reason, 风险: d.riskNote } }
    }),
    ...doc.reverseOutline.map(o => ({ title: `逆向大纲 · ${o.section} · ${o.paragraphIndex}`, description: o.topicSentence,
      fields: { 呼应论点: o.mapsToThesis, 证据: o.evidenceIds, 行数提醒: o.lineCountWarning } })),
  ]
}

function review(doc: ManuscriptDocument): ReadingRecord[] {
  const pending: ReadingRecord[] = []
  const records: ReadingRecord[] = []
  const audit = doc.preSubmissionAudit
  if (doc.auditOutdated) pending.push({ title: '审计已过期', description: '正文已修改，原审计不能说明本版已通过。', block: { kind: 'warning' } })
  if (audit) {
    const check = audit.paperCheck7
    records.push({ title: doc.auditOutdated ? '原审计记录' : '投稿前审计', badge: `选刊${fit[audit.venueFitVerdict]}`, description: audit.venueFitNote,
      fields: { 审计时间: audit.auditedAt, 审计者: audit.auditorAgentId, 数值: auditStatus[check.numbers],
        术语: auditStatus[check.terminology], 代码与论文: auditStatus[check.codeVsPaper], 公式与代码: auditStatus[check.formulasVsCode],
        引用: auditStatus[check.citations], 评测完整性: auditStatus[check.evalIntegrityInherited], 投稿与匿名: auditStatus[check.submissionAndAnonymity],
        审计发现数: audit.findings.length } })
    for (const f of audit.findings) (f.resolved ? records : pending).push({ title: `${f.id} · ${f.location}`, badge: f.severity, description: f.issue,
      fields: { 原文: f.quotedText, 修改建议: f.suggestedFix, 已解决: f.resolved } })
  }
  for (const e of doc.evidenceMap) {
    const stale = e.witnesses.some(w => w.staleWarning)
    const current = e.status === 'supported' && e.witnesses.length && !stale
    const bucket = current ? records : pending
    bucket.push({ title: `证据 · ${e.entryId} · ${e.section}`, description: e.claimSentence,
      badge: stale ? support.stale : e.witnesses.length ? support[e.status] : support.missing,
      fields: { 佐证: e.witnesses.length ? e.witnesses.map(w => [witness[w.kind], w.refId,
        w.citationDepth && depth[w.citationDepth], w.experimentMaxLevel !== undefined && `证据上限 ${w.experimentMaxLevel} 级`,
        w.staleWarning && '已过期'].filter(Boolean).join(' · ')) : '未记录佐证' },
      anchors: e.witnesses.flatMap(w => w.sourceAnchorId ? [w.sourceAnchorId] : []) })
  }
  for (const round of doc.rebuttalRounds) {
    records.push({ title: `返修 · ${round.roundId} · ${round.venueName}`, badge: round.decision && decision[round.decision] })
    for (const reviewer of round.reviewers) for (const concern of reviewer.concerns) {
      const list = concern.responseStatus === 'verified' ? records : pending
      list.push({ title: `${round.roundId} · ${reviewer.reviewerId} · ${concern.id}`, badge: response[concern.responseStatus], description: concern.summary,
        fields: { 回应建议: concern.strategyGuidance, 需补实验: concern.needsNewExperiment, 关联实验: concern.spawnedExperimentObjectId } })
    }
  }
  if (pending[0]) pending[0].section = '待处理'
  return [...pending, ...records]
}

export function manuscriptStages(doc: ManuscriptDocument, files: readonly ObjectDetailFile[]) {
  const { venueSelection: venue, story, preSubmissionAudit, evidenceMap, rebuttalRounds } = doc
  const stages: ReadingStage[] = [{ id: 'story', label: '叙事与选刊', intro: {
    title: story.paperLevel.tensionAndInsight || '论文叙事', description: story.paperLevel.twoSentenceForOutsider,
    badge: phase[doc.stage], fields: { 主投: venue.primaryVenueName, 备选: venue.backupVenueNames,
      语言: venue.outputLanguage === 'zh' ? '中文' : '英文', 源格式: venue.sourceFormat === 'latex' ? 'LaTeX' : 'Markdown' },
  }, records: () => storyRecords(doc) }]
  const primary = files.filter(f => ['markdown', 'tex', 'pdf', 'text'].includes(f.format))
  const extras = files.filter(f => !primary.includes(f))
  if (primary.length) stages.push({ id: 'draft', label: '稿件正文', files: primary,
    records: () => manuscriptRecords(doc, primary), ...(doc.auditOutdated && { intro: { title: '审计已过期，需重新核查' } }) })
  if (extras.length) stages[0]!.files = extras
  if (preSubmissionAudit || evidenceMap.length || rebuttalRounds.length || (!primary.length && doc.meaningRiskDiffs.length)) {
    stages.push({ id: 'audit', label: '审计与返修', records: () => [
      ...(!primary.length ? manuscriptRecords(doc, []) : []), ...review(doc),
    ] })
  }
  return stages
}

export function manuscriptPreference(doc: ManuscriptDocument) {
  if (doc.stage === 'story_and_venue') return 'story'
  if (doc.stage === 'auditing' || doc.stage === 'rebuttal') {
    if (doc.auditOutdated || doc.preSubmissionAudit?.findings.some(f => !f.resolved) || doc.evidenceMap.some(e => e.status !== 'supported' ||
        !e.witnesses.length || e.witnesses.some(w => w.staleWarning)) ||
      doc.rebuttalRounds.some(r => r.reviewers.some(v => v.concerns.some(c => c.responseStatus !== 'verified')))) return 'audit'
  }
  return 'draft'
}
