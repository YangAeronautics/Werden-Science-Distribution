"use client"

import * as React from "react"
import {
  AlertTriangleIcon,
  CheckIcon,
  ChevronDownIcon,
  CloudIcon,
  DatabaseIcon,
  GlobeIcon,
  LayersIcon,
  MailIcon,
  RefreshCwIcon,
  SearchIcon,
  SparklesIcon,
  TerminalIcon,
  type LucideIcon,
} from "lucide-react"

import { cn } from "../../../lib/utils.ts"
import { Alert, AlertDescription, AlertTitle } from "../../../ui/alert.tsx"
import { Badge } from "../../../ui/badge.tsx"
import { Button } from "../../../ui/button.tsx"
import { ModelProviderMark } from "../../../ui/model-provider-mark.tsx"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "../../../ui/collapsible.tsx"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "../../../ui/input-group.tsx"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../../../ui/popover.tsx"
import { Progress } from "../../../ui/progress.tsx"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../../ui/select.tsx"
import { Switch } from "../../../ui/switch.tsx"
import { DOMAIN_KNOWLEDGE_TRADEOFFS } from "../../../lib/domain-knowledge-tradeoffs.ts"
import type {
  EngineCommand,
  EnginePrefs,
  KeyName,
  KnowledgeModelSelection,
  KnowledgeSettingsData,
  KnowledgeSettingsPatch,
  ModelOption,
  ModelSettingsData,
  PackageAction,
  PackageId,
  PackageStatus,
} from "./library-contract.ts"
import {
  SavableField,
  SectionLabel,
  SegmentedSetting,
  ServiceAccordionCard,
  SettingsCard,
  SettingsRow,
  StatusDot,
} from "./settings-primitives.tsx"
import type { ResearchPreferences } from "./research-types.ts"

const PACKAGE_LABEL: Record<PackageId, { title: string; size: string }> = {
  text: { title: "文本语义模型", size: "约 310 MB" },
  vision: { title: "视觉投影器", size: "约 555 MB" },
}
const PACKAGE_ACTION: Record<
  NonNullable<PackageStatus["status"]>,
  { action: PackageAction; label: string } | undefined
> = {
  ready: { action: "verify", label: "校验权重" },
  downloading: { action: "pause", label: "暂停" },
  paused: { action: "resume", label: "续传" },
  failed: { action: "resume", label: "重试" },
  missing: { action: "download", label: "下载" },
}
const PACKAGE_STATE_TEXT: Record<NonNullable<PackageStatus["status"]>, string> = {
  missing: "未下载",
  downloading: "下载中",
  paused: "已暂停",
  failed: "下载失败",
  ready: "已就绪",
}
const DEFAULT_SOURCES: NonNullable<ModelSettingsData["sources"]> = [
  { id: "openalex", name: "OpenAlex", status: "missing", hint: "宿主未报告最近连通状态" },
  { id: "crossref", name: "Crossref", status: "missing", hint: "宿主未报告最近连通状态" },
  { id: "arxiv", name: "arXiv", status: "missing", hint: "宿主未报告最近连通状态" },
  { id: "pubmed", name: "PubMed", status: "missing", hint: "宿主未报告最近连通状态" },
  { id: "dblp", name: "DBLP", status: "missing", hint: "宿主未报告最近连通状态" },
]

const mb = (bytes: number) => `${(bytes / 1_000_000).toFixed(1)} MB`

/**
 * Grouped, searchable model picker. The flat 20+ model `<select>` is gone: providers keep
 * their identity and long catalogs stay scannable.
 */
