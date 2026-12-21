import { createHash, randomUUID } from 'node:crypto'
import { constants, closeSync, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync, readSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, normalize, resolve } from 'node:path'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { AgentRevision, WerdenAgentSpec } from '@werden-science/dsh-contracts'
import { checkScientificDraft, isScannablePublicText, isWorkspaceSkillName, MAX_DRAFT_BYTES,
  type PresetDraft, type ScientificGateContext, type SkillDraft } from './static-gate.ts'

export class InsightAdoptionError extends HarnessError {
  constructor(code: string, message: string, cause?: unknown) { super(message, code, { cause }) }
}

function fail(code: string, message: string, cause?: unknown): never { throw new InsightAdoptionError(code, message, cause) }
function codeIs(cause: unknown, code: string) {
  return cause instanceof Error && 'code' in cause && cause.code === code
}
function stat(path: string) {
  try { return lstatSync(path, { bigint: true }) } catch (cause) {
    if (codeIs(cause, 'ENOENT')) return undefined
    throw cause
  }
}
function matchingPath(a: string, b: string) {
  return process.platform === 'win32' ? normalize(a).toLowerCase() === normalize(b).toLowerCase() : normalize(a) === normalize(b)
}

/** Walk every existing ancestor. A link, junction, or noncanonical path is a denial. */
function checkedDirectory(path: string, create: boolean): boolean {
  const parent = dirname(path)
  if (parent !== path && !checkedDirectory(parent, create)) return false
  let entry = stat(path)
  if (!entry && create) {
    try { mkdirSync(path, { mode: 0o700 }) } catch (cause) {
      if (!codeIs(cause, 'EEXIST')) throw cause
    }
    entry = stat(path)
  }
  if (!entry) return false
  if (!entry.isDirectory() || entry.isSymbolicLink() || !matchingPath(path, realpathSync.native(path))) {
    fail('UNSAFE_SKILL_PATH', 'Workspace directories must be canonical and contain no links')
  }
  return true
}

function sha256(value: Buffer) { return createHash('sha256').update(value).digest('hex') }
function validHash(hash: unknown): hash is string { return typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash) }

function checkedFile(path: string, limit: number): Buffer | null {
  if (!checkedDirectory(dirname(path), false)) return null
  const entry = stat(path)
  if (!entry) return null
  if (!entry.isFile() || entry.isSymbolicLink() || entry.nlink !== 1n || !matchingPath(path, realpathSync.native(path))) {
    fail('UNSAFE_SKILL_PATH', 'Workspace files must be regular, single-link files')
  }
  if (entry.size > BigInt(limit)) fail('INVALID_SKILL_FILE', 'Workspace file exceeds the permitted size')
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
  try {
    const verified = fstatSync(fd, { bigint: true })
    if (!verified.isFile() || verified.nlink !== 1n || verified.ino !== entry.ino || verified.dev !== entry.dev || verified.size !== entry.size) {
      fail('SKILL_HASH_CONFLICT', 'Workspace file changed while opening it')
    }
    const bytes = Buffer.alloc(Number(entry.size) + 1)
    let offset = 0
    while (offset < bytes.length) {
      const count = readSync(fd, bytes, offset, bytes.length - offset, null)
      if (!count) break
      offset += count
    }
    const after = fstatSync(fd, { bigint: true })
    if (offset !== Number(entry.size) || after.mtimeNs !== entry.mtimeNs || after.ctimeNs !== entry.ctimeNs || after.nlink !== 1n) {
      fail('SKILL_HASH_CONFLICT', 'Workspace file changed while reading it')
    }
    return bytes.subarray(0, offset)
  } finally { closeSync(fd) }
}

function decodeSkill(data: Buffer): string {
  const text = data.toString('utf8')
  if (!data.equals(Buffer.from(text)) || !isScannablePublicText(text)) {
    fail('INVALID_SKILL_FILE', 'Workspace skill contains a secret or cannot be safely snapshotted')
  }
  return text
}

function durableExclusive(path: string, value: Buffer | string) {
  const fd = openSync(path, 'wx', 0o600)
  try {
    writeFileSync(fd, value)
    fsyncSync(fd)
  } finally { closeSync(fd) }
}

function unlinkIfPresent(path: string) {
  try { unlinkSync(path) } catch (cause) {
    if (!codeIs(cause, 'ENOENT')) throw cause
  }
}

export interface WorkspaceSkillPaths {
  readonly dataRoot: string
  pathFor(key: 'skillsRoot' | 'insightsRoot'): string
}
export interface SkillAdoptionReceipt {
  readonly name: string
  readonly snapshotId: string
  readonly beforeHash: string | null
  readonly afterHash: string
}
interface Snapshot extends SkillAdoptionReceipt { version: 1; before: string | null }

