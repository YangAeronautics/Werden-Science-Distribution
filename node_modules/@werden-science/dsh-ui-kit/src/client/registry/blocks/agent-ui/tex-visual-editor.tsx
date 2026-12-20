"use client"

import * as React from "react"

import {
  parseInlines,
  parseTexDocument,
  previewMath,
  replaceRange,
  resolveTexPath,
  type TexArg,
  type TexBlock,
  type TexDocument,
  type TexInline,
} from "../../lib/tex-document.ts"
import { cn } from "../../lib/utils.ts"
import { Button } from "../../ui/button.tsx"
import { Label } from "../../ui/label.tsx"
import { MathTex } from "../../ui/math-tex.tsx"

/**
 * 可视化 TeX 编辑。
 *
 * 包的是文献仓 `TexReadableEditor` 的可复用契约，不是整间论文工作室：
 * `.tex` 仍是唯一原文，纸面只是投影，光标落在字上即写回同一段字节。
 * 导言、题头、章节、公式、列表、三线表、插图路径和源码岛都可以直接改。
 * 多文件只在调用方传入 `files` 时展开 `\input` / `\include`。
 * 不读参考文献库，不接审阅建议，也不编译 PDF。
 */

const CLASS_PRESETS = [
  "article",
  "ctexart",
  "IEEEtran",
  "acmart",
  "elsarticle",
  "revtex4-2",
  "llncs",
]

const INSERTS = [
  { id: "section", label: "章节", snippet: "\\section{新章节}\n" },
  { id: "paragraph", label: "段落", snippet: "在这里写下一段。\n" },
  { id: "equation", label: "公式", snippet: "\\begin{equation}\n  \n\\end{equation}\n" },
  { id: "list", label: "列表", snippet: "\\begin{itemize}\n  \\item \n\\end{itemize}\n" },
  {
    id: "table",
    label: "三线表",
    snippet:
      "\\begin{tabular}{ll}\n\\toprule\n项目 & 取值 \\\\\n\\midrule\n甲 & 1 \\\\\n\\bottomrule\n\\end{tabular}\n",
  },
] as const

const TEX_SKELETON = `\\documentclass{article}
\\usepackage{amsmath}
\\usepackage{booktabs}
\\begin{document}

\\section{引言}

\\end{document}
`

type TexVisualEditorProps = {
  source: string
  path?: string
  files?: Readonly<Record<string, string>>
  onChange?: (next: string) => void
  onChangeFile?: (file: string, next: string) => void
  onSave?: () => void
  hideSource?: boolean
  className?: string
}

