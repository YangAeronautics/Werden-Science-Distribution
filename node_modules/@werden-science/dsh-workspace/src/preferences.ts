import { randomUUID } from 'node:crypto'
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { normalizeKnowledgeModelSelection, type BridgePreferences, type BridgeProfile } from '@werden-science/dsh-contracts'

const defaults: BridgePreferences = {
  skin: 'studio', colorMode: 'system', density: 'default', autoAuditEvidence: true, defaultPageCitations: true,
  notifyLongTasks: true, notifyApprovals: true, notifySound: false, reducedMotion: false,
  readingScale: 'normal', canvasCreatePolicy: 'propose', citationStyle: 'apa', maxSearchResults: 20,
}
const blank: BridgeProfile = { name: '', role: '', headline: '', interests: [], institution: '', updatedAt: 0 }
const string = (v: unknown) => typeof v === 'string'
const bool = (v: unknown) => typeof v === 'boolean'
/** Short free text: long enough for CLI paths, short enough to keep the control panel honest. */
const text = (v: unknown) => typeof v === 'string' && v.length <= 1024
const schoolName = (v: unknown) => typeof v === 'string' && v.length <= 120 && !/[\u0000-\u001f\u007f]/u.test(v)
const institutionGatewayUrl = (v: unknown) =>
  typeof v === 'string' &&
  v.length <= 512 &&
  (v.trim() === '' || /^https:\/\/(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(?:\/[a-zA-Z0-9/_-]*)?$/.test(v.trim()))
const oneOf = (...values: string[]) => (v: unknown) => typeof v === 'string' && values.includes(v)
const modelSelection = (v: unknown) => normalizeKnowledgeModelSelection(v) !== undefined
type Rules<T> = { [K in keyof T]-?: (v: unknown) => boolean }
const preferences: Rules<BridgePreferences> = {
  skin: oneOf('studio', 'caffeine', 'mono'), colorMode: oneOf('system', 'light', 'dark'), density: oneOf('default', 'compact', 'comfortable'),
  autoIngest: bool, allowCloudUpload: bool, mineruChannel: oneOf('auto', 'local', 'cloud', 'text-only'),
  digupDownloadSource: oneOf('huggingface', 'hf-mirror', 'local'), visionModel: text, visionEndpoint: text,
  imageGenModel: text, imageGenEndpoint: text,
  figureVectorizeModel: text, figureVectorizeEffort: oneOf('low', 'medium', 'high', 'xhigh', 'max', 'ultra'),
  localMineruCommand: text, pythonCommand: text, scholarMailto: text,
  maxSearchResults: v => typeof v === 'number' && Number.isSafeInteger(v) && v >= 1 && v <= 100,
  autoAuditEvidence: bool, defaultPageCitations: bool, notifyLongTasks: bool, defaultModel: string, reasoningModel: string, fastModel: string,
  notifyApprovals: bool, notifySound: bool, reducedMotion: bool,
  readingScale: oneOf('small', 'normal', 'large'), canvasCreatePolicy: oneOf('propose', 'draft-only'),
  defaultStartAgentId: text, defaultJournalPreset: text, defaultPlotPalette: text,
  citationStyle: oneOf('apa', 'ieee', 'gbt7714', 'bibtex'),
  leanCommand: text, lakeProjectDir: text, tavottoCommand: text,
  latexToolchain: oneOf('auto', 'tectonic', 'xelatex', 'pdflatex', 'none'), latexCommand: text,
  claudeExecutable: text, codexExecutable: text, digupCommand: text,
  domainKnowledgeAutoExtract: bool, domainKnowledgeDefaultInChat: bool, knowledgeWeakModel: modelSelection, knowledgeStrongModel: modelSelection,
  institutionAllowInteractive: bool,
  institutionMethod: oneOf('carsi', 'webvpn', 'ezproxy'),
  institutionSchoolId: schoolName,
  institutionEntry: institutionGatewayUrl,
}
const profile: Rules<BridgeProfile> = { revision: v => Number.isSafeInteger(v) && Number(v) >= 0, name: string, role: string, headline: string, interests: v => Array.isArray(v) && v.every(string), institution: text, updatedAt: v => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 }
function validate<T>(value: unknown, rules: Rules<T>): asserts value is Partial<T> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.entries(value).some(([k,v]) => !Object.hasOwn(rules,k) || !rules[k as keyof T](v))) {
    throw new HarnessError('偏好或画像包含无效字段', 'INVALID_ARGS')
  }
}
function read<T extends object>(path: string, fallback: T, rules: Rules<T>): T {
  try {
    const data: unknown = JSON.parse(readFileSync(path, 'utf8'))
    validate(data, rules)
    return { ...structuredClone(fallback), ...data }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return structuredClone(fallback)
    // Never silently overwrite a corrupt file on a subsequent partial PUT.
    throw new HarnessError('无法读取已保存的偏好或画像', 'SETTINGS_READ_FAILED', { cause: error })
  }
}
function save<T>(path: string, value: T): T {
  const tmp = `${path}.${randomUUID()}.tmp`
  try {
    writeFileSync(tmp, JSON.stringify(value), { flag: 'wx', mode: 0o600 })
    renameSync(tmp, path)
    return value
  } finally { rmSync(tmp, { force: true }) }
}
/** Small owner documents: synchronous read/merge/rename cannot interleave within this host. */
export class PreferencesStore {
  constructor(private readonly prefsPath: string, private readonly profilePath: string) {}
  getPreferences() { return read(this.prefsPath, defaults, preferences) }
  getProfile() { return read(this.profilePath, blank, profile) }
  putPreferences(patch: unknown) {
    validate(patch, preferences)
    const normalized: Partial<BridgePreferences> = { ...patch }
    for (const key of ['knowledgeWeakModel', 'knowledgeStrongModel'] as const) {
      if (key in normalized) normalized[key] = normalizeKnowledgeModelSelection(normalized[key]) ?? null
    }
    if (typeof normalized.institutionEntry === 'string') normalized.institutionEntry = normalized.institutionEntry.trim()
    if (typeof normalized.institutionSchoolId === 'string') normalized.institutionSchoolId = normalized.institutionSchoolId.trim()
    return save(this.prefsPath, { ...this.getPreferences(), ...normalized })
  }
  putProfile(patch: unknown) {
    validate(patch, profile)
    if ('revision' in patch || 'updatedAt' in patch) throw new HarnessError('画像修订信息由数据仓生成', 'INVALID_ARGS')
    const previous = this.getProfile()
    return save(this.profilePath, { ...previous, ...patch, updatedAt: Date.now(), revision: (previous.revision ?? 0) + 1 })
  }
}
