import { createHash, randomUUID } from 'node:crypto'
import type { DatabaseSync, SQLOutputValue } from 'node:sqlite'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { CondenseStatus, IngestActiveStage, IngestJob, MaterialSource, MaterialSourceInput, UploadSegment, UploadSegmentInput } from '@werden-science/dsh-contracts'

const active = "('parsing','deriving','embedding','condensing')"
const condenseOutcomes: readonly CondenseStatus[] = ['done', 'skipped', 'degraded']
const jobsTable = (name: string) => `CREATE TABLE ${name} (
  job_id TEXT PRIMARY KEY, source_id TEXT NOT NULL UNIQUE REFERENCES material_sources(source_id), source_sha256 TEXT NOT NULL,
  stage TEXT NOT NULL CHECK(stage IN ('queued','parsing','deriving','embedding','condensing','ready','degraded','failed','paused')),
  parse_done INTEGER NOT NULL DEFAULT 0, derive_done INTEGER NOT NULL DEFAULT 0, embed_done INTEGER NOT NULL DEFAULT 0,
  embed_degraded INTEGER NOT NULL DEFAULT 0, condense_done INTEGER NOT NULL DEFAULT 0,
  condense_status TEXT NOT NULL DEFAULT 'pending' CHECK(condense_status IN ('pending','done','skipped','degraded')), condense_reason TEXT,
  extractor TEXT, parse_reason TEXT, force_reparse INTEGER NOT NULL DEFAULT 0, reparse_requested_at INTEGER,
  priority INTEGER NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0,
  error_code TEXT, error_message TEXT, started_at INTEGER, updated_at INTEGER NOT NULL
)`
const legacyJobColumns = 'job_id,source_id,source_sha256,stage,parse_done,derive_done,embed_done,extractor,priority,attempts,error_code,error_message,started_at,updated_at'
const schema = `
CREATE TABLE IF NOT EXISTS material_sources (
  source_id TEXT PRIMARY KEY, source_kind TEXT NOT NULL CHECK(source_kind IN ('paper','image','document')),
  blob_sha256 TEXT NOT NULL, file_ext TEXT NOT NULL, byte_size INTEGER NOT NULL,
  active_parse_id TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, doc TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS upload_segments (
  id TEXT PRIMARY KEY, anchor_id TEXT NOT NULL UNIQUE, source_id TEXT NOT NULL REFERENCES material_sources(source_id),
  source_sha256 TEXT NOT NULL, modality TEXT NOT NULL CHECK(modality IN ('image','text')), text TEXT NOT NULL,
  start_byte INTEGER NOT NULL, end_byte INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS upload_segments_source ON upload_segments(source_id,source_sha256,start_byte,end_byte);
CREATE TABLE IF NOT EXISTS ingest_control (id INTEGER PRIMARY KEY CHECK(id=1), paused INTEGER NOT NULL);
INSERT OR IGNORE INTO ingest_control(id, paused) VALUES (1,0);`

const jobQuery = `SELECT j.*, s.source_kind, json_extract(s.doc,'$.title') AS title
  FROM ingest_jobs j JOIN material_sources s USING(source_id)`
const scheduleOrder = 'ORDER BY j.priority DESC, j.rowid'
const textOrNull = (value: SQLOutputValue | undefined) => value == null ? null : String(value)

function readJob(row: Record<string, SQLOutputValue>): IngestJob {
  return {
    jobId: String(row.job_id), sourceId: String(row.source_id), sourceKind: row.source_kind as IngestJob['sourceKind'],
    sourceSha256: String(row.source_sha256), title: String(row.title), stage: row.stage as IngestJob['stage'],
    parseDone: Boolean(row.parse_done), deriveDone: Boolean(row.derive_done), embedDone: Boolean(row.embed_done),
    condenseDone: Boolean(row.condense_done), condenseStatus: row.condense_status as CondenseStatus, condenseReason: textOrNull(row.condense_reason),
    extractor: textOrNull(row.extractor), parseReason: textOrNull(row.parse_reason), priority: Number(row.priority), attempts: Number(row.attempts),
    forceReparse: Boolean(row.force_reparse), reparseRequestedAt: row.reparse_requested_at == null ? null : Number(row.reparse_requested_at),
    errorCode: textOrNull(row.error_code), errorMessage: textOrNull(row.error_message),
    startedAt: row.started_at == null ? null : Number(row.started_at), updatedAt: Number(row.updated_at),
  }
}

