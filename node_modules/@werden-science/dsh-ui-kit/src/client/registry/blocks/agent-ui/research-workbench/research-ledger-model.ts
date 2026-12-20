import type { ResearchContributionRow as Row } from "./research-types.ts"

export const metrics = {
  runs: "运行", tokens: "Token", cost: "费用", duration: "耗时", anchors: "核实锚点", deliverables: "交付物",
} as const
export type Metric = keyof typeof metrics
export const dimensions = { agent: "智能体", agentModel: "智能体·模型", model: "模型", topic: "课题" }
export type Dimension = keyof typeof dimensions
export const ranges = { week: "近 7 天", month: "近 30 天", all: "全部" }
export type Range = keyof typeof ranges
export type Field = Metric | "ttft" | "speed" | "input" | "output"

// A local civil day number, not an elapsed 24-hour interval. DST days can have 23 or 25 hours.
const DAY = 86_400_000
export function dayOf(time: number) {
  const date = new Date(time)
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY
}
export const dayDate = (day: number) => new Date(day * DAY)
export const monday = (day: number) => day - (dayDate(day).getUTCDay() + 6) % 7
export const isoDay = (day: number) => dayDate(day).toISOString().slice(0, 10)
export function shortDay(day: number) {
  const date = dayDate(day)
  return `${date.getUTCMonth() + 1}/${date.getUTCDate()}`
}
export function inRange(rows: Row[], today: number, range: Range) {
  const start = range === "all" ? -Infinity : today - (range === "month" ? 29 : 6)
  return rows.filter((row) => {
    const day = dayOf(row.startedAt)
    return day >= start && day <= today
  })
}

const fields: Record<Exclude<Field, "runs" | "tokens">, (row: Row) => number | null> = {
  cost: (r) => r.costCny,
  duration: (r) => r.durationMs,
  anchors: (r) => r.verifiedAnchors,
  deliverables: (r) => r.deliverables,
  ttft: (r) => r.ttftMs,
  speed: (r) => r.tokensPerSecond,
  input: (r) => r.tokensIn,
  output: (r) => r.tokensOut,
}

/** Coverage and value travel together. Zero is a measurement; null is not. */
export function measure(rows: Row[], field: Field, mean = false) {
  if (field === "runs") return { value: rows.length, partial: false, count: rows.length }
  let sum = 0, count = 0, incomplete = false
  for (const row of rows) {
    if (field === "tokens") {
      if (row.tokensIn === null || row.tokensOut === null) incomplete = true
      if (row.tokensIn === null && row.tokensOut === null) continue
      sum += (row.tokensIn ?? 0) + (row.tokensOut ?? 0)
    } else {
      const value = fields[field](row)
      if (value === null) continue
      sum += value
    }
    count++
  }
  return {
    value: !count ? null : mean ? sum / count : sum,
    partial: count > 0 && (incomplete || count < rows.length),
    count,
  }
}
export type Measurement = ReturnType<typeof measure>

const trim = (value: number) => Number(value.toFixed(1)).toString()
export function compact(value: number) {
  if (value >= 1e9) return `${trim(value / 1e9)}B`
  if (value >= 1e6) return `${trim(value / 1e6)}M`
  if (value >= 1e3) return `${trim(value / 1e3)}K`
  return trim(value)
}
export function format(field: Field, value: number) {
  switch (field) {
    case "cost": return value > 0 && value < .01 ? "<¥0.01" : `¥${value.toFixed(2)}`
    case "duration":
    case "ttft":
      if (value < 1_000) return `${Math.round(value)} 毫秒`
      if (value < 60_000) return `${trim(value / 1_000)} 秒`
      if (value < 3_600_000) return `${trim(value / 60_000)} 分`
      return `${trim(value / 3_600_000)} 小时`
    case "speed": return `${trim(value)} tok/s`
    case "input":
    case "output":
    case "tokens": return compact(value)
    default: return value.toLocaleString("zh-CN")
  }
}
export function display(field: Field, { value, partial }: Measurement) {
  return value === null ? "—" : format(field, value) + (partial ? "（部分）" : "")
}

