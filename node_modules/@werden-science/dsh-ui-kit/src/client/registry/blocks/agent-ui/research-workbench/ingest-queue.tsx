"use client"

import { AlertTriangleIcon, ChevronDownIcon } from "lucide-react"

import { cn } from "../../../lib/utils.ts"
import { Button } from "../../../ui/button.tsx"
import { Progress } from "../../../ui/progress.tsx"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
  PopoverTitle,
} from "../../../ui/popover.tsx"
import type {
  CondenseStatus,
  IngestJob,
  IngestStage,
  LibraryData,
} from "./library-contract.ts"
import type { ResearchRetrieval } from "./research-types.ts"

const stageLabel: Record<IngestStage, string> = {
  queued: "排队",
  parsing: "解析中",
  deriving: "提取中",
  embedding: "向量化中",
  condensing: "领域知识抽取中",
  ready: "就绪",
  degraded: "已降级",
  failed: "失败",
  paused: "已暂停",
}
const extractorLabel: Record<string, string> = {
  "mineru-cli": "MinerU 本地",
  "mineru-precise": "MinerU 云端精准",
  "mineru-lite": "MinerU 云端轻量",
  "pdfjs-basic": "PDF.js 降级",
}
const condenseLabel: Record<CondenseStatus, string> = {
  pending: "领域知识抽取",
  done: "领域知识抽取",
  skipped: "领域知识已跳过",
  degraded: "领域知识已降级",
}
/** 已就绪、但领域知识被跳过或降级的论文可以单独重抽。 */
export function canRequeueCondensing(job: IngestJob): boolean {
  return (
    (job.stage === "ready" || job.stage === "degraded") &&
    (job.condenseStatus === "skipped" || job.condenseStatus === "degraded")
  )
}
function StageTrack({ job }: { job?: IngestJob | undefined }) {
  const stages: Array<readonly [string, boolean | undefined]> = [
    ["入队", !!job],
    ["MinerU 解析", job?.parseDone],
    ["图表 / 原句 / 指标提取", job?.deriveDone],
    ["DigUp 向量化", job?.embedDone],
  ]
  if (job?.condenseStatus)
    stages.push([condenseLabel[job.condenseStatus], job.condenseDone])
  return (
    <ol aria-label="入库阶段" className="flex flex-wrap gap-1.5 text-xs">
      {stages.map(([label, done]) => (
        <li
          key={label}
          className={cn(
            "shrink-0 rounded-md px-1.5 py-0.5 whitespace-nowrap",
            done
              ? "bg-primary/10 font-medium text-foreground"
              : "bg-muted text-muted-foreground"
          )}
        >
          {done ? "✓ " : ""}
          {label}
        </li>
      ))}
    </ol>
  )
}
export function IngestQueuePopover({ ingest, onControl }: LibraryData) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button size="xs" variant="outline" disabled={!ingest}>
          队列明细 ({ingest?.jobs.length ?? "—"})
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        aria-label="解析队列"
        className="max-h-80 overflow-y-auto"
      >
        <PopoverTitle>解析队列</PopoverTitle>
        {!ingest?.jobs.length && (
          <p className="py-3 text-xs text-muted-foreground">暂无入库任务</p>
        )}
        {ingest?.jobs.map((job) => (
          <article
            key={job.sourceId}
            className="space-y-2 border-b py-3 text-xs last:border-0"
          >
            <h3 className="truncate font-medium" title={job.title}>
              {job.title}
            </h3>
            <StageTrack job={job} />
            <p>
              {stageLabel[job.stage]} ·{" "}
              {extractorLabel[job.extractor ?? ""] ??
                job.extractor ??
                "尚未选定解析器"}{" "}
              {job.errorCode}
            </p>
            {job.condenseReason && (
              <p className="text-muted-foreground">
                领域知识：{job.condenseReason}
              </p>
            )}
            {job.stage === "queued" && (
              <Button
                size="xs"
                variant="outline"
                disabled={!onControl}
                onClick={() =>
                  onControl?.({ action: "prioritize", sourceId: job.sourceId })
                }
              >
                置顶优先
              </Button>
            )}
            {(job.stage === "failed" || job.stage === "degraded") && (
              <Button
                size="xs"
                variant="outline"
                disabled={!onControl}
                onClick={() =>
                  onControl?.({ action: "retry-one", sourceId: job.sourceId })
                }
              >
                重试
              </Button>
            )}
            {canRequeueCondensing(job) && (
              <Button
                size="xs"
                variant="outline"
                disabled={!onControl}
                onClick={() =>
                  onControl?.({
                    action: "requeue-condensing",
                    sourceId: job.sourceId,
                  })
                }
              >
                重新抽取领域知识
              </Button>
            )}
          </article>
        ))}
      </PopoverContent>
    </Popover>
  )
}
/** 工具栏内置的紧凑入库与检索状态胶囊：替代四层全宽横幅，点击展开队列明细与降级配置。 */
export function IngestStatusPill({
  data,
  retrieval,
  onModels,
}: {
  data: LibraryData
  retrieval: ResearchRetrieval
  onModels?: (() => void) | undefined
}) {
  const { ingest, onControl } = data
  const active = ingest?.jobs.find((job) =>
    ["parsing", "deriving", "embedding", "condensing"].includes(job.stage),
  )
  const modeShort = {
    keyword: "关键词检索",
    semantic: "语义检索",
    image: "图文检索",
  }[retrieval.mode]
  const progressLabel = ingest
    ? ingest.running
      ? `整理 ${ingest.done}/${ingest.total}`
      : ingest.paused
        ? `已暂停 ${ingest.done}/${ingest.total}`
        : modeShort
    : modeShort

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-slot="ingest-status-pill"
          title={retrieval.degraded ? retrieval.reason : "查看后台解析队列与检索状态"}
          className={cn(
            "inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-xs whitespace-nowrap transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
            retrieval.degraded
              ? "border-warning/35 bg-warning/10 text-foreground hover:bg-warning/15"
              : "border-border/75 bg-muted/40 text-muted-foreground hover:bg-muted/75 hover:text-foreground"
          )}
        >
          {ingest?.running ? (
            <span
              aria-hidden
              className="size-3 shrink-0 rounded-full border border-muted-foreground/70 border-r-transparent motion-safe:animate-spin"
            />
          ) : retrieval.degraded ? (
            <AlertTriangleIcon aria-hidden strokeWidth={1.5} className="size-3.5 shrink-0 text-warning" />
          ) : null}
          <span className="font-medium text-foreground/90 tabular-nums">{progressLabel}</span>
          <ChevronDownIcon aria-hidden strokeWidth={1.5} className="size-3 shrink-0 text-muted-foreground" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={6}
        aria-label="后台入库与检索状态"
        className="w-80 max-w-[calc(100vw-2rem)] space-y-3 p-3.5 text-xs"
      >
        <div className="flex items-center justify-between gap-2">
          <PopoverTitle>
            后台入库与检索引擎
          </PopoverTitle>
          {ingest ? (
            <span className="text-muted-foreground tabular-nums">
              {ingest.done}/{ingest.total} 篇
            </span>
          ) : null}
        </div>

        {retrieval.degraded ? (
          <div
            role="status"
            data-slot="research-library-degraded"
            className="flex items-start justify-between gap-2 rounded-lg border border-warning/30 bg-warning/10 px-2.5 py-2 text-xs text-foreground"
          >
            <span className="min-w-0 leading-relaxed">
              {retrieval.reason ?? "检索已降级，当前结果可能不完整"}
            </span>
            {onModels ? (
              <Button size="xs" variant="outline" onClick={onModels}>
                去配置
              </Button>
            ) : null}
          </div>
        ) : null}

        {ingest ? (
          <div className="space-y-2 rounded-lg border border-border/60 bg-muted/30 p-2.5">
            <div className="flex items-center justify-between gap-2">
              <p className="min-w-0 truncate font-medium text-foreground" title={active?.title}>
                {active?.title ?? (ingest.paused ? "入库已暂停" : "入库队列空闲")}
              </p>
              <span className="shrink-0 text-muted-foreground">{ingest.mineruChannel ?? "解析器待确认"}</span>
            </div>
            <Progress
              aria-label="总入库进度"
              value={ingest.total ? (ingest.done * 100) / ingest.total : 0}
            />
            {active ? <StageTrack job={active} /> : null}
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <Button
                variant="outline"
                size="xs"
                disabled={!onControl}
                onClick={() => onControl?.({ action: ingest.paused ? "resume" : "pause" })}
              >
                {ingest.paused ? "继续" : "暂停"}
              </Button>
              <Button
                variant="ghost"
                size="xs"
                disabled={!onControl}
                onClick={() => onControl?.({ action: "scan" })}
              >
                扫描
              </Button>
              {onModels ? (
                <Button variant="ghost" size="xs" onClick={onModels}>
                  引擎与模型配置
                </Button>
              ) : null}
            </div>
          </div>
        ) : null}

        <div className="max-h-56 space-y-2 overflow-y-auto">
          {!ingest?.jobs.length ? (
            <p className="py-2 text-muted-foreground">暂无入库任务</p>
          ) : (
            ingest.jobs.map((job) => (
              <article
                key={job.sourceId}
                className="space-y-1.5 border-b border-border/50 pb-2 last:border-0 last:pb-0"
              >
                <h3 className="truncate font-medium text-foreground" title={job.title}>
                  {job.title}
                </h3>
                <StageTrack job={job} />
                <p className="text-muted-foreground">
                  {stageLabel[job.stage]} ·{" "}
                  {extractorLabel[job.extractor ?? ""] ?? job.extractor ?? "尚未选定解析器"}{" "}
                  {job.errorCode}
                </p>
                {job.condenseReason ? (
                  <p className="text-muted-foreground">领域知识：{job.condenseReason}</p>
                ) : null}
                <div className="flex flex-wrap gap-1.5">
                  {job.stage === "queued" ? (
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={!onControl}
                      onClick={() => onControl?.({ action: "prioritize", sourceId: job.sourceId })}
                    >
                      置顶优先
                    </Button>
                  ) : null}
                  {(job.stage === "failed" || job.stage === "degraded") ? (
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={!onControl}
                      onClick={() => onControl?.({ action: "retry-one", sourceId: job.sourceId })}
                    >
                      重试
                    </Button>
                  ) : null}
                  {canRequeueCondensing(job) ? (
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={!onControl}
                      onClick={() => onControl?.({ action: "requeue-condensing", sourceId: job.sourceId })}
                    >
                      重新抽取领域知识
                    </Button>
                  ) : null}
                </div>
              </article>
            ))
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}

export function IngestBanner({
  data,
  retrieval,
  onModels,
}: {
  data: LibraryData
  retrieval: ResearchRetrieval
  onModels?: (() => void) | undefined
}) {
  const { ingest, onControl } = data
  const active = ingest?.jobs.find((job) =>
    ["parsing", "deriving", "embedding", "condensing"].includes(job.stage),
  )
  return (
    <section
      data-slot="ingest-banner"
      aria-label="后台入库"
      className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b bg-muted/30 px-3 py-2 text-xs"
    >
      <div className="min-w-48 flex-1 space-y-1.5">
        <p className="truncate font-medium" title={active?.title}>
          {active?.title ??
            (ingest
              ? ingest.paused
                ? "入库已暂停"
                : "入库队列"
              : "队列状态不可用")}
        </p>
        <StageTrack job={active} />
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <div className="w-16 text-center tabular-nums">
          {ingest ? `${ingest.done}/${ingest.total}` : "—"}
          <Progress
            aria-label="总入库进度"
            value={ingest?.total ? (ingest.done * 100) / ingest.total : 0}
          />
        </div>
        <Button
          variant="outline"
          size="xs"
          disabled={!onControl || !ingest}
          onClick={() =>
            onControl?.({ action: ingest?.paused ? "resume" : "pause" })
          }
        >
          {ingest?.paused ? "继续" : "暂停"}
        </Button>
        <Button
          variant="ghost"
          size="xs"
          disabled={!onControl}
          onClick={() => onControl?.({ action: "scan" })}
        >
          扫描
        </Button>
        <IngestQueuePopover {...data} />
        <Button
          size="xs"
          variant="secondary"
          disabled={!onModels}
          onClick={onModels}
          title={retrieval.reason}
        >
          {ingest?.mineruChannel && ingest.mineruChannel !== "auto" ? ingest.mineruChannel + " · " : ""}
          {
            { keyword: "关键词检索", semantic: "语义检索", image: "图文检索" }[
              retrieval.mode
            ]
          }
          {retrieval.degraded ? " · 去配置" : ""}
        </Button>
      </div>
    </section>
  )
}
