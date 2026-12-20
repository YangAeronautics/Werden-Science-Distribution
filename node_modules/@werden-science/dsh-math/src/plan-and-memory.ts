/**
 * Cross-workspace proof-tree plan deduplication (`publish_plan` / `read_plans`),
 * end-of-budget independent salvage of the highest-scoring legal partial sketch,
 * and citation-frequency-ranked topic memory distillation (`CitedMemory`).
 *
 * Architectural provenance: inspired by `openmathmodel/open-math-harness@687f2a20`
 * `program-files/discovery/src/plans.rs` + `memories/read/src/citations.rs` (Apache-2.0).
 */

import { randomUUID } from 'node:crypto'
import {
  extractInternalRefs,
  isFormallyAuditedEvidence,
  type CitedMemory,
  type CitedMemoryDigest,
  type CitedMemoryFact,
  type EvidenceClass,
  type ResearchBoardEntryKind,
} from '@werden-science/dsh-contracts'
import {
  assertNoSecrets,
  MathBoardStore,
  MathHarnessError,
  textSimilarity,
} from './board-store.ts'
import { buildAuditedVerdict, type AuditedMathVerdict, type SketchCredit } from './sketch-scorer.ts'
import { runStaticGate } from './static-gate.ts'

export const DEFAULT_MAX_PLANS = 100

export interface ProofPlanRecord {
  readonly id: string
  readonly directionId?: string
  readonly title: string
  readonly strategy: string
  readonly candidateLean?: string
  readonly frozenSource?: string
  readonly audit?: AuditedMathVerdict
  readonly authorSessionId: string
  readonly createdAt: string
}

export interface PlanPublishResult {
  readonly published: boolean
  readonly plan?: ProofPlanRecord
  readonly duplicateOf?: { readonly id: string; readonly title: string; readonly similarity: number }
}

export interface SalvageResult {
  readonly salvaged: boolean
  readonly reason: string
  readonly planId?: string
  readonly title?: string
  readonly score?: number
  readonly evidenceClass?: EvidenceClass
  readonly degraded: boolean
  readonly path?: string
  readonly markdown?: string
}

const KIND_PRIORITY: Record<ResearchBoardEntryKind, number> = {
  lemma: 5,
  counterexample: 4,
  dead_end: 3,
  finding: 2,
  referee: 1,
  question: 0,
}

export class MathPlanAndMemoryStore implements CitedMemory {
  constructor(private readonly board: MathBoardStore) {}

  readPlans(topicId: string, scopeId: string): ProofPlanRecord[] {
    const text = this.board.docs.read(topicId, scopeId, 'note')
    if (!text) return []
    try {
      const parsed = JSON.parse(text) as unknown
      return Array.isArray(parsed) ? parsed as ProofPlanRecord[] : []
    } catch (cause) {
      throw new MathHarnessError('PLANS_READ_FAILED', '无法读取证明方案账本', cause)
    }
  }

