import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { WerdenWorkspaceService } from '@werden-science/dsh-workspace'

export function hasStoredPdf(ws: WerdenWorkspaceService, id: string): boolean {
  return typeof ws.pathFor === 'function' && /^[\w-]+$/.test(id) &&
    (['librarySourcePapers', 'libraryPapers'] as const).some(key => existsSync(join(ws.pathFor(key), id, 'source.pdf')))
}
