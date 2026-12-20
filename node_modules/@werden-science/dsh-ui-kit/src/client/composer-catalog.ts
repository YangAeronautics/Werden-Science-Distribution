import type { ComposerMcpServer, ComposerModelProvider } from './registry/blocks/agent-ui/composer-panel.tsx'

export interface ModelSelection { provider: string; model: string; reasoningEffort?: string }
export interface ModelCatalog {
  default: ModelSelection
  groups: { id: string; name: string; models: { id: string; name: string; reasoning?: { efforts: { id: string; name: string }[]; defaultEffort?: string } }[] }[]
  routableProviders: string[]
  failures?: unknown[]
}
export interface McpCatalog { servers: { name: string; configured: boolean; state: string; toolCount?: number }[] }

/** Model ids alone are not unique across providers. Avoid delimiter assumptions in provider-defined ids. */
export function modelKey(selection: ModelSelection): string { return JSON.stringify([selection.provider, selection.model]) }
export function modelProviders(catalog: ModelCatalog | null): ComposerModelProvider[] {
  return (catalog?.groups ?? []).filter(g => catalog?.routableProviders.includes(g.id)).map(g => ({
    id: g.id, name: g.name, models: g.models.map(m => ({
      id: modelKey({ provider: g.id, model: m.id }), name: m.name, efforts: m.reasoning?.efforts.map(e => e.id) ?? [],
    })),
  }))
}
export function lookupSelection(catalog: ModelCatalog | null, key: string, effort?: string): ModelSelection {
  for (const group of catalog?.groups ?? []) {
    if (!catalog?.routableProviders.includes(group.id)) continue
    for (const model of group.models) {
      const selection = { provider: group.id, model: model.id }
      if (modelKey(selection) !== key) continue
      if (effort !== undefined && !model.reasoning?.efforts.some(e => e.id === effort)) throw new Error('模型不支持所选推理档位')
      return { ...selection, ...(effort !== undefined ? { reasoningEffort: effort } : {}) }
    }
  }
  throw new Error('模型目录中没有此模型')
}
export function mcpServers(catalog: McpCatalog | null): ComposerMcpServer[] {
  return (catalog?.servers ?? []).map(s => ({
    id: s.name, name: s.name, initial: s.name.slice(0, 1), enabled: s.configured && s.state !== 'disabled',
    status: s.state === 'connected' ? 'connected' : s.state === 'failed' ? 'error' : ['connecting', 'reconnecting'].includes(s.state) ? 'connecting' : 'idle',
    ...(s.toolCount !== undefined ? { toolCount: s.toolCount } : {}),
  }))
}
