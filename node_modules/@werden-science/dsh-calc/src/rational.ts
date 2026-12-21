import { CalcError } from './errors.ts'

export interface Limits {
  readonly maxBits: number
}

export interface Rat {
  readonly n: bigint
  readonly d: bigint
}

function bitLength(value: bigint): number {
  const abs = value < 0n ? -value : value
  if (abs === 0n) return 1
  return abs.toString(2).length
}

function gcdAbs(a: bigint, b: bigint): bigint {
  let x = a
  let y = b
  while (y !== 0n) {
    const next = x % y
    x = y
    y = next
  }
  return x
}

export function rat(n: bigint, d: bigint, limits: Limits): Rat {
  if (d === 0n) throw new CalcError('除数为零', 'CALC_DIVISION_BY_ZERO')
  let num = n
  let den = d
  if (den < 0n) {
    num = -num
    den = -den
  }
  const divisor = gcdAbs(num < 0n ? -num : num, den)
  num /= divisor
  den /= divisor
  if (bitLength(num) > limits.maxBits || bitLength(den) > limits.maxBits) {
    throw new CalcError(`结果超过 ${limits.maxBits} 位`, 'CALC_LIMIT_EXCEEDED')
  }
  return { n: num, d: den }
}

export function add(a: Rat, b: Rat, limits: Limits): Rat {
  return rat(a.n * b.d + b.n * a.d, a.d * b.d, limits)
}

export function sub(a: Rat, b: Rat, limits: Limits): Rat {
  return rat(a.n * b.d - b.n * a.d, a.d * b.d, limits)
}

export function mul(a: Rat, b: Rat, limits: Limits): Rat {
  return rat(a.n * b.n, a.d * b.d, limits)
}

export function div(a: Rat, b: Rat, limits: Limits): Rat {
  if (b.n === 0n) throw new CalcError('除数为零', 'CALC_DIVISION_BY_ZERO')
  return rat(a.n * b.d, a.d * b.n, limits)
}

export function neg(a: Rat, limits: Limits): Rat {
  return rat(-a.n, a.d, limits)
}

type Evaluation = Rat & { readonly approximate?: true }

// Re-enter the rational parser with the shortest round-trip decimal. This
// preserves ordinary arithmetic and its size limits around approximate subtrees.
function realPower(base: Rat, exp: Rat, limits: Limits): Evaluation {
  if (base.n < 0n) throw new CalcError('平方根和非整数幂只接受非负底数', 'CALC_UNDEFINED')
  if (base.n === 0n && exp.n < 0n) throw new CalcError('除数为零', 'CALC_DIVISION_BY_ZERO')
  const x = Number(base.n) / Number(base.d)
  const y = Number(exp.n) / Number(exp.d)
  const result = Math.pow(x, y)
  if (![x, y, result].every(Number.isFinite) || (base.n !== 0n && (x === 0 || result === 0)) || y === 0) {
    throw new CalcError('近似计算超出浮点数范围', 'CALC_LIMIT_EXCEEDED')
  }
  return { ...parseNumber(String(result), limits), approximate: true }
}

export function pow(base: Rat, exp: Rat, limits: Limits): Evaluation {
  if (exp.d !== 1n) return realPower(base, exp, limits)
  if (base.n === 0n && exp.n === 0n) throw new CalcError('零的零次方没有定义', 'CALC_UNDEFINED')
  if (exp.n < 0n) {
    if (base.n === 0n) throw new CalcError('除数为零', 'CALC_DIVISION_BY_ZERO')
    return pow(rat(base.d, base.n, limits), rat(-exp.n, 1n, limits), limits)
  }
  let result = rat(1n, 1n, limits)
  let factor = base
  let cursor = exp.n
  while (cursor > 0n) {
    if ((cursor & 1n) === 1n) result = mul(result, factor, limits)
    cursor >>= 1n
    if (cursor > 0n) factor = mul(factor, factor, limits)
  }
  return result
}

export function trunc(a: Rat, limits: Limits): Rat {
  return rat(a.n / a.d, 1n, limits)
}

export function floor(a: Rat, limits: Limits): Rat {
  const quotient = a.n / a.d
  if (a.n >= 0n || a.n % a.d === 0n) return rat(quotient, 1n, limits)
  return rat(quotient - 1n, 1n, limits)
}

