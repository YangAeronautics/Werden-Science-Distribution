import { createHash, randomUUID } from 'node:crypto'
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { HarnessError } from '@deepseek-ai/dsh-error'
import {
  isWorkingDocKind,
  scanSecretsLinear,
  validateCompactStateSheet,
  type WorkingDoc,
  type WorkingDocHit,
  type WorkingDocKind,
  type WorkingDocMeta,
  type WorkingDocOrigin,
  type WorkingDocSearchResult,
} from '@werden-science/dsh-contracts'

export const WORKING_DOC_TEXT_LIMIT = 2 * 1024 * 1024
export const WORKING_DOC_FILE_LIMIT = 64 * 1024 * 1024
const TITLE_LIMIT = 160
const READ_DEFAULT = 200
const READ_MAX = 1000
const LIST_DEFAULT = 30
const LIST_MAX = 100

export class WorkingDocError extends HarnessError {
  constructor(code: string, message: string, cause?: unknown) { super(message, code, { cause }) }
}

export interface WorkingDocRead {
  readonly meta: WorkingDocMeta
  readonly offset: number
  readonly text: string
  readonly eof: boolean
  readonly nextOffset?: number
}

export interface WorkingDocCreateInput {
  readonly topicId: string
  readonly kind: WorkingDocKind
  readonly title: string
  readonly text?: string
  readonly filename?: string
  readonly scope?: string
  readonly origin: WorkingDocOrigin
  /** Overwrite an existing document when set. */
  readonly docId?: string
  readonly expectedRevision?: number
  readonly linkedObjectId?: string
  readonly pinned?: boolean
}

export interface WorkingDocRegisterFileInput {
  readonly topicId: string
  readonly sourcePath: string
  readonly title: string
  readonly filename?: string
  readonly origin: WorkingDocOrigin
  readonly kind?: 'file'
  readonly linkedObjectId?: string
}

export interface WorkingDocPatch {
  readonly title?: string
  readonly pinned?: boolean
  readonly state?: 'active' | 'archived'
  /** `null` clears the promotion link. */
  readonly linkedObjectId?: string | null
}

interface WorkingDocDeps {
  readonly root: string
  readonly transaction: <T>(body: () => T) => T
  readonly appendEvent: (type: string, payload: Record<string, unknown>) => unknown
  /** An Object is linkable only when it is active on this document's topic. */
  readonly isActiveObject: (topicId: string, objectId: string) => boolean
}

const UUID_RE = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i

/** Same topic id should always land in the same portable directory segment. */
export function workingTopicSegment(topicId: string): string {
  if (/^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/.test(topicId) && !topicId.startsWith('.')) return topicId
  return `t-${createHash('sha256').update(topicId).digest('hex').slice(0, 24)}`
}

export function workingTopicDir(root: string, topicId: string): string {
  return join(root, workingTopicSegment(topicId))
}

function countLines(text: string): number {
  if (text.length === 0) return 0
  return text.replace(/\r\n?/g, '\n').split('\n').length
}

function clamp(value: number | undefined, fallback: number, max: number): number {
  if (value === undefined) return fallback
  if (!Number.isSafeInteger(value) || value < 1) throw new WorkingDocError('INVALID_ARGS', '分页参数必须是正整数')
  return Math.min(value, max)
}

function searchPlan(query: string) {
  const terms = [...new Set(query.normalize('NFKC').toLowerCase().split(/[\s,，;；、|]+/u).map(t => t.trim()).filter(Boolean))].slice(0, 8)
  const fts = terms.length > 0 && [...terms.join('')].length >= 3 && terms.every(t => [...t].length >= 3)
  return { terms, fts, match: terms.map(t => `"${t.replaceAll('"', '""')}"`).join(' OR ') }
}

function excerptOf(text: string, terms: readonly string[]): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  if (!flat) return ''
  const lower = flat.toLowerCase()
  const at = terms.map(term => lower.indexOf(term)).filter(index => index >= 0).sort((a, b) => a - b)[0] ?? 0
  const start = Math.max(0, at - 60)
  const end = Math.min(flat.length, start + 180)
  return `${start > 0 ? '…' : ''}${flat.slice(start, end)}${end < flat.length ? '…' : ''}`
}