export function ModelPicker({
  models,
  value,
  placeholder = "跟随 DSH 宿主默认",
  followHint,
  disabled = false,
  onSelect,
}: {
  models: ModelOption[]
  value: string
  placeholder?: string
  /** 只读提示：未固定时宿主当前解析到的模型。 */
  followHint?: string | undefined
  disabled?: boolean
  onSelect: (id: string) => void
}) {
  const [open, setOpen] = React.useState(false)
  const [query, setQuery] = React.useState("")
  const selected = models.find((model) => (model.selectionKey ?? model.id) === value)
  const needle = query.trim().toLowerCase()
  const groups = React.useMemo(() => {
    const map = new Map<string, { id: string; name: string; models: ModelOption[] }>()
    for (const model of models) {
      if (needle && !`${model.name} ${model.providerName} ${model.label}`.toLowerCase().includes(needle)) continue
      const group = map.get(model.provider) ?? { id: model.provider, name: model.providerName, models: [] }
      group.models.push(model)
      map.set(model.provider, group)
    }
    return [...map.values()]
  }, [models, needle])

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          role="combobox"
          aria-expanded={open}
          aria-label={placeholder}
          className="max-w-64"
        >
          {selected ? (
            <ModelProviderMark
              providerId={selected.provider}
              providerName={selected.providerName}
              size={14}
              decorative
            />
          ) : null}
          <span className="min-w-0 truncate">
            {selected ? `${selected.providerName} · ${selected.name}` : value || placeholder}
          </span>
          <ChevronDownIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 p-2" data-slot="model-picker">
        <InputGroup className="h-8">
          <InputGroupAddon>
            <SearchIcon aria-hidden />
          </InputGroupAddon>
          <InputGroupInput
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索模型或提供方"
            aria-label="搜索模型"
          />
        </InputGroup>
        <div data-hide-scrollbar="" className="mt-1 flex max-h-64 flex-col overflow-y-auto">
          <button
            type="button"
            onClick={() => {
              onSelect("")
              setOpen(false)
            }}
            className={cn(
              "flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50",
              value === "" && "bg-accent/60"
            )}
            data-slot="model-picker-follow"
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate">{placeholder}</span>
              {followHint ? (
                <span className="block truncate text-xs text-muted-foreground">{followHint}</span>
              ) : null}
            </span>
            {value === "" ? <CheckIcon aria-hidden className="size-3.5 shrink-0 text-primary" /> : null}
          </button>
          {groups.length === 0 ? (
            <p className="px-2 py-3 text-xs text-muted-foreground">
              {models.length === 0 ? "宿主模型目录不可用。" : "没有匹配的模型。"}
            </p>
          ) : (
            groups.map((group) => (
              <div key={group.id} className="pt-1">
                <p className="flex items-center gap-1.5 px-2 py-1 text-xs font-medium text-muted-foreground">
                  <ModelProviderMark providerId={group.id} providerName={group.name} size={13} decorative />
                  <span className="truncate">{group.name}</span>
                </p>
                {group.models.map((model) => (
                  <button
                    key={model.selectionKey ?? model.id}
                    type="button"
                    onClick={() => {
                      onSelect(model.selectionKey ?? model.id)
                      setOpen(false)
                    }}
                    className={cn(
                      "flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50",
                      (model.selectionKey ?? model.id) === value && "bg-accent/60"
                    )}
                  >
                    <ModelProviderMark
                      providerId={model.provider}
                      providerName={model.providerName}
                      size={13}
                      decorative
                    />
                    <span className="min-w-0 flex-1 truncate">{model.name}</span>
                    {(model.selectionKey ?? model.id) === value ? <CheckIcon aria-hidden className="size-3.5 text-primary" /> : null}
                  </button>
                ))}
              </div>
            ))
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}
function CredentialRow({
  name,
  data,
}: {
  name: KeyName
  data: ModelSettingsData
}) {
  const input = React.useRef<HTMLInputElement>(null)
  const state = data.credentials?.[name]
  const mineru = name === "mineruApiKey"
  const label = mineru ? "MinerU API Key" : "视觉模型 API Key"
  const source = mineru && state?.configured ? state.source : undefined
  const sources = { file: "宿主凭据", env: "启动环境", "project-env": "项目环境", "user-env": "用户环境" }
  const ambient = source !== undefined && source !== "file"
  const disabled = !data.onCredential || (mineru && state?.writable === false)
  return (
    <SettingsRow
      stacked
      label={
        <span className="flex flex-wrap items-center gap-2">
          {label}
          {state ? (
            state.configured ? (
              <Badge variant="secondary">已配置 {state.maskedHint ?? "••••••••"}</Badge>
            ) : (
              <Badge variant="outline">未配置</Badge>
            )
          ) : (
            <Badge variant="outline">状态未知</Badge>
          )}
          {source && <Badge variant="outline">{sources[source]}</Badge>}
        </span>
      }
      description={ambient
        ? disabled ? "当前密钥来自环境配置，在此只读。" : "更新只会写入 DSH 宿主凭据以覆盖当前密钥，不会修改环境配置。"
        : "密钥只保存在宿主凭据服务中，从不回显明文。"}
    >
      <div className="flex items-center gap-2">
        <InputGroup className="h-8 flex-1">
          <InputGroupInput
            ref={input}
            type="password"
            autoComplete="new-password"
            placeholder="输入新密钥"
            aria-label={label}
            disabled={disabled}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return
              event.preventDefault()
              const value = input.current?.value
              if (!value) return
              input.current!.value = ""
              data.onCredential?.(name, value)
            }}
          />
        </InputGroup>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={disabled}
          onClick={() => {
            const value = input.current?.value
            if (!value) return
            input.current!.value = ""
            data.onCredential?.(name, value)
          }}
        >
          更新密钥
        </Button>
        {state?.configured && !ambient ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={disabled}
            onClick={() => data.onCredential?.(name, null)}
          >
            清除
          </Button>
        ) : null}
      </div>
    </SettingsRow>
  )
}

