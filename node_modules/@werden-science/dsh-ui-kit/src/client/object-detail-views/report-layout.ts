import type { ExperimentReportView, FindingGroupView, ReportCandidate, ReportGroupInput, ReportRefInput } from '@werden-science/dsh-contracts'

/** A mutation contains only the server-issued identities, never captions from the Figure,
 * run measurements, paths, permissions, candidate metadata or a confirmation decision. */
export function reference({ kind, objectId, itemId, sha256 }: ReportRefInput): ReportRefInput {
  return { kind, objectId, itemId, sha256 }
}

export function groupInput(group: ReportGroupInput): ReportGroupInput {
  return { id: group.id, heading: group.heading, refs: group.refs.map(reference),
    ...(group.captionOverride?.trim() && { captionOverride: group.captionOverride }),
    ...(group.interpretation?.trim() && { interpretation: group.interpretation }) }
}

export function sameSource(a: ReportRefInput, b: ReportRefInput) {
  return a.kind === b.kind && a.objectId === b.objectId && a.itemId === b.itemId
}

export function currentGroup(refs: readonly ReportRefInput[], candidates: readonly ReportCandidate[]) {
  const matched: ReportRefInput[] = []
  for (const ref of refs) {
    const source = candidates.find(c => sameSource(ref, c))
    if (!source || matched.some(r => sameSource(r, source))) return undefined
    matched.push(reference(source))
  }
  return matched
}

export function editAllowed(report: ExperimentReportView) {
  return report.editable && !!report.layoutHash && (report.groups.length > 0 || report.candidates.length > 0)
    && report.groups.every(g => g.refs.every(ref => ref.available))
}

export function hasChanges(groups: readonly ReportGroupInput[], persisted: readonly FindingGroupView[]) {
  return JSON.stringify(groups.map(groupInput)) !== JSON.stringify(persisted.map(groupInput))
}

export function changesMeaning(groups: readonly ReportGroupInput[], persisted: readonly FindingGroupView[]) {
  return groups.some(g => {
    const prior = persisted.find(old => old.id === g.id)
    return !prior || JSON.stringify(groupInput(g)) !== JSON.stringify(groupInput(prior))
  })
}

export function moveGroup(groups: readonly ReportGroupInput[], from: number, step: -1 | 1) {
  const target = from + step
  if (!groups[from] || !groups[target]) return groups
  const result = [...groups]
  result.splice(target, 0, ...result.splice(from, 1))
  return result
}
