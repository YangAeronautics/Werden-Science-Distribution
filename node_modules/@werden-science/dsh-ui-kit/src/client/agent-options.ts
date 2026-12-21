import type {
  ComposerModelOption,
  ComposerModelProvider,
  ComposerModelSourceGroup,
} from './registry/blocks/agent-ui/composer-panel.tsx'
import type { ResearchAgent } from './registry/blocks/agent-ui/research-workbench/research-types.ts'

/**
 * Preset strip & roster ordering follows the scientific research workflow:
 * supervisor pinned first, then literature -> ideation -> experiment -> math
 * -> figures -> manuscript -> patent -> presentation, other built-ins, and
 * user-created custom agents last.
 */
const WORKFLOW_PRESET_ORDER = [
  'werden-supervisor',
  'werden-literature',
  'werden-ideation',
  'werden-experiment',
  'werden-math',
  'werden-figures',
  'werden-manuscript',
  'werden-patent',
  'werden-presentation',
] as const

const WORKFLOW_PRESET_RANK = new Map<string, number>(
  WORKFLOW_PRESET_ORDER.map((id, index) => [id, index]),
)

export function agentPresetRank(id: string, kind?: string): number {
  const exact = WORKFLOW_PRESET_RANK.get(id)
  if (exact !== undefined) return exact
  if (kind === 'custom') return 200
  if (id.startsWith('werden-')) return 99
  return 200
}

/** Stable sort: workflow rank first, then original arrival order inside each bucket. */
export function orderAgentOptions(options: readonly ResearchAgent[] | undefined): ResearchAgent[] | undefined {
  if (!options) return undefined
  return options
    .map((option, index) => ({ option, index }))
    .sort(
      (left, right) =>
        agentPresetRank(left.option.id, left.option.kind) - agentPresetRank(right.option.id, right.option.kind) ||
        left.index - right.index,
    )
    .map(entry => entry.option)
}

export interface ComposerSessionBadge {
  title: string
  shortId?: string
}

/** Structured session metadata for the inset composer status tab (never a full 36-char UUID). */
export function composerSessionBadge(
  binding: { title?: string; sessionId?: string } | null | undefined,
): ComposerSessionBadge | null {
  if (!binding) return null
  const title = binding.title?.trim() || '科研会话'
  const shortId = (binding.sessionId ?? '').replace(/-/g, '').slice(0, 6)
  return shortId ? { title, shortId } : { title }
}

/** Composer eyebrow text: a readable title plus a short session tag, never a full 36-character UUID. */
export function composerStatusTab(binding: { title?: string; sessionId?: string } | null | undefined): string | null {
  const badge = composerSessionBadge(binding)
  if (!badge) return null
  return badge.shortId ? `${badge.title} · #${badge.shortId}` : badge.title
}

export interface BridgeModelSelection {
  provider: string
  model: string
  reasoningEffort?: string
}

export interface BridgeModelReasoningEffort {
  id: string
  name: string
  description?: string
}

export interface BridgeModelCatalogModel {
  id: string
  name: string
  description?: string
  reasoning?: {
    efforts: readonly BridgeModelReasoningEffort[]
    defaultEffort?: string
  }
  badge?: unknown
}

export interface BridgeModelProviderGroup {
  id: string
  name: string
  models: readonly BridgeModelCatalogModel[]
}

export interface BridgeModelCatalog {
  default: BridgeModelSelection
  routableProviders: readonly string[]
  groups: readonly BridgeModelProviderGroup[]
  failures?: readonly { id: string; name: string; message: string }[]
  /**
   * Server-reported pin state: `true` = this workspace fixed a default model,
   * `false` = following the DSH host default, absent = bridge predates the flag.
   */
  defaultPinned?: boolean
}

function modelProviderRank(providerId: string): number {
  if (providerId === 'werden-cloud') return -1
  if (providerId === 'deepseek-account') return 0
  if (providerId === 'deepseek-official') return 1
  return 2
}

function sourceGroupForProvider(providerId: string): ComposerModelSourceGroup {
  if (providerId === 'werden-cloud') return 'werden-cloud'
  if (providerId === 'deepseek-account' || providerId === 'deepseek-official') return 'dsh-official'
  return 'custom'
}