  publishPlan(input: {
    readonly topicId: string
    readonly scopeId: string
    readonly title: string
    readonly strategy: string
    readonly authorSessionId: string
    readonly directionId?: string
    readonly candidateLean?: string
    readonly frozenSource?: string
    readonly credit?: SketchCredit
    readonly similarityThreshold?: number
  }): PlanPublishResult {
    const title = input.title.trim()
    const strategy = input.strategy.trim()
    if (!title || !strategy) {
      throw new MathHarnessError('INVALID_PLAN', '证明方案标题与策略均不能为空')
    }
    assertNoSecrets([title, strategy, input.candidateLean ?? ''].join('\n'), '证明方案')

    const existingPlans = this.readPlans(input.topicId, input.scopeId)
    const threshold = input.similarityThreshold ?? 0.65
    const candidateText = `${title} ${strategy}`
    for (const prev of existingPlans) {
      const sim = textSimilarity(candidateText, `${prev.title} ${prev.strategy}`)
      if (sim >= threshold) {
        return {
          published: false,
          duplicateOf: {
            id: prev.id,
            title: prev.title,
            similarity: Math.round(sim * 1000) / 1000,
          },
        }
      }
    }
    if (existingPlans.length >= DEFAULT_MAX_PLANS) {
      throw new MathHarnessError('PLANS_LIMIT', `证明方案数量已达上限（${DEFAULT_MAX_PLANS}）`)
    }

    let audit: AuditedMathVerdict | undefined
    if (input.candidateLean && input.candidateLean.trim().length > 0) {
      const gate = runStaticGate(input.candidateLean, {
        ...(input.frozenSource ? { frozenSource: input.frozenSource } : {}),
        mode: 'partial',
      })
      const verdict = !gate.ok ? 'invalid' : gate.sorryCount > 0 ? 'sorries' : 'complete'
      const credit: SketchCredit | undefined =
        input.credit ?? (gate.sorryCount > 0 ? { closed: 0, open: gate.sorryCount, hollow: false } : undefined)
      audit = buildAuditedVerdict({
        tier: 'tier1_static_referee',
        verdict,
        kernelAccepted: false,
        reason: gate.ok ? 'LEAN_UNAVAILABLE_STATIC_AND_REFEREE_ONLY' : (gate.objection ?? 'STATIC_GATE_REJECTED'),
        ...(credit ? { credit } : {}),
      })
    }

    const plan: ProofPlanRecord = {
      id: randomUUID(),
      ...(input.directionId ? { directionId: input.directionId } : {}),
      title,
      strategy,
      ...(input.candidateLean ? { candidateLean: input.candidateLean } : {}),
      ...(input.frozenSource ? { frozenSource: input.frozenSource } : {}),
      ...(audit ? { audit } : {}),
      authorSessionId: input.authorSessionId,
      createdAt: new Date().toISOString(),
    }
    existingPlans.push(plan)
    this.board.docs.write(input.topicId, input.scopeId, 'note', JSON.stringify(existingPlans, null, 2), 'plans.json')
    return { published: true, plan }
  }

  /**
   * Independent end-of-budget salvage phase:
   * Re-checks anti-gaming static gate across all published plans and preserves the highest-scoring
   * valid partial/complete sketch as `SALVAGE.md` with explicit P7 degradation banner.
   */
  salvageBestSketch(topicId: string, scopeId: string): SalvageResult {
    const plans = this.readPlans(topicId, scopeId)
    const eligible: Array<{ plan: ProofPlanRecord; audit: AuditedMathVerdict }> = []

    for (const plan of plans) {
      if (!plan.candidateLean?.trim()) continue
      const gate = runStaticGate(plan.candidateLean, {
        ...(plan.frozenSource ? { frozenSource: plan.frozenSource } : {}),
        mode: 'partial',
      })
      if (!gate.ok) continue
      const audit =
        plan.audit && plan.audit.verdict !== 'invalid'
          ? plan.audit
          : buildAuditedVerdict({
              tier: 'tier1_static_referee',
              verdict: gate.sorryCount > 0 ? 'sorries' : 'complete',
              kernelAccepted: false,
              reason: 'LEAN_UNAVAILABLE_STATIC_AND_REFEREE_ONLY',
              ...(gate.sorryCount > 0 ? { credit: { closed: 0, open: gate.sorryCount, hollow: false } } : {}),
            })
      eligible.push({ plan, audit })
    }

    if (eligible.length === 0) {
      return {
        salvaged: false,
        reason: 'NO_LEGAL_SKETCH_TO_SALVAGE',
        degraded: true,
      }
    }

    eligible.sort((a, b) => b.audit.score - a.audit.score || b.plan.createdAt.localeCompare(a.plan.createdAt))
    const best = eligible[0]!
    const formal = isFormallyAuditedEvidence(best.audit)
    const banner = formal
      ? '> **核验状态**：Tier 3 Lean 4 内核终验通过（`verified: true`）。'
      : `> **非形式化 / 降级声明（P7 红线）**：本终局回收草图尚未通过 Lean 4 内核终验（\`tier=${best.audit.tier}\`, \`score=${best.audit.score}\`, \`reason=${best.audit.reason ?? 'UNVERIFIED'}\`），不构成文献 \`SourceAnchor\`，仅供后续人工或 Lean 4 续证。`

    const markdown = [
      `# 数学证明终局回收草图：${best.plan.title}`,
      '',
      banner,
      '',
      `- **方案 ID**：\`${best.plan.id}\``,
      `- **Protocol v3 评分**：\`${best.audit.score}\`（\`${best.audit.verdict}\`）`,
      `- **策略摘要**：${best.plan.strategy}`,
      '',
      '```lean',
      best.plan.candidateLean!.trim(),
      '```',
      '',
    ].join('\n')

    assertNoSecrets(markdown, 'SALVAGE.md')
    this.board.docs.write(topicId, scopeId, 'card', markdown, 'SALVAGE.md')
    const target = this.board.docs.writeCompatibilityFile(topicId, scopeId, 'card', 'SALVAGE.md')

    return {
      salvaged: true,
      reason: formal ? 'SALVAGED_FORMAL_PROOF' : 'SALVAGED_BEST_PARTIAL_SKETCH',
      planId: best.plan.id,
      title: best.plan.title,
      score: best.audit.score,
      evidenceClass: best.audit.evidenceClass,
      degraded: !formal,
      path: target,
      markdown,
    }
  }

