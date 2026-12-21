import type { Context } from '@deepseek-ai/cordis'
import type { LlmRuntime } from '@deepseek-ai/dsh-llm'
import { WerdenCloudLlmAdapter } from './adapter.ts'
import { Config, resolveAccountConfig, type AccountConfig } from './config.ts'
import { registerAccountRoutes } from './routes.ts'
import { WerdenAccountService, type WerdenAccountServiceDeps } from './service.ts'

export * from './config.ts'
export * from './catalog-defaults.ts'
export * from './credentials.ts'
export * from './protocols.ts'
export * from './service.ts'
export * from './adapter.ts'
export * from './routes.ts'

export const name = 'werden-account'
export const inject: readonly string[] = []

export interface AccountPluginOptions extends Partial<AccountConfig>, WerdenAccountServiceDeps {}

export function apply(ctx: Context, rawConfig: AccountPluginOptions = {}): void {
  const config = resolveAccountConfig(rawConfig)
  if (!config.enabled) return

  const service = new WerdenAccountService(ctx, config, {
    ...(rawConfig.fetchImpl ? { fetchImpl: rawConfig.fetchImpl } : {}),
    ...(rawConfig.now ? { now: rawConfig.now } : {}),
  })
  ctx.provide('werdenAccount', service)
  ctx.effect(() => () => service.dispose())

  const adapter = new WerdenCloudLlmAdapter(service, rawConfig.fetchImpl ?? globalThis.fetch)

  ctx.inject(['llm' as never], subCtx => {
    const llm = subCtx.get('llm' as never) as LlmRuntime | undefined
    if (!llm) return
    subCtx.effect(() => {
      const cleanups: Array<() => void> = []
      cleanups.push(llm.registerAdapter([config.providerId], adapter))
      if (typeof llm.registerConfigurableProviders === 'function') {
        cleanups.push(
          llm.registerConfigurableProviders([
            {
              provider: config.providerId,
              displayName: config.providerName,
              settingsNs: 'werden-account',
              settingsPath: [],
              ...(service.gatewayBaseUrl ? { defaultBaseURL: service.gatewayBaseUrl } : {}),
              nativeAuth: { env: ['WERDEN_API_KEY'], oauth: true },
            },
          ]),
        )
      }
      return () => {
        for (const cleanup of cleanups.reverse()) {
          cleanup()
        }
      }
    })
  })

  ctx.inject(['webServer' as never, 'connection' as never], subCtx => {
    subCtx.effect(() => registerAccountRoutes(subCtx, service))
  })
}

export { Config }
