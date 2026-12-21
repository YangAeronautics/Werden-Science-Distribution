"use client"

import * as React from "react"
import {
  CheckCircle2Icon,
  ClockIcon,
  Loader2Icon,
  RefreshCwIcon,
  SparklesIcon,
} from "lucide-react"
import { cn } from "../../../lib/utils.ts"
import { Button } from "../../../ui/button.tsx"
import type {
  ResearchAutoOrganizeStage,
  ResearchAutoOrganizeStatus,
  ResearchPaper,
} from "./research-types.ts"

export interface LibraryAutoOrganizeBarProps {
  readonly papers: readonly ResearchPaper[]
  readonly status?: ResearchAutoOrganizeStatus
  readonly onTrigger?: (paperId?: string) => Promise<ResearchAutoOrganizeStatus | void> | void
  readonly className?: string
}

function stageLabelZh(stage: ResearchAutoOrganizeStage): string {
  switch (stage) {
    case "scanning":
      return "扫描本地 PDF"
    case "parsing":
      return "解析全文"
    case "figures":
      return "提取图表与 OCR"
    case "texts":
      return "精选文字库标签"
    case "experiments":
      return "抽取实验指标"
    case "idle":
      return "空闲"
    default: {
      const unreachable: never = stage
      return unreachable
    }
  }
}

function deriveStatusFromPapers(papers: readonly ResearchPaper[]): ResearchAutoOrganizeStatus {
  let totalPdfPapers = 0
  let completedPapers = 0
  for (const p of papers) {
    if (p.stage === "needs-fulltext") continue
    totalPdfPapers += 1
    if (p.stage === "ready") completedPapers += 1
  }
  return {
    enabled: true,
    running: false,
    stage: "idle",
    totalPdfPapers,
    completedPapers,
    queuedPapers: Math.max(0, totalPdfPapers - completedPapers),
    failedPapers: 0,
    currentPaperId: null,
    currentPaperTitle: null,
    lastError: null,
    updatedAt: 0,
  }
}

export function LibraryAutoOrganizeBar({
  papers,
  status,
  onTrigger,
  className,
}: LibraryAutoOrganizeBarProps) {
  const effective = React.useMemo(
    () => status ?? deriveStatusFromPapers(papers),
    [papers, status]
  )
  const [triggering, setTriggering] = React.useState(false)

  const total = Math.max(0, effective.totalPdfPapers)
  const done = Math.min(total, Math.max(0, effective.completedPapers))
  const percent = total > 0 ? Math.round((done / total) * 100) : 0
  const busy = effective.running || triggering
  const allReady = !busy && total > 0 && done >= total

  const visualState = busy
    ? "running"
    : total === 0
      ? "empty"
      : allReady
        ? "ready"
        : "pending"

  const handleScan = async () => {
    if (!onTrigger || busy) return
    setTriggering(true)
    try {
      await onTrigger()
    } catch (_triggerFailed) {
      // Surface errors are reported through the status payload or workbench banner.
    } finally {
      setTriggering(false)
    }
  }

  return (
    <div
      role="status"
      aria-live="polite"
      data-slot="library-auto-organize-bar"
      data-status={visualState}
      className={cn(
        "flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/80 bg-card/60 px-3.5 py-2 text-xs",
        className
      )}
    >
      <div className="flex min-w-0 flex-1 items-center gap-2">
        {busy ? (
          <Loader2Icon className="size-3.5 shrink-0 animate-spin text-primary" aria-hidden />
        ) : allReady ? (
          <CheckCircle2Icon className="size-3.5 shrink-0 text-success" aria-hidden />
        ) : total === 0 ? (
          <SparklesIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        ) : (
          <ClockIcon className="size-3.5 shrink-0 text-info" aria-hidden />
        )}

        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="font-medium text-foreground">
            {busy
              ? "三库后台整理中"
              : allReady
                ? "已下载 PDF 三库已全部整理"
                : total === 0
                  ? "三库后台自动整理已开启"
                  : "本地 PDF 待后台整理"}
          </span>
          <span className="truncate text-muted-foreground">
            {busy
              ? effective.currentPaperTitle
                ? `正在处理《${effective.currentPaperTitle}》· ${stageLabelZh(effective.stage)}`
                : `${stageLabelZh(effective.stage)}（队列 ${Math.max(1, effective.queuedPapers)} 篇）`
              : allReady
                ? `共 ${total} 篇 · 图表、文字原句与实验指标已就绪`
                : total === 0
                  ? "全局库下载 PDF 后将自动整理图表、精选原句与实验指标"
                  : `已完成 ${done}/${total} 篇${effective.queuedPapers > 0 ? ` · 队列 ${effective.queuedPapers} 篇` : ""}`}
          </span>
          {effective.failedPapers > 0 ? (
            <span
              data-slot="library-auto-organize-failed"
              {...(effective.lastError ? { title: effective.lastError } : {})}
              className="rounded-full bg-warning/15 px-2 py-0.5 text-foreground"
            >
              跳过 {effective.failedPapers} 篇
            </span>
          ) : null}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-2.5">
        {total > 0 ? (
          <div className="flex items-center gap-2" data-slot="library-auto-organize-progress">
            <div
              aria-label="三库整理进度"
              aria-valuemin={0}
              aria-valuemax={total}
              aria-valuenow={done}
              role="progressbar"
              className="h-1.5 w-20 overflow-hidden rounded-full bg-muted"
            >
              <div
                className="h-full rounded-full bg-primary transition-all motion-reduce:transition-none"
                style={{ width: `${percent}%` }}
              />
            </div>
            <span className="text-muted-foreground tabular-nums">
              {done}/{total}
            </span>
          </div>
        ) : null}

        {onTrigger ? (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={busy}
            data-slot="library-auto-organize-trigger"
            onClick={() => void handleScan()}
          >
            <RefreshCwIcon className={cn("size-3", busy && "animate-spin")} aria-hidden />
            {busy ? "整理中" : "立即扫描"}
          </Button>
        ) : null}
      </div>
    </div>
  )
}
