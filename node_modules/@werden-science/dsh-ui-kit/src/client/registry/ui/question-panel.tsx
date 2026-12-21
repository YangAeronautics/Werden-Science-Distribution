"use client"

import * as React from "react"
import { ChevronLeftIcon, ChevronRightIcon, XIcon } from "lucide-react"

import { cn } from "../lib/utils.ts"
import { Button } from "./button.tsx"

export interface QuestionOption {
  id: string
  label: string
  description?: string
}

export interface QuestionItem {
  id: string
  prompt: string
  options: readonly QuestionOption[]
  multiple?: boolean
  allowCustom?: boolean
}

export interface QuestionAnswer {
  questionId: string
  optionIds: string[]
  customText?: string
  skipped: boolean
}

export interface QuestionPanelProps {
  questions: readonly QuestionItem[]
  eyebrow?: string
  onSubmit?: (answers: QuestionAnswer[]) => void
  onDismiss?: () => void
  className?: string
}

interface DraftAnswer {
  optionIds: string[]
  customText: string
  skipped: boolean
}

function emptyDraft(): DraftAnswer {
  return { optionIds: [], customText: "", skipped: false }
}

export function QuestionPanel({
  questions,
  eyebrow = "需要你确认",
  onSubmit,
  onDismiss,
  className,
}: QuestionPanelProps) {
  const [index, setIndex] = React.useState(0)
  const [drafts, setDrafts] = React.useState<Record<string, DraftAnswer>>({})
  const question = questions[Math.min(index, Math.max(questions.length - 1, 0))]

  function draftFor(id: string): DraftAnswer {
    return drafts[id] ?? emptyDraft()
  }

  function update(id: string, patch: Partial<DraftAnswer>) {
    setDrafts((current) => {
      const previous = current[id] ?? emptyDraft()
      return { ...current, [id]: { ...previous, ...patch, skipped: patch.skipped ?? false } }
    })
  }

  function toggleOption(item: QuestionItem, optionId: string) {
    const current = draftFor(item.id)
    const selected = current.optionIds.includes(optionId)
    const optionIds = item.multiple
      ? selected
        ? current.optionIds.filter((id) => id !== optionId)
        : [...current.optionIds, optionId]
      : selected
        ? []
        : [optionId]
    update(item.id, { optionIds, customText: item.multiple ? current.customText : "" })
  }

  function submit() {
    onSubmit?.(
      questions.map((item) => {
        const draft = draftFor(item.id)
        return {
          questionId: item.id,
          optionIds: draft.skipped ? [] : draft.optionIds,
          ...(draft.customText.trim() && !draft.skipped ? { customText: draft.customText.trim() } : {}),
          skipped: draft.skipped,
        }
      })
    )
  }

  if (!question) return null
  const draft = draftFor(question.id)
  const last = index >= questions.length - 1

  return (
    <form
      data-slot="question-panel"
      className={cn(
        "flex max-h-[min(60vh,520px)] w-full min-w-0 flex-col overflow-hidden rounded-xl bg-card text-card-foreground shadow-md",
        className
      )}
      onSubmit={(event) => {
        event.preventDefault()
        if (!last) {
          setIndex((current) => Math.min(current + 1, questions.length - 1))
          return
        }
        submit()
      }}
    >
      <div className="flex items-start gap-4 px-6 pt-5">
        <div className="min-w-0 flex-1">
          <div className="mb-1 text-[11px] leading-4 text-muted-foreground">{eyebrow}</div>
          <h2 className="text-base leading-[22px] font-medium text-foreground">{question.prompt}</h2>
        </div>
        {onDismiss ? (
          <button
            type="button"
            aria-label="关闭提问"
            onClick={onDismiss}
            className="grid size-6 shrink-0 cursor-pointer place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <XIcon className="size-3.5" />
          </button>
        ) : null}
      </div>

      <div className="mt-2 flex min-h-0 flex-1 flex-col gap-px overflow-y-auto px-3 py-1">
        {question.options.map((option, optionIndex) => {
          const checked = draft.optionIds.includes(option.id)
          return (
            <button
              key={option.id}
              type="button"
              disabled={draft.skipped}
              aria-pressed={checked}
              onClick={() => toggleOption(question, option.id)}
              className={cn(
                "flex min-h-10 w-full cursor-pointer items-start gap-2 rounded-md border border-transparent px-2 py-2 text-left",
                checked && "border-border bg-muted",
                !draft.skipped && "hover:bg-muted"
              )}
            >
              {question.multiple ? (
                <span
                  aria-hidden
                  className={cn(
                    "mt-0.5 grid size-3.5 shrink-0 place-items-center rounded-sm border border-border text-[10px]",
                    checked && "border-foreground bg-foreground text-background"
                  )}
                >
                  {checked ? "✓" : ""}
                </span>
              ) : (
                <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-sm bg-muted text-xs font-medium text-muted-foreground">
                  {optionIndex + 1}
                </span>
              )}
              <span className="min-w-0">
                <span className="block text-sm leading-6 font-medium">{option.label}</span>
                {option.description ? (
                  <span className="block text-[13px] leading-5 text-muted-foreground">{option.description}</span>
                ) : null}
              </span>
            </button>
          )
        })}
        {question.allowCustom ? (
          <label
            className={cn(
              "flex min-h-10 items-start gap-2 rounded-md border border-transparent px-2 py-2",
              draft.customText && "border-border bg-muted"
            )}
          >
            <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-sm bg-muted text-xs text-muted-foreground">
              +
            </span>
            <input
              value={draft.customText}
              disabled={draft.skipped}
              onChange={(event) => update(question.id, { customText: event.target.value, optionIds: [] })}
              placeholder="其他回答"
              className="min-w-0 flex-1 bg-transparent text-sm leading-6 outline-none placeholder:text-muted-foreground"
            />
          </label>
        ) : null}
        {draft.skipped ? <p className="px-2 py-2 text-sm text-muted-foreground">这题先跳过</p> : null}
      </div>

      <div className="mt-3 flex items-center justify-between gap-3 px-6 pb-4">
        <div className="flex items-center gap-1.5">
          {questions.length > 1 ? (
            <>
              <button
                type="button"
                aria-label="上一题"
                disabled={index === 0}
                onClick={() => setIndex((current) => Math.max(0, current - 1))}
                className="grid size-6 cursor-pointer place-items-center rounded-md text-muted-foreground enabled:hover:bg-muted disabled:cursor-default disabled:opacity-40"
              >
                <ChevronLeftIcon className="size-3.5" />
              </button>
              <span className="text-sm font-medium tabular-nums text-muted-foreground">
                {index + 1} / {questions.length}
              </span>
              <button
                type="button"
                aria-label="下一题"
                disabled={last}
                onClick={() => setIndex((current) => Math.min(questions.length - 1, current + 1))}
                className="grid size-6 cursor-pointer place-items-center rounded-md text-muted-foreground enabled:hover:bg-muted disabled:cursor-default disabled:opacity-40"
              >
                <ChevronRightIcon className="size-3.5" />
              </button>
            </>
          ) : (
            <span />
          )}
        </div>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() =>
              update(question.id, {
                skipped: !draft.skipped,
                optionIds: [],
                customText: "",
              })
            }
          >
            {draft.skipped ? "取消跳过" : "跳过"}
          </Button>
          <Button type="submit" size="sm">
            {last ? "提交" : "下一题"}
          </Button>
        </div>
      </div>
    </form>
  )
}
