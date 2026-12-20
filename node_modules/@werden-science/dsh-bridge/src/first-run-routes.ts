import type { Context } from '@deepseek-ai/cordis'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { BridgeFirstRunProfileAnswers, BridgeFirstRunStage } from '@werden-science/dsh-contracts'
import type { WerdenWorkspaceService } from '@werden-science/dsh-workspace'
import { catalogSelection, readModelCatalog, type ModelHost } from './models.ts'

interface LlmStreamChunk {
  type?: string
  text?: string
  reason?: { kind?: string; failure?: { code?: unknown } }
}

interface LlmServiceLike {
  prepareCall?: (
    request: { provider?: string; model?: string; reasoningEffort?: string; maxTokens?: number },
    signal: AbortSignal,
  ) => Promise<{
    config: Record<string, unknown>
    stream(params: Record<string, unknown>): AsyncIterable<LlmStreamChunk>
  }>
}

function parseModelKey(key: unknown): { provider?: string; model?: string } {
  if (typeof key !== 'string' || !key.trim()) return {}
  const trimmed = key.trim()
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown
      if (Array.isArray(parsed) && typeof parsed[0] === 'string' && typeof parsed[1] === 'string') {
        return { provider: parsed[0], model: parsed[1] }
      }
    } catch {
      return {}
    }
  }
  const slash = trimmed.indexOf('/')
  if (slash > 0 && slash < trimmed.length - 1) {
    return { provider: trimmed.slice(0, slash), model: trimmed.slice(slash + 1) }
  }
  return {}
}

const LOW_EFFORT_PREFERENCE = ['off', 'none', 'minimal', 'low'] as const

async function resolveAssistSelection(
  host: ModelHost | undefined,
  pick: { key?: unknown; effort?: unknown } | undefined,
): Promise<{ provider?: string; model?: string; reasoningEffort?: string }> {
  const parsed = parseModelKey(pick?.key)
  const explicitEffort = typeof pick?.effort === 'string' && pick.effort.trim() ? pick.effort.trim() : undefined

  if (host?.modelCatalog) {
    try {
      const catalog = await readModelCatalog(host)
      const routable = new Set(catalog.routableProviders)
      const pickRoutable = parsed.provider && parsed.model && routable.has(parsed.provider)
      const defaultRoutable = catalog.default?.provider && catalog.default?.model && routable.has(catalog.default.provider)
      let provider = pickRoutable ? parsed.provider : defaultRoutable ? catalog.default.provider : undefined
      let modelId = pickRoutable ? parsed.model : defaultRoutable ? catalog.default.model : undefined
      if (!provider || !modelId) {
        const firstGroup = catalog.groups.find(g => routable.has(g.id) && g.models.length > 0)
        provider = firstGroup?.id
        modelId = firstGroup?.models[0]?.id
      }
      const group = provider ? catalog.groups.find(g => routable.has(g.id) && g.id === provider) : undefined
      const model = group?.models.find(m => m.id === modelId) ?? group?.models[0]
      if (group && model) {
        const efforts = model.reasoning?.efforts ?? []
        let reasoningEffort = explicitEffort
        if (reasoningEffort && !efforts.some(e => e.id === reasoningEffort)) {
          reasoningEffort = undefined
        }
        if (!reasoningEffort && efforts.length > 0) {
          reasoningEffort = LOW_EFFORT_PREFERENCE.find(id => efforts.some(e => e.id === id))
        }
        return {
          provider: group.id,
          model: model.id,
          ...(reasoningEffort ? { reasoningEffort } : {}),
        }
      }
    } catch (error) {
      // Fall through to catalogSelection / direct pick if catalog lookup is unavailable.
      void error
    }
  }

  if (host && parsed.provider && parsed.model) {
    return await catalogSelection(host, {
      provider: parsed.provider,
      model: parsed.model,
      ...(explicitEffort ? { reasoningEffort: explicitEffort } : {}),
    })
  }
  if (parsed.provider && parsed.model) {
    return {
      provider: parsed.provider,
      model: parsed.model,
      ...(explicitEffort ? { reasoningEffort: explicitEffort } : {}),
    }
  }
  return {}
}