function TexVisualEditor({
  source,
  path = "main.tex",
  files,
  onChange,
  onChangeFile,
  onSave,
  hideSource = false,
  className,
}: TexVisualEditorProps) {
  const sourceId = React.useId()
  const [viewPath, setViewPath] = React.useState(path)
  const fileNames = [path, ...Object.keys(files ?? {}).filter((name) => name !== path)]
  const activeFile = fileNames.includes(viewPath) ? viewPath : path
  const activeSource = activeFile === path ? source : (files?.[activeFile] ?? "")
  const lineCount = source.split(/\r?\n/u).length

  const commitFile = (file: string, next: string) => {
    if (file === path) onChange?.(next)
    else onChangeFile?.(file, next)
  }

  return (
    <div
      data-slot="block-tex-visual"
      className={cn(
        "@container/tex flex h-[560px] w-full min-w-0 flex-col overflow-hidden rounded-xl border bg-background",
        className
      )}
      onKeyDown={(event) => {
        if ((event.metaKey || event.ctrlKey) && event.key === "s") {
          event.preventDefault()
          onSave?.()
        }
      }}
    >
      <div className="flex shrink-0 items-center justify-between gap-3 border-b px-3 py-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">可视化 TeX</p>
          <p className="truncate font-mono text-xs text-muted-foreground">{path}</p>
        </div>
        <span className="tabular-nums text-xs text-muted-foreground">
          {lineCount.toLocaleString("zh-CN")} 行
        </span>
      </div>
      <div className="flex min-h-0 flex-1 flex-col @3xl/tex:flex-row">
        <div className="min-h-0 flex-1 overflow-auto">
          <TexSurface
            source={source}
            path={path}
            {...(files ? { files } : {})}
            {...(onChange ? { onChange } : {})}
            {...(onChangeFile ? { onChangeFile } : {})}
            stack={[]}
            variant="entry"
          />
        </div>
        {!hideSource ? (
        <aside className="flex h-40 w-full shrink-0 flex-col gap-2 overflow-auto border-t p-3 @3xl/tex:h-auto @3xl/tex:w-72 @3xl/tex:border-s @3xl/tex:border-t-0">
          <Label htmlFor={sourceId}>源码</Label>
          {fileNames.length > 1 ? (
            <select
              aria-label="源码文件"
              value={activeFile}
              onChange={(event) => setViewPath(event.target.value)}
              className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm text-foreground"
            >
              {fileNames.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          ) : null}
          <p className="text-xs text-muted-foreground">
            纸面和这里改的是同一份字符串。
          </p>
          <TexArea
            id={sourceId}
            rows={12}
            value={activeSource}
            readOnly={activeFile === path ? !onChange : !onChangeFile}
            spellCheck={false}
            aria-label={`${activeFile} 源码`}
            onChange={(event) => commitFile(activeFile, event.target.value)}
          />
        </aside>
        ) : null}
      </div>
    </div>
  )
}

function TexSurface({
  source,
  path,
  files,
  onChange,
  onChangeFile,
  stack,
  variant,
}: {
  source: string
  path: string
  files?: Readonly<Record<string, string>>
  onChange?: (next: string) => void
  onChangeFile?: (file: string, next: string) => void
  stack: string[]
  variant: "entry" | "include"
}) {
  const doc = React.useMemo(() => parseTexDocument(source), [source])
  const numbers = React.useMemo(() => headingNumbers(doc.blocks), [doc.blocks])
  const editable = onChange !== undefined

  if (variant === "entry" && source.trim() === "") {
    return (
      <div className="flex flex-col items-start gap-3 p-4">
        <p className="m-0 text-sm text-muted-foreground">
          还没有 TeX。纸面按源码投影，写回的仍是这一份字符串。
        </p>
        {editable ? (
          <Button type="button" onClick={() => onChange(TEX_SKELETON)}>
            从论文骨架开始
          </Button>
        ) : null}
      </div>
    )
  }

  return (
    <div
      data-slot={variant === "include" ? "tex-included-file" : "tex-paper"}
      data-tex-path={path}
      className="mx-auto flex w-full max-w-prose flex-col gap-5 p-4"
    >
      {variant === "include" ? (
        <p className="m-0 truncate font-mono text-xs text-muted-foreground">{path}</p>
      ) : (
        <PreambleCard source={source} doc={doc} {...(onChange ? { onChange } : {})} />
      )}
      {variant === "entry" ||
      doc.frontmatter.title ||
      doc.frontmatter.author ||
      doc.frontmatter.date ? (
      <header className="group flex flex-col items-center gap-2 text-center">
        <FrontField
          label="题名"
          missingLabel="添加题名"
          command="title"
          arg={doc.frontmatter.title}
          source={source}
          doc={doc}
          {...(onChange ? { onChange } : {})}
          prominent
          allowInsert={variant === "entry"}
        />
        <div className="flex flex-wrap items-center justify-center gap-3">
          <FrontField
            label="作者"
            missingLabel="添加作者"
            command="author"
            arg={doc.frontmatter.author}
            source={source}
            doc={doc}
            {...(onChange ? { onChange } : {})}
            allowInsert={variant === "entry"}
          />
          <FrontField
            label="日期"
            missingLabel="添加日期"
            command="date"
            arg={doc.frontmatter.date}
            source={source}
            doc={doc}
            {...(onChange ? { onChange } : {})}
            allowInsert={variant === "entry"}
          />
        </div>
      </header>
      ) : null}
      <div className="flex flex-col gap-4">
        {doc.blocks.map((block, index) => (
          <BlockView
            key={`${block.kind}-${block.start}`}
            block={block}
            source={source}
            path={path}
            {...(files ? { files } : {})}
            {...(onChange ? { onChange } : {})}
            {...(onChangeFile ? { onChangeFile } : {})}
            stack={stack}
            number={numbers.get(index) ?? ""}
          />
        ))}
      </div>
      {variant === "entry" && editable ? (
        <div className="flex flex-wrap gap-2">
          {INSERTS.map((item) => (
            <Button
              key={item.id}
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onChange(insertSnippet(source, doc, item.snippet))}
            >
              {item.label}
            </Button>
          ))}
        </div>
      ) : null}
    </div>
  )
}

