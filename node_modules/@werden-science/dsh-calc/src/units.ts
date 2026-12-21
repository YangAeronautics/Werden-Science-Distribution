import { CalcError } from './errors.ts'
import { div, evaluate as evaluateExpression, exact, formatDecimal, mul, rat, type Limits, type Rat } from './rational.ts'

// Unit conversions promise an exact factor and result.
function evaluate(expression: string, limits: Limits, maxLength: number): Rat {
  const value = evaluateExpression(expression, limits, maxLength)
  if (value.approximate) throw new CalcError('单位换算只接受精确有理数表达式', 'CALC_NON_INTEGER_POWER')
  return value
}

interface Factor { readonly dimension: string, readonly n: bigint, readonly d: bigint }

const LENGTH = 'length'
const DATA = 'data'
const TIME = 'time'
const MASS = 'mass'
const ANGLE = 'angle'

function factor(dimension: string, n: bigint, d = 1n): Factor {
  return { dimension, n, d }
}

const INCH = factor(LENGTH, 254n, 10000n)
const FOOT = factor(LENGTH, INCH.n * 12n, INCH.d)
const POUND = factor(MASS, 45359237n, 100000000n)
const MEGABYTE = 1000n ** 2n

const UNITS = new Map<string, Factor>([
  ['bit', factor(DATA, 1n, 8n)],
  ['B', factor(DATA, 1n)],
  ['kB', factor(DATA, 1000n)],
  ['MB', factor(DATA, MEGABYTE)],
  ['GB', factor(DATA, 1000n ** 3n)],
  ['TB', factor(DATA, 1000n ** 4n)],
  ['KiB', factor(DATA, 1024n)],
  ['MiB', factor(DATA, 1024n ** 2n)],
  ['GiB', factor(DATA, 1024n ** 3n)],
  ['TiB', factor(DATA, 1024n ** 4n)],
  ['kb', factor(DATA, 1000n, 8n)],
  ['Mb', factor(DATA, 1000n ** 2n, 8n)],
  ['Gb', factor(DATA, 1000n ** 3n, 8n)],
  ['ns', factor(TIME, 1n, 1000000000n)],
  ['us', factor(TIME, 1n, 1000000n)],
  ['ms', factor(TIME, 1n, 1000n)],
  ['s', factor(TIME, 1n)],
  ['min', factor(TIME, 60n)],
  ['h', factor(TIME, 3600n)],
  ['d', factor(TIME, 86400n)],
  ['wk', factor(TIME, 604800n)],
  ['nm', factor(LENGTH, 1n, 1000000000n)],
  ['um', factor(LENGTH, 1n, 1000000n)],
  ['mm', factor(LENGTH, 1n, 1000n)],
  ['cm', factor(LENGTH, 1n, 100n)],
  ['m', factor(LENGTH, 1n)],
  ['km', factor(LENGTH, 1000n)],
  ['in', INCH],
  ['ft', FOOT],
  ['yd', factor(LENGTH, FOOT.n * 3n, FOOT.d)],
  ['mi', factor(LENGTH, 201168n, 125n)],
  ['nmi', factor(LENGTH, 1852n)],
  ['px', factor(LENGTH, INCH.n, INCH.d * 96n)],
  ['pt', factor(LENGTH, INCH.n, INCH.d * 72n)],
  ['pc', factor(LENGTH, INCH.n, INCH.d * 6n)],
  ['mg', factor(MASS, 1n, 1000000n)],
  ['g', factor(MASS, 1n, 1000n)],
  ['kg', factor(MASS, 1n)],
  ['t', factor(MASS, 1000n)],
  ['lb', POUND],
  ['oz', factor(MASS, POUND.n, POUND.d * 16n)],
  ['deg', factor(ANGLE, 1n)],
  ['turn', factor(ANGLE, 360n)],
  ['grad', factor(ANGLE, 9n, 10n)],
])

export function convert(expression: string, from: string, to: string, limits: Limits, maxLength: number): { value: Rat, unit: string } {
  if (from === to && UNITS.has(from)) {
    return { value: evaluate(expression, limits, maxLength), unit: to }
  }
  const source = UNITS.get(from)
  const target = UNITS.get(to)
  if (!source || !target) throw new CalcError(`未知单位 ${!source ? from : to}`, 'CALC_UNKNOWN_UNIT')
  if (source.dimension !== target.dimension) throw new CalcError(`${from} 与 ${to} 不能换算`, 'CALC_UNIT_MISMATCH')
  const value = evaluate(expression, limits, maxLength)
  const inBase = mul(value, rat(source.n, source.d, limits), limits)
  return { value: div(inBase, rat(target.n, target.d, limits), limits), unit: to }
}

export function temperature(expression: string, from: string, to: string, limits: Limits, maxLength: number): { value: Rat, unit: string } {
  const names = new Set(['C', 'F', 'K'])
  if (!names.has(from) || !names.has(to)) throw new CalcError(`未知温度单位 ${!names.has(from) ? from : to}`, 'CALC_UNKNOWN_UNIT')
  const value = evaluate(expression, limits, maxLength)
  const celsius = toCelsius(value, from, limits)
  return { value: fromCelsius(celsius, to, limits), unit: to }
}

function toCelsius(value: Rat, unit: string, limits: Limits): Rat {
  if (unit === 'C') return value
  if (unit === 'K') return addOffset(value, -27315n, 100n, limits)
  return div(addOffset(value, -32n, 1n, limits), rat(9n, 5n, limits), limits)
}

function fromCelsius(value: Rat, unit: string, limits: Limits): Rat {
  if (unit === 'C') return value
  if (unit === 'K') return addOffset(value, 27315n, 100n, limits)
  return addOffset(mul(value, rat(9n, 5n, limits), limits), 32n, 1n, limits)
}

function addOffset(value: Rat, numerator: bigint, denominator: bigint, limits: Limits): Rat {
  return rat(value.n * denominator + numerator * value.d, value.d * denominator, limits)
}

export function isTemperature(unit: string): boolean {
  return unit === 'C' || unit === 'F' || unit === 'K'
}

export function present(value: Rat, places: number): { exact: string, decimal: string, rounded?: true } {
  const rendered = formatDecimal(value, places)
  return { exact: exact(value), decimal: rendered.decimal, ...(rendered.rounded ? { rounded: true as const } : {}) }
}
