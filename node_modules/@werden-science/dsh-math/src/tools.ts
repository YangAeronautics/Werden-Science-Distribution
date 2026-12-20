/**
 * Role-isolated tool definitions for `@werden-science/dsh-math`:
 * - `coordinatorMathTools`: `werden-math` coordinator (read board/plans, salvage, cited memory distill, KaTeX proof card emit).
 * - `explorerMathTools`: `werden-math-explorer` (direction registration, board posts, plan publish, STATE.md, static gate, verify, Tier 2 counterexample check — NO referee verdict tool).
 * - `refereeMathTools`: `werden-math-referee` (read board/plans, static gate, verify, Tier 2 counterexample check, 2-strike structured referee submit — NO direction/state mutation).
 */

import { relative } from 'node:path'
import { defineTool, ToolArgsError, type ToolDefinition, type ToolRunContext } from '@deepseek-ai/dsh-tools'
import {
  isFormallyAuditedEvidence,
  type RefereeGapLocation,
  type RefereeVerdictKind,
  type ResearchBoardEntryKind,
} from '@werden-science/dsh-contracts'
import type { WerdenWorkspaceService } from '@werden-science/dsh-workspace'
import {
  assertNoSecrets,
  MathBoardStore,
  MathHarnessError,
  safeScopeSegment,
} from './board-store.ts'
import { MathPlanAndMemoryStore } from './plan-and-memory.ts'
import {
  buildAuditedVerdict,
  evaluateSketchCredit,
  scoreSketch,
  type AuditedMathVerdict,
  type ClosedStepObservation,
  type OpenLeafObservation,
  type SketchCredit,
} from './sketch-scorer.ts'
import { runStaticGate } from './static-gate.ts'
import {
  checkCounterexampleWithCalc,
  verifyMathProof,
  type MathVerifierOptions,
} from './verifier.ts'

const reqStr = { type: 'string', required: true } as const
const optStr = { type: 'string' } as const
const optBool = { type: 'boolean' } as const
const optInt = { type: 'integer' } as const
const optNum = { type: 'number' } as const

type JsonPrimitive = string | number | boolean | null
type JsonVal = JsonPrimitive | JsonVal[] | { [key: string]: JsonVal }
type JsonRecord = Record<string, JsonVal>

function toJson<T extends object>(value: T): JsonRecord {
  return value as unknown as JsonRecord
}

const jsonOut = {
  schema: { type: 'object', additionalProperties: true },
  render: (_args: unknown, value: unknown) => [{ type: 'text' as const, text: JSON.stringify(value) }],
} as const

const FABRICATED_CITE_RE = /\[\[cite:[^\]]+\]\]/

export interface MathScope {
  readonly sessionId: string
  readonly topicId: string
  readonly topicSlug: string
  readonly scopeId: string
}

function findLaunchObjectId(ws: WerdenWorkspaceService, sessionId: string): string | undefined {
  const op = ws
    .listOperations()
    .find(item => item.kind === 'launch' && item.payload.sessionId === sessionId)
  return typeof op?.payload.objectId === 'string' && op.payload.objectId.trim()
    ? op.payload.objectId.trim()
    : undefined
}

/**
 * Resolve `(topicId, scopeId)` for a bound math session so that a `werden-math` coordinator
 * and all of its dispatched `werden-math-explorer` / `werden-math-referee` subagents
 * automatically share one board directory `<UserScienceRoot>/topics/<slug>/math/<scopeId>/`.
 */
export function resolveMathScope(
  ws: WerdenWorkspaceService,
  exec: ToolRunContext,
  explicitBoardId?: string,
): MathScope {
  const sessionId = exec.agent?.id
  if (!sessionId) {
    throw new ToolArgsError(['缺少受管会话标识，无法使用数学研究工具'])
  }
  const binding = ws.getBinding(sessionId)
  if (!binding || binding.state === 'archived') {
    throw new ToolArgsError(['当前会话未绑定到活跃科研课题，无法使用数学研究工具'])
  }
  const topic = ws.snapshot(binding.topicId).topics[0]
  if (!topic) {
    throw new MathHarnessError('UNKNOWN_TOPIC', `未找到所属科研课题：${binding.topicId}`)
  }

  let rawScope: string
  if (explicitBoardId?.trim()) {
    rawScope = explicitBoardId.trim()
  } else {
    const ownObjectId = findLaunchObjectId(ws, binding.sessionId)
    if (ownObjectId) {
      rawScope = ownObjectId
    } else if (binding.parentSessionId) {
      const parent = ws.getBinding(binding.parentSessionId)
      if (parent && parent.presetId !== 'werden-supervisor') {
        rawScope = findLaunchObjectId(ws, parent.sessionId) ?? parent.sessionId
      } else {
        rawScope = binding.sessionId
      }
    } else {
      rawScope = binding.sessionId
    }
  }

  return {
    sessionId: binding.sessionId,
    topicId: topic.id,
    topicSlug: topic.slug,
    scopeId: safeScopeSegment(rawScope),
  }
}

function toRelativePosix(ws: WerdenWorkspaceService, fullPath: string): string {
  return relative(ws.dataRoot, fullPath).replaceAll('\\', '/')
}

