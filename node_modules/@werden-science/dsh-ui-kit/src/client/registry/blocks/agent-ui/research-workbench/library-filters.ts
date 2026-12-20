import type { SentenceItem } from "./library-contract.ts"
import type {
  ResearchFigurePurposeL1,
  ResearchFigurePurposeTag,
  ResearchMaterial,
  ResearchPaper,
  ResearchPaperType,
  ResearchPublicationKind,
  ResearchPublishedPrecision,
} from "./research-types.ts"

export function filterSentences(
  items: SentenceItem[],
  section: string,
  intent: string,
  query: string,
) {
  const needle = query.trim().toLowerCase()
  return items.filter(
    (item) =>
      (!section || item.section === section) &&
      (!intent || item.intent === intent) &&
      `${item.text} ${item.source}`.toLowerCase().includes(needle),
  )
}

export interface MaterialScanFilterState {
  /** 领域多选 OR */
  domains: string[]
  /** 期刊/会议多选 OR（主会与 Workshop 分列，如 CVPR 与 CVPRW） */
  venues: string[]
  /** 期刊/会议搜索关键词（搜 CVPR 同时命中 CVPR 与 CVPRW） */
  venueQuery: string
  /** 仅看预印本或指定发表类型 */
  publicationKinds: ResearchPublicationKind[]
  /** 正式发表起始年月 YYYY-MM 或 YYYY */
  publishedFromYm: string
  /** 正式发表结束年月 YYYY-MM 或 YYYY */
  publishedToYm: string
  /** 子年区间下是否包含月份未知（仅年份或日期未知） */
  includeUnknownMonth: boolean
  /** 日期区间筛选时是否包含纯预印本（按预印年月过滤） */
  includePreprints: boolean
  /** 研究用途一级分组（点击即看该组全部） */
  purposeL1: "all" | ResearchFigurePurposeL1
  /** 研究用途二级精确标签（预设或自定义） */
  purposeL2: string
  /** 高级筛选（默认折叠）：论文类型 */
  paperType: "all" | ResearchPaperType
  /** 高级筛选：我的手工标签 */
  manualTag: string
}

export const DEFAULT_MATERIAL_SCAN_FILTERS: MaterialScanFilterState = {
  domains: [],
  venues: [],
  venueQuery: "",
  publicationKinds: [],
  publishedFromYm: "",
  publishedToYm: "",
  includeUnknownMonth: false,
  includePreprints: false,
  purposeL1: "all",
  purposeL2: "",
  paperType: "all",
  manualTag: "all",
}

const FAKE_VENUE_SET = new Set(["LIBRARY", "INBOX", "CROSSREF", "OPENALEX", "PUBMED", "DBLP"])

function cleanVenue(raw: string | undefined): string {
  const clean = raw?.trim() ?? ""
  if (!clean || FAKE_VENUE_SET.has(clean.toUpperCase())) return ""
  return clean
}

function normalizeYmBound(raw: string, edge: "start" | "end"): string | null {
  const clean = raw.trim()
  if (!clean) return null
  if (/^\d{4}-(?:0[1-9]|1[0-2])$/.test(clean)) return clean
  if (/^\d{4}$/.test(clean)) return `${clean}-${edge === "start" ? "01" : "12"}`
  return null
}

export function resolveEffectiveDomains(
  material: ResearchMaterial,
  paper?: ResearchPaper,
): string[] {
  if (material.domainsLocked) return [...(material.domainOverrides ?? [])]
  if (material.effectiveDomains && material.effectiveDomains.length > 0) {
    return [...material.effectiveDomains]
  }
  if (material.domainOverrides && material.domainOverrides.length > 0) {
    return [...material.domainOverrides]
  }
  return [...(paper?.domains ?? [])]
}

export function resolveMaterialVenueMeta(
  material: ResearchMaterial,
  paper?: ResearchPaper,
): {
  venueAbbr: string
  venueFull: string
  publicationKind: ResearchPublicationKind
  publishedYm: string
  publishedPrecision: ResearchPublishedPrecision
  preprintYm: string
} {
  const venueAbbr =
    cleanVenue(material.venueAbbr) ||
    cleanVenue(paper?.venueAbbr) ||
    cleanVenue(material.venue) ||
    cleanVenue(paper?.venue)
  const venueFull = material.venueFull?.trim() || paper?.venueFull?.trim() || ""
  const publicationKind: ResearchPublicationKind =
    material.publicationKind ?? paper?.publicationKind ?? "unknown"
  const publishedYm = material.publishedYm?.trim() || paper?.publishedYm?.trim() || ""
  const preprintYm = material.preprintYm?.trim() || paper?.preprintYm?.trim() || ""
  const inferredPrecision: ResearchPublishedPrecision =
    material.publishedPrecision ??
    paper?.publishedPrecision ??
    (/^\d{4}-(?:0[1-9]|1[0-2])$/.test(publishedYm)
      ? "month"
      : /^\d{4}$/.test(publishedYm)
        ? "year"
        : "unknown")
  return {
    venueAbbr,
    venueFull,
    publicationKind,
    publishedYm,
    publishedPrecision: inferredPrecision,
    preprintYm,
  }
}