async function runSingleTurnText(
  ctx: Context,
  host: ModelHost | undefined,
  pick: { key?: unknown; effort?: unknown } | undefined,
  prompt: string,
  signal: AbortSignal,
  maxTokens = 2048,
): Promise<string> {
  const llm = ctx.get('llm' as never) as LlmServiceLike | undefined
  if (!llm?.prepareCall) {
    throw new HarnessError('宿主未提供模型调用服务', 'MODEL_UNAVAILABLE')
  }
  const selection = await resolveAssistSelection(host, pick)
  const deadline = AbortSignal.timeout(45_000)
  const active = AbortSignal.any([signal, deadline])
  const call = await llm.prepareCall({ ...selection, maxTokens }, active)
  let out = ''
  for await (const chunk of call.stream({
    ...call.config,
    signal: active,
    messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
  })) {
    active.throwIfAborted()
    if (chunk.type === 'text-delta' && typeof chunk.text === 'string') {
      out += chunk.text
    }
    if (chunk.type === 'finish' && (chunk.reason?.kind === 'error' || chunk.reason?.kind === 'aborted')) {
      const failureCode = (chunk.reason as { failure?: { code?: unknown } }).failure?.code
      if (failureCode === 'ACCOUNT_SIGN_IN_REQUIRED') {
        throw new HarnessError('所选云模型需要先登录 Werden 云账号，请登录或切换已配置密钥的 DSH 模型。', 'ACCOUNT_SIGN_IN_REQUIRED')
      }
      if (failureCode === 'MISSING_CREDENTIAL' || failureCode === 'INVALID_CREDENTIAL' || failureCode === 'AUTH') {
        throw new HarnessError('所选模型尚未配置有效 API 密钥，请在 DSH 或设置中配置后重试。', 'MISSING_CREDENTIAL')
      }
      throw new HarnessError('模型生成中断，请稍后重试', 'LLM_ASSIST_FAILED')
    }
  }
  active.throwIfAborted()
  const text = out.trim()
  if (!text) throw new HarnessError('模型返回为空', 'LLM_EMPTY_RESPONSE')
  return text
}

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(raw)
  const candidate = (fenced ? fenced[1] : raw) ?? ''
  const start = candidate.indexOf('{')
  const end = candidate.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1)) as unknown
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

function syncBasicProfileFromAnswers(
  ws: WerdenWorkspaceService,
  answers: BridgeFirstRunProfileAnswers,
  summary?: string,
): void {
  const cur = ws.preferences.getProfile()
  const patch: Record<string, unknown> = {}
  if (answers.background && !cur.role.trim()) {
    patch.role = answers.background.slice(0, 80)
  }
  if (summary && !cur.headline.trim()) {
    patch.headline = summary.slice(0, 160)
  } else if (answers.goals && !cur.headline.trim()) {
    patch.headline = answers.goals.slice(0, 160)
  }
  if (answers.fields && cur.interests.length === 0) {
    const items = answers.fields
      .split(/[,，、;；/\n]+/)
      .map(s => s.trim())
      .filter(Boolean)
      .slice(0, 8)
    if (items.length > 0) patch.interests = items
  }
  if (Object.keys(patch).length > 0) {
    ws.preferences.putProfile(patch)
  }
}

export function isFirstRunRoute(route: string): boolean {
  return route === 'first-run' || route.startsWith('first-run/')
}

