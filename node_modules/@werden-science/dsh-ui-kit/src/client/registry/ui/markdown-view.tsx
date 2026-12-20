"use client"

import * as React from "react"
import { CheckIcon, CopyIcon } from "lucide-react"
import { lexer, type Token, type Tokens } from "marked"

import {
  displayMathOnly,
  mathAtomIndexOf,
  protectMath,
  protectTableCitationPipes,
  restoreMath,
  type MathAtoms,
} from "../lib/markdown-source.ts"
import { cn } from "../lib/utils.ts"
import { Button } from "./button.tsx"
import {
  Citation,
  CitationBadge,
  type CitationAnchorItem,
} from "./citation-mark.tsx"
import {
  CodeBlock,
  CodeBlockActions,
  CodeBlockCopyButton,
  CodeBlockHeader,
  CodeBlockTitle,
} from "./code-block.tsx"
import { MathTex } from "./math-tex.tsx"
import {
  SegmentedControl,
  SegmentedControlItem,
} from "./segmented-control.tsx"

/**
 * Markdown 的三种界面：预览、可视化编辑、源码。
 *
 * 移植文献仓 `src/ui/vendor/zhunxing/markdown/renderer.tsx` 与预览壳 `MarkdownView`：
 * GFM 词法树变成 React 节点，不注入 HTML，远程图片默认关闭，公式走 KaTeX，
 * 支持学术引用角标 `[[cite:anchorId]]`、`[[paper:id|label]]` 与 `werden:` 协议链接。
 */

const INLINE_REF = /\[\[cite:(\s*(?:werden:anchor\/)?[A-Za-z0-9_.-]+(?:\s*,\s*(?:werden:anchor\/)?[A-Za-z0-9_.-]+)*\s*)\]\]|\[\[paper:([^\]|]+)\|([^\]]*)\]\]/gu
const WERDEN_PROTO = /^werden:(?:paper|anchor|survey|material|node|files?)\//i

export type MarkdownViewMode = "preview" | "visual" | "source"

/** occurrence 是文档内按阅读顺序从 0 计的角标序号，不是文献编号。 */
export type MarkdownCitationPosition = { blockId: string; occurrence: number }
/** 原始 source 的 UTF-16 半开区间，绝非格式化后 innerText 的位置。 */
export type MarkdownTextSelection = { start: number; end: number; quote: string }

type MarkdownViewProps = {
  source: string
  onChange?: (next: string) => void
  /** 为 true 时才加载 http(s) 图片。默认只显示替代文本。 */
  allowRemoteImages?: boolean
  /** Called only from parsed Markdown image tokens, never arbitrary HTML. */
  renderLocalImage?: (href: string, alt: string) => React.ReactNode
  /** Render HTML table fragments by rebuilding only standard table elements and text. */
  allowHtmlTables?: boolean
  /**
   * 标题视觉层级偏移。0 表示 `#` 仍是 h1。
   * 文献仓右栏预览用 3，让窄栏里的一级标题从 h4 起排。
   */
  headingOffset?: number
  /** 显示预览、可视化编辑、源码三种界面。 */
  sourceToggle?: boolean
  mode?: MarkdownViewMode
  defaultMode?: MarkdownViewMode
  onModeChange?: (mode: MarkdownViewMode) => void
  /** 正文内 `[[cite:anchorId]]` 关联的四态原文锚点字典 */
  citations?: Record<string, CitationAnchorItem>
  /** 点击引用角标「对照原文」打开右侧详情栏 */
  onOpenCitation?: (citation: CitationAnchorItem) => void
  /** 提供时，点击只在当前段后展开；需要打开原文的动作由返回的内容提供。 */
  renderCitationDetail?: (citation: CitationAnchorItem, at: MarkdownCitationPosition) => React.ReactNode
  /** 受控展开；由调用方按文档版本保存。null 关闭，未传时由阅读器管理。 */
  expandedCitation?: number | null
  onExpandedCitationChange?: (occurrence: number | null) => void
  /** 外部定位指令：每次 `seq` 递增时，将第 `occurrence` 个角标滚入视口并短暂高亮。 */
  scrollToOccurrence?: { occurrence: number; seq: number } | null
  /** 仅只读预览。跨标记、公式、代码、链接或无可信源码范围的选择返回 null。 */
  onTextSelection?: (range: MarkdownTextSelection | null) => void
  /** 点击 `werden:` 协议链接或内联地址芯片 */
  onActivateLink?: (href: string) => void
  /** 首段放大首字，适合文献导语。 */
  dropCap?: boolean
  className?: string
}

interface InlineCitations {
  prefix: string
  expanded: number | undefined
  toggle: (index: number) => void
  render: NonNullable<MarkdownViewProps["renderCitationDetail"]>
}

interface RenderOptions {
  inLink?: boolean
  selectable?: boolean
  offsets?: ReturnType<typeof sourceOffsets>
  inline?: InlineCitations
  /** 此次纯渲染的局部游标。不同文档、两次渲染之间不共用。 */
  cursor?: { occurrence: number }
  block?: { id: string; detail?: React.ReactNode }
  allowRemoteImages: boolean
  renderLocalImage?: ((href: string, alt: string) => React.ReactNode) | undefined
  allowHtmlTables: boolean
  headingOffset: number
  citations?: Record<string, CitationAnchorItem> | undefined
  onOpenCitation?: ((citation: CitationAnchorItem) => void) | undefined
  onActivateLink?: ((href: string) => void) | undefined
  dropCap?: boolean
  dropCapGate?: { used: boolean }
}

function safeHref(href: string | undefined): string | undefined {
  return typeof href === "string" && /^https?:\/\//i.test(href) ? href : undefined
}