function PackageDownloadRow({ id, data }: { id: PackageId; data: ModelSettingsData }) {
  const pkg = data.packages?.[id]
  const next = pkg?.status ? PACKAGE_ACTION[pkg.status] : undefined
  return (
    <SettingsRow
      label={
        <span className="flex flex-wrap items-center gap-2">
          {PACKAGE_LABEL[id].title}
          <span className="text-xs text-muted-foreground">{PACKAGE_LABEL[id].size}</span>
          {pkg ? <Badge variant="outline">{PACKAGE_STATE_TEXT[pkg.status]}</Badge> : null}
          {pkg?.verified ? <Badge variant="secondary">SHA-256 已校验</Badge> : null}
        </span>
      }
      description={
        pkg
          ? [
              pkg.received !== undefined ? mb(pkg.received) : undefined,
              pkg.total !== undefined ? `/ ${mb(pkg.total)}` : undefined,
              pkg.bytesPerSecond !== undefined ? `${mb(pkg.bytesPerSecond)}/s` : undefined,
              pkg.reason,
            ]
              .filter(Boolean)
              .join(" · ") || "等待引擎上报下载详情"
          : "尚未获取模型包状态"
      }
    >
      <div className="flex flex-col items-end gap-1.5">
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={!next || !data.onPackage}
          onClick={() => next && data.onPackage?.(id, next.action)}
        >
          {next?.label ?? "等待状态"}
        </Button>
        {pkg?.total && pkg.received !== undefined ? (
          <Progress
            aria-label={`${PACKAGE_LABEL[id].title}下载进度`}
            className="w-40"
            value={Math.min(100, (100 * pkg.received) / pkg.total)}
          />
        ) : null}
      </div>
    </SettingsRow>
  )
}

function FeedbackLine({ feedback }: { feedback?: string | undefined }) {
  if (!feedback) return null
  return (
    <p role="status" className="break-words text-xs text-muted-foreground">
      {feedback}
    </p>
  )
}

/**
 * Tab 4「模型路由」: DSH-hosted conversation models on top, Werden's own vision slot below.
 * The host manages provider keys; the panel only reads the catalog and shows a way back.
 */
