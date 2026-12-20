import type { Context } from '@deepseek-ai/cordis'
import type {} from '@werden-science/dsh-agents'
import type {} from '@werden-science/dsh-workspace'
import { createCollector, type CollectorOptions } from './collector.ts'
import { defaults, validateSettingsPatch, type Config, type InsightsSettings, type InsightsSettingsPatch } from './config.ts'
import { startJanitor } from './janitor.ts'
import { anonymousDiagnostics, renderAnonymousDiagnostics } from './exporter.ts'
import { TelemetryStore, type TraceQuery } from './telemetry-store.ts'
import { createNativeRunner } from './analysis/native-runner.ts'
import { createAnalysisScheduler } from './analysis/scheduler.ts'
import type { AnalysisScope } from './analysis/ledger.ts'
import { createSuggestionWork } from './analysis/suggestion-work.ts'

export { Config, type InsightsSettings, type InsightsSettingsPatch } from './config.ts'
export { createNativeRunner } from './analysis/native-runner.ts'
export const name = 'werden-insights'
export const inject = ['werdenWorkspace', 'sessionController']

export type WerdenInsightsService = Pick<TelemetryStore, 'listTraces' | 'getTrace' | 'pinTrace' | 'deleteTrace' | 'hasTurn' | 'stats' | 'contributionTurns'> &
  Pick<ReturnType<typeof createCollector>, 'interaction'> & {
    readonly analysisEnabled: boolean
    setAnalysisEnabled(enabled: boolean): Promise<boolean>
    listSuggestions(): ReturnType<ReturnType<TelemetryStore['analysis']>['listSuggestions']>
    dismissSuggestion(id: string): boolean
    suggestionWork(id: string): ReturnType<ReturnType<TelemetryStore['analysis']>['getWork']>
    prepareSuggestion(id: string): Promise<unknown>
    adoptSuggestion(id: string): Promise<unknown>
    rollbackSuggestion(id: string): Promise<unknown>
    exportSuggestion(id: string): { format: 'markdown'; content: string; truncated: false } | undefined
    review(scope: AnalysisScope, root?: string): Promise<unknown>
    readonly settings: InsightsSettings
    updateSettings(patch: InsightsSettingsPatch): InsightsSettings
    clearTraces(): { deleted: number }
    health(): { readonly lastIssue: string | null; readonly issueCount: number }
    exportDiagnostics(query: TraceQuery, format: 'jsonl' | 'markdown'): { format: typeof format; content: string; truncated: boolean }
  }

declare module '@deepseek-ai/cordis' {
  interface Context { werdenInsights: WerdenInsightsService }
}

