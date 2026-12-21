import { ToolArgsError } from '@deepseek-ai/dsh-tools'
import { criteriaBlocker, decisionProvenance, validateObjectDocument, type IdeaDocument, type IdeationMode, type ObjectDecisionRecord, type VerificationCriteria } from '@werden-science/dsh-contracts'

export const AUTHOR = 'werden-ideation', REFEREE = 'werden-ideation-referee'
type Candidate = IdeaDocument['candidates'][number]
type Card = IdeaDocument['scorecards'][number]
type Iteration = IdeaDocument['iterations'][number]
export const invalid = (message: string): never => { throw new ToolArgsError([message]) }
const ensure = (ok: unknown, message: string) => { if (!ok) invalid(message) }
const unique = (ids: readonly string[]) => new Set(ids).size === ids.length
const ifThen = (s: string) => /(?:\bif\s+.+?\bthen\s+\S|(?:如果|若|假如).+?(?:那么|则|就|将|会).+)/isu.test(s)
function noBlanks(value: unknown): boolean {
  if (typeof value === 'string') return !!value.trim()
  return !value || typeof value !== 'object' || Object.values(value).every(noBlanks)
}
export const checked = (v: unknown) => {
  try { return validateObjectDocument('idea', v) }
  catch (cause) { return invalid(cause instanceof Error ? cause.message : '无效 idea 文档') }
}
const isRefineMode = (doc: IdeaDocument) => doc.context.mode === 'refine' || Boolean(doc.parentSelectionObjectId)
export function newFunnel(goal: string, mode?: IdeationMode): IdeaDocument {
  ensure(goal.trim(), '首次发散需要 goal')
  return {schemaVersion:1,context:{goal,...(mode?{mode}:{}),stage:'diverging'},candidates:[],scorecards:[],iterations:[],selected:[]}
}
export function upsertCandidates(doc: IdeaDocument, rows: readonly unknown[]) {
  ensure(doc.context.stage === 'diverging' && !doc.scorecards.length, '盲审开始后请提交 revisionResponse，不得重写已评分候选')
  const ids = rows.map(row => record(row).id)
  ensure(ids.length && ids.every(id => typeof id === 'string' && id.trim()) && new Set(ids).size === ids.length, '候选 ID 必须非空且唯一')
  const batch = checked({...doc, candidates:rows}).candidates
  const pool = new Map(doc.candidates.map(c=>[c.id,c]))
  for (const c of batch) {
    ensure(c.status === 'raw' && noBlanks(c) && ifThen(c.ifThenDraft), '发散候选须为 raw，含完整的「如果…则… / if…then…」假设')
    pool.set(c.id,c)
  }
  if (isRefineMode(doc)) ensure(pool.size >= 1 && pool.size <= 5, '打磨模式候选池须有 1–5 个构想')
  else ensure(pool.size >= 10 && pool.size <= 20, '候选池须有 10–20 个不同构想')
  return {...doc, candidates:[...pool.values()]}
}
const dims = ['feasible','interesting','novel','ethical','relevant'] as const
function record(v: unknown): Record<string,unknown> { if (!v || typeof v !== 'object' || Array.isArray(v)) return invalid('需要 JSON 对象'); return v as Record<string,unknown> }
function scoreCard(doc: IdeaDocument, raw: unknown): Card {
  const r = record(raw), f = record(r.finer)
  const card = checked({...doc, scorecards:[{...r,reviewerAgentId:REFEREE, finer:{...f,average:0,minScore:1,isWildcard:false}}]}).scorecards[0]!
  const {l0QuestionGate:l0,l2Novelty:l2} = card
  ensure(noBlanks(card) && card.round >= 1, '评分各项均需实质说明与正轮次')
  ensure(l2.retrievalVerified && l2.closestPriorWorks.length >= 3 && l2.closestPriorWorks.length <= 5 && unique(l2.closestPriorWorks.map(w=>w.title.trim().toLowerCase())), 'L2 需要核验检索并提供 3–5 篇不同的先例')
  ensure(l0.verdict === (!l0.canWriteIfThen?'solution_only':!l0.falsifiableByData?'unfalsifiable_belief':'pass'), 'L0 判定与门禁值冲突')
  const fatal = l0.verdict !== 'pass' || l2.closestPriorWorks.some(w=>w.differingAxis==='none')
  const recommendation = fatal ? 'eliminate' : card.recommendation
  const isWildcard = recommendation === 'wildcard'
  ensure(!isWildcard || (card.finer.novel.score >= 4 && card.finer.interesting.score >= 4), '黑马须具高新颖性与高张力（Novel / Interesting ≥4）')
  const scores = dims.map(d=>card.finer[d].score)
  return {...card,recommendation,finer:{...card.finer,average:scores.reduce<number>((a,b)=>a+b,0)/5,minScore:Math.min(...scores) as Card['finer']['minScore'],isWildcard}}
}
export function scoreCandidates(doc: IdeaDocument, rows: readonly unknown[]) {
  const refine = isRefineMode(doc)
  ensure(['diverging','scoring'].includes(doc.context.stage) && doc.candidates.length >= (refine ? 1 : 10) && rows.length, '仅在发散或评分阶段提交盲审卡')
  const cards = rows.map(r=>scoreCard(doc,r)), all = [...doc.scorecards,...cards]
  ensure(unique(all.map(c=>c.id)) && unique(all.map(c=>JSON.stringify([c.candidateId,c.round]))), '盲审卡 ID 或候选轮次重复')
  const pool = new Map(doc.candidates.map(c=>[c.id,c]))
  const latest = new Map(doc.scorecards.map(c => [c.candidateId, c]))
  for (const card of cards) {
    const c = pool.get(card.candidateId) ?? invalid('评分指向不存在的候选')
    const previous = latest.get(c.id)
    ensure(!previous || previous.round < card.round, '评分轮次必须递增')
    latest.set(c.id, card)
    const status: Candidate['status'] = ({shortlist:'shortlisted',wildcard:'wildcard',eliminate:'eliminated',revise:'raw'} as const)[card.recommendation]
    pool.set(c.id,{...c,status,statusNote:card.l0QuestionGate.note})
  }
  let candidates = [...pool.values()]
  const compare = (a:Candidate,b:Candidate) => {
    const ca=latest.get(a.id)!, cb=latest.get(b.id)!
    return (cb.finer.average-ca.finer.average) || (cb.finer.novel.score-ca.finer.novel.score) || a.id.localeCompare(b.id)
  }
  // Keep a single deterministic black-horse slot, then converge to at most five finalists.
  const wildcards=candidates.filter(c=>c.status==='wildcard').sort(compare)
  if(wildcards.length>1) {
    const promoted=wildcards[0]!.id
    candidates=candidates.map(c=>c.status==='wildcard'&&c.id!==promoted?{...c,status:'shortlisted'}:c)
  }
  const eligible = candidates.filter(c=>c.status==='shortlisted'||c.status==='wildcard')
  if (eligible.length > 5) {
    const ranked = eligible.slice().sort((a,b)=>(Number(b.status==='wildcard')-Number(a.status==='wildcard'))||compare(a,b))
    const keep = new Set(ranked.slice(0,5).map(c=>c.id))
    candidates = candidates.map(c=>keep.has(c.id)?c:{...c,status:c.status==='shortlisted'||c.status==='wildcard'?'eliminated':c.status})
  }
  if (!refine && new Set(all.map(c=>c.candidateId)).size === candidates.length && !candidates.some(c=>c.status==='wildcard')) {
    const status = new Map(candidates.map(c=>[c.id,c.status])), latest = new Map(all.map(c=>[c.candidateId,c]))
    const chosen = [...latest.values()].filter(c=>status.get(c.candidateId)!=='eliminated' && c.l0QuestionGate.verdict==='pass' && c.l2Novelty.closestPriorWorks.every(w=>w.differingAxis!=='none') && c.finer.novel.score>=4 && c.finer.interesting.score>=4)
      .sort((a,b)=>b.finer.novel.score-a.finer.novel.score || b.finer.interesting.score-a.finer.interesting.score || a.candidateId.localeCompare(b.candidateId))[0]
    if (chosen) {
      const ix = candidates.findIndex(c=>c.id===chosen.candidateId), prior = all.findIndex(x=>x===chosen)
      all[prior] = {...chosen,recommendation:'wildcard',finer:{...chosen.finer,isWildcard:true}}
      candidates[ix] = {...candidates[ix]!,status:'wildcard'}
    } else if (candidates.some(c=>c.status==='shortlisted')) invalid('盲审须保留至少一名高新颖高张力的合格黑马（Novel 与 Interesting 均 ≥4，且无撞车）')
  }
  return checked({...doc,context:{...doc.context,stage:'scoring'},candidates,scorecards:all})
}
export function attack(doc: IdeaDocument, raw: unknown) {
  const i = checked({...doc,iterations:[raw]}).iterations[0]!
  const c = doc.candidates.find(x=>x.id===i.candidateId)
  ensure(['scoring','iterating'].includes(doc.context.stage) && c && ['shortlisted','wildcard','iterating'].includes(c.status), '只能对入围构想做对抗审查')
  if (doc.context.stage==='scoring') {
    const finalists=doc.candidates.filter(c=>c.status==='wildcard'||c.status==='shortlisted')
    if (isRefineMode(doc)) {
      ensure(new Set(doc.scorecards.map(c=>c.candidateId)).size===doc.candidates.length && finalists.length>=1 && finalists.length<=5, '先完成全部盲审，至少保留 1 名入围构想')
    } else {
      ensure(new Set(doc.scorecards.map(c=>c.candidateId)).size===doc.candidates.length && finalists.length>=3 && finalists.length<=5 && finalists.some(c=>c.status==='wildcard'), '先完成全部盲审，保留 3–5 名入围者（至少一名合格黑马）')
    }
  }
  ensure(!i.revisionResponse && noBlanks(i) && i.attacks.length && unique(i.attacks.map(a=>a.id)), '审查员只能提交 Steel-man 与非空、唯一的攻击项')
  const last = doc.iterations.filter(x=>x.candidateId===i.candidateId).at(-1)
  ensure(i.round === (last?.round??0)+1 && (!last || last.revisionResponse), '下一轮必须紧接上轮修订回应')
  const fatal = i.attacks.find(a=>a.severity==='CRITICAL')
  return checked({...doc,context:{...doc.context,stage:'iterating'},iterations:[...doc.iterations,i],candidates:doc.candidates.map(x=>x.id!==i.candidateId?x:{...x,status:'iterating',...(fatal?{statusNote:fatal.critique}:{})})})
}
export function revise(doc: IdeaDocument, id: string, round: number, response: unknown) {
  const i = doc.iterations.find(x=>x.candidateId===id && x.round===round)
  ensure(doc.context.stage==='iterating' && i && !i.revisionResponse && doc.candidates.find(c=>c.id===id)?.status==='iterating', '需要尚未回应、未熔断的对抗轮次')
  const next = checked({...doc,iterations:doc.iterations.map(x=>x===i?{...x,revisionResponse:response}:x)})
  const r = next.iterations.find(x=>x.candidateId===id && x.round===round)!.revisionResponse!
  ensure(noBlanks(r) && ifThen(r.updatedIfThen) && r.addressedAttackIds.length && unique(r.addressedAttackIds) && r.addressedAttackIds.every(a=>i!.attacks.some(x=>x.id===a)), '修订须准确引用该轮攻击 ID，并给出新版可证伪假设')
  return next
}
export const winnerTool = 'werden_idea_commit_winners'
export const criteriaTool = 'werden_idea_confirm_criteria'

