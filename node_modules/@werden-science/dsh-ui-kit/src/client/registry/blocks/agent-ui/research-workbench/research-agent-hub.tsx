"use client"

import * as React from "react"
import {
  AlertTriangle,
  Check,
  ChevronDown,
  Ellipsis,
  KeyRound,
  MessageSquare,
  PencilLine,
  Plus,
  ShieldAlert,
  WifiOff,
  X,
} from "lucide-react"
import { AgentAvatar } from "../../../ui/agent-avatar.tsx"
import { Badge } from "../../../ui/badge.tsx"
import { AgentMark } from "../../../ui/agent-mark.tsx"
import { Empty, EmptyDescription, EmptyTitle } from "../../../ui/empty.tsx"
import { ModelProviderMark } from "../../../ui/model-provider-mark.tsx"
import { ResearchAgentAvatar } from "../../../ui/research-agent-avatar.tsx"
import {
  customAgentAvatarConfig,
  isSupervisorAgentId,
  researchAgentWorkflowRank,
  resolveResearchAgentAvatarId,
} from "../../../lib/research-agent-avatars.ts"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../../../ui/popover.tsx"
import {
  PortalContainerProvider,
  usePortalContainer,
} from "../../../ui/portal-container.tsx"
import { Skeleton } from "../../../ui/skeleton.tsx"
import { cn } from "../../../lib/utils.ts"
import {
  formatCompactTokens,
  mergePack,
  parsePromptDocument,
  promptPreview,
  removePromptSnippet,
  updatePromptBlock,
  withPlugins,
  type HubAction,
  type HubAgent,
  type HubCreation,
  type HubDraft,
  type HubFooterState,
  type HubPack,
  type HubPermission,
  type HubPlugin,
  type HubRun,
  type HubRuntime,
  type HubSkill,
  type PromptSnippetSpec,
} from "../../../lib/agent-hub-model.ts"
export type * from "../../../lib/agent-hub-model.ts"

export interface HubPendingRun {
  id: string
  summary: string
  status: "waiting_approval" | "running"
}

export interface ResearchAgentHubProps {
  agents: HubAgent[]
  selectedId: string | null
  onSelect: (id: string) => void
  runtimes: HubRuntime[]
  skills: HubSkill[]
  plugins: HubPlugin[]
  packs?: HubPack[]
  history?: HubRun[]
  onChange: (id: string, patch: Partial<HubDraft>) => void
  onSave: (id: string) => void
  saveState?: "clean" | "dirty" | "saving" | "error"
  footerState?: HubFooterState
  canUndo?: boolean
  onUndo?: () => void
  onRetrySave?: () => void
  defaultSkillIds?: readonly string[]
  defaultPluginIds?: readonly string[]
  runningSessionCount?: number
  onCreateBlank?: () => void
  onOpenCapabilities?: () => void
  error?: string
  notice?: string
  loading?: boolean
  onCreate?: (data: HubCreation) => void
  onAction?: (action: HubAction, id: string) => void
  onRun?: (run: HubRun) => void
  onSkill?: (id: string) => void
  /** Open the full skill dialog directly when a mounted skill row is clicked. */
  onSkillOpen?: (id: string) => void
  onConfigure?: (id: string) => void
  onReviewPermissions?: (id: string) => void
  pendingRuns?: HubPendingRun[]
  onApproveRun?: (runId: string) => void
  onAbortRun?: (runId: string) => void
  inspectorTitle?: string
  inspectorContent?: string
  onCloseInspector?: () => void
  activeView?: "team" | "office"
  onActiveViewChange?: (view: "team" | "office") => void
  /** 为 true 时隐藏内置顶行，由 ResearchWorkbench 统一在顶栏正中呈现「团队配置 | 科研办公室」药丸。 */
  hideHeader?: boolean
  officeSlot?: React.ReactNode
  assembledPreview?: string
  className?: string
  ref?: React.Ref<HTMLDivElement>
  /** Headings already present in the prompt. They render as removable clause blocks. */
  snippets?: PromptSnippetSpec[]
}

const SECTIONS = {
  builtin: "内置科研团队",
  external: "外部协作 Agent",
  custom: "自定义分身",
} as const

const DEFAULT_SNIPPETS: PromptSnippetSpec[] = [
  {
    label: "出处铁律",
    text: "所有学术结论须列出来源与原文页码。不确定的内容标注为待核实。",
  },
  {
    label: "批判审查模式",
    text: "结论先过一遍反方：主动找反例、替代解释与偏差来源，再决定是否写入报告。",
  },
  {
    label: "PRISMA 文献流程",
    text: "按 PRISMA 记录检索、筛选与排除的每一步；数字对不上时先停下核对。",
  },
  {
    label: "物理量纲检查",
    text: "公式与数值先做量纲检查；单位不一致的计算不进入结论。",
  },
]

const RUNTIME_SHORT_LABELS: Readonly<Record<HubRuntime["id"], string>> = {
  "dsh-native": "DSH 原生",
  "claude-code": "Claude Code 底座",
  codex: "Codex 底座",
}

const PERMISSION_SEGMENTS: readonly {
  value: HubPermission
  label: string
  title: string
}[] = [
  { value: "allow", label: "自动", title: "直接执行，不再询问" },
  { value: "ask", label: "先确认", title: "每次执行前先问你" },
  { value: "restrict", label: "只读", title: "只读取，不改写" },
]

function nextCustomAgentName(agents: readonly HubAgent[]): string {
  const existing = new Set(agents.map((a) => a.name.trim()))
  if (!existing.has("新智能体")) return "新智能体"
  let idx = 2
  while (existing.has(`新智能体 ${idx}`)) idx += 1
  return `新智能体 ${idx}`
}

function renderInlineMarkdown(text: string): React.ReactNode {
  const tokens = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g)
  if (tokens.length <= 1) return text
  return tokens.map((part, index) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={index} className="font-semibold text-foreground">
          {part.slice(2, -2)}
        </strong>
      )
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code
          key={index}
          className="rounded bg-muted/70 px-1 py-0.5 font-mono text-xs text-foreground"
        >
          {part.slice(1, -1)}
        </code>
      )
    }
    return <React.Fragment key={index}>{part}</React.Fragment>
  })
}

const ROSTER_ROOT_PARENT = "werden-supervisor"

function isRosterChild(agent: HubAgent, agents: readonly HubAgent[]): boolean {
  const parentId = agent.parentId
  if (!parentId || parentId === ROSTER_ROOT_PARENT) return false
  return agents.some((item) => item.id === parentId)
}

function rosterFamily(agent: HubAgent, agents: readonly HubAgent[]): HubAgent[] {
  if (agent.id === ROSTER_ROOT_PARENT) return [agent]
  const children = agents.filter(
    (item) => item.parentId === agent.id && isRosterChild(item, agents),
  )
  return children.length > 0 ? [agent, ...children] : [agent]
}

const BRANCH_Y = 18
const BRANCH_RADIUS = 6
const BRANCH_WIDTH = 12
const BRANCH_PATH = `M0.5 0 V${BRANCH_Y - BRANCH_RADIUS} Q0.5 ${BRANCH_Y} ${0.5 + BRANCH_RADIUS} ${BRANCH_Y} H11.5`

function RosterBranch({ last }: { last: boolean }) {
  return (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute inset-y-0 left-0 w-3 text-muted-foreground/70"
    >
      <svg
        width={BRANCH_WIDTH}
        height={BRANCH_Y + 1}
        viewBox={`0 0 ${BRANCH_WIDTH} ${BRANCH_Y + 1}`}
        fill="none"
        className="absolute top-0 left-0"
      >
        <path d={BRANCH_PATH} stroke="currentColor" strokeWidth="1.2" />
      </svg>
      {last ? null : (
        <span
          className="absolute left-0 w-px bg-muted-foreground/70"
          style={{ top: BRANCH_Y - BRANCH_RADIUS, bottom: 0 }}
        />
      )}
    </span>
  )
}

function HubAgentPortrait({
  agent,
  size = 30,
}: {
  agent: HubAgent
  size?: number
}) {
  if (agent.runtime && agent.runtime !== "dsh-native") {
    return (
      <span
        aria-hidden="true"
        style={{ width: size, height: size }}
        className="grid shrink-0 place-items-center rounded-lg border border-border/80 bg-card"
      >
        <AgentMark brand={agent.runtime} size={size >= 34 ? "md" : "sm"} decorative />
      </span>
    )
  }
  const isSupervisor = isSupervisorAgentId(agent.id)
  const avatarId =
    resolveResearchAgentAvatarId(isSupervisor ? "coordinator" : agent.id) ??
    resolveResearchAgentAvatarId(`${agent.name} ${agent.role}`)
  if (avatarId) {
    return (
      <ResearchAgentAvatar
        agent={avatarId}
        name={agent.name}
        size={size}
        shape="rounded"
        featured={isSupervisor}
        decorative
      />
    )
  }
  return (
    <AgentAvatar
      config={customAgentAvatarConfig(agent.id || agent.name)}
      size={size}
      className="shrink-0 rounded-[28%]"
    />
  )
}