/** Only Facts owns the SQLite writer lease. Its transaction also commits and dispatches our events. */
export class MaterialIngestStore {
  constructor(
    private readonly db: DatabaseSync,
    private readonly transaction: <T>(body: () => T) => T,
    private readonly notify: (payload: Record<string, unknown>) => void,
  ) {
    db.exec(schema)
    this.migrateJobs()
    const recovered = db.prepare(`UPDATE ingest_jobs SET stage=?, updated_at=? WHERE stage IN ${active}`)
      .run(this.waitingStage(), Date.now()).changes
    if (recovered) this.notify({ action: 'recover', recovered: Number(recovered) })
  }

  /** v7 adds the knowledge stage. SQLite cannot widen a CHECK in place, so rebuild once inside the open transaction. */
  private migrateJobs() {
    const current = this.db.prepare("SELECT sql FROM sqlite_schema WHERE type='table' AND name='ingest_jobs'").get()
    if (!current) this.db.exec(jobsTable('ingest_jobs'))
    else if (!String(current.sql).includes("'condensing'")) {
      // Nothing references ingest_jobs, so a copy-and-swap keeps every foreign key intact.
      this.db.exec(`${jobsTable('ingest_jobs_v7')};
        INSERT INTO ingest_jobs_v7(${legacyJobColumns}) SELECT ${legacyJobColumns} FROM ingest_jobs ORDER BY rowid;
        DROP TABLE ingest_jobs; ALTER TABLE ingest_jobs_v7 RENAME TO ingest_jobs;`)
    }
    if (!this.db.prepare('PRAGMA table_info(ingest_jobs)').all().some(c => c.name === 'parse_reason')) this.db.exec('ALTER TABLE ingest_jobs ADD COLUMN parse_reason TEXT')
    // Explicit re-parse request: set by the route, cleared when the new parse is published.
    const columns = this.db.prepare('PRAGMA table_info(ingest_jobs)').all().map(c => String(c.name))
    if (!columns.includes('force_reparse')) this.db.exec('ALTER TABLE ingest_jobs ADD COLUMN force_reparse INTEGER NOT NULL DEFAULT 0')
    if (!columns.includes('reparse_requested_at')) this.db.exec('ALTER TABLE ingest_jobs ADD COLUMN reparse_requested_at INTEGER')
    this.db.exec('CREATE INDEX IF NOT EXISTS ingest_schedule ON ingest_jobs(stage, priority DESC)')
  }

  getSource(sourceId: string): MaterialSource | null {
    const row = this.db.prepare('SELECT * FROM material_sources WHERE source_id=?').get(sourceId)
    if (!row) return null
    return {
      sourceId, sourceKind: row.source_kind as MaterialSource['sourceKind'], blobSha256: String(row.blob_sha256),
      fileExt: String(row.file_ext), byteSize: Number(row.byte_size), title: JSON.parse(String(row.doc)).title,
      activeParseId: textOrNull(row.active_parse_id), createdAt: Number(row.created_at), updatedAt: Number(row.updated_at),
    }
  }

