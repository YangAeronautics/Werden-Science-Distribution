import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { InsightsCaptureSettings, InsightsSettingsPatch, InsightsSettingsView, InsightsStats, InsightsTraceFilters, InsightsTracePage, InsightsTraceView } from '@werden-science/dsh-contracts'
import { Button } from './registry/ui/button.tsx'
import { InvestigationPanel } from './registry/blocks/agent-ui/investigation-panel.tsx'
import { Dialog } from 'radix-ui'
import { usePortalContainer } from './registry/ui/portal-container.tsx'
import { downloadDiagnostics, downloadSuggestion, insightsClient } from './insights-client.ts'
import type { InsightReviewReceipt, InsightReviewRequest, InsightSuggestion, InsightSuggestionOperation, InsightSuggestionReceipt } from './insights-client.ts'
import type { WerdenUiContribution, WerdenUiInputs } from './werden-ui.ts'

const selectStyle = 'min-w-0 rounded-md border bg-background px-2 py-1.5 text-sm'
const kinds: Record<string, string> = {
  TOOL_ARG_ERROR_REPEAT: '重复参数错误', TOOL_RETRY_LOOP: '工具反复重试', GUARD_BLOCKED: '权限拦截', TOOL_DEGRADED: '工具降级',
  CITATION_AUDIT_GAP: '待核验引文', SUBAGENT_UNREPORTED: '分身未汇报', SHELL_WORKAROUND: '重复使用脚本',
  USER_STEER_OR_ABORT: '用户干预', USER_CORRECTION_CUE: '用户纠正', PROPOSAL_REJECTED: '提议未采纳', WORKFLOW_SUCCEEDED: '流程成功',
}
const steps: Record<string, string> = { user: '用户消息', assistant_text: '助手回复', reasoning: '公开推理', tool_call: '调用工具',
  tool_result: '工具结果', skill_load: '加载技能', guard_block: '权限拦截', external_log: '外部日志', ui_signal: '交互记录',
  turn_start: '回合开始', turn_end: '回合结束', delegation: '分身派活', relay: '分身汇报' }
const message = (error: unknown) => error instanceof Error ? error.message : '洞察操作失败，请重试'
const missing = (error: unknown) => (error as { status?: number })?.status === 503
const localDate = (date: string) => new Date(date).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })

function useAction() {
  const current = useRef<AbortController | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  useEffect(() => () => current.current?.abort(), [])
  return { busy, notice, resetNotice: () => setNotice(''), run: async (fn: (signal: AbortSignal) => Promise<string>) => {
    if (current.current) return
    const ac = new AbortController()
    current.current = ac
    setBusy(true); setNotice('')
    try {
      const result = await fn(ac.signal)
      if (!ac.signal.aborted) setNotice(result)
    } catch (error) {
      if (!ac.signal.aborted) setNotice(message(error))
    } finally {
      if (!ac.signal.aborted) setBusy(false)
      current.current = undefined
    }
  } }
}

