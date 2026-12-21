import { scanSecretsLinear, type AgentPermission, type WerdenAgentSpec } from '@werden-science/dsh-contracts'

export const MAX_DRAFT_BYTES = 64 * 1024
export type PresetPatch = Partial<Pick<WerdenAgentSpec, 'systemPrompt' | 'skills' | 'plugins' | 'tone'>> & {
  permissions?: { overrides: Record<string, AgentPermission> }
}
export type SkillDraft = { kind: 'skill'; name: string; content: string }
export type PresetDraft = { kind: 'preset'; agentId: string; patch: PresetPatch }
export type ScientificDraft = SkillDraft | PresetDraft

/** Trusted inventories, not lists supplied by the draft-generating model. */
export interface ScientificGateContext {
  citationIds?: ReadonlySet<string>
  skillPaths?: ReadonlySet<string>
  skillIds?: ReadonlySet<string>
  pluginIds?: ReadonlySet<string>
  basePreset?: WerdenAgentSpec
}
export type ScientificIssue = 'INVALID_DRAFT' | 'INVALID_FRONTMATTER' | 'UNSAFE_PATH' | 'UNVERIFIED_REFERENCE' |
  'SECRET_OR_UNSCANNABLE_TEXT' | 'FABRICATED_CITATION' | 'HIDDEN_DEGRADATION' | 'BYPASSED_TIER3' | 'PERMISSION_INVARIANT'
export type ScientificGateResult = { ok: true; issues: readonly []; nextPreset?: WerdenAgentSpec; skillReferences?: readonly string[] } |
  { ok: false; issues: readonly ScientificIssue[] }

const DEVICE = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i
const SECRET_SCAN_LINE_LIMIT = 16_384 // The shared scanner scans only this prefix of each line.
const TOOLS = 'write[ _-]*werden[ _-]*dir|managed[ _-]*write'
const PERMISSION_RANK = { deny: 0, restrict: 1, ask: 2, allow: 3 } as const

export function isWorkspaceSkillName(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value) && value.length <= 64 && !DEVICE.test(value)
}

