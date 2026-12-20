import { createHash } from 'node:crypto'
import type { InsightInteraction, InsightToolPolicyEvent } from '@werden-science/dsh-contracts'
import { sanitizePayload } from './redactor.ts'
import { scoreSignals, type SignalStep } from './signals.ts'
import type { TraceBatch, TraceStepInput } from './telemetry-store.ts'

export interface HostEvent { readonly type: string; readonly seq: number; readonly time: number; readonly data: unknown; readonly surfaceOp?: unknown }
interface HostSession {
  readonly id: string
  readonly inheritedEventCount?: number
  readonly firstLiveSeq?: number
  readonly header?: { readonly isSeeded: boolean; readonly agentPreset?: string }
  snapshotEvents?(fromSeq?: number, toSeqExclusive?: number): readonly HostEvent[]
}
interface Binding {
  readonly sessionId: string; readonly topicId: string; readonly presetId: string
  readonly state?: 'pending' | 'active' | 'archived'; readonly parentSessionId?: string; readonly agentRevision?: number
}
export interface HistoryRequest {
  address: {kind:'session';sessionId:string}; throughSeq?: number; beforeSeq?: number; maxMessages: number
}
interface HistoryPage { cursor: number; records: readonly {event:HostEvent}[]; hasMore: boolean }
interface WorkspaceEvent { readonly seq: number; readonly type: string; readonly payload: unknown }
interface Run {
  readonly runId: string; readonly agentId: string; readonly agentRevision: number; readonly runtime: 'dsh-native'|'claude-code'|'codex'
  readonly sessionId: string|null; readonly parentRunId: string|null; readonly status: string
  readonly tokensIn: number|null; readonly tokensOut: number|null; readonly startedAt: string; readonly endedAt: string|null
}
interface RunLogEvent { readonly kind: string; readonly stream: string; readonly text: string; readonly toolName?: string }
export interface CollectorOptions {
  store: { getWatermark(sessionId:string):number; persist(batch:TraceBatch):string }
  getBinding(sessionId:string): Binding | null | undefined
  listBindings?(): Iterable<Binding>
  history?(request:HistoryRequest,signal:AbortSignal):Promise<HistoryPage>
  capturesReasoning?(): boolean
  capturePolicy?(): { enabled: boolean; liveOnly: boolean }
  getRun?(runId:string): Run | null | undefined
  listRuns?(): Iterable<Run>
  readRunLog?(runId:string): readonly RunLogEvent[]
  citationState?(anchorId:string):'located'|'unverified'|'stale'|'abstract_only'
  onIssue?(issue:{code:string;sessionId?:string}):void
  maxQueue?: number
}

type Identity = Pick<TraceBatch,'sessionId'|'topicId'|'presetId'|'rootSessionId'|'parentSessionId'|'depth'|'agentRevision'|'runtime'>
type Obj = Record<string,unknown>
const obj = (v:unknown):Obj => v && typeof v === 'object' && !Array.isArray(v) ? v as Obj : {}
const string = (v:unknown) => typeof v === 'string' && v.length > 0 ? v : undefined
const small = (v:unknown) => { const text = string(v); return text && text.length <= 256 ? text : undefined }
const number = (v:unknown) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : undefined
const blockedCodes = new Set(['NO_WAIT','MANAGED_WRITE_DENIED','TOOL_PERMISSION_RESTRICT','TOOL_PERMISSION_DENY','TOOL_APPROVAL_DENIED','TOOL_APPROVAL_CANCELLED','TOOL_APPROVAL_UNAVAILABLE'])
const closedRuns = new Set(['completed','failed','interrupted'])
const analyst = (id:string | undefined) => id === 'werden-insight-analyst'
const hidden = (v:Obj) => v.hidden === true || v.private === true || v.internal === true || v.synthetic === true || v.visibility === 'private' || v.visibility === 'internal'
const replay = (v:Obj) => 'encrypted_content' in v || 'encryptedReasoning' in v || 'encrypted_reasoning' in v || 'replayState' in v || 'signature' in v
const MAX_EVENTS = 8192
const MAX_PAGES = 128
const CITE = /\[\[cite:([^\]\r\n]{1,256})\]\]/g
// Match the user-visible Bridge projection's internal wrapper names without importing its UI projector.
const wrapperNames = 'system-reminder|memory-snapshot|memory_snapshot|session-memory|dsh-system|werden-system|context-reminder|runtime-memory-file|runtime-memory|runtime-context|runtime-state|mnemon-context|mnemon-memory'
const completeWrapper = new RegExp(`<(${wrapperNames})\\b[^>]*>[\\s\\S]*?<\\/\\1\\s*>`, 'gi')
const incompleteWrapper = new RegExp(`<\\/?(?:${wrapperNames})\\b`, 'i')
const injectedHeader = /^\s*(?:\[(?:system|memory|reminder|dsh-internal|mnemon)\b[^\]]*\]|MNEMON\s+(?:RUNTIME MEMORY|VIEW TOOLS))/i
const workspaceTypes = new Set(['agent-activity','specialist-report','specialist-unreported','operation-transitioned','object-ready','ingest-updated','proposal-accepted','proposal-rejected','object-version-frozen','tier-3-verified'])

