"use client"

import type { ResearchProfileProps } from "./research-types.ts"

function ResearchProfile({ userName, role, topicCount }: ResearchProfileProps) {
  const initial = userName.trim().slice(0, 1)

  return (
    <section
      data-slot="research-profile"
      aria-label="个人画像"
      className="@container/profile flex min-h-0 w-full min-w-0 flex-1 flex-col overflow-y-auto bg-background text-foreground"
    >
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-4 py-8">
        <h1 className="text-xl font-semibold tracking-tight">个人画像</h1>
        <div className="flex min-w-0 items-center gap-4 rounded-xl border bg-card p-4 text-card-foreground">
          <span
            aria-hidden
            className="flex size-14 shrink-0 items-center justify-center rounded-full bg-primary/15 text-xl font-semibold text-primary"
          >
            {initial}
          </span>
          <div className="flex min-w-0 flex-col gap-1">
            <span className="truncate text-base font-medium">{userName}</span>
            <span className="truncate text-sm text-muted-foreground">
              {role}
            </span>
          </div>
        </div>
        <dl className="grid grid-cols-1 gap-3 @md/profile:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-1 rounded-xl border bg-card p-4 text-card-foreground">
            <dt className="text-xs text-muted-foreground">姓名</dt>
            <dd className="truncate text-sm font-medium">{userName}</dd>
          </div>
          <div className="flex min-w-0 flex-col gap-1 rounded-xl border bg-card p-4 text-card-foreground">
            <dt className="text-xs text-muted-foreground">身份</dt>
            <dd className="truncate text-sm font-medium">{role}</dd>
          </div>
          <div className="flex min-w-0 flex-col gap-1 rounded-xl border bg-card p-4 text-card-foreground @md/profile:col-span-2">
            <dt className="text-xs text-muted-foreground">课题数</dt>
            <dd className="text-2xl font-semibold tabular-nums">
              {topicCount}
            </dd>
          </div>
        </dl>
      </div>
    </section>
  )
}

export { ResearchProfile }