function headingLevel(depth: number, offset: number): 1 | 2 | 3 | 4 | 5 | 6 {
  const base = Math.min(Math.max(depth, 1), 6)
  const shifted = Math.min(Math.max(base + offset, 1), 6)
  if (
    shifted === 1 ||
    shifted === 2 ||
    shifted === 3 ||
    shifted === 4 ||
    shifted === 5 ||
    shifted === 6
  ) {
    return shifted
  }
  return 6
}

const HEADING_CLASS: Record<1 | 2 | 3 | 4 | 5 | 6, string> = {
  1: "m-0 text-2xl font-semibold tracking-tight text-balance text-foreground",
  2: "m-0 text-xl font-semibold tracking-tight text-foreground",
  3: "m-0 text-lg font-semibold text-foreground",
  4: "m-0 text-base font-semibold text-foreground",
  5: "m-0 text-sm font-medium text-foreground",
  6: "m-0 text-xs font-medium text-muted-foreground",
}

function renderCitationText(
  value: string,
  keyPrefix: string,
  options: RenderOptions,
  sourceStart?: number,
): React.ReactNode {
  if (options.inLink) return value
  const parts: React.ReactNode[] = []
  const source = value
  function literal(start: number, end = source.length) {
    const part = source.slice(start, end)
    if (sourceStart === undefined || !options.offsets) return part
    let position = sourceStart + start
    return part.split("\n").map((line, index) => {
      const offset = options.offsets?.original(position)
      position += line.length + 1
      return (
        <React.Fragment key={`${start}:${index}`}>
          {index > 0 && "\n"}
          {line !== "" && <span data-md-source-start={offset}>{line}</span>}
        </React.Fragment>
      )
    })
  }
  const expression = new RegExp(INLINE_REF.source, "gu")
  let last = 0
  let match: RegExpExecArray | null
  while ((match = expression.exec(source)) !== null) {
    if (match.index > last) parts.push(literal(last, match.index))
    const citeIds = match[1]
    if (citeIds !== undefined) {
      const ids = citeIds
        .split(",")
        .map((item) => item.trim().replace(/^werden:anchor\//u, ""))
        .filter(Boolean)
      parts.push(
        <React.Fragment key={`${keyPrefix}:cite:${match.index}`}>
          {ids.map((id, subIdx) => {
            const found = options.citations && Object.hasOwn(options.citations, id) ? options.citations[id] : undefined
            const { block, cursor, inline } = options
            const occurrence = cursor ? cursor.occurrence++ : undefined
            if (found && inline && block && occurrence !== undefined) {
              const expanded = inline.expanded === occurrence
              const detailId = `${inline.prefix}-evidence-${occurrence}`
              if (expanded) {
                block.detail = (
                  <aside
                    key={detailId}
                    id={detailId}
                    data-slot="markdown-citation-detail"
                    data-occurrence={occurrence}
                    aria-label={found.paperTitle}
                    className="min-w-0 rounded-md bg-muted/50 p-3 text-sm leading-relaxed wrap-anywhere"
                  >
                    {inline.render(found, { blockId: block.id, occurrence })}
                  </aside>
                )
              }
              return (
                <span
                  key={`${id}-${subIdx}`}
                  data-cite-occurrence={occurrence}
                  className="inline-flex rounded-sm transition-shadow duration-200 motion-reduce:transition-none data-[highlighted=true]:ring-2 data-[highlighted=true]:ring-ring data-[highlighted=true]:ring-offset-1"
                >
                  <CitationBadge
                    citation={found}
                    disclosure={{ id: detailId, expanded }}
                    onOpenDetail={() => inline.toggle(occurrence)}
                  />
                </span>
              )
            }
            if (found) {
              return (
                <span
                  key={`${id}-${subIdx}`}
                  data-cite-occurrence={occurrence}
                  className="inline-flex rounded-sm transition-shadow duration-200 motion-reduce:transition-none data-[highlighted=true]:ring-2 data-[highlighted=true]:ring-ring data-[highlighted=true]:ring-offset-1"
                >
                  <CitationBadge
                    citation={found}
                    {...(options.onOpenCitation
                      ? { onOpenDetail: options.onOpenCitation }
                      : {})}
                  />
                </span>
              )
            }
            return (
              <Citation
                key={`${id}-${subIdx}`}
                index={0}
                label={`[${id}]`}
                title={id}
                tone="muted"
                sourceState="pending"
              />
            )
          })}
        </React.Fragment>
      )
    } else {
      const id = match[2] ?? ""
      const label = match[3] ?? ""
      const Chip = options.onActivateLink ? "button" : "span"
      parts.push(
        <Chip
          {...(options.onActivateLink ? { type: "button" as const, onClick: () => options.onActivateLink?.(`werden:paper/${encodeURIComponent(id)}`) } : {})}
          key={`${keyPrefix}:paper:${match.index}`}
          data-slot="markdown-citation"
          title={id}
          className="mx-0.5 inline-flex rounded-md bg-secondary px-1.5 py-0.5 align-baseline text-xs text-secondary-foreground"
        >
          {label || id}
        </Chip>
      )
    }
    last = match.index + match[0].length
  }
  if (parts.length === 0) return literal(0)
  if (last < source.length) parts.push(literal(last))
  return parts
}

function renderMathText(
  value: string,
  atoms: MathAtoms,
  keyPrefix: string,
  options: RenderOptions,
  sourceStart?: number,
): React.ReactNode {
  let offset = sourceStart
  const parts = String(value ?? "").split(new RegExp(`(${atoms.tokenSource})`, "gu"))
  return parts.map((part, index) => {
    const atomIndex = mathAtomIndexOf(part, atoms)
    if (atomIndex !== null) {
      const atom = atoms[atomIndex]
      if (atom !== undefined) {
        if (offset !== undefined) offset += atom.raw.length
        return (
          <MathTex
            key={`${keyPrefix}:math:${index}`}
            tex={atom.tex}
            display={atom.display}
          />
        )
      }
    }
    if (part === "") return null
    const restored = restoreMath(part, atoms)
    const start = offset
    if (offset !== undefined) offset += restored.length
    return (
      <React.Fragment key={`${keyPrefix}:text:${index}`}>
        {renderCitationText(restored, `${keyPrefix}:${index}`, options, start)}
      </React.Fragment>
    )
  })
}

const HEADING_TAG = {
  1: "h1",
  2: "h2",
  3: "h3",
  4: "h4",
  5: "h5",
  6: "h6",
} as const

type InlineWrap = "mark" | "underline" | "small"

const WRAP_TAG: Record<string, InlineWrap> = { mark: "mark", u: "underline", small: "small" }

function foldInline(tokens: Token[], offsets?: RenderOptions["offsets"]): Token[] {
  const out: Token[] = []
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]
    if (!token) continue
    if (token.type === "text" && !token.tokens && token.text.includes("==")) {
      const base = offsets?.tokens.get(token)
      let consumed = 0
      const parts = token.text.split(/(==[^=\n]+==)/g)
      for (const part of parts) {
        const marked = /^==([^=\n]+)==$/.exec(part)
        if (marked?.[1]) {
          const inner: Token = { type: "text", raw: marked[1], text: marked[1] }
          if (base !== undefined) offsets?.tokens.set(inner, base + consumed + 2)
          out.push({
            type: "mark",
            raw: part,
            text: marked[1],
            tokens: [inner],
          } as Token)
        } else if (part !== "") {
          const piece: Token = { ...token, raw: part, text: part }
          if (base !== undefined) offsets?.tokens.set(piece, base + consumed)
          out.push(piece)
        }
        consumed += part.length
      }
      continue
    }
    if (token.type === "html") {
      const open = /^<([a-z0-9]+)>$/i.exec(token.raw.trim())
      const wrap = open?.[1] ? WRAP_TAG[open[1].toLowerCase()] : undefined
      if (wrap) {
        const close = `</${open?.[1]?.toLowerCase()}>`
        const inner: Token[] = []
        let cursor = index + 1
        let found = false
        for (; cursor < tokens.length; cursor += 1) {
          const next = tokens[cursor]
          if (next?.type === "html" && next.raw.trim().toLowerCase() === close) {
            found = true
            break
          }
          if (next) inner.push(next)
        }
        if (found) {
          out.push({ type: wrap, raw: token.raw, text: "", tokens: foldInline(inner, offsets) } as Token)
          index = cursor
          continue
        }
      }
    }
    if ("tokens" in token && Array.isArray(token.tokens)) {
      out.push({ ...token, tokens: foldInline(token.tokens, offsets) })
    } else {
      out.push(token)
    }
  }
  return out
}