export function matchesMaterialPublishedYmRange(
  meta: {
    publicationKind?: ResearchPublicationKind
    publishedYm?: string
    publishedPrecision?: ResearchPublishedPrecision
    preprintYm?: string
  },
  query: {
    publishedFromYm?: string
    publishedToYm?: string
    includeUnknownMonth?: boolean
    includePreprints?: boolean
  },
): boolean {
  const from = normalizeYmBound(query.publishedFromYm ?? "", "start")
  const to = normalizeYmBound(query.publishedToYm ?? "", "end")
  const hasRange = from !== null || to !== null
  const isPurePreprint = meta.publicationKind === "preprint" && !meta.publishedYm?.trim()

  if (isPurePreprint) {
    if (!hasRange) return true
    if (!query.includePreprints) return false
    const preYm = meta.preprintYm?.trim() ?? ""
    if (/^\d{4}-(?:0[1-9]|1[0-2])$/.test(preYm)) {
      return (from === null || preYm >= from) && (to === null || preYm <= to)
    }
    if (/^\d{4}$/.test(preYm)) {
      const fullYear = (from === null || from <= `${preYm}-01`) && (to === null || to >= `${preYm}-12`)
      if (fullYear) return true
      if (!query.includeUnknownMonth) return false
      return (from === null || `${preYm}-12` >= from) && (to === null || `${preYm}-01` <= to)
    }
    return Boolean(query.includeUnknownMonth)
  }

  if (!hasRange) return true
  const rawYm = meta.publishedYm?.trim() ?? ""
  const precision: ResearchPublishedPrecision =
    meta.publishedPrecision ??
    (/^\d{4}-(?:0[1-9]|1[0-2])$/.test(rawYm) ? "month" : /^\d{4}$/.test(rawYm) ? "year" : "unknown")

  if (precision === "month" && /^\d{4}-(?:0[1-9]|1[0-2])$/.test(rawYm)) {
    return (from === null || rawYm >= from) && (to === null || rawYm <= to)
  }
  if (precision === "year" && /^\d{4}/.test(rawYm)) {
    const year = rawYm.slice(0, 4)
    const fullYear = (from === null || from <= `${year}-01`) && (to === null || to >= `${year}-12`)
    if (fullYear) return true
    if (!query.includeUnknownMonth) return false
    return (from === null || `${year}-12` >= from) && (to === null || `${year}-01` <= to)
  }
  return Boolean(query.includeUnknownMonth)
}

export interface MaterialFilterFacets {
  domains: string[]
  venues: Array<{ abbr: string; full?: string; publicationKind: ResearchPublicationKind }>
}

export function collectMaterialFilterFacets(
  materials: readonly ResearchMaterial[],
  papers: readonly ResearchPaper[] = [],
): MaterialFilterFacets {
  const papersById = new Map(papers.map((p) => [p.id, p]))
  const domainSet = new Set<string>()
  const venueMap = new Map<string, { abbr: string; full?: string; publicationKind: ResearchPublicationKind }>()

  for (const m of materials) {
    const paper = m.paperId ? papersById.get(m.paperId) : undefined
    for (const d of resolveEffectiveDomains(m, paper)) {
      if (d.trim()) domainSet.add(d.trim())
    }
    const vm = resolveMaterialVenueMeta(m, paper)
    if (vm.venueAbbr) {
      const key = vm.venueAbbr.toLowerCase()
      if (!venueMap.has(key)) {
        venueMap.set(key, {
          abbr: vm.venueAbbr,
          ...(vm.venueFull ? { full: vm.venueFull } : {}),
          publicationKind: vm.publicationKind,
        })
      }
    } else if (vm.publicationKind === "preprint") {
      if (!venueMap.has("arxiv")) {
        venueMap.set("arxiv", { abbr: "arXiv", publicationKind: "preprint" })
      }
    }
  }
  for (const p of papers) {
    for (const d of p.domains ?? []) {
      if (d.trim()) domainSet.add(d.trim())
    }
  }
  return {
    domains: [...domainSet].sort((a, b) => a.localeCompare(b)),
    venues: [...venueMap.values()].sort((a, b) => a.abbr.localeCompare(b.abbr)),
  }
}