/** All paths are derived from the trusted workspace layout. No provider or host registration occurs here. */
export function createSkillAdopter(workspace: WorkspaceSkillPaths) {
  if (!isAbsolute(workspace.dataRoot)) fail('UNSAFE_SKILL_PATH', 'Invalid workspace root')
  const root = resolve(workspace.dataRoot)
  const configuredSkills = workspace.pathFor('skillsRoot')
  const configuredInsights = workspace.pathFor('insightsRoot')
  if (dirname(root) === root || !isAbsolute(configuredSkills) || !isAbsolute(configuredInsights) ||
      !matchingPath(configuredSkills, join(root, 'skills')) || !matchingPath(configuredInsights, join(root, '.werden', 'insights'))) {
    fail('UNSAFE_SKILL_PATH', 'Invalid workspace skill layout')
  }
  const skills = resolve(configuredSkills)
  const insights = resolve(configuredInsights)
  const versions = join(insights, 'versions')
  function target(name: string) {
    if (!isWorkspaceSkillName(name) || !checkedDirectory(root, false)) fail('UNSAFE_SKILL_PATH', 'Invalid workspace root or skill name')
    return join(skills, name, 'SKILL.md')
  }
  function withLock<T>(name: string, execute: () => T): T {
    checkedDirectory(versions, true)
    const path = join(versions, `.${name}.lock`)
    let fd: number
    try { fd = openSync(path, 'wx', 0o600) } catch (cause) {
      if (codeIs(cause, 'EEXIST')) fail('SKILL_HASH_CONFLICT', 'A skill write is in progress or was interrupted', cause)
      throw cause
    }
    try { return execute() } finally {
      closeSync(fd)
      checkedDirectory(versions, false)
      unlinkSync(path)
    }
  }
  function read(path: string) { return checkedFile(path, MAX_DRAFT_BYTES) }
  function current(path: string, expectedHash: string | null) {
    const bytes = read(path)
    if ((bytes ? sha256(bytes) : null) !== expectedHash) fail('SKILL_HASH_CONFLICT', 'Workspace skill changed after review')
    return bytes
  }
  function publish(path: string, contents: Buffer, expectedHash: string | null) {
    const directory = dirname(path)
    checkedDirectory(directory, true)
    const temp = join(directory, `.${randomUUID()}.tmp`)
    try {
      durableExclusive(temp, contents)
      // Recheck the disk head after preparing the new file. Cooperating adopters
      // serialize via the lock. Node path APIs cannot fence unrelated OS writers.
      current(path, expectedHash)
      const staged = checkedFile(temp, MAX_DRAFT_BYTES)
      if (!staged?.equals(contents)) fail('SKILL_HASH_CONFLICT', 'Staged skill changed before publication')
      renameSync(temp, path)
    } finally {
      if (checkedDirectory(directory, false)) unlinkIfPresent(temp)
    }
  }
  return {
    readBase(name: string): { hash: string | null; content: string | null } {
      const value = read(target(name))
      return value === null ? { hash: null, content: null } : { hash: sha256(value), content: decodeSkill(value) }
    },
    adopt({ draft, expectedHash, gateContext }: { draft: SkillDraft; expectedHash: string | null; gateContext?: ScientificGateContext }): SkillAdoptionReceipt {
      const gate = checkScientificDraft(draft, gateContext)
      if (draft?.kind !== 'skill') fail('SCIENTIFIC_GATE_BLOCKED', 'Skill draft failed scientific review checks')
      if (!gate.ok) fail('SCIENTIFIC_GATE_BLOCKED', 'Skill draft failed scientific review checks')
      if (expectedHash !== null && !validHash(expectedHash)) fail('SKILL_HASH_CONFLICT', 'A reviewed base hash is required')
      const { name, content } = draft
      const path = target(name)
      const contents = Buffer.from(content)
      const afterHash = sha256(contents)
      if (afterHash === expectedHash) fail('SKILL_UNCHANGED', 'Draft matches the current skill')
      // Avoid any writes when the head is already stale or cannot be safely backed up.
      const initial = current(path, expectedHash)
      if (initial) decodeSkill(initial)
      const references = gate.skillReferences ?? []
      function checkReferences() {
        for (const reference of references) {
          const file = read(join(dirname(path), ...reference.split('/')))
          if (!file) fail('UNVERIFIED_SKILL_REFERENCE', 'An admitted skill reference is missing from the workspace')
          decodeSkill(file)
        }
      }
      checkReferences()
      return withLock(name, () => {
        const previous = current(path, expectedHash)
        checkReferences()
        const receipt: SkillAdoptionReceipt = { name, snapshotId: randomUUID(), beforeHash: expectedHash, afterHash }
        const snapshot: Snapshot = { ...receipt, version: 1, before: previous ? decodeSkill(previous) : null }
        const snapshotPath = join(versions, `${receipt.snapshotId}.json`)
        checkedDirectory(versions, false)
        durableExclusive(snapshotPath, JSON.stringify(snapshot))
        // A crash before publication may leave an unused snapshot. Its afterHash
        // cannot authorize rolling back a different file head.
        publish(path, contents, expectedHash)
        return receipt
      })
    },
    rollback({ receipt }: { receipt: SkillAdoptionReceipt; gateContext?: ScientificGateContext }): { hash: string | null } {
      if (!receipt || typeof receipt.snapshotId !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(receipt.snapshotId) ||
          !validHash(receipt.afterHash) || (receipt.beforeHash !== null && !validHash(receipt.beforeHash))) {
        fail('INVALID_SKILL_SNAPSHOT', 'Invalid skill snapshot receipt')
      }
      const path = target(receipt.name)
      current(path, receipt.afterHash)
      const data = checkedFile(join(versions, `${receipt.snapshotId}.json`), MAX_DRAFT_BYTES * 6 + 1024)
      if (!data) fail('INVALID_SKILL_SNAPSHOT', 'Skill snapshot is missing')
      let row: Snapshot
      try { row = JSON.parse(data.toString('utf8')) as Snapshot } catch (cause) {
        fail('INVALID_SKILL_SNAPSHOT', 'Skill snapshot is invalid', cause)
      }
      if (!row || row.version !== 1 || row.snapshotId !== receipt.snapshotId || row.name !== receipt.name ||
          row.afterHash !== receipt.afterHash || row.beforeHash !== receipt.beforeHash ||
          (row.before !== null && !isScannablePublicText(row.before))) fail('INVALID_SKILL_SNAPSHOT', 'Skill snapshot does not match the receipt')
      const previous = row.before === null ? null : Buffer.from(row.before)
      if ((previous ? sha256(previous) : null) !== row.beforeHash) fail('INVALID_SKILL_SNAPSHOT', 'Skill snapshot hash mismatch')
      return withLock(receipt.name, () => {
        if (previous) publish(path, previous, receipt.afterHash)
        else {
          current(path, receipt.afterHash)
          unlinkSync(path)
        }
        return { hash: row.beforeHash }
      })
    },
  }
}

