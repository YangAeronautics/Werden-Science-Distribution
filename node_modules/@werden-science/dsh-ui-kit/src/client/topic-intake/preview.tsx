import { useMemo, useRef, useState } from 'react'
import { ArrowLeft, FileText } from 'lucide-react'
import type { IntakeCitation, IntakeFile, IntakePreview, SourceRef } from '@werden-science/dsh-contracts'
import { SessionTranscript } from '../registry/blocks/session/session-transcript.tsx'
import { Button } from '../registry/ui/button.tsx'
import { explanation, Notice, useRead } from './shared.tsx'

export interface PreviewProps {
  route: string
  source: SourceRef
  citation?: IntakeCitation | undefined
  excluded?: string[] | undefined
  onExclude?: ((excluded: string[]) => void) | undefined
  /** `rail` turns a session into a continuous reader with a turn index instead of tabs + pager. */
  layout?: 'tabs' | 'rail'
}

/** A transcript is untrusted data, not a Markdown instruction or remote resource. */
function literal(text: string) {
  return text.replace(/[!-/:-@[-`{-~]/g, '\\$&').replaceAll('\n', '  \n')
}

export function Preview(props: PreviewProps) {
  const { source, citation } = props
  const [file, setFile] = useState<IntakeFile>()
  if (!source.readable) return <p role="status">{explanation(source.reason, '来源不可读，请重新授权。')}</p>
  if (citation && citation.sourceId !== source.id) return <p role="alert">无法核实出处。</p>
  return <div className="wi-stack wi-preview">
    {file && <Button variant="ghost" size="sm" className="wi-back" onClick={() => setFile(undefined)}><ArrowLeft />返回文件清单</Button>}
    <div className="wi-stack" hidden={!!file}>
      <PreviewPage key={JSON.stringify([source.id, source.revision, citation?.id])} {...props} file={undefined} openFile={setFile} />
    </div>
    {file && <PreviewPage key={file.id} {...props} file={file} openFile={setFile} />}
  </div>
}

/** Every turn stays on one scroll surface; the index jumps within it rather than swapping pages. */
function SessionReader({ source, fragments }: { source: SourceRef; fragments: IntakePreview['fragments'] }) {
  const body = useRef<HTMLDivElement>(null)
  const turns = useMemo(() => {
    const rows: { id: string; label: string; parts: typeof fragments }[] = []
    for (const part of fragments) {
      const id = part.turnId ?? part.id
      const current = rows.at(-1)
      if (current && current.id === id) current.parts.push(part)
      else rows.push({ id, label: part.turnId ? `第 ${part.turnId} 回合` : part.label, parts: [part] })
    }
    return rows
  }, [fragments])
  const [activeId, setActiveId] = useState(turns[0]?.id ?? '')
  const jump = (id: string) => {
    setActiveId(id)
    const target = body.current?.querySelector<HTMLElement>(`[data-turn="${id.replace(/["\\]/g, '\\$&')}"]`)
    // jsdom has no layout, so scrolling is optional rather than part of selecting a turn.
    if (typeof target?.scrollIntoView === 'function') target.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }
  return <div className="wi-reader">
    <nav className="wi-reader-rail" aria-label="回合">
      {turns.map(turn => <button type="button" key={turn.id} className="wi-reader-tab"
        data-on={activeId === turn.id || undefined} aria-label={turn.label} aria-current={activeId === turn.id ? 'true' : undefined}
        onClick={() => jump(turn.id)}>{turn.label}</button>)}
    </nav>
    <div className="wi-reader-body" ref={body}>
      {turns.map(turn => <section className="wi-reader-turn" key={turn.id} data-turn={turn.id}>
        <header>{turn.label}</header>
        {turn.parts.map(part => <article className="wi-reader-msg" key={part.id} data-role={part.role ?? 'user'}>
          <span className="wi-reader-role">{part.role === 'assistant' ? '助手' : part.role === 'user' ? '用户' : '原文'}</span>
          <pre>{part.text}</pre>
        </article>)}
      </section>)}
      <p className="wi-reader-note">只读原文 · {source.title}</p>
    </div>
  </div>
}

