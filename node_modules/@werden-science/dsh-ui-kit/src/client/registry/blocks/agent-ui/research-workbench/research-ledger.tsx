import * as React from "react"
import { ArrowDownIcon, ArrowUpIcon, ArrowUpRightIcon, BotIcon, ChevronDownIcon, RefreshCwIcon, XIcon } from "lucide-react"

import { cn } from "../../../lib/utils.ts"
import { Button } from "../../../ui/button.tsx"
import { Skeleton } from "../../../ui/skeleton.tsx"
import type { ResearchContributionLedger as Ledger, ResearchContributionRow as Row } from "./research-types.ts"
import {
  buckets, colors, compact, dayDate, dayOf, dimensions, dispatchFlow, display, format, groupBy, groupsFor, heatmap,
  inRange, isoDay, measure, metrics, ranges, rank, shortDay,
  type Colors, type Dimension, type Metric, type Period, type Range, type Series,
} from "./research-ledger-model.ts"

const card = "min-w-0 rounded-xl border border-border/75 bg-card px-4.5 py-4 text-card-foreground tabular-nums"
const tip = "pointer-events-none absolute z-10 max-w-full rounded-xl border bg-popover px-3 py-2.5 text-xs text-popover-foreground shadow-lg"
const tableClass = "w-full border-collapse whitespace-nowrap text-sm [&_td]:px-2.5 [&_td]:py-2 [&_th]:px-2.5 [&_th]:py-2 [&_th]:text-xs [&_th]:font-medium [&_th]:text-muted-foreground [&_tr]:border-b [&_tr]:border-border/60 [&_tr:last-child]:border-0"
const statusText = {
  unknown: "状态未记录", completed: "完成", interrupted: "中断", failed: "失败", running: "运行中", pending: "排队中", waiting_approval: "待你审批",
}
const statusTone = {
  unknown: "text-muted-foreground", completed: "text-success", interrupted: "text-muted-foreground", failed: "text-destructive",
  pending: "text-muted-foreground", running: "text-info", waiting_approval: "text-warning",
}
const dot = (color: string) => <span aria-hidden className="inline-block size-2 shrink-0 rounded-full" style={{ background: color }} />

function Segments<T extends string>({ label, options, value, onChange, disabled }: {
  label: string; options: Record<T, string>; value: T; onChange: (value: T) => void; disabled?: T[]
}) {
  return (
    <div role="group" aria-label={label} className="inline-flex max-w-full flex-wrap gap-0.5 rounded-xl border border-border/50 bg-muted p-0.5">
      {(Object.keys(options) as T[]).map((id) => (
        <button
          type="button" key={id} aria-pressed={id === value} onClick={() => onChange(id)} disabled={disabled?.includes(id)}
          className="h-6.5 cursor-pointer rounded-lg px-2.5 text-xs font-medium whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-xs aria-pressed:ring-1 aria-pressed:ring-border disabled:cursor-default disabled:opacity-55 motion-reduce:transition-none"
        >
          {options[id]}
        </button>
      ))}
    </div>
  )
}

function Filter({ children, label, clear }: { children: string; label: string; clear: () => void }) {
  return (
    <button type="button" aria-label={label} onClick={clear} className="inline-flex h-6.5 max-w-full cursor-pointer items-center gap-1 rounded-full bg-chart-3/10 pr-1.5 pl-2.5 text-xs font-medium">
      <span className="truncate">{children}</span><XIcon aria-hidden className="size-3.5 shrink-0" />
    </button>
  )
}

function Heading({ title, subtitle, children }: { title: string; subtitle: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="mb-3.5 flex flex-wrap items-start justify-between gap-x-4 gap-y-2.5">
      <div className="min-w-0 flex-[1_1_20rem]">
        <h3 className="text-base font-semibold tracking-tight">{title}</h3>
        <div className="mt-0.5 text-xs text-muted-foreground">{subtitle}</div>
      </div>
      {children}
    </div>
  )
}

function tileHint(rows: Row[], metric: Metric) {
  const { value, count, partial } = measure(rows, metric)
  if (!rows.length) return "本期没有运行"
  if (value === null) return metric === "tokens" || metric === "cost" ? "宿主未提供用量" : "无可归属的运行数据"
  if (partial) return count === rows.length ? "部分输入或输出未统计" : `部分统计 · ${count}/${rows.length} 次`
  switch (metric) {
    case "runs": {
      const statuses = groupBy(rows, (row) => row.status)
      const failed = (statuses.get("failed")?.length ?? 0) + (statuses.get("interrupted")?.length ?? 0)
      if (statuses.has("unknown")) return `完成 ${statuses.get("completed")?.length ?? 0} · 状态未记录 ${statuses.get("unknown")?.length}`
      const waiting = statuses.get("waiting_approval")?.length
      return `完成 ${statuses.get("completed")?.length ?? 0} · 异常 ${failed}${waiting ? ` · 待审批 ${waiting}` : ""}`
    }
    case "tokens": return `输入 ${display("input", measure(rows, "input"))} · 输出 ${display("output", measure(rows, "output"))}`
    case "cost":
    case "duration": return `每次平均 ${format(metric, value / count)}`
    case "anchors": return "出处核验条次"
    case "deliverables": return "通过出处审计的报告版本"
  }
}

