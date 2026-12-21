import { defineTool, ToolArgsError, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import {
  DOMAIN_INSIGHT_KINDS,
  DOMAIN_INSIGHT_STATUSES,
  estimateTokens,
  type DomainInsight,
  type DomainInsightKind,
  type DomainInsightStatus,
  type KnowledgeDistillResult,
  type SessionContextBinding,
  type SessionContextContributor,
} from '@werden-science/dsh-contracts'
import type { WerdenWorkspaceService } from '@werden-science/dsh-workspace'

type Json = string | number | boolean | null | Json[] | { [key: string]: Json }
/** Tool results must be plain mutable JSON; readonly contract objects are cloned through one boundary. */
function json<T>(value: T): { [key: string]: Json } {
  return JSON.parse(JSON.stringify(value)) as { [key: string]: Json }
}

/** Layer A hard budget: the per-turn index never exceeds this many estimated tokens. */
export const LAYER_A_TOKEN_BUDGET = 1600
const KIND_LABEL: Record<DomainInsightKind, string> = { method: '方法', taste: '取舍', dead_end: '死胡同', anomaly: '异常', tension: '张力' }
const KIND_WEIGHT: Record<DomainInsightKind, number> = { dead_end: 0, anomaly: 1, tension: 2, taste: 3, method: 4 }
const STATUS_WEIGHT: Record<DomainInsightStatus, number> = { reviewed: 0, needs_review: 1, draft: 2, disputed: 3, archived: 9 }

export const INDEX_DISCIPLINE = '使用纪律：以下是从本地文献浓缩出的二手索引，不是原文。引用具体数值、公式或原话前，先用 werden_knowledge_inspect 展开并回查 anchorId 对应原文；有争议（disputed）或待复核（needs_review）的条目只能作为线索。'

/** Ordering for Layer A: reviewed before drafts, failure knowledge before general methods, stronger support first. */
export function rankForIndex(insights: readonly DomainInsight[]): DomainInsight[] {
  return [...insights].filter(i => i.status !== 'archived').sort((a, b) =>
    STATUS_WEIGHT[a.status] - STATUS_WEIGHT[b.status]
    || KIND_WEIGHT[a.kind] - KIND_WEIGHT[b.kind]
    || (b.supportCount - b.contradictCount) - (a.supportCount - a.contradictCount)
    || b.confidence - a.confidence
    || b.updatedAt - a.updatedAt)
}

export function indexLine(insight: DomainInsight): string {
  const d = insight.doc
  const qualifier = insight.kind === 'method' ? d.worksWhen : insight.kind === 'dead_end' ? d.revivalCondition && `复活条件：${d.revivalCondition}` : insight.kind === 'anomaly' ? d.discrepancy : d.rulesOut && `排除：${d.rulesOut}`
  const scope = insight.topicId === null ? '通用' : '本课题'
  return `- [${insight.insightId.slice(0, 8)} | ${KIND_LABEL[insight.kind]} | ${insight.status} | +${insight.supportCount}/-${insight.contradictCount} | ${scope}] ${d.statement}${qualifier ? `（${qualifier}）` : ''}`
}

/**
 * Renders the per-turn index within the token budget. Returns an empty string when there is nothing to say,
 * so a session with no insights carries zero extra context (H63: empty context text contributes nothing).
 */
export function renderIndex(ws: WerdenWorkspaceService, topicId: string, budget = LAYER_A_TOKEN_BUDGET): string {
  const ranked = rankForIndex(ws.knowledge.listInsights({ topicId, limit: 200 }))
  const threads = ws.knowledge.listThreads(topicId)
  if (!ranked.length && !threads.length) return ''
  const stats = ws.knowledge.stats(topicId)
  const header = [`## 领域知识索引（本地 ${stats.cardCount} 篇贡献卡 · ${stats.insightCount} 条洞察 · ${stats.deadEndCount} 条死胡同）`, INDEX_DISCIPLINE]
  const lines = [...header]
  let used = estimateTokens(lines.join('\n'))
  const push = (line: string) => {
    const cost = estimateTokens(line) + 1
    if (used + cost > budget) return false
    lines.push(line)
    used += cost
    return true
  }
  let shown = 0
  for (const insight of ranked) {
    if (!push(indexLine(insight))) break
    shown++
  }
  if (threads.length) {
    const unclaimed = threads.flatMap(t => t.doc.trendNote.nextUnclaimed.map(next => `${t.name}：${next}`)).slice(0, 4)
    push(`研究脉络 ${threads.length} 条：${threads.map(t => t.name).join('、')}。用 werden_knowledge_threads 查看趋势与异常。`)
    if (unclaimed.length) push(`尚无人认领的方向：${unclaimed.join('；')}`)
  }
  if (shown < ranked.length) push(`另有 ${ranked.length - shown} 条未列出，可用 werden_knowledge_search 检索。`)
  return lines.join('\n')
}

const out = { schema: { type: 'object', additionalProperties: true }, render: (_args: unknown, value: unknown) => [{ type: 'text' as const, text: JSON.stringify(value) }] } as const
const meta = (
  title: string,
  summary: (args: Record<string, unknown>, value: Record<string, unknown>) => string,
  render?: (args: Record<string, unknown>, value: Record<string, unknown>) => [{ type: 'text'; text: string }],
) => ({
  schema: out.schema,
  render: render ?? out.render,
  presentationMeta: (args: Record<string, unknown>, value: Record<string, unknown>) => ({ title, summary: summary(args, value).slice(0, 200), deliverable: false }),
})
const clipText = (text: unknown, max = 100) => {
  const s = typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : ''
  return s.length > max ? `${s.slice(0, max - 1)}…` : s
}

function insightView(insight: DomainInsight) {
  const d = insight.doc
  return {
    insightId: insight.insightId, topicId: insight.topicId, kind: insight.kind, status: insight.status, confidence: insight.confidence,
    validAsOf: insight.validAsOf, revision: insight.revision, support: insight.supportCount, contradict: insight.contradictCount,
    statement: d.statement, scope: d.scope,
    ...Object.fromEntries((['priorBelief', 'worksWhen', 'cost', 'expectation', 'discrepancy', 'attribution', 'rulesOut', 'revivalCondition'] as const).flatMap(k => d[k] ? [[k, d[k]]] : [])),
    counterEvidence: d.counterEvidenceStatus,
  }
}

export interface KnowledgeToolDeps {
  readonly ws: WerdenWorkspaceService
  readonly distill: (topicId: string, force: boolean) => KnowledgeDistillResult
}

/** Layer B tools for one session. Every tool reads the session's topic from the binding, never from arguments. */
export function knowledgeTools(deps: KnowledgeToolDeps, binding: SessionContextBinding): ToolDefinition[] {
  const { ws } = deps
  const topicId = binding.topicId
  const inspectOne = (rawId: string) => {
    const id = rawId.trim()
    const insight = ws.knowledge.getInsight(id) ?? (id.length >= 6 ? ws.knowledge.listInsights({ includeArchived: true, limit: 500 }).find(i => i.insightId.startsWith(id)) : undefined)
    if (insight) {
      const evidence = ws.knowledge.listEvidence(insight.insightId).map(e => {
        const anchor = e.anchorId ? ws.evidence.anchor(e.anchorId) : undefined
        return { ...e, page: anchor?.page ?? null, precision: anchor?.precision ?? null, paperTitle: e.paperId ? ws.paperCatalog.get(e.paperId)?.title ?? e.paperId : null }
      })
      return { insight: { ...insightView(insight), implies: insight.doc.implies, searchHooks: insight.doc.searchHooks, history: insight.doc.history }, evidence }
    }
    const card = ws.knowledge.getCardById(id)
    if (card) {
      return { card: { ...card, title: ws.paperCatalog.get(card.paperId)?.title ?? card.paperId,
        anchors: card.doc.anchorIds.flatMap(anchorId => { const a = ws.evidence.anchor(anchorId); return a ? [{ anchorId, page: a.page, precision: a.precision, text: a.text.slice(0, 400) }] : [] }) } }
    }
    return undefined
  }
  const renderInspectItem = (item: Record<string, unknown>) => {
    const ins = item.insight as Record<string, unknown> | undefined
    if (ins) {
      const ev = Array.isArray(item.evidence) ? (item.evidence as Record<string, unknown>[]) : []
      const evLines = ev.slice(0, 6).map(e => `  - [${String(e.polarity ?? '')}] ${String(e.anchorId ?? '')} (p.${e.page ?? '?'}) ${clipText(e.quote ?? e.paperTitle, 80)}`)
      const extra = ev.length > 6 ? [`  ... (+${ev.length - 6} 更多证据)`] : []
      return [`洞察 ${String(ins.insightId ?? '').slice(0, 8)} [${String(ins.kind ?? '')}|${String(ins.status ?? '')}|+${ins.support ?? 0}/-${ins.contradict ?? 0}]：${clipText(ins.statement, 160)}`, ...evLines, ...extra].join('\n')
    }
    const card = item.card as Record<string, unknown> | undefined
    if (card) {
      const doc = (card.doc ?? {}) as Record<string, unknown>
      const anchors = Array.isArray(card.anchors) ? (card.anchors as Record<string, unknown>[]) : []
      const anchorLine = anchors.length ? `  锚点：${anchors.slice(0, 6).map(a => `${String(a.anchorId ?? '')}(p.${a.page ?? '?'})`).join(', ')}${anchors.length > 6 ? ` (+${anchors.length - 6})` : ''}` : ''
      return [`贡献卡 ${String(card.cardId ?? '')} · ${clipText(card.title, 80)}`, `  问题：${clipText(doc.problem, 120)}`, `  关键结果：${clipText(doc.keyResult, 120)}`, anchorLine].filter(Boolean).join('\n')
    }
    return `未找到：${String(item.id ?? '')}`
  }
  return [
    defineTool({
      name: 'werden_knowledge_search',
      description: '检索本地领域知识：当前课题与跨课题通用的洞察，以及论文贡献卡。返回的是浓缩条目，引用前用 werden_knowledge_inspect 回查原文锚点。',
      parameters: {
        query: { type: 'string', required: true, description: '检索词，可用空格分隔多个关键词' },
        kind: { type: 'string', enum: DOMAIN_INSIGHT_KINDS, description: '只看某类洞察' },
        status: { type: 'string', enum: DOMAIN_INSIGHT_STATUSES, description: '只看某种状态' },
        scope: { type: 'string', enum: ['topic', 'all'], description: 'topic（默认）：当前课题与通用洞察；all：全部课题' },
        limit: { type: 'integer', description: '每类最多返回条数，默认 8，最多 20' },
      },
      output: meta(
        '检索领域知识',
        (args, value) => `「${String(args.query)}」：${(value.insights as unknown[] | undefined)?.length ?? 0} 条洞察，${(value.cards as unknown[] | undefined)?.length ?? 0} 张贡献卡`,
        (args, value) => {
          const ins = Array.isArray(value.insights) ? (value.insights as Record<string, unknown>[]) : []
          const cards = Array.isArray(value.cards) ? (value.cards as Record<string, unknown>[]) : []
          const lines = [`知识检索「${String(args.query ?? '')}」：${ins.length} 洞察 | ${cards.length} 贡献卡`]
          for (const i of ins.slice(0, 10)) {
            lines.push(`- [${String(i.insightId ?? '').slice(0, 8)}|${String(i.kind ?? '')}|${String(i.status ?? '')}|+${i.support ?? 0}/-${i.contradict ?? 0}] ${clipText(i.statement, 100)}`)
          }
          if (ins.length > 10) lines.push(`... (+${ins.length - 10} 更多洞察)`)
          for (const c of cards.slice(0, 8)) {
            lines.push(`- [卡 ${String(c.cardId ?? '')}] ${clipText(c.title, 60)}：${clipText(c.keyResult ?? c.problem, 90)}`)
          }
          if (cards.length > 8) lines.push(`... (+${cards.length - 8} 更多贡献卡)`)
          return [{ type: 'text' as const, text: lines.join('\n') }]
        },
      ),
      async execute(args, exec) {
        exec.signal.throwIfAborted()
        const query = args.query.trim()
        if (!query) throw new ToolArgsError(['query 不能为空'])
        const limit = Math.min(20, Math.max(1, Math.trunc(args.limit ?? 8)))
        const scoped = args.scope !== 'all'
        const insights = ws.knowledge.searchInsights(query, { ...(scoped ? { topicId } : {}), ...(args.kind ? { kind: args.kind as DomainInsightKind } : {}), ...(args.status ? { status: args.status as DomainInsightStatus } : {}), limit })
        const cards = ws.knowledge.searchCards(query, { ...(scoped ? { topicId } : {}), limit })
        return json({
          insights: insights.map(insightView),
          cards: cards.map(card => ({ cardId: card.cardId, paperId: card.paperId, title: ws.paperCatalog.get(card.paperId)?.title ?? card.paperId,
            problem: card.doc.problem, keyResult: card.doc.keyResult, negativeFindings: card.doc.negativeFindings, anchorIds: card.doc.anchorIds, readDepth: card.doc.readDepth })),
        })
      },
    }),
    defineTool({
      name: 'werden_knowledge_inspect',
      description: '按 ID（或 ids 批量）展开洞察（支持 8 位前缀）或贡献卡：完整字段、正反证据、原文锚点与页码。',
      parameters: {
        id: { type: 'string', description: '单条洞察 ID、其 8 位前缀，或贡献卡 cardId（与 ids 二选一）' },
        ids: { type: 'array', items: { type: 'string' }, description: '可选：批量展开多条 ID（最多 20 条）' },
      },
      output: meta(
        '展开领域知识',
        (_args, value) => {
          if (Array.isArray(value.items)) return `批量展开 ${value.items.length} 条领域知识`
          return String((value.insight as { statement?: string } | undefined)?.statement ?? (value.card as { problem?: string } | undefined)?.problem ?? '未找到')
        },
        (_args, value) => {
          if (Array.isArray(value.items)) {
            const items = value.items as Record<string, unknown>[]
            const rendered = items.slice(0, 10).map(renderInspectItem)
            const extra = items.length > 10 ? [`... (+${items.length - 10} 更多)`] : []
            return [{ type: 'text' as const, text: [`批量展开 ${items.length} 条：`, ...rendered, ...extra].join('\n') }]
          }
          return [{ type: 'text' as const, text: renderInspectItem(value) }]
        },
      ),
      async execute(args, exec) {
        exec.signal.throwIfAborted()
        if (args.ids && args.ids.length > 0) {
          if (args.ids.length > 20) throw new ToolArgsError(['ids 一次最多 20 条'])
          const items = args.ids.map(raw => {
            const found = inspectOne(raw)
            return found ? { id: raw.trim(), ...found } : { id: raw.trim(), notFound: true }
          })
          return json({ items })
        }
        const id = args.id?.trim() ?? ''
        if (!id) throw new ToolArgsError(['需要提供 id 或非空 ids'])
        const found = inspectOne(id)
        if (found) return json(found)
        throw new ToolArgsError([`没有找到 ID 为 ${id} 的洞察或贡献卡`])
      },
    }),
    defineTool({
      name: 'werden_knowledge_threads',
      description: '查看当前课题的研究脉络：每条脉络的论文角色、变化与不变、被放弃的路线、张力、异常与尚无人认领的下一步。可据此用 werden_question_propose 提出新问题。',
      parameters: {},
      output: meta(
        '研究脉络',
        (_args, value) => `${(value.threads as unknown[] | undefined)?.length ?? 0} 条脉络`,
        (_args, value) => {
          const threads = Array.isArray(value.threads) ? (value.threads as Record<string, unknown>[]) : []
          if (!threads.length) return [{ type: 'text' as const, text: '当前课题暂无研究脉络。' }]
          const lines = [`研究脉络（${threads.length} 条）：`]
          for (const t of threads.slice(0, 10)) {
            const papers = Array.isArray(t.papers) ? t.papers.length : 0
            const note = (t.trendNote ?? {}) as Record<string, unknown>
            const next = Array.isArray(note.nextUnclaimed) ? (note.nextUnclaimed as string[]).slice(0, 2).join('；') : ''
            lines.push(`- ${String(t.name ?? '')} (${papers} 篇)：${clipText(t.question, 90)}${next ? ` | 未认领：${clipText(next, 70)}` : ''}`)
          }
          if (threads.length > 10) lines.push(`... (+${threads.length - 10} 更多脉络)`)
          return [{ type: 'text' as const, text: lines.join('\n') }]
        },
      ),
      async execute(_args, exec) {
        exec.signal.throwIfAborted()
        return json({
          threads: ws.knowledge.listThreads(topicId).map(t => ({
            threadId: t.threadId, name: t.name, question: t.doc.question, trendNote: t.doc.trendNote, updatedAt: t.updatedAt,
            papers: t.doc.paperRoles.map(r => ({ ...r, title: ws.paperCatalog.get(r.paperId)?.title ?? r.paperId })),
          })),
        })
      },
    }),
    defineTool({
      name: 'werden_knowledge_record_dead_end',
      description: '把实验失败或被证伪的尝试记成「死胡同」洞察，或作为反例挂到已有洞察上。必须写明何种条件下值得重试（revivalCondition）。',
      parameters: {
        statement: { type: 'string', required: true, description: '一句话：试了什么、为什么行不通' },
        scope: { type: 'string', required: true, description: '适用范围（数据集、规模、设置）' },
        revivalCondition: { type: 'string', required: true, description: '在什么条件改变后值得再试' },
        attribution: { type: 'string', description: '失败的归因' },
        evidence: { type: 'string', required: true, description: '本地实验的具体结果或观察' },
        condition: { type: 'string', description: '实验条件' },
        contradictsInsightId: { type: 'string', description: '如果这是对已有洞察的反例，填它的 ID；此时不新建洞察' },
      },
      output: meta('记录死胡同', (args, value) => `${value.created ? '新建' : '挂到已有洞察'}：${String(args.statement)}`),
      async execute(args, exec) {
        exec.signal.throwIfAborted()
        const evidence = [{ stance: 'contradict' as const, sourceKind: 'local-experiment' as const, claim: args.evidence, condition: args.condition ?? '' }]
        if (args.contradictsInsightId) {
          const target = ws.knowledge.getInsight(args.contradictsInsightId)
          if (!target) throw new ToolArgsError([`洞察 ${args.contradictsInsightId} 不存在`])
          const updated = ws.knowledge.appendEvidence(target.insightId, evidence)
          return { created: false, insightId: updated.insightId, status: updated.status, contradict: updated.contradictCount }
        }
        const { insight, created } = ws.knowledge.createInsight({
          topicId, kind: 'dead_end', confidence: 0.6, actor: 'user',
          draft: { statement: args.statement, scope: args.scope, revivalCondition: args.revivalCondition, ...(args.attribution ? { attribution: args.attribution } : {}),
            implies: [], searchHooks: { keywords: [], subClaims: [], negations: [] },
            counterEvidenceStatus: { state: 'not-searched', scope: '研究者本地实验记录', checkedAt: Date.now() } },
          evidence: [{ ...evidence[0]!, stance: 'support' }],
        })
        return { created, insightId: insight.insightId, status: insight.status }
      },
    }),
    defineTool({
      name: 'werden_knowledge_distill',
      description: '立即用强模型把当前课题新抽取的贡献卡归纳成研究脉络与洞察。后台运行，立即返回状态；没有可用模型时返回降级原因。',
      parameters: { force: { type: 'boolean', description: '即使新卡片不足 3 张也运行' } },
      output: meta('蒸馏课题洞察', (_args, value) => `${String(value.status)}${value.reason ? `：${String(value.reason)}` : ''}`),
      async execute(args, exec) {
        exec.signal.throwIfAborted()
        return json(deps.distill(topicId, args.force === true))
      },
    }),
  ]
}

export function createContributor(deps: KnowledgeToolDeps & { readonly isEnabled: (binding: SessionContextBinding) => boolean }): SessionContextContributor<ToolDefinition> {
  return {
    id: 'werden-knowledge',
    order: 320,
    label: '领域知识',
    isEnabled: deps.isEnabled,
    render: binding => renderIndex(deps.ws, binding.topicId),
    tools: binding => knowledgeTools(deps, binding),
  }
}
