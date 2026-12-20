import { useEffect, useRef, useState } from 'react'
import { composerProvidersFromCatalog, encodeModelKey, orderModelProviderGroups, resolveSelectionForModelKey, type BridgeModelCatalog, type BridgeModelSelection } from './agent-options.ts'
import { request } from './hub-http.ts'
import type {
  EnginePrefs,
  IngestSnapshot,
  KeyName,
  KnowledgeModelOption,
  KnowledgeModelSelection,
  KnowledgeSettingsPatch,
  LibraryData,
  ModelOption,
  ModelSettingsData,
  PackageStatus,
} from './registry/blocks/agent-ui/research-workbench/library-contract.ts'
import type { ResearchExperimentEntry, ResearchTextMaterialEntry } from './registry/blocks/agent-ui/research-workbench/research-types.ts'

type KnowledgeState = {
  domainKnowledgeAutoExtract?: boolean
  domainKnowledgeDefaultInChat?: boolean
  knowledgeWeakModel?: KnowledgeModelSelection | null
  knowledgeStrongModel?: KnowledgeModelSelection | null
}
type NormalizedKnowledgeState = {
  domainKnowledgeAutoExtract: boolean
  domainKnowledgeDefaultInChat: boolean
  knowledgeWeakModel: KnowledgeModelSelection | null
  knowledgeStrongModel: KnowledgeModelSelection | null
}
type CredentialState = NonNullable<NonNullable<ModelSettingsData['credentials']>[KeyName]>
/** Wire shape of `GET settings/engines`; the newer preference fields stay optional for older bridges. */
type VectorizeEffort = "low" | "medium" | "high" | "xhigh" | "max" | "ultra"
const VECTORIZE_EFFORTS: readonly VectorizeEffort[] = ["low", "medium", "high", "xhigh", "max", "ultra"]
type EngineState = Omit<
  EnginePrefs,
  | 'visionEndpoint'
  | 'imageGenModel'
  | 'imageGenEndpoint'
  | 'figureVectorizeModel'
  | 'figureVectorizeEffort'
  | 'localMineruCommand'
  | 'pythonCommand'
  | 'scholarMailto'
  | 'maxSearchResults'
>
  & Record<KeyName, CredentialState>
  & { imageGenApiKey?: { configured: boolean } }
  & KnowledgeState
  & {
    degraded: boolean
    digupCommand?: string
    visionEndpoint?: string
    imageGenModel?: string
    imageGenEndpoint?: string
    figureVectorizeModel?: string
    figureVectorizeEffort?: VectorizeEffort
    localMineruCommand?: string
    pythonCommand?: string
    scholarMailto?: string
    maxSearchResults?: number
    indexedFigures?: number
    indexedTexts?: number
  }
/** What the hook actually stores: the optional wire fields normalized to concrete values. */
type NormalizedEngineState = Omit<
  EngineState,
  | 'visionEndpoint'
  | 'imageGenModel'
  | 'imageGenEndpoint'
  | 'figureVectorizeModel'
  | 'figureVectorizeEffort'
  | 'imageGenApiKey'
  | 'localMineruCommand'
  | 'pythonCommand'
  | 'scholarMailto'
  | 'maxSearchResults'
  | keyof KnowledgeState
>
  & NormalizedKnowledgeState
  & {
    visionEndpoint: string
    imageGenModel: string
    imageGenEndpoint: string
    figureVectorizeModel: string
    figureVectorizeEffort: VectorizeEffort
    imageGenApiKey: { configured: boolean }
    localMineruCommand: string
    pythonCommand: string
    scholarMailto: string
    maxSearchResults: number
  }
