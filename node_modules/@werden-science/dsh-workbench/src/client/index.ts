import { createElement, useEffect, useRef } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type {
  HostFrameTokenOverrides,
  MountedResearchSurface,
  MountResearchSurfaceOptions,
  ResearchSurfaceData,
  WerdenUiRegistry,
} from '@werden-science/dsh-ui-kit/client'
import {
  openScience,
  SCIENCE_PANEL_KEY,
  type ColorMode,
  type ScienceBindings,
  type ScienceHostView,
} from './science-controller.ts'
import { createTakeoverBridge, type OptionalHostServices } from './takeover-bridge.ts'
import { loadSurfaceData, watchLibraryUpdates } from './research-source.ts'
import { ENTRY_STYLESHEET, entryElement, type FooterActionOwnerProps } from './entry.ts'
import { createSurfaceHost, type SurfaceHost, type SurfaceSlot } from './surface-host.ts'

const SCIENCE_THEME_LAYER = 'werden-science'

interface ResearchKit {
  mountResearchSurface(options: MountResearchSurfaceOptions): MountedResearchSurface
  buildHostFrameTokenOverrides?(
    skin?: 'studio' | 'caffeine' | 'mono',
    mode?: ColorMode,
  ): HostFrameTokenOverrides
  werdenStylesheet?: string
}

interface SlotRegistration {
  name: string
  id?: string
  order?: number
  priority?: number
  key?: string
}

interface SlotService {
  inject(name: string, producer: () => () => void): () => void
  register(spec: SlotRegistration, view: ScienceHostView): () => void
}

interface LayoutService {
  selectPanel(id: string | null): void
  toggleSidebar(): void
  panelInfo: {
    getSnapshot(): { activePanelId?: string | null }
    subscribe(listener: () => void): () => void
  }
}

interface ThemeService {
  setTheme(mode: ColorMode | 'system'): void
  getTheme(): { active?: { colorScheme?: string } }
  overrideTokens?(source: string, tokens: HostFrameTokenOverrides): () => void
}

interface WorkbenchContext extends OptionalHostServices {
  get?(key: 'werdenUi'): WerdenUiRegistry | undefined
  slots: SlotService
  layout: LayoutService
  theme: ThemeService
  on(event: string, listener: () => void): () => void
}

interface LoaderRequire {
  (id: string): ResearchKit
  async?(id: string): Promise<ResearchKit>
}

declare const require: LoaderRequire

let cachedKit: ResearchKit | undefined

function loadKit(): ResearchKit {
  return require('@werden-science/dsh-ui-kit')
}

/** Start the ui-kit download as soon as the footer exists, so the click does not pay for it. */
function preloadKit(resolveKit: () => ResearchKit): void {
  if (resolveKit === loadKit && cachedKit) return
  const loader = typeof require === 'function' ? require : undefined
  if (resolveKit === loadKit && loader && typeof loader.async === 'function') {
    void loader.async('@werden-science/dsh-ui-kit').then(kit => {
      cachedKit = kit
    }).catch(error => {
      console.error('[werden-science] failed to prepare the science surface', error)
    })
    return
  }
  try {
    const kit = resolveKit()
    if (resolveKit === loadKit) cachedKit = kit
  } catch (error) {
    console.error('[werden-science] failed to prepare the science surface', error)
  }
}

function kitFor(resolveKit: () => ResearchKit): ResearchKit {
  if (resolveKit === loadKit && cachedKit) return cachedKit
  const kit = resolveKit()
  if (resolveKit === loadKit) cachedKit = kit
  return kit
}

function colorModeOf(theme: ThemeService): ColorMode {
  return theme.getTheme().active?.colorScheme === 'dark' ? 'dark' : 'light'
}

export function hostContainerStyle(slot: SurfaceSlot): Record<string, string | number> {
  return slot === 'overlay'
    ? { position: 'absolute', inset: 0, pointerEvents: 'none', background: 'transparent' }
    : { height: '100%', minHeight: 0 }
}

