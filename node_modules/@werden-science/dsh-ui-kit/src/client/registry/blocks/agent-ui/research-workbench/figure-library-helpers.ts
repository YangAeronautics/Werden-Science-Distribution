import type {
  ResearchFigurePurposeL1,
  ResearchFigureTaxonomy,
  ResearchGlossaryTerm,
  ResearchMaterial,
  ResearchMaterialViewMode,
  ResearchPaper,
  ResearchPaperType,
} from "./research-types.ts"

export interface FigurePurposeGroupOption {
  readonly id: ResearchFigurePurposeL1
  readonly labelZh: string
  readonly presets: readonly string[]
}

export const FIGURE_PURPOSE_GROUPS_UI: readonly FigurePurposeGroupOption[] = [
  {
    id: "background_problem",
    labelZh: "背景与问题",
    presets: ["研究动机", "问题定义", "现有局限", "相关工作"],
  },
  {
    id: "method_system",
    labelZh: "方法与系统",
    presets: ["原理示意", "整体架构", "算法流程", "模块设计"],
  },
  {
    id: "data_setup",
    labelZh: "数据与实验设置",
    presets: ["数据样本", "数据分布", "实验装置", "参数配置"],
  },
  {
    id: "results_comparison",
    labelZh: "结果与对比",
    presets: ["主结果对比", "定性效果", "效率与成本"],
  },
  {
    id: "validation_analysis",
    labelZh: "验证与分析",
    presets: ["消融实验", "参数敏感性", "鲁棒性与泛化", "表征分析", "机理解释"],
  },
  {
    id: "limitations_failure",
    labelZh: "局限与失败",
    presets: ["失败案例", "误差分析", "适用边界"],
  },
]

export function purposeL1Label(l1: ResearchFigurePurposeL1): string {
  return FIGURE_PURPOSE_GROUPS_UI.find((g) => g.id === l1)?.labelZh ?? l1
}

export const MATERIAL_VIEW_MODES: readonly {
  key: ResearchMaterialViewMode
  label: string
}[] = [
  { key: "overview", label: "扫主图" },
  { key: "benchmark", label: "扫结果基准图" },
  { key: "custom", label: "自定义扫图" },
  { key: "compare", label: "对比看图" },
]

export const PAPER_TYPE_OPTIONS: readonly {
  key: "all" | ResearchPaperType
  label: string
}[] = [
  { key: "all", label: "全部论文类型" },
  { key: "survey", label: "综述论文" },
  { key: "method", label: "方法论文" },
  { key: "benchmark", label: "基准评测" },
  { key: "system", label: "系统实现" },
  { key: "other", label: "其他论文" },
]

export const FIGURE_TAXONOMY_OPTIONS: readonly {
  key: ResearchFigureTaxonomy
  label: string
}[] = [
  { key: "architecture", label: "架构主图" },
  { key: "result_table", label: "结果基准表" },
  { key: "benchmark_bar", label: "定量基准图" },
  { key: "ablation_curve", label: "消融曲线图" },
  { key: "qualitative", label: "定性可视化" },
  { key: "method_table", label: "方法对照表" },
  { key: "evolution_timeline", label: "发展脉络图" },
  { key: "taxonomy_tree", label: "分类体系图" },
  { key: "hardware_setup", label: "硬件实物图" },
  { key: "dataset_sample", label: "数据集示例" },
  { key: "other", label: "其他类型" },
]

export function paperTypeLabel(paperType: ResearchPaperType | undefined): string {
  const found = PAPER_TYPE_OPTIONS.find((opt) => opt.key === paperType)
  return found ? found.label : "方法论文"
}

export function figureTaxonomyLabel(
  taxonomy: ResearchFigureTaxonomy | undefined,
  _kind?: ResearchMaterial["kind"]
): string {
  if (taxonomy !== undefined) {
    const found = FIGURE_TAXONOMY_OPTIONS.find((opt) => opt.key === taxonomy)
    if (found) return found.label
  }
  return "未分类"
}

const OVERVIEW_TAXONOMIES: ReadonlySet<ResearchFigureTaxonomy> = new Set([
  "architecture",
  "evolution_timeline",
  "taxonomy_tree",
  "hardware_setup",
  "method_table",
])

