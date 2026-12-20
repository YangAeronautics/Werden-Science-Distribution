"use client"

import * as React from "react"
import {
  CheckCircle2Icon,
  ChevronDownIcon,
  ExternalLinkIcon,
  FileCode2Icon,
  FileTextIcon,
  GlobeIcon,
} from "lucide-react"
import { AnimatePresence, motion, type MotionStyle } from "motion/react"

import { useMotionConfig } from "../../hooks/use-motion-config.ts"
import { cn } from "../../lib/utils.ts"
import { AgentThinking } from "./agent-thinking.tsx"

/* ============================================================================
 * 1. 数据驱动类型契约
 * ============================================================================ */

export interface AgentTaskChip {
  label: string
  icon?: React.ReactNode
}

export interface AgentTaskSource {
  title: string
  domain: string
  href?: string
  kind?: "web" | "doc" | "code"
  icon?: React.ReactNode
}

export interface AgentTaskStep {
  /** Stable identity for streaming steps whose label changes across chunks. */
  id?: string
  /** 步骤描述，如 "扫描工作区路由中间件" */
  label: string
  /** 等宽辅助查询词，如 "acquireTimeoutMillis" */
  query?: string
  /** 行内关联文件或工具微胶囊 */
  chips?: AgentTaskChip[]
  /** 检索命中的溯源列表（折叠态渲染为叠放圆标 Stack，展开显示详情链接） */
  sources?: AgentTaskSource[]
  /** 挂在弧形枝上的真实行。对话流用来放思考行和工具行。 */
  content?: React.ReactNode
  /** 这一行还在跑，用莫比乌斯指示。 */
  running?: boolean
}

export interface AgentTaskGroup {
  /** Stable identity for an ongoing group, independent of its changing category summary. */
  id?: string
  /** 全部步骤落地后的完成态标题，如 "已检索并定位 3 个上下文文件" */
  title: string
  /** 步骤仍在流式到达时的运行态标题，如 "正在扫描代码仓库上下文…" */
  runningTitle?: string
  icon?: React.ComponentType<{ className?: string }>
  steps: AgentTaskStep[]
  /** This group is a streamed process summary; controls its status icon separately from step reveal state. */
  processStatus?: "running" | "completed" | "error"
  /**
   * 组头下面的真实内容。有它时不再渲染 steps 文案，
   * 对话流用来放思考行和工具行。
   */
  content?: React.ReactNode
  /** 组头保持流式光泽。内容组用它表示这一组还在长。 */
  active?: boolean
  /** Optional control beside the disclosure button. */
  accessory?: React.ReactNode
}

export interface AgentTaskListProps {
  tasks: AgentTaskGroup[]
  /** 是否启动自动流式步进揭示（受控传入 revealed 时将自动忽略内部定时器） */
  run?: boolean
  /** 每步揭示间隔毫秒数，默认 750ms */
  stepInterval?: number
  /** 首步启动延迟毫秒数，默认 260ms */
  startDelay?: number
  /** 外部事件受控已揭示单元数（每个任务组占 1 头单元 + N 个步骤单元） */
  revealed?: number
  /**
   * 完成后自动收拢策略：
   * - false：保持展开
   * - true：每跑完一组立即收拢该组
   * - "all"：整轮全部跑完（或 forceCollapsed=true）时统一平滑收拢为摘要行
   */
  collapseOnComplete?: boolean | "all"
  /** 当外部对话流进入最终正文输出时，可传入 true 强制触发自动收拢（仍允许用户手动点开回看） */
  forceCollapsed?: boolean
  /** Stream status for custom content group icons. */
  processStatus?: "running" | "completed" | "error"
  /** 尾部正在工作指示文案；传 false 关闭尾部指示器 */
  workingLabel?: string | false
  onComplete?: () => void
  className?: string
}

/* ============================================================================
 * 2. 共享流式揭示遮罩与弧形树干几何引擎 (源自 agent-log 纯净化改造)
 * ============================================================================ */

const SOFT_EASE = [0.22, 1, 0.36, 1] as const

const REVEAL_GRADIENT =
  "linear-gradient(to bottom, black calc(100% - var(--fx-reveal-fade, 0px)), transparent calc(100% + 1px))"

const REVEAL_MASK: MotionStyle = {
  WebkitMaskImage: REVEAL_GRADIENT,
  maskImage: REVEAL_GRADIENT,
}

