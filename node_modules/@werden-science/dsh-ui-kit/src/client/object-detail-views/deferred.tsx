import { useEffect, useRef, useState } from 'react'
import type { FileDescriptor, ObjectDetail, ObjectDetailFile } from '@werden-science/dsh-contracts'
import { Alert, AlertDescription } from '../registry/ui/alert.tsx'
import { Button } from '../registry/ui/button.tsx'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../registry/ui/select.tsx'
import { snapshotFiles } from './files.ts'

export type FileLoader = (fileId: string, signal: AbortSignal) => Promise<ObjectDetailFile>

/** Mounted under the selected stage. Leaving it cancels the read even if the transport ignores abort. */
export function DeferredFiles({ detail, load, onFile }: {
  detail: ObjectDetail; load: FileLoader; onFile: (file: ObjectDetailFile) => void
}) {
  const pending = useRef<AbortController | null>(null)
  const [active, setActive] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string>()
  useEffect(() => () => { pending.current?.abort(); pending.current = null }, [detail.snapshotKey])
  if (!detail.snapshotKey || detail.kind === 'patent' || detail.kind === 'deck' || detail.kind === 'survey') return null
  const menu = detail.fileIndex?.filter(f => !f.archive && f.state === 'available' && f.format !== 'unsupported' &&
    f.format !== 'office' && !detail.files.some(file => file.fileId === f.fileId)) ?? []
  const item = menu.find(f => f.fileId === active) ?? menu[0]
  if (!item) return null

  async function loadOne(entry: FileDescriptor) {
    if (pending.current) return
    const ac = new AbortController()
    pending.current = ac
    setFailure(undefined)
    setBusy(true)
    try {
      const file = await load(entry.fileId, ac.signal)
      ac.signal.throwIfAborted()
      if (!file.sha256 || file.fileId !== entry.fileId || file.name !== entry.name || file.size !== entry.size ||
        file.format !== entry.format || (entry.sha256 && file.sha256 !== entry.sha256) ||
        !snapshotFiles({ ...detail, files: [...detail.files, file] }).includes(file)) throw Error('文件与所选版本不匹配。')
      onFile(file)
    } catch (error) {
      if (!ac.signal.aborted) setFailure(error instanceof Error ? error.message : '无法读取此文件。')
    } finally {
      if (!ac.signal.aborted) { pending.current = null; setBusy(false) }
    }
  }

  return <div className="flex min-w-0 flex-wrap items-center gap-2">
    {menu.length > 1 && <Select value={item.fileId} disabled={busy} onValueChange={setActive}>
      <SelectTrigger size="sm" aria-label="未载入的文件" className="min-w-0 max-w-full"><SelectValue /></SelectTrigger>
      <SelectContent>{menu.map(f => <SelectItem key={f.fileId} value={f.fileId} className="max-w-72 wrap-anywhere">{f.name}</SelectItem>)}</SelectContent>
    </Select>}
    <Button type="button" variant="outline" size="sm" disabled={busy} className="h-auto max-w-full whitespace-normal"
      aria-label={`载入文件 ${item.name}`} onClick={() => void loadOne(item)}>
      {busy ? '正在读取…' : menu.length > 1 ? '载入文件' : `载入文件 ${item.name}`}
    </Button>
    {failure && <Alert><AlertDescription>{failure}</AlertDescription></Alert>}
  </div>
}