const BENCHMARK_TAXONOMIES: ReadonlySet<ResearchFigureTaxonomy> = new Set([
  "result_table",
  "benchmark_bar",
  "ablation_curve",
  "qualitative",
])

export function inferMaterialTaxonomy(
  material: ResearchMaterial
): ResearchFigureTaxonomy {
  return material.figureTaxonomy ?? "other"
}

export function matchesMaterialViewMode(
  material: ResearchMaterial,
  mode: ResearchMaterialViewMode,
  includeSurveyFigures: boolean
): boolean {
  const taxonomy = inferMaterialTaxonomy(material)
  const primaryL1 = material.purposePrimary?.l1
  if (mode === "compare" && !includeSurveyFigures && material.paperType === "survey") return false
  if (mode === "overview") {
    if (!includeSurveyFigures && material.paperType === "survey") return false
    return (
      material.kind === "method" ||
      OVERVIEW_TAXONOMIES.has(taxonomy) ||
      primaryL1 === "method_system" ||
      primaryL1 === "background_problem"
    )
  }
  if (mode === "benchmark") {
    return (
      BENCHMARK_TAXONOMIES.has(taxonomy) ||
      primaryL1 === "results_comparison" ||
      primaryL1 === "validation_analysis"
    )
  }
  return true
}

const FAKE_VENUE_PLACEHOLDERS = new Set(["LIBRARY", "INBOX", "CROSSREF", "OPENALEX", "PUBMED", "DBLP"])

function verifiedVenueLabel(raw: string | undefined): string {
  const clean = raw?.trim() ?? ""
  if (!clean || FAKE_VENUE_PLACEHOLDERS.has(clean.toUpperCase())) return ""
  return clean
}

export function formatMaterialCardMeta(
  material: ResearchMaterial,
  paper?: ResearchPaper
): string {
  const pubKind = material.publicationKind ?? paper?.publicationKind
  const venueAbbr =
    verifiedVenueLabel(material.venueAbbr) ||
    verifiedVenueLabel(paper?.venueAbbr) ||
    verifiedVenueLabel(material.venue) ||
    verifiedVenueLabel(paper?.venue)
  const publishedYm = material.publishedYm?.trim() || paper?.publishedYm?.trim() || ""
  const preprintYm = material.preprintYm?.trim() || paper?.preprintYm?.trim() || ""
  const yearNum = typeof material.year === "number" ? material.year : paper?.year

  if (pubKind === "preprint" && !publishedYm) {
    const label = venueAbbr || "arXiv"
    if (preprintYm) return `${label} · ${preprintYm} (预印)`
    if (typeof yearNum === "number") return `${label} · ${yearNum} (预印)`
    return `${label} (预印)`
  }

  const dateText = publishedYm || (typeof yearNum === "number" ? String(yearNum) : "")
  if (venueAbbr && dateText) return `${venueAbbr} · ${dateText}`
  if (venueAbbr) return venueAbbr
  if (dateText) return `未核实来源 · ${dateText}`
  return "未核实来源"
}

export function formatMaterialCardTitle(material: ResearchMaterial): string {
  return material.summaryTitleZh?.trim() || material.summaryTagZh?.trim() || material.title
}

export function baiduBaikeUrl(term: string): string {
  return `https://baike.baidu.com/item/${encodeURIComponent(term.trim())}`
}

export interface GlossaryTextSegment {
  text: string
  term?: ResearchGlossaryTerm
}

function isWordBoundaryChar(ch: string | undefined): boolean {
  if (ch === undefined || ch === "") return true
  return !/[A-Za-z0-9_-]/.test(ch)
}

