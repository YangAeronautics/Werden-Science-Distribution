/** Host-agnostic enter / exit / rollback for the self-drawn science surface. */

export const SCIENCE_PANEL_KEY = 'werden-science'

export type ColorMode = 'light' | 'dark'
export type Disposer = () => void

export interface ScienceSurface {
  unmount(): void
  setColorMode(mode: ColorMode): void
  /** The host sidebar column collapsed or expanded; the surface only reflows. */
  setCollapsed(collapsed: boolean): void
}

export interface ScienceHostView {
  /** `wide` is what a `sidebar.footer.action` occupant receives; the panel views ignore it. */
  (props: { collapsed?: boolean; width?: number; wide?: boolean | undefined }): unknown
}

export interface ScienceBindings {
  installTakeovers?(): Disposer
  registerSidebar(view: ScienceHostView): Disposer
  registerMain(view: ScienceHostView): Disposer
  registerOverlay?(view: ScienceHostView): Disposer
  installThemeOverrides?(): Disposer
  selectPanel(id: string | null): void
  watchPanel(onActive: (activeId: string | null) => void): Disposer
  readColorMode(): ColorMode
  installStylesheet(css: string): Disposer
}

export interface OpenScienceOptions {
  stylesheet: string
  sidebarView: ScienceHostView
  mainView: ScienceHostView
  onClosed?: () => void
  overlayView?: ScienceHostView
}

/**
 * Enter the science surface. On failure every step that already ran is undone.
 * Leaving happens when `close` is called, or when the host selects a different panel.
 */
export function openScience(bindings: ScienceBindings, options: OpenScienceOptions): { close: () => void } {
  const done: Disposer[] = []
  let opened = false
  let closing = false
  const undo = () => {
    for (const dispose of done.splice(0).reverse()) dispose()
  }
  const close = () => {
    if (closing || !opened) return
    closing = true
    try {
      bindings.selectPanel(null)
    } catch (error) {
      if (!(error instanceof Error)) throw error
    }
    undo()
    options.onClosed?.()
  }

  try {
    done.push(bindings.installStylesheet(options.stylesheet))
    if (bindings.installThemeOverrides) {
      done.push(bindings.installThemeOverrides())
    }
    done.push(bindings.registerSidebar(options.sidebarView))
    done.push(bindings.registerMain(options.mainView))
    if (bindings.registerOverlay && options.overlayView) {
      done.push(bindings.registerOverlay(options.overlayView))
    }
    done.push(bindings.watchPanel(activeId => {
      if (!opened || closing) return
      if (activeId !== SCIENCE_PANEL_KEY) close()
    }))
    if (bindings.installTakeovers) done.push(bindings.installTakeovers())
    bindings.selectPanel(SCIENCE_PANEL_KEY)
    opened = true
  } catch (error) {
    undo()
    throw error
  }

  return { close }
}
