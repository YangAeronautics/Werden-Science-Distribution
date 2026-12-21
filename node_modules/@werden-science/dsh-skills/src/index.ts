import { lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { JSON_SCHEMA, load } from 'js-yaml'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { BUNDLED_SKILL_RANK, type SkillRegistration } from '@deepseek-ai/dsh-skill'

/** Groups, never caller-supplied filesystem roots. */
const groups = ['shared', 'supervisor', 'audit', 'literature', 'ideation', 'experiment', 'figures', 'manuscript', 'patent', 'presentation', 'disciplines'] as const
const root = fileURLToPath(new URL('../skills/', import.meta.url))
export interface BundledSkill { name: string; description: string; group: string; path: string }

function parse(path: string, name: string) {
  const text = readFileSync(path, 'utf8')
  const header = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(text)
  if (!header?.[1]) throw new Error(`Missing frontmatter: ${path}`)
  const fields = load(header[1], {schema: JSON_SCHEMA}) as Record<string, unknown> | null
  const description = fields?.description
  const content = text.slice(header[0].length).trim()
  if (fields?.name !== name || typeof description !== 'string' || !description.trim() || description.length > 1200 || !content) {
    throw new Error(`Invalid bundled skill: ${path}`)
  }
  return { description, content, fields: fields ?? {} }
}

// Built once per installed module; callers receive copies, never the internal map.
let index: Map<string, BundledSkill> | undefined
function catalog(): Map<string, BundledSkill> {
  if (index) return index
  const result = new Map<string, BundledSkill>()
  for (const group of groups) {
    const entries = readdirSync(join(root, group), {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name, 'en'))
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const name = entry.name
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) || result.has(name)) throw new Error(`Invalid or duplicate bundled skill: ${name}`)
      const path = join(root, group, name, 'SKILL.md')
      result.set(name, {name, description: parse(path, name).description, group, path})
    }
  }
  return index = result
}
export function listBundledSkills(): BundledSkill[] {
  return Array.from(catalog().values(), row => ({...row}))
}
export function loadBundledSkill(name: string): SkillRegistration | undefined {
  const row = catalog().get(name)
  if (!row) return undefined
  return { name, description: row.description, path: row.path, source: 'bundled', resourceBase: {kind: 'directory', path: dirname(row.path)}, content: parse(row.path, name).content }
}
export function readBundledSkill(name: string): string {
  const result = loadBundledSkill(name)
  if (!result) throw new RangeError(`Unknown bundled skill: ${name}`)
  return result.content
}

export interface SkillMetadata {
  author?: string | undefined; license?: string | undefined; version?: string | undefined
  category?: string | undefined; summary?: string | undefined; role?: string | undefined
}
export interface SkillFile { path: string; size: number }

/** Only source and documentation formats are eligible for preview. */
const TEXT_FILE = /(?:\.(?:md|txt|py|r|js|mjs|ts|tsx|json|ya?ml|toml|css|html|xml|svg|tex|bib|sty|cls|bst|sh|ps1|csv|tsv|mplstyle|ini|cfg)|^(?:LICENSE|NOTICE)(?:-[\w.-]+)?|^Makefile)$/i
const MAX_SKILL_FILE_BYTES = 256 * 1024
const MAX_SKILL_FILES = 500

function skillDir(name: string): string {
  const row = catalog().get(name)
  if (!row) throw new RangeError(`Unknown bundled skill: ${name}`)
  return dirname(row.path)
}

const textField = (fields: Record<string, unknown>, key: string) =>
  typeof fields[key] === 'string' && (fields[key] as string).trim() ? (fields[key] as string).trim() : undefined

export function skillMetadata(name: string): SkillMetadata {
  const row = catalog().get(name)
  if (!row) throw new RangeError(`Unknown bundled skill: ${name}`)
  const { fields } = parse(row.path, name)
  return {
    author: textField(fields, 'author'), license: textField(fields, 'license'), version: textField(fields, 'version'),
    category: textField(fields, 'category'), summary: textField(fields, 'summary'), role: textField(fields, 'role'),
  }
}

