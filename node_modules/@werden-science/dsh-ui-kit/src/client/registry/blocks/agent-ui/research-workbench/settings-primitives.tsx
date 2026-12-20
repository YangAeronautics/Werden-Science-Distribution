"use client"

import * as React from "react"
import {
  CheckIcon,
  ChevronDownIcon,
  CopyIcon,
  type LucideIcon,
} from "lucide-react"

import { cn } from "../../../lib/utils.ts"
import { Button } from "../../../ui/button.tsx"
import { Collapsible, CollapsibleContent } from "../../../ui/collapsible.tsx"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "../../../ui/input-group.tsx"
import {
  SegmentedControl,
  SegmentedControlItem,
} from "../../../ui/segmented-control.tsx"
import type { Readiness } from "./research-types.ts"

/**
 * Settings primitives shared by every tab. They follow Agent-UI's inset-divider grammar
 * (`bg-muted` card + indented dividers + grid rhythm) without pulling the preview site's
 * template-copy context into the host. Spacing utilities read the density-scaled `--spacing`
 * token, so `compact / default / comfortable` still retunes every inset live.
 */

export function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="ps-1 text-xs font-medium text-muted-foreground">
      {children}
    </p>
  )
}

export function SettingsCard({
  children,
  className,
}: {
  children: React.ReactNode
  className?: string
}) {
  return (
    <div
      data-slot="settings-card"
      className={cn(
        "flex w-full flex-col rounded-xl border border-border/75 bg-card ps-4",
        className
      )}
    >
      {children}
    </div>
  )
}

export function SettingsRow({
  label,
  description,
  children,
  stacked = false,
}: {
  label: React.ReactNode
  description?: React.ReactNode
  children?: React.ReactNode
  /** 长文本或整宽输入时把控件折到下一行，避免右侧被挤成一条缝。 */
  stacked?: boolean
}) {
  return (
    <div
      data-slot="settings-row"
      className={cn(
        "flex gap-4 border-b border-border/60 py-3 pe-4 last:border-b-0",
        stacked ? "flex-col" : "min-h-12 flex-wrap items-center justify-between"
      )}
    >
      <div className="min-w-0">
        <p className="text-sm text-foreground">{label}</p>
        {description ? (
          <p className="mt-0.5 text-xs/relaxed text-muted-foreground">{description}</p>
        ) : null}
      </div>
      {children === undefined ? null : (
        <div className={cn("min-w-0", stacked ? "w-full" : "shrink-0")}>{children}</div>
      )}
    </div>
  )
}

export function StatusDot({ status, className }: { status: Readiness; className?: string }) {
  return (
    <span
      aria-hidden
      data-status={status}
      className={cn(
        "size-1.5 shrink-0 rounded-full",
        status === "ready" ? "bg-success" : status === "failed" ? "bg-destructive" : "bg-warning",
        className
      )}
    />
  )
}

export function ReadinessBadge({ status }: { status: Readiness }) {
  if (status === "ready") {
    return (
      <span className="inline-flex h-5 items-center gap-1.5 rounded-full bg-secondary px-2 text-xs text-foreground">
        <StatusDot status="ready" />
        已就绪
      </span>
    )
  }
  if (status === "missing") {
    return (
      <span className="inline-flex h-5 items-center gap-1.5 rounded-full border border-warning/40 bg-warning/8 px-2 text-xs text-warning">
        <StatusDot status="missing" />
        降级运行
      </span>
    )
  }
  return (
    <span className="inline-flex h-5 items-center gap-1.5 rounded-full border border-destructive/40 bg-destructive/8 px-2 text-xs text-destructive">
      <StatusDot status="failed" />
      异常
    </span>
  )
}

export function SegmentedSetting<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
  disabled = false,
}: {
  value: T | undefined
  options: ReadonlyArray<{ id: T; label: string }>
  onChange: (next: T) => void
  ariaLabel: string
  disabled?: boolean
}) {
  return (
    <span
      className={cn(
        "inline-flex w-fit rounded-lg bg-background p-0.5",
        disabled && "pointer-events-none opacity-60"
      )}
    >
      <SegmentedControl
        aria-label={ariaLabel}
        aria-disabled={disabled || undefined}
        selectedKeys={value === undefined ? [] : [value]}
        onSelectionChange={(keys) => {
          const next = [...keys][0]
          const match = options.find((option) => option.id === next)
          if (match) onChange(match.id)
        }}
      >
        {options.map((option) => (
          <SegmentedControlItem key={option.id} id={option.id}>
            {option.label}
          </SegmentedControlItem>
        ))}
      </SegmentedControl>
    </span>
  )
}

/**
 * Short free text that saves on Enter / blur, mirroring Agent-UI's `SavableField`
 * (机构名称、礼貌池邮箱、自定义 CLI 路径).
 */
