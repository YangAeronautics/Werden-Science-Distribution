export type HubPermission = "allow" | "ask" | "restrict"
export type HubRuntimeId = "dsh-native" | "claude-code" | "codex"
export interface HubRuntime {
  id: HubRuntimeId
  label: string
  available: boolean
  reason?: string
}
export interface HubAgent {
  id: string
  name: string
  role: string
  kind: "builtin" | "external" | "custom"
  runtime: HubRuntimeId
  model?: string
  prompt: string
  skills: string[]
  plugins: string[]
  permissions: Record<string, HubPermission>
  revision: number
  isModified?: boolean
  permissionsMapped?: boolean
  tone?: 1 | 2 | 3 | 4 | 5
  /** Another roster member this one belongs to. The supervisor is not a nesting parent. */
  parentId?: string | null
  status?: "idle" | "running" | "waiting_approval" | "error"
  stats?: { tokens: number; tasks: number; demo?: boolean }
}
export interface HubSkill {
  id: string
  label: string
  description: string
  category: string
  tags?: string[]
  dependencies?: string[]
  missingDependencies?: string[]
}
export interface HubPlugin {
  id: string
  label: string
  description?: string
  kind: "plugin" | "mcp"
  status: "ready" | "missing-key" | "offline"
}
export interface HubPack {
  id: string
  label: string
  skills: string[]
}
export interface HubRun {
  id: string
  title: string
  date: string
  action: "conversation" | "log"
}
export interface HubCreation {
  name: string
  role: string
  runtime: HubRuntimeId
  prompt?: string
  templateId?: string
}
export type HubAction = "chat" | "clone" | "export" | "reset" | "delete"
export type HubDraft = Pick<
  HubAgent,
  "name" | "runtime" | "prompt" | "skills" | "plugins" | "permissions"
> & {
  role?: string
}
export type HubFooterState = "idle" | "saving" | "saved" | "undone" | "failed"

export const permissionLabels = {
  allow: "自动允许",
  ask: "执行前确认",
  restrict: "只读 / 禁用写操作",
} as const

export const BUILTIN_AGENT_SEALS: Readonly<Record<string, string>> = {
  "werden-supervisor": "准",
  "werden-literature": "文",
  "werden-ideation": "构",
  "werden-experiment": "实",
  "werden-figures": "图",
  "werden-manuscript": "写",
  "werden-patent": "专",
  "werden-presentation": "演",
  "werden-design": "实",
  "werden-math": "数",
  "werden-math-explorer": "探",
  "werden-math-referee": "审",
}

export function agentSeal(agent: Pick<HubAgent, "id" | "name">): string {
  const builtin = BUILTIN_AGENT_SEALS[agent.id]
  if (builtin) return builtin
  const chars = Array.from(agent.name.trim())
  const han = chars.find((ch) => /\p{Script=Han}/u.test(ch))
  if (han) return han
  const alnum = chars.find((ch) => /[\p{L}\p{N}]/u.test(ch))
  return alnum ? alnum.toUpperCase() : "智"
}

export function formatCompactTokens(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens < 0) return "0 Token"
  if (tokens < 10_000) return `${Math.round(tokens).toLocaleString("zh-CN")} Token`
  const wan = (tokens / 10_000).toFixed(2).replace(/\.?0+$/, "")
  return `${wan} 万 Token`
}

export interface PromptSnippetSpec {
  label: string
  text: string
}

export interface PromptListItem {
  id: string
  marker: string
  text: string
}

export type PromptBlock =
  | {
      kind: "heading"
      id: string
      leadingGap: string
      prefix: string
      text: string
    }
  | {
      kind: "list"
      id: string
      leadingGap: string
      ordered: boolean
      items: PromptListItem[]
    }
  | {
      kind: "snippet"
      id: string
      leadingGap: string
      prefix: string
      label: string
      bodyGap: string
      body: string
    }
  | {
      kind: "code"
      id: string
      leadingGap: string
      raw: string
    }
  | {
      kind: "paragraph"
      id: string
      leadingGap: string
      text: string
    }

export interface PromptDocument {
  blocks: PromptBlock[]
  trailing: string
}

