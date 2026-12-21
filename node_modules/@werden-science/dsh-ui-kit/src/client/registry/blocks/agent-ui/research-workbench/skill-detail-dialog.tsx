"use client"

import * as React from "react"
import { Dialog as DialogPrimitive } from "radix-ui"
import { FileTextIcon, FolderIcon, InfoIcon, XIcon } from "lucide-react"

import { cn } from "../../../lib/utils.ts"
import { Badge } from "../../../ui/badge.tsx"
import { Button } from "../../../ui/button.tsx"
import { Switch } from "../../../ui/switch.tsx"
import { usePortalContainer } from "../../../ui/portal-container.tsx"

export interface SkillFileEntry {
  path: string
  size: number
}

export interface SkillMetaInfo {
  author?: string
  license?: string
  version?: string
  category?: string
  summary?: string
  role?: string
}

export interface SkillDetailDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  name: string
  group?: string
  description?: string
  meta?: SkillMetaInfo
  files?: SkillFileEntry[]
  /** "intro" or a relative file path such as "references/curves.md". */
  activePath: string
  onActivePathChange: (path: string) => void
  content?: string | null
  loading?: boolean
  enabled?: boolean
  /** A preset-level default cannot be removed from the current agent. */
  defaultMounted?: boolean
  onEnabledChange?: (next: boolean) => void
  className?: string
}

const rootFile = (path: string) => !path.includes("/")
const folderOf = (path: string) => path.split("/")[0] ?? ""
const leafOf = (path: string) => path.split("/").slice(1).join("/") || path

function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
  return `${(size / (1024 * 1024)).toFixed(1)} MB`
}

/** Full skill inspector: left file tree, right intro or file text, footer mount switch. */
export function SkillDetailDialog({
  open,
  onOpenChange,
  name,
  group,
  description,
  meta,
  files = [],
  activePath,
  onActivePathChange,
  content,
  loading = false,
  enabled = false,
  defaultMounted = false,
  onEnabledChange,
  className,
}: SkillDetailDialogProps) {
  const container = usePortalContainer()
  const folders = React.useMemo(() => {
    const map = new Map<string, SkillFileEntry[]>()
    for (const file of files) {
      if (rootFile(file.path)) continue
      const folder = folderOf(file.path)
      const list = map.get(folder) ?? []
      list.push(file)
      map.set(folder, list)
    }
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b))
  }, [files])
  const rootFiles = files.filter((file) => rootFile(file.path))

  const item = (path: string, label: string, icon: React.ReactNode, hint?: string) => {
    const active = activePath === path
    return (
      <button
        key={path}
        type="button"
        aria-current={active ? "page" : undefined}
        onClick={() => onActivePathChange(path)}
        className={cn(
          "flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50",
          active ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
        )}
      >
        {icon}
        <span className="truncate">{label}</span>
        {hint ? <span className="ml-auto shrink-0 text-xs text-muted-foreground">{hint}</span> : null}
      </button>
    )
  }

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal container={container ?? undefined}>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-foreground/30 backdrop-blur-[2px]" />
        <DialogPrimitive.Content
          data-slot="skill-detail-dialog"
          className={cn(
            "fixed left-1/2 top-1/2 z-50 flex h-[82vh] w-[min(1100px,92vw)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-2xl border bg-card text-card-foreground shadow-xl outline-none",
            className,
          )}
        >
          <header className="flex shrink-0 items-center gap-3 border-b border-border/60 px-5 py-3">
            <DialogPrimitive.Title className="min-w-0 truncate text-base font-semibold">
              {name}
            </DialogPrimitive.Title>
            {group ? <Badge variant="secondary">{group}</Badge> : null}
            <DialogPrimitive.Description className="sr-only">
              {description ?? `技能 ${name} 的正文与文件`}
            </DialogPrimitive.Description>
            <DialogPrimitive.Close asChild>
              <Button variant="ghost" size="icon-sm" aria-label="关闭技能详情" className="ml-auto">
                <XIcon />
              </Button>
            </DialogPrimitive.Close>
          </header>

          <div className="flex min-h-0 flex-1">
            <nav aria-label="技能文件" className="flex w-64 shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-border/60 p-2">
              {item("intro", "简介", <InfoIcon aria-hidden className="size-4 shrink-0" />)}
              {rootFiles.map((file) =>
                item(file.path, file.path, <FileTextIcon aria-hidden className="size-4 shrink-0" />, formatBytes(file.size)),
              )}
              {folders.map(([folder, entries]) => (
                <div key={folder} className="mt-1 grid gap-0.5">
                  <p className="flex items-center gap-2 px-2 py-1 text-xs font-medium text-muted-foreground">
                    <FolderIcon aria-hidden className="size-3.5 shrink-0" />
                    <span className="truncate">{folder}</span>
                  </p>
                  {entries.map((file) =>
                    item(file.path, leafOf(file.path), <FileTextIcon aria-hidden className="ml-3 size-4 shrink-0" />, formatBytes(file.size)),
                  )}
                </div>
              ))}
            </nav>

            <section className="flex min-w-0 flex-1 flex-col">
              <div className="min-h-0 flex-1 overflow-y-auto p-5">
                {activePath === "intro" ? (
                  <div className="grid max-w-3xl gap-4">
                    <p className="text-sm/relaxed text-foreground">{description || "这个技能没有写描述。"}</p>
                    {meta?.summary ? <p className="text-sm/relaxed text-muted-foreground">{meta.summary}</p> : null}
                    <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm">
                      {[["作者", meta?.author], ["协议", meta?.license], ["版本", meta?.version], ["分类", meta?.category]]
                        .filter(([, value]) => Boolean(value))
                        .map(([label, value]) => (
                          <div key={label} className="flex min-w-0 gap-2">
                            <dt className="shrink-0 text-muted-foreground">{label}</dt>
                            <dd className="truncate">{value}</dd>
                          </div>
                        ))}
                    </dl>
                    <p className="text-xs text-muted-foreground">
                      {defaultMounted ? "该技能由预设默认随挂，不能单独卸载。" : "左侧可查看 SKILL.md 与配套参考、脚本和模板。"}
                    </p>
                  </div>
                ) : loading ? (
                  <p className="text-sm text-muted-foreground">正在读取 {activePath}…</p>
                ) : (
                  <div className="grid gap-2">
                    <p className="font-mono text-xs text-muted-foreground">{activePath}</p>
                    <pre className="whitespace-pre-wrap break-words font-mono text-xs/relaxed text-foreground">{content ?? "（空文件）"}</pre>
                  </div>
                )}
              </div>
              <footer className="flex shrink-0 items-center gap-3 border-t border-border/60 px-5 py-3">
                <Switch
                  checked={enabled || defaultMounted}
                  disabled={defaultMounted || !onEnabledChange}
                  onCheckedChange={(next) => onEnabledChange?.(next)}
                  aria-label={defaultMounted ? "默认随挂技能" : enabled ? "停用技能" : "启用技能"}
                />
                <span className="text-sm">{enabled || defaultMounted ? "已启用" : "未启用"}</span>
                <span className="text-xs text-muted-foreground">
                  {defaultMounted ? "预设默认随挂，随分身启用" : "改动只作用于当前分身，保存后生效"}
                </span>
              </footer>
            </section>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}