const UNIT_INITIAL = {
  opacity: 0,
  height: 0,
  y: 4,
  filter: "blur(5px)",
  "--fx-reveal-fade": "20px",
}

const UNIT_ANIMATE = {
  opacity: 1,
  height: "auto",
  y: 0,
  filter: "blur(0px)",
  "--fx-reveal-fade": "0px",
}

const UNIT_TRANSITION = {
  height: { duration: 0.36, ease: SOFT_EASE },
  opacity: { duration: 0.4, ease: SOFT_EASE },
  filter: { duration: 0.4, ease: SOFT_EASE },
  y: { duration: 0.4, ease: SOFT_EASE },
  "--fx-reveal-fade": { duration: 0.42, ease: SOFT_EASE },
}

function useRevealMask(animate: boolean) {
  const [revealing, setRevealing] = React.useState(animate)
  return {
    ...(revealing && animate ? { style: REVEAL_MASK } : {}),
    onAnimationComplete: () => setRevealing(false),
  }
}

/* 树枝几何：距行顶固定 14px 折弯（半径 6px），确保多行折行或含 Sources 时树枝始终精准对齐首行文字中线 */
const BRANCH_Y = 14
const BRANCH_RADIUS = 6
const BRANCH_WIDTH = 12
const BRANCH_PATH = `M0.5 0 V${BRANCH_Y - BRANCH_RADIUS} Q0.5 ${BRANCH_Y} ${0.5 + BRANCH_RADIUS} ${BRANCH_Y} H11.5`

const TAIL_TRANSITION = { duration: 0.12, ease: "linear" as const, delay: 0 }
const getBranchTransition = (first: boolean) => ({
  duration: 0.14,
  ease: "linear" as const,
  delay: first ? 0 : 0.12,
})

function RowConnector({
  first,
  last,
  animate,
}: {
  first: boolean
  last: boolean
  animate: boolean
}) {
  return (
    <span
      aria-hidden
      className="pointer-events-none absolute inset-y-0 left-0 w-3 text-border"
    >
      <svg
        width={BRANCH_WIDTH}
        height={BRANCH_Y + 1}
        viewBox={`0 0 ${BRANCH_WIDTH} ${BRANCH_Y + 1}`}
        fill="none"
        className="absolute top-0 left-0"
      >
        <motion.path
          d={BRANCH_PATH}
          stroke="currentColor"
          strokeWidth="1.2"
          initial={animate ? { pathLength: 0 } : false}
          animate={{ pathLength: 1 }}
          transition={getBranchTransition(first)}
        />
      </svg>
      {!last && (
        <motion.span
          className="absolute left-0 w-px origin-top bg-border"
          style={{ top: BRANCH_Y - BRANCH_RADIUS, bottom: 0 }}
          initial={animate ? { scaleY: 0 } : false}
          animate={{ scaleY: 1 }}
          transition={TAIL_TRANSITION}
        />
      )}
    </span>
  )
}

function useRevealTicker({
  total,
  run,
  stepInterval,
  startDelay,
  controlled,
  onComplete,
}: {
  total: number
  run: boolean
  stepInterval: number
  startDelay: number
  controlled?: number
  onComplete?: () => void
}) {
  const isControlled = controlled !== undefined
  const [ticked, setTicked] = React.useState(0)
  const revealed = isControlled
    ? Math.max(0, Math.min(controlled, total))
    : ticked

  React.useEffect(() => {
    if (isControlled || !run || revealed >= total) return
    const delay = revealed === 0 ? startDelay : stepInterval
    const id = window.setTimeout(() => setTicked((n) => n + 1), delay)
    return () => window.clearTimeout(id)
  }, [isControlled, revealed, run, startDelay, stepInterval, total])

  const firedRef = React.useRef(false)
  React.useEffect(() => {
    if (total === 0 || revealed < total) {
      firedRef.current = false
      return
    }
    if (firedRef.current) return
    firedRef.current = true
    onComplete?.()
  }, [onComplete, revealed, total])

  return revealed
}

/* ============================================================================
 * 3. 子部件：流光标题交叉切换、行内微胶囊、叠放溯源圆标行 (Sources Stack)
 * ============================================================================ */

