"use client"

import * as React from "react"
import type { LucideIcon } from "lucide-react"
import { CheckIcon } from "lucide-react"

import { cn } from "../../../lib/utils.ts"
import { Badge } from "../../../ui/badge.tsx"
import { Progress } from "../../../ui/progress.tsx"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "../../../ui/card.tsx"

/** 顶栏可选内嵌对象头。支持经典标题行与极简面包屑两行模式。 */
export function RecordBar({
  children,
  aside,
  heading,
}: {
  children: React.ReactNode
  aside?: React.ReactNode
  heading?: {
    type?: string
    title: string
    breadcrumb?: React.ReactNode
    overlay?: React.ReactNode
    actions?: React.ReactNode
    status?: React.ReactNode
  }
}) {
  if (heading?.breadcrumb) {
    const hasSecondRow = Boolean(children) || Boolean(aside)
    return (
      <header data-slot="research-record-header" className="@container/record relative min-w-0 shrink-0 border-b">
        <div className="flex min-h-9 min-w-0 items-center gap-2 px-3 pt-2 pb-1 @md/record:px-4">
          <div data-slot="research-record-title" className="min-w-0 flex-1">
            {heading.breadcrumb}
          </div>
          {heading.status || heading.actions ? (
            <div className="-mr-2 flex shrink-0 items-center justify-end gap-1 text-xs">
              {heading.status}
              {heading.actions}
            </div>
          ) : null}
        </div>
        {heading.overlay}
        {hasSecondRow ? (
          <div className="flex min-w-0 items-center justify-between gap-2 px-3 @md/record:px-4">
            <div className="min-w-0 flex-1">{children}</div>
            {aside ? (
              <div data-slot="research-record-aside" className="-mr-2 flex shrink-0 items-center">
                {aside}
              </div>
            ) : null}
          </div>
        ) : null}
      </header>
    )
  }
  if (heading) {
    const hasTabs = Boolean(children)
    return (
      <header data-slot="research-record-header" className="@container/record min-w-0 shrink-0 border-b">
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 px-3 @md/record:px-4">
          <div
            data-slot="research-record-title"
            className={cn(
              "col-start-1 row-start-1 flex min-h-11 min-w-0 items-center gap-2 py-1.5",
              !aside ? "col-span-2" : hasTabs && "@md/record:col-span-2",
            )}
          >
            <h2 title={heading.title} className="line-clamp-2 min-w-0 flex-1 text-sm font-semibold wrap-anywhere @md/record:line-clamp-1 @md/record:text-base">
              {heading.type ? <span className="font-normal text-muted-foreground">{heading.type} · </span> : null}{heading.title}
            </h2>
            {heading.status || heading.actions ? (
              <div className="flex max-w-3/5 flex-wrap items-center justify-end gap-1 text-xs">
                {heading.status}{heading.actions}
              </div>
            ) : null}
          </div>
          {hasTabs ? (
            <div className={cn("col-span-2 col-start-1 row-start-2 min-w-0", aside && "@md/record:col-span-1")}>
              {children}
            </div>
          ) : null}
          {aside ? (
            <div data-slot="research-record-aside" className={cn("col-start-2 row-start-1 flex items-center justify-end", hasTabs && "@md/record:row-start-2")}>
              {aside}
            </div>
          ) : null}
        </div>
      </header>
    )
  }
  return (
    <div data-slot="research-record-bar" className="flex min-w-0 shrink-0 items-end justify-between gap-3 border-b px-4">
      <div className="min-w-0 flex-1">{children}</div>
      {aside ? <div className="flex shrink-0 items-center gap-2 pb-2">{aside}</div> : null}
    </div>
  )
}

export function RecordBody({
  children,
  reading = false,
  panelId,
  ref,
}: {
  children: React.ReactNode
  reading?: boolean
  /** 与同一组 StageTabs 共享；只有一个内容区时不传。 */
  panelId?: string
  ref?: React.Ref<HTMLDivElement>
}) {
  return (
    <div
      ref={ref}
      data-slot="research-record-body"
      id={panelId}
      role={panelId ? "tabpanel" : undefined}
      aria-labelledby={panelId ? `${panelId}-tab` : undefined}
      tabIndex={panelId ? 0 : undefined}
      className="@container/body min-h-0 min-w-0 flex-1 overflow-y-auto outline-none focus-visible:inset-ring-2 focus-visible:inset-ring-ring/50"
    >
      <div className={cn("flex min-w-0 flex-col gap-5 p-4 pb-8 @3xl/body:p-6 @3xl/body:pb-8", reading && "mx-auto w-full max-w-3xl")}>
        {children}
      </div>
    </div>
  )
}

