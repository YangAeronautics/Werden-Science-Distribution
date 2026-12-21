/**
 * 3-Tier explicit verification connector implementing `@werden-science/dsh-contracts` `TieredVerifier`:
 * - Tier 1 (zero-config default): pure TS static anti-gaming gate + Protocol v3 (`degraded: true`, `verified: false`, score <= 0.9).
 * - Tier 2 (optional `@werden-science/dsh-calc` via zero-import runtime `ctx.get('tools')` probe — P8 compliant):
 *   exact rational/symbolic counterexample checking (`degraded: true`, `verified: false`, `evidenceClass: 'symbolic_checked'`).
 * - Tier 3 (optional local `lean` / `lake` executable): real Lean 4 kernel compilation + unused-variable warning extraction
 *   (`verified: true`, `degraded: false`, `evidenceClass: 'formal_verified'`, score `1.0` ONLY on exit 0 + zero sorries).
 */

import { execFile } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { TieredVerifier } from '@werden-science/dsh-contracts'
import {
  buildAuditedVerdict,
  classifyLeanError,
  evaluateSketchCredit,
  extractUnusedVariableWarnings,
  type AuditedMathVerdict,
  type ClosedStepObservation,
  type LeanErrorClass,
  type OpenLeafObservation,
  type SketchCredit,
} from './sketch-scorer.ts'
import { runStaticGate, type StaticCheckResult } from './static-gate.ts'

const execFileAsync = promisify(execFile)

export interface RuntimeToolRegistryLike {
  get?(name: string): {
    execute(args: Record<string, unknown>, exec: { signal: AbortSignal }): Promise<Record<string, unknown>>
  } | undefined
}

export type LeanExecRunner = (
  command: string,
  args: readonly string[],
  options: { readonly cwd?: string; readonly signal: AbortSignal; readonly timeout: number },
) => Promise<{ readonly stdout: string; readonly stderr: string }>

export interface MathVerifierOptions {
  readonly leanCommand?: string
  readonly lakeProjectDir?: string
  readonly verifyTimeoutMs?: number
  /** Optional runtime lookup to probe global `calc_eval` without compile-time coupling (P8). */
  readonly getToolRegistry?: () => RuntimeToolRegistryLike | undefined
  /** Optional process runner override for deterministic tests; defaults to real `execFile`. */
  readonly execRunner?: LeanExecRunner
}

export interface VerifyProofInput {
  readonly candidate: string
  readonly frozenStatement?: string
  readonly frozenPreamble?: string
  readonly frozenSource?: string
  readonly credit?: SketchCredit
  readonly steps?: readonly ClosedStepObservation[]
  readonly leaves?: readonly OpenLeafObservation[]
  readonly signal: AbortSignal
}

export interface VerifyProofResult {
  readonly staticGate: StaticCheckResult
  readonly audit: AuditedMathVerdict
  readonly diagnostics: readonly string[]
  readonly unusedVariables?: readonly string[]
}

export interface CounterexampleCheckInput {
  readonly expression: string
  readonly expectedValue?: string
  readonly places?: number
  readonly signal: AbortSignal
}

export interface CounterexampleCheckResult {
  readonly audit: AuditedMathVerdict
  readonly calcAvailable: boolean
  readonly expression: string
  readonly exact?: string
  readonly decimal?: string
  readonly matchesExpected?: boolean
  readonly diagnostic: string
}

function resolveCredit(input: VerifyProofInput, sorryCount: number): SketchCredit | undefined {
  if (input.steps || input.leaves) {
    return evaluateSketchCredit({
      steps: input.steps ?? [],
      leaves: input.leaves ?? [],
    })
  }
  if (input.credit) return input.credit
  return sorryCount > 0 ? { closed: 0, open: sorryCount, hollow: false } : undefined
}

/**
 * Tier 2 optional numerical/symbolic counterexample verification through zero-import runtime
 * lookup of `@werden-science/dsh-calc`'s `calc_eval` tool (P8 compliant, P7 enforced).
 */