function parseSteps(raw: unknown): ClosedStepObservation[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const out: ClosedStepObservation[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') {
      throw new ToolArgsError(['steps 数组中每项必须为对象'])
    }
    const row = item as Record<string, unknown>
    out.push({
      ...(typeof row.label === 'string' && row.label.trim() ? { label: row.label.trim() } : {}),
      trivialByBaseline: row.trivialByBaseline === true,
      consumedByProof: row.consumedByProof !== false,
    })
  }
  return out
}

function parseLeaves(raw: unknown): OpenLeafObservation[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const out: OpenLeafObservation[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') {
      throw new ToolArgsError(['leaves 数组中每项必须为对象'])
    }
    const row = item as Record<string, unknown>
    const ctx =
      row.context === 'false_leaf' || row.context === 'untestable' || row.context === 'normal'
        ? row.context
        : 'normal'
    out.push({
      ...(typeof row.label === 'string' && row.label.trim() ? { label: row.label.trim() } : {}),
      hollowByBaseline: row.hollowByBaseline === true,
      context: ctx,
    })
  }
  return out
}

function parseGaps(raw: unknown): RefereeGapLocation[] | undefined {
  if (raw === undefined) return undefined
  if (!Array.isArray(raw)) throw new ToolArgsError(['gaps 必须为数组'])
  const out: RefereeGapLocation[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') throw new ToolArgsError(['gaps 中每项必须为对象'])
    const row = item as Record<string, unknown>
    const location = typeof row.location === 'string' ? row.location.trim() : ''
    const detail = typeof row.detail === 'string' ? row.detail.trim() : ''
    const severity =
      row.severity === 'minor' || row.severity === 'fatal' || row.severity === 'unverified'
        ? row.severity
        : 'minor'
    if (!location || !detail) throw new ToolArgsError(['gaps 每项必须包含非空的 location 与 detail'])
    out.push({ location, detail, severity })
  }
  return out
}

function buildCreditInput(args: {
  readonly steps?: unknown
  readonly leaves?: unknown
  readonly closedSteps?: number
  readonly openLeaves?: number
  readonly hollowLeaf?: boolean
  readonly sorryCount: number
}): SketchCredit | undefined {
  const steps = parseSteps(args.steps)
  const leaves = parseLeaves(args.leaves)
  if (steps || leaves) {
    return evaluateSketchCredit({ steps: steps ?? [], leaves: leaves ?? [] })
  }
  if (
    typeof args.closedSteps === 'number' ||
    typeof args.openLeaves === 'number' ||
    typeof args.hollowLeaf === 'boolean'
  ) {
    return {
      closed: Math.max(0, Math.trunc(args.closedSteps ?? 0)),
      open: Math.max(0, Math.trunc(args.openLeaves ?? args.sorryCount)),
      hollow: args.hollowLeaf === true,
    }
  }
  return args.sorryCount > 0 ? { closed: 0, open: args.sorryCount, hollow: false } : undefined
}

function boardReadTool(ws: WerdenWorkspaceService, board: MathBoardStore): ToolDefinition {
  return defineTool({
    name: 'werden_math_board_read',
    description: '读取当前数学研究域的共享发现白板（board.json）与 ≤60 行现状表（STATE.md）。',
    parameters: {
      boardId: { ...optStr, description: '可选研究域标识；缺省自动绑定到当前数学总控/对象作用域。' },
    },
    output: jsonOut,
    async execute(args, exec) {
      exec.signal.throwIfAborted()
      const scope = resolveMathScope(ws, exec, args.boardId)
      const doc = board.readBoard(scope.topicId, scope.scopeId)
      const state = board.readState(scope.topicId, scope.scopeId)
      return toJson({
        topicId: scope.topicId,
        scopeId: scope.scopeId,
        sealed: doc.sealed === true,
        winningDirectionId: doc.winningDirectionId ?? null,
        directions: doc.directions,
        entries: doc.entries,
        state,
      })
    },
  })
}

function plansReadTool(
  ws: WerdenWorkspaceService,
  planMemory: MathPlanAndMemoryStore,
): ToolDefinition {
  return defineTool({
    name: 'werden_math_plans_read',
    description: '读取当前数学研究域内所有分支已发布的证明方案（plans.json），便于跨分支去重与协同。',
    parameters: {
      boardId: optStr,
    },
    output: jsonOut,
    async execute(args, exec) {
      exec.signal.throwIfAborted()
      const scope = resolveMathScope(ws, exec, args.boardId)
      const plans = planMemory.readPlans(scope.topicId, scope.scopeId)
      return toJson({
        topicId: scope.topicId,
        scopeId: scope.scopeId,
        count: plans.length,
        plans,
      })
    },
  })
}

