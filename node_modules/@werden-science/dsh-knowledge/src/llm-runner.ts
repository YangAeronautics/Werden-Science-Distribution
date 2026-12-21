import { HarnessError } from '@deepseek-ai/dsh-error'
import { BlockAssembler, ReasoningEffortId, type LlmCallControls, type LlmFailure, type LlmRuntime, type PreparedLlmCall, type ResolvedRetryPolicy } from '@deepseek-ai/dsh-llm'
import type { KnowledgeDegradedReason, KnowledgeModelSelection, KnowledgeModelTier } from '@werden-science/dsh-contracts'

declare module '@deepseek-ai/dsh-llm' {
  interface LlmRequestPurposeMap {
    /** Background card extraction, thread distillation and counter-evidence checks for domain knowledge. */
    'werden-knowledge': true
  }
}

/**
 * Failures that mean "the model is not usable right now" (codes from rc.5 `LLM_FAILURE_CODES`): the queue records them
 * as degraded, never as failed papers. Anything else is a genuine failure of this one extraction.
 */
const DEGRADED_CODES = new Set([
  'NO_ADAPTER', 'MISSING_CREDENTIAL', 'INVALID_CREDENTIAL', 'NO_CREDENTIAL_STORE', 'AUTH', 'ACCOUNT_SIGN_IN_REQUIRED', 'ACCOUNT_TOKEN_INVALID',
  'RATE_LIMIT', 'QUOTA', 'ACCOUNT_QUOTA', 'CONTEXT_WINDOW_EXCEEDED', 'UNKNOWN_MODEL', 'MODEL_UNSUPPORTED', 'UNSUPPORTED_REASONING_EFFORT',
  'SERVER', 'TIMEOUT', 'TRANSPORT', 'STREAM_CLOSED', 'EMPTY_RESPONSE', 'CLIENT_UPGRADE_REQUIRED',
])
/** Used only when a normal-mode route publishes no retryable codes. */
const DEFAULT_RETRYABLE = ['RATE_LIMIT', 'SERVER', 'TIMEOUT', 'TRANSPORT', 'STREAM_CLOSED', 'EMPTY_RESPONSE']

/** A degraded background outcome. Callers turn it into `degraded` state with this exact reason. */
export class KnowledgeDegradedError extends HarnessError {
  constructor(readonly reason: KnowledgeDegradedReason, message: string, options?: { cause?: unknown }) {
    super(message, 'KNOWLEDGE_DEGRADED', options)
  }
}

export interface ModelSource {
  /** User-picked selection for this tier, or `null` to follow the host default. */
  preference(tier: KnowledgeModelTier): KnowledgeModelSelection | null | undefined
  /** Host default model (H52 `agentDefaultModel.currentSelection()`), when the host exposes it. */
  hostDefault(): KnowledgeModelSelection | undefined
  /** Optional async readiness hook that awaits the initial host default model catalog lookup. */
  ensureHostDefault?(signal?: AbortSignal): Promise<KnowledgeModelSelection | undefined>
}

export interface RunTextRequest {
  readonly tier: KnowledgeModelTier
  readonly system: string
  readonly prompt: string
  readonly maxTokens: number
  readonly signal: AbortSignal
}

export interface RunTextResult {
  readonly text: string
  readonly modelId: string
  readonly attempts: number
}

export interface LlmRunnerOptions {
  /** Upper bound for local retries regardless of the provider policy. */
  readonly maxAttempts?: number
  /** Injected for tests; resolves after `ms` or rejects with the signal's reason. */
  readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void>
  readonly random?: () => number
}

function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(signal.reason); return }
    const timer = setTimeout(() => { signal.removeEventListener('abort', onAbort); resolve() }, ms)
    timer.unref?.()
    const onAbort = () => { clearTimeout(timer); reject(signal.reason) }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

/** Weak calls take the least reasoning effort the route offers; strong calls keep the chosen or default effort. */
export function leastReasoning(controls: Readonly<LlmCallControls>, model: { readonly reasoning?: { readonly efforts: readonly { readonly id: ReasoningEffortId }[] } }): LlmCallControls {
  const least = model.reasoning?.efforts[0]?.id
  return least ? { ...controls, reasoningEffort: least } : { ...controls }
}

