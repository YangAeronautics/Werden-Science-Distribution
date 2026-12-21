"use client"

import { cn } from "../lib/utils.ts"
import {
  ToolCallCard,
  type ToolCallCardProps,
  type ToolCallDecision,
} from "./tool-call-card.tsx"

export interface ToolCallNode
  extends Omit<ToolCallCardProps, "className" | "children" | "onDecision"> {
  id: string
  children?: ToolCallNode[]
}

export interface ToolCallTreeProps {
  calls: readonly ToolCallNode[]
  onDecision?: (id: string, decision: ToolCallDecision) => void
  className?: string
}

export function ToolCallTree({ calls, onDecision, className }: ToolCallTreeProps) {
  if (calls.length === 0) return null

  return (
    <div data-slot="tool-call-tree" className={cn("flex w-full min-w-0 flex-col gap-0.5", className)}>
      {calls.map((call) => {
        const { id, children, ...card } = call
        return (
          <div key={id} className="min-w-0">
            <ToolCallCard
              {...card}
              {...(onDecision
                ? { onDecision: (decision: ToolCallDecision) => onDecision(id, decision) }
                : {})}
            />
            {children && children.length > 0 ? (
              <div className="ms-4 border-s border-border ps-3 pt-1.5">
                <ToolCallTree calls={children} {...(onDecision ? { onDecision } : {})} />
              </div>
            ) : null}
          </div>
        )
      })}
    </div>
  )
}
