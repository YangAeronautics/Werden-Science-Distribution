import type { Context } from '@deepseek-ai/cordis'

export const name = 'werden-workbench'

/**
 * Host-side anchor row so DSH `ctx.clientModules` discovers `dsh.client`
 * on the bare package specifier `@werden-science/dsh-workbench`.
 */
export function apply(_ctx: Context): void {}