export function RecordTitle({
  eyebrow,
  title,
  meta,
  badge,
}: {
  eyebrow?: string
  title: React.ReactNode
  meta?: React.ReactNode
  badge?: string
}) {
  return (
    <header className="flex flex-col gap-2">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          {eyebrow ? <p className="text-xs text-muted-foreground">{eyebrow}</p> : null}
          <h2 className="text-xl font-semibold tracking-tight break-words">{title}</h2>
        </div>
        {badge ? <Badge variant="secondary">{badge}</Badge> : null}
      </div>
      {meta ? <p className="text-sm text-muted-foreground">{meta}</p> : null}
    </header>
  )
}

/** 一排关键数字，格线连成一条，而不是散落的小卡片。 */
export function MetricStrip({
  items,
}: {
  items: { label: string; value: string; hint?: string }[]
}) {
  const lastRowStart = items.length - (items.length % 2 || 2)
  return (
    <div className="grid grid-cols-2 overflow-hidden rounded-lg border bg-card">
      {items.map((item, index) => (
        <div
          key={item.label}
          className={cn(
            "flex min-w-0 flex-col gap-1 border-border px-4 py-3",
            index % 2 === 0 && "border-r",
            index < lastRowStart && "border-b"
          )}
        >
          <span className="truncate text-xs text-muted-foreground">{item.label}</span>
          <span className="truncate text-xl font-semibold tabular-nums">{item.value}</span>
          {item.hint ? (
            <span className="truncate text-xs text-muted-foreground">{item.hint}</span>
          ) : null}
        </div>
      ))}
    </div>
  )
}

export function Panel({
  title,
  description,
  children,
}: {
  title: string
  description?: string
  children: React.ReactNode
}) {
  return (
    <Card className="gap-0 py-0 shadow-none">
      <CardHeader className="border-b px-4 py-3">
        <CardTitle className="text-sm">{title}</CardTitle>
        {description ? <CardDescription>{description}</CardDescription> : null}
      </CardHeader>
      <CardContent className="px-4 py-3">{children}</CardContent>
    </Card>
  )
}

export function FieldRows({
  rows,
}: {
  rows: { icon?: LucideIcon; label: string; value: string }[]
}) {
  return (
    <dl className="flex flex-col">
      {rows.map((row) => {
        const Icon = row.icon
        return (
          <div
            key={row.label}
            className="flex min-h-9 items-center gap-3 rounded-md px-2 py-1 hover:bg-muted/60"
          >
            <dt className="flex w-28 shrink-0 items-center gap-2 text-sm text-muted-foreground">
              {Icon ? <Icon className="size-4 shrink-0" aria-hidden /> : null}
              <span className="truncate">{row.label}</span>
            </dt>
            <dd className="min-w-0 text-sm break-words">{row.value}</dd>
          </div>
        )
      })}
    </dl>
  )
}

export function Pipeline({
  steps,
}: {
  steps: { id: string; label: string; state: "done" | "current" | "pending" }[]
}) {
  return (
    <ol aria-label="文献处理进度" className="flex flex-wrap items-center gap-x-2 gap-y-2">
      {steps.map((step, index) => (
        <li key={step.id} className="flex items-center gap-2">
          <span
            data-state={step.state}
            className={cn(
              "flex size-6 items-center justify-center rounded-full text-xs font-medium tabular-nums",
              step.state === "done" && "bg-primary text-primary-foreground",
              step.state === "current" && "bg-primary/15 text-foreground ring-1 ring-primary",
              step.state === "pending" && "bg-muted text-muted-foreground"
            )}
          >
            {step.state === "done" ? <CheckIcon className="size-3.5" aria-hidden /> : index + 1}
          </span>
          <span
            className={cn(
              "text-sm",
              step.state === "pending" ? "text-muted-foreground" : "text-foreground"
            )}
          >
            {step.label}
          </span>
          {index < steps.length - 1 ? <span aria-hidden className="mx-1 h-px w-6 bg-border" /> : null}
        </li>
      ))}
    </ol>
  )
}

