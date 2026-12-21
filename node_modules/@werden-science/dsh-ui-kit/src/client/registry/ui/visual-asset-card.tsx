"use client"

import { cn } from "../lib/utils.ts"
import { VisualAssetPreview } from "./visual-asset-preview.tsx"
import {
  VISUAL_ASSET_KIND_LABEL,
  type VisualAsset,
} from "./visual-assets.ts"

export interface VisualAssetCardProps {
  asset: VisualAsset
  selected?: boolean
  onSelect?: (asset: VisualAsset) => void
  view?: "grid" | "list"
  tone?: "auto" | "mono"
  className?: string
}

/** 同一资源在网格和列表中共享选中态与命名空间 ID。 */
export function VisualAssetCard({
  asset,
  selected = false,
  onSelect,
  view = "grid",
  tone = "auto",
  className,
}: VisualAssetCardProps) {
  return (
    <button
      type="button"
      data-slot="visual-asset-card"
      data-asset={asset.id}
      aria-pressed={selected}
      onClick={() => onSelect?.(asset)}
      className={cn(
        "group min-w-0 border text-left outline-none transition-colors motion-reduce:transition-none",
        "focus-visible:ring-2 focus-visible:ring-ring/50",
        selected
          ? "border-primary/45 bg-primary/8"
          : "border-border/70 bg-card hover:border-border hover:bg-muted/35",
        view === "grid"
          ? "flex flex-col items-center gap-2 rounded-xl px-2 py-3"
          : "flex w-full items-center gap-3 rounded-lg px-3 py-2",
        className
      )}
    >
      <VisualAssetPreview
        asset={asset}
        size={view === "grid" ? 56 : 36}
        tone={tone}
        decorative
        className="shrink-0"
      />
      <span
        className={cn(
          "flex min-w-0 flex-col",
          view === "grid" ? "w-full items-center gap-0.5" : "flex-1 gap-0.5"
        )}
      >
        <span className="w-full truncate text-xs font-medium text-foreground">
          {asset.name}
        </span>
        <code className="w-full truncate font-mono text-[11px] text-muted-foreground">
          {asset.sourceId}
        </code>
      </span>
      {view === "list" ? (
        <span className="shrink-0 text-xs text-muted-foreground">
          {VISUAL_ASSET_KIND_LABEL[asset.kind]} · {asset.format}
        </span>
      ) : null}
    </button>
  )
}
