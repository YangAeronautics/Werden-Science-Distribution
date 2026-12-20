import type { Context } from '@deepseek-ai/cordis'
import type { createInsightsContributions } from '@werden-science/dsh-ui-kit/client'

declare const require: (name: string) => { createInsightsContributions: typeof createInsightsContributions }

export function apply(ctx: Context) {
  const kit = require('@werden-science/dsh-ui-kit')
  const registry = ctx.get('werdenUi')
  if (!registry || typeof kit.createInsightsContributions !== 'function') return
  ctx.effect(() => {
    const off = kit.createInsightsContributions().map(row => registry.register(row))
    return () => { for (const release of off.reverse()) release() }
  })
}
