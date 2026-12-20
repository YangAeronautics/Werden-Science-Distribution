/**
 * Shared runtime-safe contracts for Werden Cloud account, multi-relay model catalog,
 * and CNY micro-unit (`micro_cny`) wallet & billing calculations.
 *
 * Pure types and deterministic functions only — safe for both Node Host and Web Client.
 */

export const MICRO_CNY_PER_YUAN = 1_000_000

export type AccountModelFamily =
  | 'claude'
  | 'openai'
  | 'gemini'
  | 'deepseek'
  | 'glm'
  | 'grok'
  | 'minimax'
  | 'other'

export type AccountWireProtocol =
  | 'anthropic-messages'
  | 'openai-chat'
  | 'openai-responses'

export type AccountCacheSupport = 'explicit-breakpoints' | 'automatic' | 'none'

export type AccountModelModality = 'text' | 'image'

export interface TokenPriceRatesYuan {
  /** Uncached input price (CNY / 1M tokens). */
  readonly inputPer1mYuan: number
  /** Cache-hit read price (CNY / 1M tokens). */
  readonly cacheReadPer1mYuan: number
  /** Cache-write creation price (CNY / 1M tokens); defaults to inputPer1mYuan when omitted. */
  readonly cacheWritePer1mYuan?: number
  /** Output price (CNY / 1M tokens). */
  readonly outputPer1mYuan: number
  /** Optional separate reasoning token price when upstream bills reasoning outside outputTokens. */
  readonly reasoningPer1mYuan?: number
}

export interface TimeOfUseWindow {
  /** Inclusive start in Asia/Shanghai HH:MM. */
  readonly start: string
  /** Exclusive end in Asia/Shanghai HH:MM. */
  readonly end: string
}

export type AccountPricingRule =
  | ({ readonly kind: 'token_flat' } & TokenPriceRatesYuan)
  | {
      readonly kind: 'token_tou'
      readonly peak: TokenPriceRatesYuan
      /** Upstream native off-peak multiplier (e.g., 0.5 for DeepSeek official off-peak). */
      readonly offPeakDiscount: number
      readonly timezone: 'Asia/Shanghai'
      readonly peakWindows: readonly TimeOfUseWindow[]
      readonly providerNote: string
    }
  | {
      readonly kind: 'token_context_tiered'
      /** Total prompt tokens threshold above which longContext rates apply. */
      readonly thresholdTokens: number
      readonly base: TokenPriceRatesYuan
      readonly longContext: TokenPriceRatesYuan
    }
  | {
      readonly kind: 'per_call_tiered'
      /** CNY per call / image / page keyed by tier id (e.g. '1k' | '2k' | '4k' | 'page'). */
      readonly tiersYuan: Readonly<Record<string, number>>
    }

export interface AccountModelBadge {
  readonly text: string | Readonly<Record<string, string>>
  readonly tone: 'neutral' | 'info' | 'success' | 'warning'
}

export interface AccountModelReasoningEffort {
  readonly id: string
  readonly name: string
  readonly description?: string
}

export interface AccountModelCatalogItem {
  readonly id: string
  readonly family: AccountModelFamily
  readonly name: string
  readonly description?: string
  readonly wireProtocol: AccountWireProtocol
  readonly cacheSupport: AccountCacheSupport
  readonly contextWindow: number
  readonly maxTokens: number
  readonly inputModalities?: readonly AccountModelModality[]
  readonly reasoning?: {
    readonly efforts: readonly AccountModelReasoningEffort[]
    readonly defaultEffort?: string
  }
  readonly pricing: AccountPricingRule
  readonly badge?: AccountModelBadge
}

export interface AccountModelCatalogResponse {
  readonly asOf: string
  readonly models: readonly AccountModelCatalogItem[]
}

export interface AccountWalletSummary {
  /** Promotional / academic grant balance in micro_cny (non-invoiceable). */
  readonly promoMicroCny: number
  /** Optional subscription window balance in micro_cny (Phase 3). */
  readonly planMicroCny: number
  /** Paid prepaid cash balance in micro_cny (invoiceable). */
  readonly cashMicroCny: number
  /** Sum of spendable balances in micro_cny. */
  readonly totalMicroCny: number
  /** Cumulative paid cash eligible for tax invoicing in micro_cny. */
  readonly invoiceableMicroCny: number
}

