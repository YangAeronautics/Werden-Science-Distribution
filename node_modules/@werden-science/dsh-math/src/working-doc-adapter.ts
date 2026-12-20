import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { WorkingDocKind } from '@werden-science/dsh-contracts'
import type { WerdenWorkspaceService, WorkingDocStore } from '@werden-science/dsh-workspace'
import { HarnessError } from '@deepseek-ai/dsh-error'

/** Stable per-topic/scope/kind handle stored in the workspace's working-document metadata. */
export function mathWorkingDocScope(scopeId: string): string {
  return `math:${createHash('sha256').update(scopeId).digest('hex').slice(0, 32)}`
}

function safeScope(scopeId: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(scopeId) || scopeId.startsWith('.')) {
    throw new HarnessError('数学研究 scope 无效', 'INVALID_SCOPE')
  }
  return scopeId
}

const TITLES: Record<Exclude<WorkingDocKind, 'file'>, string> = {
  derivation: '数学研究白板', note: '数学证明方案账本', log: '数学排错日志', state: '数学证明现状', card: '数学研究记忆卡',
}

/**
 * Compatibility facade for the synchronous math APIs. Math keeps its validation and its
 * exact existing contracts; this adapter only locates/persists whole documents in Tier 1.
 * Doc IDs are stored in `scope` as a deterministic binding so restart does not depend on
 * a bounded list search or a private physical path.
 */
export class MathWorkingDocAdapter {
  readonly #store: WorkingDocStore
  readonly #ws: WerdenWorkspaceService
  readonly #origin: (topicId: string, scopeId: string) => { sessionId: string; presetId: string }

  constructor(ws: WerdenWorkspaceService, origin?: (topicId: string, scopeId: string) => { sessionId: string; presetId: string }) {
    this.#ws = ws
    this.#store = ws.workingDocs
    this.#origin = origin ?? ((_topicId, scopeId) => ({ sessionId: `math:${scopeId}`, presetId: 'werden-math' }))
  }

  docScope(scopeId: string, kind: WorkingDocKind): string {
    return `${mathWorkingDocScope(safeScope(scopeId))}:${kind}`
  }

  find(topicId: string, scopeId: string, kind: WorkingDocKind) {
    return this.#store.findByScope(topicId, kind, this.docScope(scopeId, kind), true)
  }

  read(topicId: string, scopeId: string, kind: WorkingDocKind): string | undefined {
    const meta = this.find(topicId, scopeId, kind)
    if (!meta || meta.state !== 'active') return undefined
    return this.#store.text(meta)
  }

  write(topicId: string, scopeId: string, kind: Exclude<WorkingDocKind, 'file'>, text: string, filename: string): { docId: string; revision: number; title: string } {
    const scope = this.docScope(scopeId, kind)
    const old = this.find(topicId, scopeId, kind)
    const origin = this.#origin(topicId, scopeId)
    const title = TITLES[kind]
    if (old) {
      const saved = this.#store.create({
        topicId, kind, title, text, filename, scope,
        docId: old.docId, expectedRevision: old.revision, origin,
      })
      return { docId: saved.docId, revision: saved.revision, title: saved.title }
    }
    const saved = this.#store.create({ topicId, kind, title, text, filename, scope, origin })
    return { docId: saved.docId, revision: saved.revision, title: saved.title }
  }

  /** Materialize a compatibility copy for legacy callers and tests. */
  writeCompatibilityFile(topicId: string, scopeId: string, kind: Exclude<WorkingDocKind, 'file'>, filename: string): string {
    const meta = this.find(topicId, scopeId, kind)
    if (!meta) throw new HarnessError('过程文档不存在', 'DOC_NOT_FOUND')
    const target = join(this.#workspacePath(topicId, scopeId), filename)
    const text = this.#store.text(meta)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, text, 'utf8')
    return target
  }

  #workspacePath(topicId: string, scopeId: string): string {
    return join(this.#ws.pathFor('workingRoot'), topicId, `math-${safeScope(scopeId)}`)
  }

  /** Import legacy math files once, preserving bytes and leaving originals intact. */
  importLegacy(topicId: string, scopeId: string, legacyDir: string, files: readonly { kind: Exclude<WorkingDocKind, 'file'>; filename: string }[]) {
    let imported = 0
    for (const file of files) {
      const oldPath = join(legacyDir, file.filename)
      if (!existsSync(oldPath) || this.find(topicId, scopeId, file.kind)) continue
      const text = readFileSync(oldPath, 'utf8')
      this.write(topicId, scopeId, file.kind, text, file.filename)
      imported++
    }
    return imported
  }
}
