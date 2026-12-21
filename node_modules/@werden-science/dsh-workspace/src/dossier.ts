import { randomUUID } from 'node:crypto'
import { readFileSync, renameSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { HarnessError } from '@deepseek-ai/dsh-error'

interface ProfileRevision { revision: number; text: string }
interface ProfileState { revision: number; draft: string | null; confirmed: ProfileRevision | null; history: ProfileRevision[] }
/** A confirmed profile and its 20 predecessors change together under the workspace writer lease. */
export class DossierStore {
  constructor(private readonly directory: string) {}
  read(): ProfileState {
    const path = join(this.directory, 'profile.json')
    if (!existsSync(path)) return { revision: 0, draft: null, confirmed: null, history: [] }
    return JSON.parse(readFileSync(path, 'utf8')) as ProfileState
  }
  private change(expected: number, update: (state: ProfileState) => void) {
    const state = this.read()
    if (state.revision !== expected) throw new HarnessError('画像已更新，请重新读取', 'VERSION_CONFLICT')
    update(state)
    state.revision++
    const temp = join(this.directory, `.profile-${randomUUID()}`)
    writeFileSync(temp, JSON.stringify(state), { flag: 'wx' })
    renameSync(temp, join(this.directory, 'profile.json'))
    return state
  }
  saveDraft(text: string, expected: number) {
    if (!text.trim() || Buffer.byteLength(text) > 128 * 1024) throw new HarnessError('画像草稿为空或超过 128 KiB', 'INVALID_DOSSIER')
    return this.change(expected, state => { state.draft = text })
  }
  confirm(expected: number) {
    return this.change(expected, state => {
      if (state.draft === null) throw new HarnessError('尚无待确认画像', 'NO_DOSSIER_DRAFT')
      if (state.confirmed) state.history = [state.confirmed, ...state.history].slice(0, 20)
      state.confirmed = { revision: expected + 1, text: state.draft }
      state.draft = null
    })
  }
}
