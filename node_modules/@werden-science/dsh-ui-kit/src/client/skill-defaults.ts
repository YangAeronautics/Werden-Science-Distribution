/**
 * Default skills a built-in preset mounts on its own.
 *
 * These are preset-level providers (`@werden-science/dsh-skills` rows in
 * `packages/bundle/science/cordis.patch.yml`), so they are not part of an
 * agent revision's extra skill list. The team editor still has to show them:
 * otherwise a fresh built-in agent looks like it has no skills at all.
 * `tests/skill-defaults.spec.ts` compares this table with the generated patch.
 */
export const BUILTIN_SKILL_GROUPS: Readonly<Record<string, readonly string[]>> = {
  'werden-supervisor': ['supervisor', 'literature', 'shared'],
  'werden-literature': ['literature', 'shared'],
  'werden-math': ['shared'],
  'werden-math-explorer': ['shared'],
  'werden-math-referee': ['shared'],
  'werden-ideation': ['ideation', 'shared'],
  'werden-ideation-referee': ['audit', 'shared'],
  'werden-audit-referee': ['audit', 'shared'],
  'werden-experiment': ['experiment', 'disciplines', 'shared'],
  'werden-figures': ['figures', 'shared'],
  'werden-manuscript': ['manuscript', 'literature', 'shared'],
  'werden-patent': ['patent', 'shared'],
  'werden-presentation': ['presentation', 'shared'],
}

/**
 * Presets that mount an exact whitelist inside their groups. The skill provider
 * narrows `groups` with `skills`, so a whole-group projection would show a
 * referee the skills of its sibling. Keep this table in step with the bundle.
 */
export const BUILTIN_PRESET_SKILLS: Readonly<Record<string, readonly string[]>> = {
  'werden-supervisor': ['delegation', 'project-manager', 'research-playbook', 'paper-whale', 'acceptance-checks', 'evidence-discipline', 'research-methodology'],
  'werden-manuscript': ['paper-story-and-venue', 'paper-drafting', 'academic-polish', 'rebuttal-strategy', 'citations', 'acceptance-checks', 'evidence-discipline', 'research-methodology'],
  'werden-ideation-referee': ['idea-referee', 'acceptance-checks', 'evidence-discipline', 'research-methodology'],
  'werden-audit-referee': ['paper-and-eval-check', 'pre-submission-review', 'acceptance-checks', 'evidence-discipline', 'research-methodology'],
}

/** Catalog rows carry their group in `tags`; keep the projection structural. */
export function defaultSkillIds(agentId: string, catalog: readonly { id: string; tags?: string[] }[]): string[] {
  const whitelist = BUILTIN_PRESET_SKILLS[agentId]
  if (whitelist) return catalog.flatMap(row => (whitelist.includes(row.id) ? [row.id] : []))
  const groups = BUILTIN_SKILL_GROUPS[agentId]
  if (!groups) return []
  return catalog.flatMap(row => (row.tags?.some(tag => groups.includes(tag)) ? [row.id] : []))
}

/** Show preset-level defaults as mounted chips; the extra selections follow. */
export function mergeDefaultSkills(
  agentId: string,
  selected: readonly string[],
  catalog: readonly { id: string; tags?: string[] }[],
): string[] {
  return [...new Set([...defaultSkillIds(agentId, catalog), ...selected])]
}

/** Keep an agent revision's extra list free of preset-level defaults. */
export function stripDefaultSkills(
  agentId: string,
  selected: readonly string[],
  catalog: readonly { id: string; tags?: string[] }[],
): string[] {
  const defaults = new Set(defaultSkillIds(agentId, catalog))
  return selected.filter(id => !defaults.has(id))
}
