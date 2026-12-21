import { useRef, useState } from 'react'
import { ArrowLeft, ArrowUpDown, Folder, FolderCog, Plus, Search } from 'lucide-react'
import type { IntakeCapabilities, SessionBinding } from '@werden-science/dsh-contracts'
import { request } from '../hub-http.ts'
import { SessionList } from '../registry/blocks/session/session-list.tsx'
import { Button } from '../registry/ui/button.tsx'
import { Input } from '../registry/ui/input.tsx'
import { PortalContainerProvider } from '../registry/ui/portal-container.tsx'
import { IntakeDialog } from './editor.tsx'
import { TopicLibrary } from './library.tsx'
import {
  Notice, stageText, topicPath, useAction, useRead,
  type Editor, type Locations, type Overview, type Sources, type Topic, type TopicIntakeProps,
} from './shared.tsx'

export type { IntakeScreen, TopicIntakeProps } from './shared.tsx'

const originNames: Record<string, string> = { configured: '自定义配置', legacy: '已有科研仓', host: 'DSH 默认位置', compatibility: '兼容位置' }

export function StorageSection({ topicId, onManage, expanded }: {
  topicId?: string | undefined; onManage: () => void; expanded?: Set<string>
}) {
  const locations = useRead<Locations>('storage/locations')
  const refs = useRead<Sources>(topicId ? `${topicPath(topicId)}/sources` : null)
  const caps = useRead<IntakeCapabilities>('intake/capabilities')
  const change = useAction()
  const [notice, setNotice] = useState('')
  const local = useRef(new Set<string>())
  const details = (id: string) => {
    const state = expanded ?? local.current
    return { open: state.has(id), onToggle: (event: { currentTarget: HTMLDetailsElement }) => {
      if (event.currentTarget.open) state.add(id)
      else state.delete(id)
    } }
  }
  const storage = locations.data
  const folders = refs.data?.items.filter(item => item.kind === 'folder')
  return <section aria-label="工作区与存储" className="wi-stack wi-storage">
    <Notice error={locations.error} retry={locations.reload} />
    {locations.loading && <p role="status">正在读取存储位置…</p>}
    {storage && <>
      <details {...details('workspace')}><summary>工作区文件夹</summary><p>所有课题共用。位置来源：{originNames[storage.origin] ?? storage.origin}</p></details>
      <code>{storage.workspace || '未提供位置'}</code>
      <details {...details('history')}><summary>会话历史</summary><p>由 DSH 管理。关联外部历史不会复制或执行原对话。</p></details>
      <code>{storage.history || '由 DSH 管理，未提供位置'}</code>
      <details {...details('user')}><summary>用户数据</summary><p>保存科研设置、课题关系、问题卡与本地索引。</p></details>
      <code>{storage.user || '未提供位置'}</code>
      {storage.degraded && <p role="status">{storage.reason || '部分路径信息不可用。'}</p>}
    </>}
    <div className="wi-line"><strong>本课题源文件夹</strong>
      {topicId && <Button size="sm" variant="outline" onClick={onManage}><FolderCog />管理</Button>}
    </div>
    {!topicId && <p>选择课题后可管理关联目录。</p>}
    <Notice error={refs.error} retry={refs.reload} />
    {refs.loading && <p role="status">正在读取关联…</p>}
    {folders?.length === 0 && <p>尚未关联源文件夹。</p>}
    {folders?.map(folder => <div className="wi-line" key={folder.id}><Folder size={16} /><span>{folder.title}</span>
      <small>{folder.readable ? '只读' : folder.reason || '无法读取'}</small></div>)}
    <Notice error={caps.error} retry={caps.reload} />
    {caps.data && <div className="wi-line"><strong>本机历史读取</strong>
      <span>{caps.data.consent ? '已允许' : '未允许'}</span>
      {caps.data.consent && <Button variant="ghost" size="sm" disabled={change.busy}
        onClick={() => change.run(async signal => {
          await request('source-catalog/clear', {}, signal)
          signal.throwIfAborted()
          setNotice('已清除临时索引，原件及正式关联不变。')
          caps.reload()
        })}>清除临时索引</Button>}
      {caps.data.consent && <Button variant="outline" size="sm" disabled={change.busy}
        onClick={() => change.run(async signal => {
          await request('source-catalog/consent', { enabled: false }, signal)
          signal.throwIfAborted()
          setNotice('已撤销本机历史读取许可。')
          caps.reload(); refs.reload()
        })}>撤销读取许可</Button>}
    </div>}
    {caps.data?.consent && <p>清除临时索引或撤销许可会使临时选材失效，不删除原件。</p>}
    {notice && <p role="status">{notice}</p>}
    <Notice error={change.error} />
  </section>
}