export function ceil(a: Rat, limits: Limits): Rat {
  return neg(floor(neg(a, limits), limits), limits)
}

export function roundHalfAway(a: Rat, limits: Limits): Rat {
  const negative = a.n < 0n
  const num = negative ? -a.n : a.n
  const quotient = num / a.d
  const remainder = num % a.d
  const rounded = remainder * 2n >= a.d ? quotient + 1n : quotient
  return rat(negative ? -rounded : rounded, 1n, limits)
}

export function mod(a: Rat, b: Rat, limits: Limits): Rat {
  if (b.n === 0n) throw new CalcError('除数为零', 'CALC_DIVISION_BY_ZERO')
  const quotient = trunc(div(a, b, limits), limits)
  return sub(a, mul(quotient, b, limits), limits)
}

export function fact(a: Rat, limits: Limits): Rat {
  if (a.d !== 1n || a.n < 0n) throw new CalcError('阶乘只接受非负整数', 'CALC_SYNTAX')
  let result = rat(1n, 1n, limits)
  for (let i = 2n; i <= a.n; i += 1n) result = mul(result, rat(i, 1n, limits), limits)
  return result
}

export function gcdRat(values: readonly Rat[], limits: Limits): Rat {
  let current = 0n
  for (const value of values) {
    if (value.d !== 1n) throw new CalcError('gcd 只接受整数', 'CALC_SYNTAX')
    const abs = value.n < 0n ? -value.n : value.n
    current = current === 0n ? abs : gcdAbs(current, abs)
  }
  return rat(current, 1n, limits)
}

export function lcmRat(values: readonly Rat[], limits: Limits): Rat {
  let current = rat(1n, 1n, limits)
  for (const value of values) {
    if (value.d !== 1n) throw new CalcError('lcm 只接受整数', 'CALC_SYNTAX')
    const abs = rat(value.n < 0n ? -value.n : value.n, 1n, limits)
    if (abs.n === 0n) return rat(0n, 1n, limits)
    current = rat((current.n / gcdAbs(current.n, abs.n)) * abs.n, 1n, limits)
  }
  return current
}

export function exact(value: Rat): string {
  return value.d === 1n ? value.n.toString() : `${value.n.toString()}/${value.d.toString()}`
}

function incrementDigits(digits: string): { digits: string, carry: boolean } {
  const chars = [...digits]
  for (let index = chars.length - 1; index >= 0; index -= 1) {
    const current = chars[index]
    if (current === undefined) break
    if (current !== '9') {
      chars[index] = String(Number(current) + 1)
      return { digits: chars.join(''), carry: false }
    }
    chars[index] = '0'
  }
  return { digits: `1${chars.join('')}`, carry: true }
}

export function formatDecimal(value: Rat, places: number): { decimal: string, rounded: boolean } {
  const negative = value.n < 0n
  const numerator = negative ? -value.n : value.n
  const denominator = value.d
  let whole = numerator / denominator
  let remainder = numerator % denominator
  if (remainder === 0n) return { decimal: signed(negative, whole), rounded: false }
  if (places <= 0) {
    if (remainder * 2n >= denominator) whole += 1n
    return { decimal: signed(negative && whole !== 0n, whole), rounded: true }
  }
  let digits = ''
  for (let index = 0; index < places && remainder !== 0n; index += 1) {
    remainder *= 10n
    digits += (remainder / denominator).toString()
    remainder %= denominator
  }
  let rounded = false
  if (remainder !== 0n) {
    rounded = true
    remainder *= 10n
    if (remainder / denominator >= 5n) {
      const bumped = incrementDigits(digits)
      if (bumped.carry) {
        whole += 1n
        digits = bumped.digits.slice(1)
      } else {
        digits = bumped.digits
      }
    }
  }
  digits = digits.replace(/0+$/, '')
  if (digits.length === 0) return { decimal: signed(negative && whole !== 0n, whole), rounded }
  return { decimal: `${signed(negative, whole)}.${digits}`, rounded }
}

function signed(negative: boolean, whole: bigint): string {
  return `${negative ? '-' : ''}${whole.toString()}`
}