function RosterMemberButton({
  agent,
  selected,
  onSelect,
}: {
  agent: HubAgent
  selected: boolean
  onSelect: (id: string) => void
}) {
  const hasStatus = !!agent.status && agent.status !== "idle"
  return (
    <button
      type="button"
      aria-current={selected ? "true" : undefined}
      title={`${agent.name} · ${agent.role}`}
      onClick={() => onSelect(agent.id)}
      className={cn(
        "relative grid h-13 w-full shrink-0 cursor-pointer grid-cols-[1.875rem_minmax(0,1fr)] items-center gap-2.5 rounded-lg px-2 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50",
        selected
          ? "bg-card text-card-foreground shadow-2xs ring-1 ring-border/90"
          : "text-foreground hover:bg-muted/70",
      )}
    >
      <HubAgentPortrait agent={agent} size={30} />
      <span className="grid min-w-0">
        <b
          className={cn(
            "truncate text-sm font-medium",
            hasStatus && "pr-3 @6xl/agents:pr-14",
          )}
        >
          {agent.name}
        </b>
        <small className="truncate text-xs text-muted-foreground">
          {agent.role}
        </small>
      </span>
      <RosterStatus status={agent.status} />
    </button>
  )
}

function RosterStatus({ status }: { status: HubAgent["status"] }) {
  if (!status || status === "idle") return null
  const label =
    status === "running"
      ? "运行中"
      : status === "waiting_approval"
        ? "待确认"
        : "异常"
  const tone =
    status === "running"
      ? "text-info"
      : status === "waiting_approval"
        ? "text-warning"
        : "text-destructive"
  const dotTone =
    status === "running"
      ? "bg-info"
      : status === "waiting_approval"
        ? "bg-warning"
        : "bg-destructive"
  return (
    <span
      title={label}
      className={cn(
        "absolute top-2 right-2.5 inline-flex items-center gap-1.5 text-xs whitespace-nowrap",
        tone,
      )}
    >
      <span aria-hidden="true" className={cn("size-1.5 rounded-full", dotTone)} />
      <span className="sr-only @6xl/agents:not-sr-only">{label}</span>
    </span>
  )
}

function RuntimeInlineMenu({
  value,
  runtimes,
  onChange,
}: {
  value: HubRuntime["id"]
  runtimes: HubRuntime[]
  onChange: (next: HubRuntime["id"]) => void
}) {
  const [open, setOpen] = React.useState(false)
  const container = usePortalContainer()
  const currentLabel =
    RUNTIME_SHORT_LABELS[value] ??
    runtimes.find((r) => r.id === value)?.label ??
    value

  if (runtimes.length <= 1) {
    return (
      <span className="inline-flex items-center gap-1">
        <AgentMark brand={value} size="xs" decorative />
        <span>{currentLabel}</span>
      </span>
    )
  }

  return (
    <Popover modal={false} open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label="运行底座"
          className="inline-flex cursor-pointer items-center gap-1 rounded px-1 -mx-1 text-muted-foreground transition-colors hover:bg-secondary/30 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          <AgentMark brand={value} size="xs" decorative />
          <span>{currentLabel}</span>
          <ChevronDown aria-hidden="true" className="size-3 opacity-70" />
        </button>
      </PopoverTrigger>
      {container ? (
        <PopoverContent
          container={container}
          align="start"
          aria-label="切换运行底座"
          className="pointer-events-auto grid w-60 gap-1 rounded-xl border border-border/90 bg-popover p-1.5 text-popover-foreground shadow-lg"
        >
          {runtimes.map((r) => {
            const selected = r.id === value
            const shortLabel = RUNTIME_SHORT_LABELS[r.id] ?? r.label
            return (
              <button
                key={r.id}
                type="button"
                disabled={!r.available}
                onClick={() => {
                  onChange(r.id)
                  setOpen(false)
                }}
                className={cn(
                  "flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50",
                  !r.available
                    ? "cursor-not-allowed opacity-55"
                    : selected
                      ? "bg-accent font-medium text-accent-foreground"
                      : "cursor-pointer hover:bg-muted",
                )}
              >
                <span className="flex min-w-0 flex-1 items-center gap-2">
                  <AgentMark brand={r.id} size="xs" decorative />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-foreground">
                      {shortLabel}
                    </span>
                    {!r.available && r.reason ? (
                      <span className="block truncate text-muted-foreground">
                        {r.reason}
                      </span>
                    ) : null}
                  </span>
                </span>
                {selected ? (
                  <Check aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
                ) : null}
              </button>
            )
          })}
        </PopoverContent>
      ) : null}
    </Popover>
  )
}

function InlineLineEdit({
  value,
  ariaLabel,
  placeholder,
  editable,
  className,
  inputClassName,
  autoEdit = false,
  onCommit,
}: {
  value: string
  ariaLabel: string
  placeholder: string
  editable: boolean
  className?: string
  inputClassName?: string
  autoEdit?: boolean
  onCommit: (next: string) => void
}) {
  const [editing, setEditing] = React.useState(autoEdit)
  const [draft, setDraft] = React.useState(value)
  const inputRef = React.useRef<HTMLInputElement>(null)

  React.useEffect(() => {
    if (!editing) setDraft(value)
  }, [value, editing])

  React.useEffect(() => {
    if (editing && inputRef.current) {
      inputRef.current.focus()
      inputRef.current.select()
    }
  }, [editing])

  if (!editable) {
    return <span className={className}>{value}</span>
  }

  if (editing) {
    const finish = () => {
      setEditing(false)
      const trimmed = draft.trim()
      if (trimmed && trimmed !== value) {
        onCommit(trimmed)
      } else {
        setDraft(value)
      }
    }
    return (
      <input
        ref={inputRef}
        type="text"
        aria-label={ariaLabel}
        value={draft}
        placeholder={placeholder}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={finish}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault()
            finish()
          } else if (e.key === "Escape") {
            e.preventDefault()
            setDraft(value)
            setEditing(false)
          }
        }}
        className={cn(
          "w-full rounded-md bg-secondary/20 px-1.5 py-0.5 text-foreground ring-1 ring-ring/35 outline-none",
          inputClassName,
        )}
      />
    )
  }

  return (
    <span
      role="button"
      tabIndex={0}
      aria-label={`点击修改${ariaLabel}`}
      onClick={() => {
        setDraft(value)
        setEditing(true)
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault()
          setDraft(value)
          setEditing(true)
        }
      }}
      className={cn(
        "cursor-text rounded-md px-1 -mx-1 transition-colors hover:bg-secondary/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40",
        className,
      )}
    >
      {value || placeholder}
    </span>
  )
}