type Tier = 'R0' | 'R1' | 'R2'
type QueueWire = Omit<IngestSnapshot, 'jobs'> & {
  jobs: Array<Omit<IngestSnapshot['jobs'][number], 'extractor' | 'errorCode'> & { extractor: string | null; errorCode: string | null }>
  digup: { tier: Tier; mode: 'keyword' | 'semantic' | 'image'; degraded: boolean; packages?: Array<{ id: 'text' | 'media'; state: 'missing' | 'partial' | 'downloading' | 'verifying' | 'ready' | 'failed'; bytes: number; total: number }>; indexedFigures?: number; indexedTexts?: number }
  reason: string | null
}
interface Options {
  enabled: boolean
  refreshKey?: unknown
  progress?: { name: string; bytes: number; total: number } | undefined
  modelCatalog: BridgeModelCatalog | null
  textMaterials?: readonly ResearchTextMaterialEntry[] | undefined
  experiments?: readonly ResearchExperimentEntry[] | undefined
  onOpenSentence?: ((id: string) => void) | undefined
  onUseSentence?: ((id: string) => void) | undefined
  onOpenExperiment?: ((id: string) => void) | undefined
  onDefaultModel?: ((selection: BridgeModelSelection, signal: AbortSignal) => Promise<{ selected: BridgeModelSelection }>) | undefined
  /** Leave the workbench and configure providers in the DSH host. */
  onReturnToHost?: (() => void) | undefined
  /** Triggered after engine/model settings are persisted so diagnostics refresh immediately. */
  onSettingsSaved?: (() => void) | undefined
}
const unavailable = '服务暂不可用，请检查引擎配置后重试。'
/** 失败必须可见：带上服务端返回的错误码，不要提示成"已保存"。 */
const writeFailure = (lead: string, error: unknown) => {
  const code = error && typeof error === 'object' && 'code' in error && typeof (error as { code?: unknown }).code === 'string'
    ? (error as { code: string }).code : ''
  if (error instanceof Error && error.message) return code ? `${lead}：${error.message}（${code}）` : `${lead}：${error.message}`
  return code ? `${lead}：${code}` : `${lead}，请稍后重试。`
}
function knowledgeModel(value: unknown): value is KnowledgeModelSelection | null {
  if (value === null) return true
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const selection = value as Record<string, unknown>
  return typeof selection.provider === 'string' && typeof selection.model === 'string'
    && (selection.reasoningEffort === undefined || typeof selection.reasoningEffort === 'string')
}
function checkedSettings(value: EngineState): NormalizedEngineState {
  if (!value || typeof value.autoIngest !== 'boolean'
      || !['huggingface', 'hf-mirror', 'local'].includes(value.digupDownloadSource)
      || typeof value.defaultModel !== 'string' || typeof value.visionModel !== 'string'
      || typeof value.mineruApiKey?.configured !== 'boolean' || typeof value.visionApiKey?.configured !== 'boolean'
      || (value.digupCommand !== undefined && typeof value.digupCommand !== 'string')
      || (value.domainKnowledgeAutoExtract !== undefined && typeof value.domainKnowledgeAutoExtract !== 'boolean')
      || (value.domainKnowledgeDefaultInChat !== undefined && typeof value.domainKnowledgeDefaultInChat !== 'boolean')
      || (value.knowledgeWeakModel !== undefined && !knowledgeModel(value.knowledgeWeakModel))
      || (value.knowledgeStrongModel !== undefined && !knowledgeModel(value.knowledgeStrongModel))
      || typeof value.degraded !== 'boolean') throw new Error(unavailable)
  const text = (input: unknown) => (typeof input === 'string' ? input : '')
  const limit = value.maxSearchResults
  const effort = VECTORIZE_EFFORTS.includes(value.figureVectorizeEffort as VectorizeEffort)
    ? (value.figureVectorizeEffort as VectorizeEffort)
    : 'high'
  return {
    ...value,
    mineruApiKey: credentialPresence(value.mineruApiKey),
    visionApiKey: credentialPresence(value.visionApiKey),
    domainKnowledgeAutoExtract: value.domainKnowledgeAutoExtract ?? true,
    domainKnowledgeDefaultInChat: value.domainKnowledgeDefaultInChat ?? true,
    knowledgeWeakModel: value.knowledgeWeakModel ?? null,
    knowledgeStrongModel: value.knowledgeStrongModel ?? null,
    visionEndpoint: text(value.visionEndpoint),
    imageGenModel: text(value.imageGenModel),
    imageGenEndpoint: text(value.imageGenEndpoint),
    figureVectorizeModel: text(value.figureVectorizeModel),
    figureVectorizeEffort: effort,
    imageGenApiKey: typeof value.imageGenApiKey?.configured === 'boolean' ? value.imageGenApiKey : { configured: false },
    localMineruCommand: text(value.localMineruCommand),
    pythonCommand: text(value.pythonCommand),
    scholarMailto: text(value.scholarMailto),
    maxSearchResults: typeof limit === 'number' && Number.isSafeInteger(limit) && limit >= 1 && limit <= 100 ? limit : 20,
    ...(Number.isSafeInteger(value.indexedFigures) ? { indexedFigures: value.indexedFigures } : {}),
    ...(Number.isSafeInteger(value.indexedTexts) ? { indexedTexts: value.indexedTexts } : {}),
  }
}
const credentialSources = { file: 'DSH 宿主凭据', env: '启动环境', 'project-env': '项目环境', 'user-env': '用户环境' }
function credentialPresence({ configured, source, writable }: CredentialState): CredentialState {
  return {
    configured,
    ...(configured ? { maskedHint: '••••••••' } : {}),
    ...(configured && typeof source === 'string' && Object.hasOwn(credentialSources, source) ? { source } : {}),
    ...(typeof writable === 'boolean' ? { writable } : {}),
  }
}

