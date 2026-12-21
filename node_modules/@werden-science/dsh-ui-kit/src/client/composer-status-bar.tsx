import type { ResearchTopic } from './registry/blocks/agent-ui/research-workbench/research-types.ts'
import type { LiveMessage } from './session-client.ts'

export interface ComposerStatusBarProps {
  topics: readonly ResearchTopic[]
  activeTopicId?: string | undefined
  topicOnly?: boolean
  contextPercent?: number | undefined
  activeSession: boolean
  running: boolean
  demo: boolean
  messages: readonly LiveMessage[]
  modes: readonly ('steer' | 'queue')[]
  sendMode: 'steer' | 'queue'
  onSendModeChange: (mode: 'steer' | 'queue') => void
}

function ContextRing({ percent }: { percent: number }) {
  const clamped = Math.max(0, Math.min(100, percent))
  const radius = 6
  const circumference = 2 * Math.PI * radius
  return (
    <svg aria-hidden width="16" height="16" viewBox="0 0 16 16" className="shrink-0 -rotate-90">
      <circle cx="8" cy="8" r={radius} fill="none" className="stroke-border" strokeWidth="2" />
      <circle
        cx="8"
        cy="8"
        r={radius}
        fill="none"
        className={clamped >= 80 ? 'stroke-warning' : 'stroke-foreground/75'}
        strokeWidth="2"
        strokeLinecap="round"
        strokeDasharray={`${(clamped / 100) * circumference} ${circumference}`}
      />
    </svg>
  )
}

function formatMeasuredTokens(tokens: number): string {
  if (tokens < 1_000) return `${tokens} Tokens`
  return `${(tokens / 1_000).toFixed(1).replace(/\.0$/, '')}K Tokens`
}

/** Honest right-side status caption computed strictly from observed session/topic state. */
export function summarizeComposerContext(input: {
  demo: boolean
  activeSession: boolean
  messages: readonly LiveMessage[]
  activeTopic?: ResearchTopic | undefined
}): string {
  if (input.activeSession) {
    let measuredTokens = 0
    let userTurns = 0
    for (const msg of input.messages) {
      if (msg.role === 'user') userTurns += 1
      const inTok = typeof msg.stats?.tokensIn === 'number' ? msg.stats.tokensIn : 0
      const outTok = typeof msg.stats?.tokensOut === 'number' ? msg.stats.tokensOut : 0
      measuredTokens += inTok + outTok
    }
    if (measuredTokens > 0) {
      return userTurns > 0
        ? `${userTurns} 轮 · ${formatMeasuredTokens(measuredTokens)}`
        : formatMeasuredTokens(measuredTokens)
    }
    return userTurns > 0 ? `${userTurns} 轮对话 · 就绪` : '新会话 · 就绪'
  }
  const nodeCount = input.activeTopic?.nodes.length ?? 0
  return nodeCount > 0 ? `${nodeCount} 个画布节点 · 待命` : '待命'
}

/**
 * Inset status tab: active research topic on the left, observed session state on the right.
 */
export function ComposerStatusBar({
  topics,
  activeTopicId,
  topicOnly = false,
  contextPercent,
  activeSession,
  running,
  demo,
  messages,
  modes,
  sendMode,
  onSendModeChange,
}: ComposerStatusBarProps) {
  const activeTopic = topics.find(item => item.id === activeTopicId)
  const rightSummary = summarizeComposerContext({ demo, activeSession, messages, activeTopic })
  const percent =
    contextPercent !== undefined && Number.isFinite(contextPercent) && contextPercent >= 0 && contextPercent <= 100
      ? contextPercent
      : undefined

  return (
    <div
      data-slot="composer-status-tab"
      className="mx-5 flex h-7 items-center justify-between gap-3 rounded-t-xl border border-b-0 border-border/45 bg-muted/35 px-3 text-xs text-muted-foreground/90"
    >
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <span data-slot="composer-topic-label" className="min-w-0 truncate font-medium" title={activeTopic?.title}>
          {activeTopic?.title ?? '未选课题'}
        </span>
      </div>

      {topicOnly ? null : running && modes.length > 0 ? (
        <div className="flex shrink-0 items-center gap-1" role="group" aria-label="运行中发送方式">
          {modes.map(mode => (
            <button
              key={mode}
              type="button"
              aria-pressed={sendMode === mode}
              onClick={() => onSendModeChange(mode)}
              className={`cursor-pointer rounded-full px-2 py-0.5 text-xs transition-colors ${
                sendMode === mode ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-background/80 hover:text-foreground'
              }`}
            >
              {mode === 'steer' ? '补充引导' : '排队下一轮'}
            </button>
          ))}
        </div>
      ) : (
        <span
          data-slot="composer-status-summary"
          className="inline-flex shrink-0 items-center gap-1.5 font-mono text-xs text-muted-foreground tabular-nums"
        >
          {percent !== undefined ? <ContextRing percent={percent} /> : null}
          {running ? '运行中' : percent !== undefined ? `${Math.round(percent)}%` : rightSummary}
        </span>
      )}
    </div>
  )
}
