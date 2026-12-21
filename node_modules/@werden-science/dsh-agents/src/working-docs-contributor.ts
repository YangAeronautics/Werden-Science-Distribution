import { estimateTokens, type SessionContextContributor, type WorkingDocMeta } from '@werden-science/dsh-contracts'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import type { WerdenWorkspaceService, WorkingDocStore } from '@werden-science/dsh-workspace'
import { docTools } from './doc-tools.ts'

export const WORKING_DOCS_TOKEN_BUDGET = 1600
const MAX_INDEX = 30

function age(updatedAt: number, now: number): string {
  const minutes = Math.max(0, Math.floor((now - updatedAt) / 60_000))
  if (minutes < 60) return `${minutes} 分钟前`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} 小时前`
  return `${Math.floor(hours / 24)} 天前`
}

function indexLine(meta: WorkingDocMeta, now: number): string {
  return `- ${meta.pinned ? '[pinned] ' : ''}[${meta.kind}] 「${meta.title}」 · ${meta.lineCount} 行 · ${age(meta.updatedAt, now)} · docId=${meta.docId}`
    + (meta.linkedObjectId ? ` · 关联 ${meta.linkedObjectId}` : '')
}

/**
 * Per-turn anti-forgetting context: a bounded catalogue plus the live STATE sheets.
 * Returns an empty string for a topic without documents so the session gets zero extra tokens.
 */
export function renderWorkingDocsContext(
  store: WorkingDocStore,
  topicId: string,
  budget = WORKING_DOCS_TOKEN_BUDGET,
  now = Date.now(),
): string {
  const docs = store.list({ topicId, limit: MAX_INDEX })
  if (!docs.length) return ''
  const activeStates = store.list({ topicId, kind: 'state', limit: 8 })
  const header = `## 过程文档目录（本课题 · ${docs.length} 份活跃）`
  const indexLines: string[] = []
  const stateBlocks: string[] = []
  let used = estimateTokens(header) + 1
  for (const meta of docs) {
    const line = indexLine(meta, now)
    const cost = estimateTokens(line) + 1
    if (used + cost > budget) break
    indexLines.push(line)
    used += cost
  }
  for (const state of activeStates) {
    const text = store.text(state).trim()
    if (!text) continue
    const block = `活跃 STATE（scope=${state.scope ?? '未标注'}，${state.lineCount} 行）：\n${text}`
    const cost = estimateTokens(block) + 1
    // The live sheet is the one item that must survive compaction; trim the catalogue instead.
    while (used + cost > budget && indexLines.length > 0) {
      const removed = indexLines.pop()!
      used -= estimateTokens(removed) + 1
    }
    if (used + cost > budget) continue
    stateBlocks.push(block)
    used += cost
  }
  const lines = [header, ...indexLines]
  if (indexLines.length < docs.length) lines.push(`另有 ${docs.length - indexLines.length} 份未列出，可用 werden_doc_search 列目录。`)
  lines.push(...stateBlocks)
  if (docs.length || stateBlocks.length) {
    lines.push('提示：正文用 werden_doc_search（docId=…）按行读取；长内容先保存再继续，勿只留在对话里。')
  }
  return lines.join('\n')
}

/** Blind referees must not receive author working drafts or STATE sheets automatically. */
const BLIND_REFEREE_PRESETS = new Set(['werden-ideation-referee', 'werden-audit-referee'])

export function createWorkingDocsContributor(deps: {
  readonly ws: WerdenWorkspaceService
  readonly store: WorkingDocStore
  readonly budget?: number
}): SessionContextContributor<ToolDefinition> {
  return {
    id: 'werden-working-docs',
    order: 340,
    label: '过程文档',
    isEnabled: ({ sessionId, presetId }) =>
      !BLIND_REFEREE_PRESETS.has(presetId) && (deps.ws.getSessionContextOptions(sessionId).workingDocs ?? true) !== false,
    render: ({ topicId }) => renderWorkingDocsContext(deps.store, topicId, deps.budget),
    tools: binding => docTools(deps.ws, binding),
  }
}