function inferCloudModelFamily(model: BridgeModelCatalogModel): string {
  const lower = `${model.id} ${model.name}`.toLowerCase()
  if (lower.includes('claude')) return 'claude'
  if (lower.includes('gpt') || /\bo[134]\b/.test(lower) || lower.includes('codex')) return 'openai'
  if (lower.includes('gemini')) return 'gemini'
  if (lower.includes('deepseek')) return 'deepseek'
  if (lower.includes('qwen') || lower.includes('qwq') || lower.includes('tongyi')) return 'qwen'
  if (lower.includes('glm') || lower.includes('zhipu')) return 'glm'
  if (lower.includes('kimi') || lower.includes('moonshot')) return 'kimi'
  if (lower.includes('doubao') || lower.includes('volcengine')) return 'doubao'
  if (lower.includes('grok')) return 'grok'
  if (lower.includes('minimax') || lower.includes('abab')) return 'minimax'
  if (lower.includes('mistral') || lower.includes('mixtral') || lower.includes('codestral')) return 'mistral'
  if (lower.includes('llama')) return 'llama'
  if (lower.includes('stepfun') || /\bstep-/.test(lower)) return 'stepfun'
  if (lower.includes('mimo') || lower.includes('xiaomi')) return 'xiaomi'
  if (lower.includes('baichuan')) return 'baichuan'
  if (lower.includes('cohere') || lower.includes('command-r')) return 'cohere'
  return 'other'
}

function localizeProviderGroupName(group: BridgeModelProviderGroup): string {
  if (group.id === 'werden-cloud') return group.name.trim() || 'Werden 云模型'
  if (group.id === 'deepseek-account') return 'DeepSeek 账号'
  if (group.id === 'deepseek-official') return group.name.trim() || 'DeepSeek'
  return group.name.trim() || group.id
}

function formatModelBadge(badge: unknown): string | undefined {
  if (typeof badge === 'string' && badge.trim()) return badge.trim()
  if (badge !== null && typeof badge === 'object') {
    const obj = badge as { label?: unknown; text?: unknown }
    if (typeof obj.label === 'string' && obj.label.trim()) return obj.label.trim()
    if (typeof obj.text === 'string' && obj.text.trim()) return obj.text.trim()
    if (obj.text !== null && typeof obj.text === 'object') {
      const loc = obj.text as { zh?: unknown; en?: unknown }
      if (typeof loc.zh === 'string' && loc.zh.trim()) return loc.zh.trim()
      if (typeof loc.en === 'string' && loc.en.trim()) return loc.en.trim()
    }
  }
  return undefined
}

/**
 * Model IDs are only unique within a provider and frequently contain slashes (e.g. `auto/gpt-6.2-astra`).
 * JSON tuple encoding avoids any delimiter ambiguity.
 */
export function encodeModelKey(selection: Pick<BridgeModelSelection, 'provider' | 'model'>): string {
  return JSON.stringify([selection.provider, selection.model])
}

/**
 * Mirror DSH `ui-model-selection` ordering: `deepseek-account` (`DeepSeek 账号`) first,
 * `deepseek-official` (`DeepSeek`) second, then custom gateways in catalog arrival order.
 */
export function orderModelProviderGroups(
  groups: readonly BridgeModelProviderGroup[],
  routableProviders?: readonly string[],
): BridgeModelProviderGroup[] {
  const routable = routableProviders ? new Set(routableProviders) : null
  return groups
    .filter(group => (routable === null || routable.has(group.id)) && group.models.length > 0)
    .map((group, index) => ({
      group: { ...group, name: localizeProviderGroupName(group) },
      index,
    }))
    .sort(
      (left, right) =>
        modelProviderRank(left.group.id) - modelProviderRank(right.group.id) || left.index - right.index,
    )
    .map(entry => entry.group)
}

export const FALLBACK_MODEL_ID = 'dsh-current'

/** Honest fallback option when `/werden/api/models` fails to respond (e.g. bridge not reloaded yet). */
export function fallbackModelProviders(): ComposerModelProvider[] {
  return [{ id: 'dsh', name: 'DSH 宿主', models: [{ id: FALLBACK_MODEL_ID, name: '跟随 DSH 当前模型' }] }]
}