/** Validate a proposal without ever constructing a signed document from model arguments. */
export function winnerProposal(doc: IdeaDocument, rows: unknown, splitIntoSeparateObjects = false) {
  if (doc.context.stage !== 'iterating' || doc.selected.length || !Array.isArray(rows) || !rows.length) return invalid('拍板前须独立对抗审查，胜出清单不能为空')
  const unsigned = rows.map(input => {
    const row = record(input), signoff = record(row.l1ResearcherSignoff), contract = record(row.hypothesisContract)
    ensure(signoff.confirmedByUser === undefined || signoff.confirmedByUser === false, '不得代替研究者确认 L1')
    ensure(contract.criteriaConfirmed === undefined || contract.criteriaConfirmed === false, '不得代替研究者确认验证标准')
    const { criteriaConfirmed: _drop, ...cleanContract } = contract
    return { ...row, l1ResearcherSignoff: { ...signoff, confirmedByUser: false }, hypothesisContract: cleanContract }
  })
  const winners = checked({ ...doc, selected: unsigned }).selected
  ensure(unique(winners.map(w => w.candidateId)), '胜出候选 ID 重复')
  const detail: string[] = []
  for (const w of winners) {
    const candidate = doc.candidates.find(c => c.id === w.candidateId)
    const latest = doc.iterations.filter(i => i.candidateId === w.candidateId).at(-1)
    const card = doc.scorecards.filter(c => c.candidateId === w.candidateId).at(-1)
    if (candidate?.status !== 'iterating' || !latest?.revisionResponse || !card || card.reviewerAgentId !== REFEREE
      || card.l0QuestionGate.verdict !== 'pass' || latest.attacks.some(a => a.severity === 'CRITICAL')) return invalid('胜出者须已完成独立盲审、对抗及回应且未熔断')
    ensure(noBlanks(w) && w.hypothesisContract.rivals.length, '需研究者确认 L1、完整 H1、竞争解释、证伪红线及最小判别实验')
    ensure(w.outcomeState==='ready_to_test' && !w.promotedObjectId && !w.linkedExperimentObjectIds && !w.pivotOrDeadEndLesson, '首次签字不得指定衍生节点或预判实验结果')
    const { whoHurts, whoseDecisionChanges, stillCareIn3Years } = w.l1ResearcherSignoff
    const { mainHypothesis: h, subkind, rivals, killCriterion, minimumDiscriminatingTest, verificationCriteria } = w.hypothesisContract
    const criteriaLine = verificationCriteria
      ? `验证标准（确认后将锁定）：数据集 ${verificationCriteria.dataset}；评测指标 ${verificationCriteria.metric}；训练方法 ${verificationCriteria.method}`
      : '验证标准：尚未制定（后续派发实验前须单独起草并经研究者确认）'
    detail.push([
      `${candidate.id} · ${candidate.title} → ${w.title}（${w.contributionType}）`,
      `R${latest.round} 回应：${latest.revisionResponse.updatedIfThen}；剩余风险：${latest.revisionResponse.remainingRisks.join('；') || '未列出'}`,
      `问题：${w.twoSentenceStory.problemAndConsequence}；方法：${w.twoSentenceStory.methodAndWhyItWorks}`,
      `L1：影响 ${whoHurts}；改变 ${whoseDecisionChanges} 的决策；三年后仍重要：${stillCareIn3Years ? '是' : '否'}`,
      `主假设（${subkind}）：${h.statement}；条件：${h.scopeConditions}；机制：${h.mechanism}；预测：${h.predictedOutcome}`,
      ...rivals.map(r => `竞争解释 ${r.label}（${r.kind}）：${r.statement}；对照预测：${r.contrastingPrediction}`),
      `证伪条件：${killCriterion}；最小实验：${minimumDiscriminatingTest}`,
      criteriaLine,
    ].join('\n'))
  }
  if (splitIntoSeparateObjects) {
    ensure(winners.length > 1, '提请拆分需要多项胜出构想')
    const extra = winners.slice(1)
    detail.push(`同时向画布提交 ${extra.length} 项待确认的空白构想建点建议：${extra.map(w => `「${w.title}」`).join('、')}。本次不建点、不复制签字；需在画布另行确认。`)
  }
  return { winners, summary: `本人签字并选定以下 ${winners.length} 项构想？将结束本轮选拔，不代表假设已验证。\n\n${detail.join('\n\n')}` }
}

