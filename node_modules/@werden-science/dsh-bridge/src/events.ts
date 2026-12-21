import type { Context } from '@deepseek-ai/cordis'
import { INTAKE_PRESET, type BridgeEvent } from '@werden-science/dsh-contracts'
import type { WerdenWorkspaceService } from '@werden-science/dsh-workspace'

import { hidden, publicToolInput } from './turn-projector.ts'

type Chunk = Record<string, unknown> & { type: string; index: number; block?: Record<string, unknown> }
type Frame = {type:string;attemptId:string;revision:number;turn?:number;step?:number;index?:number;chunk?:Chunk;outcome?:{kind:string;eventType?:string;seq?:number}}
interface HostHooks {
  on(event:'session/event', listener:(session:{id:string},event:{type:string;seq:number})=>void, options:{global:true}):unknown
  on(event:'agent/disposed', listener:(event:{agent:{id:string}})=>void, options:{global:true}):unknown
  on(event:'agent/status', listener:(event:{agent:{id:string};status:string})=>void, options:{global:true}):unknown
  on(event:'agent/assistant-stream', listener:(event:{agent:{id:string};frame:Frame})=>void, options:{global:true}):unknown
}
type Content = { type: 'text' | 'reasoning'; text: string; replace?: true } | { type: 'tool'; callId: string; name?: string; input?: unknown }
type Delta = {sessionId:string; attemptId:string; revision:number; turn?:number;step?:number;index?:number; blockIndex:number} & Content
const MAX_CHARS = 1024 * 1024
interface Attempt {
  attemptId: string; turn?: number; step?: number
  frames: { delta: Delta; size: number }[]; chars: number; truncated: boolean
  closed: Set<number>; partials: Map<number, string | null>; partialChars: number
}

function projectChunk(chunk: Chunk, live: Attempt | undefined): Content | undefined {
  const { index, type } = chunk
  if (!Number.isSafeInteger(index) || index < 0 || live?.closed.has(index)) return
  if (type === 'block-end' || hidden(chunk)) {
    live?.closed.add(index)
    if (live) {
      live.partialChars -= live.partials.get(index)?.length ?? 0
      live.partials.delete(index)
    }
  }
  if (hidden(chunk)) return
  const final = type === 'block-end'
  const source = final ? chunk.block : chunk
  if (!source || hidden(source)) return
  const kind = source.type
  if ((final ? kind === 'text' || kind === 'reasoning' : kind === 'text-delta' || kind === 'reasoning-delta') && typeof source.text === 'string') {
    return { type: kind === 'text' || kind === 'text-delta' ? 'text' : 'reasoning', text: source.text, ...(final ? { replace: true } : {}) }
  }
  if (kind !== (final ? 'tool-call' : 'tool-call-delta') || typeof source.id !== 'string' || !source.id) return
  let input: unknown
  if (final) input = publicToolInput(source.arguments)
  else if (live && typeof source.argumentsDelta === 'string') {
    const previous = live.partials.get(index)
    if (previous !== null && live.partialChars + source.argumentsDelta.length <= MAX_CHARS) {
      const json = (previous ?? '') + source.argumentsDelta
      live.partials.set(index, json)
      live.partialChars += source.argumentsDelta.length
      if (source.argumentsDelta.trimEnd().endsWith('}')) input = publicToolInput(json)
    } else {
      live.partialChars -= previous?.length ?? 0
      live.partials.set(index, null) // Never parse a suffix as a complete argument.
    }
  }
  return { type: 'tool', callId: source.id, ...(typeof source.name === 'string' && source.name ? { name: source.name } : {}), ...(input !== undefined ? { input } : {}) }
}
interface HostTitleEvent {
  type: string
  data?: { title?: unknown; source?: { kind?: unknown } }
}

/** Copy one host `session/title` onto the Werden binding. The host LLM provider writes that event. */
export function adoptHostSessionTitle(workspace: WerdenWorkspaceService, sessionId: string, event: HostTitleEvent) {
  if (event.type !== 'session/title') return
  const title = typeof event.data?.title === 'string' ? event.data.title.trim() : ''
  if (!title || !workspace.getBinding(sessionId)) return
  workspace.adoptHostTitle(sessionId, title, event.data?.source?.kind === 'user' ? 'user' : 'host')
}

interface LiveTitleStore {
  get?(id: string): object | undefined
}
interface LiveTitleService {
  get?(session: object): { title?: string; source?: { kind?: string } } | undefined
}

/** Read titles the host already folded for sessions that are loaded. Does not open cold sessions. */
export function syncLiveHostTitles(ctx: Context, workspace: WerdenWorkspaceService) {
  const sessions = ctx.get('sessions') as LiveTitleStore | undefined
  const titles = ctx.get('sessionTitle') as LiveTitleService | undefined
  if (typeof sessions?.get !== 'function' || typeof titles?.get !== 'function') return
  for (const binding of workspace.listBindings()) {
    const live = sessions.get(binding.sessionId)
    if (!live) continue
    const snapshot = titles.get(live)
    const title = snapshot?.title?.trim()
    if (!title) continue
    workspace.adoptHostTitle(binding.sessionId, title, snapshot?.source?.kind === 'user' ? 'user' : 'host')
  }
}

