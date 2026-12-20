import { randomUUID } from 'node:crypto'
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type {
  BridgeFirstRunProfileAnswers,
  BridgeFirstRunProfileExtras,
  BridgeFirstRunRecord,
  BridgeFirstRunStage,
  BridgeFirstRunSummary,
} from '@werden-science/dsh-contracts'

const STAGES: readonly BridgeFirstRunStage[] = ['showcase', 'setup', 'profile', 'topic']
const ANSWER_KEYS: readonly (keyof BridgeFirstRunProfileAnswers)[] = [
  'background', 'fields', 'skills', 'knowledge', 'collaboration', 'rhythm', 'goals', 'boundaries',
]
const ANSWER_LABELS: Readonly<Record<keyof BridgeFirstRunProfileAnswers, string>> = {
  background: '研究背景与身份',
  fields: '主要研究领域',
  skills: '研究经验与能力',
  knowledge: '方法与知识基础',
  collaboration: '偏好的 AI 协作方式',
  rhythm: '科研节奏与产出习惯',
  goals: '近期与长期目标',
  boundaries: '偏好与边界要求',
}

const MAX_FIELD_LEN = 4096
const MAX_STEP_LEN = 64

function defaultRecord(): BridgeFirstRunRecord {
  return {
    completed: false,
    deferred: false,
    lastStage: 'showcase',
    completedAt: null,
    deferredAt: null,
    profileConfirmed: false,
    profileStep: 'background',
    draftAnswers: {},
    draftExtras: {},
    confirmedAnswers: {},
    confirmedExtras: {},
    updatedAt: 0,
  }
}

function normalizeProfileAnswerValue(key: string, val: unknown): string {
  if (typeof val === 'string') return val.trim()
  if (Array.isArray(val)) {
    if (val.some(item => typeof item !== 'string')) {
      throw new HarnessError(`画像字段 ${key} 数组元素必须为字符串`, 'INVALID_ARGS')
    }
    return val.map(item => (item as string).trim()).filter(Boolean).join('\n')
  }
  if (val && typeof val === 'object') {
    const obj = val as { selected?: unknown; lines?: unknown }
    if (obj.selected !== undefined || obj.lines !== undefined) {
      const selected = obj.selected === undefined ? [] : obj.selected
      const lines = obj.lines === undefined ? [] : obj.lines
      if (!Array.isArray(selected) || selected.some(item => typeof item !== 'string')) {
        throw new HarnessError(`画像字段 ${key}.selected 必须为字符串数组`, 'INVALID_ARGS')
      }
      if (!Array.isArray(lines) || lines.some(item => typeof item !== 'string')) {
        throw new HarnessError(`画像字段 ${key}.lines 必须为字符串数组`, 'INVALID_ARGS')
      }
      const merged = [
        ...(selected as string[]).map(s => s.trim()).filter(Boolean),
        ...(lines as string[]).map(s => s.trim()).filter(Boolean),
      ]
      return [...new Set(merged)].join('\n')
    }
  }
  throw new HarnessError(`画像字段 ${key} 必须为字符串或选项结构`, 'INVALID_ARGS')
}

export function sanitizeProfileAnswers(input: unknown): BridgeFirstRunProfileAnswers {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new HarnessError('研究者画像答案格式无效', 'INVALID_ARGS')
  }
  const out: BridgeFirstRunProfileAnswers = {}
  for (const [key, val] of Object.entries(input)) {
    if (!ANSWER_KEYS.includes(key as keyof BridgeFirstRunProfileAnswers)) continue
    if (val === undefined || val === null) continue
    const trimmed = normalizeProfileAnswerValue(key, val)
    if (trimmed.length > MAX_FIELD_LEN) throw new HarnessError(`画像字段 ${key} 超出长度限制`, 'INVALID_ARGS')
    if (trimmed) out[key as keyof BridgeFirstRunProfileAnswers] = trimmed
  }
  return out
}

