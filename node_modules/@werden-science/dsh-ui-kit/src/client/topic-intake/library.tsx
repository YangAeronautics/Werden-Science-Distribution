import { useEffect, useState, type ReactNode } from 'react'
import {
  AlertTriangle, Archive, ArrowLeft, Check, ChevronDown, ChevronLeft, ChevronRight,
  Folder, FolderCog, Layers, Link2, RefreshCw, Search, Unlink, X,
} from 'lucide-react'
import type { CatalogPage, IntakeCapabilities, SourceRef, SourceStatus } from '@werden-science/dsh-contracts'
import { request } from '../hub-http.ts'
import type { SessionListItem } from '../registry/blocks/session/session-list.tsx'
import { AgentMark } from '../registry/ui/agent-mark.tsx'
import { Button } from '../registry/ui/button.tsx'
import { InputGroup, InputGroupAddon, InputGroupInput } from '../registry/ui/input-group.tsx'
import { Popover, PopoverContent, PopoverTrigger } from '../registry/ui/popover.tsx'
import { HistoryList } from './history-list.tsx'
import { Preview } from './preview.tsx'
import {
  brandIdFor, clientLabel, explanation, Notice, selectionTickets, topicPath,
  useAction, useRead, type Editor, type Sources, type Topic,
} from './shared.tsx'

export function archiveRow(item: SourceRef): SessionListItem {
  const date = item.updatedAt ? new Date(item.updatedAt) : null
  return {
    id: item.id, title: item.title, status: 'archive', client: brandIdFor(item.source),
    project: item.directory || '只读历史',
    dayKey: date?.toLocaleDateString('sv-SE') ?? '', dayLabel: date?.toLocaleDateString('zh-CN') ?? '日期未知',
    updatedAt: date?.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) ?? '',
  }
}

/**
 * Compact Magpie-style client selector popover: active/detected clients sit at the top as
 * instant 1-click rows with real brand marks and counts; empty/unsupported clients stay tucked
 * inside a collapsible disclosure so they never drown the real results.
 */
