/**
 * Domain-scoped runtime skills contributed exclusively to bound `werden-math*` sessions
 * via `SpecialistDomain.skills`. Automatically removed when `@werden-science/dsh-math` is disabled.
 */

export interface MathRuntimeSkill {
  readonly name: string
  readonly description: string
  readonly path: string
  readonly source: 'bundled'
  readonly content: string
}

export const MATH_PROOF_PROTOCOL_SKILL: MathRuntimeSkill = Object.freeze({
  name: 'math-proof-protocol',
  description: 'Ultramath 开放问题群体研究与两轮审稿协议：方向防重、44 KiB 发现白板、≤60 行 STATE.md、方案去重、终局回收与 P7 降级红线。',
  path: 'werden-math://skills/math-proof-protocol/SKILL.md',
  source: 'bundled',
  content: [
    '# Ultramath 数学研究与两轮审稿协议',
    '',
    '1. **总控分流与隔离分工（`werden-math`）**：先判断问题适合非形式化推导还是 Lean 4 形式化证明；通过 `werden_domain_dispatch` 将探索任务派给 `werden-math-explorer`，将独立复核派给 `werden-math-referee`，严禁探索者自审。',
    '2. **开题先判重（`werden-math-explorer`）**：启动新思路前必调 `werden_math_register_direction`，同时比对活跃方向与历史死胡同；被拦截时立刻转向。阶段性引理、反例与死胡同写入 `werden_math_board_post`（引用前置发现时标注 `[M-n]`），每轮推进后用 `werden_math_state_write` 原地覆写 ≤60 行 `STATE.md`。',
    '3. **两轮淘汰与终局收敛（`werden-math-referee`）**：使用结构化 Rubric（`complete` / `minor_gap` / `fatal_gap` / `unverified_claim` + `gaps[]` 漏洞定位）提交 `werden_math_referee_submit`。首次驳回允许原地修补 1 次，二次驳回自动淘汰并记死胡同；首个 `complete` 且 `finish: true` 封板白板并由总控调用 `werden_domain_stop` 叫停其余活跃探索分支。',
    '4. **预算耗尽回收与证据红线（P7）**：预算耗尽未闭合时由总控调用 `werden_math_salvage` 保留最高分合法草图；所有未经 Tier 3 Lean 4 内核终验（`verified: true, degraded: false`）的推导必须显式标注非形式化/降级状态，严禁伪造文献 `SourceAnchor`。',
  ].join('\n'),
})

export const LEAN_ANTI_GAMING_SKILL: MathRuntimeSkill = Object.freeze({
  name: 'lean-anti-gaming',
  description: 'Lean 4 零执行静态反作弊门控与 Protocol v3 草图评分细则（防元编程逃逸、防注释藏定理、防空壳叶子与 by_contra 真空保护）。',
  path: 'werden-math://skills/lean-anti-gaming/SKILL.md',
  source: 'bundled',
  content: [
    '# Lean 4 反作弊门控与 Protocol v3 草图评分准则',
    '',
    '1. **禁用构造**：严禁使用 `#eval`、`eval%`、`run_elab`、`macro`、`syntax`、`unsafe`、`extern`、`implemented_by`、`IO`、`native_decide`、用户 `axiom`、`admit` 以及 `set_option pp.* / debug.*`。',
    '2. **逐字节冻结**：原题 `preamble` 与目标 `theorem` 声明必须在去注释后的有效代码区逐字保留，严禁在注释中藏匿原定理、弱化结论、增加额外前提或同名遮蔽。',
    '3. **Protocol v3 计分**：终验通过 `1.0`、未验完整 `0.9`、含 `sorry` 草图 $s_v = 0.5 + 0.4 \\cdot \\frac{C}{C+L} < 0.9$。有效步 $C$ 须同时满足「基线自动化不能秒杀」且「被后续证明消费」；若任一正常 `sorry` 叶子可被基线直接推出目标（空壳复述），`Credit` 塌缩为 `0.0`（`by_contra` 真空叶子除外）。',
  ].join('\n'),
})

export const MATH_DOMAIN_SKILLS: readonly MathRuntimeSkill[] = Object.freeze([
  MATH_PROOF_PROTOCOL_SKILL,
  LEAN_ANTI_GAMING_SKILL,
])
