"use client"

import * as React from "react"
import { cva } from "class-variance-authority"
import { CheckIcon } from "lucide-react"

import { cn } from "../lib/utils.ts"
import { Button } from "./button.tsx"
import { Switch } from "./switch.tsx"

const STEPS = ["登录", "权限", "智能体"] as const

const AGENTS = [
  { id: "atlas", name: "Atlas", detail: "总控" },
  { id: "nova", name: "Nova", detail: "研究" },
  { id: "quinn", name: "Quinn", detail: "撰写" },
]

const panelVariants = cva("flex w-full min-w-0 flex-col rounded-2xl border bg-card text-card-foreground", {
  variants: {
    variant: {
      default: "max-w-md gap-4 p-5 shadow-lg",
      embedded: "max-w-xl gap-5 p-4 shadow-sm @lg:gap-6 @lg:p-7",
    },
    animate: { true: "motion-safe:animate-in motion-safe:fade-in motion-safe:duration-200" },
  },
  defaultVariants: { variant: "default", animate: false },
})

/** The same non-modal panel can host a connection walkthrough or an embedded setup flow. */
export function ConnectAppPanel({
  steps, step, heading, description, eyebrow, children, footer, className, ref, variant, animate, progressExtra, stickyActions,
}: {
  variant?: "default" | "embedded"
  stickyActions?: boolean
  animate?: boolean
  steps: readonly string[]
  step: number
  heading: React.ReactNode
  description: React.ReactNode
  eyebrow?: React.ReactNode
  progressExtra?: React.ReactNode
  children: React.ReactNode
  footer: React.ReactNode
  className?: string
  ref?: React.Ref<HTMLDivElement>
}) {
  const titleId = React.useId()
  const bodyId = React.useId()
  const current = Math.max(0, Math.min(step, steps.length - 1))
  return (
    <div
      ref={ref}
      data-slot="connect-app-panel"
      role="dialog"
      aria-labelledby={titleId}
      aria-describedby={bodyId}
      className={cn(panelVariants({ variant, animate }), className)}
    >
      {steps.length > 0 ? (
        <div data-slot="connect-app-progress" className="flex min-w-0 items-center justify-between gap-3">
          <p aria-live="polite" aria-atomic="true" className="min-w-0 truncate text-xs text-muted-foreground tabular-nums">
            {current + 1} / {steps.length}　{steps[current]}
          </p>
          {progressExtra ?? <div aria-hidden className="flex w-2/5 min-w-0 justify-end gap-1">
            {steps.map((label, index) => (
              <span key={label} className={cn("h-1 min-w-0 max-w-8 flex-1 rounded-full motion-safe:transition-colors", index <= current ? "bg-primary" : "bg-muted")} />
            ))}
          </div>}
        </div>
      ) : null}
      <div className="min-w-0 space-y-1 break-words">
        {eyebrow}
        <h2 id={titleId} tabIndex={-1} className={cn("font-semibold tracking-tight outline-none", variant === "embedded" ? "text-2xl" : "text-lg")}>{heading}</h2>
        <p id={bodyId} className="text-sm text-muted-foreground">{description}</p>
      </div>
      {children}
      <div data-slot="connect-app-actions" className={cn(
        "flex flex-wrap items-center justify-between gap-2",
        stickyActions && "sticky bottom-0 z-10 -mx-2 -mb-3 border-t bg-card px-2 py-3"
      )}>
        {footer}
      </div>
    </div>
  )
}

export interface ConnectAppDialogProps {
  appName?: string
  blurb?: string
  className?: string
  variant?: "default" | "embedded"
}

export function ConnectAppDialog({
  appName = "Ledger",
  blurb = "把收款和逾期账单同步进工作台。",
  className,
  variant = "default",
}: ConnectAppDialogProps) {
  const [open, setOpen] = React.useState(true)
  const [step, setStep] = React.useState(0)
  const [account, setAccount] = React.useState("mina@harbor.studio")
  const [history, setHistory] = React.useState(true)
  const [write, setWrite] = React.useState(false)
  const [allowed, setAllowed] = React.useState<string[]>(["atlas", "quinn"])
  const [connected, setConnected] = React.useState(false)

  function reset() {
    setStep(0)
    setConnected(false)
    setOpen(true)
  }

  return (
    <div
      data-slot="connect-app-dialog"
      className={cn(
        "relative flex min-h-[480px] w-full items-center justify-center overflow-hidden rounded-2xl border bg-muted/30 p-4",
        className
      )}
    >
      {open ? (
        <ConnectAppPanel
          variant={variant}
          steps={STEPS}
          step={step}
          heading={`连接 ${appName}`}
          description={blurb}
          footer={
            <>
              <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>取消</Button>
              {step < STEPS.length - 1 ? (
                <Button type="button" size="sm" onClick={() => setStep((value) => value + 1)}>继续</Button>
              ) : (
                <Button type="button" size="sm" onClick={() => setConnected(true)}>完成连接</Button>
              )}
            </>
          }
        >
          {step === 0 ? (
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-muted-foreground">用哪个账号登录</span>
              <input
                value={account}
                onChange={(event) => setAccount(event.target.value)}
                className="h-9 rounded-md border bg-background px-3 outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </label>
          ) : null}

          {step === 1 ? (
            <div className="flex flex-col gap-3">
              <ConnectAppSwitchRow
                title="导入最近 90 天"
                body="把历史账单带进工作台。"
                checked={history}
                onChange={setHistory}
              />
              <ConnectAppSwitchRow
                title="允许写回"
                body="智能体可以在对方系统里建记录。"
                checked={write}
                onChange={setWrite}
              />
            </div>
          ) : null}

          {step === 2 ? (
            <ul className="flex flex-col gap-2">
              {AGENTS.map((agent) => {
                const on = allowed.includes(agent.id)
                return (
                  <li key={agent.id}>
                    <button
                      type="button"
                      aria-pressed={on}
                      onClick={() =>
                        setAllowed((prev) =>
                          on ? prev.filter((id) => id !== agent.id) : [...prev, agent.id]
                        )
                      }
                      className={cn(
                        "flex w-full items-center justify-between rounded-xl border px-3 py-2 text-left",
                        on && "border-ring bg-accent"
                      )}
                    >
                      <span>
                        <span className="block text-sm font-medium">{agent.name}</span>
                        <span className="block text-xs text-muted-foreground">{agent.detail}</span>
                      </span>
                      {on ? <CheckIcon className="size-4" /> : null}
                    </button>
                  </li>
                )
              })}
            </ul>
          ) : null}

          {connected ? (
            <p className="text-sm text-success">{appName} 已连接，{allowed.length} 个智能体可以使用。</p>
          ) : null}
        </ConnectAppPanel>
      ) : (
        <Button onClick={reset}>再次连接 {appName}</Button>
      )}
    </div>
  )
}

export function ConnectAppSwitchRow({
  title,
  body,
  checked,
  disabled,
  onChange,
}: {
  title: string
  body: string
  checked: boolean
  disabled?: boolean
  onChange: (value: boolean) => void
}) {
  const detailId = React.useId()
  const switchId = React.useId()
  return (
    <div data-slot="connect-app-switch-row" className="flex min-w-0 items-center justify-between gap-3 rounded-xl border px-3 py-2">
      <div className="min-w-0 break-words">
        <label htmlFor={switchId} className="block cursor-pointer text-sm font-medium">{title}</label>
        <p id={detailId} className="text-xs text-muted-foreground">{body}</p>
      </div>
      <Switch id={switchId} checked={checked} disabled={disabled} onCheckedChange={onChange} aria-label={title} aria-describedby={detailId} />
    </div>
  )
}
