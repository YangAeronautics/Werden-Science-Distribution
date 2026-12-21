import type { PaperCardDoc, PaperReadDepth } from '@werden-science/dsh-contracts'
import type { SourceAnchor, WerdenWorkspaceService } from '@werden-science/dsh-workspace'
import { KnowledgeDegradedError, parseJsonObject, type KnowledgeLlmRunner } from './llm-runner.ts'

/** The excerpt sent to the weak model: a bounded, numbered view of the parse so anchors can be cited back. */
export interface CardExcerpt {
  readonly text: string
  readonly anchorIds: readonly string[]
  readonly readDepth: PaperReadDepth
}

const EXCERPT_CHAR_BUDGET = 24_000
const BLOCK_CHAR_LIMIT = 900
const SKIP_KINDS = new Set(['header', 'footer', 'page_number', 'page-number', 'reference', 'references', 'bibliography'])

/**
 * Picks blocks in reading order until the budget runs out. Each block keeps its index so the model can cite
 * `[#n]`, which maps back to an immutable anchor. Read depth is reported honestly from how far we got.
 */
export function buildExcerpt(blocks: readonly SourceAnchor[]): CardExcerpt {
  const lines: string[] = []
  const anchorIds: string[] = []
  let used = 0
  let consumed = 0
  for (const block of blocks) {
    consumed++
    if (SKIP_KINDS.has(block.kind.toLowerCase())) continue
    const text = block.text.replace(/\s+/g, ' ').trim()
    if (text.length < 8) continue
    const clipped = text.length > BLOCK_CHAR_LIMIT ? `${text.slice(0, BLOCK_CHAR_LIMIT)}…` : text
    const line = `[#${anchorIds.length}${block.page ? ` p${block.page}` : ''}] ${clipped}`
    if (used + line.length > EXCERPT_CHAR_BUDGET) { consumed--; break }
    lines.push(line)
    anchorIds.push(block.anchorId)
    used += line.length
  }
  const share = blocks.length ? consumed / blocks.length : 0
  const readDepth: PaperReadDepth = share >= 0.9 ? 'full' : share >= 0.25 ? 'body' : 'abstract'
  return { text: lines.join('\n'), anchorIds, readDepth }
}

export const CARD_SYSTEM = [
  '你是严谨的科研文献分析助手，只依据给出的原文片段工作，绝不编造原文没有的信息。',
  '输出一个 JSON 对象，字段全部使用中文短句，未提及时写空串：',
  '{"problem":"研究要解决的问题","priorAssumption":"领域此前默认的假设","authorBet":"作者押注的关键判断",',
  '"methodGist":"方法要点","keyResult":"最关键的结果（尽量带数值）","ablationSupportsBet":"yes|partial|no|unknown",',
  '"negativeFindings":["失败、局限或反例"],"surprise":"出乎意料之处","enables":"这项工作让什么成为可能",',
  '"obsoletes":"这项工作让什么过时","anchors":[片段编号整数，最多 12 个，只引用支撑以上结论的片段]}',
  '不要输出 JSON 以外的内容。',
].join('\n')

export function cardPrompt(title: string, excerpt: CardExcerpt): string {
  return `论文标题：${title}\n阅读深度：${excerpt.readDepth}\n\n原文片段（方括号内为片段编号与页码）：\n${excerpt.text}`
}

const text = (value: unknown, limit = 2000) => typeof value === 'string' ? value.trim().slice(0, limit) : ''

/** Turns the model reply into a card doc. Unknown anchor numbers are dropped, never guessed. */
export function parseCard(reply: string, excerpt: CardExcerpt): PaperCardDoc {
  const raw = parseJsonObject(reply)
  if (!raw) throw new KnowledgeDegradedError('KNOWLEDGE_OUTPUT_INVALID', '模型没有返回可解析的贡献卡 JSON')
  const ablation = ['yes', 'partial', 'no', 'unknown'].includes(String(raw.ablationSupportsBet)) ? raw.ablationSupportsBet as PaperCardDoc['ablationSupportsBet'] : 'unknown'
  const anchors = Array.isArray(raw.anchors) ? raw.anchors : []
  const anchorIds = [...new Set(anchors.flatMap(value => {
    const index = typeof value === 'number' ? value : typeof value === 'string' && /^#?\d+$/.test(value) ? Number(value.replace(/^#/, '')) : NaN
    return Number.isSafeInteger(index) && index >= 0 && index < excerpt.anchorIds.length ? [excerpt.anchorIds[index]!] : []
  }))].slice(0, 12)
  const doc: PaperCardDoc = {
    problem: text(raw.problem), priorAssumption: text(raw.priorAssumption), authorBet: text(raw.authorBet), methodGist: text(raw.methodGist),
    keyResult: text(raw.keyResult), ablationSupportsBet: ablation,
    negativeFindings: (Array.isArray(raw.negativeFindings) ? raw.negativeFindings : []).map(item => text(item, 600)).filter(Boolean).slice(0, 12),
    surprise: text(raw.surprise), enables: text(raw.enables), obsoletes: text(raw.obsoletes), anchorIds, readDepth: excerpt.readDepth,
  }
  if (!doc.problem || !doc.keyResult) throw new KnowledgeDegradedError('KNOWLEDGE_OUTPUT_INVALID', '贡献卡缺少研究问题或关键结果')
  return doc
}

export interface ExtractCardResult {
  readonly cardId: string
  readonly topicIds: readonly string[]
}

/** Weak-model extraction of one paper's contribution card, bound to an immutable parse version. */
export async function extractCard(ws: WerdenWorkspaceService, runner: KnowledgeLlmRunner, request: { paperId: string; parseId: string; signal: AbortSignal }): Promise<ExtractCardResult> {
  const { paperId, parseId, signal } = request
  const parse = ws.evidence.readParse(parseId)
  if (!parse || parse.paperId !== paperId || !parse.blocks.length) throw new KnowledgeDegradedError('KNOWLEDGE_PARSE_MISSING', '论文尚无可用解析版本')
  const excerpt = buildExcerpt(parse.blocks)
  if (!excerpt.anchorIds.length) throw new KnowledgeDegradedError('KNOWLEDGE_PARSE_MISSING', '解析结果里没有可读正文')
  const title = ws.paperCatalog.get(paperId)?.title ?? paperId
  const reply = await runner.runText({ tier: 'weak', system: CARD_SYSTEM, prompt: cardPrompt(title, excerpt), maxTokens: 4096, signal })
  signal.throwIfAborted()
  const doc = parseCard(reply.text, excerpt)
  const card = ws.knowledge.upsertCard({ paperId, parseId, modelId: reply.modelId, doc })
  return { cardId: card.cardId, topicIds: card.topicIds }
}
