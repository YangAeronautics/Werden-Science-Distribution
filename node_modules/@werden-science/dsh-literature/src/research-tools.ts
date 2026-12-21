import { summary, degradation, deliverable, preview } from './tool-summary.ts'
import type { Context } from '@deepseek-ai/cordis'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { defineTool, ToolArgsError, type ToolRunContext } from '@deepseek-ai/dsh-tools'
import { parseObjectCitations, type CitationOccurrence } from '@werden-science/dsh-contracts'
import type { WerdenWorkspaceService } from '@werden-science/dsh-workspace'
import { documentParameter, prepareSurvey } from './survey-document.ts'
import { surveyDecisionTool, surveyProposal } from './survey-decisions.ts'
import { sharedReadTopic } from './shared-reads.ts'

const str = { type: 'string', required: true } as const
const integer = { type: 'integer', required: true } as const
const flag = { type: 'boolean', required: true } as const
const locator = {
  anchorId: str, paperId: str, parseId: str, precision: str, kind: str,
  page: { oneOf: [{ type: 'integer' }, { type: 'null' }], required: true },
  bbox: { oneOf: [{ type: 'array', items: { type: 'number' } }, { type: 'null' }], required: true },
} as const
const hitSchema = { type: 'object', additionalProperties: false, properties: { ...locator, materialId: str, text: str } } as const
const proofSchema = { type: 'object', additionalProperties: false, properties: { ...locator, line: integer, quote: str } } as const
const proofs = { type: 'array', items: proofSchema, required: true } as const
const artifact = { topicId: str, objectId: str, draftRevision: integer, currentVersion: integer, file: str, address: str } as const
const objectId = { ...str, description: '当前课题挂载的已存在调研对象 ID。' } as const
const revision = { ...integer, description: '预期的对象草稿修订号（新对象为 0）。' } as const
const markdown = { ...str, description: '证据报告：标题、分隔线与表头以外的每行须含 [[cite:anchorId]]，可引用多个锚点。归纳句须标出处；> 引文和双引号长摘录须逐字匹配原文。' } as const

type Adapter = (query: string, limit: number, signal: AbortSignal) => Promise<readonly string[]>
/** Sidecars return ranked local material IDs, never authoritative source text. */
export type MaterialAdapters = Partial<Record<'R1' | 'R2', Adapter>>

export function literatureBinding(ws: WerdenWorkspaceService, exec: ToolRunContext) {
  exec.signal.throwIfAborted()
  const b = exec.agent && ws.getBinding(exec.agent.id)
  if (!b || b.presetId !== 'werden-literature' || b.state === 'archived' || b.state === 'pending') {
    throw new ToolArgsError(['需要活跃的、已绑定课题的文献会话'])
  }
  return b
}

export function surveyScope(ws: WerdenWorkspaceService, exec: ToolRunContext, objectId: string) {
  const binding = literatureBinding(ws, exec)
  const object = ws.topicObjectSnapshot(binding.topicId).objects.find(row => row.objectId === objectId)
  if (object?.kind !== 'survey' || object.state !== 'active' || object.originTopicId !== binding.topicId
    || !object.placements.some(p => p.topicId === binding.topicId && p.role === 'primary')) throw new ToolArgsError(['请选择主挂载于当前课题的活跃调研对象；共享仅供阅读'])
  return { binding, address: `werden:survey/${objectId}` }
}

