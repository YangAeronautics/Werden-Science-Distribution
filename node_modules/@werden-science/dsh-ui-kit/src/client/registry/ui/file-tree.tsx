"use client"

import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type CSSProperties,
  type FocusEvent,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from "react"
import { ChevronRightIcon, FileIcon, FolderIcon, FolderOpenIcon } from "lucide-react"

import { cn } from "../lib/utils.ts"

export interface FileTreeNode {
  id: string
  name: string
  children?: FileTreeNode[]
}

interface FileTreeContextValue {
  expanded: string[]
  selected: string | null
  sticky: boolean
  guides: boolean
  toggle: (id: string, open?: boolean) => void
  select: (id: string) => void
  rove: (item: HTMLElement) => void
}

const FileTreeContext = createContext<FileTreeContextValue | null>(null)
const FileTreeDepthContext = createContext(0)

function useFileTree() {
  const context = useContext(FileTreeContext)
  if (!context) throw new Error("useFileTree 必须放在 FileTree 里面。")
  return context
}

function useControllable<T>(value: T | undefined, defaultValue: T, onChange?: (value: T) => void) {
  const [internal, setInternal] = useState(defaultValue)
  const isControlled = value !== undefined
  const setValue = (next: T) => {
    if (!isControlled) setInternal(next)
    onChange?.(next)
  }
  return [isControlled ? value : internal, setValue] as const
}

function listedItems(root: HTMLElement) {
  return Array.from(root.querySelectorAll<HTMLElement>('[role="treeitem"]')).filter(
    (item) => !item.closest('[role="group"][data-state="closed"]')
  )
}

function isEnabledItem(item: HTMLElement) {
  return item.getAttribute("aria-disabled") !== "true"
}

function visibleItems(root: HTMLElement) {
  return listedItems(root).filter(isEnabledItem)
}

function enabledFrom(root: HTMLElement, current: HTMLElement, direction: 1 | -1) {
  const items = listedItems(root)
  const at = items.indexOf(current)
  for (let index = at + direction; index >= 0 && index < items.length; index += direction) {
    const item = items[index]
    if (item && isEnabledItem(item)) return item
  }
  return undefined
}

export interface FileTreeProps extends Omit<ComponentProps<"div">, "onKeyDown"> {
  expanded?: string[]
  defaultExpanded?: string[]
  onExpandedChange?: (expanded: string[]) => void
  selected?: string | null
  defaultSelected?: string | null
  onSelectedChange?: (id: string) => void
  indent?: number
  stickyFolders?: boolean
  /** 在展开的目录下画一条竖线，标出父子关系。 */
  guides?: boolean
  ref?: Ref<HTMLDivElement>
}