function renderWrapped(
  kind: InlineWrap,
  key: string,
  tokens: Token[] | undefined,
  atoms: MathAtoms,
  options: RenderOptions
) {
  const children = renderTokens(tokens ?? [], key, atoms, options)
  switch (kind) {
    case "mark":
      return (
        <mark key={key} className="rounded-sm bg-primary/15 px-0.5 text-foreground">
          {children}
        </mark>
      )
    case "underline":
      return (
        <u key={key} className="underline underline-offset-4">
          {children}
        </u>
      )
    case "small":
      return (
        <small key={key} className="text-xs text-muted-foreground">
          {children}
        </small>
      )
    default: {
      const unreachable: never = kind
      return unreachable
    }
  }
}

function renderToken(
  token: Token,
  key: string,
  atoms: MathAtoms,
  options: RenderOptions
): React.ReactNode {
  const kind = token.type as string
  if (kind === "mark" || kind === "underline" || kind === "small") {
    return renderWrapped(kind, key, "tokens" in token ? token.tokens : undefined, atoms, options)
  }
  switch (token.type) {
    case "space":
    case "def":
      return null
    case "heading": {
      const depth = Math.min(Math.max(token.depth, 1), 6)
      const level = headingLevel(token.depth, options.headingOffset)
      const Tag = HEADING_TAG[level]
      return (
        <Tag
          key={key}
          data-md-depth={options.headingOffset === 0 ? undefined : depth}
          className={HEADING_CLASS[level]}
        >
          {renderTokens(token.tokens ?? [], key, atoms, options)}
        </Tag>
      )
    }
    case "paragraph": {
      const only = displayMathOnly(token.text, atoms)
      if (only !== null) {
        return (
          <div key={key} data-slot="markdown-math-paragraph">
            <MathTex tex={only.tex} display />
          </div>
        )
      }
      const drop =
        options.dropCap && options.dropCapGate && !options.dropCapGate.used
          ? ((options.dropCapGate.used = true), true)
          : false
      return (
        <p
          key={key}
          className={cn(
            "m-0 text-sm leading-relaxed",
            drop &&
              "first-letter:float-start first-letter:me-2 first-letter:text-4xl first-letter:leading-none first-letter:font-semibold"
          )}
        >
          {renderTokens(token.tokens ?? [], key, atoms, options)}
        </p>
      )
    }
    case "text":
      return token.tokens ? (
        <React.Fragment key={key}>
          {renderTokens(token.tokens ?? [], key, atoms, options)}
        </React.Fragment>
      ) : (
        <React.Fragment key={key}>
          {renderMathText(token.text, atoms, key, options, options.offsets?.tokens.get(token))}
        </React.Fragment>
      )
    case "escape":
      return (
        <React.Fragment key={key}>{restoreMath(token.text, atoms)}</React.Fragment>
      )
    case "strong":
      return (
        <strong key={key} className="font-semibold text-foreground">
          {renderTokens(token.tokens ?? [], key, atoms, options)}
        </strong>
      )
    case "em":
      return (
        <em key={key} className="italic">
          {renderTokens(token.tokens ?? [], key, atoms, options)}
        </em>
      )
    case "del":
      return (
        <del key={key} className="text-muted-foreground line-through">
          {renderTokens(token.tokens ?? [], key, atoms, options)}
        </del>
      )
    case "codespan": {
      const text = restoreMath(token.text, atoms)
      if (!options.inLink && options.onActivateLink && WERDEN_PROTO.test(text)) {
        return (
          <button
            key={key}
            type="button"
            data-slot="thread-link"
            onClick={() => options.onActivateLink?.(text)}
            className="mx-0.5 inline-flex cursor-pointer items-center rounded-md border border-primary/30 bg-primary/8 px-1.5 py-0.5 font-mono text-xs text-primary outline-none transition-colors hover:bg-primary/15 focus-visible:ring-2 focus-visible:ring-ring"
          >
            {text}
          </button>
        )
      }
      return (
        <code
          key={key}
          className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground"
        >
          {text}
        </code>
      )
    }
    case "br":
      return <br key={key} />
    case "hr":
      return <hr key={key} className="border-border" />
    case "code": {
      const codeText = restoreMath(token.text, atoms)
      const lang = (token.lang || "").trim()
      return (
        <CodeBlock key={key} size="sm" data-slot="markdown-code" data-lang={lang || undefined}>
          <CodeBlockHeader>
            <CodeBlockTitle>{lang || "code"}</CodeBlockTitle>
            <CodeBlockActions>
              <CodeBlockCopyButton value={codeText} />
            </CodeBlockActions>
          </CodeBlockHeader>
          <pre className="m-0 overflow-x-auto p-3 font-mono text-xs leading-relaxed text-foreground">
            <code>{codeText}</code>
          </pre>
        </CodeBlock>
      )
    }
    case "blockquote":
      return (
        <blockquote
          key={key}
          className="m-0 rounded-r-lg border-s-2 border-primary/45 bg-muted/30 py-1.5 ps-4 pe-2 text-muted-foreground italic"
        >
          {renderTokens(token.tokens ?? [], key, atoms, options)}
        </blockquote>
      )
    case "link": {
      const rawHref = typeof token.href === "string" ? token.href : ""
      const children = renderTokens(token.tokens ?? [], key, atoms, { ...options, inLink: true })
      if (rawHref.startsWith("werden:") && options.onActivateLink) {
        return (
          <button
            key={key}
            type="button"
            data-slot="thread-link"
            onClick={() => options.onActivateLink?.(rawHref)}
            className="inline cursor-pointer rounded-sm font-medium text-primary underline underline-offset-2 outline-none hover:text-primary/80 focus-visible:ring-2 focus-visible:ring-ring"
          >
            {children}
          </button>
        )
      }
      const href = safeHref(token.href)
      return href ? (
        <a
          key={key}
          href={href}
          target="_blank"
          rel="noreferrer noopener"
          className="font-medium text-primary underline underline-offset-4 hover:text-primary/80"
        >
          {children}
        </a>
      ) : (
        <span key={key} title={token.href}>
          {children}
        </span>
      )
    }
    case "image": {
      const href = safeHref(token.href)
      const alt = restoreMath(token.text, atoms) || "图片"
      const local = options.renderLocalImage?.(token.href, alt)
      if (local != null) return <React.Fragment key={key}>{local}</React.Fragment>
      if (options.allowRemoteImages && href !== undefined) {
        return (
          // 远程图只有调用方显式打开才请求，并带 no-referrer。
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={key}
            src={href}
            alt={alt}
            title={token.href}
            loading="lazy"
            referrerPolicy="no-referrer"
            className="h-auto max-w-full rounded-lg"
          />
        )
      }
      return (
        <span key={key} data-slot="markdown-image" title={token.href} className="text-muted-foreground">
          {alt}
        </span>
      )
    }
    case "list": {
      const items = token.items.map((item: Tokens.ListItem, index: number) => (
        <li
          key={`${key}:${index}`}
          className={item.task ? "list-none" : undefined}
        >
          {renderTokens(item.tokens ?? [], `${key}:${index}`, atoms, options)}
        </li>
      ))
      if (token.ordered) {
        const start =
          typeof token.start === "number" && token.start !== 1 ? token.start : undefined
        return (
          <ol key={key} start={start} className="m-0 list-decimal space-y-1.5 ps-5">
            {items}
          </ol>
        )
      }
      return (
        <ul key={key} className="m-0 list-disc space-y-1.5 ps-5">
          {items}
        </ul>
      )
    }
    case "list_item":
      return (
        <React.Fragment key={key}>
          {renderTokens(token.tokens ?? [], key, atoms, options)}
        </React.Fragment>
      )
    case "table":
      return (
        <div
          key={key}
          data-slot="markdown-table"
          className="overflow-x-auto rounded-xl border border-border/80 bg-card"
        >
          <table className="w-full border-collapse text-xs">
            <thead className="bg-muted/50">
              <tr>
                {token.header.map((cell: Tokens.TableCell, index: number) => (
                  <th
                    key={`${key}:h:${index}`}
                    className={cn(
                      alignClass(cell.align ?? token.align[index] ?? null),
                      "font-semibold text-foreground"
                    )}
                  >
                    {renderTokens(cell.tokens, `${key}:h:${index}`, atoms, options)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {token.rows.map((row: Tokens.TableCell[], rowIndex: number) => (
                <tr key={`${key}:${rowIndex}`} className="even:bg-muted/50 last:[&>td]:border-b-0">
                  {row.map((cell: Tokens.TableCell, index: number) => (
                    <td
                      key={`${key}:${rowIndex}:${index}`}
                      className={alignClass(cell.align ?? token.align[index] ?? null)}
                    >
                      {renderTokens(
                        cell.tokens,
                        `${key}:${rowIndex}:${index}`,
                        atoms,
                        options
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )
    case "checkbox":
      return (
        <input
          key={key}
          type="checkbox"
          checked={token.checked}
          disabled
          readOnly
          aria-label={token.checked ? "已完成" : "未完成"}
          className="me-2 align-middle"
        />
      )
    case "html": {
      const html = restoreMath(token.text || token.raw, atoms)
      if ('block' in token && token.block && options.allowHtmlTables && /^\s*<table[\s>]/i.test(html)) {
        return <SafeHtmlTable key={key} source={html} renderImage={options.renderLocalImage} />
      }
      return (
        <span key={key}>{html}</span>
      )
    }
    default:
      return (
        <span key={key}>{restoreMath(rawOf(token), atoms)}</span>
      )
  }
}

const TABLE_TAGS = new Set(["table", "caption", "thead", "tbody", "tfoot", "tr", "th", "td", "br"])

function SafeHtmlTable({ source, renderImage }: {
  source: string
  renderImage: RenderOptions["renderLocalImage"]
}) {
  const [content, setContent] = React.useState<React.ReactNode>(null)
  React.useEffect(() => {
    // A detached template is inert. Never insert parsed input markup or its attributes.
    const template = document.createElement("template")
    template.innerHTML = source
    const table = Array.from(template.content.children).find((child) => child.localName === "table")
    const project = (node: Node, key: string, depth: number): React.ReactNode => {
      if (depth > 24) return null
      if (node.nodeType === Node.TEXT_NODE) return node.textContent
      if (node.nodeType !== Node.ELEMENT_NODE) return null
      const element = node as Element
      const tag = element.localName
      if (tag === "img") {
        const alt = element.getAttribute("alt") || "图片"
        return <React.Fragment key={key}>{renderImage?.(element.getAttribute("src") ?? "", alt) ?? alt}</React.Fragment>
      }
      if (["script", "style", "iframe", "object", "template"].includes(tag)) return null
      const children = Array.from(node.childNodes).map((child, index) => project(child, `${key}.${index}`, depth + 1))
      if (!TABLE_TAGS.has(tag)) return <React.Fragment key={key}>{children}</React.Fragment>
      if (tag === "br") return <br key={key} />
      const props: { key: string; colSpan?: number; rowSpan?: number } = { key }
      if (tag === "td" || tag === "th") {
        for (const [attr, prop] of [["colspan", "colSpan"], ["rowspan", "rowSpan"]] as const) {
          const value = Number(element.getAttribute(attr))
          if (Number.isInteger(value) && value > 0 && value <= 100) props[prop] = value
        }
      }
      return React.createElement(tag, props, children)
    }
    setContent(table ? project(table, "table", 0) : source)
  }, [source, renderImage])
  return <div data-slot="markdown-table" className="overflow-x-auto rounded-xl border border-border/80 bg-card text-xs">{content}</div>
}

function rawOf(token: Token): string {
  if ("raw" in token && typeof token.raw === "string") return token.raw
  if ("text" in token && typeof token.text === "string") return token.text
  return ""
}

function alignClass(align: "left" | "center" | "right" | null): string {
  const position =
    align === "center" ? "text-center" : align === "right" ? "text-right" : "text-left"
  return cn(
    "border-b border-border px-3 py-2 align-top font-normal",
    position
  )
}

function renderTokens(
  tokens: Token[],
  prefix: string,
  atoms: MathAtoms,
  options: RenderOptions
): React.ReactNode[] {
  let offset = 0
  const nodes: React.ReactNode[] = []
  for (const token of foldInline(tokens, options.offsets)) {
    const key = `${prefix}:${offset}:${token.type}`
    offset += "raw" in token && typeof token.raw === "string" ? token.raw.length : 0
    if (options.inline && (token.type === "paragraph" || token.type === "heading" || token.type === "table" || (token.type === "text" && token.tokens))) {
      const block: NonNullable<RenderOptions["block"]> = { id: `${options.inline.prefix}-${key}` }
      const node = renderToken(token, key, atoms, { ...options, block })
      nodes.push(<div key={key} id={block.id} data-slot="markdown-reading-block" className="min-w-0">{node}</div>)
      if (block.detail) nodes.push(block.detail)
    } else {
      const node = renderToken(token, key, atoms, options)
      if (node !== null && node !== undefined) nodes.push(node)
    }
  }
  return nodes
}

function renderMarkdown(source: string, options: RenderOptions): React.ReactNode {
  const { text, atoms } = protectMath(protectTableCitationPipes(source))
  const tokens = lexer(text, { gfm: true }) as Token[]
  return renderTokens(tokens, "md", atoms, {
    ...options,
    dropCapGate: { used: false },
    ...(options.inline ? { cursor: { occurrence: 0 } } : {}),
    ...(options.selectable ? { offsets: sourceOffsets(source, tokens, atoms) } : {}),
  })
}

/**
 * 仅从词法树顺序推进源码游标，不用 indexOf 猜测重复段落的位置。
 * marked 折叠 CRLF；表格预处理会转义引文里的竖线。遇到无法验证的变换即停止映射。
 */
function sourceOffsets(rawSource: string, tokens: Token[], atoms: MathAtoms) {
  const cr: number[] = []
  const source = rawSource.replace(/\r\n?/g, (eol, offset: number) => {
    if (eol.length === 2) cr.push(offset - cr.length)
    return "\n"
  })
  function original(position: number) {
    let lo = 0
    let hi = cr.length
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2)
      if (cr[mid]! < position) lo = mid + 1
      else hi = mid
    }
    return position + lo
  }
  const offsets = { tokens: new WeakMap<Token, number>(), original }
  let cursor = 0
  for (const block of tokens) {
    const start = cursor
    const raw = restoreMath(rawOf(block), atoms).replace(/\r\n?/g, "\n")
    for (let i = 0; i < raw.length; i++) {
      if (raw[i] === source[cursor]) {
        cursor++
      } else if (block.type !== "table" || raw[i] !== "\\" || raw[i + 1] !== "|" || source[cursor] !== "|") {
        return offsets
      }
    }
    if (block.type !== "paragraph" || !block.tokens) continue
    let position = start
    for (const child of block.tokens) {
      const literal = restoreMath(rawOf(child), atoms)
      if (position + literal.length > cursor || !source.startsWith(literal, position)) break
      if (child.type === "text" && child.raw === child.text) offsets.tokens.set(child, position)
      position += literal.length
    }
  }
  return offsets
}

export function readMarkdownSelection(root: HTMLElement, source: string): MarkdownTextSelection | null {
  const selection = root.ownerDocument.getSelection()
  if (!selection || selection.rangeCount !== 1 || selection.isCollapsed) return null
  const range = selection.getRangeAt(0)
  const text = range.startContainer
  if (text !== range.endContainer || text.nodeType !== text.TEXT_NODE || !root.contains(text)) return null
  const span = text.parentElement
  if (!span || span.closest('[data-slot="markdown-view-body"]') !== root || span.childNodes.length !== 1) return null
  const offset = Number(span.dataset.mdSourceStart)
  if (!Number.isSafeInteger(offset) || offset < 0) return null
  const start = offset + range.startOffset
  const end = offset + range.endOffset
  const quote = range.toString()
  if (!quote.trim() || source.slice(start, end) !== quote || /[\uD800-\uDFFF]/u.test(quote)) return null
  return { start, end, quote }
}

function guardLocalLinks(event: React.MouseEvent<HTMLElement>) {
  const target = event.target
  if (!(target instanceof Element)) return
  const anchor = target.closest("a")
  if (!anchor) return
  const href = anchor.getAttribute("href") ?? ""
  if (href === "" || href.startsWith("#")) event.preventDefault()
}

type MarkdownBlock =
  | { kind: "heading"; level: number; text: string }
  | { kind: "paragraph"; text: string }
  | { kind: "list"; ordered: boolean; items: string[] }
  | { kind: "quote"; text: string }
  | { kind: "code"; lang: string; text: string }
  | { kind: "math"; text: string }
  | { kind: "raw"; text: string }

function isBlockStart(line: string) {
  return (
    line.startsWith("```") ||
    line.trim() === "$$" ||
    line.startsWith("|") ||
    /^(#{1,6})\s+/.test(line) ||
    /^>\s?/.test(line) ||
    /^(\s*[-*+]|\s*\d+\.)\s+/.test(line)
  )
}

function parseBlocks(source: string): MarkdownBlock[] {
  const lines = source.split(/\r?\n/)
  const blocks: MarkdownBlock[] = []
  let index = 0
  while (index < lines.length) {
    const line = lines[index] ?? ""
    if (line.trim() === "") {
      index += 1
      continue
    }
    if (line.startsWith("```")) {
      const lang = line.slice(3).trim()
      const body: string[] = []
      index += 1
      while (index < lines.length && !(lines[index] ?? "").startsWith("```")) {
        body.push(lines[index] ?? "")
        index += 1
      }
      if (index < lines.length) index += 1
      blocks.push({ kind: "code", lang, text: body.join("\n") })
      continue
    }
    if (line.trim() === "$$") {
      const body: string[] = []
      index += 1
      while (index < lines.length && (lines[index] ?? "").trim() !== "$$") {
        body.push(lines[index] ?? "")
        index += 1
      }
      if (index < lines.length) index += 1
      blocks.push({ kind: "math", text: body.join("\n") })
      continue
    }
    if (line.startsWith("|")) {
      const body = [line]
      index += 1
      while (index < lines.length && (lines[index] ?? "").startsWith("|")) {
        body.push(lines[index] ?? "")
        index += 1
      }
      blocks.push({ kind: "raw", text: body.join("\n") })
      continue
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line)
    if (heading) {
      blocks.push({ kind: "heading", level: heading[1]?.length ?? 1, text: heading[2] ?? "" })
      index += 1
      continue
    }
    if (/^>\s?/.test(line)) {
      const body: string[] = []
      while (index < lines.length && /^>\s?/.test(lines[index] ?? "")) {
        body.push((lines[index] ?? "").replace(/^>\s?/, ""))
        index += 1
      }
      blocks.push({ kind: "quote", text: body.join("\n") })
      continue
    }
    if (/^(\s*[-*+]|\s*\d+\.)\s+/.test(line)) {
      const ordered = /^\s*\d+\./.test(line)
      const items: string[] = []
      while (index < lines.length && /^(\s*[-*+]|\s*\d+\.)\s+/.test(lines[index] ?? "")) {
        items.push((lines[index] ?? "").replace(/^(\s*[-*+]|\s*\d+\.)\s+/, ""))
        index += 1
      }
      blocks.push({ kind: "list", ordered, items })
      continue
    }
    const paragraph = [line]
    index += 1
    while (index < lines.length) {
      const next = lines[index] ?? ""
      if (next.trim() === "" || isBlockStart(next)) break
      paragraph.push(next)
      index += 1
    }
    blocks.push({ kind: "paragraph", text: paragraph.join("\n") })
  }
  return blocks
}

function serializeBlocks(blocks: MarkdownBlock[]): string {
  return blocks
    .map((block) => {
      switch (block.kind) {
        case "heading":
          return `${"#".repeat(block.level)} ${block.text}`
        case "paragraph":
          return block.text
        case "quote":
          return block.text
            .split("\n")
            .map((line) => `> ${line}`)
            .join("\n")
        case "list":
          return block.items
            .map((item, itemIndex) => (block.ordered ? `${itemIndex + 1}. ${item}` : `- ${item}`))
            .join("\n")
        case "code":
          return `\`\`\`${block.lang}\n${block.text}\n\`\`\``
        case "math":
          return `$$\n${block.text}\n$$`
        case "raw":
          return block.text
        default: {
          const unreachable: never = block
          return unreachable
        }
      }
    })
    .join("\n\n")
}

function blockSource(block: MarkdownBlock): string {
  switch (block.kind) {
    case "list":
      return block.items.join("\n")
    case "heading":
    case "paragraph":
    case "quote":
    case "code":
    case "math":
    case "raw":
      return block.text
    default: {
      const unreachable: never = block
      return unreachable
    }
  }
}

function withBlockText(block: MarkdownBlock, text: string): MarkdownBlock {
  switch (block.kind) {
    case "list":
      return { ...block, items: text.split("\n") }
    case "heading":
    case "paragraph":
    case "quote":
    case "code":
    case "math":
    case "raw":
      return { ...block, text }
    default: {
      const unreachable: never = block
      return unreachable
    }
  }
}

const INSERTS: Array<{ id: string; label: string; block: MarkdownBlock }> = [
  { id: "heading", label: "标题", block: { kind: "heading", level: 2, text: "新标题" } },
  { id: "paragraph", label: "段落", block: { kind: "paragraph", text: "写一段。" } },
  { id: "list", label: "列表", block: { kind: "list", ordered: false, items: ["新的一项"] } },
  { id: "quote", label: "引用", block: { kind: "quote", text: "引文" } },
  { id: "code", label: "代码", block: { kind: "code", lang: "", text: "" } },
  { id: "math", label: "公式", block: { kind: "math", text: "E = mc^2" } },
]

function MarkdownVisualEditor({
  source,
  onChange,
  options,
}: {
  source: string
  onChange: (next: string) => void
  options: RenderOptions
}) {
  const [blocks, setBlocks] = React.useState(() => parseBlocks(source))
  const [active, setActive] = React.useState<number | null>(null)
  const emitted = React.useRef(source)

  React.useEffect(() => {
    if (source === emitted.current) return
    emitted.current = source
    setBlocks(parseBlocks(source))
  }, [source])

  function commit(next: MarkdownBlock[]) {
    setBlocks(next)
    const text = serializeBlocks(next)
    emitted.current = text
    onChange(text)
  }

  return (
    <div data-slot="markdown-visual" className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap gap-1">
        {INSERTS.map((insert) => (
          <Button
            key={insert.id}
            type="button"
            variant="outline"
            size="xs"
            onClick={() => {
              const next = [...blocks, insert.block]
              commit(next)
              setActive(next.length - 1)
            }}
          >
            {insert.label}
          </Button>
        ))}
      </div>
      {blocks.length === 0 ? (
        <p className="m-0 text-sm text-muted-foreground">还没有内容。从上面加一块。</p>
      ) : (
        blocks.map((block, index) => {
          const editing = active === index
          return (
            <div key={`${block.kind}-${index}`} className="min-w-0">
              {editing ? (
                <textarea
                  aria-label={`编辑第 ${index + 1} 块`}
                  value={blockSource(block)}
                  rows={Math.min(8, Math.max(3, blockSource(block).split("\n").length))}
                  onChange={(event) =>
                    commit(
                      blocks.map((item, itemIndex) =>
                        itemIndex === index ? withBlockText(item, event.target.value) : item
                      )
                    )
                  }
                  onBlur={() => setActive(null)}
                  autoFocus
                  className="w-full resize-none rounded-lg border bg-background px-3 py-2 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              ) : (
                <div
                  role="group"
                  tabIndex={0}
                  onClick={(event) => {
                    const target = event.target
                    if (!(target instanceof Element)) return
                    if (target.closest("button, a, input, textarea")) return
                    setActive(index)
                  }}
                  onKeyDown={(event) => {
                    if (event.target !== event.currentTarget) return
                    if (event.key !== "Enter" && event.key !== " ") return
                    event.preventDefault()
                    setActive(index)
                  }}
                  className="w-full cursor-text rounded-lg px-1 py-1 text-left outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <article className="prose-cjk flex min-w-0 flex-col gap-2 text-sm text-foreground">
                    {renderMarkdown(serializeBlocks([block]), options)}
                  </article>
                </div>
              )}
            </div>
          )
        })
      )}
    </div>
  )
}

function isMarkdownMode(value: string | undefined): value is MarkdownViewMode {
  return value === "preview" || value === "visual" || value === "source"
}

function MarkdownView({
  source,
  onChange,
  allowRemoteImages = false,
  renderLocalImage,
  allowHtmlTables = false,
  headingOffset = 0,
  sourceToggle = false,
  mode: modeProp,
  defaultMode = "preview",
  onModeChange,
  citations,
  onOpenCitation,
  renderCitationDetail,
  expandedCitation,
  onExpandedCitationChange,
  scrollToOccurrence,
  onTextSelection,
  onActivateLink,
  dropCap = false,
  className,
}: MarkdownViewProps) {
  const rootRef = React.useRef<HTMLDivElement | null>(null)
  const [internalMode, setInternalMode] = React.useState<MarkdownViewMode>(defaultMode)
  const [draft, setDraft] = React.useState(source)
  const [copied, setCopied] = React.useState(false)
  const mode = modeProp ?? internalMode
  const offset = Number.isFinite(headingOffset) ? Math.trunc(headingOffset) : 0

  React.useEffect(() => {
    setDraft(source)
  }, [source])

  React.useEffect(() => {
    if (!scrollToOccurrence || mode !== "preview") return
    const root = rootRef.current
    if (!root) return
    const target = root.querySelector<HTMLElement>(
      `[data-cite-occurrence="${scrollToOccurrence.occurrence}"]`
    )
    if (!target) return
    const reduced =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    target.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "center" })
    target.dataset.highlighted = "true"
    const timer = window.setTimeout(() => {
      delete target.dataset.highlighted
    }, 1500)
    return () => {
      window.clearTimeout(timer)
      delete target.dataset.highlighted
    }
  }, [scrollToOccurrence, mode, source])

  function commit(next: string) {
    setDraft(next)
    onChange?.(next)
  }

  function selectMode(next: MarkdownViewMode) {
    if (modeProp === undefined) setInternalMode(next)
    onModeChange?.(next)
  }

  const prefix = React.useId()
  const [evidence, setEvidence] = React.useState<{ source: string; index: number }>()
  const selectable = !!onTextSelection && !onChange && !sourceToggle
  const readSource = selectable || (renderCitationDetail && !sourceToggle) ? source : draft
  const inline = React.useMemo<InlineCitations | undefined>(() => {
    if (!renderCitationDetail || (sourceToggle && mode !== "preview")) return undefined
    const active = expandedCitation !== undefined
      ? expandedCitation ?? undefined
      : evidence?.source === readSource ? evidence.index : undefined
    return {
      prefix,
      render: renderCitationDetail,
      expanded: active,
      toggle: (index) => {
        const next = index === active ? null : index
        if (expandedCitation === undefined) setEvidence(next === null ? undefined : { source: readSource, index: next })
        onExpandedCitationChange?.(next)
      },
    }
  }, [renderCitationDetail, prefix, readSource, evidence, expandedCitation, onExpandedCitationChange, sourceToggle, mode])

  const renderOptions = React.useMemo<RenderOptions>(
    () => ({
      allowRemoteImages,
      renderLocalImage,
      allowHtmlTables,
      headingOffset: offset,
      citations,
      onOpenCitation,
      onActivateLink,
      selectable,
      dropCap,
      ...(inline ? { inline } : {}),
    }),
    [allowRemoteImages, allowHtmlTables, renderLocalImage, citations, offset, onActivateLink, onOpenCitation, inline, selectable, dropCap]
  )
  const body = React.useMemo(
    () => renderMarkdown(readSource, renderOptions),
    [readSource, renderOptions]
  )
  const lineCount = draft.split(/\r?\n/u).length
  const empty = readSource.trim() === ""
  const readSelection = selectable ? (event: React.SyntheticEvent<HTMLElement>) => {
    onTextSelection(readMarkdownSelection(event.currentTarget, source))
  } : undefined

  return (
    <div
      ref={rootRef}
      data-slot="markdown-view"
      data-mode={mode}
      className={cn(
        "flex min-w-0 flex-col gap-3",
        sourceToggle && "rounded-xl border bg-card p-3 text-card-foreground",
        className
      )}
    >
      {sourceToggle ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-muted-foreground">Markdown</span>
          <div className="flex items-center gap-1.5">
            <SegmentedControl
              aria-label="Markdown 显示方式"
              className="w-auto"
              selectedKeys={new Set([mode])}
              onSelectionChange={(keys) => {
                const next = keys.values().next().value
                if (isMarkdownMode(next)) selectMode(next)
              }}
            >
              <SegmentedControlItem id="preview" className="px-2 text-xs">
                预览
              </SegmentedControlItem>
              <SegmentedControlItem id="visual" className="px-2 text-xs">
                可视化
              </SegmentedControlItem>
              <SegmentedControlItem id="source" className="px-2 text-xs">
                源码
              </SegmentedControlItem>
            </SegmentedControl>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={copied ? "已复制" : "复制源码"}
              onClick={() => {
                const clipboard = typeof navigator === "undefined" ? undefined : navigator.clipboard
                if (clipboard === undefined) return
                void clipboard.writeText(draft).then(
                  () => {
                    setCopied(true)
                    window.setTimeout(() => setCopied(false), 1400)
                  },
                  () => setCopied(false)
                )
              }}
            >
              {copied ? <CheckIcon /> : <CopyIcon />}
            </Button>
          </div>
        </div>
      ) : null}
      {mode === "source" ? (
        <div className="flex min-w-0 flex-col gap-1.5">
          <span className="text-xs text-muted-foreground tabular-nums">
            {lineCount.toLocaleString("zh-CN")} 行
          </span>
          {onChange ? (
            <textarea
              aria-label="Markdown 源码"
              data-slot="markdown-source"
              value={draft}
              onChange={(event) => commit(event.target.value)}
              className="min-h-40 w-full resize-y rounded-lg bg-muted/70 p-3 font-mono text-xs text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          ) : (
            <pre
              data-slot="markdown-source"
              className="m-0 overflow-x-auto whitespace-pre-wrap rounded-lg bg-muted/70 p-3 font-mono text-xs text-foreground"
            >
              {draft}
            </pre>
          )}
        </div>
      ) : mode === "visual" ? (
        <MarkdownVisualEditor source={draft} onChange={commit} options={renderOptions} />
      ) : empty ? (
        <p className="m-0 text-sm text-muted-foreground">没有可渲染的 Markdown。</p>
      ) : (
        <article
          data-slot="markdown-view-body"
          className="prose-cjk flex min-w-0 flex-col gap-3 text-sm text-foreground"
          onClick={guardLocalLinks}
          onPointerUp={readSelection}
          onKeyUp={readSelection}
        >
          {body}
        </article>
      )}
    </div>
  )
}

export type { MarkdownViewProps }
export { MarkdownView }