function Header({ props }: { props: TopicIntakeProps }) {
  return <header className="wi-header wi-line">
    <Button className="wi-push" variant="outline" size="sm" aria-label="返回 DSH" onClick={props.onExit}>返回 DSH 会话</Button>
  </header>
}

function TopicIndex({ props, overview, edit }: { props: TopicIntakeProps; overview: Overview; edit: (editor: Editor) => void }) {
  const [query, setQuery] = useState('')
  const [byName, setByName] = useState(false)
  const [dismissed, dismiss] = useState(false)
  const needle = query.trim().toLowerCase()
  const rows = overview.topics.filter(topic => [topic.title, topic.id, topic.question, ...topic.folderNames]
    .some(text => text.toLowerCase().includes(needle)))
  rows.sort(byName ? (a, b) => a.title.localeCompare(b.title, 'zh-CN') : (a, b) => b.updatedAt - a.updatedAt)
  const drafts = overview.drafts.filter(item => !['discarded', 'committed'].includes(item.stage) && item.values.title.toLowerCase().includes(needle))
  return <section aria-label="全部课题" data-slot="topic-list">
    <div className="wi-heading wi-line"><div><h1>全部课题</h1><p>选择课题进入对话；新建时可导入目录或关联已有会话。</p></div>
      <Button onClick={() => edit({ mode: 'create' })}><Plus />新建课题</Button>
    </div>
    <div className="wi-search"><Search size={16} />
      <Input type="search" aria-label="搜索课题" placeholder="搜索课题名称、问题、目录或 ID" value={query} onChange={e => setQuery(e.target.value)} />
      <Button size="sm" variant="ghost" onClick={() => setByName(!byName)} aria-label={`课题排序：${byName ? '名称' : '最近活动'}`}>
        <ArrowUpDown />{byName ? '名称' : '最近活动'}
      </Button>
    </div>
    <div className="wi-stack wi-topics">
      {drafts.map(item => <div className="wi-line wi-box" key={item.id}>
        <span className="wi-grow">{item.values.title || '未命名课题'} · {stageText[item.stage]}</span>
        <Button variant="outline" size="sm" onClick={() => edit({ mode: 'resume', draft: item })}>继续整理</Button>
      </div>)}
      {rows.map(topic => <div className="wi-topic-row" key={topic.id}>
        <Button className="wi-topic-open" variant="outline" data-recent={topic.id === props.topicId}
          onClick={() => props.onOpenTopic(topic.id)}>
          <strong>{topic.title}{topic.id === props.topicId && <small> · 上次使用</small>}</strong>
          <span>{topic.sessionCount} 个科研会话　·　{topic.objectCount} 个产物　·　{topic.folderNames.length} 个源文件夹
            {topic.updatedAt > 0 && `　·　${new Date(topic.updatedAt).toLocaleDateString('zh-CN')}`}</span>
          {needle && topic.folderNames.some(name => name.toLowerCase().includes(needle)) &&
            <small>{topic.folderNames.filter(name => name.toLowerCase().includes(needle)).join('、')}</small>}
        </Button>
        <Button className="wi-topic-manage" variant="ghost" size="sm" aria-label={`管理课题：${topic.title}`}
          onClick={() => props.onNavigate('sessions', topic.id)}>管理</Button>
      </div>)}
      {!overview.topics.length && !needle && props.onEnvironment && !dismissed && <div className="wi-line">
        <Button size="sm" variant="link" onClick={() => props.onEnvironment?.()}>首次使用？检查环境</Button>
        <Button size="xs" variant="ghost" aria-label="关闭首次使用引导" onClick={() => dismiss(true)}>暂不检查</Button>
      </div>}
      {!rows.length && <p role="status">{needle ? '没有匹配的课题。' : '还没有已创建的课题。'}
        {needle && <Button variant="ghost" onClick={() => setQuery('')}>清除搜索</Button>}</p>}
    </div>
  </section>
}

