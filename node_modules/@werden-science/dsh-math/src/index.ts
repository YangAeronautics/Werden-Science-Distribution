import { Service, type Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import type {} from '@werden-science/dsh-agents'
import type {} from '@werden-science/dsh-workspace'
import type { TieredVerifier } from '@werden-science/dsh-contracts'
import { DEFAULT_MAX_BOARD_BYTES, MathBoardStore } from './board-store.ts'
import { MathPlanAndMemoryStore } from './plan-and-memory.ts'
import { MATH_DOMAIN_SKILLS } from './skills.ts'
import { coordinatorMathTools, explorerMathTools, refereeMathTools } from './tools.ts'
import {
  createMathTieredVerifier,
  type MathVerifierOptions,
  type RuntimeToolRegistryLike,
  type VerifyProofInput,
  type VerifyProofResult,
} from './verifier.ts'

export * from './static-gate.ts'
export * from './sketch-scorer.ts'
export * from './board-store.ts'
export * from './plan-and-memory.ts'
export * from './verifier.ts'
export * from './skills.ts'
export * from './tools.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    werdenMath: WerdenMathService
  }
}

export interface Config {
  leanCommand: string
  lakeProjectDir: string
  verifyTimeoutMs: number
  maxBoardBytes: number
}

export const Config: Schema<Config> = Schema.object({
  leanCommand: Schema.string()
    .default('')
    .description('Optional administrator-configured Lean 4 or Lake executable path for Tier 3 kernel verification.'),
  lakeProjectDir: Schema.string()
    .default('')
    .description('Optional Lake project directory used with `lake env lean` for Mathlib-backed Tier 3 verification.'),
  verifyTimeoutMs: Schema.number()
    .min(1_000)
    .max(300_000)
    .default(30_000)
    .description('Maximum timeout in milliseconds for each Lean 4 kernel invocation.'),
  maxBoardBytes: Schema.number()
    .min(4_096)
    .max(262_144)
    .default(DEFAULT_MAX_BOARD_BYTES)
    .description('Hard byte ceiling for the shared math discovery board (default 44 KiB, rejects without silent drop).'),
})

export const name = 'werden-math'
export const inject = ['werdenWorkspace', 'werdenAgents']

export class WerdenMathService extends Service {
  static inject = inject
  readonly board: MathBoardStore
  readonly planMemory: MathPlanAndMemoryStore
  readonly verifier: TieredVerifier<VerifyProofInput, VerifyProofResult>
  readonly verifierOptions: MathVerifierOptions

  constructor(ctx: Context, config: Config) {
    super(ctx, 'werdenMath')
    const workspace = ctx.werdenWorkspace
    this.board = new MathBoardStore(workspace, config.maxBoardBytes)
    this.planMemory = new MathPlanAndMemoryStore(this.board)
    this.verifierOptions = {
      get leanCommand() {
        return workspace.preferences?.getPreferences().leanCommand?.trim() || config.leanCommand
      },
      get lakeProjectDir() {
        return workspace.preferences?.getPreferences().lakeProjectDir?.trim() || config.lakeProjectDir
      },
      verifyTimeoutMs: config.verifyTimeoutMs,
      getToolRegistry: () => ctx.get('tools' as never) as RuntimeToolRegistryLike | undefined,
    }
    this.verifier = createMathTieredVerifier(this.verifierOptions)

    // Register 3 role-isolated specialist domains (coordinator, explorer, referee) and release in reverse order.
    ctx.effect(() => {
      const offCoordinator = ctx.werdenAgents.registerSpecialistDomain({
        presetId: 'werden-math',
        nodeKind: 'idea',
        delegatablePresets: ['werden-math-explorer', 'werden-math-referee'],
        promptSection: [
          '工具契约（数学总控）：经 werden_domain_dispatch 派发探索与独立审稿；收到 finish=true 后调用 werden_domain_stop（stopAllExceptSessionId）与 werden_math_proof_card_emit 输出带核验层级的结论卡；预算耗尽调用 werden_math_salvage 与 werden_math_memory_distill。',
        ].join('\n'),
        skills: MATH_DOMAIN_SKILLS,
        tools: coordinatorMathTools(workspace, this.board, this.planMemory, this.verifierOptions),
      })

      const offExplorer = ctx.werdenAgents.registerSpecialistDomain({
        presetId: 'werden-math-explorer',
        nodeKind: 'idea',
        promptSection: [
          '工具契约（数学探索）：开题先调 werden_math_register_direction 判重；发现写 werden_math_board_post、方案发 werden_math_plan_publish、每轮覆写 ≤60 行 werden_math_state_write；Lean 4 证明前运行 werden_math_static_check 与 werden_math_verify，反例调 werden_math_counterexample_check。',
        ].join('\n'),
        skills: MATH_DOMAIN_SKILLS,
        tools: explorerMathTools(workspace, this.board, this.planMemory, this.verifierOptions),
      })

      const offReferee = ctx.werdenAgents.registerSpecialistDomain({
        presetId: 'werden-math-referee',
        nodeKind: 'idea',
        promptSection: [
          '工具契约（数学审稿）：经 werden_math_board_read / werden_math_plans_read 读取候选，独立重跑 werden_math_static_check、werden_math_verify 与 werden_math_counterexample_check，以 werden_math_referee_submit 提交结构化裁决（complete/minor_gap/fatal_gap/unverified_claim + gaps[]）。',
        ].join('\n'),
        skills: MATH_DOMAIN_SKILLS,
        tools: refereeMathTools(workspace, this.board, this.planMemory, this.verifierOptions),
      })

      return () => {
        offReferee()
        offExplorer()
        offCoordinator()
      }
    })
  }
}

export async function apply(ctx: Context, config: Config): Promise<void> {
  await ctx.plugin(WerdenMathService, config).await()
}
