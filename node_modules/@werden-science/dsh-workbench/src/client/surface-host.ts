import type {
  ComposerTakeover,
  HostFrameTokenOverrides,
  MountedResearchSurface,
  MountResearchSurfaceOptions,
  ResearchSurfaceData,
  WerdenUiRegistry,
} from '@werden-science/dsh-ui-kit/client'
import type { ColorMode } from './science-controller.ts'

export type SurfaceSlot = 'sidebar' | 'stage' | 'overlay'

export interface SurfaceKit {
  mountResearchSurface(options: MountResearchSurfaceOptions): MountedResearchSurface
}

export interface SurfaceHostDeps {
  onThemePreferenceChange?(mode: ColorMode | 'system'): void
  readColorMode(): ColorMode
  /** Forwarded to the host sidebar column; only the host can move that track (H02). */
  toggleSidebar(): void
  onFrameTokensChange?(tokens: HostFrameTokenOverrides): void
  onManagedSessionChange?(id: string | null): void
  onManagedSessionRevoked?(id: string): void
  observeTopicPending?: MountResearchSurfaceOptions['observeTopicPending']
  onExit(): void
  /** Real module data when a source exists; absent keeps the labelled demo data. */
  data?: ResearchSurfaceData
  contributions?: WerdenUiRegistry
  refreshCanvas?: () => Promise<void>
}

export interface SurfaceHost {
  attach(slot: SurfaceSlot, node: HTMLElement): void
  detach(slot: SurfaceSlot): void
  setCollapsed(collapsed: boolean): void
  /** Host paints the sidebar column as a narrow-screen overlay drawer. */
  setDrawer(drawer: boolean): void
  setColorMode(mode: ColorMode): void
  setData(data: ResearchSurfaceData): void
  setClientTakeovers(items: readonly ComposerTakeover[]): void
  mounted(): MountedResearchSurface | null
}

/**
 * Mount the React 19 workbench once both host containers exist, and keep its
 * host-derived inputs (color mode, sidebar collapse, optional full-window overlay, exit)
 * in sync. Every mount is paired with exactly one `unmount`, so disposing the plugin
 * leaves no rendering root behind.
 */
export function createSurfaceHost(kit: SurfaceKit, deps: SurfaceHostDeps): SurfaceHost {
  const nodes: Record<SurfaceSlot, HTMLElement | null> = { sidebar: null, stage: null, overlay: null }
  let data = deps.data
  let collapsed = false
  let drawer = false
  let surface: MountedResearchSurface | null = null

  const mountIfReady = () => {
    if (surface !== null || nodes.sidebar === null || nodes.stage === null) return
    surface = kit.mountResearchSurface({
      initialView: 'topics',
      sidebar: nodes.sidebar,
      stage: nodes.stage,
      ...(nodes.overlay !== null ? { overlay: nodes.overlay } : {}),
      colorMode: deps.readColorMode(),
      collapsed,
      drawer,
      onToggleSidebar: () => deps.toggleSidebar(),
      ...(deps.onFrameTokensChange !== undefined ? { onFrameTokensChange: deps.onFrameTokensChange } : {}),
      ...(deps.onManagedSessionChange ? { onManagedSessionChange: deps.onManagedSessionChange } : {}),
      ...(deps.onManagedSessionRevoked ? { onManagedSessionRevoked: deps.onManagedSessionRevoked } : {}),
      ...(deps.observeTopicPending ? { observeTopicPending: deps.observeTopicPending } : {}),
      onExit: () => deps.onExit(),
      ...(deps.refreshCanvas ? { refreshCanvas: deps.refreshCanvas } : {}),
      ...(deps.onThemePreferenceChange ? { onThemePreferenceChange: deps.onThemePreferenceChange } : {}),
      ...(data !== undefined ? { data } : {}),
      ...(deps.contributions ? { contributions: deps.contributions } : {}),
    })
  }

  return {
    attach(slot, node) {
      nodes[slot] = node
      if (slot === 'overlay') {
        surface?.setOverlay?.(node)
        return
      }
      mountIfReady()
    },
    detach(slot) {
      nodes[slot] = null
      if (slot === 'overlay') {
        surface?.setOverlay?.(null)
        return
      }
      // The portal target is gone, so the tree that rendered into it must go
      // too; a fresh attach mounts against the new node.
      if (surface === null) return
      deps.onManagedSessionChange?.(null)
      surface.unmount()
      surface = null
    },
    setCollapsed(next) {
      if (next === collapsed) return
      collapsed = next
      surface?.setCollapsed(next)
    },
    setDrawer(next) {
      if (next === drawer) return
      drawer = next
      surface?.setDrawer?.(next)
    },
    setColorMode(mode) {
      surface?.setColorMode(mode)
    },
    setClientTakeovers(items) {
      surface?.setClientTakeovers?.(items)
    },
    setData(next) {
      data = next
      surface?.setData?.(next)
    },
    mounted: () => surface,
  }
}
