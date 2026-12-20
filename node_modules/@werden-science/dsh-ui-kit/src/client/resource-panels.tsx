import { useCallback, useEffect, useState } from 'react'
import { request } from './hub-http.ts'
import { PaperReaderPanel } from './registry/blocks/agent-ui/research-workbench/paper-reader-panel.tsx'
import type { ResearchDetailTab, ResearchPaper, ResearchPaperReaderData, ResearchSentenceDetailPayload, ResearchTextMaterialEntry } from './registry/blocks/agent-ui/research-workbench/research-types.ts'

export async function loadPaperReader(paperId: string, signal?: AbortSignal): Promise<ResearchPaperReaderData> {
  const res = await request<ResearchPaperReaderData & { paper: ResearchPaper & { paperId?: string } }>(`papers/${encodeURIComponent(paperId)}/reader`, undefined, signal)
  return { ...res, paper: { ...res.paper, id: res.paper.id || res.paper.paperId || paperId } }
}

export function PaperResource({ paperId, anchor, onBack, onCurate, onSentence }: {
  paperId: string; anchor?: ResearchDetailTab; onBack: () => void
  onCurate: (id: string) => Promise<readonly ResearchTextMaterialEntry[]>
  onSentence: (payload: ResearchSentenceDetailPayload) => void
}) {
  const [data, setData] = useState<ResearchPaperReaderData>()
  const [error, setError] = useState('')
  useEffect(() => {
    const ac = new AbortController()
    void loadPaperReader(paperId, ac.signal).then(value => { if (!ac.signal.aborted) setData(value) })
      .catch(reason => { if (!ac.signal.aborted) setError(String(reason)) })
    return () => ac.abort()
  }, [paperId])
  const cached = useCallback(async () => data!, [data])
  return <>{anchor && <blockquote><strong>{anchor.sourceLabel}</strong><p>{anchor.paragraphs?.join('\n')}</p><small>{anchor.anchors?.[0]?.state}</small></blockquote>}
    {data ? <PaperReaderPanel paper={data.paper} onBack={onBack} onLoadReader={cached} onCuratePaperText={onCurate} onSelectSentence={onSentence} />
      : error ? <p role="alert">{error}</p> : <p role="status">正在读取论文…</p>}
  </>
}