export function failureReason(failure: Pick<LlmFailure, 'code'>): KnowledgeDegradedReason | undefined {
  return DEGRADED_CODES.has(failure.code) ? failure.code : undefined
}

function backoffDelay(policy: ResolvedRetryPolicy, attempt: number, failure: LlmFailure, random: () => number): number {
  const base = Math.min(policy.maxDelayMs, policy.initialDelayMs * 2 ** Math.max(0, attempt - 1))
  const jitter = 1 + (random() * 2 - 1) * policy.jitterRatio
  const local = Math.max(0, Math.round(base * jitter))
  return failure.providerRetryAfterMs ? Math.min(policy.maxDelayMs, Math.max(local, failure.providerRetryAfterMs)) : local
}

function retryable(policy: ResolvedRetryPolicy, failure: LlmFailure): boolean {
  if (policy.mode === 'always') return true
  const codes = policy.retryableCodes.length ? policy.retryableCodes : DEFAULT_RETRYABLE
  return codes.includes(failure.code)
}

/**
 * One-shot auxiliary model calls through the host `ctx.llm` (H63). A stream is a single provider attempt with no
 * built-in retry, so this runner executes the route's captured retry policy itself, bounded by `maxAttempts`.
 */
export class KnowledgeLlmRunner {
  readonly #maxAttempts: number
  readonly #sleep: (ms: number, signal: AbortSignal) => Promise<void>
  readonly #random: () => number

  constructor(private readonly llm: () => LlmRuntime | undefined, private readonly models: ModelSource, options: LlmRunnerOptions = {}) {
    this.#maxAttempts = Math.min(6, Math.max(1, Math.trunc(options.maxAttempts ?? 3)))
    this.#sleep = options.sleep ?? abortableSleep
    this.#random = options.random ?? Math.random
  }

  /** Distillation needs the strong route. A weak-only preference cannot supply it. */
  available(): boolean {
    return Boolean(this.llm() && (this.models.preference('strong') ?? this.models.hostDefault()))
  }

  async resolveSelection(tier: KnowledgeModelTier, signal?: AbortSignal): Promise<KnowledgeModelSelection> {
    signal?.throwIfAborted()
    const picked = this.models.preference(tier)
    const strongFallback = tier === 'weak' ? this.models.preference('strong') : undefined
    let selection = picked ?? (tier === 'weak' ? strongFallback : undefined) ?? this.models.hostDefault()
    if (!selection && this.models.ensureHostDefault) {
      selection = await this.models.ensureHostDefault(signal)
    }
    signal?.throwIfAborted()
    if (!selection) throw new KnowledgeDegradedError('KNOWLEDGE_LLM_UNAVAILABLE', '未配置可用模型：请在设置里选择强弱模型，或先在 DSH 里选好默认模型')
    return selection
  }

