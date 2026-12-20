import { useCallback, useEffect, useRef, useState } from 'react'
import type { ResearchSurfaceData } from './research-surface.tsx'
import type { LibraryView } from './registry/blocks/agent-ui/research-workbench/library-contract.ts'
import type { ResearchMaterial, ResearchRetrieval, ResearchTextMaterialEntry, ResearchExperimentEntry } from './registry/blocks/agent-ui/research-workbench/research-types.ts'
import { request } from './hub-http.ts'
import { mapMaterialRecord } from './snapshot-library-mapper.ts'

type Rows = Pick<ResearchSurfaceData, 'materials' | 'papers' | 'textMaterials' | 'experiments'>
type Tier = 'R0' | 'R1' | 'R2'
type Raw = Record<string, unknown>
interface SearchResult { rows: Rows; loading: boolean; error: string; retrieval?: ResearchRetrieval; tier?: Tier }

export interface MaterialSearchFilters {
  viewMode?: 'overview' | 'benchmark' | 'custom' | 'compare' | undefined
  kind?: 'all' | 'figure' | 'table' | 'method' | undefined
  paperType?: string | undefined
  figureTaxonomy?: string | undefined
  tag?: string | undefined
  topicId?: string | undefined
  starred?: boolean | undefined
  includeSurveys?: boolean | undefined
  domains?: readonly string[] | undefined
  venues?: readonly string[] | undefined
  venueQuery?: string | undefined
  publicationKinds?: readonly string[] | undefined
  publishedFromYm?: string | undefined
  publishedToYm?: string | undefined
  includeUnknownMonth?: boolean | undefined
  includePreprints?: boolean | undefined
  purposeL1?: string | undefined
  purposeL2?: string | undefined
  migrationStatus?: string | undefined
  ids?: readonly string[] | undefined
  limit?: number | undefined
}

export interface SentenceSearchFilters {
  sectionTag?: string | undefined
  intentTag?: string | undefined
  topicTag?: string | undefined
  topicTags?: readonly string[] | undefined
  paperId?: string | undefined
  topicId?: string | undefined
  provenanceStatus?: string | undefined
  limit?: number | undefined
}

export interface ExperimentSearchFilters {
  topicId?: string | undefined
  dataset?: string | undefined
  taskDomain?: string | undefined
  tag?: string | undefined
  limit?: number | undefined
}

export type LibraryViewSearchFilters = MaterialSearchFilters | SentenceSearchFilters | ExperimentSearchFilters

export interface LibrarySearchFilters {
  materials?: MaterialSearchFilters | undefined
  sentences?: SentenceSearchFilters | undefined
  experiments?: ExperimentSearchFilters | undefined
}

interface Options {
  real: boolean
  data?: Rows | undefined
  filters?: LibrarySearchFilters | undefined
  mapMaterial?: (raw: Raw) => ResearchMaterial | undefined
}
const idle: SearchResult = { rows: {}, loading: false, error: '' }
const rowKey = { materials: 'materials', papers: 'papers', sentences: 'textMaterials', experiments: 'experiments' } as const
const routes = { materials: 'materials', sentences: 'text-materials/recall', experiments: 'experiments' } as const
const text = (value: unknown) => typeof value === 'string' ? value : ''

export function projectNewMaterial(raw: Raw): ResearchMaterial | undefined {
  return mapMaterialRecord(raw, '')
}

function setStringParam(params: URLSearchParams, key: string, value: string | undefined, skipAll = false): void {
  const clean = value?.trim()
  if (!clean) return
  if (skipAll && clean === 'all') return
  params.set(key, clean)
}

function setListParam(params: URLSearchParams, key: string, values: readonly string[] | undefined): void {
  if (!values?.length) return
  const clean = values.map(v => v.trim()).filter(Boolean)
  if (clean.length > 0) params.set(key, clean.join(','))
}

function setBoolParam(params: URLSearchParams, key: string, value: boolean | undefined): void {
  if (typeof value === 'boolean') params.set(key, String(value))
}

