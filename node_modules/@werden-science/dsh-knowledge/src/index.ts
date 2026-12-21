import type { Context } from '@deepseek-ai/cordis'
import type { LlmRuntime } from '@deepseek-ai/dsh-llm'
import Schema from '@deepseek-ai/schemastery'
import type {} from '@werden-science/dsh-agents'
import type { KnowledgeModelSelection, KnowledgeModelTier } from '@werden-science/dsh-contracts'
import type {} from '@werden-science/dsh-workspace'
import { createContributor } from './context-contributor.ts'
import { KnowledgeLlmRunner } from './llm-runner.ts'
import { DEFAULT_ENGINE_OPTIONS, HostDefaultModel, KnowledgeEngine } from './service.ts'

export { KnowledgeEngine, HostDefaultModel, DEFAULT_ENGINE_OPTIONS, type KnowledgeEngineOptions } from './service.ts'
export { KnowledgeLlmRunner, KnowledgeDegradedError, leastReasoning, parseJsonObject, failureReason } from './llm-runner.ts'
export { buildExcerpt, parseCard, extractCard } from './card-extractor.ts'
export { parseDistill, distillTopic, MAX_CARDS_PER_DISTILL } from './thread-distiller.ts'
export { checkInsight, counterCandidates, parseVerdicts } from './adversarial-checker.ts'
export { renderIndex, rankForIndex, knowledgeTools, createContributor, LAYER_A_TOKEN_BUDGET, INDEX_DISCIPLINE } from './context-contributor.ts'

export const name = 'werden-knowledge'
export const inject = ['werdenWorkspace', 'werdenAgents']

export interface Config {
  enabled: boolean
  distillThreshold: number
  distillDelayMs: number
  maxChecksPerRound: number
  maxAttempts: number
}

export const Config: Schema<Config> = Schema.object({
  enabled: Schema.boolean().default(true).description('启用本地领域知识（贡献卡、研究脉络与洞察）'),
  distillThreshold: Schema.natural().min(1).max(50).default(3).description('攒够多少张新贡献卡后，队列空闲时自动蒸馏课题洞察'),
  distillDelayMs: Schema.natural().max(600_000).default(4000).description('队列空闲后等待多久再蒸馏（毫秒）'),
  maxChecksPerRound: Schema.natural().max(24).default(6).description('每轮蒸馏后做反例审查的洞察条数上限'),
  maxAttempts: Schema.natural().min(1).max(6).default(3).description('单次模型调用的最多尝试次数（按提供方重试策略退避）'),
})

type CatalogHost = { modelCatalog?(): Promise<{ default?: { provider?: unknown; model?: unknown; reasoningEffort?: unknown } }> }

const defaults: Config = { enabled: true, distillThreshold: 3, distillDelayMs: 4000, maxChecksPerRound: 6, maxAttempts: 3 }

export function apply(ctx: Context, config: Partial<Config> = {}): void {
  const settings: Config = { ...defaults, ...config }
  if (!settings.enabled) return
  const ws = ctx.werdenWorkspace
  ctx.effect(() => {
    const hostDefault = new HostDefaultModel(async () => (ctx.get('sessionController') as CatalogHost | undefined)?.modelCatalog?.())
    const preference = (tier: KnowledgeModelTier): KnowledgeModelSelection | null | undefined =>
      ws.preferences.getPreferences()[tier === 'weak' ? 'knowledgeWeakModel' : 'knowledgeStrongModel']
    const runner = new KnowledgeLlmRunner(
      () => ctx.get('llm') as LlmRuntime | undefined,
      {
        preference,
        hostDefault: () => hostDefault.current(),
        ensureHostDefault: signal => hostDefault.ensureReady(signal),
      },
      { maxAttempts: settings.maxAttempts },
    )
    const engine = new KnowledgeEngine(ws, runner, () => ctx.get('werdenRetriever'), {
      ...DEFAULT_ENGINE_OPTIONS, distillThreshold: settings.distillThreshold, distillDelayMs: settings.distillDelayMs, maxChecksPerRound: settings.maxChecksPerRound,
    })
    void hostDefault.refresh()
    // Release in reverse: contributor first so no new tool call reaches a disposed engine, then the services.
    const offIngest = ctx.provide('werdenKnowledgeIngest', engine)
    const offService = ctx.provide('werdenKnowledge', engine)
    const offContributor = ctx.werdenAgents.registerContextContributor(createContributor({
      ws, isEnabled: binding => engine.sessionEnabled(binding), distill: (topicId, force) => engine.distill(topicId, { force }),
    }))
    return async () => {
      offContributor()
      offService()
      offIngest()
      await engine.dispose()
    }
  })
}