function TaskHeaderTitle({
  label,
  running,
  animate,
}: {
  label: string
  running: boolean
  animate: boolean
}) {
  return (
    <span className="relative flex min-w-0 overflow-hidden">
      <AnimatePresence initial={false} mode="popLayout">
        <motion.span
          key={label}
          initial={
            animate ? { opacity: 0, y: 4, filter: "blur(3px)" } : false
          }
          animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
          {...(animate
            ? { exit: { opacity: 0, y: -4, filter: "blur(3px)" } }
            : {})}
          transition={{ duration: 0.25, ease: SOFT_EASE }}
          className={cn(
            "block truncate text-xs font-medium",
            running && animate
              ? "fx-thinking-shimmer motion-reduce:animate-none"
              : "text-foreground/90"
          )}
        >
          {label}
        </motion.span>
      </AnimatePresence>
    </span>
  )
}

function StepInlineChip({ chip }: { chip: AgentTaskChip }) {
  return (
    <span className="mx-1 inline-flex max-w-full -translate-y-px items-center gap-1 rounded-md border bg-muted/65 px-1.5 py-0.5 align-middle font-mono text-xs text-foreground transition-colors hover:bg-muted">
      {chip.icon ?? (
        <FileCode2Icon className="size-3 shrink-0 text-muted-foreground" />
      )}
      <span className="max-w-40 truncate">{chip.label}</span>
    </span>
  )
}

function SourceGlyph({ source }: { source: AgentTaskSource }) {
  if (source.icon) return <>{source.icon}</>
  if (source.kind === "code") {
    return <FileCode2Icon className="size-3 text-glow" />
  }
  if (source.kind === "doc") {
    return <FileTextIcon className="size-3 text-info" />
  }
  return <GlobeIcon className="size-3 text-muted-foreground" />
}

const STACK_LIMIT = 5

function SourcesStackBlock({
  sources,
  animate,
}: {
  sources: AgentTaskSource[]
  animate: boolean
}) {
  const [open, setOpen] = React.useState(false)
  const stacked = sources.slice(0, STACK_LIMIT)
  const overflow = sources.length - stacked.length

  return (
    <div className="mt-1 flex flex-col">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="group/src inline-flex w-fit cursor-pointer items-center gap-1.5 rounded-md px-1 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span>Sources</span>
        <span className="flex items-center -space-x-1.5">
          {stacked.map((src, idx) => (
            <span
              key={`${src.domain}-${idx}`}
              style={{ zIndex: stacked.length - idx }}
              className="flex size-5 items-center justify-center rounded-full border bg-background shadow-2xs"
            >
              <SourceGlyph source={src} />
            </span>
          ))}
        </span>
        {overflow > 0 && (
          <span className="font-mono text-xs text-muted-foreground tabular-nums">
            +{overflow}
          </span>
        )}
        <ChevronDownIcon
          className={cn(
            "size-3.5 text-muted-foreground transition-transform duration-200",
            open && "rotate-180"
          )}
        />
      </button>

      <motion.div
        initial={false}
        animate={{ height: open ? "auto" : 0, opacity: open ? 1 : 0 }}
        transition={{ duration: animate ? 0.24 : 0, ease: SOFT_EASE }}
        className="overflow-hidden"
      >
        <ul className="mt-1 flex flex-col gap-0.5 pl-1">
          {sources.map((src, idx) => {
            const Tag = src.href ? "a" : "div"
            return (
              <li key={`${src.title}-${idx}`}>
                <Tag
                  {...(src.href
                    ? { href: src.href, target: "_blank", rel: "noreferrer" }
                    : {})}
                  className={cn(
                    "flex items-center justify-between gap-2 rounded-lg px-2 py-1 text-xs transition-colors",
                    src.href && "cursor-pointer hover:bg-muted/65"
                  )}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="flex size-4 shrink-0 items-center justify-center rounded-full border bg-background">
                      <SourceGlyph source={src} />
                    </span>
                    <span className="truncate text-foreground/90">
                      {src.title}
                    </span>
                  </span>
                  <span className="inline-flex shrink-0 items-center gap-1 font-mono text-xs text-muted-foreground">
                    <span>{src.domain}</span>
                    {src.href && <ExternalLinkIcon className="size-3" />}
                  </span>
                </Tag>
              </li>
            )
          })}
        </ul>
      </motion.div>
    </div>
  )
}

