import type { FigureDocument, FigureRenderMode, FigureSourceKind, ObjectDetailFile, ObjectStaleReason } from '@werden-science/dsh-contracts'
import {
  auditStatus,
  chipsField,
  hashField,
  timestampField,
  type FigureStage,
  type ReadingRecord,
  type ReadingStage,
} from './records.ts'

export const FIGURE_SUBTYPE_LABELS: Record<FigureRenderMode, '定量数据图' | '概念示意图' | '实拍图像拼版'> = {
  quantitative_py: '定量数据图',
  hybrid_panels: '定量数据图',
  schematic_svg: '概念示意图',
  ai_raster_to_svg: '概念示意图',
  microscopy_panel: '实拍图像拼版',
}

export const FIGURE_SOURCE_KIND_LABELS: Record<FigureSourceKind, string> = {
  experiment_result_table: '实验结果表',
  table: '表格数据',
  dataset: '数据集',
  idea: '科研构想',
  material_image: '参考原图',
}

export const FIGURE_ROLE_LABELS: Readonly<Record<string, string>> = {
  'prior-vs-ours': '现有方案对比',
  'before-after': '处理前后对照',
  'compare.superiority_gap': '性能优势对比',
  'regime.failure_onset': '临界失效边界',
  'tradeoff.pareto': '多目标权衡前沿',
  'mechanism.schematic': '机理概念示意',
  'ablation.attribution': '消融归因拆解',
  'overview.pipeline': '方法总览流程',
}

export const FALLBACK_JOURNAL_PRESETS = [
  { id: 'nature.double', label: 'Nature 双栏', size: '183×90 mm', widthMm: 183, heightMm: 90 },
  { id: 'nature.single', label: 'Nature 单栏', size: '89×64 mm', widthMm: 89, heightMm: 64 },
  { id: 'science.double', label: 'Science 双栏', size: '184×78 mm', widthMm: 184, heightMm: 78 },
  { id: 'ieee.double', label: 'IEEE 双栏', size: '181.8×70 mm', widthMm: 181.8, heightMm: 70 },
  { id: 'cngb_zh.double', label: '中文核心双栏', size: '165×75 mm', widthMm: 165, heightMm: 75 },
] as const

export const FALLBACK_PALETTE_PRESETS = [
  { id: 'charter', label: '论文语义色宪章', note: '主实验=主色 · 对照=中性灰 · 异常=警示红' },
  { id: 'okabe_ito', label: 'Okabe-Ito 色盲安全', note: '色盲与灰度打印双安全' },
  { id: 'npg', label: 'Nature 顶刊色板', note: '经典学术稳重色调' },
  { id: 'tol_muted', label: 'Tol 柔学术分组', note: '低饱和多组对比' },
  { id: 'batlow', label: 'Batlow 感知均匀', note: '连续热图与等值线专用' },
] as const

function preview(doc: FigureDocument): ReadingRecord[] {
  const { brief, captionDraft, qualityAudit } = doc
  const records: ReadingRecord[] = []
  const warnings = [doc.upstreamStale && '上游数据已更新', doc.dataBindingMode === 'placeholder_skeleton' && '占位骨架，尚未绑定实测数据',
    qualityAudit.preflight?.status === 'fail' && '出版预检未通过', qualityAudit.preflight?.status === 'warning' && '出版预检有告警',
    qualityAudit.imagingComplianceAudit?.status === 'fail' && '图像合规核查未通过',
    qualityAudit.visualSelfCheck?.noTextOverlap === false && '文字存在重叠',
    qualityAudit.visualSelfCheck?.honestAxisRange === false && '坐标范围待核对'].filter(Boolean)
  if (warnings.length) records.push({ title: warnings.join('；'), block: { kind: 'warning' } })
  const first = captionDraft.firstSentenceFinding.trim()
  const details = captionDraft.detailsAndStats.trim()
  if (first || details) records.push({
    title: '图注草稿',
    description: first || details,
    block: { kind: 'caption', details: first ? details || undefined : undefined },
  })
  if (brief.singleClaim || brief.rhetoricalRole || doc.slotLabel) records.push({ title: brief.singleClaim || '图表意图',
    description: FIGURE_ROLE_LABELS[brief.rhetoricalRole] ?? brief.rhetoricalRole, fields: { 图位: doc.slotLabel, 关联论文: brief.linkedManuscriptObjectId,
      关联主张: chipsField(brief.linkedClaimIds, true), 参考素材: chipsField(brief.referenceMaterialIds, true) } })
  return records
}