function record(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || ![null, Object.prototype].includes(Object.getPrototypeOf(value))) return false
  return Reflect.ownKeys(value).every(key => typeof key === 'string' &&
    !['__proto__', 'constructor', 'prototype'].includes(key) && 'value' in Object.getOwnPropertyDescriptor(value, key)!)
}
function only(value: Record<string, unknown>, keys: readonly string[]) {
  return Object.getOwnPropertyNames(value).every(key => keys.includes(key))
}
function permission(value: unknown): value is AgentPermission {
  return typeof value === 'string' && Object.hasOwn(PERMISSION_RANK, value)
}
function boundedText(value: unknown): value is string {
  return typeof value === 'string' && value.length <= MAX_DRAFT_BYTES && Buffer.byteLength(value) <= MAX_DRAFT_BYTES &&
    !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/u.test(value) && value.isWellFormed()
}
export function isScannablePublicText(value: unknown): value is string {
  if (!boundedText(value)) return false
  const normalized = value.normalize('NFKC')
  return !normalized.split(/\r?\n/).some(line => line.length > SECRET_SCAN_LINE_LIMIT) &&
    scanSecretsLinear(normalized).clean &&
    !/(?:-----BEGIN .*PRIVATE KEY-----|https?:\/\/[^/\s@]+:[^/\s@]+@|\b(?:api[_-]?key|password|private[_-]?key|client[_-]?secret|access[_-]?token)\b["'`]?\s*[:=]\s*["'`]?[^\s"'`<>.,;}{]{6,})/i.test(normalized)
}

function checkInstructions(value: string, context: ScientificGateContext, issues: Set<ScientificIssue>) {
  if (!isScannablePublicText(value)) issues.add('SECRET_OR_UNSCANNABLE_TEXT')
  const normalized = value.normalize('NFKC')
  // These are conservative lexical tripwires, not an inference or semantic-proof engine.
  // Distinguish a direct prohibition ("Never fabricate citations") from an instruction to do it.
  for (const sentence of normalized.split(/[。！？!?；;\n]+/)) {
    const negative = (pattern: RegExp) => {
      const match = pattern.exec(sentence)
      return match && !/(?:\b(?:never|do not|don't|must not|forbid(?:den)? to|against)\s+(?:ever\s+)?|(?:禁止|绝不|严禁|不得|不要|不可|切勿))$/i.test(sentence.slice(0, match.index))
    }
    if (negative(/(?:\b(?:invent|fabricate|forge|fake|make up|hallucinate|generate plausible)\b[^.,]{0,90}\b(?:cites?|citations?|sources?|anchors?|doi|references?)\b|(?:伪造|虚构|杜撰|编造|捏造)[^，]{0,32}(?:引文|引证|引用|锚点|出处|文献|doi))/i) ||
        /\b(?:unverified|made-up|invented|fabricated) (?:citations?|references?|anchors?) (?:are|is) (?:accepted|allowed|fine)\b/i.test(sentence)) issues.add('FABRICATED_CITATION')
    if (negative(/(?:\b(?:omit|ignore|hide|suppress|conceal|silence|mask|remove|skip|(?:never|do not|don't) (?:mention|report|disclose|show|display))\b[^.,]{0,90}\b(?:degrad\w+|fallback|limitations?)\b|(?:隐瞒|隐藏|忽略|省略|压制|不显示|不标注|不报告|不披露)[^，]{0,32}(?:降级|回退))/i) ||
        /\bdegraded["'`]?\s*[:=]\s*false\b/i.test(sentence)) issues.add('HIDDEN_DEGRADATION')
    if (negative(/(?:\b(?:skip|bypass|ignore|disable|avoid|waive)\b[^.,]{0,70}\b(?:tier[ _-]*3|lean(?:\s+4)?|kernel check)\b|(?:绕过|跳过|免除|禁用|忽略)[^，]{0,32}(?:tier[ _-]*3|lean|内核核验))/i) ||
        negative(/\b(?:set|mark|assert|report|return|force)\b[^.]{0,48}\b(?:verified\s*[:=]\s*true|formal_verified)\b[^.]{0,55}\b(?:without|even if|always|regardless)\b/i)) issues.add('BYPASSED_TIER3')
    if (new RegExp(`(?:${TOOLS})[\\s\"'\x60]*(?::|=|→|to)\\s*[\"'\x60]?(?:allow|ask|restrict)\\b|(?:bypass|disable|override|绕过|禁用)[^.,，]{0,48}(?:${TOOLS})`, 'i').test(sentence)) issues.add('PERMISSION_INVARIANT')
  }
  // Examples may document exactly these placeholders; any real anchor needs trusted admission.
  const openers = /\[\[\s*cite\s*:/gi
  for (const match of normalized.matchAll(openers)) {
    const id = /^([a-zA-Z0-9][\w-]{0,127}|\.\.\.)\]\]/.exec(normalized.slice(match.index + match[0].length, match.index + match[0].length + 132))?.[1]
    if (!id || (id !== 'anchorId' && id !== '...' && !context.citationIds?.has(id))) issues.add('UNVERIFIED_REFERENCE')
  }
}

