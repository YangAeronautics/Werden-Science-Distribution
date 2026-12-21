import type { HubAgent, HubCreation, HubDraft, HubPermission, HubPlugin } from './registry/lib/agent-hub-model.ts'

type Permission = HubPermission | 'deny'
export interface Member {
  id: string; name: string; role: string; runtime: HubAgent['runtime']; kind: HubAgent['kind']; revision: number
  skills: string[]; plugins: string[]; mcpServers: string[]; tone: number; systemPrompt: string; isModified: boolean
  mode: string; model: string; baseBuiltinId?: string; provenance?: { permissionsMapped: boolean }
  hierarchy?: { parentAgentId?: string | null }
  permissions: {default: Permission; mcp: Permission; write_werden_dir: 'deny'; overrides: Record<string, Permission>}
}
export interface Run {
  runId: string; agentId: string; sessionId: string|null; startedAt: string; summary: string; status: string
  tokensIn: number|null; tokensOut: number|null; activity?: string
}

const TEAM_ETHOS_SPANS = [
  ['# 全局设定：身份、科研规范与协作章法\n', '受派子会话聚焦简报，完成、缺输入、触证伪线或遇停顿点时调 `werden_report_to_supervisor` 回报。'],
  ['# 我们的身份与共同准则\n', '只有当前可见的工具与技能才可调用；缺少所需能力时说明未完成的检查，不猜测工具名称，不用其他通道绕过权限。'],
] as const

/**
 * Separate the shared 5-rule Werden team ethos prefix from a built-in specialist's own role clauses
 * so the Position Dossier paper shows clean role responsibilities while saving & preview preserve ethos losslessly.
 */
export function splitTeamEthos(systemPrompt: string): { prefix: string; body: string } {
  const normalized = systemPrompt.replace(/\r\n/g, '\n')
  for (const [head, tail] of TEAM_ETHOS_SPANS) {
    if (!normalized.startsWith(head)) continue
    const tailIdx = normalized.indexOf(tail, head.length)
    if (tailIdx < 0) continue
    const end = tailIdx + tail.length
    return { prefix: normalized.slice(0, end), body: normalized.slice(end).replace(/^\n+/, '') }
  }
  return { prefix: '', body: systemPrompt }
}

export function rejoinTeamEthos(prefix: string, body: string): string {
  if (!prefix) return body
  const trimmedBody = body.replace(/^\n+/, '')
  return trimmedBody ? `${prefix}\n\n${trimmedBody}` : prefix
}

/** Built-in specialists automatically receive their matching SpecialistDomain when registered on the host. */
export function implicitDomainPluginIds(row: Pick<Member, 'id' | 'kind'>, catalog: readonly Pick<HubPlugin, 'id' | 'kind'>[]): string[] {
  if (row.kind !== 'builtin') return []
  return catalog.some(item => item.kind === 'plugin' && item.id === row.id) ? [row.id] : []
}

export function stripImplicitDomainPlugins(
  row: Pick<Member, 'id' | 'kind' | 'plugins'>,
  selectedPlugins: readonly string[],
): string[] {
  if (row.kind !== 'builtin' || row.plugins.includes(row.id)) return [...selectedPlugins]
  return selectedPlugins.filter(id => id !== row.id)
}

export function mapInventoryStatus(status: string, hostStatus?: string | null): HubPlugin['status'] {
  if (status === 'ready' || status === 'available') return 'ready'
  if (
    status === 'missing-key' ||
    (typeof hostStatus === 'string' && /auth|key|token|credential|unauthorized|401/i.test(hostStatus))
  ) {
    return 'missing-key'
  }
  return 'offline'
}