function Tiles({ rows, metric, select }: { rows: Row[]; metric: Metric; select: (metric: Metric) => void }) {
  return (
    <div role="group" aria-label="选择趋势图的指标" className="grid grid-cols-2 gap-0.5 rounded-xl border border-border/50 bg-muted p-1 @[641px]/settings-body:grid-cols-3 @[921px]/settings-body:grid-cols-6">
      {(Object.keys(metrics) as Metric[]).map((id) => {
        const total = measure(rows, id), hint = tileHint(rows, id)
        return (
          <button
            key={id} type="button" data-slot="research-ledger-metric" data-metric={id}
            disabled={total.value === null} aria-pressed={metric === id} onClick={() => select(id)}
            title={`${metrics[id]}：${total.value ?? "未统计"}${id === "duration" && total.value !== null ? " 毫秒" : ""} · ${hint}`}
            className="min-w-0 cursor-pointer rounded-lg px-3 py-2.5 text-left transition-colors enabled:hover:bg-card/60 focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:text-muted-foreground aria-pressed:bg-card aria-pressed:shadow-xs aria-pressed:ring-1 aria-pressed:ring-border motion-reduce:transition-none"
          >
            <span className={cn("flex items-center gap-1.5 text-xs", id === metric ? "font-medium" : "text-muted-foreground")}>
              <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", id === metric && "bg-chart-3")} />{metrics[id]}
            </span>
            <span className={cn("mt-0.5 block truncate font-semibold tracking-tight", total.value === null ? "text-base/7" : "text-xl/7")}>
              {total.value === null ? "未统计" : format(id, total.value)}
            </span>
            <span className="mt-0.5 block truncate text-xs text-muted-foreground">{hint}</span>
          </button>
        )
      })}
    </div>
  )
}

function Ranking({ series, metric, focus, select }: {
  series: Series; metric: Metric; focus: string | null; select: (key: string | null) => void
}) {
  const max = Math.max(...series.map((item) => item.total.value ?? 0)) || 1
  return (
    <div aria-label="按所选指标排序的明细" className="grid min-w-0 content-start gap-x-3 gap-y-0.5 @[641px]/settings-body:grid-cols-2 @[921px]/settings-body:grid-cols-1">
      <p className="col-span-full pb-1 text-xs text-muted-foreground">按 {metrics[metric]} 排序，点一行可单独查看</p>
      {series.map((group) => {
        const duration = measure(group.rows, "duration", true)
        const degraded = group.rows.filter((row) => row.degradedReason).length
        const details = [
          `${group.rows.length} 次运行`, duration.value !== null && `平均 ${display("duration", duration)}`,
          degraded > 0 && `降级 ${degraded} 次`,
        ].filter(Boolean).join(" · ")
        return (
          <button
            type="button" data-slot="research-ledger-rank" key={group.key} aria-pressed={group.key === focus}
            onClick={() => select(focus === group.key ? null : group.key)} title={`${group.name} · ${details}`}
            className={cn("-mx-2 min-w-0 cursor-pointer rounded-lg px-2 py-1.5 text-left text-sm hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-chart-3/10", focus && group.key !== focus && "opacity-60 hover:opacity-100")}
          >
            <span className="flex items-center justify-between gap-2">
              {dot(group.color)}<span className="min-w-0 flex-1 truncate font-medium">{group.name}</span>
              <span className="shrink-0 font-semibold">{display(metric, group.total)}</span>
            </span>
            <span className="my-1 block h-1.25 overflow-hidden rounded-full bg-muted">
              <span className="block h-full rounded-full" style={{ background: group.color, width: `${100 * (group.total.value ?? 0) / max}%` }} />
            </span>
            <span className="block truncate text-xs text-muted-foreground">{details}</span>
          </button>
        )
      })}
    </div>
  )
}

function axis(metric: Metric, value: number) {
  if (metric === "duration") return format(metric, value)
  if (metric === "cost") return `¥${Number(value.toPrecision(3))}`
  return compact(value)
}

