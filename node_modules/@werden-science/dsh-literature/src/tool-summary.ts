// Keep canonical values lossless for programmatic calls.
export function summary(...lines: string[]) {
  return [{ type: 'text' as const, text: lines.filter(Boolean).join('\n') }]
}

// A null version means the resource is unversioned. Verification counts only an audit.
export function deliverable(kind: 'file' | 'note' | 'material' | 'survey' | 'paper', address: string, title: string, subtitle: string,
  version: number | null = null, verifiedCount = 0, degradedReason = '') {
  return { kind: 'artifact', deliverableKind: kind, address, title: preview(title, 160), summary: preview(subtitle, 180), version, verifiedCount, degradedReason }
}

export function degradation(value: { degraded: boolean; reason: string }) {
  return value.degraded ? `降级：${value.reason}` : ''
}

export function preview(text: string, limit: number) {
  const line = text.replace(/\s+/gu, ' ').trim()
  return line.length > limit ? line.slice(0, limit - 1) + '…' : line
}