function SourceFilter({ statuses, source, filter }: { statuses: SourceStatus[]; source: string; filter: (id: string) => void }) {
  const [open, setOpen] = useState(false)
  const [needle, setNeedle] = useState('')
  const totalCount = statuses.reduce((sum, item) => sum + (item.count ?? 0), 0)
  const selected = statuses.find(item => item.id === source)
  const detected = statuses
    .filter(item => typeof item.count === 'number' && item.count > 0)
    .sort((a, b) => (b.count ?? 0) - (a.count ?? 0) || a.id.localeCompare(b.id))
  const inactive = statuses.filter(item => !(typeof item.count === 'number' && item.count > 0))
  const q = needle.trim().toLowerCase()
  const matches = (item: SourceStatus) => !q || item.id.toLowerCase().includes(q)
    || item.name.toLowerCase().includes(q) || clientLabel(item.id, item.name).toLowerCase().includes(q)
  const visibleDetected = detected.filter(matches)
  const visibleInactive = inactive.filter(matches)
  const choose = (id: string) => { filter(id); setOpen(false); setNeedle('') }
  return <Popover open={open} onOpenChange={next => { setOpen(next); if (!next) setNeedle('') }}>
    <PopoverTrigger asChild>
      <Button type="button" variant="outline" size="sm" className="wi-source-trigger" aria-expanded={open} aria-label="来源筛选">
        {selected
          ? <AgentMark brand={brandIdFor(selected.id)} size="xs" decorative className="wi-trigger-mark" />
          : <Layers className="wi-trigger-icon" aria-hidden="true" />}
        <span className="wi-source-value">{selected ? clientLabel(selected.id, selected.name) : '全部客户端'}</span>
        <span className="wi-source-count">{selected ? (selected.count ?? 0) : totalCount}</span>
        <ChevronDown className="wi-source-chevron" aria-hidden="true" />
      </Button>
    </PopoverTrigger>
    <PopoverContent align="start" sideOffset={6} collisionPadding={16} className="wi-source-pop"
      style={{ width: 'min(20rem, 90vw)', maxHeight: 'min(62dvh, 460px)', overflowY: 'auto', zIndex: 95, padding: 6 }}>
      {statuses.length > 8 && <div className="wi-pop-search">
        <Search className="wi-pop-search-icon" aria-hidden="true" />
        <input type="search" aria-label="筛选客户端" placeholder="筛选客户端…" value={needle}
          onChange={event => setNeedle(event.target.value)} />
      </div>}
      <div className="wi-pop-list" role="listbox" aria-label="按客户端筛选">
        {!q && <button type="button" role="option" aria-selected={!source} className="wi-pop-item"
          data-on={!source || undefined} onClick={() => choose('')}>
          <span className="wi-pop-mark" aria-hidden="true"><Layers /></span>
          <span className="wi-pop-name">全部客户端</span>
          <span className="wi-pop-count">{totalCount}</span>
          <span className="wi-pop-check" aria-hidden="true">{!source && <Check />}</span>
        </button>}
        {visibleDetected.length > 0 && <div className="wi-pop-section">
          <p className="wi-pop-heading">已发现 ({visibleDetected.length})</p>
          {visibleDetected.map(item => {
            const on = source === item.id
            const name = clientLabel(item.id, item.name)
            return <button type="button" role="option" aria-selected={on} key={item.id} className="wi-pop-item"
              data-on={on || undefined} onClick={() => choose(item.id)}>
              <span className="wi-pop-mark" aria-hidden="true">
                <AgentMark brand={brandIdFor(item.id)} size="xs" decorative />
              </span>
              <span className="wi-pop-name">{name}</span>
              {item.state === 'degraded' && <span className="wi-pop-warn" title={explanation(item.reason, '部分内容受限')} aria-label="部分受限" />}
              <span className="wi-pop-count">{item.count}</span>
              <span className="wi-pop-check" aria-hidden="true">{on && <Check />}</span>
            </button>
          })}
        </div>}
        {visibleInactive.length > 0 && <details className="wi-pop-more" open={Boolean(q)}>
          <summary>未检测到或受限 ({visibleInactive.length})</summary>
          <div className="wi-pop-inactive">
            {visibleInactive.map(item => {
              const on = source === item.id
              const name = clientLabel(item.id, item.name)
              return <button type="button" role="option" aria-selected={on} key={item.id} className="wi-pop-item wi-pop-item-dim"
                data-on={on || undefined} onClick={() => choose(item.id)}>
                <span className="wi-pop-mark" aria-hidden="true">
                  <AgentMark brand={brandIdFor(item.id)} size="xs" decorative />
                </span>
                <span className="wi-pop-name">{name}</span>
                {item.reason && <span className="wi-pop-reason">{explanation(item.reason, item.reason)}</span>}
              </button>
            })}
          </div>
        </details>}
        {!visibleDetected.length && !visibleInactive.length && <p className="wi-pop-empty">没有匹配的客户端</p>}
      </div>
    </PopoverContent>
  </Popover>
}

