/// <reference lib="esnext.float16" />
import { DatabaseSync } from 'node:sqlite'

export const VECTOR_DIMENSIONS = 768
const bytesPerVector = VECTOR_DIMENSIONS * 2

export interface VectorOwner { kind: 'source' | 'object'; id: string; version: string }
export interface VectorRow {
  materialId: string
  anchorId: string
  modality: string
  /** Identifies a compatible embedding space (provider/model/revision). */
  fingerprint: string
  vector: ArrayLike<number>
  owner?: VectorOwner | undefined
}

export function encodeFloat16(vector: ArrayLike<number>): Uint8Array {
  if (vector.length !== VECTOR_DIMENSIONS) throw new RangeError('Expected a 768-dimensional vector')
  const bytes = new Uint8Array(bytesPerVector)
  const view = new DataView(bytes.buffer)
  let nonzero = false
  for (let i = 0; i < vector.length; ++i) {
    view.setFloat16(i * 2, vector[i]!, true)
    const value = view.getFloat16(i * 2, true)
    if (!Number.isFinite(value)) throw new RangeError('Non-finite Float16 component')
    nonzero ||= value !== 0
  }
  if (!nonzero) throw new RangeError('Zero vector after quantization')
  return bytes
}

export function decodeFloat16(bytes: Uint8Array): Float32Array {
  if (bytes.byteLength !== bytesPerVector) throw new RangeError('Invalid Float16 blob length')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  return Float32Array.from({length: VECTOR_DIMENSIONS}, (_, i) => view.getFloat16(i * 2, true))
}

/** Rebuildable derived data. The caller owns path resolution and disposal. */
export class VectorIndex {
  private readonly db: DatabaseSync

  constructor(path: string) {
    this.db = new DatabaseSync(path)
    try {
      this.db.exec(`CREATE TABLE IF NOT EXISTS digup_vectors (
        materialId TEXT NOT NULL, fingerprint TEXT NOT NULL, anchorId TEXT NOT NULL, modality TEXT NOT NULL,
        vector BLOB NOT NULL CHECK(length(vector) = ${bytesPerVector}),
        PRIMARY KEY(materialId, fingerprint, anchorId, modality)
      ) STRICT, WITHOUT ROWID`)
      if (!this.db.prepare('PRAGMA table_info(digup_vectors)').all().some(column => column.name === 'ownerId')) {
        this.db.exec('ALTER TABLE digup_vectors ADD COLUMN ownerId TEXT; ALTER TABLE digup_vectors ADD COLUMN ownerKind TEXT; ALTER TABLE digup_vectors ADD COLUMN ownerVersion TEXT')
      }
      this.db.exec('CREATE INDEX IF NOT EXISTS digup_vectors_owner ON digup_vectors(ownerKind,ownerId)')
    } catch (error) {
      this.db.close()
      throw error
    }
  }