interface Token { readonly k: 'num' | 'op' | 'id' | 'lp' | 'rp' | 'comma', readonly v?: string, readonly n?: Rat }

function parseNumber(text: string, limits: Limits): Rat {
  const body = text.replaceAll('_', '')
  const expAt = body.search(/[eE]/)
  const mantissa = expAt === -1 ? body : body.slice(0, expAt)
  const exponent = expAt === -1 ? 0 : Number(body.slice(expAt + 1))
  if (!Number.isInteger(exponent)) throw new CalcError(`无法解析数字 ${text}`, 'CALC_SYNTAX')
  const point = mantissa.indexOf('.')
  const digits = (point === -1 ? mantissa : `${mantissa.slice(0, point)}${mantissa.slice(point + 1)}`).replace(/^\+/, '')
  if (!/^-?\d+$/.test(digits)) throw new CalcError(`无法解析数字 ${text}`, 'CALC_SYNTAX')
  const scale = (point === -1 ? 0 : mantissa.length - point - 1) - exponent
  const numeric = BigInt(digits)
  if (scale >= 0) return rat(numeric, 10n ** BigInt(scale), limits)
  return rat(numeric * 10n ** BigInt(-scale), 1n, limits)
}

function tokenize(input: string, limits: Limits): Token[] {
  const tokens: Token[] = []
  let index = 0
  while (index < input.length) {
    const char = input[index] ?? ''
    if (char === ' ' || char === '\t' || char === '\n' || char === '\r') {
      index += 1
      continue
    }
    if (char === '(') { tokens.push({ k: 'lp' }); index += 1; continue }
    if (char === ')') { tokens.push({ k: 'rp' }); index += 1; continue }
    if (char === ',') { tokens.push({ k: 'comma' }); index += 1; continue }
    if (char === '*' && input[index + 1] === '*') { tokens.push({ k: 'op', v: '**' }); index += 2; continue }
    if ('+-*/%^'.includes(char)) { tokens.push({ k: 'op', v: char }); index += 1; continue }
    if (/[0-9.]/.test(char)) {
      const rest = input.slice(index)
      const base = /^(0[xX][0-9a-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+)/.exec(rest)
      if (base?.[1] && !base[1].endsWith('_')) {
        const raw = base[1].replaceAll('_', '')
        const prefix = raw[1]?.toLowerCase()
        if (prefix !== 'x' && prefix !== 'b' && prefix !== 'o') throw new CalcError(`无法解析数字 ${raw}`, 'CALC_SYNTAX')
        tokens.push({ k: 'num', n: rat(BigInt(`0${prefix}${raw.slice(2)}`), 1n, limits) })
        index += base[1].length
        continue
      }
      const dec = /^(\d[\d_]*|\.\d[\d_]*)(?:\.(\d[\d_]*))?(?:[eE][+-]?\d+)?/.exec(rest)
      if (!dec?.[0] || dec[0].endsWith('_')) throw new CalcError(`无法解析数字 ${rest.slice(0, 16)}`, 'CALC_SYNTAX')
      tokens.push({ k: 'num', n: parseNumber(dec[0], limits) })
      index += dec[0].length
      continue
    }
    if (/[A-Za-z]/.test(char)) {
      let end = index + 1
      while (end < input.length && /[A-Za-z0-9_]/.test(input[end] ?? '')) end += 1
      tokens.push({ k: 'id', v: input.slice(index, end) })
      index = end
      continue
    }
    throw new CalcError(`无法识别的字符 ${char}`, 'CALC_SYNTAX')
  }
  return tokens
}

class ExprParser {
  private index = 0
  private approximate = false
  constructor(private readonly tokens: readonly Token[], private readonly limits: Limits) {}

  parse(): Evaluation {
    const value = this.expression()
    if (this.index !== this.tokens.length) throw new CalcError('表达式没有结束', 'CALC_SYNTAX')
    return this.approximate ? { ...value, approximate: true } : value
  }

  private peek(): Token | undefined { return this.tokens[this.index] }
  private pull(): Token {
    const token = this.peek()
    if (!token) throw new CalcError('表达式意外结束', 'CALC_SYNTAX')
    this.index += 1
    return token
  }

  private expression(): Rat {
    let value = this.term()
    while (this.peek()?.k === 'op' && (this.peek()?.v === '+' || this.peek()?.v === '-')) {
      const op = this.pull().v
      const right = this.term()
      value = op === '+' ? add(value, right, this.limits) : sub(value, right, this.limits)
    }
    return value
  }

  private term(): Rat {
    let value = this.power()
    while (this.peek()?.k === 'op' && (this.peek()?.v === '*' || this.peek()?.v === '/' || this.peek()?.v === '%')) {
      const op = this.pull().v
      const right = this.power()
      if (op === '*') value = mul(value, right, this.limits)
      else if (op === '/') value = div(value, right, this.limits)
      else value = mod(value, right, this.limits)
    }
    return value
  }

  private power(): Rat {
    const base = this.unary()
    if (this.peek()?.k === 'op' && (this.peek()?.v === '^' || this.peek()?.v === '**')) {
      this.pull()
      const result = pow(base, this.power(), this.limits)
      if (result.approximate) this.approximate = true
      return result
    }
    return base
  }

  private unary(): Rat {
    if (this.peek()?.k === 'op' && this.peek()?.v === '-') {
      this.pull()
      return neg(this.unary(), this.limits)
    }
    if (this.peek()?.k === 'op' && this.peek()?.v === '+') {
      this.pull()
      return this.unary()
    }
    return this.primary()
  }

  private primary(): Rat {
    const token = this.pull()
    if (token.k === 'num' && token.n) return token.n
    if (token.k === 'lp') {
      const value = this.expression()
      if (this.pull().k !== 'rp') throw new CalcError('缺少右括号', 'CALC_SYNTAX')
      return value
    }
    if (token.k === 'id' && token.v) return this.call(token.v)
    throw new CalcError('这里需要一个数字或函数', 'CALC_SYNTAX')
  }

  private call(name: string): Rat {
    if (this.peek()?.k !== 'lp') throw new CalcError(`未知符号 ${name}`, 'CALC_SYNTAX')
    this.pull()
    const args: Rat[] = []
    if (this.peek()?.k !== 'rp') {
      args.push(this.expression())
      while (this.peek()?.k === 'comma') {
        this.pull()
        args.push(this.expression())
      }
    }
    if (this.pull().k !== 'rp') throw new CalcError('函数缺少右括号', 'CALC_SYNTAX')
    if (name === 'sqrt') {
      if (args.length !== 1) throw new CalcError('sqrt 需要一个参数', 'CALC_SYNTAX')
      this.approximate = true
      return realPower(args[0]!, { n: 1n, d: 2n }, this.limits)
    }
    return applyFn(name, args, this.limits)
  }
}

function applyFn(name: string, args: readonly Rat[], limits: Limits): Rat {
  const one = () => {
    const value = args[0]
    if (args.length !== 1 || !value) throw new CalcError(`${name} 需要一个参数`, 'CALC_SYNTAX')
    return value
  }
  const many = () => {
    if (args.length < 2) throw new CalcError(`${name} 至少需要两个参数`, 'CALC_SYNTAX')
    return args
  }
  switch (name) {
    case 'abs': {
      const value = one()
      return rat(value.n < 0n ? -value.n : value.n, value.d, limits)
    }
    case 'floor': return floor(one(), limits)
    case 'ceil': return ceil(one(), limits)
    case 'round': return roundHalfAway(one(), limits)
    case 'trunc': return trunc(one(), limits)
    case 'fact': return fact(one(), limits)
    case 'min': return many().reduce((best, value) => (value.n * best.d < best.n * value.d ? value : best))
    case 'max': return many().reduce((best, value) => (value.n * best.d > best.n * value.d ? value : best))
    case 'gcd': return gcdRat(many(), limits)
    case 'lcm': return lcmRat(many(), limits)
    default: throw new CalcError(`未知函数 ${name}`, 'CALC_SYNTAX')
  }
}

export function evaluate(expression: string, limits: Limits, maxLength: number): Evaluation {
  if (expression.length > maxLength) {
    throw new CalcError(`表达式超过 ${maxLength} 个字符`, 'CALC_LIMIT_EXCEEDED')
  }
  if (expression.trim().length === 0) throw new CalcError('表达式不能为空', 'CALC_SYNTAX')
  return new ExprParser(tokenize(expression, limits), limits).parse()
}