function Sessions({ props, topic, edit, open }: {
  props: TopicIntakeProps; topic: Topic; edit: (editor: Editor) => void; open: ReturnType<typeof useAction>
}) {
  const bindings = useRead<SessionBinding[]>(`sessions?topicId=${encodeURIComponent(topic.id)}`)
  const rows = bindings.data?.filter(row => row.topicId === topic.id && row.presetId !== 'werden-topic-intake' && (!row.state || row.state === 'active')) ?? []
  return <>
    <Button className="wi-back" size="sm" variant="ghost" onClick={() => props.onNavigate('topics', topic.id)}><ArrowLeft />全部课题</Button>
    <div className="wi-heading wi-line"><div><h1>{topic.title}</h1><p>{topic.question || '核心问题待补充'}</p></div>
      <Button disabled={open.busy} onClick={() => open.run(signal => props.onChat(topic.id, undefined, signal))}><Plus />新建会话</Button>
    </div>
    <section className="wi-box wi-sources" aria-label="课题来源">
      <div className="wi-line"><strong className="wi-grow">源文件夹 · {topic.folderNames.length}</strong>
        <Button variant="ghost" size="sm" onClick={() => edit({ mode: 'root', topicId: topic.id })}>问题卡</Button>
        <Button variant="ghost" size="sm" onClick={() => edit({ mode: 'folders', topicId: topic.id })}><FolderCog />管理源文件夹</Button>
        <Button variant="outline" size="sm" onClick={() => props.onNavigate('library', topic.id)}>管理来源</Button>
      </div>
      {topic.folderNames.map((name, index) => <p className="wi-line" key={index}><Folder size={15} />{name}</p>)}
    </section>
    <Notice error={open.error} />
    <Notice error={bindings.error} retry={bindings.reload} />
    {!bindings.error && <SessionList label={`课题会话${bindings.loading ? '' : ` · ${rows.length}`}`}
      items={rows.map(row => ({ id: row.sessionId, title: row.title || '未命名会话', client: row.presetId,
        status: 'unknown', dayKey: topic.id, dayLabel: topic.title }))}
      actions={<Button variant="ghost" size="sm" onClick={() => props.onNavigate('library', topic.id)}>会话库</Button>}
      loading={bindings.loading} emptyTitle="这个课题还没有会话" emptyDescription="新建会话开始对话，或在会话库关联只读历史。"
      onSelect={id => { if (rows.some(row => row.sessionId === id)) void open.run(signal => props.onChat(topic.id, id, signal)) }} />}
  </>
}

function Screen(props: TopicIntakeProps) {
  const { topicId, screen } = props
  const full = screen === 'topics' || screen === 'sessions'
  const open = useAction()
  // Interrupt a pending open before a navigation callback or overlay can compete with it.
  const navigation: TopicIntakeProps = {
    ...props,
    onNavigate: (next, id) => { open.cancel(); props.onNavigate(next, id) },
    onClose: () => { open.cancel(); props.onClose() },
    onExit: () => { open.cancel(); props.onExit() },
  }
  const overview = useRead<Overview>(full || screen === 'library' ? 'intake/overview' : null, undefined, true)
  const [editor, setEditor] = useState<Editor | null>(() => {
    if (screen === 'create') return { mode: 'create' }
    if ((screen === 'folders' || screen === 'root') && topicId) return { mode: screen, topicId }
    return null
  })
  const [version, setVersion] = useState(0)
  const topic = overview.data?.topics.find(item => item.id === topicId)
  const close = (changed: boolean) => {
    if (!full && screen !== 'library') return props.onClose()
    setEditor(null)
    if (changed) {
      setVersion(v => v + 1)
      overview.reload()
    }
  }
  const content = overview.loading ? <p role="status">正在打开课题…</p> : overview.error ?
    <Notice error={overview.error} retry={overview.reload} /> :
    screen === 'topics' && overview.data ? <TopicIndex props={props} overview={overview.data} edit={setEditor} /> :
    screen === 'sessions' && topic ? <Sessions props={navigation} topic={topic} open={open}
      edit={next => { open.cancel(); setEditor(next) }} /> :
    screen === 'library' && topic ? <TopicLibrary topic={topic} version={version} onBack={props.onClose} onEdit={setEditor} onRefresh={props.onRefresh} /> :
    <div className="wi-line"><p role="alert">找不到这个课题。</p><Button variant="outline" onClick={() => props.onNavigate('topics')}>全部课题</Button></div>
  return <>
    {(full || screen === 'library' || !editor) && <div className="wi-frame" data-screen={screen} inert={!!editor || !!props.setupPanel}>
      {full && <Header props={navigation} />}
      <main className={full ? 'wi-page' : 'wi-wide'}>{content}</main>
    </div>}
    {editor && <IntakeDialog editor={editor} props={props} close={close} />}
    {full && props.setupPanel}
  </>
}

export function TopicIntakeSurface(props: TopicIntakeProps) {
  const [portal, setPortal] = useState<HTMLDivElement | null>(null)
  return <>
    <div className="wi-portal" ref={setPortal} />
    {portal && <PortalContainerProvider container={portal}>
      <Screen key={`${props.screen}:${props.topicId ?? ''}`} {...props} />
    </PortalContainerProvider>}
  </>
}