export interface SidebarHostProps {
  collapsed?: boolean
  width?: number
  /**
   * Host reports that the sidebar column is painted as a narrow-screen overlay
   * drawer (`frameWidth < 768` with the column occupied). Only the host can
   * close it; the surface needs the flag to stop dropping it (see `openSettings`).
   */
  drawer?: boolean
}

/**
 * The slot props are the only channel the host drawer flag reaches the surface
 * through. Dropping `drawer` made the workbench believe the stage was always
 * interactive while the host had it `inert` behind a z-71 drawer.
 */
export function syncSidebarHostState(
  host: Pick<SurfaceHost, 'setCollapsed' | 'setDrawer'>,
  props: SidebarHostProps,
): void {
  host.setCollapsed(props.collapsed === true)
  host.setDrawer(props.drawer === true)
}

/** Build the host bindings the science controller drives. */
export function createScienceBindings(
  ctx: WorkbenchContext,
  kit: ResearchKit = loadKit(),
  onExit: () => void = () => undefined,
  data?: ResearchSurfaceData,
  signal?: AbortSignal,
) {
  let frameTokens: HostFrameTokenOverrides | undefined = kit.buildHostFrameTokenOverrides?.(
    'studio',
    colorModeOf(ctx.theme),
  )
  let themeSessionActive = false
  let releaseThemeOverride: (() => void) | null = null

  const syncHostThemeLayer = () => {
    if (!themeSessionActive || frameTokens === undefined || typeof ctx.theme.overrideTokens !== 'function') {
      return
    }
    releaseThemeOverride = ctx.theme.overrideTokens(SCIENCE_THEME_LAYER, frameTokens)
  }

  let bridge: ReturnType<typeof createTakeoverBridge> | undefined
  const contributions = ctx.get?.('werdenUi')
  const surfaceHost = createSurfaceHost(kit, {
    readColorMode: () => colorModeOf(ctx.theme),
    onThemePreferenceChange: mode => ctx.theme.setTheme(mode),
    toggleSidebar: () => ctx.layout.toggleSidebar(),
    onFrameTokensChange: nextTokens => {
      frameTokens = nextTokens
      syncHostThemeLayer()
    },
    onManagedSessionChange: id => bridge?.select(id),
    onManagedSessionRevoked: id => bridge?.revoke(id),
    observeTopicPending: (ids, notify) => bridge?.observe(ids, notify) ?? (() => undefined),
    onExit,
    refreshCanvas: async () => {
      const next = await loadSurfaceData(globalThis.fetch, signal)
      if (signal?.aborted) return
      if (!next) throw new Error('画布已保存，但刷新失败')
      surfaceHost.setData(next)
    },
    ...(data !== undefined ? { data } : {}),
    ...(contributions ? { contributions } : {}),
  })

  const Host = (slot: SurfaceSlot) => function HostContainer(props: SidebarHostProps) {
    const ref = useRef<HTMLDivElement | null>(null)
    useEffect(() => {
      if (slot === 'sidebar') syncSidebarHostState(surfaceHost, props)
      const node = ref.current
      if (node !== null) surfaceHost.attach(slot, node)
      return () => surfaceHost.detach(slot)
    }, [])
    useEffect(() => {
      if (slot === 'sidebar') syncSidebarHostState(surfaceHost, props)
    }, [props.collapsed, props.drawer])
    return createElement('div', {
      ref,
      'data-werden-host': slot,
      'data-collapsed': props.collapsed === true ? '' : undefined,
      style: hostContainerStyle(slot),
    })
  }

  const bindings: ScienceBindings = {
    installTakeovers: () => {
      const isActive = () => ctx.layout.panelInfo.getSnapshot().activePanelId === SCIENCE_PANEL_KEY
        && typeof surfaceHost.mounted()?.setClientTakeovers === 'function'
      bridge = createTakeoverBridge(ctx, isActive, surfaceHost.setClientTakeovers)
      return () => { bridge?.dispose(); bridge = undefined }
    },
    registerSidebar: view => ctx.slots.register({ name: 'sidebar', priority: -100 }, view),
    registerMain: view => ctx.slots.register({ name: 'main', key: SCIENCE_PANEL_KEY }, view),
    registerOverlay: view => ctx.slots.inject('shell.overlay', () => ctx.slots.register({
      name: 'shell.overlay',
      id: 'werden-science-overlay',
    }, view)),
    selectPanel: id => ctx.layout.selectPanel(id),
    watchPanel: listener => ctx.layout.panelInfo.subscribe(() => {
      listener(ctx.layout.panelInfo.getSnapshot().activePanelId ?? null)
    }),
    readColorMode: () => colorModeOf(ctx.theme),
    ...(typeof ctx.theme.overrideTokens === 'function'
      ? {
          installThemeOverrides: () => {
            themeSessionActive = true
            syncHostThemeLayer()
            return () => {
              themeSessionActive = false
              const release = releaseThemeOverride
              releaseThemeOverride = null
              release?.()
            }
          },
        }
      : {}),
    installStylesheet: css => {
      const style = document.createElement('style')
      style.setAttribute('data-werden-style', '')
      style.textContent = css
      document.head.appendChild(style)
      return () => style.remove()
    },
  }
  return {
    bindings,
    sidebarView: Host('sidebar'),
    mainView: Host('stage'),
    overlayView: Host('overlay'),
    setColorMode: (mode: ColorMode) => surfaceHost.setColorMode(mode),
    setData: (next: ResearchSurfaceData) => surfaceHost.setData(next),
    surface: () => surfaceHost.mounted(),
  }
}