  async runText(request: RunTextRequest): Promise<RunTextResult> {
    request.signal.throwIfAborted()
    const llm = this.llm()
    if (!llm) throw new KnowledgeDegradedError('KNOWLEDGE_LLM_UNAVAILABLE', '宿主未提供模型服务')
    const selection = await this.resolveSelection(request.tier, request.signal)
    const weak = request.tier === 'weak'
    // The user picked an exact effort; otherwise weak calls drop to the least effort the route offers.
    const configure = weak && !selection.reasoningEffort ? leastReasoning : undefined
    let lastFailure: LlmFailure | undefined
    for (let attempt = 1; attempt <= this.#maxAttempts; attempt++) {
      let prepared: PreparedLlmCall
      try {
        prepared = await llm.prepareCall({
          provider: selection.provider, model: selection.model, maxTokens: request.maxTokens,
          ...(selection.reasoningEffort ? { reasoningEffort: ReasoningEffortId(selection.reasoningEffort) } : {}),
        }, request.signal, configure)
      } catch (cause) {
        request.signal.throwIfAborted()
        const code = typeof (cause as { code?: unknown })?.code === 'string' ? (cause as { code: string }).code : 'KNOWLEDGE_LLM_UNAVAILABLE'
        throw new KnowledgeDegradedError(failureReason({ code }) ?? 'KNOWLEDGE_LLM_UNAVAILABLE', `模型 ${selection.provider}/${selection.model} 当前不可用`, { cause })
      }
      const assembler = new BlockAssembler()
      // H63: BlockAssembler defaults to stop even when the transport never sent a finish event.
      let finished = false
      for await (const chunk of prepared.stream({ ...prepared.config, messages: [{ role: 'user', content: [{ type: 'text', text: request.prompt }] }], system: request.system, signal: request.signal, purpose: 'werden-knowledge' })) {
        if (chunk.type === 'finish') finished = true
        assembler.push(chunk)
      }
      request.signal.throwIfAborted()
      const finish = assembler.finish
      if (!finished) {
        lastFailure = { code: 'STREAM_CLOSED', message: '模型流未正常结束' }
      } else if (finish.kind === 'max-tokens') {
        throw new KnowledgeDegradedError('KNOWLEDGE_OUTPUT_TRUNCATED', '模型输出已达到长度上限，未采用不完整结果')
      } else if (finish.kind === 'stop') {
        const text = assembler.blocks().flatMap(block => block.type === 'text' ? [block.text] : []).join('')
        if (!text.trim()) {
          lastFailure = { code: 'EMPTY_RESPONSE', message: '模型没有返回内容' }
        } else {
          return { text, modelId: `${prepared.config.provider}/${prepared.config.model}`, attempts: attempt }
        }
      } else if (finish.kind === 'aborted') {
        request.signal.throwIfAborted()
        throw new KnowledgeDegradedError('KNOWLEDGE_LLM_UNAVAILABLE', finish.failure.message)
      } else if (finish.kind === 'error') {
        lastFailure = finish.failure
      } else {
        lastFailure = { code: 'KNOWLEDGE_OUTPUT_INVALID', message: `模型以 ${finish.kind} 结束，未返回文本` }
      }
      const policy = prepared.retryPolicy
      if (attempt >= this.#maxAttempts || (policy.mode === 'normal' && attempt > policy.maxRetries) || !retryable(policy, lastFailure)) break
      await this.#sleep(backoffDelay(prepared.retryPolicy, attempt, lastFailure, this.#random), request.signal)
    }
    const failure = lastFailure ?? { code: 'KNOWLEDGE_LLM_UNAVAILABLE', message: '模型调用失败' }
    const reason = failureReason(failure)
    if (reason) throw new KnowledgeDegradedError(reason, failure.message)
    throw new HarnessError(failure.message, failure.code === 'KNOWLEDGE_OUTPUT_INVALID' ? 'KNOWLEDGE_OUTPUT_INVALID' : 'KNOWLEDGE_LLM_FAILED')
  }
}

/**
 * Tolerant JSON extraction from a model reply: accepts a fenced block or the first balanced object.
 * Returns `undefined` rather than throwing so callers can degrade with `KNOWLEDGE_OUTPUT_INVALID`.
 */
export function parseJsonObject(text: string): Record<string, unknown> | undefined {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text)?.[1]
  for (const candidate of [fenced, text]) {
    if (!candidate) continue
    const start = candidate.indexOf('{')
    if (start < 0) continue
    let depth = 0, inString = false, escaped = false
    for (let i = start; i < candidate.length; i++) {
      const ch = candidate[i]
      if (inString) {
        if (escaped) escaped = false
        else if (ch === '\\') escaped = true
        else if (ch === '"') inString = false
        continue
      }
      if (ch === '"') inString = true
      else if (ch === '{') depth++
      else if (ch === '}' && --depth === 0) {
        const value = parseOrUndefined(candidate.slice(start, i + 1))
        if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
        break
      }
    }
  }
  return undefined
}

function parseOrUndefined(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch (_reason) {
    // Malformed JSON from the model: the caller tries the next candidate, then reports invalid output.
    return undefined
  }
}