/** Text files inside one skill directory, bounded and without symlinks. */
export function listSkillFiles(name: string): SkillFile[] {
  const dir = skillDir(name)
  const files: SkillFile[] = []
  const walk = (current: string) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      if (files.length >= MAX_SKILL_FILES) return
      if (entry.isSymbolicLink()) continue
      const path = join(current, entry.name)
      if (entry.isDirectory()) { walk(path); continue }
      if (!entry.isFile() || !TEXT_FILE.test(entry.name)) continue
      const stat = lstatSync(path, { throwIfNoEntry: false })
      if (!stat?.isFile() || stat.size > MAX_SKILL_FILE_BYTES) continue
      files.push({ path: relative(dir, path).replaceAll('\\', '/'), size: stat.size })
    }
  }
  walk(dir)
  return files.sort((a, b) => a.path === 'SKILL.md' ? -1 : b.path === 'SKILL.md' ? 1 : a.path.localeCompare(b.path))
}

/** Read one text file of a skill; rejects traversal, binaries and oversized files. */
export function readSkillFile(name: string, path: string): string {
  const dir = resolve(skillDir(name))
  const normalized = path.replaceAll('\\', '/')
  if (!normalized || normalized.length > 512 || normalized.startsWith('/') ||
      normalized.split('/').some(part => !part || part === '.' || part === '..')) {
    throw new RangeError('Invalid skill file path')
  }
  if (!listSkillFiles(name).some(file => file.path === normalized)) throw new RangeError('Skill file unavailable')
  const target = realpathSync(resolve(dir, normalized))
  if (!target.startsWith(realpathSync(dir) + sep)) throw new RangeError('Invalid skill file path')
  const stat = lstatSync(target)
  if (!stat.isFile() || stat.size > MAX_SKILL_FILE_BYTES) throw new RangeError('Skill file unavailable')
  const text = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(target))
  if (text.includes('\0')) throw new RangeError('Binary skill file')
  return text
}

export const name = 'werden-skills'
export const inject = ['skills']
export interface Config { providerName: string; groups: string[]; skills?: string[] }
export const Config = z.object({
  providerName: z.string().min(1).required(),
  groups: z.array(z.union(groups.map(group => z.const(group)))).required(),
  // An omitted whitelist means "select the configured groups"; `[]` must stay an explicit empty selection.
  // Schemastery otherwise materializes a missing array as `[]`, which would silently disable group selection.
  skills: z.array(z.string().min(1)).default(undefined as never),
})

/** Mounted by the owning preset, not as a global Host plugin. Cordis owns the provider disposer. */
export function apply(ctx: Context, config: Config): void {
  if (!config.providerName?.trim() || !Array.isArray(config.groups) ||
      config.groups.some(group => !groups.some(g => g === group)) ||
      (config.skills !== undefined && (!Array.isArray(config.skills) || config.skills.some(skill => !catalog().has(skill) || !config.groups.includes(catalog().get(skill)!.group))))) {
    throw new TypeError('Invalid Werden skill provider configuration')
  }
  const selected = config.skills !== undefined
    ? new Set(config.skills)
    : new Set([...catalog().values()].filter(row => config.groups.includes(row.group)).map(row => row.name))
  const provider = config.providerName
  const summary = ({name, description, path}: BundledSkill) => ({
    name, description, path, provider, source: 'bundled', invocation: {modelInvocable: true, userInvocable: true},
    resourceBase: {kind: 'directory' as const, path: dirname(path)},
  })
  const unregister = ctx.skills.registerProvider(() => ({
    name: provider,
    async list({ signal }) {
      signal?.throwIfAborted()
      return listBundledSkills().filter(row => selected.has(row.name)).map(row => ({
        ...summary(row), rank: BUNDLED_SKILL_RANK, locator: row.name,
      }))
    },
    async get(candidate, { signal }) {
      signal?.throwIfAborted()
      const row = catalog().get(candidate.name)
      if (!row || !selected.has(row.name) || candidate.locator !== row.name || candidate.provider !== provider) return undefined
      return {...summary(row), content: readBundledSkill(row.name)}
    },
  }))
  ctx.effect(() => unregister)
}
