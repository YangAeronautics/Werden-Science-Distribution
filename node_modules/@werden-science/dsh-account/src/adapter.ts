import { randomUUID } from 'node:crypto'
import {
  LlmAdapter,
  LlmError,
  attributionHeaders,
  type GenerateOptions,
  type LlmModelBadge,
  type LlmModelInfo,
  type LlmProviderInfo,
  type LlmResolvedModelInfo,
  type ReasoningEffortId,
  type StreamChunk,
} from '@deepseek-ai/dsh-llm'
import {
  isBeijingPeakWindow,
  type AccountModelCatalogItem,
} from '@werden-science/dsh-contracts'
import { inferWireProtocolForModel } from './catalog-defaults.ts'
import { buildWireRequest, classifyGatewayHttpError, parseWireStream } from './protocols.ts'
import type { WerdenAccountService } from './service.ts'

function resolveBadgeForItem(item: AccountModelCatalogItem, at: Date): LlmModelBadge | undefined {
  if (item.pricing.kind === 'token_tou') {
    const isPeak = isBeijingPeakWindow(at, item.pricing.peakWindows)
    if (!isPeak) {
      const pct = Math.round(item.pricing.offPeakDiscount * 10)
      return {
        text: { zh: `官方闲时${pct}折`, en: `Off-Peak ${Math.round(item.pricing.offPeakDiscount * 100)}%` },
        tone: 'success',
      }
    }
  }
  if (!item.badge) return undefined
  if (typeof item.badge.text === 'string') {
    return { text: item.badge.text, tone: item.badge.tone }
  }
  const localized = item.badge.text
  return {
    text: {
      en: localized.en ?? localized.zh ?? item.name,
      ...localized,
    },
    tone: item.badge.tone,
  }
}

export class WerdenCloudLlmAdapter extends LlmAdapter {
  constructor(
    private readonly account: WerdenAccountService,
    private readonly fetchImpl: typeof fetch = globalThis.fetch,
  ) {
    super()
  }

  override providerInfo(provider: string): LlmProviderInfo {
    return {
      id: provider,
      name: this.account.config.providerName,
    }
  }

  override async listModels(provider: string): Promise<readonly LlmModelInfo[]> {
    const catalog = await this.account.listCloudModels()
    const now = this.account.now()
    return catalog.map(item => {
      const badge = resolveBadgeForItem(item, now)
      return {
        provider,
        id: item.id,
        name: item.name,
        ...(item.description !== undefined ? { description: item.description } : {}),
        ...(item.inputModalities !== undefined ? { inputModalities: [...item.inputModalities] } : {}),
        ...(badge !== undefined ? { badge } : {}),
      }
    })
  }

  override async resolveModel(
    provider: string,
    model: string,
    signal?: AbortSignal,
  ): Promise<LlmResolvedModelInfo> {
    const catalog = await this.account.listCloudModels({ ...(signal ? { signal } : {}) })
    const hit = catalog.find(item => item.id === model)
    if (!hit) {
      return { provider, id: model, name: model }
    }
    return {
      provider,
      id: hit.id,
      name: hit.name,
      ...(hit.description !== undefined ? { description: hit.description } : {}),
      ...(hit.inputModalities !== undefined ? { inputModalities: [...hit.inputModalities] } : {}),
      context: { contextWindow: hit.contextWindow },
      defaultMaxTokens: Math.min(hit.maxTokens, 16_384),
      ...(hit.reasoning
        ? {
            reasoning: {
              efforts: hit.reasoning.efforts.map(e => ({
                id: e.id as ReasoningEffortId,
                name: e.name,
                ...(e.description !== undefined ? { description: e.description } : {}),
              })),
              ...(hit.reasoning.defaultEffort !== undefined
                ? { defaultEffort: hit.reasoning.defaultEffort as ReasoningEffortId }
                : {}),
            },
          }
        : {}),
    }
  }

  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    options.signal?.throwIfAborted()
    const gatewayBase = this.account.gatewayBaseUrl
    if (!gatewayBase) {
      throw new LlmError('尚未配置 Werden 云推理网关地址（gatewayBaseUrl）', 'INVALID_CONFIG')
    }

    const catalog = await this.account.listCloudModels({ ...(options.signal ? { signal: options.signal } : {}) })
    const entry = catalog.find(item => item.id === options.model)
    const protocol = inferWireProtocolForModel(options.model, catalog)
    const injectCache = entry ? entry.cacheSupport === 'explicit-breakpoints' : protocol === 'anthropic-messages'
    const wire = buildWireRequest(protocol, options, injectCache)
    const idempotencyKey = randomUUID()

    let auth = await this.account.getValidGatewayToken({ ...(options.signal ? { signal: options.signal } : {}) })

    const sendOnce = async (bearer: string, orgId?: string): Promise<Response> => {
      const headers: Record<string, string> = {
        ...attributionHeaders(),
        ...wire.headers,
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        Authorization: `Bearer ${bearer}`,
        'Idempotency-Key': idempotencyKey,
        ...(orgId ? { 'X-Werden-Org-Id': orgId } : {}),
      }
      if (protocol === 'anthropic-messages') {
        headers['x-api-key'] = bearer
      }
      try {
        return await this.fetchImpl(`${gatewayBase}${wire.path}`, {
          method: 'POST',
          headers,
          body: JSON.stringify(wire.body),
          ...(options.signal ? { signal: options.signal } : {}),
        })
      } catch (cause) {
        if (options.signal?.aborted) throw cause
        throw new LlmError('连接 Werden 云推理网关失败', 'TRANSPORT', { cause })
      }
    }

    let response = await sendOnce(auth.bearerToken, auth.orgId)
    if (response.status === 401 && auth.source === 'session-gateway-token') {
      // Short-lived gateway token may have just expired or rotated; force one clean refresh before failing.
      auth = await this.account.getValidGatewayToken({
        forceRefresh: true,
        ...(options.signal ? { signal: options.signal } : {}),
      })
      response = await sendOnce(auth.bearerToken, auth.orgId)
    }

    if (!response.ok) {
      const text = await response.text()
      throw classifyGatewayHttpError(response.status, text, response.headers)
    }
    if (!response.body) {
      throw new LlmError('模型网关响应体为空，无法读取流式输出', 'EMPTY_RESPONSE')
    }

    yield* parseWireStream(protocol, response.body, options.signal)
  }
}
