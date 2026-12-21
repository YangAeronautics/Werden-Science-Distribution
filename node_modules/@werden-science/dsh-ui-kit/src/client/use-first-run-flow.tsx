import * as React from 'react'
import type {
  BridgeFirstRunRecord,
  FolderPick,
  IntakeResult,
  BridgeFirstRunStage,
  BridgeFirstRunSummary,
  BridgeInstitutionSchoolsResponse,
  BridgeRuntimeBootstrapStatus,
  BridgeRuntimeItemId,
  BridgeToolProbeResult,
} from '@werden-science/dsh-contracts'
import { MINERU_OFFICIAL_API_KEY_URL } from '@werden-science/dsh-contracts'
import { loginInstitution, request } from './hub-http.ts'
import {
  composerProvidersFromCatalog,
  encodeModelKey,
  resolveSelectionForModelKey,
  resolveSelectionWithEffort,
  type BridgeModelCatalog,
  type BridgeModelSelection,
} from './agent-options.ts'
import { ComposerModelPicker } from './registry/blocks/agent-ui/composer-panel.tsx'
import { PROFILE_CARDS } from './registry/blocks/agent-ui/research-workbench/research-first-run-flow.tsx'
import type {
  BackgroundSetupTask,
  FirstRunSourceRef,
  FirstRunTopicDraft,
  InstitutionActionResult,
  InstitutionLoginPayload,
  InstitutionSchoolOption,
  OnboardingStageId,
  ToolProbePayload,
} from './registry/blocks/agent-ui/research-workbench/research-first-run-data.ts'
import type {
  ProfileAssistInput,
  ProfileAssistResult,
  ProfileExtras,
  ResearchFirstRun,
  ResearchProfileAnswers,
  SetupModelPick,
} from './registry/blocks/agent-ui/research-workbench/research-types.ts'

export interface UseFirstRunFlowOptions {
  readonly enabled: boolean
  readonly topicsCount: number
  readonly snapshotFirstRun?: BridgeFirstRunSummary | undefined
  readonly modelCatalog: BridgeModelCatalog | null
  readonly loadingModels: boolean
  readonly modelCatalogError: string | null
  readonly onReloadModels: () => Promise<void> | void
  readonly onSaveDefaultModel: (selection: BridgeModelSelection, signal: AbortSignal) => Promise<unknown>
  readonly runtimeBootstrap: {
    readonly status: BridgeRuntimeBootstrapStatus | null
    readonly trigger: (autoDownload?: boolean, only?: readonly BridgeRuntimeItemId[]) => Promise<void>
  }
  readonly downloadProgress?: { readonly name: string; readonly bytes: number; readonly total: number } | undefined
  readonly onRefreshWorkspace: () => Promise<void> | void
  readonly onTopicCreated: (topicId: string, sessionId?: string) => Promise<void> | void
}

const PROFILE_CARD_TAGS: ReadonlyMap<string, ReadonlySet<string>> = new Map(
  PROFILE_CARDS.map(card => [card.id, new Set<string>(card.tags)]),
)

export function serializeProfileAnswers(answers: ResearchProfileAnswers): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [key, val] of Object.entries(answers ?? {})) {
    if (!val || typeof val !== 'object') continue
    const selected = Array.isArray(val.selected) ? val.selected.map(s => s.trim()).filter(Boolean) : []
    const lines = Array.isArray(val.lines) ? val.lines.map(s => s.trim()).filter(Boolean) : []
    const merged = [...new Set([...selected, ...lines])].join('\n')
    if (merged) out[key] = merged
  }
  return out
}

export function deserializeProfileAnswers(raw: unknown): ResearchProfileAnswers {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out: ResearchProfileAnswers = {}
  for (const [key, val] of Object.entries(raw)) {
    const knownTags = PROFILE_CARD_TAGS.get(key)
    if (typeof val === 'string') {
      const parts = val.split(/\r?\n/).map(s => s.trim()).filter(Boolean)
      const selected: string[] = []
      const lines: string[] = []
      for (const part of parts) {
        if (knownTags?.has(part)) {
          if (!selected.includes(part)) selected.push(part)
        } else {
          lines.push(part)
        }
      }
      if (selected.length > 0 || lines.length > 0) out[key] = { selected, lines }
    } else if (val && typeof val === 'object' && !Array.isArray(val)) {
      const obj = val as { selected?: unknown; lines?: unknown }
      const selected = Array.isArray(obj.selected) ? obj.selected.filter((s): s is string => typeof s === 'string') : []
      const lines = Array.isArray(obj.lines) ? obj.lines.filter((s): s is string => typeof s === 'string') : []
      if (selected.length > 0 || lines.length > 0) out[key] = { selected, lines }
    }
  }
  return out
}