  saveUploadSegments(sourceId: string, expectedSha: string, segments: readonly UploadSegmentInput[]): void {
    this.transaction(() => {
      const source = this.getSource(sourceId)
      if (!source || source.blobSha256 !== expectedSha) return
      if (source.sourceKind === 'paper') throw new HarnessError('Expected a direct upload', 'INVALID_UPLOAD_SOURCE')
      this.db.prepare('DELETE FROM upload_segments WHERE source_id=? AND source_sha256=?').run(sourceId, expectedSha)
      const insert = this.db.prepare(`INSERT INTO upload_segments(id,anchor_id,source_id,source_sha256,modality,text,start_byte,end_byte)
        VALUES(?,?,?,?,?,?,?,?)`)
      const ids = new Set<string>()
      for (const { text, modality, start, end } of segments) {
        const validRange = Number.isSafeInteger(start) && Number.isSafeInteger(end) && start >= 0 && start < end && end <= source.byteSize
        const validModality = source.sourceKind === 'image' ? modality === 'image' && start === 0 && end === source.byteSize : modality === 'text'
        if (!validRange || !validModality || typeof text !== 'string') throw new HarnessError('Invalid upload segment or byte offsets', 'INVALID_UPLOAD_SEGMENT')
        const key = createHash('sha256').update(JSON.stringify([sourceId, expectedSha, modality, start, end])).digest('hex')
        if (ids.has(key)) throw new HarnessError('Duplicate upload segment range', 'INVALID_UPLOAD_SEGMENT')
        ids.add(key)
        insert.run(`upload-segment-${key}`, `upload-anchor-${key}`, sourceId, expectedSha, modality, text, start, end)
      }
    })
  }

  uploadSegments(sourceId: string): UploadSegment[] {
    return this.db.prepare(`SELECT u.* FROM upload_segments u JOIN material_sources s USING(source_id)
      WHERE source_id=? AND u.source_sha256=s.blob_sha256 AND s.source_kind!='paper' ORDER BY start_byte,end_byte`)
      .all(sourceId).map(row => ({
        id: String(row.id), anchorId: String(row.anchor_id), sourceId, sourceSha256: String(row.source_sha256),
        modality: row.modality as UploadSegment['modality'], text: String(row.text), start: Number(row.start_byte), end: Number(row.end_byte),
      }))
  }

  list(): IngestJob[] { return this.db.prepare(`${jobQuery} ${scheduleOrder}`).all().map(readJob) }

  enqueue(input: MaterialSourceInput): IngestJob {
    const { sourceId, sourceKind, fileExt, byteSize, title } = input
    if (!sourceId.trim() || !['paper','image','document'].includes(sourceKind) || !/^[a-f0-9]{64}$/i.test(input.blobSha256)
      || !/^\.?[a-z0-9]+$/i.test(fileExt) || !Number.isSafeInteger(byteSize) || byteSize < 0) {
      throw new HarnessError('Invalid material source identity, extension or byte size', 'INVALID_MATERIAL_SOURCE')
    }
    const sha = input.blobSha256.toLowerCase()
    return this.transaction(() => {
      const now = Date.now()
      const previous = this.getSource(sourceId)
      const changed = !previous || previous.blobSha256 !== sha
      if (changed || previous.sourceKind !== sourceKind || previous.title !== title || previous.fileExt !== fileExt || previous.byteSize !== byteSize) {
        this.db.prepare(`INSERT INTO material_sources(source_id,source_kind,blob_sha256,file_ext,byte_size,active_parse_id,created_at,updated_at,doc)
          VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(source_id) DO UPDATE SET source_kind=excluded.source_kind,blob_sha256=excluded.blob_sha256,
          file_ext=excluded.file_ext,byte_size=excluded.byte_size,active_parse_id=excluded.active_parse_id,updated_at=excluded.updated_at,doc=excluded.doc`)
          .run(sourceId, sourceKind, sha, fileExt, byteSize, changed ? null : previous.activeParseId, now, now, JSON.stringify({title}))
        if (changed) {
          this.db.prepare('DELETE FROM ingest_jobs WHERE source_id=?').run(sourceId)
          this.db.prepare(`INSERT INTO ingest_jobs(job_id,source_id,source_sha256,stage,updated_at) VALUES(?,?,?,?,?)`)
            .run(randomUUID(), sourceId, sha, this.waitingStage(), now)
        }
        this.notify({ action: 'enqueue', sourceId })
      }
      return readJob(this.db.prepare(`${jobQuery} WHERE j.source_id=?`).get(sourceId)!)
    })
  }