const mineruUnconfirmed = '无法确认 MinerU 密钥变更是否已生效，请刷新设置并核对凭据来源。'
function mineruWriteFeedback(settings: NormalizedEngineState, cleared: boolean) {
  const { configured, source } = settings.mineruApiKey
  if (settings.degraded) return mineruUnconfirmed
  if (cleared) {
    if (!configured) return '已清除 DSH 保存的 MinerU 密钥，当前未配置密钥。'
    if (source && source !== 'file') return `已清除 DSH 保存的 MinerU 密钥，现已回退到${credentialSources[source]}的 MINERU_API_KEY，云端解析仍会使用该密钥。`
    return mineruUnconfirmed
  }
  if (!configured || (source && source !== 'file')) return mineruUnconfirmed
  return source === 'file' ? 'MinerU 密钥已保存至 DSH 宿主凭据，尚未验证。请解析测试 PDF。'
    : 'DSH 报告已配置 MinerU 密钥，但未提供来源。请解析测试 PDF，确认密钥是否可用。'
}

// Never render arbitrary API messages, reason/detail fields, key masks or provider labels.
function mineruFailure(code: unknown, info: CredentialState | undefined, writing = false): string {
  switch (code) {
    case 'MINERU_AUTH': {
      const source = info?.source
      const hint = source === 'file' ? 'DSH 宿主凭据优先于环境变量。'
        : source ? `密钥来自${credentialSources[source]}，修改环境变量后请重启 DSH。` : ''
      return `MinerU 认证失败。${hint}请检查 API Token 的有效期和解析权限，必要时更新密钥后重新验证。`
    }
    case 'MINERU_CREDENTIAL_INVALID': return 'MinerU 密钥格式无效。请只粘贴一个 API Token，不要包含引号、换行或重复的 Bearer 前缀。'
    case 'MINERU_NOT_CONFIGURED': return '尚未配置 MinerU 密钥。请先保存 API Token，再解析测试 PDF。'
    case 'MINERU_CREDENTIAL_CHANGED': return '验证期间 MinerU 密钥已变更，请重新验证。'
    case 'CREDENTIALS_UNAVAILABLE':
    case 'MINERU_CREDENTIAL_UNAVAILABLE': return '无法读取 MinerU 密钥，请检查 DSH 凭据服务。'
    case 'CREDENTIAL_WRITE_FAILED': return '无法修改 MinerU 密钥，请检查 DSH 凭据服务及写入权限。'
    case 'CREDENTIAL_WRITE_UNCONFIRMED': return mineruUnconfirmed
    case 'MINERU_QUOTA': return '请检查 MinerU 解析额度或请求频率，稍后重试。'
    case 'MINERU_TIMEOUT': return 'MinerU 云端解析超时，请稍后重试。'
    case 'MINERU_TEST_BUSY': return '正在验证 MinerU，请等待本次测试完成。'
    case 'MINERU_UNAVAILABLE': return 'MinerU 暂不可用，请检查文献解析组件和网络连接。'
    default: return writing ? mineruUnconfirmed : 'MinerU 未通过云端解析验证：未取得有效的测试 PDF 版面结果，请重试。'
  }
}

/** Strong/weak model choices straight from the host catalog; `undefined` when the catalog is unavailable. */
export function knowledgeModelOptions(catalog: BridgeModelCatalog | null): KnowledgeModelOption[] | undefined {
  if (!catalog) return undefined
  return orderModelProviderGroups(catalog.groups, catalog.routableProviders).flatMap(group => group.models.map(model => ({
    id: encodeModelKey({ provider: group.id, model: model.id }),
    label: `${group.name} · ${model.name}`,
    provider: group.id,
    model: model.id,
    ...(model.reasoning && model.reasoning.efforts.length > 0
      ? { efforts: model.reasoning.efforts.map(effort => ({ id: effort.id, label: effort.name })) }
      : {}),
  })))
}

