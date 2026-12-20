import { Service, type Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import type {} from '@werden-science/dsh-agents'
import type {} from '@werden-science/dsh-workspace'
import { ideationTools, registerWinnerDecisions } from './tools.ts'

export * from './funnel.ts'
export * from './tools.ts'

declare module '@deepseek-ai/cordis' { interface Context { werdenIdeation: WerdenIdeationService } }
export interface Config {}
export const Config: Schema<Config> = Schema.object({})
export const name='werden-ideation'
export const inject=['werdenWorkspace','werdenAgents']
export class WerdenIdeationService extends Service {
  static inject=inject
  /** Preset-owned tool sets, exposed so hosts and tests can inspect role boundaries. */
  readonly tools: ReturnType<typeof ideationTools>
  constructor(ctx:Context,_config:Config) {
    super(ctx,'werdenIdeation')
    const tools=ideationTools(ctx.werdenWorkspace, ctx.werdenAgents.objectDecisions)
    if (ctx.werdenAgents.objectDecisions) ctx.effect(() => registerWinnerDecisions(ctx))
    this.tools=tools
    ctx.effect(()=>{
      const offAuthor=ctx.werdenAgents.registerSpecialistDomain({presetId:'werden-ideation',nodeKind:'idea',delegatablePresets:['werden-ideation-referee'],promptSection:[
        '工具契约（构想生产）：按任务规模调用 werden_idea_upsert_candidates 保存候选池（定向构想 3–5 项，完整发散 10–20 项）；进入盲审后不得改写候选或自签评分卡，按评委攻击逐轮写入 revisionResponse。',
        '用 werden_idea_commit_winners 提交 1..N 个待签字构想（含完整 H1、竞争解释 H0、killCriterion 与 minimumDiscriminatingTest），勿传 confirmedByUser 或 criteriaConfirmed；实验前须经 werden_idea_confirm_criteria 由研究者确认锁定验证标准（dataset、metric、method），每次修改须重新确认。',
      ].join('\n'),skills:[],tools:tools.author})
      const offReferee=ctx.werdenAgents.registerSpecialistDomain({presetId:'werden-ideation-referee',nodeKind:'idea',promptSection:[
        '工具契约（独立盲审）：仅通过 werden_idea_referee_submit 提交评分卡或 Steel-man/Attack 轮次；须完成 L0 一致判定、L2 先例差异轴核验（无差异轴或 CRITICAL 级攻击熔断）、FINER 五维理由与 L1 追问线索；黑马保送位与聚合分由服务端计算。',
      ].join('\n'),skills:[],tools:tools.referee})
      return ()=>{offReferee();offAuthor()}
    })
  }
}
export async function apply(ctx:Context,config:Config):Promise<void>{await ctx.plugin(WerdenIdeationService,config).await()}
