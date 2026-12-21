import {
  DOMAIN_INSIGHT_KINDS,
  insightDraftDefects,
  type DomainInsightDraft,
  type DomainInsightKind,
  type PaperCard,
  type ResearchThreadDoc,
  type ThreadPaperRole,
} from '@werden-science/dsh-contracts'
import type { ThreadInput, WerdenWorkspaceService } from '@werden-science/dsh-workspace'
import { KnowledgeDegradedError, parseJsonObject, type KnowledgeLlmRunner } from './llm-runner.ts'

/** Cards older than this many are left for the next round so one prompt stays bounded. */
export const MAX_CARDS_PER_DISTILL = 24
const MAX_ANCHOR_EXCERPT = 400

type CardExcerpts = ReadonlyMap<string, readonly { readonly anchorId: string; readonly text: string }[]>

const ROLES: readonly ThreadPaperRole['role'][] = ['origin', 'advance', 'challenge', 'refine', 'survey']

export const DISTILL_SYSTEM = [
  '你是资深领域研究者，负责把同一课题下的贡献卡归纳成研究脉络与可证伪的领域洞察。只依据给出的贡献卡与原文，不编造。',
  '输出一个 JSON 对象：',
  '{"threads":[{"name":"脉络名（不超过 20 字）","question":"这条脉络追问的问题","papers":[{"card":0,"role":"origin|advance|challenge|refine|survey","note":"该论文在脉络中的作用"}],',
  '"trendNote":{"whatChanges":"","whatStays":"","abandoned":"","tensions":"","whatWorks":"","anomalies":[""],"nextUnclaimed":["尚无人认领的下一步"]}}],',
  '"insights":[{"kind":"method|taste|dead_end|anomaly|tension","statement":"一句可证伪的结论","scope":"适用范围",',
  '"priorBelief":"","worksWhen":"","cost":"","expectation":"","discrepancy":"","attribution":"","rulesOut":"","revivalCondition":"",',
  '"implies":[""],"keywords":[""],"subClaims":[""],"negations":["可用来检索反例的否定说法"],"confidence":0.5,',
  '"support":[{"card":0,"anchor":0,"quote":"原文逐字摘录","claim":"该卡片如何支撑"}],"contradict":[{"card":0,"anchor":0,"quote":"原文逐字摘录","claim":"该卡片如何反驳"}]}]}',
  'card 和 anchor 分别使用[卡片 N]和该卡内[原文 N]的实际整数编号，均从 0 开始；confidence 为 0 到 1 的数。',
  '每条洞察必须有 support，优先逐字复制一段连续原文作 quote，不翻译、不拼接。没有对应原文时省略 anchor 与 quote，只作为未核实主张。',
  '不适用的字段可省略，无反驳证据时用空数组。证据不足时返回空的 insights 数组，不要为了凑数编造结论。',
  '硬性要求：method 必须写 worksWhen 与 cost；taste 与 tension 必须写 priorBelief 与 rulesOut；dead_end 必须写 revivalCondition；',
  'anomaly 必须写 expectation 与 discrepancy。不满足的洞察不要输出。脉络最多 6 条，洞察最多 12 条。只输出 JSON。',
].join('\n')

export function distillPrompt(topicTitle: string, cards: readonly PaperCard[], titles: ReadonlyMap<string, string>, excerpts: CardExcerpts = new Map()): string {
  const body = cards.map((card, index) => {
    const d = card.doc
    return [`[卡片 ${index}] ${titles.get(card.paperId) ?? card.paperId}（阅读深度 ${d.readDepth}）`,
      `问题：${d.problem}`, `既有假设：${d.priorAssumption}`, `作者押注：${d.authorBet}`, `方法：${d.methodGist}`,
      `关键结果：${d.keyResult}`, `消融是否支持押注：${d.ablationSupportsBet}`,
      d.negativeFindings.length ? `负面发现：${d.negativeFindings.join('；')}` : '', `意外：${d.surprise}`,
      `使能：${d.enables}`, `淘汰：${d.obsoletes}`,
      ...(excerpts.get(card.cardId) ?? []).map((a, n) => `[原文 ${n}] ${a.text}`)].filter(Boolean).join('\n')
  }).join('\n\n')
  const guidance = cards.length === 1 ? '本轮只有一篇论文，仅提炼该论文直接支持的洞察（最多 2 条、1 条脉络），范围限定在其实际条件内，不推断跨论文共识。' : ''
  return `课题：${topicTitle}\n共 ${cards.length} 张贡献卡。${guidance}\n\n${body}`
}