export function filterMaterialsV3(
  materials: readonly ResearchMaterial[],
  filters: MaterialScanFilterState,
  papersById?: ReadonlyMap<string, ResearchPaper>,
  searchNeedle = "",
): ResearchMaterial[] {
  const domainNeedles = filters.domains.map((d) => d.trim().toLowerCase()).filter(Boolean)
  const venueNeedles = filters.venues.map((v) => v.trim().toLowerCase()).filter(Boolean)
  const venueQuery = filters.venueQuery.trim().toLowerCase()
  const pubKinds = filters.publicationKinds.length > 0 ? new Set(filters.publicationKinds) : null
  const needle = searchNeedle.trim().toLowerCase()

  return materials.filter((material) => {
    const paper = material.paperId ? papersById?.get(material.paperId) : undefined
    const effectiveDomains = resolveEffectiveDomains(material, paper)
    const vm = resolveMaterialVenueMeta(material, paper)

    if (domainNeedles.length > 0) {
      const lowerDomains = effectiveDomains.map((d) => d.toLowerCase())
      if (!domainNeedles.some((d) => lowerDomains.includes(d))) return false
    }
    if (venueNeedles.length > 0) {
      const abbr = (vm.venueAbbr || (vm.publicationKind === "preprint" ? "arXiv" : "")).toLowerCase()
      if (!venueNeedles.includes(abbr)) return false
    }
    if (venueQuery) {
      const venueHay = `${vm.venueAbbr} ${vm.venueFull} ${vm.publicationKind === "preprint" ? "arxiv 预印本" : ""}`.toLowerCase()
      if (!venueHay.includes(venueQuery)) return false
    }
    if (pubKinds && !pubKinds.has(vm.publicationKind)) return false
    if (
      !matchesMaterialPublishedYmRange(vm, {
        publishedFromYm: filters.publishedFromYm,
        publishedToYm: filters.publishedToYm,
        includeUnknownMonth: filters.includeUnknownMonth,
        includePreprints: filters.includePreprints,
      })
    ) {
      return false
    }
    const allPurposes: ResearchFigurePurposeTag[] = [
      ...(material.purposePrimary ? [material.purposePrimary] : []),
      ...(material.purposeSecondary ?? []),
    ]
    if (filters.purposeL1 !== "all") {
      const l2 = filters.purposeL2.trim()
      const hit = allPurposes.some((p) => p.l1 === filters.purposeL1 && (!l2 || p.l2 === l2))
      if (!hit) return false
    } else if (filters.purposeL2.trim()) {
      const l2 = filters.purposeL2.trim()
      if (!allPurposes.some((p) => p.l2 === l2)) return false
    }
    if (filters.paperType !== "all" && (material.paperType ?? "method") !== filters.paperType) {
      return false
    }
    if (filters.manualTag !== "all" && !(material.manualTags ?? []).includes(filters.manualTag)) {
      return false
    }
    if (needle) {
      const hay = [
        material.summaryTitleZh ?? "",
        material.summaryTagZh ?? "",
        material.title,
        material.captionZh ?? "",
        material.caption,
        material.paperTitle ?? "",
        vm.venueAbbr,
        vm.venueFull,
        ...effectiveDomains,
        ...allPurposes.map((p) => p.l2),
        ...(material.manualTags ?? []),
      ]
        .join(" ")
        .toLowerCase()
      if (!hay.includes(needle)) return false
    }
    return true
  })
}

export function hasActiveMaterialScanFilters(filters: MaterialScanFilterState, needle = ""): boolean {
  return (
    filters.domains.length > 0 ||
    filters.venues.length > 0 ||
    filters.venueQuery.trim() !== "" ||
    filters.publicationKinds.length > 0 ||
    filters.publishedFromYm.trim() !== "" ||
    filters.publishedToYm.trim() !== "" ||
    filters.includeUnknownMonth ||
    filters.includePreprints ||
    filters.purposeL1 !== "all" ||
    filters.purposeL2.trim() !== "" ||
    filters.paperType !== "all" ||
    filters.manualTag !== "all" ||
    needle.trim() !== ""
  )
}