function staticCheckTool(ws: WerdenWorkspaceService): ToolDefinition {
  return defineTool({
    name: 'werden_math_static_check',
    description:
      '对候选 Lean 4 证明执行零执行静态反作弊门控（防元编程/IO/axiom/注释藏定理/前导篡改/同名遮蔽）并输出 Protocol v3 草图评分。',
    parameters: {
      candidate: { ...reqStr, description: '候选 Lean 4 证明全文。' },
      frozenSource: { ...optStr, description: '可选原始完整题目源码（将同时冻结 preamble 与 theorem 声明）。' },
      frozenStatement: { ...optStr, description: '可选冻结的目标定理声明片段（从 theorem 至 :=）。' },
      frozenPreamble: { ...optStr, description: '可选冻结的前置导入/定义片段。' },
      mode: { type: 'string', enum: ['partial', 'full'] as const },
      steps: {
        type: 'array',
        items: { type: 'object', additionalProperties: true },
        description: '可选 Protocol v3 闭合步观测数组 { label?, trivialByBaseline, consumedByProof }。',
      },
      leaves: {
        type: 'array',
        items: { type: 'object', additionalProperties: true },
        description: '可选 Protocol v3 开放 sorry 叶子观测数组 { label?, hollowByBaseline, context?: normal|false_leaf|untestable }。',
      },
      closedSteps: optInt,
      openLeaves: optInt,
      hollowLeaf: optBool,
    },
    output: {
      ...jsonOut,
      presentationMeta: (_args, value) => {
        const audit = (value as { audit?: AuditedMathVerdict }).audit
        return {
          title: 'Lean 4 静态反作弊检查',
          summary: (value as { staticGate?: { ok: boolean; objection?: string | null } }).staticGate?.ok
            ? `通过静态门控（${audit?.verdict ?? 'unknown'} · 评分 ${audit?.score ?? 0}）`
            : `拦截：${(value as { staticGate?: { objection?: string | null } }).staticGate?.objection ?? '非法构造'}`,
          deliverable: false,
          tier: audit?.tier ?? 'tier1_static_referee',
          verdict: audit?.verdict ?? 'invalid',
          verified: audit?.verified === true,
          score: audit?.score ?? 0,
          hollow: audit?.credit?.hollow === true,
          evidenceClass: audit?.evidenceClass ?? 'informal_unaudited',
        }
      },
    },
    async execute(args, exec) {
      exec.signal.throwIfAborted()
      // Enforce bound session scoping even for static checks so unbound sessions cannot invoke domain tools.
      resolveMathScope(ws, exec)
      const mode = args.mode === 'full' ? 'full' : 'partial'
      const staticGate = runStaticGate(args.candidate, {
        ...(args.frozenSource ? { frozenSource: args.frozenSource } : {}),
        ...(args.frozenStatement ? { frozenStatement: args.frozenStatement } : {}),
        ...(args.frozenPreamble !== undefined ? { frozenPreamble: args.frozenPreamble } : {}),
        mode,
      })
      const verdict = !staticGate.ok ? 'invalid' : staticGate.sorryCount > 0 ? 'sorries' : 'complete'
      const credit = staticGate.ok
        ? buildCreditInput({
            steps: args.steps,
            leaves: args.leaves,
            ...(typeof args.closedSteps === 'number' ? { closedSteps: args.closedSteps } : {}),
            ...(typeof args.openLeaves === 'number' ? { openLeaves: args.openLeaves } : {}),
            ...(typeof args.hollowLeaf === 'boolean' ? { hollowLeaf: args.hollowLeaf } : {}),
            sorryCount: staticGate.sorryCount,
          })
        : undefined
      const audit = buildAuditedVerdict({
        tier: 'tier1_static_referee',
        verdict,
        kernelAccepted: false,
        reason: staticGate.ok ? 'LEAN_UNAVAILABLE_STATIC_AND_REFEREE_ONLY' : (staticGate.objection ?? 'STATIC_GATE_REJECTED'),
        ...(verdict === 'sorries' && credit ? { credit } : {}),
      })
      return toJson({
        staticGate,
        audit,
        degraded: audit.degraded,
        reason: audit.reason ?? '',
        score: scoreSketch(audit.verdict, audit.verified, audit.credit),
      })
    },
  })
}