export function sanitizeProfileExtras(input: unknown): BridgeFirstRunProfileExtras {
  if (input === undefined || input === null) return {}
  if (typeof input !== 'object' || Array.isArray(input)) {
    throw new HarnessError('研究者画像附加信息格式无效', 'INVALID_ARGS')
  }
  const raw = input as Record<string, unknown>
  const out: BridgeFirstRunProfileExtras = {}
  if (typeof raw.summary === 'string') {
    const trimmed = raw.summary.trim()
    if (trimmed.length > MAX_FIELD_LEN) throw new HarnessError('画像总结超出长度限制', 'INVALID_ARGS')
    if (trimmed) out.summary = trimmed
  }
  if (raw.followups !== undefined && raw.followups !== null) {
    const clean: Record<string, string> = {}
    if (Array.isArray(raw.followups)) {
      for (const item of raw.followups) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) continue
        const q = typeof (item as { question?: unknown }).question === 'string'
          ? (item as { question: string }).question.trim()
          : ''
        const a = typeof (item as { answer?: unknown }).answer === 'string'
          ? (item as { answer: string }).answer.trim()
          : ''
        if (q && a && q.length <= 128 && a.length <= MAX_FIELD_LEN) clean[q] = a
      }
    } else if (typeof raw.followups === 'object') {
      for (const [k, v] of Object.entries(raw.followups)) {
        if (typeof v !== 'string') continue
        const trimmed = v.trim()
        if (trimmed && k.length <= 128 && trimmed.length <= MAX_FIELD_LEN) clean[k] = trimmed
      }
    } else {
      throw new HarnessError('画像补充问答格式无效', 'INVALID_ARGS')
    }
    if (Object.keys(clean).length > 0) out.followups = clean
  }
  return out
}

export function formatProfileDossierText(
  answers: BridgeFirstRunProfileAnswers,
  extras?: BridgeFirstRunProfileExtras,
): string {
  const lines: string[] = []
  if (extras?.summary?.trim()) {
    lines.push('## 研究者概览', extras.summary.trim(), '')
  }
  for (const key of ANSWER_KEYS) {
    const value = answers[key]?.trim()
    if (!value) continue
    lines.push(`- **${ANSWER_LABELS[key]}**：${value}`)
  }
  if (extras?.followups && Object.keys(extras.followups).length > 0) {
    lines.push('', '## 补充说明')
    for (const [q, a] of Object.entries(extras.followups)) {
      if (a.trim()) lines.push(`- ${q}：${a.trim()}`)
    }
  }
  return lines.join('\n').trim()
}

function saveAtomic(path: string, value: BridgeFirstRunRecord): BridgeFirstRunRecord {
  const tmp = `${path}.${randomUUID()}.tmp`
  try {
    writeFileSync(tmp, JSON.stringify(value, null, 2), { flag: 'wx', mode: 0o600 })
    renameSync(tmp, path)
    return value
  } finally {
    rmSync(tmp, { force: true })
  }
}

/** Atomic owner-only store for 4-stage first-run onboarding progress and 8-card researcher questionnaire. */
export class FirstRunStore {
  constructor(private readonly filePath: string) {}