function EditableClauseText({
  value,
  ariaLabel,
  mono = false,
  insideSnippet = false,
  failed = false,
  autoFocus = false,
  onEditingChange,
  onChangeValue,
  onRetry,
}: {
  value: string
  ariaLabel: string
  mono?: boolean
  insideSnippet?: boolean
  failed?: boolean
  autoFocus?: boolean
  onEditingChange?: (editing: boolean) => void
  onChangeValue: (next: string) => void
  onRetry?: () => void
}) {
  const [editing, setEditing] = React.useState(autoFocus)
  const [draft, setDraft] = React.useState(value)
  const areaRef = React.useRef<HTMLTextAreaElement>(null)
  const startValueRef = React.useRef(value)

  React.useEffect(() => {
    if (!editing) setDraft(value)
  }, [value, editing])

  const resize = React.useCallback(() => {
    const el = areaRef.current
    if (!el) return
    el.style.height = "0px"
    el.style.height = `${Math.max(el.scrollHeight, 24)}px`
  }, [])

  React.useEffect(() => {
    if (editing) {
      resize()
      const el = areaRef.current
      if (el) {
        el.focus()
        const len = el.value.length
        el.setSelectionRange(len, len)
      }
    }
  }, [editing, resize])

  const startEdit = () => {
    startValueRef.current = value
    setDraft(value)
    setEditing(true)
    onEditingChange?.(true)
  }

  const commitEdit = () => {
    setEditing(false)
    onEditingChange?.(false)
    if (draft !== value) {
      onChangeValue(draft)
    }
  }

  const cancelEdit = () => {
    const original = startValueRef.current
    setDraft(original)
    setEditing(false)
    onEditingChange?.(false)
    if (value !== original) {
      onChangeValue(original)
    }
  }

  if (editing) {
    return (
      <div className="min-w-0">
        <textarea
          ref={areaRef}
          aria-label={ariaLabel}
          value={draft}
          rows={1}
          onChange={(e) => {
            const next = e.target.value
            setDraft(next)
            resize()
            onChangeValue(next)
          }}
          onBlur={commitEdit}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault()
              e.currentTarget.blur()
            } else if (e.key === "Escape") {
              e.preventDefault()
              cancelEdit()
            }
          }}
          className={cn(
            "block w-full resize-none overflow-hidden rounded-md px-1.5 py-0.5 -mx-1.5 -my-0.5 text-foreground outline-none",
            mono ? "font-mono text-xs leading-relaxed" : "font-serif text-sm leading-relaxed",
            insideSnippet
              ? "bg-transparent"
              : "bg-secondary/20 ring-1 ring-ring/35",
          )}
        />
      </div>
    )
  }

  return (
    <div className="min-w-0">
      <div
        role="textbox"
        tabIndex={0}
        aria-label={ariaLabel}
        onClick={startEdit}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault()
            startEdit()
          }
        }}
        className={cn(
          "cursor-text rounded-md px-1.5 py-0.5 -mx-1.5 -my-0.5 whitespace-pre-wrap transition-colors hover:bg-secondary/25 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring/35",
          mono ? "font-mono text-xs leading-relaxed" : "font-serif text-sm leading-relaxed",
          failed && "bg-warning/10 ring-1 ring-warning/45",
        )}
      >
        {mono ? value : renderInlineMarkdown(value)}
      </div>
      {failed && !insideSnippet && onRetry ? (
        <p className="mt-1 flex items-center gap-2 font-sans text-xs text-warning">
          <span>没保存上</span>
          <button
            type="button"
            onClick={onRetry}
            className="cursor-pointer font-semibold underline underline-offset-2"
          >
            重试
          </button>
        </p>
      ) : null}
    </div>
  )
}

