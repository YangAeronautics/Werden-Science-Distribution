import type { IntakeCitation, IntakeDraft, IntakeField, IntakeValues, SourceRef } from '@werden-science/dsh-contracts'
import { Button } from '../registry/ui/button.tsx'
import { Input } from '../registry/ui/input.tsx'
import { Textarea } from '../registry/ui/textarea.tsx'
import type { RootInfo } from './shared.tsx'

const labels: Record<IntakeField, string> = { title: '课题名称', coreQuestion: '核心问题', goal: '研究目标', subject: '研究对象' }
const fields = Object.keys(labels) as IntakeField[]

export function QuestionFields({ draft, values, change, info, sources, stale, manual, open, choose, rootId, triggerId, trigger }: {
  draft: IntakeDraft; values: IntakeValues; change: (values: IntakeValues) => void; info: RootInfo | undefined
  sources: SourceRef[]; stale: boolean; manual: boolean; open: (source: SourceRef, citation: IntakeCitation) => void
  choose: (id: string | null | undefined) => void; rootId: string | null | undefined; triggerId: string; trigger: (id: string) => void
}) {
  const root = info?.root
  const suggestions = stale || manual ? undefined : draft.suggestions
  const selectedCandidate = info?.candidates.find(item => item.id === rootId)
  const original = root?.values ?? selectedCandidate?.values
  const sourceLabel = (ref: IntakeCitation) => {
    const source = sources.find(item => item.id === ref.sourceId)
    return source ? <Button className="wi-file" key={ref.id} variant="link" size="xs" onClick={() => open(source, ref)}>查看原文 · {ref.label}</Button> :
      <small key={ref.id}>{draft.run ? '本次未选，无法查看' : '已解除关联，无法查看'} · {ref.label}</small>
  }
  const showTriggers = !!rootId && values.coreQuestion.trim() !== (original?.coreQuestion ?? '')
  return <div className="wi-stack wi-fields">
    {info && !root && info.candidates.length > 0 && <label className="wi-field">指定根问题
      <select value={rootId === null ? ':new' : rootId ?? ''} onChange={event => {
        const id = event.target.value
        choose(id === ':new' ? null : id || undefined)
      }}>
        <option value="">请选择已有问题，或明确新建</option>
        {info.candidates.map(item => <option value={item.id} key={item.id}>{item.title}</option>)}
        <option value=":new">新建根问题</option>
      </select>
    </label>}
    {selectedCandidate?.values && !root && <details><summary>已选择「{selectedCandidate.title}」 · 修订 {selectedCandidate.revision}</summary>
      {fields.map(key => <p key={key}>{labels[key]}：{selectedCandidate.values[key] || '未填写'}</p>)}
    </details>}
    {root && <details><summary>已确认 · 科学版本 {root.version} · 卡片修订 {root.revision}</summary>
      {root.history.map(entry => <section key={entry.revision} className="wi-box"><strong>修订 {entry.revision} · {new Date(entry.at).toLocaleString('zh-CN')}</strong>
        {fields.map(key => <div key={key}><p>{labels[key]}：{entry.values[key] || '未填写'}</p>{!manual && !stale && entry.refs[key]?.map(sourceLabel)}</div>)}
      </section>)}
    </details>}
    {fields.map(key => {
      const suggestion = suggestions?.[key]
      const refs = manual || stale ? [] : (suggestions || !root ? draft.refs[key] : root.refs[key]) ?? []
      const changed = values[key] !== (suggestion || original?.[key] || draft.values[key]) && values[key] !== original?.[key]
      const input = { value: values[key], 'aria-label': labels[key], onChange: (event: { target: { value: string } }) => change({ ...values, [key]: event.target.value }) }
      return <section key={key} className="wi-stack wi-fieldset">
        <label className="wi-field">{labels[key]}
          {key === 'title' ? <Input {...input} required maxLength={120} autoComplete="off" /> :
            <Textarea {...input} rows={2} maxLength={2000} placeholder="没有依据可以留空" />}
        </label>
        {changed && <small>用户编辑{refs.length ? ' · 原出处仅供参考' : ''}</small>}
        {original && values[key] !== original[key] && <div className="wi-line"><span className="wi-grow">原值：{original[key] || '未填写'}</span>
          <Button size="xs" variant="ghost" onClick={() => change({ ...values, [key]: original[key] })}>恢复原值</Button></div>}
        {suggestion && suggestion !== values[key] && <div className="wi-line wi-box"><span className="wi-grow">建议：{suggestion}</span>
          <Button size="sm" variant="outline" aria-label={`采纳${labels[key]}建议`} onClick={() => change({ ...values, [key]: suggestion })}>采纳</Button></div>}
        {refs.map(sourceLabel)}
      </section>
    })}
    {showTriggers && info && <label className="wi-field">触发问题变更的科研产物
      <select value={triggerId} onChange={event => trigger(event.target.value)}>
        <option value="">未指定</option>
        {info.objects.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
      </select>
      <small>若已有证据关系，修改核心问题需要真实的触发产物。暂时没有时可保留草稿。</small>
    </label>}
    {!values.coreQuestion.trim() && <p>{rootId ? '不能清空已有根问题，请填入核心问题。' : '核心问题留空时只保存待补卡，不会创建问题节点。'}</p>}
  </div>
}
