import { useEffect, useRef, useState } from 'react'
import {
  CheckCircle2Icon,
  CheckIcon,
  ClockIcon,
  CopyIcon,
  FileCode2Icon,
  FileJsonIcon,
  FileSpreadsheetIcon,
  FileTextIcon,
  HashIcon,
  AlertTriangleIcon,
  XCircleIcon,
} from 'lucide-react'
import { Badge } from '../registry/ui/badge.tsx'
import { cn } from '../registry/lib/utils.ts'
import {
  isStructuredField,
  type ArtifactEntry,
  type MetricEntry,
  type ReadingFieldValue,
  type StructuredFieldValue,
} from './records.ts'

export type SemanticTone = 'success' | 'warning' | 'destructive' | 'info' | 'neutral'

const ISO_TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/
const SHA256_RE = /^[a-f0-9]{64}$/i

const dateTimeFormatter = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
})

export function formatIsoTimestamp(iso: string): { display: string; raw: string } {
  const trimmed = iso.trim()
  if (!ISO_TIMESTAMP_RE.test(trimmed)) return { display: trimmed, raw: trimmed }
  const parsed = new Date(trimmed)
  if (Number.isNaN(parsed.getTime())) return { display: trimmed, raw: trimmed }
  return { display: dateTimeFormatter.format(parsed), raw: trimmed }
}

export function abbreviateHash(hash: string): string {
  const clean = hash.trim()
  if (clean.length <= 18) return clean
  return `${clean.slice(0, 8)}…${clean.slice(-6)}`
}

export function formatMetricNumber(value: number | string | boolean): { display: string; full: string } {
  if (typeof value === 'boolean') {
    const label = value ? '是' : '否'
    return { display: label, full: label }
  }
  if (typeof value === 'string') return { display: value, full: value }
  const full = String(value)
  if (!Number.isFinite(value) || Number.isInteger(value) || full.length <= 8) {
    return { display: full, full }
  }
  const abs = Math.abs(value)
  if (abs > 0 && (abs < 1e-4 || abs >= 1e7)) {
    return { display: value.toExponential(3), full }
  }
  return { display: Number(value.toPrecision(6)).toString(), full }
}

export function inferTone(label: string): SemanticTone {
  const text = label.trim()
  if (!text) return 'neutral'
  if (
    /^(已完成|已核验|通过|已锁板|得到支持|已复现|全文精读|研究者已确认|已定稿|就绪|已接受|一致|强|选刊匹配|已核对|有支持|未发现重叠|低)$/.test(text)
    || text.startsWith('通过 ·')
    || text.includes('已锁定')
  ) {
    return 'success'
  }
  if (
    /^(失败|未通过|越级声称|已证伪|原始事实未核验|已淘汰|死胡同|缺失|已过期|不匹配|CRITICAL|HIGH|MAJOR|高|影响高|有折损|拒绝)$/.test(text)
    || text.startsWith('未通过 ·')
    || text.includes('不符')
  ) {
    return 'destructive'
  }
  if (
    /^(警告|待核对|证据链待核对|待研究者确认|重跑后已过期|手工数据无佐证|存在复现差距|小修|大修|边界匹配|仅据摘要|运行中（记录）|运行中|黑马|黑马保送|建议修订|待修|待检查|未核对|影响中|中|噪声范围内|环境差异|缺少细节|尚无定论|待裁决|手工录入，无佐证)$/.test(text)
    || text.startsWith('警告 ·')
    || text.includes('需重新核查')
    || text.includes('待核查')
  ) {
    return 'warning'
  }
  if (
    /^(验证性实验|探索性实验|消融实验|复现实验|鲸吞 · 全景扫描|钓鱼 · 问题深挖|实验结果表|数据集|CSV|TSV|JSON|入围|建议入围|已选|迭代中|起草|润色|审计|已投稿|可提交回复)$/.test(text)
  ) {
    return 'info'
  }
  return 'neutral'
}