export function selectWinners(doc: IdeaDocument, decision: ObjectDecisionRecord) {
  const provenance = decisionProvenance(decision, 'idea-winner', winnerTool)
  const payload = decision.payload as { winners?: unknown; splitIntoSeparateObjects?: unknown }
  const split = payload.splitIntoSeparateObjects === true
  const { winners, summary } = winnerProposal(doc, payload.winners, split)
  ensure(summary === decision.summary, '构想提案已变化，需重新确认')
  const selected = winners.map(w => {
    const completeCriteria = criteriaBlocker({ ...w.hypothesisContract, criteriaConfirmed: true }) === null
    return {
      ...w,
      l1ResearcherSignoff: { ...w.l1ResearcherSignoff, confirmedByUser: true },
      hypothesisContract: completeCriteria ? { ...w.hypothesisContract, criteriaConfirmed: true } : w.hypothesisContract,
    }
  })
  const candidates = doc.candidates.map(c => selected.some(w => w.candidateId === c.id) ? { ...c, status: 'selected' } : c)
  return { provenance, split, doc: checked({ ...doc, context: { ...doc.context, stage: 'committed' }, selected, candidates }) }
}

function signedWinner(doc: IdeaDocument, candidateId?: string) {
  const signed = doc.selected.filter(w => w.l1ResearcherSignoff.confirmedByUser)
  ensure(signed.length, '构想尚未经研究者签字定稿，请先完成胜出构想签字')
  if (candidateId !== undefined) {
    const match = signed.find(w => w.candidateId === candidateId)
    return match ?? invalid(`未找到已签字的胜出构想：${candidateId}`)
  }
  ensure(signed.length === 1, '存在多项胜出构想，请明确指定 candidateId')
  return signed[0]!
}