export function groupBy<T>(rows: Row[], keyOf: (row: Row) => T) {
  const groups = new Map<T, Row[]>()
  for (const row of rows) {
    const key = keyOf(row)
    const existing = groups.get(key)
    if (existing) existing.push(row)
    else groups.set(key, [row])
  }
  return groups
}

// Group by stable identities, never by mutable display names or unescaped concatenations.
function identity(row: Row, dimension: Dimension) {
  switch (dimension) {
    case "agent": return JSON.stringify([dimension, row.agentId])
    case "model": return JSON.stringify([dimension, row.model])
    case "agentModel": return JSON.stringify([dimension, row.agentId, row.model])
    case "topic": return JSON.stringify([dimension, row.topicId])
  }
}
function label(row: Row, dimension: Dimension) {
  switch (dimension) {
    case "agent": return row.agentName
    case "model": return row.model || "未记录模型"
    case "agentModel": return `${row.agentName} · ${row.model || "未记录模型"}`
    case "topic": return row.topicTitle || "未记录课题"
  }
}
const palette = ["var(--chart-3)", "var(--success)", "var(--warning)", "var(--chart-1)", "var(--chart-5)", "var(--info)", "var(--chart-2)", "var(--chart-4)"]
export function colors(rows: Row[]) {
  const colors = new Map<string, string>()
  for (const dimension of ["agent", "model", "agentModel", "topic"] as const) {
    const keys = new Set(rows.map((row) => identity(row, dimension)))
    if (dimension === "agent") {
      for (const row of rows) if (row.parentAgentId) keys.add(JSON.stringify([dimension, row.parentAgentId]))
    }
    Array.from(keys).sort().forEach((key, i) => colors.set(key, palette[i % palette.length] ?? "var(--chart-3)"))
  }
  return (agentId: string, row?: Row, dimension?: Dimension) =>
    colors.get(row && dimension ? identity(row, dimension) : JSON.stringify(["agent", agentId])) ?? "var(--muted-foreground)"
}
export type Colors = ReturnType<typeof colors>
export function groupsFor(rows: Row[], dimension: Dimension, color: Colors) {
  return Array.from(groupBy(rows, (row) => identity(row, dimension)), ([key, group]) => {
    const first = group[0]!
    return { key, name: label(first, dimension), color: color(first.agentId, first, dimension), rows: group }
  })
}
export function rank(rows: Row[], dimension: Dimension, metric: Metric, color: Colors) {
  const sorted = groupsFor(rows, dimension, color)
    .map((group) => ({ ...group, total: measure(group.rows, metric) }))
    .sort((a, b) => (b.total.value ?? -1) - (a.total.value ?? -1))
  const result = sorted.slice(0, 5)
  if (sorted.length > 5) {
    const rest = sorted.slice(5).flatMap((item) => item.rows)
    result.push({ key: "other", name: "其他", color: "var(--muted-foreground)", rows: rest, total: measure(rest, metric) })
  }
  return result
}
export type Series = ReturnType<typeof rank>

export interface Period { start: number; end: number; label: string }
export function buckets(rows: Row[], today: number, range: Range, metric: Metric, series: Series) {
  const first = rows.reduce((min, row) => Math.min(min, dayOf(row.startedAt)), today)
  const start = range === "all" ? monday(first) : today - (range === "week" ? 6 : 29)
  // All-time totals must include runs older than the independent 53-week heatmap.
  const step = range === "all" ? 7 * Math.ceil((today - start + 1) / (7 * 106)) : 1
  const cells = series.map((group) => groupBy(group.rows, (row) => Math.floor((dayOf(row.startedAt) - start) / step)))
  const list = Array.from({ length: Math.floor((today - start) / step) + 1 }, (_, index) => {
    const from = start + index * step, to = Math.min(today, from + step - 1)
    const period = { start: from, end: to, label: from === to ? isoDay(from) : `${isoDay(from)} 至 ${isoDay(to)}` }
    const groupRows = cells.map((groups) => groups.get(index) ?? [])
    const all = groupRows.flat()
    const values = groupRows.map((items) => items.length ? measure(items, metric).value : 0)
    return { period, values, runs: all.length, total: measure(all, metric) }
  })
  return { list, step }
}

