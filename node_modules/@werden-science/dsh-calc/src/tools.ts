import { defineTool, ToolArgsError } from '@deepseek-ai/dsh-tools'
import { resolveDate } from './calendar.ts'
import { evaluate, exact, formatDecimal, type Limits } from './rational.ts'
import { convert, isTemperature, present, temperature } from './units.ts'

export interface CalcSettings extends Limits {
  readonly maxExpressionLength: number
  readonly places: number
}

const text = { type: 'text' as const }

function shown(exactText: string, decimal: string, rounded: boolean | undefined, extra = ''): string {
  return `${exactText} = ${decimal}${rounded ? ' (rounded)' : ''}${extra}`
}

function placesOf(requested: number | undefined, fallback: number): number {
  const places = requested ?? fallback
  if (!Number.isInteger(places) || places < 0 || places > 40) throw new ToolArgsError(['places 必须是 0 到 40 的整数'])
  return places
}

export function calcEvalTool(settings: CalcSettings) {
  return defineTool({
    name: 'calc_eval',
    description: '有理数精确计算。sqrt(x) 和非负底数的非整数幂返回浮点近似值。支持 + - * / % ^、括号、科学计数法和 abs floor ceil round trunc min max gcd lcm fact。不支持数组统计（均值/标准差/置信区间请用 Python）。',
    parameters: {
      expression: { type: 'string', required: true, description: '例如 0.1+0.2 或 2^128/3' },
      places: { type: 'number', description: '十进制最多保留的小数位，默认 20。' },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: {
        exact: { type: 'string' },
        approximate: { type: 'boolean' },
        decimal: { type: 'string', required: true },
        rounded: { type: 'boolean' },
      } },
      render: (_args, value) => [{ ...text, text: value.approximate ? '≈ ' + value.decimal : shown(value.exact!, value.decimal, value.rounded) }],
      presentationMeta: (_args, value) => ({ ...value }),
    },
    async execute(args, exec) {
      exec.signal.throwIfAborted()
      const places = placesOf(args.places, settings.places)
      const value = evaluate(args.expression, settings, settings.maxExpressionLength)
      const rendered = formatDecimal(value, places)
      const precision = value.approximate ? { approximate: true as const } : { exact: exact(value) }
      return { ...precision, decimal: rendered.decimal, ...(rendered.rounded ? { rounded: true as const } : {}) }
    },
  })
}

export function calcConvertTool(settings: CalcSettings) {
  return defineTool({
    name: 'calc_convert',
    description: '精确换算数据、时间、长度、质量、角度、CSS 和温度。value 可以是表达式。',
    parameters: {
      value: { type: 'string', required: true, description: '数值或表达式，例如 3*1024' },
      from: { type: 'string', required: true, description: '源单位，例如 GiB 或 C' },
      to: { type: 'string', required: true, description: '目标单位，例如 MB 或 F' },
      places: { type: 'number', description: '十进制最多保留的小数位，默认 20。' },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: {
        exact: { type: 'string', required: true },
        decimal: { type: 'string', required: true },
        unit: { type: 'string', required: true },
        rounded: { type: 'boolean' },
      } },
      render: (_args, value) => [{ ...text, text: shown(value.exact, value.decimal, value.rounded, ` ${value.unit}`) }],
      presentationMeta: (_args, value) => ({ exact: value.exact, decimal: value.decimal, unit: value.unit }),
    },
    async execute(args, exec) {
      exec.signal.throwIfAborted()
      const places = placesOf(args.places, settings.places)
      const converted = isTemperature(args.from) || isTemperature(args.to)
        ? temperature(args.value, args.from, args.to, settings, settings.maxExpressionLength)
        : convert(args.value, args.from, args.to, settings, settings.maxExpressionLength)
      return { ...present(converted.value, places), unit: converted.unit }
    },
  })
}

export function calcDateTool() {
  return defineTool({
    name: 'calc_date',
    description: '按真实日历做日期加减和间隔。1d 跨夏令时仍是当地的一天；没有时区时按 UTC。',
    parameters: {
      date: { type: 'string', description: 'ISO 8601、unix 秒或毫秒，或 now。默认 now。' },
      add: { type: 'string', description: '时长，例如 3d 4h、-90m、1y2mo 或 P1DT2H。' },
      to: { type: 'string', description: '第二个日期。返回两者间隔。' },
      timeZone: { type: 'string', description: 'IANA 时区，例如 Asia/Shanghai。' },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: {
        iso: { type: 'string', required: true },
        local: { type: 'string', required: true },
        timeZone: { type: 'string', required: true },
        weekday: { type: 'string', required: true },
        isoWeek: { type: 'string', required: true },
        dayOfYear: { type: 'number', required: true },
        unixSeconds: { type: 'number', required: true },
        unixMillis: { type: 'number', required: true },
        between: { type: 'object', additionalProperties: false, properties: {
          milliseconds: { type: 'number', required: true },
          days: { type: 'number', required: true },
          hours: { type: 'number', required: true },
          minutes: { type: 'number', required: true },
          seconds: { type: 'number', required: true },
          calendarYears: { type: 'number', required: true },
          calendarMonths: { type: 'number', required: true },
          calendarDays: { type: 'number', required: true },
        } },
      } },
      render: (_args, value) => [{ ...text, text: value.between
        ? `${value.local} ${value.timeZone}; between ${value.between.calendarYears}y ${value.between.calendarMonths}mo ${value.between.calendarDays}d`
        : `${value.local} ${value.weekday} ${value.timeZone}` }],
      presentationMeta: (_args, value) => ({ local: value.local, timeZone: value.timeZone, iso: value.iso }),
    },
    async execute(args, exec) {
      exec.signal.throwIfAborted()
      return resolveDate(args, Date.now())
    },
  })
}
