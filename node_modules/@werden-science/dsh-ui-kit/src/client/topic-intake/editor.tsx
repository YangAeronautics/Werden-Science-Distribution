import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, ChevronRight, Folder, FolderPlus, MessageSquare, X } from 'lucide-react'
import type {
  FolderPick, IntakeCapabilities, IntakeDraft, IntakeField, IntakeResult, IntakeValues, SourceRef,
} from '@werden-science/dsh-contracts'
import { request } from '../hub-http.ts'
import { SessionRow } from '../registry/blocks/session/session-row.tsx'
import { Button } from '../registry/ui/button.tsx'
import { Input } from '../registry/ui/input.tsx'
import { archiveRow, CatalogPicker } from './library.tsx'
import { Preview, type PreviewProps } from './preview.tsx'
import { QuestionFields } from './question.tsx'
import {
  draftPath, explanation, isRunning, message, Notice, Panel, selectionTickets, stageText, topicPath, useAction, useRead,
  type Editor, type RootInfo, type Sources, type TopicIntakeProps,
} from './shared.tsx'

interface DialogProps {
  editor: Editor
  props: TopicIntakeProps
  close: (changed: boolean) => void
}
const empty: IntakeValues = { title: '', coreQuestion: '', goal: '', subject: '' }
const draftTitle = (editor: Editor) => editor.mode === 'create' ? '新建课题' : editor.mode === 'folders' ? '管理源文件夹' :
  editor.mode === 'root' ? '课题问题卡' : editor.mode === 'resume' ? '继续整理' : '整理课题来源'

export function IntakeDialog(props: DialogProps) {
  const { editor, close } = props
  const topicId = 'topicId' in editor ? editor.topicId : editor.mode === 'resume' && !editor.draft.isNew ? editor.draft.topicId : null
  const initial = useRead<IntakeDraft>(editor.mode === 'create' ? null : editor.mode === 'resume' ? draftPath(editor.draft.id) : 'intake/drafts',
    editor.mode === 'resume' || !topicId ? undefined : { topicId })
  const listing = useRead<Sources>(topicId && editor.mode === 'folders' ? `${topicPath(topicId)}/sources` : null)
  const root = useRead<RootInfo>(topicId && editor.mode !== 'folders' ? `${topicPath(topicId)}/root-question` : null)
  const mismatched = initial.data && (initial.data.topicId !== topicId && !initial.data.isNew ||
    (editor.mode === 'resume' && (initial.data.id !== editor.draft.id || initial.data.topicId !== editor.draft.topicId || initial.data.isNew !== editor.draft.isNew)) ||
    (topicId && initial.data.isNew) || ['committed', 'discarded'].includes(initial.data.stage) ||
    (root.data?.root && root.data.root.topicId !== topicId))
  if (initial.loading || listing.loading || root.loading || initial.error || listing.error || root.error || mismatched) {
    return <Panel title={draftTitle(editor)} description="读取当前课题与来源。" close={() => close(false)}>
      <Notice error={initial.error} retry={initial.reload} /><Notice error={listing.error} retry={listing.reload} />
      <Notice error={root.error} retry={root.reload} />
      {mismatched ? <p role="alert">草稿与目标课题不符，请重新选择。</p> :
        (initial.loading || listing.loading || root.loading) && <p role="status">正在加载…</p>}
    </Panel>
  }
  return <DraftForm {...props} initial={initial.data} listing={listing.data} info={root.data} />
}

function prefill(draft?: IntakeDraft): IntakeValues {
  if (!draft) return empty
  const result = { ...draft.values }
  if (draft.stage === 'review' && draft.isNew && draft.suggestions) {
    for (const key of Object.keys(result) as IntakeField[]) {
      if (!result[key]) result[key] = draft.suggestions[key]
    }
  }
  return result
}

interface CommitBody {
  requestId: string; expectedRevision: number; values: IntakeValues
  confirmQuestion: boolean; startChat: boolean; triggerObjectId?: string
}
interface Receipt { draftId: string; body: CommitBody; result: IntakeResult }