export function projectMember(
  row: Member,
  runs: Run[],
  draft?: Partial<HubDraft>,
  catalog: readonly Pick<HubPlugin, 'id' | 'kind'>[] = [],
): HubAgent {
  const recent = runs.filter(run => run.agentId === row.id)
  const status = recent.some(r => r.status === 'waiting_approval') ? 'waiting_approval' : recent.some(r => ['running','pending'].includes(r.status)) ? 'running' : ['failed','interrupted'].includes(recent[0]?.status ?? '') ? 'error' : 'idle'
  const implicit = implicitDomainPluginIds(row, catalog)
  const mountedIds = [...new Set([...implicit, ...row.plugins, ...row.mcpServers])]
  const permissions = Object.fromEntries(mountedIds.map(id => {
    const value = row.permissions.overrides[id] ?? (row.mcpServers.includes(id) ? row.permissions.mcp : row.permissions.default)
    return [id, value === 'deny' ? 'restrict' : value]
  }))
  return {
    id: row.id,
    name: row.name,
    role: row.role,
    kind: row.kind,
    runtime: row.runtime,
    model: row.model,
    revision: row.revision,
    prompt: row.systemPrompt,
    skills: row.skills,
    plugins: mountedIds,
    permissions,
    isModified: row.isModified,
    ...(row.provenance ? { permissionsMapped: row.provenance.permissionsMapped } : {}),
    tone: Math.min(5, Math.max(1, row.tone)) as NonNullable<HubAgent['tone']>,
    ...(row.hierarchy?.parentAgentId !== undefined ? { parentId: row.hierarchy.parentAgentId } : {}),
    status,
    ...(recent.length && recent.every(r => typeof r.tokensIn === 'number' && typeof r.tokensOut === 'number')
      ? { stats: { tasks: recent.length, tokens: recent.reduce((n, r) => n + r.tokensIn! + r.tokensOut!, 0) } }
      : {}),
    ...draft,
  }
}

export function applyDraft(row: Member, draft: Partial<HubDraft>, catalog: HubPlugin[]): Member {
  const mounted = draft.plugins ?? [...row.plugins, ...row.mcpServers]
  const mcp = new Set([...row.mcpServers, ...catalog.filter(p => p.kind === 'mcp').map(p => p.id)])
  const overrides = { ...row.permissions.overrides }
  for (const [id, permission] of Object.entries(draft.permissions ?? {})) {
    if (overrides[id] !== 'deny') overrides[id] = permission
  }
  const explicitPlugins = stripImplicitDomainPlugins(
    row,
    mounted.filter(id => !mcp.has(id)),
  )
  return {
    ...row,
    name: draft.name ?? row.name,
    role: draft.role ?? row.role,
    runtime: draft.runtime ?? row.runtime,
    systemPrompt: draft.prompt ?? row.systemPrompt,
    skills: draft.skills ?? row.skills,
    plugins: explicitPlugins,
    mcpServers: mounted.filter(id => mcp.has(id)),
    permissions: { ...row.permissions, overrides },
  }
}

export function newMember(data: HubCreation, template?: Member): Member {
  const explicitBlank = data.prompt === ''
  const customPrompt =
    typeof data.prompt === 'string' && data.prompt.trim().length > 0
      ? data.prompt.trim()
      : undefined
  return {
    id: `werden-${crypto.randomUUID()}`,
    kind: 'custom',
    name: data.name,
    role: data.role,
    runtime: data.runtime,
    revision: 0,
    isModified: true,
    mode: template?.mode ?? 'all',
    model: template?.model ?? 'auto',
    tone: template?.tone ?? 1,
    skills: template ? [...template.skills] : [],
    plugins: template ? [...template.plugins] : [],
    mcpServers: template ? [...template.mcpServers] : [],
    ...(template?.baseBuiltinId ? { baseBuiltinId: template.baseBuiltinId } : {}),
    permissions: template
      ? { ...template.permissions, overrides: { ...template.permissions.overrides } }
      : { default: 'ask', mcp: 'ask', write_werden_dir: 'deny', overrides: {} },
    systemPrompt: explicitBlank ? '' : (customPrompt ?? template?.systemPrompt ?? data.role),
  }
}