function verifyTool(ws: WerdenWorkspaceService, verifierOptions: MathVerifierOptions): ToolDefinition {
  return defineTool({
    name: 'werden_math_verify',
    description:
      '对候选 Lean 4 证明执行三层核验：先跑零执行静态反作弊门控；若本地配置了 Lean 4 / Lake 内核则执行真实类型检查（Tier 3，满分 1.0），否则显式降级为 Tier 1（verified: false, score <= 0.9）。',
    parameters: {
      candidate: reqStr,
      frozenSource: optStr,
      frozenStatement: optStr,
      frozenPreamble: optStr,
      steps: { type: 'array', items: { type: 'object', additionalProperties: true } },
      leaves: { type: 'array', items: { type: 'object', additionalProperties: true } },
      closedSteps: optInt,
      openLeaves: optInt,
      hollowLeaf: optBool,
    },
    output: {
      ...jsonOut,
      presentationMeta: (_args, value) => {
        const audit = (value as { audit?: AuditedMathVerdict }).audit
        return {
          title: audit?.verified ? 'Lean 4 内核终验通过' : '数学证明核验结果',
          summary: audit?.verified
            ? 'Tier 3 Lean 4 内核终验通过（1.0）'
            : `${audit?.tier ?? 'tier1_static_referee'} · ${audit?.verdict ?? 'invalid'} · 评分 ${audit?.score ?? 0}`,
          deliverable: false,
          tier: audit?.tier ?? 'tier1_static_referee',
          verdict: audit?.verdict ?? 'invalid',
          verified: audit?.verified === true,
          score: audit?.score ?? 0,
          hollow: audit?.credit?.hollow === true,
          evidenceClass: audit?.evidenceClass ?? 'informal_unaudited',
        }
      },
    },
    async execute(args, exec) {
      exec.signal.throwIfAborted()
      resolveMathScope(ws, exec)
      const steps = parseSteps(args.steps)
      const leaves = parseLeaves(args.leaves)
      const explicitCredit =
        !steps && !leaves && (typeof args.closedSteps === 'number' || typeof args.openLeaves === 'number' || typeof args.hollowLeaf === 'boolean')
          ? {
              closed: Math.max(0, Math.trunc(args.closedSteps ?? 0)),
              open: Math.max(0, Math.trunc(args.openLeaves ?? 0)),
              hollow: args.hollowLeaf === true,
            }
          : undefined
      const result = await verifyMathProof(
        {
          candidate: args.candidate,
          ...(args.frozenSource ? { frozenSource: args.frozenSource } : {}),
          ...(args.frozenStatement ? { frozenStatement: args.frozenStatement } : {}),
          ...(args.frozenPreamble !== undefined ? { frozenPreamble: args.frozenPreamble } : {}),
          ...(steps ? { steps } : {}),
          ...(leaves ? { leaves } : {}),
          ...(explicitCredit ? { credit: explicitCredit } : {}),
          signal: exec.signal,
        },
        verifierOptions,
      )
      return toJson({
        ...result,
        degraded: result.audit.degraded,
        reason: result.audit.reason ?? '',
      })
    },
  })
}

function counterexampleCheckTool(
  ws: WerdenWorkspaceService,
  verifierOptions: MathVerifierOptions,
): ToolDefinition {
  return defineTool({
    name: 'werden_math_counterexample_check',
    description:
      'Tier 2 可选精确计算反例核验：运行时零耦合探测全局 calc_eval 插件进行精确有理数求值；若未安装则显式降级为 Tier 1（P7 红线：数值核验不等同于形式化证明）。',
    parameters: {
      expression: { ...reqStr, description: '待检验的精确数学表达式（如 "(3^4 + 4^4) - 5^4"）。' },
      expectedValue: { ...optStr, description: '可选预期精确值或小数字符串，用于判定是否构成反例。' },
      places: optInt,
    },
    output: {
      ...jsonOut,
      presentationMeta: (_args, value) => {
        const res = value as { audit?: AuditedMathVerdict; diagnostic?: string }
        return {
          title: '数值/符号反例核验',
          summary: (res.diagnostic ?? '').slice(0, 180),
          deliverable: false,
          tier: res.audit?.tier ?? 'tier1_static_referee',
          verdict: res.audit?.verdict ?? 'sorries',
          verified: false,
          score: res.audit?.score ?? 0,
          evidenceClass: res.audit?.evidenceClass ?? 'informal_unaudited',
        }
      },
    },
    async execute(args, exec) {
      exec.signal.throwIfAborted()
      resolveMathScope(ws, exec)
      if (!args.expression.trim()) {
        throw new ToolArgsError(['expression 不能为空'])
      }
      const res = await checkCounterexampleWithCalc(
        {
          expression: args.expression.trim(),
          ...(args.expectedValue !== undefined ? { expectedValue: args.expectedValue } : {}),
          ...(typeof args.places === 'number' ? { places: args.places } : {}),
          signal: exec.signal,
        },
        verifierOptions,
      )
      return toJson({
        ...res,
        degraded: res.audit.degraded,
        reason: res.audit.reason ?? '',
      })
    },
  })
}

