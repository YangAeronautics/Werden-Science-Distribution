"use client"

import * as React from "react"
import {
  ArrowUpIcon,
  AtSignIcon,
  BotIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CircleIcon,
  DownloadIcon,
  EyeIcon,
  FileCode2Icon,
  FileSpreadsheetIcon,
  FileTextIcon,
  FilmIcon,
  FlagIcon,
  FolderGit2Icon,
  FolderIcon,
  ImageIcon,
  LightbulbIcon,
  ListTodoIcon,
  Loader2Icon,
  MicIcon,
  PencilIcon,
  PlusIcon,
  SearchIcon,
  ShieldIcon,
  SlashIcon,
  SlidersHorizontalIcon,
  SparklesIcon,
  SquareIcon,
  TargetIcon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react"

import { DOMAIN_KNOWLEDGE_TRADEOFFS } from "../../lib/domain-knowledge-tradeoffs.ts"
import { cn } from "../../lib/utils.ts"
import { StarBorder } from "../../motion/surfaces/star-border.tsx"
import { ApprovalPanel, type ApprovalDecision } from "../../ui/approval-panel.tsx"
import { Badge } from "../../ui/badge.tsx"
import { Button } from "../../ui/button.tsx"
import { Kbd } from "../../ui/kbd.tsx"
import { PlanReviewPanel } from "../../ui/plan-review-panel.tsx"
import {
  QuestionPanel,
  type QuestionAnswer,
  type QuestionItem,
} from "../../ui/question-panel.tsx"
import { QueueDock, type QueueDockItem } from "../../ui/queue-dock.tsx"
import { ModelProviderMark } from "../../ui/model-provider-mark.tsx"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../../ui/popover.tsx"
import { Separator } from "../../ui/separator.tsx"
import { Slider } from "../../ui/slider.tsx"
import { Switch } from "../../ui/switch.tsx"

/* ============================================================================
 * 0. 类型契约与默认数据集（纯数据驱动，外部业务可完全覆盖）
 * ============================================================================ */

/** DSH `ui-permission-presets` machine values. */
export type ComposerPermissionMode = "read-only" | "workspace-write" | "danger-full-access"

export interface ComposerPermissionOption {
  id: ComposerPermissionMode
  label: string
  description: string
}

/** Built-in presets from `permission.access` (仅可查看 / 工作区内修改 / 完全权限). */
export const COMPOSER_PERMISSIONS: ComposerPermissionOption[] = [
  {
    id: "read-only",
    label: "仅可查看",
    description: "只读查看，不改工作区文件",
  },
  {
    id: "workspace-write",
    label: "工作区内修改",
    description: "可在当前工作区内修改文件",
  },
  {
    id: "danger-full-access",
    label: "完全权限",
    description: "减少确认步骤，可执行敏感操作、文件修改或外部命令",
  },
]

/** DSH `ui-commands` plus-menu rows. Section order matches the host command menu. */
export const COMPOSER_COMMANDS = [
  { section: "添加", id: "file", label: "文件", alias: "file", description: "" },
  { section: "添加", id: "goal", label: "目标", alias: "goal", description: "设置或查看长期任务目标" },
  { section: "添加", id: "plan", label: "计划", alias: "plan", description: "进入或退出计划模式" },
  { section: "添加", id: "feedback", label: "反馈", alias: "feedback", description: "发送关于当前会话的反馈" },
  { section: "指令", id: "compact", label: "压缩", alias: "compact", description: "压缩以上对话内容" },
  { section: "指令", id: "permission", label: "权限", alias: "permission", description: "切换权限预设（沙箱模式与审批策略）" },
  { section: "指令", id: "model", label: "模型", alias: "model", description: "选择本会话使用的模型" },
  { section: "指令", id: "export", label: "下载日志", alias: "export", description: "将当前会话内容导出为 ZIP" },
] as const

export type ComposerCommandId = (typeof COMPOSER_COMMANDS)[number]["id"]

export interface ComposerWorkspaceFolder {
  id: string
  prefix: string
  name: string
  branch?: string
}

export const DEFAULT_WORKSPACE_FOLDERS: ComposerWorkspaceFolder[] = [
  { id: "ws-1", prefix: "products/", name: "agent-studio", branch: "main" },
  {
    id: "ws-2",
    prefix: "packages/",
    name: "shadcn-registry",
    branch: "feat/composer",
  },
  { id: "ws-3", prefix: "services/", name: "mcp-gateway", branch: "release" },
]

export type ComposerAttachmentKind =
  | "image"
  | "document"
  | "spreadsheet"
  | "code"
  | "video"

export interface ComposerAttachmentItem {
  id: string
  name: string
  kind: ComposerAttachmentKind
  /** 图片缩略图地址（可选） */
  previewUrl?: string
  /** 0~99 显示顺时针上传进度环与百分比；undefined 或 >=100 显示已完成与移除钮 */
  progress?: number
}

export interface ComposerMcpServer {
  id: string
  name: string
  initial: string
  status: "connected" | "idle" | "connecting" | "error"
  toolCount?: number
  enabled: boolean
}

export const DEFAULT_MCP_SERVERS: ComposerMcpServer[] = [
  {
    id: "figma",
    name: "Figma Design",
    initial: "F",
    status: "connected",
    toolCount: 26,
    enabled: true,
  },
  {
    id: "github",
    name: "GitHub Repo",
    initial: "G",
    status: "connected",
    toolCount: 34,
    enabled: true,
  },
  {
    id: "postgres",
    name: "Local Postgres",
    initial: "P",
    status: "error",
    toolCount: 12,
    enabled: false,
  },
]

export interface ComposerModelReasoningEffort {
  id: string
  name: string
  description?: string
}

export interface ComposerModelReasoning {
  efforts: readonly ComposerModelReasoningEffort[]
  defaultEffort?: string
}

export type ComposerModelSourceGroup = "werden-cloud" | "dsh-official" | "custom"

export interface ComposerModelOption {
  id: string
  name: string
  tag?: string
  /** Model lab/family id for Werden Cloud left rail (e.g. 'claude' | 'openai' | 'gemini' | 'deepseek' | 'glm' | 'grok' | 'minimax'). */
  family?: string
  /** Optional display label for the family rail. */
  familyName?: string
  /** Adapter-declared reasoning metadata (e.g. DSH modelCatalog). */
  reasoning?: ComposerModelReasoning
}

export interface ComposerModelProvider {
  id: string
  name: string
  /** Source tier used by the 3-group model picker (Werden 云 / DSH 官方 / 自配模型). */
  sourceGroup?: ComposerModelSourceGroup
  models: ComposerModelOption[]
}

export interface ComposerCloudAccountBanner {
  status: "unauthenticated" | "authenticated" | "offline_degraded"
  /** Pre-formatted CNY balance string such as '¥105.00'. */
  balanceText?: string
  lowBalance?: boolean
  zeroBalance?: boolean
  orgName?: string
  degradedReason?: string | null
  onOpenAuth?: () => void
  onOpenRecharge?: () => void
}

export interface ComposerModelFailure {
  id: string
  name: string
  message: string
}

export const DEFAULT_MODEL_PROVIDERS: ComposerModelProvider[] = [
  {
    id: "anthropic",
    name: "Anthropic",
    models: [
      { id: "anthropic/claude-4.5-sonnet", name: "Claude 4.5 Sonnet", tag: "主力" },
      { id: "anthropic/claude-4.5-opus", name: "Claude 4.5 Opus", tag: "旗舰" },
      { id: "anthropic/claude-4.5-haiku", name: "Claude 4.5 Haiku", tag: "极速" },
    ],
  },
  {
    id: "openai",
    name: "OpenAI",
    models: [
      { id: "openai/gpt-5.4", name: "GPT-5.4" },
      { id: "openai/gpt-5.4-mini", name: "GPT-5.4 Mini", tag: "高性价比" },
      { id: "openai/o4-pro", name: "o4 Pro", tag: "深度推理" },
    ],
  },
  {
    id: "google",
    name: "Google",
    models: [
      { id: "google/gemini-3-pro", name: "Gemini 3 Pro", tag: "百万窗口" },
      { id: "google/gemini-3-flash", name: "Gemini 3 Flash" },
    ],
  },
  {
    id: "xai",
    name: "xAI",
    models: [
      { id: "xai/grok", name: "Grok" },
      { id: "xai/grok-mini", name: "Grok Mini", tag: "极速" },
    ],
  },
  {
    id: "vertex",
    name: "Vertex AI",
    models: [{ id: "vertex/gemini", name: "Gemini" }],
  },
  {
    id: "meta",
    name: "Meta",
    models: [{ id: "meta/llama", name: "Llama" }],
  },
  {
    id: "mistral",
    name: "Mistral",
    models: [
      { id: "mistral/mistral-large", name: "Mistral Large" },
      { id: "mistral/codestral", name: "Codestral", tag: "代码" },
    ],
  },
  {
    id: "cohere",
    name: "Cohere",
    models: [{ id: "cohere/command", name: "Command" }],
  },
  {
    id: "deepseek",
    name: "DeepSeek",
    models: [
      { id: "deepseek/deepseek-r2", name: "DeepSeek R2", tag: "思维链" },
      { id: "deepseek/deepseek-v3.2", name: "DeepSeek V3.2" },
    ],
  },
  {
    id: "qwen",
    name: "Qwen",
    models: [
      { id: "qwen/qwen-3.5-coder", name: "Qwen 3.5 Coder", tag: "代码专精" },
      { id: "qwen/qwen-3.5-max", name: "Qwen 3.5 Max" },
    ],
  },
  {
    id: "kimi",
    name: "Kimi",
    models: [{ id: "kimi/kimi", name: "Kimi" }],
  },
  {
    id: "zhipu",
    name: "Zhipu",
    models: [{ id: "zhipu/glm", name: "GLM" }],
  },
  {
    id: "zai",
    name: "Z.ai",
    models: [{ id: "zai/glm", name: "GLM" }],
  },
  {
    id: "minimax",
    name: "MiniMax",
    models: [{ id: "minimax/minimax", name: "MiniMax" }],
  },
  {
    id: "stepfun",
    name: "StepFun",
    models: [{ id: "stepfun/step", name: "Step" }],
  },
  {
    id: "doubao",
    name: "Doubao",
    models: [{ id: "doubao/doubao", name: "Doubao" }],
  },
  {
    id: "volcengine",
    name: "Volcengine",
    models: [{ id: "volcengine/doubao", name: "Doubao" }],
  },
  {
    id: "baidu",
    name: "Baidu",
    models: [{ id: "baidu/ernie", name: "ERNIE" }],
  },
  {
    id: "tencent",
    name: "Tencent",
    models: [{ id: "tencent/hunyuan", name: "Hunyuan" }],
  },
  {
    id: "xiaomi",
    name: "Xiaomi MiMo",
    models: [{ id: "xiaomi/mimo", name: "MiMo" }],
  },
  {
    id: "longcat",
    name: "LongCat",
    models: [{ id: "longcat/longcat", name: "LongCat" }],
  },
  {
    id: "huawei",
    name: "Huawei",
    models: [{ id: "huawei/pangu", name: "Pangu" }],
  },
  {
    id: "baichuan",
    name: "Baichuan",
    models: [{ id: "baichuan/baichuan", name: "Baichuan" }],
  },
  {
    id: "yi",
    name: "Yi",
    models: [{ id: "yi/yi", name: "Yi" }],
  },
  {
    id: "internlm",
    name: "InternLM",
    models: [{ id: "internlm/internlm", name: "InternLM" }],
  },
  {
    id: "spark",
    name: "Spark",
    models: [{ id: "spark/spark", name: "Spark" }],
  },
  {
    id: "sensenova",
    name: "SenseNova",
    models: [{ id: "sensenova/sensenova", name: "SenseNova" }],
  },
  {
    id: "amazon",
    name: "Amazon",
    models: [{ id: "amazon/nova", name: "Nova" }],
  },
  {
    id: "azure",
    name: "Azure",
    models: [{ id: "azure/phi", name: "Phi" }],
  },
  {
    id: "nvidia",
    name: "NVIDIA",
    models: [{ id: "nvidia/nemotron", name: "Nemotron" }],
  },
  {
    id: "groq",
    name: "Groq",
    models: [{ id: "groq/llama", name: "Llama", tag: "高速" }],
  },
  {
    id: "perplexity",
    name: "Perplexity",
    models: [{ id: "perplexity/sonar", name: "Sonar" }],
  },
  {
    id: "voyage",
    name: "Voyage",
    models: [{ id: "voyage/voyage", name: "Voyage" }],
  },
  {
    id: "nous",
    name: "Nous Research",
    models: [{ id: "nous/hermes", name: "Hermes" }],
  },
  {
    id: "ai21",
    name: "AI21",
    models: [{ id: "ai21/jamba", name: "Jamba" }],
  },
  {
    id: "huggingface",
    name: "Hugging Face",
    models: [{ id: "huggingface/llama", name: "Llama", tag: "社区" }],
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    models: [{ id: "openrouter/auto", name: "Auto" }],
  },
  {
    id: "ollama",
    name: "Ollama (本地)",
    models: [
      { id: "ollama/qwen3-32b", name: "Qwen3 32B (Local)" },
      { id: "ollama/llama-4-scout", name: "Llama 4 Scout (Local)" },
    ],
  },
]

export const EFFORT_LEVELS = [
  "Low",
  "Medium",
  "Balanced",
  "High",
  "Very High",
  "Max",
] as const

export interface ComposerTriggerSuggestion {
  id: string
  trigger: "@" | "/"
  kind: "file" | "agent" | "topic" | "command"
  label: string
  description: string
}

export const DEFAULT_TRIGGER_SUGGESTIONS: ComposerTriggerSuggestion[] = [
  {
    id: "file-agents",
    trigger: "@",
    kind: "file",
    label: "AGENTS.md",
    description: "工作区架构宪章",
  },
  {
    id: "file-tokens",
    trigger: "@",
    kind: "file",
    label: "app/globals.css",
    description: "三皮肤 OKLCH 令牌表",
  },
  {
    id: "file-registry",
    trigger: "@",
    kind: "file",
    label: "registry.json",
    description: "组件注册表清单",
  },
  {
    id: "agent-auditor",
    trigger: "@",
    kind: "agent",
    label: "样式门禁审查员",
    description: "子智能体 · 扫描 Token 与圆角合规性",
  },
  {
    id: "cmd-plan",
    trigger: "/",
    kind: "command",
    label: "plan",
    description: "拆解多步实施方案并等待确认",
  },
  {
    id: "cmd-ingest",
    trigger: "/",
    kind: "command",
    label: "ingest-component",
    description: "隔离拉取并纯净化改造外部组件",
  },
  {
    id: "cmd-review",
    trigger: "/",
    kind: "command",
    label: "review-diff",
    description: "检查当前分支变更与潜在回归风险",
  },
]

/* ============================================================================
 * 1. 厂商矢量标识。有彩色版的用原色（model-providers.color），
 *    只有单色标的跟随 currentColor；自定义网关（如 beichen / Magpie）回退首字母徽章。
 * ============================================================================ */
function ProviderGlyph({
  providerId,
  providerName,
}: {
  providerId: string
  providerName?: string
}) {
  return (
    <ModelProviderMark
      providerId={providerId}
      providerName={providerName}
      size={14}
      decorative
    />
  )
}

function PermissionGlyph({ mode, className }: { mode: ComposerPermissionMode; className?: string }) {
  const iconClass = cn("size-3.5 shrink-0", className)
  switch (mode) {
    case "read-only":
      return <EyeIcon strokeWidth={1.5} className={iconClass} />
    case "workspace-write":
      return <PencilIcon strokeWidth={1.5} className={iconClass} />
    case "danger-full-access":
      return <TriangleAlertIcon strokeWidth={1.5} className={iconClass} />
    default: {
      const unreachable: never = mode
      return unreachable
    }
  }
}

function CommandGlyph({ id }: { id: ComposerCommandId }) {
  const iconClass = "size-3.5 shrink-0 text-muted-foreground"
  switch (id) {
    case "file":
      return <AtSignIcon strokeWidth={1.5} className={iconClass} />
    case "goal":
      return <TargetIcon strokeWidth={1.5} className={iconClass} />
    case "plan":
      return <ListTodoIcon strokeWidth={1.5} className={iconClass} />
    case "feedback":
      return <FlagIcon strokeWidth={1.5} className={iconClass} />
    case "compact":
      return <CircleIcon strokeWidth={1.5} className={iconClass} />
    case "permission":
      return <ShieldIcon strokeWidth={1.5} className={iconClass} />
    case "model":
      return <SlidersHorizontalIcon strokeWidth={1.5} className={iconClass} />
    case "export":
      return <DownloadIcon strokeWidth={1.5} className={iconClass} />
    default: {
      const unreachable: never = id
      return unreachable
    }
  }
}

/* ============================================================================
 * 2. 模块 1：顶部环境状态耳标 (ComposerStatusTab)
 *    左：分支 + 本地工作目录切换下拉；右：16px 上下文窗口水位环 (>80% 琥珀预警)
 * ============================================================================ */

function ContextUsageRing({ percent }: { percent: number }) {
  const clamped = Math.max(0, Math.min(100, percent))
  const r = 6
  const c = 2 * Math.PI * r
  const isHigh = clamped >= 80

  return (
    <svg
      aria-hidden
      width="16"
      height="16"
      viewBox="0 0 16 16"
      className="shrink-0 -rotate-90"
    >
      <circle
        cx="8"
        cy="8"
        r={r}
        fill="none"
        className="stroke-border"
        strokeWidth="2.4"
      />
      <circle
        cx="8"
        cy="8"
        r={r}
        fill="none"
        className={cn(
          "transition-all duration-300",
          isHigh ? "stroke-warning" : "stroke-foreground/75"
        )}
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeDasharray={`${(clamped / 100) * c} ${c}`}
      />
    </svg>
  )
}

export interface ContextBreakdown {
  uncachedInput?: string
  output?: string
  cacheRead?: string
  cacheWrite?: string
  systemTokens?: string
  toolsTokens?: string
  messageTokens?: string
}

const CONTEXT_LABELS: Record<keyof ContextBreakdown, string> = {
  uncachedInput: "未缓存输入", output: "输出", cacheRead: "缓存读取", cacheWrite: "缓存写入",
  systemTokens: "系统", toolsTokens: "工具", messageTokens: "消息",
}

function ContextUsageControl({ percent, tokensLabel, breakdown, showValue = false }: {
  percent: number | undefined
  tokensLabel: string | undefined
  breakdown?: ContextBreakdown
  showValue?: boolean
}) {
  const measured = percent !== undefined && Number.isFinite(percent) && percent >= 0 && percent <= 100
  const rows = (Object.keys(CONTEXT_LABELS) as (keyof ContextBreakdown)[]).filter(key => breakdown?.[key] !== undefined)
  if (!measured && !tokensLabel && !rows.length) return null
  const summary = measured ? `${percent}%` : tokensLabel || "上下文"
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" aria-label={`上下文占用 ${summary}`} className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full px-2 font-mono text-xs tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {measured ? <ContextUsageRing percent={percent} /> : null}
          {showValue || !measured ? summary : null}
        </button>
      </PopoverTrigger>
      <PopoverContent side="top" align="end" className="w-64 space-y-2 text-sm tabular-nums">
        <div className="font-medium">上下文用量</div>
        {tokensLabel ? <p>{tokensLabel}</p> : null}
        {measured ? <p>{percent}%</p> : null}
        <dl>{rows.map(key => (
          <div key={key} className="flex justify-between gap-3"><dt>{CONTEXT_LABELS[key]}</dt><dd>{breakdown?.[key]}</dd></div>
        ))}</dl>
      </PopoverContent>
    </Popover>
  )
}