export interface AccountOrgSummary {
  readonly id: string
  readonly kind: 'personal' | 'lab'
  readonly name: string
  readonly role: 'owner' | 'admin' | 'member'
  readonly monthlyCapMicroCny?: number | null
  readonly monthSpentMicroCny?: number
}

export interface AccountPaymentCapabilities {
  readonly redeemCode: boolean
  readonly offlineTransfer: boolean
  readonly wechatPay: boolean
  readonly alipay: boolean
}

export interface AccountUserSummary {
  readonly id: string
  readonly email: string
  readonly username: string | null
  readonly accountTier: 'regular' | 'edu' | 'go' | 'plus' | 'pro'
  readonly emailVerified: boolean
}

export interface AccountSnapshotSummary {
  readonly status: 'unauthenticated' | 'authenticated' | 'offline_degraded'
  readonly apiConfigured: boolean
  readonly providerId: string
  readonly user?: AccountUserSummary
  readonly activeOrg?: AccountOrgSummary
  readonly orgs?: readonly AccountOrgSummary[]
  readonly wallet?: AccountWalletSummary
  readonly usageSyncedAt?: string | null
  readonly paymentCapabilities?: AccountPaymentCapabilities
  readonly degradedReason?: string | null
}

export interface AccountUsageInput {
  /** Disjoint uncached input tokens. */
  readonly inputTokens: number
  readonly cacheReadTokens?: number
  readonly cacheWriteTokens?: number
  readonly outputTokens: number
  readonly reasoningTokens?: number
  /** True when the upstream returned zero visible content blocks and must not be billed. */
  readonly isEmptyResponse?: boolean
  /** Optional tier key for `per_call_tiered` pricing. */
  readonly callTier?: string
}

export interface AccountCostQuoteResult {
  readonly model: string
  readonly billedMicroCny: number
  readonly cacheSavedMicroCny: number
  readonly pricingTier: 'flat' | 'peak' | 'off-peak' | 'long-context' | 'per-call' | 'waived-empty'
}

export interface AccountRedeemResult {
  readonly redeemed: true
  readonly bucket: 'promo' | 'cash'
  readonly creditedMicroCny: number
  readonly invoiceable: boolean
  readonly wallet: AccountWalletSummary
}

export interface UpstreamChannelCostRule {
  readonly channelId: string
  readonly vendorKind: 'official' | 'relay'
  readonly currency: 'CNY' | 'USD'
  readonly usdExchangeRate?: number
  /** Multiplier applied by the relay or upstream contract (e.g. 0.5 for 50% relay discount). */
  readonly discountMultiplier: number
  readonly baseRule: AccountPricingRule
}

export interface ChannelMarginBreakdown {
  readonly billedMicroCny: number
  readonly costMicroCny: number
  readonly marginMicroCny: number
  readonly marginRatio: number | null
}

/** 2026 China statutory holidays (Asia/Shanghai YYYY-MM-DD) for native upstream TOU models (e.g., DeepSeek). */
export const CN_STATUTORY_HOLIDAYS_2026: readonly string[] = Object.freeze([
  '2026-01-01', '2026-01-02', '2026-01-03',
  '2026-02-15', '2026-02-16', '2026-02-17', '2026-02-18', '2026-02-19', '2026-02-20', '2026-02-21', '2026-02-22', '2026-02-23',
  '2026-04-04', '2026-04-05', '2026-04-06',
  '2026-05-01', '2026-05-02', '2026-05-03', '2026-05-04', '2026-05-05',
  '2026-06-19', '2026-06-20', '2026-06-21',
  '2026-09-25', '2026-09-26', '2026-09-27',
  '2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04', '2026-10-05', '2026-10-06', '2026-10-07',
])

const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1_000

function parseClockMinutes(clock: string): number {
  const match = /^(\d{2}):(\d{2})$/.exec(clock)
  if (!match) throw new RangeError(`Invalid HH:MM clock string: ${clock}`)
  const hours = Number(match[1])
  const minutes = Number(match[2])
  if (hours > 24 || minutes > 59 || (hours === 24 && minutes > 0)) {
    throw new RangeError(`Out-of-range clock string: ${clock}`)
  }
  return hours * 60 + minutes
}