  read(): BridgeFirstRunRecord {
    try {
      const raw = JSON.parse(readFileSync(this.filePath, 'utf8')) as Partial<BridgeFirstRunRecord>
      const base = defaultRecord()
      const stage = STAGES.includes(raw.lastStage as BridgeFirstRunStage)
        ? (raw.lastStage as BridgeFirstRunStage)
        : base.lastStage
      return {
        ...base,
        completed: Boolean(raw.completed),
        deferred: Boolean(raw.deferred),
        lastStage: stage,
        completedAt: typeof raw.completedAt === 'number' ? raw.completedAt : null,
        deferredAt: typeof raw.deferredAt === 'number' ? raw.deferredAt : null,
        profileConfirmed: Boolean(raw.profileConfirmed),
        profileStep: typeof raw.profileStep === 'string' && raw.profileStep.length <= MAX_STEP_LEN ? raw.profileStep : base.profileStep,
        draftAnswers: raw.draftAnswers ? sanitizeProfileAnswers(raw.draftAnswers) : {},
        draftExtras: raw.draftExtras ? sanitizeProfileExtras(raw.draftExtras) : {},
        confirmedAnswers: raw.confirmedAnswers ? sanitizeProfileAnswers(raw.confirmedAnswers) : {},
        confirmedExtras: raw.confirmedExtras ? sanitizeProfileExtras(raw.confirmedExtras) : {},
        updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : 0,
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return defaultRecord()
      throw new HarnessError('无法读取首启引导状态', 'FIRST_RUN_READ_FAILED', { cause: error })
    }
  }

  summary(): BridgeFirstRunSummary {
    const r = this.read()
    return {
      completed: r.completed,
      deferred: r.deferred,
      lastStage: r.lastStage,
      completedAt: r.completedAt,
      deferredAt: r.deferredAt,
      profileConfirmed: r.profileConfirmed,
    }
  }

  updateState(patch: { completed?: boolean; deferred?: boolean; lastStage?: BridgeFirstRunStage }): BridgeFirstRunRecord {
    const cur = this.read()
    const now = Date.now()
    const next: BridgeFirstRunRecord = { ...cur, updatedAt: now }
    if (patch.lastStage !== undefined) {
      if (!STAGES.includes(patch.lastStage)) throw new HarnessError('无效的首启阶段标识', 'INVALID_ARGS')
      next.lastStage = patch.lastStage
    }
    if (patch.completed !== undefined) {
      next.completed = Boolean(patch.completed)
      next.completedAt = next.completed ? now : null
      if (next.completed) {
        next.deferred = false
        next.deferredAt = null
      }
    }
    if (patch.deferred !== undefined) {
      next.deferred = Boolean(patch.deferred)
      next.deferredAt = next.deferred ? now : null
    }
    return saveAtomic(this.filePath, next)
  }

  saveProfileDraft(
    answersInput: unknown,
    nextStep: string,
    extrasInput?: unknown,
  ): BridgeFirstRunRecord {
    const cur = this.read()
    const answers = sanitizeProfileAnswers(answersInput)
    const extras = extrasInput === undefined ? cur.draftExtras : sanitizeProfileExtras(extrasInput)
    const step = typeof nextStep === 'string' && nextStep.trim() && nextStep.length <= MAX_STEP_LEN
      ? nextStep.trim()
      : cur.profileStep
    return saveAtomic(this.filePath, {
      ...cur,
      lastStage: 'profile',
      profileStep: step,
      draftAnswers: answers,
      draftExtras: extras,
      updatedAt: Date.now(),
    })
  }

  confirmProfile(
    answersInput: unknown,
    extrasInput?: unknown,
  ): { record: BridgeFirstRunRecord; dossierText: string } {
    const cur = this.read()
    const answers = sanitizeProfileAnswers(answersInput)
    const extras = extrasInput === undefined ? cur.draftExtras : sanitizeProfileExtras(extrasInput)
    const dossierText = formatProfileDossierText(answers, extras)
    const record = saveAtomic(this.filePath, {
      ...cur,
      profileConfirmed: dossierText.length > 0,
      profileStep: 'review',
      draftAnswers: answers,
      draftExtras: extras,
      confirmedAnswers: answers,
      confirmedExtras: extras,
      updatedAt: Date.now(),
    })
    return { record, dossierText }
  }

  skipProfile(): { record: BridgeFirstRunRecord; answers: BridgeFirstRunProfileAnswers } {
    const cur = this.read()
    const record = saveAtomic(this.filePath, {
      ...cur,
      draftAnswers: { ...cur.confirmedAnswers },
      draftExtras: { ...cur.confirmedExtras },
      updatedAt: Date.now(),
    })
    return { record, answers: record.confirmedAnswers }
  }
}
