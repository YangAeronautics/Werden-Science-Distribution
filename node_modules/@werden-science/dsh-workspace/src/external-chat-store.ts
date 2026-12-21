import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { WorkspaceError } from './facts.ts'

export const EXTERNAL_CHAT_LIMITS = Object.freeze({ turns: 32, userBytes: 16 * 1024, assistantBytes: 64 * 1024 })
export type ExternalChatTurnStatus = 'running' | 'completed' | 'failed' | 'cancelled' | 'interrupted'
type TerminalStatus = Exclude<ExternalChatTurnStatus, 'running'>
export interface ExternalChatTurnFence {
  readonly sessionId: string
  readonly generation: number
  readonly token: string
}
export interface ExternalChatTurn {
  readonly generation: number
  readonly status: ExternalChatTurnStatus
  readonly userText: string
  readonly assistantText: string
  readonly assistantTruncated: boolean
  readonly startedAt: number
  readonly endedAt?: number
}
export interface ExternalChatSession {
  readonly sessionId: string
  readonly providerSessionId?: string
  readonly turns: readonly ExternalChatTurn[]
}
export interface ExternalChatStore {
  get(sessionId: string, includeArchived?: boolean): ExternalChatSession | undefined
  begin(sessionId: string, userText: string): ExternalChatTurnFence
  assignProviderSession(fence: ExternalChatTurnFence, providerSessionId: string): boolean
  appendAssistant(fence: ExternalChatTurnFence, delta: string): boolean
  finish(fence: ExternalChatTurnFence, outcome: { status: Exclude<TerminalStatus, 'interrupted'> }): boolean
}

interface TurnRow {
  generation: number
  status: ExternalChatTurnStatus
  provider_session_id: string | null
  user_text: string
  assistant_text: string
  assistant_truncated: number
  started_at: number
  ended_at: number | null
}

const columns = 'generation,status,provider_session_id,user_text,assistant_text,assistant_truncated,started_at,ended_at'
const schema = `
  CREATE TABLE IF NOT EXISTS external_chat_turns (
    session_id TEXT NOT NULL REFERENCES session_bindings(id),
    generation INTEGER NOT NULL CHECK (generation > 0),
    status TEXT NOT NULL CHECK (status IN ('running','completed','failed','cancelled','interrupted')),
    token TEXT,
    provider_session_id TEXT,
    user_text TEXT NOT NULL,
    assistant_text TEXT NOT NULL DEFAULT '',
    assistant_truncated INTEGER NOT NULL DEFAULT 0 CHECK (assistant_truncated IN (0,1)),
    started_at INTEGER NOT NULL,
    ended_at INTEGER,
    PRIMARY KEY (session_id,generation),
    CHECK ((status='running' AND token IS NOT NULL AND ended_at IS NULL) OR
           (status!='running' AND token IS NULL AND ended_at IS NOT NULL))
  );
  CREATE UNIQUE INDEX IF NOT EXISTS one_external_chat_turn ON external_chat_turns(session_id) WHERE status='running';
`

function utf8Prefix(text: string, limit: number) {
  let end = 0
  for (const char of text) {
    limit -= Buffer.byteLength(char)
    if (limit < 0) break
    end += char.length
  }
  return text.slice(0, end)
}

/** Owned by Facts. Only the turn API is exposed through the workspace service. */
export class SqlExternalChatStore implements ExternalChatStore {
  constructor(
    private readonly db: DatabaseSync,
    private readonly transaction: <T>(body: () => T) => T,
    private readonly eligible: (sessionId: string, includeArchived?: boolean) => boolean,
    private readonly changed: (sessionId: string) => void,
  ) {
    db.exec(schema)
    this.endRunning('interrupted')
  }

  get(sessionId: string, includeArchived = false): ExternalChatSession | undefined {
    if (!this.eligible(sessionId, includeArchived)) return undefined
    const rows = this.db.prepare(`SELECT ${columns} FROM external_chat_turns
      WHERE session_id=? ORDER BY generation DESC LIMIT ?`).all(sessionId, EXTERNAL_CHAT_LIMITS.turns) as unknown as TurnRow[]
    const providerSessionId = rows[0]?.provider_session_id
    return {
      sessionId,
      ...(providerSessionId === null || providerSessionId === undefined ? {} : { providerSessionId }),
      turns: rows.reverse().map(row => ({
        generation: row.generation,
        status: row.status,
        userText: row.user_text,
        assistantText: row.assistant_text,
        assistantTruncated: row.assistant_truncated === 1,
        startedAt: row.started_at,
        ...(row.ended_at === null ? {} : { endedAt: row.ended_at }),
      })),
    }
  }

