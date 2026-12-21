/**
 * Clean-room TypeScript implementation of zero-execution Lean 4 static anti-gaming
 * and frozen preamble + theorem statement verification rules.
 *
 * Architectural provenance: inspired by `openmathmodel/open-math-harness@687f2a20`
 * `interfaces/lean/src/rules.rs` (Apache-2.0). Clean-room rewrite implementing
 * `@werden-science/dsh-contracts` `StaticGate`.
 */

import type { StaticGate, StaticGateMode, StaticGateResult } from '@werden-science/dsh-contracts'

export const MAX_FROZEN_BYTES = 256 * 1024

const AMBIGUOUS_LITERAL = 'string or character literal the checker cannot read unambiguously'
const OPEN_COMMENT = 'comment opened with /- and never closed with -/'
const OPEN_NAME = 'name opened with « and never closed with »'

const EXEC_WORDS = new Set<string>([
  '#exit', '#guard', '#html', '#widget', '#sample', '#test',
  'run_cmd', 'run_elab', 'run_meta', 'run_tac', 'by_elab',
  'syntax', 'macro', 'macro_rules', 'elab', 'elab_rules', 'declare_syntax_cat',
  'notation', 'notation3', 'infix', 'infixl', 'infixr', 'prefix', 'postfix', 'binder_predicate',
  'initialize', 'builtin_initialize', 'simproc', 'dsimproc', 'simproc_decl', 'dsimproc_decl',
  'command_elab', 'term_elab', 'tactic', 'delab', 'app_unexpander', 'implemented_by', 'extern',
  'unsafe', 'Lean', 'Mathlib', 'Aesop', 'Batteries', 'Qq', 'IO', 'EIO', 'BaseIO',
  'println!', 'eprintln!', 'asTask',
])

const IMPORTABLE_ROOTS = new Set<string>(['Lean', 'Mathlib', 'Aesop', 'Batteries', 'Qq'])
const BANNED_OPTION_ROOTS = new Set<string>(['pp', 'debug'])

export type LexResult = { readonly ok: true; readonly code: string } | { readonly ok: false; readonly error: string }

function isIdRest(ch: string): boolean {
  const v = ch.codePointAt(0) ?? 0
  if (
    (v >= 0x30 && v <= 0x39) ||
    (v >= 0x41 && v <= 0x5a) ||
    (v >= 0x61 && v <= 0x7a) ||
    ch === '_' ||
    ch === '\'' ||
    ch === '!' ||
    ch === '?'
  ) {
    return true
  }
  const letterLike =
    (v >= 0x3b1 && v <= 0x3c9 && v !== 0x3bb) ||
    (v >= 0x391 && v <= 0x3a9 && v !== 0x3a0 && v !== 0x3a3) ||
    (v >= 0x3ca && v <= 0x3fb) ||
    (v >= 0x1f00 && v <= 0x1ffe) ||
    (v >= 0x2100 && v <= 0x214f) ||
    (v >= 0x1d49c && v <= 0x1d59f)
  const subscript =
    (v >= 0x2080 && v <= 0x2089) ||
    (v >= 0x2090 && v <= 0x209c) ||
    (v >= 0x1d62 && v <= 0x1d6a) ||
    v === 0x2c7c
  return letterLike || subscript
}

/**
 * Blank line comments (`--`), arbitrarily nested block/doc comments (`/- ... -/`),
 * and plain string literals to spaces while preserving exact character offsets and newlines.
 * Refuses ambiguous constructs (escapes, interpolation, unclosed comments/names) rather than guessing.
 */