function DraftForm({ editor, props, close, initial, listing, info }: DialogProps & {
  initial: IntakeDraft | undefined; listing: Sources | undefined; info: RootInfo | undefined
}) {
  const capabilities = useRead<IntakeCapabilities>('intake/capabilities')
  const caps = capabilities.data
  const action = useAction()
  const [draft, setDraft] = useState(initial)
  const [values, setValues] = useState(() => prefill(initial))
  const [selection, setSelection] = useState(editor.mode === 'organize' ? editor.selection : listing?.items ?? initial?.sources ?? [])
  const [excluded, setExcluded] = useState(initial?.excluded ?? [])
  const [rootId, choose] = useState<string | null | undefined>(initial?.rootId ?? undefined)
  const [savedChoice, setSavedChoice] = useState(rootId)
  const selectedCandidate = info?.root ? undefined : info?.candidates.find(candidate => candidate.id === rootId)
  const touched = useRef(new Set<IntakeField>())
  function editFields(next: IntakeValues) {
    for (const key of Object.keys(values) as IntakeField[]) {
      if (values[key] !== next[key]) touched.current.add(key)
    }
    setValues(next)
  }
  function selectRoot(id: string | null | undefined) {
    const previous = selectedCandidate?.values ?? empty
    const selected = info?.candidates.find(candidate => candidate.id === id)
    const next = { ...values }
    for (const key of ['coreQuestion', 'goal', 'subject'] as const) {
      if (!touched.current.has(key) && (!next[key] || next[key] === previous[key])) next[key] = selected?.values?.[key] ?? ''
    }
    choose(id); trigger(''); setValues(next)
  }
  const [triggerId, trigger] = useState('')
  const [card, setCard] = useState(editor.mode === 'root' || initial?.stage === 'review')
  const [step, setStep] = useState<'main' | 'catalog' | 'preview' | 'browse' | 'abandon'>('main')
  const [preview, setPreview] = useState<PreviewProps>()
  const [picker, setPicker] = useState<FolderPick>()
  const [receipt, setReceipt] = useState<Receipt>()
  const [foldersSaved, setFoldersSaved] = useState(false)
  const [pollError, setPollError] = useState('')
  const [poll, setPoll] = useState(0)
  const requestKeys = useRef(new Map<string, string>())
  const foldersOnly = editor.mode === 'folders'
  const isNew = editor.mode === 'create' || !!draft?.isNew
  const running = isRunning(draft?.stage)
  const run = draft?.run
  const folders = selection.filter(item => item.kind === 'folder')
  const sessions = selection.filter(item => item.kind === 'session')
  const hasSources = selection.length > 0
  const ids = selection.map(item => item.id)
  const scopeChanged = selection.length !== (draft?.sources.length ?? 0)
    || selection.some((item, i) => item.id !== draft?.sources[i]?.id || item.revision !== draft?.sources[i]?.revision || item.ticket !== draft?.sources[i]?.ticket)
    || JSON.stringify(excluded) !== JSON.stringify(draft?.excluded ?? [])
  const stale = draft?.stage === 'stale' || (!!draft?.suggestions && scopeChanged)
  const revoked = sessions.length > 0 && caps?.consent === false
  const [manual, setManual] = useState(false)
  const needsRoot = !!info && !info.root && info.candidates.length > 0 && rootId === undefined
  const named = !!values.title.trim()
  const canOrganize = !!caps?.model && caps.enabled && caps.reason !== 'AGENT_UNAVAILABLE'
    && (caps.consent || !sessions.length) && selection.some(item => item.readable)
  const busy = action.busy
  const ready = named && !busy
  const back = () => { setStep('main'); action.setError('') }
  const showPreview = (props: PreviewProps) => { setPreview(props); setStep('preview') }

  useEffect(() => {
    if (!running || !draft || busy) return
    const ctl = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    async function read(current: IntakeDraft) {
      try {
        const next = await request<IntakeDraft>(draftPath(current.id), undefined, ctl.signal)
        ctl.signal.throwIfAborted()
        if (next.id !== current.id || next.topicId !== current.topicId || next.run?.id !== current.run?.id || next.revision < current.revision) {
          setPollError('此轮整理已变更，请关闭后重新打开。'); return
        }
        setPollError('')
        if (isRunning(next.stage) && next.revision === current.revision) {
          timer = setTimeout(() => void read(next), 1500)
          return
        }
        setDraft(next)
        if (next.stage === 'review') { setValues(prefill(next)); setCard(true) }
      } catch (error) {
        if (!ctl.signal.aborted) setPollError(message(error))
      }
    }
    timer = setTimeout(() => void read(draft), 1100)
    return () => { ctl.abort(); clearTimeout(timer) }
  }, [draft, running, poll, busy])

  function keyFor(kind: string, body: object) {
    const key = JSON.stringify([kind, body])
    let id = requestKeys.current.get(key)
    if (!id) {
      id = typeof crypto.randomUUID === 'function' ? crypto.randomUUID() :
        Array.from(crypto.getRandomValues(new Uint8Array(16)), value => value.toString(16).padStart(2, '0')).join('')
      requestKeys.current.set(key, id)
    }
    return id
  }
  async function ensure(signal: AbortSignal) {
    if (draft) return draft
    const result = await request<IntakeDraft>('intake/drafts', { title: values.title.trim() }, signal)
    signal.throwIfAborted()
    if (!result.isNew) throw new Error('草稿归属不符。')
    setDraft(result)
    return result
  }
  async function patch(signal: AbortSignal, intent: 'keep' | 'rerun' | 'commit' | 'manual' = 'keep') {
    const rerun = intent === 'rerun'
    const reset = intent === 'manual'
    const current = await ensure(signal)
    // A suggestion that came from superseded materials must not become manual input.
    const retained = { ...values }
    if ((rerun || scopeChanged || reset) && current.suggestions) {
      for (const key of ['coreQuestion', 'goal', 'subject'] as const) {
        if (values[key] !== current.suggestions[key]) continue
        // A saved draft can contain accepted suggestions. Reset to the pre-existing
        // question or an empty field, never relabel model text as a manual change.
        retained[key] = current.values[key] === current.suggestions[key]
          ? (info?.root?.values[key] ?? selectedCandidate?.values[key] ?? '') : current.values[key]
      }
    }
    // Choosing an existing root is independent from a simultaneous title edit.
    // Preserve the reviewed title until commit so a candidate-only PATCH cannot stale the run.
    if (intent === 'commit' && current.suggestions && !scopeChanged && rootId !== savedChoice) retained.title = current.values.title
    const next = await request<IntakeDraft>(draftPath(current.id), {
      expectedRevision: current.revision, values: retained,
      ...(reset ? { sourceIds: [], excluded: [], manualReset: true } : { sourceIds: ids, excluded, ...selectionTickets(selection) }),
      ...(rootId !== undefined && !info?.root ? { rootId } : {}),
      ...(selectedCandidate ? { rootRevision: selectedCandidate.revision } : {}),
    }, signal, 'PATCH')
    signal.throwIfAborted()
    if (next.id !== current.id || next.topicId !== current.topicId) throw new Error('草稿已失效，请重新打开。')
    if (reset && (next.stage !== 'editing' || next.suggestions || Object.keys(next.refs).length || next.sources.length || next.excluded.length)) {
      throw new Error('未能清除旧整理结果，请重新打开草稿后再试。')
    }
    setDraft(next); setSelection(next.sources); setSavedChoice(rootId)
    if (reset) {
      setManual(true); setValues(next.values); setExcluded([]); setPicker(undefined); setPreview(undefined)
      setPollError(''); setCard(true)
      return next
    }
    if (rerun || scopeChanged) setValues(next.values)
    // DSH pins a live event cut on the first selection. Thereafter even its revision must match.
    const changed = next.sources.some(item => !selection.some(old => old.id === item.id && old.kind === item.kind && old.source === item.source &&
      (old.revision === item.revision || (item.source === 'dsh' && !current.sources.some(entry => entry.id === item.id)
        && old.updatedAt === item.updatedAt && old.title === item.title))))
    if (next.sources.length !== selection.length || changed) {
      throw new Error('来源已变化，请重新核对本次范围。')
    }
    return next
  }
  function pick(token?: string, confirm?: boolean) {
    void action.run(async signal => {
      const current = await ensure(signal)
      const choice = await request<FolderPick>(`${draftPath(current.id)}/folders/pick`, { token, confirm }, signal)
      signal.throwIfAborted()
      if (choice.folder) {
        const folder = choice.folder
        back()
        if (ids.includes(folder.id)) {
          const prior = selection.find(item => item.id === folder.id)
          if (prior?.readable && prior.revision === folder.revision) throw new Error('此文件夹已选择。')
          setSelection(selection.map(item => item.id === folder.id ? folder : item))
        } else setSelection([...selection, folder])
      } else if (choice.kind === 'browse') { setPicker(choice); setStep('browse') }
      else back()
    })
  }
  function organize() {
    if (!canOrganize || !caps?.model || !ready) return
    const model = caps.model
    void action.run(async signal => {
      const current = await patch(signal, 'rerun')
      const requestId = keyFor('organize', { model, revision: current.revision })
      const start = request<IntakeDraft>(`${draftPath(current.id)}/organize`, { requestId, expectedRevision: current.revision, model }, signal)
      // A dropped reply can follow a durable start. Re-read the owner-scoped record;
      // never re-submit a model operation implicitly.
      const result = await start.catch(async error => {
        signal.throwIfAborted()
        capabilities.reload()
        const recovered = await request<IntakeDraft>(draftPath(current.id), undefined, signal).catch(() => null)
        if (!recovered?.run || recovered.run.id === current.run?.id || recovered.revision <= current.revision) throw error
        return recovered
      })
      signal.throwIfAborted()
      if (result.id !== current.id || (current.topicId && result.topicId !== current.topicId)) throw new Error('整理返回的草稿不符。')
      setManual(false); setDraft(result); setPollError('')
      if (result.stage === 'review') { setCard(true); setValues(prefill(result)) }
    })
  }
  function stop() {
    if (!run) return
    void action.run(async signal => {
      const result = await request<IntakeDraft>(`intake/runs/${encodeURIComponent(run.id)}/cancel`, {}, signal)
      signal.throwIfAborted()
      if (result.id !== draft?.id || result.run?.id !== run.id) throw new Error('整理任务已变更。')
      setManual(false); setDraft(result); setPollError('')
      if (result.stage === 'review') { setCard(true); setValues(prefill(result)) }
    })
  }
  async function discard(signal: AbortSignal) {
    if (draft) await request(draftPath(draft.id), { expectedRevision: draft.revision }, signal, 'DELETE')
    signal.throwIfAborted()
  }
  function exit() {
    if (busy) return
    if (foldersSaved) { close(true); return }
    if (receipt) { props.onNavigate('sessions', receipt.result.topicId); return }
    if (step !== 'main') { back(); return }
    if (running) { close(true); return }
    if (foldersOnly || (!draft?.run && editor.mode !== 'resume' && !scopeChanged &&
        JSON.stringify(values) === JSON.stringify(initial?.values ?? empty))) {
      void action.run(async signal => { await discard(signal); close(false) })
      return
    }
    setStep('abandon')
  }
  function keep() {
    void action.run(async signal => {
      await patch(signal)
      close(true)
    })
  }
  function saveFolders() {
    if (editor.mode !== 'folders' || !listing || !draft) return
    void action.run(async signal => {
      await request(`${topicPath(editor.topicId)}/sources`, { expectedRevision: listing.revision, ids, draftId: draft.id }, signal, 'PATCH')
      signal.throwIfAborted()
      setFoldersSaved(true)
      await discard(signal)
      await props.onRefresh()
      signal.throwIfAborted()
      close(true)
    })
  }
  async function submit(draftId: string, body: CommitBody, signal: AbortSignal) {
    const result = await request<IntakeResult>(`${draftPath(draftId)}/commit`, body, signal)
    signal.throwIfAborted()
    if (!result.topicId || (draft?.topicId && result.topicId !== draft.topicId)) throw new Error('返回的课题不符，请重新打开课题列表。')
    setReceipt({ draftId, body, result })
    await props.onRefresh()
    signal.throwIfAborted()
    if (body.startChat) {
      if (result.sessionReady && result.sessionId) await props.onChat(result.topicId, result.sessionId, signal)
    } else if (isNew) props.onNavigate('sessions', result.topicId)
    else close(true)
  }
  function commit(confirmQuestion: boolean) {
    if (!ready || (confirmQuestion && (needsRoot || stale))) return
    void action.run(async signal => {
      const current = scopeChanged || (rootId !== undefined && rootId !== savedChoice)
        ? await patch(signal, 'commit') : await ensure(signal)
      const changedQuestion = values.coreQuestion.trim() !== (info?.root?.values ?? selectedCandidate?.values)?.coreQuestion
      const body = { expectedRevision: current.revision, values, confirmQuestion, startChat: isNew && confirmQuestion,
        ...(triggerId && confirmQuestion && rootId && changedQuestion ? { triggerObjectId: triggerId } : {}) }
      await submit(current.id, { ...body, requestId: keyFor('commit', body) }, signal)
    })
  }
  function remove(id: string) {
    setSelection(selection.filter(item => item.id !== id))
    action.setError('')
  }
  function sourcePreview(source: SourceRef) {
    if (draft && (source.kind === 'folder' || (!source.ticket && draft.sources.some(item => item.id === source.id)))) {
      showPreview({ route: `${draftPath(draft.id)}/preview`, source })
    } else showPreview({ route: 'source-catalog/preview', source })
  }
  const manualReset = (stale || revoked) && <div className="wi-line wi-box">
    <span className="wi-grow">放弃本次选材、建议和引用，保留手填内容。已关联的原件不变。</span>
    <Button variant="outline" size="sm" disabled={busy} onClick={() => action.run(async signal => { await patch(signal, 'manual') })}>改为手填</Button>
  </div>
  const runInfo = !manual && run && <div className="wi-stack wi-box" role="status">
    <strong>{stageText[draft.stage]} · {run.model.provider} / {run.model.model}</strong>
    <p>已读 {run.count} 个片段 · 跳过 {run.skipped} 项</p>
    {run.reason && <p>{explanation(run.reason, '请核对来源和模型后重试。')}</p>}
  </div>
  let title = draftTitle(editor)
  let description = isNew ? '填写课题名称，可选只读来源。不会复制原对话或移动文件。' : '仅处理本次所选资料，不会自动修改已确认的问题。'
  let content: ReactNode
  let footer: ReactNode
  if (foldersSaved) {
    title = '源文件夹已保存'
    description = '正式关联已更新。'
    content = !busy && <p>刷新或清理草稿未完成，无需重复保存。</p>
    footer = <Button disabled={busy} onClick={exit}>返回</Button>
  } else if (receipt) {
    const { result, body, draftId } = receipt
    title = '课题已保存'
    description = body.startChat && !result.sessionReady ? '小准会话尚未就绪。重试不会重复创建课题。' : '课题与来源已保存。'
    content = result.reason && <p>{explanation(result.reason, '无法打开会话。')}</p>
    footer = <>
      <Button variant="ghost" disabled={busy} onClick={exit}>查看课题会话</Button>
      {body.startChat && <Button disabled={busy} onClick={() => action.run(signal => result.sessionReady && result.sessionId
        ? props.onChat(result.topicId, result.sessionId, signal) : submit(draftId, body, signal))}>重试打开会话</Button>}
    </>
  } else if (step === 'abandon') {
    title = '保留这份草稿？'
    description = '可从全部课题继续整理。放弃只删除本次草稿，不会移除已生效的关联。'
    content = <p>{values.title || '未命名课题'} · {selection.length} 个来源</p>
    footer = <><Button variant="ghost" disabled={busy} onClick={back}>返回编辑</Button>
      <Button variant="outline" disabled={busy} onClick={() => action.run(async signal => { await discard(signal); close(true) })}>放弃草稿</Button>
      <Button disabled={busy} onClick={keep}>保留草稿</Button></>
  } else if (step === 'catalog') {
    title = '关联已有会话'
    description = ''
    content = <CatalogPicker title={values.title} linked={selection} disabled={busy} cancel={back} label="加入选择"
      onConsent={capabilities.reload} confirm={items => { setSelection([...selection, ...items]); back() }} />
  } else if (step === 'preview' && preview) {
    title = preview.source.title
    description = preview.citation?.label || '原文只读。预览不会发送给模型。'
    content = <Preview {...preview} {...(!foldersOnly && !preview.citation ? { excluded, onExclude: setExcluded } : {})} />
    footer = <Button variant="outline" onClick={back}><ArrowLeft />返回</Button>
  } else if (step === 'browse' && picker) {
    title = '选择源文件夹'
    description = '浏览 DSH 宿主所在电脑。目录选择超过 5 分钟，请重新打开。'
    content = <>
      <div className="wi-line">{picker.crumbs?.map(item => <Button key={item.token} size="xs" variant="ghost" disabled={busy} onClick={() => pick(item.token)}>{item.name}</Button>)}</div>
      <strong>{picker.current?.name}</strong>
      {picker.entries?.map(item => <Button key={item.token} className="wi-file" variant="ghost" disabled={busy} onClick={() => pick(item.token)}>
        <Folder />{item.name}<ChevronRight className="wi-push" /></Button>)}
      {picker.truncated && <p>目录过多，仅列出部分子目录。</p>}
    </>
    footer = <><Button variant="ghost" disabled={busy} onClick={back}>取消</Button>
      <Button disabled={busy || !picker.current} onClick={() => pick(picker.current?.token, true)}>选择此文件夹</Button></>
  } else if (running) {
    title = '整理中'
    description = '稍后可从全部课题继续查看。停止不能撤回已发送给模型的片段。'
    content = <>
      <ol className="wi-line">{(['queued', 'reading', 'organizing'] as const).map(stage => <li key={stage} aria-current={draft?.stage === stage ? 'step' : undefined}>{stageText[stage]}</li>)}</ol>
      {runInfo}<Notice error={pollError} retry={() => setPoll(n => n + 1)} />
    </>
    footer = <><Button variant="ghost" disabled={busy} onClick={stop}>停止整理</Button><Button disabled={busy} onClick={exit}>稍后回来</Button></>
  } else if (card && draft) {
    title = '核对问题卡'
    description = '确认后才写入课题。未核实的字段可以留空。'
    content = <>
      {runInfo}
      {revoked && <p role="alert">历史读取许可未开启。可返回选材重新授权，或改为手填。</p>}
      {stale && <p role="alert">来源范围已变更，旧建议已过期。可重新整理或改为手填。</p>}
      {manualReset}
      <QuestionFields draft={draft} values={values} change={editFields} sources={draft.sources} info={info} stale={stale || revoked} manual={manual}
        rootId={rootId} choose={selectRoot} triggerId={triggerId} trigger={trigger}
        open={(source, citation) => showPreview({ route: `${draftPath(draft.id)}/preview`, source, citation })} />
    </>
    footer = <><Button size="sm" variant="ghost" disabled={busy} onClick={() => setCard(false)}>返回选材</Button>
      <Button size="sm" variant="outline" disabled={busy} onClick={keep}>保留草稿</Button>
      <Button disabled={!ready || needsRoot || stale || revoked} onClick={() => commit(true)}>{isNew ? '确认并开始' : '确认更新'}</Button></>
  } else {
    if (foldersOnly) description = `管理「${values.title}」的只读目录。移除关联不会删除文件。`
    content = <>
      {!foldersOnly && <label className="wi-field">课题名称<Input aria-label="课题名称" required autoComplete="off" maxLength={120}
        placeholder="课题名称" value={values.title} onChange={event => setValues({ ...values, title: event.target.value })} /></label>}
      {runInfo}
      {!isNew && !foldersOnly && <p>这里移除的来源仅排除在本次整理之外。要解除关联，请回到会话库。</p>}
      <Notice error={capabilities.error} retry={capabilities.reload} />
      {capabilities.loading && <p role="status">正在检查来源与模型…</p>}
      {caps?.degraded && <p role="status">{explanation(caps.reason, '部分来源或模型不可用。')}</p>}
      <section className="wi-stack">
        <strong>源文件夹</strong>
        {folders.map((item, index) => <div key={item.id} className="wi-line wi-source">
          <Folder size={16} /><span className="wi-grow">{item.title}{folders.filter(other => other.title === item.title).length > 1 ? ` · 目录 ${index + 1}` : ''}
            {!item.readable && <small>{explanation(item.reason, '请重新选择目录')}</small>}</span>
          <Button size="xs" variant="ghost" disabled={!item.readable} onClick={() => sourcePreview(item)}>文件清单</Button>
          <Button variant="ghost" size="icon-xs" aria-label={`移除文件夹 ${item.title}`} onClick={() => remove(item.id)}><X /></Button>
        </div>)}
        {caps?.enabled && caps.picker ? <Button className="wi-add" variant="outline" disabled={busy} onClick={() => pick()}>
          <FolderPlus /><span>添加源文件夹<small>在 DSH 宿主所在电脑选择，可添加多个目录。</small></span>
        </Button> : caps && <p>宿主暂不支持选目录，可稍后再添加。</p>}
      </section>
      {!foldersOnly && <>
        <section className="wi-stack">
          {sessions.map(item => <div className="wi-selected" key={item.id}>
            <SessionRow session={archiveRow(item)} />
            <div className="wi-line">{!item.readable && <small>{explanation(item.reason, '不可读')}</small>}
              <Button size="xs" variant="ghost" disabled={!item.readable || revoked} onClick={() => sourcePreview(item)}>原文</Button>
              <Button size="xs" variant="ghost" onClick={() => remove(item.id)}>移除</Button></div>
          </div>)}
          {caps?.enabled && <Button className="wi-add" variant="outline" disabled={busy} onClick={() => setStep('catalog')}>
            <MessageSquare /><span>关联已有会话<small>只读查看历史，不续接、不执行原来的指令。</small></span>
          </Button>}
        </section>
        {hasSources && <section className="wi-stack wi-box">
          <strong>本次范围：{sessions.length} 个会话、{folders.length} 个目录</strong>
          <p>可读 {selection.filter(item => item.readable).length} 项 · 已排除 {excluded.length} 个文件。目录仅处理可读文件的有限片段。</p>
          {selection.length > 32 && <p role="status">本次最多处理前 32 个来源。请移除部分来源，或分批整理。</p>}
          {scopeChanged && <small>新选择临时有效，超过 15 分钟请重新选择。</small>}
          {canOrganize && caps?.model ? <p>点击整理即同意将所选片段交给 {caps.model.provider} / {caps.model.model}，最多 96 个片段、32,000 字符。可能发送至远端，宿主可能保留上下文。停止无法撤回已发送内容。</p> :
            <p>{!caps?.model ? '整理模型未就绪。' : caps.reason === 'AGENT_UNAVAILABLE' ? '整理智能体未就绪。' : sessions.length && !caps.consent ? '请先授权读取会话。' : '没有可整理的来源。'}可手填问题卡或仅保存关联。</p>}
        </section>}
        {stale && <p role="alert">选材已变更，旧建议已过期。可重新整理或改为手填。</p>}
        {manualReset}
        <Button className="wi-back" size="sm" variant="link" disabled={!ready} onClick={() => action.run(async signal => {
          await ensure(signal); setCard(true)
        })}>{draft?.stage === 'review' ? '返回问题卡' : '手填问题卡'}</Button>
      </>}
    </>
    footer = <>
      <Button variant="ghost" disabled={busy} onClick={exit}>取消</Button>
      {foldersOnly ? <Button disabled={busy} onClick={saveFolders}>保存更改</Button> : <>
        <Button variant={hasSources && canOrganize ? 'outline' : 'default'} disabled={!ready} onClick={() => commit(false)}>
          {isNew ? hasSources ? '仅创建并关联' : '创建课题' : '仅保存关联'}
        </Button>
        {hasSources && canOrganize && <Button disabled={!ready} onClick={organize}>{run ? '重新整理' : '整理'}</Button>}
      </>}
    </>
  }
  return <Panel title={title} description={description} wide={step === 'catalog' || step === 'preview'} close={exit} busy={busy} footer={footer}>
    <div className="wi-stack" inert={busy} aria-busy={busy}>{content}</div>
    {busy && <p role="status">正在处理…</p>}
    <Notice error={action.error} />
  </Panel>
}