export function useLibraryEngines(options: Options) {
  const { enabled, refreshKey } = options
  const catalog = options.modelCatalog
  const modelCatalog = catalog && Array.isArray(catalog.groups) && Array.isArray(catalog.routableProviders)
    && catalog.groups.every(g => g && typeof g.id === 'string' && typeof g.name === 'string' && Array.isArray(g.models) && g.models.every((m: { id?: unknown; name?: unknown }) => m && typeof m.id === 'string' && typeof m.name === 'string')) ? catalog : null
  const defaultSelection = modelCatalog?.default?.provider && modelCatalog.default.model ? modelCatalog.default : undefined
  const [settings, setSettings] = useState<NormalizedEngineState>()
  const [queue, setQueue] = useState<QueueWire>()
  const [feedback, setFeedback] = useState('')
  const [queueError, setQueueError] = useState('')
  const [loading, setLoading] = useState(false)
  const [revision, reload] = useState(0)
  const [selected, setSelected] = useState<BridgeModelSelection>()
  /**
   * Optimistic pin layer: `true` = fixed selection, `false` = follow host, `undefined` = trust the
   * server-reported state (`catalog.defaultPinned`). Never derived from the rendered model name.
   */
  const [pinned, setPinned] = useState<boolean>()
  /** 宿主写入成功后回传的真实推理档位，优先于目录缓存里的默认值。 */
  const [effort, setEffort] = useState<string>()
  const [hardware, setHardware] = useState<string>()
  const [downloading, setDownloading] = useState(false)
  const life = useRef<AbortController | null>(null)
  const settingsVersion = useRef(0)
  const queueVersion = useRef(0)
  const pending = useRef(new Set<string>())

  useEffect(() => {
    const ac = new AbortController()
    life.current = enabled ? ac : null
    setSettings(undefined); setSelected(undefined); setHardware(undefined); setDownloading(false)
    setFeedback(''); setQueue(undefined); setQueueError('')
    if (enabled) {
      const version = ++settingsVersion.current
      void request<EngineState>('settings/engines', undefined, ac.signal).then(result => {
        if (!ac.signal.aborted && settingsVersion.current === version) setSettings(checkedSettings(result))
      }).catch(() => { if (!ac.signal.aborted && settingsVersion.current === version) setFeedback(unavailable) })
    }
    return () => { ac.abort(); life.current = null; pending.current.clear() }
  }, [enabled])
  useEffect(() => { setSelected(undefined); setEffort(undefined) }, [defaultSelection?.provider, defaultSelection?.model, defaultSelection?.reasoningEffort])
  const catalogPinned = modelCatalog?.defaultPinned
  // 服务端重新报告的固定状态到达时才丢掉乐观层；设置加载本身不是状态变更来源。
  useEffect(() => { setPinned(undefined) }, [catalogPinned])
  useEffect(() => {
    if (!enabled) return
    const ac = new AbortController()
    const version = ++queueVersion.current
    setLoading(true)
    void request<QueueWire>('ingest/status', undefined, ac.signal).then(result => {
      if (!ac.signal.aborted && version === queueVersion.current) { setQueue(result); setQueueError('') }
    }).catch(() => {
      if (!ac.signal.aborted && version === queueVersion.current) { setQueue(undefined); setQueueError(unavailable) }
    }).finally(() => { if (!ac.signal.aborted) setLoading(false) })
    return () => ac.abort()
  }, [enabled, refreshKey, revision])

  /**
   * "Did we pin a default model": optimistic layer first, then the flag the server reports on the
   * catalog, then the stored preference (older bridges omit the flag). An empty preference means
   * follow the host default, so it can never be inferred from the displayed model name.
   */
  const reportedPinned = typeof catalogPinned === 'boolean'
    ? catalogPinned
    : Boolean(settings?.defaultModel || defaultSelection)
  const fixed = pinned ?? reportedPinned

  function run(key: string, action: (signal: AbortSignal) => Promise<void>, failure?: (code: unknown) => string) {
    const controller = life.current
    if (!enabled || !controller || controller.signal.aborted) return
    if (pending.current.has(key)) { setFeedback('上一项操作尚未完成。'); return }
    pending.current.add(key)
    setFeedback('正在处理…')
    void action(controller.signal).catch(error => {
      if (!controller.signal.aborted) {
        const code = typeof error?.code === 'string' && /^[A-Z_]{2,64}$/.test(error.code) ? `（${error.code}）` : ''
        setFeedback(failure ? failure(error?.code) : `${unavailable}${code}`)
        if (key === 'queue') setQueueError(unavailable)
      }
    }).finally(() => { if (!controller.signal.aborted) pending.current.delete(key) })
  }
  async function saveModel(selection: BridgeModelSelection, signal: AbortSignal) {
    const result = options.onDefaultModel ? await options.onDefaultModel(selection, signal)
      : await request<{ selected: BridgeModelSelection }>('models/default', selection, signal, 'PUT')
    signal.throwIfAborted()
    if (result.selected?.provider !== selection.provider || result.selected?.model !== selection.model || result.selected?.reasoningEffort !== selection.reasoningEffort) {
      throw Object.assign(new Error('宿主未确认选定模型'), { code: 'MODEL_SELECTION_UNCONFIRMED' })
    }
    setSelected(result.selected)
    setPinned(true)
    setEffort(result.selected.reasoningEffort)
    setFeedback('模型配置已保存，尚未验证调用。')
    return result.selected
  }
  /**
   * Write (or clear) the default model. An empty key sends `{ selection: null }`, which is the
   * only request the bridge treats as "follow the DSH host default"; the server answer decides
   * the final state, so a bridge that cannot clear is visible instead of silently pinned.
   */
  function writeDefaultModel(key: string): Promise<void> {
    const controller = life.current
    if (!enabled || !controller || controller.signal.aborted) return Promise.resolve()
    if (pending.current.has('default-model')) { setFeedback('上一项操作尚未完成。'); return Promise.resolve() }
    pending.current.add('default-model')
    const done = () => { if (!controller.signal.aborted) pending.current.delete('default-model') }
    if (!key) {
      const previous = fixed
      const previousSelected = selected
      setPinned(false); setSelected(undefined)
      setFeedback('正在处理…')
      return request<{ selected: null; following?: boolean }>('models/default', { selection: null }, controller.signal, 'PUT')
        .then(response => {
          if (controller.signal.aborted) return
          const following = response?.following === true
          setPinned(!following)
          setFeedback(following ? '已改为跟随 DSH 宿主默认。' : '宿主未确认清除，默认模型仍为固定选择。')
          if (following) options.onSettingsSaved?.()
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) return
          setPinned(previous); setSelected(previousSelected)
          setFeedback(writeFailure('未能改为跟随宿主默认', error))
        })
        .finally(done)
    }
    const selection = resolveSelectionForModelKey(modelCatalog, key, selected ?? defaultSelection)
    if (!selection) { pending.current.delete('default-model'); setFeedback('模型已不在当前可用目录中，请重新选择。'); return Promise.resolve() }
    const previous = fixed
    const previousSelected = selected
    setPinned(true); setSelected(selection)
    setFeedback('正在处理…')
    return saveModel(selection, controller.signal)
      .then(() => {
        if (!controller.signal.aborted) options.onSettingsSaved?.()
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        setPinned(previous); setSelected(previousSelected)
        setFeedback(writeFailure('默认模型未能保存', error))
      })
      .finally(done)
  }
  function updatePreferences(patch: Partial<EnginePrefs> | Partial<Record<KeyName, string | null>>) {
    if ('defaultModel' in patch) { void writeDefaultModel(patch.defaultModel ?? ''); return }
    const mineru = 'mineruApiKey' in patch
    if (mineru && settings?.mineruApiKey.writable === false) { setFeedback('当前 MinerU 密钥只读，请在凭据来源处更新。'); return }
    run('settings', async signal => {
      ++settingsVersion.current
      const next = checkedSettings(await request<EngineState>('settings/engines', patch, signal, 'PUT'))
      if (signal.aborted) return
      setSettings(next)
      if (mineru) setFeedback(mineruWriteFeedback(next, patch.mineruApiKey === null))
      else if (next.degraded) { setFeedback('设置已提交，当前无法确认凭据状态。'); return }
      else setFeedback('已保存。')
      options.onSettingsSaved?.()
    }, mineru ? code => mineruFailure(code, settings?.mineruApiKey, true) : undefined)
  }
  function updateKnowledge(patch: KnowledgeSettingsPatch) {
    run('knowledge', async signal => {
      ++settingsVersion.current
      const next = await request<EngineState>('settings/engines', patch, signal, 'PUT')
      if (signal.aborted) return
      setSettings(checkedSettings(next))
      setFeedback(next.degraded ? '设置已提交，当前无法确认凭据状态。' : '已保存。')
    })
  }
  function requeueKnowledge() {
    run('queue', async signal => {
      const next = await request<QueueWire>('ingest/control', { action: 'requeue-condensing' }, signal)
      if (!signal.aborted) { ++queueVersion.current; setQueue(next); setQueueError(''); setFeedback('') }
    })
  }
  const tier = queue?.digup?.tier
  const packages: Partial<Record<'text' | 'vision', PackageStatus>> = {}
  if (tier === 'R1' || tier === 'R2') packages.text = { status: 'ready' }
  if (tier === 'R2') packages.vision = { status: 'ready' }
  for (const pack of queue?.digup?.packages ?? []) {
    const id = pack.id === 'media' ? 'vision' : 'text'
    const status = pack.state === 'partial' ? 'paused' : pack.state === 'verifying' ? 'downloading' : pack.state
    packages[id] = { status, received: pack.bytes, total: pack.total, ...(pack.state === 'verifying' ? { reason: '正在校验权重' } : {}) }
  }
  const progress =
    options.progress &&
    (downloading || (options.progress.total > 0 && options.progress.bytes < options.progress.total))
      ? options.progress
      : undefined
  if (progress && Number.isSafeInteger(progress.bytes) && Number.isSafeInteger(progress.total) && progress.total > 0 && progress.bytes >= 0 && progress.bytes <= progress.total) {
    const file = progress.name.toLowerCase()
    const pack = /mmproj|vision/.test(file) ? 'vision' : /text|embeddinggemma|^model$/.test(file) ? 'text' : undefined
    if (pack) packages[pack] = { status: 'downloading', received: progress.bytes, total: progress.total }
  }
  const typedModels: ModelOption[] = []
  const effortsByModelKey = new Map<string, Array<{ id: string; name: string }>>()
  const defaultEffortByModelKey = new Map<string, string | undefined>()
  for (const group of composerProvidersFromCatalog(modelCatalog)) {
    for (const model of group.models) {
      typedModels.push({ id: model.id, selectionKey: model.id, label: `${group.name} · ${model.name}`, provider: group.id, providerName: group.name, name: model.name })
      if (model.reasoning?.efforts?.length) {
        effortsByModelKey.set(model.id, model.reasoning.efforts.map(({ id, name }) => ({ id, name })))
        defaultEffortByModelKey.set(model.id, model.reasoning.defaultEffort)
      }
    }
  }
  const hostDefaultKey = defaultSelection ? encodeModelKey(defaultSelection) : settings?.defaultModel ?? ''
  /** 偏好里存的是 `provider/model` 或 JSON 元组；目录里选中的稳定键是 JSON 元组，两者要换算。 */
  const preferredKey = (() => {
    const preference = settings?.defaultModel
    if (!preference) return undefined
    for (const group of modelCatalog?.groups ?? []) {
      for (const model of group.models) {
        const key = encodeModelKey({ provider: group.id, model: model.id })
        if (`${group.id}/${model.id}` === preference || key === preference) return key
      }
    }
    return preference
  })()
  const selectedKey = selected ? encodeModelKey(selected) : undefined
  const defaultModelKey = fixed ? selectedKey ?? preferredKey ?? hostDefaultKey : hostDefaultKey
  const reasoningEfforts = effortsByModelKey.get(defaultModelKey) ?? []
  const effectiveDefault = resolveSelectionForModelKey(modelCatalog, defaultModelKey, selected ?? defaultSelection) ?? selected ?? defaultSelection
  const followHint = defaultSelection
    ? `当前：${typedModels.find(option => option.id === hostDefaultKey)?.label ?? `${defaultSelection.provider}/${defaultSelection.model}`}`
    : undefined
  const candidateEffort = effort ?? effectiveDefault?.reasoningEffort
  const reportedEffort = reasoningEfforts.some(({ id }) => id === candidateEffort)
    ? candidateEffort
    : defaultEffortByModelKey.get(defaultModelKey) ?? candidateEffort
  const knowledgeModels = knowledgeModelOptions(modelCatalog)
  const knowledge = settings
    ? {
        autoExtract: settings.domainKnowledgeAutoExtract,
        defaultInChat: settings.domainKnowledgeDefaultInChat,
        weakModel: settings.knowledgeWeakModel,
        strongModel: settings.knowledgeStrongModel,
        ...(knowledgeModels ? { models: knowledgeModels } : {}),
        onChange: updateKnowledge,
        onRequeue: requeueKnowledge,
      }
    : undefined
  const modelSettings: ModelSettingsData = {
    models: typedModels, packages,
    ...(hardware ? { hardware } : {}), runtime: tier ? `DigUp ${tier}` : 'DigUp 状态不可用',
    ...(queue?.digup?.indexedFigures !== undefined ? { indexedFigures: queue.digup.indexedFigures } : settings?.indexedFigures !== undefined ? { indexedFigures: settings.indexedFigures } : {}),
    ...(queue?.digup?.indexedTexts !== undefined ? { indexedTexts: queue.digup.indexedTexts } : settings?.indexedTexts !== undefined ? { indexedTexts: settings.indexedTexts } : {}),
    ...(reasoningEfforts.length > 0 ? { reasoningEfforts } : {}),
    ...(reportedEffort ? { reasoningEffort: reportedEffort } : {}),
    followsHostDefault: !fixed,
    ...(followHint ? { followHint } : {}),
    ...(settings?.degraded ? { degraded: true } : {}),
    ...(options.onReturnToHost ? { onReturnToHost: options.onReturnToHost } : {}),
    ...(knowledge ? { knowledge } : {}),
    feedback: feedback || (settings?.degraded ? '无法确认宿主凭据状态。' : ''),
    ...(settings ? {
      prefs: { autoIngest: settings.autoIngest,
        digupDownloadSource: settings.digupDownloadSource, visionModel: settings.visionModel,
        visionEndpoint: settings.visionEndpoint,
        pythonCommand: settings.pythonCommand, scholarMailto: settings.scholarMailto,
        maxSearchResults: settings.maxSearchResults,
        // 空串就是「跟随宿主」，与服务端 preferences.defaultModel 同一语义。
        defaultModel: fixed ? defaultModelKey : '' },
      credentials: { mineruApiKey: settings.mineruApiKey, visionApiKey: settings.visionApiKey },
    } : {}),
    onPreferences: updatePreferences,
    onCredential: (key, value) => { if (value === null || value.trim()) updatePreferences({ [key]: value }); else setFeedback('请输入非空凭据。') },
    onPackage: (id, action) => {
      const download = action === 'download' || action === 'resume'
      if (download && !settings) { setFeedback('请等待引擎配置加载。'); return }
      if (download && settings?.digupDownloadSource === 'local') { setFeedback('请在「本地工具与运行时」选择「从本地目录导入 DigUp 权重」，校验后实测并保存程序路径。'); return }
      run(download ? 'download' : action, async signal => {
        const body = download ? { source: settings?.digupDownloadSource === 'hf-mirror' ? 'mirror' : 'official', ...(packages[id] ? { package: id === 'vision' ? 'media' : 'text' } : {}) } : {}
        if (download) setDownloading(true)
        const response = await request<{ degraded: boolean; verified?: boolean; reason?: string }>(`models/digup/${download ? 'download' : action}`, body, signal)
          .finally(() => { if (download && !signal.aborted) setDownloading(false) })
        if (signal.aborted) return
        const failure = response.reason ?? (action === 'verify' ? '引擎无法独立校验权重摘要。' : '引擎未能完成此操作。')
        setFeedback(response.degraded !== false ? failure : action === 'verify'
          ? response.verified === true ? '权重摘要校验通过。' : failure
          : download ? '下载操作已完成；运行状态以 worker 检测为准。' : '下载已暂停。')
        reload(n => n + 1)
      })
    },
    onReasoningEffort: next => {
      const controller = life.current
      if (!enabled || !controller || controller.signal.aborted) return Promise.resolve()
      if (pending.current.has('effort')) { setFeedback('上一项操作尚未完成。'); return Promise.resolve() }
      const selection = resolveSelectionForModelKey(modelCatalog, defaultModelKey, effectiveDefault) ?? effectiveDefault
      if (!selection) { setFeedback('请选择宿主目录中的模型。'); return Promise.resolve() }
      const previous = effort
      const previousPinned = fixed
      pending.current.add('effort')
      setEffort(next)
      setFeedback('正在处理…')
      return saveModel({ ...selection, reasoningEffort: next }, controller.signal)
        .then(saved => {
          if (controller.signal.aborted) return
          setEffort(saved.reasoningEffort ?? next)
          setPinned(true)
          setFeedback('推理档位已更新。')
          reload(n => n + 1)
        })
        .catch((error: unknown) => {
          if (!controller.signal.aborted) {
            setEffort(previous)
            setPinned(previousPinned)
            setFeedback(
              error instanceof Error && error.message
                ? `推理档位未能保存：${error.message}`
                : '推理档位未能保存，请稍后重试。'
            )
            throw error
          }
        })
        .finally(() => { if (!controller.signal.aborted) pending.current.delete('effort') })
    },
    // Keep test and key mutation mutually exclusive: never display a receipt for the previous key.
    onTestMineru: () => run('settings', async signal => {
      const result = await request<{ verified: boolean; degraded: boolean; extractor?: string; blockCount?: number; reason?: string | null }>('settings/mineru/test', {}, signal)
      if (signal.aborted) return
      setFeedback(result?.verified === true && result.degraded === false && result.reason === null
        && result.extractor === 'mineru-precise' && Number.isSafeInteger(result.blockCount) && (result.blockCount ?? 0) > 0
        ? `MinerU 云端解析通过：返回 ${result.blockCount} 个版面块。`
        : mineruFailure(result?.reason, settings?.mineruApiKey))
      options.onSettingsSaved?.()
    }, code => mineruFailure(code, settings?.mineruApiKey)),
    ...(effectiveDefault ? { onTestModel: () => run('settings', async signal => {
      const result = await request<{ verified: boolean; degraded: boolean; reason?: string | null; selection?: BridgeModelSelection }>('models/test', effectiveDefault, signal)
      if (signal.aborted) return
      const verified = result?.verified === true && result.degraded === false && result.reason === null
        && result.selection?.provider === effectiveDefault.provider
        && result.selection?.model === effectiveDefault.model
        && result.selection?.reasoningEffort === effectiveDefault.reasoningEffort
      const reason = result?.reason
      const code = typeof reason === 'string' && /^[A-Z][A-Z_]{1,63}$/.test(reason) ? reason : 'MODEL_TEST_UNCONFIRMED'
      setFeedback(verified ? '模型调用通过：提供方返回了完整的非空响应。' : `模型调用未通过验证：${code}`)
    }) } : {}),
    onCommand: command => {
      run(command, async signal => {
        if (command === 'speed') setHardware(undefined)
        const result = await request<{ degraded: boolean; reason?: string; queued?: number; seconds?: { text?: number; picture?: number } }>(`models/digup/${command}`, {}, signal)
        if (signal.aborted) return
        const { text, picture } = result.seconds ?? {}
        if (command === 'speed' && result.degraded === false && typeof text === 'number' && Number.isFinite(text) && text > 0
          && typeof picture === 'number' && Number.isFinite(picture) && picture > 0) {
          setHardware(`文本 ${text.toFixed(2)} s · 图像 ${picture.toFixed(2)} s`)
          setFeedback('硬件测速已完成。')
        } else if (command === 'reindex' && result.degraded === false && Number.isSafeInteger(result.queued) && result.queued! >= 0) {
          setFeedback(result.queued === 0 ? '没有新增的索引任务。' : `已将 ${result.queued} 项加入索引队列；尚未完成索引。`)
        } else {
          setFeedback(result.reason ?? '宿主未确认引擎操作完成。')
        }
        reload(n => n + 1)
      })
    },
  }
  const ingest = queue && Array.isArray(queue.jobs) && queue.reason !== '入库服务未启用' ? {
    paused: queue.paused, running: queue.running, total: queue.total, done: queue.done,
    ...(queue.mineruChannel ? { mineruChannel: queue.mineruChannel } : {}),
    jobs: queue.jobs.map(({ extractor, errorCode, ...job }) => ({ ...job, ...(extractor ? { extractor } : {}), ...(errorCode ? { errorCode } : {}) })),
  } : undefined
  const libraryData = {
    loading, feedback: queueError || (!ingest && queue ? '入库服务未启用。' : ''), ...(ingest ? { ingest } : {}),
    sentences: (options.textMaterials ?? []).map(entry => ({ id: entry.entryId, text: entry.zhTranslation?.trim() && entry.zhTranslation.trim() !== entry.originalText.trim() && !entry.zhTranslation.includes('未配置翻译模型')
      ? `${entry.zhTranslation.trim()} ｜ 原文：${entry.originalText}` : entry.originalText, source: entry.paperTitle || entry.paperId, section: entry.sectionTag, intent: entry.intentTag })),
    experiments: (options.experiments ?? []).map(entry => ({ id: entry.entryId, title: entry.methodName || entry.taskDomain, source: entry.paperTitle || entry.paperId,
      value: entry.metrics.map(metric => `${metric.metricName} ${metric.value}${metric.unit ?? ''}`).join(' · ') })),
    ...(options.onOpenSentence ? { onOpenSentence: options.onOpenSentence } : {}),
    ...(options.onUseSentence ? { onUseSentence: options.onUseSentence } : {}),
    ...(options.onOpenExperiment ? { onOpenExperiment: options.onOpenExperiment } : {}),
    ...(ingest ? { onControl: (action: Parameters<NonNullable<LibraryData['onControl']>>[0]) => run('queue', async signal => {
      const next = await request<QueueWire>('ingest/control', action, signal)
      if (!signal.aborted) { ++queueVersion.current; setQueue(next); setQueueError(''); setFeedback('') }
    }) } : {}),
  }
  const retrieval = queue?.digup && { mode: queue.digup.mode, degraded: queue.digup.degraded, ...(queue.digup.degraded ? { reason: 'DigUp 未就绪，使用关键词检索' } : {}) }
  return { libraryData, modelSettings, retrieval, refreshQueue: () => reload(n => n + 1) }
}
