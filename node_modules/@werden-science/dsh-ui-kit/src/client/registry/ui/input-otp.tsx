"use client"

import * as React from "react"

import { cn } from "../lib/utils.ts"

/**
 * One-time-code field: N boxes that behave as one value.
 * Typing, Backspace, arrows, paste and OS autofill all write into the same code.
 */

export interface InputOtpProps {
  /** Number of digit boxes. */
  length?: number
  /** Controlled value. Longer strings are truncated to `length`. */
  value?: string
  defaultValue?: string
  onChange?: (value: string) => void
  /** Fires once the last box is filled. */
  onComplete?: (value: string) => void
  isDisabled?: boolean
  isInvalid?: boolean
  /** Renders a wider gap between groups, e.g. `3` gives 000 000. */
  groupEvery?: number
  "aria-label"?: string
  className?: string
  ref?: React.Ref<HTMLDivElement>
}

const DIGITS_ONLY = /\D/g

export function InputOtp({
  length = 6,
  value,
  defaultValue = "",
  onChange,
  onComplete,
  isDisabled = false,
  isInvalid = false,
  groupEvery,
  "aria-label": ariaLabel = "一次性验证码",
  className,
  ref,
}: InputOtpProps) {
  const groupId = React.useId()
  const inputsRef = React.useRef<Array<HTMLInputElement | null>>([])
  const [internal, setInternal] = React.useState(
    defaultValue.replace(DIGITS_ONLY, "").slice(0, length)
  )

  const controlled = value !== undefined
  const code = (controlled ? value : internal).replace(DIGITS_ONLY, "").slice(0, length)

  const commit = (next: string) => {
    const clean = next.replace(DIGITS_ONLY, "").slice(0, length)
    if (!controlled) setInternal(clean)
    onChange?.(clean)
    if (clean.length === length) onComplete?.(clean)
  }

  const focusBox = (index: number) => {
    const target = inputsRef.current[Math.max(0, Math.min(index, length - 1))]
    target?.focus()
    target?.select()
  }

  /** Writes `digits` starting at `index`, which covers typing and autofill. */
  const writeFrom = (index: number, digits: string) => {
    const clean = digits.replace(DIGITS_ONLY, "")
    if (clean === "") return

    const chars = code.padEnd(length, " ").split("")
    for (let offset = 0; offset < clean.length && index + offset < length; offset += 1) {
      chars[index + offset] = clean[offset]!
    }
    commit(chars.join("").trimEnd())
    focusBox(index + clean.length)
  }

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>, index: number) => {
    if (event.key === "Backspace") {
      event.preventDefault()
      const chars = code.padEnd(length, " ").split("")
      if (code[index]) {
        chars[index] = " "
        commit(chars.join("").trimEnd())
        return
      }
      chars[Math.max(0, index - 1)] = " "
      commit(chars.join("").trimEnd())
      focusBox(index - 1)
      return
    }

    if (event.key === "ArrowLeft") {
      event.preventDefault()
      focusBox(index - 1)
    } else if (event.key === "ArrowRight") {
      event.preventDefault()
      focusBox(index + 1)
    }
  }

  const onPaste = (event: React.ClipboardEvent<HTMLInputElement>, index: number) => {
    event.preventDefault()
    writeFrom(index, event.clipboardData.getData("text"))
  }

  return (
    <div
      ref={ref}
      role="group"
      dir="ltr"
      data-slot="input-otp"
      data-invalid={isInvalid || undefined}
      data-disabled={isDisabled || undefined}
      aria-label={ariaLabel}
      className={cn("flex w-full items-center gap-1.5", className)}
    >
      {Array.from({ length }, (_, index) => {
        const filled = code[index] ?? ""
        const gapBefore = groupEvery !== undefined && index > 0 && index % groupEvery === 0

        return (
          <div
            key={index}
            className={cn("flex min-w-0 flex-1 items-center", gapBefore && "ms-2")}
          >
            <input
              ref={(node) => {
                inputsRef.current[index] = node
              }}
              id={`${groupId}-${index}`}
              data-slot="input-otp-slot"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={length}
              disabled={isDisabled}
              aria-label={`第 ${index + 1} 位，共 ${length} 位`}
              aria-invalid={isInvalid || undefined}
              value={filled}
              onChange={(event) => writeFrom(index, event.target.value)}
              onKeyDown={(event) => onKeyDown(event, index)}
              onPaste={(event) => onPaste(event, index)}
              onFocus={(event) => event.target.select()}
              className={cn(
                "h-11 w-full min-w-0 rounded-lg text-center font-mono text-base font-medium tabular-nums",
                "border border-input bg-background text-foreground shadow-xs outline-none dark:bg-input/30",
                "transition-[background-color,border-color,box-shadow] duration-150 ease-out motion-reduce:transition-none",
                "hover:border-ring",
                "focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50",
                isInvalid &&
                  "border-destructive bg-destructive/10 text-destructive hover:border-destructive",
                isDisabled &&
                  "cursor-not-allowed bg-muted text-muted-foreground opacity-60 shadow-none"
              )}
            />
          </div>
        )
      })}
    </div>
  )
}