function PreviewPage({ source, route, file, openFile, citation, excluded = [], onExclude, layout = 'tabs' }: PreviewProps & {
  file: IntakeFile | undefined; openFile: (file: IntakeFile) => void
}) {
  const [pages, setPages] = useState<string[]>([])
  const fileId = citation?.fileId ?? file?.id
  const preview = useRead<IntakePreview>(route, {
    sourceId: source.id, fileId, fragmentId: citation?.id, cursor: pages.at(-1),
    ...(route === 'source-catalog/preview' && source.kind === 'session' && source.ticket ? { ticket: source.ticket } : {}),
  })
  const data = preview.data
  if (!data) return preview.error ? <Notice error={preview.error} retry={preview.reload} /> : <p role="status">正在读取原文…</p>
  const fragments = data.fragments.filter(part => part.sourceId === source.id && (!fileId || part.fileId === fileId)
    && (!file || part.revision === file.revision) && (!citation || (part.id === citation.id && part.revision === citation.revision)))
  if (data.fragments.length && !fragments.length) return <p role="alert">原文已变化，无法核实此版本。</p>
  if (citation && !fragments.length) return <p role="alert">{explanation(data.reason, '原文已变化，无法定位到原片段。')}</p>
  const isFolder = source.kind === 'folder' && !fileId
  const files = data.files ?? []
  return <>
    {data.degraded && <p className="wi-subtle-note" role="status">{explanation(data.reason, '部分内容无法读取。')}</p>}
    {isFolder ? <>
      <strong>{source.title} · 文件清单</strong>
      {onExclude && <p className="wi-hint">只整理勾选的可读文件。取消勾选不会改动原文件。</p>}
      {!files.length && <p className="wi-hint">没有可列出的文件。</p>}
      {files.map(item => <div key={item.id} className="wi-line">
        {onExclude && <input type="checkbox" aria-label={`纳入整理 ${item.name}`} checked={item.readable && !excluded.includes(item.id)}
          disabled={!item.readable} onChange={event => onExclude(event.target.checked ? excluded.filter(id => id !== item.id) : [...excluded, item.id])} />}
        <Button className="wi-file" size="sm" variant="ghost" disabled={!item.readable} onClick={() => openFile(item)}><FileText />{item.name}</Button>
        {!item.readable && <small>{explanation(item.reason, '不可读')}</small>}
      </div>)}
    </> : !fragments.length ? <p className="wi-hint">没有可读的原文。</p> : source.kind === 'session' ? (
      layout === 'rail' ? <SessionReader source={source} fragments={fragments} /> :
        <SessionTranscript title={source.title} subtitle={`${source.source} · 只读原文`}
          turns={[...new Map(fragments.map(part => [part.turnId ?? part.id, {
            id: part.turnId ?? part.id, label: part.turnId ? `第 ${part.turnId} 回合` : part.label,
          }])).values()]}
          messages={fragments.map(part => ({ id: part.id, turnId: part.turnId ?? part.id, role: part.role ?? 'user',
            authorLabel: part.role === 'assistant' ? '助手' : part.role === 'user' ? '用户' : '原文',
            at: part.label, parts: [{ type: 'text', markdown: literal(part.text) }] }))} />
    ) :
      <article className="wi-stack wi-box"><strong>{file?.name || source.title}</strong>
        {fragments.map(part => <div key={part.id}><small>{part.label}</small><pre>{part.text}</pre></div>)}
      </article>}
    {!citation && layout === 'tabs' && (pages.length > 0 || data.next) && <div className="wi-line">
      <Button variant="outline" size="sm" disabled={!pages.length} onClick={() => setPages(pages.slice(0, -1))}>上一页</Button>
      <span>第 {pages.length + 1} 页</span>
      <Button variant="outline" size="sm" disabled={!data.next} onClick={() => { if (data.next) setPages([...pages, data.next]) }}>下一页</Button>
    </div>}
    {!citation && layout === 'rail' && data.next && <Button variant="outline" size="sm" className="wi-reader-more"
      onClick={() => { if (data.next) setPages([...pages, data.next]) }}>继续读取更多回合</Button>}
  </>
}
