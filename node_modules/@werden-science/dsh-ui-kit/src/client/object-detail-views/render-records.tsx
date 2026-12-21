import { Fragment, type ReactNode } from 'react'
import {
  AlertTriangleIcon,
  ArrowUpRightIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  FlaskConicalIcon,
  LockIcon,
  LockOpenIcon,
  QuoteIcon,
} from 'lucide-react'
import { CodeBlock, CodeBlockContent } from '../registry/ui/code-block.tsx'
import { Button } from '../registry/ui/button.tsx'
import { CitationBadge, type CitationAnchorItem } from '../registry/ui/citation-mark.tsx'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '../registry/ui/collapsible.tsx'
import { Item, ItemContent, ItemDescription, ItemGroup, ItemTitle } from '../registry/ui/item.tsx'
import { cn } from '../registry/lib/utils.ts'
import { DetailFieldList, SemanticBadge } from './field-view.tsx'
import { fieldEntries, type ReadingRecord } from './records.ts'

export interface RecordBindings {
  citations: Record<string, CitationAnchorItem>
  openCitation: (citation: CitationAnchorItem) => void
  expanded: ReadonlySet<string>
  toggle: (id: string, open: boolean) => void
  runs: ReadonlySet<string>
  jump: (runId: string, returnId: string) => void
}

/** Stable within the versioned section, independent of the visible batch size. */
export function recordKey(row: ReadingRecord, index: number) {
  return row.block?.kind === 'run' ? `run:${row.block.id}:${index}` : `row:${index}`
}

