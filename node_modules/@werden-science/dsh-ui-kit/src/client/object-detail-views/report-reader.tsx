import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { ObjectDetail, ObjectDetailFile, ReportEvidenceView } from '@werden-science/dsh-contracts'
import { DocumentPreview } from '../registry/blocks/agent-ui/research-workbench/document-preview.tsx'
import { SheetPreview } from '../registry/blocks/agent-ui/research-workbench/document-sheet.tsx'
import { Button } from '../registry/ui/button.tsx'
import type { FileLoader } from './deferred.tsx'
import { Alert, AlertDescription } from '../registry/ui/alert.tsx'
import { CodeBlock, CodeBlockContent } from '../registry/ui/code-block.tsx'
import { ItemGroup, ItemTitle } from '../registry/ui/item.tsx'
import { renderRecord, type RecordBindings } from './render-records.tsx'
import {
  artifactField,
  hashField,
  listField,
  metricField,
  paramField,
  timestampField,
  type ReadingRecord,
} from './records.ts'
import { sheetSample, snapshotReader } from './files.ts'

/** Archived report bytes are not workspace files. Their address is bound to a particular
 * immutable evidence manifest; a similarly named file from the live experiment is not a substitute. */
function captured(detail: ObjectDetail, ref: ReportEvidenceView, key: 'file' | 'script') {
  const file = ref[key]
  if (!ref.available || !file || !/^[a-f0-9]{64}$/.test(ref.sha256) || !file.sha256 ||
    file.address !== `${detail.address}/report/${ref.sha256}/${key}/${file.name}`) return undefined
  if (key === 'script') {
    const expected = ref.table?.scriptSha256 ?? ref.claim?.l2Derived.scriptSha256
    return file.format === 'code' && (!expected || file.sha256 === expected) ? file : undefined
  }
  if (ref.kind === 'resultTable') return ref.table?.sha256 === file.sha256 && ref.table.format === file.format ? file : undefined
  return ref.kind === 'figure' && ['image', 'svg', 'pdf'].includes(file.format) && Boolean(ref.fileSha256) && file.sha256 === ref.fileSha256 ? file : undefined
}

function evidence(detail: ObjectDetail, ref: ReportEvidenceView): ReadingRecord[] {
  if (!ref.available) return [{ title: ref.reason || '此版来源不可取回' }]
  const claim = ref.claim, table = ref.table
  const rows: ReadingRecord[] = [{ title: ref.title, description: ref.reason, fields: {
    归档时修订: ref.revision, 来源指纹: hashField(ref.sha256), 当前指纹: hashField(ref.currentSha256),
    结果表: table?.tableId, 结果行数: table?.rowCount, 表指纹: hashField(table?.sha256),
    数值与单位: listField(claim?.l2Derived.derivedValues.map(v => `${v.label}：${v.value}${v.unit ?? ''}`)),
    输入指纹: hashField(table?.l1InputHash ?? claim?.l1Sources.l1CombinedHash),
    生成脚本: table?.generatedByScriptPath ?? claim?.l2Derived.scriptPath,
    脚本指纹: hashField(table?.scriptSha256 ?? claim?.l2Derived.scriptSha256),
  } }]
  const script = captured(detail, ref, 'script')
  if (script?.text) rows.push({ title: script.name, block: { kind: 'script', text: script.text } })
  for (const run of ref.runs ?? []) rows.push({ title: `归档运行 ${run.runId} · ${run.label}`, fields: {
    时间: timestampField(run.executedAt),
    环境: run.environment.summary,
    主要指标: metricField(run.headlineMetrics),
    参数: paramField(run.parameters),
    原始文件: artifactField(run.rawArtifacts.map(a => ({ label: a.label, path: a.pathOrDatasetId, sha256: a.sha256 }))),
  } })
  return rows
}

function RetainedFigure({ file }: { file: ObjectDetailFile }) {
  const reader = useMemo(() => snapshotReader(file), [file])
  return <div className="flex h-[48vh] min-h-64 min-w-0 flex-col">
    <DocumentPreview address={file.address} reader={reader} />
  </div>
}

