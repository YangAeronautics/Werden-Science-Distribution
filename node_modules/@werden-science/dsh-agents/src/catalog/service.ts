import { HarnessError } from '@deepseek-ai/dsh-error'
import { listBundledSkills, listSkillFiles, loadBundledSkill, readSkillFile, skillMetadata } from '@werden-science/dsh-skills'
import { SkillCatalogIndex } from './search.ts'

/** Read-only projection: only packaged metadata enters FTS; bodies load on detail requests. */
export class WerdenCatalog {
  readonly #index = new SkillCatalogIndex()
  readonly #groups = new Map<string, string>()
  #disposed = false

  constructor() {
    try {
      const rows = listBundledSkills()
      this.#index.rebuild(rows)
      for (const row of rows) this.#groups.set(row.name, row.group)
    } catch (cause) {
      this.dispose()
      throw cause
    }
  }

  #ensureOpen() {
    if (this.#disposed) throw new HarnessError('目录服务已关闭', 'CATALOG_DISPOSED')
  }

  search(query: string, limit?: number, offset?: number, category?: string) {
    this.#ensureOpen()
    return this.#index.search(query, limit, offset, category)
  }

  get(id: string) {
    this.#ensureOpen()
    const group = this.#groups.get(id)
    if (!group) return null
    const skill = loadBundledSkill(id)
    if (!skill) throw new HarnessError('随包技能文件不可用', 'SKILL_UNAVAILABLE')
    return {id, name: skill.name, description: skill.description, group, body: skill.content}
  }

  /** File tree and frontmatter metadata for the skill detail dialog. */
  files(id: string) {
    this.#ensureOpen()
    const group = this.#groups.get(id)
    if (!group) throw new HarnessError('技能不在随包目录中', 'SKILL_NOT_FOUND')
    const skill = loadBundledSkill(id)
    if (!skill) throw new HarnessError('随包技能文件不可用', 'SKILL_UNAVAILABLE')
    return {id, name: skill.name, description: skill.description, group, meta: skillMetadata(id), files: listSkillFiles(id)}
  }

  /** One text file of a skill; traversal and binaries are rejected. */
  file(id: string, path: string) {
    this.#ensureOpen()
    if (!this.#groups.has(id)) throw new HarnessError('技能不在随包目录中', 'SKILL_NOT_FOUND')
    try {
      return {id, path, text: readSkillFile(id, path)}
    } catch {
      throw new HarnessError('技能文件不可读', 'SKILL_FILE_UNAVAILABLE')
    }
  }

  dispose() {
    if (this.#disposed) return
    this.#disposed = true
    this.#groups.clear()
    this.#index.close()
  }
}
