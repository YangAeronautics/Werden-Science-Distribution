/**
 * Clean-room Content-Disposition filename parser for the bundled PDF.js client.
 *
 * This module is Werden-Science original code (MIT). The build injects this
 * implementation into the PDF.js client bundle and replaces the corresponding
 * source-map entry, so no adapted third-party filename parser is shipped.
 * Behavior is covered by the regression corpus in tests/clean-room-vendor.spec.ts.
 */

export function getFilenameFromContentDispositionHeader(contentDisposition: string): string {
  let needsEncodingFixup = true

  function isSpace(character: string): boolean {
    return /\s/.test(character)
  }

  function skipSpace(input: string, index: number): number {
    let cursor = index
    while (cursor < input.length && isSpace(input[cursor]!)) cursor += 1
    return cursor
  }

  function matchesWord(input: string, index: number, word: string): boolean {
    if (index + word.length > input.length) return false
    return input.slice(index, index + word.length).toLowerCase() === word
  }

  function captureParamValue(input: string, index: number): { raw: string; end: number } | null {
    if (index >= input.length) return null
    const first = input[index]!
    if (first === '"') {
      let cursor = index + 1
      let units = 0
      while (cursor < input.length) {
        const character = input[cursor]!
        if (character === '"') {
          if (units === 0) return null
          return { raw: input.slice(index, cursor + 1), end: cursor + 1 }
        }
        if (character === '\\') {
          if (cursor + 1 < input.length && input[cursor + 1] === '"') cursor += 2
          else cursor += 1
          units += 1
          continue
        }
        cursor += 1
        units += 1
      }
      if (units === 0) return null
      return { raw: input.slice(index), end: input.length }
    }
    if (first === ';' || isSpace(first)) return null
    let cursor = index + 1
    while (cursor < input.length && input[cursor] !== ';' && !isSpace(input[cursor]!)) cursor += 1
    return { raw: input.slice(index, cursor), end: cursor }
  }

  function parseSimpleAttribute(
    input: string,
    attributeStart: number,
    name: string,
  ): { raw: string; end: number } | null {
    if (!matchesWord(input, attributeStart, name)) return null
    let cursor = skipSpace(input, attributeStart + name.length)
    if (input[cursor] !== '=') return null
    cursor = skipSpace(input, cursor + 1)
    return captureParamValue(input, cursor)
  }

  /** Replicates the tolerant left-to-right scan over `^|;` boundaries. */
  function findSimpleAttribute(input: string, name: string): string | null {
    let searchFrom = 0
    while (true) {
      let boundary: number
      if (searchFrom === 0) {
        boundary = 0
      } else {
        boundary = input.indexOf(';', searchFrom)
        if (boundary === -1) return null
      }
      const candidates: number[] = []
      if (boundary === 0) {
        candidates.push(skipSpace(input, 0))
        if (input[0] === ';') candidates.push(skipSpace(input, 1))
      } else {
        candidates.push(skipSpace(input, boundary + 1))
      }
      for (const attributeStart of candidates) {
        const captured = parseSimpleAttribute(input, attributeStart, name)
        if (captured) return captured.raw
      }
      searchFrom = boundary === 0 ? 1 : boundary + 1
    }
  }

  function removeBackslashEscapes(value: string): string {
    let decoded = ''
    let cursor = 0
    while (cursor < value.length) {
      const character = value[cursor]!
      if (character === '\\' && cursor + 1 < value.length) {
        const next = value[cursor + 1]!
        if (next !== '\n' && next !== '\r' && next !== '\u2028' && next !== '\u2029') {
          decoded += next
          cursor += 2
          continue
        }
      }
      decoded += character
      cursor += 1
    }
    return decoded
  }

  function unquoteParam(value: string): string {
    if (!value.startsWith('"')) return value
    const inner = value.slice(1)
    const segments: string[] = []
    let cursor = 0
    while (true) {
      const separator = inner.indexOf('\\"', cursor)
      if (separator === -1) {
        segments.push(inner.slice(cursor))
        break
      }
      segments.push(inner.slice(cursor, separator))
      cursor = separator + 2
    }
    const decoded: string[] = []
    for (const segment of segments) {
      const quoteAt = segment.indexOf('"')
      if (quoteAt !== -1) {
        decoded.push(removeBackslashEscapes(segment.slice(0, quoteAt)))
        break
      }
      decoded.push(removeBackslashEscapes(segment))
    }
    return decoded.join('"')
  }

  function byteArrayFromString(value: string): Uint8Array {
    const bytes = new Uint8Array(value.length)
    for (let index = 0; index < value.length; index += 1) {
      bytes[index] = value.charCodeAt(index) & 0xff
    }
    return bytes
  }

  function decodeQEncoding(value: string): string {
    const spaced = value.replaceAll('_', ' ')
    let output = ''
    let cursor = 0
    while (cursor < spaced.length) {
      if (spaced[cursor] === '=' && /^[0-9a-fA-F]{2}$/.test(spaced.slice(cursor + 1, cursor + 3))) {
        output += String.fromCharCode(Number.parseInt(spaced.slice(cursor + 1, cursor + 3), 16))
        cursor += 3
        continue
      }
      output += spaced[cursor]!
      cursor += 1
    }
    return output
  }

  function hasHighLatin1Byte(value: string): boolean {
    for (let index = 0; index < value.length; index += 1) {
      const code = value.charCodeAt(index)
      if (code >= 0x80 && code <= 0xff) return true
    }
    return false
  }

  function hasEncodedWordBlocker(value: string): boolean {
    for (let index = 0; index < value.length; index += 1) {
      const code = value.charCodeAt(index)
      if (code <= 0x19 || (code >= 0x80 && code <= 0xff)) return true
    }
    return false
  }

  function decodeWithCharset(encoding: string, value: string): string {
    if (!encoding || value.length === 0) return value
    for (let index = 0; index < value.length; index += 1) {
      if (value.charCodeAt(index) > 0xff) return value
    }
    try {
      const decoder = new TextDecoder(encoding, { fatal: true })
      const decoded = decoder.decode(byteArrayFromString(value))
      needsEncodingFixup = false
      return decoded
    } catch (_decodeFailure) {
      return value
    }
  }

  function repairEncoding(value: string): string {
    if (needsEncodingFixup && hasHighLatin1Byte(value)) {
      let fixed = decodeWithCharset('utf-8', value)
      if (needsEncodingFixup) fixed = decodeWithCharset('iso-8859-1', fixed)
      return fixed
    }
    return value
  }

  function decodeExtendedValue(extendedValue: string): string {
    const encodingEnd = extendedValue.indexOf("'")
    if (encodingEnd === -1) return extendedValue
    const encoding = extendedValue.slice(0, encodingEnd)
    const languageAndValue = extendedValue.slice(encodingEnd + 1)
    const nextQuote = languageAndValue.indexOf("'")
    const value = nextQuote === -1 ? languageAndValue : languageAndValue.slice(nextQuote + 1)
    return decodeWithCharset(encoding, value)
  }

  function decodeEncodedWords(value: string): string {
    if (!value.startsWith('=?') || hasEncodedWordBlocker(value)) return value
    let output = ''
    let cursor = 0
    while (cursor < value.length) {
      const start = value.indexOf('=?', cursor)
      if (start === -1) {
        output += value.slice(cursor)
        break
      }
      output += value.slice(cursor, start)
      let probe = start + 2
      while (probe < value.length && /[\w-]/.test(value[probe]!)) probe += 1
      if (value[probe] !== '?') {
        output += value.slice(start, start + 2)
        cursor = start + 2
        continue
      }
      const charset = value.slice(start + 2, probe)
      probe += 1
      const encoding = value[probe]
      if (encoding !== 'q' && encoding !== 'Q' && encoding !== 'b' && encoding !== 'B') {
        output += value.slice(start, start + 2)
        cursor = start + 2
        continue
      }
      probe += 1
      if (value[probe] !== '?') {
        output += value.slice(start, start + 2)
        cursor = start + 2
        continue
      }
      probe += 1
      let textEnd = probe
      let found = false
      while (textEnd < value.length) {
        if (value[textEnd] === '?') {
          if (value[textEnd + 1] === '=') {
            found = true
            break
          }
          textEnd += 1
          continue
        }
        textEnd += 1
      }
      if (!found) {
        output += value.slice(start, start + 2)
        cursor = start + 2
        continue
      }
      let text = value.slice(probe, textEnd)
      if (encoding === 'q' || encoding === 'Q') {
        text = decodeQEncoding(text)
        output += decodeWithCharset(charset, text)
      } else {
        try {
          text = atob(text)
        } catch (_base64Failure) {
          // Keep the original text and decode it with the charset.
        }
        output += decodeWithCharset(charset, text)
      }
      cursor = textEnd + 2
    }
    return output
  }

  function collectContinuation(): string {
    const entries = new Map<number, [string, string]>()
    let searchFrom = 0
    scan: while (true) {
      let boundary: number
      if (searchFrom === 0) {
        boundary = 0
      } else {
        boundary = contentDisposition.indexOf(';', searchFrom)
        if (boundary === -1) break
      }
      const candidates: number[] = []
      if (boundary === 0) {
        candidates.push(skipSpace(contentDisposition, 0))
        if (contentDisposition[0] === ';') candidates.push(skipSpace(contentDisposition, 1))
      } else {
        candidates.push(skipSpace(contentDisposition, boundary + 1))
      }
      let consumed: { raw: string; end: number } | null = null
      for (const attributeStart of candidates) {
        if (!matchesWord(contentDisposition, attributeStart, 'filename*')) continue
        let probe = attributeStart + 'filename*'.length
        const digitsMatch = /^(?!0\d)\d+/.exec(contentDisposition.slice(probe))
        if (!digitsMatch) continue
        const digits = digitsMatch[0]
        probe += digits.length
        let starred = false
        if (contentDisposition[probe] === '*') {
          starred = true
          probe += 1
        }
        probe = skipSpace(contentDisposition, probe)
        if (contentDisposition[probe] !== '=') continue
        probe = skipSpace(contentDisposition, probe + 1)
        const captured = captureParamValue(contentDisposition, probe)
        if (!captured) continue
        const index = Number.parseInt(digits, 10)
        if (entries.has(index)) {
          if (index === 0) {
            consumed = captured
            searchFrom = captured.end
            break scan
          }
        } else {
          entries.set(index, [starred ? '*' : '', captured.raw])
        }
        consumed = captured
        break
      }
      searchFrom = consumed
        ? consumed.end
        : boundary === 0
          ? 1
          : boundary + 1
    }
    const parts: string[] = []
    for (let index = 0; ; index += 1) {
      const entry = entries.get(index)
      if (!entry) break
      const [starred, raw] = entry
      let part = unquoteParam(raw)
      if (starred) {
        part = unescape(part)
        if (index === 0) part = decodeExtendedValue(part)
      }
      parts.push(part)
    }
    return parts.join('')
  }

  const extended = findSimpleAttribute(contentDisposition, 'filename*')
  if (extended !== null) {
    let filename = unquoteParam(extended)
    filename = unescape(filename)
    filename = decodeExtendedValue(filename)
    filename = decodeEncodedWords(filename)
    return repairEncoding(filename)
  }

  const continuation = collectContinuation()
  if (continuation) {
    const filename = decodeEncodedWords(continuation)
    return repairEncoding(filename)
  }

  const plain = findSimpleAttribute(contentDisposition, 'filename')
  if (plain !== null) {
    let filename = unquoteParam(plain)
    filename = decodeEncodedWords(filename)
    return repairEncoding(filename)
  }

  return ''
}