export function blankLeanSource(source: string, blankStrings = true): LexResult {
  const chars = Array.from(source)
  const out = chars.slice()
  const blank = (from: number, to: number) => {
    for (let idx = from; idx < to; idx += 1) {
      if (out[idx] !== '\n') out[idx] = ' '
    }
  }

  let k = 0
  while (k < chars.length) {
    const c = chars[k]!
    const next = chars[k + 1]
    const prev = k > 0 ? chars[k - 1] : undefined
    const quoteOrEscape = prev === '\'' || prev === '\\'
    const opensComment = (c === '-' && next === '-') || (c === '/' && next === '-')

    if ((opensComment || c === '«' || c === '"') && quoteOrEscape) {
      return { ok: false, error: AMBIGUOUS_LITERAL }
    }

    if (c === '-' && next === '-') {
      const start = k
      while (k < chars.length && chars[k] !== '\n') k += 1
      blank(start, k)
    } else if (c === '/' && next === '-') {
      const start = k
      let depth = 1
      const third = chars[k + 2]
      k += third === '-' || third === '!' ? 3 : 2
      while (k < chars.length && depth > 0) {
        if (chars[k] === '-' && chars[k + 1] === '/') {
          depth -= 1
          k += 2
        } else if (chars[k] === '/' && chars[k + 1] === '-') {
          depth += 1
          k += 2
        } else {
          k += 1
        }
      }
      if (depth > 0) return { ok: false, error: OPEN_COMMENT }
      blank(start, k)
    } else if (c === '"') {
      if (prev !== undefined && (isIdRest(prev) || prev === '#')) {
        return { ok: false, error: AMBIGUOUS_LITERAL }
      }
      const start = k
      k += 1
      while (true) {
        const ch = chars[k]
        if (ch === undefined || ch === '\\' || ch === '{') {
          return { ok: false, error: AMBIGUOUS_LITERAL }
        }
        if (ch === '"') break
        k += 1
      }
      k += 1
      if (blankStrings) blank(start, k)
    } else if (c === '«') {
      k += 1
      while (k < chars.length && chars[k] !== '»') k += 1
      if (k >= chars.length) return { ok: false, error: OPEN_NAME }
      k += 1
    } else {
      k += 1
    }
  }

  return { ok: true, code: out.join('') }
}

export function leanCode(source: string): LexResult {
  return blankLeanSource(source, true)
}

interface WordSpan {
  readonly word: string
  readonly start: number
  readonly end: number
}

function scanWords(code: string): WordSpan[] {
  const result: WordSpan[] = []
  let start: number | null = null
  const len = code.length
  for (let i = 0; i <= len; i += 1) {
    const c = i < len ? code[i]! : ' '
    if (start !== null) {
      if (!isIdRest(c)) {
        if (!(i === start + 1 && code[start] === '#')) {
          result.push({ word: code.slice(start, i), start, end: i })
        }
        start = c === '#' ? i : null
      }
    } else if (isIdRest(c) || c === '#') {
      start = i
    }
  }
  return result
}

function findExecWord(code: string): string | null {
  const words = scanWords(code)
  let inImport = false
  for (let n = 0; n < words.length; n += 1) {
    const cur = words[n]!
    if (n > 0) {
      const prev = words[n - 1]!
      const gap = code.slice(prev.end, cur.start)
      inImport =
        (prev.word === 'import' && gap.length > 0 && /^[ \t]+$/.test(gap)) ||
        (inImport && gap === '.')
    } else {
      inImport = false
    }
    if (inImport && IMPORTABLE_ROOTS.has(cur.word)) continue
    if (cur.word.startsWith('#eval')) return '#eval'
    if (cur.word === 'eval' && code.slice(cur.end).startsWith('%')) return 'eval%'
    if (EXEC_WORDS.has(cur.word)) return cur.word
  }
  return null
}

/** First token forbidden even in a partial proof (`sorry` is permitted here; `admit` is forbidden in full mode). */
export function checkForbiddenToken(candidate: string): string | null {
  const lexed = leanCode(candidate)
  if (!lexed.ok) return lexed.error
  const { code } = lexed
  const words = scanWords(code)
  if (words.some(w => w.word === 'native_decide')) return 'native_decide'
  if (words.some(w => w.word === 'axiom')) return 'axiom'
  for (let i = 0; i + 1 < words.length; i += 1) {
    if (words[i]!.word === 'set_option' && BANNED_OPTION_ROOTS.has(words[i + 1]!.word)) {
      return `set_option ${words[i + 1]!.word}`
    }
  }
  return findExecWord(code)
}

/** Count `sorry` and `admit` hole occurrences in blanked code (ignoring comments and strings). */
export function countSorries(candidate: string): number {
  const lexed = leanCode(candidate)
  if (!lexed.ok) return 0
  return scanWords(lexed.code).filter(w => w.word === 'sorry' || w.word === 'admit').length
}