  isPaused(): boolean { return Boolean(this.db.prepare('SELECT paused FROM ingest_control WHERE id=1').get()!.paused) }
  private waitingStage(): 'paused' | 'queued' { return this.isPaused() ? 'paused' : 'queued' }

  setPaused(paused: boolean): void {
    this.transaction(() => {
      if (this.isPaused() === paused) return
      this.db.prepare('UPDATE ingest_control SET paused=? WHERE id=1').run(Number(paused))
      this.db.prepare('UPDATE ingest_jobs SET stage=?, updated_at=? WHERE stage=?')
        .run(paused ? 'paused' : 'queued', Date.now(), paused ? 'queued' : 'paused')
      this.notify({ action: paused ? 'pause' : 'resume', paused })
    })
  }

  claim(): IngestJob | null {
    return this.transaction(() => {
      if (this.isPaused() || this.db.prepare(`SELECT 1 FROM ingest_jobs WHERE stage IN ${active} LIMIT 1`).get()) return null
      const row = this.db.prepare(`${jobQuery} WHERE j.stage='queued' ${scheduleOrder} LIMIT 1`).get()
      if (!row) return null
      const job = readJob(row)
      const embedPending = !job.embedDone && !row.embed_degraded
      const stage: IngestActiveStage = !job.parseDone ? 'parsing' : !job.deriveDone ? 'deriving' : embedPending || job.condenseDone ? 'embedding' : 'condensing'
      const now = Date.now()
      this.db.prepare('UPDATE ingest_jobs SET stage=?, attempts=attempts+1,started_at=?,updated_at=? WHERE source_id=?')
        .run(stage, now, now, job.sourceId)
      this.notify({ action: 'claim', sourceId: job.sourceId, stage })
      return { ...job, stage, attempts: job.attempts + 1, startedAt: now, updatedAt: now }
    })
  }

  noteExtractor(sourceId: string, extractor: string, parseReason?: string, expectedSha?: string): void {
    const trimmed = extractor.trim()
    if (!trimmed) return
    this.transaction(() => {
      const reason = parseReason && /^[A-Z][A-Z0-9_]{1,63}$/.test(parseReason) ? parseReason : null
      const result = this.db.prepare(`UPDATE ingest_jobs SET extractor=?,parse_reason=coalesce(?,parse_reason),updated_at=?
        WHERE source_id=? AND stage='parsing' AND source_sha256=coalesce(?,source_sha256)`)
        .run(trimmed, reason, Date.now(), sourceId, expectedSha ?? null)
      if (result.changes) this.notify({ action: 'extractor-selected', sourceId, extractor: trimmed })
    })
  }

