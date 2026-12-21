import { readFileSync } from 'node:fs'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { validateObjectDocument, type ObjectKind, type ContinuityVersionRef } from '@werden-science/dsh-contracts'
import { objectFile, plain } from './object-paths.ts'

type FrozenSource = { refs: ContinuityVersionRef[]; protocolHash?: string }

// Structured document identifiers are arbitrary strings. Never treat free text or
// a duplicate key as a stable pointer, even when the document itself is valid.
function uniqueIds(ids: readonly string[]) {
  const seen = new Set<string>(), unique = new Set<string>()
  for (const id of ids) {
    if (!/^[A-Za-z0-9_][A-Za-z0-9_.:-]{0,127}$/.test(id)) continue
    if (seen.has(id)) unique.delete(id)
    else unique.add(id)
    seen.add(id)
  }
  return unique
}

/** Read only a published immutable version, never its mutable draft or summary. */
export function frozenObjectSource(folder: string, kind: ObjectKind, objectId: string, version: number): FrozenSource {
  if (!plain(folder)?.isDirectory()) throw new HarnessError('冻结快照缺失', 'OBJECT_RECOVERY_REQUIRED')
  const base = { kind: 'object' as const, objectId, version }
  if (kind !== 'idea' && kind !== 'experiment') return { refs: [base] }
  const path = objectFile(folder, `${kind}.json`), stat = plain(path)
  if (!stat) return { refs: [] }
  if (stat.size > 2 * 1024 * 1024) throw new HarnessError('冻结文档超过限制', 'DRAFT_LIMIT')
  let raw: unknown
  try { raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(path))) }
  catch (cause) { throw new HarnessError('冻结文档无法读取', 'INVALID_OBJECT_DOCUMENT', { cause }) }
  if (kind === 'idea') {
    const doc = validateObjectDocument('idea', raw)
    const candidates = uniqueIds(doc.candidates.map(row => row.id))
    return { refs: Array.from(candidates, candidateId => ({ ...base, candidateId })) }
  }
  const doc = validateObjectDocument('experiment', raw)
  const { lock, successAndKillCriteria } = doc.protocol
  if (!lock.locked || !lock.protocolHash || !successAndKillCriteria.primaryMetric.trim()
    || !successAndKillCriteria.killThreshold.trim()) return { refs: [] }
  const refs: ContinuityVersionRef[] = []
  const runs = uniqueIds(doc.runs.map(row => row.runId))
  for (const run of doc.runs) if (run.status !== 'completed') runs.delete(run.runId)
  // Never silently drop a missing or invalidated dependency from a multi-run result.
  const linked = (ids: readonly string[]) => ids.every(id => runs.has(id)) ? new Set(ids) : []
  const claims = uniqueIds(doc.evidenceChain.claims.map(row => row.claimId))
  for (const claim of doc.evidenceChain.claims) {
    if (!claims.has(claim.claimId) || claim.chainStatus !== 'verified') continue
    for (const runId of linked(claim.l1Sources.runIds)) refs.push({ ...base, runId, claimId: claim.claimId })
  }
  const tables = uniqueIds(doc.resultTables.map(row => row.tableId))
  for (const table of doc.resultTables) {
    if (!tables.has(table.tableId)) continue
    for (const runId of linked(table.sourceRunIds)) refs.push({ ...base, runId, resultId: table.tableId })
  }
  return { refs, protocolHash: lock.protocolHash }
}

export function frozenObjectRefs(folder: string, kind: ObjectKind, objectId: string, version: number) {
  return frozenObjectSource(folder, kind, objectId, version).refs
}
