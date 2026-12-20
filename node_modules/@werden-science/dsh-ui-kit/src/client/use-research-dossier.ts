import { useCallback, useEffect, useRef, useState } from 'react'
import type { BridgeContributionRow, BridgeDossierMetrics } from '@werden-science/dsh-contracts'
import type { ResearchDossierMetrics } from './registry/blocks/agent-ui/research-workbench/research-types.ts'
import { request } from './hub-http.ts'

const statuses = new Set(['pending', 'running', 'waiting_approval', 'completed', 'failed', 'interrupted', 'unknown'])
const count = (n: number) => Number.isSafeInteger(n) && n >= 0
const timestamp = (n: number) => count(n) && n > 0 && n <= 8.64e15
function validRow(row: BridgeContributionRow) {
  return row && timestamp(row.startedAt) && statuses.has(row.status)
    && [row.id, row.agentId, row.agentName].every(s => typeof s === 'string' && s.length > 0)
    && typeof row.summary === 'string'
    && [row.model, row.topicId, row.topicTitle, row.sessionId, row.objectTitle, row.parentAgentId, row.parentAgentName, row.degradedReason]
      .every(s => s === null || typeof s === 'string')
    && [row.tokensIn, row.tokensOut, row.verifiedAnchors, row.deliverables, row.durationMs, row.ttftMs].every(n => n === null || count(n))
    && [row.costCny, row.tokensPerSecond].every(n => n === null || (Number.isFinite(n) && n >= 0))
}

/** Reject incompatible snapshots as a whole. Missing rows are not an empty ledger. */
function checkedDossier(dto: BridgeDossierMetrics) {
  const ledger = dto?.ledger
  if (!ledger || !timestamp(ledger.asOf) || !Array.isArray(ledger.rows) || ledger.rows.length > 5000
    || ledger.rows.length !== dto.totalRuns || !ledger.rows.every(validRow)
    || new Set(ledger.rows.map(row => row.id)).size !== ledger.rows.length
    || typeof ledger.degraded !== 'boolean' || typeof ledger.truncated !== 'boolean'
    || !(ledger.reason === null || typeof ledger.reason === 'string')
    || ![dto.paperCount, dto.parsedPaperCount, dto.verifiedAnchorCount, dto.deliverableCount].every(count)
    || !(dto.totalTokens === null || count(dto.totalTokens))) throw new Error('运行账本格式不兼容')
  return dto
}

/** On-demand: do not load thousands of receipts on every unrelated workbench event. */
export function useResearchDossier(onOpenSession: (sessionId: string) => void, onStartConversation: () => void): ResearchDossierMetrics {
  const current = useRef<AbortController | null>(null)
  const [snapshot, setSnapshot] = useState<BridgeDossierMetrics | null>(null)
  const [loading, setLoading] = useState(true)
  useEffect(() => () => current.current?.abort(), [])
  const onRefresh = useCallback(() => {
    current.current?.abort()
    const ac = new AbortController()
    current.current = ac
    setLoading(true)
    void request<BridgeDossierMetrics>('dossier/metrics', undefined, ac.signal)
      .then(checkedDossier)
      .then(dto => { if (!ac.signal.aborted) setSnapshot(dto) })
      .catch(() => { if (!ac.signal.aborted) setSnapshot(null) })
      .finally(() => {
        if (!ac.signal.aborted) {
          current.current = null
          setLoading(false)
        }
      })
  }, [])
  const ledger = snapshot?.ledger
  return {
    papersCount: snapshot?.paperCount ?? 0,
    parsedPapersCount: snapshot?.parsedPaperCount ?? 0,
    deliverablesCount: snapshot?.deliverableCount ?? 0,
    anchors: { verified: snapshot?.verifiedAnchorCount ?? 0, stale: 0, abstractOnly: 0, unverified: 0 },
    totalTokens: snapshot?.totalTokens ?? null,
    totalSessions: ledger && !ledger.truncated ? new Set(ledger.rows.flatMap(row => row.sessionId ? [row.sessionId] : [])).size : null,
    ledger: {
      asOf: ledger?.asOf ?? 0,
      rows: ledger?.rows ?? [],
      truncated: ledger?.truncated ?? false,
      degraded: ledger?.degraded ?? !loading,
      reason: ledger ? ledger.reason : loading ? null : '未取得有效的账本快照，请刷新或检查科研服务。',
      loading, onRefresh, onOpenSession, onStartConversation,
    },
  }
}
