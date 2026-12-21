import { createAssistantMessage, createUserMessage } from '@deepseek-ai/dsh-llm'
import type { ContextFormed } from '@deepseek-ai/dsh-llm'
import type { Session, SessionEventInput } from '@deepseek-ai/dsh-session'
import type { DialogueTurn } from './transcript.ts'

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'foreign-session': {
      kind: 'foreign-session'
      origin: 'claude-code' | 'codex'
      foreignSessionId: string
    } & ContextFormed
  }
}

export interface Continuation {
  readonly history: readonly DialogueTurn[]
  readonly prompt?: string
}

/** A trailing user turn becomes the live prompt. An explicit instruction is a new prompt after the whole transcript. */
export function splitContinuation(turns: readonly DialogueTurn[], instruction?: string): Continuation {
  const next = instruction?.trim()
  if (next) return { history: turns, prompt: next }
  const last = turns.at(-1)
  if (last?.role === 'user') return { history: turns.slice(0, -1), prompt: last.text }
  return { history: turns }
}

export function appendImportedHistory(session: Session, turns: readonly DialogueTurn[], origin: 'claude-code' | 'codex', foreignSessionId: string): number {
  let turn = 0
  let index = 0
  let written = 0
  while (index < turns.length) {
    const users: DialogueTurn[] = []
    while (turns[index]?.role === 'user') {
      const current = turns[index]
      if (!current) break
      users.push(current)
      index += 1
    }
    const assistant = turns[index]?.role === 'assistant' ? turns[index] : undefined
    if (assistant) index += 1
    if (users.length === 0 && !assistant) break
    const inputs: SessionEventInput[] = [['turn/start', { turn }]]
    for (const part of users) {
      inputs.push(['user/message', createUserMessage({
        content: [{ type: 'text', text: part.text }],
        source: { kind: 'foreign-session', origin, foreignSessionId, form: 'recall' },
      }), { surfaceOp: 'append' }])
      written += 1
    }
    if (assistant) {
      inputs.push(['step/start', { turn, step: 0 }])
      inputs.push(['assistant/message', {
        turn,
        step: 0,
        message: createAssistantMessage({
          content: [{ type: 'text', text: assistant.text }],
          source: { provider: 'imported', model: origin },
        }),
        stream: [{ type: 'text-chunks', time0: 0, index: 0, dt: [0], texts: [assistant.text] }],
      }, { surfaceOp: 'append' }])
      inputs.push(['step/end', { turn, step: 0 }])
      written += 1
    }
    inputs.push(['turn/end', { turn, reason: { kind: 'completed' } }])
    session.append(inputs)
    turn += 1
  }
  return written
}