const TONE_BADGE_CLASSES: Record<SemanticTone, string> = {
  success: 'border-success/30 bg-success/12 text-success',
  warning: 'border-warning/35 bg-warning/14 text-warning',
  destructive: 'border-destructive/30 bg-destructive/12 text-destructive',
  info: 'border-info/30 bg-info/12 text-info',
  neutral: 'border-border/70 bg-secondary/80 text-secondary-foreground',
}

export function SemanticBadge({
  text,
  tone,
  className,
}: {
  text: string
  tone?: SemanticTone
  className?: string
}) {
  const resolved = tone ?? inferTone(text)
  return (
    <Badge
      variant="outline"
      data-tone={resolved}
      className={cn(
        'font-medium tracking-tight',
        TONE_BADGE_CLASSES[resolved],
        className,
      )}
    >
      {resolved === 'success' ? <CheckCircle2Icon className="size-3 shrink-0" aria-hidden /> : null}
      {resolved === 'warning' ? <AlertTriangleIcon className="size-3 shrink-0" aria-hidden /> : null}
      {resolved === 'destructive' ? <XCircleIcon className="size-3 shrink-0" aria-hidden /> : null}
      {text}
    </Badge>
  )
}

function useCopyFlag() {
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const copy = (text: string) => {
    const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : undefined
    if (!clipboard) return
    void clipboard.writeText(text).then(() => {
      setCopied(true)
      clearTimeout(timer.current)
      timer.current = setTimeout(() => setCopied(false), 1600)
    }, () => undefined)
  }
  return { copied, copy }
}

export function HashChip({ sha256, prefix }: { sha256: string; prefix?: string }) {
  const { copied, copy } = useCopyFlag()
  const short = abbreviateHash(sha256)
  return (
    <span
      data-slot="werden-hash-chip"
      title={`SHA-256: ${sha256}`}
      className="werden-hash-chip inline-flex max-w-full items-center gap-1 rounded-md border border-border/70 bg-muted/55 px-1.5 py-0.5 font-mono text-[11px] leading-tight text-muted-foreground"
    >
      <HashIcon className="size-3 shrink-0 opacity-70" aria-hidden />
      {prefix ? <span className="shrink-0 font-sans text-[10px] opacity-80">{prefix}</span> : null}
      <span className="truncate tabular-nums text-foreground/85">{short}</span>
      <button
        type="button"
        aria-label={copied ? '已复制指纹' : '复制完整 SHA-256 指纹'}
        title={copied ? '已复制' : '复制完整 SHA-256'}
        onClick={event => {
          event.stopPropagation()
          copy(sha256)
        }}
        className="ml-0.5 inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
      >
        {copied ? <CheckIcon className="size-2.5 text-success" aria-hidden /> : <CopyIcon className="size-2.5" aria-hidden />}
      </button>
    </span>
  )
}

export function TimestampValue({ iso }: { iso: string }) {
  const { display, raw } = formatIsoTimestamp(iso)
  return (
    <span
      title={raw}
      className="inline-flex items-center gap-1.5 font-mono text-xs tabular-nums text-foreground"
    >
      <ClockIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      <span>{display}</span>
    </span>
  )
}

export function MetricsGrid({ items }: { items: readonly MetricEntry[] }) {
  return (
    <div data-slot="werden-metrics-grid" className="werden-metric-grid">
      {items.map(item => {
        const formatted = formatMetricNumber(item.value)
        return (
          <div
            key={item.key}
            title={`${item.key}: ${formatted.full}`}
            className={cn(
              'flex min-w-0 flex-col gap-0.5 rounded-lg border px-2.5 py-2 transition-colors',
              item.highlight
                ? 'border-primary/35 bg-primary/[0.05]'
                : 'border-border/65 bg-background/80',
            )}
          >
            <span className="truncate text-[11px] leading-tight text-muted-foreground">
              {item.key}
              <span className="sr-only">：</span>
            </span>
            <span
              className={cn(
                'truncate font-mono text-sm font-semibold tabular-nums',
                item.highlight ? 'text-primary' : 'text-foreground',
              )}
            >
              {formatted.display}
            </span>
          </div>
        )
      })}
    </div>
  )
}