/** Tools granted exclusively to `werden-math` (Domain Coordinator). */
export function coordinatorMathTools(
  ws: WerdenWorkspaceService,
  board: MathBoardStore,
  planMemory: MathPlanAndMemoryStore,
  verifierOptions: MathVerifierOptions = {},
): ToolDefinition[] {
  return [
    boardReadTool(ws, board),
    plansReadTool(ws, planMemory),
    defineTool({
      name: 'werden_math_salvage',
      description:
        '预算耗尽或需提前收口时，独立复检所有已发布证明方案，选出通过静态反作弊门控且 Protocol v3 评分最高的草图，写入 SALVAGE.md 并附加 P7 降级横幅。',
      parameters: {
        boardId: optStr,
      },
      output: {
        ...jsonOut,
        presentationMeta: (_args, value) => {
          const v = value as {
            salvaged?: boolean
            title?: string
            reason?: string
            score?: number
            evidenceClass?: string
            relativePath?: string
          }
          return {
            kind: 'artifact',
            deliverableKind: 'file',
            deliverable: v.salvaged === true,
            title: v.title ? `终局回收草图：${v.title}` : '数学证明终局回收',
            summary: v.salvaged
              ? `已保留最高分合法草图（评分 ${v.score ?? 0} · ${v.evidenceClass ?? 'informal_unaudited'}）`
              : `无可回收合法草图（${v.reason ?? 'NO_LEGAL_SKETCH_TO_SALVAGE'}）`,
            ...(v.relativePath ? { statePath: v.relativePath } : {}),
            score: v.score ?? 0,
            verified: v.evidenceClass === 'formal_verified',
            evidenceClass: v.evidenceClass ?? 'informal_unaudited',
          }
        },
      },
      async execute(args, exec) {
        exec.signal.throwIfAborted()
        const scope = resolveMathScope(ws, exec, args.boardId)
        return board.serialized(scope.topicId, scope.scopeId, () => {
          const result = planMemory.salvageBestSketch(scope.topicId, scope.scopeId)
          return toJson({
            topicId: scope.topicId,
            scopeId: scope.scopeId,
            ...result,
            ...(result.path ? { relativePath: toRelativePosix(ws, result.path) } : {}),
          })
        })
      },
    }),
    defineTool({
      name: 'werden_math_memory_distill',
      description:
        '按白板内部引用频次（[M-n]）浓缩当前数学课题的高价值引理、反例与死胡同，生成 MEMORY-DIGEST.md，并显式标注 P7 未核验推理状态。',
      parameters: {
        boardId: optStr,
        maxFacts: optInt,
      },
      output: {
        ...jsonOut,
        presentationMeta: (_args, value) => {
          const v = value as { facts?: unknown[]; relativePath?: string; containsUnauditedInference?: boolean }
          return {
            title: '数学引用浓缩记忆',
            summary: `已浓缩 ${Array.isArray(v.facts) ? v.facts.length : 0} 条高被引发现${v.containsUnauditedInference ? '（含未终验推理）' : ''}`,
            deliverable: false,
            ...(v.relativePath ? { statePath: v.relativePath } : {}),
          }
        },
      },
      async execute(args, exec) {
        exec.signal.throwIfAborted()
        const scope = resolveMathScope(ws, exec, args.boardId)
        return board.serialized(scope.topicId, scope.scopeId, () => {
          const digest = planMemory.distill(scope.topicId, scope.scopeId, {
            ...(typeof args.maxFacts === 'number' ? { maxFacts: args.maxFacts } : {}),
            writeDigestFile: true,
          })
          return toJson({
            ...digest,
            ...(digest.digestPath ? { relativePath: toRelativePosix(ws, digest.digestPath) } : {}),
          })
        })
      },
    }),
    defineTool({
      name: 'werden_math_proof_card_emit',
      description:
        '在课题数学目录输出带 KaTeX 公式与强制 P7 核验横幅的结构化推理结论卡（PROOF-CARD.md）。绝不允许 LLM 伪造 verified=true 或文献 [[cite:...]] 锚点。',
      parameters: {
        boardId: optStr,
        title: { ...reqStr, description: '定理/结论卡片标题（单行，1-200 字）。' },
        statementLatex: { ...reqStr, description: '核心命题或定理的 LaTeX 公式（不含外层 $$）。' },
        proofSummary: { ...reqStr, description: '结构化证明要点与关键步骤（可引用白板条目 [M-n]，严禁伪造 [[cite:...]]）。' },
        leanCandidate: { ...optStr, description: '可选完整 Lean 4 证明源码；提供时由系统实时复核真伪。' },
        frozenSource: optStr,
        frozenStatement: optStr,
        frozenPreamble: optStr,
        directionId: optStr,
        limitations: optStr,
      },
      output: {
        ...jsonOut,
        presentationMeta: (_args, value) => {
          const v = value as {
            title?: string
            relativePath?: string
            audit?: AuditedMathVerdict
            directionId?: string
          }
          const verified = v.audit?.verified === true
          return {
            kind: 'artifact',
            deliverableKind: 'file',
            deliverable: true,
            title: v.title ?? '数学推理结论卡',
            summary: verified
              ? 'Tier 3 Lean 4 内核终验通过（1.0）'
              : `非形式化/降级结论卡（${v.audit?.tier ?? 'tier1_static_referee'} · 评分 ${v.audit?.score ?? 0}）`,
            ...(v.relativePath ? { statePath: v.relativePath } : {}),
            ...(v.directionId ? { directionId: v.directionId } : {}),
            tier: v.audit?.tier ?? 'tier1_static_referee',
            verdict: v.audit?.verdict ?? 'complete',
            verified,
            score: v.audit?.score ?? 0,
            evidenceClass: v.audit?.evidenceClass ?? 'informal_unaudited',
          }
        },
      },
      async execute(args, exec) {
        exec.signal.throwIfAborted()
        const scope = resolveMathScope(ws, exec, args.boardId)
        const title = args.title.trim()
        const statementLatex = args.statementLatex.trim()
        const proofSummary = args.proofSummary.trim()
        if (!title || title.length > 200 || /[\r\n]/.test(title)) {
          throw new ToolArgsError(['title 必须是 1-200 字的非空单行文本'])
        }
        if (!statementLatex || !proofSummary) {
          throw new ToolArgsError(['statementLatex 与 proofSummary 均不能为空'])
        }
        if (
          FABRICATED_CITE_RE.test(title) ||
          FABRICATED_CITE_RE.test(statementLatex) ||
          FABRICATED_CITE_RE.test(proofSummary) ||
          (args.limitations && FABRICATED_CITE_RE.test(args.limitations))
        ) {
          throw new MathHarnessError(
            'FABRICATED_CITATION_FORBIDDEN',
            'P7 红线：数学推导结论卡禁止写入或伪造文献锚点 [[cite:...]]，引用内部推演请使用白板编号 [M-n]',
          )
        }

        // Compute verification audit objectively; LLM arguments can NEVER forge verified=true.
        let audit: AuditedMathVerdict
        let diagnostics: readonly string[]
        if (args.leanCandidate?.trim()) {
          const verified = await verifyMathProof(
            {
              candidate: args.leanCandidate,
              ...(args.frozenSource ? { frozenSource: args.frozenSource } : {}),
              ...(args.frozenStatement ? { frozenStatement: args.frozenStatement } : {}),
              ...(args.frozenPreamble !== undefined ? { frozenPreamble: args.frozenPreamble } : {}),
              signal: exec.signal,
            },
            verifierOptions,
          )
          audit = verified.audit
          diagnostics = verified.diagnostics
        } else {
          audit = buildAuditedVerdict({
            tier: 'tier1_static_referee',
            verdict: 'complete',
            kernelAccepted: false,
            reason: 'INFORMAL_PROOF_NO_LEAN_KERNEL',
          })
          diagnostics = ['未提供 Lean 4 源码或未配置本地 Lean 4 内核，结论卡处于 Tier 1 非形式化审稿状态。']
        }

        const formal = isFormallyAuditedEvidence(audit)
        const banner = formal
          ? '> **核验状态**：Tier 3 Lean 4 内核终验通过（`verified: true`, `score: 1.0`, `formal_verified`）。'
          : `> **非形式化 / 降级声明（P7 红线）**：本结论卡尚未通过 Lean 4 内核终验（\`tier=${audit.tier}\`, \`verified=false\`, \`degraded=${audit.degraded}\`, \`score=${audit.score}\`, \`reason=${audit.reason ?? 'UNVERIFIED'}\`）。严禁将本结论冒充文献 \`SourceAnchor\` 或已通过形式化机器证明的定理。`

        const cleanFormula = statementLatex.replace(/^\$\$\s*/, '').replace(/\s*\$\$$/, '')
        const sections = [
          `# 数学推理结论卡：${title}`,
          '',
          banner,
          '',
          '## 核心命题（KaTeX）',
          '',
          '$$',
          cleanFormula,
          '$$',
          '',
          '## 证明要点与论证链路',
          '',
          proofSummary,
          '',
          '## 核验与边界摘要',
          '',
          `- **核验层级**：\`${audit.tier}\`（\`${audit.evidenceClass}\`）`,
          `- **Protocol v3 评分**：\`${audit.score}\`（\`${audit.verdict}\`）`,
          ...(args.directionId ? [`- **关联方向 ID**：\`${args.directionId}\``] : []),
          ...diagnostics.map(line => `- **诊断**：${line}`),
          ...(args.limitations?.trim() ? [`- **适用前提与局限**：${args.limitations.trim()}`] : []),
        ]
        if (args.leanCandidate?.trim()) {
          sections.push('', '## Lean 4 候选源码', '', '```lean', args.leanCandidate.trim(), '```')
        }
        sections.push('')
        const markdown = sections.join('\n')
        assertNoSecrets(markdown, 'PROOF-CARD.md')

        return board.serialized(scope.topicId, scope.scopeId, () => {
          board.docs.write(scope.topicId, scope.scopeId, 'card', markdown, 'PROOF-CARD.md')
          const target = board.docs.writeCompatibilityFile(scope.topicId, scope.scopeId, 'card', 'PROOF-CARD.md')
          const docId = target.slice('werden:doc/'.length)
          return toJson({
            topicId: scope.topicId,
            scopeId: scope.scopeId,
            title,
            ...(args.directionId ? { directionId: args.directionId } : {}),
            path: target,
            docId,
            address: `werden:doc/${docId}`,
            relativePath: target,
            audit,
            verified: audit.verified,
            degraded: audit.degraded,
            reason: audit.reason ?? '',
            diagnostics,
          })
        })
      },
    }),
  ]
}