function BlockView({
  block,
  source,
  path,
  files,
  onChange,
  onChangeFile,
  stack,
  number,
}: {
  block: TexBlock
  source: string
  path: string
  files?: Readonly<Record<string, string>>
  onChange?: (next: string) => void
  onChangeFile?: (file: string, next: string) => void
  stack: string[]
  number: string
}) {
  const inlines = (nodes: TexInline[]) => (
    <InlineView nodes={nodes} source={source} {...(onChange ? { onChange } : {})} />
  )
  return <div className="flex flex-col gap-1">{renderBlockBody()}</div>

  function renderBlockBody(): React.ReactNode {
  switch (block.kind) {
    case "heading": {
      const Tag = headingTag(block.level)
      return (
        <div data-tex-block="heading" className="flex flex-col gap-1">
          <Tag className={headingClass(block.level)}>
            {number === "" ? null : (
              <span className="me-2 tabular-nums text-muted-foreground">{number}</span>
            )}
            {inlines(block.inlines)}
          </Tag>
        </div>
      )
    }
    case "paragraph":
      return (
        <p data-tex-block="paragraph" className="m-0 text-sm leading-relaxed">
          {inlines(block.inlines)}
        </p>
      )
    case "math":
      return (
        <div data-tex-block="math" className="flex justify-center">
          <CaretMath
            tex={block.tex}
            texStart={block.texStart}
            texEnd={block.texEnd}
            display
            environment={block.environment}
            source={source}
            {...(onChange ? { onChange } : {})}
          />
        </div>
      )
    case "list": {
      const Tag = block.ordered ? "ol" : "ul"
      return (
        <Tag
          data-tex-block="list"
          className={block.ordered ? "m-0 list-decimal ps-5" : "m-0 list-disc ps-5"}
        >
          {block.items.map((item) => (
            <li key={item.start} className="text-sm">
              {inlines(item.inlines)}
            </li>
          ))}
        </Tag>
      )
    }
    case "abstract":
      return (
        <section data-tex-block="abstract" className="flex flex-col gap-1">
          <p className="m-0 text-xs text-muted-foreground">摘要</p>
          <p className="m-0 text-sm leading-relaxed">{inlines(block.inlines)}</p>
        </section>
      )
    case "quote":
      return (
        <div data-tex-block="quote" className="flex flex-col gap-1">
          <blockquote className="m-0 border-s-2 border-border ps-3 text-sm text-muted-foreground">
            {inlines(block.inlines)}
          </blockquote>
        </div>
      )
    case "table":
      return (
        <div data-tex-block="table" className="flex flex-col gap-2">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse border-y border-foreground/30 text-sm">
              {block.headerRows > 0 ? (
                <thead>
                  <tr>
                    {block.rows[0]?.cells.map((cell, index) => (
                      <th
                        key={`${cell.start}:${index}`}
                        className={cn(
                          "border-b border-border font-medium",
                          alignClass(block.aligns[index])
                        )}
                      >
                        <span className="block px-2 py-1.5">{inlines(cell.inlines)}</span>
                      </th>
                    ))}
                  </tr>
                </thead>
              ) : null}
              <tbody>
                {block.rows.slice(block.headerRows > 0 ? 1 : 0).map((row) => (
                  <tr key={row.start}>
                    {row.cells.map((cell, index) => (
                      <td
                        key={`${cell.start}:${index}`}
                        className={cn("border-b border-border/60", alignClass(block.aligns[index]))}
                      >
                        <span className="block px-2 py-1.5">{inlines(cell.inlines)}</span>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {block.caption ? (
            <div className="flex flex-col gap-1 text-center text-xs text-muted-foreground">
              <p className="m-0">
                {inlines(parseInlines(source, block.caption.contentStart, block.caption.contentEnd))}
              </p>
            </div>
          ) : null}
        </div>
      )
    case "figure":
      return (
        <figure data-tex-block="figure" className="flex flex-col gap-2">
          <div className="flex min-h-24 items-center justify-center rounded-lg border border-dashed bg-muted/40 px-3 py-6 text-center font-mono text-xs text-muted-foreground">
            <CaretText
              text={block.asset}
              start={block.assetStart}
              end={block.assetEnd}
              source={source}
              {...(onChange ? { onChange } : {})}
            />
          </div>
          {block.caption ? (
            <figcaption className="text-center text-xs text-muted-foreground">
              {inlines(parseInlines(source, block.caption.contentStart, block.caption.contentEnd))}
            </figcaption>
          ) : null}
        </figure>
      )
    case "input": {
      const resolved = resolveTexPath(path, block.file)
      const child = resolved ? lookupFile(files, resolved, block.file) : undefined
      if (resolved && child !== undefined && !stack.includes(resolved)) {
        return (
          <TexSurface
            source={child}
            path={resolved}
            {...(files ? { files } : {})}
            {...(onChangeFile ? { onChange: (next) => onChangeFile(resolved, next) } : {})}
            {...(onChangeFile ? { onChangeFile } : {})}
            stack={[...stack, path]}
            variant="include"
          />
        )
      }
      return (
        <div data-tex-block="input" className="rounded-lg border border-dashed p-3 text-sm">
          <p className="m-0">未展开的子文件</p>
          <p className="m-0 mt-1 truncate font-mono text-xs text-muted-foreground">
            {block.file}
          </p>
          <p className="m-0 mt-1 text-xs text-muted-foreground">
            把对应 `.tex` 放进 files 后会嵌进纸面。不接受绝对路径、协议和 `..`。
          </p>
        </div>
      )
    }
    case "source":
      return (
        <div data-tex-block="source" className="flex flex-col gap-2 rounded-lg border bg-muted/40 p-3">
          <p className="m-0 text-xs text-muted-foreground">
            {block.label} · {block.reason}
          </p>
          <textarea
            aria-label={block.label}
            value={source.slice(block.start, block.end)}
            readOnly={!onChange}
            spellCheck={false}
            onChange={(event) => {
              if (!onChange) return
              onChange(replaceRange(source, block.start, block.end, event.target.value))
            }}
            className="m-0 max-h-40 min-h-16 w-full resize-y overflow-auto whitespace-pre-wrap rounded-md bg-transparent font-mono text-xs text-foreground outline-none focus:bg-background"
          />
        </div>
      )
    default:
      return assertNever(block)
  }
  }
}

function CaretText({
  text,
  start,
  end,
  source,
  onChange,
  className,
  placeholder,
}: {
  text: string
  start: number
  end: number
  source: string
  onChange?: (next: string) => void
  className?: string
  placeholder?: string
}) {
  const focused = React.useRef(false)
  const composing = React.useRef(false)
  const field = React.useRef<HTMLSpanElement>(null)

  if (!onChange) return <span className={className}>{text}</span>

  const write = () => {
    const node = field.current
    if (!node || composing.current) return
    const next = (node.textContent ?? "").replace(/\u00a0/g, " ")
    if (next === text) return
    onChange(replaceRange(source, start, end, next))
  }

  return (
    <span
      ref={field}
      contentEditable
      suppressContentEditableWarning
      role="textbox"
      spellCheck={false}
      data-slot="tex-caret"
      data-placeholder={placeholder}
      className={cn(
        "cursor-text rounded-sm outline-none focus:bg-muted/50",
        text === "" && "inline-block min-w-4",
        placeholder && text === "" && "text-muted-foreground before:content-[attr(data-placeholder)]",
        className
      )}
      onFocus={() => {
        focused.current = true
      }}
      onBlur={() => {
        focused.current = false
        write()
      }}
      onCompositionStart={() => {
        composing.current = true
      }}
      onCompositionEnd={() => {
        composing.current = false
        write()
      }}
      onPaste={(event) => {
        event.preventDefault()
        const plain = event.clipboardData.getData("text/plain").replace(/\r?\n/g, " ")
        const selection = window.getSelection()
        if (!selection || selection.rangeCount === 0) return
        const range = selection.getRangeAt(0)
        range.deleteContents()
        range.insertNode(document.createTextNode(plain))
        range.collapse(false)
        write()
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.preventDefault()
      }}
      onInput={write}
    >
      <FrozenText text={text} hold={focused} />
    </span>
  )
}

const FrozenText = React.memo(
  function FrozenText({ text }: { text: string; hold: React.RefObject<boolean> }) {
    return text
  },
  (prev, next) => Boolean(next.hold.current) || prev.text === next.text
)

function mathDraft(tex: string): { body: string; suffix: string } {
  const match = tex.match(/\n\s*\\label\{[^{}]*\}\s*$/)
  if (match === null || match.index === undefined) return { body: tex, suffix: "" }
  return { body: tex.slice(0, match.index), suffix: tex.slice(match.index) }
}

function CaretMath({
  tex,
  texStart,
  texEnd,
  display,
  environment,
  source,
  onChange,
}: {
  tex: string
  texStart: number
  texEnd: number
  display: boolean
  environment: string
  source: string
  onChange?: (next: string) => void
}) {
  const areaRef = React.useRef<HTMLTextAreaElement>(null)
  const inputRef = React.useRef<HTMLInputElement>(null)
  const [live, setLive] = React.useState<string | null>(null)
  const draft = display ? mathDraft(tex) : { body: tex, suffix: "" }
  const shown = live ?? draft.body
  const formula = (
    <MathTex tex={previewMath(`${shown}${draft.suffix}`, environment)} display={display} />
  )
  if (!onChange) return formula
  const editing = live !== null
  const write = (next: string) => {
    setLive(next)
    onChange(replaceRange(source, texStart, texEnd, `${next}${draft.suffix}`))
  }
  const focusField = () => {
    const field = display ? areaRef.current : inputRef.current
    if (!field) return
    field.focus()
    const end = field.value.length
    field.setSelectionRange(end, end)
  }
  return (
    <span
      className={cn("cursor-text", display ? "flex w-full flex-col items-center gap-2" : "inline")}
      onMouseDown={(event) => {
        const field = display ? areaRef.current : inputRef.current
        if (field && event.target instanceof Node && field.contains(event.target)) return
        event.preventDefault()
        focusField()
      }}
    >
      {formula}
      {display ? (
        <textarea
          ref={areaRef}
          aria-label="公式"
          value={shown}
          rows={Math.max(2, shown.split("\n").length)}
          spellCheck={false}
          onFocus={() => setLive(draft.body)}
          onBlur={() => setLive(null)}
          onChange={(event) => write(event.target.value)}
          className={cn(
            "w-full resize-none bg-transparent text-center font-mono text-xs text-muted-foreground outline-none focus:text-foreground",
            !editing && "sr-only"
          )}
        />
      ) : (
        <input
          ref={inputRef}
          aria-label="公式"
          value={shown}
          spellCheck={false}
          onFocus={() => setLive(draft.body)}
          onBlur={() => setLive(null)}
          onChange={(event) => write(event.target.value)}
          className={cn(
            "ms-1 min-w-16 bg-transparent font-mono text-xs text-muted-foreground outline-none focus:text-foreground",
            !editing && "sr-only"
          )}
        />
      )}
    </span>
  )
}

function InlineView({
  nodes,
  source,
  onChange,
}: {
  nodes: TexInline[]
  source: string
  onChange?: (next: string) => void
}) {
  return nodes.map((node) => {
    switch (node.kind) {
      case "text": {
        const raw = source.slice(node.start, node.end)
        if (!onChange || raw !== node.text) {
          return <span key={`${node.kind}-${node.start}`}>{node.text}</span>
        }
        return (
          <CaretText
            key={`${node.kind}-${node.start}`}
            text={node.text}
            start={node.start}
            end={node.end}
            source={source}
            onChange={onChange}
          />
        )
      }
      case "break":
        return <br key={`${node.kind}-${node.start}`} />
      case "math":
        return (
          <CaretMath
            key={`${node.kind}-${node.start}`}
            tex={node.tex}
            texStart={node.texStart}
            texEnd={node.texEnd}
            display={node.display}
            environment={node.display ? "display" : "inline"}
            source={source}
            {...(onChange ? { onChange } : {})}
          />
        )
      case "style":
        return (
          <StyleText key={`${node.kind}-${node.start}`} command={node.command}>
            <InlineView nodes={node.children} source={source} {...(onChange ? { onChange } : {})} />
          </StyleText>
        )
      case "cite":
      case "ref":
        return (
          <span
            key={`${node.kind}-${node.start}`}
            className="mx-0.5 inline-flex rounded-md bg-secondary px-1.5 py-0.5 align-baseline text-xs text-secondary-foreground"
          >
            {node.key}
          </span>
        )
      case "raw":
        return (
          <code
            key={`${node.kind}-${node.start}`}
            className="font-mono text-xs text-muted-foreground"
          >
            {node.text}
          </code>
        )
      default:
        return assertNever(node)
    }
  })
}

function StyleText({
  command,
  children,
}: {
  command: Extract<TexInline, { kind: "style" }>["command"]
  children: React.ReactNode
}) {
  switch (command) {
    case "textbf":
      return <strong>{children}</strong>
    case "emph":
    case "textit":
      return <em>{children}</em>
    case "underline":
      return <span className="underline">{children}</span>
    case "texttt":
      return (
        <code className="rounded-md bg-muted px-1 font-mono text-xs">{children}</code>
      )
    default:
      return assertNever(command)
  }
}

function FrontField({
  label,
  missingLabel,
  command,
  arg,
  source,
  doc,
  onChange,
  prominent = false,
  allowInsert = true,
}: {
  label: string
  missingLabel: string
  command: "title" | "author" | "date"
  arg: TexArg | null
  source: string
  doc: TexDocument
  onChange?: (next: string) => void
  prominent?: boolean
  allowInsert?: boolean
}) {
  if (arg === null) {
    if (!onChange || !allowInsert) return null
    return (
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => onChange(insertFrontmatter(source, doc, command))}
      >
        {missingLabel}
      </Button>
    )
  }
  const nodes = parseInlines(source, arg.contentStart, arg.contentEnd)
  const field =
    nodes.length === 0 ? (
      <CaretText
        text=""
        start={arg.contentStart}
        end={arg.contentEnd}
        source={source}
        placeholder={label}
        {...(onChange ? { onChange } : {})}
        className={cn(prominent ? "text-xl" : "text-sm")}
      />
    ) : (
      <InlineView nodes={nodes} source={source} {...(onChange ? { onChange } : {})} />
    )
  const className = cn("m-0", prominent ? "text-xl" : "text-sm")
  return prominent ? <h1 className={className}>{field}</h1> : <p className={className}>{field}</p>
}

function PreambleCard({
  source,
  doc,
  onChange,
}: {
  source: string
  doc: TexDocument
  onChange?: (next: string) => void
}) {
  const [name, setName] = React.useState("")
  const fieldId = React.useId()
  const current = doc.documentClass?.content ?? ""
  const options = current !== "" && !CLASS_PRESETS.includes(current)
    ? [current, ...CLASS_PRESETS]
    : CLASS_PRESETS

  return (
      <details className="rounded-lg border bg-card p-3">
      <summary className="cursor-pointer text-sm font-medium">导言区</summary>
      <div className="mt-3 flex flex-col gap-3">
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${fieldId}-class`}>文档类</Label>
          <select
            id={`${fieldId}-class`}
            value={current}
            disabled={!onChange}
            onChange={(event) => {
              const next = event.target.value
              if (!onChange || !isTexName(next)) return
              if (!doc.documentClass) {
                onChange(replaceRange(source, 0, 0, `\\documentclass{${next}}\n`))
                return
              }
              onChange(
                replaceRange(
                  source,
                  doc.documentClass.contentStart,
                  doc.documentClass.contentEnd,
                  next
                )
              )
            }}
            className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm text-foreground"
          >
            {current === "" ? <option value="">未声明</option> : null}
            {options.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-wrap gap-2">
          {doc.packages.map((pkg) => (
            <span
              key={pkg.start}
              className="inline-flex items-center gap-1 rounded-md bg-secondary px-2 py-1 text-xs text-secondary-foreground"
            >
              {pkg.content}
              {onChange ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={() => onChange(removeCommand(source, pkg))}
                >
                  移除
                </Button>
              ) : null}
            </span>
          ))}
        </div>
        {onChange ? (
          <form
            className="flex flex-col gap-2"
            onSubmit={(event) => {
              event.preventDefault()
              const next = name.trim()
              if (!isTexName(next)) return
              if (doc.packages.some((pkg) => pkg.content.split(",").map((item) => item.trim()).includes(next))) {
                setName("")
                return
              }
              onChange(insertPackage(source, doc, next))
              setName("")
            }}
          >
            <Label htmlFor={`${fieldId}-pkg`}>宏包</Label>
            <TexInput
              id={`${fieldId}-pkg`}
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="booktabs"
              spellCheck={false}
            />
            <Button type="submit" variant="outline" size="sm">
              添加宏包
            </Button>
          </form>
        ) : null}
      </div>
    </details>
  )
}

function TexArea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      className={cn(
          "w-full min-w-0 rounded-md border border-input bg-transparent px-3 py-2 font-mono text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50 read-only:bg-muted/40",
        className
      )}
      {...props}
    />
  )
}

function TexInput({ className, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      className={cn(
        "h-9 w-full min-w-0 rounded-md border border-input bg-transparent px-3 font-mono text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50",
        className
      )}
      {...props}
    />
  )
}

function headingTag(level: 1 | 2 | 3 | 4): "h1" | "h2" | "h3" | "h4" {
  if (level === 1) return "h1"
  if (level === 2) return "h2"
  if (level === 3) return "h3"
  return "h4"
}

function headingClass(level: 1 | 2 | 3 | 4): string {
  if (level === 1) return "m-0 text-xl"
  if (level === 2) return "m-0 text-lg"
  if (level === 3) return "m-0 text-base"
  return "m-0 text-sm"
}

function alignClass(align: "left" | "center" | "right" | undefined): string {
  if (align === "center") return "text-center"
  if (align === "right") return "text-right"
  return "text-left"
}

function headingNumbers(blocks: TexBlock[]): Map<number, string> {
  const headings = blocks.flatMap((block, index) =>
    block.kind === "heading" && !block.starred ? [{ index, level: block.level }] : []
  )
  const minimum = headings.reduce((min, item) => Math.min(min, item.level), 4)
  const counts = [0, 0, 0, 0]
  const numbers = new Map<number, string>()
  for (const item of headings) {
    const depth = item.level - minimum
    const slot = counts[depth]
    if (slot === undefined) continue
    counts[depth] = slot + 1
    for (let cursor = depth + 1; cursor < counts.length; cursor += 1) counts[cursor] = 0
    numbers.set(item.index, counts.slice(0, depth + 1).join("."))
  }
  return numbers
}

function lookupFile(
  files: Readonly<Record<string, string>> | undefined,
  resolved: string,
  raw: string
): string | undefined {
  if (files === undefined) return undefined
  if (resolved in files) return files[resolved]
  if (raw in files) return files[raw]
  const withExt = raw.endsWith(".tex") ? raw : `${raw}.tex`
  return files[withExt]
}

function insertFrontmatter(source: string, doc: TexDocument, command: string): string {
  const at = doc.beginDocument?.end ?? 0
  const needsBreak = at > 0 && source[at - 1] !== "\n"
  return replaceRange(source, at, at, `${needsBreak ? "\n" : ""}\\${command}{}\n`)
}

function insertSnippet(source: string, doc: TexDocument, snippet: string): string {
  const at = doc.endDocument?.start ?? source.length
  const needsBreak = at > 0 && source[at - 1] !== "\n"
  return replaceRange(source, at, at, `${needsBreak ? "\n" : ""}${snippet}`)
}

function insertPackage(source: string, doc: TexDocument, name: string): string {
  const at = doc.beginDocument?.start ?? source.length
  return replaceRange(source, at, at, `\\usepackage{${name}}\n`)
}

function removeCommand(source: string, arg: TexArg): string {
  let end = arg.end
  if (source[end] === "\r") end += 1
  if (source[end] === "\n") end += 1
  return replaceRange(source, arg.start, end, "")
}

function isTexName(value: string): boolean {
  return /^[A-Za-z][A-Za-z0-9-]*$/u.test(value)
}

function assertNever(value: never): never {
  throw new Error(`未处理的 TeX 节点：${JSON.stringify(value)}`)
}

export type { TexVisualEditorProps }
export { TexVisualEditor }
