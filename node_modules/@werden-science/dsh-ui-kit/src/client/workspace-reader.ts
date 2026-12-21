import { useEffect, useState } from 'react'
import { request } from './hub-http.ts'
import { filePath, TEXT_PAGE_LINES, type DocumentPreviewReader, type DocumentFileStat, type DocumentTextPage } from './registry/blocks/agent-ui/research-workbench/document-source.ts'
import type { ResearchGraphNode, ResearchNodeKind, ResearchWorkspaceEntry } from './registry/blocks/agent-ui/research-workbench/research-types.ts'

const OBJECT_KIND_LABELS: Readonly<Record<ResearchNodeKind | 'topic', string>> = {
  survey: '文献调研',
  idea: '科研构想',
  experiment: '实验方案',
  dataset: '实验数据',
  figure: '科研图表',
  manuscript: '论文手稿',
  patent: '专利交底',
  deck: '学术演示',
  topic: '研究课题',
}

/**
 * Project raw `objects/<uuid>/...` filesystem entries onto human-readable titles and multi-topic
 * ownership (`topicIds`, including Mode B shared placements) while preserving physical `path` for reading.
 */
export function enrichWorkspaceObjectEntries(
  entries: readonly ResearchWorkspaceEntry[],
  graphNodes?: readonly ResearchGraphNode[],
): ResearchWorkspaceEntry[] {
  if (!graphNodes || graphNodes.length === 0) return [...entries]
  const byObjectId = new Map<string, { title: string; kindLabel: string; topicIds: string[] }>()
  for (const node of graphNodes) {
    if (node.ghost) continue
    const existing = byObjectId.get(node.id)
    const sharedIds = (node.sharedTopics ?? []).map(t => t.id).filter(Boolean)
    const mergedTopics = [...new Set([...(existing?.topicIds ?? []), node.topicId, ...sharedIds].filter(Boolean))]
    byObjectId.set(node.id, {
      title: node.title || existing?.title || node.id,
      kindLabel: OBJECT_KIND_LABELS[node.kind] ?? node.kind,
      topicIds: mergedTopics,
    })
  }
  return entries.map(entry => {
    if (!entry.path.startsWith('objects/')) return entry
    const parts = entry.path.split('/')
    const objectId = parts[1]
    if (!objectId) return entry
    const meta = byObjectId.get(objectId)
    if (!meta) return entry
    const displayBase = `[${meta.kindLabel}] ${meta.title}`
    if (parts.length === 2) {
      return {
        ...entry,
        label: displayBase,
        topicLabel: displayBase,
        topicIds: meta.topicIds,
      }
    }
    const subpath = parts.slice(2).join('/')
    return {
      ...entry,
      topicLabel: `${displayBase} / ${subpath}`,
      topicIds: meta.topicIds,
    }
  })
}

function query(address: string) {
  const path = filePath(address)
  if (!path) throw new Error('无效的工作区文件地址')
  return new URLSearchParams({ path })
}

export const workspaceReader: DocumentPreviewReader = {
  stat(address, signal) {
    const params = query(address)
    params.set('stat', '1')
    return request<DocumentFileStat>(`workspace/entries?${params}`, undefined, signal)
  },
  readText(address, offset, signal) {
    const params = query(address)
    params.set('offset', String(offset))
    params.set('limit', String(TEXT_PAGE_LINES))
    return request<DocumentTextPage>(`workspace/file?${params}`, undefined, signal)
  },
  async readBytes(address, signal) {
    const response = await fetch(`/werden/api/workspace/bytes?${query(address)}`, { credentials: 'same-origin', signal })
    if (!response.ok) {
      const detail = await response.json().catch(() => null)
      throw new Error(`${detail?.message ?? '工作区文件不可用'}（${detail?.code ?? response.status}）`)
    }
    const version = response.headers.get('X-Workspace-Version')
    if (!version) throw new Error('工作区文件缺少版本标识')
    return { data: new Uint8Array(await response.arrayBuffer()), version }
  },
}

export function useWorkspaceEntries(enabled: boolean, refreshKey?: unknown) {
  const [state, setState] = useState<{ entries: ResearchWorkspaceEntry[]; status: string }>({ entries: [], status: '正在读取工作区目录…' })
  useEffect(() => {
    if (!enabled) return
    const ac = new AbortController()
    void request<{ entries: ResearchWorkspaceEntry[]; truncated: boolean }>('workspace/entries', undefined, ac.signal)
      .then(value => {
        if (!Array.isArray(value.entries)) throw new Error('工作区目录格式无效')
        if (!ac.signal.aborted) setState({ entries: value.entries, status: value.truncated ? '目录较大，仅列出部分文件。' : '' })
      })
      .catch(error => { if (!ac.signal.aborted) setState({ entries: [], status: `工作区目录不可用：${error}` }) })
    return () => ac.abort()
  }, [enabled, refreshKey])
  return state
}