export function serializeProfileExtras(extras?: ProfileExtras): {
  summary?: string
  followups?: Record<string, string>
} {
  if (!extras) return {}
  const out: { summary?: string; followups?: Record<string, string> } = {}
  if (typeof extras.summary === 'string' && extras.summary.trim()) {
    out.summary = extras.summary.trim()
  }
  if (Array.isArray(extras.followups)) {
    const map: Record<string, string> = {}
    for (const item of extras.followups) {
      const q = typeof item?.question === 'string' ? item.question.trim() : ''
      const a = typeof item?.answer === 'string' ? item.answer.trim() : ''
      if (q && a) map[q] = a
    }
    if (Object.keys(map).length > 0) out.followups = map
  }
  return out
}

export function deserializeProfileExtras(raw: unknown): ProfileExtras {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const obj = raw as { summary?: unknown; followups?: unknown }
  const out: ProfileExtras = {}
  if (typeof obj.summary === 'string' && obj.summary.trim()) {
    out.summary = obj.summary
  }
  if (Array.isArray(obj.followups)) {
    const list = obj.followups.filter(
      (f): f is { question: string; answer: string } =>
        Boolean(f && typeof f === 'object' && typeof (f as { question?: unknown }).question === 'string' && typeof (f as { answer?: unknown }).answer === 'string'),
    )
    if (list.length > 0) out.followups = list
  } else if (obj.followups && typeof obj.followups === 'object') {
    const list = Object.entries(obj.followups)
      .filter((entry): entry is [string, string] => typeof entry[1] === 'string')
      .map(([question, answer]) => ({ question, answer }))
    if (list.length > 0) out.followups = list
  }
  return out
}

function mapRuntimeItemToSetupId(id: BridgeRuntimeItemId): string {
  if (id === 'python') return 'pdf-ocr'
  if (id === 'digup') return 'retrieval'
  if (id === 'tavotto') return 'figure-studio'
  if (id === 'lean') return 'domain-tools'
  if (id === 'institution') return 'scansci'
  return 'external-agents'
}

const SSH_HOST_ALIAS_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/

function humanizeMineruReason(reason?: string, detail?: string): string {
  if (detail && !/^[A-Z0-9_]+$/.test(detail.trim())) return detail
  if (reason === 'MINERU_AUTH' || reason === 'MINERU_CREDENTIAL_INVALID') {
    return 'MinerU API Token 无效或已过期（未保存），请核对密钥后重试。'
  }
  if (reason === 'MINERU_QUOTA') {
    return 'MinerU 账号额度不足，请充值或更换有效 Token 后重试。'
  }
  if (reason === 'MINERU_TIMEOUT' || reason === 'MINERU_NETWORK') {
    return '连接 MinerU 云端超时或网络不可达，请检查网络代理后重试。'
  }
  return detail || reason || 'MinerU 云端验证未通过，请检查 Token 有效性与额度。'
}

function humanizeFirstRunError(err: unknown, fallback: string): string {
  if (err instanceof Error) {
    const msg = err.message.trim()
    if (msg && !/^HTTP\s+\d+$/i.test(msg)) return msg
  }
  return fallback
}