/**
 * The footer entry is the plugin's only permanent host-side node, so its chrome
 * ships with the plugin rather than with the surface stylesheet: it is attached
 * when the plugin applies and removed by the same `ctx.effect` disposer.
 */
function installEntryStylesheet(): () => void {
  // The factory is also loaded outside a DOM (module probing, Node-side tests),
  // where there is no host footer to style and nothing to attach.
  if (typeof document === 'undefined') return () => undefined
  const style = document.createElement('style')
  style.setAttribute('data-werden-entry-style', '')
  style.textContent = ENTRY_STYLESHEET
  document.head.appendChild(style)
  return () => style.remove()
}

export const name = 'werden-workbench-client'
// DSH 0.3/Cordis 4.2: reading the nested `uiSession.sessionStatus` service needs
// both the parent service and the sub-service in the plugin's inject list.
export const inject = ['slots', 'layout', 'theme', 'uiSession', 'uiSession.sessionStatus']

export function apply(ctx: Context): void {
  installWorkbench(ctx, loadKit)
}

/** The ModuleLoader supplies the ui-kit client factory, never the package's Node entry. */
export function installWorkbench(ctx: Context, resolveKit: () => ResearchKit = loadKit): void {
  const host = ctx as Context & WorkbenchContext
  ctx.effect(() => installEntryStylesheet())
  let closeSession: (() => void) | null = null
  let entering = false
  let pending: AbortController | null = null
  ctx.effect(() => () => pending?.abort())
  // The footer is visible long before the click. Pull the ui-kit in the background
  // so the click itself only has to mount the shell.
  if (typeof window !== 'undefined') {
    const prepare = setTimeout(() => preloadKit(resolveKit), 0)
    ctx.effect(() => () => clearTimeout(prepare))
  }
  // The first snapshot on a cold host is the slow part (sqlite + library scan).
  // Pay for it while the user is still reading the shell, so the click paints
  // real data instead of holding the panel on labelled demo data.
  let warm: Promise<ResearchSurfaceData | undefined> | undefined
  const warmController = new AbortController()
  ctx.effect(() => () => warmController.abort())
  if (typeof window !== 'undefined') warm = loadSurfaceData(globalThis.fetch, warmController.signal)
  let generation = 0
  const enter = () => {
    if (closeSession !== null || entering) return
    entering = true
    const token = ++generation
    const controller = new AbortController()
    pending = controller
    // The panel opens on this turn. The owner snapshot fills in when it arrives
    // instead of holding the click for the whole read (up to SNAPSHOT_TIMEOUT_MS).
    // A prefetched read is consumed once; it is not tied to this mount's signal.
    const dataPromise = warm ?? loadSurfaceData(globalThis.fetch, controller.signal)
    warm = undefined
    let kit: ResearchKit
    try {
      kit = kitFor(resolveKit)
    } catch (error) {
      entering = false
      controller.abort()
      pending = null
      console.error('[werden-science] failed to open the science surface', error)
      return
    }
    if (controller.signal.aborted || token !== generation) {
      entering = false
      return
    }
    const views = createScienceBindings(host, kit, () => closeSession?.(), undefined, controller.signal)
    let lastHostColorMode = colorModeOf(host.theme)
    const stopTheme = host.on('theme/change', () => {
      const nextMode = colorModeOf(host.theme)
      if (nextMode === lastHostColorMode) return
      lastHostColorMode = nextMode
      views.setColorMode(nextMode)
    })
    let retryTimer: ReturnType<typeof setTimeout> | undefined
    let closed = false
    let probeController: AbortController | null = null
    const probe = async (delay: number): Promise<void> => {
      if (closed) return
      // Retries own their controller: the mount controller may already have been
      // aborted by the host re-syncing client entries right after the click, and
      // a dead signal would make every retry resolve as "no data" forever.
      probeController = new AbortController()
      const next = await loadSurfaceData(globalThis.fetch, probeController.signal)
      probeController = null
      if (closed) return
      if (next) { views.setData(next); subscribe(next.eventCursor) }
      else retryTimer = setTimeout(() => void probe(Math.min(delay * 2, 30_000)), delay)
    }
    let session: { close: () => void }
    try {
      session = openScience(views.bindings, {
        onClosed: () => closeSession?.(),
        stylesheet: kit.werdenStylesheet ?? '',
        sidebarView: views.sidebarView,
        mainView: views.mainView,
        overlayView: views.overlayView,
      })
    } catch (error) {
      // A host that refuses the panel must not leave the theme listener behind.
      stopTheme()
      entering = false
      controller.abort()
      pending = null
      console.error('[werden-science] failed to open the science surface', error)
      return
    }
    let release: (() => void) | null = null
    const closeNow = () => {
      if (closeSession === null) return
      closed = true
      closeSession = null
      const releaseNow = release
      release = null
      controller.abort()
      probeController?.abort()
      pending = null
      clearTimeout(retryTimer)
      stopTheme()
      session.close()
      releaseNow?.()
    }
    // Disposing the plugin while the surface is open must leave the host and
    // the document exactly as they were, in the same order as a manual exit.
    release = ctx.effect(() => () => closeNow())
    closeSession = closeNow
    entering = false
    const subscribe = (cursor?: number) => {
      if (cursor === undefined) return
      void watchLibraryUpdates(cursor, controller.signal, async progress => {
        const next = await loadSurfaceData(globalThis.fetch, controller.signal)
        if (!controller.signal.aborted) {
          if (!next) throw new Error('SNAPSHOT_UNAVAILABLE')
          views.setData(progress ? { ...next, downloadProgress: progress } : next)
        }
      })
    }
    const sessionClose = closeNow
    void dataPromise.then(data => {
      if (token !== generation || closed || closeSession !== sessionClose) return
      if (data) { views.setData(data); subscribe(data.eventCursor); return }
      // The first attempt is often aborted by the host's client re-sync right
      // after the click. Retry on a fresh signal quickly so the surface stops
      // showing labelled demo data instead of waiting out the 10 s timeout.
      retryTimer = setTimeout(() => void probe(300), 300)
    })
  }
  const exit = () => {
    if (entering) {
      generation += 1
      pending?.abort()
      pending = null
      entering = false
      return
    }
    closeSession?.()
  }
  host.slots.inject('sidebar.footer.action', () => host.slots.register({
    name: 'sidebar.footer.action',
    id: 'werden-science-entry',
    order: 100,
  }, (props: FooterActionOwnerProps) => entryElement({
    wide: props?.wide ?? true,
    onClick: () => (closeSession === null && !entering ? enter() : exit()),
  })))
}

export const registerWorkbench = installWorkbench
export { openScience, SCIENCE_PANEL_KEY } from './science-controller.ts'
export { createSurfaceHost } from './surface-host.ts'
export type { SurfaceHost, SurfaceHostDeps, SurfaceKit, SurfaceSlot } from './surface-host.ts'