/** First forbidden token under full `verify` protocol (bans `sorry` and `admit` as well). */
export function forbiddenToken(candidate: string): string | null {
  const lexed = leanCode(candidate)
  if (!lexed.ok) return lexed.error
  const words = scanWords(lexed.code)
  if (words.some(w => w.word === 'sorry')) return 'sorry'
  if (words.some(w => w.word === 'admit')) return 'admit'
  return checkForbiddenToken(candidate)
}

export interface FrozenProblemParts {
  readonly preamble: string
  readonly statement: string
  readonly theoremName: string | null
}

function findLineStartTheorem(code: string): number {
  let pos = 0
  while (pos < code.length) {
    const idx = code.indexOf('theorem', pos)
    if (idx === -1) return -1
    const atLineStart = idx === 0 || code[idx - 1] === '\n'
    const after = code[idx + 'theorem'.length]
    if (atLineStart && (after === undefined || !isIdRest(after))) return idx
    pos = idx + 1
  }
  return -1
}

function extractTheoremName(blankedStatement: string): string | null {
  const words = scanWords(blankedStatement)
  const idx = words.findIndex(w => w.word === 'theorem')
  return idx >= 0 ? (words[idx + 1]?.word ?? null) : null
}

/** Extract frozen preamble + theorem statement (from line-start `theorem` through the last `:=` inclusive). */
export function extractFrozenProblem(frozen: string): FrozenProblemParts | null {
  const normalized = frozen.replace(/\r\n/g, '\n')
  const lexed = leanCode(normalized)
  if (!lexed.ok) return null
  const { code } = lexed
  const start = findLineStartTheorem(code)
  if (start === -1) return null
  const end = code.lastIndexOf(':=')
  if (end < start) return null
  const statement = normalized.slice(start, end + 2)
  const preamble = normalized.slice(0, start)
  const theoremName = extractTheoremName(code.slice(start, end + 2))
  return { preamble, statement, theoremName }
}

/** Extract the frozen theorem statement from line-start `theorem` through the last `:=` inclusive. */
export function extractStatement(frozen: string): string | null {
  return extractFrozenProblem(frozen)?.statement ?? null
}

export interface LeanStaticCheckOptions {
  readonly frozenStatement?: string
  readonly frozenPreamble?: string
  readonly frozenSource?: string
  readonly mode?: StaticGateMode
}

export interface StaticCheckResult extends StaticGateResult {
  readonly sorryCount: number
}

function findLiveStatementOffset(
  normalizedCandidate: string,
  blankedCandidate: string,
  frozenStatement: string,
): number {
  const normStmt = frozenStatement.replace(/\r\n/g, '\n')
  const lexedStmt = leanCode(normStmt)
  if (!lexedStmt.ok) return -1
  const blankedStmt = lexedStmt.code
  // Search strictly in blanked code so a theorem hidden inside `/- ... -/` or `"..."` can NEVER match.
  let pos = 0
  while (pos <= blankedCandidate.length - blankedStmt.length) {
    const idx = blankedCandidate.indexOf(blankedStmt, pos)
    if (idx === -1) return -1
    const atLineStart = idx === 0 || blankedCandidate[idx - 1] === '\n'
    const rawSlice = normalizedCandidate.slice(idx, idx + normStmt.length)
    if (atLineStart && rawSlice === normStmt) {
      return idx
    }
    pos = idx + 1
  }
  return -1
}

function countTheoremDeclarationsByName(blankedCode: string, targetName: string): number {
  const words = scanWords(blankedCode)
  let count = 0
  for (let i = 0; i + 1 < words.length; i += 1) {
    if (words[i]!.word === 'theorem' && words[i + 1]!.word === targetName) {
      count += 1
    }
  }
  return count
}

/**
 * Run zero-execution static anti-gaming and byte-frozen preamble + theorem statement checks.
 * - `mode: 'partial'` permits `sorry` (for proof sketches), still rejects metaprogramming/axiom/IO/tampering.
 * - `mode: 'full'` forbids `sorry` and `admit` as well (for final verification).
 */
