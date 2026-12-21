import { Service, type Context } from '@deepseek-ai/cordis'
import { AGENT_UI_CSS_VARS, type AgentUiSkin } from './theme-vars.generated.ts'
import { WerdenUiRegistry } from './werden-ui.ts'
import { registerTopicViews } from './topic-views.tsx'
import { installPdfWorkerSource } from './pdf-worker-src.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    werdenTheme: WerdenThemeService
    werdenUi: WerdenUiRegistry
  }
}

// The synced PDF preview points pdf.js at a static path this host never serves; map it onto
// the bridge-served pinned worker as soon as the client half loads, before any stage mounts.
if (typeof window !== 'undefined') {
  void import('pdfjs-dist')
    .then(pdfjs => installPdfWorkerSource(pdfjs.GlobalWorkerOptions as never))
    .catch(() => undefined)
}

export type WerdenSkin = AgentUiSkin
export type WerdenColorMode = 'light' | 'dark'
export type WerdenDensity = 'compact' | 'default' | 'comfortable'

const DENSITY_SPACING: Readonly<Record<WerdenDensity, string>> = {
  compact: '0.225rem',
  default: '0.25rem',
  comfortable: '0.275rem',
}

/** Merge conditional class names without external runtime bloat. */
export function cn(...inputs: readonly (string | false | null | undefined)[]): string {
  return inputs.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).join(' ')
}

/**
 * Generate CSS variables strictly scoped under `[data-werden-ui]` so mounting our
 * ShadcnUI surfaces inside DSH never mutates DSH's native `:root` or `body` styles.
 * The palette comes from the generated table, so it tracks `pnpm run ui:sync` instead of a second
 * hand-copied list; `--sidebar` and the topbar intentionally share a value for the seamless shell frame.
 */
export function buildScopedThemeCss(
  skin: WerdenSkin = 'studio',
  mode: WerdenColorMode = 'dark',
  density: WerdenDensity = 'default',
): string {
  const vars: Readonly<Record<string, string>> = { ...AGENT_UI_CSS_VARS[skin].theme, ...AGENT_UI_CSS_VARS[skin][mode] }
  const lines = ['[data-werden-ui] {']
  for (const [prop, value] of Object.entries(vars)) lines.push(`  --${prop}: ${value};`)
  lines.push(
    `  --topbar: ${vars.sidebar ?? vars.background ?? 'transparent'};`,
    `  --spacing: ${DENSITY_SPACING[density]};`,
    `  --leading-prose: 1.72;`,
    `  --measure-prose: 46rem;`,
    `  color: var(--foreground);`,
    `  background-color: var(--background);`,
    `}`,
  )
  return lines.join('\n')
}

export class WerdenThemeService extends Service {
  private currentSkin: WerdenSkin = 'studio'
  private currentMode: WerdenColorMode = 'dark'
  private currentDensity: WerdenDensity = 'default'

  constructor(ctx: Context) {
    super(ctx, 'werdenTheme')
  }

  state(): { readonly skin: WerdenSkin; readonly mode: WerdenColorMode; readonly density: WerdenDensity } {
    return {
      skin: this.currentSkin,
      mode: this.currentMode,
      density: this.currentDensity,
    }
  }

  configure(next: { skin?: WerdenSkin; mode?: WerdenColorMode; density?: WerdenDensity }): string {
    if (next.skin) this.currentSkin = next.skin
    if (next.mode) this.currentMode = next.mode
    if (next.density) this.currentDensity = next.density
    return this.cssText()
  }

  cssText(): string {
    return buildScopedThemeCss(this.currentSkin, this.currentMode, this.currentDensity)
  }
}

export const name = 'werden-ui-kit-client'

export async function apply(ctx: Context): Promise<void> {
  await ctx.plugin(WerdenThemeService).await()
  const registry = new WerdenUiRegistry()
  ctx.provide('werdenUi', registry)
  ctx.effect(() => registerTopicViews(registry))
}

export { buildHostFrameTokenOverrides, mountResearchSurface } from './research-surface.tsx'
export { createInsightsContributions } from './insights-contributions.tsx'
export type { WerdenUiContribution, WerdenUiInputs, WerdenUiRegistry, WerdenUiSeat } from './werden-ui.ts'
export type { ComposerTakeover } from './dsh-dialogue-mapper.ts'
export type {
  HostFrameTokenOverrides,
  HostFrameTokenPair,
  MountedResearchSurface,
  MountResearchSurfaceOptions,
  ResearchSurfaceData,
  SurfaceColorMode,
} from './research-surface.tsx'
export { OcrSelectableOverlay, OcrAccessibleFallback } from './figure-ocr-overlay.tsx'
export type { OcrInteractionMode, OcrSelectableOverlayProps } from './figure-ocr-overlay.tsx'
export { TagAssignModal } from './figure-tag-modal.tsx'
export type { TagAssignModalProps } from './figure-tag-modal.tsx'
export {
  PPT_ATTACH_EVENT,
  PPT_QUEUE_STORAGE_KEY,
  buildFigureMarkdownRef,
  clearPendingPptFigures,
  enqueuePendingPptFigure,
  readPendingPptFigures,
  removePendingPptFigure,
  subscribePendingPptFigures,
} from './ppt-queue.ts'
export type { EnqueuePptFigureInput, PendingPptFigure } from './ppt-queue.ts'
export { PaperReaderPanel } from './paper-reader-panel.tsx'
export type { PaperReaderPanelProps } from './paper-reader-panel.tsx'
export { SentenceDetailCard, SentenceDetailView } from './sentence-detail-view.tsx'
export { WritingProvenancePanel } from './writing-provenance-panel.tsx'
export type { WritingProvenancePanelProps } from './writing-provenance-panel.tsx'
export { ExperimentLibraryPanel } from './experiment-library-panel.tsx'
export type { ExperimentLibraryPanelProps, ExperimentSubView } from './experiment-library-panel.tsx'
export { LibraryAutoOrganizeBar } from './library-auto-organize-bar.tsx'
export type { LibraryAutoOrganizeBarProps } from './library-auto-organize-bar.tsx'
export { QuestionEvolutionCanvas } from './question-evolution-canvas.tsx'
export type { QuestionEvolutionCanvasProps } from './question-evolution-canvas.tsx'
export { QuestionDetailPane } from './question-canvas-detail-panes.tsx'
export type { QuestionDetailPaneProps } from './question-canvas-detail-panes.tsx'
export {
  SKILL_EFFECTS,
  SkillEffectOverlay,
  detectSkillActivations,
  phaseLabelForTime,
  useSkillEffectTrigger,
} from './skill-effect-overlay.tsx'
export type {
  ActiveSkillEffect,
  DetectedSkillActivation,
  SkillEffectConfig,
  SkillEffectId,
  SkillEffectOverlayProps,
} from './skill-effect-overlay.tsx'
export { computeQuestionCanvasLayout } from './question-canvas-layout.ts'
export type { CanvasDisplayMode, ObjectEdgeHint, QuestionCanvasLayout } from './question-canvas-layout.ts'
export type {
  CanvasGhostProposal,
  CanvasObjectKind,
  CanvasObjectProjection,
  ObjectQuestionLink,
  QuestionCanvasSnapshot,
  QuestionFocusTier,
  QuestionRelationKind,
  QuestionTopologyEdge,
  ScientificQuestionNode,
  TopicRuleItem,
} from './question-canvas-types.ts'