export interface ComposerStatusTabProps {
  folders?: ComposerWorkspaceFolder[]
  selectedFolderId?: string
  onSelectFolder?: (folder: ComposerWorkspaceFolder) => void
  branch?: string
  /** 上下文占用百分比 (0~100) */
  contextPercent?: number
  contextTokensLabel?: string
  contextBreakdown?: ContextBreakdown
  className?: string
}

export function ComposerStatusTab({
  folders = DEFAULT_WORKSPACE_FOLDERS,
  selectedFolderId,
  onSelectFolder,
  branch,
  contextPercent,
  contextTokensLabel,
  contextBreakdown,
  className,
}: ComposerStatusTabProps) {
  const [open, setOpen] = React.useState(false)
  const [internalId, setInternalId] = React.useState(folders[0]?.id ?? "")
  const activeId = selectedFolderId ?? internalId
  const activeFolder =
    folders.find((f) => f.id === activeId) ?? folders[0]
  const displayBranch = branch ?? activeFolder?.branch ?? "main"

  return (
    <div
      data-slot="composer-status-tab"
      className={cn(
        "mx-6 flex h-8 items-center justify-between gap-3 rounded-t-xl border border-b-0 border-border/70 bg-muted/60 px-3 text-xs text-muted-foreground",
        className
      )}
    >
      <div className="flex min-w-0 items-center gap-3">
        <span className="inline-flex shrink-0 items-center gap-1 font-mono text-xs">
          <FolderGit2Icon className="size-3.5 text-muted-foreground" />
          <span className="truncate">{displayBranch}</span>
        </span>

        <span className="text-border" aria-hidden>
          ·
        </span>

        {folders.length > 0 && (
          <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
              <button
                type="button"
                className="inline-flex min-w-0 cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-xs transition-colors hover:bg-background/80 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring outline-none"
              >
                <FolderIcon className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate font-medium text-foreground/85">
                  {activeFolder?.name}
                </span>
                <ChevronDownIcon
                  className={cn(
                    "size-3.5 shrink-0 text-muted-foreground transition-transform duration-200",
                    open && "rotate-180"
                  )}
                />
              </button>
            </PopoverTrigger>
            <PopoverContent
              side="top"
              align="start"
              sideOffset={8}
              className="w-64 rounded-2xl p-2"
            >
              <div className="px-2 py-1 text-xs font-medium text-muted-foreground">
                切换本地工作目录
              </div>
              <div className="mt-1 flex flex-col gap-0.5">
                {folders.map((folder) => {
                  const selected = folder.id === activeFolder?.id
                  return (
                    <button
                      key={folder.id}
                      type="button"
                      onClick={() => {
                        setInternalId(folder.id)
                        onSelectFolder?.(folder)
                        setOpen(false)
                      }}
                      className={cn(
                        "flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-xs transition-colors outline-none",
                        selected
                          ? "bg-accent text-accent-foreground"
                          : "hover:bg-muted/70"
                      )}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <FolderIcon className="size-4 shrink-0 text-muted-foreground" />
                        <span className="truncate">
                          <span className="text-muted-foreground">
                            {folder.prefix}
                          </span>
                          <span className="font-medium text-foreground">
                            {folder.name}
                          </span>
                        </span>
                      </span>
                      {selected && (
                        <CheckIcon className="size-3.5 shrink-0 text-primary" />
                      )}
                    </button>
                  )
                })}
              </div>
            </PopoverContent>
          </Popover>
        )}
      </div>

      <ContextUsageControl
        percent={contextPercent}
        tokensLabel={contextTokensLabel}
        {...(contextBreakdown ? { breakdown: contextBreakdown } : {})}
        showValue
      />
    </div>
  )
}

/* ============================================================================
 * 3. 模块 2：56×56 多模态附件磁贴条 (ComposerAttachmentStrip)
 *    上传中用星光描边绕边框巡航，并标出百分比；完成后切换为移除按钮
 * ============================================================================ */

function AttachmentKindIcon({ kind }: { kind: ComposerAttachmentKind }) {
  switch (kind) {
    case "image":
      return <ImageIcon className="size-4 text-info" />
    case "spreadsheet":
      return <FileSpreadsheetIcon className="size-4 text-success" />
    case "code":
      return <FileCode2Icon className="size-4 text-glow" />
    case "video":
      return <FilmIcon className="size-4 text-warning" />
    default:
      return <FileTextIcon className="size-4 text-muted-foreground" />
  }
}

export function ComposerAttachmentTile({
  item,
  onRemove,
}: {
  item: ComposerAttachmentItem
  onRemove?: (id: string) => void
}) {
  const inFlight =
    typeof item.progress === "number" && item.progress < 100
  const frameClass =
    "group/tile relative box-border flex size-14 shrink-0 flex-col items-stretch justify-between overflow-hidden rounded-xl border bg-muted/45 p-1.5 transition-colors hover:bg-muted/70"

  const body = (
    <>
      {item.kind === "image" && item.previewUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={item.previewUrl}
          alt={item.name}
          className={cn(
            "absolute inset-0 size-full rounded-[inherit] object-cover transition-opacity duration-300",
            inFlight && "opacity-55"
          )}
        />
      ) : (
        <>
          <div className={cn("flex items-center justify-between", inFlight && "opacity-65")}>
            <AttachmentKindIcon kind={item.kind} />
          </div>
          <span className="block w-full min-w-0 truncate font-mono text-xs leading-none text-muted-foreground">
            {item.name.split(".")[0]}
          </span>
        </>
      )}
      {inFlight ? (
        <span className="absolute top-1 right-1 z-10 rounded bg-background/85 px-1 font-mono text-xs leading-tight font-medium text-foreground tabular-nums">
          {Math.round(item.progress ?? 0)}%
        </span>
      ) : (
        onRemove && (
          <button
            type="button"
            aria-label={`移除附件 ${item.name}`}
            onClick={() => onRemove(item.id)}
            className="absolute top-1 right-1 z-10 flex size-4 cursor-pointer items-center justify-center rounded-full bg-background/85 text-muted-foreground opacity-85 shadow-2xs transition-opacity hover:bg-destructive hover:text-destructive-foreground group-hover/tile:opacity-100"
          >
            <XIcon className="size-3" />
          </button>
        )
      )}
    </>
  )

  if (inFlight) {
    return (
      <StarBorder
        title={item.name}
        thickness={1.5}
        duration={2.4}
        glow={0.8}
        hover="none"
        clickPulse={false}
        className={frameClass}
      >
        <div
          data-slot="composer-attachment-tile"
          title={item.name}
          className="flex size-full min-h-0 min-w-0 flex-col justify-between"
        >
          {body}
        </div>
      </StarBorder>
    )
  }

  return (
    <div data-slot="composer-attachment-tile" title={item.name} className={frameClass}>
      {body}
    </div>
  )
}

export function ComposerAttachmentStrip({
  attachments,
  onRemove,
  className,
}: {
  attachments: ComposerAttachmentItem[]
  onRemove?: (id: string) => void
  className?: string
}) {
  if (attachments.length === 0) return null
  return (
    <div
      data-slot="composer-attachment-strip"
      className={cn("flex flex-wrap items-center gap-2 px-1 pt-0.5 pb-2", className)}
    >
      {attachments.map((item) => (
        <ComposerAttachmentTile
          key={item.id}
          item={item}
          {...(onRemove ? { onRemove } : {})}
        />
      ))}
    </div>
  )
}

function mcpStatusDot(status: ComposerMcpServer["status"]) {
  switch (status) {
    case "connected":
      return "bg-success"
    case "error":
      return "bg-destructive"
    case "connecting":
    case "idle":
      return "bg-muted-foreground"
    default: {
      const unreachable: never = status
      return unreachable
    }
  }
}

