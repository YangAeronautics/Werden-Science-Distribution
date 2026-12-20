import type { WerdenWorkspaceService } from '@werden-science/dsh-workspace'
import { sessionActivity, type StreamHost, type LiveAgentLookup } from './stream.ts'
import { projectComposerState } from './turn-projector.ts'

type Progress = Record<string, { sessionId: string; running: boolean; label: string }>

/** A dispatch targets an object; the session itself still belongs to its topic. */
export async function milestoneProgress(
  ws: WerdenWorkspaceService, host: StreamHost, live: LiveAgentLookup | undefined,
  topicId: string, objectIds: ReadonlySet<string>, signal: AbortSignal,
): Promise<Progress> {
  if (!objectIds.size) return {}
  const bindings = ws.listBindings().filter(b => b.topicId === topicId)
  const runs = ws.runs?.listActive?.() ?? []
  const active = new Set(sessionActivity(bindings, live, runs).runningSessionIds)
  if (!active.size) return {}
  const targets = new Map<string, string>()
  // Effects are in insertion order. An unscoped assignment must not reuse the old target.
  for (const op of ws.listOperations()) {
    if ((op.kind !== 'launch' && op.kind !== 'delivery') || op.status !== 'completed') continue
    const { sessionId, objectId, text } = op.payload
    if (typeof sessionId !== 'string' || !active.has(sessionId)) continue
    if (typeof objectId === 'string') {
      targets.set(sessionId, objectId)
    } else if (op.kind === 'delivery' && typeof text === 'string') {
      const mentioned = [...objectIds].filter(id => text.includes(id))
      if (mentioned.length === 1) targets.set(sessionId, mentioned[0]!)
      else targets.delete(sessionId)
    } else {
      targets.delete(sessionId)
    }
  }
  for (const run of runs) {
    if (run.runtime === 'dsh-native' && run.sessionId && active.has(run.sessionId) && run.objectId) {
      targets.set(run.sessionId, run.objectId)
    }
  }
  const rows = await Promise.all([...targets].map(async ([sessionId, objectId]) => {
    if (!objectIds.has(objectId)) return
    try {
      const state = await host.state({ sessionId }, signal)
      if (!state.running) return
      const snap = await host.projections?.({ sessionId }, signal)
      const { todos } = projectComposerState([], [], snap?.kind === 'sequenced' ? snap.values : undefined)
      const index = todos?.findIndex(step => step.status === 'in_progress') ?? -1
      const label = todos && index >= 0 ? `${index + 1}/${todos.length} · ${todos[index]!.title.replace(/\s+/g, ' ').trim().slice(0, 64)}`
        : todos?.length && todos.every(step => step.status === 'completed') ? '正在汇总结果' : '正在处理任务'
      return { objectId, sessionId, label, planned: index >= 0 }
    } catch {
      signal.throwIfAborted() // A disposed specialist must not break the whole canvas.
      return
    }
  }))
  const result: Progress = Object.create(null)
  for (const row of rows) {
    if (!row || (result[row.objectId] && !row.planned)) continue
    result[row.objectId] = { sessionId: row.sessionId, label: row.label, running: true }
  }
  return result
}
