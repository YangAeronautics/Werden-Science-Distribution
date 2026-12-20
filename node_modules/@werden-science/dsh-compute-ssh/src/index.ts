import type { Context } from '@deepseek-ai/cordis'
import type { ExperimentRunnerService } from '@werden-science/dsh-contracts'
import { SshComputeRunner } from './ssh-runner.ts'

export { SshComputeRunner, defaultSshExec, type SshExecFn } from './ssh-runner.ts'

export const name = 'werden-compute-ssh'

/**
 * Optional SSH compute plugin. Uses dynamic ctx.inject on 'werdenExperimentRunner'
 * so disabling either 'werden-experiment' or 'werden-compute-ssh' degrades cleanly
 * with zero L1 -> L3 or L3 -> L3 compile-time coupling.
 */
export function apply(ctx: Context) {
  ctx.inject(['werdenExperimentRunner' as never], (scoped: Context) => {
    const service = scoped.get('werdenExperimentRunner' as never) as ExperimentRunnerService | undefined
    if (!service || typeof service.registerRunner !== 'function') return
    scoped.effect(() => service.registerRunner(new SshComputeRunner()))
  })
}