export function ParamsChips({ items }: { items: readonly MetricEntry[] }) {
  return (
    <div data-slot="werden-params-chips" className="flex flex-wrap gap-1.5">
      {items.map(item => {
        const formatted = formatMetricNumber(item.value)
        return (
          <span
            key={item.key}
            title={`${item.key} = ${formatted.full}`}
            className="inline-flex max-w-full items-center overflow-hidden rounded-md border border-border/70 bg-background/85 text-xs"
          >
            <span className="bg-muted/55 px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
              {item.key}
              <span className="sr-only">：</span>
            </span>
            <span className="truncate px-1.5 py-0.5 font-mono text-[11px] font-medium tabular-nums text-foreground">
              {formatted.display}
            </span>
          </span>
        )
      })}
    </div>
  )
}

function artifactIcon(path?: string) {
  if (!path) return FileTextIcon
  if (/\.json(l)?$/i.test(path)) return FileJsonIcon
  if (/\.(csv|tsv)$/i.test(path)) return FileSpreadsheetIcon
  if (/\.(py|ts|tsx|js|sh|tex)$/i.test(path)) return FileCode2Icon
  return FileTextIcon
}

export function ArtifactList({ items }: { items: readonly ArtifactEntry[] }) {
  return (
    <ul data-slot="werden-artifact-list" className="flex min-w-0 flex-col gap-1.5">
      {items.map((item, idx) => {
        const Icon = artifactIcon(item.path)
        return (
          <li
            key={`${item.label}:${item.path ?? ''}:${idx}`}
            className="flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1 rounded-lg border border-border/65 bg-background/80 px-2.5 py-1.5 text-xs"
          >
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <Icon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] font-medium text-foreground">
                {item.label}
              </span>
              {item.path ? (
                <span
                  title={item.path}
                  className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted-foreground"
                >
                  {item.path}
                </span>
              ) : null}
            </div>
            {item.sha256 ? <HashChip sha256={item.sha256} /> : null}
          </li>
        )
      })}
    </ul>
  )
}

function ChipsRow({ items, mono = false }: { items: readonly string[]; mono?: boolean | undefined }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {items.map((item, idx) => (
        <span
          key={`${item}:${idx}`}
          className={cn(
            'inline-flex max-w-full items-center rounded-md border border-border/65 bg-muted/50 px-2 py-0.5 text-xs text-foreground',
            mono && 'font-mono text-[11px]',
          )}
        >
          {item}
        </span>
      ))}
    </div>
  )
}

function VerticalList({ items }: { items: readonly string[] }) {
  return (
    <ul className="flex min-w-0 flex-col gap-1.5">
      {items.map((item, idx) => (
        <li
          key={idx}
          className="relative rounded-lg border border-border/55 bg-background/70 px-2.5 py-1.5 text-xs/relaxed text-foreground break-words"
        >
          {item}
        </li>
      ))}
    </ul>
  )
}

function renderScalarValue(label: string, raw: string | number | boolean) {
  if (typeof raw === 'boolean') {
    const text = raw ? '是' : '否'
    const isRiskField = /泄漏|未提交|隐私|失效/.test(label)
    const tone: SemanticTone = isRiskField ? (raw ? 'warning' : 'success') : (raw ? 'success' : 'neutral')
    return (
      <span
        data-tone={tone}
        className={cn(
          'inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium',
          TONE_BADGE_CLASSES[tone],
        )}
      >
        {text}
      </span>
    )
  }
  if (typeof raw === 'number') {
    return <span className="font-mono text-xs font-medium tabular-nums text-foreground">{raw}</span>
  }
  const trimmed = raw.trim()
  if (ISO_TIMESTAMP_RE.test(trimmed)) return <TimestampValue iso={trimmed} />
  if (SHA256_RE.test(trimmed)) return <HashChip sha256={trimmed} />
  // Audit status + note pair like "通过 · 无数据泄漏"
  const statusPair = trimmed.match(/^(通过|警告|未通过|不适用|待检查)\s*·\s*(.+)$/s)
  if (statusPair) {
    const statusText = statusPair[1]!
    const noteText = statusPair[2]!.trim()
    return (
      <span className="inline-flex min-w-0 flex-wrap items-center gap-1.5">
        <SemanticBadge text={statusText} />
        {noteText ? <span className="text-xs/relaxed text-foreground">{noteText}</span> : null}
      </span>
    )
  }
  // Short standalone status tokens
  if (trimmed.length <= 16) {
    const tone = inferTone(trimmed)
    if (tone !== 'neutral') {
      return <SemanticBadge text={trimmed} tone={tone} />
    }
  }
  // Monospace hints for commits, paths, sizes, seeds, IDs
  const looksMono = /^(?:[a-f0-9]{7,40}|draft\/|assets\/|tbl-|run-|CLM-|RES-|obj-|\d+(?:\.\d+)?\s*(?:×\s*\d+(?:\.\d+)?\s*)?(?:mm|pt|%|s|ms|GB|MB|KB))/.test(trimmed)
  if (looksMono) {
    return <span className="font-mono text-xs tabular-nums text-foreground break-all">{trimmed}</span>
  }
  return <span className="text-xs/relaxed text-foreground break-words">{trimmed}</span>
}