/**
 * Tier 1 working-document store. Metadata lives in SQLite; the body lives on disk.
 * All writes share the workspace writer transaction and emit a workspace event.
 */
export class WorkingDocStore {
  readonly #db: DatabaseSync
  readonly #root: string

  constructor(db: DatabaseSync, private readonly deps: WorkingDocDeps) {
    this.#db = db
    this.#root = deps.root
    mkdirSync(this.#root, { recursive: true })
    const stat = lstatSync(this.#root)
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new WorkingDocError('WORKING_ROOT_UNSAFE', '过程文档根目录不是安全的常规目录')
  }

  // ── Reads ────────────────────────────────────────────────────────────────

  get(docId: string): WorkingDocMeta | null {
    if (!UUID_RE.test(docId)) return null
    const row = this.#db.prepare('SELECT * FROM working_docs WHERE doc_id=?').get(docId)
    return row ? this.#meta(row) : null
  }

  /** Find a scope-bound process document without relying on a truncated directory listing. */
  findByScope(topicId: string, kind: WorkingDocKind, scope: string, includeArchived = true): WorkingDocMeta | null {
    const row = this.#db.prepare(`SELECT * FROM working_docs WHERE topic_id=? AND kind=? AND scope=?
      AND (?=1 OR state='active') ORDER BY updated_at DESC, rowid DESC LIMIT 1`)
      .get(topicId, kind, scope, includeArchived ? 1 : 0)
    return row ? this.#meta(row) : null
  }

  require(docId: string, topicId: string): WorkingDocMeta {
    const cleaned = docId.trim().replace(/(?:…|\.{3})$/, '')
    let meta = this.get(cleaned)
    if (!meta && /^[a-f\d-]{8,35}$/i.test(cleaned)) {
      const rows = this.#db.prepare('SELECT * FROM working_docs WHERE topic_id=? AND doc_id LIKE ? LIMIT 2')
        .all(topicId, `${cleaned}%`)
      if (rows.length > 1) throw new WorkingDocError('DOC_AMBIGUOUS', `过程文档前缀 ${cleaned} 匹配到多份文档，请提供完整 docId`)
      if (rows.length === 1) meta = this.#meta(rows[0]!)
    }
    if (!meta) throw new WorkingDocError('DOC_NOT_FOUND', '过程文档不存在')
    if (meta.topicId !== topicId) throw new WorkingDocError('DOC_SCOPE_DENIED', '只能读写本会话绑定课题的过程文档')
    return meta
  }

  list(query: { readonly topicId: string; readonly kind?: WorkingDocKind; readonly includeArchived?: boolean; readonly limit?: number }): WorkingDocMeta[] {
    const limit = clamp(query.limit, LIST_DEFAULT, LIST_MAX)
    const rows = this.#db.prepare(`SELECT * FROM working_docs WHERE topic_id=? AND (? IS NULL OR kind=?)
      AND (?=1 OR state='active') ORDER BY pinned DESC, updated_at DESC, rowid DESC LIMIT ?`)
      .all(query.topicId, query.kind ?? null, query.kind ?? null, query.includeArchived ? 1 : 0, limit)
    return rows.map(row => this.#meta(row))
  }

  read(docId: string, topicId: string, options: { readonly offset?: number; readonly limit?: number } = {}): WorkingDocRead {
    const meta = this.require(docId, topicId)
    const offset = options.offset === undefined ? 1 : clamp(options.offset, 1, Number.MAX_SAFE_INTEGER)
    const limit = clamp(options.limit, READ_DEFAULT, READ_MAX)
    const full = this.#readText(meta)
    const lines = full.text === '' ? [] : full.text.replace(/\r\n?/g, '\n').split('\n')
    if (lines.length === 0) return { meta, offset, text: '', eof: true }
    const start = offset - 1
    if (start >= lines.length) return { meta, offset, text: '', eof: true }
    const page = lines.slice(start, start + limit)
    const eof = start + page.length >= lines.length
    return {
      meta,
      offset,
      text: page.join('\n'),
      eof,
      ...(eof ? {} : { nextOffset: offset + page.length }),
    }
  }

  readBytes(docId: string, topicId: string): Buffer {
    const meta = this.require(docId, topicId)
    const target = this.#docFile(meta)
    const stat = lstatSync(target, { throwIfNoEntry: false })
    if (!stat || !stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) {
      throw new WorkingDocError('DOC_NOT_FOUND', '过程文档正文不存在或不可安全读取')
    }
    return readFileSync(target)
  }

  search(query: { readonly topicId: string; readonly query: string; readonly kind?: WorkingDocKind; readonly includeArchived?: boolean; readonly limit?: number }): WorkingDocSearchResult {
    const plan = searchPlan(query.query)
    if (!plan.terms.length) return { hits: [], degraded: false }
    const limit = clamp(query.limit, LIST_DEFAULT, LIST_MAX)
    const archived = query.includeArchived ? 1 : 0
    let rows: unknown[]
    let degraded = false
    let reason: string | undefined
    if (plan.fts) {
      try {
        rows = this.#db.prepare(`SELECT d.* FROM working_docs_fts f JOIN working_docs d ON d.doc_id=f.doc_id
          WHERE working_docs_fts MATCH ? AND d.topic_id=? AND (? IS NULL OR d.kind=?) AND (?=1 OR d.state='active')
          ORDER BY f.rank, d.pinned DESC, d.updated_at DESC LIMIT ?`)
          .all(plan.match, query.topicId, query.kind ?? null, query.kind ?? null, archived, limit)
      } catch {
        degraded = true
        reason = '本地全文索引不可用，已回退子串匹配'
        rows = this.#substringSearch(plan.terms, query.topicId, query.kind, archived, limit)
      }
    } else {
      // Short queries cannot use the trigram index; substring matching is the intended path, not a degradation.
      rows = this.#substringSearch(plan.terms, query.topicId, query.kind, archived, limit)
    }
    const hits: WorkingDocHit[] = []
    for (const row of rows) {
      const meta = this.#meta(row as Record<string, unknown>)
      let excerpt = ''
      try { excerpt = excerptOf(this.#readText(meta).text, plan.terms) } catch { excerpt = '' }
      hits.push({ meta, excerpt: excerpt || meta.title })
    }
    return { hits, degraded, ...(reason ? { reason } : {}) }
  }

  #substringSearch(terms: readonly string[], topicId: string, kind: WorkingDocKind | undefined, archived: number, limit: number): unknown[] {
    const predicate = terms.map(() => 'instr(lower(f.terms), ?) > 0').join(' OR ')
    return this.#db.prepare(`SELECT d.* FROM working_docs_fts f JOIN working_docs d ON d.doc_id=f.doc_id
      WHERE (${predicate}) AND d.topic_id=? AND (? IS NULL OR d.kind=?) AND (?=1 OR d.state='active')
      ORDER BY d.pinned DESC, d.updated_at DESC LIMIT ?`)
      .all(...terms, topicId, kind ?? null, kind ?? null, archived, limit)
  }

  // ── Writes ───────────────────────────────────────────────────────────────

  create(input: WorkingDocCreateInput): WorkingDocMeta {
    const title = this.#title(input.title)
    if (!isWorkingDocKind(input.kind)) throw new WorkingDocError('INVALID_ARGS', '未知过程文档类型')
    if (input.docId !== undefined) return this.overwrite(input, title)
    if (input.kind === 'file') throw new WorkingDocError('INVALID_ARGS', 'file 类文档请用 registerFile 登记已有文件')
    const text = typeof input.text === 'string' ? input.text : ''
    if (!text.trim()) throw new WorkingDocError('INVALID_ARGS', '过程文档正文不能为空')
    if (Buffer.byteLength(text) > WORKING_DOC_TEXT_LIMIT) throw new WorkingDocError('DOC_TOO_LARGE', '过程文档正文超过 2 MiB')
    this.#checkSecrets(text)
    const scope = input.kind === 'state' ? this.#stateScope(input.scope) : input.scope
    const normalized = input.kind === 'state' ? this.#stateText(text) : text
    const filename = this.#filename(input.filename, input.kind)
    const docId = randomUUID()
    const now = Date.now()
    return this.deps.transaction(() => {
      this.#requireTopic(input.topicId)
      if (input.linkedObjectId !== undefined) this.#assertLink(input.topicId, input.linkedObjectId)
      if (input.kind === 'state') this.#archiveScope(input.topicId, scope!)
      const meta: WorkingDocMeta = {
        docId, topicId: input.topicId, kind: input.kind, title, filename, revision: 1,
        state: 'active', pinned: input.pinned === true,
        ...(input.linkedObjectId ? { linkedObjectId: input.linkedObjectId } : {}),
        origin: input.origin, bytes: Buffer.byteLength(normalized), lineCount: countLines(normalized), updatedAt: now,
        ...(scope ? { scope } : {}),
      }
      this.#writeBody(meta, normalized)
      this.#insert(meta, normalized)
      this.deps.appendEvent('working-doc-created', { docId, topicId: meta.topicId, kind: meta.kind })
      return meta
    })
  }

  private overwrite(input: WorkingDocCreateInput, title: string): WorkingDocMeta {
    const text = typeof input.text === 'string' ? input.text : ''
    if (!text.trim()) throw new WorkingDocError('INVALID_ARGS', '过程文档正文不能为空')
    if (Buffer.byteLength(text) > WORKING_DOC_TEXT_LIMIT) throw new WorkingDocError('DOC_TOO_LARGE', '过程文档正文超过 2 MiB')
    this.#checkSecrets(text)
    const current = this.require(input.docId!, input.topicId)
    if (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision !== current.revision) {
      throw new WorkingDocError('VERSION_CONFLICT', '过程文档已更新，请重新读取')
    }
    if (current.kind !== input.kind) throw new WorkingDocError('INVALID_ARGS', '不能更改已有过程文档的类型')
    const scope = current.kind === 'state' ? this.#stateScope(input.scope ?? current.scope) : current.scope
    const normalized = current.kind === 'state' ? this.#stateText(text) : text
    const filename = current.filename
    return this.deps.transaction(() => {
      this.#requireTopic(input.topicId)
      if (input.linkedObjectId !== undefined) this.#assertLink(input.topicId, input.linkedObjectId)
      const meta: WorkingDocMeta = {
        ...current, title: title || current.title, filename, revision: current.revision + 1,
        state: 'active', pinned: input.pinned ?? current.pinned,
        ...(input.linkedObjectId ? { linkedObjectId: input.linkedObjectId } : {}),
        origin: input.origin, bytes: Buffer.byteLength(normalized), lineCount: countLines(normalized),
        updatedAt: Date.now(), ...(scope ? { scope } : {}),
      }
      this.#writeBody(meta, normalized)
      this.#updateRow(meta, normalized)
      this.deps.appendEvent('working-doc-updated', { docId: meta.docId, topicId: meta.topicId, action: 'overwrite' })
      return meta
    })
  }

  registerFile(input: WorkingDocRegisterFileInput): WorkingDocMeta {
    const title = this.#title(input.title)
    const topicId = input.topicId
    this.#requireTopic(topicId)
    const source = this.#resolveSource(input.sourcePath)
    let stat: ReturnType<typeof statSync>
    try { stat = statSync(source) } catch (cause) { throw new WorkingDocError('SOURCE_NOT_FOUND', '登记的文件不存在', cause) }
    if (!stat.isFile()) throw new WorkingDocError('SOURCE_NOT_FILE', '只能登记常规文件')
    const lstat = lstatSync(source)
    if (lstat.isSymbolicLink()) throw new WorkingDocError('SOURCE_LINK', '不能登记符号链接')
    if (lstat.nlink !== 1) throw new WorkingDocError('SOURCE_LINK', '不能登记多硬链接文件')
    if (stat.size > WORKING_DOC_FILE_LIMIT) throw new WorkingDocError('FILE_TOO_LARGE', '登记文件超过 64 MiB')
    const filename = this.#filename(input.filename ?? basename(source), 'file')
    const docId = randomUUID()
    const now = Date.now()
    const meta: WorkingDocMeta = {
      docId, topicId, kind: 'file', title, filename, revision: 1, state: 'active', pinned: false,
      ...(input.linkedObjectId ? { linkedObjectId: input.linkedObjectId } : {}),
      origin: input.origin, bytes: stat.size, lineCount: 0, updatedAt: now,
    }
    if (input.linkedObjectId) this.#assertLink(topicId, input.linkedObjectId)
    return this.deps.transaction(() => {
      const target = this.#docFile(meta)
      this.#ensureDir(dirname(target))
      const stage = join(dirname(target), `.copy-${randomUUID()}`)
      copyFileSync(source, stage)
      renameSync(stage, target)
      this.#insert(meta, '')
      this.deps.appendEvent('working-doc-created', { docId, topicId, kind: 'file' })
      return meta
    })
  }

  update(docId: string, topicId: string, patch: WorkingDocPatch, expectedRevision: number): WorkingDocMeta {
    const current = this.require(docId, topicId)
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision !== current.revision) {
      throw new WorkingDocError('VERSION_CONFLICT', '过程文档已更新，请重新读取')
    }
    const title = patch.title === undefined ? current.title : this.#title(patch.title)
    if (patch.linkedObjectId !== undefined && patch.linkedObjectId !== null) this.#assertLink(topicId, patch.linkedObjectId)
    if (patch.state === 'active' && current.kind === 'state' && current.state === 'archived' && current.scope) {
      const active = this.#db.prepare("SELECT doc_id FROM working_docs WHERE topic_id=? AND kind='state' AND scope=? AND state='active' AND doc_id<>?").get(topicId, current.scope, docId)
      if (active) throw new WorkingDocError('STATE_ALREADY_ACTIVE', '同一 scope 已有活跃 STATE，先归档它再恢复')
    }
    const next: WorkingDocMeta = {
      ...current,
      title,
      pinned: patch.pinned ?? current.pinned,
      state: patch.state ?? current.state,
      revision: current.revision + 1,
      updatedAt: Date.now(),
      ...(patch.linkedObjectId === null ? {} : patch.linkedObjectId ? { linkedObjectId: patch.linkedObjectId } : {}),
    }
    if (patch.linkedObjectId === null) delete (next as { linkedObjectId?: string }).linkedObjectId
    return this.deps.transaction(() => {
      this.#requireTopic(topicId)
      this.#updateRow(next, null)
      this.deps.appendEvent('working-doc-updated', { docId, topicId, action: 'manage' })
      return next
    })
  }

  /** Remove a document row and body; only used by retention tests and explicit destructive maintenance. */
  delete(docId: string, topicId: string): void {
    const meta = this.require(docId, topicId)
    this.deps.transaction(() => {
      this.#db.prepare('DELETE FROM working_docs WHERE doc_id=?').run(docId)
      this.#db.prepare('DELETE FROM working_docs_fts WHERE doc_id=?').run(docId)
      this.deps.appendEvent('working-doc-deleted', { docId, topicId })
    })
    rmSync(dirname(this.#docFile(meta)), { recursive: true, force: true })
  }

  // ── Internals ────────────────────────────────────────────────────────────

  #requireTopic(topicId: string) {
    if (!this.#db.prepare('SELECT 1 FROM topics WHERE id=?').get(topicId)) throw new WorkingDocError('UNKNOWN_TOPIC', '课题不存在')
  }

  #title(value: unknown): string {
    const title = typeof value === 'string' ? value.trim() : ''
    if (!title) throw new WorkingDocError('INVALID_ARGS', '过程文档标题不能为空')
    if (title.length > TITLE_LIMIT) throw new WorkingDocError('INVALID_ARGS', `过程文档标题不能超过 ${TITLE_LIMIT} 字`)
    return title
  }

  #filename(value: string | undefined, kind: WorkingDocKind): string {
    const raw = value?.trim() || (kind === 'file' ? 'file.bin' : `${kind}.md`)
    const parts = raw.split('/')
    if (parts.length !== 1 || !/^[\w-][\w.-]{0,127}$/.test(raw) || raw.endsWith('.') || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(raw)) {
      throw new WorkingDocError('INVALID_NAME', '过程文档文件名无效')
    }
    return raw
  }

  #stateScope(scope: string | undefined): string {
    const value = typeof scope === 'string' ? scope.trim() : ''
    if (!value) throw new WorkingDocError('INVALID_ARGS', 'state 类文档必须提供 scope')
    if (value.length > 160) throw new WorkingDocError('INVALID_ARGS', 'state scope 过长')
    return value
  }

  #stateText(text: string): string {
    const check = validateCompactStateSheet(text)
    if (!check.ok) throw new WorkingDocError(check.code, check.message)
    return check.normalized
  }

  #checkSecrets(text: string) {
    const scan = scanSecretsLinear(text)
    if (!scan.clean) throw new WorkingDocError('SECRET_DETECTED', `过程文档疑似包含凭据（${scan.findings.map(f => f.rule).join('、')}），已拒绝写入`)
  }

  #assertLink(topicId: string, objectId: string) {
    if (!UUID_RE.test(objectId) || !this.deps.isActiveObject(topicId, objectId)) {
      throw new WorkingDocError('OBJECT_NOT_FOUND', '关联对象不是本课题的活跃 Object')
    }
  }

  #archiveScope(topicId: string, scope: string) {
    const rows = this.#db.prepare("SELECT * FROM working_docs WHERE topic_id=? AND kind='state' AND scope=? AND state='active'").all(topicId, scope)
    for (const row of rows) {
      const meta = this.#meta(row)
      this.#updateRow({ ...meta, state: 'archived', revision: meta.revision + 1, updatedAt: Date.now() }, null)
    }
  }

  #readText(meta: WorkingDocMeta): { text: string; binary: boolean } {
    const target = this.#docFile(meta)
    const stat = lstatSync(target, { throwIfNoEntry: false })
    if (!stat || !stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) {
      throw new WorkingDocError('DOC_NOT_FOUND', '过程文档正文不存在或不可安全读取')
    }
    if (meta.kind === 'file') {
      const bytes = readFileSync(target)
      const text = bytes.toString('utf8')
      return Buffer.from(text).equals(bytes) && !bytes.includes(0) ? { text, binary: false } : { text: '', binary: true }
    }
    return { text: readFileSync(target, 'utf8'), binary: false }
  }

  /** Full document text for context injection; `file` bodies stay out of the prompt. */
  text(meta: WorkingDocMeta): string {
    return this.#readText(meta).text
  }

  #docFile(meta: WorkingDocMeta): string {
    return join(workingTopicDir(this.#root, meta.topicId), meta.docId, meta.filename)
  }

  #writeBody(meta: WorkingDocMeta, text: string) {
    const target = this.#docFile(meta)
    this.#ensureDir(dirname(target))
    const stage = join(dirname(target), `.write-${randomUUID()}`)
    writeFileSync(stage, text, { flag: 'wx' })
    renameSync(stage, target)
  }

  #ensureDir(dir: string) {
    if (!existsSync(this.#root)) mkdirSync(this.#root, { recursive: true })
    const rel = relative(this.#root, dir)
    if (rel.startsWith('..') || resolve(this.#root, rel) !== resolve(dir)) throw new WorkingDocError('INVALID_NAME', '过程文档路径越界')
    let cursor = this.#root
    for (const part of rel.split(sep).filter(Boolean)) {
      cursor = join(cursor, part)
      const stat = lstatSync(cursor, { throwIfNoEntry: false })
      if (!stat) mkdirSync(cursor)
      else if (!stat.isDirectory() || stat.isSymbolicLink()) throw new WorkingDocError('WORKING_ROOT_UNSAFE', '过程文档目录不是安全的常规目录')
    }
  }

  #resolveSource(sourcePath: string): string {
    const raw = typeof sourcePath === 'string' ? sourcePath.trim() : ''
    if (!raw) throw new WorkingDocError('INVALID_ARGS', 'sourcePath 不能为空')
    if (raw.includes('\0') || raw.startsWith('/') || /^[A-Za-z]:[\\/]/.test(raw)) throw new WorkingDocError('INVALID_NAME', 'sourcePath 必须是数据根相对路径')
    const parts = raw.replaceAll('\\', '/').split('/')
    if (parts.some(part => !part || part === '..' || part.startsWith('.'))) throw new WorkingDocError('INVALID_NAME', 'sourcePath 不能包含隐藏段或越界段')
    const root = resolve(this.#root, '..')
    const target = resolve(root, ...parts)
    if (relative(root, target).startsWith('..')) throw new WorkingDocError('INVALID_NAME', 'sourcePath 超出数据根')
    // Reject links before following any component, including Windows directory junctions.
    let cursor = root
    for (const part of parts) {
      cursor = join(cursor, part)
      const entry = lstatSync(cursor, { throwIfNoEntry: false })
      if (!entry) throw new WorkingDocError('SOURCE_NOT_FOUND', '登记的文件不存在')
      if (entry.isSymbolicLink()) throw new WorkingDocError('SOURCE_LINK', '不能登记链接或链接目录中的文件')
    }
    return target
  }

  #meta(row: unknown): WorkingDocMeta {
    const raw = row as Record<string, unknown>
    const parsed = JSON.parse(String(raw.doc)) as WorkingDocMeta
    return { ...parsed, docId: String(raw.doc_id), topicId: String(raw.topic_id), revision: Number(raw.revision), updatedAt: Number(raw.updated_at) }
  }

  #insert(meta: WorkingDocMeta, text: string) {
    this.#db.prepare(`INSERT INTO working_docs(doc_id,topic_id,kind,title,filename,revision,state,pinned,scope,linked_object_id,origin,bytes,line_count,updated_at,doc)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      meta.docId, meta.topicId, meta.kind, meta.title, meta.filename, meta.revision, meta.state,
      meta.pinned ? 1 : 0, meta.scope ?? null, meta.linkedObjectId ?? null, JSON.stringify(meta.origin),
      meta.bytes, meta.lineCount, meta.updatedAt, JSON.stringify(meta),
    )
    this.#db.prepare('INSERT INTO working_docs_fts(doc_id,title,terms) VALUES(?,?,?)').run(
      meta.docId, meta.title, `${meta.title}\n${text}`.toLowerCase(),
    )
  }