export function tokenizeTextWithGlossary(
  source: string,
  terms: readonly ResearchGlossaryTerm[]
): GlossaryTextSegment[] {
  if (!source || terms.length === 0) return [{ text: source }]
  const candidates: { needle: string; lower: string; term: ResearchGlossaryTerm }[] = []
  for (const term of terms) {
    const rawKeys = [
      term.canonicalTerm,
      ...(term.englishFullName ? [term.englishFullName] : []),
      ...(term.aliases ?? []),
    ]
    for (const raw of rawKeys) {
      const clean = raw.trim()
      if (clean.length >= 2) {
        candidates.push({ needle: clean, lower: clean.toLowerCase(), term })
      }
    }
  }
  candidates.sort((a, b) => b.needle.length - a.needle.length)
  if (candidates.length === 0) return [{ text: source }]

  const lowerSource = source.toLowerCase()
  const segments: GlossaryTextSegment[] = []
  let cursor = 0
  let plainStart = 0

  while (cursor < source.length) {
    let matched: { len: number; term: ResearchGlossaryTerm } | undefined
    for (const cand of candidates) {
      if (!lowerSource.startsWith(cand.lower, cursor)) continue
      const prevChar = cursor > 0 ? source[cursor - 1] : undefined
      const nextChar = source[cursor + cand.needle.length]
      const asciiTerm = /^[A-Za-z0-9]/.test(cand.needle)
      if (asciiTerm && (!isWordBoundaryChar(prevChar) || !isWordBoundaryChar(nextChar))) {
        continue
      }
      matched = { len: cand.needle.length, term: cand.term }
      break
    }
    if (matched !== undefined) {
      if (cursor > plainStart) {
        segments.push({ text: source.slice(plainStart, cursor) })
      }
      segments.push({
        text: source.slice(cursor, cursor + matched.len),
        term: matched.term,
      })
      cursor += matched.len
      plainStart = cursor
    } else {
      cursor += 1
    }
  }
  if (plainStart < source.length) {
    segments.push({ text: source.slice(plainStart) })
  }
  return segments
}

export function findMatchingGlossaryTerm(
  rawTerm: string,
  terms: readonly ResearchGlossaryTerm[]
): ResearchGlossaryTerm | undefined {
  const clean = rawTerm.trim().toLowerCase()
  if (!clean) return undefined
  const compact = clean.replace(/[\s_-]+/g, "")
  for (const term of terms) {
    const candidates = [
      term.canonicalTerm,
      term.termKey,
      ...(term.englishFullName ? [term.englishFullName] : []),
      ...(term.aliases ?? []),
    ]
    for (const cand of candidates) {
      const lower = cand.trim().toLowerCase()
      if (!lower) continue
      if (lower === clean || (compact.length >= 2 && lower.replace(/[\s_-]+/g, "") === compact)) {
        return term
      }
    }
  }
  return undefined
}

export function findTableNotesGlossaryTerm(
  rawTerm: string,
  material?: ResearchMaterial
): ResearchGlossaryTerm | undefined {
  const canonical = rawTerm.trim()
  if (!canonical) return undefined
  const abbrHit = material?.tableNotes?.abbreviations?.find(
    (item) => item.abbr.toLowerCase() === canonical.toLowerCase()
  )
  if (abbrHit === undefined) return undefined
  return {
    termKey: canonical.toLowerCase(),
    canonicalTerm: canonical,
    englishFullName: abbrHit.expansionEn,
    zhShortTitle: abbrHit.expansionZh ?? abbrHit.expansionEn,
    zhExplanation: `${canonical} 全称为 ${abbrHit.expansionEn}${abbrHit.expansionZh ? `（${abbrHit.expansionZh}）` : ""}，提取自当前表格底部表注缩写定义。`,
    sourceLabel: material?.paperTitle ? `${material.paperTitle} · 表注` : "论文表格 Notes",
    sourceType: "table_notes",
    baiduUrl: "",
    ...(material?.paperTitle !== undefined ? { sourcePaperTitle: material.paperTitle } : {}),
  }
}

export function buildFallbackGlossaryTerm(
  rawTerm: string,
  material?: ResearchMaterial
): ResearchGlossaryTerm {
  const tableHit = findTableNotesGlossaryTerm(rawTerm, material)
  if (tableHit !== undefined) return tableHit
  throw new Error("未收录该术语且全局 AI 释义模型未配置，请在模型设置中配置后重试。")
}

export function buildCompareAiPrompt(materials: readonly ResearchMaterial[]): string {
  const header = `请对比以下 ${materials.length} 幅图表，分析方法差异、指标得失与研究空白。`
  const sources = materials.map((item, index) => {
    const label = formatMaterialCardTitle(item)
    const paper = item.paperTitle?.trim()
    const reference = paper && !label.includes(paper) ? label + " · " + paper : label
    const page = item.page ? " · P." + item.page : ""
    return `${index + 1}. ${reference.replace(/ +/g, " ")}${page}`
  })
  const captions = materials.map((item, index) => {
    const caption = item.captionZh?.trim() || item.caption.trim() || "暂无图注"
    return `图注 ${index + 1}：${caption}`
  })
  return [header, ...sources, "", ...captions].join("\n")
}

