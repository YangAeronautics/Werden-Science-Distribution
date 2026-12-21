import type { ObjectDetail, ObjectDetailFile } from '@werden-science/dsh-contracts'
import type { ReadingStage } from './records.ts'

export const SURVEY_OWNERSHIP_LABELS = {
  ai_suggested: 'AI 建议',
  user_confirmed: '已确认',
  user_revised: '已修订',
  rejected: '已排除',
} as const

export const SURVEY_ROLE_LABELS = {
  seminal: '奠基',
  representative: '代表',
  critic: '反方',
  straddler: '跨类',
  supporting: '支持',
} as const

export const SURVEY_STRENGTH_LABELS = {
  strong: '强共识',
  moderate: '中等共识',
  preliminary: '初步共识',
} as const

export function surveyStages(detail: ObjectDetail<'survey'>, files: readonly ObjectDetailFile[]): ReadingStage[] {
  const doc = detail.document!
  const { brief, papers, cognition: { comparison, taxonomy, insights: findings } } = doc
  const isWorking = detail.source === 'draft' && detail.surveyAuditState === 'unaudited_working'
  const stages: ReadingStage[] = isWorking
    ? [{
      id: 'insights',
      label: '调研工作卡',
      files,
    }, {
      id: 'report',
      label: '调研报告',
      count: '未发布',
      files: [],
    }]
    : [{
      id: 'report',
      label: '调研报告',
      files,
    }]

  const hasInsights = brief.researchQuestions.length > 0
    || comparison.rows.length > 0
    || Object.values(taxonomy).some(list => Array.isArray(list) && list.length > 0)
    || Object.values(findings).some(list => list.length > 0)

  if (!isWorking && hasInsights) {
    stages.unshift({
      id: 'insights',
      label: brief.mode === 'whale' ? '领域地图' : '问题与回答',
    })
  }
  const paperCount = papers.length || (detail.paperRefs?.length ?? 0)
  if (paperCount > 0) {
    stages.push({ id: 'papers', label: '引用文献', count: paperCount })
  }
  return stages
}