function DossierPaper({
  agent: a,
  p,
  autoFocusTitle,
}: {
  agent: HubAgent
  p: ResearchAgentHubProps
  autoFocusTitle: boolean
}) {
  const container = usePortalContainer()
  const textColRef = React.useRef<HTMLDivElement>(null)
  const [scrollable, setScrollable] = React.useState(false)
  const [moreOpen, setMoreOpen] = React.useState(false)
  const [confirmKind, setConfirmKind] = React.useState<"delete" | "reset" | null>(null)
  const [previewOpen, setPreviewOpen] = React.useState(false)
  const [skillPickerOpen, setSkillPickerOpen] = React.useState(false)
  const [skillQuery, setSkillQuery] = React.useState("")
  const [pluginPickerOpen, setPluginPickerOpen] = React.useState(false)
  const [writingFirst, setWritingFirst] = React.useState(false)
  const [firstLineDraft, setFirstLineDraft] = React.useState("")
  const [editingSnippetId, setEditingSnippetId] = React.useState<string | null>(null)
  const [lastEditedKey, setLastEditedKey] = React.useState<string | null>(null)
  const [freshSkillIds, setFreshSkillIds] = React.useState<ReadonlySet<string>>(new Set())
  const [localSavedFlash, setLocalSavedFlash] = React.useState(false)
  const firstInputRef = React.useRef<HTMLTextAreaElement>(null)

  const activeSnippets = p.snippets ?? DEFAULT_SNIPPETS
  const snippetLabels = React.useMemo(
    () => activeSnippets.map((s) => s.label),
    [activeSnippets],
  )
  const promptDoc = React.useMemo(
    () => parsePromptDocument(a.prompt, snippetLabels),
    [a.prompt, snippetLabels],
  )
  const isPromptEmpty = promptDoc.blocks.length === 0

  const defaultSkillSet = React.useMemo(
    () => new Set(p.defaultSkillIds ?? []),
    [p.defaultSkillIds],
  )
  const defaultPluginSet = React.useMemo(
    () => new Set(p.defaultPluginIds ?? []),
    [p.defaultPluginIds],
  )

  // Unmanaged callers (e.g. standalone demos without `footerState`) still get 600ms debounced auto-save.
  React.useEffect(() => {
    if (p.footerState !== undefined || p.saveState !== "dirty") return
    const timer = setTimeout(() => {
      p.onSave(a.id)
      setLocalSavedFlash(true)
    }, 600)
    return () => clearTimeout(timer)
  }, [a.id, a.prompt, a.skills, a.plugins, a.permissions, a.name, a.runtime, p])

  React.useEffect(() => {
    if (!localSavedFlash) return
    const timer = setTimeout(() => setLocalSavedFlash(false), 5000)
    return () => clearTimeout(timer)
  }, [localSavedFlash])

  const effectiveFooterState: HubFooterState =
    p.footerState ??
    (p.saveState === "saving" || p.saveState === "dirty"
      ? "saving"
      : p.saveState === "error"
        ? "failed"
        : localSavedFlash
          ? "saved"
          : "idle")

  const updateScrollFade = React.useCallback(() => {
    const el = textColRef.current
    if (!el) return
    const hasMore = el.scrollHeight - el.scrollTop - el.clientHeight > 2
    setScrollable(hasMore)
  }, [])

  React.useEffect(() => {
    updateScrollFade()
    const timer = setTimeout(updateScrollFade, 90)
    return () => clearTimeout(timer)
  }, [a.prompt, a.skills.length, a.plugins.length, effectiveFooterState, updateScrollFade])

  React.useEffect(() => {
    if (writingFirst && firstInputRef.current) {
      firstInputRef.current.focus()
    }
  }, [writingFirst])

  const change = (patch: Partial<HubDraft>) => p.onChange(a.id, patch)
  const doAction = (act: HubAction) => {
    setMoreOpen(false)
    setConfirmKind(null)
    p.onAction?.(act, a.id)
  }

  const handleRetry = () => {
    if (p.onRetrySave) p.onRetrySave()
    else p.onSave(a.id)
  }

  const markFreshSkills = (ids: readonly string[]) => {
    setFreshSkillIds(new Set(ids))
    setTimeout(() => setFreshSkillIds(new Set()), 2400)
  }

  // Order skills so user-mounted & specialist-specific skills come before generic shared defaults.
  const orderedSkills = React.useMemo(() => {
    const extra = a.skills.filter((id) => !defaultSkillSet.has(id))
    const defaults = a.skills.filter((id) => defaultSkillSet.has(id))
    const domainDefaults = defaults.filter((id) => {
      const row = p.skills.find((s) => s.id === id)
      return !row?.tags?.includes("shared")
    })
    const sharedDefaults = defaults.filter((id) => {
      const row = p.skills.find((s) => s.id === id)
      return !!row?.tags?.includes("shared")
    })
    return [...domainDefaults, ...extra, ...sharedDefaults]
  }, [a.skills, defaultSkillSet, p.skills])

  const mountedSkillSet = React.useMemo(() => new Set(a.skills), [a.skills])
  const availableSkills = React.useMemo(() => {
    const q = skillQuery.trim().toLowerCase()
    return p.skills.filter((s) => {
      if (mountedSkillSet.has(s.id)) return false
      if (!q) return true
      return (
        s.label.toLowerCase().includes(q) ||
        s.category.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q)
      )
    })
  }, [p.skills, mountedSkillSet, skillQuery])

  const mountedPluginSet = React.useMemo(() => new Set(a.plugins), [a.plugins])
  const unmountedPlugins = React.useMemo(
    () => p.plugins.filter((item) => !mountedPluginSet.has(item.id)),
    [p.plugins, mountedPluginSet],
  )

  const runtimeReady =
    p.runtimes.length === 0 ||
    p.runtimes.some((r) => r.id === a.runtime && r.available)
  const chatButtonLabel =
    isPromptEmpty && !(p.history && p.history.length > 0) ? "开始对话" : "去对话"
  const runningCount =
    p.runningSessionCount ?? (a.status === "running" ? 1 : 0)

  return (
    <main className="flex min-h-0 min-w-0 flex-1 overflow-hidden bg-background">
      <article
        aria-label={`${a.name} · 岗位说明书`}
        className="flex h-full min-h-0 w-full flex-col bg-background text-foreground"
      >
        <div className="relative grid min-h-0 flex-1 grid-cols-1 overflow-hidden @6xl/agents:grid-cols-[minmax(0,1fr)_16rem]">
          {/* Left Document Column */}
          <div
            ref={textColRef}
            onScroll={updateScrollFade}
            className="min-w-0 overflow-y-auto px-6 py-5 @6xl/agents:px-10 @6xl/agents:py-6"
          >
            <div className="mx-auto w-full max-w-3xl">
            {/* Document Header */}
            <header className="flex items-start justify-between gap-4 border-b border-border/70 pb-4">
              <div className="flex min-w-0 flex-1 items-start gap-3.5">
                <div className="mt-0.5 shrink-0">
                  <HubAgentPortrait agent={a} size={36} />
                </div>
                <div className="min-w-0 flex-1">
                  <h1 className="text-xl leading-snug font-semibold tracking-tight text-foreground">
                    <InlineLineEdit
                      value={a.name}
                      ariaLabel="成员名称"
                      placeholder="填写智能体名称"
                      editable={a.kind !== "builtin"}
                      autoEdit={autoFocusTitle}
                      onCommit={(name) => {
                        setLastEditedKey("header:name")
                        change({ name })
                      }}
                    />
                  </h1>
                  <p className="mt-1 text-sm text-muted-foreground">
                    <InlineLineEdit
                      value={a.role}
                      ariaLabel="职责定位"
                      placeholder="点击填写一句话职责"
                      editable={a.kind !== "builtin"}
                      onCommit={(role) => {
                        setLastEditedKey("header:role")
                        change({ role })
                      }}
                    />
                  </p>
                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                  <span className="rounded-md bg-muted/70 px-1.5 py-0.5 font-mono text-foreground/80">
                    @{a.id}
                  </span>
                  {a.kind === "custom" ? (
                    <span className="rounded-md bg-muted/70 px-1.5 py-0.5">自定义</span>
                  ) : null}
                  <span className="rounded-md bg-muted/70 px-1.5 py-0.5">
                    <RuntimeInlineMenu
                      value={a.runtime}
                      runtimes={p.runtimes}
                      onChange={(runtime) => {
                        setLastEditedKey("header:runtime")
                        change({ runtime })
                      }}
                    />
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-md bg-muted/70 px-1.5 py-0.5">
                    {a.model && a.model !== "auto" ? (
                      <ModelProviderMark providerId={a.model} size={12} decorative />
                    ) : null}
                    <span>{!a.model || a.model === "auto" ? "自动选模型" : a.model}</span>
                  </span>
                </div>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1 pt-1">
                <button
                  type="button"
                  disabled={!p.onAction || !runtimeReady}
                  onClick={() => doAction("chat")}
                  className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-xs font-medium whitespace-nowrap text-foreground transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <MessageSquare
                    aria-hidden="true"
                    className="size-3.5 text-muted-foreground"
                  />
                  <span>{chatButtonLabel}</span>
                </button>

                <Popover
                  modal={false}
                  open={moreOpen}
                  onOpenChange={(next) => {
                    setMoreOpen(next)
                    if (!next) setConfirmKind(null)
                  }}
                >
                  <PopoverTrigger asChild>
                    <button
                      type="button"
                      disabled={!p.onAction}
                      aria-label="更多操作"
                      className="grid size-8 cursor-pointer place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <Ellipsis aria-hidden="true" className="size-4" />
                    </button>
                  </PopoverTrigger>
                  {container ? (
                    <PopoverContent
                      container={container}
                      align="end"
                      aria-label="成员操作"
                      className="pointer-events-auto grid w-48 gap-1 rounded-xl border border-border/90 bg-popover p-1.5 text-popover-foreground shadow-lg"
                    >
                      {confirmKind ? (
                        <div className="grid gap-1.5 p-1.5">
                          <p className="text-xs text-foreground">
                            {confirmKind === "delete"
                              ? "删除这个自定义分身？"
                              : "恢复为内置默认配置？"}
                          </p>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => doAction(confirmKind)}
                              className="flex-1 cursor-pointer rounded-md bg-destructive px-2.5 py-1.5 text-xs font-medium text-destructive-foreground transition-opacity hover:opacity-90"
                            >
                              确认{confirmKind === "delete" ? "删除" : "恢复"}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmKind(null)}
                              className="cursor-pointer rounded-md px-2.5 py-1.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
                            >
                              取消
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => doAction("clone")}
                            className="w-full cursor-pointer rounded-lg px-2.5 py-1.5 text-left text-xs text-foreground transition-colors hover:bg-muted"
                          >
                            克隆为新智能体
                          </button>
                          <button
                            type="button"
                            onClick={() => doAction("export")}
                            className="w-full cursor-pointer rounded-lg px-2.5 py-1.5 text-left text-xs text-foreground transition-colors hover:bg-muted"
                          >
                            导出为 Markdown
                          </button>
                          {a.kind === "builtin" && a.isModified ? (
                            <button
                              type="button"
                              onClick={() => setConfirmKind("reset")}
                              className="w-full cursor-pointer rounded-lg px-2.5 py-1.5 text-left text-xs text-foreground transition-colors hover:bg-muted"
                            >
                              恢复默认
                            </button>
                          ) : null}
                          {a.kind === "custom" ? (
                            <button
                              type="button"
                              onClick={() => setConfirmKind("delete")}
                              className="w-full cursor-pointer rounded-lg px-2.5 py-1.5 text-left text-xs text-destructive transition-colors hover:bg-destructive/10"
                            >
                              删除
                            </button>
                          ) : null}
                        </>
                      )}
                    </PopoverContent>
                  ) : null}
                </Popover>
              </div>
            </header>

            {a.permissionsMapped === false ? (
              <div
                role="alert"
                className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-foreground"
              >
                <span className="flex items-center gap-2">
                  <ShieldAlert
                    aria-hidden="true"
                    className="size-3.5 shrink-0 text-warning"
                  />
                  <span>
                    该外部导入分身含待复核的权限映射，确认后方可正式启用。
                  </span>
                </span>
                {p.onReviewPermissions ? (
                  <button
                    type="button"
                    onClick={() => p.onReviewPermissions?.(a.id)}
                    className="cursor-pointer rounded-md border border-warning/45 bg-card px-2.5 py-1 text-xs font-medium text-foreground hover:bg-accent/50"
                  >
                    确认复核
                  </button>
                ) : null}
              </div>
            ) : null}

            {/* Clause 1: System Prompt */}
            <section className="mt-5">
              <h2 className="flex flex-wrap items-center gap-2 text-sm leading-snug font-semibold text-foreground">
                <span className="font-mono text-xs font-medium text-muted-foreground tabular-nums">
                  01
                </span>
                <span>系统指令</span>
                <span className="ml-auto inline-flex items-center gap-2.5 text-xs font-normal text-muted-foreground">
                  <span>
                    {isPromptEmpty && !writingFirst
                      ? "Markdown · 0 字"
                      : "Markdown"}
                  </span>
                  {!isPromptEmpty ? (
                    <span className="inline-flex items-center gap-1">
                      <PencilLine aria-hidden="true" strokeWidth={1.5} className="size-3" />
                      <span>点正文即改</span>
                    </span>
                  ) : null}
                  <Popover
                    modal={false}
                    open={previewOpen}
                    onOpenChange={setPreviewOpen}
                  >
                    <PopoverTrigger asChild>
                      <button
                        type="button"
                        className="inline-flex h-6 cursor-pointer items-center rounded-md border border-border/75 bg-muted/40 px-2 text-xs font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                      >
                        拼装预览
                      </button>
                    </PopoverTrigger>
                    {container ? (
                      <PopoverContent
                        container={container}
                        align="end"
                        role="dialog"
                        aria-label="拼装后的提示词"
                        className="pointer-events-auto flex max-h-[62vh] w-117 max-w-[90vw] flex-col rounded-xl border border-border/90 bg-card p-3.5 text-card-foreground shadow-lg"
                      >
                        <h5 className="pb-2 text-xs font-semibold text-muted-foreground">
                          拼装后的提示词 · 只读
                        </h5>
                        <pre className="min-h-0 flex-1 overflow-auto font-sans text-xs leading-relaxed whitespace-pre-wrap text-foreground">
                          {p.assembledPreview ??
                            (isPromptEmpty
                              ? "（还没有写提示词）"
                              : promptPreview(a, p.skills))}
                        </pre>
                        <p className="mt-2 border-t border-border/60 pt-2 text-xs text-muted-foreground">
                          改完正文，这里会跟着变。
                        </p>
                      </PopoverContent>
                    ) : null}
                  </Popover>
                </span>
              </h2>

              <div className="mt-2.5 rounded-xl border border-border/65 bg-muted/20 px-4 py-3 text-sm leading-relaxed text-foreground">
                {isPromptEmpty ? (
                  writingFirst ? (
                    <div className="mt-1 rounded-lg border border-dashed border-border/90 p-3">
                      <textarea
                        ref={firstInputRef}
                        aria-label="系统提示词首句"
                        value={firstLineDraft}
                        rows={2}
                        placeholder="写下它的核心职责与完成标准，回车生效…"
                        onChange={(e) => setFirstLineDraft(e.target.value)}
                        onBlur={() => {
                          const trimmed = firstLineDraft.trim()
                          setWritingFirst(false)
                          setFirstLineDraft("")
                          if (trimmed) {
                            setLastEditedKey("prompt:first")
                            change({ prompt: trimmed })
                          }
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && !e.shiftKey) {
                            e.preventDefault()
                            e.currentTarget.blur()
                          } else if (e.key === "Escape") {
                            e.preventDefault()
                            setFirstLineDraft("")
                            setWritingFirst(false)
                          }
                        }}
                        className="block w-full resize-none bg-transparent font-serif text-sm leading-relaxed text-foreground outline-none"
                      />
                    </div>
                  ) : (
                    <div className="mt-1 rounded-lg border border-dashed border-border/90 px-4 py-3.5">
                      <p className="font-serif text-sm leading-relaxed text-muted-foreground">
                        告诉它做什么、按什么标准判断做完了。
                      </p>
                      <button
                        type="button"
                        onClick={() => setWritingFirst(true)}
                        className="mt-2 cursor-pointer font-sans text-xs font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                      >
                        写第一句
                      </button>
                    </div>
                  )
                ) : (
                  <div className="space-y-1.5">
                    {promptDoc.blocks.map((block) => {
                      if (block.kind === "heading") {
                        const key = block.id
                        return (
                          <div key={key} className="pt-1 first:pt-0">
                            <EditableClauseText
                              value={block.text}
                              ariaLabel={`小节标题 ${block.text}`}
                              failed={
                                effectiveFooterState === "failed" &&
                                lastEditedKey === key
                              }
                              onRetry={handleRetry}
                              onChangeValue={(next) => {
                                setLastEditedKey(key)
                                change({
                                  prompt: updatePromptBlock(
                                    a.prompt,
                                    snippetLabels,
                                    block.id,
                                    next,
                                  ),
                                })
                              }}
                            />
                          </div>
                        )
                      }

                      if (block.kind === "list") {
                        return (
                          <ol key={block.id} className="space-y-1">
                            {block.items.map((item, idx) => {
                              const key = `${block.id}:${item.id}`
                              return (
                                <li
                                  key={item.id}
                                  className="grid grid-cols-[1.375rem_minmax(0,1fr)] items-baseline"
                                >
                                  <span className="font-mono text-xs text-muted-foreground tabular-nums">
                                    {idx + 1}
                                  </span>
                                  <EditableClauseText
                                    value={item.text}
                                    ariaLabel={`第 ${idx + 1} 条工作准则`}
                                    failed={
                                      effectiveFooterState === "failed" &&
                                      lastEditedKey === key
                                    }
                                    onRetry={handleRetry}
                                    onChangeValue={(next) => {
                                      setLastEditedKey(key)
                                      change({
                                        prompt: updatePromptBlock(
                                          a.prompt,
                                          snippetLabels,
                                          block.id,
                                          next,
                                          item.id,
                                        ),
                                      })
                                    }}
                                  />
                                </li>
                              )
                            })}
                          </ol>
                        )
                      }

                      if (block.kind === "snippet") {
                        const key = `snippet:${block.label.trim()}`
                        const isEditing = editingSnippetId === block.id
                        const isFailed =
                          effectiveFooterState === "failed" &&
                          lastEditedKey === key
                        return (
                          <div
                            key={block.id}
                            className={cn(
                              "-mx-2 mt-1.5 rounded-lg px-2 py-1.5 transition-colors",
                              isEditing &&
                                "bg-secondary/20 ring-1 ring-ring/30",
                              isFailed &&
                                "bg-warning/10 ring-1 ring-warning/45",
                            )}
                          >
                            <h3 className="flex items-baseline justify-between gap-2 text-xs font-semibold text-foreground/75">
                              <span>{block.label}</span>
                              <span className="inline-flex items-center gap-1.5">
                                {isEditing ? (
                                  <span className="font-sans text-xs font-normal text-muted-foreground">
                                    编辑中
                                  </span>
                                ) : null}
                                <button
                                  type="button"
                                  aria-label="移除这条条款"
                                  title="移除这条条款"
                                  onClick={() => {
                                    setLastEditedKey(key)
                                    change({
                                      prompt: removePromptSnippet(
                                        a.prompt,
                                        snippetLabels,
                                        block.label,
                                      ),
                                    })
                                  }}
                                  className="grid size-5 cursor-pointer place-items-center rounded text-sm leading-none text-muted-foreground transition-colors hover:bg-muted hover:text-destructive"
                                >
                                  ×
                                </button>
                              </span>
                            </h3>
                            <EditableClauseText
                              value={block.body}
                              ariaLabel={`条款 ${block.label}`}
                              insideSnippet
                              onEditingChange={(ed) => {
                                setEditingSnippetId(ed ? block.id : null)
                              }}
                              onChangeValue={(next) => {
                                setLastEditedKey(key)
                                change({
                                  prompt: updatePromptBlock(
                                    a.prompt,
                                    snippetLabels,
                                    block.id,
                                    next,
                                  ),
                                })
                              }}
                            />
                            {isFailed ? (
                              <p className="mt-1 flex items-center gap-2 font-sans text-xs text-warning">
                                <span>没保存上</span>
                                <button
                                  type="button"
                                  onClick={handleRetry}
                                  className="cursor-pointer font-semibold underline underline-offset-2"
                                >
                                  重试
                                </button>
                              </p>
                            ) : null}
                          </div>
                        )
                      }

                      if (block.kind === "code") {
                        const key = block.id
                        return (
                          <div
                            key={key}
                            className="rounded-md bg-muted/55 px-2.5 py-1.5"
                          >
                            <EditableClauseText
                              value={block.raw}
                              ariaLabel="代码块提示词"
                              mono
                              failed={
                                effectiveFooterState === "failed" &&
                                lastEditedKey === key
                              }
                              onRetry={handleRetry}
                              onChangeValue={(next) => {
                                setLastEditedKey(key)
                                change({
                                  prompt: updatePromptBlock(
                                    a.prompt,
                                    snippetLabels,
                                    block.id,
                                    next,
                                  ),
                                })
                              }}
                            />
                          </div>
                        )
                      }

                      const key = block.id
                      return (
                        <EditableClauseText
                          key={key}
                          value={block.text}
                          ariaLabel="提示词正文段落"
                          failed={
                            effectiveFooterState === "failed" &&
                            lastEditedKey === key
                          }
                          onRetry={handleRetry}
                          onChangeValue={(next) => {
                            setLastEditedKey(key)
                            change({
                              prompt: updatePromptBlock(
                                a.prompt,
                                snippetLabels,
                                block.id,
                                next,
                              ),
                            })
                          }}
                        />
                      )
                    })}
                  </div>
                )}
              </div>
            </section>

            {/* Clause 2: Skills */}
            <section className="mt-6">
              <h2 className="flex items-center gap-2 text-sm leading-snug font-semibold text-foreground">
                <span className="font-mono text-xs font-medium text-muted-foreground tabular-nums">
                  02
                </span>
                <span>已装配技能</span>
                <span className="ml-auto text-xs font-normal text-muted-foreground tabular-nums">
                  {orderedSkills.length} 项
                </span>
              </h2>

              <ol className="mt-2 divide-y divide-border/50 rounded-xl border border-border/65 bg-card">
                {orderedSkills.length === 0 ? (
                  <li className="px-3.5 py-2.5 text-xs text-muted-foreground">
                    还没挂技能 · 从下方技能目录里挑一项
                  </li>
                ) : (
                  orderedSkills.map((id, idx) => {
                    const skill = p.skills.find((s) => s.id === id)
                    const isDefault = defaultSkillSet.has(id)
                    const isFresh = freshSkillIds.has(id)
                    const missing = skill?.missingDependencies?.length
                      ? `（缺依赖：${skill.missingDependencies.join("、")}）`
                      : ""
                    return (
                      <li
                        key={id}
                        className={cn(
                          "grid min-h-9 grid-cols-[1.5rem_minmax(0,1fr)_auto] items-center gap-3 px-3.5 py-1.5 transition-colors hover:bg-muted/35 @6xl/agents:grid-cols-[1.5rem_auto_minmax(0,1fr)_auto]",
                          isFresh && "bg-secondary/25",
                        )}
                      >
                        <span className="font-mono text-xs text-muted-foreground tabular-nums">
                          {String(idx + 1).padStart(2, "0")}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            if (p.onSkillOpen) p.onSkillOpen(id)
                            else p.onSkill?.(id)
                          }}
                          className="cursor-pointer truncate text-left text-sm font-medium text-foreground transition-colors hover:text-info hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                        >
                          {skill?.label ?? id}
                        </button>
                        <span className="hidden truncate text-xs text-muted-foreground @6xl/agents:inline">
                          {skill?.description ?? ""}
                          {missing ? (
                            <span className="ml-1 text-warning">{missing}</span>
                          ) : null}
                        </span>
                        <span className="inline-flex items-center gap-2.5 justify-self-end">
                          <span className="text-xs text-muted-foreground">
                            {skill?.category ?? ""}
                          </span>
                          {isDefault ? (
                            <span className="rounded bg-muted px-1.5 py-0.5 text-2xs text-muted-foreground">
                              默认
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setLastEditedKey(`skill:${id}`)
                                change({
                                  skills: a.skills.filter((s) => s !== id),
                                })
                              }}
                              className="cursor-pointer text-xs text-muted-foreground transition-colors hover:text-destructive"
                            >
                              移除
                            </button>
                          )}
                        </span>
                      </li>
                    )
                  })
                )}
              </ol>

              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
                <Popover
                  modal={false}
                  open={skillPickerOpen}
                  onOpenChange={(next) => {
                    setSkillPickerOpen(next)
                    if (!next) setSkillQuery("")
                  }}
                >
                  <PopoverTrigger asChild>
                    <button
                      type="button"
                      className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-border/75 bg-card px-2.5 text-xs font-medium text-foreground shadow-2xs transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                    >
                      <Plus aria-hidden="true" strokeWidth={1.5} className="size-3.5 text-muted-foreground" />
                      <span>添一项技能</span>
                    </button>
                  </PopoverTrigger>
                  {container ? (
                    <PopoverContent
                      container={container}
                      align="start"
                      role="dialog"
                      aria-label="技能目录"
                      className="pointer-events-auto w-78 rounded-xl border border-border/90 bg-card p-1.5 text-card-foreground shadow-lg"
                    >
                      <div className="flex items-center justify-between gap-2 px-2 py-1">
                        <h5 className="text-xs font-semibold text-muted-foreground">
                          技能目录
                        </h5>
                      </div>
                      {p.skills.length > 6 ? (
                        <div className="px-2 pb-1.5">
                          <input
                            type="search"
                            aria-label="筛选技能"
                            value={skillQuery}
                            onChange={(e) => setSkillQuery(e.target.value)}
                            placeholder="按名称或分类筛选…"
                            className="h-7 w-full rounded-md border border-border/80 bg-background px-2 text-xs text-foreground outline-none focus:ring-1 focus:ring-ring"
                          />
                        </div>
                      ) : null}
                      <div className="max-h-60 overflow-y-auto">
                        {availableSkills.length === 0 ? (
                          <p className="px-2.5 py-2 text-xs text-muted-foreground">
                            {skillQuery.trim()
                              ? "没有匹配的未挂载技能。"
                              : "能挂的方法都挂上了。"}
                          </p>
                        ) : (
                          availableSkills.map((item) => (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() => {
                                const nextSkills = [...a.skills, item.id]
                                setLastEditedKey(`skill:${item.id}`)
                                markFreshSkills([item.id])
                                change({ skills: nextSkills })
                                setSkillPickerOpen(false)
                                setSkillQuery("")
                              }}
                              className="flex w-full cursor-pointer items-baseline gap-2 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-secondary/30"
                            >
                              <b className="truncate text-xs font-medium text-foreground">
                                {item.label}
                              </b>
                              <span className="shrink-0 text-xs text-muted-foreground">
                                {item.category}
                              </span>
                              <em className="ml-auto shrink-0 not-italic text-xs text-primary">
                                +
                              </em>
                            </button>
                          ))
                        )}
                      </div>
                      <p className="mt-1 border-t border-border/60 px-2.5 pt-2 pb-1 text-xs text-muted-foreground">
                        装更多技能，去
                        {p.onOpenCapabilities ? (
                          <button
                            type="button"
                            onClick={() => {
                              setSkillPickerOpen(false)
                              p.onOpenCapabilities?.()
                            }}
                            className="ml-1 cursor-pointer text-primary underline underline-offset-2"
                          >
                            科研能力库
                          </button>
                        ) : (
                          "「科研能力库」"
                        )}
                      </p>
                    </PopoverContent>
                  ) : null}
                </Popover>

                {p.packs && p.packs.length > 0 ? (
                  <span>
                    或整组加入{" "}
                    {p.packs.map((pack, idx) => {
                      const merged = mergePack(a.skills, pack.skills, p.skills)
                      const added = merged.filter((id) => !mountedSkillSet.has(id))
                      return (
                        <React.Fragment key={pack.id}>
                          {idx > 0 ? " · " : null}
                          <button
                            type="button"
                            disabled={added.length === 0}
                            onClick={() => {
                              setLastEditedKey(`pack:${pack.id}`)
                              markFreshSkills(added)
                              change({ skills: merged })
                            }}
                            className="cursor-pointer font-medium text-info underline decoration-info/40 underline-offset-3 hover:text-info/80 disabled:cursor-default disabled:text-muted-foreground disabled:no-underline"
                          >
                            {pack.label}
                          </button>
                        </React.Fragment>
                      )
                    })}
                  </span>
                ) : null}
              </div>
            </section>

            {/* Clause 3: Tools (Plugins & MCPs) */}
            <section className="mt-6">
              <h2 className="flex flex-wrap items-center gap-2 text-sm leading-snug font-semibold text-foreground">
                <span className="font-mono text-xs font-medium text-muted-foreground tabular-nums">
                  03
                </span>
                <span>可用工具与权限</span>
                <span className="ml-auto inline-flex items-center gap-2.5 text-xs font-normal text-muted-foreground tabular-nums">
                  <span>{a.plugins.length} 项</span>
                  {a.plugins.length > 0 ? <span>按行配置权限</span> : null}
                </span>
              </h2>

              <ul className="mt-2 divide-y divide-border/50 rounded-xl border border-border/65 bg-card">
                {a.plugins.length === 0 ? (
                  <li className="px-3.5 py-2.5 text-xs text-muted-foreground">
                    还没有挂工具
                  </li>
                ) : (
                  a.plugins.map((id) => {
                    const plugin = p.plugins.find((x) => x.id === id)
                    const status = plugin?.status ?? "ready"
                    const kindLabel = plugin?.kind === "mcp" ? "MCP" : "插件"
                    const currentPerm: HubPermission = a.permissions[id] ?? "ask"
                    const removable = !defaultPluginSet.has(id) && a.kind === "custom"
                    return (
                      <li
                        key={id}
                        className="grid min-h-10 grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-3.5 py-1.5"
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          <b
                            className={cn(
                              "truncate text-sm font-medium",
                              status === "offline"
                                ? "text-muted-foreground"
                                : "text-foreground",
                            )}
                          >
                            {plugin?.label ?? id}
                          </b>
                          {status === "missing-key" ? (
                            <span className="inline-flex shrink-0 items-center gap-1 text-xs text-warning">
                              <KeyRound aria-hidden="true" strokeWidth={1.5} className="size-3.5" />
                              <span>{kindLabel} · 待配密钥</span>
                              {p.onConfigure ? (
                                <button
                                  type="button"
                                  onClick={() => p.onConfigure?.(id)}
                                  className="ml-0.5 cursor-pointer font-medium text-info underline decoration-info/40 underline-offset-3 hover:text-info/80"
                                >
                                  去配置
                                </button>
                              ) : null}
                            </span>
                          ) : status === "offline" ? (
                            <span className="inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
                              <WifiOff aria-hidden="true" strokeWidth={1.5} className="size-3.5" />
                              <span>{kindLabel} · 离线</span>
                            </span>
                          ) : (
                            <span className="shrink-0 text-xs text-muted-foreground">
                              {kindLabel} · 就绪
                            </span>
                          )}
                          {removable ? (
                            <button
                              type="button"
                              onClick={() => {
                                setLastEditedKey(`plugin:remove:${id}`)
                                change(
                                  withPlugins(
                                    a,
                                    a.plugins.filter((item) => item !== id),
                                  ),
                                )
                              }}
                              className="cursor-pointer text-xs text-muted-foreground hover:text-destructive"
                            >
                              移除
                            </button>
                          ) : null}
                        </span>

                        <span
                          role="group"
                          aria-label={`${plugin?.label ?? id} 权限`}
                          className="inline-grid grid-cols-3 gap-0.5 rounded-md bg-muted/75 p-0.5"
                        >
                          {PERMISSION_SEGMENTS.map((seg) => {
                            const active = currentPerm === seg.value
                            return (
                              <button
                                key={seg.value}
                                type="button"
                                title={seg.title}
                                aria-pressed={active}
                                onClick={() => {
                                  if (active) return
                                  setLastEditedKey(`perm:${id}`)
                                  change({
                                    permissions: {
                                      ...a.permissions,
                                      [id]: seg.value,
                                    },
                                  })
                                }}
                                className={cn(
                                  "h-6 cursor-pointer rounded px-2 text-xs whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                                  active
                                    ? "bg-card font-semibold text-foreground shadow-2xs ring-1 ring-inset ring-border/70"
                                    : "text-muted-foreground hover:text-foreground",
                                )}
                              >
                                {seg.label}
                              </button>
                            )
                          })}
                        </span>
                      </li>
                    )
                  })
                )}
              </ul>

              <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
                {unmountedPlugins.length > 0 ? (
                  <Popover
                    modal={false}
                    open={pluginPickerOpen}
                    onOpenChange={setPluginPickerOpen}
                  >
                    <PopoverTrigger asChild>
                      <button
                        type="button"
                        className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-border/75 bg-card px-2.5 text-xs font-medium text-foreground shadow-2xs transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                      >
                        <Plus aria-hidden="true" strokeWidth={1.5} className="size-3.5 text-muted-foreground" />
                        <span>挂载已装连接器</span>
                      </button>
                    </PopoverTrigger>
                    {container ? (
                      <PopoverContent
                        container={container}
                        align="start"
                        aria-label="已装连接器"
                        className="pointer-events-auto w-72 rounded-xl border border-border/90 bg-card p-1.5 text-card-foreground shadow-lg"
                      >
                        <h5 className="px-2 py-1 text-xs font-semibold text-muted-foreground">
                          挂载已装插件或 MCP
                        </h5>
                        <div className="max-h-52 overflow-y-auto">
                          {unmountedPlugins.map((item) => (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() => {
                                setLastEditedKey(`plugin:add:${item.id}`)
                                change(withPlugins(a, [...a.plugins, item.id]))
                                setPluginPickerOpen(false)
                              }}
                              className="flex w-full cursor-pointer items-baseline justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors hover:bg-secondary/30"
                            >
                              <span className="truncate font-medium text-foreground">
                                {item.label}
                              </span>
                              <span className="shrink-0 text-muted-foreground">
                                {item.kind === "mcp" ? "MCP" : "插件"}
                              </span>
                            </button>
                          ))}
                        </div>
                      </PopoverContent>
                    ) : null}
                  </Popover>
                ) : null}
                <span>
                  更多连接器可在
                  {p.onOpenCapabilities ? (
                    <button
                      type="button"
                      onClick={p.onOpenCapabilities}
                      className="mx-0.5 cursor-pointer font-medium text-info underline decoration-info/40 underline-offset-3 hover:text-info/80"
                    >
                      科研能力库
                    </button>
                  ) : (
                    "「科研能力库」"
                  )}
                  安装、移除和配密钥。
                </span>
              </div>
            </section>
            </div>
          </div>

          <aside
            aria-label="近期执行"
            className="hidden min-h-0 flex-col gap-5 overflow-y-auto border-l border-border/60 bg-muted/15 px-4 py-5 @6xl/agents:flex @6xl/agents:px-5 @6xl/agents:py-6"
          >
            <section>
              <h4 className="mb-2 text-xs font-semibold text-muted-foreground">
                近期执行
              </h4>
              {a.stats ? (
                <p className="mb-2 text-xs text-muted-foreground tabular-nums">
                  30 天 {a.stats.tasks} 次 ·{" "}
                  <span className="whitespace-nowrap">
                    {formatCompactTokens(a.stats.tokens)}
                  </span>
                </p>
              ) : null}
              {p.history && p.history.length > 0 ? (
                <ul className="space-y-1.5">
                  {p.history.slice(0, 5).map((run) => (
                    <li key={run.id}>
                      {p.onRun ? (
                        <button
                          type="button"
                          onClick={() => p.onRun?.(run)}
                          className="-mx-2 grid w-full cursor-pointer rounded-lg px-2 py-1.5 text-left text-xs leading-snug transition-colors hover:bg-muted/70"
                        >
                          <span className="flex items-center gap-1.5 font-mono text-2xs text-muted-foreground tabular-nums">
                            <span aria-hidden="true" className="size-1.5 rounded-full bg-success" />
                            {run.date}
                          </span>
                          <span className="mt-0.5 line-clamp-2 text-foreground">
                            {run.title}
                          </span>
                        </button>
                      ) : (
                        <div className="grid py-1 text-xs leading-snug">
                          <span className="flex items-center gap-1.5 font-mono text-2xs text-muted-foreground tabular-nums">
                            <span aria-hidden="true" className="size-1.5 rounded-full bg-success" />
                            {run.date}
                          </span>
                          <span className="mt-0.5 line-clamp-2 text-foreground">
                            {run.title}
                          </span>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs leading-relaxed text-muted-foreground">
                  还没有执行记录 · 去对话里发第一句
                </p>
              )}
            </section>
          </aside>

          {/* Bottom scroll fade indicator */}
          <div
            aria-hidden="true"
            className={cn(
              "pointer-events-none absolute inset-x-0 bottom-0 h-6 bg-linear-to-b from-transparent to-background transition-opacity",
              scrollable ? "opacity-100" : "opacity-0",
            )}
          />
        </div>

        {/* Footer Sign Bar */}
        <footer
          data-state={effectiveFooterState}
          className={cn(
            "flex h-12 shrink-0 items-center justify-between gap-4 border-t border-border/65 px-6 transition-colors @6xl/agents:px-10",
            effectiveFooterState === "failed"
              ? "bg-warning/10"
              : "bg-muted/25",
          )}
        >
          <p
            role="status"
            aria-live="polite"
            className="flex min-w-0 items-center gap-2 text-xs"
          >
            {effectiveFooterState === "saving" ? (
              <span
                aria-hidden="true"
                className="size-3.5 shrink-0 rounded-full border-2 border-muted-foreground/35 border-t-muted-foreground motion-safe:animate-spin"
              />
            ) : effectiveFooterState === "failed" ? (
              <AlertTriangle
                aria-hidden="true"
                className="size-3.5 shrink-0 text-warning"
              />
            ) : (
              <Check
                aria-hidden="true"
                className="size-3.5 shrink-0 text-success"
              />
            )}

            <b
              className={cn(
                "font-semibold whitespace-nowrap",
                effectiveFooterState === "failed"
                  ? "text-warning"
                  : "text-foreground",
              )}
            >
              {effectiveFooterState === "saving"
                ? "保存中…"
                : effectiveFooterState === "saved"
                  ? "已保存"
                  : effectiveFooterState === "undone"
                    ? "已撤销"
                    : effectiveFooterState === "failed"
                      ? "没保存上"
                      : "改动即保存"}
            </b>

            <span className="truncate text-muted-foreground">
              {effectiveFooterState === "saving"
                ? "不用点保存"
                : effectiveFooterState === "undone"
                  ? "· 恢复成改动前的样子"
                  : effectiveFooterState === "failed"
                    ? p.error
                      ? `· ${p.error}`
                      : "· 内容还在这页上"
                    : "· 之后新开的会话生效"}
            </span>

            {effectiveFooterState === "saved" && p.canUndo && p.onUndo ? (
              <button
                type="button"
                onClick={p.onUndo}
                className="cursor-pointer font-medium whitespace-nowrap text-primary underline decoration-primary/35 underline-offset-3"
              >
                撤销
              </button>
            ) : null}

            {effectiveFooterState === "failed" ? (
              <button
                type="button"
                onClick={handleRetry}
                className="h-6.5 cursor-pointer rounded-md border border-warning/45 bg-card px-2.5 text-xs font-medium whitespace-nowrap text-warning hover:bg-accent/50"
              >
                重试
              </button>
            ) : null}
          </p>

          <p className="text-xs whitespace-nowrap text-muted-foreground tabular-nums">
            {runningCount > 0
              ? `它正在跑的 ${runningCount} 个会话不受影响`
              : "还没有正在跑的会话"}
          </p>
        </footer>
      </article>
    </main>
  )
}

export function ResearchAgentHub(p: ResearchAgentHubProps) {
  const [root, setRoot] = React.useState<HTMLDivElement | null>(null)
  const [localView, setLocalView] = React.useState<"team" | "office">("team")
  const [freshCustomId, setFreshCustomId] = React.useState<string | null>(null)
  const prevIdsRef = React.useRef<ReadonlySet<string>>(
    new Set(p.agents.map((x) => x.id)),
  )
  const pendingBlankRef = React.useRef(false)
  const inherited = usePortalContainer()
  const a = p.agents.find((agent) => agent.id === p.selectedId)
  const currentView = p.activeView ?? localView
  const canShowOffice =
    p.officeSlot !== undefined || p.onActiveViewChange !== undefined

  React.useEffect(() => {
    const prev = prevIdsRef.current
    const current = new Set(p.agents.map((x) => x.id))
    if (pendingBlankRef.current) {
      const added = p.agents.find((x) => x.kind === "custom" && !prev.has(x.id))
      if (added) {
        setFreshCustomId(added.id)
        pendingBlankRef.current = false
      }
    }
    prevIdsRef.current = current
  }, [p.agents])

  React.useEffect(() => {
    if (freshCustomId && p.selectedId !== freshCustomId) {
      setFreshCustomId(null)
    }
  }, [freshCustomId, p.selectedId])

  const switchView = (next: "team" | "office") => {
    setLocalView(next)
    p.onActiveViewChange?.(next)
  }

  const handleCreateBlank = () => {
    pendingBlankRef.current = true
    if (p.onCreateBlank) {
      p.onCreateBlank()
      return
    }
    if (p.onCreate) {
      const defaultRuntime =
        p.runtimes.find((r) => r.available)?.id ?? "dsh-native"
      p.onCreate({
        name: nextCustomAgentName(p.agents),
        role: "点击填写一句话职责",
        runtime: defaultRuntime,
        prompt: "",
      })
    }
  }

  const canCreate = !!(p.onCreateBlank || p.onCreate)
  const anyRunning = p.agents.some((agent) => agent.status === "running")

  return (
    <div
      ref={p.ref}
      data-slot="research-agent-hub"
      className={cn(
        "@container/agents relative isolate flex h-full min-h-0 min-w-0 flex-col bg-background text-foreground",
        p.className,
      )}
    >
      <div
        ref={setRoot}
        data-slot="agent-overlay-root"
        className="pointer-events-none absolute inset-0 z-50"
      />
      <PortalContainerProvider container={inherited ?? root}>
        {!p.hideHeader ? (
          <div className="grid h-11 shrink-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 border-b border-border/60 px-3">
            <div className="flex min-w-0 items-center gap-2">
              <h2 className="truncate text-sm font-medium text-foreground">
                智能体
              </h2>
              <Badge variant="outline">{p.agents.length}</Badge>
            </div>

            <div className="flex justify-center">
              <div
                role="tablist"
                aria-label="智能体视图"
                className="inline-flex h-8 items-center rounded-full border border-border/60 bg-muted/85 p-0.5 text-xs"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={currentView === "team"}
                  onClick={() => switchView("team")}
                  className={cn(
                    "inline-flex h-7 cursor-pointer items-center rounded-full px-3.5 font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50",
                    currentView === "team"
                      ? "bg-card text-card-foreground shadow-2xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  团队配置
                </button>
                <button
                  type="button"
                  role="tab"
                  disabled={!canShowOffice}
                  aria-selected={currentView === "office"}
                  onClick={() => switchView("office")}
                  className={cn(
                    "inline-flex h-7 items-center rounded-full px-3.5 font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50",
                    !canShowOffice
                      ? "cursor-not-allowed text-muted-foreground/50"
                      : currentView === "office"
                        ? "cursor-pointer bg-card text-card-foreground shadow-2xs"
                        : "cursor-pointer text-muted-foreground hover:text-foreground",
                  )}
                >
                  科研办公室
                </button>
              </div>
            </div>

            <div />
          </div>
        ) : null}

        {p.notice ? (
          <div
            role="status"
            className="flex items-start gap-2 border-b border-warning/35 bg-warning/10 px-4 py-2 text-xs text-foreground"
          >
            <AlertTriangle
              aria-hidden="true"
              className="mt-0.5 size-3.5 shrink-0 text-warning"
            />
            <span className="min-w-0 break-words">{p.notice}</span>
          </div>
        ) : null}

        {currentView === "office" && p.officeSlot ? (
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-4">{p.officeSlot}</div>
        ) : p.loading ? (
          <div role="status" className="grid gap-3 p-4">
            <span className="sr-only">正在加载团队配置</span>
            <Skeleton className="h-12 w-1/2" />
            <Skeleton className="h-40 w-full" />
          </div>
        ) : (
          <div className="grid min-h-0 min-w-0 flex-1 grid-cols-[17.25rem_minmax(0,1fr)] overflow-hidden @6xl/agents:grid-cols-[18.25rem_minmax(0,1fr)]">
            <nav
              aria-label="团队成员"
              className="flex min-h-0 flex-col gap-0.5 overflow-y-auto border-r border-border/70 bg-sidebar/55 px-2.5 py-3.5"
            >
              {(Object.keys(SECTIONS) as (keyof typeof SECTIONS)[]).map(
                (kind, sectionIdx) => {
                  const group = p.agents
                    .filter((x) => x.kind === kind && !isRosterChild(x, p.agents))
                    .sort(
                      (left, right) =>
                        researchAgentWorkflowRank(left.id, left.kind) -
                        researchAgentWorkflowRank(right.id, right.kind),
                    )
                  if (group.length === 0) return null
                  return (
                    <div
                      key={kind}
                      className={cn(
                        "flex flex-col gap-0.5",
                        sectionIdx > 0 && "mt-3",
                      )}
                    >
                      <p className="px-2 py-1.5 text-xs text-muted-foreground">
                        {SECTIONS[kind]}
                      </p>
                      {group.map((agent) => {
                        const family = rosterFamily(agent, p.agents)
                        const [parent, ...children] = family
                        if (!parent || children.length === 0) {
                          return (
                            <RosterMemberButton
                              key={agent.id}
                              agent={agent}
                              selected={agent.id === p.selectedId}
                              onSelect={p.onSelect}
                            />
                          )
                        }
                        return (
                          <div key={agent.id} data-slot="agent-family">
                            <RosterMemberButton
                              agent={parent}
                              selected={parent.id === p.selectedId}
                              onSelect={p.onSelect}
                            />
                            {/* 树干对准父级头像中心：px-2 + size-7.5 / 2，再减去描边起点 0.5px。 */}
                            <ul className="ps-[calc(var(--spacing)*5.75-0.5px)]">
                              {children.map((member, index) => (
                                <li
                                  key={member.id}
                                  data-slot="agent-family-branch"
                                  className="relative ps-3"
                                >
                                  <RosterBranch last={index === children.length - 1} />
                                  <RosterMemberButton
                                    agent={member}
                                    selected={member.id === p.selectedId}
                                    onSelect={p.onSelect}
                                  />
                                </li>
                              ))}
                            </ul>
                          </div>
                        )
                      })}
                    </div>
                  )
                },
              )}

              <button
                type="button"
                disabled={!canCreate}
                onClick={handleCreateBlank}
                className="mt-2.5 inline-flex h-8.5 cursor-pointer items-center gap-1.5 self-start rounded-lg px-2.5 text-xs text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Plus aria-hidden="true" className="size-3.5" />
                <span>自建智能体</span>
              </button>

              {anyRunning ? (
                <p className="mt-auto flex items-center gap-1.5 px-2.5 pt-3 pb-1 text-xs text-muted-foreground @6xl/agents:hidden">
                  <span
                    aria-hidden="true"
                    className="size-1.5 rounded-full bg-info"
                  />
                  <span>蓝点 = 有会话在跑</span>
                </p>
              ) : null}
            </nav>

            {a ? (
              <DossierPaper
                key={a.id}
                agent={a}
                p={p}
                autoFocusTitle={freshCustomId === a.id}
              />
            ) : (
              <Empty>
                <EmptyTitle>
                  {p.agents.length ? "选择团队成员" : "团队中暂无成员"}
                </EmptyTitle>
                <EmptyDescription>
                  从左侧目录选择成员，或点击「自建智能体」开启空白岗位说明书。
                </EmptyDescription>
              </Empty>
            )}
          </div>
        )}

        {p.inspectorContent ? (
          <div
            role="dialog"
            aria-label={p.inspectorTitle ?? "详情查看器"}
            className="pointer-events-auto absolute inset-y-0 right-0 z-40 flex w-full max-w-lg flex-col border-l border-border/80 bg-popover p-4 text-popover-foreground shadow-2xl"
          >
            <div className="flex items-center justify-between gap-2 border-b border-border/60 pb-3">
              <strong className="truncate text-sm font-semibold">
                {p.inspectorTitle ?? "详情查看器"}
              </strong>
              {p.onCloseInspector ? (
                <button
                  type="button"
                  aria-label="关闭详情查看器"
                  onClick={p.onCloseInspector}
                  className="grid size-7 cursor-pointer place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <X aria-hidden="true" className="size-4" />
                </button>
              ) : null}
            </div>
            <pre className="mt-3 min-h-0 flex-1 overflow-auto rounded-xl border border-border/60 bg-muted/40 p-3 font-mono text-xs leading-5 whitespace-pre-wrap break-words text-foreground">
              {p.inspectorContent}
            </pre>
          </div>
        ) : null}
      </PortalContainerProvider>
    </div>
  )
}
