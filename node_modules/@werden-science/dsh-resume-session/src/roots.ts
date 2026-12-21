import { homedir } from 'node:os'
import { join } from 'node:path'
import type { ReadLimits } from './claude.ts'

export interface ResumeSettings extends ReadLimits {
  readonly claudeRoot: string
  readonly codexRoot: string
  readonly maxSessions: number
}

export function claudeRoot(configured: string): string {
  if (configured.trim() !== '') return configured
  const fromEnv = process.env.CLAUDE_CONFIG_DIR
  if (fromEnv && fromEnv.trim() !== '') return fromEnv
  return join(homedir(), '.claude')
}

export function codexRoot(configured: string): string {
  if (configured.trim() !== '') return configured
  const fromEnv = process.env.CODEX_HOME
  if (fromEnv && fromEnv.trim() !== '') return fromEnv
  return join(homedir(), '.codex')
}
