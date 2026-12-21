import type { ObjectDetailFile } from '@werden-science/dsh-contracts'

export interface MetricEntry {
  key: string
  value: number | string | boolean
  highlight?: boolean
}

export interface ArtifactEntry {
  label: string
  path?: string
  sha256?: string
}

export type StructuredFieldValue =
  | { kind: 'metrics'; items: readonly MetricEntry[] }
  | { kind: 'params'; items: readonly MetricEntry[] }
  | { kind: 'artifacts'; items: readonly ArtifactEntry[] }
  | { kind: 'hash'; sha256: string }
  | { kind: 'timestamp'; iso: string }
  | { kind: 'chips'; items: readonly string[]; mono?: boolean }
  | { kind: 'list'; items: readonly string[] }

export type ReadingFieldValue = string | number | boolean | readonly string[] | StructuredFieldValue | undefined

/** Domain adapters only provide data for the locked Item / FieldRows and StageTabs. */
export interface ReadingRecord {
  title: string
  description?: string | undefined
  badge?: string | undefined
  fields?: Record<string, ReadingFieldValue>
  anchors?: readonly string[] | undefined
  /** Explicit, same-snapshot relationships. Never infer them from the title or file name. */
  runIds?: readonly string[] | undefined
  section?: string | undefined
  fold?: { label: string; records: readonly ReadingRecord[] } | undefined
  block?: { kind: 'run'; id: string } | { kind: 'protocol'; status: string } | { kind: 'finding' }
    | { kind: 'revision'; before: string; after: string } | { kind: 'warning' } | { kind: 'table'; id: string }
    | { kind: 'script'; text: string } | { kind: 'caption'; details?: string | undefined }
}

export interface ReadingStage {
  id: string
  label: string
  count?: number | string
  indicator?: 'live' | 'warn'
  files?: readonly ObjectDetailFile[]
  intro?: ReadingRecord
  records?: () => ReadingRecord[]
  recordsFirst?: boolean
  /** The studio owns only a slot inside the document, never an extra navigation level. */
  figureSlot?: FigureStage
}

export type FigureStage = 'preview' | 'sources' | 'quality'

/** Preference is intentionally independent of layout order and can disappear as data changes. */
export function chooseStage(available: readonly string[], fromLink?: string, chosen?: string, preferred?: string) {
  return [fromLink, chosen, preferred, available[0]].find(
    (id): id is string => typeof id === 'string' && available.includes(id),
  )
}

export const auditStatus = { pass: '通过', warning: '警告', fail: '未通过', na: '不适用', pending: '待检查' }
export const confidence = { high: '高', medium: '中', low: '低' }

export function isStructuredField(value: ReadingFieldValue): value is StructuredFieldValue {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && 'kind' in value
}

export function hasFieldValue(raw: ReadingFieldValue): boolean {
  if (raw === undefined) return false
  if (typeof raw === 'boolean' || typeof raw === 'number') return true
  if (typeof raw === 'string') return raw.trim().length > 0
  if (Array.isArray(raw)) return raw.some(item => typeof item === 'string' && item.trim().length > 0)
  if (isStructuredField(raw)) {
    switch (raw.kind) {
      case 'metrics':
      case 'params':
      case 'artifacts':
      case 'chips':
      case 'list':
        return raw.items.length > 0
      case 'hash':
        return raw.sha256.trim().length > 0
      case 'timestamp':
        return raw.iso.trim().length > 0
    }
  }
  return false
}

export function fieldEntries(fields: ReadingRecord['fields']): { label: string; value: Exclude<ReadingFieldValue, undefined> }[] {
  return Object.entries(fields ?? {}).flatMap(([label, raw]) => (
    raw !== undefined && hasFieldValue(raw) ? [{ label, value: raw }] : []
  ))
}

/** Omit missing values, never drop observed zeroes or negative decisions. */
export function fieldRows(fields: ReadingRecord['fields']) {
  return Object.entries(fields ?? {}).flatMap(([label, raw]) => {
    if (raw === undefined) return []
    if (isStructuredField(raw)) {
      switch (raw.kind) {
        case 'metrics':
        case 'params': {
          const text = raw.items.map(item => `${item.key}：${item.value}`).join('、')
          return text ? [{ label, value: text }] : []
        }
        case 'artifacts': {
          const text = raw.items.map(a => [a.label, a.path, a.sha256 && `SHA-256 ${a.sha256}`].filter(Boolean).join(' · ')).join('、')
          return text ? [{ label, value: text }] : []
        }
        case 'hash':
          return raw.sha256.trim() ? [{ label, value: raw.sha256 }] : []
        case 'timestamp':
          return raw.iso.trim() ? [{ label, value: raw.iso }] : []
        case 'chips':
        case 'list': {
          const text = raw.items.filter(Boolean).join('、')
          return text ? [{ label, value: text }] : []
        }
      }
    }
    const value = typeof raw === 'boolean' ? (raw ? '是' : '否')
      : Array.isArray(raw) ? raw.filter(Boolean).join('、') : String(raw)
    return value.trim() ? [{ label, value }] : []
  })
}

export function pairs(data: Readonly<Record<string, number | string | boolean>>) {
  return Object.entries(data).map(([key, value]) => `${key}：${value}`)
}

export function metricField(
  data: Readonly<Record<string, number | string | boolean>>,
  primaryMetric?: string,
): StructuredFieldValue | undefined {
  const entries = Object.entries(data)
  if (!entries.length) return undefined
  const items: MetricEntry[] = entries.map(([key, value]) => ({
    key,
    value,
    highlight: Boolean(primaryMetric && (key === primaryMetric || key.toLowerCase() === primaryMetric.toLowerCase())),
  }))
  // Surface highlighted primary metrics first so the most important KPI is seen immediately.
  items.sort((a, b) => Number(Boolean(b.highlight)) - Number(Boolean(a.highlight)))
  return { kind: 'metrics', items }
}

export function paramField(data: Readonly<Record<string, number | string | boolean>>): StructuredFieldValue | undefined {
  const entries = Object.entries(data)
  if (!entries.length) return undefined
  return { kind: 'params', items: entries.map(([key, value]) => ({ key, value })) }
}

export function artifactField(items: readonly ArtifactEntry[]): StructuredFieldValue | undefined {
  const clean = items.filter(item => item.label.trim() || item.path?.trim() || item.sha256?.trim())
  return clean.length ? { kind: 'artifacts', items: clean } : undefined
}

export function hashField(sha256: string | undefined): StructuredFieldValue | undefined {
  const trimmed = sha256?.trim()
  return trimmed ? { kind: 'hash', sha256: trimmed } : undefined
}

export function timestampField(iso: string | undefined): StructuredFieldValue | undefined {
  const trimmed = iso?.trim()
  return trimmed ? { kind: 'timestamp', iso: trimmed } : undefined
}

export function chipsField(items: readonly string[] | undefined, mono = false): StructuredFieldValue | undefined {
  const clean = (items ?? []).filter(item => item.trim().length > 0)
  return clean.length ? { kind: 'chips', items: clean, mono } : undefined
}

export function listField(items: readonly string[] | undefined): StructuredFieldValue | undefined {
  const clean = (items ?? []).filter(item => item.trim().length > 0)
  return clean.length ? { kind: 'list', items: clean } : undefined
}