export interface PresetAgentStore {
  get(id: string, revision?: number): AgentRevision | undefined
  save(spec: WerdenAgentSpec, expectedRevision: number): AgentRevision
}
export interface PresetAdoptionReceipt {
  readonly agentId: string
  readonly beforeRevision: number
  readonly afterRevision: number
}

export function createPresetAdopter(store: PresetAgentStore) {
  function head(id: string, revision: number): AgentRevision {
    if (!Number.isSafeInteger(revision) || revision < 1) fail('VERSION_CONFLICT', 'A reviewed AgentStore revision is required')
    const row = store.get(id)
    if (!row || row.archived || row.revision !== revision || row.id !== id) fail('VERSION_CONFLICT', 'Preset changed after review')
    return row
  }
  return {
    adopt({ draft, expectedRevision, gateContext }: { draft: PresetDraft; expectedRevision: number; gateContext?: ScientificGateContext }): PresetAdoptionReceipt {
      if (draft?.kind !== 'preset' || typeof draft.agentId !== 'string') fail('SCIENTIFIC_GATE_BLOCKED', 'Invalid preset draft')
      const base = head(draft.agentId, expectedRevision)
      const gate = checkScientificDraft(draft, { ...gateContext, basePreset: base })
      if (!gate.ok || !gate.nextPreset) fail('SCIENTIFIC_GATE_BLOCKED', 'Preset draft failed scientific review checks')
      const saved = store.save(gate.nextPreset, expectedRevision)
      return { agentId: base.id, beforeRevision: base.revision, afterRevision: saved.revision }
    },
    rollback({ receipt }: { receipt: PresetAdoptionReceipt; gateContext?: ScientificGateContext }): AgentRevision {
      if (!receipt || !Number.isSafeInteger(receipt.beforeRevision) || receipt.beforeRevision < 1 ||
          receipt.afterRevision !== receipt.beforeRevision + 1) fail('VERSION_CONFLICT', 'Invalid preset rollback receipt')
      head(receipt.agentId, receipt.afterRevision)
      const previous = store.get(receipt.agentId, receipt.beforeRevision)
      if (!previous || previous.archived || previous.id !== receipt.agentId || previous.revision !== receipt.beforeRevision ||
          previous.permissions.write_werden_dir !== 'deny' ||
          (Object.hasOwn(previous.permissions.overrides, 'write_werden_dir') && previous.permissions.overrides.write_werden_dir !== 'deny')) {
        fail('INVALID_PRESET_SNAPSHOT', 'Reviewed preset revision cannot be restored')
      }
      return store.save(previous, receipt.afterRevision)
    },
  }
}