export function renderRecord(row: ReadingRecord, key: string, ctx: RecordBindings, nested = false): ReactNode {
  const entries = fieldEntries(row.fields)
  if (
    !row.title.trim()
    && !row.description?.trim()
    && !row.badge
    && !entries.length
    && !row.anchors?.length
    && !row.fold
    && row.block?.kind !== 'revision'
    && row.block?.kind !== 'script'
  ) {
    return null
  }
  const { block, fold } = row
  const run = block?.kind === 'run'
  const isWarning = block?.kind === 'warning'
  const isProtocol = block?.kind === 'protocol'
  const isCaption = block?.kind === 'caption'
  const isOpen = ctx.expanded.has(key)
  const badge = row.badge ? <SemanticBadge text={row.badge} /> : null
  const citationBadges = row.anchors?.length ? (
    <div className="flex flex-wrap gap-1.5 pt-0.5">
      {row.anchors.map((id, i) => {
        const cite = ctx.citations[id]
        return cite ? (
          <CitationBadge key={i} citation={cite} onOpenDetail={ctx.openCitation} />
        ) : (
          <span key={i} className="rounded-md bg-muted/70 px-1.5 py-0.5 text-xs text-muted-foreground">
            未定位：{id}
          </span>
        )
      })}
    </div>
  ) : null
  const availableRuns = [...new Set(row.runIds)].filter(id => ctx.runs.has(id))

  const sectionHeader = row.section ? (
    <div className="flex items-center gap-2.5 pt-3 pb-1 first:pt-0">
      <ItemTitle role="heading" aria-level={3} className="shrink-0 text-xs font-semibold tracking-wide text-muted-foreground">
        {row.section}
      </ItemTitle>
      <span aria-hidden className="h-px flex-1 bg-border/75" />
    </div>
  ) : null

  // Dedicated accordion card for Experiment Run entries
  if (run && fold) {
    return (
      <Fragment key={key}>
        {sectionHeader}
        <Item
          role="listitem"
          size="sm"
          className={cn(
            'werden-detail-card min-w-0 overflow-hidden rounded-xl border border-border/75 bg-card p-0 transition-colors wrap-anywhere',
            isOpen && 'border-border shadow-2xs',
          )}
        >
          <ItemContent className="min-w-0 gap-0">
            <Collapsible open={isOpen} onOpenChange={open => ctx.toggle(key, open)}>
              <CollapsibleTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  data-reading-key={key}
                  aria-label={fold.label}
                  className={cn(
                    'flex h-auto min-h-11 w-full cursor-pointer items-center justify-between gap-2 rounded-none px-3.5 py-2.5 text-left whitespace-normal hover:bg-muted/45',
                    isOpen && 'border-b border-border/65 bg-muted/25',
                  )}
                >
                  <span className="flex min-w-0 flex-1 items-center gap-2">
                    {isOpen
                      ? <ChevronDownIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                      : <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />}
                    <FlaskConicalIcon className="size-3.5 shrink-0 text-primary/80" aria-hidden />
                    <span className="min-w-0 flex-1 font-medium text-foreground break-words">
                      {fold.label}
                    </span>
                  </span>
                  <span className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
                    {row.description ? (
                      <span className="rounded-md border border-primary/25 bg-primary/[0.06] px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-primary">
                        {row.description}
                      </span>
                    ) : null}
                    {badge}
                  </span>
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent className="bg-muted/20 px-3.5 py-3">
                <ItemGroup className="gap-2.5">
                  {fold.records.map((child, i) => renderRecord(child, `${key}:${i}`, ctx, true))}
                </ItemGroup>
                {availableRuns.length > 0 ? (
                  <div className="mt-2 flex flex-wrap gap-1.5 border-t border-border/50 pt-2">
                    {availableRuns.map(id => (
                      <Button
                        key={id}
                        type="button"
                        size="xs"
                        variant="outline"
                        data-reading-key={`${key}:run:${id}`}
                        className="h-auto max-w-full gap-1 whitespace-normal"
                        onClick={() => ctx.jump(id, `${key}:run:${id}`)}
                      >
                        <ArrowUpRightIcon className="size-3 shrink-0" aria-hidden />
                        查看运行 {id}
                      </Button>
                    ))}
                  </div>
                ) : null}
              </CollapsibleContent>
            </Collapsible>
          </ItemContent>
        </Item>
      </Fragment>
    )
  }

  // Warning callout card
  if (isWarning) {
    return (
      <Fragment key={key}>
        {sectionHeader}
        <Item
          role="listitem"
          size="sm"
          className="werden-detail-card min-w-0 rounded-xl border border-warning/35 bg-warning/10 px-3.5 py-2.5 wrap-anywhere"
        >
          <ItemContent className="min-w-0 gap-1.5">
            <div className="flex items-start gap-2">
              <AlertTriangleIcon className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                {row.title ? (
                  <ItemTitle className="max-w-full flex-wrap text-sm font-medium text-foreground">
                    {row.title}
                    {badge}
                  </ItemTitle>
                ) : null}
                {row.description ? (
                  <ItemDescription className="line-clamp-none text-xs/relaxed text-pretty whitespace-pre-wrap text-foreground/85">
                    {row.description}
                  </ItemDescription>
                ) : null}
              </div>
            </div>
            {entries.length > 0 ? <DetailFieldList entries={entries} /> : null}
          </ItemContent>
        </Item>
      </Fragment>
    )
  }

  // Protocol hero card
  if (isProtocol) {
    const locked = block.status === '已锁板'
    return (
      <Fragment key={key}>
        {sectionHeader}
        <Item
          role="listitem"
          size="sm"
          className="werden-detail-card min-w-0 rounded-xl border border-border/80 bg-card px-4 py-3.5 shadow-2xs wrap-anywhere"
        >
          <ItemContent className="min-w-0 gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {row.badge ? <SemanticBadge text={row.badge} /> : null}
              <span
                className={cn(
                  'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium',
                  locked
                    ? 'border-success/30 bg-success/12 text-success'
                    : 'border-border/70 bg-muted/65 text-muted-foreground',
                )}
              >
                {locked ? <LockIcon className="size-3" aria-hidden /> : <LockOpenIcon className="size-3" aria-hidden />}
                {block.status}
              </span>
            </div>
            <ItemTitle className="max-w-full text-base font-semibold leading-snug text-pretty text-foreground">
              {row.title}
            </ItemTitle>
            {row.description ? (
              <ItemDescription className="line-clamp-none text-sm/relaxed text-pretty whitespace-pre-wrap">
                {row.description}
              </ItemDescription>
            ) : null}
            {entries.length > 0 ? <DetailFieldList entries={entries} /> : null}
          </ItemContent>
        </Item>
      </Fragment>
    )
  }

  // Publication figure caption card
  if (isCaption) {
    return (
      <Fragment key={key}>
        {sectionHeader}
        <Item
          role="listitem"
          size="sm"
          className="werden-detail-card min-w-0 rounded-xl border border-border/75 bg-card px-4 py-3 wrap-anywhere"
        >
          <ItemContent className="min-w-0 gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
              <QuoteIcon className="size-3.5 shrink-0 text-primary/75" aria-hidden />
              <ItemTitle className="text-xs font-semibold text-muted-foreground">{row.title}</ItemTitle>
            </div>
            <div className="border-l-2 border-primary/45 pl-3">
              {row.description ? (
                <p className="m-0 text-sm/relaxed font-medium text-pretty whitespace-pre-wrap text-foreground">
                  {row.description}
                </p>
              ) : null}
              {block.details ? (
                <p className="mt-1.5 mb-0 text-xs/relaxed text-pretty whitespace-pre-wrap text-muted-foreground">
                  {block.details}
                </p>
              ) : null}
            </div>
          </ItemContent>
        </Item>
      </Fragment>
    )
  }

  // Only fold button with empty title (e.g., report-reader "查看证据")
  const isBareFold = !row.title.trim() && !row.description?.trim() && !badge && !entries.length && !citationBadges && !!fold

  return (
    <Fragment key={key}>
      {sectionHeader}
      <Item
        role="listitem"
        size="sm"
        className={cn(
          'werden-detail-card min-w-0 wrap-anywhere',
          nested
            ? 'rounded-lg border border-border/55 bg-background/75 px-3 py-2.5'
            : isBareFold
              ? 'px-0 py-0.5'
              : 'rounded-xl border border-border/70 bg-card/85 px-3.5 py-3',
        )}
      >
        <ItemContent className="min-w-0 gap-2">
          {row.title ? (
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
              <ItemTitle className="max-w-full flex-wrap text-sm font-semibold text-foreground">
                {row.title}
                {badge}
              </ItemTitle>
            </div>
          ) : badge ? (
            <div className="flex flex-wrap gap-1.5">{badge}</div>
          ) : null}

          {row.description ? (
            <ItemDescription className="line-clamp-none text-xs/relaxed text-pretty whitespace-pre-wrap text-muted-foreground">
              {row.description}
            </ItemDescription>
          ) : null}

          {block?.kind === 'script' ? (
            <CodeBlock size="sm">
              <CodeBlockContent wrap>{block.text}</CodeBlockContent>
            </CodeBlock>
          ) : null}

          {block?.kind === 'revision' ? (
            <dl className="grid min-w-0 gap-1.5 rounded-lg border border-border/65 bg-muted/25 p-2.5 text-xs">
              <div className="grid min-w-0 gap-1 rounded-md border border-destructive/20 bg-destructive/[0.05] px-2.5 py-1.5">
                <dt className="text-[11px] font-medium text-destructive">原文</dt>
                <dd className="m-0 min-w-0 text-xs/relaxed text-foreground break-words">{block.before}</dd>
              </div>
              <div className="grid min-w-0 gap-1 rounded-md border border-success/25 bg-success/[0.06] px-2.5 py-1.5">
                <dt className="text-[11px] font-medium text-success">建议稿</dt>
                <dd className="m-0 min-w-0 text-xs/relaxed text-foreground break-words">{block.after}</dd>
              </div>
            </dl>
          ) : null}

          {entries.length > 0 ? <DetailFieldList entries={entries} /> : null}
          {citationBadges}

          {fold ? (
            <Collapsible open={isOpen} onOpenChange={open => ctx.toggle(key, open)}>
              <CollapsibleTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  data-reading-key={key}
                  aria-label={fold.label}
                  className={cn(
                    'h-auto min-h-8 w-full cursor-pointer flex-wrap justify-start gap-1.5 rounded-lg border border-border/60 bg-muted/35 px-2.5 py-1.5 text-left text-xs font-medium whitespace-normal text-foreground hover:bg-muted/65',
                    isOpen && 'rounded-b-none border-b-0 bg-muted/55',
                  )}
                >
                  {isOpen
                    ? <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                    : <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />}
                  <span>{fold.label}</span>
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent className="rounded-b-lg border border-t-0 border-border/60 bg-muted/20 p-2.5">
                <ItemGroup className="gap-2">
                  {fold.records.map((child, i) => renderRecord(child, `${key}:${i}`, ctx, true))}
                </ItemGroup>
                {availableRuns.length > 0 ? (
                  <div className="mt-2 flex flex-wrap gap-1.5 border-t border-border/50 pt-2">
                    {availableRuns.map(id => (
                      <Button
                        key={id}
                        type="button"
                        size="xs"
                        variant="outline"
                        data-reading-key={`${key}:run:${id}`}
                        className="h-auto max-w-full gap-1 whitespace-normal"
                        onClick={() => ctx.jump(id, `${key}:run:${id}`)}
                      >
                        <ArrowUpRightIcon className="size-3 shrink-0" aria-hidden />
                        查看运行 {id}
                      </Button>
                    ))}
                  </div>
                ) : null}
              </CollapsibleContent>
            </Collapsible>
          ) : null}
        </ItemContent>
      </Item>
    </Fragment>
  )
}