  #updateRow(meta: WorkingDocMeta, text: string | null) {
    this.#db.prepare(`UPDATE working_docs SET kind=?,title=?,filename=?,revision=?,state=?,pinned=?,scope=?,linked_object_id=?,origin=?,bytes=?,line_count=?,updated_at=?,doc=? WHERE doc_id=?`).run(
      meta.kind, meta.title, meta.filename, meta.revision, meta.state, meta.pinned ? 1 : 0,
      meta.scope ?? null, meta.linkedObjectId ?? null, JSON.stringify(meta.origin), meta.bytes, meta.lineCount,
      meta.updatedAt, JSON.stringify(meta), meta.docId,
    )
    this.#db.prepare('DELETE FROM working_docs_fts WHERE doc_id=?').run(meta.docId)
    const body = text ?? this.#readText(meta).text
    this.#db.prepare('INSERT INTO working_docs_fts(doc_id,title,terms) VALUES(?,?,?)').run(
      meta.docId, meta.title, `${meta.title}\n${body}`.toLowerCase(),
    )
  }
}

/** A working document joined with its full body, used by resource and bridge read paths. */
export function readWorkingDoc(store: WorkingDocStore, docId: string, topicId: string): WorkingDoc {
  const meta = store.require(docId, topicId)
  return { ...meta, text: store.text(meta) }
}
