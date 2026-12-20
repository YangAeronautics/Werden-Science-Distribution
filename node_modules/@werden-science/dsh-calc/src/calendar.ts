import { CalcError } from './errors.ts'

export interface Wall {
  readonly year: number
  readonly month: number
  readonly day: number
  readonly hour: number
  readonly minute: number
  readonly second: number
}

export interface DateSpan {
  readonly milliseconds: number
  readonly days: number
  readonly hours: number
  readonly minutes: number
  readonly seconds: number
  readonly calendarYears: number
  readonly calendarMonths: number
  readonly calendarDays: number
}

export interface DateValue {
  readonly iso: string
  readonly local: string
  readonly timeZone: string
  readonly weekday: string
  readonly isoWeek: string
  readonly dayOfYear: number
  readonly unixSeconds: number
  readonly unixMillis: number
  readonly between?: DateSpan
}

interface Duration { years: number, months: number, days: number, millis: number }

const DAY_MS = 86_400_000

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

function assertZone(timeZone: string): void {
  try {
    Intl.DateTimeFormat('en-US', { timeZone }).format(0)
  } catch (error) {
    if (error instanceof RangeError) throw new CalcError(`未知时区 ${timeZone}`, 'CALC_UNKNOWN_TIME_ZONE')
    throw error
  }
}

function sameWall(left: Wall, right: Wall): boolean {
  return left.year === right.year && left.month === right.month && left.day === right.day
    && left.hour === right.hour && left.minute === right.minute && left.second === right.second
}

function utcToWall(utcMs: number, timeZone: string): Wall & { weekday: string } {
  const parts = new Map(new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', weekday: 'long',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(utcMs)).map(part => [part.type, part.value]))
  const year = Number(parts.get('year'))
  const month = Number(parts.get('month'))
  const day = Number(parts.get('day'))
  let hour = Number(parts.get('hour'))
  if (hour === 24) hour = 0
  return {
    year, month, day, hour,
    minute: Number(parts.get('minute')),
    second: Number(parts.get('second')),
    weekday: parts.get('weekday') ?? '',
  }
}

function offsetAt(utcMs: number, timeZone: string): number {
  const wall = utcToWall(utcMs, timeZone)
  return Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second) - utcMs
}

function wallToUtc(wall: Wall, timeZone: string): number {
  const asUtc = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second)
  let instant = asUtc - offsetAt(asUtc, timeZone)
  const corrected = asUtc - offsetAt(instant, timeZone)
  if (corrected !== instant) instant = corrected
  if (!sameWall(utcToWall(instant, timeZone), wall)) {
    for (let step = 60_000; step <= 3 * 3_600_000; step += 60_000) {
      const candidate = instant + step
      if (sameWall(utcToWall(candidate, timeZone), wall)) return candidate
    }
    throw new CalcError('这个当地时间不存在', 'CALC_INVALID_DATE')
  }
  return instant
}

function assertDate(wall: Wall): void {
  if (wall.month < 1 || wall.month > 12 || wall.day < 1 || wall.day > daysInMonth(wall.year, wall.month)) {
    throw new CalcError('日期不存在', 'CALC_INVALID_DATE')
  }
  if (wall.hour < 0 || wall.hour > 23 || wall.minute < 0 || wall.minute > 59 || wall.second < 0 || wall.second > 59) {
    throw new CalcError('时间不存在', 'CALC_INVALID_DATE')
  }
}

