"use client"

import * as React from "react"
import { CheckIcon } from "lucide-react"

import { cn } from "../lib/utils.ts"

export type StepStatus = "wait" | "process" | "finish" | "error"
export type StepType = "default" | "dot"
export type StepVariant = "filled" | "outlined"
export type StepOrientation = "horizontal" | "vertical"

export interface StepItem {
  title?: React.ReactNode
  content?: React.ReactNode
  description?: React.ReactNode
  subTitle?: React.ReactNode
  icon?: React.ReactNode
  disabled?: boolean
  status?: StepStatus
}

function resolveStatus(index: number, current: number, status?: StepStatus): StepStatus {
  if (status) return status
  if (index < current) return "finish"
  if (index === current) return "process"
  return "wait"
}

function railClass(status: StepStatus) {
  switch (status) {
    case "finish":
      return "bg-primary"
    case "process":
    case "wait":
      return "bg-border"
    case "error":
      return "bg-destructive"
    default: {
      const unreachable: never = status
      return unreachable
    }
  }
}

function Dot({
  status,
  variant,
}: {
  status: StepStatus
  variant: StepVariant
}) {
  const current = status === "process"
  return (
    <span
      aria-hidden="true"
      className={cn(
        "block rounded-full",
        current ? "size-2.5" : "size-2",
        variant === "outlined" && "border-2 bg-background",
        variant === "outlined" && status === "wait" && "border-border",
        variant === "outlined" && (status === "process" || status === "finish") && "border-primary",
        variant === "outlined" && status === "error" && "border-destructive",
        variant === "filled" && status === "wait" && "bg-border",
        variant === "filled" && (status === "process" || status === "finish") && "bg-primary",
        variant === "filled" && status === "error" && "bg-destructive"
      )}
    />
  )
}

function NumberMark({
  index,
  status,
  variant,
  icon,
}: {
  index: number
  status: StepStatus
  variant: StepVariant
  icon?: React.ReactNode
}) {
  const done = status === "finish"
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-8 items-center justify-center rounded-full text-sm tabular-nums",
        variant === "outlined" && "border-2 bg-background",
        variant === "filled" && status === "wait" && "border border-border bg-background text-muted-foreground",
        variant === "outlined" && status === "wait" && "border-border text-muted-foreground",
        (status === "process" || status === "finish") &&
          variant === "outlined" &&
          "border-primary text-primary",
        (status === "process" || status === "finish") &&
          variant === "filled" &&
          "bg-primary text-primary-foreground",
        status === "error" && variant === "outlined" && "border-destructive text-destructive",
        status === "error" && variant === "filled" && "bg-destructive text-destructive-foreground"
      )}
    >
      {icon ?? (done ? <CheckIcon className="size-4" /> : index + 1)}
    </span>
  )
}

export function Steps({
  items,
  current = 0,
  type = "default",
  variant = "filled",
  orientation = "horizontal",
  onChange,
  className,
  ref,
}: {
  items: StepItem[]
  current?: number
  type?: StepType
  variant?: StepVariant
  orientation?: StepOrientation
  onChange?: (current: number) => void
  className?: string
  ref?: React.Ref<HTMLOListElement>
}) {
  const vertical = orientation === "vertical"

  return (
    <ol
      ref={ref}
      data-slot="steps"
      data-type={type}
      data-variant={variant}
      data-orientation={orientation}
      className={cn(
        "m-0 flex w-full min-w-0 list-none p-0",
        vertical ? "flex-col" : "flex-row",
        className
      )}
    >
      {items.map((item, index) => {
        const status = resolveStatus(index, current, item.status)
        const last = index === items.length - 1
        const description = item.content ?? item.description
        const label = typeof item.title === "string" ? item.title : `第 ${index + 1} 步`
        return (
          <li
            key={`${index}-${label}`}
            data-status={status}
            className={cn("relative min-w-0", vertical ? "flex gap-3 pb-5 last:pb-0" : "flex flex-1 flex-col items-center")}
          >
            {vertical && !last && (
              <span
                aria-hidden="true"
                className={cn(
                  "absolute bottom-0 w-px",
                  type === "dot" ? "top-3 left-3" : "top-8 left-4",
                  railClass(index < current ? "finish" : "wait")
                )}
              />
            )}
            <div className={cn("relative flex justify-center", vertical ? (type === "dot" ? "w-6" : "w-8") : "w-full")}>
              {!vertical && !last && (
                <span
                  aria-hidden="true"
                  className={cn(
                    "absolute top-1/2 left-1/2 h-px w-full -translate-y-1/2",
                    railClass(index < current ? "finish" : "wait")
                  )}
                />
              )}
              <button
                type="button"
                className={cn(
                  "relative z-10 flex items-center justify-center rounded-full outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed",
                  type === "dot" && "size-6"
                )}
                aria-label={label}
                aria-current={status === "process" ? "step" : undefined}
                disabled={item.disabled}
                onClick={() => {
                  if (!item.disabled) onChange?.(index)
                }}
              >
                {type === "dot" ? (
                  <Dot status={status} variant={variant} />
                ) : (
                  <NumberMark index={index} status={status} variant={variant} icon={item.icon} />
                )}
              </button>
            </div>
            <div className={cn("min-w-0", vertical ? "pt-0.5" : "mt-2 px-1 text-center")}>
              <div
                className={cn(
                  "text-sm leading-snug",
                  status === "wait" ? "text-muted-foreground" : "text-foreground",
                  status === "process" && "font-medium",
                  status === "error" && "text-destructive"
                )}
              >
                {item.title}
                {item.subTitle && (
                  <span className="ml-1 text-xs font-normal text-muted-foreground">{item.subTitle}</span>
                )}
              </div>
              {description && <div className="mt-0.5 text-xs text-muted-foreground">{description}</div>}
            </div>
          </li>
        )
      })}
    </ol>
  )
}
