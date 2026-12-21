export interface DialogueTurn {
  readonly role: 'user' | 'assistant'
  readonly text: string
}

export interface SessionSummary {
  readonly id: string
  readonly title: string
  readonly updatedAt: string
  readonly cwd: string
}

export function jsonLines(text: string): { rows: unknown[], skipped: number } {
  const rows: unknown[] = []
  let skipped = 0
  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (trimmed === '') continue
    try {
      rows.push(JSON.parse(trimmed) as unknown)
    } catch (error) {
      if (error instanceof SyntaxError) {
        skipped += 1
        continue
      }
      throw error
    }
  }
  return { rows, skipped }
}

export function blockText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  const parts: string[] = []
  for (const block of content) {
    if (!block || typeof block !== 'object') continue
    const item = block as Record<string, unknown>
    if ((item.type === 'text' || item.type === 'output_text' || item.type === 'input_text') && typeof item.text === 'string') {
      parts.push(item.text)
    } else if (item.type === 'tool_use' && typeof item.name === 'string') {
      parts.push(`[tool ${item.name}]`)
    } else if (item.type === 'tool_result') {
      parts.push('[tool result]')
    }
  }
  return parts.filter(part => part.trim() !== '').join('\n')
}

export function tailTurns(turns: readonly DialogueTurn[], maxChars: number): { turns: DialogueTurn[], truncated: boolean } {
  const kept = [...turns]
  let total = kept.reduce((sum, turn) => sum + turn.text.length, 0)
  let truncated = false
  while (kept.length > 1 && total > maxChars) {
    const removed = kept.shift()
    total -= removed?.text.length ?? 0
    truncated = true
  }
  const first = kept[0]
  if (first && first.text.length > maxChars) {
    kept[0] = { role: first.role, text: first.text.slice(first.text.length - maxChars) }
    truncated = true
  }
  return { turns: kept, truncated }
}

export function clip(text: string, maxChars: number): { text: string, truncated: boolean } {
  if (text.length <= maxChars) return { text, truncated: false }
  return { text: text.slice(text.length - maxChars), truncated: true }
}
