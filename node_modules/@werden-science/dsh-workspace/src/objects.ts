import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { closeSync, constants, fstatSync, openSync, readSync, realpathSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { HarnessError } from '@deepseek-ai/dsh-error'

import { WERDEN_OBJECT_KINDS, deriveBodyFromDoc, isStructuredObjectKind, type CriteriaBlocker, type StructuredObjectKind, type ObjectKind, type ObjectProvenance, type ObjectStaleReason, type UpstreamStaleOptions } from '@werden-science/dsh-contracts'
import type { ContinuityVersionRef, ManuscriptDocument, ObjectDetail, ObjectDetailAction, ObjectDetailStage, ObjectDetailWriteResult, ObjectPreviewRequest } from '@werden-science/dsh-contracts'
import { frozenObjectRefs, frozenObjectSource } from './object-continuity.ts'
import { objectFile, objectFileOptions, objectFiles, plain, safeRelPath, type ObjectFilesOptions } from './object-paths.ts'
import { detailPlacement, projectDetail, canRestoreDetail, type ObjectDetailScope } from './object-detail.ts'
import { ReportSources, validateReportSnapshot } from './report-sources.ts'
import { assertWritableFile, preservesInputBaseline, safeDatasetBody, verifyDecisionChange } from './object-detail-protection.ts'
import { detailBytes, detailText } from './object-detail-files.ts'
import { checkedStamp, recoverManuscript, stageManuscript, type DecisionStamp, type ManuscriptEdit, type VerifyWrite } from './object-detail-manuscript.ts'

type StudioScope = { topicId: string; signal?: AbortSignal }
function objectCopyOptions(source: string, opts?: ObjectFilesOptions): { recursive: true; filter?: (src: string) => boolean } {
  if (!opts?.ignoreTopLevelDirs?.length) return { recursive: true }
  const ignored = new Set(opts.ignoreTopLevelDirs)
  return {
    recursive: true,
    filter: (src: string) => {
      const rel = relative(source, src)
      if (!rel) return true
      const top = rel.split(/[\\/]/, 1)[0]
      return !top || !ignored.has(top)
    },
  }
}
export { WERDEN_OBJECT_KINDS, type ObjectKind } from '@werden-science/dsh-contracts'
export type ObjectWriteGuard = VerifyWrite & { readonly allowTableValues?: true }
export interface ObjectBatchWriteEntry {
  readonly folder: 'draft' | 'assets'
  readonly name: string
  readonly content: string | Uint8Array
  readonly expectedKind?: StructuredObjectKind
}

export interface Shell {
  id: string
  kind: ObjectKind
  draftRevision: number
  currentVersion: number
  status: 'active' | 'archived'
  body: Record<string, unknown>
  inputs?: Record<string, InputStamp>
  versionBodies?: Record<number, Record<string, unknown>>
  versionInputs?: Record<number, Record<string, InputStamp>>
  provenance?: ObjectProvenance
  versionProvenance?: Record<number, ObjectProvenance>
  decision?: DecisionStamp
}

import { readDeliverableContent } from './deliverable-content.ts'
function reject(code:string,msg:string):never {throw new HarnessError(msg,code)}
export interface InputStamp { objectId: string; version: number; revision: number; docHash?: string }
export type StaleReason = ObjectStaleReason
function parseDocument(kind: StructuredObjectKind, bytes: string | Uint8Array) {
  let doc: unknown
  try { doc = JSON.parse(typeof bytes === 'string' ? bytes : new TextDecoder('utf-8', {fatal: true}).decode(bytes)) }
  catch (cause) { throw new HarnessError('结构化对象文档不是有效的 UTF-8 JSON', 'INVALID_OBJECT_DOCUMENT', {cause}) }
  return {...deriveBodyFromDoc(kind, doc)}
}
function snapshotBody(folder: string, kind: ObjectKind) {
  if (!isStructuredObjectKind(kind)) return undefined
  const path = objectFile(folder, `${kind}.json`)
  const stat = plain(path)
  if (!stat) return undefined
  if (stat.size > 2 * 1024 * 1024) reject('DRAFT_LIMIT','工作稿超过 2 MiB')
  return parseDocument(kind, readFileSync(path))
}
/** A single writer owns this root. Stage immutable bytes, publish with rename, then publish the shell. */
export class ObjectStore {
 private queues=new Map<string,Promise<unknown>>()
 constructor(private readonly root:string,private readonly facts:Pick<import('./facts.ts').Facts,'reserveObject'|'activateObject'|'releaseObject'|'pendingObjects'|'objectForNode'|'objectIds'|'objectReference'|'objectDetailPlacement'|'objectDecisions'|'evidence'|'paperCatalog'|'isObjectActive'|'objectTopicIds'|'archiveObject'|'assertObjectDeletable'|'incomingObjectEdges'|'recordObjectVersion'>){plain(root);mkdirSync(root,{recursive:true});for(const row of facts.pendingObjects())this.materialize(row.id,row.kind as ObjectKind)}
 ensureReserved(id:string){const row=this.facts.pendingObjects().find(p=>p.id===id);if(row)this.materialize(id,row.kind as ObjectKind);else this.state(id)}
 objectForNode(nodeId:string){return this.facts.objectForNode(nodeId)}
 private reference(id:string){const ref=this.facts.objectReference(id);if(!ref)reject('OBJECT_NOT_FOUND','未登记的科研对象');return ref}
 async list(topicId?:string,includeArchived=false){
  const rows=await Promise.all(this.facts.objectIds(topicId).map(id=>this.serialized(id,()=>({...this.reference(id),...this.readableShell(id)}))))
  return rows.filter(r => includeArchived || r.status === 'active' && this.facts.isObjectActive(r.id) && (topicId === undefined || this.facts.objectTopicIds(r.id).includes(topicId)))
 }
  private readableShell(id: string) {
    const { dir, shell } = this.state(id)
    const { decision: _receipt, ...publicShell } = shell
    if (shell.kind === 'dataset') publicShell.body = safeDatasetBody(dir, shell.body)
    return publicShell
  }
  inspect(id:string){return this.serialized(id,()=>{
  const ref=this.reference(id),dir=this.dir(id),shell=this.readableShell(id)
  const fileOpts = objectFileOptions(shell.kind)
  const draftFiles=objectFiles(this.folder(dir,'draft'),false,fileOpts), assetFiles=objectFiles(this.folder(dir,'assets'),false,fileOpts)
  const versions=readdirSync(this.folder(dir,'versions')).filter(name=>/^[1-9]\d*$/.test(name)).map(Number).filter(n=>n<=shell.currentVersion).sort((a,b)=>a-b)
  return {...ref,...shell,status:this.facts.isObjectActive(id)?shell.status:'archived' as const,draftFiles,assets:assetFiles,assetFiles,versions}
 })}
  /** For interrupted decision recovery only. Never propagate the approval in dependency stamps. */
  decisionStamp(id: string) {
    this.reference(id)
    return this.state(id).shell.decision
  }

  writeManuscriptRevision(id: string, doc: ManuscriptDocument, edits: readonly ManuscriptEdit[], revision: number,
    provenance: ObjectProvenance | undefined, verify: VerifyWrite) {
    return this.mutate(id, revision, (dir, shell) => {
      this.requirePrimary(shell, provenance?.topicId)
      const check = Object.assign(() => {
        verify()
        const row = this.verifyDecision(shell, provenance, verify.decision)
        verifyDecisionChange(dir, row, doc)
      }, verify)
      stageManuscript(dir, shell, doc, edits, provenance, check)
      recoverManuscript(dir, shell, () => this.publish(dir, shell))
      return shell
    })
  }

  /** Authoritative synchronous read of an idea's dispatch readiness from `draft/idea.json` (fail-closed). */
  ideaDispatchState(id: string): { dispatchable: boolean; criteriaBlocker: CriteriaBlocker | null } | undefined {
    const { dir, shell } = this.state(id)
    if (shell.kind !== 'idea') return undefined
    const body = snapshotBody(this.folder(dir, 'draft'), 'idea') as { dispatchable?: boolean; criteriaBlocker?: CriteriaBlocker | null } | undefined
    if (!body) return { dispatchable: false, criteriaBlocker: null }
    return { dispatchable: body.dispatchable === true, criteriaBlocker: body.criteriaBlocker ?? null }
  }

  private verifyDecision(shell: Shell, provenance: ObjectProvenance | undefined, stamp: DecisionStamp | undefined) {
    if (!provenance || !stamp) reject('DECISION_FORBIDDEN', '缺少受管的科研决定与来源')
    const row = this.facts.objectDecisions.get(stamp.id, provenance.sessionId, provenance.topicId)
    const allowed = shell.kind === 'idea' ? ['idea-winner', 'idea-criteria']
      : shell.kind === 'survey' ? ['survey-gap']
      : shell.kind === 'manuscript' ? ['manuscript-meaning'] : []
    if (!allowed.includes(row.action) || row.status !== 'applying' || row.objectId !== shell.id ||
        row.digest !== stamp.digest || row.expectedRevision !== shell.draftRevision || row.version !== shell.currentVersion ||
        row.decision !== 'accept' || row.decidedBy !== 'owner' || row.origin !== 'tool' || row.presetId !== provenance.agentId ||
        row.toolCall?.turnSeq !== provenance.turnSeq || !Number.isSafeInteger(row.decidedAt) || Date.now() >= row.expiresAt) {
      reject('DECISION_FORBIDDEN', '科研决定与本次来源或修订不匹配')
    }
    return row
  }

  private requirePrimary(shell: Shell, topicId?: string) {
    const registered = this.reference(shell.id)
    const placement = this.facts.objectDetailPlacement(shell.id, topicId ?? registered.topicId)
    if (registered.kind !== shell.kind || placement?.kind !== shell.kind || placement.role !== 'primary') {
      reject('OBJECT_READ_ONLY', '主课题挂载已撤销或当前为只读共享挂载')
    }
  }

  inputStamp(id: string): InputStamp {
   const {dir, shell} = this.state(id)
   const path = objectFile(this.folder(dir,'draft'), `${shell.kind}.json`)
   const stat = plain(path)
   if (stat && stat.size > 2 * 1024 * 1024) reject('DRAFT_LIMIT', '工作稿超过 2 MiB')
   return {objectId:id, version:shell.currentVersion, revision:shell.draftRevision, ...(stat ? {docHash:createHash('sha256').update(readFileSync(path)).digest('hex')} : {})}
 }
 private inputStamps(id: string) {
   return Object.fromEntries(this.facts.incomingObjectEdges(id).filter(e=>e.objectId!==id).map(e=>[e.edgeId,this.inputStamp(e.objectId)])) as Record<string,InputStamp>
 }
 private directStale(shell: Shell, edge: {edgeId: string; objectId: string; stamp?: InputStamp | undefined}): 'untracked' | 'version_changed' | 'content_changed' | undefined {
    const stamp = this.inputStamp(edge.objectId)
    const observed = shell.inputs?.[edge.edgeId]
    const old = observed?.objectId === edge.objectId ? observed : edge.stamp
    return !old ? 'untracked' : old.version !== stamp.version ? 'version_changed' : old.revision !== stamp.revision || old.docHash !== stamp.docHash ? 'content_changed' : undefined
  }
  computeUpstreamStale(id: string, options: UpstreamStaleOptions = {}): Promise<ObjectStaleReason[]> {
    return this.serialized(id, () => {
      this.reference(id)
      return this.staleReasons(this.state(id).shell, options)
    })
  }
  private staleReasons(shell: Shell, options: UpstreamStaleOptions) {
      const topicId = options.topicId, maxDepth = Math.min(Math.max(Math.trunc(options.maxDepth ?? 3), 1), 3)
      const reasons: ObjectStaleReason[] = [], reported = new Set<string>()
      const push = (reason: ObjectStaleReason) => { const key = `${reason.edgeId}\0${reason.upstreamObjectId}`; if (reported.has(key)) return; reported.add(key); reasons.push(reason) }
      const visible = (edge: {crossTopic: boolean; objectId: string}) => topicId === undefined || (!edge.crossTopic && this.facts.objectTopicIds(edge.objectId).includes(topicId))
      type Pending = {nodeId: string; path: string[]; firstEdgeId: string; depth: number}
      const pending: Pending[] = [], {id} = shell
      for (const edge of this.facts.incomingObjectEdges(id)) {
        if (edge.objectId === id || !visible(edge)) continue
        const reason = this.directStale(shell, edge)
        if (reason) push({upstreamObjectId:edge.objectId, edgeId:edge.edgeId, reason, depth:1, path:[id, edge.objectId]})
        if (maxDepth > 1) {
          pending.push({nodeId:edge.objectId, path:[id, edge.objectId], firstEdgeId:edge.edgeId, depth:1})
        }
      }
      for (let cursor = 0; cursor < pending.length; cursor++) {
        const current = pending[cursor]!
        if (current.depth >= maxDepth) continue
        const upstreamShell = this.state(current.nodeId).shell
        for (const edge of this.facts.incomingObjectEdges(current.nodeId)) {
          if (edge.objectId === id || current.path.includes(edge.objectId) || !visible(edge)) continue
          const reason = this.directStale(upstreamShell, edge)
          if (reason) push({upstreamObjectId:edge.objectId, edgeId:current.firstEdgeId, reason:'upstream_stale', depth:current.depth + 1, path:[...current.path, edge.objectId]})
          pending.push({nodeId:edge.objectId, path:[...current.path, edge.objectId], firstEdgeId:current.firstEdgeId, depth:current.depth + 1})
        }
      }
      return reasons
  }

  readonly reports = new ReportSources({
    serial: (id, fn) => this.serialized(id, fn),
    resolve: (id, topicId) => {
      const placement = this.facts.objectDetailPlacement(id, topicId)
      if (!placement || !['experiment', 'figure'].includes(placement.kind)) reject('OBJECT_NOT_FOUND', '来源不可用')
      const state = this.state(id)
      if (state.shell.kind !== placement.kind || state.shell.status !== 'active') reject('OBJECT_NOT_FOUND', '来源不可用')
      return { ...state, role: placement.role }
    },
    ids: topicId => this.facts.objectIds(topicId),
    decision: (id, sessionId, topicId) => this.facts.objectDecisions.get(id, sessionId, topicId),
    publish: (id, json, revision, provenance, verify) => this.writePayload(id, 'draft', 'report-layout.json', json,
      revision, provenance, undefined, undefined, verify),
  })
  private readonly previewKey = randomBytes(32)
  private scopedDetail(id: string, scope: ObjectDetailScope, version?: number, action?: ObjectDetailAction, request?: ObjectPreviewRequest, stage?: ObjectDetailStage) {
    const placement = detailPlacement(this.facts, id, scope)
    if (action) {
      if (placement.role !== 'primary') reject('OBJECT_READ_ONLY', '共享挂载仅供阅读，请在来源课题操作')
      if (scope.kind === 'survey') reject('SURVEY_AUDIT_REQUIRED', '调研报告只能在出处审计后发布')
      if (scope.kind === 'figure') reject('OBJECT_DOMAIN_TOOL_REQUIRED', '图表版本由绘图工作室管理')
    }
    const { dir, shell } = this.state(id)
    if (action && shell.draftRevision !== action.expectedRevision) reject('VERSION_CONFLICT', '草稿已被更新，请重新读取')
    const detail = projectDetail({ dir, shell, scope, placement, facts: this.facts, version, ...(stage ? { stage } : {}), secret: this.previewKey,
      ...(request ? { request } : {}),
      stale: () => this.staleReasons(shell, { topicId: scope.topicId }) })
    return { dir, shell, detail }
  }

  readDetail(id: string, scope: ObjectDetailScope, version?: number, signal?: AbortSignal, stage?: ObjectDetailStage): Promise<ObjectDetail> {
    return this.serialized(id, () => {
      signal?.throwIfAborted()
      return this.reports.project(this.scopedDetail(id, scope, version, undefined, undefined, stage).detail, signal)
    })
  }

  readDetailPreview(id: string, scope: ObjectDetailScope, request: ObjectPreviewRequest, signal?: AbortSignal) {
    return this.serialized(id, () => {
      signal?.throwIfAborted()
      if (!isStructuredObjectKind(scope.kind)) reject('PREVIEW_NOT_FOUND', '此类型没有单独预览接口')
      if (scope.kind === 'experiment') {
        const current = this.scopedDetail(id, scope, request.version).detail
        const archived = this.reports.preview(current, request, signal)
        if (archived) return archived
      }
      const { detail } = this.scopedDetail(id, scope, request.version, undefined, request)
      const file = detail.files[0]
      if (!file || file.fileId !== request.fileId || detail.snapshotKey !== request.snapshotKey) reject('VERSION_CONFLICT', '此版本已变化')
      return file
    })
  }

  applyDetailAction(id: string, scope: ObjectDetailScope, action: ObjectDetailAction, signal?: AbortSignal): Promise<ObjectDetailWriteResult> {
    return this.serialized(id, () => {
      signal?.throwIfAborted()
      const version = action.action === 'rollback' ? action.version : undefined
      const { dir, shell, detail } = this.scopedDetail(id, scope, version, action)
      if (detail.capabilities[action.action] !== true) reject('OBJECT_READ_ONLY', '没有可操作的内容，或此操作将覆盖受保护的领域记录')
      signal?.throwIfAborted()
      if (action.action === 'freeze') this.freeze(dir, shell, this.folder(dir, 'draft'), shell.provenance)
      else this.restore(dir, shell, action.version)
      return { objectId: id, currentVersion: shell.currentVersion, draftRevision: shell.draftRevision }
    })
  }

  /** The studio's preview URL identifies a safe relative image/pdf asset under assets/ or draft/. */
  readFigurePreview(id: string, name: string, revision: number, scope: StudioScope) {
    return this.serialized(id, () => {
      scope.signal?.throwIfAborted()
      if (!/^(?:[\w-][\w.-]{0,127}\/){0,3}[\w-][\w.-]{0,127}\.(png|svg|pdf)$/i.test(name) || name.includes('..')) {
        reject('INVALID_NAME', '图表文件名无效')
      }
      detailPlacement(this.facts, id, { topicId: scope.topicId, kind: 'figure' })
      const { shell, dir } = this.state(id)
      this.checkStudioScope(shell, scope)
      if (shell.draftRevision !== revision) reject('VERSION_CONFLICT', '图表已更新，请重新读取')
      for (const location of ['assets', 'draft'] as const) {
        const root = this.folder(dir, location)
        if (plain(objectFile(root, name))) return detailBytes(root, name, 32 * 1024 * 1024)
      }
      return reject('FIGURE_ASSET_NOT_FOUND', '此修订没有相应的成图文件')
    })
  }

  private checkStudioScope(shell: Shell, scope: StudioScope) {
    scope.signal?.throwIfAborted()
    const placement = detailPlacement(this.facts, shell.id, { topicId: scope.topicId, kind: 'figure' })
    if (shell.status !== 'active' || shell.kind !== 'figure' || placement.role !== 'primary') reject('OBJECT_READ_ONLY', '请在图表的主课题访问工作室')
  }
private dir(id:string){if(!/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(id))reject('INVALID_OBJECT_ID','无效对象编号');plain(this.root);const dir=join(this.root,id);plain(dir);return dir}
 private serialized<T>(id:string,fn:()=>T):Promise<T>{const previous=this.queues.get(id)??Promise.resolve();const next=previous.then(fn,fn);this.queues.set(id,next);const release=()=>{if(this.queues.get(id)===next)this.queues.delete(id)};next.then(release,release);return next}
 private publish(dir:string,shell:Shell){const temp=join(dir,`.shell-${randomUUID()}`);writeFileSync(temp,JSON.stringify(shell),{flag:'wx'});renameSync(temp,join(dir,'object.json'))}
 async create(kind:ObjectKind,topicId:string,nodeId:string|null=null, metadata?: { title?: string; position?: { x: number; y: number } }){if(!WERDEN_OBJECT_KINDS.includes(kind))reject('INVALID_OBJECT','未知对象类型');const id=this.facts.reserveObject(randomUUID(),topicId,nodeId,kind,metadata);return this.materialize(id,kind)}
 private materialize(id:string,kind:ObjectKind){const dir=this.dir(id);if(!existsSync(dir)){const stage=join(this.root,`.creating-${randomUUID()}`);mkdirSync(stage);for(const name of ['draft','versions','assets'])mkdirSync(join(stage,name));this.publish(stage,{id,kind,draftRevision:0,currentVersion:0,status:'active',body:{}});renameSync(stage,dir)}const {shell}=this.state(id);if(shell.kind!==kind)reject('OBJECT_RECOVERY_REQUIRED','磁盘对象类型与已登记类型不匹配');this.facts.activateObject(id);return shell}
 private state(id:string){const dir=this.dir(id),p=join(dir,'object.json');plain(p);const shell=JSON.parse(readFileSync(p,'utf8')) as Shell;if(shell.id!==id)reject('INVALID_OBJECT','对象标识不匹配');this.recoverDraft(dir,shell);this.recoverBatch(dir,shell);this.recoverFreeze(dir,shell);this.recoverRollback(dir,shell);recoverManuscript(dir,shell,()=>this.publish(dir,shell));return {dir,shell}}
  private mutate<T>(id: string, revision: number, fn: (dir: string, s: Shell) => T) {
    return this.serialized(id, () => {
      this.reference(id)
      if (!this.facts.isObjectActive(id)) reject('OBJECT_ARCHIVED', '对象归属已归档')
      const { dir, shell } = this.state(id)
      if (shell.draftRevision !== revision) reject('VERSION_CONFLICT', '草稿已被更新，请重新读取')
      if (shell.status === 'archived') reject('OBJECT_ARCHIVED', '对象已归档')
      const result = fn(dir, shell)
      // Internal recovery markers are stored on disk, never returned by ordinary writes.
      delete shell.decision
      return result
    })
  }
 private folder(dir:string,kind:'draft'|'versions'|'assets'){const p=join(dir,kind);plain(p);return p}
  /** Detail-only fallback. Never add these sources to readDeliverable (export and indexing). */
  readSurveyDraftPreview(id: string) {
    return this.serialized(id, () => {
      const ref = this.reference(id)
      if (ref.kind !== 'survey' || !this.facts.isObjectActive(id)) reject('OBJECT_NOT_FOUND', '调研对象不可用')
      const { dir, shell } = this.state(id)
      if (shell.kind !== ref.kind || shell.status !== 'active' || shell.currentVersion !== 0 ||
          !Number.isSafeInteger(shell.draftRevision) || shell.draftRevision < 0) return undefined
      const draft = this.folder(dir, 'draft')
      for (const file of ['card.md', 'R1_brief.md', 'report.md']) {
        const path = objectFile(draft, file)
        const before = plain(path)
        if (!before || !before.size) continue
        const canonical = join(realpathSync(this.root), id, 'draft', file)
        if (relative(canonical, realpathSync(path))) reject('OBJECT_LINK', '草稿路径异常')
        const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
        try {
          const stat = fstatSync(fd)
          if (!stat.isFile() || stat.nlink !== 1 || stat.dev !== before.dev || stat.ino !== before.ino ||
              relative(canonical, realpathSync(path))) reject('OBJECT_LINK', '草稿文件异常')
          if (stat.size > 2 * 1024 * 1024) reject('DRAFT_LIMIT', '工作稿超过 2 MiB')
          const bytes = Buffer.alloc(stat.size)
          let offset = 0
          while (offset < bytes.length) {
            const count = readSync(fd, bytes, offset, bytes.length - offset, offset)
            if (!count) reject('INVALID_DRAFT_TEXT', '草稿读取不完整')
            offset += count
          }
          let text: string
          try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
          catch { reject('INVALID_DRAFT_TEXT', '草稿不是 UTF-8 文本') }
          if (text.includes('\0')) reject('INVALID_DRAFT_TEXT', '不支持二进制草稿')
          if (text.trim()) return { file, text, draftRevision: shell.draftRevision }
        } finally { closeSync(fd) }
      }
      return undefined
    })
  }
  readDeliverable(id: string, version?: number, allFiles = false) {
    return this.serialized(id, () => {
      const ref = this.reference(id)
      const { dir, shell } = this.state(id)
      if (shell.kind !== ref.kind) reject('OBJECT_NOT_FOUND', '对象类型与登记不符')
      const frozen = version ?? shell.currentVersion
      const published = version !== undefined || frozen
        ? [{ path: this.version(dir, frozen, shell.currentVersion), version: frozen }]
        : []
      const sources = version !== undefined || shell.kind === 'survey'
        ? published
        : [{ path: this.folder(dir, 'draft'), version: 0 }, ...published, { path: this.folder(dir, 'assets'), version: 0 }]
      const files = readDeliverableContent(shell.kind, sources, allFiles)
      return { kind: shell.kind, version: files[0]?.version ?? frozen, files }
    })
  }
  readBinaryAssets(id: string): Promise<readonly { name: string; bytes: Buffer }[]> {
    return this.serialized(id, () => {
      this.reference(id)
      const { dir } = this.state(id)
      const assetsDir = this.folder(dir, 'assets')
      const out: { name: string; bytes: Buffer }[] = []
      let total = 0
      for (const name of objectFiles(assetsDir)) {
        if (!/\.(?:pdf|png|jpe?g|webp|eps|xlsx)$/i.test(name)) continue
        const full = objectFile(assetsDir, name)
        const stat = plain(full)
        if (!stat || !stat.isFile() || stat.nlink !== 1 || stat.size === 0 || stat.size > 32 * 1024 * 1024) continue
        if (total + stat.size > 128 * 1024 * 1024) break
        out.push({ name, bytes: readFileSync(full) })
        total += stat.size
      }
      return out
    })
  }
  private version(dir:string,n:number,max:number){if(!Number.isSafeInteger(n)||n<1||n>max)reject('VERSION_NOT_FOUND','未知版本');const p=join(this.folder(dir,'versions'),String(n));plain(p);return p}
 async read(id:string,name:string,version?:number){return (await this.readBytes(id,name,version)).toString('utf8')}
  readAssetBytes(id:string,name:string){return this.serialized(id,()=>{
    this.reference(id)
    const path=objectFile(this.folder(this.state(id).dir,'assets'),name)
    if((plain(path)?.size??0)>64*1024*1024)reject('ASSET_LIMIT','单件附件超过 64 MiB')
    return readFileSync(path)
  })}
  readBytes(id:string,name:string,version?:number){return this.serialized(id,()=>{
    this.reference(id)
    const {dir,shell}=this.state(id)
    const p=objectFile(version===undefined?this.folder(dir,'draft'):this.version(dir,version,shell.currentVersion), name)
    if (shell.kind === 'experiment' && name.toLowerCase() === 'report-layout.json') reject('OBJECT_DOMAIN_TOOL_REQUIRED', '编排请通过实验报告读取')
    if ((plain(p)?.size ?? 0) > 2 * 1024 * 1024) reject('DRAFT_LIMIT','工作稿超过 2 MiB')
    return readFileSync(p)
  })}
  async writeStructuredDoc(id:string,kind:StructuredObjectKind,doc:unknown,revision:number,provenance?:ObjectProvenance,guard?:StudioScope | ObjectWriteGuard){
    if(!isStructuredObjectKind(kind)) reject('INVALID_OBJECT_DOCUMENT','该对象类型没有结构化文档契约')
    return this.writePayload(id,'draft',`${kind}.json`,JSON.stringify(doc) ?? '',revision,provenance,kind,guard)
  }
  updateBody(id:string,body:Record<string,unknown>,revision:number){return this.mutate(id,revision,(dir,s)=>{
    if (!body || typeof body!=='object' || Array.isArray(body)) reject('INVALID_OBJECT_BODY','对象摘要不是记录')
    if (snapshotBody(this.folder(dir,'draft'),s.kind)) reject('DERIVED_BODY','结构化摘要只能通过文档更新')
    s.body={...body};s.draftRevision++;this.publish(dir,s);return s
  })}
  writeDraft(id:string,name:string,text:string|Uint8Array,revision:number,provenance?:ObjectProvenance,guard?:StudioScope | ObjectWriteGuard){
    return this.writePayload(id,'draft',name,text,revision,provenance,undefined,guard)
  }
  writeAsset(id:string,name:string,data:Uint8Array,revision:number,verify?:ObjectWriteGuard){
    return this.writePayload(id,'assets',name,data,revision,undefined,undefined,verify)
  }
  /** Atomically stage and publish multiple draft/asset files (optionally with the canonical doc) in one revision step. */
  writeBatch(
    id: string,
    entries: readonly ObjectBatchWriteEntry[],
    revision: number,
    provenance?: ObjectProvenance,
    guard?: StudioScope | ObjectWriteGuard,
  ): Promise<Shell> {
    return this.mutate(id, revision, (dir, s) => {
      if (!entries.length) reject('INVALID_ARGS', '批量写入不能为空')
      const verify = typeof guard === 'function' ? guard : undefined
      if (guard && typeof guard !== 'function') this.checkStudioScope(s, guard)
      if (isStructuredObjectKind(s.kind) && (guard || provenance)) this.requirePrimary(s, provenance?.topicId)
      verify?.()
      const canonical = `${s.kind}.json`
      if (verify?.decision) {
        const first = entries[0]
        if (entries.length !== 1 || !first || first.folder !== 'draft' ||
            (first.expectedKind !== 'idea' && first.expectedKind !== 'survey') ||
            first.name !== canonical || typeof first.content !== 'string') {
          reject('DECISION_FORBIDDEN', '决定不能用于其他文件')
        }
        const row = this.verifyDecision(s, provenance, verify.decision)
        verifyDecisionChange(dir, row, JSON.parse(first.content))
      }
      const seen = new Set<string>()
      let inputs: Record<string, InputStamp> | undefined
      for (const entry of entries) {
        const { folder, name, content, expectedKind } = entry
        if (folder !== 'draft' && folder !== 'assets') reject('INVALID_ARGS', '未知写入目录')
        const bytes = typeof content === 'string' ? Buffer.byteLength(content) : content.byteLength
        if (folder === 'assets' && bytes > 64 * 1024 * 1024) reject('ASSET_LIMIT', '单件附件超过 64 MiB')
        if (folder === 'draft' && bytes > 2 * 1024 * 1024) reject('DRAFT_LIMIT', '工作稿超过 2 MiB')
        if (expectedKind && expectedKind !== s.kind) reject('INVALID_OBJECT_DOCUMENT', '结构化文档与对象类型不匹配')
        safeRelPath(name)
        const key = `${folder}/${name.toLowerCase()}`
        if (seen.has(key)) reject('INVALID_NAME', '批量写入包含重复文件路径')
        seen.add(key)
        if (name.toLowerCase() === 'report-layout.json') reject('OBJECT_DOMAIN_TOOL_REQUIRED', '实验报告编排只能通过受管服务修改')
        assertWritableFile(
          dir,
          s.kind,
          folder,
          name,
          content,
          isStructuredObjectKind(s.kind) && name.toLowerCase() === canonical && !expectedKind,
          { allowTableValues: verify?.allowTableValues === true },
        )
        if (folder === 'draft' && name.toLowerCase() === canonical && isStructuredObjectKind(s.kind)) {
          if (name !== canonical) reject('INVALID_NAME', '结构化文档必须使用规范文件名')
          parseDocument(s.kind, content)
          const metadataOnly = (s.kind === 'manuscript' || s.kind === 'figure') && plain(objectFile(this.folder(dir, 'draft'), canonical)) &&
            preservesInputBaseline(s.kind, detailText(detailBytes(this.folder(dir, 'draft'), canonical)),
              typeof content === 'string' ? content : detailText(Buffer.from(content)))
          inputs = metadataOnly || verify?.decision || verify?.preserveInputs ? s.inputs ?? {} : this.inputStamps(id)
        }
      }
      for (const entry of entries) objectFile(this.folder(dir, entry.folder), entry.name, true)
      const token = randomUUID()
      const stagedPaths: string[] = []
      const intentPath = join(dir, `.intent-${token}`)
      const decision = checkedStamp(verify?.decision, revision)
      try {
        const stagedEntries = entries.map((entry, index) => {
          const stage = `.draft-${token}-${index}`
          const stagePath = join(dir, stage)
          stagedPaths.push(stagePath)
          writeFileSync(stagePath, entry.content, { flag: 'wx' })
          return {
            folder: entry.folder,
            name: entry.name,
            stage,
            hash: createHash('sha256').update(entry.content).digest('hex'),
          }
        })
        writeFileSync(intentPath, JSON.stringify({
          token,
          revision,
          entries: stagedEntries,
          provenance,
          decision,
          inputs,
        }), { flag: 'wx' })
        renameSync(intentPath, join(dir, '.write-batch.json'))
      } catch (cause) {
        rmSync(intentPath, { force: true })
        for (const p of stagedPaths) rmSync(p, { force: true })
        throw cause
      }
      this.recoverBatch(dir, s)
      return s
    })
  }
  /** Generic agents and legacy owner commands never inherit a domain producer's write permission. */
  writeGeneric(id: string, topicId: string, target: 'draft' | 'assets', name: string, data: string | Uint8Array,
    revision: number, provenance: ObjectProvenance | undefined, verify: () => void) {
    const guard = () => {
      verify()
      const placement = this.facts.objectDetailPlacement(id, topicId)
      if (placement?.role !== 'primary') reject('OBJECT_READ_ONLY', '通用写入仅允许活动主课题')
    }
    return this.writePayload(id, target, name, data, revision, provenance, undefined, guard, undefined, true)
  }
  private writePayload(id:string,folder:'draft'|'assets',name:string,text:string|Uint8Array,revision:number,
    provenance?:ObjectProvenance,expectedKind?:StructuredObjectKind,guard?:StudioScope | ObjectWriteGuard,reportGuard?:ObjectWriteGuard,generic=false){
    return this.mutate(id,revision,(dir,s)=>{
    const verify = reportGuard ?? (typeof guard === 'function' ? guard : undefined)
    if (guard && typeof guard !== 'function') this.checkStudioScope(s, guard)
    if (reportGuard && (name !== 'report-layout.json' || s.kind !== 'experiment' || folder !== 'draft')) reject('INVALID_NAME', '编排文档目标不匹配')
    if (!reportGuard && name.toLowerCase() === 'report-layout.json') reject('OBJECT_DOMAIN_TOOL_REQUIRED', '实验报告编排只能通过受管服务修改')
    if (isStructuredObjectKind(s.kind) && (guard || reportGuard || provenance)) this.requirePrimary(s, provenance?.topicId)
    verify?.()
    if (verify?.decision && !reportGuard) {
      if (folder !== 'draft' || (expectedKind !== 'idea' && expectedKind !== 'survey') ||
          name !== `${expectedKind}.json` || typeof text !== 'string') reject('DECISION_FORBIDDEN', '决定不能用于其他文件')
      const row = this.verifyDecision(s, provenance, verify.decision)
      verifyDecisionChange(dir, row, JSON.parse(text))
    }
   const bytes=typeof text==='string'?Buffer.byteLength(text):text.byteLength
   if(folder==='assets'&&bytes>64*1024*1024)reject('ASSET_LIMIT','单件附件超过 64 MiB')
   if(folder==='draft'&&bytes>2*1024*1024)reject('DRAFT_LIMIT','工作稿超过 2 MiB')
   if(expectedKind && expectedKind!==s.kind)reject('INVALID_OBJECT_DOCUMENT','结构化文档与对象类型不匹配')
   safeRelPath(name)
   const canonical=`${s.kind}.json`
   if (!reportGuard) assertWritableFile(dir, s.kind, folder, name, text,
     generic || (isStructuredObjectKind(s.kind) && name === canonical && !expectedKind),
     { allowTableValues: verify?.allowTableValues === true })
   let inputs: Record<string,InputStamp> | undefined
   if(folder==='draft' && name.toLowerCase()===canonical && isStructuredObjectKind(s.kind)) {
     if(name!==canonical) reject('INVALID_NAME','结构化文档必须使用规范文件名')
     parseDocument(s.kind,text) // Validate before any durable intent exists.
     const metadataOnly = (s.kind === 'manuscript' || s.kind === 'figure') && plain(objectFile(this.folder(dir, 'draft'), canonical)) &&
       preservesInputBaseline(s.kind, detailText(detailBytes(this.folder(dir, 'draft'), canonical)),
         typeof text === 'string' ? text : detailText(Buffer.from(text)))
     inputs = metadataOnly || verify?.decision || verify?.preserveInputs ? s.inputs ?? {} : this.inputStamps(id)
   }
   objectFile(this.folder(dir,folder),name,true)
   const stage=`.draft-${randomUUID()}`, intent=join(dir,`.intent-${randomUUID()}`)
   const decision = checkedStamp(verify?.decision, revision)
   writeFileSync(join(dir,stage),text,{flag:'wx'})
   writeFileSync(intent,JSON.stringify({folder,name,stage,revision,provenance,decision,inputs,hash:createHash('sha256').update(text).digest('hex')}),{flag:'wx'})
   renameSync(intent,join(dir,'.write.json'));this.recoverDraft(dir,s);return s
 })}
 private recoverDraft(dir:string,s:Shell){
  const journal=join(dir,'.write.json');if(!plain(journal))return
  const j=JSON.parse(readFileSync(journal,'utf8'));if(typeof j.name!=='string'||!/^\.draft-[a-f\d-]{36}$/.test(j.stage)||!Number.isSafeInteger(j.revision)||!/^[a-f\d]{64}$/.test(j.hash))reject('OBJECT_RECOVERY_REQUIRED','草稿写入记录无效')
  const folder=j.folder??'draft';if(folder!=='draft'&&folder!=='assets')reject('OBJECT_RECOVERY_REQUIRED','未知写入目录');const target=objectFile(this.folder(dir,folder),j.name,true),stage=join(dir,j.stage)
  if(s.draftRevision!==j.revision && s.draftRevision!==j.revision+1)reject('OBJECT_RECOVERY_REQUIRED','草稿修订号与恢复记录不符')
  const staged=plain(stage),candidate=staged?stage:target
  if(!plain(candidate)?.isFile() || createHash('sha256').update(readFileSync(candidate)).digest('hex')!==j.hash)reject('OBJECT_RECOVERY_REQUIRED','草稿内容与已登记摘要不符')
  if(staged){if(s.draftRevision!==j.revision)reject('OBJECT_RECOVERY_REQUIRED','已发布草稿仍有待写数据');renameSync(stage,target)}
  if(s.draftRevision===j.revision){
     if(folder==='draft' && isStructuredObjectKind(s.kind) && j.name===`${s.kind}.json`){
       s.body=parseDocument(s.kind,readFileSync(target));s.inputs=j.inputs??{}
     }
     if (j.decision) s.decision = checkedStamp(j.decision, j.revision)!
     s.draftRevision++;if(j.provenance)s.provenance=j.provenance;this.publish(dir,s)
   }
   rmSync(journal)
 }
  private recoverBatch(dir: string, s: Shell) {
    const journal = join(dir, '.write-batch.json')
    if (!plain(journal)) return
    const j = JSON.parse(readFileSync(journal, 'utf8')) as {
      token?: unknown
      revision?: unknown
      entries?: unknown
      provenance?: ObjectProvenance
      decision?: DecisionStamp
      inputs?: Record<string, InputStamp>
    }
    if (typeof j.token !== 'string' || !/^[a-f\d-]{36}$/.test(j.token) ||
        !Number.isSafeInteger(j.revision) || !Array.isArray(j.entries) || !j.entries.length) {
      reject('OBJECT_RECOVERY_REQUIRED', '批量草稿写入记录无效')
    }
    const revision = j.revision as number
    if (s.draftRevision !== revision && s.draftRevision !== revision + 1) {
      reject('OBJECT_RECOVERY_REQUIRED', '批量草稿修订号与恢复记录不符')
    }
    const stageRe = new RegExp(`^\\.draft-${j.token}-\\d+$`)
    const verified: Array<{ folder: 'draft' | 'assets'; name: string; stagePath: string; target: string }> = []
    for (const rawEntry of j.entries) {
      if (!rawEntry || typeof rawEntry !== 'object') reject('OBJECT_RECOVERY_REQUIRED', '批量草稿条目无效')
      const entry = rawEntry as { folder?: unknown; name?: unknown; stage?: unknown; hash?: unknown }
      if ((entry.folder !== 'draft' && entry.folder !== 'assets') ||
          typeof entry.name !== 'string' ||
          typeof entry.stage !== 'string' || !stageRe.test(entry.stage) ||
          typeof entry.hash !== 'string' || !/^[a-f\d]{64}$/.test(entry.hash)) {
        reject('OBJECT_RECOVERY_REQUIRED', '批量草稿条目格式无效')
      }
      safeRelPath(entry.name)
      const target = objectFile(this.folder(dir, entry.folder), entry.name, true)
      const stagePath = join(dir, entry.stage)
      const staged = plain(stagePath)
      const candidate = staged ? stagePath : target
      if (!plain(candidate)?.isFile() || createHash('sha256').update(readFileSync(candidate)).digest('hex') !== entry.hash) {
        reject('OBJECT_RECOVERY_REQUIRED', '批量草稿内容与已登记摘要不符')
      }
      verified.push({ folder: entry.folder, name: entry.name, stagePath, target })
    }
    for (const item of verified) {
      if (plain(item.stagePath)) {
        if (s.draftRevision !== revision) reject('OBJECT_RECOVERY_REQUIRED', '已发布草稿仍有待写数据')
        renameSync(item.stagePath, item.target)
      }
    }
    if (s.draftRevision === revision) {
      const canonical = `${s.kind}.json`
      if (isStructuredObjectKind(s.kind) && verified.some(item => item.folder === 'draft' && item.name === canonical)) {
        s.body = parseDocument(s.kind, readFileSync(objectFile(this.folder(dir, 'draft'), canonical)))
        s.inputs = j.inputs ?? {}
      }
      if (j.decision) s.decision = checkedStamp(j.decision, revision)!
      s.draftRevision++
      if (j.provenance) s.provenance = j.provenance
      this.publish(dir, s)
    }
    rmSync(journal)
  }
 private recoverFreeze(dir:string,s:Shell){const journal=join(dir,'.freeze.json');if(!plain(journal))return;const pending=JSON.parse(readFileSync(journal,'utf8'));if(!Number.isSafeInteger(pending.version)||!Number.isSafeInteger(pending.revision)||!/^\.version-[a-f\d-]{36}$/.test(pending.stage))reject('OBJECT_RECOVERY_REQUIRED','冻结记录无效');const dest=join(this.folder(dir,'versions'),String(pending.version)),stage=join(dir,pending.stage);if(s.currentVersion===pending.version-1&&s.draftRevision===pending.revision){if(!plain(dest)){if(!plain(stage)?.isDirectory())reject('OBJECT_RECOVERY_REQUIRED','冻结快照缺失');renameSync(stage,dest)}else if(plain(stage)||!plain(dest)?.isDirectory())reject('OBJECT_RECOVERY_REQUIRED','冻结目标不明确');s.currentVersion++;s.draftRevision++;
   const derived=snapshotBody(dest,s.kind)
   s.body=derived??pending.body??s.body
   s.inputs=pending.inputs??s.inputs??{}
   if(!derived)s.versionBodies={...s.versionBodies,[pending.version]:s.body}
   s.versionInputs={...s.versionInputs,[pending.version]:s.inputs!}
   if(pending.provenance){s.provenance=pending.provenance;s.versionProvenance={...s.versionProvenance,[pending.version]:pending.provenance}}this.publish(dir,s)}else if(s.currentVersion!==pending.version||s.draftRevision!==pending.revision+1)reject('OBJECT_RECOVERY_REQUIRED','冻结记录与当前修订冲突')
   // A rollback owns its inner freeze. Leave the outer journal responsible for publishing once.
   if(!plain(join(dir,'.rollback.json'))) this.recordVersion(dir,s,'object-version-frozen')
   rmSync(journal)
 }
 /** Read-only even when called from a Facts transaction; never run recovery here. */
 verifyContinuityRef(ref:Extract<ContinuityVersionRef,{kind:'object'}>):boolean {
   try {
     const {objectId,version}=ref
     if(!this.facts.isObjectActive(objectId))return false
     const dir=this.dir(objectId),file=join(dir,'object.json')
     if(!plain(file)?.isFile()||plain(join(dir,'.freeze.json'))||plain(join(dir,'.rollback.json')))return false
     const shell=JSON.parse(readFileSync(file,'utf8')) as Shell
     if(shell.id!==objectId||shell.status!=='active'||shell.currentVersion!==version||shell.kind!==this.reference(objectId).kind)return false
     const folder=this.version(dir,version,shell.currentVersion)
     return frozenObjectRefs(folder,shell.kind,objectId,version).some(row=>row.kind==='object'
       &&row.candidateId===ref.candidateId&&row.runId===ref.runId&&row.resultId===ref.resultId&&row.claimId===ref.claimId)
   } catch (cause) {
     // Missing, malformed or unsafe snapshots must fail closed during review.
     if(cause instanceof Error)return false
     throw cause
   }
 }
 private recordVersion(dir:string,s:Shell,type:'object-version-frozen'|'object-rollback',targetVersion?:number){
   const folder=this.version(dir,s.currentVersion,s.currentVersion)
   const source=frozenObjectSource(folder,s.kind,s.id,s.currentVersion)
   this.facts.recordObjectVersion(type,{
     objectId:s.id,objectKind:s.kind,topicIds:this.facts.objectTopicIds(s.id),
     revision:s.draftRevision,draftRevision:s.draftRevision,currentVersion:s.currentVersion,version:s.currentVersion,
     ...(targetVersion===undefined?{}:{targetVersion}),...source,
   })
 }
 private freeze(dir:string,s:Shell,source:string,provenance?:ObjectProvenance){const fileOpts=objectFileOptions(s.kind);objectFiles(source,true,fileOpts);if(s.kind==='experiment')validateReportSnapshot(source);snapshotBody(source,s.kind);const stage=`.version-${randomUUID()}`,version=s.currentVersion+1,dest=join(this.folder(dir,'versions'),String(version));if(existsSync(dest))reject('OBJECT_RECOVERY_REQUIRED','发现未确认的冻结版本，保留现场');cpSync(source,join(dir,stage),objectCopyOptions(source,fileOpts));const temp=join(dir,`.intent-${randomUUID()}`);writeFileSync(temp,JSON.stringify({stage,version,revision:s.draftRevision,provenance,body:s.body,inputs:s.inputs}),{flag:'wx'});renameSync(temp,join(dir,'.freeze.json'));this.recoverFreeze(dir,s);return s}
  saveVersion(id: string, revision: number, provenance?: ObjectProvenance, guard?: StudioScope | VerifyWrite) {
    return this.mutate(id, revision, (dir, shell) => {
      if (isStructuredObjectKind(shell.kind)) this.requirePrimary(shell, provenance?.topicId)
      if (typeof guard === 'function') guard()
      else if (guard) {
        this.checkStudioScope(shell, guard)
        const { detail } = this.scopedDetail(id, { topicId: guard.topicId, kind: 'figure' })
        if (!detail.capabilities.studioFreeze) reject('OBJECT_READ_ONLY', '当前图表没有可冻结的工作稿')
      }
      return this.freeze(dir, shell, this.folder(dir, 'draft'), provenance ?? shell.provenance)
    })
  }
  rollback(id: string, n: number, revision: number, studio?: StudioScope | VerifyWrite) {
    return this.mutate(id, revision, (dir, shell) => {
      if (isStructuredObjectKind(shell.kind)) this.requirePrimary(shell)
      if (typeof studio === 'function') studio()
      else if (studio) {
        this.checkStudioScope(shell, studio)
        const target = this.version(dir, n, shell.currentVersion)
        if (!plain(target)?.isDirectory() || !objectFiles(target, true, objectFileOptions(shell.kind)).length) reject('VERSION_NOT_FOUND', '目标图表快照不可恢复')
      }
      return this.restore(dir, shell, n)
    })
  }
  private restore(dir: string, shell: Shell, version: number) {
    const source = this.version(dir, version, shell.currentVersion)
    const fileOpts = objectFileOptions(shell.kind)
    objectFiles(source, true, fileOpts)
    if (isStructuredObjectKind(shell.kind) && shell.kind !== 'figure' && shell.kind !== 'survey' && !canRestoreDetail(dir, shell.kind, source)) {
      reject('OBJECT_DOMAIN_TOOL_REQUIRED', '不能通过版本恢复覆盖受保护的决定、证据或编排')
    }
    snapshotBody(source, shell.kind)
    const token = randomUUID(), temp = join(dir, `.intent-${token}`)
    cpSync(source, join(dir, `.rollback-${token}`), objectCopyOptions(source, fileOpts))
    writeFileSync(temp, JSON.stringify({ token, revision: shell.draftRevision, targetVersion: version, version: shell.currentVersion }), { flag: 'wx' })
    renameSync(temp, join(dir, '.rollback.json'))
    this.recoverRollback(dir, shell)
    return shell
  }
 private recoverRollback(dir:string,s:Shell){
  const journal=join(dir,'.rollback.json');if(!plain(journal))return
  const j=JSON.parse(readFileSync(journal,'utf8'));if(!/^[a-f\d-]{36}$/.test(j.token)||!Number.isSafeInteger(j.revision)||!Number.isSafeInteger(j.version))reject('OBJECT_RECOVERY_REQUIRED','回滚记录无效')
  // Older rollback journals carry only the pre-rollback version. Do not invent a target.
  if(j.targetVersion!==undefined&&(!Number.isSafeInteger(j.targetVersion)||j.targetVersion<1||j.targetVersion>j.version))reject('OBJECT_RECOVERY_REQUIRED','回滚目标版本无效')
  const backup=join(dir,`.previous-${j.token}`),replacement=join(dir,`.rollback-${j.token}`),draft=this.folder(dir,'draft')
  if(s.draftRevision===j.revision&&s.currentVersion===j.version){
   if(!plain(backup)){if(!plain(draft)?.isDirectory()||!plain(replacement)?.isDirectory())reject('OBJECT_RECOVERY_REQUIRED','回滚缺失备份或工作稿');renameSync(draft,backup)}
   if(!plain(draft)){if(!plain(replacement)?.isDirectory())reject('OBJECT_RECOVERY_REQUIRED','回滚缺失目标快照');renameSync(replacement,draft)}else if(plain(replacement))reject('OBJECT_RECOVERY_REQUIRED','回滚目录状态不明确')
   s.inputs=s.versionInputs?.[j.targetVersion]??{}
    s.body=s.versionBodies?.[j.targetVersion]??{}
    const provenance = s.versionProvenance?.[j.targetVersion]
    if (provenance) s.provenance = provenance
    else delete s.provenance
    this.freeze(dir, s, draft, provenance)
  }else if(s.currentVersion!==j.version+1||s.draftRevision!==j.revision+1)reject('OBJECT_RECOVERY_REQUIRED','回滚版本与记录不一致')
  this.recordVersion(dir,s,'object-rollback',j.targetVersion)
  if(plain(backup))rmSync(backup,{recursive:true});rmSync(journal)
 }
  archive(id: string, revision: number, verify?: () => void) {
    return this.mutate(id, revision, (dir, shell) => {
      verify?.()
      shell.status = 'archived'
      shell.draftRevision++
      this.publish(dir, shell)
      this.facts.archiveObject(id)
      return shell
    })
  }
 delete(id:string,revision:number){return this.mutate(id,revision,(dir,s)=>{if(s.currentVersion||plain(join(dir,'.report-sources'))||['assets','draft','versions'].some(k=>readdirSync(this.folder(dir,k as 'assets'|'draft'|'versions')).length))reject('OBJECT_NOT_EMPTY','仅允许删除空对象');this.facts.assertObjectDeletable(id);rmSync(dir,{recursive:true});this.facts.releaseObject(id)})}
}