export async function handleFirstRunRoute(
  ctx: Context,
  ws: WerdenWorkspaceService,
  host: ModelHost | undefined,
  route: string,
  method: string,
  readBody: () => Promise<Record<string, unknown>>,
  signal: AbortSignal,
): Promise<unknown> {
  if (route === 'first-run' && method === 'GET') {
    const state = ws.firstRun.read()
    return { state, summary: ws.firstRun.summary() }
  }

  if (route === 'first-run' && method === 'PUT') {
    const data = await readBody()
    signal.throwIfAborted()
    const patch: { completed?: boolean; deferred?: boolean; lastStage?: BridgeFirstRunStage } = {}
    if (typeof data.completed === 'boolean') patch.completed = data.completed
    if (typeof data.deferred === 'boolean') patch.deferred = data.deferred
    if (typeof data.lastStage === 'string') patch.lastStage = data.lastStage as BridgeFirstRunStage
    const state = ws.firstRun.updateState(patch)
    return { state, summary: ws.firstRun.summary() }
  }

  if (route === 'first-run/profile/draft' && method === 'PUT') {
    const data = await readBody()
    signal.throwIfAborted()
    const nextStep = typeof data.nextStep === 'string' ? data.nextStep : 'background'
    const state = ws.firstRun.saveProfileDraft(data.answers ?? {}, nextStep, data.extras)
    return { state, summary: ws.firstRun.summary() }
  }

  if (route === 'first-run/profile/confirm' && method === 'POST') {
    const data = await readBody()
    signal.throwIfAborted()
    const { record, dossierText } = ws.firstRun.confirmProfile(data.answers ?? {}, data.extras)
    let dossierRevision: number | null = null
    if (dossierText) {
      const current = ws.dossier.read()
      const drafted = ws.dossier.saveDraft(dossierText, current.revision)
      const confirmed = ws.dossier.confirm(drafted.revision)
      dossierRevision = confirmed.revision
      syncBasicProfileFromAnswers(ws, record.confirmedAnswers, record.confirmedExtras.summary)
    }
    return { state: record, summary: ws.firstRun.summary(), dossierRevision }
  }

  if (route === 'first-run/profile/skip' && method === 'POST') {
    const { record, answers } = ws.firstRun.skipProfile()
    return { answers, state: record, summary: ws.firstRun.summary() }
  }

  if (route === 'first-run/profile/assist' && method === 'POST') {
    const data = await readBody()
    signal.throwIfAborted()
    const input = (data.input && typeof data.input === 'object' ? data.input : data) as Record<string, unknown>
    const kind = typeof input.kind === 'string' ? input.kind : ''
    const pick = (data.pick && typeof data.pick === 'object' ? data.pick : undefined) as
      | { key?: unknown; effort?: unknown }
      | undefined

    if (kind === 'polish') {
      const text = typeof input.text === 'string' ? input.text.trim() : ''
      const label =
        (typeof input.label === 'string' && input.label.trim()) ||
        (typeof input.section === 'string' && input.section.trim()) ||
        '研究者画像'
      if (!text) throw new HarnessError('请先填写内容再润色', 'INVALID_ARGS')
      const out = await runSingleTurnText(
        ctx,
        host,
        pick,
        `请将以下「${label}」回答润色得更简洁、准确、便于科研智能体理解（保留全部事实，不要虚构；输出 1~4 条简洁中文要点，每行一条，不要编号前缀，总计不超过 200 字）：\n\n${text}`,
        signal,
        1536,
      )
      const bullets = out
        .split(/\r?\n/)
        .map(line => line.replace(/^[-*•\d.)、\s]+/, '').trim())
        .filter(Boolean)
        .slice(0, 6)
      return { kind: 'polish', bullets: bullets.length > 0 ? bullets : [out.trim()].filter(Boolean), text: out }
    }

    if (kind === 'summary') {
      const answers = JSON.stringify(input.answers ?? {}, null, 2)
      const out = await runSingleTurnText(
        ctx,
        host,
        pick,
        `请根据以下研究者自述问卷，用 2~3 句简洁中文提炼一份精准的研究者画像摘要（不要编造未提及信息，直接输出正文）：\n\n${answers}`,
        signal,
        1536,
      )
      return { kind: 'summary', summary: out, text: out }
    }

    if (kind === 'questions') {
      const answers = JSON.stringify(input.answers ?? {}, null, 2)
      const raw = await runSingleTurnText(
        ctx,
        host,
        pick,
        `根据以下研究者画像问卷，提出 2~3 个最值得补充追问的简短问题，帮助 AI 更懂这位研究者的科研习惯。请严格返回 JSON：{"questions":["问题1","问题2"]}。\n\n${answers}`,
        signal,
        1536,
      )
      const parsed = extractJsonObject(raw)
      const questions = Array.isArray(parsed?.questions)
        ? parsed.questions.filter((q): q is string => typeof q === 'string' && q.trim().length > 0).slice(0, 3)
        : raw.split('\n').map(l => l.replace(/^[-*\d.\s]+/, '').trim()).filter(Boolean).slice(0, 3)
      return { kind: 'questions', questions }
    }

    if (kind === 'organize') {
      const text = typeof input.text === 'string' ? input.text.trim() : ''
      const followups = Array.isArray(input.followups) ? input.followups : []
      const hasAnswers = Boolean(input.answers && typeof input.answers === 'object' && Object.keys(input.answers).length > 0)
      if (!text && followups.length === 0 && !hasAnswers) {
        throw new HarnessError('请先填写补充问答或粘贴个人简介再整理', 'INVALID_ARGS')
      }
      const sourceMaterial = text
        ? text
        : JSON.stringify({ answers: input.answers ?? {}, followups }, null, 2)
      const raw = await runSingleTurnText(
        ctx,
        host,
        pick,
        `请从以下研究者信息或补充问答中提取新增的研究者画像要点，严格返回 JSON 对象（仅填有依据的字段，值可以是字符串或字符串数组，未提及字段省略）：{"background":[],"fields":[],"skills":[],"knowledge":[],"collaboration":[],"rhythm":[],"goals":[],"boundaries":[]}\n\n${sourceMaterial}`,
        signal,
        2048,
      )
      const parsed = extractJsonObject(raw) ?? {}
      const answers: Record<string, string> = {}
      const additions: Record<string, string[]> = {}
      for (const k of ['background', 'fields', 'skills', 'knowledge', 'collaboration', 'rhythm', 'goals', 'boundaries']) {
        const val = parsed[k]
        if (Array.isArray(val)) {
          const items = val.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).map(s => s.trim())
          if (items.length > 0) {
            additions[k] = items
            answers[k] = items.join('\n')
          }
        } else if (typeof val === 'string' && val.trim()) {
          const items = val.split(/\r?\n/).map(l => l.replace(/^[-*•\d.)、\s]+/, '').trim()).filter(Boolean)
          if (items.length > 0) {
            additions[k] = items
            answers[k] = val.trim()
          }
        }
      }
      return { kind: 'organize', additions, answers }
    }

    throw new HarnessError(`不支持的画像辅助类型：${kind}`, 'INVALID_ARGS')
  }

  if (route === 'first-run/topic/organize' && method === 'POST') {
    const data = await readBody()
    signal.throwIfAborted()
    const title = typeof data.title === 'string' ? data.title.trim() : ''
    const coreQuestion = typeof data.coreQuestion === 'string' ? data.coreQuestion.trim() : ''
    const goal = typeof data.goal === 'string' ? data.goal.trim() : ''
    const subject = typeof data.subject === 'string' ? data.subject.trim() : ''
    const pick = (data.pick && typeof data.pick === 'object' ? data.pick : undefined) as
      | { key?: unknown; effort?: unknown }
      | undefined
    if (!title && !coreQuestion && !goal && !subject) {
      throw new HarnessError('请先填写课题名称或初步核心问题', 'INVALID_ARGS')
    }
    const raw = await runSingleTurnText(
      ctx,
      host,
      pick,
      [
        '请帮研究者把以下初步课题设想整理为结构化科研开题草稿（保留原意、不编造未提及数据），严格返回 JSON：',
        '{"title":"简洁学术课题名","coreQuestion":"可检验的核心科学问题","goal":"具体研究目标","subject":"研究对象与范围"}',
        '',
        `原始课题名：${title || '（未填）'}`,
        `初步问题：${coreQuestion || '（未填）'}`,
        `研究目标：${goal || '（未填）'}`,
        `研究对象：${subject || '（未填）'}`,
      ].join('\n'),
      signal,
      2048,
    )
    const parsed = extractJsonObject(raw) ?? {}
    return {
      title: typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title.trim() : title,
      coreQuestion: typeof parsed.coreQuestion === 'string' && parsed.coreQuestion.trim() ? parsed.coreQuestion.trim() : coreQuestion,
      goal: typeof parsed.goal === 'string' && parsed.goal.trim() ? parsed.goal.trim() : goal,
      subject: typeof parsed.subject === 'string' && parsed.subject.trim() ? parsed.subject.trim() : subject,
    }
  }

  throw new HarnessError('不支持的首启引导接口', 'NOT_FOUND')
}
