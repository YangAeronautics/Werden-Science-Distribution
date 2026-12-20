import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type {
  ExperimentReportResult, ObjectDecisionReceipt, ObjectDetail, ReportCandidate, ReportGroupInput, ReportRefInput,
} from '@werden-science/dsh-contracts'
import { Alert, AlertDescription } from '../registry/ui/alert.tsx'
import { Button } from '../registry/ui/button.tsx'
import { Input } from '../registry/ui/input.tsx'
import { Item, ItemActions, ItemContent, ItemGroup, ItemTitle } from '../registry/ui/item.tsx'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../registry/ui/select.tsx'
import { Textarea } from '../registry/ui/textarea.tsx'
import { changesMeaning, currentGroup, editAllowed, groupInput, hasChanges, moveGroup, reference, sameSource } from './report-layout.ts'

export type SaveReport = (groups: readonly ReportGroupInput[], signal: AbortSignal) => Promise<ExperimentReportResult>

const noun = { figure: '图', resultTable: '表', claim: '主张' }
function selectCandidate(label: string, choices: readonly ReportCandidate[], pick: (candidate: ReportCandidate) => void) {
  if (!choices.length) return null
  return <Select value="" onValueChange={value => {
    const candidate = choices.find(c => c.sha256 === value)
    if (candidate) pick(candidate)
  }}>
    <SelectTrigger aria-label={label} size="sm" className="max-w-full"><SelectValue placeholder={label} /></SelectTrigger>
    <SelectContent>{choices.map(c => <SelectItem key={c.sha256} value={c.sha256} className="max-w-72 wrap-anywhere">
      {noun[c.kind]} · {c.title} · {c.itemId}
    </SelectItem>)}</SelectContent>
  </Select>
}

/** Editing is held in the current SnapshotReading, not global state or a conversation draft.
 * A conflict must not discard the local comparison or resubmit it under a fresh revision. */
const statusText = {
  applied: '编排已写入，请重读报告。', declined: '建议已拒绝，原报告未更改。', expired: '建议已过期。',
  failed: '建议未能写入。', conflict: '来源或修订已变化，请重读后核对。', unknown: '结果未确认，请重读后核对。',
  pending: '等待在对话中确认。', accepted: '研究者已确认，等待执行。', applying: '已确认，正在写入。',
}

