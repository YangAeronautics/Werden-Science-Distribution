/**
 * Accept a bare RFC 6750 §2.1 b64token or a single pasted Bearer prefix.
 * Never join split tokens, decode the value or include it in an error message.
 * `undefined` is absent; `null` means a nonempty but malformed credential.
 */
export function normalizeBearerToken(value: string | undefined): string | null | undefined {
  const input = value?.trim()
  if (!input) return undefined
  if (input.length > 8192) return null
  const token = input.replace(/^Bearer[ \t]+/i, '')
  return !/^Bearer$/i.test(token) && /^[a-zA-Z0-9._~+/-]+=*$/.test(token) ? token : null
}
