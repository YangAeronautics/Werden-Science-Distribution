import type { IntakeFragment, IntakePreview, SourceRecord } from '@werden-science/dsh-contracts'
import { fault, hash, sanitize } from './common.ts'

export interface FragmentSet { fragments: IntakeFragment[]; reason?: string; partial?: boolean; turns?: number }
export type Selection = {
  cursor?: string; fragmentId?: string; fileId?: string
  mode?: 'all' | 'head' | 'tail' | 'range'; turns?: number; fromTurn?: number; toTurn?: number
}
export const PART_LENGTH = 1000
const MAX_PARTS = 3000

/** The offset is bound to a particular result order/revision, never used as a file address. */
export function page<T>(rows: T[], context: string, limit: number, cursor?: string, start = 0) {
  const mark = (n: number) => `${hash(context, String(n))}${String(n).padStart(8, '0')}`
  if (cursor !== undefined) {
    start = Number(cursor.slice(-8))
    if (!Number.isSafeInteger(start) || start < 0 || start >= rows.length || cursor !== mark(start)) throw fault('INVALID_CURSOR')
  }
  const end = start + limit
  return { items: rows.slice(start, end), ...(end < rows.length ? { next: mark(end) } : {}) }
}

export function appendParts(out: IntakeFragment[], at: Omit<IntakeFragment, 'id' | 'text'>, ordinal: number, text: string): boolean {
  for (let start = 0; start < text.length;) {
    if (out.length >= MAX_PARTS) return false
    let end = Math.min(start + PART_LENGTH, text.length)
    if (end < text.length && /[\ud800-\udbff]/.test(text[end - 1]!)) end--
    const part = text.slice(start, end)
    if (part.trim()) {
      const id = hash(at.sourceId, at.revision, at.fileId ?? '', String(ordinal), String(start), part)
      out.push({ ...at, id, text: part })
    }
    start = end
  }
  return true
}

export function sessionParts(record: SourceRecord, body: { messages: { role: 'user' | 'assistant'; text: string }[]; reason?: string; partial?: boolean }): FragmentSet {
  const fragments: IntakeFragment[] = []
  const title = sanitize(record.ref.title)
  let turn = 0
  for (const [index, { role, text }] of body.messages.entries()) {
    if (role === 'user' || turn === 0) turn++
    const label = `${title} · 第 ${turn} 回合`
    if (!appendParts(fragments, {
      sourceId: record.ref.id, revision: record.ref.revision, label, role, turnId: String(turn),
    }, index, sanitize(text))) return { fragments, reason: 'SOURCE_TRUNCATED', turns: turn }
  }
  return { fragments, turns: turn, ...(body.partial ? { partial: true } : {}), ...(body.reason ? { reason: body.reason } : {}) }
}

export function previewParts(record: SourceRecord, input: Selection, set: FragmentSet): IntakePreview {
  if (input.fragmentId !== undefined && input.cursor !== undefined) throw fault('INVALID_CURSOR')
  const mode = input.mode ?? 'all'
  const turns = set.fragments.map(part => Number(part.turnId)).filter(n => Number.isFinite(n) && n > 0)
  const first = turns.length ? Math.min(...turns) : 0
  const last = turns.length ? Math.max(...turns) : 0
  let rows = set.fragments
  let window: IntakePreview['window']
  let clipped = false
  if (mode !== 'all' && first > 0) {
    let from = first
    let to = last
    if (mode === 'head') to = Math.min(last, first + Math.max(1, Math.trunc(input.turns ?? 1)) - 1)
    else if (mode === 'tail') from = Math.max(first, last - Math.max(1, Math.trunc(input.turns ?? 1)) + 1)
    else {
      const asked = Math.trunc(input.fromTurn ?? first)
      const until = Math.trunc(input.toTurn ?? last)
      from = Math.max(first, asked)
      to = Math.min(last, until)
      if (from !== asked || to !== until) clipped = true
    }
    rows = from > to ? [] : set.fragments.filter(part => {
      const turn = Number(part.turnId)
      return Number.isFinite(turn) && turn >= from && turn <= to
    })
    const partial = set.partial === true
    window = { mode, from, to, ...(partial ? {} : { of: last }), partial }
  }
  const start = input.fragmentId === undefined ? 0 : rows.findIndex(f => f.id === input.fragmentId)
  if (start < 0) throw fault('SOURCE_CHANGED')
  const context = window ? hash(record.ref.id, record.ref.revision, input.fileId ?? '', window.mode, String(window.from), String(window.to))
    : hash(record.ref.id, record.ref.revision, input.fileId ?? '')
  const { items, ...rest } = page(rows, context, 20, input.cursor, start)
  const reason = clipped ? 'WINDOW_CLIPPED'
    : window?.partial && mode !== 'tail' ? 'WINDOW_PARTIAL'
      : set.reason ?? (items.length ? null : 'NO_TEXT')
  return { fragments: items, ...(window ? { window } : {}), ...rest, degraded: !!reason, reason }
}

/** A large file must not starve every other selected file (or a large source the other sources). */
export function interleave(groups: IntakeFragment[][], maxParts: number, maxChars: number): FragmentSet {
  const fragments: IntakeFragment[] = []
  let remaining = maxChars
  for (let i = 0; groups.some(g => g.length > i); i++) {
    for (const group of groups) {
      const part = group[i]
      if (!part) continue
      if (fragments.length >= maxParts || part.text.length > remaining) return { fragments, reason: 'SOURCE_TRUNCATED' }
      fragments.push(part)
      remaining -= part.text.length
    }
  }
  return { fragments }
}