export function useFirstRunFlow(options: UseFirstRunFlowOptions) {
  const {
    enabled,
    topicsCount,
    snapshotFirstRun,
    modelCatalog,
    loadingModels,
    modelCatalogError,
    onReloadModels,
    onSaveDefaultModel,
    runtimeBootstrap,
    downloadProgress,
    onRefreshWorkspace,
    onTopicCreated,
  } = options

  const [record, setRecord] = React.useState<BridgeFirstRunRecord | null>(null)
  const [loaded, setLoaded] = React.useState(false)
  const [manualOpen, setManualOpen] = React.useState<boolean | null>(null)
  const intakeDraftIdRef = React.useRef<string | null>(null)
  const intakeRevisionRef = React.useRef<number>(1)
  const commitRef = React.useRef<{ selection: string; requestId: string } | null>(null)
  const [topicError, setTopicError] = React.useState('')
  const creationFailed = React.useRef(false)

  React.useEffect(() => {
    if (!enabled) {
      setLoaded(false)
      return
    }
    const ac = new AbortController()
    void request<{ state: BridgeFirstRunRecord }>('first-run', undefined, ac.signal)
      .then((res) => {
        if (!ac.signal.aborted && res?.state) {
          setRecord(res.state)
          setLoaded(true)
        }
      })
      .catch(() => {
        if (!ac.signal.aborted) setLoaded(true)
      })
    return () => ac.abort()
  }, [enabled])

  const summary = record ?? snapshotFirstRun
  const autoOpen = Boolean(enabled && loaded && summary && !summary.completed && !summary.deferred && topicsCount === 0)
  const open = manualOpen !== null ? manualOpen : autoOpen

  const openFirstRun = React.useCallback(() => setManualOpen(true), [])
  const closeFirstRun = React.useCallback(() => setManualOpen(false), [])

  const onStageChange = React.useCallback(
    (stage: OnboardingStageId) => {
      if (!enabled) return
      void request<{ state: BridgeFirstRunRecord }>(
        'first-run',
        { lastStage: stage as BridgeFirstRunStage },
        undefined,
        'PUT',
      )
        .then((res) => {
          if (res?.state) setRecord(res.state)
        })
        .catch(() => undefined)
    },
    [enabled],
  )

  const onDefer = React.useCallback(() => {
    setManualOpen(false)
    if (!enabled) return
    void request<{ state: BridgeFirstRunRecord }>('first-run', { deferred: true }, undefined, 'PUT')
      .then((res) => {
        if (res?.state) setRecord(res.state)
      })
      .catch(() => undefined)
  }, [enabled])

  const backgroundTasks = React.useMemo<readonly BackgroundSetupTask[]>(() => {
    const tasks: BackgroundSetupTask[] = []
    for (const item of runtimeBootstrap.status?.items ?? []) {
      if (item.state === 'downloading' || item.state === 'scanning') {
        tasks.push({
          id: `rt-${item.id}`,
          itemId: mapRuntimeItemToSetupId(item.id),
          label: item.label,
          progress: item.state === 'scanning' ? 20 : 55,
          status: 'running',
          detail: item.summary,
        })
      }
    }
    if (downloadProgress && downloadProgress.total > 0) {
      const pct = Math.min(100, Math.round((downloadProgress.bytes / downloadProgress.total) * 100))
      const existingIdx = tasks.findIndex((t) => t.itemId === 'retrieval')
      const entry: BackgroundSetupTask = {
        id: 'digup-download',
        itemId: 'retrieval',
        label: `DigUp · ${downloadProgress.name}`,
        progress: pct,
        status: pct >= 100 ? 'done' : 'running',
        detail: `${Math.round(downloadProgress.bytes / 1048576)} / ${Math.round(downloadProgress.total / 1048576)} MB`,
      }
      if (existingIdx >= 0) tasks[existingIdx] = entry
      else tasks.push(entry)
    }
    return tasks
  }, [runtimeBootstrap.status, downloadProgress])

  const setup = React.useMemo<ResearchFirstRun>(() => {
    const providers = composerProvidersFromCatalog(modelCatalog)
    const modelOptions = providers.flatMap((group) =>
      group.models.map((m) => ({ id: m.id, label: `${group.name} · ${m.name}` })),
    )
    const currentKey = modelCatalog?.default ? encodeModelKey(modelCatalog.default) : ''
    const currentEffort = modelCatalog?.default?.reasoningEffort
    const modelState: ResearchFirstRun['model']['state'] = loadingModels
      ? 'loading'
      : modelCatalogError
        ? 'failed'
        : modelOptions.length > 0
          ? 'available'
          : 'missing'

    return {
      answers: deserializeProfileAnswers(record?.draftAnswers),
      extras: deserializeProfileExtras(record?.draftExtras),
      settings: [],
      model: {
        state: modelState,
        options: modelOptions,
        current: currentKey,
        ...(currentEffort ? { effort: currentEffort } : {}),
        ...(modelCatalogError ? { error: modelCatalogError } : {}),
        onRetry: () => {
          void onReloadModels()
        },
        renderPicker: (pick: SetupModelPick, onChange: (next: SetupModelPick) => void) => (
          <ComposerModelPicker
            providers={providers}
            modelId={pick.key || currentKey || modelOptions[0]?.id || ''}
            {...(pick.effort ? { reasoningEffort: pick.effort } : {})}
            onModelChange={(nextKey) => {
              const resolved = resolveSelectionForModelKey(modelCatalog, nextKey, modelCatalog?.default)
              onChange({ key: nextKey, ...(resolved?.reasoningEffort ? { effort: resolved.reasoningEffort } : {}) })
            }}
            onReasoningEffortChange={(effort) => {
              onChange({ key: pick.key || currentKey, effort })
            }}
          />
        ),
        onSave: async (key: string, effort?: string) => {
          const base = resolveSelectionForModelKey(modelCatalog, key, modelCatalog?.default)
          if (!base) return
          const selection = effort ? resolveSelectionWithEffort(modelCatalog, base, effort) : base
          if (!selection) return
          await onSaveDefaultModel(selection, new AbortController().signal)
        },
      },
      onDraft: async (answers, nextStep, extras) => {
        if (!enabled) return
        const res = await request<{ state: BridgeFirstRunRecord }>(
          'first-run/profile/draft',
          {
            answers: serializeProfileAnswers(answers),
            nextStep,
            extras: serializeProfileExtras(extras),
          },
          undefined,
          'PUT',
        )
        if (res?.state) setRecord(res.state)
      },
      onConfirm: async (answers, extras) => {
        if (!enabled) return
        const res = await request<{ state: BridgeFirstRunRecord }>(
          'first-run/profile/confirm',
          {
            answers: serializeProfileAnswers(answers),
            extras: serializeProfileExtras(extras),
          },
          undefined,
          'POST',
        )
        if (res?.state) setRecord(res.state)
      },
      onSkipProfile: async () => {
        if (!enabled) return {}
        const res = await request<{ answers: unknown; state: BridgeFirstRunRecord }>(
          'first-run/profile/skip',
          {},
          undefined,
          'POST',
        )
        if (res?.state) setRecord(res.state)
        return deserializeProfileAnswers(res?.answers)
      },
      onAssist: async (input: ProfileAssistInput, pick: SetupModelPick, signal: AbortSignal) => {
        return request<ProfileAssistResult>('first-run/profile/assist', { input, pick }, signal, 'POST')
      },
      onFinish: async () => {
        // The registry wizard calls onFinish immediately after the creation callback.
        if (creationFailed.current) return
        setManualOpen(false)
        if (!enabled) return
        const res = await request<{ state: BridgeFirstRunRecord }>(
          'first-run',
          { completed: true, lastStage: 'topic' },
          undefined,
          'PUT',
        )
        if (res?.state) setRecord(res.state)
      },
    }
  }, [
    enabled,
    record,
    modelCatalog,
    loadingModels,
    modelCatalogError,
    onReloadModels,
    onSaveDefaultModel,
  ])

  const onSaveStrategy = React.useCallback(
    async (itemId: string, optionId: string, secretOrPath?: string) => {
      if (!enabled) return
      if (itemId === 'parse') {
        if (optionId === 'local-text') {
          await request('settings/engines', { mineruChannel: 'text-only' }, undefined, 'PUT')
          await onRefreshWorkspace()
          return
        }
        if (optionId === 'mineru-cloud') {
          const trimmedKey = secretOrPath?.trim()
          if (trimmedKey) {
            let previouslyConfigured = false
            try {
              const before = await request<{ mineruApiKey?: { configured?: boolean } }>('settings/engines')
              previouslyConfigured = Boolean(before?.mineruApiKey?.configured)
            } catch {
              previouslyConfigured = false
            }
            await request('settings/engines', { mineruApiKey: trimmedKey }, undefined, 'PUT')
            let test: { verified?: boolean; reason?: string; detail?: string } | undefined
            try {
              test = await request<{ verified?: boolean; reason?: string; detail?: string }>(
                'settings/mineru/test',
                {},
                undefined,
                'POST',
              )
            } catch (err) {
              if (!previouslyConfigured) {
                await request('settings/engines', { mineruApiKey: null }, undefined, 'PUT').catch(() => undefined)
              }
              throw new Error(humanizeFirstRunError(err, 'MinerU 云端验证失败，请稍后重试。'))
            }
            if (test && test.verified === false) {
              if (!previouslyConfigured) {
                await request('settings/engines', { mineruApiKey: null }, undefined, 'PUT').catch(() => undefined)
              }
              throw new Error(humanizeMineruReason(test.reason, test.detail))
            }
            await request('settings/engines', { mineruChannel: 'cloud' }, undefined, 'PUT')
            await onRefreshWorkspace()
          }
        }
      }
    },
    [enabled, onRefreshWorkspace],
  )

  const onStartBackgroundTask = React.useCallback(
    (itemId: string, optionId?: string) => {
      if (!enabled) return
      if (itemId === 'retrieval') {
        const body = optionId === 'digup-text' ? { source: 'mirror', package: 'text' } : { source: 'mirror' }
        void request('models/digup/download', body, undefined, 'POST').catch(() => undefined)
        return
      }
      if (itemId === 'pdf-ocr') {
        void runtimeBootstrap.trigger(true, ['python'])
        return
      }
      if (itemId === 'figure-studio') {
        void runtimeBootstrap.trigger(true, ['tavotto'])
        return
      }
      if (itemId === 'domain-tools') {
        void runtimeBootstrap.trigger(true, ['lean'])
      }
    },
    [enabled, runtimeBootstrap],
  )

  const onProbeTool = React.useCallback(
    async (
      itemId: string,
      payload?: ToolProbePayload,
    ): Promise<{ ready: boolean; detail: string; fingerprint?: string }> => {
      if (!enabled) return { ready: true, detail: '演示模式已就绪' }
      try {
        if (itemId === 'vision') {
          if (payload?.path) {
            await request('settings/engines', { visionEndpoint: payload.path }, undefined, 'PUT')
          }
          if (payload?.secret) {
            await request('settings/engines', { visionApiKey: payload.secret }, undefined, 'PUT')
          }
          const res = await request<BridgeToolProbeResult>(
            'settings/vision/test',
            { endpoint: payload?.path, apiKey: payload?.secret },
            undefined,
            'POST',
          )
          return { ready: res.ready, detail: res.detail }
        }
        if (itemId === 'pdf-ocr') {
          const res = await request<BridgeToolProbeResult>(
            'settings/python/probe',
            { pythonCommand: payload?.path },
            undefined,
            'POST',
          )
          return { ready: res.ready, detail: res.detail }
        }
        if (itemId === 'figure-studio') {
          if (payload?.path) {
            await request('settings/engines', { tavottoCommand: payload.path }, undefined, 'PUT')
          }
          const status = await request<{ available?: boolean; detail?: string; version?: string }>(
            'figure-studio/status',
            undefined,
          )
          const ready = Boolean(status?.available)
          return {
            ready,
            detail: ready ? `Tavotto 就绪${status.version ? ` (${status.version})` : ''}` : status?.detail || 'Tavotto 尚未安装，可点击后台部署。',
          }
        }
        if (itemId === 'compute-ssh') {
          const hostAlias = payload?.path?.trim()
          if (!hostAlias) return { ready: false, detail: '请先填写 ~/.ssh/config 中定义的主机别名（例如 lab-gpu）。' }
          if (!SSH_HOST_ALIAS_RE.test(hostAlias)) {
            return {
              ready: false,
              detail: '主机别名请填写 ~/.ssh/config 中的 Host 名称（仅支持字母、数字、点、横线或下划线，不支持 user@host 或空格）。',
            }
          }
          const remoteBaseDir = payload?.extra?.trim() || '/tmp/werden-runs'
          if (!remoteBaseDir.startsWith('/')) {
            return {
              ready: false,
              detail: '远程工作目录必须是以 / 开头的绝对路径（例如 /tmp/werden-runs 或 /data/werden-runs）。',
            }
          }
          await request(
            'compute-targets',
            {
              id: 'default-ssh',
              label: hostAlias,
              kind: 'ssh',
              hostAlias,
              remoteBaseDir,
              policy: {
                maxGpus: 1,
                maxWalltimeMinutes: 120,
                allowedWorkDirs: [remoteBaseDir],
              },
            },
            undefined,
            'POST',
          )
          const pf = await request<{
            reachable?: boolean
            hostname?: string
            gpus?: Array<{ name?: string }>
            error?: string
          }>('compute-targets/default-ssh/preflight', {}, undefined, 'POST')
          if (pf?.reachable) {
            const gpuHint = pf.gpus?.length ? ` · ${pf.gpus.length} GPU` : ''
            return {
              ready: true,
              detail: 'SSH 已连通并保存',
              fingerprint: `${pf.hostname || hostAlias}${gpuHint}`,
            }
          }
          return { ready: false, detail: pf?.error || `无法通过免密 SSH 连通 ${hostAlias}。` }
        }
        if (itemId === 'domain-tools') {
          const res = await request<BridgeToolProbeResult>(
            'settings/math/probe',
            { leanCommand: payload?.path, lakeProjectDir: payload?.extra },
            undefined,
            'POST',
          )
          return { ready: res.ready, detail: res.detail }
        }
        if (itemId === 'external-agents') {
          const res = await request<{
            runtimes?: Array<{ id: string; available: boolean; reason?: string }>
          }>('runtimes/probe', {}, undefined, 'POST')
          const externals = (res?.runtimes ?? []).filter((r) => r.id !== 'dsh-native')
          const readyList = externals.filter((r) => r.available).map((r) => r.id)
          if (readyList.length > 0) {
            return { ready: true, detail: '外部 Agent CLI 已检测就绪', fingerprint: readyList.join(' · ') }
          }
          const reasons = externals.map((r) => `${r.id}: ${r.reason || '未就绪'}`).join('；')
          return { ready: false, detail: reasons || '未检测到已登录的外部 CLI，可直接复制上方 MCP 命令挂载或跳过。' }
        }
        return { ready: false, detail: `未识别的探测项：${itemId}` }
      } catch (err) {
        return {
          ready: false,
          detail: humanizeFirstRunError(err, '环境探测或保存失败，请检查填写内容后重试。'),
        }
      }
    },
    [enabled],
  )

  const onSearchSchools = React.useCallback(
    async (query: string): Promise<readonly InstitutionSchoolOption[]> => {
      if (!enabled) return []
      const res = await request<BridgeInstitutionSchoolsResponse>(
        `institutions/schools?q=${encodeURIComponent(query)}&offset=0`,
      )
      return res?.schools ?? []
    },
    [enabled],
  )

  const onStartInstitutionLogin = React.useCallback(
    async (payload: InstitutionLoginPayload): Promise<InstitutionActionResult> => {
      if (!enabled) return { ok: true, authenticated: true, detail: '演示登录成功' }
      const instMethod = payload.method === 'oa' ? 'carsi' : payload.method
      let wasInteractiveAllowed = false
      try {
        const prevPrefs = await request<{ institutionAllowInteractive?: boolean }>('preferences')
        wasInteractiveAllowed = Boolean(prevPrefs?.institutionAllowInteractive)
      } catch {
        wasInteractiveAllowed = false
      }
      try {
        await request(
          'preferences',
          {
            institutionAllowInteractive: true,
            institutionMethod: instMethod,
            ...(payload.schoolId ? { institutionSchoolId: payload.schoolId } : {}),
            ...(instMethod === 'ezproxy' && payload.entryUrl ? { institutionEntry: payload.entryUrl } : {}),
          },
          undefined,
          'PUT',
        )
        const res = await loginInstitution({
          method: instMethod,
          ...(payload.schoolId ? { schoolId: payload.schoolId } : {}),
          ...(instMethod === 'ezproxy' && payload.entryUrl ? { entryUrl: payload.entryUrl } : {}),
        })
        const ok = res.session?.loginState === 'authenticated' && res.session.authenticated
        if (!ok && !wasInteractiveAllowed) {
          await request('preferences', { institutionAllowInteractive: false }, undefined, 'PUT').catch(() => undefined)
        }
        void runtimeBootstrap.trigger(false, ['institution'])
        const fp = [res?.session?.schoolId || payload.schoolId || instMethod, res?.session?.detectedBrowser]
          .filter(Boolean)
          .join(' · ')
        return {
          ok,
          authenticated: ok,
          detail: ok
            ? '机构登录态已保存至本机'
            : res?.session?.lastErrorSummary || res?.reason || '机构登录未完成或已取消',
          ...(fp ? { fingerprint: fp } : {}),
        }
      } catch (err) {
        return {
          ok: false,
          authenticated: false,
          detail: humanizeFirstRunError(err, '启动机构浏览器登录失败，请检查本机浏览器与网络状态。'),
        }
      }
    },
    [enabled, runtimeBootstrap],
  )

  const onCancelInstitutionLogin = React.useCallback(async () => {
    if (!enabled) return
    await request('institutions/login/cancel', {}, undefined, 'POST').catch(() => undefined)
  }, [enabled])

  const onProbeInstitution = React.useCallback(
    async (payload: InstitutionLoginPayload): Promise<InstitutionActionResult> => {
      if (!enabled) return { ok: true, detail: '演示通路畅通' }
      if (payload.method === 'oa' && payload.entryUrl?.includes('@')) {
        await request('preferences', { scholarMailto: payload.entryUrl.trim() }, undefined, 'PUT')
      } else if (payload.method !== 'oa') {
        await request(
          'preferences',
          {
            institutionMethod: payload.method,
            ...(payload.schoolId ? { institutionSchoolId: payload.schoolId } : {}),
            ...(payload.method === 'ezproxy' && payload.entryUrl ? { institutionEntry: payload.entryUrl } : {}),
          },
          undefined,
          'PUT',
        )
      }
      const instMethod = payload.method === 'oa' ? 'carsi' : payload.method
      const res = await request<{
        available?: boolean
        degraded?: boolean
        reason?: string
        sessionAuthenticated?: boolean
        channels?: Array<{ id: string; category: string; status: string; summary?: string }>
      }>(
        'institutions/probe',
        {
          method: instMethod,
          ...(payload.schoolId ? { schoolId: payload.schoolId } : {}),
          ...(instMethod === 'ezproxy' && payload.entryUrl ? { entryUrl: payload.entryUrl } : {}),
        },
        undefined,
        'POST',
      )
      const channels = res?.channels ?? []
      const oaReady = channels.filter((c) => c.category === 'oa' && c.status === 'ready').length
      const oaTotal = channels.filter((c) => c.category === 'oa').length
      const instChannel = channels.find((c) => c.id === 'institutional')
      const ok =
        payload.method === 'oa'
          ? Boolean(res?.available && oaReady > 0)
          : Boolean(res?.available && (res?.sessionAuthenticated || instChannel?.status === 'ready'))
      const fpParts = [
        payload.method === 'oa' ? '开放获取' : payload.schoolId || instMethod,
        oaTotal > 0 ? `OA ${oaReady}/${oaTotal} 畅通` : '',
      ].filter(Boolean)
      return {
        ok,
        detail: ok
          ? payload.method === 'oa'
            ? '开放获取通道检测畅通'
            : '机构通道畅通 · 登录态有效'
          : instChannel?.summary || res?.reason || '机构通道尚未登录或已过期，请点击上方按钮在浏览器完成登录',
        ...(fpParts.length > 0 ? { fingerprint: fpParts.join(' · ') } : {}),
      }
    },
    [enabled],
  )

  const onClearInstitutionSession = React.useCallback(async () => {
    if (!enabled) return
    await request('institutions/session', undefined, undefined, 'DELETE').catch(() => undefined)
  }, [enabled])

  const ensureIntakeDraft = React.useCallback(async (title?: string): Promise<string> => {
    if (intakeDraftIdRef.current) return intakeDraftIdRef.current
    const created = await request<{ id: string; revision?: number }>(
      'intake/drafts',
      { ...(title ? { title } : {}) },
      undefined,
      'POST',
    )
    if (!created?.id?.trim() || typeof created.revision !== 'number' || !Number.isSafeInteger(created.revision) || created.revision < 0) {
      throw new Error('未收到有效的课题草稿，请重新打开引导。')
    }
    intakeDraftIdRef.current = created.id
    intakeRevisionRef.current = created.revision
    return created.id
  }, [])

  const onPickFolder = React.useCallback(async (): Promise<FirstRunSourceRef | null> => {
    if (!enabled) return null
    setTopicError('')
    try {
      const draftId = await ensureIntakeDraft()
      const picked = await request<FolderPick>(`intake/drafts/${encodeURIComponent(draftId)}/folders/pick`, {})
      if (picked.kind === 'cancelled') return null
      const folder = picked.folder
      if (!folder || folder.kind !== 'folder' || !folder.id || !folder.readable) {
        throw new Error('未选择可读目录。可以稍后在「管理来源」中浏览并添加。')
      }
      return { id: folder.id, label: folder.title || folder.id }
    } catch (error) {
      setTopicError(humanizeFirstRunError(error, '无法选择目录，请重试。'))
      return null
    }
  }, [enabled, ensureIntakeDraft])

  const onPickSession = React.useCallback(async (): Promise<FirstRunSourceRef | null> => {
    if (!enabled) return null
    await request('source-catalog/consent', { enabled: true }, undefined, 'POST')
    const page = await request<{
      items?: Array<{ id: string; title?: string; ticket?: string }>
    }>('source-catalog/search', { query: '' }, undefined, 'POST')
    const first = page?.items?.[0]
    if (!first) return null
    return {
      id: first.id,
      label: first.title || first.id,
      ...(first.ticket ? { ticket: first.ticket } : {}),
    }
  }, [enabled])

  const onOrganizeTopic = React.useCallback(
    async (draft: FirstRunTopicDraft): Promise<Partial<FirstRunTopicDraft>> => {
      if (!enabled) return draft
      return request<Partial<FirstRunTopicDraft>>(
        'first-run/topic/organize',
        {
          title: draft.title,
          coreQuestion: draft.coreQuestion,
          goal: draft.goal,
          subject: draft.subject,
          pick: { key: setup.model.current, effort: setup.model.effort },
        },
        undefined,
        'POST',
      )
    },
    [enabled, setup.model.current, setup.model.effort],
  )

  const onCreateTopic = React.useCallback(
    async (draft: FirstRunTopicDraft) => {
      if (!enabled) return
      const title = draft.title.trim() || '我的第一个科研课题'
      const coreQuestion = draft.coreQuestion.trim()
      const goal = draft.goal.trim()
      const subject = draft.subject.trim()
      const folders = draft.folderRefs ?? []
      const sessions = draft.sessionRefs ?? []
      const refs = [...folders, ...sessions]
      if (folders.length !== draft.folders.length || sessions.length !== draft.sessions.length ||
          refs.some(ref => !ref.id.trim()) || new Set(refs.map(ref => ref.id)).size !== refs.length) {
        throw new Error('来源列表不完整或重复，请重新选择文件夹或会话。')
      }
      const values = { title, coreQuestion, goal, subject }
      const draftId = await ensureIntakeDraft(title)
      const route = `intake/drafts/${encodeURIComponent(draftId)}`
      const sourceIds = refs.map(ref => ref.id)
      const selection = JSON.stringify([draftId, values, sourceIds])
      // A lost commit response may mean success. Replay that exact intent, never POST a bare topic.
      if (commitRef.current?.selection !== selection) {
        const patched = await request<{ id: string; revision: number; sources: { id: string }[] }>(route, {
          expectedRevision: intakeRevisionRef.current, values, sourceIds, excluded: [],
          tickets: Object.fromEntries(sessions.filter(r => r.ticket).map(r => [r.id, r.ticket!])),
        }, undefined, 'PATCH')
        if (patched?.id !== draftId || !Number.isSafeInteger(patched.revision) || patched.revision <= intakeRevisionRef.current ||
            !Array.isArray(patched.sources) || patched.sources.length !== sourceIds.length ||
            sourceIds.some(id => !patched.sources.some(source => source.id === id))) {
          throw new Error('保存的课题来源与选择不一致，已停止提交，请重新核对草稿。')
        }
        intakeRevisionRef.current = patched.revision
        commitRef.current = { selection, requestId: `fr-${crypto.randomUUID()}` }
      }
      const committed = await request<IntakeResult>(`${route}/commit`, {
        requestId: commitRef.current.requestId, expectedRevision: intakeRevisionRef.current, values,
        confirmQuestion: Boolean(coreQuestion || goal || subject), startChat: true,
      })
      if (!committed?.topicId?.trim()) throw new Error('未收到建题回执，请重试以核对结果。')
      await onRefreshWorkspace()
      if (!committed.sessionReady || !committed.sessionId?.trim()) {
        throw new Error('课题已保存，小准会话尚未就绪。请重试打开，不会重复建题。')
      }
      await onTopicCreated(committed.topicId, committed.sessionId)
      intakeDraftIdRef.current = null
      commitRef.current = null
    },
    [enabled, ensureIntakeDraft, onRefreshWorkspace, onTopicCreated],
  )

  return {
    open,
    initialStage: (record?.lastStage ?? snapshotFirstRun?.lastStage ?? 'showcase') as OnboardingStageId,
    openFirstRun,
    closeFirstRun,
    setup,
    backgroundTasks,
    mineruKeyUrl: MINERU_OFFICIAL_API_KEY_URL,
    mediaBaseUrl: '/werden/api/onboarding-media',
    onStageChange,
    onDefer,
    onSaveStrategy,
    onStartBackgroundTask,
    onProbeTool,
    onSearchSchools,
    onStartInstitutionLogin,
    onCancelInstitutionLogin,
    onProbeInstitution,
    onClearInstitutionSession,
    onPickFolder,
    onPickSession,
    onOrganizeTopic,
    topicError,
    clearTopicError: () => setTopicError(''),
    onCreateTopic: async (draft: FirstRunTopicDraft) => {
      creationFailed.current = true
      setTopicError('')
      try {
        await onCreateTopic(draft)
        creationFailed.current = false
      } catch (error) {
        setTopicError(humanizeFirstRunError(error, '建题未完成，请核对来源后重试。'))
      }
    },
  }
}