function Browser({ rows, selected, toggle, route, fixed = [], unlink, children, tail, empty }: {
  rows: SourceRef[]; selected: SourceRef[]; toggle: (item: SourceRef) => void; route: string
  fixed?: SourceRef[]; unlink?: (item: SourceRef) => void; children: ReactNode; tail?: ReactNode; empty: string
}) {
  const [activeId, setActiveId] = useState('')
  const active = rows.find(item => item.id === activeId)
  const picked = (item: SourceRef) => selected.some(other => other.id === item.id)
  const linked = (item: SourceRef) => fixed.some(other => other.id === item.id)
  const folders = rows.filter(item => item.kind === 'folder')
  const sessions = rows.filter(item => item.kind === 'session')
  const pick = (item: SourceRef) => <label className="wi-history-pick" title={linked(item) ? '已关联' : picked(item) ? '已选择' : '加入选择'}>
    <input type="checkbox" disabled={linked(item) || (!item.readable && !picked(item))} checked={linked(item) || picked(item)}
      aria-label={`选择 ${item.title}`} onChange={() => toggle(item)} />
  </label>
  const date = active?.updatedAt ? new Date(active.updatedAt) : null
  return <div className="wi-browser">
    {children && <div className="wi-browser-head">{children}</div>}
    <div className="wi-columns">
      <div className="wi-stack wi-list">
        {!sessions.length && !folders.length
          ? <div className="wi-empty"><Archive size={20} aria-hidden="true" />
            <strong>{empty}</strong><span>更换筛选条件，或稍后添加来源。</span></div>
          : <>
            {folders.length > 0 && <div className="wi-history">
              <section className="wi-history-group" aria-label="源文件夹">
                <header className="wi-history-day"><span>源文件夹</span><span className="wi-history-count">{folders.length}</span></header>
                {folders.map((item, index) => <div className="wi-history-row" key={item.id} data-active={active?.id === item.id || undefined}
                  data-picked={picked(item) || undefined} data-linked={linked(item) || undefined}>
                  <button type="button" className="wi-history-open" onClick={() => setActiveId(item.id)}
                    aria-current={active?.id === item.id ? 'true' : undefined}>
                    <span className="wi-history-mark" data-tone="1" aria-hidden="true"><Folder /></span>
                    <span className="wi-history-body">
                      <span className="wi-history-title">{item.title}</span>
                      <span className="wi-history-meta">
                        <span className="wi-history-client">本地目录</span>
                        <span aria-hidden="true" className="wi-history-dot">·</span>
                        <span className="wi-history-dir">{item.directory || '源文件夹'}</span>
                        {folders.filter(other => other.title === item.title).length > 1 && <>
                          <span aria-hidden="true" className="wi-history-dot">·</span>
                          <span className="wi-history-dir">目录 {index + 1}</span>
                        </>}
                      </span>
                    </span>
                  </button>
                  {pick(item)}
                </div>)}
              </section>
            </div>}
            {sessions.length > 0 && <HistoryList items={sessions} activeId={active?.id ?? ''} picked={picked} linked={linked}
              onActivate={setActiveId} onToggle={toggle} />}
          </>}
      </div>
      {active ? <aside className="wi-right" aria-label="只读预览">
        <header className="wi-preview-head">
          <div className="wi-preview-id">
            <span className="wi-history-mark" aria-hidden="true">
              {active.kind === 'folder'
                ? <Folder />
                : <AgentMark brand={brandIdFor(active.source)} size="xs" decorative />}
            </span>
            <div className="wi-preview-title">
              <strong>{active.title}</strong>
              <span className="wi-history-meta">
                <span className="wi-history-client">{active.kind === 'folder' ? '本地目录' : clientLabel(active.source)}</span>
                {active.directory && <><span aria-hidden="true" className="wi-history-dot">·</span><span className="wi-history-dir">{active.directory}</span></>}
                {date && <><span aria-hidden="true" className="wi-history-dot">·</span><span className="wi-history-time">{date.toLocaleDateString('zh-CN')} {date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}</span></>}
              </span>
            </div>
          </div>
          <div className="wi-preview-actions">
            {active.kind === 'session' && !unlink && <Button size="xs" variant={linked(active) || picked(active) ? 'secondary' : 'outline'}
              disabled={linked(active) || (!active.readable && !picked(active))}
              onClick={() => toggle(active)}>
              {linked(active) ? '已关联' : picked(active) ? '已选择' : '选择'}
            </Button>}
            {unlink && <Button size="xs" variant="ghost" onClick={() => unlink(active)}><Unlink />解除关联</Button>}
          </div>
        </header>
        <Preview key={`${active.id}:${active.revision}`} route={route} source={active} layout={active.kind === 'session' ? 'rail' : 'tabs'} />
      </aside> : <div className="wi-preview-idle"><Archive size={20} aria-hidden="true" /><span>点击左侧会话预览原文</span></div>}
    </div>
    {tail && <div className="wi-browser-foot">{tail}</div>}
  </div>
}

function changed(items: SourceRef[], item: SourceRef) {
  return items.some(other => other.id === item.id) ? items.filter(other => other.id !== item.id) : [...items, item]
}

