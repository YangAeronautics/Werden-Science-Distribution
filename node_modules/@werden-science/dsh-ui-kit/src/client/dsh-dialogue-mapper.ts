import { citationIds } from '@werden-science/dsh-contracts'
import type {
  AgentAttachmentPart,
  AgentContextInjectionPart,
  AgentMessagePart,
  AgentThreadMessage,
  AgentToolCallPart,
  CitationAnchorItem,
  ContextSourceKind,
  TurnDeliverableItem,
  TurnOutcome,
} from './registry/blocks/agent-ui/agent-chat-thread.tsx'
import type {
  ComposerAttachmentItem,
  ComposerTakeover as RegistryComposerTakeover,
  ContextBreakdown,
} from './registry/blocks/agent-ui/composer-panel.tsx'
import type { QueueDockItem } from './registry/ui/queue-dock.tsx'
import type {
  ToolCallLiteratureHit,
  ToolCallPresentation,
  ToolCallStatus,
} from './registry/ui/tool-call-card.tsx'
import type {
  LiveCitation,
  LiveContextUsage,
  LiveMessage,
  LivePart,
  LiveQueueItem,
  LiveTodoItem,
  LiveSession,
  LiveSessionCapabilities,
} from './session-client.ts'

export const LITERATURE_TOOL_RE =
  /^werden_(?:paper|library|material|parse|evidence|survey|literature)_/

export const TOOL_DISPLAY_TITLES: Readonly<Record<string, string>> = {
  werden_node_upsert: '更新研究画布节点',
  werden_propose_object: '建议新建科研对象',
  werden_node_list: '查看研究画布节点',
  werden_topic_list: '查看研究课题',
  werden_topic_create: '创建研究课题',
  werden_list_topic_sessions: '查看课题关联会话',
  werden_dispatch_session: '委派专业分身',
  delegate_agent: '委派专业分身',
  subagent: '派出子智能体',
  subagent_fork: '分叉子智能体',
  send_message: '发送消息',
  session_send_message: '发送会话消息',
  werden_report_to_supervisor: '向课题总控汇报',
  literature_save_survey_note: '保存文献调研笔记',
  werden_survey_card_upsert: '更新调研工作稿',
  werden_survey_report_write: '撰写并发布综述报告',
  werden_survey_confirm_gap: '提交研究空白确认',
  werden_evidence_audit: '引文出处核验',
  werden_paper_whale: '鲸吞文献批量检索',
  werden_paper_import: '导入题录到文献库',
  werden_paper_fetch_fulltext: '获取论文全文 PDF',
  werden_paper_detail: '查看文献详情',
  werden_paper_parse_status: '查询论文解析状态',
  werden_parse_health: '检查文献解析服务',
  werden_plot_catalog: '检索科研图型与期刊规范',
  werden_plot_scaffold: '生成科研图表脚本',
  werden_tavotto_status: '检查 Tavotto 绘图引擎状态',
  werden_tavotto_open: '挂载 Tavotto 矢量精修',
  werden_tavotto_stop: '停止 Tavotto 绘图引擎',
  werden_figure_record_audit: '记录科研图表预检与视觉自检',
  werden_figure_freeze: '冻结科研图表版本',
  werden_experiment_lock_protocol: '锁定实验方案',
  werden_material_image_resolve: '读取素材切图参考',
  werden_figure_generate_concept: '生成科研概念底稿',
  werden_figure_vectorize_svg: 'Astra 拆解分层 SVG',
}

const KNOWN_CONTEXT_KINDS = new Set<string>([
  'session-reference',
  'agent-instructions',
  'skill-invocation',
  'agent-message',
  'subagent-settled',
  'cron',
  'developer',
  'request',
  'goal',
  'team-message',
  'webhook',
  'github',
  'schedule',
  'tool-jobs',
  'plugin',
  'retry',
])

function asObj(v: unknown): Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() ? v.trim() : undefined
}