const text = (value: unknown, limit = 600) => typeof value === 'string' ? value.trim().slice(0, limit) : ''
const list = (value: unknown, max = 8, limit = 200) => (Array.isArray(value) ? value : []).map(item => text(item, limit)).filter(Boolean).slice(0, max)

interface DistilledClaim {
  readonly card: PaperCard
  readonly claim: string
  readonly anchorId: string | null
  readonly excerpt: string | null
}

export interface DistilledInsight {
  readonly kind: DomainInsightKind
  readonly draft: DomainInsightDraft
  readonly confidence: number
  readonly support: readonly DistilledClaim[]
  readonly contradict: readonly DistilledClaim[]
}

export interface DistillOutput {
  readonly threads: readonly ThreadInput[]
  readonly insights: readonly DistilledInsight[]
  /** Insights the model proposed but the hard criteria rejected; reported, never stored. */
  readonly rejected: number
}

/** Validates the strong-model reply. Invalid threads or insights are dropped individually, not the whole round. */
export function parseDistill(reply: string, cards: readonly PaperCard[], modelId: string, excerpts: CardExcerpts = new Map()): DistillOutput {
  const raw = parseJsonObject(reply)
  if (!raw || !Array.isArray(raw.insights)) throw new KnowledgeDegradedError('KNOWLEDGE_OUTPUT_INVALID', '模型没有返回含 insights 数组的蒸馏 JSON')
  const cardAt = (value: unknown) => {
    const index = typeof value === 'number' ? value : typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN
    return Number.isSafeInteger(index) && index >= 0 && index < cards.length ? cards[index] : undefined
  }
  const threads: ThreadInput[] = []
  const seenNames = new Set<string>()
  for (const item of (Array.isArray(raw.threads) ? raw.threads : []).slice(0, 6)) {
    if (!item || typeof item !== 'object') continue
    const t = item as Record<string, unknown>
    const name = text(t.name, 40)
    if (!name || seenNames.has(name)) continue
    const note = (t.trendNote && typeof t.trendNote === 'object' ? t.trendNote : {}) as Record<string, unknown>
    const paperRoles: ThreadPaperRole[] = []
    for (const p of Array.isArray(t.papers) ? t.papers : []) {
      const row = p && typeof p === 'object' ? p as Record<string, unknown> : {}
      const card = cardAt(row.card)
      const role = ROLES.includes(row.role as ThreadPaperRole['role']) ? row.role as ThreadPaperRole['role'] : undefined
      if (card && role && !paperRoles.some(r => r.paperId === card.paperId)) paperRoles.push({ paperId: card.paperId, role, note: text(row.note) })
    }
    if (!paperRoles.length) continue
    seenNames.add(name)
    const doc: ResearchThreadDoc = {
      question: text(t.question), paperRoles, modelId,
      trendNote: {
        whatChanges: text(note.whatChanges, 2000), whatStays: text(note.whatStays, 2000), abandoned: text(note.abandoned, 2000),
        tensions: text(note.tensions, 2000), whatWorks: text(note.whatWorks, 2000),
        anomalies: list(note.anomalies, 12, 600), nextUnclaimed: list(note.nextUnclaimed, 12, 600),
      },
    }
    threads.push({ name, doc })
  }
  const insights: DistilledInsight[] = []
  let rejected = 0
  for (const item of raw.insights.slice(0, 12)) {
    if (!item || typeof item !== 'object') { rejected++; continue }
    const i = item as Record<string, unknown>
    const kind = DOMAIN_INSIGHT_KINDS.includes(i.kind as DomainInsightKind) ? i.kind as DomainInsightKind : undefined
    const optional = Object.fromEntries((['priorBelief', 'worksWhen', 'cost', 'expectation', 'discrepancy', 'attribution', 'rulesOut', 'revivalCondition'] as const)
      .flatMap(key => text(i[key]) ? [[key, text(i[key])]] : []))
    const draft: DomainInsightDraft = {
      statement: text(i.statement), scope: text(i.scope), ...optional, implies: list(i.implies),
      searchHooks: { keywords: list(i.keywords), subClaims: list(i.subClaims), negations: list(i.negations) }, modelId,
    }
    const evidence = (key: 'support' | 'contradict') => (Array.isArray(i[key]) ? i[key] as unknown[] : []).flatMap(e => {
      const row = e && typeof e === 'object' ? e as Record<string, unknown> : {}
      const card = cardAt(row.card)
      const claim = text(row.claim, 1200)
      if (!card || !claim) return []
      const anchor = typeof row.anchor === 'number' && Number.isSafeInteger(row.anchor) && row.anchor >= 0
        ? excerpts.get(card.cardId)?.[row.anchor]
        : undefined
      const quote = typeof row.quote === 'string' ? row.quote.trim() : ''
      const verified = anchor && quote.length > 0 && anchor.text.includes(quote)
      return [{ card, claim, anchorId: verified ? anchor.anchorId : null, excerpt: verified ? quote : null }]
    }).slice(0, 8)
    const support = evidence('support')
    if (!kind || insightDraftDefects(kind, draft, { requireCounterEvidence: false }).length || !support.length) { rejected++; continue }
    const confidence = typeof i.confidence === 'number' && Number.isFinite(i.confidence) ? Math.min(1, Math.max(0, i.confidence)) : 0.5
    insights.push({ kind, draft, confidence, support, contradict: evidence('contradict') })
  }
  return { threads, insights, rejected }
}

