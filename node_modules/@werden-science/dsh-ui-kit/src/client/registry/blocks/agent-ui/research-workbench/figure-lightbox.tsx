"use client"

import * as React from "react"
import {
  CheckIcon,
  PencilIcon,
  RefreshCwIcon,
  SparklesIcon,
} from "lucide-react"
import { cn } from "../../../lib/utils.ts"
import { Button } from "../../../ui/button.tsx"
import {
  buildCompareAiPrompt,
  formatMaterialCardTitle,
  buildStructuredExplanation,
  findMatchingGlossaryTerm,
  findTableNotesGlossaryTerm,
  getExplanationSectionHeadings,
  getSelectionAnchorRect,
  inferMaterialTaxonomy,
  splitCaptionParagraphs,
  splitExplanationParagraphs,
} from "./figure-library-helpers.ts"
import {
  FigureMetaHeader,
  FigureQaSection,
  GlossaryRichText,
  OcrImageStage,
  StructuredTranslationSection,
  TableNotesSection,
  WordAnchoredTermPopover,
  type WordPopoverState,
} from "./figure-lightbox-sections.tsx"
import { TagAssignModal, useFigureDialogFocus } from "./figure-tag-modal.tsx"
import type {
  ResearchCustomPurposeTagRecord,
  ResearchFigurePurposeL1,
  ResearchFigurePurposeTag,
  ResearchGlossaryTerm,
  ResearchMaterial,
  ResearchPaperFigureDialogueTurn,
  ResearchQaInsight,
} from "./research-types.ts"

export interface FigureCandidateAdoptSelection {
  readonly adoptAll?: boolean
  readonly adoptSummary?: boolean
  readonly adoptParagraphIndices?: number[]
  readonly adoptTakeaways?: boolean
  readonly adoptTitle?: boolean
  readonly adoptPurpose?: boolean
  readonly dismissCandidate?: boolean
}

