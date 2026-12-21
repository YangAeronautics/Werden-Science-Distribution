import * as React from 'react'
import {
  CANVAS_OBJECT_LABELS,
  FOCUS_TIER_META,
  OBJECT_RELATION_LABELS,
  QUESTION_RELATION_VISUALS,
  deriveEdgeValidity,
  getHeadQuestionVersion,
  type QuestionCanvasSnapshot,
  type QuestionFocusTier,
  type ScientificQuestionNode,
} from './question-canvas-types.ts'

export interface QuestionDetailPaneProps {
  question: ScientificQuestionNode
  snapshot: QuestionCanvasSnapshot
  onSetFocusTier?: (questionId: string, tier: QuestionFocusTier) => void
  onSelectQuestion?: (questionId: string) => void
  onOpenObject?: (objectId: string) => void
  onAskAgent?: (prompt: string) => void
}

export function QuestionDetailPane({
  question,
  snapshot,
  onSetFocusTier,
  onSelectQuestion,
  onOpenObject,
  onAskAgent,
}: QuestionDetailPaneProps) {
  const head = getHeadQuestionVersion(question)
  const qById = React.useMemo(() => new Map(snapshot.questions.map(q => [q.id, q])), [snapshot.questions])
  const objById = React.useMemo(() => new Map(snapshot.objects.map(o => [o.id, o])), [snapshot.objects])
  const relatedEdges = React.useMemo(
    () =>
      snapshot.questionEdges.filter(
        e => e.fromQuestionId === question.id || e.toQuestionId === question.id,
      ),
    [snapshot.questionEdges, question.id],
  )
  const myLinks = React.useMemo(
    () => snapshot.objectLinks.filter(l => l.questionId === question.id),
    [snapshot.objectLinks, question.id],
  )

  return (
    <div data-slot="qc-question-detail-pane" className="flex h-full flex-col gap-4 overflow-y-auto p-4 text-sm">
      <header className="space-y-2 border-b border-border pb-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="rounded-md bg-primary/12 px-2 py-0.5 font-mono text-xs font-semibold text-foreground">
            {question.code}
          </span>
          <span className="rounded-full border border-border bg-muted px-2 py-0.5 font-mono text-[11px]">
            v{question.currentVersion}
          </span>
          <span className="rounded-full border border-border px-2 py-0.5 text-[11px] text-muted-foreground">
            {FOCUS_TIER_META[question.focusTier].labelZh}
          </span>
        </div>
        <h3 className="text-base font-semibold leading-snug text-foreground">{question.title}</h3>
        {question.shelvedReason ? (
          <p className="rounded-lg border border-border bg-muted/40 px-2.5 py-1.5 text-xs text-muted-foreground">
            剪枝原因：{question.shelvedReason}
          </p>
        ) : null}
      </header>

      {onSetFocusTier ? (
        <section className="space-y-1.5">
          <h4 className="text-xs font-medium text-muted-foreground">聚焦层级切换</h4>
          <div className="flex flex-wrap gap-1.5">
            {(['active', 'horizon', 'spark', 'shelved'] as const).map(tier => (
              <button
                key={tier}
                type="button"
                aria-pressed={question.focusTier === tier}
                onClick={() => onSetFocusTier(question.id, tier)}
                className="cursor-pointer rounded-full border border-border px-2.5 py-1 text-xs font-medium transition-colors aria-pressed:bg-primary aria-pressed:text-primary-foreground hover:bg-accent"
              >
                {FOCUS_TIER_META[tier].labelZh}
              </button>
            ))}
          </div>
        </section>
      ) : null}

      {head ? (
        <section className="space-y-2 rounded-xl border border-border bg-card p-3 text-xs">
          <div>
            <span className="font-semibold text-muted-foreground">是什么：</span>
            <span className="text-foreground">{head.what}</span>
          </div>
          {head.researchGoal && <div><span className="font-semibold text-muted-foreground">研究目标：</span>{head.researchGoal}</div>}
          {head.researchSubject && <div><span className="font-semibold text-muted-foreground">研究对象：</span>{head.researchSubject}</div>}
          <div>
            <span className="font-semibold text-muted-foreground">为什么：</span>
            <span className="text-foreground">{head.why}</span>
          </div>
          <div>
            <span className="font-semibold text-muted-foreground">怎么验证：</span>
            <span className="text-foreground">{head.how}</span>
          </div>
          <div>
            <span className="font-semibold text-muted-foreground">当前进展：</span>
            <span className="text-foreground">{head.progress}</span>
          </div>
        </section>
      ) : null}

      <section className="space-y-2">
        <h4 className="text-xs font-medium text-muted-foreground">
          问题间 DAG 关系 ({relatedEdges.length})
        </h4>
        <div className="space-y-1.5">
          {relatedEdges.map(edge => {
            const isOut = edge.fromQuestionId === question.id
            const other = qById.get(isOut ? edge.toQuestionId : edge.fromQuestionId)
            const vis = QUESTION_RELATION_VISUALS[edge.relation]
            return (
              <button
                key={edge.id}
                type="button"
                onClick={() => other && onSelectQuestion?.(other.id)}
                className="flex w-full cursor-pointer items-start justify-between gap-2 rounded-lg border border-border bg-card px-2.5 py-2 text-left text-xs hover:bg-accent/40"
              >
                <div className="min-w-0 flex-1">
                  <span
                    className="inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[11px] font-semibold"
                    style={{
                      color: vis.strokeVar,
                      backgroundColor: `color-mix(in oklab, ${vis.strokeVar} 14%, transparent)`,
                    }}
                  >
                    <span>{vis.symbol}</span>
                    <span>{vis.labelZh}</span>
                    <span>{isOut ? '→' : '←'}</span>
                  </span>
                  <div className="mt-1 truncate font-medium text-foreground">
                    {other ? `${other.code} · ${other.title}` : '关联问题'}
                  </div>
                  {edge.rationale ? (
                    <div className="mt-0.5 text-[11px] text-muted-foreground">{edge.rationale}</div>
                  ) : null}
                </div>
              </button>
            )
          })}
        </div>
      </section>

      <section className="space-y-2">
        <h4 className="text-xs font-medium text-muted-foreground">挂载的对象 ({myLinks.length})</h4>
        {myLinks.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border p-2.5 text-xs text-muted-foreground">
            还没有对象挂到这个问题上。
          </p>
        ) : (
          <div className="space-y-1.5">
            {myLinks.map(link => {
              const obj = objById.get(link.objectId)
              if (!obj) return null
              const validity = deriveEdgeValidity(link, question, obj)
              return (
                <button
                  key={link.id}
                  type="button"
                  onClick={() => onOpenObject?.(obj.objectId)}
                  className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg border border-border bg-card px-2.5 py-2 text-left text-xs hover:bg-accent/40"
                >
                  <div className="min-w-0 flex-1">
                    <span className="rounded-full bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                      {CANVAS_OBJECT_LABELS[obj.kind].shortZh}
                    </span>
                    <span className="ml-1.5 truncate font-medium text-foreground">{obj.title}</span>
                  </div>
                  <span className="flex shrink-0 items-center gap-1.5 font-mono text-[10px] text-muted-foreground">
                    <span>
                      {OBJECT_RELATION_LABELS[link.relation]} · v{link.questionVersion}
                    </span>
                    {validity === 'needs_retest' ? (
                      <span style={{ color: 'var(--qc-state-warn)' }}>待复测</span>
                    ) : validity === 'historical' ? (
                      <span>历史</span>
                    ) : null}
                  </span>
                </button>
              )
            })}
          </div>
        )}
      </section>

      {onAskAgent ? (
        <div className="mt-auto border-t border-border pt-3">
          <button
            type="button"
            onClick={() =>
              onAskAgent(`围绕科学问题「${question.code}: ${question.title} (v${question.currentVersion})」继续深化推导或设计验证方案。`)
            }
            className="w-full cursor-pointer rounded-lg border border-border bg-secondary px-3 py-2 text-xs font-medium text-secondary-foreground hover:bg-secondary/80"
          >
            围绕此问题与小准探讨
          </button>
        </div>
      ) : null}
    </div>
  )
}