/** Collects the topic's undistilled cards first, then recent distilled ones for context, up to the prompt bound. */
export function cardsForDistill(ws: WerdenWorkspaceService, topicId: string): PaperCard[] {
  const fresh = ws.knowledge.listCards({ topicId, distilled: false, limit: MAX_CARDS_PER_DISTILL })
  const context = fresh.length < MAX_CARDS_PER_DISTILL ? ws.knowledge.listCards({ topicId, distilled: true, limit: MAX_CARDS_PER_DISTILL - fresh.length }) : []
  return [...fresh, ...context]
}

export async function distillTopic(ws: WerdenWorkspaceService, runner: KnowledgeLlmRunner, topicId: string, signal: AbortSignal) {
  const cards = cardsForDistill(ws, topicId)
  if (!cards.length) return { cards, output: { threads: [], insights: [], rejected: 0 } as DistillOutput, modelId: null }
  const topicTitle = ws.snapshot(topicId).topics[0]?.title ?? topicId
  const titles = new Map(cards.map(card => [card.paperId, ws.paperCatalog.get(card.paperId)?.title ?? card.paperId]))
  const excerpts: CardExcerpts = new Map(cards.map(card => [card.cardId, card.doc.anchorIds.slice(0, 6).flatMap(anchorId => {
    const anchor = ws.evidence.anchor(anchorId)
    if (!anchor || anchor.paperId !== card.paperId || anchor.parseId !== card.parseId) return []
    const text = anchor.text.trim().slice(0, MAX_ANCHOR_EXCERPT)
    return text ? [{ anchorId, text }] : []
  })]))
  const reply = await runner.runText({ tier: 'strong', system: DISTILL_SYSTEM, prompt: distillPrompt(topicTitle, cards, titles, excerpts), maxTokens: 24000, signal })
  signal.throwIfAborted()
  return { cards, output: parseDistill(reply.text, cards, reply.modelId, excerpts), modelId: reply.modelId }
}
