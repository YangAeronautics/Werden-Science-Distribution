import { isManuscriptSourceRange, type ManuscriptSelection, type ObjectDetail, type ObjectDetailFile } from '@werden-science/dsh-contracts'

export interface SourceRange { start: number; end: number; quote: string }

/** A DOM position is usable only for an exact, untransformed source text node. Never search
 * for a quote to infer offsets; repeated words and CRLF line endings must stay unambiguous. */
export function sourceRange(container: HTMLElement, source: string): SourceRange | null {
  const selection = container.ownerDocument.getSelection()
  if (!selection || selection.rangeCount !== 1 || selection.isCollapsed) return null
  const range = selection.getRangeAt(0)
  if (range.startContainer !== range.endContainer || !container.contains(range.startContainer)
    || range.startContainer.nodeType !== 3 || range.startContainer.nodeValue !== source) return null
  return { start: range.startOffset, end: range.endOffset, quote: range.toString() }
}

export function checkedSelection(detail: ObjectDetail, file: ObjectDetailFile, range: SourceRange | null): ManuscriptSelection | undefined {
  if (!range || detail.kind !== 'manuscript' || !detail.snapshotKey || !file.text || !file.fileId || !file.sha256 ||
    !['text', 'tex', 'markdown'].includes(file.format) || (detail.source !== 'version' && detail.source !== 'draft')) return
  const descriptor = detail.fileIndex?.find(row => row.fileId === file.fileId)
  if (!descriptor || !['inline', 'available'].includes(descriptor.state) || descriptor.name !== file.name ||
    descriptor.size !== file.size || descriptor.format !== file.format || (descriptor.sha256 && descriptor.sha256 !== file.sha256)) return
  const { start, end, quote } = range
  if (!isManuscriptSourceRange(file.text, start, end) || file.text.slice(start, end) !== quote) return
  return { objectId: detail.objectId, topicId: detail.topicId, source: detail.source, version: detail.version,
    draftRevision: detail.draftRevision, snapshotKey: detail.snapshotKey, fileId: file.fileId, sha256: file.sha256,
    start, end, quote }
}