export function heatmap(rows: Row[], today: number) {
  const start = monday(today) - 52 * 7
  const days = groupBy(rows, (row) => dayOf(row.startedAt))
  let week = 0, month = 0, best = 0, streak = 0, end = 0, active = 0
  const cells = Array.from({ length: 53 * 7 }, (_, index) => {
    const day = start + index
    const group = day > today ? [] : days.get(day) ?? []
    if (day >= monday(today)) week += group.length
    if (day >= today - 29) month += group.length
    if (group.length) active++
    streak = group.length ? streak + 1 : 0
    if (streak > best) { best = streak; end = day }
    return { day, runs: group.length, tokens: measure(group, "tokens") }
  })
  return { cells, active, week, month, best, end }
}

/** Build only observed parent → child pairs. Recursive delegation or cycles in the
 * agent projection can't be ordered, so show those snapshots in two columns. */
export function dispatchFlow(rows: Row[]) {
  const children = rows.filter((row) => row.parentAgentId)
  const names = new Map<string, string>()
  const incoming = new Map<string, number>(), outgoing = new Map<string, number>()
  const edges = Array.from(groupBy(children, (row) => JSON.stringify([row.parentAgentId, row.agentId])).values(), (group) => {
    const first = group[0]!, source = first.parentAgentId!, target = first.agentId
    if (!names.has(source)) names.set(source, first.parentAgentName || source)
    names.set(target, first.agentName)
    incoming.set(target, (incoming.get(target) ?? 0) + group.length)
    outgoing.set(source, (outgoing.get(source) ?? 0) + group.length)
    return { source, target, count: group.length }
  }).sort((a, b) => b.count - a.count)
  const depth = new Map<string, number>()
  const waiting = new Map(incoming)
  const queue = Array.from(names.keys()).filter((key) => !incoming.has(key))
  const outgoingEdges = new Map<string, typeof edges>()
  for (const edge of edges) {
    const list = outgoingEdges.get(edge.source)
    if (list) list.push(edge)
    else outgoingEdges.set(edge.source, [edge])
  }
  for (const key of queue) {
    for (const edge of outgoingEdges.get(key) ?? []) {
      depth.set(edge.target, Math.max(depth.get(edge.target) ?? 0, (depth.get(key) ?? 0) + 1))
      const remaining = (waiting.get(edge.target) ?? 0) - edge.count
      waiting.set(edge.target, remaining)
      if (!remaining) queue.push(edge.target)
    }
  }
  const twoSides = queue.length !== names.size || edges.some(({ source, target }) => depth.get(target) !== (depth.get(source) ?? 0) + 1)
  const columns = Array.from({ length: twoSides ? 2 : Math.max(1, ...depth.values()) + 1 }, (_, index) => {
    const entries = Array.from(names).filter(([key]) => twoSides
      ? (index ? incoming : outgoing).has(key) : (depth.get(key) ?? 0) === index)
    return entries.map(([key, name]) => {
      const from = twoSides && !index ? 0 : incoming.get(key) ?? 0
      const to = twoSides && index ? 0 : outgoing.get(key) ?? 0
      return { key, name, from, to, weight: Math.max(from, to), x: index, y: 0, height: 0, sent: 0, received: 0 }
    }).sort((a, b) => b.weight - a.weight)
  })
  const height = Math.max(252, ...columns.map((column) => column.length * 42))
  const scale = Math.min(...columns.map((column) => (height - 32 * column.length) / Math.max(1, column.reduce((sum, node) => sum + node.weight, 0))))
  const senders = new Map<string, typeof columns[number][number]>(), receivers = new Map<string, typeof columns[number][number]>()
  for (const column of columns) {
    let cursor = 26
    for (const node of column) {
      node.y = cursor
      node.height = node.weight * scale
      cursor += node.height + 32
      if (node.from) receivers.set(node.key, node)
      if (node.to) senders.set(node.key, node)
    }
  }
  const links = edges.map(({ source, target, count }) => {
    const a = senders.get(source)!, b = receivers.get(target)!, thickness = count * scale
    const start = a.y + a.sent + thickness / 2, end = b.y + b.received + thickness / 2
    a.sent += thickness
    b.received += thickness
    return { a, b, start, end, thickness, count }
  })
  return { columns, height, links, total: children.length, completed: children.filter((row) => row.status === "completed").length }
}