function Trend({ data, series, metric, chart, onSelect }: {
  data: ReturnType<typeof buckets>; series: Series; metric: Metric; chart: "bar" | "line"; onSelect: (period: Period) => void
}) {
  const [active, setActive] = React.useState<number | null>(null)
  const { list } = data
  const hovered = active === null ? undefined : list[active]
  const peak = Math.max(...list.map((item) => chart === "bar" ? item.total.value ?? 0 : Math.max(...item.values.map((n) => n ?? 0))))
  const unit = 10 ** Math.floor(Math.log10((peak || 4) / 4))
  const tick = (() => {
    const step = Math.max(metric === "cost" ? 0 : 1, unit * ([1, 2, 2.5, 3, 4, 5, 8, 10].find((step) => step * unit * 4 >= peak) ?? 10))
    const integer = metric !== "cost" && metric !== "duration"
    return integer ? Math.ceil(step) : step
  })()
  const top = tick * 4
  const position = (i: number) => (i + .5) * 100 / list.length
  const y = (value: number) => 100 - 100 * value / top
  const interval = Math.ceil(list.length / 6)
  return (
    <div data-slot="research-ledger-chart" data-chart={chart} className="@container/trend relative mt-2 min-h-[300px] min-w-0 flex-1">
      <div className="absolute inset-y-3 right-2 bottom-7 left-14">
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="absolute w-full border-t border-dashed border-border/60" style={{ bottom: `${25 * i}%` }}>
            <span className="absolute right-full mr-1.5 -translate-y-1/2 text-xs whitespace-nowrap text-muted-foreground">{axis(metric, tick * i)}</span>
          </div>
        ))}
        {chart === "line" && (
          <svg aria-hidden className="absolute inset-0 size-full overflow-visible" viewBox="0 0 100 100" preserveAspectRatio="none">
            {series.map((group, j) => (
              <path key={group.key} fill="none" vectorEffect="non-scaling-stroke" stroke={group.color} strokeWidth={1.8} strokeLinejoin="round"
                d={list.map((item, i) => {
                  const value = item.values[j]
                  if (value == null) return ""
                  const move = list[i - 1]?.values[j] == null
                  return `${move ? "M" : "L"}${position(i)},${y(value)}`
                }).join(" ")}
              />
            ))}
          </svg>
        )}
        <div role="group" aria-label={`按${data.step === 1 ? "天" : "周"}查看${metrics[metric]}账目`} className="absolute inset-0 flex">
          {list.map((item, i) => (
            <button
              key={item.period.start} type="button" data-slot="research-ledger-bucket" data-date={isoDay(item.period.start)}
              aria-label={`${item.period.label}，${item.runs} 次运行，${metrics[metric]} ${display(metric, item.total)}，查看账目`}
              onClick={() => onSelect(item.period)} onMouseEnter={() => setActive(i)} onMouseLeave={() => setActive(null)}
              onFocus={() => setActive(i)} onBlur={() => setActive(null)}
              className={cn("relative flex min-w-0 flex-1 cursor-pointer flex-col-reverse items-center rounded-sm focus-visible:ring-2 focus-visible:ring-ring", active === i && "bg-foreground/5")}
            >
              {item.values.map((value, j) => value != null && value > 0 && (
                <span key={j}
                  className={cn(chart === "bar" ? "w-4/5 max-w-8.5 rounded-xs border-t border-card/60" : "absolute size-1.25 translate-y-1/2 rounded-full", hovered && active !== i && "opacity-50")}
                  style={{ background: series[j]?.color, ...(chart === "bar" ? { height: `${100 * value / top}%` } : { bottom: `${100 * value / top}%` }) }}
                />
              ))}
              {item.runs > 0 && item.total.value === null && <span className="absolute bottom-0 text-xs text-muted-foreground">—</span>}
              {i % interval === 0 && (
                <span className={cn("absolute top-full mt-1.5 text-xs whitespace-nowrap text-muted-foreground", i % (2 * interval) !== 0 && "hidden @[370px]/trend:block")}>
                  {shortDay(item.period.start)}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>
      {hovered && active !== null && (
        <div role="tooltip" className={cn(tip, "top-2 w-64", active < list.length / 2 ? "right-0" : "left-0")}>
          <p className="mb-1 text-sm font-semibold">{hovered.period.label}</p>
          {hovered.runs === 0 ? "没有运行" : series.map((group, j) => {
            const value = hovered.values[j]
            return (
              <div className="flex items-center gap-2 py-0.5" key={group.key}>
                {dot(group.color)}<span className="min-w-0 flex-1 truncate">{group.name}</span>
                <span>{value == null ? "—" : format(metric, value)}</span>
                <span className="text-muted-foreground">{value != null && hovered.total.value ? `${Math.round(100 * value / hovered.total.value)}%` : "—"}</span>
              </div>
            )
          })}
          <p className="mt-1 border-t pt-1 font-semibold">合计 {display(metric, hovered.total)} · {hovered.runs} 次运行</p>
          <p className="mt-1 text-muted-foreground">点击查看{data.step === 1 ? "当日" : "本期"}账目</p>
        </div>
      )}
    </div>
  )
}

const columns = { runs: "运行", tokens: "Token", cost: "费用", duration: "平均耗时", ttft: "首字", speed: "速度" }
type Column = keyof typeof columns
const columnKeys = Object.keys(columns) as Column[]
const tableGroups = { agent: "按智能体", model: "按模型" }
function stats(rows: Row[]) {
  return {
    runs: measure(rows, "runs"), tokens: measure(rows, "tokens"), cost: measure(rows, "cost"),
    duration: measure(rows, "duration", true), ttft: measure(rows, "ttft", true), speed: measure(rows, "speed", true),
  }
}
function Values({ values }: { values: ReturnType<typeof stats> }) {
  return columnKeys.map((field) => (
    <td key={field} title={values[field].value === null ? "未统计" : `${values[field].count} 次有记录`}>
      {display(field, values[field])}
    </td>
  ))
}
function Breakdown({ rows, color, hasModels }: { rows: Row[]; color: Colors; hasModels: boolean }) {
  const [selected, setSelected] = React.useState<keyof typeof tableGroups>("agent")
  const by = hasModels ? selected : "agent"
  const [sort, setSort] = React.useState<Column | "name">("runs")
  const [ascending, setAscending] = React.useState(false)
  const headers = { name: dimensions[by], ...columns }
  const groups = groupsFor(rows, by, color).map((group) => ({ ...group, stats: stats(group.rows) }))
  groups.sort((a, b) => {
    const sign = ascending ? 1 : -1
    if (sort === "name") return sign * a.name.localeCompare(b.name, "zh")
    const x = a.stats[sort].value, y = b.stats[sort].value
    if (x === null || y === null) return Number(x === null) - Number(y === null)
    return sign * (x - y)
  })
  return (
    <section data-slot="research-ledger-table" aria-label="智能体明细" className={card}>
      <Heading title="智能体明细" subtitle="点表头重新排序。— 表示未统计，平均值只计入有记录的运行。">
        <Segments label="明细口径" options={tableGroups} value={by} onChange={setSelected} disabled={hasModels ? [] : ["model"]} />
      </Heading>
      {!rows.length ? <Quiet>本期内还没有可汇总的运行。</Quiet> : (
        <div className="overflow-x-auto">
          <table className={cn(tableClass, "text-right [&_th]:text-right")}>
            <thead>
              <tr>
                {(Object.keys(headers) as (keyof typeof headers)[]).map((field) => (
                  <th scope="col" key={field} aria-sort={sort !== field ? undefined : ascending ? "ascending" : "descending"}>
                    <button
                      onClick={() => {
                        setAscending(field === sort ? !ascending : field === "name")
                        setSort(field)
                      }}
                      type="button" data-sort={field}
                      className={cn("flex w-full cursor-pointer items-center gap-1 hover:text-foreground", field !== "name" && "justify-end", sort === field && "font-semibold text-foreground")}
                    >
                      {headers[field]}
                      {sort === field && (ascending ? <ArrowUpIcon aria-hidden className="size-3" /> : <ArrowDownIcon aria-hidden className="size-3" />)}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {groups.map((group) => (
                <tr key={group.key}>
                  <td className="text-left"><span className="inline-flex items-center gap-2 font-medium">{dot(group.color)}<span className="max-w-52 truncate" title={group.name}>{group.name}</span></span></td>
                  <Values values={group.stats} />
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t font-semibold"><tr><td className="text-left">合计</td><Values values={stats(rows)} /></tr></tfoot>
          </table>
        </div>
      )}
    </section>
  )
}
function Quiet({ children }: { children: React.ReactNode }) {
  return <p className="py-5 text-center text-sm text-muted-foreground">{children}</p>
}
function Flow({ rows, color }: { rows: Row[]; color: Colors }) {
  const { columns, height, total, completed, links } = dispatchFlow(rows)
  const x = (index: number) => `${(index * 100) / columns.length}%`
  return (
    <section data-slot="research-ledger-flow" aria-label="派活流向" className={card}>
      <Heading title="派活流向" subtitle="仅展示记录了上级智能体的运行，线宽对应派活次数。" />
      {!total ? <Quiet>本期没有可追溯的派活记录。</Quiet> : (
        <>
          <div className="overflow-x-auto">
            <div className="relative" style={{ minWidth: columns.length * 218, height }}>
              <svg role="img" aria-label={links.map(({ a, b, count }) => `${a.name} → ${b.name} ${count} 次`).join("，")}
                className="absolute inset-0 size-full" viewBox={`0 0 ${100 * columns.length} ${height}`} preserveAspectRatio="none">
                {links.map(({ a, b, start, end, thickness, count }) => {
                  const mid = a.x * 100 + 50
                  return (
                    <path key={JSON.stringify([a.key, b.key])} d={`M${a.x * 100},${start} C${mid},${start} ${mid},${end} ${b.x * 100},${end}`}
                      stroke={color(b.key)} strokeOpacity={.45} strokeWidth={thickness} fill="none">
                      <title>{a.name} → {b.name} {count} 次</title>
                    </path>
                  )
                })}
              </svg>
              {columns.map((column) => column.map((node) => (
                <div className="absolute" key={`${node.x}:${node.key}`} style={{ left: x(node.x), top: node.y, width: x(1) }}>
                  <span className="absolute -top-6 flex w-full items-center gap-1.5 pr-2 text-sm">
                    <span title={node.name} className="truncate font-medium">{node.name}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {node.from ? `${node.from} 次` : ""}{node.to ? ` · ${node.from ? "转派" : "派出"} ${node.to} 次` : ""}
                    </span>
                  </span>
                  <span className="block w-2.5 rounded-sm" style={{ height: Math.max(2, node.height), background: color(node.key) }} />
                </div>
              )))}
            </div>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">记录派活 {total} 次 · 已完成 {completed}/{total} · 共 {links.length} 条派活路径</p>
        </>
      )}
    </section>
  )
}

const shades = ["bg-muted", "bg-chart-3/35", "bg-chart-3/55", "bg-chart-3/80", "bg-chart-3"]
const heatMetrics = { runs: "运行", tokens: "Token" }
function Heatmap({ rows, today }: { rows: Row[]; today: number }) {
  const [selected, setSelected] = React.useState<keyof typeof heatMetrics>("runs")
  const [hover, setHover] = React.useState<{ text: string; x: number; y: number } | null>(null)
  const cardRef = React.useRef<HTMLElement>(null)
  const { cells, active, week, month, best, end } = React.useMemo(() => heatmap(rows, today), [rows, today])
  const available = cells.some((cell) => cell.tokens.value !== null)
  const field = available ? selected : "runs"
  const values = cells.map((cell) => field === "runs" ? cell.runs : cell.tokens.value)
  const sorted = values.filter((value): value is number => value !== null && value > 0).sort((a, b) => a - b)
  const thresholds = [.35, .65, .88].map((fraction) => sorted[Math.floor(sorted.length * fraction)] ?? 0)
  const names = Array.from({ length: 53 }, (_, index) => dayDate(cells[index * 7]!.day))
  const partial = field === "tokens" && cells.some((cell) => cell.runs && (cell.tokens.partial || cell.tokens.value === null))
  return (
    <section data-slot="research-ledger-heatmap" aria-label="科研节律" className={cn(card, "relative")} ref={cardRef}>
      <Heading title="科研节律" subtitle={`最近 53 周的每日智能体运行${partial ? " · Token 仅部分统计，渐变表示未统计" : ""}`}>
        <Segments label="热力图指标" options={heatMetrics} value={field} disabled={available ? [] : ["tokens"]} onChange={setSelected} />
      </Heading>
      <div className="overflow-x-auto" onScroll={() => setHover(null)}>
        <div className="grid min-w-[41.25rem] gap-x-2 gap-y-1 px-1 pb-1 text-xs text-muted-foreground @[641px]/settings-body:grid-cols-[2.375rem_minmax(0,1fr)]">
          <span className="hidden @[641px]/settings-body:block" />
          <div className="grid grid-cols-[repeat(53,minmax(0,1fr))]" aria-hidden>
            {names.map((date, i) => (i === 0 || (i >= 3 && i < 51 && date.getUTCDate() <= 7)) && (
              <span key={i} style={{ gridColumnStart: i + 1 }} className="whitespace-nowrap">{date.getUTCMonth() + 1}月</span>
            ))}
          </div>
          <div aria-hidden className="hidden grid-rows-7 items-center @[641px]/settings-body:grid">
            <span>周一</span><span /><span>周三</span><span /><span>周五</span><span /><span>周日</span>
          </div>
          <div role="img" aria-label={`最近 53 周每日${heatMetrics[field]}热力图，共 ${active} 个活跃日`}
            onMouseLeave={() => setHover(null)} className="grid grid-flow-col grid-rows-7 auto-cols-fr gap-0.75">
            {cells.map(({ day, runs, tokens }, i) => {
              if (day > today) return <span key={day} aria-hidden className="aspect-square" />
              const value = values[i] ?? 0
              const level = value ? 1 + thresholds.filter((n) => value > n).length : 0
              const text = `${isoDay(day)} · ${runs ? `${runs} 次运行 · ${display("tokens", tokens)} Token` : "没有运行记录"}`
              return (
                <span key={day} data-date={isoDay(day)} aria-label={text}
                  onMouseEnter={(event) => {
                    const cardRect = cardRef.current?.getBoundingClientRect()
                    if (!cardRect) return
                    const rect = event.currentTarget.getBoundingClientRect()
                    setHover({ text, x: Math.max(8, Math.min(rect.left - cardRect.left, cardRect.width - 272)), y: rect.top - cardRect.top })
                  }}
                  className={cn("aspect-square min-w-0 rounded-xs", shades[level], day === today && "outline outline-offset-1 outline-foreground",
                    field === "tokens" && runs && tokens.value === null && "bg-linear-to-br from-muted via-muted-foreground/50 to-muted")}
                />
              )
            })}
          </div>
        </div>
      </div>
      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>本周 {week} 次 · 近 30 天 {month} 次 · 最长连续 {best} 天{best ? `（${shortDay(end - best + 1)} 至 ${shortDay(end)}）` : ""}</span>
        <span className="inline-flex items-center gap-1">少{shades.map((shade) => <i key={shade} className={cn("size-3 rounded-xs", shade)} />)}多</span>
      </div>
      {hover && <div role="tooltip" className={cn(tip, "-translate-y-full")} style={{ left: hover.x, top: hover.y - 6 }}>{hover.text}</div>}
    </section>
  )
}

const shortTime = new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false })
function Receipts({ rows, range, focus, period, clear, expanded, toggle, color, openSession, sectionRef }: {
  rows: Row[]; range: Range; focus: string | undefined; period: Period | null; clear: () => void
  expanded: boolean; toggle: () => void; color: Colors; openSession: Ledger["onOpenSession"]; sectionRef: React.Ref<HTMLElement>
}) {
  const filtered = rows.filter((row) => {
    const day = dayOf(row.startedAt)
    return !period || (day >= period.start && day <= period.end)
  }).sort((a, b) => b.startedAt - a.startedAt)
  const visible = expanded ? filtered : filtered.slice(0, 6)
  return (
    <section data-slot="research-ledger-receipts" aria-label="账目明细" ref={sectionRef} tabIndex={-1} className={cn(card, "scroll-mt-3 outline-none")}>
      <Heading title="账目明细" subtitle={`${ranges[range]}${focus ? ` · ${focus}` : ""} · ${filtered.length} 条`}>
        {period && <Filter label="清除日期筛选" clear={clear}>{period.label}</Filter>}
      </Heading>
      {!visible.length ? <Quiet>这个范围内没有账目。</Quiet> : (
        <div className="overflow-x-auto">
          <table className={cn(tableClass, "text-left [&_th]:text-left")}>
            <thead>
              <tr>
                <th scope="col">时间</th><th scope="col">智能体</th>
                <th scope="col" className="hidden @[1081px]/settings-body:table-cell">课题 · 节点</th>
                <th scope="col">本次做了什么</th><th scope="col">状态</th><th scope="col">Token</th>
                <th scope="col" className="hidden @[921px]/settings-body:table-cell">耗时</th>
                <th scope="col"><span className="sr-only">会话</span></th>
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => {
                const topic = [row.topicTitle, row.objectTitle].filter(Boolean).join(" · ")
                const session = row.sessionId
                return (
                  <tr key={row.id}>
                    <td className="text-muted-foreground" title={new Date(row.startedAt).toLocaleString("zh-CN")}>{shortTime.format(row.startedAt)}</td>
                    <td>
                      <span className="inline-flex items-center gap-2 font-medium">
                        {dot(color(row.agentId))}<span className="max-w-32 truncate" title={[row.agentName, row.model].filter(Boolean).join(" · ")}>{row.agentName}</span>
                      </span>
                    </td>
                    <td title={topic} className="hidden max-w-40 truncate @[1081px]/settings-body:table-cell">{topic || "—"}</td>
                    <td className="max-w-[min(420px,28cqw)] truncate" title={row.summary}>
                      {row.summary || "未记录摘要"}
                      {topic && <div className="truncate text-xs text-muted-foreground @[1081px]/settings-body:hidden" title={topic}>{topic}</div>}
                    </td>
                    <td>
                      <span className={cn("inline-flex items-center gap-1.5 rounded-full bg-muted px-2 py-0.5 text-xs", statusTone[row.status])}>
                        <span className="size-1.5 rounded-full bg-current" />{statusText[row.status]}
                      </span>
                      {row.degradedReason && <p className="max-w-36 truncate text-xs text-warning" title={row.degradedReason}>降级 · {row.degradedReason}</p>}
                    </td>
                    <td>{display("tokens", measure([row], "tokens"))}</td>
                    <td className="hidden @[921px]/settings-body:table-cell">{row.durationMs === null ? "—" : format("duration", row.durationMs)}</td>
                    <td>
                      {session && openSession ? (
                        <Button type="button" variant="ghost" size="icon-xs" data-slot="research-ledger-open-session"
                          aria-label="打开这条运行对应的会话" title="打开这条运行对应的会话" onClick={() => openSession(session)}>
                          <ArrowUpRightIcon aria-hidden />
                        </Button>
                      ) : <span title="此运行没有可打开的会话">—</span>}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {filtered.length > 6 && (
        <div className="mt-2.5 flex justify-center">
          <Button data-slot="research-ledger-more" type="button" variant="outline" size="sm" aria-expanded={expanded} onClick={toggle}>
            {expanded ? "收起账目" : `展开全部 ${filtered.length} 条`}<ChevronDownIcon aria-hidden className={expanded ? "rotate-180" : undefined} />
          </Button>
        </div>
      )}
    </section>
  )
}

function summary(rows: Row[], range: Range) {
  const agents = new Set(rows.map((row) => row.agentId))
  const anchors = measure(rows, "anchors"), deliverables = measure(rows, "deliverables")
  return [
    `${ranges[range]}，${agents.size} 个智能体共运行 ${rows.length} 次`,
    anchors.value !== null && `出处核验 ${display("anchors", anchors)} 条次`,
    deliverables.value !== null && `${display("deliverables", deliverables)} 个报告版本通过出处审计`,
  ].filter(Boolean).join("，") + "。"
}

const chartOptions = { bar: "柱状", line: "折线" }
export function ResearchLedger({ ledger, closeSettings, showDiagnostics }: {
  ledger: Ledger | undefined; closeSettings: () => void; showDiagnostics: () => void
}) {
  const [range, setRange] = React.useState<Range>("month")
  const [selectedMetric, setMetric] = React.useState<Metric>("tokens")
  const [selectedDimension, setDimension] = React.useState<Dimension>("agent")
  const [chart, setChart] = React.useState<keyof typeof chartOptions>("bar")
  const [selectedKey, setFocus] = React.useState<string | null>(null)
  const [period, setPeriod] = React.useState<Period | null>(null)
  const [expanded, setExpanded] = React.useState(false)
  const receipts = React.useRef<HTMLElement>(null)
  const refresh = ledger?.onRefresh
  const requested = React.useRef<Ledger["onRefresh"]>(undefined)
  React.useEffect(() => {
    if (requested.current === refresh) return
    requested.current = refresh
    refresh?.()
  }, [refresh])
  React.useEffect(() => {
    if (!period) return
    receipts.current?.focus({ preventScroll: true })
    receipts.current?.scrollIntoView?.({ block: "start" })
  }, [period])

  function resetPeriod(next: Period | null = null) {
    setPeriod(next)
    setExpanded(Boolean(next))
  }
  function selectFocus(key: string | null) {
    setFocus(key)
    resetPeriod()
  }
  const today = ledger ? dayOf(ledger.asOf) : NaN
  const rows = React.useMemo(() => inRange(ledger?.rows ?? [], today, range), [ledger?.rows, today, range])
  const color = React.useMemo(() => colors(ledger?.rows ?? []), [ledger?.rows])
  const hasModels = rows.some((row) => row.model)
  const dimension = !hasModels && (selectedDimension === "model" || selectedDimension === "agentModel") ? "agent" : selectedDimension
  const metric = measure(rows, selectedMetric).value === null ? "runs" : selectedMetric
  const series = React.useMemo(() => rank(rows, dimension, metric, color), [rows, dimension, metric, color])
  const focused = series.find((item) => item.key === selectedKey)
  const trend = React.useMemo(() => rows.length ? buckets(rows, today, range, metric, focused ? [focused] : series) : null, [rows, today, range, metric, focused, series])
  const loading = ledger?.loading && !ledger.rows.length
  const unavailable = !ledger || !Number.isFinite(today) || ledger.asOf <= 0 || (ledger.degraded && !ledger.rows.length)
  const diagnostics = ledger?.onOpenDiagnostics ?? showDiagnostics
  const active = !loading && !unavailable
  const hasData = active && !!ledger?.rows.length
  const openSession = ledger?.onOpenSession
  const start = ledger?.onStartConversation
  return (
    <>
      <section data-slot="research-ledger" aria-label="人机科研贡献账本" aria-busy={!!ledger?.loading} className={card}>
        <Heading title="人机科研贡献账本" subtitle={
          <div className="[overflow-wrap:anywhere]">
            {active && <p className="mt-1 text-sm">{rows.length ? summary(rows, range) : hasData ? `${ranges[range]}内未记录运行。` : "账本从首轮会话开始记录。"}</p>}
            {ledger?.truncated && <p className="mt-1 text-warning">账本已截断，所有图表仅统计已读取的 {ledger.rows.length} 条记录。</p>}
            {ledger?.degraded && <p role="alert" className="mt-1 text-warning">统计降级：{ledger.reason || "部分记录不可用"}</p>}
          </div>
        }>
          <div className="flex max-w-full flex-wrap items-center gap-2">
            {active && <Segments label="统计时间范围" options={ranges} value={range} onChange={(next) => { setRange(next); selectFocus(null) }} />}
            {refresh && (
              <Button type="button" size="icon-sm" variant="ghost" data-slot="research-ledger-refresh" disabled={ledger?.loading}
                title="刷新运行账本" aria-label={ledger?.loading ? "正在刷新运行账本" : "刷新运行账本"} onClick={() => refresh()}>
                <RefreshCwIcon aria-hidden className={ledger?.loading ? "motion-safe:animate-spin" : undefined} />
              </Button>
            )}
          </div>
        </Heading>
        {active && <Tiles rows={rows} metric={metric} select={(next) => { setMetric(next); selectFocus(null) }} />}
        {loading ? (
          <div role="status" className="grid gap-3 text-xs text-muted-foreground">
            正在读取运行账本…<Skeleton className="h-20" /><Skeleton className="h-64" />
          </div>
        ) : !active || !trend ? (
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-dashed border-border/75 bg-muted/20 px-4 py-5">
            <div className="flex min-w-0 items-start gap-3">
              <span className="grid size-9 shrink-0 place-items-center rounded-lg border border-border/70 bg-card text-muted-foreground">
                <BotIcon aria-hidden strokeWidth={1.5} className="size-4" />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground">
                  {unavailable ? "当前无法读取运行账本" : hasData ? "本期内没有运行记录" : "尚无智能体运行记录"}
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {unavailable ? "请检查数据仓与环境状态后重试。" : hasData ? "可切换时间范围查看更早的运行。" : "发起会话后，这里会展示智能体用量、派活与证据贡献。"}
                </p>
              </div>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              {start ? (
                <Button type="button" size="sm" onClick={() => { start(); closeSettings() }}>
                  开始科研对话
                </Button>
              ) : null}
              <Button type="button" size="sm" variant="outline" onClick={diagnostics}>
                先看环境是否就绪
              </Button>
            </div>
          </div>
        ) : (
          <div className="mt-3.5 grid gap-x-5 gap-y-2 @[921px]/settings-body:grid-cols-[minmax(0,1fr)_300px]">
            <div className="flex min-w-0 flex-col">
              <div className="flex flex-wrap items-end justify-between gap-2">
                <div>
                  <p className="text-sm font-semibold">智能体用量趋势</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {trend.step === 1 ? "按天" : trend.step === 7 ? "按周" : `每 ${trend.step / 7} 周`} · 按{dimensions[dimension]}拆分 · 前五名单列，其余归入「其他」
                  </p>
                </div>
                <div className="flex max-w-full flex-wrap items-center gap-2">
                  {focused && <Filter label={`取消只看 ${focused.name}`} clear={() => selectFocus(null)}>{`只看：${focused.name}`}</Filter>}
                  <Segments label="图表类型" options={chartOptions} value={chart} onChange={setChart} />
                  <Segments label="拆分维度" options={dimensions} value={dimension} disabled={hasModels ? [] : ["model", "agentModel"]}
                    onChange={(next) => { setDimension(next); selectFocus(null) }} />
                </div>
              </div>
              <Trend data={trend} series={focused ? [focused] : series} chart={chart} metric={metric} onSelect={resetPeriod} />
            </div>
            <Ranking series={series} metric={metric} focus={focused?.key ?? null} select={selectFocus} />
          </div>
        )}
      </section>
      {hasData && ledger && (
        <>
          <Breakdown rows={rows} color={color} hasModels={hasModels} />
          <Flow rows={rows} color={color} />
          <Heatmap rows={ledger.rows} today={today} />
          <Receipts rows={focused?.rows ?? rows} range={range} focus={focused?.name} period={period} color={color}
            sectionRef={receipts} clear={() => resetPeriod()} expanded={expanded} toggle={() => setExpanded(!expanded)}
            openSession={openSession ? (sessionId) => { openSession(sessionId); closeSettings() } : undefined} />
        </>
      )}
    </>
  )
}