export function apply(ctx: Context, config: Partial<Config> = {}): void {
  const base = { ...defaults, ...config }
  if (!base.enabled) return
  const ws = ctx.werdenWorkspace
  const controller = ctx.get('sessionController') as {
    events?: NonNullable<CollectorOptions['history']>
    state?(input: { sessionId: string }, signal: AbortSignal): Promise<{ running: boolean; queue?: unknown[]; pendingInput?: unknown[] }>
  } | undefined
  ctx.effect(() => {
    const { analysisEnabled, ...captureDefaults } = base
    let settings: InsightsSettings = Object.freeze({ ...captureDefaults, enabled: true })
    const store = new TelemetryStore(ws.pathFor('insightsRoot'), { toolPayloadBytes: () => settings.toolPayloadBytes })
    let overrides: InsightsSettingsPatch
    let liveOnly: boolean
    try {
      const controls = store.readControls()
      overrides = controls.overrides
      settings = Object.freeze({ ...captureDefaults, ...overrides, enabled: true })
      liveOnly = controls.liveOnly || !settings.captureEnabled || !settings.captureReasoning
      if (liveOnly && !controls.liveOnly) store.writeControls(overrides, true)
    } catch (error) {
      store.close()
      throw error
    }
    let issueCount = 0
    let lastIssue: string | null = null
    const issue = (code: string) => { lastIssue = code; issueCount++ }
    const collector = createCollector({
      store,
      getBinding: id => ws.getBinding(id),
      listBindings: () => ws.listBindings(),
      ...(controller?.events ? { history: controller.events.bind(controller) } : {}),
      capturePolicy: () => ({ enabled: settings.captureEnabled, liveOnly }),
      capturesReasoning: () => settings.captureReasoning,
      getRun: id => ws.runs.get(id),
      listRuns: () => ws.runs.list(undefined, 500),
      readRunLog: id => ctx.get('werdenAgents')?.delegation.logs(id) ?? [],
      citationState: id => {
        const anchor = ws.evidence.anchor(id)
        return anchor?.anchorId === id && anchor.parseId && anchor.paperId ? 'located' : 'unverified'
      },
      onIssue: ({ code }) => issue(code),
    })
    const stopJanitor = startJanitor(store, {
      get retentionDays() { return settings.retentionDays },
      get maxDiskMb() { return settings.maxDiskMb },
    }, () => issue('INSIGHTS_RETENTION_FAILED'))
    const off = [
      ctx.on('session/event', (session, event) => collector.host(session, event), { global: true }),
      ctx.on('werden-science/event', event => collector.workspace(event)),
      ctx.on('werden-science/tool-policy-event', event => collector.guard(event)),
    ]
    let allowAnalysis = store.analysis().analysisOptIn() ?? analysisEnabled
    type AnalysisRuntime = { runner: Awaited<ReturnType<typeof createNativeRunner>>; scheduler: ReturnType<typeof createAnalysisScheduler>; work: ReturnType<typeof createSuggestionWork> }
    let runtime: Promise<AnalysisRuntime | undefined> | undefined
    const startAnalysis = () => runtime ??= createNativeRunner(ctx).then(async runner => {
      try {
        const work = createSuggestionWork(store, ws, runner, () => allowAnalysis && settings.captureEnabled, name => ctx.get('werdenCatalog')?.get(name)?.body)
        const scheduler = createAnalysisScheduler(store, runner, {
          enabled: () => allowAnalysis && settings.captureEnabled,
          idle: async root => {
            if (!controller?.state) return false
            const bindings = ws.listBindings()
            const members = new Set([root])
            for (let depth = 0; depth < 2; depth++) for (const b of bindings)
              if (b.parentSessionId && members.has(b.parentSessionId)) members.add(b.sessionId)
            if (!bindings.some(b => b.sessionId === root) || ws.runs.listActive().some(run => run.sessionId && members.has(run.sessionId))) return false
            const signal = AbortSignal.timeout(5000)
            const states = await Promise.all([...members].map(sessionId => controller.state!({ sessionId }, signal)))
            return states.every(state => state.running === false && !state.queue?.length && !state.pendingInput?.length)
          },
          dailyLimit: 12, idleMs: 180_000, cooldownMs: 600_000, otherWork: work.busy, onIssue: issue,
        })
        return { runner, scheduler, work }
      } catch (error) {
        await runner.dispose().catch(() => issue('INSIGHT_DISPOSE_FAILED'))
        throw error
      }
    }).catch(() => { issue('INSIGHT_HOST_UNAVAILABLE'); return undefined })
    if (allowAnalysis) void startAnalysis()
    off.push(ctx.on('agent/status', ({ agent, status }) => {
      if (!allowAnalysis) return
      const binding = ws.getBinding(agent.id)
      if (!binding) return
      const parent = binding.parentSessionId && ws.getBinding(binding.parentSessionId)
      const root = (parent ? parent.parentSessionId ?? parent.sessionId : binding.sessionId)
      void runtime?.then(value => value?.scheduler.note(root, status === 'running'))
    }, { global: true }))
    ctx.provide('werdenInsights', {
      get analysisEnabled() { return allowAnalysis },
      async setAnalysisEnabled(value) {
        if (typeof value !== 'boolean') return allowAnalysis
        store.analysis().setAnalysisOptIn(value)
        allowAnalysis = value
        if (!value) void runtime?.then(state => { state?.scheduler.interrupt(); state?.work.interrupt() })
        else void startAnalysis()
        return allowAnalysis
      },
      listSuggestions: () => store.analysis().listSuggestions(),
      dismissSuggestion: id => store.analysis().dismissSuggestion(id),
      suggestionWork: id => store.analysis().getWork(id),
      async prepareSuggestion(id) {
        if (!allowAnalysis) return { state: 'disabled' }
        const ready = await startAnalysis()
        if (!ready) return { state: 'unavailable' }
        if (ready.scheduler.busy()) return { state: 'busy' }
        return ready.work.prepare(id)
      },
      async adoptSuggestion(id) { return allowAnalysis ? (await startAnalysis())?.work.adopt(id) ?? { state: 'unavailable' } : { state: 'disabled' } },
      async rollbackSuggestion(id) { return allowAnalysis ? (await startAnalysis())?.work.rollback(id) ?? { state: 'unavailable' } : { state: 'disabled' } },
      exportSuggestion(id) {
        const ledger = store.analysis()
        const suggestion = ledger.getSuggestion(id)
        if (!suggestion || !['tool', 'plugin_design'].includes(suggestion.targetKind)) return undefined
        if (suggestion.status !== 'exported' && !ledger.markSuggestion(id, suggestion.status, 'exported')) return undefined
        // Export only deterministic diagnostics from cited steps. Model-authored prose may contain research data.
        const traces = [...new Set(suggestion.evidence.map(ref => ref.traceId))].flatMap(traceId => {
          const detail = store.getTrace(traceId, { metadataOnly: true, limit: 500 })
          if (!detail) return []
          const stepNos = new Set(suggestion.evidence.filter(ref => ref.traceId === traceId).map(ref => ref.stepNo))
          return [{ ...detail, steps: detail.steps.filter(step => stepNos.has(step.stepNo)) }]
        })
        return { format: 'markdown', content: `# ${suggestion.targetKind === 'tool' ? 'Tool' : 'Plugin design'} RFC\n\n## Engineering evidence\n\n${renderAnonymousDiagnostics(anonymousDiagnostics(traces, false), 'markdown')}\n## Proposed change\n\n(To be reviewed by the engineering team.)\n`, truncated: false }
      },
      async review(scope, root) {
        if (!allowAnalysis) return { state: 'disabled' }
        const ready = await startAnalysis()
        return ready?.scheduler.run(scope, root) ?? { state: 'unavailable' }
      },
      get settings() { return settings },
      updateSettings(patch: InsightsSettingsPatch) {
        const nextOverrides = { ...overrides, ...validateSettingsPatch(patch) }
        const next: InsightsSettings = Object.freeze({ ...captureDefaults, ...nextOverrides, enabled: true })
        const captureChanged = next.captureEnabled !== settings.captureEnabled
        const reasoningChanged = next.captureReasoning !== settings.captureReasoning
        // A privacy toggle cannot retroactively admit data from an older observation window.
        const nextLiveOnly = liveOnly || !next.captureEnabled || reasoningChanged
        store.writeControls(nextOverrides, nextLiveOnly)
        settings = next
        overrides = nextOverrides
        liveOnly = nextLiveOnly
        if (captureChanged || reasoningChanged) {
          collector.invalidateCapture()
          void runtime?.then(value => { value?.scheduler.interrupt(); value?.work.interrupt() })
        }
        return settings
      },
      clearTraces() {
        // Stop outstanding work first, even if a later disk operation fails after SQL committed.
        liveOnly = true
        collector.invalidateCapture()
        void runtime?.then(value => { value?.scheduler.interrupt(); value?.work.interrupt() })
        return store.clearTraces()
      },
      health: () => ({ lastIssue, issueCount }),
      listTraces: store.listTraces.bind(store), getTrace: store.getTrace.bind(store),
      pinTrace: store.pinTrace.bind(store), deleteTrace: store.deleteTrace.bind(store),
      hasTurn: store.hasTurn.bind(store), stats: store.stats.bind(store),
      contributionTurns: store.contributionTurns.bind(store),
      interaction: collector.interaction,
      exportDiagnostics(query, format) {
        const rows = store.listTraces({ ...query, limit: 41 })
        const traces = rows.slice(0, 40).flatMap(row => store.getTrace(row.traceId, { metadataOnly: true, limit: 500 }) ?? [])
        const truncated = rows.length > 40 || traces.some(row => row.steps.length < row.totalSteps || row.signals.length < row.totalSignals)
        return { format, content: renderAnonymousDiagnostics(anonymousDiagnostics(traces, truncated), format), truncated }
      },
    })
    void Promise.resolve(collector.recover()).catch(() => issue('INSIGHTS_RECOVERY_FAILED'))
    return async () => {
      for (const dispose of off.reverse()) dispose()
      stopJanitor()
      try {
        const ready = await runtime
        if (ready) try { await Promise.all([ready.scheduler.dispose(), ready.work.dispose()]) } finally { await ready.runner.dispose() }
      } finally {
        try { await collector.dispose() } finally { store.close() }
      }
    }
  })
}