export function FileTree({
  expanded: expandedProp,
  defaultExpanded = [],
  onExpandedChange,
  selected: selectedProp,
  defaultSelected = null,
  onSelectedChange,
  indent = 16,
  stickyFolders = false,
  guides = false,
  ref,
  className,
  style,
  children,
  ...props
}: FileTreeProps) {
  const rootRef = useRef<HTMLDivElement>(null)
  const [expanded, setExpanded] = useControllable(expandedProp, defaultExpanded, onExpandedChange)
  const [selected, setSelected] = useControllable<string | null>(selectedProp, defaultSelected)
  const expandedNow = useRef(expanded)
  expandedNow.current = expanded
  const seenFolders = useRef(new Set(defaultExpanded))
  const folderSignature = defaultExpanded.join("\0")
  useEffect(() => {
    if (expandedProp !== undefined) return
    const ids = folderSignature === "" ? [] : folderSignature.split("\0")
    const present = new Set(ids)
    for (const id of seenFolders.current) {
      if (!present.has(id)) seenFolders.current.delete(id)
    }
    const fresh = ids.filter((id) => !seenFolders.current.has(id))
    for (const id of ids) seenFolders.current.add(id)
    if (fresh.length === 0) return
    setExpanded([...expandedNow.current, ...fresh])
  }, [expandedProp, folderSignature, setExpanded])

  const toggle = (id: string, open?: boolean) => {
    const isOpen = expanded.includes(id)
    const nextOpen = open ?? !isOpen
    if (nextOpen === isOpen) return
    setExpanded(nextOpen ? [...expanded, id] : expanded.filter((item) => item !== id))
  }

  const select = (id: string) => {
    setSelected(id)
    onSelectedChange?.(id)
  }

  const rove = (item: HTMLElement) => {
    const root = rootRef.current
    if (!root) return
    root.querySelectorAll<HTMLElement>('[role="treeitem"][tabindex="0"]').forEach((other) => {
      if (other !== item) other.tabIndex = -1
    })
    item.tabIndex = 0
    root.tabIndex = -1
  }

  const focusItem = (item: HTMLElement | undefined) => item?.focus()

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const root = rootRef.current
    const current = (event.target as HTMLElement).closest<HTMLElement>('[role="treeitem"]')
    if (!root || !current || event.target !== current) return

    const items = visibleItems(root)
    const index = items.indexOf(current)
    const id = current.dataset.id ?? ""
    const isFolder = current.hasAttribute("aria-expanded")
    const isOpen = current.getAttribute("aria-expanded") === "true"
    const step = (direction: 1 | -1) =>
      index === -1 ? enabledFrom(root, current, direction) : items[index + direction]

    switch (event.key) {
      case "ArrowDown":
        focusItem(step(1))
        break
      case "ArrowUp":
        focusItem(step(-1))
        break
      case "Home":
        focusItem(items[0])
        break
      case "End":
        focusItem(items[items.length - 1])
        break
      case "ArrowRight":
        if (isFolder && !isOpen) toggle(id, true)
        else if (isFolder) focusItem(step(1))
        break
      case "ArrowLeft":
        if (isFolder && isOpen) toggle(id, false)
        else {
          focusItem(
            current.parentElement
              ?.closest('[role="group"]')
              ?.parentElement?.querySelector<HTMLElement>(":scope > [role='treeitem']") ?? undefined
          )
        }
        break
      case "Enter":
      case " ":
        current.click()
        break
      default:
        return
    }
    event.preventDefault()
  }

  useEffect(() => {
    const root = rootRef.current
    if (!root) return
    const active = root.querySelector<HTMLElement>('[role="treeitem"][tabindex="0"]')
    if (
      active &&
      isEnabledItem(active) &&
      !active.closest('[role="group"][data-state="closed"]')
    ) {
      return
    }
    if (active) active.tabIndex = -1
    root.tabIndex = 0
  })

  const handleFocus = (event: FocusEvent<HTMLDivElement>) => {
    if (event.target !== rootRef.current || !rootRef.current) return
    const items = visibleItems(rootRef.current)
    focusItem(items.find((item) => item.dataset.id === selected) ?? items[0])
  }

  return (
    <FileTreeContext.Provider
      value={{ expanded, selected, sticky: stickyFolders, guides, toggle, select, rove }}
    >
      <div
        ref={(node) => {
          rootRef.current = node
          if (typeof ref === "function") ref(node)
          else if (ref) ref.current = node
        }}
        role="tree"
        data-slot="file-tree"
        tabIndex={0}
        onKeyDown={handleKeyDown}
        onFocus={handleFocus}
        style={{ "--file-tree-indent": `${indent}px`, ...style } as CSSProperties}
        className={cn(
          "flex flex-col text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
          className
        )}
        {...props}
      >
        {children}
      </div>
    </FileTreeContext.Provider>
  )
}

const rowClassName =
  "group/file-tree-row relative flex h-8 cursor-pointer items-center gap-1.5 rounded-md pe-2 ps-[calc(var(--depth)*var(--file-tree-indent)+0.5rem)] text-foreground outline-none select-none hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring/50 data-[selected=true]:bg-accent data-[selected=true]:text-accent-foreground"

export interface FileTreeRowProps extends Omit<ComponentProps<"div">, "id"> {
  id: string
  name: ReactNode
  icon?: ReactNode
  suffix?: ReactNode
  disabled?: boolean
}

