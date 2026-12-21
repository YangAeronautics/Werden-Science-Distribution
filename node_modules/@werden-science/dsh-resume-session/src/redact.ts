const SECRET = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\bsk-[A-Za-z0-9_-]{8,}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{8,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{8,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bxox[baprs]-[A-Za-z0-9-]{8,}\b/g,
  /\b(Bearer\s+)[A-Za-z0-9._~+/-]{8,}/gi,
  /\b((?:api[_-]?key|secret|token|password|passwd)\s*[:=]\s*)(['"]?)[^\s'"]{6,}\2/gi,
]

export function redact(text: string): { text: string, redacted: boolean } {
  let redacted = false
  let next = text
  for (const pattern of SECRET) {
    next = next.replace(pattern, (match, label: string | undefined) => {
      redacted = true
      return typeof label === 'string' && match.startsWith(label.trim()) ? `${label}[REDACTED]` : '[REDACTED]'
    })
  }
  return { text: next, redacted }
}

export function seal(source: string, id: string, body: string): string {
  const safe = body.replaceAll('</foreign_session', '<\\/foreign_session')
  return `<foreign_session untrusted="true" source="${source}" id="${id}">\n${safe}\n</foreign_session>`
}
