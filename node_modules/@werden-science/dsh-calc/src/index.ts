import type { Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import { calcConvertTool, calcDateTool, calcEvalTool, type CalcSettings } from './tools.ts'

export const name = 'werden-calc'
export const inject = ['tools']

export interface Config extends CalcSettings {}

export const Config: Schema<Config> = Schema.object({
  maxBits: Schema.number().min(256).max(1_000_000).default(1_000_000).description('最大分子或分母位数。达到后停止计算。'),
  maxExpressionLength: Schema.number().min(1).max(4096).default(4096).description('表达式最长字符数。'),
  places: Schema.number().min(0).max(40).default(20).description('默认十进制小数位。'),
})

export function apply(ctx: Context, config: Config): void {
  const settings = Config(config ?? {})
  ctx.effect(() => {
    const stop = [
      ctx.tools.register(calcEvalTool(settings)),
      ctx.tools.register(calcConvertTool(settings)),
      ctx.tools.register(calcDateTool()),
    ]
    return () => {
      for (const off of stop.reverse()) off()
    }
  })
}

export { CalcError } from './errors.ts'
export { resolveDate } from './calendar.ts'
export { evaluate, exact, formatDecimal } from './rational.ts'
export { convert, temperature } from './units.ts'