  private writeRows(rows: Iterable<VectorRow>, clear?: () => void): number {
    const put = this.db.prepare('INSERT OR REPLACE INTO digup_vectors(materialId,fingerprint,anchorId,modality,vector,ownerKind,ownerId,ownerVersion) VALUES (?,?,?,?,?,?,?,?)')
    this.db.exec('BEGIN IMMEDIATE')
    try {
      clear?.()
      const keysWritten = new Set<string>()
      for (const row of rows) {
        const keys = [row.materialId, row.fingerprint, row.anchorId, row.modality]
        if (keys.some(key => !key.trim())) throw new RangeError('Missing vector identity')
        put.run(...keys, encodeFloat16(row.vector), row.owner?.kind ?? null, row.owner?.id ?? null, row.owner?.version ?? null)
        keysWritten.add(JSON.stringify(keys))
      }
      this.db.exec('COMMIT')
      return keysWritten.size
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  rebuild(rows: Iterable<VectorRow>): void { this.writeRows(rows, () => this.db.exec('DELETE FROM digup_vectors')) }
  upsertMany(rows: Iterable<VectorRow>): void { this.writeRows(rows) }
  replaceOwner(owner: VectorOwner, rows: readonly VectorRow[]): number {
    return this.writeRows(rows.map(row => ({...row, owner})), () => {
      this.db.prepare('DELETE FROM digup_vectors WHERE ownerKind = ? AND ownerId = ?').run(owner.kind, owner.id)
    })
  }
  upsert(row: VectorRow): void { this.upsertMany([row]) }

  identities(fingerprint: string): Array<Pick<VectorRow, 'materialId' | 'modality' | 'owner'>> {
    return this.db.prepare(`SELECT DISTINCT materialId, modality, ownerKind, ownerId, ownerVersion FROM digup_vectors
      WHERE fingerprint = ? AND ownerId IS NOT NULL`).all(fingerprint).map(row => ({
        materialId: String(row.materialId), modality: String(row.modality), owner: this.readOwner(row),
      }))
  }

  private readOwner(row: Record<string, unknown>): VectorOwner | undefined {
    return (row.ownerKind === 'source' || row.ownerKind === 'object') && typeof row.ownerId === 'string' && typeof row.ownerVersion === 'string'
      ? {kind: row.ownerKind, id: row.ownerId, version: row.ownerVersion} : undefined
  }

  candidates(materialIds: Iterable<string>, fingerprint: string): VectorRow[] {
    const rows = this.db.prepare(`SELECT materialId,fingerprint,anchorId,modality,vector,ownerKind,ownerId,ownerVersion FROM digup_vectors
      WHERE materialId IN (SELECT value FROM json_each(?)) AND fingerprint = ?
      ORDER BY materialId,anchorId,modality`).all(JSON.stringify([...new Set(materialIds)]), fingerprint)
    return rows.map(row => ({ materialId: String(row.materialId), fingerprint: String(row.fingerprint),
      anchorId: String(row.anchorId), modality: String(row.modality), ...(row.ownerId !== null ? {owner: this.readOwner(row)} : {}), vector: decodeFloat16(row.vector as Uint8Array) }))
  }

  close(): void { if (this.db.isOpen) this.db.close() }
}

export interface HybridHit {
  materialId: string
  anchorId: string | null
  modality: string | null
  z: number | null
  /** Highest qualifying within-modality z score, or zero for lexical-only hits. */
  semantic: number
  coverage: number
  score: number
}

function norm(vector: ArrayLike<number>): number {
  if (vector.length !== VECTOR_DIMENSIONS) throw new RangeError('Expected a 768-dimensional vector')
  let sum = 0
  for (let i = 0; i < vector.length; i++) sum += vector[i]! ** 2
  if (!Number.isFinite(sum) || sum <= 0) throw new RangeError('Expected a finite nonzero vector')
  return Math.sqrt(sum)
}

function compareId(a: string, b: string): number { return a < b ? -1 : a > b ? 1 : 0 }

/** Population z over the supplied anchors in each modality. A flat population has no outliers.
 * Coverage is the fraction of query terms matched by the material, supplied by the caller.
 * Both inputs must already be restricted to the allowed candidates. */
export function rankHybrid(query: ArrayLike<number>, rows: readonly VectorRow[], coverageByMaterial: ReadonlyMap<string, number>, wordWeight = 0.35, allowSmallGroups = false): HybridHit[] {
  if (!(wordWeight >= 0 && wordWeight <= 1)) throw new RangeError('wordWeight outside [0,1]')
  const queryNorm = norm(query)
  const groups = new Map<string, {row: VectorRow, cosine: number}[]>()
  const hits = new Map<string, HybridHit>()
  for (const [materialId, coverage] of coverageByMaterial) {
    if (!(coverage >= 0 && coverage <= 1)) throw new RangeError('coverage outside [0,1]')
    if (coverage > 0) hits.set(materialId, {materialId, coverage, semantic: 0, z: null, anchorId: null, modality: null, score: 0})
  }
  for (const row of rows) {
    if (row.fingerprint !== rows[0]!.fingerprint) throw new RangeError('Incompatible vector fingerprints')
    const rowNorm = norm(row.vector)
    let dot = 0
    for (let i = 0; i < VECTOR_DIMENSIONS; ++i) dot += query[i]! * row.vector[i]!
    const cosine = Math.min(1, Math.max(-1, dot / (queryNorm * rowNorm)))
    const group = groups.get(row.modality) ?? []
    group.push({row, cosine})
    groups.set(row.modality, group)
  }
  for (const group of groups.values()) {
    // Center before summation: identical cosines yield exactly zero variance.
    const origin = group[0]!.cosine
    const offset = group.reduce((s, {cosine}) => s + (cosine - origin), 0) / group.length
    const centered = (cosine: number) => (cosine - origin) - offset
    const sd = Math.sqrt(group.reduce((s, {cosine}) => s + centered(cosine) ** 2, 0) / group.length)
    const small = allowSmallGroups && group.length < 5
    if (sd === 0 && !small) continue
    for (const {row, cosine} of group) {
      const rawZ = sd === 0 ? 0 : centered(cosine) / sd
      const z = Math.abs(rawZ - 2) <= 4 * Number.EPSILON ? 2 : rawZ
      if (small ? cosine < 0.5 : z < 2) continue
      const semantic = small ? cosine : Math.max(z, 0)
      const old = hits.get(row.materialId)
      if (old && old.anchorId !== null) {
        const preference = old.semantic - semantic ||
          compareId(row.anchorId, old.anchorId!) || compareId(row.modality, old.modality!)
        if (preference >= 0) continue
      }
      hits.set(row.materialId, {materialId: row.materialId, anchorId: row.anchorId, modality: row.modality,
        z: small ? null : z, semantic, coverage: old?.coverage ?? 0, score: 0})
    }
  }
  for (const hit of hits.values()) hit.score = (1 - wordWeight) * hit.semantic + wordWeight * hit.coverage ** 1.5
  return [...hits.values()].filter(hit => hit.score > 0).sort((a,b) => b.score - a.score || compareId(a.materialId, b.materialId))
}
