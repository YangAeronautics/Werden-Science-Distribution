import type { ComposerTakeover } from '@werden-science/dsh-ui-kit/client'
export interface HostQuestion {
  id: string
  question: string
  detail?: string
  header?: string
  options?: readonly { label: string; description?: string }[]
  multiSelect?: boolean
  intent?: { kind: string; approve?: string }
}
export interface QuestionAnswer { answers: { id: string; selected: string[]; custom?: string }[] }
export interface ApprovalRequest { toolName: string; reason?: string; callId?: string; signal?: AbortSignal }

export function approvalCard(request: ApprovalRequest, answer: (result: 'allowed-once' | 'rejected') => void): ComposerTakeover {
  return {
    type: 'approval', allowSession: false, title: request.toolName, summary: request.reason ?? '此工具需要你的批准。',
    ...(request.callId ? { callId: request.callId } : {}),
    onDecision: decision => {
      if (decision === 'allow-once') answer('allowed-once')
      else if (decision === 'deny') answer('rejected')
    },
  }
}

export function questionCard(questions: readonly HostQuestion[], answer: (result: QuestionAnswer) => void, dismiss: () => void): ComposerTakeover {
  const q = questions[0]
  if (questions.length === 1 && q?.intent?.kind === 'plan-review' && q.detail !== undefined && !q.multiSelect && (q.options?.length ?? 0) <= 2) {
    const approve = q.options?.find(option => option.label === q.intent?.approve)
    const decline = q.options?.find(option => option.label !== q.intent?.approve)
    const choose = (label: string) => answer({ answers: [{ id: q.id, selected: [label] }] })
    if (approve) return {
      type: 'plan', title: q.question, description: q.detail, ...(q.header ? { header: q.header } : {}),
      approveLabel: approve.label, onApprove: () => choose(approve.label),
      ...(decline ? { discussLabel: decline.label } : {}), onDiscuss: decline ? () => choose(decline.label) : dismiss,
    }
  }
  return {
    type: 'question', questions: questions.map(q => ({
      id: q.id, prompt: q.detail ? `${q.question}\n\n${q.detail}` : q.question,
      options: (q.options ?? []).map(option => ({ ...option, id: option.label })),
      multiple: !!q.multiSelect, allowCustom: q.intent?.kind !== 'approval',
    })), onDismiss: dismiss,
    onSubmit: answers => answer({ answers: answers.map(a => ({ id: a.questionId, selected: a.skipped ? [] : a.optionIds,
      ...(!a.skipped && a.customText ? { custom: a.customText } : {}),
    })) }),
  }
}