function mcpStatusLabel(server: ComposerMcpServer) {
  switch (server.status) {
    case "connected":
      return server.toolCount === undefined
        ? "已连接"
        : `${server.toolCount} 个工具就绪`
    case "error":
      return "连接异常"
    case "connecting":
      return "连接中"
    case "idle":
      return "未连接"
    default: {
      const unreachable: never = server.status
      return unreachable
    }
  }
}

/* ============================================================================
 * 4. 模块 4A：加号菜单，结构对齐 DSH `ui-input-trigger` MenuView + `ui-commands`
 *    添加：文件 / 目标 / 计划 / 反馈；指令：压缩 / 权限 / 模型 / 下载日志
 *    连接区保留 MCP 状态点与即时开关。
 * ============================================================================ */
export interface ComposerAddMenuProps {
  onCommand?: (id: ComposerCommandId) => void
  mcpServers?: ComposerMcpServer[]
  onToggleMcpServer?: (serverId: string, enabled: boolean) => void
}

export function ComposerAddMenu({
  onCommand,
  mcpServers = DEFAULT_MCP_SERVERS,
  onToggleMcpServer,
}: ComposerAddMenuProps) {
  const [open, setOpen] = React.useState(false)
  const [activeId, setActiveId] = React.useState<ComposerCommandId>("file")
  const enabledCount = mcpServers.filter(
    (server) => server.status === "connected" && server.enabled
  ).length
  let lastSection = ""

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="添加与指令"
          className="size-8 rounded-full border border-border/75 bg-muted/40 text-foreground/85 hover:bg-muted hover:text-foreground"
        >
          <PlusIcon
            strokeWidth={1.75}
            className={cn(
              "size-4 transition-transform duration-200",
              open && "rotate-45"
            )}
          />
        </Button>
      </PopoverTrigger>

      <PopoverContent
        side="top"
        align="start"
        sideOffset={8}
        className="w-[min(36rem,calc(100vw-2rem))] rounded-xl p-1 shadow-md"
      >
        <div role="listbox" aria-label="触发候选建议" className="flex max-h-96 flex-col overflow-y-auto">
          {COMPOSER_COMMANDS.map((row) => {
            const showSection = row.section !== lastSection
            lastSection = row.section
            const active = row.id === activeId
            return (
              <React.Fragment key={row.id}>
                {showSection ? (
                  <div className="px-2 pt-1.5 pb-0.5 text-xs font-medium text-muted-foreground">
                    {row.section}
                  </div>
                ) : null}
                <button
                  type="button"
                  role="option"
                  aria-selected={active}
                  onMouseEnter={() => setActiveId(row.id)}
                  onClick={() => {
                    setOpen(false)
                    onCommand?.(row.id)
                  }}
                  className={cn(
                    "flex h-[34px] w-full cursor-pointer items-center gap-1.5 rounded-md px-2 text-left text-sm leading-5 outline-none",
                    active ? "bg-accent text-accent-foreground" : "text-foreground"
                  )}
                >
                  <CommandGlyph id={row.id} />
                  <span className="shrink-0 font-medium">{row.label}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">{row.alias}</span>
                  {row.description ? (
                    <span className="min-w-0 flex-1 truncate text-right text-xs text-muted-foreground">
                      {row.description}
                    </span>
                  ) : null}
                </button>
              </React.Fragment>
            )
          })}
          <div className="flex items-center justify-between px-2 pt-1.5 pb-0.5">
            <span className="text-xs font-medium text-muted-foreground">连接</span>
            <span className="font-mono text-xs text-muted-foreground tabular-nums">
              {enabledCount} 已启用
            </span>
          </div>
          {mcpServers.length === 0 ? (
            <p className="px-2 py-2 text-xs text-muted-foreground">暂无已配置的 MCP 服务</p>
          ) : (
            mcpServers.map((server) => (
              <div
                key={server.id}
                className="flex items-center justify-between gap-2.5 rounded-md px-2 py-1.5 hover:bg-muted/50"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="relative flex size-7 shrink-0 items-center justify-center rounded-lg bg-secondary text-xs font-semibold text-secondary-foreground">
                    {server.initial}
                    <span
                      aria-hidden
                      className={cn(
                        "absolute -bottom-0.5 -left-0.5 size-2 rounded-full ring-2 ring-popover",
                        mcpStatusDot(server.status)
                      )}
                    />
                  </span>
                  <div className="flex min-w-0 flex-col">
                    <span className="truncate text-xs font-medium text-foreground">
                      {server.name}
                    </span>
                    <span className="truncate text-xs text-muted-foreground tabular-nums">
                      {mcpStatusLabel(server)}
                    </span>
                  </div>
                </div>
                <Switch
                  size="sm"
                  disabled={
                    onToggleMcpServer === undefined || server.status !== "connected"
                  }
                  checked={server.status === "connected" && server.enabled}
                  aria-label={`启用 ${server.name}`}
                  onCheckedChange={(checked) => onToggleMcpServer?.(server.id, checked)}
                />
              </div>
            ))
          )}
        </div>
        <p className="border-t px-2 py-1.5 text-xs text-muted-foreground">
          发消息或创建任务，/ 调用指令，@ 文件或对话
        </p>
      </PopoverContent>
    </Popover>
  )
}

/* ============================================================================
 * 5. 模块 4B：权限预设，对齐 DSH `ui-permission-presets` PermissionSelect
 *    完全权限先过风险确认，文案取自 permission.access。
 * ============================================================================ */
export function ComposerPermissionMenu({
  value,
  defaultValue = "workspace-write",
  onChange,
  open: controlledOpen,
  onOpenChange,
}: {
  value?: ComposerPermissionMode
  defaultValue?: ComposerPermissionMode
  onChange?: (mode: ComposerPermissionMode) => void
  open?: boolean
  onOpenChange?: (open: boolean) => void
}) {
  const [internalOpen, setInternalOpen] = React.useState(false)
  const [internal, setInternal] = React.useState<ComposerPermissionMode>(defaultValue)
  const [confirming, setConfirming] = React.useState(false)
  const [acknowledged, setAcknowledged] = React.useState(false)
  const open = controlledOpen ?? internalOpen
  const selected = value ?? internal
  const current = COMPOSER_PERMISSIONS.find((item) => item.id === selected) ?? COMPOSER_PERMISSIONS[1]

  function setOpen(next: boolean) {
    setInternalOpen(next)
    onOpenChange?.(next)
    if (!next) {
      setConfirming(false)
      setAcknowledged(false)
    }
  }

  function choose(id: ComposerPermissionMode) {
    if (id === selected) {
      setOpen(false)
      return
    }
    if (id === "danger-full-access") {
      setConfirming(true)
      setAcknowledged(false)
      return
    }
    setInternal(id)
    onChange?.(id)
    setOpen(false)
  }

  if (!current) return null

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`访问模式，当前：${current.label}`}
          title={`访问模式：${current.label}`}
          data-slot="composer-permission-trigger"
          className={cn(
            "inline-flex size-7.5 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground outline-none transition-colors hover:bg-muted/75 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50",
            open && "bg-muted/80 text-foreground",
            selected === "danger-full-access" && "text-warning"
          )}
        >
          <PermissionGlyph mode={current.id} className="size-4" />
        </button>
      </PopoverTrigger>

      <PopoverContent
        side="top"
        align="start"
        sideOffset={8}
        className="w-64 rounded-xl p-1 shadow-md"
      >
        {confirming ? (
          <div className="flex flex-col gap-2 p-2">
            <p className="text-sm font-medium">确认启用完全权限？</p>
            <p className="text-xs leading-snug text-muted-foreground">
              启用完全权限后，智能体将减少确认步骤，并且可以直接执行更多操作，包括敏感操作、文件修改或外部命令。仅建议在你信任当前任务时使用。
            </p>
            <label className="flex items-start gap-2 text-xs">
              <input
                type="checkbox"
                checked={acknowledged}
                onChange={(event) => setAcknowledged(event.currentTarget.checked)}
              />
              <span>我已了解风险，并愿意继续</span>
            </label>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" size="xs" onClick={() => setConfirming(false)}>
                取消
              </Button>
              <Button
                type="button"
                size="xs"
                disabled={!acknowledged}
                onClick={() => {
                  setInternal("danger-full-access")
                  onChange?.("danger-full-access")
                  setOpen(false)
                }}
              >
                启用完全权限
              </Button>
            </div>
          </div>
        ) : (
          <div role="listbox" aria-label="权限预设" className="flex flex-col">
            {COMPOSER_PERMISSIONS.map((opt) => {
              const active = opt.id === selected
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="option"
                  aria-selected={active}
                  onClick={() => choose(opt.id)}
                  className={cn(
                    "flex h-[34px] w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left text-sm outline-none",
                    active ? "bg-accent text-accent-foreground" : "hover:bg-accent/60"
                  )}
                >
                  <PermissionGlyph mode={opt.id} />
                  <span className="min-w-0 flex-1 truncate">{opt.label}</span>
                  {active ? <CheckIcon className="size-3.5 shrink-0" /> : null}
                </button>
              )
            })}
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}

/* ============================================================================
 * 5B. 左下角「领域知识」胶囊开关 (ComposerKnowledgeChip)
 * ============================================================================ */
/**
 * 胶囊四态由宿主判定：`on` 开启且有可用洞察；`off` 手动关闭；
 * `pending` 开启但洞察还在抽取或尚无内容；`unavailable` 插件停用或降级。
 */
