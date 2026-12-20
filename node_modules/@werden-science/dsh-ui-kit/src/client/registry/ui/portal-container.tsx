"use client"

import * as React from "react"

const PortalContainerContext = React.createContext<HTMLElement | null>(null)

function PortalContainerProvider({
  container,
  children,
}: {
  container: HTMLElement | null
  children: React.ReactNode
}) {
  return (
    <PortalContainerContext.Provider value={container}>
      <div data-slot="portal-container" className="contents">
        {children}
      </div>
    </PortalContainerContext.Provider>
  )
}

function usePortalContainer(): HTMLElement | null {
  return React.useContext(PortalContainerContext)
}

export { PortalContainerProvider, usePortalContainer }
