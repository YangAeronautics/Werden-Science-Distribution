import type { WerdenWorkspaceService } from '@werden-science/dsh-workspace'
import { INTAKE_PRESET, type WerdenAgentSpec } from '@werden-science/dsh-contracts'
import { ResourceError } from './resources.ts'

type Body = Record<string, unknown>
function requiredText(value: unknown) {
  if (typeof value !== 'string' || !value.trim()) throw new ResourceError(400, 'INVALID_ARGS', '需要非空文本')
  return value
}
function expected(value: unknown) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new ResourceError(400, 'INVALID_REVISION', '需要有效的预期修订号')
  return value
}
/** Shared by authenticated HTTP and RPC carriers. IDs are domain identifiers, never paths. */
export async function teamOperation(ws: WerdenWorkspaceService, action: string, data: Body) {
  const store = ws.agents
  // The team roster is the persisted revision, not the direct-chat preset projection.
  if (action === 'list') return store.list(data.includeArchived === true).filter(row => row.id !== INTAKE_PRESET)
  // The internal task identity is not an editable, clonable or exportable team member.
  if (data.id === INTAKE_PRESET || data.newId === INTAKE_PRESET) throw new ResourceError(404, 'AGENT_NOT_FOUND', '找不到指定成员')
  if (action === 'save') {
    if (!data.spec || typeof data.spec !== 'object' || Array.isArray(data.spec)) throw new ResourceError(400, 'INVALID_SPEC', '需要智能体定义')
    const spec = data.spec as WerdenAgentSpec
    if ([spec.id, spec.baseBuiltinId, spec.hierarchy?.parentAgentId].includes(INTAKE_PRESET) ||
        [spec.plugins, spec.hierarchy?.delegatableAgentIds].some(ids => Array.isArray(ids) && ids.includes(INTAKE_PRESET))) {
      throw new ResourceError(400, 'INVALID_AGENT_SPEC', '内部任务预设不可用于科研成员')
    }
    const previous = typeof spec.id === 'string' ? store.get(spec.id) : undefined
    if ((previous?.provenance || spec.provenance) && JSON.stringify(previous?.provenance) !== JSON.stringify(spec.provenance)) {
      throw new ResourceError(400, 'REVIEW_REQUIRED', '请通过导入或人工复核操作登记来源与权限')
    }
    return store.save(spec, expected(data.expectedRevision))
  }
  const id = requiredText(data.id)
  switch (action) {
    case 'review': {
      const row = store.get(id)
      if (!row) throw new ResourceError(404, 'AGENT_NOT_FOUND', '找不到指定成员')
      if (!row.provenance || data.reviewed !== true || !data.permissions || typeof data.permissions !== 'object' || Array.isArray(data.permissions)) {
        throw new ResourceError(400, 'REVIEW_REQUIRED', '需要逐项确认导入成员的权限')
      }
      return store.save({ ...row, permissions: data.permissions as WerdenAgentSpec['permissions'], provenance: { ...row.provenance, permissionsMapped: true } }, expected(data.expectedRevision))
    }
    case 'get': return store.get(id, data.revision === undefined ? undefined : expected(data.revision)) ?? null
    case 'export': return { markdown: await store.exportMarkdown(id, data.revision === undefined ? undefined : expected(data.revision)) }
    case 'reset-builtin': return store.resetBuiltin(id, expected(data.expectedRevision))
    case 'delete': return store.archive(id, expected(data.expectedRevision))
    case 'clone': return store.clone(id, requiredText(data.newId), requiredText(data.name))
    default: throw new ResourceError(404, 'UNKNOWN_TEAM_ACTION', '未找到该团队操作')
  }
}
