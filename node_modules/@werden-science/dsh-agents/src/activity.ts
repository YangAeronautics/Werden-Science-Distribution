import type { RunStatus } from '@werden-science/dsh-workspace'

/** Project a single host tool name into the office activity vocabulary. */
export function officeActivity(tool: string, status: RunStatus) {
  if (status === 'waiting_approval') return 'waiting_approval'
  if (status === 'failed' || status === 'interrupted') return 'error'
  if (status === 'completed' || status === 'pending') return 'idle'
  const name = tool.toLowerCase().replace(/^werden_/, '')
  if (/audit|review|critique/.test(name)) return 'reviewing'
  if (/^(?:plot|figure|latex|deck|presentation)_/.test(name)) return 'visualizing'
  if (/^(?:paper_|material_|library_search|survey_|pubmed|openalex|web_search|webfetch|web_fetch)/.test(name)) return 'literature'
  if (/^(?:bash|pwsh|edit|write|python|experiment_|claude-code|codex)/.test(name)) return 'coding'
  return 'idle'
}