export function formatDuration(ms: number | undefined): string | undefined {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return undefined
  if (ms < 1000) return `${Math.round(ms)}ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`
  const totalSec = Math.round(ms / 1000)
  const mins = Math.floor(totalSec / 60)
  const secs = totalSec % 60
  return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`
}

export function formatCompactTokens(value: number | undefined): string | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return undefined
  const scaled = (candidate: number) =>
    candidate >= 100 ? String(Math.round(candidate)) : String(Math.round(candidate * 10) / 10).replace(/\.0$/, '')
  if (value < 1_000) return String(Math.round(value))
  if (value < 1_000_000) return `${scaled(value / 1_000)}K`
  return `${scaled(value / 1_000_000)}M`
}

function formatMetrics(stats: LiveMessage['stats']): string | undefined {
  if (!stats) return undefined
  const pieces: string[] = []
  if (stats.model) pieces.push(stats.model)
  const dur = formatDuration(stats.durationMs)
  if (dur) pieces.push(`耗时 ${dur}`)
  const totalTokens =
    typeof stats.tokensIn === 'number' || typeof stats.tokensOut === 'number'
      ? (stats.tokensIn ?? 0) + (stats.tokensOut ?? 0)
      : undefined
  if (totalTokens && totalTokens > 0) pieces.push(`${totalTokens.toLocaleString()} Tokens`)
  return pieces.length > 0 ? pieces.join(' · ') : undefined
}

function mapToolStatus(status: Extract<LivePart, { type: 'tool' }>['status']): ToolCallStatus {
  if (status === 'waiting_approval') return 'approval-requested'
  if (status === 'denied') return 'denied'
  if (status === 'failed') return 'error'
  if (status === 'completed') return 'completed'
  return 'running'
}

/** Explicit presentation overrides for Werden/alias tool names; canonical DSH wire names auto-dispatch. */
export function resolvePresentationOverride(toolName: string): ToolCallPresentation | undefined {
  if (toolName === 'werden_survey_card_upsert' || toolName === 'werden_survey_report_write') return 'edit'
  if (toolName === 'werden_survey_confirm_gap') return 'question'
  if (LITERATURE_TOOL_RE.test(toolName)) return 'literature'
  switch (toolName) {
    case 'read_file':
      return 'read'
    case 'grep_search':
    case 'glob_files':
      return 'search'
    case 'edit_file':
    case 'write_file':
      return 'edit'
    case 'run_command':
      return 'command'
    default:
      return undefined
  }
}

function buildLiteratureFields(part: Extract<LivePart, { type: 'tool' }>): {
  title: string
  literatureHits?: ToolCallLiteratureHit[]
  literatureNote?: string
} {
  const input = asObj(part.input)
  const output = asObj(part.output)
  const meta = asObj(part.meta)
  const name = part.name
  const defaultTitle =
    name.includes('audit') || name.includes('survey_publish')
      ? '引文出处核验'
      : name.includes('parse')
        ? 'PDF 结构化解析'
        : name.includes('read') || name.includes('anchor') || name.includes('material')
          ? '原文精读与锚点提取'
          : '学术文献检索'
  const title = str(meta.title) ?? TOOL_DISPLAY_TITLES[name] ?? defaultTitle

  const rawHits = Array.isArray(meta.hits)
    ? meta.hits
    : Array.isArray(output.hits)
      ? output.hits
      : Array.isArray(output.results)
        ? output.results
        : []
  const literatureHits: ToolCallLiteratureHit[] = rawHits
    .slice(0, 12)
    .map(asObj)
    .filter(item => Boolean(str(item.title)))
    .map(item => {
      // Preserve internal paperId vs external sourceId strictly so external hits never spoof library ids.
      const paperId = str(item.paperId)
      const sourceId = str(item.sourceId)
      const detail = [
        str(item.venue),
        typeof item.year === 'number' ? String(item.year) : undefined,
        typeof item.citationCount === 'number' ? `${item.citationCount} 引用` : undefined,
        item.hasPdf === true ? 'PDF' : undefined,
      ]
        .filter(Boolean)
        .join(' · ')
      return {
        ...(paperId ? { paperId } : {}),
        ...(sourceId ? { sourceId } : {}),
        title: str(item.title)!,
        ...(detail ? { detail } : {}),
      }
    })

  const notePieces: string[] = []
  if (name === 'werden_material_search') {
    const tier = str(meta.retrievalMode ?? output.retrievalMode)
    const mode = tier === 'R2' ? '图文语义' : tier === 'R1' ? '文本语义' : tier === 'R0' ? '关键词' : undefined
    if (mode) notePieces.push(`实际检索：${mode}（${tier}）`)
  }
  if (name === 'werden_paper_whale' && typeof meta.count === 'number') {
    notePieces.push(`实际获取 ${meta.count} 篇${meta.truncated === true ? '（已截断）' : ''}`)
    if (typeof meta.importedCount === 'number') notePieces.push(`入库 ${meta.importedCount} 篇`)
    if (typeof meta.importFailedCount === 'number' && meta.importFailedCount) notePieces.push(`入库失败 ${meta.importFailedCount} 项`)
    if (typeof meta.withLocalPdfCount === 'number') notePieces.push(`已有 PDF ${meta.withLocalPdfCount} 篇`)
  }
  const degradedReason = str(meta.degradedReason) ?? (meta.degraded === true || output.degraded === true ? str(meta.reason ?? output.reason) ?? '已降级' : undefined)
  if (degradedReason) notePieces.push(`降级：${degradedReason}`)
  const query = str(meta.query ?? input.query)
  const totalHits =
    typeof meta.totalHits === 'number'
      ? meta.totalHits
      : typeof output.totalHits === 'number'
        ? output.totalHits
        : typeof output.total === 'number'
          ? output.total
          : undefined
  if (query) notePieces.push(totalHits !== undefined ? `检索「${query}」命中 ${totalHits} 篇` : `检索「${query}」`)
  const paperTitle = str(meta.paperTitle ?? output.title)
  const pageRange = str(meta.pageRange ?? input.pageRange)
  if (paperTitle) notePieces.push(pageRange ? `${paperTitle}（p.${pageRange}）` : paperTitle)
  const anchorCount = typeof meta.anchorCount === 'number' ? meta.anchorCount : typeof output.anchorCount === 'number' ? output.anchorCount : undefined
  if (anchorCount !== undefined) notePieces.push(`锚点 ${anchorCount} 处`)
  if (typeof meta.checkedClaims === 'number') {
    const passed = typeof meta.passedClaims === 'number' ? meta.passedClaims : 0
    notePieces.push(`核验 ${passed}/${meta.checkedClaims} 条主张`)
  }
  const passage = str(meta.passagePreview)
  if (passage) notePieces.push(passage)
  const literatureNote = notePieces.length > 0 ? notePieces.join(' · ') : undefined

  return {
    title,
    ...(literatureHits.length > 0 ? { literatureHits } : {}),
    ...(literatureNote ? { literatureNote } : {}),
  }
}

function toolDisplayTitle(part: Extract<LivePart, { type: 'tool' }>): string | undefined {
  if (part.status === 'preparing') return '正在生成参数'
  if (part.name === 'skill') {
    const skillName = str(asObj(part.input).name ?? asObj(part.output).name)
    if (skillName === 'paper-whale' || skillName === 'whale-ingest') return `激活技能 · 鲸吞法（${skillName}）`
    if (skillName) return `激活技能 · ${skillName}`
    return '激活科研技能'
  }
  if (part.childSession && (part.name === 'werden_dispatch_session' || part.name === 'delegate_agent' || part.name === 'subagent' || part.name === 'subagent_fork')) {
    const summary = str(part.meta?.summary)
    return summary ? `${part.childSession.agentName} · ${summary}` : part.childSession.agentName
  }
  return str(part.meta?.title) ?? str(part.meta?.summary) ?? TOOL_DISPLAY_TITLES[part.name]
}

function maskPendingCitations(text: string, citations: Record<string, CitationAnchorItem> | undefined, streaming: boolean) {
  const rendered = text.replace(/\[\[cite:([^\]]+)\]\]/gu, (token, group: string) => {
    const ids = citationIds(group)
    if (ids.some(id => !id)) return token
    const known = (id: string) => !!citations && Object.hasOwn(citations, id)
    if (!streaming || ids.every(known)) return `[[cite:${ids.join(',')}]]`
    return ids.map(id => known(id) ? `[[cite:${id}]]` : '[核验中]').join('')
  })
  return streaming ? rendered.replace(/\[\[cite:[^\]]*\]?$/u, '[核验中]') : rendered
}

function mapCitations(list: LiveCitation[] | undefined): Record<string, CitationAnchorItem> | undefined {
  if (!list || list.length === 0) return undefined
  const out: Record<string, CitationAnchorItem> = Object.create(null)
  for (const c of list) {
    const [id, extra] = citationIds(c.id)
    if (!id || extra !== undefined) continue
    const item: CitationAnchorItem = {
      id,
      index: c.index,
      paperTitle: c.paperTitle,
      state: c.state,
      ...(c.authorsYear ? { authorsYear: c.authorsYear } : {}),
      ...(typeof c.page === 'number' ? { page: c.page } : {}),
      ...(c.quote ? { quote: c.quote } : {}),
      ...(c.parseEngine ? { parseEngine: c.parseEngine } : {}),
      ...(c.precision ? { precision: c.precision } : {}),
      ...(c.address ? { address: c.address } : {}),
    }
    out[id] = item
    if (c.address) out[c.address] = item
  }
  return out
}

function nestToolCalls(parts: AgentMessagePart[], parentByCallId: Map<string, string>): AgentMessagePart[] {
  if (parentByCallId.size === 0) return parts
  const nodeById = new Map<string, AgentToolCallPart>()
  for (const p of parts) {
    if (p.type === 'tool-call') nodeById.set(p.id, p)
  }
  const createsCycle = (childId: string, parentId: string): boolean => {
    let cursor: string | undefined = parentId
    const visited = new Set<string>([childId])
    while (cursor) {
      if (visited.has(cursor)) return true
      visited.add(cursor)
      cursor = parentByCallId.get(cursor)
    }
    return false
  }
  const attached = new Set<string>()
  for (const [childId, parentId] of parentByCallId) {
    const child = nodeById.get(childId)
    const parent = nodeById.get(parentId)
    if (!child || !parent || createsCycle(childId, parentId)) continue
    parent.children = [...(parent.children ?? []), child]
    attached.add(childId)
  }
  if (attached.size === 0) return parts
  return parts.filter(p => !(p.type === 'tool-call' && attached.has(p.id)))
}

function mapAttachmentGroup(files: Extract<LivePart, { type: 'attachment' }>[]): AgentAttachmentPart {
  return {
    type: 'attachment',
    files: files.map(p => ({
      id: p.id,
      name: p.name,
      kind: p.kind,
      meta: [p.mediaType ?? (p.kind === 'image' ? '图片' : '文件'), ...(p.bytes !== undefined ? [`${p.bytes} B`] : [])].join(' · '),
    })),
  }
}

export function hasVisibleMessageContent(message: LiveMessage): boolean {
  if (message.deliverables && message.deliverables.length > 0) return true
  if (message.error) return true
  return message.parts.some(p => {
    if (p.type === 'text' || p.type === 'reasoning') return p.text.trim().length > 0
    return true
  })
}

/**
 * Pure mapper: DSH LiveSession -> AgentChatThread `{ messages, pendingLabel }`.
 * - Attachments precede text for human user bubbles and group into one `attachment` bar.
 * - Sourced/waking rows (`context-injection`, `notice`) stay pure sourced messages so TurnRail skips them.
 * - Never injects a synthetic `task-list` when real reasoning or tool parts exist.
 * - Never fabricates an empty assistant message while awaiting first token (`pendingLabel` only).
 */
export function mapSessionToThreadProps(session: LiveSession, clientTakeovers: readonly ComposerTakeover[] = [], agentName?: string): {
  messages: AgentThreadMessage[]
  pendingLabel: string | null
} {
  const author = agentName?.trim() || (session.binding.presetId === 'werden-supervisor' ? '小准 · 课题总控' : session.binding.presetId)
  const out: AgentThreadMessage[] = []

  for (const m of session.messages) {
    // Do not emit an empty streaming assistant shell before the first visible chunk arrives.
    if (m.role === 'assistant' && m.streaming && !hasVisibleMessageContent(m)) continue

    const citations = mapCitations(m.citations)
    const rawParts: AgentMessagePart[] = []
    const parentByCallId = new Map<string, string>()

    if (m.role === 'user') {
      const att = m.parts.filter((p): p is Extract<LivePart, { type: 'attachment' }> => p.type === 'attachment')
      if (att.length > 0) rawParts.push(mapAttachmentGroup(att))
      for (const p of m.parts) {
        if (p.type === 'attachment') continue
        if (p.type === 'text') rawParts.push({ type: 'text', text: p.text })
        else if (p.type === 'context-injection') rawParts.push(mapContextPart(p))
      }
      out.push({
        id: m.id,
        role: 'user',
        ...(m.mode && m.mode !== 'normal' ? { mode: m.mode } : {}),
        parts: rawParts,
      })
      continue
    }

    m.parts.forEach((p, idx) => {
      if (p.type === 'context-injection') {
        // Repeated quiet snapshots should not break up successive tool rows. Keep real wakes and skill activations.
        if (!p.waking && (p.kind === 'runtime-context' || p.kind === 'skill-catalog')) {
          const first = rawParts.find(part => part.type === 'context-injection' && part.source === '会话上下文')
          if (first?.type === 'context-injection') {
            first.details.push(p.summary)
            first.summary = `已同步上下文 ${first.details.length} 次`
          } else rawParts.push({type:'context-injection', source:'会话上下文', form:'snapshot', summary:'已同步上下文', details:[p.summary]})
          return
        }
        rawParts.push(mapContextPart(p))
        return
      }
      if (p.type === 'notice' && p.detail && (p.kind === 'retry' || p.kind === 'quota')) {
        rawParts.push({ type: 'context-injection', source: p.title, form: 'relay', producer: 'DSH',
          summary: p.summary, details: [p.detail] })
        return
      }
      if (p.type === 'notice') {
        rawParts.push({
          type: 'notice',
          id: p.id,
          kind: p.kind,
          title: p.title,
          summary: p.summary,
          ...(p.detail ? { detail: p.detail } : {}),
        })
        return
      }
      if (p.type === 'attachment') {
        rawParts.push(mapAttachmentGroup([p]))
        return
      }
      if (p.type === 'reasoning') {
        const dur = formatDuration(p.durationMs)
        rawParts.push({
          type: 'reasoning',
          id: p.key ?? `${m.id}-r-${idx}`,
          text: p.text,
          status: p.status ?? (m.streaming ? 'streaming' : 'done'),
          ...(dur ? { duration: dur } : {}),
        })
        return
      }
      if (p.type === 'text') {
        rawParts.push({
          type: 'text',
          text: maskPendingCitations(p.text, citations, !!m.streaming),
          ...(citations ? { citations } : {}),
        })
        return
      }
      if (p.type === 'tool') {
        const presentation = resolvePresentationOverride(p.name)
        const dur = formatDuration(p.durationMs)
        const isLit = presentation === 'literature' || /^literature_(?:search|read|parse|audit)$/.test(p.name)
        const lit = isLit ? buildLiteratureFields(p) : undefined
        const terminal = p.status === 'denied' || p.status === 'failed' || p.isError === true
        const approval = terminal ? undefined : clientTakeovers.find(item => item.type === 'approval' && item.onDecision &&
          (item.callId === p.callId || (p.approvalId && item.approvalId === p.approvalId)))
        const approvalId = approval && (approval.approvalId ?? approval.callId)
        const title = lit?.title ?? toolDisplayTitle(p)
        const node: AgentToolCallPart = {
          type: 'tool-call',
          id: p.callId,
          toolName: p.name,
          status: p.status === 'denied' ? 'denied' : p.isError === true ? 'error' : mapToolStatus(approvalId ? 'waiting_approval' : p.status),
          ...(title ? { title } : {}),
          ...(presentation ? { presentation } : {}),
          ...(approvalId ? { approvalId, ...(approval?.allowSession === false ? { allowSession: false } : {}) } : {}),
          ...(dur ? { duration: dur } : {}),
          ...(p.filePath ? { filePath: p.filePath } : {}),
          ...(p.startLine !== undefined ? { startLine: p.startLine } : {}),
          ...(p.readEndLine !== undefined ? { readEndLine: p.readEndLine } : {}),
          ...(p.readExcerpt !== undefined ? { readExcerpt: p.readExcerpt } : {}),
          ...(p.searchQuery ? { searchQuery: p.searchQuery } : {}),
          ...(p.searchHits ? { searchHits: p.searchHits } : {}),
          ...(p.webQuery ? { webQuery: p.webQuery } : {}),
          ...(p.webResults ? { webResults: p.webResults } : {}),
          ...(lit?.literatureHits ? { literatureHits: lit.literatureHits } : {}),
          ...(lit?.literatureNote ? { literatureNote: lit.literatureNote } : {}),
          ...(p.questions ? { questions: p.questions } : {}),
          ...(p.diffLines ? { diffLines: p.diffLines } : {}),
          ...(p.command ? { command: p.command } : {}),
          ...(p.terminalOutput !== undefined ? { terminalOutput: p.terminalOutput } : {}),
          ...(p.exitCode !== undefined ? { exitCode: p.exitCode } : {}),
          ...(p.input !== undefined ? { input: p.input } : {}),
          ...(p.output !== undefined ? { output: p.output } : {}),
          ...(p.errorMessage ? { errorMessage: p.errorMessage } : {}),
          ...(p.childSession ? { childSession: p.childSession } : {}),
        }
        if (p.parentCallId) parentByCallId.set(p.callId, p.parentCallId)
        rawParts.push(node)
        return
      }
      if (p.type === 'artifact') {
        if (m.deliverables?.some(d => (!!p.address && d.address === p.address) || d.path === p.path)) return
        rawParts.push({
          type: 'artifact',
          artifact: {
            id: p.address ?? p.path,
            kind: p.address?.startsWith('werden:survey/') ? '调研报告' : '研究产物',
            title: p.path,
            summary: p.version ? `v${p.version}` : '点击在右侧详情栏查看',
            tabId: p.address ?? p.path,
            address: p.address ?? `werden:file/${p.path}`,
            ...(p.version ? { version: p.version } : {}),
          },
        })
      }
    })

    if (m.deliverables && m.deliverables.length > 0) {
      const items: TurnDeliverableItem[] = m.deliverables.map(d => ({
        id: d.id,
        kind: d.kind,
        title: d.title,
        ...(d.summary ? { summary: d.summary } : {}),
        ...(d.version ? { version: d.version } : {}),
        ...(d.verifiedCount !== undefined ? { verifiedCount: d.verifiedCount } : {}),
        ...(d.degradedReason ? { degradedReason: d.degradedReason } : {}),
        ...(d.docId ? { docId: d.docId } : {}),
        ...(d.origin ? { origin: d.origin } : {}),
        ...(d.address || d.path ? { address: d.address ?? `werden:file/${d.path}` } : {}),
      }))
      rawParts.push({ type: 'deliverables', id: `${m.id}-deliverables`, items })
    }

    const parts = nestToolCalls(rawParts, parentByCallId)
    const sourcedOnly =
      parts.length > 0 && parts.every(part => part.type === 'context-injection' || part.type === 'notice')
    if (sourcedOnly && !m.error && m.outcome !== 'failed' && m.outcome !== 'stopped') {
      out.push({
        id: m.id,
        role: 'user',
        parts,
      })
      continue
    }

    const outcome: TurnOutcome | undefined = m.streaming ? undefined : m.outcome
    // A stop is not an execution failure. Keep the reason inline without a red alert.
    const stopped = outcome === 'stopped'
    if (stopped && m.error && !parts.some(p => p.type === 'notice' && (p.kind === 'max-tokens' || p.kind === 'stopped'))) {
      parts.push({ type: 'notice', id: `${m.id}-stop`, kind: 'stopped', title: '本轮已停止', summary: m.error.message })
    }
    let error = stopped ? undefined : m.error
    if (error && (error.code === 'MISSING_CREDENTIAL' || /no API key for provider route/i.test(error.message))) {
      parts.push({ type: 'context-injection', source: '错误详情', form: 'relay', producer: 'DSH',
        summary: '查看原始错误', details: [error.message] })
      error = {
        ...error,
        message: '当前模型渠道尚未配置 API 密钥或未登录账号，请在输入框右下角切换已就绪模型，或在左下角「设置 → 模型路由」中配置密钥后点击重试。',
      }
    } else if (error && (error.message.length > 160 || /[\r\n]|^(?:TypeError|ReferenceError|SyntaxError|Error):/.test(error.message))) {
      parts.push({ type: 'context-injection', source: '错误详情', form: 'relay', producer: 'DSH',
        summary: '查看原始错误', details: [error.message] })
      error = { ...error, message: '本轮执行失败，请展开错误详情查看原因。' }
    }
    const showDuration = outcome !== 'failed' && outcome !== 'stopped'
    const durationLabel = showDuration ? formatDuration(m.stats?.durationMs) : undefined
    const metricsLabel = formatMetrics(m.stats)

    out.push({
      id: m.id,
      role: 'assistant',
      authorLabel: m.role === 'tool' ? '工具执行记录' : author,
      ...(m.streaming ? { streaming: true } : {}),
      ...(outcome ? { outcome } : {}),
      ...(durationLabel ? { durationLabel } : {}),
      ...(metricsLabel ? { metricsLabel } : {}),
      ...(error ? { error } : {}),
      ...(citations ? { citations } : {}),
      parts,
    })
  }

  const tail = session.messages.at(-1)
  const hasActiveStreamingContent = Boolean(tail?.role === 'assistant' && tail.streaming && hasVisibleMessageContent(tail))
  // Durable research receipts are a session-local view, not synthetic model or DSH log messages.
  for (const row of session.objectDecisionReceipts ?? []) {
    if (row.sessionId !== session.binding.sessionId || row.topicId !== session.binding.topicId || (row.status === 'pending' && !row.reason)) continue
    const summary = row.status === 'applied' && Number.isSafeInteger(row.draftRevision) && row.draftRevision! > 0 ? `已写入工作稿 r${row.draftRevision}${row.reason ? `；${row.reason}` : ''}` : row.status === 'declined' ? '已拒绝，原稿未变'
      : row.reason ?? (row.status === 'accepted' || row.status === 'applying' ? '已确认，等待写入回执' : '尚未核实写入结果')
    out.push({ id: `decision:${row.id}`, role: 'user', parts: [{ type: 'context-injection', source: '研究者决定', form: 'notice',
      summary, details: [`对象：${row.objectId}`, `决定：${row.id}`] }] })
  }
  // A visible tool row or an actionable takeover owns its own status indicator.
  const activeTool = tail?.role === 'assistant' && !tail.outcome && tail.parts.some(part =>
    part.type === 'tool' && ['called', 'preparing', 'running', 'waiting_approval'].includes(part.status))
  const hasSeat = clientTakeovers.length > 0 || session.pendingTakeovers?.some(item =>
    item.channel === 'werden-run' || (item.channel === 'werden-decision' && session.capabilities?.objectDecisions &&
      item.sessionId === session.binding.sessionId && item.topicId === session.binding.topicId))
  const wake = tail?.parts.some(p => p.type === 'context-injection' && p.waking && p.kind === 'subagent-settled')
  const phase = wake ? '正在整理分身回报' : tail?.role === 'assistant' && !tail.streaming && !tail.outcome &&
    tail.parts.some(p => p.type === 'tool' && p.status === 'completed') ? '正在整理工具结果' : '正在等待回复'
  const pendingLabel = session.running && !hasActiveStreamingContent && !activeTool && !hasSeat ? `${author} · ${phase}` : null
  return { messages: out, pendingLabel }
}

function mapContextPart(p: Extract<LivePart, { type: 'context-injection' }>): AgentContextInjectionPart {
  const kind = p.kind && KNOWN_CONTEXT_KINDS.has(p.kind) ? (p.kind as ContextSourceKind) : undefined
  // A progress relay isn't a settlement. The registry treats unfamiliar reasons as abnormal.
  const progress = kind === 'subagent-settled' && p.stopReason === 'progress'
  return {
    type: 'context-injection',
    ...(kind ? { kind } : {}),
    source: p.source,
    form: p.form,
    ...(p.producer ? { producer: p.producer } : {}),
    ...(p.senderSessionId ? { senderSessionId: p.senderSessionId } : {}),
    ...(!progress && p.stopReason !== undefined ? { stopReason: p.stopReason } : {}),
    summary: p.summary,
    details: p.details,
    ...(p.waking ? { waking: true } : {}),
    ...(p.time ? { time: p.time } : {}),
    ...(p.provider ? { provider: p.provider } : {}),
    ...(p.compact ? { compact: true } : {}),
  }
}

export type ComposerTakeover = RegistryComposerTakeover & { key?: string; approvalId?: string; callId?: string; allowSession?: boolean }

export interface MappedComposerProps {
  conversation: boolean
  status: 'idle' | 'streaming'
  queue?: readonly QueueDockItem[]
  todos?: readonly LiveTodoItem[]
  takeover?: readonly ComposerTakeover[] | null
  contextPercent?: number
  contextTokensLabel?: string
  contextBreakdown?: ContextBreakdown
  attachments: ComposerAttachmentItem[]
  capabilities?: LiveSessionCapabilities
}

function mapQueue(raw: readonly LiveQueueItem[] | undefined): QueueDockItem[] | undefined {
  if (!raw || raw.length === 0) return undefined
  const human = raw.filter(item => {
    if (item.source != null) return (typeof item.source === 'string' ? item.source : item.source.kind) === 'user'
    if (/^background job \S+ .*finished \[status:/i.test(item.text)) return false
    if (!item.text.trimStart().startsWith('{')) return true
    try {
      const wire = JSON.parse(item.text)
      return !(wire.kind === 'notice' && wire.status === 'accepted' && typeof wire.sessionId === 'string')
    } catch { return true }
  })
  if (!human.length) return undefined
  return human.map(item => ({
    id: item.id,
    text: item.text,
    status: item.target === 'next-step' ? 'sending' : 'queued',
  }))
}

function mapContextUsage(usage: LiveContextUsage | undefined): {
  contextPercent?: number
  contextTokensLabel?: string
  contextBreakdown?: ContextBreakdown
} {
  if (!usage) return {}
  const total = formatCompactTokens(usage.totalTokens)
  const win = formatCompactTokens(usage.windowTokens)
  const contextTokensLabel = total && win ? `${total} / ${win}` : total
  const uncachedInput = formatCompactTokens(usage.uncachedInput)
  const output = formatCompactTokens(usage.output)
  const cacheRead = formatCompactTokens(usage.cacheRead)
  const cacheWrite = formatCompactTokens(usage.cacheWrite)
  const systemTokens = formatCompactTokens(usage.systemTokens)
  const toolsTokens = formatCompactTokens(usage.toolsTokens)
  const messageTokens = formatCompactTokens(usage.messageTokens)
  const hasBreakdown = Boolean(systemTokens || toolsTokens || messageTokens || uncachedInput || output || cacheRead || cacheWrite)
  return {
    ...(usage.percent !== undefined ? { contextPercent: usage.percent } : {}),
    ...(contextTokensLabel ? { contextTokensLabel } : {}),
    ...(hasBreakdown
      ? {
          contextBreakdown: {
            ...(systemTokens ? { systemTokens } : {}),
            ...(toolsTokens ? { toolsTokens } : {}),
            ...(messageTokens ? { messageTokens } : {}),
            ...(uncachedInput ? { uncachedInput } : {}),
            ...(output ? { output } : {}),
            ...(cacheRead ? { cacheRead } : {}),
            ...(cacheWrite ? { cacheWrite } : {}),
          },
        }
      : {}),
  }
}

/**
 * Pure mapper: DSH LiveSession + optional client-side remote-waterfall takeovers (H61)
 * -> ComposerPanel dock/seat props (`conversation`, `todos`, `queue`, `takeover`, `context*`, `attachments`).
 */
export function mapSessionToComposerProps(
  session: LiveSession | null,
  options: {
    inConversation: boolean
    /** Home welcome: keep approval cards, hide the in-thread composer chrome. */
    welcome?: boolean
    attachments: ComposerAttachmentItem[]
    clientTakeovers?: readonly ComposerTakeover[]
    onRunDecision?: (runId: string, allow: boolean) => void
    onObjectDecision?: (id: string, allow: boolean) => void
  },
): MappedComposerProps {
  // The bridge may replay DSH pending records. Only a live remote callback can settle those.
  const sessionTakeovers: ComposerTakeover[] = []
  for (const item of session?.pendingTakeovers ?? []) {
    if (item.channel === 'werden-decision') {
      const answer = options.onObjectDecision
      if (!answer || !session?.capabilities?.objectDecisions || item.sessionId !== session.binding.sessionId ||
          item.topicId !== session.binding.topicId || !item.id || !item.objectId || !item.detail?.trim()) continue
      // Existing native remote requests and external-run approvals always win this seat.
      sessionTakeovers.unshift({ type: 'approval', allowSession: false, precedence: -1, key: `decision:${item.id}`,
        title: item.title, summary: item.summary, detail: item.detail, waitingLabel: '等待研究者确认', confirmLabel: '确认本次变更',
        onDecision: decision => {
          if (decision === 'allow-once' || decision === 'deny') answer(item.id, decision === 'allow-once')
        } })
      continue
    }
    const decide = options.onRunDecision
    if (item.type !== 'approval' || item.channel !== 'werden-run' || !item.runId?.trim() || !decide) continue
    const runId = item.runId
    // External runs support only one-shot approval or rejection.
    sessionTakeovers.push({ type: 'approval', allowSession: false, key: `run:${runId}`, precedence: item.precedence ?? 0,
      title: item.title, summary: item.summary, ...(item.detail ? { detail: item.detail } : {}),
      onDecision: decision => { if (decision !== 'allow-session') decide(runId, decision === 'allow-once') },
    })
  }
  const combinedTakeovers = options.inConversation && session ? [...sessionTakeovers, ...(options.clientTakeovers ?? [])] : []
  const queue = mapQueue(session?.queue)
  const usage = mapContextUsage(session?.contextUsage)
  return {
    conversation: options.inConversation && Boolean(session) && !options.welcome,
    status: session?.running ? 'streaming' : 'idle',
    ...(queue ? { queue } : {}),
    ...(options.inConversation && !options.welcome && session?.todos?.length ? { todos: session.todos } : {}),
    takeover: combinedTakeovers.length > 0 ? combinedTakeovers : null,
    ...usage,
    attachments: options.attachments,
    ...(session?.capabilities ? { capabilities: session.capabilities } : {}),
  }
}