/** Mounted only in the corresponding group. A rejected or stale request never reuses a current file. */
function ArchivedFile({ detail, item, part, load }: {
  detail: ObjectDetail; item: ReportEvidenceView; part: 'file' | 'script'; load: FileLoader | undefined
}) {
  const [retrieved, setRetrieved] = useState<ObjectDetailFile>()
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = useRef<AbortController | null>(null)
  useEffect(() => () => { pending.current?.abort(); pending.current = null }, [])
  const id = part === 'script' ? item.scriptId : item.fileId
  const entry = id && detail.fileIndex?.find(row => row.fileId === id && row.archive && row.state === 'available')
  const allowed = !!(entry && load && item.available && detail.snapshotKey)
  const file = captured(detail, allowed && retrieved?.fileId === id ? { ...item, [part]: retrieved } : item, part)
  const sample = useMemo(() => file && sheetSample(file), [file])
  async function obtain() {
    if (!id || !entry || !load || !allowed || pending.current) return
    const ac = new AbortController()
    pending.current = ac
    setBusy(true)
    setMessage('')
    try {
      const response = await load(id, ac.signal)
      ac.signal.throwIfAborted()
      if (response.fileId !== id || response.format !== entry.format || response.size !== entry.size || response.name !== entry.name ||
        !response.sha256 || response.sha256 !== entry.sha256 || !captured(detail, { ...item, [part]: response }, part)) {
        throw Error('归档来源与本版登记不匹配。')
      }
      setRetrieved(response)
    } catch (error) {
      if (!ac.signal.aborted) setMessage(error instanceof Error ? error.message : '此版来源不可取回。')
    } finally {
      if (!ac.signal.aborted) { setBusy(false); pending.current = null }
    }
  }
  if (!file) return <>
    {allowed && <Button type="button" variant="outline" size="sm" className="self-start" disabled={busy} onClick={() => void obtain()}>
      {busy ? '正在读取…' : part === 'script' ? '载入归档脚本' : '载入归档图表'}
    </Button>}
    {(message || !allowed) && <Alert><AlertDescription>{message || item.reason || '此版来源不可取回'}</AlertDescription></Alert>}
  </>
  if (part === 'file' && item.kind === 'figure') return <RetainedFigure key={file.address} file={file} />
  if (!sample) return <CodeBlock size="sm"><CodeBlockContent wrap>{file.text}</CodeBlockContent></CodeBlock>
  return <>
    <span className="text-xs text-muted-foreground">{item.itemId} · {sample.range}</span>
    <div className="flex max-h-[60vh] min-h-40 min-w-0 flex-col overflow-auto rounded-xl border border-border/70 bg-card" tabIndex={0}>
      <SheetPreview title={file.name} text={sample.text} delimiter={sample.delimiter} />
    </div>
  </>
}

export function renderFindings(detail: ObjectDetail<'experiment'>, ctx: RecordBindings, load?: FileLoader): ReactNode {
  if (!detail.report) return null
  const { groups, reason } = detail.report
  return <>
    {reason && <Alert><AlertDescription>{reason}</AlertDescription></Alert>}
    {groups.map(group => {
      const usable = group.refs.filter(ref => ref.available)
      const runIds = usable.flatMap(ref => ref.changed || ref.objectId !== detail.objectId ? [] :
        (ref.runs ?? []).flatMap(run => ref.sameRunIds?.includes(run.runId) ? [run.runId] : []))
      const caption = group.captionOverride ?? usable.map(ref => ref.caption).filter(Boolean).join('\n')
      return <section key={group.id} className="werden-detail-card flex min-w-0 flex-col gap-3 rounded-xl border border-border/75 bg-card p-4" aria-label={group.heading}>
        <ItemTitle role="heading" aria-level={3} className="max-w-full text-base font-semibold tracking-tight text-foreground">{group.heading}</ItemTitle>
        {(group.reason || group.changed) && <Alert><AlertDescription>{group.reason || '来源已更新，仍显示原记录'}
          {usable.map((ref, i) => ref.changeSummary && <span key={i}>{ref.title}：{ref.changeSummary}</span>)}
        </AlertDescription></Alert>}
        {group.refs.map((ref, index) => {
          if (!ref.available) return <Alert key={index}><AlertDescription>{ref.reason || '此版来源不可取回'}</AlertDescription></Alert>
          const key = `${index}:${ref.sha256}`
          return <Fragment key={key}>
            {ref.kind !== 'claim' && <ArchivedFile detail={detail} item={ref} part="file" load={load} />}
            {ref.scriptId && ctx.expanded.has(`group:${group.id}`) && <ArchivedFile detail={detail} item={ref} part="script" load={load} />}
          </Fragment>
        })}
        {caption && <p className="m-0 border-l-2 border-primary/35 pl-3 text-sm/relaxed whitespace-pre-wrap text-muted-foreground">{caption}</p>}
        {group.interpretation && <p className="m-0 text-sm/relaxed whitespace-pre-wrap text-foreground">{group.interpretation}</p>}
        {usable.map((ref, i) => ref.claim?.l3Statement.text && <p key={i} className="m-0 rounded-lg bg-muted/35 px-3 py-2 text-sm/relaxed text-foreground">{ref.claim.l3Statement.text}</p>)}
        {usable.length > 0 && <ItemGroup>{renderRecord({ title: '', runIds, fold: {
          label: '查看证据', records: group.refs.flatMap(ref => evidence(detail, ref)),
        } }, `group:${group.id}`, ctx)}</ItemGroup>}
      </section>
    })}
  </>
}