/** Catalog mode is only mounted after an explicit request to add sessions. */
export function CatalogPicker({ title, linked, cancel, confirm, label, disabled, onConsent }: {
  title: string; linked: SourceRef[]; cancel: () => void; confirm: (selection: SourceRef[]) => void
  label: string; disabled: boolean; onConsent?: () => void
}) {
  const caps = useRead<IntakeCapabilities>('intake/capabilities')
  const action = useAction()
  const [selection, setSelection] = useState<SourceRef[]>([])
  const [query, setQuery] = useState('')
  const [paused, setPaused] = useState(false)
  const [filter, setFilter] = useState<{ query?: string; source?: string; fullText?: boolean; refresh?: boolean }>({})
  const [pages, setPages] = useState<string[]>([])
  const canBrowse = caps.data?.enabled && caps.data.consent
  const catalog = useRead<CatalogPage>(canBrowse && !paused ? 'source-catalog/search' : null, { ...filter, cursor: pages.at(-1) })
  function search(source?: string, refresh = false, nextQuery = query) {
    setPaused(false)
    setFilter({ ...(source && { source }), ...(nextQuery.trim() && { query: nextQuery.trim() }), refresh })
    setPages([])
    catalog.reload()
  }
  function page(next: string[]) { setPages(next); setFilter({ ...filter, refresh: false }) }
  // The same session may be offered at a newer revision on a subsequent page.
  // Keep both the preview and the eventual write bound to the user's original choice.
  const rows = catalog.data?.items.filter(row => row.kind === 'session').map(row =>
    selection.find(item => item.id === row.id) ?? linked.find(item => item.id === row.id && item.ticket) ?? row) ?? []
  const fixedIds = new Set(linked.map(item => item.id))
  const scope = catalog.data?.sources.filter(item => !filter.source || item.id === filter.source) ?? []
  const total = scope.reduce((sum, item) => sum + (item.count ?? 0), 0)
  const start = rows.length ? pages.length * 60 + 1 : 0
  const end = start + Math.max(rows.length - 1, 0)
  const pageCount = Math.max(pages.length + 1, Math.ceil(total / 60), 1)
  return <div className="wi-stack wi-catalog" aria-label={`关联到${title || '新课题'}`}>
    <Notice error={caps.error} retry={caps.reload} /><Notice error={action.error} />
    {caps.loading && <p className="wi-hint" role="status">正在检查读取许可…</p>}
    {caps.data && !caps.data.enabled && <p className="wi-hint" role="status">{explanation(caps.data.reason, '来源插件不可用。')}</p>}
    {caps.data?.enabled && !caps.data.consent && <div className="wi-consent">
      <strong>允许读取本机历史？</strong>
      <p>在 DSH 宿主所在电脑上检索可访问的会话与目录信息。预览只读，不发送给模型。可在设置中撤销。</p>
      <Button disabled={action.busy} onClick={() => action.run(async signal => {
        await request('source-catalog/consent', { enabled: true }, signal)
        signal.throwIfAborted()
        caps.reload(); onConsent?.()
      })}>允许本机只读访问</Button>
    </div>}
    {canBrowse && <Browser route="source-catalog/preview" rows={rows}
      selected={selection} toggle={item => setSelection(changed(selection, item))} fixed={linked}
      empty={catalog.loading ? '搜索中…' : paused ? '已暂停读取' : catalog.error ? '无法读取会话' : '没有匹配的会话'}
      tail={<div className="wi-pagerbar">
        <div className="wi-pager-left">
          <span className="wi-range">{rows.length ? `${start}–${end}` : '0'} / {Math.max(total, rows.length)}</span>
          <span className="wi-pager-nav">
            <Button variant="ghost" size="icon-xs" aria-label="上一页" disabled={!pages.length || catalog.loading}
              onClick={() => page(pages.slice(0, -1))}><ChevronLeft /></Button>
            <span>{pages.length + 1} / {pageCount}</span>
            <Button variant="ghost" size="icon-xs" aria-label="下一页" disabled={!catalog.data?.next}
              onClick={() => { if (catalog.data?.next) page([...pages, catalog.data.next]) }}><ChevronRight /></Button>
          </span>
        </div>
        <div className="wi-foot-actions">
          <Button size="sm" variant="ghost" disabled={disabled} onClick={cancel}>取消</Button>
          <Button size="sm" disabled={disabled || !selection.length || selection.some(item => fixedIds.has(item.id))}
            onClick={() => confirm(selection)}>{label} · {selection.length}</Button>
        </div>
      </div>}>
      <div className="wi-toolbar">
        <SourceFilter source={filter.source ?? ''} filter={id => search(id)} statuses={catalog.data?.sources ?? []} />
        <form className="wi-search" role="search" onSubmit={event => { event.preventDefault(); search(filter.source) }}>
          <InputGroup>
            <InputGroupAddon>
              <Button type="submit" variant="ghost" size="icon-xs" aria-label="搜索"><Search /></Button>
            </InputGroupAddon>
            <InputGroupInput aria-label="搜索会话" maxLength={512} placeholder="搜索标题、目录或日期"
              value={query} onChange={event => setQuery(event.target.value)} />
            {query && <InputGroupAddon align="inline-end">
              <Button type="button" variant="ghost" size="icon-xs" aria-label="清空搜索"
                onClick={() => { setQuery(''); search(filter.source, false, '') }}><X /></Button>
            </InputGroupAddon>}
          </InputGroup>
        </form>
        <Button type="button" size="icon-sm" variant="ghost" aria-label="刷新来源"
          onClick={() => search(filter.source, true)}><RefreshCw /></Button>
      </div>
      {catalog.loading && <div className="wi-scanning" role="status"><span className="wi-scanning-dot" aria-hidden="true" />
        <span>正在检索本机会话…</span>
        <Button size="xs" variant="ghost" onClick={() => setPaused(true)}>暂停读取</Button></div>}
      {paused && <div className="wi-scanning" role="status"><span>已暂停读取</span>
        <Button size="xs" variant="ghost" onClick={() => setPaused(false)}>继续读取</Button></div>}
      <Notice error={catalog.error} retry={catalog.reload} />
      {catalog.data?.degraded && <p className="wi-subtle-note" role="status">
        <AlertTriangle aria-hidden="true" />
        <span>{explanation(catalog.data.reason, '部分来源受限。')}</span>
      </p>}
    </Browser>}
  </div>
}