export function SavableField({
  label,
  value,
  placeholder,
  icon: Icon,
  disabled = false,
  inputType = "text",
  onCommit,
}: {
  label: string
  value: string
  placeholder?: string
  icon?: LucideIcon
  disabled?: boolean
  inputType?: "text" | "email" | "url"
  onCommit: (next: string) => void
}) {
  const [draft, setDraft] = React.useState(value)
  /** Last value this field adopted from the host; a change means the host has new truth. */
  const adopted = React.useRef(value)
  React.useEffect(() => {
    if (adopted.current === value) return
    // Do not throw away an edit that has not been handed over yet: a background refresh of
    // the surrounding settings page used to reset the input mid-typing (and, worse, reset
    // the "already saved" marker so the emptied field could never be committed again).
    const edited = draft.trim() !== adopted.current.trim()
    adopted.current = value
    if (!edited) setDraft(value)
  }, [value, draft])
  const commit = () => {
    const next = draft.trim()
    // Compare with the host's current value instead of a local "sent" marker: if the write
    // fails the field stays dirty, so Enter / blur retries instead of silently doing nothing.
    if (next === value.trim()) return
    onCommit(next)
  }
  return (
    <InputGroup className={cn("h-8 w-full max-w-80 bg-background", disabled && "opacity-60")}>
      {Icon ? (
        <InputGroupAddon>
          <Icon aria-hidden />
        </InputGroupAddon>
      ) : null}
      <InputGroupInput
        aria-label={label}
        type={inputType}
        value={draft}
        placeholder={placeholder}
        disabled={disabled}
        className="text-sm"
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault()
            commit()
            event.currentTarget.blur()
          }
        }}
        onBlur={commit}
      />
      {draft.trim() !== value.trim() && !disabled ? (
        <InputGroupAddon align="inline-end">
          <CheckIcon aria-hidden className="text-success" />
        </InputGroupAddon>
      ) : null}
    </InputGroup>
  )
}

/** Read-only path/identifier chip with a copy affordance; never a dead static string. */
export function PathCopyChip({
  value,
  label,
  onCopyResult,
}: {
  value: string
  label: string
  /** Reports the clipboard outcome so the surrounding page can show an aria-live message. */
  onCopyResult?: ((copied: boolean) => void) | undefined
}) {
  const [copyFeedback, setCopyFeedback] = React.useState<"copied" | "unavailable" | null>(null)
  React.useEffect(() => {
    if (!copyFeedback) return
    const timer = window.setTimeout(() => setCopyFeedback(null), 1400)
    return () => window.clearTimeout(timer)
  }, [copyFeedback])
  async function copy() {
    const clipboard = typeof navigator === "undefined" ? undefined : navigator.clipboard
    if (!clipboard?.writeText) {
      setCopyFeedback("unavailable")
      onCopyResult?.(false)
      return
    }
    try {
      await clipboard.writeText(value)
      setCopyFeedback("copied")
      onCopyResult?.(true)
    } catch {
      setCopyFeedback("unavailable")
      onCopyResult?.(false)
    }
  }
  return (
    <span className="inline-flex max-w-full items-center gap-1 rounded-lg border border-border/80 bg-background py-1 ps-2.5 pe-1">
      <code className="min-w-0 truncate font-mono text-xs text-foreground">{value}</code>
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label={`复制${label}`}
        title={copyFeedback === "unavailable" ? "无法写入剪贴板，请手动复制" : `复制${label}`}
        onClick={() => void copy()}
      >
        {copyFeedback === "copied" ? <CheckIcon aria-hidden className="text-success" /> : <CopyIcon aria-hidden />}
      </Button>
      <span role="status" className="sr-only">
        {copyFeedback === "copied" ? `已复制${label}` : null}
        {copyFeedback === "unavailable" ? "无法写入剪贴板，请手动复制" : null}
      </span>
    </span>
  )
}

/**
 * Collapsible service row: one line of state when closed, full version/paths/repair
 * inside. Used for the environment self-check and the external source list.
 */
export function ServiceAccordionCard({
  icon: Icon,
  title,
  summary,
  status,
  children,
  action,
  defaultOpen = false,
}: {
  icon?: LucideIcon
  title: string
  summary: string
  status: Readiness
  children?: React.ReactNode
  action?: React.ReactNode
  defaultOpen?: boolean
}) {
  const [open, setOpen] = React.useState(defaultOpen)
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <div
        data-slot="service-accordion-card"
        className="rounded-xl border border-border/75 bg-card px-3.5"
      >
        <div className="flex items-center gap-3 py-3">
          <button
            type="button"
            className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            aria-expanded={open}
            onClick={() => setOpen((current) => !current)}
          >
            <span
              aria-hidden
              className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-background text-muted-foreground"
            >
              {Icon ? <Icon className="size-4" /> : null}
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-2 text-sm text-foreground">
                <span className="truncate">{title}</span>
                <StatusDot status={status} />
              </span>
              <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                {summary}
              </span>
            </span>
            <ChevronDownIcon
              aria-hidden
              className={cn(
                "size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none",
                open && "rotate-180"
              )}
            />
          </button>
          {action}
        </div>
        {children ? (
          <CollapsibleContent>
            <div className="flex flex-col gap-1.5 border-t border-border/80 py-3 pe-1 text-xs/relaxed text-muted-foreground">
              {children}
            </div>
          </CollapsibleContent>
        ) : null}
      </div>
    </Collapsible>
  )
}