export function surveyProvenance(binding: ReturnType<typeof literatureBinding>, exec: ToolRunContext) {
  const events = exec.agent?.session.snapshotEvents() ?? []
  const call = events.findLast(event => event.type === 'tool/call' && event.data.callId === exec.rootCallId)
  const turn = call?.type === 'tool/call' && events.findLast(event =>
    event.type === 'turn/start' && event.seq <= call.seq && event.data.turn === call.data.turn)
  if (!turn) throw new HarnessError('无法定位产出所对应的宿主回合', 'TURN_PROVENANCE_UNAVAILABLE')
  return { topicId: binding.topicId, sessionId: binding.sessionId, turnSeq: turn.seq, agentId: binding.presetId, createdAt: Date.now() }
}
function unsourced(line: number, reason: string): never { throw new HarnessError(`第 ${line} 行：${reason}`, 'UNSOURCED') }
const normalize = (s: string) => s.trim().replace(/\s+/gu, ' ')
function audit(ws: WerdenWorkspaceService, text: string, signal: AbortSignal) {
  if (text.length > 200_000) throw new ToolArgsError(['报告最多 200000 字'])
  const result = []
  const parsed = parseObjectCitations(text)
  if (parsed.truncated || parsed.malformed) unsourced(1, parsed.truncated ? '引用数量或长度超限' : '出处标记残缺')
  const citations = new Map<number, CitationOccurrence[]>()
  for (const entry of parsed.occurrences) {
    const list = citations.get(entry.line) ?? []
    list.push(entry)
    citations.set(entry.line, list)
  }
  const lines = text.split(/\r\n?|\n/)
  const tableDivider = /^\|?[\s:-]+\|[\s|:-]*$/u
  let offset = 0, fence = ''
  for (const [i, source] of lines.entries()) {
    signal.throwIfAborted()
    const start = offset, raw = source.trim()
    offset += source.length
    offset += text.startsWith('\r\n', offset) ? 2 : 1
    const block = /^(?:\s*>\s*)* {0,3}(`{3,}|~{3,})(.*)$/.exec(source)
    if (fence) {
      if (block?.[1]?.startsWith(fence) && !block[2]?.trim()) fence = ''
      continue
    }
    if (block) { fence = block[1]!; continue }
    const line = i + 1, marks = citations.get(line) ?? []
    const ids = [...new Set(marks.map(mark => mark.anchorId))]
    if (!ids.length && (!raw || /^#{1,6}\s+/u.test(raw) || /^(?:---+|\*\*\*+|___+)$/u.test(raw) || tableDivider.test(raw))) continue
    if (!ids.length && !raw.startsWith('>') && raw.includes('|') && tableDivider.test(lines[i + 1]?.trim() ?? '')) continue
    // Remove each located marker once, even when it points to multiple sources.
    let cursor = start, prose = ''
    for (const mark of marks) {
      if (mark.start < cursor) continue
      prose += text.slice(cursor, mark.start)
      cursor = mark.end
    }
    const body = (prose + source.slice(cursor - start)).trim().replace(/^>\s*/u, '').trim()
    if (!body || !ids.length) unsourced(line, '每行论述须有正文和有效的出处标记')
    const sources = ids.map(id => {
      const anchor = ws.evidence.anchor(id)
      if (!anchor?.text.trim()) unsourced(line, `出处锚点不存在或正文为空：${id}`)
      return { anchor, normalized: normalize(anchor.text) }
    })
    const excerpts = raw.startsWith('>') ? [body] :
      Array.from(body.matchAll(/“([^”]*)”|"([^"]*)"/gu), m => m[1] ?? m[2]!).filter(q => q.length >= 8)
    for (const quote of excerpts.length ? excerpts : [body]) {
      // All citations must resolve, but only a literal match can attest to a direct quote.
      const literal = normalize(quote)
      const matches = excerpts.length ? sources.filter(s => literal && s.normalized.includes(literal)) : sources
      if (!matches.length) unsourced(line, '所引文字未命中本行任何锚点原文')
      for (const { anchor } of matches) {
        const { anchorId, paperId, parseId, precision, page, bbox, kind } = anchor
        result.push({ line, quote, anchorId, paperId, parseId, precision, page, bbox, kind })
      }
    }
  }
  if (!result.length) unsourced(1, '没有可核实的引文')
  return { evidence: result, anchorIds: [...new Set(parsed.occurrences.map(entry => entry.anchorId))] }
}

export function researchTools(ctx: Context, adapters: MaterialAdapters = {}) {
  const ws = ctx.werdenWorkspace
  return [
    defineTool({name: 'werden_material_search', description: '检索共享素材库中的原文段落、方法、局限、图注和表格；支持按 kind 或 paperIds 过滤，返回实际检索层级、paperId、kind 与完整片段。',
      parameters: {
        query: str,
        limit: { type: 'integer', description: '可选：最多返回条数（1–100，默认 10）。' },
        retrievalMode: { type: 'string', enum: ['R0', 'R1', 'R2'], description: '期望的最高检索层级，默认 R2。' },
        kind: { type: 'string', description: '可选：按素材类型过滤（如 text、paragraph、table、figure、image）。' },
        paperIds: { type: 'array', items: { type: 'string' }, description: '可选：限定只在指定 paperId 列表内检索。' },
        snippetChars: { type: 'integer', description: '可选：每条结果渲染正文字符上限（50–1200，默认 500）。' },
      },
      output: { schema: { type: 'object', additionalProperties: false, properties: { materials: { type: 'array', items: hitSchema, required: true }, retrievalMode: str, degraded: flag, reason: str } },
        render: (args, v) => {
          const cap = 10
          const rawSnippet = (args as { snippetChars?: number })?.snippetChars
          const snippet = Number.isSafeInteger(rawSnippet) && rawSnippet! >= 50 && rawSnippet! <= 1200 ? rawSnippet! : 500
          const rows = v.materials.slice(0, cap).map(m => `[${m.kind}] paper=${m.paperId} · ${m.materialId} · ${m.anchorId} (p.${m.page ?? '?'}) ${preview(m.text, snippet)}`)
          const extra = v.materials.length > cap ? `... (+${v.materials.length - cap} 更多)` : ''
          return summary(
            `检索 ${v.retrievalMode}；命中 ${v.materials.length} 条`,
            degradation(v),
            ...rows,
            extra,
            v.materials.length > 0 ? '可引用 [[cite:anchorId]]，或用 werden_material_pin 固定高价值素材。' : '',
          )
        },
        presentationMeta: (_, v) => ({ count: v.materials.length, retrievalMode: v.retrievalMode, degraded: v.degraded, reason: v.reason }) },
      async execute({ query, limit = 10, retrievalMode = 'R2', kind, paperIds, snippetChars }, exec) {
        sharedReadTopic(ws, exec)
        if (!query.trim() || query.length > 2000 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new ToolArgsError(['检索词需为 1–2000 字，limit 需为 1–100'])
        if (snippetChars !== undefined && (!Number.isSafeInteger(snippetChars) || snippetChars < 50 || snippetChars > 1200)) throw new ToolArgsError(['snippetChars 需为 50–1200 的整数'])
        const kindFilter = typeof kind === 'string' && kind.trim() ? kind.trim().toLowerCase() : null
        const paperSet = Array.isArray(paperIds) && paperIds.length ? new Set(paperIds.map(String)) : null
        const matchesFilter = (m: ReturnType<typeof ws.evidence.searchMaterials>[number]) =>
          (!kindFilter || m.kind.toLowerCase() === kindFilter) && (!paperSet || paperSet.has(m.paperId))
        const reasons = []
        const project = ({materialId, anchorId, paperId, parseId, precision, text, kind: k, page, bbox}: ReturnType<typeof ws.evidence.searchMaterials>[number]) => ({materialId, anchorId, paperId, parseId, precision, text: text.slice(0, 2000), kind: k, page, bbox})
        const retriever = ctx.get('werdenRetriever') as import('@werden-science/dsh-contracts').MaterialRetriever | undefined
        const candidates = ws.evidence.searchCandidates(query)
        if (retriever && retrievalMode !== 'R0' && !adapters.R1 && !adapters.R2) {
          try {
            const result = await retriever.search(query, candidates, exec.signal, retrievalMode === 'R1' ? 'R1' : 'R2')
            exec.signal.throwIfAborted()
            const filtered = result.hits.flatMap(hit => {
              const source = ws.evidence.getMaterial(hit.id)
              return source && matchesFilter(source) ? [project(source)] : []
            })
            return { materials: filtered.slice(0, limit), retrievalMode: result.tier, degraded: result.degraded, reason: result.reason ?? '' }
          } catch (error) {
            exec.signal.throwIfAborted()
            if (error instanceof Error && error.name === 'AbortError') throw error
            reasons.push('DigUp 检索不可用')
          }
        }
        for (const mode of ['R2', 'R1'] as const) {
          if (mode > retrievalMode) continue
          const adapter = adapters[mode]
          if (!adapter) { reasons.push(`${mode} 未配置`); continue }
          try {
            const ids = await adapter(query, limit, exec.signal)
            exec.signal.throwIfAborted()
            const materials = [...new Set(ids)].map(id => ws.evidence.getMaterial(id))
            if (materials.some(m => !m)) { reasons.push(`${mode} 返回未知素材`); continue }
            const filtered = materials.filter((m): m is NonNullable<typeof m> => m !== undefined && matchesFilter(m)).slice(0, limit)
            return { materials: filtered.map(m => project(m)), retrievalMode: mode, degraded: !!reasons.length, reason: reasons.join('；') }
          } catch (error) {
            exec.signal.throwIfAborted(); if (error instanceof Error && error.name === 'AbortError') throw error
            reasons.push(`${mode} 检索失败`)
          }
        }
        const materials = candidates.filter(c => c.coverage > 0)
          .sort((a, b) => b.coverage - a.coverage || a.id.localeCompare(b.id))
          .map(c => ws.evidence.getMaterial(c.id)!)
          .filter(matchesFilter)
          .slice(0, limit)
          .map(project)
        return { materials, retrievalMode: 'R0', degraded: !!reasons.length, reason: reasons.join('；') }
      },
    }),
    defineTool({ name: 'werden_material_pin', description: '将共享素材及其原文出处关联到当前课题。', parameters: { materialId: str },
      output: { schema: { type: 'object', additionalProperties: false, properties: { topicId: str, materialId: str, anchorId: str, address: str } },
        render: (_, v) => summary(`素材 ${v.address} 已关联到当前课题。`, `使用 [[cite:${v.anchorId}]] 标注出处。`),
        presentationMeta: (_, v) => ({ ...v, artifactType: 'material', ...deliverable('material', v.address, '已固定文献素材', '已关联原文锚点与当前课题') }) },
      async execute({ materialId }, exec) {
        const { topicId } = literatureBinding(ws, exec)
        const material = ws.evidence.getMaterial(materialId)
        if (!material) throw new HarnessError('未找到该素材', 'MATERIAL_NOT_FOUND')
        const result = { topicId, materialId, anchorId: material.anchorId, address: `werden:material/${materialId}` }
        ws.transaction(() => {
          ws.paperCatalog.linkTopic(material.paperId, topicId)
          ws.appendEvent('material-pinned', result)
        })
        return result
      },
    }),
    defineTool({ name: 'werden_survey_card_upsert', description: '保存当前调研对象的工作稿：可在同一次修订内提交类型化 survey.json（鲸吞/钓鱼、MECE 分类、对比矩阵、洞察与 papers）与 card.md 草稿。未审计的笔记不构成报告。', parameters: { objectId, markdown: { type: 'string', description: '工作卡 Markdown 草稿；省略则只更新结构化文档。' }, document: documentParameter, expectedDraftRevision: revision },
      output: { schema: { type: 'object', additionalProperties: false, properties: { ...artifact, documentWritten: flag, body: { type: 'object', additionalProperties: true, required: true } } },
        render: (_, v) => summary(`工作稿 ${v.objectId}：草稿修订 ${v.draftRevision}，当前版本 ${v.currentVersion}。`, v.documentWritten ? '结构化调研文档已更新；body 摘要同步刷新。' : '', '草稿尚未审计；下一步：werden_evidence_audit。'),
        presentationMeta: (_, v) => {
          const { address: _omitAddress, ...draftFields } = v
          return { ...draftFields, artifactType: 'survey-card', deliverable: false, title: '调研工作稿草稿', summary: `草稿修订 ${v.draftRevision} · 待核验` }
        } },
      async execute(args, exec) {
        const id = args.objectId!, markdownText = args.markdown
        const { binding, address } = surveyScope(ws, exec, id)
        if (markdownText !== undefined && !markdownText.trim()) throw new ToolArgsError(['工作卡不得为空'])
        if (markdownText === undefined && args.document === undefined) throw new ToolArgsError(['至少提供 document 或 markdown 之一'])
        const provenance = surveyProvenance(binding, exec)
        const doc = await prepareSurvey(ws, id, args.document)
        const verify = () => { surveyScope(ws, exec, id) }
        let draftRevision = args.expectedDraftRevision!, currentVersion = 0
        if (markdownText !== undefined) {
          const draft = await ctx.werdenObjects.writeDraft(id, 'card.md', markdownText, draftRevision, provenance, verify)
          draftRevision = draft.draftRevision; currentVersion = draft.currentVersion
        }
        let body: Record<string, unknown> = {}
        if (doc) {
          const structured = await ctx.werdenObjects.writeStructuredDoc(id, 'survey', doc, draftRevision, provenance, verify)
          draftRevision = structured.draftRevision; currentVersion = structured.currentVersion; body = structured.body
        }
        return { topicId: binding.topicId, objectId: id, address, draftRevision, currentVersion, file: markdownText === undefined ? 'survey.json' : 'card.md', documentWritten: !!doc, body: JSON.parse(JSON.stringify(body)) }
      },
    }),
    defineTool({ name: surveyDecisionTool, description: '将草稿中已登记的 validated_gap 或 sub_question 送交研究者本人确认或排除。只提出建议，不代表已签字、已核验或已发布。',
      parameters: {
        objectId,
        expectedDraftRevision: revision,
        gapId: { ...str, description: 'cognition.insights.opportunities 中尚未决定的研究空白或子问题 ID。' },
        decision: { type: 'string', enum: ['user_confirmed', 'rejected'], description: '默认 user_confirmed；传入 rejected 表示提请排除该候选洞察。' },
      },
      output: { schema: { type: 'object', additionalProperties: false, properties: { objectId: str, decisionId: str, status: str } },
        render: (_, v) => summary(`研究空白提案 ${v.decisionId}：${v.status}。本人确认后仍需独立审计再发布。`),
        presentationMeta: (_, v) => ({ ...v, title: '研究空白确认建议', deliverable: false }) },
      async execute({ objectId: id, expectedDraftRevision, gapId, decision }, exec) {
        const { binding } = surveyScope(ws, exec, id)
        const provenance = surveyProvenance(binding, exec)
        const { summary, decision: normalized } = await surveyProposal(ws, id, expectedDraftRevision, gapId, decision)
        surveyScope(ws, exec, id)
        const service = ctx.get('werdenAgents')?.objectDecisions
        if (!service) throw new HarnessError('缺少研究者确认服务，草稿未改动', 'DECISION_UNAVAILABLE')
        const pending = await service.propose({ action: 'survey-gap', sessionId: binding.sessionId, objectId: id,
          expectedRevision: expectedDraftRevision, payload: { provenance, gapId, decision: normalized }, summary }, exec.signal, exec)
        return { objectId: id, decisionId: pending.id, status: pending.status }
      },
    }),
    defineTool({ name: 'werden_evidence_audit', description: '审计给定报告；省略正文则审计当前对象的报告草稿。返回每行引文和对应的不可变锚点。', parameters: { objectId, markdown: { type: 'string', description: markdown.description } },
      output: { schema: { type: 'object', additionalProperties: false, properties: { objectId: str, evidence: proofs } },
        render: (_, v) => summary(`对象 ${v.objectId}：通过出处核验 ${v.evidence.length} 条；不代表结论已获验证。`, '下一步：werden_survey_report_write 保存报告。'),
        presentationMeta: (_, v) => ({ variant: 'audit', objectId: v.objectId, checked: v.evidence.length, checkedClaims: v.evidence.length, passedClaims: v.evidence.length }) },
      async execute(args, exec) {
        const { objectId: id } = args
        surveyScope(ws, exec, id)
        const text = args.markdown ?? await ctx.werdenObjects.read(id, 'report.md')
        return { objectId: id, evidence: audit(ws, text, exec.signal).evidence }
      },
    }),
    defineTool({ name: 'werden_survey_report_write', description: '核对每行引文后把报告写入当前调研对象并将结构化调研文档冻结为同一版本。任一行无出处或不匹配则不写草稿、不发布。', parameters: { objectId, markdown, document: documentParameter, expectedDraftRevision: revision },
      output: { schema: { type: 'object', additionalProperties: false, properties: { ...artifact, evidence: proofs, body: { type: 'object', additionalProperties: true, required: true } } },
        render: (_, v) => summary(`报告 ${v.objectId}/${v.file}：已冻结版本 ${v.currentVersion}，草稿修订 ${v.draftRevision}。`, `通过出处核验 ${v.evidence.length} 条；请复核科学解释。`, `图谱摘要：${v.body.branchCount ?? 0} 流派 · ${v.body.confirmedGapCount ?? 0} 已确认空白 · ${v.body.paperCount ?? 0} 篇引用。`),
        presentationMeta: (_, v) => ({
          ...deliverable('survey', v.address, '文献综述报告', `已冻结第 ${v.currentVersion} 版 · 已核对 ${v.evidence.length} 条出处`, v.currentVersion, v.evidence.length),
          artifactType: 'survey-report', topicId: v.topicId, objectId: v.objectId, file: v.file, checked: v.evidence.length,
        }) },
      async execute(args, exec) {
        const { objectId: id } = args
        const { binding, address } = surveyScope(ws, exec, id)
        const markdownText = args.markdown!, expectedRevision = args.expectedDraftRevision!
        const { evidence, anchorIds } = audit(ws, markdownText, exec.signal)
        const doc = await prepareSurvey(ws, id, args.document, anchorIds)
        const verify = () => { surveyScope(ws, exec, id) }
        const provenance = surveyProvenance(binding, exec)
        let draft = await ctx.werdenObjects.writeDraft(id, 'report.md', markdownText, expectedRevision, provenance, verify)
        let body: Record<string, unknown> = {}
        if (doc) {
          const structured = await ctx.werdenObjects.writeStructuredDoc(id, 'survey', doc, draft.draftRevision, provenance, verify)
          draft = structured; body = structured.body
        }
        surveyScope(ws, exec, id)
        const { draftRevision, currentVersion } = await ctx.werdenObjects.saveVersion(id, draft.draftRevision, provenance, verify)
        void ctx.get('werdenRetriever')?.indexObject?.(id)?.catch(() => undefined)
        return { topicId: binding.topicId, objectId: id, address, file: 'report.md', draftRevision, currentVersion, evidence, body: JSON.parse(JSON.stringify(body)) }
      },
    }),
  ]
}