function iso(time:number) { return Number.isFinite(time) && Math.abs(time) <= 8.64e15 ? new Date(time).toISOString() : undefined }
function blocks(content:unknown, type:string): string[] {
  if (!Array.isArray(content)) return []
  return content.flatMap((item:unknown) => {
    const block = obj(item)
    const text = string(block.text)
    return block.type === type && text && !hidden(block) && !replay(block) ? [text] : []
  })
}
function publicUserText(content:unknown) {
  const raw = blocks(content,'text').join('\n')
  // Runtime wrappers are host-injected context, not researcher messages. Keep the user text outside them.
  const cleaned = raw.replace(completeWrapper,'').trim()
  return incompleteWrapper.test(cleaned) || injectedHeader.test(cleaned) ? '' : cleaned
}
function jsonValue(text:unknown, fallbackText:boolean):unknown {
  if (typeof text !== 'string') return text
  if (text.length > 262_144) return '[oversize input omitted]'
  const v = text.trimStart()
  if (!/^[\[{"]/.test(v)) return fallbackText ? text : undefined
  try { return JSON.parse(text) as unknown } catch { return '[malformed serialized payload omitted]' }
}
function verifiedFingerprint(output:unknown) {
  // Exact equality of small rendered/public results is sufficient evidence; never fingerprint an omitted value.
  if (output === undefined || hidden(obj(output))) return undefined
  const rawSize = typeof output === 'string' ? output.length : undefined
  if (rawSize !== undefined && rawSize > 4096) return undefined
  const serialized = JSON.stringify(sanitizePayload(output,4096))
  return serialized.length <= 4096 && !/\[(?:REDACTED|OMITTED)|redactedBinary/i.test(serialized)
    ? createHash('sha256').update(serialized).digest('hex') : undefined
}
function externalPayload(runtime:Run['runtime'], log:RunLogEvent) {
  // RunLog strips credentials, not provider reasoning. Keep only public protocol fields already
  // consumed by Werden's RunProtocol; never mirror raw CLI JSON, diagnostic text, or model state.
  const entry = obj(jsonValue(log.text,false))
  const item = obj(entry.item)
  const message = obj(entry.message)
  const base = {kind:log.kind,stream:log.stream}
  if (log.stream !== 'stdout' || hidden(entry) || hidden(item) || hidden(message)) return base
  if (runtime === 'claude-code') {
    if (entry.type === 'result' && entry.subtype === 'success' && entry.is_error !== true)
      return {...base,text:string(entry.result)}
    if (entry.type === 'assistant') return {...base,text:blocks(message.content,'text').join('\n')}
  }
  if (runtime === 'codex' && entry.type === 'item.completed' && item.type === 'agent_message' && !replay(item))
    return {...base,text:string(item.text)}
  return base
}
function family(name:string, args:Obj) {
  if (!['bash','pwsh','powershell'].includes(name) || typeof args.command !== 'string' || hidden(args)) return undefined
  // Fixed allowlist; no arbitrary tokens or source strings copied to signal metadata.
  const command = /^\s*(python3?|uv|Rscript|julia|matlab|node|jq|awk|sed|curl|wget|git|grep|rg|ffmpeg|pandoc)\b/i.exec(args.command)?.[1]?.toLowerCase()
  return command ? `${name}:${command}` : undefined
}

/** Projection only consumes the public, allowlisted fields of verified host event variants. */
function project(events:readonly HostEvent[], options:CollectorOptions) {
  const steps: TraceStepInput[] = []
  const forSignals: SignalStep[] = []
  const calls = new Map<string,{name:string;time:number;turn:number|undefined}>()
  const approvals = new Map<string,string>()
  let turn: number | undefined
  let turnStart: number | undefined
  for (const e of events) {
    const d = obj(e.data)
    const message = obj(d.message)
    const source = obj(d.source ?? message.source)
    if (hidden(obj(e)) || hidden(d) || hidden(message) || hidden(source)) continue
    if (e.type === 'turn/start') { turnStart = e.time; calls.clear() }
    const turnNo = number(d.turn) ?? turn
    if (turnNo !== undefined) turn = turnNo
    const createdAt = iso(e.time)
    function add(step:TraceStepInput, extra:Partial<SignalStep> = {}) {
      const persisted = {...step,hostSeq:e.seq,...(turnNo === undefined ? {} : {turn:turnNo}),...(createdAt ? {createdAt} : {})}
      steps.push(persisted)
      forSignals.push({...persisted,...extra})
    }
    switch(e.type) {
      case 'turn/start': add({kind:'turn_start'}); break
      case 'turn/end': {
        const reason = obj(d.reason)
        const outcome = small(reason.kind)
        const code = small(obj(reason.error).code)
        const durationMs = turnStart !== undefined ? number(e.time - turnStart) : undefined
        const userAbort = outcome === 'aborted' && obj(reason.reason).kind === 'user'
        add({kind:'turn_end',payload:{outcome},...(code ? {errorCode:code} : {}),...(durationMs === undefined ? {} : {durationMs})}, userAbort ? {action:'abort'} : {})
        turn = undefined; turnStart = undefined; calls.clear(); approvals.clear()
        break
      }
      case 'user/message': {
        if (source.kind !== 'user' || e.surfaceOp && e.surfaceOp !== 'append') break
        const text = publicUserText(d.content)
        const files = Array.isArray(d.content) ? d.content.filter((part:unknown) => {
          const block = obj(part)
          return !hidden(block) && (block.type === 'image' || block.type === 'file')
        }).length : 0
        if (text || files) add({kind:'user',payload:{text,attachments:files}}, {text})
        break
      }
      case 'assistant/message': {
        const text = blocks(message.content,'text').join('\n')
        const u = obj(d.usage)
        const usage = Object.fromEntries(['inputTokens','outputTokens','totalTokens','cacheReadTokens','cacheWriteTokens'].flatMap(key => {
          const count = number(u[key]); return count === undefined ? [] : [[key,count]]
        }))
        let citationGap = 0
        if (options.citationState) {
          const ids = new Set<string>()
          for (const match of text.matchAll(CITE)) {
            if (ids.size === 256) break
            const id = (match[1] ?? '').trim().replace(/^werden:anchor\//i,'')
            if (id) ids.add(id)
          }
          for (const id of ids) {
            const state = options.citationState(id)
            if (state === 'stale' || state === 'unverified') citationGap++
          }
        }
        const tokensIn = number(u.inputTokens), tokensOut = number(u.outputTokens), cacheReadTokens = number(u.cacheReadTokens)
        const route = source.kind === 'model' ? {model:small(source.model),provider:small(source.provider)} : {}
        add({kind:'assistant_text',payload:{text,...route,usage,interrupted:d.interrupted === true},
          usage:{...(tokensIn === undefined ? {} : {tokensIn}),...(tokensOut === undefined ? {} : {tokensOut}),
            ...(cacheReadTokens === undefined ? {} : {cacheReadTokens})}}, {citationGap})
        if (options.capturesReasoning?.() === true) {
          // The Bridge projects this same committed text block to the user's UI. Never read stream, adapter metadata, replay state or failed attempts.
          const reasoning = blocks(message.content,'reasoning').join('\n')
          if (reasoning) add({kind:'reasoning',publicReasoning:reasoning})
        }
        break
      }
      case 'tool/call': {
        const toolName = small(d.name), callId = small(d.callId)
        if (!toolName || !callId) break
        calls.set(callId,{name:toolName,time:e.time,turn:turnNo})
        const args = jsonValue(d.arguments,false)
        const skillName = ['skill','load_skill'].includes(toolName) && !hidden(obj(args)) ? small(obj(args).name ?? obj(args).skill) : undefined
        const shellFamily = family(toolName,obj(args))
        add({kind:skillName ? 'skill_load' : 'tool_call',toolName,...(skillName ? {skillName} : {}),payload:{callId,arguments:args}}, {callId,...(shellFamily ? {shellFamily} : {})})
        break
      }
      case 'tool/result': {
        if (e.surfaceOp && e.surfaceOp !== 'append') break
        const callId = small(message.toolCallId ?? source.callId)
        const candidate = callId ? calls.get(callId) : undefined
        const call = candidate?.turn === turnNo ? candidate : undefined
        if (callId) calls.delete(callId)
        const output = jsonValue(blocks(message.content,'text').join('\n') || undefined,true)
        const meta = hidden(obj(d.meta)) ? undefined : d.meta
        const visibleOutput = hidden(obj(output)) ? {} : obj(output)
        const errorCode = small(obj(d.error).code)
        const degraded = obj(meta).degraded === true || visibleOutput.degraded === true
        const degradedReason = degraded ? small(obj(meta).degradedReason ?? visibleOutput.reason ?? visibleOutput.degradedReason) : undefined
        const durationMs = call ? number(e.time - call.time) : undefined
        const status = message.isError === true || d.error != null ? 'error' : degraded ? 'degraded' : 'ok'
        const resultFingerprint = status === 'ok' ? verifiedFingerprint(output) : undefined
        add({kind:'tool_result',status,degraded,...(call ? {toolName:call.name} : {}),...(durationMs === undefined ? {} : {durationMs}),
          ...(errorCode ? {errorCode} : {}),...(degradedReason ? {degradedReason} : {}),payload:{callId,output,presentationMeta:meta}},
        {...(callId ? {callId} : {}),...(resultFingerprint ? {resultFingerprint} : {})})
        break
      }
      case 'approval/asked': {
        const id = small(d.id), toolName = small(d.toolName)
        if (id && toolName) approvals.set(id,toolName)
        break
      }
      case 'approval/decided': {
        const id = small(d.id)
        const toolName = id ? approvals.get(id) : undefined
        if (id) approvals.delete(id)
        const code = d.outcome === 'rejected' ? 'TOOL_APPROVAL_DENIED' : d.outcome === 'cancelled' ? 'TOOL_APPROVAL_CANCELLED'
          : d.outcome === 'unavailable' ? 'TOOL_APPROVAL_UNAVAILABLE' : undefined
        if (code && toolName) add({kind:'guard_block',toolName,errorCode:code,status:code === 'TOOL_APPROVAL_CANCELLED' ? 'aborted' : 'denied'})
        break
      }
      case 'model/retry': add({kind:'retry',payload:{code:small(obj(d.error).code),attempt:number(d.attempt)}}); break
      case 'compaction': case 'manual-compaction': case 'compaction/end': add({kind:'compaction',payload:{event:e.type}}); break
    }
  }
  return {steps,...scoreSignals(forSignals)}
}

class CaptureIssue extends Error { constructor(readonly code:string) { super(code) } }
function exact(events:readonly HostEvent[], from:number, end:number) {
  return events.length === end - from + 1 && events.every((e,i) => e?.seq === from + i)
}
function forkCloser(event:HostEvent) {
  if (event.type === 'turn/end') return obj(obj(event.data).reason).kind === 'forked'
  if (event.type !== 'tool/result') return false
  return small(obj(obj(event.data).message).id)?.startsWith('forked-tool-result-') === true
}

type TurnStart = {session:HostSession;seq:number;turn:number;reasoning:boolean}
type Work = {kind:'host';session:HostSession;through:number;start?:TurnStart} | {kind:'workspace';event:WorkspaceEvent;externalStart?:string} |
  {kind:'guard';event:InsightToolPolicyEvent} | {kind:'interaction';event:InsightInteraction;done:(accepted:boolean)=>void}

export function createCollector(options:CollectorOptions) {
  const maxQueue = Math.max(1,Math.min(512,number(options.maxQueue) ?? 512))
  const queue: Work[] = []
  let recovery: Iterator<Binding> | undefined
  let runRecovery: Iterator<Run> | undefined
  let runsRemaining = 0
  let recoveryRequested = false
  let draining: Promise<void> | undefined
  let disposed = false
  let overflowReported = false
  let captureEpoch = 0
  let observation = new AbortController()
  // Deliberately process-local and bounded. Restart/overflow drops evidence of admission,
  // rather than falling back to a timeline that may include paused or purged data.
  const starts = new Map<string,TurnStart>()
  const externalStarts = new Map<string,string>()
  const policy = () => options.capturePolicy?.() ?? {enabled:true,liveOnly:false}
  function remember<T>(map:Map<string,T>, key:string, value:T) {
    if (map.size < maxQueue || map.has(key)) map.set(key,value)
  }
  function invalidateCapture() {
    captureEpoch++
    observation.abort()
    observation = new AbortController()
    for (const work of queue.splice(0)) if (work.kind === 'interaction') work.done(false)
    starts.clear(); externalStarts.clear()
    recovery = undefined; runRecovery = undefined; recoveryRequested = false
  }

  function issue(code:string,sessionId?:string) {
    if (disposed) return
    try { options.onIssue?.({code,...(sessionId ? {sessionId} : {})}) } catch {
      // Diagnostic sinks cannot alter the capture or host outcome.
      return
    }
  }
  function resolve(id:string): Identity | undefined {
    const binding = options.getBinding(id)
    if (!binding || binding.sessionId !== id || binding.state === 'pending' || analyst(binding.presetId)) return undefined
    let current = binding
    let depth = 0
    const seen = new Set([id])
    while (current.parentSessionId) {
      const parent = options.getBinding(current.parentSessionId)
      if (!parent || parent.topicId !== binding.topicId || parent.state === 'pending' || analyst(parent.presetId) || seen.has(parent.sessionId) || depth === 2) {
        issue('CAPTURE_LINEAGE_UNAVAILABLE',id)
        return undefined
      }
      seen.add(parent.sessionId)
      current = parent
      depth++
    }
    return {sessionId:id,topicId:binding.topicId,presetId:binding.presetId,rootSessionId:current.sessionId,depth,runtime:'dsh-native',
      ...(binding.parentSessionId ? {parentSessionId:binding.parentSessionId} : {}),
      ...(binding.agentRevision === undefined ? {} : {agentRevision:binding.agentRevision})}
  }

  async function history(id:string, since:number, signal:AbortSignal, through?:number): Promise<HostEvent[]> {
    if (!options.history) throw new CaptureIssue('CAPTURE_HISTORY_UNAVAILABLE')
    let high = through
    let beforeSeq: number | undefined
    let required: number | undefined
    let count = 0
    const pages: HostEvent[][] = []
    for (let n = 0; n < MAX_PAGES; n++) {
      signal.throwIfAborted()
      const page = await options.history({address:{kind:'session',sessionId:id},maxMessages:50,
        ...(high === undefined ? {} : {throughSeq:high}),...(beforeSeq === undefined ? {} : {beforeSeq})},signal)
      signal.throwIfAborted()
      if (!Number.isSafeInteger(page.cursor) || page.cursor < -1 || (high !== undefined && high !== page.cursor)) throw new CaptureIssue('CAPTURE_HISTORY_GAP')
      high ??= page.cursor
      if (high < since) throw new CaptureIssue('CAPTURE_HISTORY_GAP')
      if (high === since) return []
      required ??= high
      if (high - since > MAX_EVENTS || page.records.length > MAX_EVENTS) throw new CaptureIssue('CAPTURE_HISTORY_LIMIT')
      const events = page.records.map(r => r.event)
      const first = events[0]?.seq
      if (first === undefined || number(first) === undefined || !exact(events,first,required)) throw new CaptureIssue('CAPTURE_HISTORY_GAP')
      count += events.length
      if (count > MAX_EVENTS) throw new CaptureIssue('CAPTURE_HISTORY_LIMIT')
      pages.push(events.filter(x => x.seq > since))
      if (first <= since + 1) return pages.reverse().flat()
      if (!page.hasMore || first === 0) throw new CaptureIssue('CAPTURE_HISTORY_GAP')
      beforeSeq = first
      required = first - 1
    }
    throw new CaptureIssue('CAPTURE_HISTORY_LIMIT')
  }

  async function capture(id:string, session?:HostSession, through?:number, admitted?:TurnStart) {
    const current = policy()
    if (!current.enabled || analyst(session?.header?.agentPreset)) return
    const epoch = captureEpoch
    const identity = resolve(id)
    if (!identity) return
    const since = options.store.getWatermark(id)
    if (through !== undefined && through <= since) return
    if (current.liveOnly) {
      if (!admitted || !session?.snapshotEvents || through === undefined || admitted.seq <= since) return
      if (through <= admitted.seq || through - admitted.seq >= MAX_EVENTS) throw new CaptureIssue('CAPTURE_HISTORY_LIMIT')
      const own = session.snapshotEvents(admitted.seq,through + 1)
      if (!exact(own,admitted.seq,through) || own[0]?.type !== 'turn/start' || own.at(-1)?.type !== 'turn/end' ||
        number(obj(own[0].data).turn) !== admitted.turn || number(obj(own.at(-1)?.data).turn) !== admitted.turn ||
        own.slice(1,-1).some(e => e.type === 'turn/start' || e.type === 'turn/end' || e.type === 'session/end-seed'))
        throw new CaptureIssue('CAPTURE_HISTORY_GAP')
      if (disposed || epoch !== captureEpoch || !policy().enabled || !resolve(id)) return
      const createdAt = iso(own[0].time)
      const projection = project(own.filter(e => !forkCloser(e)), {...options, capturesReasoning: () => admitted.reasoning && options.capturesReasoning?.() === true})
      options.store.persist({...identity,lastHostSeq:through,...(createdAt ? {createdAt} : {}),...projection})
      return
    }
    const inherited = number(session?.inheritedEventCount)
    const start = Math.max(since + 1,inherited ?? 0)
    let events: readonly HostEvent[] | undefined
    if (session?.snapshotEvents && through !== undefined && start <= through && through - start < MAX_EVENTS &&
      (session.header?.isSeeded !== true || inherited !== undefined)) {
      const live = session.snapshotEvents(start,through + 1)
      if (exact(live,start,through)) events = live
    }
    const cold = events === undefined
    if (!events) events = await history(id,start - 1,observation.signal,through)
    if (disposed || epoch !== captureEpoch || !policy().enabled || policy().liveOnly || !resolve(id) || events.length === 0) return
    // Cold observations append non-durable interrupted closers for display. The API has no
    // durable tail cursor; only a matching emitted turn/end proves commitment at that cut.
    const tail = events.at(-1)!
    const uncertainTail = cold && through === undefined && tail.type === 'turn/end' && obj(obj(tail.data).reason).kind === 'interrupted'
    if (uncertainTail) issue('CAPTURE_INCOMPLETE_TAIL',id)
    // A cold page from seq 0 can include inherited parent events. The latest marker is authoritative even for branches of branches.
    const fork = events.findLastIndex(e => e.type === 'session/end-seed' && obj(e.data).inherited === true)
    const lastComplete = events.findLastIndex((e,i) => e.type === 'turn/end' && !forkCloser(e) && (!uncertainTail || i !== events.length - 1))
    if (lastComplete <= fork || lastComplete < 0) return
    const own = events.slice(fork + 1,lastComplete + 1).filter(e => !forkCloser(e))
    const lastHostSeq = events[lastComplete]!.seq
    // Persist one complete turn at a time so statistics and thresholds are invariant to cold page and live batch boundaries.
    let beginning = 0
    for (let i = 0; i < own.length; i++) if (own[i]?.type === 'turn/end') {
      const last = own[i]!
      const createdAt = iso(own[beginning]!.time)
      options.store.persist({...identity,lastHostSeq:last.seq,...(createdAt ? {createdAt} : {}),...project(own.slice(beginning,i + 1),options)})
      beginning = i + 1
    }
    if (lastHostSeq !== options.store.getWatermark(id)) throw new CaptureIssue('CAPTURE_PERSIST_INCOMPLETE')
  }

  function auxiliary(id:string, step:TraceStepInput, signalStep:Partial<SignalStep> = {}) {
    const identity = resolve(id)
    if (!identity) return false
    options.store.persist({...identity,steps:[step],...scoreSignals([{...step,...signalStep}]),...(step.createdAt ? {createdAt:step.createdAt} : {})})
    return true
  }

  function external(row:Run, identity:Identity) {
    const id = `ext:${row.runId}`
    // External IDs have a separate cursor domain. One terminal snapshot, including its explicit
    // log availability, uses sentinel 0; the store retains it after trace deletion.
    if (options.store.getWatermark(id) >= 0) return
    let depth = identity.depth + 1
    let parentSessionId = identity.sessionId
    if (row.parentRunId) {
      const parent = options.getRun?.(row.parentRunId)
      if (!parent || parent.sessionId !== identity.sessionId || parent.runId === row.runId || parent.parentRunId) {
        issue('CAPTURE_RUN_LINEAGE_UNAVAILABLE',identity.sessionId)
        return
      }
      if (parent.runtime !== 'dsh-native') { depth++; parentSessionId = `ext:${parent.runId}` }
    }
    if (depth > 2) { issue('CAPTURE_RUN_LINEAGE_UNAVAILABLE',identity.sessionId); return }
    const terminalStatus = row.status === 'completed' ? 'ok' : row.status === 'interrupted' ? 'aborted' : 'error'
    const steps: TraceStepInput[] = []
    let logStatus: 'retained-segments'|'unavailable' = 'unavailable'
    try {
      const log = options.readRunLog?.(row.runId)
      if (log?.length) {
        for (const [i,e] of log.entries()) {
          steps.push({key:`run-log:${i}`,kind:'external_log',...(e.toolName ? {toolName:e.toolName} : {}),payload:externalPayload(row.runtime,e)})
        }
        // The source rotates old segments; there is no durable count attesting that this is every event.
        logStatus = 'retained-segments'
      }
    } catch {
      // The core reader can reject unsafe paths or malformed logs. Never pass its message into telemetry.
      logStatus = 'unavailable'
    }
    if (logStatus === 'unavailable') issue('CAPTURE_RUN_LOG_UNAVAILABLE',id)
    const tokensIn = number(row.tokensIn), tokensOut = number(row.tokensOut)
    steps.push({key:'run-terminal',kind:'external_run',status:terminalStatus,...(row.endedAt === null ? {} : {createdAt:row.endedAt}),
      usage:{...(tokensIn === undefined ? {} : {tokensIn}),...(tokensOut === undefined ? {} : {tokensOut})},
      payload:{status:row.status,tokensIn:row.tokensIn,tokensOut:row.tokensOut,logStatus}})
    options.store.persist({...identity,sessionId:id,presetId:row.agentId,agentRevision:row.agentRevision,runtime:row.runtime,parentSessionId,depth,createdAt:row.startedAt,lastHostSeq:0,steps})
  }

  function workspace(e:WorkspaceEvent, externalStart?:string) {
    const p = obj(e.payload)
    // Object/topic-only notifications deliberately do not attribute success or failure to the most recent session.
    const id = small(p.sessionId ?? (e.type === 'operation-transitioned' ? obj(p.payload).sessionId : undefined))
    if (!id || hidden(p)) return
    const identity = resolve(id)
    if (!identity) return
    const key = `workspace:${e.seq}`
    switch (e.type) {
      case 'agent-activity': {
        const runId = small(p.runId)
        const row = runId && options.getRun?.(runId)
        if (p.runtime === 'claude-code' || p.runtime === 'codex') {
          if (!closedRuns.has(String(p.status))) return
          if (!row || row.sessionId !== id || !closedRuns.has(row.status) || row.runtime === 'dsh-native') { issue('CAPTURE_RUN_UNAVAILABLE',id); return }
          if (policy().liveOnly && externalStart !== row.startedAt) return
          external(row,identity)
          return
        }
        auxiliary(id,{key,kind:'delegation',payload:{runId,status:small(p.status),activity:small(p.activity)}})
        return
      }
      case 'specialist-unreported': auxiliary(id,{key,kind:'delegation',status:'error',payload:{event:e.type}},{action:e.type}); return
      case 'specialist-report': auxiliary(id,{key,kind:'delegation',payload:{event:e.type,status:small(p.status),summary:small(p.summary)}}); return
      case 'operation-transitioned': auxiliary(id,{key,kind:p.kind === 'relay' ? 'relay' : 'delegation',payload:{event:e.type,status:small(p.status),opId:small(p.opId)}}); return
      default: auxiliary(id,{key,kind:'ui_signal',payload:{event:e.type,state:small(p.state)}},{action:e.type})
    }
  }

  async function step(work:Work) {
    if (!policy().enabled) { if (work.kind === 'interaction') work.done(false); return }
    switch (work.kind) {
      case 'host': await capture(work.session.id,work.session,work.through,work.start); break
      case 'workspace': workspace(work.event,work.externalStart); break
      case 'guard': {
        const e = work.event
        if (!blockedCodes.has(e.code)) break
        const createdAt = iso(e.at)
        auxiliary(e.sessionId,{kind:'guard_block',errorCode:e.code,status:e.code === 'TOOL_PERMISSION_RESTRICT' ? 'restricted' : 'denied',
          toolName:e.toolName,...(createdAt ? {createdAt} : {})})
        break
      }
      case 'interaction': {
        const e = work.event
        const createdAt = iso(e.at)
        const turn = number(e.turn)
        work.done(auxiliary(e.sessionId,{kind:'ui_signal',payload:{event:e.kind,tag:e.tag},...(turn === undefined ? {} : {turn}),
          ...(e.key ? {key:`interaction:${e.key}`} : {}),...(createdAt ? {createdAt} : {})},{action:e.kind}))
        break
      }
    }
  }
  const yieldTurn = () => new Promise<void>(resolve => setImmediate(resolve))
  function kick() {
    if (disposed || draining) return
    draining = (async () => {
      for (;;) {
        // Keep storage and history reads off the post-commit listener's call path.
        await yieldTurn()
        if (disposed) break
        const work = queue.shift()
        if (work) {
          const epoch = captureEpoch
          try { await step(work) } catch (error) {
            const id = work.kind === 'host' ? work.session.id : work.kind === 'workspace' ? small(obj(work.event.payload).sessionId) : work.event.sessionId
            if (work.kind === 'interaction') work.done(false)
            if (epoch === captureEpoch) issue(error instanceof CaptureIssue ? error.code : 'CAPTURE_WRITE_OR_READ_FAILED',id)
          }
          continue
        }
        const current = policy()
        if (!current.enabled || current.liveOnly) {
          recovery = undefined; runRecovery = undefined; recoveryRequested = false
          overflowReported = false
          break
        }
        if (recoveryRequested) {
          recoveryRequested = false
          try { recovery = options.listBindings?.()[Symbol.iterator]() } catch { issue('CAPTURE_BINDINGS_UNAVAILABLE') }
          if (!recovery) issue('CAPTURE_BINDINGS_UNAVAILABLE')
          try { runRecovery = options.listRuns?.()[Symbol.iterator]() } catch { issue('CAPTURE_RUN_LIST_UNAVAILABLE') }
          runsRemaining = 500
        }
        if (recovery) {
          const epoch = captureEpoch
          let binding: Binding | undefined
          try {
            const next = recovery.next()
            if (next.done) recovery = undefined
            else binding = next.value
            if (binding) await capture(binding.sessionId)
          } catch (error) {
            if (!binding) recovery = undefined
            if (epoch === captureEpoch) issue(error instanceof CaptureIssue ? error.code : 'CAPTURE_HISTORY_UNAVAILABLE',binding?.sessionId)
          }
          continue
        }
        if (runRecovery && runsRemaining > 0) {
          runsRemaining--
          let row: Run | undefined
          try {
            const next = runRecovery.next()
            if (next.done) runRecovery = undefined
            else row = next.value
            if (row?.sessionId && row.runtime !== 'dsh-native' && closedRuns.has(row.status)) {
              const identity = resolve(row.sessionId)
              if (identity) external(row,identity)
            }
          } catch {
            if (!row) runRecovery = undefined
            issue('CAPTURE_RUN_RECOVERY_FAILED',row?.sessionId ?? undefined)
          }
          continue
        }
        runRecovery = undefined
        overflowReported = false
        break
      }
    })().finally(() => {
      draining = undefined
      if (queue.length || recoveryRequested || recovery || runRecovery) kick()
    })
  }
  function enqueue(work:Work) {
    const current = policy()
    if (disposed || !current.enabled) { if (work.kind === 'interaction') work.done(false); return }
    if (work.kind === 'host' && !current.liveOnly) {
      const matching = queue.findIndex(item => item.kind === 'host' && item.session.id === work.session.id)
      if (matching >= 0) {
        const prior = queue[matching]
        if (prior?.kind === 'host' && prior.through < work.through) queue[matching] = work
        return
      }
    }
    if (queue.length >= maxQueue) {
      if (!overflowReported) { overflowReported = true; issue('CAPTURE_QUEUE_OVERFLOW') }
      // Only the initial baseline can retry dropped work from cold history.
      if (work.kind === 'host' && !current.liveOnly && options.history && options.listBindings) recoveryRequested = true
      if (work.kind === 'interaction') work.done(false)
      return
    }
    queue.push(work)
    kick()
  }
  return {
    host(session:HostSession,event:HostEvent) {
      const current = policy()
      if (disposed || !current.enabled || analyst(session.header?.agentPreset) ||
        (event.type !== 'turn/end' && !(current.liveOnly && event.type === 'turn/start'))) return
      // One indexed membership check keeps unrelated host sessions from exhausting the bounded queue.
      // Never read their snapshots; revalidate full scope in the drain before any persistence.
      try {
        const binding = options.getBinding(session.id)
        if (!binding || binding.sessionId !== session.id || binding.state === 'pending' || analyst(binding.presetId)) return
      } catch { issue('CAPTURE_BINDINGS_UNAVAILABLE',session.id); return }
      if (!current.liveOnly) {
        if (!forkCloser(event)) enqueue({kind:'host',session,through:event.seq})
        return
      }
      const seq = number(event.seq), turn = number(obj(event.data).turn)
      const inherited = number(session.inheritedEventCount)
      if (event.type === 'turn/start') {
        starts.delete(session.id)
        if (seq !== undefined && turn !== undefined && seq >= Math.max(inherited ?? 0, number(session.firstLiveSeq) ?? 0) &&
          (session.header?.isSeeded !== true || inherited !== undefined) && !hidden(obj(event)) && !hidden(obj(event.data)))
          remember(starts,session.id,{session,seq,turn,reasoning:options.capturesReasoning?.() === true})
        return
      }
      const start = starts.get(session.id)
      starts.delete(session.id)
      if (start?.session === session && start.turn === turn && seq !== undefined && seq > start.seq && !hidden(obj(event)) && !hidden(obj(event.data)) && !forkCloser(event))
        enqueue({kind:'host',session,through:seq,start})
    },
    workspace(event:WorkspaceEvent) {
      const current = policy()
      if (disposed || !current.enabled || !workspaceTypes.has(event.type)) return
      if (!current.liveOnly) { enqueue({kind:'workspace',event}); return }
      const p = obj(event.payload)
      const id = small(p.sessionId ?? (event.type === 'operation-transitioned' ? obj(p.payload).sessionId : undefined))
      if (!id || hidden(p)) return
      if (event.type === 'agent-activity' && (p.runtime === 'codex' || p.runtime === 'claude-code')) {
        const runId = small(p.runId), startedAt = small(p.startedAt)
        if (!runId || !startedAt) return
        if (p.status === 'pending') {
          // The durable RunStore publishes `pending` only on creation; a later running
          // notification alone could be a continuation of a run from the paused interval.
          try { if (resolve(id)) remember(externalStarts,runId,startedAt) } catch { issue('CAPTURE_BINDINGS_UNAVAILABLE',id) }
        } else if (closedRuns.has(String(p.status))) {
          const expected = externalStarts.get(runId)
          externalStarts.delete(runId)
          if (expected === startedAt) enqueue({kind:'workspace',event,externalStart:startedAt})
        }
        return
      }
      if (starts.has(id)) enqueue({kind:'workspace',event})
    },
    guard(event:InsightToolPolicyEvent) {
      if (blockedCodes.has(event.code) && (!policy().liveOnly || starts.has(event.sessionId))) enqueue({kind:'guard',event})
    },
    interaction(event:InsightInteraction) { return new Promise<boolean>(done => enqueue({kind:'interaction',event,done})) },
    recover() {
      const current = policy()
      if (!disposed && current.enabled && !current.liveOnly) { recoveryRequested = true; kick() }
    },
    invalidateCapture,
    async flush() { while (draining) await draining },
    async dispose() {
      disposed = true
      invalidateCapture()
      await draining
    },
  }
}
