import type { IdeaDocument, ObjectDetailFile } from '@werden-science/dsh-contracts'
import type { ReadingStage } from './records.ts'

export type IdeaViewMode = 'refine' | 'explore' | 'early'

export const IDEA_MODE_LABELS: Record<IdeaViewMode, string> = {
  refine: '打磨',
  explore: '选题',
  early: '初创',
}

export const IDEA_PHASE_LABELS = {
  diverging: '发散中',
  scoring: '评分中',
  iterating: '迭代中',
  committed: '已定稿',
  archived: '已归档',
} as const

export const IDEA_OUTCOME_LABELS = {
  ready_to_test: '待检验',
  supported: '得到支持',
  falsified: '已证伪',
  pivoted: '已转向',
} as const

export const IDEA_STATUS_LABELS = {
  raw: '初始',
  shortlisted: '入围',
  wildcard: '黑马',
  iterating: '迭代中',
  selected: '已选',
  eliminated: '已淘汰',
  dead_end: '死胡同',
} as const

export const IDEA_VERDICT_LABELS = {
  pass: '通过',
  solution_only: '仅是方案',
  unfalsifiable_belief: '不可证伪',
} as const

export const IDEA_NOVELTY_LABELS = {
  capability_gap: '能力空白',
  mechanism_shift: '机制变化',
  problem_reframing: '问题重构',
  incremental: '增量改进',
} as const

export const IDEA_RECOMMENDATION_LABELS = {
  shortlist: '入围',
  wildcard: '黑马保送',
  revise: '修订',
  eliminate: '淘汰',
} as const

export const IDEA_RISK_LABELS = {
  green: '低',
  yellow: '中',
  red: '高',
} as const

export const IDEA_AXIS_LABELS = {
  object: '作用对象',
  mechanism: '核心机制',
  granularity: '粒度',
  setting: '问题设定',
  none: '无差异',
} as const

export const IDEA_FINER_DIMENSIONS = {
  feasible: { short: 'F', label: '可行性' },
  interesting: { short: 'I', label: '趣味性' },
  novel: { short: 'N', label: '新颖性' },
  ethical: { short: 'E', label: '伦理性' },
  relevant: { short: 'R', label: '相关性' },
} as const

/**
 * Derive the 3-mode Idea right-rail archetype strictly from durable IdeaDocument facts:
 * - `refine`: focused single-idea refinement (explicit `mode: 'refine'`, child of a parent selection,
 *   committed/selected hypothesis, or single-candidate object with review/iteration data)
 * - `explore`: multi-candidate selection parent pool (`mode: 'explore'` or > 1 candidates before commit)
 * - `early`: brand-new single-idea draft before scoring, adversarial review, or hypothesis commit
 */
export function ideaViewMode(doc: IdeaDocument): IdeaViewMode {
  const explicitRefine = doc.context.mode === 'refine' || Boolean(doc.parentSelectionObjectId)
  if (doc.selected.length > 0) return 'refine'
  if (explicitRefine) {
    return doc.iterations.length > 0 || doc.scorecards.length > 0 ? 'refine' : 'early'
  }
  if (doc.context.mode === 'explore' || doc.candidates.length > 1) return 'explore'
  if (doc.iterations.length > 0 || doc.scorecards.length > 0) return 'refine'
  return 'early'
}

export function ideaStages(doc: IdeaDocument, files: readonly ObjectDetailFile[]): ReadingStage[] {
  const mode = ideaViewMode(doc)
  if (mode === 'explore') {
    const activeCount = doc.candidates.filter(
      c => c.status !== 'eliminated' && c.status !== 'dead_end',
    ).length
    return [
      {
        id: 'core',
        label: '候选对比',
        ...(activeCount > 0 ? { count: activeCount } : {}),
        ...(files.length ? { files } : {}),
      },
      {
        id: 'review',
        label: '全部与淘汰',
        ...(doc.candidates.length > 0 ? { count: doc.candidates.length } : {}),
      },
    ]
  }
  const latestRound = doc.iterations.reduce((max, iter) => Math.max(max, iter.round), 0)
    || doc.scorecards.reduce((max, card) => Math.max(max, card.round), 0)
  return [
    { id: 'core', label: '构想', ...(files.length ? { files } : {}) },
    { id: 'review', label: '评估与质疑', ...(latestRound > 0 ? { count: `R${latestRound}` } : {}) },
  ]
}