export function buildLibrarySearchParams(
  view: Exclude<LibraryView, 'papers'>,
  term: string,
  filters?: LibraryViewSearchFilters,
): URLSearchParams {
  const params = new URLSearchParams({ q: term })
  if (!filters) return params
  if (view === 'materials') {
    const f = filters as MaterialSearchFilters
    setStringParam(params, 'viewMode', f.viewMode)
    setStringParam(params, 'kind', f.kind, true)
    setStringParam(params, 'paperType', f.paperType, true)
    setStringParam(params, 'figureTaxonomy', f.figureTaxonomy, true)
    setStringParam(params, 'tag', f.tag)
    setStringParam(params, 'topicId', f.topicId)
    setBoolParam(params, 'starred', f.starred)
    setBoolParam(params, 'includeSurveys', f.includeSurveys)
    setListParam(params, 'domains', f.domains)
    setListParam(params, 'venues', f.venues)
    setStringParam(params, 'venueQuery', f.venueQuery)
    setListParam(params, 'publicationKinds', f.publicationKinds)
    setStringParam(params, 'publishedFromYm', f.publishedFromYm)
    setStringParam(params, 'publishedToYm', f.publishedToYm)
    setBoolParam(params, 'includeUnknownMonth', f.includeUnknownMonth)
    setBoolParam(params, 'includePreprints', f.includePreprints)
    setStringParam(params, 'purposeL1', f.purposeL1, true)
    setStringParam(params, 'purposeL2', f.purposeL2)
    setStringParam(params, 'migrationStatus', f.migrationStatus, true)
    setListParam(params, 'ids', f.ids)
    if (typeof f.limit === 'number' && Number.isSafeInteger(f.limit) && f.limit > 0) params.set('limit', String(f.limit))
    return params
  }
  if (view === 'sentences') {
    const f = filters as SentenceSearchFilters
    setStringParam(params, 'sectionTag', f.sectionTag, true)
    setStringParam(params, 'intentTag', f.intentTag, true)
    setStringParam(params, 'topicTag', f.topicTag)
    setListParam(params, 'topicTags', f.topicTags)
    setStringParam(params, 'paperId', f.paperId)
    setStringParam(params, 'topicId', f.topicId)
    setStringParam(params, 'provenanceStatus', f.provenanceStatus, true)
    if (typeof f.limit === 'number' && Number.isSafeInteger(f.limit) && f.limit > 0) params.set('limit', String(f.limit))
    return params
  }
  const f = filters as ExperimentSearchFilters
  setStringParam(params, 'topicId', f.topicId)
  setStringParam(params, 'dataset', f.dataset)
  setStringParam(params, 'taskDomain', f.taskDomain)
  setStringParam(params, 'tag', f.tag)
  if (typeof f.limit === 'number' && Number.isSafeInteger(f.limit) && f.limit > 0) params.set('limit', String(f.limit))
  return params
}

function retrievalFields(raw: Raw): Pick<SearchResult, 'tier' | 'retrieval'> {
  const { tier, mode, degraded } = raw
  if ((tier !== 'R0' && tier !== 'R1' && tier !== 'R2') || (mode !== 'keyword' && mode !== 'semantic' && mode !== 'image') || typeof degraded !== 'boolean') return {}
  return { tier, retrieval: { mode, degraded, ...(degraded ? { reason: '检索已降级，当前使用关键词匹配。' } : {}) } }
}

export function useLibrarySearch({ real, data, filters, mapMaterial = projectNewMaterial }: Options) {
  const [query, setQuery] = useState<{ view: LibraryView; term: string; filters?: LibraryViewSearchFilters }>()
  const [result, setResult] = useState<SearchResult>(idle)
  const active = useRef<AbortController | null>(null)
  const snapshot = useRef(data)
  snapshot.current = data
  const adapter = useRef(mapMaterial)
  adapter.current = mapMaterial
  const onSearch = useCallback((view: LibraryView, value: string, viewFilters?: LibraryViewSearchFilters) => {
    active.current?.abort()
    const term = value.trim()
    setQuery(term ? { view, term, ...(viewFilters ? { filters: viewFilters } : {}) } : undefined)
    setResult(term ? { rows: { [rowKey[view]]: [] }, loading: true, error: '' } : idle)
  }, [])
  const activeQueryString =
    query && query.view !== 'papers'
      ? buildLibrarySearchParams(query.view, query.term, query.filters ?? filters?.[query.view]).toString()
      : ''
  useEffect(() => {
    if (!real || !query || query.view === 'papers') return
    const { view } = query
    const controller = new AbortController()
    active.current = controller
    const timer = setTimeout(async () => {
      try {
        const res = await request<Raw>(`${routes[view]}?${activeQueryString}`, undefined, controller.signal)
        if (controller.signal.aborted) return
        const list = view === 'materials' ? res.materials : res.entries
        if (!Array.isArray(list)) throw new Error('Invalid library search result')
        const rows: Rows = {}
        if (view === 'materials') {
          const known = new Map(snapshot.current?.materials?.map(material => [material.id, material]))
          rows.materials = list.flatMap((raw: Raw) => {
            const material = known.get(text(raw.materialId) || text(raw.id)) ?? adapter.current(raw)
            return material ? [material] : []
          })
        } else if (view === 'sentences') rows.textMaterials = list as ResearchTextMaterialEntry[]
        else rows.experiments = list as ResearchExperimentEntry[]
        setResult({ rows, loading: false, error: '', ...retrievalFields(res) })
      } catch {
        if (!controller.signal.aborted) setResult({ rows: { [rowKey[view]]: [] }, loading: false, error: '检索服务暂不可用，请重试。' })
      }
    }, 200)
    return () => { clearTimeout(timer); controller.abort() }
  }, [real, query?.view, activeQueryString])
  if (real && query?.view === 'papers') {
    const q = query.term.toLowerCase()
    const papers = (data?.papers ?? []).filter(p => [p.id, p.title, p.authors, p.venue, p.year, p.paperType].some(v => String(v ?? '').toLowerCase().includes(q)))
    return { ...idle, rows: { papers } as Rows, onSearch }
  }
  return { ...(real && query ? result : idle), onSearch }
}