function parseInstant(text: string | undefined, timeZone: string, now: number): number {
  if (text === undefined || text.trim() === '' || text.trim() === 'now') return now
  const trimmed = text.trim()
  if (/^[+-]?\d+$/.test(trimmed)) {
    const numeric = Number(trimmed)
    if (!Number.isSafeInteger(numeric)) throw new CalcError('时间戳超出范围', 'CALC_INVALID_DATE')
    return Math.abs(numeric) < 1e11 ? numeric * 1000 : numeric
  }
  if (/[zZ]$|[+-]\d{2}:\d{2}$/.test(trimmed)) {
    const parsed = Date.parse(trimmed)
    if (Number.isNaN(parsed)) throw new CalcError(`无法解析日期 ${trimmed}`, 'CALC_INVALID_DATE')
    return parsed
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(trimmed)
  if (!match) throw new CalcError(`无法解析日期 ${trimmed}`, 'CALC_INVALID_DATE')
  const wall: Wall = {
    year: Number(match[1]), month: Number(match[2]), day: Number(match[3]),
    hour: Number(match[4] ?? 0), minute: Number(match[5] ?? 0), second: Number(match[6] ?? 0),
  }
  assertDate(wall)
  return wallToUtc(wall, timeZone)
}

function emptyDuration(): Duration {
  return { years: 0, months: 0, days: 0, millis: 0 }
}

function parseDuration(text: string): Duration {
  const compact = text.trim().replaceAll(/\s+/g, '')
  if (compact === '') throw new CalcError('时长不能为空', 'CALC_INVALID_DATE')
  if (/^[+-]?P/.test(compact)) return parseIsoDuration(compact)
  const pattern = /([+-]?\d+)(ns|us|ms|min|mo|wk|w|y|d|h|m|s)/y
  const duration = emptyDuration()
  let cursor = 0
  while (cursor < compact.length) {
    pattern.lastIndex = cursor
    const found = pattern.exec(compact)
    if (!found || found.index !== cursor || found[1] === undefined || found[2] === undefined) {
      throw new CalcError(`无法解析时长 ${text}`, 'CALC_INVALID_DATE')
    }
    applyUnit(duration, Number(found[1]), found[2])
    cursor = pattern.lastIndex
  }
  return duration
}

function parseIsoDuration(text: string): Duration {
  const negative = text.startsWith('-')
  const body = text.replace(/^[+-]/, '')
  const match = /^P(?:(\d+)Y)?(?:(\d+)M)?(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(body)
  if (!match || body === 'P' || body === 'PT') throw new CalcError(`无法解析时长 ${text}`, 'CALC_INVALID_DATE')
  const sign = negative ? -1 : 1
  const seconds = match[7] === undefined ? 0 : Number(match[7])
  if (!Number.isFinite(seconds)) throw new CalcError(`无法解析时长 ${text}`, 'CALC_INVALID_DATE')
  return {
    years: sign * Number(match[1] ?? 0),
    months: sign * Number(match[2] ?? 0),
    days: sign * (Number(match[3] ?? 0) * 7 + Number(match[4] ?? 0)),
    millis: sign * Math.round((Number(match[5] ?? 0) * 3_600_000) + (Number(match[6] ?? 0) * 60_000) + (seconds * 1000)),
  }
}

function applyUnit(duration: Duration, amount: number, unit: string): void {
  if (!Number.isInteger(amount)) throw new CalcError('时长必须是整数', 'CALC_INVALID_DATE')
  switch (unit) {
    case 'y': duration.years += amount; return
    case 'mo': duration.months += amount; return
    case 'w':
    case 'wk': duration.days += amount * 7; return
    case 'd': duration.days += amount; return
    case 'h': duration.millis += amount * 3_600_000; return
    case 'min':
    case 'm': duration.millis += amount * 60_000; return
    case 's': duration.millis += amount * 1000; return
    case 'ms': duration.millis += amount; return
    case 'us':
      if (amount % 1000 !== 0) throw new CalcError('日期计算只保留到毫秒', 'CALC_INVALID_DATE')
      duration.millis += amount / 1000
      return
    case 'ns':
      if (amount % 1_000_000 !== 0) throw new CalcError('日期计算只保留到毫秒', 'CALC_INVALID_DATE')
      duration.millis += amount / 1_000_000
      return
    default: throw new CalcError(`未知时长单位 ${unit}`, 'CALC_INVALID_DATE')
  }
}

function shift(wall: Wall, duration: Duration): Wall {
  let monthIndex = wall.month - 1 + duration.months
  let year = wall.year + duration.years + Math.floor(monthIndex / 12)
  monthIndex %= 12
  if (monthIndex < 0) {
    monthIndex += 12
    year -= 1
  }
  const month = monthIndex + 1
  const day = Math.min(wall.day, daysInMonth(year, month))
  const moved = new Date(Date.UTC(year, month - 1, day) + duration.days * DAY_MS)
  const clock = new Date(Date.UTC(moved.getUTCFullYear(), moved.getUTCMonth(), moved.getUTCDate(), wall.hour, wall.minute, wall.second) + duration.millis)
  return {
    year: clock.getUTCFullYear(),
    month: clock.getUTCMonth() + 1,
    day: clock.getUTCDate(),
    hour: clock.getUTCHours(),
    minute: clock.getUTCMinutes(),
    second: clock.getUTCSeconds(),
  }
}

function isoWeek(year: number, month: number, day: number): string {
  const date = new Date(Date.UTC(year, month - 1, day))
  const weekday = date.getUTCDay() || 7
  date.setUTCDate(date.getUTCDate() + 4 - weekday)
  const weekYear = date.getUTCFullYear()
  const yearStart = Date.UTC(weekYear, 0, 1)
  const week = Math.ceil((date.getTime() - yearStart) / DAY_MS / 7 + 1 / 7)
  return `${weekYear}-W${pad(week)}`
}

function dayOfYear(year: number, month: number, day: number): number {
  return Math.floor((Date.UTC(year, month - 1, day) - Date.UTC(year, 0, 1)) / DAY_MS) + 1
}

function describe(instant: number, timeZone: string): DateValue {
  const wall = utcToWall(instant, timeZone)
  return {
    iso: new Date(instant).toISOString(),
    local: `${wall.year}-${pad(wall.month)}-${pad(wall.day)}T${pad(wall.hour)}:${pad(wall.minute)}:${pad(wall.second)}`,
    timeZone,
    weekday: wall.weekday,
    isoWeek: isoWeek(wall.year, wall.month, wall.day),
    dayOfYear: dayOfYear(wall.year, wall.month, wall.day),
    unixSeconds: Math.floor(instant / 1000),
    unixMillis: instant,
  }
}

function span(start: number, end: number, timeZone: string): DateSpan {
  const delta = end - start
  const sign = delta < 0 ? -1 : 1
  const totalSeconds = Math.floor(Math.abs(delta) / 1000)
  const from = utcToWall(delta < 0 ? end : start, timeZone)
  const to = utcToWall(delta < 0 ? start : end, timeZone)
  let years = to.year - from.year
  let months = to.month - from.month
  let days = to.day - from.day
  if (days < 0) {
    months -= 1
    const previousMonth = to.month === 1 ? 12 : to.month - 1
    const previousYear = to.month === 1 ? to.year - 1 : to.year
    days += daysInMonth(previousYear, previousMonth)
  }
  if (months < 0) {
    years -= 1
    months += 12
  }
  return {
    milliseconds: delta,
    days: sign * Math.floor(totalSeconds / 86_400),
    hours: sign * Math.floor((totalSeconds % 86_400) / 3600),
    minutes: sign * Math.floor((totalSeconds % 3600) / 60),
    seconds: sign * (totalSeconds % 60),
    calendarYears: sign * years,
    calendarMonths: sign * months,
    calendarDays: sign * days,
  }
}

export function resolveDate(input: { date?: string, add?: string, to?: string, timeZone?: string }, now: number): DateValue {
  const timeZone = input.timeZone?.trim() || 'UTC'
  assertZone(timeZone)
  let instant = parseInstant(input.date, timeZone, now)
  if (input.add !== undefined && input.add.trim() !== '') {
    instant = wallToUtc(shift(utcToWall(instant, timeZone), parseDuration(input.add)), timeZone)
  }
  const value = describe(instant, timeZone)
  if (input.to === undefined || input.to.trim() === '') return value
  return { ...value, between: span(instant, parseInstant(input.to, timeZone, now), timeZone) }
}