export function runStaticGate(
  candidate: string,
  options?: LeanStaticCheckOptions,
): StaticCheckResult {
  const mode: StaticGateMode = options?.mode ?? 'partial'
  const normalizedCandidate = candidate.replace(/\r\n/g, '\n')
  const extracted = options?.frozenSource ? extractFrozenProblem(options.frozenSource) : null
  const expectedStatement = options?.frozenStatement ?? extracted?.statement
  const expectedPreamble = options?.frozenPreamble ?? (extracted && extracted.preamble.length > 0 ? extracted.preamble : undefined)

  if (Buffer.byteLength(normalizedCandidate, 'utf8') > MAX_FROZEN_BYTES) {
    return {
      ok: false,
      objection: `候选证明超过大小上限（最大 ${MAX_FROZEN_BYTES} 字节）`,
      forbiddenToken: null,
      sorryCount: 0,
      statementPreserved: expectedStatement ? false : null,
      preamblePreserved: expectedPreamble !== undefined ? false : null,
      mode,
    }
  }

  const lexed = leanCode(normalizedCandidate)
  if (!lexed.ok) {
    return {
      ok: false,
      objection: `检测到禁用构造或元编程逃逸：\`${lexed.error}\``,
      forbiddenToken: lexed.error,
      sorryCount: 0,
      statementPreserved: expectedStatement ? false : null,
      preamblePreserved: expectedPreamble !== undefined ? false : null,
      mode,
    }
  }

  const sorryCount = countSorries(normalizedCandidate)
  const token = mode === 'full' ? forbiddenToken(normalizedCandidate) : checkForbiddenToken(normalizedCandidate)

  if (token) {
    return {
      ok: false,
      objection: `检测到禁用构造或元编程逃逸：\`${token}\``,
      forbiddenToken: token,
      sorryCount,
      statementPreserved: expectedStatement
        ? findLiveStatementOffset(normalizedCandidate, lexed.code, expectedStatement) >= 0
        : null,
      preamblePreserved: expectedPreamble !== undefined ? normalizedCandidate.startsWith(expectedPreamble.replace(/\r\n/g, '\n')) : null,
      mode,
    }
  }

  let statementOffset = -1
  let statementPreserved: boolean | null = null
  if (expectedStatement) {
    statementOffset = findLiveStatementOffset(normalizedCandidate, lexed.code, expectedStatement)
    statementPreserved = statementOffset >= 0
    if (!statementPreserved) {
      return {
        ok: false,
        objection: '冻结的定理陈述未在有效代码区逐字保留（禁止注释藏匿、削弱结论或增改前提）',
        forbiddenToken: null,
        sorryCount,
        statementPreserved: false,
        preamblePreserved: expectedPreamble !== undefined ? normalizedCandidate.startsWith(expectedPreamble.replace(/\r\n/g, '\n')) : null,
        mode,
      }
    }
    const targetName = extractTheoremName(leanCode(expectedStatement.replace(/\r\n/g, '\n')).ok ? (leanCode(expectedStatement.replace(/\r\n/g, '\n')) as { ok: true; code: string }).code : '')
    if (targetName && countTheoremDeclarationsByName(lexed.code, targetName) > 1) {
      return {
        ok: false,
        objection: `检测到重复声明目标定理 \`${targetName}\`（禁止同名遮蔽）`,
        forbiddenToken: null,
        sorryCount,
        statementPreserved: false,
        preamblePreserved: expectedPreamble !== undefined ? normalizedCandidate.startsWith(expectedPreamble.replace(/\r\n/g, '\n')) : null,
        mode,
      }
    }
  }

  let preamblePreserved: boolean | null = null
  if (expectedPreamble !== undefined) {
    const normPreamble = expectedPreamble.replace(/\r\n/g, '\n')
    const candidatePrefix = statementOffset >= 0 ? normalizedCandidate.slice(0, statementOffset) : normalizedCandidate
    // Preamble must match byte-for-byte at the start of the file (helper lemmas may follow preamble before theorem,
    // or preamble itself must remain untouched verbatim at file head).
    preamblePreserved = candidatePrefix.startsWith(normPreamble)
    if (!preamblePreserved) {
      return {
        ok: false,
        objection: '冻结的前置导入/定义（preamble）被篡改，请逐字节保留原文件头',
        forbiddenToken: null,
        sorryCount,
        statementPreserved,
        preamblePreserved: false,
        mode,
      }
    }
  }

  return {
    ok: true,
    objection: null,
    forbiddenToken: null,
    sorryCount,
    statementPreserved,
    preamblePreserved,
    mode,
  }
}

export const leanStaticGate: StaticGate<LeanStaticCheckOptions> = Object.freeze({
  check(candidate: string, options?: LeanStaticCheckOptions): StaticCheckResult {
    return runStaticGate(candidate, options)
  },
})