export function ScoreBars({
  rows,
}: {
  rows: { key: string; label: string; hint: string; value: number | null }[]
}) {
  return (
    <div className="flex flex-col gap-4">
      {rows.map((row) => (
        <div key={row.key} data-score={row.key} className="flex flex-col gap-1.5">
          <div className="flex items-baseline justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-medium">{row.label}</p>
              <p className="text-xs text-muted-foreground">{row.hint}</p>
            </div>
            <p className="font-mono text-sm tabular-nums">
              {row.value === null || !Number.isFinite(row.value) ? "未评分" : row.value.toFixed(1)}
            </p>
          </div>
          <Progress value={Math.max(0, Math.min(100, (row.value ?? 0) * 10))} />
        </div>
      ))}
    </div>
  )
}

/** 单系列柱状图。高度按数值比例画在 SVG 里，避免百分比高度被压成一样高。 */
export function ColumnChart({
  label,
  series,
}: {
  label: string
  series: { label: string; value: number }[]
}) {
  const max = Math.max(...series.map((item) => item.value), 1)
  const width = 320
  const height = 168
  const pad = { l: 28, r: 8, t: 12, b: 28 }
  const plotW = width - pad.l - pad.r
  const plotH = height - pad.t - pad.b
  const slot = plotW / Math.max(series.length, 1)
  const barW = Math.min(36, slot * 0.55)
  const ticks = [0, Math.round(max / 2), max]

  return (
    <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label} className="h-44 w-full">
      {ticks.map((tick) => {
        const y = pad.t + plotH - (tick / max) * plotH
        return (
          <g key={tick}>
            <line x1={pad.l} x2={width - pad.r} y1={y} y2={y} className="stroke-border" />
            <text x={pad.l - 6} y={y} dy="0.32em" textAnchor="end" className="fill-muted-foreground text-xs">
              {tick}
            </text>
          </g>
        )
      })}
      {series.map((item, index) => {
        const barH = (item.value / max) * plotH
        const x = pad.l + slot * index + (slot - barW) / 2
        const y = pad.t + plotH - barH
        return (
          <g key={item.label}>
            <rect x={x} y={y} width={barW} height={barH} rx={3} className="fill-chart-2" />
            <text
              x={x + barW / 2}
              y={height - 8}
              textAnchor="middle"
              className="fill-muted-foreground text-xs"
            >
              {item.label}
            </text>
          </g>
        )
      })}
    </svg>
  )
}

export {
  ComparisonMatrix,
  DimensionScoreBars,
  EvalSummaryStrip,
  EvidenceChainBar,
  EvidenceComparison,
  EvidenceLadder,
  ExperimentTerminalPanel,
  FindingGroupCard,
  FunnelStrip,
  MeceMatrix,
  ObjectFinderPopover,
  ProportionBar,
  ProtocolMetaBar,
  ResultCarousel,
  RewriteDiff,
  RiskDotStrip,
  RoundSeverityStrip,
  RunLedgerRow,
  VersionReadonlyBanner,
  type ChainNodeState,
  type ComparisonCellStatus,
  type ComparisonCellValue,
  type ComparisonColumn,
  type ComparisonMatrixProps,
  type ComparisonRow,
  type DimensionScoreBarsProps,
  type DimensionScoreItem,
  type EvalSummaryCell,
  type EvalSummaryStripProps,
  type EvidenceChainBarProps,
  type EvidenceChainNode,
  type EvidenceComparisonProps,
  type EvidenceComparisonSide,
  type EvidenceLadderProps,
  type ExperimentLiveRunLog,
  type ExperimentTerminalPanelProps,
  type FindingGroupCardProps,
  type FunnelStage,
  type FunnelStripProps,
  type MeceMatrixCell,
  type ObjectFinderNode,
  type ObjectFinderPopoverProps,
  type MeceMatrixProps,
  type ProportionBarProps,
  type ProportionSegment,
  type ProportionTone,
  type ProtocolMetaBarProps,
  type ResultCarouselItem,
  type ResultCarouselProps,
  type RewriteDiffProps,
  type RiskDotItem,
  type RiskDotLevel,
  type RiskDotStripProps,
  type RoundSeverityItem,
  type RoundSeverityStripProps,
  type RunLedgerRowProps,
  type VersionReadonlyBannerProps,
} from "./research-structured.tsx"