  /**
   * Distill high-value facts ranked by internal board citation frequency (`[M-n]`)
   * across board entries, published plans, and `STATE.md`, with explicit P7 unaudited flagging.
   */
  distill(
    topicId: string,
    scopeId: string,
    options?: { readonly maxFacts?: number; readonly writeDigestFile?: boolean },
  ): CitedMemoryDigest & { readonly digestPath?: string } {
    const doc = this.board.readBoard(topicId, scopeId)
    const plans = this.readPlans(topicId, scopeId)
    const stateText = this.board.readState(topicId, scopeId)

    const counts = new Map<string, number>()
    const bump = (refs: readonly string[], selfKey?: string) => {
      for (const ref of refs) {
        if (ref === selfKey) continue
        counts.set(ref, (counts.get(ref) ?? 0) + 1)
      }
    }

    for (const entry of doc.entries) {
      const refs = entry.citedRefs ?? extractInternalRefs(entry.body)
      bump(refs, entry.refKey)
    }
    for (const plan of plans) {
      bump(extractInternalRefs(`${plan.title}\n${plan.strategy}\n${plan.candidateLean ?? ''}`))
    }
    bump(extractInternalRefs(stateText))

    const maxFacts = Math.max(1, Math.min(50, Math.trunc(options?.maxFacts ?? 12)))
    const facts: CitedMemoryFact[] = doc.entries
      .map(entry => ({
        refKey: entry.refKey,
        entryId: entry.id,
        kind: entry.kind,
        title: entry.title,
        excerpt: entry.body.replace(/\s+/g, ' ').trim().slice(0, 220),
        citationCount: counts.get(entry.refKey) ?? 0,
        evidenceClass: entry.evidenceClass ?? 'informal_unaudited',
      }))
      .sort(
        (a, b) =>
          b.citationCount - a.citationCount ||
          (KIND_PRIORITY[b.kind] ?? 0) - (KIND_PRIORITY[a.kind] ?? 0) ||
          a.refKey.localeCompare(b.refKey),
      )
      .slice(0, maxFacts)

    const containsUnauditedInference = facts.some(f => f.evidenceClass !== 'formal_verified')
    const digest: CitedMemoryDigest = {
      topicId,
      scopeId,
      generatedAt: new Date().toISOString(),
      containsUnauditedInference,
      facts,
    }

    if (options?.writeDigestFile) {
      const lines = [
        '# 数学研究引用浓缩记忆（CitedMemory Digest）',
        '',
        containsUnauditedInference
          ? '> **P7 证据隔离声明**：以下条目包含未经 Lean 4 内核终验的推导结论，严禁冒充文献 `SourceAnchor` 或混入文献出处审计通过段。'
          : '> 所有浓缩事实均经 Lean 4 内核终验。',
        '',
        ...facts.map(
          f => `- **[${f.refKey}]**（被引用 ${f.citationCount} 次 · \`${f.kind}\` · \`${f.evidenceClass}\`）**${f.title}**：${f.excerpt}`,
        ),
        '',
      ]
      const text = lines.join('\n')
      assertNoSecrets(text, 'MEMORY-DIGEST.md')
      this.board.docs.write(topicId, scopeId, 'card', text, 'MEMORY-DIGEST.md')
      const digestPath = this.board.docs.writeCompatibilityFile(topicId, scopeId, 'card', 'MEMORY-DIGEST.md')
      return { ...digest, digestPath }
    }

    return digest
  }
}