export type ComposerKnowledgeState = "on" | "off" | "pending" | "unavailable"
export interface ComposerKnowledgeDistillProgress {
  stage: "preparing" | "distilling" | "checking"
  step: number
  totalSteps: number
  cardCount?: number
  checkedCount?: number
  checkTotal?: number
  label: string
}
export interface ComposerKnowledgeNotice {
  tone: "info" | "success" | "warning"
  text: string
}
export interface ComposerKnowledgeData {
  state: ComposerKnowledgeState
  /** 下一轮实际生效的开关。 */
  enabled: boolean
  /** true 表示跟随全局默认，false 表示本会话覆盖。 */
  followsDefault: boolean
  cardCount?: number
  insightCount?: number
  deadEndCount?: number
  /** 抽取进度，如 3/10 篇。 */
  progress?: { done: number; total: number }
  /** 未就绪或降级原因，原样展示。 */
  reason?: string
  distilling?: boolean
  /** 后台蒸馏的实时三阶段进度。 */
  distillProgress?: ComposerKnowledgeDistillProgress | null
  /** 点击蒸馏后的即时状态反馈（如“已开始后台蒸馏，可继续对话，完成后自动更新”）。 */
  distillNotice?: ComposerKnowledgeNotice | null
  /** 蒸馏按钮文案覆盖（如全量重蒸馏时显示“重新蒸馏”）。 */
  distillLabel?: string
  onToggle?: (enabled: boolean) => void
  onResetDefault?: () => void
  onDistill?: () => void
  onOpenSettings?: () => void
}
export function composerKnowledgeDistillPercent(
  progress?: ComposerKnowledgeDistillProgress | null
): number {
  if (!progress) return 18
  switch (progress.stage) {
    case "preparing":
      return 20
    case "distilling":
      return 55
    case "checking": {
      const total = Math.max(1, progress.checkTotal ?? 1)
      const done = Math.min(total, Math.max(0, progress.checkedCount ?? 0))
      return Math.round(70 + (done / total) * 26)
    }
  }
}
export function composerKnowledgeLabel(data: ComposerKnowledgeData): string {
  if (data.distilling && data.state !== "off" && data.state !== "unavailable") {
    const p = data.distillProgress
    if (p) {
      if (p.stage === "checking" && p.checkTotal) {
        return `领域知识 · 蒸馏中 (${p.step}/${p.totalSteps} · 核查 ${p.checkedCount ?? 0}/${p.checkTotal})`
      }
      return `领域知识 · 蒸馏中 (${p.step}/${p.totalSteps})`
    }
    return "领域知识 · 蒸馏中…"
  }
  switch (data.state) {
    case "on":
      return `领域知识 · 开（${data.insightCount ?? 0} 洞察）`
    case "off":
      return "领域知识 · 关"
    case "pending":
      return data.progress
        ? `领域知识 · 抽取中 (${data.progress.done}/${data.progress.total})`
        : "领域知识 · 待抽取"
    case "unavailable":
      return "领域知识 · 未就绪"
  }
}
export function ComposerKnowledgeChip({ data }: { data: ComposerKnowledgeData }) {
  const count = (value: number | undefined) => value ?? "—"
  const distillPercent = composerKnowledgeDistillPercent(data.distillProgress)
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={composerKnowledgeLabel(data)}
          title={composerKnowledgeLabel(data)}
          data-slot="composer-knowledge-trigger"
          data-knowledge-state={data.state}
          data-knowledge-distilling={data.distilling ? "true" : undefined}
          className={cn(
            "inline-flex size-7.5 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors outline-none hover:bg-muted/75 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50",
            data.state === "on" && "bg-info/10 text-info hover:bg-info/15 hover:text-info",
            data.distilling && data.state !== "off" && data.state !== "unavailable" && "bg-info/10 text-info",
            data.state === "pending" && "bg-info/10 text-info hover:bg-info/15 hover:text-info",
            data.state === "unavailable" && "text-warning"
          )}
        >
          {data.distilling ? (
            <Loader2Icon aria-hidden strokeWidth={1.6} className="size-4 animate-spin text-info" />
          ) : (
            <LightbulbIcon aria-hidden strokeWidth={1.6} className="size-4" />
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="start"
        sideOffset={8}
        aria-label="领域知识"
        className="w-80 max-w-[calc(100vw-2rem)] space-y-3 rounded-2xl p-3 text-xs"
      >
        <div className="space-y-1">
          <label className="flex items-center justify-between gap-2 font-medium text-foreground">
            本会话启用领域知识
            <Switch
              size="sm"
              checked={data.enabled}
              disabled={!data.onToggle}
              onCheckedChange={(next) => data.onToggle?.(next)}
            />
          </label>
          <div className="flex items-center justify-between gap-2 text-muted-foreground">
            <span>
              {data.followsDefault ? "跟随全局默认" : "本会话覆盖"} · 下一轮生效
            </span>
            {!data.followsDefault && data.onResetDefault ? (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={data.onResetDefault}
              >
                恢复默认
              </Button>
            ) : null}
          </div>
        </div>
        <Separator />
        <div className="space-y-2">
          <p className="tabular-nums text-foreground">
            {count(data.cardCount)} 篇贡献卡 · {count(data.insightCount)} 条洞察 ·{" "}
            {count(data.deadEndCount)} 条死胡同
          </p>
          {data.distilling ? (
            <div
              role="status"
              aria-live="polite"
              data-slot="knowledge-distill-progress"
              className="space-y-1.5 rounded-lg bg-muted/50 px-2.5 py-2"
            >
              <div className="flex items-center justify-between gap-2 text-foreground">
                <span className="inline-flex min-w-0 items-center gap-1.5 truncate font-medium">
                  <Loader2Icon className="size-3 shrink-0 animate-spin text-primary" />
                  <span className="truncate">
                    {data.distillProgress?.label ?? "后台蒸馏进行中…"}
                  </span>
                </span>
                {data.distillProgress ? (
                  <span className="shrink-0 tabular-nums text-muted-foreground">
                    {data.distillProgress.step}/{data.distillProgress.totalSteps}
                  </span>
                ) : null}
              </div>
              <div className="h-1 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full bg-primary transition-all duration-300"
                  style={{ width: `${distillPercent}%` }}
                />
              </div>
              {data.distillNotice ? (
                <p className="text-[11px] leading-snug text-muted-foreground">
                  {data.distillNotice.text}
                </p>
              ) : null}
            </div>
          ) : data.distillNotice ? (
            <p
              role="status"
              data-slot="knowledge-distill-notice"
              className={cn(
                "break-words",
                data.distillNotice.tone === "warning"
                  ? "text-warning"
                  : data.distillNotice.tone === "success"
                    ? "text-foreground"
                    : "text-muted-foreground"
              )}
            >
              {data.distillNotice.text}
            </p>
          ) : null}
          {data.reason ? (
            <p role="status" className="break-words text-warning">
              {data.reason}
            </p>
          ) : null}
          {data.onDistill || data.onOpenSettings ? (
            <div className="flex flex-wrap gap-1.5">
              {data.onDistill ? (
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={data.distilling}
                  onClick={data.onDistill}
                >
                  {data.distilling ? "后台蒸馏中…" : (data.distillLabel ?? "立即蒸馏")}
                </Button>
              ) : null}
              {data.onOpenSettings ? (
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={data.onOpenSettings}
                >
                  前往设置调整强弱模型
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
        <Separator />
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1">
            <p className="font-medium text-foreground">开启的好处</p>
            <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground">
              {DOMAIN_KNOWLEDGE_TRADEOFFS.benefits.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
          <div className="space-y-1">
            <p className="font-medium text-foreground">代价与何时关闭</p>
            <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground">
              {DOMAIN_KNOWLEDGE_TRADEOFFS.costs.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}

/* ============================================================================
 * 6. 模块 5A：右下角「双栏厂商侧轨模型搜索 + 真实推理等级 / 6 档滑块」 (ComposerModelPicker)
 * ============================================================================ */
export interface ComposerModelPickerProps {
  /** Optional Werden Cloud account status strip inside the 3-group model picker. */
  accountBanner?: ComposerCloudAccountBanner
  providers?: ComposerModelProvider[]
  providerFailures?: readonly ComposerModelFailure[]
  modelId?: string
  defaultModelId?: string
  onModelChange?: (modelId: string) => void
  /** 0~5 对应 EFFORT_LEVELS (画廊演示模式使用) */
  effort?: number
  defaultEffort?: number
  onEffortChange?: (effort: number) => void
  /** 真实宿主声明的推理等级 ID（undefined 表示采用模型 Default） */
  reasoningEffort?: string | undefined
  defaultReasoningEffort?: string | undefined
  onReasoningEffortChange?: (effort: string | undefined) => void
  /** 严格目录模式：未选中模型显示「请选择模型」、触发器同步展示推理等级、仅对声明了 reasoning 的模型展示真实推理档位 */
  catalogMode?: boolean
  loading?: boolean
  /** Increment to open the picker from the plus menu. */
  openRequest?: number
}

const SOURCE_GROUP_META: readonly {
  id: ComposerModelSourceGroup
  label: string
  shortLabel: string
  emptyHint: string
}[] = [
  {
    id: "werden-cloud",
    label: "Werden 云",
    shortLabel: "Werden 云",
    emptyHint: "暂无云模型目录",
  },
  {
    id: "dsh-official",
    label: "DSH 官方",
    shortLabel: "DSH 官方",
    emptyHint: "尚未登录 DSH 官方账号或配置官方密钥",
  },
  {
    id: "custom",
    label: "自配模型",
    shortLabel: "自配",
    emptyHint: "尚未在 DSH 中配置自建或第三方模型",
  },
]

const CLOUD_FAMILY_ORDER = [
  "claude",
  "openai",
  "gemini",
  "deepseek",
  "qwen",
  "glm",
  "kimi",
  "doubao",
  "grok",
  "minimax",
  "mistral",
  "llama",
  "stepfun",
  "xiaomi",
  "baichuan",
  "cohere",
  "other",
] as const

const CLOUD_FAMILY_META: Record<string, { label: string; glyphId: string }> = {
  claude: { label: "Claude", glyphId: "anthropic" },
  openai: { label: "OpenAI", glyphId: "openai" },
  gemini: { label: "Gemini", glyphId: "google" },
  deepseek: { label: "DeepSeek", glyphId: "deepseek" },
  qwen: { label: "Qwen", glyphId: "qwen" },
  glm: { label: "GLM", glyphId: "zhipu" },
  kimi: { label: "Kimi", glyphId: "moonshot" },
  doubao: { label: "豆包", glyphId: "volcengine" },
  grok: { label: "Grok", glyphId: "xai" },
  minimax: { label: "MiniMax", glyphId: "minimax" },
  mistral: { label: "Mistral", glyphId: "mistral" },
  llama: { label: "Llama", glyphId: "meta" },
  stepfun: { label: "阶跃星辰", glyphId: "stepfun" },
  xiaomi: { label: "Xiaomi", glyphId: "xiaomi" },
  baichuan: { label: "百川", glyphId: "baichuan" },
  cohere: { label: "Cohere", glyphId: "cohere" },
  other: { label: "其他云模型", glyphId: "werden-cloud" },
}

function classifyProviderSourceGroup(
  provider: ComposerModelProvider
): ComposerModelSourceGroup {
  if (provider.sourceGroup) return provider.sourceGroup
  if (provider.id === "werden-cloud") return "werden-cloud"
  if (provider.id === "deepseek-account" || provider.id === "deepseek-official") {
    return "dsh-official"
  }
  return "custom"
}

function inferModelFamily(model: ComposerModelOption): string {
  if (model.family && model.family.trim()) return model.family.trim().toLowerCase()
  const lower = `${model.id} ${model.name}`.toLowerCase()
  if (lower.includes("claude")) return "claude"
  if (lower.includes("gpt") || /\bo[134]\b/.test(lower) || lower.includes("codex")) return "openai"
  if (lower.includes("gemini")) return "gemini"
  if (lower.includes("deepseek")) return "deepseek"
  if (lower.includes("qwen") || lower.includes("qwq") || lower.includes("tongyi")) return "qwen"
  if (lower.includes("glm") || lower.includes("zhipu")) return "glm"
  if (lower.includes("kimi") || lower.includes("moonshot")) return "kimi"
  if (lower.includes("doubao") || lower.includes("volcengine")) return "doubao"
  if (lower.includes("grok")) return "grok"
  if (lower.includes("minimax") || lower.includes("abab")) return "minimax"
  if (lower.includes("mistral") || lower.includes("mixtral") || lower.includes("codestral")) return "mistral"
  if (lower.includes("llama")) return "llama"
  if (lower.includes("stepfun") || /\bstep-/.test(lower)) return "stepfun"
  if (lower.includes("mimo") || lower.includes("xiaomi")) return "xiaomi"
  if (lower.includes("baichuan")) return "baichuan"
  if (lower.includes("cohere") || lower.includes("command-r")) return "cohere"
  return "other"
}

function expandCloudProviderByFamily(
  cloudProviders: readonly ComposerModelProvider[]
): ComposerModelProvider[] {
  const buckets = new Map<string, ComposerModelOption[]>()
  for (const provider of cloudProviders) {
    for (const model of provider.models) {
      const fam = inferModelFamily(model)
      const list = buckets.get(fam) ?? []
      list.push(model)
      buckets.set(fam, list)
    }
  }
  const orderedKeys = [
    ...CLOUD_FAMILY_ORDER.filter((key) => buckets.has(key)),
    ...[...buckets.keys()].filter(
      (key) => !(CLOUD_FAMILY_ORDER as readonly string[]).includes(key)
    ),
  ]
  return orderedKeys.map((fam) => {
    const meta = CLOUD_FAMILY_META[fam] ?? {
      label: buckets.get(fam)?.[0]?.familyName ?? fam.toUpperCase(),
      glyphId: fam,
    }
    return {
      id: `werden-cloud:${fam}`,
      name: meta.label,
      sourceGroup: "werden-cloud",
      models: buckets.get(fam) ?? [],
    }
  })
}

function glyphIdForRailProvider(provider: ComposerModelProvider): string {
  if (provider.id.startsWith("werden-cloud:")) {
    const fam = provider.id.slice("werden-cloud:".length)
    return CLOUD_FAMILY_META[fam]?.glyphId ?? fam
  }
  return provider.id
}

interface CatalogEffortChoice {
  key: string
  effort: string | undefined
  label: string
  description?: string
}

function findProviderAndModel(
  providers: ComposerModelProvider[],
  id: string,
  strictCatalog: boolean
) {
  for (const provider of providers) {
    const found = provider.models.find((m) => m.id === id)
    if (found) return { provider, model: found }
  }
  if (strictCatalog) {
    return { provider: undefined, model: undefined }
  }
  return {
    provider: providers[0],
    model: providers[0]?.models[0],
  }
}

const CATALOG_SECTION_MARK = " · "

interface CatalogModelRow {
  provider: ComposerModelProvider
  model: ComposerModelOption
}

interface CatalogModelEntry extends CatalogModelRow {
  label: string
  section: string | null
}

interface CatalogModelGroup {
  key: string
  provider: ComposerModelProvider
  section: string | null
  entries: CatalogModelEntry[]
}

function splitCatalogModelName(name: string): { label: string; section: string | null } {
  const index = name.lastIndexOf(CATALOG_SECTION_MARK)
  if (index <= 0) return { label: name, section: null }
  const label = name.slice(0, index).trim()
  const section = name.slice(index + CATALOG_SECTION_MARK.length).trim()
  if (label.length === 0 || section.length === 0) return { label: name, section: null }
  return { label, section }
}

function catalogModelEntries(rows: readonly CatalogModelRow[]): CatalogModelEntry[] {
  const parsed = rows.map((row) => ({
    ...row,
    ...splitCatalogModelName(row.model.name),
  }))
  const sectionCount = new Map<string, number>()
  const sectionsByLabel = new Map<string, Set<string>>()
  for (const row of parsed) {
    if (row.section === null) continue
    sectionCount.set(row.section, (sectionCount.get(row.section) ?? 0) + 1)
    const sections = sectionsByLabel.get(row.label) ?? new Set<string>()
    sections.add(row.section)
    sectionsByLabel.set(row.label, sections)
  }
  return parsed.map((row) => {
    const sharedSection = row.section !== null && (sectionCount.get(row.section) ?? 0) >= 2
    const sharedLabel = row.section !== null && (sectionsByLabel.get(row.label)?.size ?? 0) >= 2
    if (row.section === null || (!sharedSection && !sharedLabel)) {
      return { provider: row.provider, model: row.model, label: row.model.name, section: null }
    }
    return row
  })
}

function groupCatalogModels(rows: readonly CatalogModelRow[], searching: boolean): CatalogModelGroup[] {
  const groups: CatalogModelGroup[] = []
  const index = new Map<string, CatalogModelGroup>()
  for (const entry of catalogModelEntries(rows)) {
    const key = searching ? `${entry.provider.id}\0${entry.section ?? ""}` : `\0${entry.section ?? ""}`
    let group = index.get(key)
    if (group === undefined) {
      group = { key, provider: entry.provider, section: entry.section, entries: [] }
      index.set(key, group)
      groups.push(group)
    }
    group.entries.push(entry)
  }
  return groups
}

function catalogGroupHeading(
  group: CatalogModelGroup,
  searching: boolean,
  hasSourceGroups = false
): string | null {
  if (searching) {
    const base =
      group.section === null
        ? group.provider.name
        : `${group.provider.name}${CATALOG_SECTION_MARK}${group.section}`
    if (!hasSourceGroups) return base
    const src = classifyProviderSourceGroup(group.provider)
    const srcLabel =
      SOURCE_GROUP_META.find((item) => item.id === src)?.shortLabel ?? ""
    if (!srcLabel || base.startsWith(srcLabel)) return base
    return `${srcLabel}${CATALOG_SECTION_MARK}${base}`
  }
  return group.section
}

function useDragToScroll(ref: React.RefObject<HTMLDivElement | null>) {
  React.useEffect(() => {
    const el = ref.current
    if (!el) return
    let pointerId = -1
    let startY = 0
    let startScroll = 0
    let dragging = false
    let suppressClick = false
    let clearSuppress = 0
    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0 || event.pointerType === "touch") return
      const bounds = el.getBoundingClientRect()
      if (event.clientX >= bounds.left + el.clientWidth) return
      pointerId = event.pointerId
      startY = event.clientY
      startScroll = el.scrollTop
      dragging = false
    }
    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerId !== pointerId) return
      const delta = event.clientY - startY
      if (!dragging) {
        if (Math.abs(delta) < 6) return
        dragging = true
        suppressClick = true
        if (typeof el.setPointerCapture === "function") el.setPointerCapture(event.pointerId)
      }
      el.scrollTop = startScroll - delta
      event.preventDefault()
    }
    const endDrag = (event: PointerEvent) => {
      if (event.pointerId !== pointerId) return
      if (dragging && typeof el.hasPointerCapture === "function" && el.hasPointerCapture(event.pointerId) && typeof el.releasePointerCapture === "function") {
        el.releasePointerCapture(event.pointerId)
      }
      const didDrag = dragging
      pointerId = -1
      dragging = false
      if (didDrag) {
        window.clearTimeout(clearSuppress)
        clearSuppress = window.setTimeout(() => { suppressClick = false }, 0)
      }
    }
    const onClick = (event: MouseEvent) => {
      if (!suppressClick) return
      suppressClick = false
      event.preventDefault()
      event.stopPropagation()
    }
    el.addEventListener("pointerdown", onPointerDown)
    el.addEventListener("pointermove", onPointerMove)
    el.addEventListener("pointerup", endDrag)
    el.addEventListener("pointercancel", endDrag)
    el.addEventListener("click", onClick, true)
    return () => {
      window.clearTimeout(clearSuppress)
      el.removeEventListener("pointerdown", onPointerDown)
      el.removeEventListener("pointermove", onPointerMove)
      el.removeEventListener("pointerup", endDrag)
      el.removeEventListener("pointercancel", endDrag)
      el.removeEventListener("click", onClick, true)
    }
  }, [ref])
}

function ComposerMenuScroll({ className, children, ...props }: React.ComponentProps<"div">) {
  const ref = React.useRef<HTMLDivElement>(null)
  useDragToScroll(ref)
  return (
    <div ref={ref} className={cn("min-h-0 overflow-y-auto overscroll-contain", className)} {...props}>
      {children}
    </div>
  )
}

export function ComposerModelPicker({
  accountBanner,
  providers = DEFAULT_MODEL_PROVIDERS,
  providerFailures = [],
  modelId,
  defaultModelId = "anthropic/claude-4.5-sonnet",
  onModelChange,
  effort,
  defaultEffort = 2,
  onEffortChange,
  reasoningEffort,
  defaultReasoningEffort,
  onReasoningEffortChange,
  catalogMode,
  loading = false,
  openRequest = 0,
}: ComposerModelPickerProps) {
  const isCatalogMode =
    catalogMode ??
    (onReasoningEffortChange !== undefined ||
      reasoningEffort !== undefined ||
      providers !== DEFAULT_MODEL_PROVIDERS)

  const [open, setOpen] = React.useState(false)
  const [effortOpen, setEffortOpen] = React.useState(false)
  React.useEffect(() => {
    if (openRequest > 0) setOpen(true)
  }, [openRequest])
  const [internalModel, setInternalModel] = React.useState(defaultModelId)
  const [internalEffort, setInternalEffort] = React.useState(defaultEffort)
  const [internalReasoningEffort, setInternalReasoningEffort] = React.useState<
    string | undefined
  >(defaultReasoningEffort)
  const [browsingProviderId, setBrowsingProviderId] = React.useState<
    string | null
  >(null)
  const [searchQuery, setSearchQuery] = React.useState<string | null>(null)
  const searchInputRef = React.useRef<HTMLInputElement>(null)

  const hasSourceGroups =
    providers.some(
      (p) => p.sourceGroup !== undefined || p.id === "werden-cloud"
    ) || accountBanner !== undefined
  const [browsingGroup, setBrowsingGroup] =
    React.useState<ComposerModelSourceGroup>("werden-cloud")

  const currentModelId = modelId ?? internalModel
  const currentEffort = effort ?? internalEffort
  const currentReasoningEffort =
    onReasoningEffortChange !== undefined || reasoningEffort !== undefined
      ? reasoningEffort
      : internalReasoningEffort

  const selected = findProviderAndModel(
    providers,
    currentModelId,
    isCatalogMode
  )
  const selectedSourceGroup: ComposerModelSourceGroup | undefined =
    selected.provider
      ? classifyProviderSourceGroup(selected.provider)
      : undefined

  const groupedProviders = React.useMemo(() => {
    const cloudRaw = providers.filter(
      (p) => classifyProviderSourceGroup(p) === "werden-cloud"
    )
    const dsh = providers.filter(
      (p) => classifyProviderSourceGroup(p) === "dsh-official"
    )
    const custom = providers.filter(
      (p) => classifyProviderSourceGroup(p) === "custom"
    )
    return {
      "werden-cloud": expandCloudProviderByFamily(cloudRaw),
      "dsh-official": dsh,
      custom,
    } as Record<ComposerModelSourceGroup, ComposerModelProvider[]>
  }, [providers])

  const visibleSourceTabs = React.useMemo(() => {
    if (!hasSourceGroups) return []
    const hasCloud =
      groupedProviders["werden-cloud"].length > 0 ||
      accountBanner !== undefined
    return SOURCE_GROUP_META.filter((tab) => {
      if (tab.id === "werden-cloud") return hasCloud
      return hasCloud || groupedProviders[tab.id].length > 0
    })
  }, [accountBanner, groupedProviders, hasSourceGroups])

  const effectiveBrowsingGroup: ComposerModelSourceGroup =
    visibleSourceTabs.some((t) => t.id === browsingGroup)
      ? browsingGroup
      : (visibleSourceTabs[0]?.id ?? "dsh-official")

  const railProviders = hasSourceGroups
    ? groupedProviders[effectiveBrowsingGroup]
    : providers

  const selectedRailProviderId = React.useMemo(() => {
    if (!selected.provider || !selected.model) return undefined
    if (
      hasSourceGroups &&
      classifyProviderSourceGroup(selected.provider) === "werden-cloud"
    ) {
      return `werden-cloud:${inferModelFamily(selected.model)}`
    }
    return selected.provider.id
  }, [hasSourceGroups, selected.model, selected.provider])

  const activeProvider =
    railProviders.find((p) => p.id === browsingProviderId) ??
    railProviders.find((p) => p.id === selectedRailProviderId) ??
    railProviders[0]

  const isSearching = searchQuery !== null
  const sliderEffortLabel =
    EFFORT_LEVELS[currentEffort] ?? EFFORT_LEVELS[defaultEffort]
  const isMaxSliderEffort = currentEffort === EFFORT_LEVELS.length - 1

  const modelReasoning =
    selected.model?.reasoning && selected.model.reasoning.efforts.length > 0
      ? selected.model.reasoning
      : undefined
  const effectiveReasoningEffort =
    currentReasoningEffort ?? modelReasoning?.defaultEffort
  const catalogEffortLabel =
    !selected.model || !modelReasoning
      ? undefined
      : effectiveReasoningEffort === undefined
        ? "Default"
        : (modelReasoning.efforts.find(
            (item) => item.id === effectiveReasoningEffort
          )?.name ?? effectiveReasoningEffort)

  const catalogEffortChoices = React.useMemo<
    readonly CatalogEffortChoice[]
  >(() => {
    if (!modelReasoning) return []
    return [
      ...(modelReasoning.defaultEffort === undefined
        ? [{ key: "provider-default", effort: undefined, label: "Default" }]
        : []),
      ...modelReasoning.efforts.map((item) => ({
        key: `effort:${item.id}`,
        effort: item.id,
        label: item.name,
        ...(item.description !== undefined
          ? { description: item.description }
          : {}),
      })),
    ]
  }, [modelReasoning])

  React.useEffect(() => {
    if (isSearching) searchInputRef.current?.focus()
  }, [isSearching])

  const searchPoolProviders = React.useMemo(() => {
    if (!hasSourceGroups) return providers
    return [
      ...groupedProviders["werden-cloud"],
      ...groupedProviders["dsh-official"],
      ...groupedProviders.custom,
    ]
  }, [groupedProviders, hasSourceGroups, providers])

  const filteredModels = React.useMemo(() => {
    if (!isSearching) {
      if (!activeProvider) return []
      return activeProvider.models.map((m) => ({
        provider: activeProvider,
        model: m,
      }))
    }
    const q = searchQuery.trim().toLowerCase()
    return searchPoolProviders.flatMap((p) =>
      p.models
        .filter(
          (m) =>
            !q ||
            m.name.toLowerCase().includes(q) ||
            p.name.toLowerCase().includes(q)
        )
        .map((m) => ({ provider: p, model: m }))
    )
  }, [activeProvider, isSearching, searchPoolProviders, searchQuery])

  const modelGroups = React.useMemo(
    () => groupCatalogModels(filteredModels, isSearching),
    [filteredModels, isSearching]
  )

  const triggerText =
    loading && providers.length === 0
      ? "正在加载模型…"
      : isCatalogMode && providers.length === 0
        ? "暂无可用模型"
        : (selected.model?.name ?? "请选择模型")

  const isSelectedCloud = selectedSourceGroup === "werden-cloud"
  const triggerGlyphId =
    isSelectedCloud && selected.model
      ? (CLOUD_FAMILY_META[inferModelFamily(selected.model)]?.glyphId ??
        selected.provider?.id ??
        "")
      : (selected.provider?.id ?? "")

  const triggerTooltip = isSelectedCloud
    ? accountBanner?.status === "authenticated" && accountBanner.balanceText
      ? `Werden 云模型 · 当前余额 ${accountBanner.balanceText}`
      : "Werden 云模型"
    : undefined

  const triggerAriaLabel = selected.model
    ? catalogEffortLabel
      ? `选择模型，当前 ${selected.model.name}，推理等级 ${catalogEffortLabel}`
      : `选择模型，当前 ${selected.model.name}`
    : "请选择模型"

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) {
          setSearchQuery(null)
          setEffortOpen(false)
        } else {
          if (hasSourceGroups) {
            const initialGroup =
              selectedSourceGroup ??
              (groupedProviders["werden-cloud"].length > 0
                ? "werden-cloud"
                : groupedProviders["dsh-official"].length > 0
                  ? "dsh-official"
                  : "custom")
            setBrowsingGroup(initialGroup)
            setBrowsingProviderId(
              selectedRailProviderId ??
                groupedProviders[initialGroup][0]?.id ??
                null
            )
          } else {
            setBrowsingProviderId(
              selected.provider?.id ?? providers[0]?.id ?? null
            )
          }
        }
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          title={triggerTooltip}
          disabled={isCatalogMode && !loading && providers.length === 0 && !accountBanner}
          aria-label={triggerAriaLabel}
          className={cn(
            "h-8 gap-1.5 rounded-lg px-2 text-xs text-muted-foreground hover:bg-muted/75 hover:text-foreground",
            open && "bg-muted/80 text-foreground"
          )}
        >
          <ProviderGlyph
            providerId={triggerGlyphId}
            {...(selected.provider?.name
              ? { providerName: selected.provider.name }
              : {})}
          />
          {isSelectedCloud ? (
            <span
              data-slot="composer-model-source-badge"
              className="shrink-0 rounded-full bg-primary/12 px-1.5 py-0.5 text-xs leading-none font-medium text-primary @max-[520px]/composer:hidden"
            >
              云
            </span>
          ) : null}
          <span
            className={cn(
              "max-w-44 truncate @max-[520px]/composer:hidden",
              selected.model
                ? "font-medium text-foreground"
                : "font-normal text-muted-foreground"
            )}
          >
            {triggerText}
          </span>
          {isCatalogMode && catalogEffortLabel && effectiveReasoningEffort !== undefined ? (
            <span
              data-slot="composer-model-effort-caption"
              className="shrink-0 font-normal text-muted-foreground @max-[520px]/composer:hidden"
            >
              {catalogEffortLabel}
            </span>
          ) : null}
          <ChevronDownIcon
            strokeWidth={1.5}
            className={cn(
              "size-3 shrink-0 text-muted-foreground transition-transform duration-200 motion-reduce:transition-none motion-reduce:animate-none @max-[520px]/composer:hidden",
              open && "rotate-180"
            )}
          />
        </Button>
      </PopoverTrigger>

      <PopoverContent
        side="top"
        align="end"
        sideOffset={8}
        onKeyDown={(e) => {
          if (
            !isSearching &&
            (e.key === "/" ||
              ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k"))
          ) {
            e.preventDefault()
            setSearchQuery("")
          }
        }}
        className={cn(
          "pointer-events-auto flex max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl p-2",
          hasSourceGroups
            ? "h-88 w-96 flex-col gap-2"
            : "h-72 w-[360px] gap-2"
        )}
      >
        {hasSourceGroups && visibleSourceTabs.length > 0 ? (
          <div
            role="tablist"
            aria-label="模型来源分组"
            data-slot="composer-model-source-tabs"
            className={cn(
              "grid shrink-0 gap-1 rounded-xl bg-muted/60 p-1",
              visibleSourceTabs.length === 1
                ? "grid-cols-1"
                : visibleSourceTabs.length === 2
                  ? "grid-cols-2"
                  : "grid-cols-3"
            )}
          >
            {visibleSourceTabs.map((tab) => {
              const active = !isSearching && effectiveBrowsingGroup === tab.id
              const count = groupedProviders[tab.id].reduce(
                (sum, p) => sum + p.models.length,
                0
              )
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-source-group={tab.id}
                  onClick={() => {
                    setBrowsingGroup(tab.id)
                    setBrowsingProviderId(
                      groupedProviders[tab.id][0]?.id ?? null
                    )
                    setSearchQuery(null)
                  }}
                  className={cn(
                    "flex h-7 cursor-pointer items-center justify-center gap-1 rounded-lg px-2 text-xs font-medium transition-colors outline-none",
                    active
                      ? "bg-background text-foreground shadow-2xs"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  <span className="truncate">{tab.label}</span>
                  {count > 0 ? (
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {count}
                    </span>
                  ) : null}
                </button>
              )
            })}
          </div>
        ) : null}

        <div className="flex min-h-0 flex-1 gap-2 overflow-hidden">
        {/* 左栏：40px 竖向厂商 / 云模型家族图标轨 */}
        <ComposerMenuScroll
          role="tablist"
          aria-label={
            hasSourceGroups && effectiveBrowsingGroup === "werden-cloud"
              ? "云模型家族"
              : "模型服务商"
          }
          aria-orientation="vertical"
          className="flex h-full w-10 shrink-0 flex-col items-center gap-1 rounded-xl bg-muted/60 p-1"
        >
          {railProviders.map((provider) => {
            const active =
              !isSearching && provider.id === activeProvider?.id
            return (
              <button
                key={provider.id}
                type="button"
                role="tab"
                aria-selected={active}
                title={provider.name}
                aria-label={provider.name}
                onClick={() => {
                  setBrowsingProviderId(provider.id)
                  setSearchQuery(null)
                }}
                className={cn(
                  "flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full transition-colors outline-none",
                  active
                    ? "bg-background text-foreground shadow-2xs"
                    : "text-muted-foreground hover:bg-background/50 hover:text-foreground"
                )}
              >
                <ProviderGlyph
                  providerId={glyphIdForRailProvider(provider)}
                  providerName={provider.name}
                />
              </button>
            )
          })}
        </ComposerMenuScroll>

        {/* 右栏：顶部搜索切换 + 模型列表 + 选中项二级推理等级 */}
        <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <div className="flex h-7 shrink-0 items-center justify-between gap-1.5 border-b px-1.5 pb-1">
            {isSearching ? (
              <>
                <SearchIcon className="size-3.5 shrink-0 text-muted-foreground" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      e.stopPropagation()
                      setSearchQuery(null)
                    }
                  }}
                  placeholder={hasSourceGroups ? "跨三组搜索模型…" : "搜索模型…"}
                  className="min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground"
                />
                <button
                  type="button"
                  onClick={() => setSearchQuery(null)}
                  className="cursor-pointer text-xs text-muted-foreground hover:text-foreground"
                >
                  取消
                </button>
              </>
            ) : (
              <>
                <span className="truncate text-xs font-semibold text-foreground">
                  {activeProvider?.name ??
                    SOURCE_GROUP_META.find(
                      (item) => item.id === effectiveBrowsingGroup
                    )?.label ??
                    "模型"}
                </span>
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <SearchIcon className="size-3" />
                  <span>搜索</span>
                  <Kbd>/</Kbd>
                </button>
              </>
            )}
          </div>

          <ComposerMenuScroll data-slot="composer-model-list" aria-label="模型列表" className="mt-1.5 flex-1 pr-1">
            <div className="flex flex-col gap-2">
              {filteredModels.length === 0 ? (
                <div className="py-10 text-center text-xs text-muted-foreground">
                  {isSearching
                    ? "没有匹配的模型。"
                    : hasSourceGroups
                      ? (SOURCE_GROUP_META.find(
                          (item) => item.id === effectiveBrowsingGroup
                        )?.emptyHint ?? "暂无可用模型")
                      : providers.length === 0
                        ? "暂无可用模型"
                        : "没有匹配的模型。"}
                </div>
              ) : (
                modelGroups.map((group) => {
                  const heading = catalogGroupHeading(
                    group,
                    isSearching,
                    hasSourceGroups
                  )
                  return (
                    <div
                      key={group.key}
                      role={heading ? "group" : undefined}
                      aria-label={heading ?? undefined}
                    >
                      {heading !== null ? (
                        <div
                          data-slot="composer-model-group"
                          className="sticky top-0 z-10 bg-popover px-2 py-1 text-xs font-medium text-muted-foreground"
                        >
                          {heading}
                        </div>
                      ) : null}
                      <div className="flex flex-col gap-1">
                        {group.entries.map(({ provider, model, label }) => {
                  const checked = model.id === currentModelId
                  return (
                    <div
                      key={`${provider.id}:${model.id}`}
                      data-slot="composer-model-row"
                      data-model-id={model.id}
                      data-checked={checked ? "true" : undefined}
                      className={cn(
                        "group relative flex items-center justify-between gap-1.5 rounded-xl px-2 py-1.5 transition-colors",
                        checked ? "bg-accent" : "hover:bg-muted/60"
                      )}
                    >
                      {/* 整行命中区：点击行内任意位置都选中该模型，不再只认文字。 */}
                      <button
                        type="button"
                        data-slot="composer-model-select"
                        title={label === model.name ? undefined : model.name}
                        aria-label={`选择模型：${model.name}`}
                        aria-pressed={checked}
                        onClick={() => {
                          setEffortOpen(false)
                          setInternalModel(model.id)
                          onModelChange?.(model.id)
                          setOpen(false)
                        }}
                        className="absolute inset-0 z-0 cursor-pointer rounded-xl outline-none transition-colors hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring/50 active:bg-accent/70"
                      />
                      <span className="pointer-events-none relative flex min-w-0 flex-1 items-center gap-1.5">
                        <span className="truncate text-xs font-medium text-foreground">
                          {label}
                        </span>
                        {model.tag && !checked && (
                          <Badge
                            variant="outline"
                            className="px-1.5 py-0 text-xs font-normal text-muted-foreground"
                          >
                            {model.tag}
                          </Badge>
                        )}
                      </span>

                      {/* 选中模型行专属：真实目录模式展示适配器公布的推理等级或勾选标；画廊演示模式展示 6 档滑块 */}
                      {checked ? (
                        <span className="relative z-10 flex shrink-0 items-center gap-1">
                          {isCatalogMode ? (
                          catalogEffortChoices.length > 0 ? (
                            <Popover
                              open={effortOpen}
                              onOpenChange={setEffortOpen}
                            >
                              <PopoverTrigger asChild>
                                <button
                                  type="button"
                                  aria-label={`推理等级：${catalogEffortLabel ?? "跟随模型"}`}
                                  className="inline-flex shrink-0 cursor-pointer items-center gap-0.5 rounded-full border bg-background px-2 py-0.5 text-xs font-medium text-foreground transition-colors hover:bg-muted"
                                >
                                  <span>{catalogEffortLabel}</span>
                                  <ChevronRightIcon
                                    className={cn(
                                      "size-3 text-muted-foreground transition-transform",
                                      effortOpen && "rotate-90"
                                    )}
                                  />
                                </button>
                              </PopoverTrigger>
                              <PopoverContent
                                side="bottom"
                                align="end"
                                sideOffset={8}
                                className="pointer-events-auto w-52 rounded-2xl p-1.5"
                              >
                                <div className="px-2 py-1 text-xs font-medium text-muted-foreground">
                                  推理等级
                                </div>
                                <div
                                  role="radiogroup"
                                  aria-label="推理等级"
                                  className="flex flex-col gap-0.5"
                                >
                                  {catalogEffortChoices.map((choice) => {
                                    const activeChoice =
                                      choice.effort === effectiveReasoningEffort
                                    return (
                                      <button
                                        key={choice.key}
                                        type="button"
                                        role="radio"
                                        aria-checked={activeChoice}
                                        onClick={() => {
                                          setInternalReasoningEffort(
                                            choice.effort
                                          )
                                          onReasoningEffortChange?.(
                                            choice.effort
                                          )
                                          setEffortOpen(false)
                                        }}
                                        className={cn(
                                          "flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs transition-colors outline-none",
                                          activeChoice
                                            ? "bg-accent text-accent-foreground"
                                            : "hover:bg-muted/70"
                                        )}
                                      >
                                        <span className="truncate text-foreground">
                                          {choice.label}
                                        </span>
                                        {activeChoice ? (
                                          <CheckIcon
                                            aria-hidden
                                            className="size-3.5 shrink-0 text-primary"
                                          />
                                        ) : null}
                                      </button>
                                    )
                                  })}
                                </div>
                              </PopoverContent>
                            </Popover>
                          ) : (
                            <CheckIcon
                              aria-hidden
                              className="size-3.5 shrink-0 text-primary"
                            />
                          )
                        ) : (
                          <Popover
                            open={effortOpen}
                            onOpenChange={setEffortOpen}
                          >
                            <PopoverTrigger asChild>
                              <button
                                type="button"
                                className={cn(
                                  "inline-flex shrink-0 cursor-pointer items-center gap-0.5 rounded-full border bg-background px-2 py-0.5 text-xs font-medium transition-colors hover:bg-muted",
                                  isMaxSliderEffort &&
                                    "border-glow/40 bg-glow/15 text-foreground"
                                )}
                              >
                                <span>{sliderEffortLabel}</span>
                                <ChevronRightIcon
                                  className={cn(
                                    "size-3 text-muted-foreground transition-transform",
                                    effortOpen && "rotate-90"
                                  )}
                                />
                              </button>
                            </PopoverTrigger>
                            <PopoverContent
                              side="bottom"
                              align="end"
                              sideOffset={8}
                              className="pointer-events-auto w-64 rounded-2xl p-3"
                            >
                              <div className="flex flex-col gap-2.5">
                                <div className="flex items-center justify-between text-xs">
                                  <span className="text-muted-foreground">
                                    推理强度 (Effort)
                                  </span>
                                  <span
                                    className={cn(
                                      "font-semibold",
                                      isMaxSliderEffort
                                        ? "text-glow"
                                        : "text-foreground"
                                    )}
                                  >
                                    {sliderEffortLabel}
                                  </span>
                                </div>

                                <div className="flex items-center justify-between text-xs text-muted-foreground">
                                  <span>Faster 极速</span>
                                  <span>Smarter 深度</span>
                                </div>

                                <div
                                  className={cn(
                                    "rounded-xl border p-2.5 transition-colors",
                                    isMaxSliderEffort
                                      ? "border-glow/40 bg-glow/12"
                                      : "bg-muted/40"
                                  )}
                                >
                                  <Slider
                                    min={0}
                                    max={EFFORT_LEVELS.length - 1}
                                    step={1}
                                    value={[currentEffort]}
                                    onValueChange={(vals) => {
                                      const next = vals[0] ?? 0
                                      setInternalEffort(next)
                                      onEffortChange?.(next)
                                    }}
                                  />
                                  <div className="mt-2 flex items-center justify-between px-1">
                                    {EFFORT_LEVELS.map((lvl, idx) => (
                                      <span
                                        key={lvl}
                                        className={cn(
                                          "h-1.5 w-0.5 rounded-[1px] transition-colors",
                                          idx <= currentEffort
                                            ? isMaxSliderEffort
                                              ? "bg-glow"
                                              : "bg-primary"
                                            : "bg-border"
                                        )}
                                      />
                                    ))}
                                  </div>
                                </div>
                              </div>
                            </PopoverContent>
                          </Popover>
                        )}
                        </span>
                      ) : null}
                    </div>
                  )
                        })}
                      </div>
                    </div>
                  )
                })
              )}

              {providerFailures.length > 0 ? (
                <div className="mt-1 rounded-xl border border-warning/30 bg-warning/10 px-2.5 py-1.5 text-xs text-muted-foreground">
                  {providerFailures.map((failure) => (
                    <p key={failure.id} className="truncate">
                      {failure.name} 加载失败：{failure.message}
                    </p>
                  ))}
                </div>
              ) : null}
            </div>
          </ComposerMenuScroll>
        </div>
        </div>

        {hasSourceGroups &&
        accountBanner !== undefined &&
        (isSearching || effectiveBrowsingGroup === "werden-cloud") ? (
          <div
            data-slot="composer-cloud-balance-strip"
            className="flex shrink-0 items-center justify-between gap-2 border-t border-border/70 px-1.5 pt-1.5 text-xs"
          >
            {accountBanner.status === "authenticated" ? (
              <>
                <span className="flex min-w-0 items-center gap-1.5 truncate text-muted-foreground">
                  <span>余额</span>
                  <span
                    className={cn(
                      "font-semibold tabular-nums",
                      accountBanner.zeroBalance
                        ? "text-destructive"
                        : accountBanner.lowBalance
                          ? "text-warning"
                          : "text-foreground"
                    )}
                  >
                    {accountBanner.balanceText ?? "¥0.00"}
                  </span>
                  {accountBanner.orgName ? (
                    <span className="truncate text-xs text-muted-foreground">
                      · {accountBanner.orgName}
                    </span>
                  ) : null}
                </span>
                {accountBanner.onOpenRecharge ? (
                  <button
                    type="button"
                    data-slot="composer-cloud-recharge-btn"
                    onClick={() => {
                      setOpen(false)
                      accountBanner.onOpenRecharge?.()
                    }}
                    className="shrink-0 cursor-pointer rounded-md bg-primary/12 px-2 py-0.5 text-xs font-medium text-primary transition-colors hover:bg-primary/20"
                  >
                    充值
                  </button>
                ) : null}
              </>
            ) : accountBanner.status === "offline_degraded" ? (
              <>
                <span className="min-w-0 truncate text-warning">
                  云服务暂不可达
                </span>
                {accountBanner.onOpenAuth ? (
                  <button
                    type="button"
                    data-slot="composer-cloud-auth-btn"
                    onClick={() => {
                      setOpen(false)
                      accountBanner.onOpenAuth?.()
                    }}
                    className="shrink-0 cursor-pointer rounded-md border border-border px-2 py-0.5 text-xs font-medium text-foreground transition-colors hover:bg-muted"
                  >
                    查看状态
                  </button>
                ) : null}
              </>
            ) : (
              <>
                <span className="min-w-0 truncate text-muted-foreground">
                  未登录云账号
                </span>
                {accountBanner.onOpenAuth ? (
                  <button
                    type="button"
                    data-slot="composer-cloud-auth-btn"
                    onClick={() => {
                      setOpen(false)
                      accountBanner.onOpenAuth?.()
                    }}
                    className="shrink-0 cursor-pointer rounded-md bg-primary px-2 py-0.5 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90"
                  >
                    登录启用云模型
                  </button>
                ) : null}
              </>
            )}
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  )
}

/* ============================================================================
 * 7. 模块 5B：语音输入均衡器按钮 (ComposerMicButton)
 * ============================================================================ */
export function ComposerMicButton() {
  const unavailable = "语音输入尚未接入"
  const [showHint, setShowHint] = React.useState(false)
  return (
    <div className="relative shrink-0">
      <Button type="button" variant="ghost" size="icon-sm" aria-label={unavailable} title={unavailable} className="size-7.5 rounded-lg text-muted-foreground hover:bg-muted/75 hover:text-foreground"
        onClick={() => setShowHint(value => !value)} onBlur={() => setShowHint(false)}
        onKeyDown={event => { if (event.key === "Escape") setShowHint(false) }}>
        <MicIcon aria-hidden strokeWidth={1.6} className="size-4" />
      </Button>
      <span role="status" className={cn(showHint ? "pointer-events-none absolute right-0 bottom-full z-10 mb-2 w-max max-w-48 rounded-md border bg-popover px-2 py-1 text-xs text-popover-foreground shadow-sm" : "sr-only")}>
        {showHint ? `${unavailable}，请使用键盘输入。` : null}
      </span>
    </div>
  )
}

/* ============================================================================
 * 8. 旗舰级主组件：AI 对话与智能体指令输入舱 (ComposerPanel)
 * ============================================================================ */

export type ComposerTakeover =
  | {
      type: "approval"
      /** 跨类优先级。缺省 0，数字越大越先占座。 */
      precedence?: number
      title: string
      summary: string
      detail?: string
      allowSession?: boolean
      waitingLabel?: string
      confirmLabel?: string
      pending?: boolean
      onDecision?: (decision: ApprovalDecision) => void
    }
  | {
      type: "question"
      /** 跨类优先级。缺省 1，数字越大越先占座。 */
      precedence?: number
      questions: readonly QuestionItem[]
      onSubmit?: (answers: QuestionAnswer[]) => void
      onDismiss?: () => void
    }
  | {
      type: "plan"
      /** 跨类优先级。缺省 2，数字越大越先占座。 */
      precedence?: number
      title: string
      description?: string
      header?: string
      discussLabel?: string
      approveLabel?: string
      onDiscuss?: () => void
      onApprove?: () => void
    }

function defaultTakeoverPrecedence(takeover: ComposerTakeover): number {
  switch (takeover.type) {
    case "approval":
      return 0
    case "question":
      return 1
    case "plan":
      return 2
    default: {
      const unreachable: never = takeover
      return unreachable
    }
  }
}

/** 同一座位只留一个待处理项。传入数组时按优先级选举，相同优先级保留较后者。 */
export function electComposerTakeover(
  takeover: ComposerTakeover | readonly ComposerTakeover[] | null | undefined
): ComposerTakeover | null {
  if (takeover == null) return null
  const items = Array.isArray(takeover) ? takeover : [takeover]
  let winner: ComposerTakeover | null = null
  let rank = Number.NEGATIVE_INFINITY
  for (const item of items) {
    const next = item.precedence ?? defaultTakeoverPrecedence(item)
    if (winner === null || next >= rank) {
      winner = item
      rank = next
    }
  }
  return winner
}

function ComposerTakeoverCard({ takeover }: { takeover: ComposerTakeover }) {
  switch (takeover.type) {
    case "approval":
      return (
        <ApprovalPanel
          title={takeover.title}
          summary={takeover.summary}
          {...(takeover.allowSession === undefined ? {} : { allowSession: takeover.allowSession })}
          {...(takeover.waitingLabel === undefined ? {} : { waitingLabel: takeover.waitingLabel })}
          {...(takeover.confirmLabel === undefined ? {} : { confirmLabel: takeover.confirmLabel })}
          {...(takeover.pending === undefined ? {} : { pending: takeover.pending })}
          {...(takeover.detail === undefined ? {} : { detail: takeover.detail })}
          {...(takeover.onDecision ? { onDecision: takeover.onDecision } : {})}
        />
      )
    case "question":
      return (
        <QuestionPanel
          questions={takeover.questions}
          {...(takeover.onSubmit ? { onSubmit: takeover.onSubmit } : {})}
          {...(takeover.onDismiss ? { onDismiss: takeover.onDismiss } : {})}
        />
      )
    case "plan":
      return (
        <PlanReviewPanel
          title={takeover.title}
          {...(takeover.description === undefined ? {} : { description: takeover.description })}
          {...(takeover.header === undefined ? {} : { header: takeover.header })}
          {...(takeover.discussLabel === undefined ? {} : { discussLabel: takeover.discussLabel })}
          {...(takeover.approveLabel === undefined ? {} : { approveLabel: takeover.approveLabel })}
          {...(takeover.onDiscuss ? { onDiscuss: takeover.onDiscuss } : {})}
          {...(takeover.onApprove ? { onApprove: takeover.onApprove } : {})}
        />
      )
    default: {
      const unreachable: never = takeover
      return unreachable
    }
  }
}

export interface ComposerPanelProps {
  value?: string
  defaultValue?: string
  onValueChange?: (value: string) => void
  onSubmit?: (payload: {
    text: string
    references: ComposerTriggerSuggestion[]
    permission: ComposerPermissionMode
    modelId: string
    effort: number
    attachments: ComposerAttachmentItem[]
  }) => void
  onStop?: () => void
  status?: "idle" | "streaming"
  /** 流式输出时仍允许排队或插话，并保留停止按钮。 */
  allowSubmitWhileStreaming?: boolean
  placeholder?: string
  /** 顶部环境耳标；传 null 可隐藏 */
  statusTab?: React.ReactNode | null
  /**
   * 对话中收起工作树、工作区和上下文耳标，把上下文环放到发送按钮那一行。
   * 任务进度在输入舱上方占文档流，不再盖住这条耳标。
   */
  conversation?: boolean
  folders?: ComposerWorkspaceFolder[]
  contextPercent?: number
  contextTokensLabel?: string
  contextBreakdown?: ContextBreakdown
  queue?: readonly QueueDockItem[]
  onEditQueue?: (id: string) => void
  onRemoveQueue?: (id: string) => void
  onSteerQueue?: (id: string) => void
  /**
   * 输入舱上方的任务进度，排在排队条之前，并占文档流。
   * 传入 block-agent-progress。复合块之间不互相引用，由调用方组合。
   */
  progress?: React.ReactNode
  /**
   * 占住输入座位的待处理项。传入数组时按优先级选举：计划 2、提问 1、批准 0。
   * 输入条改为不占排版，草稿节点仍挂载，关闭后原文还在。
   */
  takeover?: ComposerTakeover | readonly ComposerTakeover[] | null
  /** 56px 附件磁贴列表 */
  attachments?: ComposerAttachmentItem[]
  onRemoveAttachment?: (id: string) => void
  onAddAttachment?: (kind: ComposerAttachmentKind) => void
  /** MCP 工具列表 */
  mcpServers?: ComposerMcpServer[]
  onToggleMcpServer?: (serverId: string, enabled: boolean) => void
  /** @ 引用与 / 斜杠候选源 */
  suggestions?: ComposerTriggerSuggestion[]
  references?: ComposerTriggerSuggestion[]
  onReferencesChange?: (references: ComposerTriggerSuggestion[]) => void
  defaultReferences?: ComposerTriggerSuggestion[]
  /** 权限、模型与推理强度受控/初始值 */
  permission?: ComposerPermissionMode
  defaultPermission?: ComposerPermissionMode
  onPermissionChange?: (mode: ComposerPermissionMode) => void
  providers?: ComposerModelProvider[]
  providerFailures?: readonly ComposerModelFailure[]
  modelId?: string
  defaultModelId?: string
  onModelChange?: (modelId: string) => void
  effort?: number
  defaultEffort?: number
  onEffortChange?: (effort: number) => void
  reasoningEffort?: string | undefined
  defaultReasoningEffort?: string | undefined
  onReasoningEffortChange?: (effort: string | undefined) => void
  catalogMode?: boolean
  loadingModels?: boolean
  accountBanner?: ComposerCloudAccountBanner
  showMic?: boolean
  showPermission?: boolean
  /** 领域知识胶囊；省略时不显示。 */
  knowledge?: ComposerKnowledgeData
  className?: string
}

/** 识别光标前的 @query 或 /query 触发词 */
function detectActiveTrigger(
  text: string,
  caret: number
): { trigger: "@" | "/"; query: string; start: number; end: number } | null {
  const before = text.slice(0, caret)
  const match = /(?:^|\s)([@/])([^\s@/]{0,24})$/.exec(before)
  if (!match) return null
  const trigger = match[1] as "@" | "/"
  const query = match[2] ?? ""
  const end = caret
  const start = end - query.length - 1
  return { trigger, query, start, end }
}

/** 空态灰字：把 @ 和 / 画成键帽，提示点名与调用技能。 */
function ComposerEmptyHint({ text }: { text: string }) {
  const parts = text.split(/(@|\/)/g)
  return (
    <>
      {parts.map((part, index) =>
        part === "@" || part === "/" ? (
          <Kbd key={index} className="mx-0.5 align-middle">
            {part}
          </Kbd>
        ) : (
          <span key={index}>{part}</span>
        )
      )}
    </>
  )
}

export function ComposerPanel({
  value,
  defaultValue = "",
  onValueChange,
  onSubmit,
  onStop,
  status = "idle",
  allowSubmitWhileStreaming = false,
  placeholder = "问问小准。输入 @ 点名，输入 / 调用技能。",
  statusTab,
  conversation = false,
  folders,
  contextPercent,
  contextTokensLabel,
  contextBreakdown,
  queue,
  onEditQueue,
  onRemoveQueue,
  onSteerQueue,
  progress,
  takeover,
  attachments = [],
  onRemoveAttachment,
  onAddAttachment,
  mcpServers,
  onToggleMcpServer,
  suggestions = DEFAULT_TRIGGER_SUGGESTIONS,
  references: controlledReferences,
  onReferencesChange,
  defaultReferences = [],
  permission,
  defaultPermission = "workspace-write",
  onPermissionChange,
  providers = DEFAULT_MODEL_PROVIDERS,
  providerFailures,
  modelId,
  defaultModelId = "anthropic/claude-4.5-sonnet",
  onModelChange,
  effort,
  defaultEffort = 2,
  onEffortChange,
  reasoningEffort,
  defaultReasoningEffort,
  onReasoningEffortChange,
  catalogMode,
  loadingModels,
  accountBanner,
  showMic = true,
  showPermission = true,
  knowledge,
  className,
}: ComposerPanelProps) {
  const [internalText, setInternalText] = React.useState(defaultValue)
  const [internalReferences, setInternalReferences] =
    React.useState<ComposerTriggerSuggestion[]>(defaultReferences)
  const references = controlledReferences ?? internalReferences
  function updateReferences(next: ComposerTriggerSuggestion[]) {
    if (controlledReferences === undefined) setInternalReferences(next)
    onReferencesChange?.(next)
  }
  const [internalPermission, setInternalPermission] =
    React.useState<ComposerPermissionMode>(defaultPermission)
  const [permissionOpen, setPermissionOpen] = React.useState(false)
  const [modelRequest, setModelRequest] = React.useState(0)
  const [internalModel, setInternalModel] = React.useState(defaultModelId)
  const [internalEffort, setInternalEffort] = React.useState(defaultEffort)

  const [triggerMatch, setTriggerMatch] = React.useState<{
    trigger: "@" | "/"
    query: string
    start: number
    end: number
  } | null>(null)
  const [activeIndex, setActiveIndex] = React.useState(0)

  const textareaRef = React.useRef<HTMLTextAreaElement>(null)

  const text = value ?? internalText
  const activePermission = permission ?? internalPermission
  const activeModelId = modelId ?? internalModel
  const activeEffort = effort ?? internalEffort
  const isStreaming = status === "streaming"
  const canSend =
    (text.trim().length > 0 ||
      references.length > 0 ||
      attachments.length > 0) &&
    (allowSubmitWhileStreaming || !isStreaming)

  const [expanded, setExpanded] = React.useState(false)
  const [canExpand, setCanExpand] = React.useState(false)
  React.useLayoutEffect(() => {
    const el = textareaRef.current
    if (!el) return
    const measure = () => {
      el.style.height = "0px"
      const height = el.scrollHeight
      const limit = expanded ? Math.max(200, window.innerHeight * 0.55) : 200
      el.style.height = `${Math.min(limit, Math.max(48, height))}px`
      setCanExpand(height > 200)
      if (height <= 200) setExpanded(false)
    }
    measure()
    window.addEventListener("resize", measure)
    return () => window.removeEventListener("resize", measure)
  }, [text, expanded])

  function updateText(next: string, caretPos?: number) {
    if (value === undefined) setInternalText(next)
    onValueChange?.(next)
    const pos = caretPos ?? next.length
    const detected = detectActiveTrigger(next, pos)
    setTriggerMatch(detected)
    setActiveIndex(0)
  }

  const matchedSuggestions = React.useMemo(() => {
    if (!triggerMatch) return []
    const q = triggerMatch.query.toLowerCase()
    return suggestions.filter(
      (item) =>
        item.trigger === triggerMatch.trigger &&
        !references.some((r) => r.id === item.id) &&
        (!q ||
          item.label.toLowerCase().includes(q) ||
          item.description.toLowerCase().includes(q))
    )
  }, [references, suggestions, triggerMatch])

  function pickSuggestion(item: ComposerTriggerSuggestion) {
    if (!triggerMatch) return
    const nextText =
      text.slice(0, triggerMatch.start) + text.slice(triggerMatch.end)
    if (!references.some((itemRef) => itemRef.id === item.id)) {
      updateReferences([...references, item])
    }
    setTriggerMatch(null)
    updateText(nextText.trimStart(), triggerMatch.start)
    requestAnimationFrame(() => textareaRef.current?.focus())
  }

  function handleSend() {
    if (!canSend) return
    onSubmit?.({
      text: text.trim(),
      references,
      permission: activePermission,
      modelId: activeModelId,
      effort: activeEffort,
      attachments,
    })
    if (value === undefined) setInternalText("")
    setTriggerMatch(null)
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.nativeEvent.isComposing) return

    if (triggerMatch && matchedSuggestions.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault()
        setActiveIndex((i) => (i + 1) % matchedSuggestions.length)
        return
      }
      if (e.key === "ArrowUp") {
        e.preventDefault()
        setActiveIndex(
          (i) =>
            (i - 1 + matchedSuggestions.length) % matchedSuggestions.length
        )
        return
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault()
        const picked = matchedSuggestions[activeIndex] ?? matchedSuggestions[0]
        if (picked) pickSuggestion(picked)
        return
      }
      if (e.key === "Escape") {
        e.preventDefault()
        setTriggerMatch(null)
        return
      }
    }

    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault()
      handleSend()
    }
  }

  const elected = electComposerTakeover(takeover)

  return (
    <div
      data-slot="block-composer-panel"
      data-composer-seat=""
      {...(elected ? { "data-takeover": elected.type } : {})}
      className={cn(
        "@container/composer relative flex w-full flex-col [--composer-text-max-height:336px]",
        className
      )}
    >
      <div
        data-chain-overlay-fallback=""
        className={elected ? "hidden" : "contents"}
      >
      {/* 悬浮 @ 引用 / 斜杠指令候选菜单 */}
      {triggerMatch && matchedSuggestions.length > 0 && (
        <div
          role="listbox"
          aria-label={
            triggerMatch.trigger === "@" ? "引用上下文候选" : "斜杠工作流指令"
          }
          className="absolute bottom-full left-0 z-30 mb-2 w-80 max-w-full rounded-2xl border bg-popover p-1.5 text-popover-foreground shadow-md"
        >
          <div className="flex items-center justify-between px-2 py-1 text-xs text-muted-foreground">
            <span>
              {triggerMatch.trigger === "@"
                ? "选择关联文件或子智能体"
                : "选择斜杠工作流技能"}
            </span>
            <Kbd>↵</Kbd>
          </div>
          <div className="flex flex-col gap-0.5">
            {matchedSuggestions.map((item, idx) => {
              const active = idx === activeIndex
              return (
                <button
                  key={item.id}
                  type="button"
                  role="option"
                  aria-selected={active}
                  onMouseDown={(e) => {
                    e.preventDefault()
                    pickSuggestion(item)
                  }}
                  className={cn(
                    "flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs transition-colors",
                    active ? "bg-accent text-accent-foreground" : "hover:bg-muted/60"
                  )}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    {item.kind === "command" ? (
                      <SlashIcon className="size-3.5 shrink-0 text-glow" />
                    ) : item.kind === "agent" ? (
                      <BotIcon className="size-3.5 shrink-0 text-info" />
                    ) : item.kind === "topic" ? (
                      <FolderIcon className="size-3.5 shrink-0 text-muted-foreground" />
                    ) : (
                      <FileCode2Icon className="size-3.5 shrink-0 text-muted-foreground" />
                    )}
                    <span className="truncate font-medium text-foreground">
                      {item.trigger}
                      {item.label}
                    </span>
                  </span>
                  <span className="truncate text-xs text-muted-foreground">
                    {item.description}
                  </span>
                </button>
              )
            })}
          </div>
        </div>
      )}

      {(progress || (queue && queue.length > 0)) ? (
        <div data-slot="composer-leading" className="mb-2 flex w-full min-w-0 flex-col gap-1">
          {progress ? <div className="min-w-0">{progress}</div> : null}
          {queue && queue.length > 0 ? (
            <QueueDock
              className="min-h-11 justify-center rounded-2xl"
              items={queue}
              {...(onEditQueue ? { onEdit: onEditQueue } : {})}
              {...(onRemoveQueue ? { onRemove: onRemoveQueue } : {})}
              {...(onSteerQueue ? { onSteer: onSteerQueue } : {})}
            />
          ) : null}
        </div>
      ) : null}

      <div className="relative">
      {/* 对话中收起工作区耳标。首页仍保留这条。 */}
      {conversation || statusTab === null ? null : statusTab === undefined ? (
        <ComposerStatusTab
          {...(folders ? { folders } : {})}
          {...(contextPercent === undefined ? {} : { contextPercent })}
          {...(contextTokensLabel === undefined ? {} : { contextTokensLabel })}
          {...(contextBreakdown === undefined ? {} : { contextBreakdown })}
        />
      ) : (
        statusTab
      )}

      {/* 主圆角输入舱卡片（流式生成时呈现克制的 --glow 呼吸边框高亮，深色模式用顶部微高光替代失效阴影） */}
      <div
        className={cn(
          "relative flex w-full flex-col rounded-2xl border border-border/90 bg-card px-3.5 pt-3 pb-2.5 text-card-foreground shadow-sm transition-all duration-200 focus-within:border-ring/60 focus-within:ring-2 focus-within:ring-ring/20 dark:shadow-none dark:inset-ring-1 dark:inset-ring-foreground/5",
          isStreaming && "border-glow/50 ring-2 ring-glow/15"
        )}
      >
        <div className="flex flex-col">
        {/* 模块 2：56px 多模态附件磁贴条 */}
        <ComposerAttachmentStrip
          attachments={attachments}
          {...(onRemoveAttachment ? { onRemove: onRemoveAttachment } : {})}
        />

        {/* 已选中的 @文件 / @智能体 / 斜杠指令引用胶囊条 */}
        {references.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 px-1 pb-2">
            {references.map((refItem) => (
              <span
                key={refItem.id}
                className={cn(
                  "inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-xs font-medium",
                  refItem.kind === "command"
                    ? "border-glow/35 bg-glow/12 text-foreground"
                    : "bg-muted/70 text-foreground"
                )}
              >
                {refItem.kind === "command" ? (
                  <SparklesIcon className="size-3 text-glow" />
                ) : refItem.kind === "agent" ? (
                  <BotIcon className="size-3 text-info" />
                ) : (
                  <AtSignIcon className="size-3 text-muted-foreground" />
                )}
                <span className="max-w-44 truncate">{refItem.label}</span>
                <button
                  type="button"
                  aria-label={`移除引用 ${refItem.label}`}
                  onClick={() =>
                    updateReferences(
                      references.filter((item) => item.id !== refItem.id)
                    )
                  }
                  className="ml-0.5 cursor-pointer rounded-full p-0.5 text-muted-foreground hover:bg-background hover:text-foreground"
                >
                  <XIcon className="size-3" />
                </button>
              </span>
            ))}
          </div>
        )}

        {/* 模块 3：自适应多行文本输入区 */}
        <div className="relative px-0.5 py-0.5">
          {text.length === 0 ? (
            <div
              aria-hidden
              data-slot="composer-empty-hint"
              className="pointer-events-none absolute inset-x-0.5 top-0.5 text-sm leading-relaxed text-muted-foreground/65"
            >
              <ComposerEmptyHint text={placeholder} />
            </div>
          ) : null}
          <textarea
            ref={textareaRef}
            rows={1}
            aria-label="AI 对话消息输入"
            value={text}
            placeholder={placeholder}
            onChange={(e) =>
              updateText(e.target.value, e.target.selectionStart ?? undefined)
            }
            onClick={(e) => {
              const target = e.currentTarget
              setTriggerMatch(
                detectActiveTrigger(target.value, target.selectionStart ?? 0)
              )
            }}
            onKeyDown={handleKeyDown}
            className="block w-full resize-none overflow-y-auto bg-transparent text-sm font-normal leading-relaxed text-foreground outline-none placeholder:text-transparent"
          />
          {canExpand && (
            <button type="button" data-slot="composer-expand" aria-expanded={expanded}
              className="mt-1 text-xs text-muted-foreground hover:text-foreground"
              onClick={() => setExpanded(value => !value)}>
              {expanded ? "收起输入框" : "展开查看完整草稿"}
            </button>
          )}
        </div>

        {/* 模块 4 & 5：底部双侧控制工具栏 */}
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
          {/* 左下：DSH 加号指令菜单 + 分隔线 + 权限/知识模式切换 */}
          <div className="flex items-center gap-1">
            <ComposerAddMenu
              {...(mcpServers ? { mcpServers } : {})}
              {...(onToggleMcpServer ? { onToggleMcpServer } : {})}
              onCommand={(id) => {
                if (id === "file") {
                  onAddAttachment?.("document")
                  return
                }
                if (id === "permission") {
                  setPermissionOpen(true)
                  return
                }
                if (id === "model") {
                  setModelRequest((count) => count + 1)
                  return
                }
                if (id === "goal") {
                  const goalCmd = suggestions.find((item) => item.id === "cmd-plan")
                  if (goalCmd && !references.some((item) => item.id === goalCmd.id)) {
                    updateReferences([...references, goalCmd])
                  }
                }
                const token = `/${id} `
                const next = text.length === 0 || text.endsWith(" ") || text.endsWith("\n")
                  ? `${text}${token}`
                  : `${text} ${token}`
                updateText(next, next.length)
              }}
            />

            {(showPermission || knowledge) ? (
              <span aria-hidden className="mx-0.5 h-3.5 w-px shrink-0 bg-border/70" />
            ) : null}

            <div className="flex items-center gap-0.5">
              {showPermission ? (
                <ComposerPermissionMenu
                  value={activePermission}
                  open={permissionOpen}
                  onOpenChange={setPermissionOpen}
                  onChange={(mode) => {
                    setInternalPermission(mode)
                    onPermissionChange?.(mode)
                  }}
                />
              ) : null}

              {knowledge ? <ComposerKnowledgeChip data={knowledge} /> : null}
            </div>
          </div>

          {/* 右下：双栏模型路由/推理等级 + 语音入口 + 发送/终止三态钮 */}
          <div className="flex items-center gap-1">
            <ComposerModelPicker
              {...(accountBanner !== undefined ? { accountBanner } : {})}
              providers={providers}
              {...(providerFailures ? { providerFailures } : {})}
              modelId={activeModelId}
              onModelChange={(next) => {
                setInternalModel(next)
                onModelChange?.(next)
              }}
              effort={activeEffort}
              onEffortChange={(next) => {
                setInternalEffort(next)
                onEffortChange?.(next)
              }}
              {...(reasoningEffort !== undefined ? { reasoningEffort } : {})}
              {...(defaultReasoningEffort !== undefined
                ? { defaultReasoningEffort }
                : {})}
              {...(onReasoningEffortChange ? { onReasoningEffortChange } : {})}
              {...(catalogMode !== undefined ? { catalogMode } : {})}
              {...(loadingModels !== undefined
                ? { loading: loadingModels }
                : {})}
              openRequest={modelRequest}
            />

            {conversation ? (
              <ContextUsageControl
                percent={contextPercent}
                tokensLabel={contextTokensLabel}
                {...(contextBreakdown ? { breakdown: contextBreakdown } : {})}
              />
            ) : null}

            {showMic ? <ComposerMicButton /> : null}

            {isStreaming && !allowSubmitWhileStreaming ? (
              <Button
                type="button"
                variant="destructive"
                size="icon-sm"
                aria-label="停止生成"
                onClick={onStop}
                className="ml-0.5 size-8 rounded-full"
              >
                <SquareIcon strokeWidth={1.75} className="size-3.5 fill-current" />
              </Button>
            ) : (
              <>
                <Button
                  type="button"
                  size="icon-sm"
                  disabled={!canSend}
                  aria-label="发送消息"
                  onClick={handleSend}
                  className="ml-0.5 size-8 rounded-full"
                >
                  <ArrowUpIcon strokeWidth={2} className="size-4" />
                </Button>
                {isStreaming ? (
                  <Button
                    type="button"
                    variant="destructive"
                    size="icon-sm"
                    aria-label="停止生成"
                    onClick={onStop}
                    className="size-8 rounded-full"
                  >
                    <SquareIcon strokeWidth={1.75} className="size-3.5 fill-current" />
                  </Button>
                ) : null}
              </>
            )}
          </div>
        </div>
        </div>
      </div>
      </div>
      </div>
      {elected ? (
        <div className="flex w-full justify-center px-4 pt-1.5 pb-2.5">
          <div className="w-full min-w-0">
            <ComposerTakeoverCard takeover={elected} />
          </div>
        </div>
      ) : null}
    </div>
  )
}
