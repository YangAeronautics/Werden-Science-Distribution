"use client"

import * as React from "react"
import { Button } from "./button.tsx"
import {
  permissionLabels,
  type HubPermission,
} from "../lib/agent-hub-model.ts"

/** Controlled radio group; mounting, positioning and persistence belong to its caller. */
export function PermissionEditor({
  value,
  onChange,
  name,
  onConfigure,
  hint,
  ref,
}: {
  value: HubPermission
  onChange: (value: HubPermission) => void
  name: string
  hint?: string
  onConfigure?: () => void
  ref?: React.Ref<HTMLFieldSetElement>
}) {
  const group = React.useId()
  return (
    <fieldset
      ref={ref}
      data-slot="permission-editor"
      className="grid min-w-0 gap-2 text-sm"
    >
      <legend className="mb-2 break-words font-semibold">
        {name} · 工具权限
      </legend>
      {(Object.keys(permissionLabels) as HubPermission[]).map((mode) => (
        <label
          key={mode}
          className="flex cursor-pointer items-center gap-2 rounded-md p-2 hover:bg-muted"
        >
          <input
            type="radio"
            name={group}
            value={mode}
            checked={value === mode}
            onChange={() => onChange(mode)}
          />
          {permissionLabels[mode]}
        </label>
      ))}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      {onConfigure && (
        <Button type="button" variant="outline" size="sm" onClick={onConfigure}>
          去能力库配置
        </Button>
      )}
    </fieldset>
  )
}