export function ResearchFigureLightbox({
  material,
  allMaterials,
  glossaryTerms,
  activeTopicTitle,
  activeTopicId,
  customPurposeTags = [],
  paperDialogueTurns,
  dialogueActiveModel,
  dialogueFallbackUsed = false,
  renderPreview,
  onSelectMaterial,
  onClose,
  onOpenOrigin,
  onUpdateMaterial,
  onUpdateFigureV3,
  onAdoptCandidate,
  onReEnrichMaterial,
  onResolveGlossaryTerm,
  onDefineGlossaryTerm,
  onAskMaterialQuestion,
  onSendPaperDialogue,
  onCreateCustomPurposeTag,
  onOpenModelSettings,
  onDistillMaterialQa,
  onAttachToPpt,
  onImitate,
}: {
  material: ResearchMaterial
  allMaterials: readonly ResearchMaterial[]
  glossaryTerms: readonly ResearchGlossaryTerm[]
  activeTopicTitle?: string
  activeTopicId?: string
  customPurposeTags?: readonly ResearchCustomPurposeTagRecord[]
  paperDialogueTurns?: readonly ResearchPaperFigureDialogueTurn[]
  dialogueActiveModel?: string
  dialogueFallbackUsed?: boolean
  renderPreview: (item: ResearchMaterial, failed?: boolean) => React.ReactNode
  onSelectMaterial: (item: ResearchMaterial) => void
  onClose: () => void
  onOpenOrigin: (materialId: string) => void
  onUpdateMaterial?: (materialId: string, patch: Partial<ResearchMaterial> & { topicId?: string }) => void
  onUpdateFigureV3?: (materialId: string, patch: Partial<ResearchMaterial>) => Promise<ResearchMaterial | void> | void
  onAdoptCandidate?: (materialId: string, selection: FigureCandidateAdoptSelection) => Promise<ResearchMaterial | void> | void
  onReEnrichMaterial?: (materialId: string) => Promise<ResearchMaterial | void> | void
  onResolveGlossaryTerm?: (
    term: string,
    materialId?: string
  ) => Promise<ResearchGlossaryTerm | undefined> | ResearchGlossaryTerm | undefined
  onDefineGlossaryTerm?: (
    term: string,
    materialId?: string
  ) => Promise<{ term: ResearchGlossaryTerm | null; degraded?: boolean; reason?: string; message?: string } | ResearchGlossaryTerm | undefined>
  onAskMaterialQuestion?: (
    materialId: string,
    question: string,
    history?: readonly { role: "user" | "assistant"; content: string }[]
  ) => Promise<string> | string
  onSendPaperDialogue?: (
    paperId: string,
    payload: {
      materialId: string
      figureLabel: string
      question: string
      history: readonly ResearchPaperFigureDialogueTurn[]
    }
  ) => Promise<{
    answer: string
    model?: string
    activeModel?: string
    fallbackUsed?: boolean
    speculative?: boolean
    degraded?: boolean
    reason?: string
  }>
  onCreateCustomPurposeTag?: (
    l1: ResearchFigurePurposeL1,
    l2: string
  ) => Promise<ResearchCustomPurposeTagRecord | void> | ResearchCustomPurposeTagRecord | void
  onOpenModelSettings?: () => void
  onDistillMaterialQa?: (
    materialId: string,
    payload: { requestKey: string; questionSummary: string; distilledZh: string }
  ) => Promise<void> | void
  onImitate?: (materialId: string) => void
  onAttachToPpt?: (materialId: string, manualTags: string[]) => void
}) {
  const [captionLang, setCaptionLang] = React.useState<"zh" | "en">("zh")
  const [showTermUnderlines, setShowTermUnderlines] = React.useState(true)
  const [wordPopover, setWordPopover] = React.useState<WordPopoverState | null>(null)
  const [extraTerms, setExtraTerms] = React.useState<ResearchGlossaryTerm[]>([])
  const [localCustomPurposes, setLocalCustomPurposes] = React.useState<ResearchCustomPurposeTagRecord[]>([])
  const [localDialogues, setLocalDialogues] = React.useState<Record<string, ResearchPaperFigureDialogueTurn[]>>({})
  const [liveModelMeta, setLiveModelMeta] = React.useState<{ model?: string; fallbackUsed?: boolean }>({})
  const [qaPending, setQaPending] = React.useState(false)
  const [reEnriching, setReEnriching] = React.useState(false)
  const [reEnrichError, setReEnrichError] = React.useState("")
  const [tagModalMode, setTagModalMode] = React.useState<"favorite" | "ppt" | null>(null)
  const [editingCaption, setEditingCaption] = React.useState(false)
  const [captionDraft, setCaptionDraft] = React.useState("")
  const [editingExplanation, setEditingExplanation] = React.useState(false)
  const [summaryDraft, setSummaryDraft] = React.useState("")
  const [takeawaysDraft, setTakeawaysDraft] = React.useState("")
  const [headerEditing, setHeaderEditing] = React.useState(false)
  const lightboxRef = React.useRef<HTMLDivElement | null>(null)
  useFigureDialogFocus(lightboxRef, true)
  const paperKey = material.paperId?.trim() || material.id
  const activePaperKeyRef = React.useRef(paperKey)
  activePaperKeyRef.current = paperKey

  const activeMaterialIdRef = React.useRef(material.id)
  activeMaterialIdRef.current = material.id
  const distilledKeysRef = React.useRef<Set<string>>(new Set())
  const pendingQaRef = React.useRef<{
    materialId: string
    turns: { question: string; answer: string }[]
    existing: readonly ResearchQaInsight[]
  }>({
    materialId: material.id,
    turns: [],
    existing: material.qaInsights ?? [],
  })
  const distillCbRef = React.useRef(onDistillMaterialQa)
  const updateCbRef = React.useRef(onUpdateMaterial)
  distillCbRef.current = onDistillMaterialQa
  updateCbRef.current = onUpdateMaterial

  const flushPendingDistill = React.useCallback(() => {
    const { materialId, turns, existing } = pendingQaRef.current
    if (turns.length === 0) return
    const freshInsights: ResearchQaInsight[] = []
    for (const turn of turns) {
      const requestKey = `qa-distill:${materialId}:${turn.question.trim().slice(0, 48)}:${turn.answer.trim().slice(0, 32)}`
      if (distilledKeysRef.current.has(requestKey)) continue
      distilledKeysRef.current.add(requestKey)
      const questionSummary = turn.question.slice(0, 24)
      const distilledZh = turn.answer
      if (distillCbRef.current) {
        void Promise.resolve(distillCbRef.current(materialId, { requestKey, questionSummary, distilledZh })).catch(() => undefined)
      } else {
        freshInsights.push({
          id: `qa-${Date.now()}-${freshInsights.length}`,
          questionSummary,
          distilledZh,
        })
      }
    }
    pendingQaRef.current.turns = []
    if (!distillCbRef.current && freshInsights.length > 0) {
      updateCbRef.current?.(materialId, { qaInsights: [...existing, ...freshInsights] })
    }
  }, [])

  React.useEffect(() => {
    if (pendingQaRef.current.materialId !== material.id) {
      flushPendingDistill()
    }
    pendingQaRef.current = {
      materialId: material.id,
      turns: [],
      existing: material.qaInsights ?? [],
    }
    setCaptionLang("zh")
    setWordPopover(null)
    setQaPending(false)
    setReEnrichError("")
    setTagModalMode(null)
    setEditingCaption(false)
    setEditingExplanation(false)
  }, [material.id, flushPendingDistill])

  const idx = allMaterials.findIndex((m) => m.id === material.id)
  const prevItem = idx > 0 ? allMaterials[idx - 1] : undefined
  const nextItem = idx >= 0 && idx < allMaterials.length - 1 ? allMaterials[idx + 1] : undefined
  const canNavigate = !editingCaption && !editingExplanation && !wordPopover && !tagModalMode && !headerEditing

  React.useEffect(() => {
    if (typeof document === "undefined") return
    const isEditable = (target: EventTarget | null) =>
      target instanceof HTMLElement &&
      (target.isContentEditable || Boolean(target.closest("input, textarea, select")))
    const handlePointerDown = (e: PointerEvent) => {
      if (!wordPopover) return
      const target = e.target
      if (target instanceof Element && target.closest('[data-slot="figure-word-popover"]')) return
      setWordPopover(null)
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.defaultPrevented) return
      if (e.target instanceof Element && e.target !== document.body && !lightboxRef.current?.contains(e.target)) return
      if (e.key === "Escape") {
        if (e.repeat) return
        e.preventDefault()
        e.stopPropagation()
        if (tagModalMode !== null) {
          setTagModalMode(null)
        } else if (wordPopover) {
          setWordPopover(null)
        } else if (e.target instanceof HTMLElement && e.target.matches('[data-slot="figure-qa-input"]')) {
          lightboxRef.current?.focus()
        } else if (editingCaption && (!editingExplanation || (e.target instanceof Element && e.target.closest('[data-slot="figure-caption-section"]')))) {
          setEditingCaption(false)
          lightboxRef.current?.focus()
        } else if (editingExplanation) {
          setEditingExplanation(false)
          lightboxRef.current?.focus()
        } else if (isEditable(e.target) && e.target instanceof HTMLElement) {
          lightboxRef.current?.focus()
        } else {
          flushPendingDistill()
          onClose()
        }
        return
      }
      if (isEditable(e.target) || !canNavigate) return
      if (e.key === "ArrowLeft") {
        if (prevItem) {
          e.preventDefault()
          onSelectMaterial(prevItem)
        }
      } else if (e.key === "ArrowRight") {
        if (nextItem) {
          e.preventDefault()
          onSelectMaterial(nextItem)
        }
      }
    }
    document.addEventListener("pointerdown", handlePointerDown)
    document.addEventListener("keydown", handleKeyDown)
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown)
      document.removeEventListener("keydown", handleKeyDown)
    }
  }, [canNavigate, tagModalMode, editingCaption, editingExplanation, wordPopover, prevItem, nextItem, onSelectMaterial, onClose, flushPendingDistill])

  React.useEffect(() => {
    pendingQaRef.current.existing = material.qaInsights ?? []
  }, [material.qaInsights])

  React.useEffect(() => () => {
    flushPendingDistill()
  }, [flushPendingDistill])

  const mergedTerms = React.useMemo(() => {
    const map = new Map<string, ResearchGlossaryTerm>()
    for (const item of [...extraTerms, ...glossaryTerms]) map.set(item.termKey, item)
    return [...map.values()]
  }, [extraTerms, glossaryTerms])

  const hasZh = Boolean(material.captionZh?.trim())
  const hasEn = Boolean(material.caption.trim())
  const effectiveLang = captionLang === "zh" && !hasZh && hasEn ? "en" : captionLang
  const tags = material.manualTags ?? []
  const taxonomy = inferMaterialTaxonomy(material)
  const explanationHeadings = getExplanationSectionHeadings(material.kind, taxonomy)
  const mergedCustomPurposes = React.useMemo(
    () => [...customPurposeTags, ...localCustomPurposes],
    [customPurposeTags, localCustomPurposes]
  )
  const activeDialogueTurns: readonly ResearchPaperFigureDialogueTurn[] =
    paperDialogueTurns !== undefined ? paperDialogueTurns : (localDialogues[paperKey] ?? [])
  const qaMessages = React.useMemo(
    () => activeDialogueTurns.map((t) => ({ role: t.role, content: t.content })),
    [activeDialogueTurns]
  )
  const summary = material.deepExplanation?.summaryZh?.trim() || ""
  const rawSummaryText = summary.includes("PREVIEW_NOT_ANALYZED") ? "" : summary
  const structuredExplanation = React.useMemo(
    () => buildStructuredExplanation(rawSummaryText),
    [rawSummaryText]
  )
  const activeCaptionText =
    effectiveLang === "zh" ? (material.captionZh?.trim() || material.caption) : material.caption
  const captionParagraphs = React.useMemo(
    () => splitCaptionParagraphs(activeCaptionText),
    [activeCaptionText]
  )
  const metrics = material.deepExplanation?.metricDirections ?? []
  const qaInsights = material.qaInsights ?? []

  const computePopoverCoords = React.useCallback((anchorRect: DOMRect) => {
    const hostRect = lightboxRef.current?.getBoundingClientRect()
    if (!hostRect || hostRect.width < 40) {
      return {
        left: Math.max(12, Math.round(anchorRect.left || 24)),
        top: Math.max(16, Math.round((anchorRect.bottom || 24) + 8)),
        placeAbove: false,
      }
    }
    const rawLeft = anchorRect.left - hostRect.left
    const left = Math.max(12, Math.min(Math.round(hostRect.width - 332), Math.round(rawLeft)))
    const spaceBelow = hostRect.bottom - anchorRect.bottom
    const spaceAbove = anchorRect.top - hostRect.top
    const placeAbove = spaceBelow < 180 && spaceAbove > 180
    const top = placeAbove
      ? Math.max(16, Math.round(spaceAbove - 8))
      : Math.min(Math.round(hostRect.height - 24), Math.round(anchorRect.bottom - hostRect.top + 8))
    return { left, top, placeAbove }
  }, [])

  const openTermAtRect = React.useCallback(
    (term: ResearchGlossaryTerm, anchorRect: DOMRect) => {
      const coords = computePopoverCoords(anchorRect)
      setWordPopover({
        rawText: term.canonicalTerm,
        term,
        loading: false,
        ...coords,
      })
    },
    [computePopoverCoords]
  )

  const openSelectionAtRect = React.useCallback(
    (rawText: string, anchorRect: DOMRect) => {
      const clean = rawText.trim()
      if (!clean) return
      const coords = computePopoverCoords(anchorRect)
      const matched = findMatchingGlossaryTerm(clean, mergedTerms)
      setWordPopover({
        rawText: clean,
        term: matched ?? null,
        loading: false,
        ...coords,
      })
    },
    [computePopoverCoords, mergedTerms]
  )

  const applyFigurePatch = (patch: Partial<ResearchMaterial>) => {
    if (onUpdateFigureV3) void Promise.resolve(onUpdateFigureV3(material.id, patch)).catch(() => undefined)
    onUpdateMaterial?.(material.id, patch)
  }

  const handleAiExplainTerm = async (rawTerm: string) => {
    const clean = rawTerm.trim()
    if (!clean) return
    const targetMaterialId = material.id
    const matched = findMatchingGlossaryTerm(clean, mergedTerms)
    if (matched) {
      setWordPopover((prev) => (prev ? { ...prev, term: matched, loading: false } : null))
      return
    }
    setWordPopover((prev) =>
      prev ? { rawText: prev.rawText, term: null, loading: true, left: prev.left, top: prev.top, placeAbove: prev.placeAbove } : null
    )
    try {
      let resolved: ResearchGlossaryTerm | undefined
      let degradedMessage = ""
      if (onDefineGlossaryTerm) {
        const res = await onDefineGlossaryTerm(clean, targetMaterialId)
        if (res && "term" in res) {
          if (res.term) resolved = res.term
          else degradedMessage = res.message || (res.reason ? `术语补库已降级（${res.reason}），未配置可用全局模型或查无可靠定义。` : "")
        } else if (res) {
          resolved = res
        }
      } else if (onResolveGlossaryTerm) {
        resolved = await onResolveGlossaryTerm(clean, targetMaterialId)
      }
      if (!resolved) {
        resolved = findTableNotesGlossaryTerm(clean, material)
      }
      if (activeMaterialIdRef.current !== targetMaterialId) return
      if (!resolved) {
        setWordPopover((prev) =>
          prev
            ? {
                ...prev,
                loading: false,
                error: degradedMessage || "未收录该术语且未配置全局 AI 释义模型，请配置模型后重试。",
              }
            : null
        )
        return
      }
      setExtraTerms((prev) => [resolved!, ...prev.filter((x) => x.termKey !== resolved!.termKey)])
      setWordPopover((prev) => (prev ? { ...prev, term: resolved!, loading: false } : null))
    } catch (err) {
      if (activeMaterialIdRef.current !== targetMaterialId) return
      const msg = err instanceof Error ? err.message : String(err)
      setWordPopover((prev) => (prev ? { ...prev, loading: false, error: msg } : null))
    }
  }

  const handleSaveSummaryTitle = (nextTitle: string) => {
    applyFigurePatch({ summaryTitleZh: nextTitle, summaryTagZh: nextTitle, summaryLocked: true })
  }

  const handleSavePurpose = (primary: ResearchFigurePurposeTag, secondary: ResearchFigurePurposeTag[]) => {
    applyFigurePatch({ purposePrimary: primary, purposeSecondary: secondary, purposeStatus: "confirmed", purposeLocked: true })
  }

  const handleSaveDomains = (domains: string[]) => {
    applyFigurePatch({ domainOverrides: domains, effectiveDomains: domains, domainsLocked: true })
  }

  const handleCreateCustomPurpose = (l1: ResearchFigurePurposeL1, l2: string) => {
    const clean = l2.trim()
    if (!clean) return
    setLocalCustomPurposes((prev) =>
      prev.some((p) => p.l1 === l1 && p.l2 === clean)
        ? prev
        : [...prev, { tagId: `custom-${Date.now()}`, l1, l2: clean, createdAt: Date.now() }]
    )
    if (onCreateCustomPurposeTag) void Promise.resolve(onCreateCustomPurposeTag(l1, clean)).catch(() => undefined)
  }

  const handleAdoptCandidate = (selection: FigureCandidateAdoptSelection) => {
    if (onAdoptCandidate) {
      void Promise.resolve(onAdoptCandidate(material.id, selection)).catch(() => undefined)
      return
    }
    const cand = material.analysisCandidate
    if (!cand) return
    if (selection.dismissCandidate) {
      const { analysisCandidate: _drop, ...rest } = material
      void _drop
      onUpdateMaterial?.(material.id, rest)
      return
    }
    const candSummary = cand.deepExplanation?.summaryZh ?? ""
    if (selection.adoptAll) {
      onUpdateMaterial?.(material.id, {
        ...(cand.summaryTitleZh ? { summaryTitleZh: cand.summaryTitleZh, summaryTagZh: cand.summaryTitleZh } : {}),
        ...(cand.purposePrimary ? { purposePrimary: cand.purposePrimary, purposeSecondary: cand.purposeSecondary ?? [] } : {}),
        ...(cand.deepExplanation ? { deepExplanation: cand.deepExplanation } : {}),
        ...(cand.sources ? { analysisSources: cand.sources } : {}),
      })
      return
    }
    if (selection.adoptParagraphIndices?.length) {
      const curParas = splitExplanationParagraphs(rawSummaryText)
      const candParas = splitExplanationParagraphs(candSummary)
      const merged = [...curParas]
      for (const pIdx of selection.adoptParagraphIndices) {
        const text = candParas[pIdx]
        if (!text) continue
        if (pIdx < merged.length) merged[pIdx] = text
        else merged.push(text)
      }
      onUpdateMaterial?.(material.id, {
        deepExplanation: { ...material.deepExplanation, summaryZh: merged.join("\n\n") },
      })
    }
  }

  const handleAddTag = (raw: string) => {
    const clean = raw.trim()
    if (!clean || tags.includes(clean)) return
    onUpdateMaterial?.(material.id, { manualTags: [...tags, clean] })
  }

  const startEditCaption = () => {
    setCaptionDraft(material.captionZh ?? material.caption)
    setEditingCaption(true)
  }

  const saveEditCaption = () => {
    const next = captionDraft.trim()
    if (next) {
      applyFigurePatch({ captionZh: next })
      setCaptionLang("zh")
    }
    setEditingCaption(false)
  }

  const startEditExplanation = () => {
    setSummaryDraft(rawSummaryText)
    setTakeawaysDraft((material.deepExplanation?.keyTakeaways ?? []).join("\n"))
    setEditingExplanation(true)
  }

  const saveEditExplanation = () => {
    const nextSummary = summaryDraft.trim()
    const nextTakeaways = takeawaysDraft
      .split(/\r?\n+/)
      .map((line) => line.replace(/^\s*[-•*]\s*/, "").trim())
      .filter(Boolean)
    applyFigurePatch({
      analysisLocked: true,
      deepExplanation: {
        ...material.deepExplanation,
        summaryZh: nextSummary,
        keyTakeaways: nextTakeaways,
      },
    })
    setEditingExplanation(false)
  }

  const handleSendQuestion = async (question: string) => {
    const targetMaterialId = material.id
    const targetPaperKey = paperKey
    const figureLabel = material.summaryTitleZh ?? material.summaryTagZh ?? material.title
    const priorTurns = activeDialogueTurns.filter((m) => !m.content.startsWith("提问失败："))
    const userTurn: ResearchPaperFigureDialogueTurn = {
      turnId: `u-${Date.now()}`,
      role: "user",
      content: question,
      materialId: targetMaterialId,
      figureLabel,
      createdAt: Date.now(),
    }
    if (paperDialogueTurns === undefined) {
      setLocalDialogues((prev) => ({ ...prev, [targetPaperKey]: [...(prev[targetPaperKey] ?? []), userTurn] }))
    }
    setQaPending(true)
    let reply = ""
    let modelName: string | undefined
    let speculative = false
    try {
      if (onSendPaperDialogue) {
        const res = await onSendPaperDialogue(targetPaperKey, {
          materialId: targetMaterialId,
          figureLabel,
          question,
          history: priorTurns,
        })
        reply = res.answer
        modelName = res.activeModel ?? res.model
        speculative = Boolean(res.speculative)
        setLiveModelMeta({ ...(modelName ? { model: modelName } : {}), fallbackUsed: Boolean(res.fallbackUsed) })
      } else if (onAskMaterialQuestion) {
        reply = await onAskMaterialQuestion(
          targetMaterialId,
          question,
          priorTurns.map((t) => ({ role: t.role, content: t.content }))
        )
      } else {
        throw new Error("未配置全局图表对话模型（NO_MODEL_CONFIGURED），请先在模型设置中配置后重试。")
      }
    } catch (err) {
      const errText = `提问失败：${err instanceof Error ? err.message : String(err)}`
      if (activePaperKeyRef.current === targetPaperKey) setQaPending(false)
      if (paperDialogueTurns === undefined) {
        setLocalDialogues((prev) => ({
          ...prev,
          [targetPaperKey]: [
            ...(prev[targetPaperKey] ?? []),
            { turnId: `e-${Date.now()}`, role: "assistant", content: errText, materialId: targetMaterialId, figureLabel, createdAt: Date.now() },
          ],
        }))
      }
      return
    }
    if (activePaperKeyRef.current === targetPaperKey) setQaPending(false)
    if (activeMaterialIdRef.current !== targetMaterialId) {
      const requestKey = `qa-distill:${targetMaterialId}:${question.trim().slice(0, 48)}:${reply.trim().slice(0, 32)}`
      if (!distilledKeysRef.current.has(requestKey)) {
        distilledKeysRef.current.add(requestKey)
        const questionSummary = question.slice(0, 24)
        if (distillCbRef.current) {
          void Promise.resolve(
            distillCbRef.current(targetMaterialId, { requestKey, questionSummary, distilledZh: reply })
          ).catch(() => undefined)
        } else {
          const targetExisting = allMaterials.find((m) => m.id === targetMaterialId)?.qaInsights ?? []
          updateCbRef.current?.(targetMaterialId, {
            qaInsights: [...targetExisting, { id: `qa-${Date.now()}`, questionSummary, distilledZh: reply }],
          })
        }
      }
    } else {
      pendingQaRef.current.turns.push({ question, answer: reply })
    }
    if (paperDialogueTurns === undefined) {
      const assistantTurn: ResearchPaperFigureDialogueTurn = {
        turnId: `a-${Date.now()}`,
        role: "assistant",
        content: reply,
        materialId: targetMaterialId,
        figureLabel,
        ...(modelName ? { model: modelName } : {}),
        ...(speculative ? { speculative: true } : {}),
        createdAt: Date.now(),
      }
      setLocalDialogues((prev) => ({ ...prev, [targetPaperKey]: [...(prev[targetPaperKey] ?? []), assistantTurn] }))
    }
  }

  const handleDistillQa = () => {
    if (pendingQaRef.current.turns.length === 0) {
      const lastUser = [...qaMessages].reverse().find((m) => m.role === "user")
      const lastAssistant = [...qaMessages]
        .reverse()
        .find((m) => m.role === "assistant" && !m.content.startsWith("提问失败："))
      if (!lastUser || !lastAssistant) return
      pendingQaRef.current.turns.push({ question: lastUser.content, answer: lastAssistant.content })
    }
    flushPendingDistill()
  }

  const handleReEnrich = async () => {
    if (!onReEnrichMaterial || reEnriching) return
    setReEnrichError("")
    setReEnriching(true)
    try {
      await onReEnrichMaterial(material.id)
    } catch (err) {
      setReEnrichError(err instanceof Error ? err.message : String(err))
    } finally {
      setReEnriching(false)
    }
  }

  const analysisState = material.analysisState
  const isNoAddition = analysisState === "done_no_addition"
  const isAnalysisBusy = analysisState === "queued" || analysisState === "running" || reEnriching
  const isAnalysisFailed = analysisState === "failed" || analysisState === "unconfigured"
  const analysisStatusLabel =
    analysisState === "queued"
      ? "排队中"
      : analysisState === "running" || reEnriching
        ? "生成中…"
        : analysisState === "done_no_addition"
          ? "已分析，无新增内容"
          : analysisState === "failed"
            ? "解析失败"
            : analysisState === "unconfigured"
              ? "未配置模型"
              : undefined
  const candidateParagraphs = React.useMemo(
    () => splitExplanationParagraphs(material.analysisCandidate?.deepExplanation?.summaryZh ?? ""),
    [material.analysisCandidate?.deepExplanation?.summaryZh]
  )
  const sources = material.analysisSources ?? []

  return (
    <div
      ref={lightboxRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label={material.summaryTitleZh ?? material.summaryTagZh ?? material.title}
      data-slot="figure-lightbox"
      data-material-id={material.id}
      className="@container/reader fixed inset-0 z-50 flex flex-col bg-background backdrop-blur-xs"
    >
      <div className="grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(18rem,45%)_minmax(16rem,1fr)] overflow-hidden @3xl/reader:grid-cols-[minmax(0,1.25fr)_minmax(22rem,1fr)] @3xl/reader:grid-rows-[minmax(0,1fr)]">
        <div className="flex min-h-0 min-w-0 flex-col border-b border-border/70 p-3 @3xl/reader:border-r @3xl/reader:border-b-0">
          <OcrImageStage
            key={JSON.stringify([material.id, material.imageSrc])}
            material={material}
            ocrBlocks={material.ocrBlocks ?? []}
            terms={mergedTerms}
            showTermUnderlines={showTermUnderlines}
            onToggleTermUnderlines={() => setShowTermUnderlines((v) => !v)}
            onClose={() => {
              flushPendingDistill()
              onClose()
            }}
            position={idx + 1}
            total={allMaterials.length}
            {...(onImitate ? { onDerive: () => { flushPendingDistill(); onClose(); onImitate(material.id) } } : {})}
            {...(canNavigate && prevItem ? { onPrev: () => onSelectMaterial(prevItem) } : {})}
            {...(canNavigate && nextItem ? { onNext: () => onSelectMaterial(nextItem) } : {})}
            renderFallbackPreview={renderPreview}
            onSelectTextWithRect={openSelectionAtRect}
            onSelectTerm={openTermAtRect}
          />
        </div>

        <div
          data-slot="figure-reader-sidebar"
          tabIndex={0}
          className="flex min-h-0 flex-col gap-4 overflow-y-auto px-5 py-4"
          onWheel={(e) => e.stopPropagation()}
          onScroll={() => {
            if (wordPopover && !wordPopover.loading) setWordPopover(null)
          }}
          onMouseUp={(e) => {
            const target = e.target
            if (target instanceof Element && target.closest("input, textarea, button, select")) return
            if (typeof window === "undefined" || typeof window.getSelection !== "function") return
            const sel = window.getSelection()
            const raw = sel?.toString().replace(/\s+/g, " ").trim() ?? ""
            if (raw.length >= 2 && raw.length <= 96) {
              openSelectionAtRect(raw, getSelectionAnchorRect(sel, e.clientX, e.clientY))
            }
          }}
        >
          <FigureMetaHeader
            onEditingChange={setHeaderEditing}
            material={material}
            tags={tags}
            customPurposeTags={mergedCustomPurposes}
            reEnriching={reEnriching}
            hasReEnrich={Boolean(onReEnrichMaterial)}
            onSaveSummaryTitle={handleSaveSummaryTitle}
            onSavePurpose={handleSavePurpose}
            onCreateCustomPurposeTag={handleCreateCustomPurpose}
            onSaveDomains={handleSaveDomains}
            onAddTag={handleAddTag}
            onRemoveTag={(t) => onUpdateMaterial?.(material.id, { manualTags: tags.filter((x) => x !== t) })}
            onReEnrich={() => void handleReEnrich()}
            onOpenFavoriteModal={() => setTagModalMode("favorite")}
            onOpenPptModal={() => setTagModalMode("ppt")}
            onOpenOrigin={() => onOpenOrigin(material.id)}
          />

          {reEnrichError ? (
            <p role="alert" data-slot="figure-re-enrich-error" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs font-normal text-foreground">
              {reEnrichError}
            </p>
          ) : null}

          <section data-slot="figure-caption-section" className="flex flex-col gap-2.5 rounded-xl border border-border/80 bg-card p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <span className="text-xs font-semibold text-foreground">01 · 图注</span>
              </div>
              <div className="flex items-center gap-1.5">
                {effectiveLang === "zh" && !editingCaption ? (
                  <Button type="button" variant="ghost" size="xs" data-slot="figure-edit-caption-btn" onClick={startEditCaption}>
                    <PencilIcon className="size-3" aria-hidden />
                    编辑
                  </Button>
                ) : null}
                <div role="group" aria-label="图注语言切换" data-slot="figure-caption-toggle" className="inline-flex items-center rounded-full border border-border bg-muted p-0.5">
                  {(["zh", "en"] as const).map((langKey) => (
                    <button
                      key={langKey}
                      type="button"
                      aria-pressed={effectiveLang === langKey}
                      data-caption-lang-btn={langKey}
                      disabled={editingCaption || (langKey === "zh" ? !hasZh : !hasEn || material.caption.trim() === material.captionZh?.trim())}
                      onClick={() => setCaptionLang(langKey)}
                      className={cn(
                        "cursor-pointer rounded-full px-2.5 py-0.5 text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-60",
                        effectiveLang === langKey ? "bg-card font-medium text-card-foreground shadow-2xs" : "font-normal text-muted-foreground hover:text-foreground"
                      )}
                    >
                      {langKey === "zh" ? (hasZh ? "中文" : "暂无中文") : !hasEn ? "无原文" : /[一-龥]/u.test(material.caption) ? "原文" : "英文"}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {editingCaption ? (
              <div data-slot="figure-caption-editor" className="flex flex-col gap-2">
                <textarea
                  rows={4}
                  aria-label="编辑中文图注"
                  data-slot="figure-edit-caption-input"
                  value={captionDraft}
                  onChange={(e) => setCaptionDraft(e.target.value)}
                  className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm/6 font-normal text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                />
                <div className="flex justify-end gap-1.5">
                  <Button type="button" variant="ghost" size="xs" onClick={() => setEditingCaption(false)}>取消</Button>
                  <Button type="button" variant="default" size="xs" disabled={!captionDraft.trim()} data-slot="figure-save-caption-btn" onClick={saveEditCaption}>
                    <CheckIcon className="size-3" aria-hidden />
                    保存图注
                  </Button>
                </div>
              </div>
            ) : (
              <div data-slot={effectiveLang === "zh" ? "figure-caption-zh" : "figure-caption-en"} className="space-y-2">
                {captionParagraphs.map((para, pIdx) => (
                  <p
                    key={`cap-p-${pIdx}`}
                    data-slot="figure-caption-paragraph"
                    className="text-justify text-sm/7 font-normal text-foreground/85 [text-justify:inter-ideograph]"
                  >
                    <GlossaryRichText text={para} terms={mergedTerms} showUnderlines={showTermUnderlines} onSelectTerm={openTermAtRect} />
                  </p>
                ))}
              </div>
            )}

            {material.structuredTranslation?.hasDenseText && material.structuredTranslation.sections.length > 0 ? (
              <details key={material.id} className="rounded-lg border border-border p-2 text-xs">
                <summary className="cursor-pointer">图内翻译</summary>
                <StructuredTranslationSection translation={material.structuredTranslation} />
              </details>
            ) : null}
            {material.tableNotes ? (
              <TableNotesSection key={material.id} notes={material.tableNotes} terms={mergedTerms} showUnderlines={showTermUnderlines} onSelectTerm={openTermAtRect} />
            ) : null}
          </section>

          <section data-slot="figure-deep-explanation" className="flex flex-col gap-3 rounded-xl border border-border/80 bg-card p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span data-slot="figure-explanation-heading" className="text-xs font-semibold text-foreground">02 · 解读</span>
                {analysisStatusLabel ? (
                  <span
                    data-slot="figure-analysis-status"
                    data-state={analysisState}
                    className={cn(
                      "rounded-full px-2 py-0.5 text-[11px] font-medium",
                      isAnalysisFailed ? "bg-destructive/10 text-destructive" : isAnalysisBusy ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground"
                    )}
                  >
                    {analysisStatusLabel}
                  </span>
                ) : null}
                {material.analysisModel ? (
                  <span data-slot="figure-analysis-model" className="rounded-full border border-border/70 bg-muted/40 px-2 py-0.5 font-mono text-[11px] text-muted-foreground">
                    {material.analysisModel}
                  </span>
                ) : null}
              </div>
              {!editingExplanation ? (
                <Button type="button" variant="ghost" size="xs" data-slot="figure-edit-explanation-btn" onClick={startEditExplanation}>
                  <PencilIcon className="size-3" aria-hidden />
                  编辑解读
                </Button>
              ) : null}
            </div>

            {editingExplanation ? (
              <div data-slot="figure-explanation-editor" className="flex flex-col gap-3 text-xs">
                <label className="flex flex-col gap-1">
                  <span className="font-medium text-muted-foreground">解读正文（空行分段，保存后自动锁定防重解析覆盖）</span>
                  <textarea
                    rows={5}
                    aria-label="编辑图表解读正文"
                    data-slot="figure-edit-summary-input"
                    value={summaryDraft}
                    onChange={(e) => setSummaryDraft(e.target.value)}
                    className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm/6 font-normal text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="font-medium text-muted-foreground">关键要点清单（每行一条）</span>
                  <textarea
                    rows={3}
                    aria-label="编辑关键要点清单"
                    data-slot="figure-edit-takeaways-input"
                    value={takeawaysDraft}
                    onChange={(e) => setTakeawaysDraft(e.target.value)}
                    className="w-full rounded-lg border border-border bg-background px-3 py-2 text-xs/6 font-normal text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                  />
                </label>
                <div className="flex justify-end gap-1.5">
                  <Button type="button" variant="ghost" size="xs" data-slot="figure-edit-cancel-btn" onClick={() => setEditingExplanation(false)}>取消</Button>
                  <Button type="button" variant="default" size="xs" data-slot="figure-edit-save-btn" onClick={saveEditExplanation}>
                    <CheckIcon className="size-3" aria-hidden />
                    保存修改
                  </Button>
                </div>
              </div>
            ) : isNoAddition && !rawSummaryText ? (
              <div data-slot="figure-explanation-empty" className="min-h-6" />
            ) : isAnalysisFailed && !isAnalysisBusy && !rawSummaryText ? (
              <div role="alert" data-slot="figure-analysis-error" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-foreground">
                <span>
                  {analysisState === "unconfigured"
                    ? "尚未配置可用的科研模型，暂无法自动生成解读。"
                    : `解读生成失败${material.deepExplanation?.reason ? `（${material.deepExplanation.reason}）` : ""}。`}
                </span>
                <div className="flex items-center gap-1.5">
                  {onReEnrichMaterial ? (
                    <Button type="button" variant="outline" size="xs" data-slot="figure-retry-analysis" onClick={() => void handleReEnrich()}>
                      <RefreshCwIcon className="size-3" aria-hidden />
                      重试
                    </Button>
                  ) : null}
                  {onOpenModelSettings ? (
                    <Button type="button" variant="default" size="xs" data-slot="figure-open-model-settings" onClick={() => { onClose(); onOpenModelSettings() }}>
                      配置模型
                    </Button>
                  ) : null}
                </div>
              </div>
            ) : (
              <>
                {structuredExplanation.coreConclusion ? (
                  <div data-slot="figure-core-conclusion" className="rounded-lg border border-border/60 bg-muted/35 px-3 py-2">
                    <span className="mr-1.5 inline-block rounded bg-primary/10 px-1.5 py-0.5 text-xs font-medium text-foreground">核心结论</span>
                    <span className="text-justify text-sm/6 font-normal text-foreground/90 [text-justify:inter-ideograph]">
                      <GlossaryRichText text={structuredExplanation.coreConclusion} terms={mergedTerms} showUnderlines={showTermUnderlines} onSelectTerm={openTermAtRect} />
                    </span>
                  </div>
                ) : null}

                {rawSummaryText ? (
                  <ol data-slot="figure-explanation-paragraphs" className="flex flex-col gap-2">
                    {structuredExplanation.steps.map((step, pIdx) => (
                      <li key={`exp-p-${pIdx}`} data-slot="figure-explanation-paragraph" className="flex items-start gap-2.5 rounded-lg border border-border/50 bg-background/70 px-3 py-2">
                        <span className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-muted font-mono text-xs font-medium text-muted-foreground tabular-nums">{pIdx + 1}</span>
                        <p className="min-w-0 flex-1 text-justify text-sm/6 font-normal text-foreground/85 [text-justify:inter-ideograph]">
                          <GlossaryRichText text={step} terms={mergedTerms} showUnderlines={showTermUnderlines} onSelectTerm={openTermAtRect} />
                        </p>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <div data-slot="figure-explanation-empty" className="min-h-6 text-xs text-muted-foreground">
                    {isAnalysisBusy ? "正在结合正文引用段落生成解读…" : "尚未生成解读。"}
                    {!isAnalysisBusy && onReEnrichMaterial && (
                      <Button type="button" size="xs" variant="outline" onClick={() => void handleReEnrich()}>生成解读</Button>
                    )}
                  </div>
                )}

                {material.deepExplanation?.keyTakeaways && material.deepExplanation.keyTakeaways.length > 0 ? (
                  <div data-slot="figure-takeaways-section" className="flex flex-col gap-2 border-t border-border/60 pt-3">
                    <span data-slot="figure-takeaways-heading" className="text-xs font-medium text-muted-foreground">{explanationHeadings.takeawaysHeading}</span>
                    <ul className="flex flex-col gap-1.5">
                      {material.deepExplanation.keyTakeaways.map((pt, i) => (
                        <li key={`pt-${i}`} className="flex items-start gap-2 rounded-lg bg-muted/25 px-3 py-1.5 text-justify text-xs/6 font-normal text-foreground/85 [text-justify:inter-ideograph]">
                          <span className="mt-2 size-1.5 shrink-0 rounded-full bg-primary/50" aria-hidden />
                          <span className="min-w-0 flex-1">
                            <GlossaryRichText text={pt} terms={mergedTerms} showUnderlines={showTermUnderlines} onSelectTerm={openTermAtRect} />
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                {metrics.length > 0 ? (
                  <div className="flex flex-col gap-2 border-t border-border/60 pt-3">
                    <span data-slot="figure-metrics-heading" className="text-xs font-medium text-muted-foreground">{explanationHeadings.metricsHeading}</span>
                    <div data-slot="figure-metric-directions" className="flex flex-wrap gap-2">
                      {metrics.map((m, i) => (
                        <span
                          key={`${m.metric}-${i}`}
                          className={cn(
                            "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-normal tabular-nums",
                            m.direction === "higher_better" ? "bg-success/15 text-foreground" : m.direction === "lower_better" ? "bg-info/15 text-foreground" : "bg-secondary text-secondary-foreground"
                          )}
                        >
                          <span className="font-medium">{m.metric} {m.symbol}</span>
                          {m.noteZh ? <span className="text-muted-foreground">· {m.noteZh}</span> : null}
                        </span>
                      ))}
                    </div>
                  </div>
                ) : null}
              </>
            )}

            {material.analysisCandidate ? (
              <div data-slot="figure-analysis-candidate" className="flex flex-col gap-2 rounded-xl border border-primary/40 bg-primary/5 p-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-foreground">
                    新版解析候选对照{material.analysisCandidate.model ? `（${material.analysisCandidate.model}）` : ""}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <Button type="button" variant="default" size="xs" data-slot="figure-candidate-adopt-all" onClick={() => handleAdoptCandidate({ adoptAll: true })}>
                      全量采纳
                    </Button>
                    <Button type="button" variant="ghost" size="xs" data-slot="figure-candidate-dismiss" onClick={() => handleAdoptCandidate({ dismissCandidate: true })}>
                      忽略
                    </Button>
                  </div>
                </div>
                {candidateParagraphs.map((para, pIdx) => (
                  <div key={`cand-p-${pIdx}`} data-slot="figure-candidate-paragraph" className="flex items-start justify-between gap-2 rounded-lg border border-border/60 bg-card px-2.5 py-2">
                    <p className="min-w-0 flex-1 text-xs/relaxed text-foreground/85">{para}</p>
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      data-slot="figure-candidate-adopt-para"
                      data-para-index={pIdx}
                      onClick={() => handleAdoptCandidate({ adoptParagraphIndices: [pIdx] })}
                    >
                      采纳本段
                    </Button>
                  </div>
                ))}
              </div>
            ) : null}

            {sources.length > 0 ? (
              <details data-slot="figure-analysis-sources" className="rounded-lg border border-border/70 bg-muted/20 px-3 py-2 text-xs">
                <summary className="cursor-pointer font-medium text-muted-foreground hover:text-foreground">
                  依据与原文位置（{sources.length}）
                </summary>
                <ul className="mt-2 flex flex-col gap-1.5">
                  {sources.map((src, sIdx) => (
                    <li key={`src-${sIdx}`} data-slot="figure-analysis-source-item" className="flex items-start justify-between gap-2 rounded-md bg-card px-2.5 py-1.5">
                      <div className="min-w-0 flex-1">
                        <span className="font-medium text-foreground">{src.label ?? (src.kind === "caption" ? "图注" : "正文引用")}</span>
                        {typeof src.page === "number" ? <span className="ml-1 text-muted-foreground">P.{src.page}</span> : null}
                        {src.quote ? <p className="mt-0.5 line-clamp-2 text-muted-foreground">{src.quote}</p> : null}
                      </div>
                      <button
                        type="button"
                        data-slot="figure-source-jump"
                        onClick={() => onOpenOrigin(material.id)}
                        className="shrink-0 cursor-pointer text-primary underline-offset-2 hover:underline"
                      >
                        跳转 ↗
                      </button>
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
          </section>

          <FigureQaSection
            draftKey={paperKey}
            qaInsights={qaInsights}
            qaMessages={qaMessages}
            dialogueTurns={activeDialogueTurns}
            currentMaterialId={material.id}
            {...((dialogueActiveModel ?? liveModelMeta.model ?? material.analysisModel)
              ? { activeModel: dialogueActiveModel ?? liveModelMeta.model ?? material.analysisModel }
              : {})}
            fallbackUsed={dialogueFallbackUsed || Boolean(liveModelMeta.fallbackUsed)}
            qaPending={qaPending}
            onSendQuestion={(q) => void handleSendQuestion(q)}
            onDistillQa={handleDistillQa}
          />
        </div>
      </div>

      {wordPopover ? (
        <WordAnchoredTermPopover
          state={wordPopover}
          onAskAiExplain={(raw) => void handleAiExplainTerm(raw)}
          onClose={() => setWordPopover(null)}
        />
      ) : null}

      <TagAssignModal
        open={tagModalMode !== null}
        mode={tagModalMode ?? "favorite"}
        material={material}
        {...(activeTopicTitle ? { topicTitle: activeTopicTitle } : {})}
        onClose={() => setTagModalMode(null)}
        onConfirm={(nextTags) => {
          if (tagModalMode === "favorite") {
            onUpdateMaterial?.(material.id, {
              starred: true,
              manualTags: nextTags,
              ...(activeTopicId ? { topicId: activeTopicId } : {}),
            })
          } else if (tagModalMode === "ppt") {
            onUpdateMaterial?.(material.id, { manualTags: nextTags })
            onAttachToPpt?.(material.id, nextTags)
          }
          setTagModalMode(null)
        }}
      />
    </div>
  )
}

export function ResearchFigureCompareView({
  selected,
  renderPreview,
  onRemove,
  onOpen,
  onClearAll,
  onCompareWithAi,
}: {
  selected: readonly ResearchMaterial[]
  renderPreview: (item: ResearchMaterial) => React.ReactNode
  onRemove: (materialId: string) => void
  onOpen?: (id: string) => void
  onClearAll?: () => void
  onCompareWithAi?: (materials: ResearchMaterial[], prompt: string) => void
}) {
  const [captionLang, setCaptionLang] = React.useState<"zh" | "en">("zh")
  const bilingual = selected.some(item => item.caption.trim() && item.captionZh?.trim() && item.caption.trim() !== item.captionZh.trim())
  const hasChinese = selected.some(item => item.captionZh?.trim())
  const language = bilingual ? captionLang : !hasChinese && selected.some(item => item.caption.trim()) ? "en" : "zh"
  return (
    <div data-slot="figure-compare-view" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-border bg-card px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full bg-primary/15 px-2.5 py-0.5 text-xs font-medium text-foreground tabular-nums">
            已选 {selected.length}/4 幅
          </span>
          <span className="text-xs text-muted-foreground">
            {selected.length >= 2 ? "点击图表查看大图，左右方向键切换" : "选择 2–4 幅图表进行对比"}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label="对比图注语言" className="inline-flex rounded-full border border-border bg-muted p-0.5">
            {(["zh", "en"] as const).map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={language === k}
                disabled={!bilingual}
                data-compare-lang-btn={k}
                onClick={() => setCaptionLang(k)}
                className={cn(
                  "cursor-pointer rounded-full px-2.5 py-0.5 text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-60",
                  language === k ? "bg-card font-medium text-card-foreground shadow-2xs" : "text-muted-foreground hover:text-foreground"
                )}
              >
                {k === "zh" ? (hasChinese ? "中文" : "暂无中文") : "英文"}
              </button>
            ))}
          </div>
          {selected.length > 0 && onClearAll ? (
            <Button type="button" variant="ghost" size="xs" data-slot="figure-compare-clear" onClick={onClearAll}>
              清空已选
            </Button>
          ) : null}
          {selected.length >= 2 && onCompareWithAi ? (
            <Button type="button" variant="default" size="xs" data-slot="figure-compare-ai" onClick={() => onCompareWithAi([...selected], buildCompareAiPrompt(selected))}>
              <SparklesIcon aria-hidden />
              对比找研究空白
            </Button>
          ) : null}
        </div>
      </div>

      {selected.length < 2 ? (
        <div className="rounded-xl border border-dashed border-border bg-muted/20 px-4 py-4 text-center text-xs text-muted-foreground">
          在下方或各扫图视图勾选 2–4 幅图表即可横向对比{selected.length === 1 ? "（已选 1 幅，请再勾选至少 1 幅）" : ""}
        </div>
      ) : null}

      {selected.length > 0 ? (
        <div className="grid grid-cols-1 gap-4 @xl/library:grid-cols-2">
          {selected.map((item) => {
            const dirs = item.deepExplanation?.metricDirections ?? []
            const title = formatMaterialCardTitle(item)
            const source = item.paperTitle && !title.includes(item.paperTitle) ? item.paperTitle : ""
            const reference = [source, item.page ? "P." + item.page : ""].filter(Boolean).join(" · ")
            return (
              <article key={item.id} data-slot="figure-compare-card" className="flex h-full flex-col gap-3 rounded-2xl border border-border bg-card p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <strong className="line-clamp-2 text-sm font-semibold text-foreground" title={title}>{title}</strong>
                    {reference ? (
                      <span className="block text-xs text-muted-foreground tabular-nums">
                        {reference}
                      </span>
                    ) : null}
                  </div>
                  <Button type="button" variant="ghost" size="xs" aria-label={"移出对比：" + formatMaterialCardTitle(item)} onClick={() => onRemove(item.id)}>移出</Button>
                </div>
                <div className="flex h-64 items-center justify-center overflow-hidden rounded-xl border border-border/60 bg-muted/30 p-2">
                  {onOpen ? (
                    <button type="button" className="flex size-full cursor-zoom-in items-center justify-center rounded-lg focus-visible:ring-2 focus-visible:ring-ring"
                      aria-label={"查看详情：" + formatMaterialCardTitle(item)} onClick={() => onOpen(item.id)}>
                      {renderPreview(item)}
                    </button>
                  ) : renderPreview(item)}
                </div>
                {dirs.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {dirs.map((m, i) => (
                      <span
                        key={`${m.metric}-${i}`}
                        className={cn(
                          "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium tabular-nums",
                          m.direction === "higher_better" ? "bg-success/15 text-foreground" : m.direction === "lower_better" ? "bg-info/15 text-foreground" : "bg-secondary text-secondary-foreground"
                        )}
                      >
                        {m.metric} {m.symbol}
                      </span>
                    ))}
                  </div>
                ) : null}
                <p className="text-sm/relaxed font-normal text-foreground/85">
                  {language === "zh" ? (item.captionZh?.trim() || item.caption.trim() || "暂无图注") : (item.caption.trim() || item.captionZh?.trim() || "暂无图注")}
                </p>
                {item.deepExplanation?.summaryZh && !item.deepExplanation.summaryZh.includes("PREVIEW_NOT_ANALYZED") ? (
                  <p className="mt-auto rounded-lg bg-muted/35 px-3 py-2 text-xs/relaxed text-foreground">
                    {item.deepExplanation.summaryZh}
                  </p>
                ) : null}
              </article>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}
