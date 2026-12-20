import type { BuiltinPresetId } from './index.ts'

export type AgentRuntimeId = 'dsh-native' | 'claude-code' | 'codex'
export type AgentPermission = 'allow' | 'ask' | 'restrict' | 'deny'
export type AgentDepth = 0 | 1 | 2
export type AgentVisibility = 'topbar' | 'roster-only'
export type AgentIsolationMode = 'workspace-scoped' | 'isolated-dir' | 'git-worktree'

export interface AgentHierarchyConfig {
  /** No parent (or the supervisor) means L1, except for the supervisor itself (L0). */
  parentAgentId?: string | null
  /** Extra candidates; a dispatch resolver must still check depth, parentage and availability. */
  delegatableAgentIds?: string[]
  /** Explicit deny list, including for implicitly enrolled children. */
  disabledDelegatableAgentIds?: string[]
  maxConcurrentChildren?: number
}

export interface ExternalRuntimeConfig {
  isolation: AgentIsolationMode
  externalModel?: string
  reasoningEffort?: 'low' | 'medium' | 'high' | 'xhigh'
  turnTimeoutMs?: number
  keepOpen?: boolean
  enableOrchBridge?: boolean
  allowNetwork?: boolean
}

export interface AgentPackageMeta {
  version?: string
  author?: string
  license?: string
  tags?: string[]
  homepage?: string
  registryId?: string
}

export interface AgentProvenance {
  source: string
  sourceRepo: string
  sourceCommit: string
  sourcePath: string
  license: string
  converter: string
  importedAt: string
  dependencies: string[]
  permissionsMapped: boolean
}

export interface WerdenAgentSpec {
  id: string
  name: string
  role: string
  kind: 'builtin' | 'custom' | 'external'
  baseBuiltinId?: BuiltinPresetId
  runtime: AgentRuntimeId
  mode: 'primary' | 'subagent' | 'all'
  visibility?: AgentVisibility
  model: string
  tone: number
  skills: string[]
  plugins: string[]
  mcpServers: string[]
  permissions: {
    default: AgentPermission
    write_werden_dir: 'deny'
    mcp: AgentPermission
    overrides: Record<string, AgentPermission>
  }
  systemPrompt: string
  hierarchy?: AgentHierarchyConfig
  runtimeConfig?: ExternalRuntimeConfig
  packageMeta?: AgentPackageMeta
  provenance?: AgentProvenance
}

export interface AgentRevision extends WerdenAgentSpec {
  revision: number
  updatedAt: string
  archived: boolean
  isModified: boolean
}
