import type {
  BridgeInstitutionStatusResponse,
  ExperimentV2CompareQuery,
  ExperimentV2CompareResult,
  ExperimentV2MethodRecipe,
} from '@werden-science/dsh-contracts'
import type {
  ResearchCustomPurposeTagRecord,
  ResearchFigurePurposeL1,
  ResearchGlossaryTerm,
  ResearchLegacyUpgradeStatus,
  ResearchMaterial,
  ResearchPaperFigureDialogueTurn,
} from './registry/blocks/agent-ui/research-workbench/research-types.ts'

export async function request<T>(
  route: string,
  body?: unknown,
  signal?: AbortSignal,
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
): Promise<T> {
  const verb = method ?? (body === undefined ? 'GET' : 'POST')
  const hasBody = body !== undefined && verb !== 'GET'
  const response = await fetch(`/werden/api/${route}`, {
    credentials: 'same-origin',
    method: verb,
    headers: { Accept: 'application/json', ...(hasBody ? { 'Content-Type': 'application/json' } : {}) },
    ...(hasBody ? { body: JSON.stringify(body) } : {}),
    ...(signal ? { signal } : {}),
  })
  if (!response.ok) {
    const detail = (await response.json().catch(() => null)) as { message?: string; code?: string } | null
    throw Object.assign(new Error(`${detail?.message ?? '科研服务不可用'}（${detail?.code ?? response.status}）`), {
      code: detail?.code,
      status: response.status,
    })
  }
  return (await response.json()) as T
}

// A campus SSO round trip may outlive an HTTP request. The host owns the
// browser until completion or an explicit institutions/login/cancel request.
export async function loginInstitution(target: { method: string; schoolId?: string; entryUrl?: string }, signal?: AbortSignal) {
  const deadline = AbortSignal.timeout(660_000)
  const watch = signal ? AbortSignal.any([signal, deadline]) : deadline
  const route = 'institutions/status?' + new URLSearchParams(target)
  const result = await request<BridgeInstitutionStatusResponse>('institutions/login', { ...target, wait: false, maxWaitSeconds: 600 }, watch)
  return watchInstitution(result, route, watch)
}

export async function watchInstitution(result: BridgeInstitutionStatusResponse, route: string, watch: AbortSignal) {
  let failures = 0
  while (['launching', 'waiting_user', 'verifying'].includes(result.session?.loginState)) {
    await new Promise(resolve => setTimeout(resolve, 1500))
    watch.throwIfAborted()
    try {
      result = await request<BridgeInstitutionStatusResponse>(route, undefined, watch)
      failures = 0
    } catch (error) {
      watch.throwIfAborted()
      const status = (error as { status?: number }).status
      if ((status && status < 500) || ++failures >= 3) throw error
    }
  }
  return result
}

export interface GlossaryDefineHttpResult {
  readonly term: ResearchGlossaryTerm | null
  readonly cached: boolean
  readonly degraded: boolean
  readonly reason: string
  readonly message?: string | undefined
  readonly activeModel?: string | undefined
  readonly fallbackUsed?: boolean | undefined
}

export interface PaperDialogueHttpRecord {
  readonly paperId: string
  readonly turns: ResearchPaperFigureDialogueTurn[]
  readonly updatedAt: number
}

export interface PaperDialoguePostHttpResult {
  readonly dialogue: PaperDialogueHttpRecord
  readonly answer: string
  readonly degraded: boolean
  readonly reason: string
  readonly activeModel?: string | undefined
  readonly fallbackUsed?: boolean | undefined
  readonly speculative?: boolean | undefined
}

export interface MaterialAnalysisHistoryItem {
  readonly historyId: string
  readonly materialId: string
  readonly reason: 'manual_edit' | 'reparse_archive' | 'candidate_adopt' | 'auto_analysis'
  readonly previousExplanation?: ResearchMaterial['deepExplanation'] | undefined
  readonly previousSummaryTitleZh?: string | undefined
  readonly previousPurposePrimary?: ResearchMaterial['purposePrimary'] | undefined
  readonly model?: string | undefined
  readonly createdAt: number
}

export interface CandidateAdoptHttpPayload {
  readonly adoptAll?: boolean | undefined
  readonly adoptSummary?: boolean | undefined
  readonly adoptParagraphIndices?: readonly number[] | undefined
  readonly adoptTakeaways?: boolean | undefined
  readonly adoptMetrics?: boolean | undefined
  readonly adoptTitle?: boolean | undefined
  readonly adoptPurpose?: boolean | undefined
  readonly dismissCandidate?: boolean | undefined
}

