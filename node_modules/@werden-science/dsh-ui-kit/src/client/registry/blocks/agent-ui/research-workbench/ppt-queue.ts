export interface PendingPptFigure {
  readonly materialId: string
  readonly title: string
  readonly paperTitle?: string
  readonly page?: number
  readonly imageSrc?: string
  readonly manualTags: readonly string[]
  readonly markdownRef: string
  readonly addedAt: number
}

export interface EnqueuePptFigureInput {
  readonly materialId: string
  readonly title: string
  readonly paperTitle?: string
  readonly page?: number
  readonly imageSrc?: string
  readonly manualTags?: readonly string[]
  readonly markdownRef?: string
}

export const PPT_QUEUE_STORAGE_KEY = "werden:ppt:pending-figures"
export const PPT_ATTACH_EVENT = "werden:ppt-attach-figure"

declare global {
  interface Window {
    __WERDEN_PENDING_PPT_FIGURES__?: PendingPptFigure[]
  }
}

function normalizeQueue(raw: unknown): PendingPptFigure[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((item) => {
    if (!item || typeof item !== "object") return []
    const row = item as Record<string, unknown>
    const materialId = typeof row.materialId === "string" ? row.materialId.trim() : ""
    const title = typeof row.title === "string" ? row.title.trim() : ""
    if (!materialId || !title) return []
    return [{
      materialId,
      title,
      ...(typeof row.paperTitle === "string" && row.paperTitle ? { paperTitle: row.paperTitle } : {}),
      ...(typeof row.page === "number" ? { page: row.page } : {}),
      ...(typeof row.imageSrc === "string" && row.imageSrc ? { imageSrc: row.imageSrc } : {}),
      manualTags: Array.isArray(row.manualTags)
        ? row.manualTags.filter((t): t is string => typeof t === "string")
        : [],
      markdownRef:
        typeof row.markdownRef === "string" && row.markdownRef
          ? row.markdownRef
          : `![${title}](werden:material/${materialId})`,
      addedAt: typeof row.addedAt === "number" ? row.addedAt : Date.now(),
    }]
  })
}

export function buildFigureMarkdownRef(input: EnqueuePptFigureInput): string {
  const source = input.imageSrc || `werden:material/${input.materialId}`
  const cite = [input.paperTitle, input.page !== undefined ? `P.${input.page}` : ""].filter(Boolean).join(" ")
  return cite ? `![${input.title}（${cite}）](${source})` : `![${input.title}](${source})`
}

export function readPendingPptFigures(): PendingPptFigure[] {
  if (typeof window === "undefined") return []
  if (Array.isArray(window.__WERDEN_PENDING_PPT_FIGURES__)) {
    return normalizeQueue(window.__WERDEN_PENDING_PPT_FIGURES__)
  }
  try {
    const raw = window.localStorage?.getItem(PPT_QUEUE_STORAGE_KEY)
    if (!raw) return []
    const parsed = normalizeQueue(JSON.parse(raw))
    window.__WERDEN_PENDING_PPT_FIGURES__ = parsed
    return parsed
  } catch (_storageUnavailable) {
    // localStorage may be unavailable or hold invalid JSON in restricted browser contexts.
    return []
  }
}

function persistQueue(next: PendingPptFigure[]): void {
  if (typeof window === "undefined") return
  window.__WERDEN_PENDING_PPT_FIGURES__ = next
  try {
    window.localStorage?.setItem(PPT_QUEUE_STORAGE_KEY, JSON.stringify(next))
  } catch (_storageDenied) {
    // Quota or private-mode restrictions only disable persistence while keeping in-memory queue intact.
  }
}

export function enqueuePendingPptFigure(input: EnqueuePptFigureInput): PendingPptFigure[] {
  const entry: PendingPptFigure = {
    materialId: input.materialId,
    title: input.title,
    ...(input.paperTitle ? { paperTitle: input.paperTitle } : {}),
    ...(input.page !== undefined ? { page: input.page } : {}),
    ...(input.imageSrc ? { imageSrc: input.imageSrc } : {}),
    manualTags: [...(input.manualTags ?? [])],
    markdownRef: input.markdownRef ?? buildFigureMarkdownRef(input),
    addedAt: Date.now(),
  }
  const current = readPendingPptFigures().filter((item) => item.materialId !== entry.materialId)
  const next = [entry, ...current]
  persistQueue(next)

  if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
    window.dispatchEvent(new CustomEvent(PPT_ATTACH_EVENT, { detail: entry }))
  }
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    void navigator.clipboard.writeText(entry.markdownRef).catch(() => undefined)
  }
  return next
}

export function removePendingPptFigure(materialId: string): PendingPptFigure[] {
  const next = readPendingPptFigures().filter((item) => item.materialId !== materialId)
  persistQueue(next)
  if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
    window.dispatchEvent(new CustomEvent(PPT_ATTACH_EVENT, { detail: { removedId: materialId } }))
  }
  return next
}

export function clearPendingPptFigures(): void {
  persistQueue([])
  if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
    window.dispatchEvent(new CustomEvent(PPT_ATTACH_EVENT, { detail: { cleared: true } }))
  }
}

export function subscribePendingPptFigures(onChange: (items: PendingPptFigure[]) => void): () => void {
  if (typeof window === "undefined") return () => undefined
  const handle = () => onChange(readPendingPptFigures())
  window.addEventListener(PPT_ATTACH_EVENT, handle)
  window.addEventListener("storage", handle)
  return () => {
    window.removeEventListener(PPT_ATTACH_EVENT, handle)
    window.removeEventListener("storage", handle)
  }
}