function normalizeCriteria(raw: unknown): VerificationCriteria {
  const input = record(raw)
  ensure(typeof input.dataset === 'string' && typeof input.metric === 'string' && typeof input.method === 'string', '验证标准必须包含 dataset、metric、method 字符串字段')
  return { dataset: (input.dataset as string).trim(), metric: (input.metric as string).trim(), method: (input.method as string).trim() }
}

/** Draft or revise verification criteria on a signed winner; always clears prior confirmation so changes require re-approval. */
export function draftCriteria(doc: IdeaDocument, rawCriteria: unknown, candidateId?: string) {
  const target = signedWinner(doc, candidateId)
  const verificationCriteria = normalizeCriteria(rawCriteria)
  const selected = doc.selected.map(w => w.candidateId === target.candidateId
    ? { ...w, hypothesisContract: { ...w.hypothesisContract, verificationCriteria, criteriaConfirmed: false } }
    : w)
  return checked({ ...doc, selected })
}

/** Build a researcher-confirmation proposal for complete verification criteria (drafted or explicitly supplied). */
export function criteriaProposal(doc: IdeaDocument, rawCriteria?: unknown, candidateId?: string) {
  const target = signedWinner(doc, candidateId)
  const criteria = rawCriteria !== undefined ? normalizeCriteria(rawCriteria) : target.hypothesisContract.verificationCriteria
  if (!criteria || criteriaBlocker({ ...target.hypothesisContract, verificationCriteria: criteria, criteriaConfirmed: true }) !== null) {
    return invalid('验证标准必须填齐数据集（dataset）、评测指标（metric）与训练方法（method）后才能提交研究者确认')
  }
  const summary = [
    `确认锁定构想「${target.title}」（${target.candidateId}）的验证标准？确认后允许派发实验；后续如修改标准须重新确认。`,
    '',
    `数据集：${criteria.dataset}`,
    `评测指标：${criteria.metric}`,
    `训练方法：${criteria.method}`,
  ].join('\n')
  return { candidateId: target.candidateId, verificationCriteria: criteria, summary }
}