export function useReportEditor(detail: ObjectDetail, save?: SaveReport, reload?: () => void,
  receipts?: readonly ObjectDecisionReceipt[]): ReactNode {
  const [groups, setGroups] = useState<readonly ReportGroupInput[]>()
  const [state, setState] = useState<'idle' | 'saving' | 'pending' | 'conflict' | 'unconfirmed' | 'applied'>('idle')
  const [message, setMessage] = useState('')
  const [submittedId, setSubmittedId] = useState<string>()
  const focus = useRef<string | undefined>(undefined)
  const headingInputs = useRef(new Map<string, HTMLInputElement>())
  useLayoutEffect(() => {
    if (focus.current) headingInputs.current.get(focus.current)?.focus()
    focus.current = undefined
  }, [groups])
  const pending = useRef<AbortController | null>(null)
  useEffect(() => () => { pending.current?.abort(); pending.current = null }, [])
  const report = detail.report
  if (detail.kind !== 'experiment' || detail.source !== 'draft' || detail.role !== 'primary' ||
    !report || !save || !editAllowed(report)) return null
  const relevant = receipts?.filter(r => r.objectId === detail.objectId && r.topicId === detail.topicId)
  const unresolved = relevant?.find(r => ['pending', 'accepted', 'applying'].includes(r.status))
  const receipt = unresolved ?? relevant?.find(r => r.id === submittedId)
  if (receipt || state === 'pending') return <>
    <Alert role="status"><AlertDescription>{receipt ? (receipt.reason || statusText[receipt.status]) :
      '建议已登记，等待在对话中确认。原报告未更改。'}</AlertDescription></Alert>
    {reload && <Button className="self-start" type="button" variant="outline" size="sm" onClick={reload}>重新读取报告</Button>}
  </>
  const locked = state !== 'idle'
  const notice = message && <Alert role="status"><AlertDescription>{message}</AlertDescription></Alert>
  if (!groups) return <>
    {notice}
    {!locked && <Button className="self-start" type="button" variant="outline" size="sm"
      onClick={() => setGroups(report.groups.map(groupInput))}>调整编排</Button>}
  </>
  const changed = hasChanges(groups, report.groups)
  const proposal = changesMeaning(groups, report.groups)
  const refCount = groups.reduce((sum, g) => sum + g.refs.length, 0)
  const valid = groups.every(g => !!g.heading.trim() && g.refs.length > 0 && g.refs.length <= 8) && refCount <= 48
  const replace = (changed: ReportGroupInput) => setGroups(groups.map(g => g.id === changed.id ? changed : g))
  const applyRefs = (g: ReportGroupInput, refs: readonly ReportRefInput[]) => {
    const fresh = currentGroup(refs, report.candidates)
    if (fresh) replace({ ...g, refs: fresh })
  }
  async function submit() {
    if (!groups || !save || pending.current || !valid || !changed || locked) return
    const ac = new AbortController()
    pending.current = ac
    setState('saving')
    setMessage('正在提交本次编排…')
    try {
      const result = await save(groups.map(groupInput), ac.signal)
      ac.signal.throwIfAborted()
      setGroups(undefined)
      setSubmittedId(result.decisionId)
      setState(result.status)
      setMessage(result.status === 'applied' ? '编排已保存，正在重读报告。' : '')
    } catch (error) {
      if (ac.signal.aborted) return
      const conflict = (error as { status?: number } | null)?.status === 409
      setState(conflict ? 'conflict' : 'unconfirmed')
      setMessage(conflict ? '来源或修订已变化，未覆盖新稿。以下保留本地差异。' :
        `未能确认写入结果，请重读后核对。${error instanceof Error ? error.message : ''}`)
    } finally {
      if (!ac.signal.aborted) pending.current = null
    }
  }
  return <>
    <ItemTitle role="heading" aria-level={3}>调整编排</ItemTitle>
    <span className="text-sm text-muted-foreground">仅修改本报告。调序可直接保存，文字和来源变更须在对话中确认。</span>
    {notice}
    <ItemGroup className="divide-y">{groups.map((group, index) => {
      const old = report.groups.find(g => g.id === group.id)
      const title = group.heading || `第 ${index + 1} 组`
      const candidates = report.candidates.filter(c => !group.refs.some(ref => sameSource(ref, c)))
      const refresh = currentGroup(group.refs, report.candidates)
      return <Item key={group.id} size="sm" className="min-w-0 px-0">
        <ItemContent className="min-w-0 gap-2">
          <ItemActions className="flex-wrap">
            <ItemTitle>第 {index + 1} 组</ItemTitle>
            {!locked && index > 0 && <Button type="button" size="xs" variant="outline" aria-label={`上移 ${title}`}
              onClick={() => { focus.current = group.id; setGroups(moveGroup(groups, index, -1)) }}>上移</Button>}
            {!locked && index < groups.length - 1 && <Button type="button" size="xs" variant="outline" aria-label={`下移 ${title}`}
              onClick={() => { focus.current = group.id; setGroups(moveGroup(groups, index, 1)) }}>下移</Button>}
            {!locked && !old && <Button type="button" size="xs" variant="ghost" onClick={() => setGroups(groups.filter(g => g !== group))}>撤销新增</Button>}
          </ItemActions>
          <label className="text-sm">发现标题<Input value={group.heading} readOnly={locked} maxLength={160}
            ref={input => { if (input) headingInputs.current.set(group.id, input); else headingInputs.current.delete(group.id) }}
            onChange={e => replace({ ...group, heading: e.target.value })} /></label>
          {group.refs.map((ref, i) => {
            const original = old?.refs.find(r => sameSource(r, ref))
            const current = report.candidates.find(r => sameSource(r, ref))
            const prior = original?.sha256 === ref.sha256 ? original : current
            const others = group.refs.filter(r => r !== ref)
            return <ItemActions key={`${ref.kind}:${ref.objectId}:${ref.itemId}`} className="min-w-0 flex-wrap">
              <span>{noun[ref.kind]} · {prior?.title || ref.itemId}</span>
              {!locked && currentGroup(others, report.candidates) && <>
                {selectCandidate(`替换来源 ${i + 1}`, candidates, candidate => applyRefs(group, group.refs.map(r => r === ref ? candidate : r)))}
                {!!others.length && <Button type="button" variant="ghost" size="xs" onClick={() => applyRefs(group, others)}>移除此引用</Button>}
              </>}
            </ItemActions>
          })}
          {!locked && refresh && group.refs.length < 8 && refCount < 48 &&
            selectCandidate('添加引用', candidates, c => applyRefs(group, [...group.refs, c]))}
          {!locked && old?.changed && refresh?.some((ref, i) => ref.sha256 !== group.refs[i]?.sha256) &&
            <Button type="button" variant="outline" size="sm" onClick={() => replace({ ...group, refs: refresh })}>整组采用最新来源</Button>}
          <label className="text-sm">本报告图注<Textarea maxLength={1200} value={group.captionOverride ?? ''} readOnly={locked}
            placeholder="留空沿用引用版图注" onChange={e => replace({ ...group, captionOverride: e.target.value })} /></label>
          <label className="text-sm">解读<Textarea maxLength={2400} value={group.interpretation ?? ''} readOnly={locked}
            onChange={e => replace({ ...group, interpretation: e.target.value })} /></label>
          {old && JSON.stringify(groupInput(old)) !== JSON.stringify(groupInput(group)) && <>
            <span className="text-xs text-muted-foreground whitespace-pre-wrap">原稿：{[old.heading, old.captionOverride, old.interpretation].filter(Boolean).join('\n')}</span>
            <span className="text-xs text-muted-foreground">原来源：{old.refs.map(r => `${r.title} · ${r.sha256}`).join('、')}</span>
            <span className="text-xs text-muted-foreground">拟用来源：{group.refs.map(r => `${r.itemId} · ${r.sha256}`).join('、')}</span>
          </>}
        </ItemContent>
      </Item>
    })}</ItemGroup>
    <ItemActions className="flex-wrap">
      {!locked && groups.length < 32 && refCount < 48 && selectCandidate('新增发现组', report.candidates,
        c => setGroups([...groups, { id: crypto.randomUUID(), heading: c.title.slice(0, 160), refs: [reference(c)] }]))}
      {!locked && changed && <Button type="button" size="sm" disabled={!valid} onClick={() => void submit()}>
        {proposal ? '提交编排建议' : '保存顺序'}
      </Button>}
      {!locked && <Button type="button" size="sm" variant="ghost" onClick={() => setGroups(undefined)}>取消编排</Button>}
      {(state === 'conflict' || state === 'unconfirmed') && reload && <Button type="button" size="sm" variant="outline"
        onClick={() => { setGroups(undefined); reload() }}>放弃本地差异并重读</Button>}
    </ItemActions>
  </>
}
