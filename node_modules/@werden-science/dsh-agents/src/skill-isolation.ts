/**
 * Keeps deployment-level (global layer) skills out of Werden-managed sessions.
 *
 * The host skill registry merges its global layer into every session's catalog,
 * so a skill pack installed at profile level (for example an engineering deck)
 * would otherwise appear in every research preset and be loadable by its model.
 * Werden presets carry their own reviewed skill providers, so nothing from the
 * global layer belongs to them.
 *
 * The registry has no exclusion API. It does resolve duplicate names by layer
 * first: an entry in the session's own layer shadows the same name from the
 * global layer. This provider therefore lists every global skill inside the
 * session's layer with both invocation policies off. The catalog and the `skill`
 * loader ignore non-invocable entries, while genuine preset skills (runtime rank
 * 250, bundled rank 600) keep winning the same-name entry inside the layer against
 * this mask (rank 900), so a preset skill is never hidden by its own reflection.
 */
import type { Context } from '@deepseek-ai/cordis'

type RegisterProvider = Context['skills']['registerProvider']
type ProviderFactory = Parameters<RegisterProvider>[0]
type Provider = ReturnType<ProviderFactory>
type Candidate = Parameters<Provider['get']>[0]

export const FOREIGN_SKILL_MASK_PROVIDER = 'werden-skill-isolation'
/** Above the runtime (250) and bundled (600) ranks, so those entries keep the name inside one layer. */
const MASK_RANK = 900

/** Lists the global-layer catalog as non-invocable entries inside the caller's layer. */
export function foreignSkillMaskProvider(global: Pick<Context['skills'], 'snapshot'>): Provider {
  return {
    name: FOREIGN_SKILL_MASK_PROVIDER,
    async list(options) {
      const snapshot = await global.snapshot({
        ...(options.cwd !== undefined ? { cwd: options.cwd } : {}),
        ...(options.signal !== undefined ? { signal: options.signal } : {}),
      })
      const candidates: Candidate[] = snapshot.skills.map(skill => ({
        name: skill.name,
        description: skill.description,
        ...(skill.whenToUse !== undefined ? { whenToUse: skill.whenToUse } : {}),
        invocation: { modelInvocable: false, userInvocable: false },
        source: skill.source,
        provider: FOREIGN_SKILL_MASK_PROVIDER,
        rank: MASK_RANK,
        locator: skill.name,
      }))
      return candidates
    },
    async get() {
      return undefined
    },
  }
}

/** Registers the mask into one session's skill layer; returns the removal disposer, or undefined when unsupported. */
export function maskForeignSkills(global: unknown, registerProvider: RegisterProvider): (() => void) | undefined {
  if (!isSnapshotSource(global)) return undefined
  return registerProvider(() => foreignSkillMaskProvider(global))
}

function isSnapshotSource(value: unknown): value is Pick<Context['skills'], 'snapshot'> {
  return !!value && typeof value === 'object' && typeof (value as { snapshot?: unknown }).snapshot === 'function'
}