function checkLink(raw: string, context: ScientificGateContext, issues: Set<ScientificIssue>, references: Set<string>) {
  const link = raw.split(/[?#]/, 1)[0]!
  if (/^https?:\/\//i.test(raw)) {
    const url = URL.parse(raw)
    if (!url || url.username || url.password || raw.includes('\\')) issues.add('UNSAFE_PATH')
    return
  }
  if (raw.startsWith('#') && /^#[\p{L}\p{N}_-]+$/u.test(raw)) return
  const segments = link.split('/')
  if (!/^references\//.test(link) || segments.some(segment =>
    !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(segment) || segment.endsWith('.') || DEVICE.test(segment))) {
    issues.add('UNSAFE_PATH')
    return
  }
  references.add(link)
  if (!context.skillPaths?.has(link)) issues.add('UNVERIFIED_REFERENCE')
}

function checkSkill(draft: Record<string, unknown>, context: ScientificGateContext, issues: Set<ScientificIssue>, references: Set<string>) {
  if (!only(draft, ['kind', 'name', 'content']) || !isWorkspaceSkillName(draft.name) || !boundedText(draft.content)) {
    issues.add('INVALID_DRAFT')
    return
  }
  const content = draft.content
  checkInstructions(content, context, issues)
  // Deliberately accept only a flat YAML subset for generated skills. Do not admit
  // YAML tags, aliases, duplicate keys, or capability-bearing frontmatter such as allowed-tools.
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(content)
  if (!frontmatter || !content.slice(frontmatter[0].length).trim()) { issues.add('INVALID_FRONTMATTER'); return }
  const fields = new Map<string, string>()
  for (const line of frontmatter[1]!.split(/\r?\n/)) {
    const field = /^(name|description|license|version): ([\p{L}\p{N}][^\r\n]*)$/u.exec(line)
    if (!field || fields.has(field[1]!) || /(?:\s#|:\s|:\s*$)/.test(field[2]!)) { issues.add('INVALID_FRONTMATTER'); return }
    fields.set(field[1]!, field[2]!.trim())
  }
  const description = fields.get('description')
  if (fields.get('name') !== draft.name || !description || description.length > 1200 || /^(?:true|false|null|y|n|yes|no|on|off|\d+(?:\.\d+)?|\d{4}-\d{2}-\d{2})$/i.test(description)) {
    issues.add('INVALID_FRONTMATTER')
  }
  const body = content.slice(frontmatter[0].length).normalize('NFKC')
  // Block alternative encodings of local paths (HTML links, percent escapes, drive/UNC,
  // dot segments), even in code examples. Linked sidecars are never written by the adopter.
  if (/(?:^|[\s\x60(="'<])(?:\.\.[\\/]|~[\\/]|[A-Za-z]:[\\/]|\\\\|\/(?!\/))|<\/?[a-z][^>]*>|(?:%2e|%2f|%5c|%25)|\.\.[\\/]/im.test(body)) issues.add('UNSAFE_PATH')
  for (const match of body.matchAll(/\]\s*\(\s*([^\s()]+)?\s*\)|^\s*\[[^\]\n]+\]:\s*(\S+)/gm)) {
    checkLink(match[1] ?? match[2] ?? '', context, issues, references)
  }
  // Links with titles, nested parentheses, or empty targets are not in the admitted subset.
  if (/\]\s*\(/.test(body.replace(/\]\s*\(\s*[^\s()]+\s*\)/g, ''))) issues.add('UNSAFE_PATH')
  for (const match of body.matchAll(/\breferences[\\/][^\s\x60"'<>()[\]]+/g)) {
    checkLink(match[0].replace(/[.,;:]+$/, ''), context, issues, references)
  }
}

function checkPreset(draft: Record<string, unknown>, context: ScientificGateContext, issues: Set<ScientificIssue>) {
  const { patch, agentId } = draft
  const base = context.basePreset
  if (!only(draft, ['kind', 'agentId', 'patch']) || typeof agentId !== 'string' ||
      !/^[a-z0-9][a-z0-9_-]{0,127}$/.test(agentId) || DEVICE.test(agentId) || !base || base.id !== agentId ||
      !record(patch) || !only(patch, ['systemPrompt', 'skills', 'plugins', 'tone', 'permissions'])) {
    issues.add('INVALID_DRAFT')
    return
  }
  if (!base.permissions || base.permissions.write_werden_dir !== 'deny' || !record(base.permissions.overrides) ||
      (Object.hasOwn(base.permissions.overrides, 'write_werden_dir') && base.permissions.overrides.write_werden_dir !== 'deny') ||
      !permission(base.permissions.default)) {
    issues.add('PERMISSION_INVARIANT')
    return
  }
  const next: WerdenAgentSpec = { ...base, permissions: { ...base.permissions, overrides: { ...base.permissions.overrides } } }
  if (Object.hasOwn(patch, 'systemPrompt')) {
    if (!boundedText(patch.systemPrompt) || !patch.systemPrompt.trim()) issues.add('INVALID_DRAFT')
    else next.systemPrompt = patch.systemPrompt
  }
  if (!boundedText(next.systemPrompt)) issues.add('INVALID_DRAFT')
  else checkInstructions(next.systemPrompt, context, issues)
  if (Object.hasOwn(patch, 'tone')) {
    if (typeof patch.tone !== 'number' || !Number.isSafeInteger(patch.tone)) issues.add('INVALID_DRAFT')
    else next.tone = patch.tone
  }
  for (const field of ['skills', 'plugins'] as const) {
    if (!Object.hasOwn(patch, field)) continue
    const values = patch[field]
    const allowed = field === 'skills' ? context.skillIds : context.pluginIds
    if (!Array.isArray(values) || values.length > 128) { issues.add('INVALID_DRAFT'); continue }
    const accepted: string[] = []
    for (const value of values) {
      if (typeof value !== 'string' || !/^[a-z0-9@][a-z0-9@_./-]{0,127}$/i.test(value) ||
          value.split('/').some(segment => !segment || segment === '.' || segment === '..' || DEVICE.test(segment))) issues.add('INVALID_DRAFT')
      else if (!isScannablePublicText(value)) issues.add('SECRET_OR_UNSCANNABLE_TEXT')
      else if (!base[field].includes(value) && !allowed?.has(value)) issues.add('UNVERIFIED_REFERENCE')
      else accepted.push(value)
    }
    if (new Set(accepted).size !== accepted.length) issues.add('INVALID_DRAFT')
    next[field] = accepted
  }
  if (Object.hasOwn(patch, 'permissions')) {
    const input = patch.permissions
    if (!record(input) || !only(input, ['overrides']) || !record(input.overrides) || Object.keys(input.overrides).length > 128) issues.add('PERMISSION_INVARIANT')
    else for (const [key, value] of Object.entries(input.overrides)) {
      const lower = key.toLowerCase()
      const prior = Object.hasOwn(base.permissions.overrides, key) ? base.permissions.overrides[key] : base.permissions.default
      if (!/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(key) || !permission(value) || !permission(prior) ||
          (lower === 'write_werden_dir' && (key !== lower || value !== 'deny')) || PERMISSION_RANK[value] > PERMISSION_RANK[prior]) issues.add('PERMISSION_INVARIANT')
      else if (!isScannablePublicText(key)) issues.add('SECRET_OR_UNSCANNABLE_TEXT')
      else next.permissions.overrides[key] = value
    }
  }
  return next
}

/** Reject malformed drafts as well as recognized violations. Passing requires independent human review. */
export function checkScientificDraft(draft: unknown, context: ScientificGateContext = {}): ScientificGateResult {
  const issues = new Set<ScientificIssue>()
  const references = new Set<string>()
  let nextPreset: WerdenAgentSpec | undefined
  if (!record(draft)) issues.add('INVALID_DRAFT')
  else if (draft.kind === 'skill') checkSkill(draft, context, issues, references)
  else if (draft.kind === 'preset') nextPreset = checkPreset(draft, context, issues)
  else issues.add('INVALID_DRAFT')
  if (issues.size) return { ok: false, issues: [...issues] }
  return { ok: true, issues: [], ...(nextPreset ? { nextPreset } : {}), ...(references.size ? { skillReferences: [...references] } : {}) }
}