function sources(doc: FigureDocument): ReadingRecord[] {
  return doc.dataBindings.map(b => ({ title: `数据来源 · ${b.bindingId}`,
    badge: FIGURE_SOURCE_KIND_LABELS[b.sourceKind] ?? '数据集', fields: {
      对象: b.sourceObjectId, 结果表: b.resultTableId, 输入指纹: hashField(b.boundInputHash),
    } }))
}

function checks(doc: FigureDocument): ReadingRecord[] {
  const { styling, declaredSizeMm: size } = doc
  const records: ReadingRecord[] = []
  const { preflight: check, visualSelfCheck: visual } = doc.qualityAudit
  if (check) records.push({ title: '出版预检记录', badge: auditStatus[check.status], fields: {
    执行时间: timestampField(check.ranAt), 实际尺寸: `${check.actualWidthMm} × ${check.actualHeightMm} mm`,
    尺寸误差: `${check.sizeErrorMm} mm`, 最小字号: `${check.minFontPt} pt`, 'Type 42 字体': check.fontType42,
    色觉检查: auditStatus[check.cvdGrade],
  } })
  if (visual) records.push({ title: '读图自检', description: visual.notes, fields: {
    检查时间: timestampField(visual.checkedAt), 文字无重叠: visual.noTextOverlap, 坐标范围合理: visual.honestAxisRange, 无多余装饰: visual.noChartjunk,
  } })
  records.push({ title: '声明规格', fields: { 声明尺寸: `${size.width} × ${size.height} mm`, 期刊预设: styling.journalPresetId,
    调色板: styling.paletteId, 模板: chipsField(styling.templateIds, true), 语义色来源: styling.inheritedSemanticColorCharterRef,
    双重编码已核对: styling.dualEncodingVerified } })
  return records
}

export function figureStages(
  doc: FigureDocument | undefined,
  files: readonly ObjectDetailFile[],
  slots: readonly FigureStage[],
  scriptNames: readonly string[],
  staleReasons?: readonly ObjectStaleReason[],
): ReadingStage[] {
  const images = files.filter(f => ['svg', 'image', 'pdf'].includes(f.format))
  const other = files.filter(f => !images.includes(f) && !/(?:^|\/)preflight\.json$/i.test(f.name)
    && !(slots.includes('sources') && scriptNames.includes(f.name)))

  if (doc) {
    const hasWarn = Boolean(
      doc.upstreamStale ||
      doc.panels?.some(p => p.stale === true) ||
      doc.qualityAudit.preflight?.status === 'fail' ||
      doc.qualityAudit.imagingComplianceAudit?.status === 'fail' ||
      doc.dataBindingMode === 'placeholder_skeleton' ||
      staleReasons?.length,
    )
    const panelCount = doc.panels?.length || doc.dataBindings.length || undefined
    return [
      {
        id: 'preview',
        label: '图面与预检',
        ...(hasWarn ? { indicator: 'warn' as const } : {}),
        files: images,
        records: () => preview(doc),
      },
      {
        id: 'spec',
        label: '子板与溯源',
        ...(panelCount !== undefined ? { count: panelCount } : {}),
        files: other,
        recordsFirst: true,
        records: () => [...sources(doc), ...checks(doc)],
      },
    ]
  }

  const stages: ReadingStage[] = []
  const render = (id: FigureStage) => slots.includes(id) ? { figureSlot: id } : {}
  if (images.length || slots.includes('preview')) stages.push({ id: 'preview', label: '图面与预检',
    files: slots.includes('preview') ? [] : images, ...render('preview') })
  if (other.length || slots.includes('sources')) stages.push({ id: 'sources', label: '子板与溯源',
    files: other, ...render('sources'), recordsFirst: true })
  if (slots.includes('quality')) {
    stages.push({ id: 'quality', label: '出版预检', ...render('quality') })
  }
  return stages
}