const HEADING_RE = /^(#{1,4}\s+)(.+)$/
const FENCE_RE = /^(`{3,}|~{3,})/
const LIST_ITEM_RE = /^([-*+]|\d+\.)(\s+)(.*)$/

export function parsePromptDocument(
  markdown: string,
  snippetLabels: readonly string[] = [],
): PromptDocument {
  const normalized = markdown.replace(/\r\n/g, "\n")
  if (!normalized.trim()) {
    return { blocks: [], trailing: "" }
  }
  const snippetSet = new Set(snippetLabels.map((s) => s.trim()).filter(Boolean))
  const lines = normalized.split("\n")
  const blocks: PromptBlock[] = []
  let i = 0
  let seq = 0

  const nextGap = (): string | null => {
    let blanks = 0
    while (i < lines.length && lines[i]!.trim() === "") {
      blanks += 1
      i += 1
    }
    if (i >= lines.length) {
      return null
    }
    if (blocks.length === 0) {
      return "\n".repeat(blanks)
    }
    return "\n".repeat(blanks + 1)
  }

  let trailingStart = lines.length
  while (trailingStart > 0 && lines[trailingStart - 1]!.trim() === "") {
    trailingStart -= 1
  }
  const trailing = "\n".repeat(lines.length - trailingStart)
  const limit = trailingStart

  while (i < limit) {
    let blanks = 0
    while (i < limit && lines[i]!.trim() === "") {
      blanks += 1
      i += 1
    }
    if (i >= limit) break
    const leadingGap = blocks.length === 0 ? "\n".repeat(blanks) : "\n".repeat(blanks + 1)
    const line = lines[i]!
    const id = `b-${seq++}`

    const fenceMatch = FENCE_RE.exec(line)
    if (fenceMatch) {
      const fence = fenceMatch[1]!
      const fenceChar = fence[0]!
      const codeLines = [line]
      i += 1
      while (i < limit) {
        const cur = lines[i]!
        codeLines.push(cur)
        i += 1
        if (cur.startsWith(fenceChar.repeat(fence.length)) && cur.trim() === fenceChar.repeat(cur.trim().length)) {
          break
        }
      }
      blocks.push({ kind: "code", id, leadingGap, raw: codeLines.join("\n") })
      continue
    }

    const headingMatch = HEADING_RE.exec(line)
    if (headingMatch) {
      const prefix = headingMatch[1]!
      const rawText = headingMatch[2]!
      const cleanLabel = rawText.trim()
      i += 1
      if (/^#{2,3}\s+$/.test(prefix) && snippetSet.has(cleanLabel)) {
        let bodyBlanks = 0
        while (i < limit && lines[i]!.trim() === "") {
          bodyBlanks += 1
          i += 1
        }
        const bodyLines: string[] = []
        while (i < limit && !HEADING_RE.test(lines[i]!)) {
          bodyLines.push(lines[i]!)
          i += 1
        }
        while (bodyLines.length > 0 && bodyLines[bodyLines.length - 1]!.trim() === "") {
          bodyLines.pop()
          i -= 1
        }
        blocks.push({
          kind: "snippet",
          id,
          leadingGap,
          prefix,
          label: rawText,
          bodyGap: "\n".repeat(bodyBlanks + 1),
          body: bodyLines.join("\n"),
        })
      } else {
        blocks.push({ kind: "heading", id, leadingGap, prefix, text: rawText })
      }
      continue
    }

    const listMatch = LIST_ITEM_RE.exec(line)
    if (listMatch) {
      const ordered = /^\d+\./.test(listMatch[1]!)
      const items: PromptListItem[] = []
      let itemSeq = 0
      while (i < limit) {
        const itemLine = lines[i]!
        if (itemLine.trim() === "" || HEADING_RE.test(itemLine) || FENCE_RE.test(itemLine)) break
        const m = LIST_ITEM_RE.exec(itemLine)
        if (!m) break
        const marker = `${m[1]!}${m[2]!}`
        const itemLines = [m[3]!]
        i += 1
        while (i < limit) {
          const cont = lines[i]!
          if (cont.trim() === "" || HEADING_RE.test(cont) || FENCE_RE.test(cont) || LIST_ITEM_RE.test(cont)) {
            break
          }
          if (/^\s{2,}\S/.test(cont)) {
            itemLines.push(cont)
            i += 1
          } else {
            break
          }
        }
        items.push({
          id: `${id}-i-${itemSeq++}`,
          marker,
          text: itemLines.join("\n"),
        })
      }
      blocks.push({ kind: "list", id, leadingGap, ordered, items })
      continue
    }

    const paraLines: string[] = []
    while (i < limit) {
      const cur = lines[i]!
      if (cur.trim() === "" || HEADING_RE.test(cur) || FENCE_RE.test(cur) || LIST_ITEM_RE.test(cur)) {
        break
      }
      paraLines.push(cur)
      i += 1
    }
    blocks.push({ kind: "paragraph", id, leadingGap, text: paraLines.join("\n") })
  }

  void nextGap
  return { blocks, trailing }
}

export function serializePromptDocument(doc: PromptDocument): string {
  if (doc.blocks.length === 0) return ""
  const out = doc.blocks
    .map((block, index) => {
      const gap = index === 0 ? block.leadingGap.replace(/^\n+/, "") : block.leadingGap || "\n"
      switch (block.kind) {
        case "heading":
          return `${gap}${block.prefix}${block.text}`
        case "snippet":
          return `${gap}${block.prefix}${block.label}${block.body ? `${block.bodyGap}${block.body}` : ""}`
        case "list":
          return `${gap}${block.items.map((it) => `${it.marker}${it.text}`).join("\n")}`
        case "code":
          return `${gap}${block.raw}`
        case "paragraph":
          return `${gap}${block.text}`
      }
    })
    .join("")
  return `${out}${doc.trailing}`
}

export function updatePromptBlock(
  markdown: string,
  snippetLabels: readonly string[],
  blockId: string,
  nextValue: string,
  itemId?: string,
): string {
  const doc = parsePromptDocument(markdown, snippetLabels)
  const trimmed = nextValue.trim()
  const nextBlocks: PromptBlock[] = []

  for (const block of doc.blocks) {
    if (block.id !== blockId) {
      nextBlocks.push(block)
      continue
    }
    if (block.kind === "list" && itemId) {
      const nextItems = block.items
        .map((item) => (item.id === itemId ? { ...item, text: nextValue.replace(/^\n+|\n+$/g, "") } : item))
        .filter((item) => item.text.trim().length > 0)
      if (nextItems.length > 0) {
        const renumbered = block.ordered
          ? nextItems.map((item, idx) => ({
              ...item,
              marker: /^\d+\./.test(item.marker) ? item.marker.replace(/^\d+\./, `${idx + 1}.`) : item.marker,
            }))
          : nextItems
        nextBlocks.push({ ...block, items: renumbered })
      }
      continue
    }
    if (block.kind === "snippet") {
      if (trimmed.length === 0) continue
      nextBlocks.push({ ...block, body: nextValue.replace(/^\n+|\n+$/g, "") })
      continue
    }
    if (block.kind === "heading") {
      if (trimmed.length === 0) continue
      nextBlocks.push({ ...block, text: trimmed })
      continue
    }
    if (block.kind === "paragraph") {
      if (trimmed.length === 0) continue
      nextBlocks.push({ ...block, text: nextValue.replace(/^\n+|\n+$/g, "") })
      continue
    }
    if (block.kind === "code") {
      if (trimmed.length === 0) continue
      nextBlocks.push({ ...block, raw: nextValue })
    }
  }

  return serializePromptDocument({ blocks: nextBlocks, trailing: nextBlocks.length > 0 ? doc.trailing : "" })
}

export function hasPromptSnippet(
  markdown: string,
  snippet: PromptSnippetSpec,
  allLabels: readonly string[] = [snippet.label],
): boolean {
  const doc = parsePromptDocument(markdown, allLabels)
  return doc.blocks.some((b) => b.kind === "snippet" && b.label.trim() === snippet.label.trim())
}

export function insertPromptSnippet(markdown: string, snippet: PromptSnippetSpec): string {
  const block = `## ${snippet.label.trim()}\n${snippet.text.trim()}`
  const base = markdown.replace(/\r\n/g, "\n").trimEnd()
  if (!base.trim()) return block
  return `${base}\n\n${block}`
}

export function removePromptSnippet(
  markdown: string,
  snippetLabels: readonly string[],
  labelToRemove: string,
): string {
  const target = labelToRemove.trim()
  const doc = parsePromptDocument(markdown, snippetLabels)
  const blocks = doc.blocks.filter((b) => !(b.kind === "snippet" && b.label.trim() === target))
  return serializePromptDocument({ blocks, trailing: blocks.length > 0 ? doc.trailing : "" })
}

export function mergePack(
  current: string[],
  additions: string[],
  available: HubSkill[],
) {
  const ids = new Set(available.map((x) => x.id))
  return [...new Set([...current, ...additions.filter((id) => ids.has(id))])]
}
export function withPlugins(
  draft: HubDraft,
  plugins: string[],
): Partial<HubDraft> {
  return {
    plugins,
    permissions: Object.fromEntries(
      plugins.map(
        (id) => [id, Object.hasOwn(draft.permissions, id) ? draft.permissions[id] ?? "ask" : "ask"] as const,
      ),
    ),
  }
}
export function promptPreview(draft: HubDraft, catalog: HubSkill[]) {
  return [
    draft.prompt,
    "## 已挂载 Skill 索引",
    ...draft.skills.map((id) => {
      const item = catalog.find((skill) => skill.id === id)
      return item
        ? `- ${item.label} [${item.category}]：${item.description}`
        : `- ${id}`
    }),
    "## 插件与 MCP 权限",
    ...draft.plugins.map(
      (id) => `- ${id}：${permissionLabels[draft.permissions[id] ?? "ask"]}`,
    ),
  ].join("\n")
}