function TaskStepItem({
  step,
  active,
  first,
  last,
  animate,
}: {
  step: AgentTaskStep
  active: boolean
  first: boolean
  last: boolean
  animate: boolean
}) {
  const mask = useRevealMask(animate)
  return (
    <motion.li
      initial={animate ? UNIT_INITIAL : false}
      animate={UNIT_ANIMATE}
      transition={UNIT_TRANSITION}
      {...mask}
      className="relative overflow-hidden pl-4"
    >
      <RowConnector first={first} last={last} animate={animate} />
      <div className="py-1 text-xs leading-relaxed text-muted-foreground">
        {step.running && !step.content ? (
          <AgentThinking
            variant="infinity"
            tone="accent"
            showTimer={false}
            shimmer
            label={step.label || "进行中"}
            className="text-xs"
          />
        ) : step.content || !step.label ? null : (
          <span className={cn(active && animate && "fx-thinking-shimmer motion-reduce:animate-none")}>
            {step.label}
          </span>
        )}
        {step.content ? <div className="min-w-0">{step.content}</div> : null}
        {!step.content && step.query ? (
          <code className="ml-1.5 rounded bg-muted px-1 py-0.5 font-mono text-xs text-foreground">
            {step.query}
          </code>
        ) : null}
        {!step.content
          ? step.chips?.map((chip, idx) => (
              <StepInlineChip key={`${chip.label}-${idx}`} chip={chip} />
            ))
          : null}
        {step.sources && step.sources.length > 0 ? (
          <SourcesStackBlock sources={step.sources} animate={animate} />
        ) : null}
      </div>
    </motion.li>
  )
}

/* ============================================================================
 * 4. 单个任务分组折叠段 (TaskGroupSection)
 * ============================================================================ */

interface TaskSpan {
  task: AgentTaskGroup
  headIndex: number
  endIndex: number
}

function TaskGroupSection({
  task,
  headIndex,
  endIndex,
  revealed,
  total,
  collapseOnComplete,
  forceCollapsed,
  processStatus,
  animate,
}: {
  task: AgentTaskGroup
  headIndex: number
  endIndex: number
  revealed: number
  total: number
  collapseOnComplete: boolean | "all"
  forceCollapsed: boolean
  processStatus?: "running" | "completed" | "error"
  animate: boolean
}) {
  const [manualOpen, setManualOpen] = React.useState<boolean | null>(null)
  const mask = useRevealMask(animate)

  const done = revealed >= endIndex
  const Icon = task.icon
  const custom = task.content != null

  const autoCollapsed =
    forceCollapsed ||
    (collapseOnComplete === "all"
      ? revealed >= total
      : collapseOnComplete && done)

  const open = manualOpen ?? !autoCollapsed
  const statusIconClass =
    processStatus === "running"
      ? "text-glow"
      : processStatus === "error"
        ? "text-destructive"
        : processStatus === "completed"
          ? "text-success"
          : custom ? (task.active ? "animate-spin text-glow motion-reduce:animate-none" : "text-success") : done ? "text-success" : "text-glow"

  const headerLabel = custom
    ? task.title
    : done
      ? task.title
      : (task.runningTitle ?? task.title)

  return (
    <motion.section
      initial={animate ? UNIT_INITIAL : false}
      animate={UNIT_ANIMATE}
      transition={UNIT_TRANSITION}
      {...mask}
      className="overflow-hidden"
    >
      <div className="flex w-full min-w-0 items-center gap-1">
        <button
          type="button"
          onClick={() => setManualOpen(!open)}
          aria-expanded={open}
          className="group/task-btn flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-lg px-1 py-1 text-left transition-colors hover:bg-muted/50 outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {Icon ? (
            <Icon
              className={cn(
                "size-4 shrink-0",
                statusIconClass,
                processStatus === "running" && "animate-spin motion-reduce:animate-none"
              )}
            />
          ) : (
            <CheckCircle2Icon
              className={cn(
                "size-4 shrink-0 transition-colors",
                done ? "text-success" : "text-muted-foreground"
              )}
            />
          )}

          <span className="min-w-0 flex-1">
            <TaskHeaderTitle
              label={headerLabel}
              running={processStatus ? processStatus === "running" : custom ? Boolean(task.active) : !done}
              animate={animate}
            />
          </span>

          {custom ? null : (
            <span className="shrink-0 font-mono text-xs text-muted-foreground tabular-nums">
              {Math.min(Math.max(0, revealed - headIndex - 1), task.steps.length)}/
              {task.steps.length}
            </span>
          )}

          <ChevronDownIcon
            aria-hidden
            className={cn(
              "size-3.5 shrink-0 text-muted-foreground transition-transform duration-200 group-hover/task-btn:text-foreground",
              open && "rotate-180"
            )}
          />
        </button>
        {task.accessory ?? null}
      </div>

      <motion.div
        initial={false}
        animate={{ height: open ? "auto" : 0, opacity: open ? 1 : 0 }}
        transition={{
          height: { duration: animate ? 0.28 : 0, ease: SOFT_EASE },
          opacity: { duration: animate ? 0.2 : 0, ease: "easeOut" },
        }}
        className="overflow-hidden"
      >
        {custom ? (
          <div className="mt-0.5 ml-3 flex flex-col gap-1">{task.content}</div>
        ) : (
          <ul aria-live="polite" className="mt-0.5 ml-3 flex flex-col">
            {task.steps.map((step, stepIndex) => {
              const unit = headIndex + 1 + stepIndex
              if (revealed <= unit) return null
              const lastShown =
                stepIndex ===
                Math.min(revealed - headIndex - 2, task.steps.length - 1)
              return (
                <TaskStepItem
                  key={step.id ?? `${step.label}-${stepIndex}`}
                  step={step}
                  active={animate && revealed === unit + 1 && revealed < total}
                  first={stepIndex === 0}
                  last={lastShown}
                  animate={animate}
                />
              )
            })}
          </ul>
        )}
      </motion.div>
    </motion.section>
  )
}