export function confirmCriteria(doc: IdeaDocument, decision: ObjectDecisionRecord) {
  const provenance = decisionProvenance(decision, 'idea-criteria', criteriaTool)
  const payload = decision.payload as { candidateId?: unknown; verificationCriteria?: unknown }
  const candidateId = typeof payload.candidateId === 'string' ? payload.candidateId : invalid('缺少 candidateId')
  const { verificationCriteria, summary } = criteriaProposal(doc, payload.verificationCriteria, candidateId)
  ensure(summary === decision.summary, '验证标准提案已变化，需重新确认')
  const selected = doc.selected.map(w => w.candidateId === candidateId
    ? { ...w, hypothesisContract: { ...w.hypothesisContract, verificationCriteria, criteriaConfirmed: true } }
    : w)
  return { provenance, doc: checked({ ...doc, selected }) }
}
export function childDocument(doc: IdeaDocument, index: number, parentSelectionObjectId: string) {
  const winner=doc.selected[index]!, belongs=(x:Iteration|Card)=>x.candidateId===winner.candidateId
  return checked({...doc,parentSelectionObjectId,context:{...doc.context,mode:'refine'},candidates:doc.candidates.filter(c=>c.id===winner.candidateId),scorecards:doc.scorecards.filter(belongs),iterations:doc.iterations.filter(belongs),selected:[winner]})
}