export function ModelRoutingSettings({
  data = {},
  onOpenCapabilities,
}: {
  data?: ModelSettingsData | undefined
  onOpenCapabilities?: (() => void) | undefined
}) {
  const models = data.models ?? []
  const prefs = data.prefs ?? {}
  const hostManaged = models.length > 0
  /** 未固定时（偏好里为空串）即使能解析出宿主模型名，也必须显示「跟随」。 */
  const followsHost = data.followsHostDefault ?? ((prefs.defaultModel ?? "") === "")
  const setPref = (patch: Partial<EnginePrefs>) => data.onPreferences?.(patch)
  return (
    <section data-slot="research-model-routing" className="flex flex-col gap-4">
      {data.feedback ? <FeedbackLine feedback={data.feedback} /> : null}
      {hostManaged ? (
        <Alert data-slot="model-host-boundary">
          <SparklesIcon aria-hidden />
          <AlertTitle>对话模型由 DSH 宿主统一管理</AlertTitle>
          <AlertDescription>
            模型目录与主提供方密钥归宿主所有，这里只选择科研工作台使用哪一个。
          </AlertDescription>
        </Alert>
      ) : (
        <Alert variant="destructive" data-slot="model-host-boundary">
          <AlertTriangleIcon aria-hidden />
          <AlertTitle>尚未检测到可用模型</AlertTitle>
          <AlertDescription>
            当前对话处于降级状态，请先在 DSH 宿主完成模型提供方配置。
            {data.onReturnToHost ? (
              <Button type="button" size="xs" variant="outline" className="ms-2" onClick={data.onReturnToHost}>
                返回 DSH 配置
              </Button>
            ) : null}
          </AlertDescription>
        </Alert>
      )}

      <div className="flex flex-col gap-2">
        <SectionLabel>对话与任务模型路由</SectionLabel>
        <SettingsCard>
          <SettingsRow
            label="默认对话模型"
            description={
              followsHost
                ? data.followHint
                  ? `跟随 DSH 宿主默认 · ${data.followHint}`
                  : "跟随 DSH 宿主默认，宿主换模型时自动跟上。"
                : "常规提问与小准总控使用的模型；选具体模型后不再跟随宿主。"
            }
          >
            <ModelPicker
              models={models}
              value={followsHost ? "" : prefs.defaultModel ?? ""}
              followHint={data.followHint}
              disabled={!data.onPreferences || !hostManaged}
              onSelect={(selectionKey) => setPref({ defaultModel: selectionKey })}
            />
          </SettingsRow>
          {data.onTestModel ? <SettingsRow label="验证默认模型" description="向当前默认模型发起一次短请求，可能消耗少量额度。">
            <Button type="button" size="xs" variant="outline" onClick={data.onTestModel}>发送模型测试请求</Button>
          </SettingsRow> : null}
          {data.reasoningEfforts && data.reasoningEfforts.length > 0 ? (
            <SettingsRow label="推理深度" description="需要更长的推演时提高档位，代价是耗时与费用。">
              <SegmentedSetting
                ariaLabel="推理深度"
                value={data.reasoningEffort ?? data.reasoningEfforts[0]?.id}
                options={data.reasoningEfforts.map((effort) => ({ id: effort.id, label: effort.name }))}
                disabled={!data.onReasoningEffort}
                onChange={(effort) => {
                  // 乐观回填与失败回滚都在宿主写入器里；这里只收口 Promise，避免未处理的 rejection。
                  void Promise.resolve(data.onReasoningEffort?.(effort)).catch(() => undefined)
                }}
              />
            </SettingsRow>
          ) : null}
          <SettingsRow
            label="深度推演与审计模型（暂未启用）"
            description="这些设置尚未接入任务执行路由。"
          >
            <ModelPicker
              models={models}
              value=""
              placeholder="暂不可配置"
              disabled
              onSelect={() => undefined}
            />
          </SettingsRow>
          <SettingsRow
            label="快速后台整理模型（暂未启用）"
            description="这些设置尚未接入任务执行路由。"
          >
            <ModelPicker
              models={models}
              value=""
              placeholder="暂不可配置"
              disabled
              onSelect={() => undefined}
            />
          </SettingsRow>
        </SettingsCard>
      </div>

      <div className="flex flex-col gap-2">
        <SectionLabel>图表多模态视觉精读</SectionLabel>
        <SettingsCard>
          <SettingsRow label="视觉精读模型" description="填写下方 OpenAI 兼容端点支持的模型 ID；不是 DSH 提供方选择。">
            <SavableField label="视觉服务模型 ID" value={prefs.visionModel ?? ""} placeholder="输入视觉端点支持的模型 ID" disabled={!data.onPreferences} onCommit={(id) => setPref({ visionModel: id })} />
          </SettingsRow>
          <CredentialRow name="visionApiKey" data={data} />
          {/*
            折叠触发器放进 `label` 槽：旧写法把触发器塞在右侧 `shrink-0` 控件槽里，命中盒越出卡片边缘，
            在真宿主里会被弹窗的居中容器抢走点击。`stacked` 让展开后的内容整宽向下排。
          */}
          <Collapsible>
            <SettingsRow
              stacked
              label={
                <CollapsibleTrigger asChild>
                  <Button type="button" size="xs" variant="ghost" data-slot="settings-collapsible-trigger" className="-ms-2">
                    高级连接配置
                    <ChevronDownIcon aria-hidden />
                  </Button>
                </CollapsibleTrigger>
              }
              description="仅在使用 OpenAI 兼容的自建视觉服务时需要填写。"
            >
              <CollapsibleContent>
                <div className="flex items-center gap-2">
                  <SavableField
                    label="视觉接口地址"
                    value={prefs.visionEndpoint ?? ""}
                    placeholder="https://…/v1"
                    inputType="url"
                    disabled={!data.onPreferences}
                    onCommit={(value) => setPref({ visionEndpoint: value })}
                  />
                </div>
              </CollapsibleContent>
            </SettingsRow>
          </Collapsible>
        </SettingsCard>
      </div>

      {data.knowledge ? <KnowledgeCard knowledge={data.knowledge} /> : null}

      {onOpenCapabilities ? (
        <Button type="button" size="sm" variant="ghost" className="w-fit" onClick={onOpenCapabilities}>
          前往智能体工作台配置默认起步智能体
        </Button>
      ) : null}
    </section>
  )
}