/* ============================================================================
 * 5. 主导出组件：AgentTaskList
 * ============================================================================ */

export function AgentTaskList({
  tasks,
  run = true,
  stepInterval = 750,
  startDelay = 260,
  revealed: controlledRevealed,
  collapseOnComplete = false,
  forceCollapsed = false,
  processStatus,
  workingLabel = "正在执行工具链…",
  onComplete,
  className,
}: AgentTaskListProps) {
  const { ref, shouldAnimate } = useMotionConfig()

  const spans = React.useMemo<TaskSpan[]>(() => {
    const offsets = tasks.reduce<number[]>(
      (acc, task) => [...acc, (acc[acc.length - 1] ?? 0) + 1 + task.steps.length],
      [0]
    )
    return tasks.map((task, idx) => ({
      task,
      headIndex: offsets[idx] ?? 0,
      endIndex: offsets[idx + 1] ?? 0,
    }))
  }, [tasks])

  const rowCount = spans[spans.length - 1]?.endIndex ?? 0
  const total = rowCount + (controlledRevealed === undefined ? 1 : 0)

  const revealed = useRevealTicker({
    total,
    run,
    stepInterval,
    startDelay,
    ...(controlledRevealed === undefined
      ? {}
      : { controlled: controlledRevealed }),
    ...(onComplete ? { onComplete } : {}),
  })

  const showWorking =
    workingLabel !== false && revealed > 0 && revealed < total

  return (
    <div
      ref={ref}
      data-slot="fx-agent-task-list"
      className={cn("flex w-full flex-col gap-1", className)}
    >
      {spans.map(({ task, headIndex, endIndex }, idx) => {
        const effectiveStatus = task.processStatus ?? processStatus
        return revealed <= headIndex ? null : (
          <TaskGroupSection
            key={task.id ?? `${task.title}-${idx}`}
            task={processStatus ? { ...task, processStatus } : task}
            headIndex={headIndex}
            endIndex={endIndex}
            revealed={revealed}
            total={total}
            collapseOnComplete={collapseOnComplete}
            forceCollapsed={forceCollapsed}
            {...(effectiveStatus === undefined ? {} : { processStatus: effectiveStatus })}
            animate={shouldAnimate}
          />
        )
      })}

      {/* 尾部独立状态行：刻意脱离树干连线，表明当前动作正在进行而非已归档结论 */}
      {showWorking && (
        <div className="px-1 py-1">
          <AgentThinking
            variant="stars"
            tone="accent"
            label={workingLabel}
            showTimer={false}
          />
        </div>
      )}
    </div>
  )
}