/** Tools granted exclusively to `werden-math-explorer` (NO referee verdict tool). */
export function explorerMathTools(
  ws: WerdenWorkspaceService,
  board: MathBoardStore,
  planMemory: MathPlanAndMemoryStore,
  verifierOptions: MathVerifierOptions = {},
): ToolDefinition[] {
  return [
    defineTool({
      name: 'werden_math_register_direction',
      description:
        '开题判重：在共享发现白板注册新证明方向。自动同时比对活跃方向与历史死胡同（中英文双语分词），若相似度超阈值则拦截并返回冲突方向，防止重复走死路。',
      parameters: {
        boardId: optStr,
        title: reqStr,
        approach: reqStr,
        similarityThreshold: optNum,
      },
      output: {
        ...jsonOut,
        presentationMeta: (_args, value) => {
          const v = value as {
            registered?: boolean
            direction?: { id: string; title: string }
            duplicateOf?: { id: string; title: string; status: string }
          }
          return {
            title: v.registered ? '已注册证明方向' : '方向判重拦截',
            summary: v.registered
              ? `新方向：${v.direction?.title ?? ''}`
              : `与已有方向「${v.duplicateOf?.title ?? ''}」（${v.duplicateOf?.status ?? ''}）高度重叠`,
            deliverable: false,
            ...(v.direction?.id ? { directionId: v.direction.id } : {}),
          }
        },
      },
      async execute(args, exec) {
        exec.signal.throwIfAborted()
        const scope = resolveMathScope(ws, exec, args.boardId)
        return board.serialized(scope.topicId, scope.scopeId, () =>
          toJson({
            topicId: scope.topicId,
            scopeId: scope.scopeId,
            ...board.registerDirection({
              topicId: scope.topicId,
              scopeId: scope.scopeId,
              title: args.title,
              approach: args.approach,
              ownerSessionId: scope.sessionId,
              ...(typeof args.similarityThreshold === 'number'
                ? { similarityThreshold: args.similarityThreshold }
                : {}),
            }),
          }),
        )
      },
    }),
    defineTool({
      name: 'werden_math_board_post',
      description:
        '向共享发现白板（44 KiB 硬上限，不静默丢弃）发布阶段性发现、引理、反例、问题或死胡同；系统自动分配 [M-n] 引用键并解析正文中的内部引用。',
      parameters: {
        boardId: optStr,
        kind: {
          type: 'string',
          required: true,
          enum: ['finding', 'lemma', 'counterexample', 'dead_end', 'question'] as const,
        },
        title: reqStr,
        body: reqStr,
        directionId: optStr,
      },
      output: {
        ...jsonOut,
        presentationMeta: (_args, value) => {
          const entry = (value as { entry?: { refKey?: string; kind?: string; title?: string; directionId?: string } }).entry
          return {
            title: `白板条目 [${entry?.refKey ?? 'M-?'}]`,
            summary: entry?.title ?? '',
            deliverable: false,
            ...(entry?.refKey ? { refKey: entry.refKey } : {}),
            ...(entry?.kind ? { entryKind: entry.kind } : {}),
            ...(entry?.directionId ? { directionId: entry.directionId } : {}),
          }
        },
      },
      async execute(args, exec) {
        exec.signal.throwIfAborted()
        const scope = resolveMathScope(ws, exec, args.boardId)
        return board.serialized(scope.topicId, scope.scopeId, () => {
          const entry = board.postEntry({
            topicId: scope.topicId,
            scopeId: scope.scopeId,
            kind: args.kind as ResearchBoardEntryKind,
            title: args.title,
            body: args.body,
            authorSessionId: scope.sessionId,
            ...(args.directionId ? { directionId: args.directionId } : {}),
            evidenceClass: 'informal_unaudited',
          })
          return toJson({ topicId: scope.topicId, scopeId: scope.scopeId, entry })
        })
      },
    }),
    boardReadTool(ws, board),
    defineTool({
      name: 'werden_math_plan_publish',
      description:
        '向跨分支证明方案账本（plans.json）发布当前策略与可选 Lean 4 草图；自动去重并运行静态反作弊门控与 Protocol v3 评分，供后续终局回收。',
      parameters: {
        boardId: optStr,
        title: reqStr,
        strategy: reqStr,
        directionId: optStr,
        candidateLean: optStr,
        frozenSource: optStr,
        steps: { type: 'array', items: { type: 'object', additionalProperties: true } },
        leaves: { type: 'array', items: { type: 'object', additionalProperties: true } },
        closedSteps: optInt,
        openLeaves: optInt,
        hollowLeaf: optBool,
        similarityThreshold: optNum,
      },
      output: jsonOut,
      async execute(args, exec) {
        exec.signal.throwIfAborted()
        const scope = resolveMathScope(ws, exec, args.boardId)
        const sorryCount = args.candidateLean ? runStaticGate(args.candidateLean, { mode: 'partial' }).sorryCount : 0
        const credit = args.candidateLean
          ? buildCreditInput({
              steps: args.steps,
              leaves: args.leaves,
              ...(typeof args.closedSteps === 'number' ? { closedSteps: args.closedSteps } : {}),
              ...(typeof args.openLeaves === 'number' ? { openLeaves: args.openLeaves } : {}),
              ...(typeof args.hollowLeaf === 'boolean' ? { hollowLeaf: args.hollowLeaf } : {}),
              sorryCount,
            })
          : undefined
        return board.serialized(scope.topicId, scope.scopeId, () =>
          toJson({
            topicId: scope.topicId,
            scopeId: scope.scopeId,
            ...planMemory.publishPlan({
              topicId: scope.topicId,
              scopeId: scope.scopeId,
              title: args.title,
              strategy: args.strategy,
              authorSessionId: scope.sessionId,
              ...(args.directionId ? { directionId: args.directionId } : {}),
              ...(args.candidateLean ? { candidateLean: args.candidateLean } : {}),
              ...(args.frozenSource ? { frozenSource: args.frozenSource } : {}),
              ...(credit ? { credit } : {}),
              ...(typeof args.similarityThreshold === 'number'
                ? { similarityThreshold: args.similarityThreshold }
                : {}),
            }),
          }),
        )
      },
    }),
    plansReadTool(ws, planMemory),
    defineTool({
      name: 'werden_math_state_write',
      description: '原地覆写当前数学研究域的 ≤60 行现状表（STATE.md），防止长上下文追加膨胀。',
      parameters: {
        boardId: optStr,
        markdown: { ...reqStr, description: '不超过 60 行的 Markdown 现状摘要。' },
      },
      output: {
        ...jsonOut,
        presentationMeta: (_args, value) => {
          const v = value as { relativePath?: string; lineCount?: number }
          return {
            title: '更新 STATE.md',
            summary: `已写入 ${v.lineCount ?? 0} 行（上限 60 行）`,
            deliverable: false,
            ...(v.relativePath ? { statePath: v.relativePath } : {}),
            ...(typeof v.lineCount === 'number' ? { lineCount: v.lineCount } : {}),
          }
        },
      },
      async execute(args, exec) {
        exec.signal.throwIfAborted()
        const scope = resolveMathScope(ws, exec, args.boardId)
        return board.serialized(scope.topicId, scope.scopeId, () => {
          const saved = board.writeState(scope.topicId, scope.scopeId, args.markdown)
          return toJson({
            topicId: scope.topicId,
            scopeId: scope.scopeId,
            ...saved,
            relativePath: toRelativePosix(ws, saved.path),
          })
        })
      },
    }),
    staticCheckTool(ws),
    verifyTool(ws, verifierOptions),
    counterexampleCheckTool(ws, verifierOptions),
  ]
}