export async function checkCounterexampleWithCalc(
  input: CounterexampleCheckInput,
  options: MathVerifierOptions = {},
): Promise<CounterexampleCheckResult> {
  input.signal.throwIfAborted()
  const registry = options.getToolRegistry?.()
  const calcTool = registry?.get?.('calc_eval')

  if (!calcTool || typeof calcTool.execute !== 'function') {
    return {
      audit: buildAuditedVerdict({
        tier: 'tier1_static_referee',
        verdict: 'sorries',
        kernelAccepted: false,
        reason: 'CALC_TOOL_UNAVAILABLE',
      }),
      calcAvailable: false,
      expression: input.expression,
      diagnostic: '未检测到全局精确计算插件（calc_eval），已显式降级为 Tier 1 静态/人工检验；安装并启用 @werden-science/dsh-calc 后可解锁 Tier 2 符号反例核验。',
    }
  }

  try {
    const raw = await calcTool.execute(
      {
        expression: input.expression,
        ...(typeof input.places === 'number' ? { places: input.places } : {}),
      },
      { signal: input.signal },
    )
    const exact = typeof raw.exact === 'string' ? raw.exact : String(raw.exact ?? '')
    const decimal = typeof raw.decimal === 'string' ? raw.decimal : String(raw.decimal ?? '')
    const matchesExpected =
      input.expectedValue !== undefined
        ? exact.trim() === input.expectedValue.trim() || decimal.trim() === input.expectedValue.trim()
        : undefined
    return {
      audit: buildAuditedVerdict({
        tier: 'tier2_symbolic',
        verdict: matchesExpected === false ? 'errors' : 'complete',
        kernelAccepted: false,
        reason: 'SYMBOLIC_VERIFIED_NO_LEAN_KERNEL',
      }),
      calcAvailable: true,
      expression: input.expression,
      exact,
      decimal,
      ...(matchesExpected !== undefined ? { matchesExpected } : {}),
      diagnostic:
        matchesExpected === false
          ? `Tier 2 数值核验发现反例：${input.expression} = ${exact}（预期 ${input.expectedValue}）。`
          : `Tier 2 精确计算结果：${input.expression} = ${exact}（≈ ${decimal}）；注意 P7 红线：符号数值核验不等同于 Lean 4 内核终验。`,
    }
  } catch (error) {
    if (input.signal.aborted || (error instanceof Error && error.name === 'AbortError')) {
      throw input.signal.reason ?? error
    }
    const msg = error instanceof Error ? error.message : String(error)
    return {
      audit: buildAuditedVerdict({
        tier: 'tier2_symbolic',
        verdict: 'errors',
        kernelAccepted: false,
        reason: `CALC_EVAL_ERROR:${msg}`,
      }),
      calcAvailable: true,
      expression: input.expression,
      diagnostic: `Tier 2 符号计算求值失败：${msg}`,
    }
  }
}

