import type { MaterialRetriever } from '@werden-science/dsh-contracts'
import type { DomainInsight } from '@werden-science/dsh-contracts'
import type { InsightEvidenceInput, MaterialRecord, WerdenWorkspaceService } from '@werden-science/dsh-workspace'
import { KnowledgeDegradedError, parseJsonObject, type KnowledgeLlmRunner } from './llm-runner.ts'

const MAX_CANDIDATES = 8
const EXCERPT_LIMIT = 600

export interface CounterCandidate {
  readonly paperId: string
  readonly anchorId: string
  readonly text: string
  readonly source: 'material' | 'card'
}

/**
 * Collects passages that might contradict an insight: full-text material hits for each negation hook, then
 * original passages from contribution-card hits. Papers already cited as support are skipped.
 * When the optional vector retriever answers without degrading, it re-ranks the material hits.
 */
export async function counterCandidates(
  ws: WerdenWorkspaceService,
  insight: DomainInsight,
  options: { readonly retriever?: MaterialRetriever | undefined; readonly signal: AbortSignal },
): Promise<{ candidates: CounterCandidate[]; scope: string }> {
  const supportPapers = new Set(ws.knowledge.listEvidence(insight.insightId).filter(e => e.stance === 'support').flatMap(e => e.paperId ? [e.paperId] : []))
  const negations = insight.doc.searchHooks.negations.filter(Boolean).slice(0, 4)
  const queries = negations.length ? negations : insight.doc.searchHooks.keywords.slice(0, 2)
  const seen = new Set<string>()
  const materials: MaterialRecord[] = []
  for (const query of queries) {
    options.signal.throwIfAborted()
    for (const hit of ws.evidence.searchMaterials(query, 12)) {
      if (supportPapers.has(hit.paperId) || seen.has(hit.anchorId)) continue
      seen.add(hit.anchorId)
      materials.push(hit)
    }
  }
  let ranked = materials
  let vector = false
  if (options.retriever && materials.length > 1) {
    const result = await vectorRank(options.retriever, queries.join(' '), materials, options.signal)
    if (result) { ranked = result; vector = true }
  }
  const candidates: CounterCandidate[] = ranked.slice(0, MAX_CANDIDATES).map(m => ({ paperId: m.paperId, anchorId: m.anchorId, text: m.text.slice(0, EXCERPT_LIMIT), source: 'material' }))
  for (const query of queries) {
    if (candidates.length >= MAX_CANDIDATES) break
    for (const card of ws.knowledge.searchCards(query, { limit: 6 })) {
      if (supportPapers.has(card.paperId)) continue
      for (const anchorId of card.doc.anchorIds) {
        if (candidates.length >= MAX_CANDIDATES) break
        if (seen.has(anchorId)) continue
        const anchor = ws.evidence.anchor(anchorId)
        if (!anchor || anchor.paperId !== card.paperId || anchor.parseId !== card.parseId || !anchor.text.trim()) continue
        seen.add(anchorId)
        candidates.push({ paperId: card.paperId, anchorId, text: anchor.text.trim().slice(0, EXCERPT_LIMIT), source: 'card' })
      }
    }
  }
  // Four 200-character queries plus the verdict can exceed the store's 600-character scope.
  // Only abbreviate the display copy; searches and the Insight's original hooks stay intact.
  const labels = queries.map(q => q.length > 130 ? `${q.slice(0, 129)}…` : q)
  const scope = `本地文献库全文与贡献卡（${vector ? '向量重排' : '关键词'}检索：${labels.join(' / ') || '无检索词'}）`
  return { candidates, scope }
}

/** Optional vector re-ranking. Any failure keeps keyword order, which the scope string then reports honestly. */
async function vectorRank(retriever: MaterialRetriever, query: string, materials: readonly MaterialRecord[], signal: AbortSignal): Promise<MaterialRecord[] | undefined> {
  let result: Awaited<ReturnType<MaterialRetriever['search']>>
  try {
    result = await retriever.search(query, materials.map(m => ({ id: m.materialId, coverage: 1 })), signal, 'R1')
  } catch (cause) {
    signal.throwIfAborted()
    return keywordFallback(cause)
  }
  if (result.degraded || !result.hits.length) return undefined
  const order = new Map(result.hits.map((hit, index) => [hit.id, index]))
  return [...materials].sort((a, b) => (order.get(a.materialId) ?? 1e9) - (order.get(b.materialId) ?? 1e9))
}
function keywordFallback(_cause: unknown): undefined { return undefined }

