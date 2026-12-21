import { createHash, randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import {
  INTAKE_FIELDS, INTAKE_PRESET, type IntakeDraft, type IntakeFragment, type IntakeModel,
  type IntakeReferences, type IntakeResult, type IntakeRoot, type IntakeRun, type IntakeRunInput,
  type IntakeSubmission, type IntakeValues, type ScientificQuestionNode, type SessionBinding,
  type SourceRecord, type SourceRef,
} from '@werden-science/dsh-contracts'
import { WorkspaceError, type Facts } from './facts.ts'
import type { TopicRecord } from './index.ts'

interface DraftState {
  draft: IntakeDraft
  topicRevision: number
  linkRevision: number
  questionRevision: number
  incompleteRevision: number
  rootChoice: boolean
  records: SourceRecord[]
}
export interface IntakePatch {
  expectedRevision: number
  values: IntakeValues
  records: SourceRecord[]
  excluded: string[]
  manualReset?: boolean
  rootId?: string | null
  rootRevision?: number
}
export interface IntakeCommit {
  requestId: string
  expectedRevision: number
  values: IntakeValues
  confirmQuestion: boolean
  startChat: boolean
  triggerObjectId?: string
}
interface Organize { requestId: string; expectedRevision: number; model: IntakeModel }
interface InternalBinding extends SessionBinding { intakeRunId: string }
const active = (stage: string) => ['queued','reading','organizing'].includes(stage)
const stable = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
function fail(code: string, message: string): never { throw new WorkspaceError(code, message) }
function text(value: unknown, max: number) {
  if (typeof value !== 'string' || value.length > max || value.includes('\0')) fail('DRAFT_INVALID', '问题卡字段无效或超长')
  return value.trim()
}
function valuesOf(input: IntakeValues): IntakeValues {
  return { title: text(input.title,120), coreQuestion: text(input.coreQuestion,2000), goal: text(input.goal,2000), subject: text(input.subject,2000) }
}
function checkVersion(actual: number, expected: number) {
  if (!Number.isSafeInteger(expected) || expected !== actual) fail('VERSION_CONFLICT','内容已更新，请重新核对')
}
function validRequest(key: string) {
  if (!/^[A-Za-z0-9:_-]{1,160}$/.test(key)) fail('DRAFT_INVALID', '操作编号无效')
}
function decode<T>(row: { doc?: unknown } | undefined): T | undefined {
  return row ? JSON.parse(String(row.doc)) as T : undefined
}
function mergeRecords(records: SourceRecord[]) {
  const unique = new Map<string, SourceRecord>()
  for (const row of records) {
    if (row.ref.ticket !== undefined || !row.ref.id || !row.ref.revision || !row.locator || !['session','folder'].includes(row.ref.kind)) fail('SOURCE_INVALID', '来源标识或版本无效')
    const prior = unique.get(row.ref.id)
    if (prior && (prior.ref.kind !== row.ref.kind || prior.ref.source !== row.ref.source)) fail('SOURCE_CHANGED', '来源身份发生变化')
    unique.set(row.ref.id, row)
  }
  if (unique.size > 100) fail('SOURCE_LIMIT', '每个课题最多关联 100 个来源')
  return [...unique.values()]
}

/** All mutations share the existing single-writer database. No material text goes into the public journal. */
export class TopicIntakeStore {
  static install(db: DatabaseSync) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS source_consent (singleton INTEGER PRIMARY KEY CHECK(singleton=1), enabled INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS source_catalog (id TEXT PRIMARY KEY, doc TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS source_link_versions (topic_id TEXT PRIMARY KEY REFERENCES topics(id), revision INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS topic_source_links (
        topic_id TEXT NOT NULL REFERENCES topics(id), source_id TEXT NOT NULL REFERENCES source_catalog(id), doc TEXT NOT NULL,
        PRIMARY KEY(topic_id, source_id));
      CREATE TABLE IF NOT EXISTS topic_intakes (id TEXT PRIMARY KEY, topic_id TEXT, stage TEXT NOT NULL, doc TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS intakes_by_topic ON topic_intakes(topic_id,stage);
      CREATE TABLE IF NOT EXISTS intake_runs (id TEXT PRIMARY KEY, intake_id TEXT NOT NULL REFERENCES topic_intakes(id),
        session_id TEXT NOT NULL UNIQUE REFERENCES session_bindings(id), stage TEXT NOT NULL, doc TEXT NOT NULL);
      CREATE UNIQUE INDEX IF NOT EXISTS intake_active_run ON intake_runs(intake_id) WHERE stage IN ('queued','reading','organizing');
      CREATE TABLE IF NOT EXISTS intake_receipts (request_id TEXT PRIMARY KEY, digest TEXT NOT NULL, doc TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS topic_question_roots (topic_id TEXT PRIMARY KEY REFERENCES topics(id), question_id TEXT UNIQUE NOT NULL REFERENCES question_nodes(id));
      CREATE TABLE IF NOT EXISTS topic_incomplete_cards (topic_id TEXT PRIMARY KEY REFERENCES topics(id), doc TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS root_card_revisions (topic_id TEXT NOT NULL REFERENCES topics(id), revision INTEGER NOT NULL, doc TEXT NOT NULL,
        PRIMARY KEY(topic_id, revision));
    `)
  }
  constructor(private readonly db: DatabaseSync, private readonly facts: Facts) {}

  consent() { return this.db.prepare('SELECT enabled FROM source_consent WHERE singleton=1').get()?.enabled === 1 }
  setConsent(enabled: boolean): string[] {
    return this.facts.transaction(() => {
      this.db.prepare('INSERT OR REPLACE INTO source_consent VALUES(1,?)').run(Number(enabled))
      const stopped: string[] = []
      if (!enabled) {
        for (const run of this.pending()) {
          if (this.state(run.intakeId).records.some(item => item.ref.kind === 'session')) {
            this.stop(run.id, 'cancelled', 'SOURCE_PERMISSION_REQUIRED'); stopped.push(run.id)
          }
        }
      }
      this.facts.appendEvent('source-consent', { enabled })
      return stopped
    })
  }
  private topic(id: string): TopicRecord {
    const topic = decode<TopicRecord>(this.db.prepare('SELECT doc FROM topics WHERE id=?').get(id))
    if (!topic || topic.archived || topic.phase === 'archived' || 'intakeDraftId' in topic) fail('TOPIC_NOT_FOUND', '课题不存在或已归档')
    return topic
  }
  private records(id: string): SourceRecord[] {
    return this.db.prepare('SELECT doc FROM topic_source_links WHERE topic_id=? ORDER BY rowid').all(id).map(row => decode<SourceRecord>(row)!)
  }
  private linkRevision(id: string) {
    return Number(this.db.prepare('SELECT revision FROM source_link_versions WHERE topic_id=?').get(id)?.revision ?? 0)
  }
  /** Private record for the provider, not authorization. Callers must separately verify links/selection. */
  record(id: string): SourceRecord | undefined {
    return decode<SourceRecord>(this.db.prepare('SELECT doc FROM source_catalog WHERE id=?').get(id))
  }
  /** Check the exact host-issued snapshot, including file identity; a catalog ID is not a grant. */
  contains(record: SourceRecord): boolean {
    const exact = (row:SourceRecord) => row.ref.id===record.ref.id && row.ref.kind===record.ref.kind &&
      row.ref.source===record.ref.source && row.ref.revision===record.ref.revision && row.locator===record.locator
    if (record.ref.kind === 'session' && !this.consent()) return false
    for (const row of this.db.prepare('SELECT topic_id,doc FROM topic_source_links WHERE source_id=?').iterate(record.ref.id)) {
      if (this.facts.activeScope(String(row.topic_id),null) && exact(decode<SourceRecord>(row)!)) return true
    }
    for (const row of this.db.prepare("SELECT doc FROM topic_intakes WHERE stage NOT IN ('committed','discarded','stale')").iterate()) {
      const state=decode<DraftState>(row)!
      if (!state.records.some(exact)) continue
      try { this.checkScope(state); return true } catch (error) { if (!(error instanceof WorkspaceError)) throw error }
    }
    return false
  }
  links(topicId: string): {items:SourceRef[]; revision:number} {
    this.topic(topicId)
    return { items: this.records(topicId).map(row => row.ref), revision: this.linkRevision(topicId) }
  }
  private writeLinks(topicId: string, records: SourceRecord[], expected: number) {
    checkVersion(this.linkRevision(topicId),expected)
    const unique = mergeRecords(records)
    const previous = this.records(topicId)
    if (stable(previous) === stable(unique)) return []
    const stopped: string[] = []
    for (const run of this.pending()) {
      if (run.topicId !== topicId) continue
      this.stop(run.id, 'stale', 'SOURCE_CHANGED'); stopped.push(run.id)
    }
    this.db.prepare('DELETE FROM topic_source_links WHERE topic_id=?').run(topicId)
    for (const row of unique) {
      const doc = JSON.stringify(row)
      this.db.prepare('INSERT INTO source_catalog VALUES(?,?) ON CONFLICT(id) DO UPDATE SET doc=excluded.doc').run(row.ref.id,doc)
      this.db.prepare('INSERT INTO topic_source_links VALUES(?,?,?)').run(topicId,row.ref.id,doc)
    }
    this.db.exec('DELETE FROM source_catalog WHERE NOT EXISTS (SELECT 1 FROM topic_source_links WHERE source_id=source_catalog.id)')
    this.db.prepare('INSERT OR REPLACE INTO source_link_versions VALUES(?,?)').run(topicId,expected+1)
    this.facts.appendEvent('topic-sources-updated',{topicId,revision:expected+1})
    return stopped
  }
  replaceLinks(topicId: string, expectedRevision: number, records: SourceRecord[]): string[] {
    return this.facts.transaction(() => {
      this.topic(topicId)
      const previous = this.records(topicId)
      if (!this.consent() && records.some(row => row.ref.kind === 'session' && !previous.some(old => stable(old) === stable(row)))) {
        fail('SOURCE_PERMISSION_REQUIRED', '未允许读取本机历史')
      }
      return this.writeLinks(topicId,records,expectedRevision)
    })
  }
  /** Host-only selection for retaining existing references without granting a new read. */
  retained(scope: 'draft'|'topic', id: string): SourceRecord[] {
    let rows: SourceRecord[]
    if (scope === 'topic') {
      this.topic(id)
      rows = this.records(id)
    } else {
      const state = this.state(id)
      this.checkScope(state)
      if (['discarded','committed'].includes(state.draft.stage)) fail('INTAKE_STALE','草稿已结束')
      rows = state.records
    }
    return rows
  }
  authorizePreview(scope: 'draft'|'topic', id: string, sourceId: string): SourceRecord {
    const row = this.retained(scope,id).find(entry => entry.ref.id === sourceId)
    if (!row) fail('SOURCE_NOT_FOUND','此来源未在当前范围内')
    if (row.ref.kind === 'session' && !this.consent()) fail('SOURCE_PERMISSION_REQUIRED','未允许读取本机历史')
    return row
  }
  private state(id: string): DraftState {
    const state = decode<DraftState>(this.db.prepare('SELECT doc FROM topic_intakes WHERE id=?').get(id))
    if (!state || !state.draft || state.draft.stage === 'discarded') fail('INTAKE_NOT_FOUND','导入草稿不存在')
    return state
  }
  private checkScope(state: DraftState) {
    const {topicId, isNew} = state.draft
    if (!topicId || isNew) return
    const topic = this.topic(topicId)
    checkVersion(topic.revision ?? 0,state.topicRevision)
    checkVersion(this.linkRevision(topicId),state.linkRevision)
    checkVersion(this.incomplete(topicId)?.revision ?? 0,state.incompleteRevision)
    if (state.draft.rootId) {
      const q = this.facts.questionCanvas.getQuestion(state.draft.rootId)
      if (!q || q.topicId !== topicId) fail('QUESTION_NOT_FOUND','未找到本课题问题')
      checkVersion(q.revision ?? 0,state.questionRevision)
    }
  }
  private edit(id:string, expected:number): DraftState {
    const state = this.state(id)
    checkVersion(state.draft.revision,expected)
    if (active(state.draft.stage) || state.draft.stage === 'committed') fail('INTAKE_STALE','请先停止整理或重新打开课题')
    this.checkScope(state)
    return state
  }
  private put(state: DraftState) {
    const d = state.draft
    d.revision++
    d.updatedAt = Date.now()
    this.db.prepare(`INSERT INTO topic_intakes VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET
      topic_id=excluded.topic_id,stage=excluded.stage,doc=excluded.doc`).run(d.id,d.topicId,d.stage,JSON.stringify(state))
    this.facts.appendEvent('intake-updated',{intakeId:d.id, topicId:d.topicId, revision:d.revision, stage:d.stage,runId:d.run?.id ?? null})
    return d
  }
  draft(id: string): IntakeDraft { return this.state(id).draft }
  private incomplete(topicId: string) {
    return decode<{revision:number; values:IntakeValues; refs:IntakeReferences}>(
      this.db.prepare('SELECT doc FROM topic_incomplete_cards WHERE topic_id=?').get(topicId),
    )
  }
  create(input: {topicId?:string; title?:string}): IntakeDraft {
    return this.facts.transaction(() => {
      const topic = input.topicId === undefined ? undefined : this.topic(input.topicId)
      const root = topic ? this.root(topic.id) : null
      const incomplete = topic && !root ? this.incomplete(topic.id) : null
      const records = topic ? this.records(topic.id) : []
      const draft: IntakeDraft = {
        id:randomUUID(), topicId:topic?.id ?? null, isNew:!topic, stage:'editing', revision:0, updatedAt:Date.now(),
        values:root?.values ?? {coreQuestion:'',goal:'',subject:'', ...incomplete?.values, title:topic?.title ?? text(input.title ?? '',120)},
        sources:records.map(row=>row.ref), excluded:[], refs:root?.refs ?? incomplete?.refs ?? {}, run:null, rootId:root?.id ?? null,
      }
      return this.put({draft,records,topicRevision:topic?.revision ?? 0, linkRevision:topic ? this.linkRevision(topic.id) : 0,
        questionRevision:root?.revision ?? 0,incompleteRevision:incomplete?.revision ?? 0,rootChoice:!!root})
    })
  }
  patch(id:string,input:IntakePatch): IntakeDraft {
    return this.facts.transaction(() => {
      const state = this.edit(id,input.expectedRevision)
      const d = state.draft
      const records = mergeRecords(input.records)
      const excluded = [...new Set(input.excluded.map(key => text(key,256)))]
      if (excluded.length > 2000) fail('SOURCE_LIMIT','排除项过多')
      if (!this.consent() && records.some(item => item.ref.kind === 'session' && !state.records.some(old=>stable(old)===stable(item)))) {
        fail('SOURCE_PERMISSION_REQUIRED','未允许读取本机历史')
      }
      if (input.rootId !== undefined) {
        const bound = d.topicId && !d.isNew ? this.rootId(d.topicId) : null
        if (bound && bound !== input.rootId) fail('QUESTION_SCOPE','不能替换已确认的根问题')
        const q = input.rootId ? this.facts.questionCanvas.getQuestion(input.rootId) : null
        if (input.rootId !== null && (!q || !d.topicId || q.topicId !== d.topicId)) fail('QUESTION_SCOPE','请选择本课题内的已有问题')
        if (q && input.rootRevision !== undefined) checkVersion(q.revision ?? 0,input.rootRevision)
        d.rootId = input.rootId
        state.rootChoice = true
        state.questionRevision = q?.revision ?? 0
      }
      const values = valuesOf(input.values)
      if (input.manualReset) {
        // edit() already rejected active runs. Abandon only this draft's suggestions, not
        // the topic's approved links, root, or immutable run receipts.
        if (records.length || excluded.length) fail('DRAFT_INVALID','改为手填时请清空本轮选材')
        d.stage='editing'
        d.run=null
        delete d.suggestions
        d.refs={}
      } else if (stable(records) !== stable(state.records) || stable(excluded) !== stable(d.excluded)) {
        if (d.suggestions) d.stage='stale'
        delete d.suggestions
        d.refs = {}
      }
      state.records=records
      d.sources=records.map(row=>row.ref)
      d.values=values
      d.excluded=excluded
      return this.put(state)
    })
  }
  overview() {
    const graph = this.facts.topicObjectSnapshot()
    const counts = new Map<string,number>()
    for (const b of this.facts.listBindings()) {
      if (!b.state || b.state==='active') counts.set(b.topicId,(counts.get(b.topicId) ?? 0)+1)
    }
    const objects = new Map<string,number>()
    for (const o of graph.objects) for (const p of o.placements) objects.set(p.topicId,(objects.get(p.topicId) ?? 0)+1)
    const topics = graph.topics.map(t => {
      const id = this.rootId(t.id)
      const q = id ? this.facts.questionCanvas.getQuestion(id) : undefined
      return { id:t.id,title:t.title,updatedAt:t.updatedAt,summary:t.summary,sessionCount:counts.get(t.id) ?? 0,
        objectCount:objects.get(t.id) ?? 0, question:q?.versions.find(v=>v.version===q.currentVersion)?.what ?? '',
        folderNames:this.records(t.id).filter(row=>row.ref.kind==='folder').map(row=>row.ref.title) }
    })
    const drafts = this.db.prepare("SELECT doc FROM topic_intakes WHERE stage NOT IN ('discarded','committed') ORDER BY rowid DESC").all()
      .map(row => decode<DraftState>(row)!.draft).filter(d=>d.stage !== 'editing' || d.revision > 1)
    return { topics, drafts }
  }

  private receipt<T>(key: string, digest: string): T | undefined {
    validRequest(key)
    const row = this.db.prepare('SELECT digest,doc FROM intake_receipts WHERE request_id=?').get(key)
    if (row && digest !== row.digest) fail('IDEMPOTENCY_CONFLICT','同一请求不能用于不同内容')
    return decode<T>(row)
  }
  private saveReceipt(key:string,digest:string,result:unknown) {
    this.db.prepare('INSERT INTO intake_receipts VALUES(?,?,?)').run(key,digest,JSON.stringify(result))
  }
  organize(id:string, input:Organize): IntakeDraft {
    return this.facts.transaction(() => {
      const model = {provider:text(input.model.provider,256), model:text(input.model.model,256)}
      const digest = stable(['organize',id,input.expectedRevision,model])
      const old = this.receipt<{runId:string}>(input.requestId,digest)
      if (old) {
        const saved = this.draft(id)
        if (saved.run?.id !== old.runId) fail('INTAKE_STALE','旧的整理请求已被新一轮取代')
        return saved
      }
      const state = this.edit(id,input.expectedRevision)
      const d = state.draft
      if (!model.provider || !model.model) fail('MODEL_UNAVAILABLE','未选择模型')
      if (!d.values.title || !d.sources.some(s=>s.readable)) fail('DRAFT_INVALID','请填写课题名并选择可读来源')
      if (!this.consent() && d.sources.some(s=>s.kind==='session')) fail('SOURCE_PERMISSION_REQUIRED','本机历史读取许可已撤销')
      const agent = this.facts.agents.get(INTAKE_PRESET)
      if (!agent || agent.kind !== 'builtin' || agent.runtime !== 'dsh-native' || agent.archived || agent.isModified) {
        fail('AGENT_UNAVAILABLE','整理身份未就绪')
      }
      const now = Date.now()
      if (d.topicId === null) {
        const topicId = randomUUID()
        // A durable FK target, intentionally absent from all public graphs until confirmation.
        const draftTopic = { id:topicId, slug:`topic-${topicId}`, title:d.values.title, phase:'ideating',
          updatedAt:now, revision:0, intakeDraftId:d.id }
        this.db.prepare('INSERT INTO topics VALUES(?,?,?)').run(topicId,draftTopic.slug,JSON.stringify(draftTopic))
        d.topicId=topicId
      }
      const run: IntakeRun = { id:randomUUID(), intakeId:id, topicId:d.topicId, sessionId:randomUUID(), model,
        stage:'queued',revision:1,createdAt:now,reason:null,count:0,skipped:0,degraded:false }
      const binding: InternalBinding = { sessionId:run.sessionId,topicId:run.topicId,presetId:INTAKE_PRESET,
        title:'课题整理',runtime:'dsh-native',agentRevision:agent.revision,state:'pending',intakeRunId:run.id }
      this.db.prepare('INSERT INTO session_bindings VALUES(?,?,?,NULL,?)').run(run.sessionId,run.topicId,INTAKE_PRESET,JSON.stringify(binding))
      this.db.prepare('INSERT INTO intake_runs VALUES(?,?,?,?,?)').run(run.id,id,run.sessionId,run.stage,JSON.stringify(run))
      this.saveReceipt(input.requestId,digest,{runId:run.id})
      delete d.suggestions
      d.refs={}
      d.run=run
      d.stage='queued'
      return this.put(state)
    })
  }
  isInternal(sessionId:string):boolean {
    return !!this.db.prepare('SELECT 1 FROM intake_runs WHERE session_id=?').get(sessionId)
  }
  binding(sessionId:string): SessionBinding | undefined {
    const row = this.db.prepare(`SELECT s.doc FROM session_bindings s JOIN intake_runs r ON s.id=r.session_id
      WHERE s.id=? AND r.stage IN ('queued','reading','organizing') AND s.preset_id=?`).get(sessionId,INTAKE_PRESET)
    const binding = decode<InternalBinding>(row)
    if (!binding || binding.state === 'archived' || binding.presetId !== INTAKE_PRESET || !binding.intakeRunId) return
    const run = this.run(binding.intakeRunId)
    if (run.sessionId !== sessionId || run.topicId !== binding.topicId || !this.input(run.id)) return
    return binding
  }
  activate(sessionId:string): void {
    this.facts.transaction(() => {
      const b = this.binding(sessionId)
      if (!b) fail('SESSION_SCOPE','整理会话已失效')
      this.db.prepare('UPDATE session_bindings SET doc=? WHERE id=?').run(JSON.stringify({...b,state:'active'}),sessionId)
    })
  }
  pending(): IntakeRun[] {
    return this.db.prepare("SELECT doc FROM intake_runs WHERE stage IN ('queued','reading','organizing') ORDER BY rowid").all().map(row=>decode<IntakeRun>(row)!)
  }
  run(id: string): IntakeRun {
    return decode<IntakeRun>(this.db.prepare('SELECT doc FROM intake_runs WHERE id=?').get(id)) ?? fail('INTAKE_NOT_FOUND','未找到本次整理')
  }
  input(runId:string): IntakeRunInput | undefined {
    const run = decode<IntakeRun>(this.db.prepare('SELECT doc FROM intake_runs WHERE id=?').get(runId))
    if (!run || !active(run.stage)) return
    const state = this.state(run.intakeId)
    if (state.draft.run?.id !== runId || state.draft.topicId !== run.topicId || state.draft.stage !== run.stage) return
    if (!this.consent() && state.records.some(r=>r.ref.kind==='session')) return
    try { this.checkScope(state) } catch (error) {
      if (error instanceof WorkspaceError) return
      throw error
    }
    return {run, sources:state.records, excluded:state.draft.excluded, title:state.draft.values.title}
  }
  private updateRun(run:IntakeRun, state:DraftState): IntakeDraft {
    if (state.draft.run?.id !== run.id) fail('INTAKE_STALE','已启动新一轮整理')
    run.revision++
    this.db.prepare('UPDATE intake_runs SET stage=?,doc=? WHERE id=?').run(run.stage,JSON.stringify(run),run.id)
    if (!active(run.stage)) {
      this.db.prepare(`UPDATE session_bindings SET doc=json_set(doc,'$.state','archived') WHERE id=? AND preset_id=?`).run(run.sessionId,INTAKE_PRESET)
    }
    state.draft.stage=run.stage
    state.draft.run=run
    return this.put(state)
  }
  progress(id:string,stage:'reading'|'organizing',count=0,skipped=0,reason?:string) {
    this.facts.transaction(() => {
      const current = this.input(id)
      if (!current || (current.run.stage==='organizing' && stage==='reading')) fail('INTAKE_STALE','请求已停止或过期')
      const run = current.run
      const code = reason && /^[A-Z][A-Z0-9_]{0,79}$/.test(reason) ? reason : null
      Object.assign(run,{stage,count,skipped,reason:code,degraded:skipped>0 || !!code})
      this.updateRun(run,this.state(run.intakeId))
    })
  }
  private stop(id:string,stage:'failed'|'cancelled'|'stale'|'blocked',reason:string) {
    const run = this.run(id)
    const state = this.state(run.intakeId)
    if (!active(run.stage)) return state.draft
    run.stage=stage
    run.reason=/^[A-Z][A-Z0-9_]{0,79}$/.test(reason) ? reason : 'INTAKE_FAILED'
    run.degraded=true
    return this.updateRun(run,state)
  }
  fail(id:string,reason:string) {
    this.facts.transaction(() => {
      if (active(this.run(id).stage)) this.stop(id,reason==='MODEL_UNAVAILABLE' || reason==='PLUGIN_ABSENT' ? 'blocked':'failed',reason)
    })
  }
  cancel(id:string): IntakeDraft { return this.facts.transaction(() => this.stop(id,'cancelled','CANCELLED')) }
  submit(id:string, submission:IntakeSubmission, fragments:readonly IntakeFragment[]) {
    this.facts.transaction(() => {
      const input = this.input(id)
      if (!input || input.run.stage !== 'organizing' || this.binding(input.run.sessionId)?.state !== 'active') {
        fail('INTAKE_STALE','本轮整理已过期或尚未开始')
      }
      const state = this.state(input.run.intakeId)
      const suggestions = valuesOf({...submission.values,title:state.draft.values.title})
      const available = new Map(fragments.map(fragment=>[fragment.id,fragment]))
      if (!fragments.length || available.size!==fragments.length) fail('SOURCE_INVALID','没有可核验的来源片段')
      const refs: IntakeReferences = {}
      for (const key of INTAKE_FIELDS) {
        if (key==='title' || !suggestions[key]) continue
        const ids = submission.refs[key]
        if (!Array.isArray(ids) || ids.length===0 || ids.length>8) fail('SOURCE_INVALID','自动填写的字段需要指向已读原文')
        refs[key]=[...new Set(ids)].map(fragmentId => {
          const f = available.get(fragmentId)
          const record = input.sources.find(entry=>entry.ref.id===f?.sourceId)
          if (!f || !record?.ref.readable || !f.revision || !f.text.trim() || (f.fileId && input.excluded.includes(f.fileId))) {
            fail('SOURCE_INVALID','引用不在本次已读范围内')
          }
          // Whitelist only locators: never serialize the text or tool-specific extras here.
          return {id:f.id, sourceId:f.sourceId, revision:f.revision, label:f.label,
            ...(f.fileId ? {fileId:f.fileId}:{}), ...(f.page!==undefined ? {page:f.page}:{}),
            ...(f.turnId ? {turnId:f.turnId}:{}), ...(f.line!==undefined ? {line:f.line}:{}), ...(f.role ? {role:f.role}:{})}
        })
      }
      const unexamined = Math.max(0,input.run.count - available.size)
      input.run.skipped += unexamined
      input.run.count = available.size
      if (unexamined) {
        input.run.degraded = true
        input.run.reason ??= 'INTAKE_PARTIAL'
      }
      state.draft.refs=refs
      state.draft.suggestions=suggestions
      input.run.stage='review'
      this.updateRun(input.run,state)
    })
  }
  discard(id:string,expectedRevision:number): string|null {
    return this.facts.transaction(() => {
      const state = this.state(id)
      const d = state.draft
      checkVersion(d.revision,expectedRevision)
      if (d.stage==='committed') fail('INTAKE_STALE','不能删除已提交的导入')
      const runId = d.run && active(d.stage) ? d.run.id : null
      if (runId) this.stop(runId,'cancelled','CANCELLED')
      if (d.topicId && d.isNew) {
        this.db.prepare(`UPDATE topics SET doc=json_set(doc,'$.archived',1,'$.phase','archived','$.title','')
          WHERE id=? AND json_extract(doc,'$.intakeDraftId')=?`).run(d.topicId,id)
      }
      this.db.prepare("UPDATE topic_intakes SET stage='discarded',doc='{}' WHERE id=?").run(id)
      this.facts.appendEvent('intake-updated',{intakeId:id,topicId:d.topicId,stage:'discarded'})
      return runId
    })
  }
  revokeTopic(topicId:string) {
    for (const run of this.pending()) if (run.topicId===topicId) this.stop(run.id,'cancelled','TOPIC_ARCHIVED')
    this.db.prepare("UPDATE topic_intakes SET stage='discarded',doc='{}' WHERE topic_id=? AND stage!='committed'").run(topicId)
  }

  private rootId(topicId:string) {
    const row = this.db.prepare('SELECT question_id FROM topic_question_roots WHERE topic_id=?').get(topicId)
    return row ? String(row.question_id) : null
  }
  private card(topic:TopicRecord,q:ScientificQuestionNode):IntakeValues {
    if (q.topicId!==topic.id) fail('QUESTION_SCOPE','根问题与当前课题不符')
    const head = q.versions.find(v=>v.version===q.currentVersion)
    if (!head) fail('QUESTION_INVALID','问题版本不存在')
    return {title:topic.title,coreQuestion:head.what,goal:head.researchGoal ?? '',subject:head.researchSubject ?? ''}
  }
  root(topicId:string):IntakeRoot|null {
    const id = this.rootId(topicId)
    if (!id) return null
    const topic = this.topic(topicId)
    const question = this.facts.questionCanvas.getQuestion(id)
    if (!question) fail('QUESTION_NOT_FOUND','未找到根问题')
    const values = this.card(topic,question)
    const history = this.db.prepare('SELECT doc FROM root_card_revisions WHERE topic_id=? ORDER BY revision DESC').all(topicId)
      .map(row=>decode<IntakeRoot['history'][number]>(row)!)
    const refs: IntakeReferences = {}
    const latest = history[0]
    for (const field of INTAKE_FIELDS) {
      if (latest && latest.values[field]===values[field] && latest.refs[field]) refs[field]=latest.refs[field]
    }
    return {id,topicId,revision:question.revision ?? 0,version:question.currentVersion,values,refs,history}
  }
  rootInfo(topicId:string) {
    const topic = this.topic(topicId)
    const candidates = this.facts.questionCanvas.snapshot(topicId).questions.map(q=>({id:q.id,title:q.title,values:this.card(topic,q),revision:q.revision ?? 0}))
    const objects = this.facts.topicObjectSnapshot(topicId).objects.map(o=>({id:o.objectId,title:o.title}))
    return {root:this.root(topicId),candidates,objects}
  }
  private confirm(topic:TopicRecord, state:DraftState, values:IntakeValues, triggerObjectId?:string) {
    const d = state.draft
    const bound = this.rootId(topic.id)
    if (bound && bound!==d.rootId) fail('VERSION_CONFLICT','已有根问题，请重新核对')
    const graph = this.facts.questionCanvas.snapshot(topic.id)
    if (!state.rootChoice && graph.questions.length) fail('QUESTION_CHOICE_REQUIRED','请先指定根问题或选择明确新建')
    const prior = d.rootId ? this.facts.questionCanvas.getQuestion(d.rootId) : undefined
    if (d.rootId && prior?.topicId!==topic.id) fail('QUESTION_SCOPE','问题与目标课题不符')
    if (prior) checkVersion(prior.revision ?? 0,state.questionRevision)
    const current = prior?.versions.find(v=>v.version===prior.currentVersion)
    const change = {
      title:values.coreQuestion.slice(0,120),what:values.coreQuestion,
      why:current?.why ?? '',how:current?.how ?? '',progress:current?.progress ?? '',
      researchGoal:values.goal,researchSubject:values.subject,
    }
    let question: ScientificQuestionNode
    const protectedQuestion = prior && (prior.currentVersion > 1 || graph.objectLinks.some(link=>link.questionId===prior.id))
    if (prior && current?.what!==values.coreQuestion && (protectedQuestion || triggerObjectId)) {
      const object = this.facts.topicObjectSnapshot(topic.id).objects.find(o=>o.objectId===triggerObjectId && o.state==='active')
      if (!object) fail('QUESTION_TRIGGER_REQUIRED','此问题已有科学证据，修改核心问题需选择本课题中的触发对象')
      question = this.facts.questionCanvas.reviseQuestionVersion({...change,questionId:prior.id,
        triggeredBy:[{objectId:object.objectId,objectTitle:object.title,objectKind:object.kind}]})
    } else {
      const codes = new Set(graph.questions.map(q=>q.code.toLowerCase()))
      let code='Q0'
      for (let n=1;codes.has(code.toLowerCase());n++) code=`Q0-${n}`
      question=this.facts.questionCanvas.upsertQuestion({...change,topicId:topic.id,id:prior?.id,
        code:prior?.code ?? code, focusTier:prior?.focusTier ?? 'horizon',shelvedReason:prior?.shelvedReason,
        ...(prior && current?.what===values.coreQuestion ? {title:prior.title}:{})})
    }
    if (!bound) this.db.prepare('INSERT INTO topic_question_roots VALUES(?,?)').run(topic.id,question.id)
    const refs:IntakeReferences = {}
    const previous=this.root(topic.id)?.history[0] ?? this.incomplete(topic.id)
    for (const key of INTAKE_FIELDS) {
      if (d.suggestions?.[key]===values[key] && d.refs[key]) refs[key]=d.refs[key]
      else if (previous?.values[key]===values[key] && previous.refs[key]) refs[key]=previous.refs[key]
    }
    const entry = {revision:question.revision ?? 1,version:question.currentVersion,values,refs,at:Date.now()}
    this.db.prepare('INSERT INTO root_card_revisions VALUES(?,?,?)').run(topic.id,entry.revision,JSON.stringify(entry))
    this.db.prepare('DELETE FROM topic_incomplete_cards WHERE topic_id=?').run(topic.id)
    return question.id
  }
  private commitDigest(id:string,input:IntakeCommit) {
    return stable(['commit',id,input.expectedRevision,valuesOf(input.values),input.confirmQuestion,input.startChat,input.triggerObjectId ?? null])
  }
  receiptFor(id:string,input:IntakeCommit): IntakeResult | undefined {
    const prior=this.receipt<IntakeResult>(input.requestId,this.commitDigest(id,input))
    if (!prior) return undefined
    this.topic(prior.topicId)
    return {...prior,sessionReady:!prior.sessionId || this.facts.getBinding(prior.sessionId)?.state==='active'}
  }
  commit(id:string,input:IntakeCommit): IntakeResult {
    return this.facts.transaction(() => {
      const values=valuesOf(input.values)
      const digest=this.commitDigest(id,input)
      const prior=this.receiptFor(id,input)
      if (prior) return prior
      const state=this.edit(id,input.expectedRevision)
      const d=state.draft
      if (!values.title) fail('DRAFT_INVALID','请填写课题名')
      if (input.confirmQuestion && d.stage==='stale') fail('INTAKE_STALE','来源已变化，请重新整理或仅保存关联')
      if (!this.consent() && d.sources.some(row=>row.kind==='session') && (d.isNew || input.confirmQuestion ||
        d.sources.some(row=>row.kind==='session' && !this.records(d.topicId!).some(r=>r.ref.id===row.id)))) {
        fail('SOURCE_PERMISSION_REQUIRED','本机历史读取许可已撤销，请重新授权或移除未使用的来源')
      }
      const topicId = d.topicId ?? randomUUID()
      const now=Date.now()
      let topic:TopicRecord
      if (d.isNew) {
        if (d.topicId) {
          const published = this.db.prepare(`UPDATE topics SET doc=json_remove(doc,'$.intakeDraftId') WHERE id=?
            AND json_extract(doc,'$.intakeDraftId')=? AND coalesce(json_extract(doc,'$.archived'),0)=0`).run(topicId,id)
          if (published.changes!==1) fail('INTAKE_STALE','草稿课题已结束')
        }
        topic=this.facts.upsertTopic({id:topicId,slug:`topic-${topicId}`,title:values.title,phase:'ideating',updatedAt:now},0)
      } else {
        topic=this.topic(topicId)
        if (values.title!==topic.title && input.confirmQuestion) {
          topic=this.facts.upsertTopic({...topic,title:values.title,updatedAt:now},state.topicRevision)
        }
      }
      this.writeLinks(topicId,[...this.records(topicId), ...state.records],state.linkRevision)
      const rootId = input.confirmQuestion && values.coreQuestion
        ? this.confirm(topic,state,values,input.triggerObjectId) : this.rootId(topicId)
      if (input.confirmQuestion && !values.coreQuestion) {
        if (rootId || d.rootId) fail('QUESTION_INVALID','不能用空白问题替换已有根问题')
        // Preserve partially completed cards without making a question or a placeholder node.
        const previous=this.incomplete(topicId)
        const refs:IntakeReferences={}
        for (const key of ['goal','subject'] as const) {
          if (values[key] && d.suggestions?.[key]===values[key] && d.refs[key]) refs[key]=d.refs[key]
          else if (previous?.values[key]===values[key] && previous.refs[key]) refs[key]=previous.refs[key]
        }
        this.db.prepare('INSERT OR REPLACE INTO topic_incomplete_cards VALUES(?,?)').run(topicId,
          JSON.stringify({values,refs,revision:state.incompleteRevision+1}))
      }
      const sessionId = input.startChat && d.isNew ? randomUUID() : null
      if (sessionId) {
        this.facts.bindSession({sessionId,topicId,presetId:'werden-supervisor',title:values.title,state:'pending'})
      }
      const result:IntakeResult={topicId,rootId,sessionId,sessionReady:!sessionId,reason:null}
      this.saveReceipt(input.requestId,digest,result)
      d.topicId=topicId
      d.rootId=rootId
      d.stage='committed'
      d.values=values
      state.records=[]
      delete d.suggestions
      this.put(state)
      return result
    })
  }
}