export function FileTreeFolder({
  id,
  name,
  icon,
  suffix,
  contentClassName,
  className,
  children,
  onClick,
  ...props
}: FileTreeRowProps & { contentClassName?: string }) {
  const { expanded, selected, sticky, guides, toggle, select, rove } = useFileTree()
  const depth = useContext(FileTreeDepthContext)
  const isOpen = expanded.includes(id)
  const [hasOpened, setHasOpened] = useState(isOpen)

  useEffect(() => {
    if (isOpen) setHasOpened(true)
  }, [isOpen])

  return (
    <div
      data-slot="file-tree-folder"
      className="relative flex flex-col"
      style={{ "--depth": depth } as CSSProperties}
    >
      <div
        role="treeitem"
        data-id={id}
        aria-level={depth + 1}
        aria-expanded={isOpen}
        aria-selected={selected === id}
        data-selected={selected === id}
        tabIndex={-1}
        onFocus={(event) => rove(event.currentTarget)}
        onClick={(event) => {
          toggle(id)
          select(id)
          onClick?.(event)
        }}
        style={{ "--depth": depth } as CSSProperties}
        className={cn(
          rowClassName,
          sticky &&
            "sticky top-[calc(var(--depth)*2rem)] z-[calc(20-var(--depth))] rounded-none border-b bg-card hover:bg-accent",
          className
        )}
        {...props}
      >
        <ChevronRightIcon
          aria-hidden
          className={cn(
            "size-4 shrink-0 text-muted-foreground transition-transform duration-200 motion-reduce:transition-none",
            isOpen && "rotate-90"
          )}
        />
        {icon ??
          (isOpen ? (
            <FolderOpenIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          ) : (
            <FolderIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          ))}
        <span className="min-w-0 flex-1 truncate">{name}</span>
        {suffix}
        {sticky && guides
          ? Array.from({ length: depth }, (_, level) => (
              <span
                key={level}
                aria-hidden
                className="pointer-events-none absolute inset-y-0 z-10 w-px bg-border"
                style={{ insetInlineStart: `calc(${level} * var(--file-tree-indent) + 1rem)` }}
              />
            ))
          : null}
      </div>
      <div
        role="group"
        data-state={isOpen ? "open" : "closed"}
        className={cn(
          sticky
            ? "data-[state=closed]:hidden"
            : "grid grid-rows-[0fr] transition-[grid-template-rows] duration-200 ease-out motion-reduce:transition-none data-[state=open]:grid-rows-[1fr]"
        )}
      >
        <div className={cn(!sticky && "min-h-0 overflow-hidden")}>
          <div className={cn("relative flex flex-col", contentClassName)}>
            {guides && isOpen ? (
              <span
                aria-hidden
                className="pointer-events-none absolute top-0 bottom-0 w-px bg-border"
                style={{ insetInlineStart: "calc(var(--depth) * var(--file-tree-indent) + 1rem)" }}
              />
            ) : null}
            {hasOpened ? (
              <FileTreeDepthContext.Provider value={depth + 1}>{children}</FileTreeDepthContext.Provider>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  )
}

export function FileTreeFile({
  id,
  name,
  icon,
  suffix,
  disabled = false,
  className,
  onClick,
  ...props
}: FileTreeRowProps) {
  const { selected, sticky, select, rove } = useFileTree()
  const depth = useContext(FileTreeDepthContext)

  return (
    <div
      role="treeitem"
      data-slot="file-tree-file"
      data-id={id}
      aria-level={depth + 1}
      aria-selected={selected === id}
      aria-disabled={disabled || undefined}
      data-selected={selected === id}
      tabIndex={-1}
      onMouseDown={(event) => {
        if (disabled) event.preventDefault()
      }}
      onFocus={(event) => {
        if (disabled) {
          event.currentTarget.tabIndex = -1
          return
        }
        rove(event.currentTarget)
      }}
      onClick={(event) => {
        if (disabled) return
        select(id)
        onClick?.(event)
      }}
      style={{ "--depth": depth } as CSSProperties}
      className={cn(
        rowClassName,
        sticky && "rounded-none",
        disabled && "cursor-default text-muted-foreground",
        className
      )}
      {...props}
    >
      <span aria-hidden className="size-4 shrink-0" />
      {icon ?? <FileIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />}
      <span className="min-w-0 flex-1 truncate">{name}</span>
      {suffix}
    </div>
  )
}