export async function verifyMathProof(
  input: VerifyProofInput,
  options: MathVerifierOptions = {},
): Promise<VerifyProofResult> {
  input.signal.throwIfAborted()

  const preCheckPartial = runStaticGate(input.candidate, {
    ...(input.frozenSource ? { frozenSource: input.frozenSource } : {}),
    ...(input.frozenStatement ? { frozenStatement: input.frozenStatement } : {}),
    ...(input.frozenPreamble !== undefined ? { frozenPreamble: input.frozenPreamble } : {}),
    mode: 'partial',
  })
  const hasSorries = preCheckPartial.sorryCount > 0
  const staticGate = hasSorries
    ? preCheckPartial
    : runStaticGate(input.candidate, {
        ...(input.frozenSource ? { frozenSource: input.frozenSource } : {}),
        ...(input.frozenStatement ? { frozenStatement: input.frozenStatement } : {}),
        ...(input.frozenPreamble !== undefined ? { frozenPreamble: input.frozenPreamble } : {}),
        mode: 'full',
      })

  if (!staticGate.ok) {
    return {
      staticGate,
      audit: buildAuditedVerdict({
        tier: 'tier1_static_referee',
        verdict: 'invalid',
        kernelAccepted: false,
        reason: staticGate.objection ?? 'STATIC_GATE_REJECTED',
      }),
      diagnostics: staticGate.objection ? [staticGate.objection] : [],
    }
  }

  const credit = resolveCredit(input, staticGate.sorryCount)
  const leanCmd = options.leanCommand?.trim() ?? ''
  const lakeDir = options.lakeProjectDir?.trim() ?? ''

  // Tier 1 default: zero-config mode without a configured Lean 4 / Lake binary
  if (!leanCmd && !lakeDir) {
    const verdict = hasSorries ? 'sorries' : 'complete'
    return {
      staticGate,
      audit: buildAuditedVerdict({
        tier: 'tier1_static_referee',
        verdict,
        kernelAccepted: false,
        reason: 'LEAN_UNAVAILABLE_STATIC_AND_REFEREE_ONLY',
        ...(hasSorries && credit ? { credit } : {}),
      }),
      diagnostics: [
        hasSorries
          ? `静态反作弊通过，仍含 ${staticGate.sorryCount} 处 sorry/admit；未配置本地 Lean 4 内核，仅输出 Tier 1 草图评分。`
          : '静态反作弊通过且无 sorry；未配置本地 Lean 4 内核，分数封顶 0.9（未通过内核终验，严禁冒充形式化已证）。',
      ],
    }
  }

  // Tier 3: invoke administrator-configured Lean 4 or `lake env lean` without shell interpolation
  const workDir = mkdtempSync(join(tmpdir(), 'werden-lean-'))
  const filePath = join(workDir, 'Candidate.lean')
  const timeoutMs = Math.max(1_000, Math.min(300_000, options.verifyTimeoutMs ?? 30_000))
  const useLake = Boolean(lakeDir)
  if (useLake && !existsSync(lakeDir)) {
    rmSync(workDir, { recursive: true, force: true })
    return {
      staticGate,
      audit: buildAuditedVerdict({
        tier: 'tier1_static_referee',
        verdict: hasSorries ? 'sorries' : 'complete',
        kernelAccepted: false,
        reason: 'LAKE_PROJECT_DIR_NOT_FOUND',
        ...(hasSorries && credit ? { credit } : {}),
      }),
      diagnostics: [`指定的 lakeProjectDir 不存在，已显式降级为 Tier 1 静态检查。`],
    }
  }

  const command = useLake ? (leanCmd || 'lake') : leanCmd
  const args = useLake ? ['env', 'lean', filePath] : [filePath]

  try {
    writeFileSync(filePath, input.candidate, 'utf8')
    input.signal.throwIfAborted()
    const runner: LeanExecRunner =
      options.execRunner ??
      ((cmd, argv, opts) =>
        execFileAsync(cmd, [...argv], {
          ...(opts.cwd ? { cwd: opts.cwd } : {}),
          signal: opts.signal,
          timeout: opts.timeout,
          maxBuffer: 1024 * 1024,
          windowsHide: true,
        }))
    const { stdout, stderr } = await runner(command, args, {
      ...(useLake ? { cwd: lakeDir } : {}),
      signal: input.signal,
      timeout: timeoutMs,
    })
    const combinedOutput = [stdout, stderr].filter(Boolean).join('\n')
    const unusedVariables = extractUnusedVariableWarnings(combinedOutput)
    const verdict = hasSorries ? 'sorries' : 'complete'
    return {
      staticGate,
      audit: buildAuditedVerdict({
        tier: 'tier3_lean_kernel',
        verdict,
        kernelAccepted: !hasSorries,
        reason: hasSorries ? 'PROOF_HAS_REMAINING_SORRIES' : null,
        ...(hasSorries && credit ? { credit } : {}),
      }),
      diagnostics: [
        hasSorries
          ? `Lean 4 类型检查通过，但仍有 ${staticGate.sorryCount} 处 sorry。`
          : 'Lean 4 内核终验通过（1.0，formal_verified）。',
      ],
      ...(unusedVariables.length > 0 ? { unusedVariables } : {}),
    }
  } catch (error) {
    if (input.signal.aborted || (error instanceof Error && error.name === 'AbortError')) {
      throw input.signal.reason ?? error
    }
    const err = error as NodeJS.ErrnoException & { stdout?: string; stderr?: string }
    if (err.code === 'ENOENT' || err.code === 'EACCES') {
      const verdict = hasSorries ? 'sorries' : 'complete'
      return {
        staticGate,
        audit: buildAuditedVerdict({
          tier: 'tier1_static_referee',
          verdict,
          kernelAccepted: false,
          reason: `LEAN_COMMAND_UNAVAILABLE:${err.code}`,
          ...(hasSorries && credit ? { credit } : {}),
        }),
        diagnostics: [`Lean 可执行文件不可用（${err.code}），已显式降级为 Tier 1 静态检查。`],
      }
    }
    const streamOutput = [err.stderr, err.stdout].filter(Boolean).join('\n').trim()
    const rawOutput = streamOutput || err.message || ''
    // Lean can launch while its installation is incomplete. Missing Init is not a proof error.
    if (/\berror: object file '[^'\r\n]*[/\\]Init\.olean' of module Init does not exist(?:\r?$)/m.test(streamOutput)) {
      return {
        staticGate,
        audit: buildAuditedVerdict({
          tier: 'tier1_static_referee',
          verdict: hasSorries ? 'sorries' : 'complete',
          kernelAccepted: false,
          reason: 'LEAN_STDLIB_UNAVAILABLE',
          ...(hasSorries && credit ? { credit } : {}),
        }),
        diagnostics: ['Lean 的标准库 Init.olean 不完整；未执行形式化终验。'],
      }
    }
    const unusedVariables = extractUnusedVariableWarnings(rawOutput)
    const errorLines = rawOutput
      .split(/\r?\n/)
      .map(l => l.trim())
      .filter(Boolean)
      .slice(0, 12)
    const classes: LeanErrorClass[] = [...new Set(errorLines.map(classifyLeanError))]
    return {
      staticGate,
      audit: buildAuditedVerdict({
        tier: 'tier3_lean_kernel',
        verdict: 'errors',
        kernelAccepted: false,
        reason: 'LEAN_ELABORATION_ERRORS',
        errorClasses: classes,
        errorCount: Math.max(1, errorLines.length),
      }),
      diagnostics: errorLines.length > 0 ? errorLines : ['Lean 4 编译返回非零退出码'],
      ...(unusedVariables.length > 0 ? { unusedVariables } : {}),
    }
  } finally {
    rmSync(workDir, { recursive: true, force: true })
  }
}

export function createMathTieredVerifier(
  options: MathVerifierOptions = {},
): TieredVerifier<VerifyProofInput, VerifyProofResult> {
  return {
    verify(input: VerifyProofInput) {
      return verifyMathProof(input, options)
    },
  }
}