function TracePanel({ topics, agents }: WerdenUiInputs) {
  const [search, setSearch] = useState('')
  const [filters, setFilters] = useState<InsightsTraceFilters>({})
  const [page, setPage] = useState<InsightsTracePage>()
  const [stats, setStats] = useState<InsightsStats>()
  const [selected, setSelected] = useState<string>()
  const [view, setView] = useState<InsightsTraceView>()
  const [after, setAfter] = useState(0)
  const [detailStatus, setDetailStatus] = useState('')
  const [reload, invalidate] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState<string>()
  const action = useAction()
  const filter = (key: 'topicId' | 'presetId' | 'signalKind' | 'runtime', value: string) => setFilters(prev => {
    const next = { ...prev, offset: 0 }
    if (value) next[key] = value
    else delete next[key]
    return next
  })
  useEffect(() => {
    const timer = setTimeout(() => setFilters(prev => ({ ...prev, query: search.trim(), offset: 0 })), 240)
    return () => clearTimeout(timer)
  }, [search])
  useEffect(() => {
    const ac = new AbortController()
    setLoading(true); setError('')
    void insightsClient.list({ ...filters, limit: 20 }, ac.signal).then(result => {
      if (!ac.signal.aborted) setPage(result)
    }, err => {
      if (!ac.signal.aborted) { setError(missing(err) ? '轨迹服务暂不可用' : message(err)); setPage(undefined) }
    }).finally(() => { if (!ac.signal.aborted) setLoading(false) })
    return () => ac.abort()
  }, [filters, reload])
  useEffect(() => {
    const ac = new AbortController()
    void insightsClient.stats(ac.signal).then(s => { if (!ac.signal.aborted) setStats(s) }, () => { if (!ac.signal.aborted) setStats(undefined) })
    return () => ac.abort()
  }, [reload])
  useEffect(() => {
    if (!selected) return
    const ac = new AbortController()
    setDetailStatus('正在读取轨迹…')
    void insightsClient.trace(selected, after, ac.signal).then(result => {
      if (!ac.signal.aborted) { setView(result); setDetailStatus('') }
    }, err => { if (!ac.signal.aborted) { setView(undefined); setDetailStatus(message(err)) } })
    return () => ac.abort()
  }, [selected, after, reload])
  const select = (id: string) => { if (id !== selected) { setView(undefined); setAfter(0); setSelected(id) } }
  const topicNames = useMemo(() => new Map(topics.map(t => [t.id, t.title])), [topics])
  const agentNames = useMemo(() => new Map(agents.map(a => [a.id, a.name])), [agents])
  const displayAgent = (id: string) => agentNames.get(id) ?? id
  const visible = view?.trace.traceId === selected ? view : undefined
  const list = page?.items ?? []
  const rotatePage = (offset: number) => setFilters(prev => ({ ...prev, offset }))
  const exportFile = () => void action.run(async signal => {
    const file = await insightsClient.export({ ...filters, query: search.trim() }, signal)
    if (signal.aborted) return ''
    downloadDiagnostics(file)
    return file.truncated ? '已导出匿名诊断包。结果超出上限，建议缩小筛选范围后再导出。' : '已导出匿名诊断包，未上传任何数据。'
  })
  return <>
    <InvestigationPanel
      title="轨迹洞察" description="只查看本机科研会话留痕。匿名诊断包不包含对话原文、课题名或论文标题。"
      query={search} onQueryChange={setSearch} loading={loading}
      error={error ? <span>{error} <Button variant="ghost" size="sm" onClick={() => invalidate(x => x + 1)}>重试</Button></span> : undefined}
      empty="没有符合条件的轨迹。完成一轮已绑定的科研对话后可在这里查看。"
      items={list.map(row => ({ id: row.traceId, title: displayAgent(row.presetId), summary: row.topicId ? topicNames.get(row.topicId) ?? '科研课题' : '科研会话',
        metadata: `${localDate(row.updatedAt)} · ${row.totalTurns} 回合 · ${row.totalToolCalls} 次调用 · 摩擦 ${row.frictionScore}`, pinned: row.pinned }))}
      {...(selected ? { selectedId: selected } : {})} onSelect={select}
      onPinnedChange={(id, pinned) => { if (!action.busy) void action.run(async signal => { await insightsClient.pin(id, pinned, signal); if (!signal.aborted) invalidate(x => x + 1); return pinned ? '已置顶' : '已取消置顶' }) }}
      onDelete={id => { if (!action.busy) setConfirm(id) }}
      exportLabel="导出匿名诊断包" {...(!action.busy && !error ? { onExport: exportFile } : {})}
      {...(stats ? { metrics: [
        { label: '近 30 天轨迹', value: stats.traces }, { label: '回合', value: stats.turns }, { label: '工具调用', value: stats.calls },
        { label: '已记录 Token', value: stats.totalTokens ?? '未上报' },
      ] } : {})}
      filters={<div className="flex flex-wrap items-center gap-2">
        <select className={selectStyle} aria-label="按课题筛选" value={filters.topicId ?? ''} onChange={e => filter('topicId', e.target.value)}><option value="">全部课题</option>{topics.map(x => <option key={x.id} value={x.id}>{x.title}</option>)}</select>
        <select className={selectStyle} aria-label="按分身筛选" value={filters.presetId ?? ''} onChange={e => filter('presetId', e.target.value)}><option value="">全部分身</option>{agents.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
        <select className={selectStyle} aria-label="按运行底座筛选" value={filters.runtime ?? ''} onChange={e => filter('runtime', e.target.value)}><option value="">全部底座</option><option value="dsh-native">DSH 原生</option><option value="claude-code">Claude Code</option><option value="codex">Codex</option></select>
        <select className={selectStyle} aria-label="按摩擦信号筛选" value={filters.signalKind ?? ''} onChange={e => filter('signalKind', e.target.value)}><option value="">全部信号</option>{Object.entries(kinds).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select>
        <Button variant="ghost" size="sm" onClick={() => invalidate(x => x + 1)}>刷新</Button>
      </div>}
      pagination={page && (filters.offset || page.nextOffset !== null) ? <div className="flex gap-2">
        <Button variant="outline" size="sm" disabled={!filters.offset || loading} onClick={() => rotatePage(Math.max(0, (filters.offset ?? 0) - 20))}>上一页</Button>
        <Button variant="outline" size="sm" disabled={page.nextOffset === null || loading} onClick={() => page.nextOffset !== null && rotatePage(page.nextOffset)}>下一页</Button>
      </div> : undefined}
      confirmation={confirm ? <div className="flex flex-wrap items-center gap-2" role="group" aria-label="删除轨迹确认">
        <span>删除这条本地轨迹？原生对话历史不会删除。</span>
        <Button size="sm" variant="destructive" disabled={action.busy} onClick={() => void action.run(async signal => {
          await insightsClient.remove(confirm, signal)
          if (!signal.aborted) { if (selected === confirm) { setSelected(undefined); setView(undefined) }; setConfirm(undefined); invalidate(x => x + 1) }
          return '本地轨迹已删除。'
        })}>确认删除</Button><Button size="sm" variant="outline" onClick={() => setConfirm(undefined)}>取消</Button>
      </div> : undefined}
      details={selected ? <div className="grid gap-3" aria-busy={Boolean(detailStatus && visible)}>
        {detailStatus ? <p role="status">{detailStatus}</p> : null}
        {visible ? <>
          <p className="text-sm text-muted-foreground">分身链路：{visible.tree.length} 条关联轨迹，当前深度 {visible.trace.depth}</p>
          <div className="flex flex-wrap gap-1">{visible.tree.filter(row => row.traceId !== selected).map(row => <Button key={row.traceId} size="sm" variant="outline" onClick={() => select(row.traceId)}>{displayAgent(row.presetId)}</Button>)}</div>
          <ol className="divide-y">{visible.trace.steps.map(step => <li key={step.stepNo} className="py-2">
            <details><summary className="cursor-pointer break-words text-sm">#{step.stepNo} · {steps[step.kind] ?? step.kind}{step.toolName ? ` · ${step.toolName}` : ''}{step.errorCode ? ` · ${step.errorCode}` : ''}</summary>
            <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-md border bg-muted p-2 text-xs">{typeof step.payload === 'string' ? step.payload : JSON.stringify(step.payload, null, 2) ?? step.summary ?? '无附加内容'}</pre></details>
            {step.kind === 'turn_end' && step.turn !== undefined ? <div className="flex gap-2 pt-1">
              {(['up', 'down'] as const).map(rating => <Button key={rating} size="sm" variant="ghost" disabled={action.busy} onClick={() => void action.run(async signal => {
                await insightsClient.feedback(visible.trace.traceId, step.turn!, rating, signal); return '已记录本地反馈'
              })}>{rating === 'up' ? '这轮有帮助' : '这轮有问题'}</Button>)}
            </div> : null}
          </li>)}</ol>
          <div className="flex gap-2">{after > 0 ? <Button size="sm" variant="outline" onClick={() => setAfter(0)}>回到第一步</Button> : null}
            {visible.nextStep !== null ? <Button size="sm" variant="outline" onClick={() => setAfter(visible.nextStep ?? 0)}>后续步骤</Button> : null}</div>
        </> : null}
      </div> : undefined}
    />
    <SuggestionsPanel traceId={visible?.trace.traceId} onEvidence={(traceId, stepNo) => {
      if (selected === traceId && after === stepNo - 1 && view) return
      setSelected(traceId)
      setView(undefined)
      setAfter(stepNo - 1)
    }} />
    {stats?.health?.lastIssue ? <p className="mt-2 text-sm text-muted-foreground" role="status">部分轨迹未能完整采集：{stats.health.lastIssue}</p> : null}
    {stats?.tools?.length ? <details className="mt-3 rounded-md border p-3 text-sm"><summary>近 30 天工具健康度</summary><ul className="grid gap-1 pt-2">{stats.tools.map(tool => <li key={tool.name}>{tool.name} · 失败 {tool.errors} · 降级 {tool.degraded}</li>)}</ul></details> : null}
    {action.notice ? <p className="mt-2 text-sm" role="status">{action.notice}</p> : null}
  </>
}

const reviewNotices: Record<InsightReviewReceipt['state'], string> = {
  completed: '评审已完成。', interrupted: '评审已中断。', failed: '评审失败，请稍后重试。',
  disabled: '分析已关闭。请在应用配置中启用。', unavailable: '分析服务暂不可用。', busy: '已有评审在运行，或所选会话仍在活动。',
  'no-evidence': '当前范围没有可评审的新证据。', paused: '连续失败后已暂停评审。', budget: '今日评审预算已用完。',
  'invalid-window': '证据窗口已变化，请刷新后重试。', 'no-model': '未找到可用的评审模型。',
}
const suggestionKinds: Record<InsightSuggestion['targetKind'], string> = { skill: '技能', preset: '预设', tool: '工具', plugin_design: '插件设计' }
const suggestionStatuses: Record<InsightSuggestion['status'], string> = {
  pending: '待审阅', drafting: '准备中', in_review: '待采纳', adopted: '已采纳', exported: '已导出',
  dismissed: '已搁置', expired: '已过期', stale: '已失效',
}
const evidenceTiers: Record<InsightSuggestion['evidenceTier'], string> = {
  reusable_pattern: '可复用模式', needs_judgment: '需要人工判断', one_off_candidate: '单次候选',
}
const changeNotices = new Map([
  ['in_review', '草案与对照测试已就绪。'], ['adopted', '已采纳到本地工作区。'], ['rolled_back', '已回滚本地变更。'],
  ['blocked', '草案未通过检查，当前不能采纳。'], ['unmeasured', '缺少通过的对照测试，当前不能采纳。'],
  ['stale', '目标版本已变化，当前不能继续。'], ['unavailable', '该操作暂不可用。'],
  ['busy', '已有操作在运行，请稍后重试。'], ['disabled', '分析已关闭或暂不可用。'],
  ['budget', '今日草案预算已用完。'], ['failed', '草案准备失败，请稍后重试。'],
])

function SuggestionsPanel({ traceId, onEvidence }: { traceId: string | undefined; onEvidence: (id: string, stepNo: number) => void }) {
  const portal = usePortalContainer()
  const settingHint = useId()
  const section = useRef<HTMLElement>(null)
  const opener = useRef<HTMLButtonElement | null>(null)
  const [page, setPage] = useState<{ enabled: boolean; items: InsightSuggestion[] }>()
  const [error, setError] = useState('')
  const [reload, refresh] = useState(0)
  const [selected, setSelected] = useState<string>()
  const [work, setWork] = useState<InsightSuggestionReceipt | null>()
  const [workError, setWorkError] = useState('')
  const [confirm, setConfirm] = useState<'adopt' | 'rollback'>()
  const [reviewScope, setReviewScope] = useState<InsightReviewRequest['scope']>()
  const action = useAction()
  const row = page?.items.find(item => item.suggestionId === selected)
  const close = () => { setSelected(undefined); setConfirm(undefined); setWork(undefined); setWorkError('') }
  useEffect(() => {
    const ac = new AbortController()
    void insightsClient.suggestions(ac.signal).then(result => {
      if (!ac.signal.aborted) { setPage(result); setError('') }
    }, err => { if (!ac.signal.aborted) { setPage(undefined); setError(message(err)) } })
    return () => ac.abort()
  }, [reload])
  useEffect(() => {
    if (!selected) return
    const ac = new AbortController()
    void insightsClient.suggestionWork(selected, ac.signal).then(result => {
      if (!ac.signal.aborted) { setWork(result.work); setWorkError('') }
    }, err => { if (!ac.signal.aborted) setWorkError(message(err)) })
    return () => ac.abort()
  }, [selected])
  const runReview = (input: InsightReviewRequest) => {
    setReviewScope(input.scope)
    void action.run(async signal => {
      const reply = await insightsClient.review(input, signal)
      if (!signal.aborted) refresh(n => n + 1)
      return reply.state === 'completed' && reply.accepted !== undefined
        ? `评审已完成，登记 ${reply.accepted} 条建议。` : reviewNotices[reply.state] ?? reviewNotices.failed
    })
  }
  const change = (id: string, operation: InsightSuggestionOperation) => void action.run(async signal => {
    const result = await insightsClient.changeSuggestion(id, operation, signal)
    if (!signal.aborted) {
      setWork(result); setWorkError(''); setConfirm(undefined); refresh(n => n + 1)
    }
    return changeNotices.get(result.state) ?? '当前状态无法完成操作，请刷新建议后重试。'
  })
  return <section ref={section} className="mt-4 grid gap-3 rounded-md border p-4" aria-label="改进建议">
    <header className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-medium">改进建议</h3>
      <Button size="sm" variant="ghost" disabled={action.busy} onClick={() => { setError(''); refresh(n => n + 1) }}>刷新建议</Button>
    </header>
    {page ? <div className="grid gap-1 text-sm">
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={page.enabled} disabled={action.busy} aria-describedby={settingHint}
          onChange={event => {
            const enabled = event.currentTarget.checked
            void action.run(async signal => {
              const result = await insightsClient.setAnalysisEnabled(enabled, signal)
              if (!signal.aborted) {
                setPage(current => current ? { enabled: result.enabled, items: result.enabled ? current.items : [] } : current)
                refresh(n => n + 1)
              }
              return result.enabled === enabled ? (enabled ? '已开启洞察分析。' : '已关闭洞察分析。') : '分析状态未更改，请联系应用管理员。'
            })
          }} />启用洞察分析
      </label>
      <p id={settingHint} className="text-muted-foreground">洞察分析默认关闭。开启后，评审会将有限的科研轨迹信息与统计提交给已配置的模型。如无法开启，请联系应用管理员检查应用配置。</p>
    </div> : null}
    {error ? <p role="alert" className="text-sm">{error}</p> : !page ? <p role="status" className="text-sm">正在读取建议…</p> : !page.enabled ? null : <>
        <p className="text-sm text-muted-foreground">手动评审会将有限的轨迹与统计提交给配置的模型，生成待人工核验的建议。</p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" disabled={action.busy} onClick={() => runReview({ scope: 'macro' })}>评审近期轨迹</Button>
          {traceId ? <Button size="sm" variant="outline" disabled={action.busy} onClick={() => runReview({ scope: 'micro', traceId })}>评审当前会话链</Button> : null}
        </div>
        {page.items.length ? <ul className="divide-y">{page.items.map(item => <li key={item.suggestionId} className="flex flex-wrap items-center justify-between gap-2 py-2">
          <div className="min-w-0 break-words text-sm"><p>{item.title}</p><p className="text-muted-foreground">{suggestionKinds[item.targetKind]} · {evidenceTiers[item.evidenceTier]} · {suggestionStatuses[item.status]}</p></div>
          <Button size="sm" variant="outline" aria-haspopup="dialog" disabled={action.busy} onClick={event => { opener.current = event.currentTarget; action.resetNotice(); setReviewScope(undefined); setSelected(item.suggestionId) }}>查看建议</Button>
        </li>)}</ul> : <p className="text-sm text-muted-foreground">暂无改进建议。</p>}
      </>}
    {action.busy && reviewScope ? <p role="status" className="text-sm">{reviewScope === 'macro' ? '正在评审近期轨迹…' : '正在评审当前会话链…'}</p> : null}
    {!row && action.notice ? <p role="status" className="text-sm">{action.notice}</p> : null}
    <Dialog.Root open={Boolean(row)} onOpenChange={open => { if (!open && !action.busy) close() }}>
      {row ? <Dialog.Portal container={portal ?? section.current ?? undefined}>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-foreground/30" />
        <Dialog.Content onCloseAutoFocus={event => {
          if (!opener.current?.isConnected) return
          event.preventDefault()
          opener.current.focus()
        }} className="fixed left-1/2 top-1/2 z-50 grid max-h-[85vh] w-[calc(100%-2rem)] max-w-2xl -translate-x-1/2 -translate-y-1/2 gap-4 overflow-auto rounded-lg border bg-background p-5 text-foreground shadow-lg">
          <Dialog.Title className="break-words font-medium">{row.title}</Dialog.Title>
          <Dialog.Description className="text-sm text-muted-foreground">{suggestionKinds[row.targetKind]} · {evidenceTiers[row.evidenceTier]} · {suggestionStatuses[row.status]}</Dialog.Description>
          <div className="grid gap-2 break-words text-sm">
            <p>目标：{row.targetKey} · {row.actionKind}</p><p>模型置信度：{Math.round(row.confidence * 100)}%</p>
            <p className="whitespace-pre-wrap">{row.summary}</p><p className="whitespace-pre-wrap">{row.rationale}</p>
          </div>
          <div className="grid gap-2 text-sm">
            <h4 className="font-medium">引用证据</h4>
            {row.evidence.length ? <ul className="grid gap-2">{row.evidence.map(ref => <li key={`${ref.traceId}:${ref.stepNo}`}>
              <Button size="sm" variant="outline" disabled={action.busy} onClick={() => { close(); onEvidence(ref.traceId, ref.stepNo) }}>查看轨迹步骤 #{ref.stepNo}</Button>
              {ref.note ? <p className="break-words">{ref.note}</p> : null}
            </li>)}</ul> : <p>暂无可查看的证据。</p>}
          </div>
          {workError ? <p role="alert">{workError}</p> : work === undefined ? <p role="status">正在读取草案记录…</p> : null}
          {work?.draft ? <details><summary>候选草案</summary><pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-md border bg-muted p-2 text-xs">{JSON.stringify(work.draft, null, 2)}</pre></details> : null}
          {work?.backtest ? <details><summary>对照测试</summary><pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-md border bg-muted p-2 text-xs">{JSON.stringify(work.backtest, null, 2)}</pre></details> : null}
          <div className="flex flex-wrap gap-2">
            {(['pending', 'drafting', 'in_review'] as const).some(status => status === row.status) ? <Button size="sm" variant="outline" disabled={action.busy} onClick={() => void action.run(async signal => {
              await insightsClient.dismissSuggestion(row.suggestionId, signal)
              if (!signal.aborted) { close(); refresh(n => n + 1) }
              return '已搁置建议。'
            })}>搁置建议</Button> : null}
            {(row.targetKind === 'tool' || row.targetKind === 'plugin_design') && (row.status === 'pending' || row.status === 'exported') ? <Button size="sm" variant="outline" disabled={action.busy} onClick={() => void action.run(async signal => {
              const file = await insightsClient.exportSuggestion(row.suggestionId, signal)
              if (!signal.aborted) { downloadSuggestion(file); refresh(n => n + 1) }
              return '已下载 RFC。'
            })}>下载 RFC</Button> : null}
            {(row.targetKind === 'skill' || row.targetKind === 'preset') && row.status === 'pending' ? <Button size="sm" variant="outline" disabled={action.busy} onClick={() => change(row.suggestionId, 'prepare')}>准备草案与对照测试</Button> : null}
            {row.status === 'in_review' && work?.state === 'in_review' ? <Button size="sm" disabled={action.busy} onClick={() => setConfirm('adopt')}>采纳建议</Button> : null}
            {row.status === 'adopted' && work?.state === 'adopted' ? <Button size="sm" variant="outline" disabled={action.busy} onClick={() => setConfirm('rollback')}>回滚采纳</Button> : null}
            <Dialog.Close asChild><Button size="sm" variant="outline" disabled={action.busy}>关闭</Button></Dialog.Close>
          </div>
          {confirm ? <div className="flex flex-wrap items-center gap-2 rounded-md border p-3 text-sm" role="group" aria-label="确认变更">
            <span>{confirm === 'adopt' ? '采纳会修改本地工作区中的技能或预设。' : '回滚将尝试恢复采纳前的版本。'}</span>
            <Button size="sm" disabled={action.busy} onClick={() => change(row.suggestionId, confirm)}>{confirm === 'adopt' ? '确认采纳' : '确认回滚'}</Button>
            <Button size="sm" variant="outline" disabled={action.busy} onClick={() => setConfirm(undefined)}>取消</Button>
          </div> : null}
          {action.notice ? <p role="status" className="text-sm">{action.notice}</p> : null}
        </Dialog.Content>
      </Dialog.Portal> : null}
    </Dialog.Root>
  </section>
}

const limits = [
  { key: 'toolPayloadBytes', label: '工具每步载荷（字节）', min: 1024, max: 16384 },
  { key: 'retentionDays', label: '保留天数', min: 1, max: 3650 },
  { key: 'maxDiskMb', label: '磁盘目标（MiB）', min: 1, max: 32768 },
] as const

function SettingsPanel() {
  const [settings, setSettings] = useState<InsightsCaptureSettings>()
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState(false)
  const [retry, setRetry] = useState(0)
  const action = useAction()
  useEffect(() => {
    const ac = new AbortController()
    setError('')
    void insightsClient.settings(ac.signal).then(({ settings: next }: InsightsSettingsView) => { if (!ac.signal.aborted) setSettings(next) }, err => {
      if (!ac.signal.aborted) { setSettings(undefined); setError(message(err)) }
    })
    return () => ac.abort()
  }, [retry])
  if (error) return <p role="alert">{error} <Button variant="ghost" size="sm" onClick={() => setRetry(v => v + 1)}>重试</Button></p>
  if (!settings) return <p role="status">正在读取隐私与留存设置…</p>
  return <form className="grid max-w-xl gap-4" onSubmit={e => {
    e.preventDefault()
    const values = new FormData(e.currentTarget)
    const patch: InsightsSettingsPatch = { captureEnabled: values.has('captureEnabled'), captureReasoning: values.has('captureReasoning'),
      toolPayloadBytes: Number(values.get('toolPayloadBytes')), retentionDays: Number(values.get('retentionDays')), maxDiskMb: Number(values.get('maxDiskMb')) }
    void action.run(async signal => {
      const { settings: next } = await insightsClient.updateSettings(patch, signal)
      if (!signal.aborted) setSettings(next)
      return '已保存本地设置。已有轨迹不会因开关设定而删除。'
    })
  }}>
    <p className="text-sm text-muted-foreground">仅限绑定的科研会话。数据存于本机，不会自动上传；匿名导出不会带出研究原文。关闭采集后，暂停期间的内容不会补录。</p>
    <fieldset key={JSON.stringify(settings)} disabled={action.busy} className="grid gap-3">
      <label className="flex gap-2"><input name="captureEnabled" type="checkbox" defaultChecked={settings.captureEnabled} />记录科研会话轨迹</label>
      <label className="flex gap-2"><input name="captureReasoning" type="checkbox" defaultChecked={settings.captureReasoning} />保留宿主公开的推理文本</label>
      {limits.map(({ key, label, min, max }) => <label key={key} className="flex flex-wrap items-center justify-between gap-2">{label}<input className={selectStyle} name={key} type="number" min={min} max={max} defaultValue={settings[key]} required /></label>)}
    </fieldset>
    <div className="flex gap-2"><Button type="submit" disabled={action.busy}>保存设置</Button><Button type="button" variant="outline" onClick={() => setConfirm(v => !v)}>清空本地轨迹</Button></div>
    {confirm ? <div role="group" aria-label="清空轨迹确认" className="grid gap-2 rounded-md border p-3">
      <p>这会删除所有本地轨迹，包括置顶记录。不会删除 DSH 原生对话历史。</p>
      <div className="flex gap-2"><Button type="button" size="sm" variant="destructive" disabled={action.busy} onClick={() => void action.run(async signal => {
        const result = await insightsClient.clear(signal)
        if (!signal.aborted) setConfirm(false)
        return `已清空 ${result.deleted} 条本地轨迹。`
      })}>确认清空</Button><Button type="button" size="sm" variant="outline" onClick={() => setConfirm(false)}>取消</Button></div>
    </div> : null}
    {action.notice ? <p role="status">{action.notice}</p> : null}
  </form>
}

export function createInsightsContributions(): WerdenUiContribution[] {
  // Workbench probes both seats together. Share the same in-flight read, not cached research data.
  let probe: { signal: AbortSignal; promise: Promise<boolean> } | undefined
  const available = (signal: AbortSignal) => {
    if (probe?.signal === signal) return probe.promise
    const pending = { signal, promise: insightsClient.settings(signal).then(() => true, error => missing(error) ? false : Promise.reject(error)) }
    probe = pending
    const release = () => { if (probe === pending) probe = undefined }
    void pending.promise.then(release, release)
    return pending.promise
  }
  return [
    { id: 'research-insights', seat: 'capability.module', title: '轨迹洞察', available, render: args => <TracePanel {...args} /> },
    { id: 'research-insights', seat: 'settings.section', title: '轨迹与洞察', available, render: () => <SettingsPanel /> },
  ]
}