export function TopicLibrary({ topic, version, onBack, onEdit, onRefresh }: {
  topic: Topic; version: number; onBack: () => void; onEdit: (editor: Editor) => void; onRefresh: () => Promise<void>
}) {
  const route = `${topicPath(topic.id)}/sources`
  const refs = useRead<Sources>(route)
  const caps = useRead<IntakeCapabilities>('intake/capabilities')
  const action = useAction()
  const [adding, setAdding] = useState(false)
  const [folderMode, setFolderMode] = useState(false)
  const [query, setQuery] = useState('')
  const [client, setClient] = useState('')
  const [recent, setRecent] = useState(false)
  const [selected, setSelected] = useState<SourceRef[]>([])
  const [updated, setUpdated] = useState<Sources>()
  const [removing, setRemoving] = useState<SourceRef>()
  const [notice, setNotice] = useState('')
  const current = updated ?? refs.data
  const reload = refs.reload
  const refreshCaps = caps.reload
  useEffect(() => {
    if (!version) return
    setUpdated(undefined); setRemoving(undefined); setNotice(''); setSelected([])
    reload(); refreshCaps()
  }, [reload, refreshCaps, version])
  const items = current?.items ?? []
  const needle = query.trim().toLowerCase()
  const list = items.filter(item => item.kind === (folderMode ? 'folder' : 'session') && (folderMode || !client || item.source === client)
    && (folderMode || !recent || (item.updatedAt && Date.now() - item.updatedAt <= 7 * 86400000))
    && [item.title, item.source, item.directory].some(text => text?.toLowerCase().includes(needle)))
    .map(item => !caps.data?.enabled || (item.kind === 'session' && !caps.data.consent)
      ? { ...item, readable: false, reason: caps.loading ? '检查权限中…' : caps.data?.enabled ? '请通过“添加已有会话”授权读取。' : '来源插件不可用。' }
      : item)
  const statuses = Array.from(new Set(items.filter(item => item.kind === 'session').map(item => item.source)), id => ({
    id, name: clientLabel(id), state: '', count: items.filter(item => item.source === id).length,
  }))
  function save(next: SourceRef[]) {
    if (!current) return
    void action.run(async signal => {
      const result = await request<Sources>(route, {
        expectedRevision: current.revision, ids: next.map(item => item.id), ...selectionTickets(next),
      }, signal, 'PATCH')
      signal.throwIfAborted()
      setUpdated(result)
      setSelected(selected.filter(item => result.items.some(link => link.id === item.id)))
      setNotice(removing ? '已解除关联。原件和已确认的问题均未改动。' : '已关联。未整理，也未改动问题卡。')
      setRemoving(undefined); setAdding(false)
      await onRefresh()
    })
  }
  return <section aria-label="本课题会话库" className="wi-stack">
    <Button className="wi-back" variant="ghost" size="sm" disabled={action.busy} onClick={() => adding ? setAdding(false) : onBack()}><ArrowLeft />返回</Button>
    <div className="wi-heading wi-line"><div><h1>{adding ? '添加已有会话' : '会话库'}</h1></div>
      <span className="wi-topic-chip wi-push">课题 · {topic.title}</span>
      {!adding && <Button disabled={!current || action.busy} onClick={() => { setNotice(''); setRemoving(undefined); setAdding(true) }}><Link2 />添加已有会话</Button>}
    </div>
    <Notice error={refs.error} retry={refs.reload} /><Notice error={action.error} />
    <Notice error={caps.error} retry={caps.reload} />
    {refs.loading && <p className="wi-hint" role="status">正在读取课题来源…</p>}
    {notice && <p role="status">{notice}</p>}
    {adding && <CatalogPicker title={topic.title} linked={items} disabled={action.busy} cancel={() => setAdding(false)}
      label="确认关联" onConsent={caps.reload} confirm={selection => save([...items, ...selection])} />}
    {current && <div className="wi-stack" hidden={adding}>
      <div className="wi-line">
        <Button size="sm" variant={folderMode ? 'ghost' : 'secondary'} aria-pressed={!folderMode}
          onClick={() => { setFolderMode(false); setQuery('') }}>已关联</Button>
        <Button size="sm" variant={folderMode ? 'secondary' : 'ghost'} aria-pressed={folderMode}
          onClick={() => { setFolderMode(true); setQuery('') }}>源文件夹</Button>
        {folderMode && <Button size="sm" variant="outline" onClick={() => onEdit({ mode: 'folders', topicId: topic.id })}><FolderCog />管理源文件夹</Button>}
        <Button size="sm" className="wi-push" variant="outline" disabled={!selected.length || action.busy}
          onClick={() => onEdit({ mode: 'organize', topicId: topic.id, selection: selected })}>根据所选资料整理 · {selected.length}</Button>
      </div>
      {removing && <div className="wi-line wi-box"><span className="wi-grow">解除「{removing.title}」的关联？已确认的问题保留，出处将无法查看。</span>
        <Button variant="ghost" size="sm" disabled={action.busy} onClick={() => setRemoving(undefined)}>取消</Button>
        <Button variant="destructive" size="sm" disabled={action.busy} onClick={() => save(items.filter(item => item.id !== removing.id))}>确认解除</Button>
      </div>}
      <Browser route={`${route}/preview`} rows={list} selected={selected} toggle={item => setSelected(changed(selected, item))} unlink={setRemoving}
        empty={query || client || recent ? '没有匹配的来源' : folderMode ? '尚未关联目录' : '尚未关联历史会话'}>
        <div className="wi-toolbar">
          {!folderMode && <SourceFilter statuses={statuses} source={client} filter={setClient} />}
          <form className="wi-search" role="search" onSubmit={event => event.preventDefault()}>
            <InputGroup>
              <InputGroupAddon><Search aria-hidden="true" /></InputGroupAddon>
              <InputGroupInput type="search" aria-label="搜索已关联来源" placeholder="搜索已关联的标题、客户端或目录"
                value={query} onChange={event => setQuery(event.target.value)} />
            </InputGroup>
          </form>
        </div>
        {!folderMode && <div className="wi-line wi-scope">
          <Button size="xs" variant={recent ? 'ghost' : 'secondary'} onClick={() => setRecent(false)}>全部时间</Button>
          <Button size="xs" variant={recent ? 'secondary' : 'ghost'} onClick={() => setRecent(true)}>最近 7 天</Button>
          <small className="wi-push">{list.length} 个会话</small>
        </div>}
      </Browser>
    </div>}
  </section>
}