function splitOutsideParens(block: string, delimiter: "。" | "；"): string[] {
  const units: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < block.length; i++) {
    const ch = block[i]
    if (ch === "(" || ch === "（") depth += 1
    else if ((ch === ")" || ch === "）") && depth > 0) depth -= 1
    else if (ch === delimiter && depth === 0) {
      const slice = block.slice(start, i + 1).trim()
      if (slice) units.push(slice)
      start = i + 1
    }
  }
  const tail = block.slice(start).trim()
  if (tail) units.push(tail)
  return units
}

const SUMMARY_CONCLUDE_RE = /^(?:核心(?:设计)?(?:机制|思想|巧思|结论)|总体(?:来看|而言)|综合来看)/u
const STAGE_TRANSITION_RE = /^(?:随后|接着|而后|然后|最后|进一步|跨组|纵向|横向|此外|同时)/u

export function splitExplanationParagraphs(raw: string): string[] {
  const trimmed = raw.trim()
  if (!trimmed) return []
  const rawBlocks = trimmed
    .split(/\r?\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
  const out: string[] = []
  for (const block of rawBlocks) {
    if (block.length <= 105) {
      out.push(block)
      continue
    }
    const sentences = splitOutsideParens(block, "。").flatMap((sent) =>
      sent.length > 250 ? splitOutsideParens(sent, "；") : [sent]
    )
    let buf = ""
    for (const sent of sentences) {
      if (!buf) {
        buf = sent
        continue
      }
      if (
        SUMMARY_CONCLUDE_RE.test(sent) ||
        buf.length >= 90 ||
        (buf.length >= 60 && STAGE_TRANSITION_RE.test(sent))
      ) {
        out.push(buf)
        buf = sent
      } else {
        buf = `${buf}${sent}`
      }
    }
    if (buf) out.push(buf)
  }
  return out.map((p) => p.replace(/^(核心(?:设计)?(?:机制|结论))(?:\s*(?:是|为))\s*/u, "$1："))
}

export function splitParagraphLeadLabel(paragraph: string): { lead?: string; body: string } {
  const match = /^(视觉动线[：:]|核心(?:设计)?(?:机制|结论)[：:])\s*([\s\S]*)$/u.exec(paragraph)
  if (!match || !match[1]) return { body: paragraph }
  return { lead: match[1], body: match[2] ?? "" }
}

export function getExplanationSectionHeadings(
  kind: ResearchMaterial["kind"],
  taxonomy: ResearchFigureTaxonomy
): {
  summaryHeading: string
  takeawaysHeading: string
  metricsHeading: string
} {
  const isFlowStructure = kind !== "table" && OVERVIEW_TAXONOMIES.has(taxonomy)
  return {
    summaryHeading: isFlowStructure
      ? "视觉动线与流程拆解"
      : kind === "table"
        ? "表格结构与对比判读"
        : "实验趋势与对比判读",
    takeawaysHeading: isFlowStructure ? "关键模块与设计要点" : "核心实验结论与要点",
    metricsHeading: "指标优劣判读方向",
  }
}

export function splitCaptionParagraphs(raw: string): string[] {
  const trimmed = raw.trim()
  if (!trimmed) return []
  const explicit = trimmed
    .split(/\r?\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
  const out: string[] = []
  for (const block of explicit) {
    const hasCjk = /[\u4e00-\u9fff]/u.test(block)
    if (hasCjk) {
      if (block.length <= 78) {
        out.push(block)
        continue
      }
      const sentences = splitOutsideParens(block, "。")
      let buf = ""
      sentences.forEach((sent, idx) => {
        if (!buf) {
          buf = sent
          if (idx === 0 && sentences.length >= 2 && /^(?:图|表)\s*\d+/u.test(sent)) {
            out.push(buf)
            buf = ""
          }
          return
        }
        if (buf.length >= 82) {
          out.push(buf)
          buf = sent
        } else {
          buf = `${buf}${sent}`
        }
      })
      if (buf) out.push(buf)
    } else {
      if (/[(]1[)].*[(]2[)]/.test(block)) {
        out.push(...block.split(/ +(?=[(][0-9]+[)] +)/u))
        continue
      }
      if (block.length <= 155) {
        out.push(block)
        continue
      }
      const enSents = block
        .replace(/\b(Fig|Figs|Tab|Table|Eq|Sec|al|vs|No)\.\s+/gi, "$1\u0000 ")
        .split(/(?<=[.!?])\s+(?=[A-Z(])/u)
        .map((s) => s.replace(/\u0000/g, ".").trim())
        .filter(Boolean)
      let buf = ""
      enSents.forEach((sent) => {
        if (!buf) {
          buf = sent
          return
        }
        if (buf.length >= 160) {
          out.push(buf)
          buf = sent
        } else {
          buf = `${buf} ${sent}`
        }
      })
      if (buf) out.push(buf)
    }
  }
  return out
}

export interface StructuredExplanationView {
  readonly coreConclusion?: string
  readonly steps: readonly string[]
}

function splitCommaTransitionsOutsideParens(block: string): string[] {
  if (block.length <= 82) return [block]
  const out: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < block.length; i++) {
    const ch = block[i]
    if (ch === "(" || ch === "（") depth += 1
    else if ((ch === ")" || ch === "）") && depth > 0) depth -= 1
    else if ((ch === "，" || ch === ",") && depth === 0 && i - start >= 28) {
      const rest = block.slice(i + 1).trimStart()
      if (/^(?:再到|随后|接着|然后|而后|最后|同时|进一步)/u.test(rest)) {
        const chunk = block.slice(start, i).trim()
        if (chunk) out.push(`${chunk}。`)
        start = block.length - rest.length
      }
    }
  }
  const tail = block.slice(start).trim()
  if (tail) out.push(tail)
  return out
}

export function buildStructuredExplanation(raw: string): StructuredExplanationView {
  const paras = splitExplanationParagraphs(raw)
  let coreConclusion: string | undefined
  const steps: string[] = []
  for (const p of paras) {
    const concludeMatch = /^(?:核心(?:设计)?(?:机制|结论|思想|巧思)|总体(?:来看|而言)|综合来看)[：:\s]*([\s\S]+)$/u.exec(p)
    if (concludeMatch && concludeMatch[1] && !coreConclusion && paras.length >= 2) {
      coreConclusion = concludeMatch[1].trim()
      continue
    }
    const stripped = p.replace(/^视觉动线[：:]\s*/u, "").trim()
    if (!stripped) continue
    if (stripped.length > 52) {
      const subSteps = splitOutsideParens(stripped, "。")
        .flatMap((sent) => (sent.length > 52 && sent.includes("；") ? splitOutsideParens(sent, "；") : [sent]))
        .flatMap((sent) => splitCommaTransitionsOutsideParens(sent))
        .map((s) => s.trim())
        .filter(Boolean)
      steps.push(...subSteps)
    } else {
      steps.push(stripped)
    }
  }
  if (steps.length === 0 && coreConclusion) {
    return { steps: [coreConclusion] }
  }
  return {
    ...(coreConclusion ? { coreConclusion } : {}),
    steps,
  }
}

export function createFallbackAnchorRect(x: number, y: number): DOMRect {
  if (typeof DOMRect === "function") {
    return new DOMRect(x, y, 12, 16)
  }
  return {
    x,
    y,
    left: x,
    top: y,
    right: x + 12,
    bottom: y + 16,
    width: 12,
    height: 16,
    toJSON: () => ({}),
  } as DOMRect
}

export function getSelectionAnchorRect(
  sel: Selection | null,
  fallbackX: number,
  fallbackY: number
): DOMRect {
  if (sel && sel.rangeCount > 0) {
    const range = sel.getRangeAt(0)
    if (range && typeof range.getBoundingClientRect === "function") {
      const rect = range.getBoundingClientRect()
      if (rect && (rect.width > 0 || rect.height > 0)) {
        return rect
      }
    }
  }
  return createFallbackAnchorRect(fallbackX, fallbackY)
}
