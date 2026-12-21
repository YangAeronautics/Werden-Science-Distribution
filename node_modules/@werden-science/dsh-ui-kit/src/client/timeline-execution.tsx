import { useEffect, useState } from 'react'
import { ChevronDown, Infinity as ToolIcon, Radio } from 'lucide-react'
import type { TimelineCall, TimelineLane, TimelineSnapshot } from '@werden-science/dsh-contracts'
import { TOOL_DISPLAY_TITLES } from './dsh-dialogue-mapper.ts'

const ACTIONS: Readonly<Record<string, string>> = {
  ...TOOL_DISPLAY_TITLES,
  read: '读取文件', read_file: '读取文件', write: '写入文件', write_file: '写入文件',
  grep: '搜索文件内容', glob: '查找文件', web_search: '搜索网页',
  werden_paper_search: '检索相关论文', werden_paper_detail: '查看论文详情',
  werden_paper_fetch_fulltext: '获取论文全文', werden_paper_parse: '解析论文',
  werden_paper_read: '阅读论文', werden_evidence_audit: '核对引文与出处',
  werden_survey_report_write: '写入调研报告', werden_math_verify: '验证数学推导',
}

export function toolAction(name: string) {
  return Object.hasOwn(ACTIONS, name) ? ACTIONS[name]! : name
}

export interface TimelineWorker {
  id: string
  name: string
  calls: readonly TimelineCall[]
  color: string
}

export function activeWorkers(snapshot: TimelineSnapshot, colors: ReadonlyMap<string, string>, mainColor: string): TimelineWorker[] {
  const workers: TimelineWorker[] = []
  if (snapshot.running) workers.push({ id: 'main', name: snapshot.mainName || '主会话', calls: snapshot.mainCalls ?? [], color: mainColor })
  for (const lane of snapshot.lanes) {
    if (lane.state !== 'running') continue
    workers.push({ id: lane.sessionId, name: lane.agentName, calls: callsOf(lane), color: colors.get(lane.sessionId) ?? 'var(--muted-foreground)' })
  }
  return workers
}

function callsOf(lane: TimelineLane): readonly TimelineCall[] {
  return lane.calls ?? (lane.currentTool ? [{ name: lane.currentTool }] : [])
}

function elapsed(startedAt: number | undefined, now: number): string | null {
  if (!startedAt || !Number.isFinite(startedAt) || startedAt < 0 || startedAt > now) return null
  const seconds = Math.floor((now - startedAt) / 1000)
  if (seconds < 60) return `${seconds} 秒`
  return `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`
}

/** 运行区独立计时：不触发事件卡或轨迹的逐秒重排，也不把工具调用写入历史。 */
export function ExecutionStrip({ workers }: { workers: readonly TimelineWorker[] }) {
  const [now, setNow] = useState(Date.now)
  const [expanded, setExpanded] = useState<string | null>(null)
  const timed = workers.some(w => w.calls.some(call => call.startedAt !== undefined))
  useEffect(() => {
    if (!timed) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [timed])
  return <div className="max-h-[35%] shrink-0 overflow-y-auto border-t bg-background px-3 py-1.5" data-slot="timeline-execution" role="region" aria-label="正在执行">
    {workers.map(worker => {
      const call = worker.calls.at(-1)
      const action = call ? toolAction(call.name) : '运行中'
      const duration = elapsed(call?.startedAt, now)
      const open = expanded === worker.id
      const label = `${worker.name} · ${action}`
      const content = <>
        <span className="inline-flex size-5 shrink-0 items-center justify-center" style={{ color: worker.color }}>
          {call ? <ToolIcon size={18} className="motion-safe:animate-pulse" /> : <Radio size={15} />}
        </span>
        <span className="max-w-[38%] shrink truncate font-medium">{worker.name}</span>
        <span key={`${call?.seq}:${action}`} className="min-w-0 flex-1 truncate text-muted-foreground motion-safe:animate-in motion-safe:fade-in">{action}</span>
        {worker.calls.length > 1 ? <span className="shrink-0 text-muted-foreground">+{worker.calls.length - 1}</span> : null}
        {duration ? <span className="shrink-0 tabular-nums text-muted-foreground">{duration}</span> : null}
      </>
      return <div key={worker.id} data-slot="timeline-worker" className="text-xs">
        {call ? <button type="button" aria-label={label} aria-expanded={open} title={`${label} · ${call.name}`}
          className="flex min-h-9 w-full items-center gap-2 rounded-md px-1.5 text-left transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
          data-slot="timeline-tool" onClick={() => setExpanded(open ? null : worker.id)}>
          {content}<ChevronDown size={13} className={open ? 'shrink-0 rotate-180' : 'shrink-0'} />
        </button> : <div className="flex min-h-9 items-center gap-2 px-1.5" title={label}>{content}</div>}
        {open && call ? <div className="mb-1 rounded-md bg-muted/60 px-3 py-2 leading-relaxed" data-slot="timeline-tool-details">
          <span className="block font-medium [overflow-wrap:anywhere]">{worker.name}</span>
          {worker.calls.map((item, i) => <div className="mt-1 flex flex-wrap items-baseline gap-x-2 text-muted-foreground" key={`${item.seq}:${i}`}>
            <span>{toolAction(item.name)}</span>
            {item.seq !== undefined ? <span>#{item.seq}</span> : null}
            <span className="ml-auto tabular-nums">{elapsed(item.startedAt, now) ?? '未提供开始时间'}</span>
            {toolAction(item.name) !== item.name ? <code className="w-full [overflow-wrap:anywhere]">{item.name}</code> : null}
          </div>)}
        </div> : null}
      </div>
    })}
  </div>
}