/**
 * Determine whether `at` falls inside a native Beijing-time peak window.
 * Weekends and statutory holidays are always off-peak.
 */
export function isBeijingPeakWindow(
  at: Date,
  peakWindows: readonly TimeOfUseWindow[],
  holidays: readonly string[] = CN_STATUTORY_HOLIDAYS_2026,
): boolean {
  const ms = at.getTime()
  if (!Number.isFinite(ms)) throw new RangeError('Invalid Date for peak-window evaluation')
  const bj = new Date(ms + BEIJING_OFFSET_MS)
  const day = bj.getUTCDay()
  if (day === 0 || day === 6) return false
  const isoDay = bj.toISOString().slice(0, 10)
  if (holidays.includes(isoDay)) return false
  const mins = bj.getUTCHours() * 60 + bj.getUTCMinutes()
  return peakWindows.some(win => mins >= parseClockMinutes(win.start) && mins < parseClockMinutes(win.end))
}

function assertNonNegativeFinite(value: number, label: string): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${label} must be a non-negative finite number, got ${String(value)}`)
  }
  return value
}

function priceTokensMicroCny(
  rates: TokenPriceRatesYuan,
  inputTokens: number,
  cacheReadTokens: number,
  cacheWriteTokens: number,
  outputTokens: number,
  reasoningTokens: number,
): { billedMicroCny: number; cacheSavedMicroCny: number } {
  const cacheWriteRate = rates.cacheWritePer1mYuan ?? rates.inputPer1mYuan
  const reasoningRate = rates.reasoningPer1mYuan ?? 0
  // 1M tokens at X CNY/1M == X micro_cny per token!
  const rawMicro =
    inputTokens * rates.inputPer1mYuan +
    cacheReadTokens * rates.cacheReadPer1mYuan +
    cacheWriteTokens * cacheWriteRate +
    outputTokens * rates.outputPer1mYuan +
    reasoningTokens * reasoningRate
  const billedMicroCny = Math.round(rawMicro)
  const savedPerToken = Math.max(0, rates.inputPer1mYuan - rates.cacheReadPer1mYuan)
  const cacheSavedMicroCny = Math.round(cacheReadTokens * savedPerToken)
  return { billedMicroCny, cacheSavedMicroCny }
}

function scaleRates(rates: TokenPriceRatesYuan, factor: number): TokenPriceRatesYuan {
  return {
    inputPer1mYuan: rates.inputPer1mYuan * factor,
    cacheReadPer1mYuan: rates.cacheReadPer1mYuan * factor,
    ...(rates.cacheWritePer1mYuan === undefined ? {} : { cacheWritePer1mYuan: rates.cacheWritePer1mYuan * factor }),
    outputPer1mYuan: rates.outputPer1mYuan * factor,
    ...(rates.reasoningPer1mYuan === undefined ? {} : { reasoningPer1mYuan: rates.reasoningPer1mYuan * factor }),
  }
}

/**
 * Deterministic CNY micro-unit cost calculation shared by server billing and quote views.
 * Enforces zero charge for empty responses (`isEmptyResponse: true`).
 */
export function computeMicroCnyCost(
  model: string,
  rule: AccountPricingRule,
  usage: AccountUsageInput,
  at: Date = new Date(),
  holidays: readonly string[] = CN_STATUTORY_HOLIDAYS_2026,
): AccountCostQuoteResult {
  if (usage.isEmptyResponse === true) {
    return { model, billedMicroCny: 0, cacheSavedMicroCny: 0, pricingTier: 'waived-empty' }
  }
  if (rule.kind === 'per_call_tiered') {
    const tierKey = usage.callTier ?? 'default'
    const yuan = rule.tiersYuan[tierKey]
    if (yuan === undefined) {
      throw new RangeError(`Unknown per-call pricing tier "${tierKey}" for model "${model}"`)
    }
    return {
      model,
      billedMicroCny: Math.round(assertNonNegativeFinite(yuan, 'tierYuan') * MICRO_CNY_PER_YUAN),
      cacheSavedMicroCny: 0,
      pricingTier: 'per-call',
    }
  }
  const inputTokens = assertNonNegativeFinite(usage.inputTokens, 'inputTokens')
  const cacheReadTokens = assertNonNegativeFinite(usage.cacheReadTokens ?? 0, 'cacheReadTokens')
  const cacheWriteTokens = assertNonNegativeFinite(usage.cacheWriteTokens ?? 0, 'cacheWriteTokens')
  const outputTokens = assertNonNegativeFinite(usage.outputTokens, 'outputTokens')
  const reasoningTokens = assertNonNegativeFinite(usage.reasoningTokens ?? 0, 'reasoningTokens')

  if (rule.kind === 'token_flat') {
    const { billedMicroCny, cacheSavedMicroCny } = priceTokensMicroCny(
      rule,
      inputTokens,
      cacheReadTokens,
      cacheWriteTokens,
      outputTokens,
      reasoningTokens,
    )
    return { model, billedMicroCny, cacheSavedMicroCny, pricingTier: 'flat' }
  }

  if (rule.kind === 'token_tou') {
    const peak = isBeijingPeakWindow(at, rule.peakWindows, holidays)
    const effective = peak ? rule.peak : scaleRates(rule.peak, rule.offPeakDiscount)
    const { billedMicroCny, cacheSavedMicroCny } = priceTokensMicroCny(
      effective,
      inputTokens,
      cacheReadTokens,
      cacheWriteTokens,
      outputTokens,
      reasoningTokens,
    )
    return { model, billedMicroCny, cacheSavedMicroCny, pricingTier: peak ? 'peak' : 'off-peak' }
  }

  const totalPrompt = inputTokens + cacheReadTokens + cacheWriteTokens
  const isLong = totalPrompt > rule.thresholdTokens
  const active = isLong ? rule.longContext : rule.base
  const { billedMicroCny, cacheSavedMicroCny } = priceTokensMicroCny(
    active,
    inputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    outputTokens,
    reasoningTokens,
  )
  return { model, billedMicroCny, cacheSavedMicroCny, pricingTier: isLong ? 'long-context' : 'flat' }
}

/**
 * Compute real-time procurement cost and gross margin for an upstream relay or official channel,
 * keeping retail user billing completely decoupled from channel failover.
 */
export function computeChannelMarginMicroCny(
  model: string,
  retailRule: AccountPricingRule,
  channelCost: UpstreamChannelCostRule,
  usage: AccountUsageInput,
  at: Date = new Date(),
  holidays: readonly string[] = CN_STATUTORY_HOLIDAYS_2026,
): ChannelMarginBreakdown {
  const retail = computeMicroCnyCost(model, retailRule, usage, at, holidays)
  const rawChannel = computeMicroCnyCost(model, channelCost.baseRule, usage, at, holidays)
  const fx = channelCost.currency === 'USD' ? (channelCost.usdExchangeRate ?? 7.3) : 1
  if (!Number.isFinite(fx) || fx <= 0) throw new RangeError(`Invalid FX rate: ${String(fx)}`)
  if (!Number.isFinite(channelCost.discountMultiplier) || channelCost.discountMultiplier < 0) {
    throw new RangeError(`Invalid channel discountMultiplier: ${String(channelCost.discountMultiplier)}`)
  }
  const costMicroCny = Math.round(rawChannel.billedMicroCny * fx * channelCost.discountMultiplier)
  const marginMicroCny = retail.billedMicroCny - costMicroCny
  const marginRatio = retail.billedMicroCny > 0 ? Math.round((marginMicroCny / retail.billedMicroCny) * 10_000) / 10_000 : null
  return { billedMicroCny: retail.billedMicroCny, costMicroCny, marginMicroCny, marginRatio }
}

/**
 * Format an integer `micro_cny` balance or turn cost as a human-readable CNY string (e.g. `¥12.50`).
 */
export function formatMicroCny(microCny: number, options: { digits?: number; symbol?: string } = {}): string {
  const safe = Number.isFinite(microCny) ? microCny : 0
  const yuan = safe / MICRO_CNY_PER_YUAN
  const digits = options.digits ?? (Math.abs(yuan) > 0 && Math.abs(yuan) < 0.01 ? 4 : 2)
  const symbol = options.symbol ?? '¥'
  const sign = yuan < 0 ? '-' : ''
  return `${sign}${symbol}${Math.abs(yuan).toFixed(digits)}`
}