const nativeSelectClass =
  "h-8 max-w-56 rounded-md border border-input bg-background px-2 text-xs text-foreground"

export function DomainKnowledgeTradeoffs({ className }: { className?: string }) {
  return (
    <div className={className ?? "grid gap-3 text-xs @md:grid-cols-2"}>
      <div className="space-y-1">
        <p className="font-medium">开启的好处</p>
        <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground">
          {DOMAIN_KNOWLEDGE_TRADEOFFS.benefits.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </div>
      <div className="space-y-1">
        <p className="font-medium">代价与何时关闭</p>
        <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground">
          {DOMAIN_KNOWLEDGE_TRADEOFFS.costs.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </div>
    </div>
  )
}

const knowledgeModelKey = (value: Pick<KnowledgeModelSelection, "provider" | "model">) =>
  JSON.stringify([value.provider, value.model])

function KnowledgeModelRow({
  field,
  title,
  usage,
  follow,
  knowledge,
}: {
  field: "knowledgeStrongModel" | "knowledgeWeakModel"
  title: string
  usage: string
  follow: string
  knowledge: KnowledgeSettingsData
}) {
  const selection =
    field === "knowledgeStrongModel" ? knowledge.strongModel : knowledge.weakModel
  const options = knowledge.models ?? []
  const current = selection
    ? options.find((option) => knowledgeModelKey(option) === knowledgeModelKey(selection))
    : undefined
  const editable = !!knowledge.onChange && selection !== undefined
  const save = (next: KnowledgeModelSelection | null) =>
    knowledge.onChange?.({ [field]: next } as KnowledgeSettingsPatch)
  return (
    <SettingsRow label={title} description={usage}>
      <div className="flex flex-wrap items-center justify-end gap-2">
        {selection ? (
          <ModelProviderMark providerId={selection.provider} size={14} decorative />
        ) : null}
        <select
          className={nativeSelectClass}
          aria-label={title}
          disabled={!editable || (!options.length && !selection)}
          value={selection ? knowledgeModelKey(selection) : ""}
          onChange={(event) => {
            const picked = options.find(
              (option) => knowledgeModelKey(option) === event.target.value,
            )
            save(picked ? { provider: picked.provider, model: picked.model } : null)
          }}
        >
          <option value="">{selection === undefined ? "状态未知" : follow}</option>
          {selection && !current ? (
            <option value={knowledgeModelKey(selection)}>
              {selection.provider} · {selection.model}（不在当前目录）
            </option>
          ) : null}
          {options.map((option) => (
            <option key={option.id} value={knowledgeModelKey(option)}>
              {option.label}
            </option>
          ))}
        </select>
        {selection && current?.efforts?.length ? (
          <select
            className={nativeSelectClass}
            aria-label={`${title}推理等级`}
            disabled={!editable}
            value={selection.reasoningEffort ?? ""}
            onChange={(event) =>
              save({
                provider: selection.provider,
                model: selection.model,
                ...(event.target.value
                  ? { reasoningEffort: event.target.value }
                  : {}),
              })
            }
          >
            <option value="">模型默认</option>
            {current.efforts.map((effort) => (
              <option key={effort.id} value={effort.id}>
                {effort.label}
              </option>
            ))}
          </select>
        ) : null}
      </div>
    </SettingsRow>
  )
}

function KnowledgeCard({ knowledge }: { knowledge: KnowledgeSettingsData }) {
  const switches = [
    ["domainKnowledgeAutoExtract", "autoExtract", "入库后自动抽取领域知识"],
    ["domainKnowledgeDefaultInChat", "defaultInChat", "新会话默认带入领域知识"],
  ] as const
  return (
    <section className="flex flex-col gap-2" data-slot="domain-knowledge-settings">
      <SectionLabel>领域知识与强弱模型</SectionLabel>
      <SettingsCard>
        {knowledge.reason ? (
          <p role="status" className="py-2 pe-5 break-words text-xs text-muted-foreground">
            {knowledge.reason}
          </p>
        ) : null}
        {switches.map(([field, key, label]) => (
          <SettingsRow key={field} label={label}>
            {knowledge[key] === undefined ? (
              <span className="text-xs text-muted-foreground">状态未知</span>
            ) : (
              <Switch
                aria-label={label}
                checked={knowledge[key]}
                disabled={!knowledge.onChange}
                onCheckedChange={(value) =>
                  knowledge.onChange?.({ [field]: value })
                }
              />
            )}
          </SettingsRow>
        ))}
        <SettingsRow
          label={
            <span className="tabular-nums">
              待抽取论文 {knowledge.pendingPapers ?? "—"} 篇
            </span>
          }
          description="已入库但尚未抽取或抽取降级的论文可以随时补抽。"
        >
          {knowledge.onRequeue ? (
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={knowledge.pendingPapers === 0}
              onClick={knowledge.onRequeue}
            >
              补抽历史论文
            </Button>
          ) : null}
        </SettingsRow>
        <KnowledgeModelRow
          field="knowledgeStrongModel"
          title="强模型"
          usage="课题脉络归纳、洞察蒸馏与跨篇矛盾分析。"
          follow="跟随宿主默认"
          knowledge={knowledge}
        />
        <KnowledgeModelRow
          field="knowledgeWeakModel"
          title="弱模型"
          usage="逐篇抽取贡献卡，快速判断证据是支持还是反驳。"
          follow="跟随宿主（自动最低推理档）"
          knowledge={knowledge}
        />
        <details className="py-2.5 pe-5">
          <summary className="cursor-pointer text-xs font-medium">
            启用领域知识的利弊
          </summary>
          <DomainKnowledgeTradeoffs className="mt-2 grid gap-3 text-xs @md:grid-cols-2" />
        </details>
      </SettingsCard>
    </section>
  )
}

/** Backward-compatible entry point for callers rendering model routing & knowledge controls directly. */
export function ModelSettings({
  data = {},
  onOpenCapabilities,
}: {
  data?: ModelSettingsData | undefined
  onOpenCapabilities?: (() => void) | undefined
}) {
  return (
    <ModelRoutingSettings
      data={data}
      onOpenCapabilities={onOpenCapabilities}
    />
  )
}

/** Tab 5「文献解析与检索」: the PDF → anchor pipeline and the retrieval tier ladder. */
export function EngineSettings({
  data = {},
  preferences,
  onPreferencesChange,
}: {
  data?: ModelSettingsData | undefined
  preferences?: ResearchPreferences | undefined
  onPreferencesChange?: ((patch: Partial<ResearchPreferences>) => void) | undefined
}) {
  const prefs = data.prefs ?? {}
  const sources = data.sources ?? DEFAULT_SOURCES
  const setPref = (patch: Partial<EnginePrefs>) => data.onPreferences?.(patch)
  const command = (cmd: EngineCommand, label: string, icon: LucideIcon) => {
    const Icon = icon
    return (
      <Button
        type="button"
        size="xs"
        variant="outline"
        disabled={!data.onCommand}
        onClick={() => data.onCommand?.(cmd)}
      >
        <Icon aria-hidden />
        {label}
      </Button>
    )
  }
  return (
    <section data-slot="research-engine-settings" className="flex flex-col gap-4">
      {data.feedback ? <FeedbackLine feedback={data.feedback} /> : null}

      <div className="flex flex-col gap-2">
        <SectionLabel>文献版面解析（MinerU）</SectionLabel>
        <SettingsCard>
          <SettingsRow
            label="解析通道"
            description="文献解析固定使用 MinerU 云端（需配置 MinerU API Key）；解析结果与降级原因见素材库入库队列。"
          >
            <Badge variant="outline">MinerU 云端</Badge>
          </SettingsRow>
          <SettingsRow
            label="后台入库自动整理"
            description="新导入的 PDF 自动完成版面解析、图表拆解与原句入库。"
          >
            <Switch
              aria-label="后台入库自动整理"
              checked={prefs.autoIngest ?? false}
              disabled={!data.onPreferences}
              onCheckedChange={(value) => setPref({ autoIngest: value })}
            />
          </SettingsRow>
          <CredentialRow name="mineruApiKey" data={data} />
          {data.onTestMineru ? <SettingsRow label="验证云端解析" description="仅发送内置单页测试 PDF，不发送研究资料；会消耗一次解析额度。">
            <Button type="button" size="xs" variant="outline" onClick={data.onTestMineru}>解析测试 PDF</Button>
          </SettingsRow> : null}
          <Collapsible>
            <SettingsRow
              stacked
              label={
                <CollapsibleTrigger asChild>
                  <Button type="button" size="xs" variant="ghost" data-slot="settings-collapsible-trigger" className="-ms-2">
                    高级配置
                    <ChevronDownIcon aria-hidden />
                  </Button>
                </CollapsibleTrigger>
              }
              description="只有自建部署时才需要覆盖 Python 解释器路径。"
            >
              <CollapsibleContent>
                <div className="flex flex-col gap-2">
                  <SavableField
                    label="Python OCR 解释器"
                    value={prefs.pythonCommand ?? ""}
                    placeholder="/usr/bin/python3"
                    icon={TerminalIcon}
                    disabled={!data.onPreferences}
                    onCommit={(value) => setPref({ pythonCommand: value })}
                  />
                </div>
              </CollapsibleContent>
            </SettingsRow>
          </Collapsible>
          <p className="py-2 pe-5 text-xs/relaxed text-muted-foreground">
            主通道是 MinerU 云端。缺凭据、401、429、超时或云端不可用时，降级为 PDF.js 纯文本
            （pdfjs-basic · quality=text-only · 精度 page），作业进入 degraded 而不是 failed，
            稳定原因为 MINERU_NOT_CONFIGURED / MINERU_AUTH / MINERU_QUOTA / MINERU_TIMEOUT。
          </p>
        </SettingsCard>
      </div>

      <div className="flex flex-col gap-2">
        <SectionLabel>本地多模态语义检索（DigUp）</SectionLabel>
        <SettingsCard>
          <SettingsRow
            label={
              <span className="flex flex-wrap items-center gap-2">
                运行层级
                <Badge variant="outline">{data.runtime ?? "引擎状态未知"}</Badge>
              </span>
            }
            description={data.hardware ? `硬件测速：${data.hardware}` : "硬件尚未测速"}
          >
            <div className="flex items-center gap-1.5">
              {command("speed", "测速校准", RefreshCwIcon)}
              {command("reindex", "重建索引", LayersIcon)}
            </div>
          </SettingsRow>
          <p className="py-2 pe-5 text-xs text-muted-foreground">请在「本地工具与运行时」验证 DigUp 可执行文件。权重就绪不代表 worker 可用。</p>
          <SettingsRow
            stacked
            label="检索层级阶梯"
            description="R0 关键词（保底）→ R1 文本语义 → R2 图文多模态。"
          >
            <div className="flex flex-wrap items-center gap-2 pt-1">
              {(
                [
                  ["R0", "关键词"],
                  ["R1", "文本语义"],
                  ["R2", "图文多模态"],
                ] as const
              ).map(([tier, label]) => {
                const active = (data.runtime ?? "").includes(tier)
                return (
                  <span
                    key={tier}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs",
                      active
                        ? "bg-primary/12 font-medium text-primary"
                        : "bg-background text-muted-foreground"
                    )}
                  >
                    <span
                      aria-hidden
                      className={cn(
                        "size-1.5 rounded-full",
                        active ? "bg-primary" : "bg-muted-foreground/40"
                      )}
                    />
                    {tier} · {label}
                  </span>
                )
              })}
            </div>
          </SettingsRow>
          <SettingsRow label="模型下载源" description="镜像源通常在国内网络下更快。">
            <SegmentedSetting
              ariaLabel="模型下载源"
              value={prefs.digupDownloadSource}
              disabled={!data.onPreferences}
              options={[
                { id: "hf-mirror", label: "HF-Mirror" },
                { id: "huggingface", label: "Hugging Face" },
                { id: "local", label: "本地目录" },
              ]}
              onChange={(source) => setPref({ digupDownloadSource: source })}
            />
          </SettingsRow>
          <PackageDownloadRow id="text" data={data} />
          <PackageDownloadRow id="vision" data={data} />
          <SettingsRow
            label="索引统计"
            description={data.directory ? `模型目录：${data.directory}` : "模型目录由宿主解析"}
          >
            <span className="text-xs tabular-nums text-muted-foreground">
              已索引 {data.indexedFigures ?? "—"} 张图表 / {data.indexedTexts ?? "—"} 段正文
            </span>
          </SettingsRow>
        </SettingsCard>
      </div>

      <div className="flex flex-col gap-2">
        <SectionLabel>外部学术检索源</SectionLabel>
        <SettingsCard>
          <div className="flex flex-wrap gap-2 py-3 pe-5">
            {sources.map((source) => (
              <span
                key={source.id}
                title={source.hint}
                className="inline-flex items-center gap-1.5 rounded-full border border-border/80 bg-background px-2.5 py-1 text-xs text-foreground"
              >
                <StatusDot status={source.status} />
                {source.name}
              </span>
            ))}
          </div>
          <SettingsRow
            label="礼貌池联系邮箱"
            description="填写科研邮箱可为 OpenAlex / Crossref 争取更高的免费并发额度。"
          >
            <SavableField
              label="礼貌池联系邮箱"
              icon={MailIcon}
              value={prefs.scholarMailto ?? ""}
              placeholder="you@university.edu"
              inputType="email"
              disabled={!data.onPreferences}
              onCommit={(value) => setPref({ scholarMailto: value })}
            />
          </SettingsRow>
          <SettingsRow label="单源默认检索上限" description="一次检索每个数据源最多取回多少条题录。">
            <Select
              value={String(prefs.maxSearchResults ?? 20)}
              disabled={!data.onPreferences}
              onValueChange={(value) => setPref({ maxSearchResults: Number(value) })}
            >
              <SelectTrigger size="sm" className="w-24" aria-label="单源默认检索上限">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {[10, 20, 50].map((value) => (
                  <SelectItem key={value} value={String(value)}>
                    {value} 条
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </SettingsRow>
          <p className="py-2 pe-5 text-xs/relaxed text-muted-foreground">
            五个源均为内置免费源；宿主尚未提供联网探测时，状态点保持未确认，不假装已连通。
          </p>
        </SettingsCard>
      </div>

      {data.degraded ? (
        <Alert data-slot="engine-degraded">
          <CloudIcon aria-hidden />
          <AlertTitle>部分引擎处于降级状态</AlertTitle>
          <AlertDescription>
            检索会更偏向关键词匹配；解析会降级为 PDF.js 纯文本，降级原因写入入库队列。
          </AlertDescription>
        </Alert>
      ) : null}
      <ServiceAccordionCard
        icon={GlobeIcon}
        title="云端解析隐私提示"
        summary="云端解析会把 PDF 发送到 MinerU，请确认手稿与数据已获授权"
        status="ready"
      >
        <p>
          解析会把 PDF 发送到你配置的 MinerU 云端服务，这是当前唯一的解析通道。
          未发表手稿、受限数据或第三方版权材料，请在获得授权后再导入。
        </p>
        <p className="flex items-center gap-1.5">
          <DatabaseIcon aria-hidden className="size-3.5" />
          数据仍只落在本机科研数据仓，云端服务不保留副本由你与服务方约定。
        </p>
      </ServiceAccordionCard>
      {!data.onPreferences && preferences === undefined && onPreferencesChange === undefined ? (
        <p className="text-xs text-muted-foreground">当前宿主未提供引擎写入接口，以上控件只读。</p>
      ) : null}
    </section>
  )
}