export function composerProvidersFromCatalog(catalog: BridgeModelCatalog | null): ComposerModelProvider[] {
  if (!catalog) return []
  const ordered = orderModelProviderGroups(catalog.groups, catalog.routableProviders)
  const hasWerdenCloud = ordered.some(group => group.id === 'werden-cloud')
  return ordered.map(group => {
    const sourceGroup = sourceGroupForProvider(group.id)
    return {
      id: group.id,
      name: group.name,
      ...(hasWerdenCloud ? { sourceGroup } : {}),
      models: group.models.map((model): ComposerModelOption => {
        const tag = formatModelBadge(model.badge)
        const hasReasoning = Boolean(model.reasoning) && (model.reasoning?.efforts.length ?? 0) > 0
        return {
          id: encodeModelKey({ provider: group.id, model: model.id }),
          name: model.name,
          ...(sourceGroup === 'werden-cloud' ? { family: inferCloudModelFamily(model) } : {}),
          ...(tag ? { tag } : {}),
          ...(hasReasoning && model.reasoning
            ? {
                reasoning: {
                  efforts: model.reasoning.efforts.map(item => ({
                    id: item.id,
                    name: item.name,
                    ...(item.description !== undefined ? { description: item.description } : {}),
                  })),
                  ...(model.reasoning.defaultEffort !== undefined
                    ? { defaultEffort: model.reasoning.defaultEffort }
                    : {}),
                },
              }
            : {}),
        }
      }),
    }
  })
}

/** Pick the first non-cloud routable model (DSH official preferred over custom BYOK) for quota fallback recovery. */
export function fallbackNonCloudSelection(catalog: BridgeModelCatalog | null): BridgeModelSelection | null {
  if (!catalog) return null
  const ordered = orderModelProviderGroups(catalog.groups, catalog.routableProviders)
  for (const group of ordered) {
    if (group.id === 'werden-cloud') continue
    const first = group.models[0]
    if (first) return { provider: group.id, model: first.id }
  }
  return null
}

export function isCatalogRoutableSelection(
  catalog: BridgeModelCatalog | null,
  selection: BridgeModelSelection | null | undefined,
): selection is BridgeModelSelection {
  if (!catalog || !selection?.provider || !selection?.model) return false
  if (!catalog.routableProviders.includes(selection.provider)) return false
  const group = catalog.groups.find(item => item.id === selection.provider)
  return Boolean(group?.models.some(item => item.id === selection.model))
}

export function resolveEffectiveCatalogSelection(
  catalog: BridgeModelCatalog | null,
  ...candidates: Array<BridgeModelSelection | null | undefined>
): BridgeModelSelection | null {
  if (!catalog) {
    return candidates.find((c): c is BridgeModelSelection => Boolean(c?.provider && c?.model)) ?? null
  }
  for (const candidate of candidates) {
    if (isCatalogRoutableSelection(catalog, candidate)) return candidate
  }
  return fallbackNonCloudSelection(catalog) ?? catalog.default ?? null
}

export function resolveSelectionForModelKey(
  catalog: BridgeModelCatalog | null,
  key: string,
  currentSelection?: BridgeModelSelection | null,
): BridgeModelSelection | null {
  if (!catalog) return null
  const routable = new Set(catalog.routableProviders)
  for (const group of catalog.groups) {
    if (!routable.has(group.id)) continue
    for (const model of group.models) {
      if (encodeModelKey({ provider: group.id, model: model.id }) !== key) continue
      const isSameModel =
        currentSelection?.provider === group.id && currentSelection?.model === model.id
      const preservedEffort =
        isSameModel &&
        currentSelection?.reasoningEffort &&
        model.reasoning?.efforts.some(item => item.id === currentSelection.reasoningEffort)
          ? currentSelection.reasoningEffort
          : undefined
      return {
        provider: group.id,
        model: model.id,
        ...(preservedEffort ? { reasoningEffort: preservedEffort } : {}),
      }
    }
  }
  return null
}

export function resolveSelectionWithEffort(
  catalog: BridgeModelCatalog | null,
  base: BridgeModelSelection | null,
  effort: string | undefined,
): BridgeModelSelection | null {
  if (!catalog || !base) return null
  const routable = new Set(catalog.routableProviders)
  const group = catalog.groups.find(item => routable.has(item.id) && item.id === base.provider)
  const model = group?.models.find(item => item.id === base.model)
  if (!group || !model) return null
  if (effort === undefined) {
    return { provider: group.id, model: model.id }
  }
  if (!model.reasoning?.efforts.some(item => item.id === effort)) {
    return null
  }
  return { provider: group.id, model: model.id, reasoningEffort: effort }
}
