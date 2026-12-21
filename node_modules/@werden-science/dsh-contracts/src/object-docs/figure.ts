import { type Value, array, bool, dict, hash, num, obj, positive, text, values } from './schema.ts'

const figureRenderMode = values(
  'quantitative_py',
  'schematic_svg',
  'hybrid_panels',
  'ai_raster_to_svg',
  'microscopy_panel',
)

const figureDataBindingMode = values('live_bound', 'placeholder_skeleton')

const figureSourceKind = values(
  'experiment_result_table',
  'dataset',
  'table',
  'idea',
  'material_image',
)

export const figureDocument = obj({
  schemaVersion: values(1),
  renderMode: figureRenderMode,
  dataBindingMode: figureDataBindingMode,
  declaredSizeMm: obj({ width: positive, height: positive }),
  'slotLabel?': text,
  'previewAssetPath?': text,
  'upstreamStale?': bool,
  brief: obj({
    singleClaim: text,
    rhetoricalRole: text,
    lane: values('slow_design', 'fast_direct'),
    'linkedManuscriptObjectId?': text,
    linkedClaimIds: array(text),
    'sharedRunningExampleRef?': text,
    referenceMaterialIds: array(text),
  }),
  dataBindings: array(obj({
    bindingId: text,
    sourceKind: figureSourceKind,
    sourceObjectId: text,
    'resultTableId?': text,
    boundInputHash: hash,
  })),
  'panels?': array(obj({
    panelId: text,
    label: text,
    'sourceKind?': figureSourceKind,
    'sourceObjectId?': text,
    'templateId?': text,
    'stale?': bool,
    'scaleBarMicrons?': num,
    'channelLabels?': array(text),
    'rawImagePath?': text,
  })),
  styling: obj({
    journalPresetId: text,
    paletteId: text,
    templateIds: array(text),
    'inheritedSemanticColorCharterRef?': text,
    'semanticColorOverrides?': dict(obj({
      hex: text,
      'linestyle?': text,
      'marker?': text,
    })),
    dualEncodingVerified: bool,
  }),
  qualityAudit: obj({
    'preflight?': obj({
      ranAt: text,
      actualWidthMm: positive,
      actualHeightMm: positive,
      sizeErrorMm: num,
      minFontPt: num,
      fontType42: bool,
      cvdGrade: values('pass', 'warning', 'fail'),
      status: values('pass', 'warning', 'fail'),
    }),
    'visualSelfCheck?': obj({
      checkedAt: text,
      noTextOverlap: bool,
      honestAxisRange: bool,
      noChartjunk: bool,
      notes: text,
    }),
    'imagingComplianceAudit?': obj({
      auditedAt: text,
      status: values('pass', 'warning', 'fail'),
      'minDpiOk?': bool,
      'scaleBarPresent?': bool,
      'noNonlinearContrast?': bool,
      'rawUneditedAttached?': bool,
      'notes?': text,
    }),
  }),
  captionDraft: obj({
    firstSentenceFinding: text,
    detailsAndStats: text,
  }),
})

export type FigureRenderMode = Value<typeof figureRenderMode>
export type FigureDataBindingMode = Value<typeof figureDataBindingMode>
export type FigureSourceKind = Value<typeof figureSourceKind>
export interface FigureDocument extends Value<typeof figureDocument> {}

export interface FigureBody {
  readonly slotLabel?: string
  readonly renderMode: FigureRenderMode
  readonly dataBindingMode: FigureDataBindingMode
  readonly singleClaim: string
  readonly journalPresetId: string
  readonly paletteId: string
  readonly declaredSizeMm: { readonly width: number; readonly height: number }
  readonly preflightStatus: 'pending' | 'pass' | 'warning' | 'fail'
  readonly upstreamStale: boolean
  readonly previewAssetPath?: string
  readonly panelCount: number
  readonly stalePanelIds: readonly string[]
  readonly imagingComplianceStatus?: 'pass' | 'warning' | 'fail'
}

export function deriveFigureBody(doc: FigureDocument): FigureBody {
  const complianceStatus = doc.qualityAudit.imagingComplianceAudit?.status
  return {
    renderMode: doc.renderMode,
    dataBindingMode: doc.dataBindingMode,
    declaredSizeMm: doc.declaredSizeMm,
    singleClaim: doc.brief.singleClaim,
    journalPresetId: doc.styling.journalPresetId,
    paletteId: doc.styling.paletteId,
    preflightStatus: doc.qualityAudit.preflight?.status ?? 'pending',
    upstreamStale: doc.upstreamStale ?? false,
    panelCount: doc.panels?.length ?? 0,
    stalePanelIds: (doc.panels ?? []).filter(panel => panel.stale === true).map(panel => panel.panelId),
    ...(complianceStatus !== undefined ? { imagingComplianceStatus: complianceStatus } : {}),
    ...(doc.slotLabel !== undefined ? { slotLabel: doc.slotLabel } : {}),
    ...(doc.previewAssetPath !== undefined ? { previewAssetPath: doc.previewAssetPath } : {}),
  }
}
