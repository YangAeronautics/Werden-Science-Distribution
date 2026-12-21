import type { ReactNode } from 'react'
import type { TopicIntakeProps } from './topic-intake/shared.tsx'

export type WerdenUiSeat = 'capability.module' | 'settings.section' | 'topic.sessionLibrary'
export interface WerdenUiInputs {
  readonly intake?: TopicIntakeProps
  readonly storageRevision?: number
  readonly topics: readonly { id: string; title: string }[]
  readonly agents: readonly { id: string; name: string }[]
}
export interface WerdenUiContribution {
  readonly seat: WerdenUiSeat
  readonly id: string
  readonly title: string
  /** Optional asynchronous visibility check, cancelled on workbench exit or host refresh. */
  readonly available?: (signal: AbortSignal) => Promise<boolean>
  readonly render: (inputs: WerdenUiInputs) => ReactNode
}

export class WerdenUiRegistry {
  private rows: readonly WerdenUiContribution[] = []
  private readonly listeners = new Set<() => void>()
  snapshot = () => this.rows
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  private update(rows: readonly WerdenUiContribution[]) {
    this.rows = rows
    for (const listener of this.listeners) listener()
  }
  register(row: WerdenUiContribution): () => void {
    if (!/^[a-z][a-z0-9-]{0,63}$/.test(row.id) || this.rows.some(x => x.seat === row.seat && x.id === row.id)) throw new Error('WERDEN_UI_CONTRIBUTION_INVALID')
    this.update([...this.rows, row])
    return () => {
      if (this.rows.includes(row)) this.update(this.rows.filter(r => r !== row))
    }
  }
}