export function listPurposeTags(l1?: ResearchFigurePurposeL1, signal?: AbortSignal) {
  const qs = l1 ? `?l1=${encodeURIComponent(l1)}` : ''
  return request<{ groups: unknown[]; customTags: ResearchCustomPurposeTagRecord[] }>(
    `materials/purpose-tags${qs}`,
    undefined,
    signal,
    'GET',
  )
}

export function createCustomPurposeTag(l1: ResearchFigurePurposeL1, l2: string, signal?: AbortSignal) {
  return request<{ tag: ResearchCustomPurposeTagRecord }>('materials/purpose-tags', { l1, l2 }, signal, 'POST')
}

export function deleteCustomPurposeTag(tagId: string, signal?: AbortSignal) {
  return request<{ deleted: boolean; tagId: string }>(
    `materials/purpose-tags/${encodeURIComponent(tagId)}`,
    undefined,
    signal,
    'DELETE',
  )
}

export function patchMaterialV3(materialId: string, patch: Record<string, unknown>, signal?: AbortSignal) {
  return request<ResearchMaterial & { materialId?: string }>(
    `materials/${encodeURIComponent(materialId)}`,
    patch,
    signal,
    'PATCH',
  )
}

export function adoptMaterialCandidate(
  materialId: string,
  selection: CandidateAdoptHttpPayload,
  signal?: AbortSignal,
) {
  return request<ResearchMaterial & { materialId?: string }>(
    `materials/${encodeURIComponent(materialId)}/candidate/adopt`,
    selection,
    signal,
    'POST',
  )
}

export function fetchMaterialAnalysisHistory(materialId: string, limit = 20, signal?: AbortSignal) {
  return request<{ materialId: string; history: MaterialAnalysisHistoryItem[] }>(
    `materials/${encodeURIComponent(materialId)}/history?limit=${encodeURIComponent(String(limit))}`,
    undefined,
    signal,
    'GET',
  )
}

export function defineGlossaryTerm(term: string, materialId?: string, signal?: AbortSignal) {
  return request<GlossaryDefineHttpResult>(
    'materials/glossary/define',
    { term, ...(materialId ? { materialId } : {}) },
    signal,
    'POST',
  )
}

export function resolveGlossaryTerm(term: string, materialId?: string, signal?: AbortSignal) {
  return request<GlossaryDefineHttpResult>(
    'glossary/resolve',
    { term, ...(materialId ? { materialId } : {}) },
    signal,
    'POST',
  )
}

export function fetchPaperDialogue(paperId: string, signal?: AbortSignal) {
  return request<PaperDialogueHttpRecord>(
    `materials/papers/${encodeURIComponent(paperId)}/dialogue`,
    undefined,
    signal,
    'GET',
  )
}

export function postPaperDialogue(
  paperId: string,
  payload: { question: string; materialId?: string | undefined; figureLabel?: string | undefined },
  signal?: AbortSignal,
) {
  return request<PaperDialoguePostHttpResult>(
    `materials/papers/${encodeURIComponent(paperId)}/dialogue`,
    payload,
    signal,
    'POST',
  )
}

export function clearPaperDialogue(paperId: string, signal?: AbortSignal) {
  return request<{ cleared: boolean; paperId: string }>(
    `materials/papers/${encodeURIComponent(paperId)}/dialogue`,
    undefined,
    signal,
    'DELETE',
  )
}

export function fetchMaterialUpgradeStatus(signal?: AbortSignal) {
  return request<ResearchLegacyUpgradeStatus>('materials/upgrade-status', undefined, signal, 'GET')
}

export function triggerLegacyUpgrade(paperIds?: readonly string[], signal?: AbortSignal) {
  return request<{ queuedCount: number; paperIds: string[]; preserveManualLocks: boolean; jobId?: string }>(
    'materials/upgrade-legacy',
    paperIds && paperIds.length > 0 ? { paperIds } : {},
    signal,
    'POST',
  )
}

export function compareExperimentsV2(query: ExperimentV2CompareQuery, signal?: AbortSignal) {
  return request<ExperimentV2CompareResult>('experiments/v2/compare', query, signal, 'POST')
}

export function fetchExperimentV2Methods(paperId?: string, signal?: AbortSignal) {
  const qs = paperId ? `?paperId=${encodeURIComponent(paperId)}` : ''
  return request<{ methods: ExperimentV2MethodRecipe[]; recipes?: ExperimentV2MethodRecipe[] }>(
    `experiments/v2/methods${qs}`,
    undefined,
    signal,
    'GET',
  )
}

export function fetchExperimentV2MigrationStatus(signal?: AbortSignal) {
  return request<{
    legacyEntryCount: number
    legacyPendingPaperIds: string[]
    v2ReadyPaperIds: string[]
  }>('experiments/v2/migration-status', undefined, signal, 'GET')
}