  begin(sessionId: string, userText: string): ExternalChatTurnFence {
    if (typeof userText !== 'string' || userText.length > EXTERNAL_CHAT_LIMITS.userBytes ||
        Buffer.byteLength(userText) > EXTERNAL_CHAT_LIMITS.userBytes || userText.includes('\0') || !userText.trim()) {
      throw new WorkspaceError('INVALID_EXTERNAL_CHAT_TEXT', 'External chat requires non-empty user text within the size limit')
    }
    return this.transaction(() => {
      if (!this.eligible(sessionId)) throw new WorkspaceError('INVALID_EXTERNAL_CHAT_SESSION', 'An active direct external session is required')
      const previous = this.db.prepare(`SELECT generation,status,provider_session_id FROM external_chat_turns
        WHERE session_id=? ORDER BY generation DESC LIMIT 1`).get(sessionId)
      if (previous?.status === 'running') throw new WorkspaceError('EXTERNAL_CHAT_BUSY', 'An external chat turn is already running')
      const generation = Number(previous?.generation ?? 0) + 1
      if (!Number.isSafeInteger(generation)) throw new WorkspaceError('EXTERNAL_CHAT_GENERATION_EXHAUSTED', 'External chat generation limit reached')
      const token = randomUUID()
      // Copy the assigned ID forward before pruning so it outlives the turn that assigned it.
      this.db.prepare(`INSERT INTO external_chat_turns
        (session_id,generation,status,token,provider_session_id,user_text,started_at) VALUES (?,?,'running',?,?,?,?)`)
        .run(sessionId, generation, token, previous?.provider_session_id ?? null, userText, Date.now())
      this.db.prepare('DELETE FROM external_chat_turns WHERE session_id=? AND generation<=?')
        .run(sessionId, generation - EXTERNAL_CHAT_LIMITS.turns)
      this.changed(sessionId)
      return { sessionId, generation, token }
    })
  }

  private running(fence: ExternalChatTurnFence): TurnRow | undefined {
    if (!this.eligible(fence.sessionId)) return undefined
    return this.db.prepare(`SELECT ${columns} FROM external_chat_turns
      WHERE session_id=? AND generation=? AND status='running' AND token=?`)
      .get(fence.sessionId, fence.generation, fence.token) as unknown as TurnRow | undefined
  }

  assignProviderSession(fence: ExternalChatTurnFence, providerSessionId: string): boolean {
    return this.transaction(() => {
      const row = this.running(fence)
      if (!row) return false
      if (typeof providerSessionId !== 'string' || !/^[A-Za-z0-9_][A-Za-z0-9._:-]{0,511}$/.test(providerSessionId)) {
        throw new WorkspaceError('INVALID_PROVIDER_SESSION_ID', 'External provider session ID must be an opaque identifier')
      }
      if (row.provider_session_id === providerSessionId) return true
      if (row.provider_session_id !== null) throw new WorkspaceError('PROVIDER_SESSION_CONFLICT', 'External provider session ID is already assigned')
      this.db.prepare('UPDATE external_chat_turns SET provider_session_id=? WHERE session_id=? AND generation=?')
        .run(providerSessionId, fence.sessionId, fence.generation)
      this.changed(fence.sessionId)
      return true
    })
  }

  appendAssistant(fence: ExternalChatTurnFence, delta: string): boolean {
    return this.transaction(() => {
      const row = this.running(fence)
      if (!row) return false
      if (typeof delta !== 'string') throw new WorkspaceError('INVALID_EXTERNAL_CHAT_TEXT', 'External chat only accepts assistant text')
      if (!delta || row.assistant_truncated) return true
      // Replace NUL before SQLite text reads; encoding U+FFFD uses three bytes.
      const available = EXTERNAL_CHAT_LIMITS.assistantBytes - Buffer.byteLength(row.assistant_text)
      const candidate = delta.slice(0, available + 2).replaceAll('\0', '\uFFFD')
      const bounded = utf8Prefix(candidate, available)
      const truncated = candidate.length < delta.length || bounded.length < candidate.length
      this.db.prepare('UPDATE external_chat_turns SET assistant_text=?,assistant_truncated=? WHERE session_id=? AND generation=?')
        .run(row.assistant_text + bounded, Number(truncated), fence.sessionId, fence.generation)
      this.changed(fence.sessionId)
      return true
    })
  }

  finish(fence: ExternalChatTurnFence, outcome: { status: Exclude<TerminalStatus, 'interrupted'> }): boolean {
    return this.transaction(() => {
      if (!this.running(fence)) return false
      const { status } = outcome
      if (status !== 'completed' && status !== 'failed' && status !== 'cancelled') {
        throw new WorkspaceError('INVALID_EXTERNAL_CHAT_OUTCOME', 'Invalid terminal outcome for a direct external turn')
      }
      this.db.prepare('UPDATE external_chat_turns SET status=?,token=NULL,ended_at=? WHERE session_id=? AND generation=?')
        .run(status, Date.now(), fence.sessionId, fence.generation)
      this.changed(fence.sessionId)
      return true
    })
  }

  /** Joining the caller's archive transaction prevents any later callback from reviving the turn. */
  cancelSession(sessionId: string) { this.endRunning('cancelled', 'AND session_id=?', sessionId) }
  cancelTopic(topicId: string) {
    this.endRunning('cancelled', 'AND session_id IN (SELECT id FROM session_bindings WHERE topic_id=?)', topicId)
  }

  private endRunning(status: 'cancelled' | 'interrupted', scope = '', ...params: string[]) {
    const rows = this.db.prepare(`UPDATE external_chat_turns SET status=?,token=NULL,ended_at=? WHERE status='running' ${scope}
      RETURNING session_id`).all(status, Date.now(), ...params)
    for (const row of rows) this.changed(String(row.session_id))
  }
}