function isBlockField(value: Exclude<ReadingFieldValue, undefined>): boolean {
  if (isStructuredField(value)) {
    return value.kind === 'metrics' || value.kind === 'params' || value.kind === 'artifacts' || value.kind === 'list'
  }
  if (Array.isArray(value)) {
    const items = value.filter(v => v.trim().length > 0)
    return items.length > 2 || items.some(v => v.length > 32)
  }
  return false
}

function renderStructuredValue(value: StructuredFieldValue) {
  switch (value.kind) {
    case 'metrics':
      return <MetricsGrid items={value.items} />
    case 'params':
      return <ParamsChips items={value.items} />
    case 'artifacts':
      return <ArtifactList items={value.items} />
    case 'hash':
      return <HashChip sha256={value.sha256} />
    case 'timestamp':
      return <TimestampValue iso={value.iso} />
    case 'chips':
      return <ChipsRow items={value.items} mono={value.mono} />
    case 'list':
      return <VerticalList items={value.items} />
  }
}

export function DetailFieldList({
  entries,
}: {
  entries: readonly { label: string; value: Exclude<ReadingFieldValue, undefined> }[]
}) {
  if (!entries.length) return null
  return (
    <dl data-slot="werden-detail-fields" className="werden-detail-dl flex min-w-0 flex-col gap-1.5">
      {entries.map(({ label, value }) => {
        const stacked = isBlockField(value)
        if (stacked) {
          let content: React.ReactNode
          if (isStructuredField(value)) {
            content = renderStructuredValue(value)
          } else if (Array.isArray(value)) {
            const clean = value.filter(v => v.trim().length > 0)
            const allShort = clean.every(v => v.length <= 28)
            content = allShort ? <ChipsRow items={clean} /> : <VerticalList items={clean} />
          } else {
            content = renderScalarValue(label, value as string | number | boolean)
          }
          return (
            <div key={label} className="flex min-w-0 flex-col gap-1.5 pt-1 first:pt-0">
              <dt className="text-[11px] font-medium tracking-wide text-muted-foreground">{label}</dt>
              <dd className="m-0 min-w-0">{content}</dd>
            </div>
          )
        }
        let inlineContent: React.ReactNode
        if (isStructuredField(value)) {
          inlineContent = renderStructuredValue(value)
        } else if (Array.isArray(value)) {
          const clean = value.filter(v => v.trim().length > 0)
          inlineContent = clean.length === 1
            ? renderScalarValue(label, clean[0]!)
            : <ChipsRow items={clean} />
        } else {
          inlineContent = renderScalarValue(label, value as string | number | boolean)
        }
        return (
          <div
            key={label}
            className="werden-detail-row grid min-w-0 items-baseline gap-x-3 gap-y-0.5 rounded-md px-1.5 py-1 transition-colors hover:bg-muted/45"
          >
            <dt className="truncate text-xs text-muted-foreground">{label}</dt>
            <dd className="m-0 min-w-0">{inlineContent}</dd>
          </div>
        )
      })}
    </dl>
  )
}