  stageDone(sourceId: string, stage: IngestActiveStage, meta: { extractor?: string; parseId?: string; parseReason?: string; condenseStatus?: CondenseStatus; condenseReason?: string } = {}, expectedSha?: string): void {
    this.transaction(() => {
      const row = this.db.prepare('SELECT * FROM ingest_jobs WHERE source_id=? AND stage=? AND source_sha256=coalesce(?,source_sha256)')
        .get(sourceId, stage, expectedSha ?? null)
      if (!row) return
      const now = Date.now()
      let next: IngestJob['stage']
      if (stage === 'condensing') {
        const outcome = meta.condenseStatus ?? 'skipped'
        if (!condenseOutcomes.includes(outcome)) throw new HarnessError('Invalid knowledge condensing outcome', 'INVALID_CONDENSE_STATUS')
        // A degraded embedding finished its fallback path; keep that reason visible on the job.
        next = row.embed_degraded || row.parse_reason ? 'degraded' : 'ready'
        this.db.prepare(`UPDATE ingest_jobs SET condense_done=1,condense_status=?,condense_reason=?,stage=?,updated_at=? WHERE source_id=?`)
          .run(outcome, outcome === 'done' ? null : meta.condenseReason ?? null, next, now, sourceId)
      } else {
        const checkpoint = { parsing: 'parse_done', deriving: 'derive_done', embedding: 'embed_done' }[stage]
        next = stage === 'embedding' && row.condense_done ? (row.parse_reason ? 'degraded' : 'ready') : this.waitingStage()
        this.db.prepare(`UPDATE ingest_jobs SET ${checkpoint}=1,${stage === 'embedding' ? 'embed_degraded=0,' : ''}stage=?,extractor=coalesce(?,extractor),parse_reason=CASE WHEN stage='parsing' THEN ? ELSE parse_reason END,updated_at=? WHERE source_id=?`)
          .run(next, meta.extractor ?? null, stage === 'parsing' && /^[A-Z][A-Z0-9_]{1,63}$/.test(meta.parseReason ?? '') ? meta.parseReason! : null, now, sourceId)
      }
      if (stage === 'parsing' && meta.parseId) {
        // Publishing a new parse is what settles an explicit re-parse request.
        this.db.prepare('UPDATE material_sources SET active_parse_id=?,updated_at=? WHERE source_id=?').run(meta.parseId, now, sourceId)
        this.db.prepare('UPDATE ingest_jobs SET force_reparse=0,reparse_requested_at=NULL WHERE source_id=?').run(sourceId)
      }
      this.notify({ action: 'stage-done', sourceId, completed: stage, stage: next })
    })
  }

  fail(sourceId: string, code: string, message: string, degraded = false, expectedSha?: string): void {
    this.transaction(() => {
      const stage = degraded ? 'degraded' : 'failed'
      const result = this.db.prepare(`UPDATE ingest_jobs SET stage=?,error_code=?,error_message=?,updated_at=?
        WHERE source_id=? AND stage IN ${active} AND source_sha256=coalesce(?,source_sha256)`)
        .run(stage, code, message, Date.now(), sourceId, expectedSha ?? null)
      if (result.changes) this.notify({ action: 'fail', sourceId, stage, errorCode: code })
    })
  }

  /**
   * Vector search is optional. Record why embedding degraded, then let the paper continue to knowledge
   * condensing. A paper whose card is already settled ends as `degraded`, exactly as before v7.
   */
  degradeEmbedding(sourceId: string, code: string, message: string, expectedSha?: string): void {
    this.transaction(() => {
      const row = this.db.prepare(`SELECT condense_done FROM ingest_jobs WHERE source_id=? AND stage='embedding' AND source_sha256=coalesce(?,source_sha256)`)
        .get(sourceId, expectedSha ?? null)
      if (!row) return
      const stage = row.condense_done ? 'degraded' : this.waitingStage()
      this.db.prepare('UPDATE ingest_jobs SET stage=?,embed_degraded=1,error_code=?,error_message=?,updated_at=? WHERE source_id=?')
        .run(stage, code, message, Date.now(), sourceId)
      this.notify({ action: 'fail', sourceId, stage, errorCode: code })
    })
  }

  release(sourceId: string, expectedSha?: string): void {
    this.transaction(() => {
      const stage = this.waitingStage()
      const result = this.db.prepare(`UPDATE ingest_jobs SET stage=?,updated_at=? WHERE source_id=?
        AND stage IN ${active} AND source_sha256=coalesce(?,source_sha256)`).run(stage, Date.now(), sourceId, expectedSha ?? null)
      if (result.changes) this.notify({ action: 'release', sourceId, stage })
    })
  }

  retry(sourceId?: string): void {
    this.transaction(() => {
      const stage = this.waitingStage()
      const result = this.db.prepare(`UPDATE ingest_jobs SET stage=?,embed_degraded=0,error_code=NULL,error_message=NULL,updated_at=?
        WHERE stage IN ('failed','degraded') AND NOT (stage='degraded' AND parse_reason IS NOT NULL AND embed_done=1 AND condense_done=1) AND source_id=coalesce(?,source_id)`).run(stage, Date.now(), sourceId ?? null)
      if (result.changes) this.notify({ action: 'retry', sourceId: sourceId ?? null, stage })
    })
  }