export const CHECK_SYSTEM = [
  '你在为一条领域洞察做反例审查。逐条判断给出的原文片段与该洞察的关系，只依据片段本身，不推测。',
  '输出 JSON：{"verdicts":[{"index":片段编号整数,"stance":"contradict|support|irrelevant","claim":"一句话说明理由","condition":"成立的条件或范围"}]}',
  '拿不准时判 irrelevant。只输出 JSON。',
].join('\n')

export function checkPrompt(insight: DomainInsight, candidates: readonly CounterCandidate[]): string {
  const d = insight.doc
  const head = [`洞察（${insight.kind}）：${d.statement}`, `适用范围：${d.scope}`, d.worksWhen && `成立条件：${d.worksWhen}`, d.rulesOut && `排除：${d.rulesOut}`].filter(Boolean).join('\n')
  return `${head}\n\n片段：\n${candidates.map((c, i) => `[${i}] ${c.text}`).join('\n')}`
}

export function parseVerdicts(reply: string, candidates: readonly CounterCandidate[]): InsightEvidenceInput[] {
  const raw = parseJsonObject(reply)
  if (!raw) throw new KnowledgeDegradedError('KNOWLEDGE_OUTPUT_INVALID', '反例审查没有返回可解析的 JSON')
  const out: InsightEvidenceInput[] = []
  for (const row of Array.isArray(raw.verdicts) ? raw.verdicts : []) {
    if (!row || typeof row !== 'object') continue
    const v = row as Record<string, unknown>
    const candidate = typeof v.index === 'number' && Number.isSafeInteger(v.index) ? candidates[v.index] : undefined
    const stance = v.stance === 'contradict' || v.stance === 'support' ? v.stance : undefined
    const claim = typeof v.claim === 'string' ? v.claim.trim().slice(0, 1200) : ''
    if (!candidate || !stance || !claim) continue
    out.push({ stance, sourceKind: 'paper', paperId: candidate.paperId, anchorId: candidate.anchorId, readDepth: null, claim,
      excerpt: candidate.text, condition: typeof v.condition === 'string' ? v.condition.trim().slice(0, 600) : '' })
  }
  return out
}

/**
 * Weak-model counter-evidence check. Writes evidence and the explicit search conclusion through the
 * store's automatic, statement-preserving paths only.
 */
export async function checkInsight(
  ws: WerdenWorkspaceService,
  runner: KnowledgeLlmRunner,
  insightId: string,
  options: { readonly retriever?: MaterialRetriever | undefined; readonly signal: AbortSignal },
): Promise<{ found: number; supported: number; scope: string }> {
  const insight = ws.knowledge.getInsight(insightId)
  if (!insight || insight.status === 'archived') return { found: 0, supported: 0, scope: '' }
  const { candidates, scope } = await counterCandidates(ws, insight, options)
  options.signal.throwIfAborted()
  if (!candidates.length) {
    ws.knowledge.recordCounterEvidence(insightId, { state: 'none-in-scope', scope: `${scope}；未检索到候选片段`, checkedAt: Date.now() })
    return { found: 0, supported: 0, scope }
  }
  const reply = await runner.runText({ tier: 'weak', system: CHECK_SYSTEM, prompt: checkPrompt(insight, candidates), maxTokens: 4096, signal: options.signal })
  options.signal.throwIfAborted()
  const evidence = parseVerdicts(reply.text, candidates)
  if (evidence.length) ws.knowledge.appendEvidence(insightId, evidence)
  const found = evidence.filter(e => e.stance === 'contradict').length
  ws.knowledge.recordCounterEvidence(insightId, { state: found ? 'found' : 'none-in-scope', scope: `${scope}；审查 ${candidates.length} 个片段`, checkedAt: Date.now() })
  return { found, supported: evidence.length - found, scope }
}