// Polling advances over every scanned row, including rows invisible to ordinary chat.
// Never broadcast intake data itself: these are wake-ups for an owner-scoped re-read.
export function publicEvents(ws: WerdenWorkspaceService, rows: BridgeEvent[]): BridgeEvent[] {
  const visibleSessions = new Map<string, boolean>()
  const result: BridgeEvent[] = []
  for (const event of rows) {
    const { seq, type, payload } = event
    if (payload.presetId === INTAKE_PRESET || payload.agentId === INTAKE_PRESET) continue
    if (typeof payload.sessionId === 'string') {
      const id = payload.sessionId
      if (!visibleSessions.has(id)) {
        const binding = ws.getBinding(id, true)
        visibleSessions.set(id, Boolean(binding && binding.presetId !== INTAKE_PRESET))
      }
      if (!visibleSessions.get(id)) continue
    }
    if (type === 'intake-updated' || type === 'topic-sources-updated') {
      const { topicId, revision, intakeId, stage } = payload
      if (topicId !== null && (typeof topicId !== 'string' || !/^[\w.:-]{1,192}$/.test(topicId))) continue
      if (type === 'topic-sources-updated') {
        if (Number.isSafeInteger(revision)) result.push({ seq, type, payload: { topicId, revision } })
      } else if (typeof intakeId === 'string' && /^[\w-]{1,192}$/.test(intakeId) && typeof stage === 'string' &&
          ['editing', 'queued', 'reading', 'organizing', 'review', 'blocked', 'failed', 'cancelled', 'stale', 'committed', 'discarded'].includes(stage)) {
        result.push({ seq, type, payload: { intakeId, topicId, ...(Number.isSafeInteger(revision) ? { revision } : {}), stage } })
      }
    } else if (type === 'source-consent') {
      if (typeof payload.enabled === 'boolean') result.push({ seq, type, payload: { enabled: payload.enabled } })
    } else if (!/^(?:intake|topic-sources|source-catalog)-/.test(type)) result.push(event)
  }
  return result
}

/** Only display-safe fields from managed sessions leave the live host. */
export function observeManaged(ctx:Context, workspace:WerdenWorkspaceService, onStatus?: (sessionId: string, running: boolean) => void) {
  const hooks = ctx as unknown as HostHooks
  const active = new Map<string, Attempt>()
  ctx.effect(()=>()=>{active.clear()})
  const writable = (id: string) => {
    const binding = workspace.getBinding(id)
    return Boolean(binding && binding.presetId !== INTAKE_PRESET)
  }
  const observedTypes = new Set([
    'agent/inbox/spliced',
    'todo/write',
    'turn/start',
    'user/message',
    'developer/message',
    'turn/trigger',
    'assistant/message',
    'assistant/attempt',
    'tool/call',
    'tool/result',
    'turn/end',
    'turn/error',
    'session/end-seed',
    'request/context',
    'compaction',
    'manual-compaction',
    'compaction/end',
    'model/retry',
  ])
  const activityTypes = new Set(['user/message', 'assistant/message', 'turn/end'])
  hooks.on('session/event', (session,event)=>{
    if (event.type === 'session/title') adoptHostSessionTitle(workspace, session.id, event)
    if (observedTypes.has(event.type) && writable(session.id)) {
      workspace.appendBatchedEvent('session-message',{sessionId:session.id,hostSeq:event.seq,eventType:event.type})
      if (activityTypes.has(event.type)) workspace.noteSessionActivity?.(session.id)
    }
  },{global:true})
  hooks.on('agent/disposed', ({ agent }) => {
    active.delete(agent.id)
    onStatus?.(agent.id, false)
    if (writable(agent.id)) workspace.appendBatchedEvent('session-status', { sessionId: agent.id, status: 'disposed' })
  }, { global: true })
  hooks.on('agent/status',({agent,status})=>{
    const bound = writable(agent.id)
    onStatus?.(agent.id, bound && status === 'running')
    if(bound) workspace.appendBatchedEvent('session-status',{sessionId:agent.id,status})
  },{global:true})
  hooks.on('agent/assistant-stream',({agent,frame})=>{
    const sessionId=agent.id, {attemptId,revision}=frame
    if (!writable(sessionId)){active.delete(sessionId);return}
    const identity = {sessionId,attemptId,revision}
    if(frame.type==='start') {
      const coords={...(frame.turn!==undefined?{turn:frame.turn}:{}),...(frame.step!==undefined?{step:frame.step}:{})}
      active.set(sessionId,{attemptId,...coords,frames:[],chars:0,truncated:false,closed:new Set(),partials:new Map(),partialChars:0})
      workspace.appendBatchedEvent('session-stream-start',{...identity,...coords})
      return
    }
    const current=active.get(sessionId), live=current?.attemptId===attemptId ? current : undefined
    const common={...identity,...(live?.turn!==undefined?{turn:live.turn}:{}),...(live?.step!==undefined?{step:live.step}:{}),...(frame.index!==undefined?{index:frame.index}:{})}
    if(frame.type==='end'){
      if(live)active.delete(sessionId)
      workspace.appendBatchedEvent('session-stream-end',{...common,...(frame.outcome?.kind==='committed'?{outcome:{kind:'committed',eventType:frame.outcome.eventType,seq:frame.outcome.seq}}:{outcome:{kind:'abandoned'}})});return
    }
    if (frame.type !== 'chunk' || !frame.chunk) return
    const content = projectChunk(frame.chunk, live)
    if (!content) return
    const delta = { ...common, blockIndex: frame.chunk.index, ...content }
    if (live) {
      const size = content.type === 'tool' ? JSON.stringify(content).length : content.text.length
      live.frames.push({ delta, size })
      live.chars += size
      while (live.frames.length > 8192 || live.chars > MAX_CHARS) {
        live.chars -= live.frames.shift()!.size
        live.truncated = true
      }
    }
    // One durable commit per tick: a token-per-fsync writer blocks the whole host loop.
    workspace.appendBatchedEvent('session-delta',delta)
  },{global:true})
  return (sessionId:string) => {
    const entry=active.get(sessionId)
    return entry ? entry.frames.map(({delta},i)=>entry.truncated && i===0 ? {...delta,truncated:true} : delta) : []
  }
}