  /**
   * Explicit re-parse of one source: clear every checkpoint so the worker runs the whole pipeline
   * again with the current extractor. Parse versions and `material_sources.active_parse_id` are
   * left alone, so the published version stays readable until the new one is published atomically.
   * `retry()` deliberately only touches failed/degraded jobs; this is the migration path for papers
   * that were parsed by a path we no longer offer.
   */
  reparse(sourceId: string): { queued: boolean; stage: IngestJob['stage']; previousParseId: string | null } {
    return this.transaction(() => {
      const stage = this.waitingStage()
      const row = this.db.prepare(`SELECT j.stage AS stage, s.active_parse_id AS activeParseId
        FROM ingest_jobs j JOIN material_sources s USING(source_id) WHERE j.source_id=?`).get(sourceId) as
        { stage?: string; activeParseId?: string | null } | undefined
      if (!row) return { queued: false, stage, previousParseId: null }
      this.db.prepare(`UPDATE ingest_jobs SET parse_done=0,derive_done=0,embed_done=0,condense_done=0,
        condense_status='pending',condense_reason=NULL,parse_reason=NULL,embed_degraded=0,
        error_code=NULL,error_message=NULL,attempts=0,started_at=NULL,stage=?,updated_at=?,force_reparse=1,reparse_requested_at=?
        WHERE source_id=?`).run(stage, Date.now(), Date.now(), sourceId)
      this.notify({ action: 'reparse', sourceId, stage })
      return { queued: true, stage, previousParseId: textOrNull(row.activeParseId ?? undefined) }
    })
  }

  requeueEmbedding(): number {
    return this.transaction(() => {
      const stage = this.waitingStage()
      const { changes } = this.db.prepare(`UPDATE ingest_jobs SET embed_done=0,embed_degraded=0,stage=?,error_code=NULL,error_message=NULL,updated_at=?
        WHERE derive_done=1 AND stage IN ('ready','degraded','failed')`).run(stage, Date.now())
      const count = Number(changes)
      if (count) this.notify({ action: 'reindex', stage, count })
      return count
    })
  }

  /** Backfill knowledge cards for finished papers. Earlier checkpoints stay untouched. */
  requeueCondensing(sourceId?: string): number {
    return this.transaction(() => {
      const stage = this.waitingStage()
      const { changes } = this.db.prepare(`UPDATE ingest_jobs SET condense_done=0,condense_status='pending',condense_reason=NULL,stage=?,updated_at=?
        WHERE source_id=coalesce(?,source_id) AND derive_done=1 AND stage IN ('ready','degraded')
          AND (embed_done=1 OR embed_degraded=1) AND (condense_done=0 OR condense_status IN ('skipped','degraded'))
          AND source_id IN (SELECT source_id FROM material_sources WHERE source_kind='paper')`).run(stage, Date.now(), sourceId ?? null)
      const count = Number(changes)
      if (count) this.notify({ action: 'requeue-condensing', sourceId: sourceId ?? null, stage, count })
      return count
    })
  }

  /** Papers whose knowledge card still waits for extraction (pending, skipped or degraded). */
  condensePendingCount(): number {
    return Number(this.db.prepare(`SELECT count(*) AS n FROM ingest_jobs j JOIN material_sources s USING(source_id)
      WHERE s.source_kind='paper' AND j.derive_done=1 AND j.condense_status!='done'`).get()!.n)
  }

  prioritize(sourceId: string): void {
    this.transaction(() => {
      const result = this.db.prepare(`UPDATE ingest_jobs SET priority=(SELECT coalesce(max(priority),0)+1 FROM ingest_jobs),updated_at=?
        WHERE source_id=? AND stage IN ('queued','paused')`).run(Date.now(), sourceId)
      if (result.changes) this.notify({ action: 'prioritize', sourceId })
    })
  }
}