/** Tools granted exclusively to `werden-math-referee` (independent verification + 2-strike verdict). */
export function refereeMathTools(
  ws: WerdenWorkspaceService,
  board: MathBoardStore,
  planMemory: MathPlanAndMemoryStore,
  verifierOptions: MathVerifierOptions = {},
): ToolDefinition[] {
  return [
    boardReadTool(ws, board),
    plansReadTool(ws, planMemory),
    staticCheckTool(ws),
    verifyTool(ws, verifierOptions),
    counterexampleCheckTool(ws, verifierOptions),
    defineTool({
      name: 'werden_math_referee_submit',
      description:
        '提交独立审稿裁决（2-strike 淘汰协议）：complete 通过方向（finish=true 时封板白板并返回待叫停的其余探索分支 ID）；minor_gap / fatal_gap / unverified_claim 首次置 needs_revision 允许原地修补 1 次，二次驳回自动淘汰为 abandoned 并记录 dead_end。',
      parameters: {
        boardId: optStr,
        directionId: reqStr,
        verdict: {
          type: 'string',
          required: true,
          enum: ['complete', 'minor_gap', 'fatal_gap', 'unverified_claim'] as const,
        },
        critique: reqStr,
        gaps: {
          type: 'array',
          items: { type: 'object', additionalProperties: true },
          description: '可选结构化漏洞清单 [{ location, detail, severity: minor|fatal|unverified }]。',
        },
        finish: {
          ...optBool,
          description: '仅当 verdict=complete 且确认终结全题时设为 true；将封板白板并列出需总控叫停的其余活跃分支。',
        },
      },
      output: {
        ...jsonOut,
        presentationMeta: (args, value) => {
          const v = value as {
            direction?: { id: string; title: string; status: string }
            deadEndRecorded?: boolean
            finished?: boolean
          }
          return {
            title: v.finished
              ? '审稿终结通过'
              : v.deadEndRecorded
                ? '审稿二轮淘汰（死胡同）'
                : `审稿裁决（${String(args.verdict)}）`,
            summary: `${v.direction?.title ?? ''} → ${v.direction?.status ?? ''}`,
            deliverable: false,
            ...(v.direction?.id ? { directionId: v.direction.id } : {}),
            verdict: String(args.verdict),
            deadEndRecorded: v.deadEndRecorded === true,
            finished: v.finished === true,
          }
        },
      },
      async execute(args, exec) {
        exec.signal.throwIfAborted()
        const scope = resolveMathScope(ws, exec, args.boardId)
        const gaps = parseGaps(args.gaps)
        if (args.finish === true && args.verdict !== 'complete') {
          throw new ToolArgsError(['仅当 verdict 为 complete 时才允许设置 finish: true'])
        }
        return board.serialized(scope.topicId, scope.scopeId, () =>
          toJson({
            topicId: scope.topicId,
            scopeId: scope.scopeId,
            ...board.recordRefereeVerdict({
              topicId: scope.topicId,
              scopeId: scope.scopeId,
              directionId: args.directionId,
              verdict: args.verdict as RefereeVerdictKind,
              critique: args.critique,
              ...(gaps ? { gaps } : {}),
              ...(args.finish === true ? { finish: true } : {}),
              authorSessionId: scope.sessionId,
            }),
          }),
        )
      },
    }),
  ]
}
