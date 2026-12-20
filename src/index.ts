import type { Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'

declare module '@deepseek-ai/cordis' {
  interface Events {
    'werden-science/bundle-ready'(meta: { readonly version: string }): void
    'werden-science/bundle-disposed'(): void
  }
}

export const name = 'werden-science'

export interface Config {
  emitLifecycleEvents: boolean
}

export const Config: Schema<Config> = Schema.object({
  emitLifecycleEvents: Schema.boolean().default(true).description('Emit lifecycle diagnostic events when the bundle mounts or disposes.'),
})

export const BUNDLE_VERSION = '0.1.0'

export function apply(ctx: Context, config: Config): void {
  ctx.effect(() => {
    if (config.emitLifecycleEvents) {
      ctx.emit('werden-science/bundle-ready', { version: BUNDLE_VERSION })
    }
    return () => {
      if (config.emitLifecycleEvents) {
        ctx.emit('werden-science/bundle-disposed')
      }
    }
  })
}
