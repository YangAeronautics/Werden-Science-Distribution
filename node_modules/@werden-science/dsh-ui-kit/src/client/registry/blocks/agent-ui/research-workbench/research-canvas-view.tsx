"use client"

import * as React from "react"

import { cn } from "../../../lib/utils.ts"
import { Button } from "../../../ui/button.tsx"
import { GraphCanvas } from "../../../ui/graph-canvas.tsx"
import { Input } from "../../../ui/input.tsx"

import { RESEARCH_OBJECT_KINDS, type ResearchCanvasViewProps, type ResearchNodeKind } from "./research-types.ts"

const KIND_LABELS: Record<ResearchNodeKind, string> = {
  survey: "文献调研", idea: "科研构想", experiment: "实验", dataset: "数据集",
  figure: "科研图表", manuscript: "论文手稿", patent: "专利", deck: "学术演示",
}

function ResearchCanvasView({
  topics, edges, graphNodes, scope, activeTopicId, focusObject,
  onScopeChange, onOpenNode, onEnterTopic, onStartConversation,
  onCreateTopic, onExportTopic, onMoveObject, onCreateObject, className,
}: ResearchCanvasViewProps) {
  const [selectedId, setSelectedId] = React.useState<string>()
  const [selectedEdgeId, setSelectedEdgeId] = React.useState<string>()
  const [createOpen, setCreateOpen] = React.useState(false)
  const [kind, setKind] = React.useState<ResearchNodeKind>("idea")
  const [title, setTitle] = React.useState("")
  const [pending, setPending] = React.useState<"export" | "create">()
  const [notice, setNotice] = React.useState("")
  const activeTopic = topics.find((topic) => topic.id === activeTopicId)
  const nodes = React.useMemo(() => {
    if (scope === "topic") {
      return graphNodes.filter((node) => node.topicId === activeTopicId && node.kind !== "topic")
    }
    const containers = new Map(graphNodes.filter((node) => node.kind === "topic").map((node) => [node.topicId, node]))
    return topics.map((topic, index) => containers.get(topic.id) ?? ({
      id: topic.id, topicId: topic.id, title: topic.title, kind: "topic" as const,
      state: "idle" as const, x: (index % 3) * 380, y: Math.floor(index / 3) * 185,
    }))
  }, [graphNodes, scope, activeTopicId, topics])
  const nodeMap = React.useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes])
  const visibleEdges = edges.filter((edge) => (
    nodeMap.has(edge.source) && nodeMap.has(edge.target) &&
    (scope === "global" ? edge.topicId === undefined : edge.topicId === undefined || edge.topicId === activeTopicId)
  ))
  const selectedEdge = scope === "global" ? visibleEdges.find((edge) => edge.id === selectedEdgeId) : undefined
  const involved = (selectedEdge?.objectIds ?? []).flatMap((id) => {
    const placements = graphNodes.filter((node) => node.id === id && node.kind !== "topic" && !node.ghost)
    const node = placements[0]
    if (!node) return []
    return [{ ...node, placements: placements.filter((placement) => [selectedEdge?.source, selectedEdge?.target].some((endpoint) => endpoint && nodeMap.get(endpoint)?.topicId === placement.topicId)) }]
  })
  const focusedId = scope === "topic" && focusObject?.topicId === activeTopicId
    && nodeMap.get(focusObject?.objectId ?? "")?.ghost === undefined ? focusObject?.objectId : undefined
  const selected = nodeMap.has(selectedId ?? "") ? selectedId : focusedId
  const canWrite = scope === "topic" && activeTopic !== undefined

  function enterTopic(id: string, objectId?: string) {
    setSelectedId(undefined)
    onEnterTopic?.(id, objectId)
  }

  function drill(id: string) {
    const node = nodeMap.get(id)
    if (node?.kind === "topic") enterTopic(node.topicId)
    else if (node?.ghost) enterTopic(node.ghost.topicId, node.id)
  }

  async function runAction(action: "export" | "create", run: () => void | Promise<void>) {
    setNotice("")
    setPending(action)
    try {
      await run()
      if (action === "create") {
        setCreateOpen(false)
        setTitle("")
      }
      setNotice(action === "export" ? "课题交付物已导出。" : "对象已添加到画布。")
    } catch {
      setNotice(action === "export" ? "导出失败，请重试。" : "创建失败，请重试。")
    } finally {
      setPending(undefined)
    }
  }

  return (
    <div data-slot="research-canvas-view" data-scope={scope} className={cn("@container relative size-full min-h-0 overflow-hidden", className)}>
      <GraphCanvas
        key={scope === "topic" ? `topic:${activeTopicId}` : "global"}
        nodes={nodes}
        edges={visibleEdges}
        scope={topics.length === 0 ? "global" : scope}
        onSelect={setSelectedId}
        onOpen={(id) => {
          const node = nodeMap.get(id)
          if (node && node.kind !== "topic") onOpenNode(node)
        }}
        onDrill={drill}
        {...(focusedId ? { focusId: focusedId } : {})}
        {...(selected ? { selectedId: selected } : {})}
        {...(selectedEdge ? { selectedEdgeId: selectedEdge.id, highlightedIds: [selectedEdge.source, selectedEdge.target] } : {})}
        {...(scope === "global" ? { onEdgeSelect: (id) => setSelectedEdgeId((current) => current === id ? undefined : id) } : {})}
        {...(canWrite && onMoveObject ? { onMove: (id, position, revision) => {
          setNotice("")
          void Promise.resolve().then(() => onMoveObject(activeTopic.id, id, position, revision)).catch(() => setNotice("位置保存失败，请刷新后重试。"))
        } } : {})}
        emptyAction={topics.length === 0 ? (
          onCreateTopic ? <Button type="button" onClick={onCreateTopic}>创建第一个课题</Button> : null
        ) : scope === "topic" ? (
          <Button type="button" onClick={onStartConversation}>开始第一轮对话</Button>
        ) : null}
      />
      <div data-slot="research-canvas-scope" className="pointer-events-none absolute inset-x-3 top-3 flex flex-wrap items-center justify-between gap-2">
        <div role="group" aria-label="画布范围" className="pointer-events-auto inline-flex items-center rounded-lg border border-border/80 bg-card/90 p-0.5 shadow-xs backdrop-blur-md">
          {([ { key: "global", label: "多课题总览" }, { key: "topic", label: "单课题画布" } ] as const).map((option) => (
            <button key={option.key} type="button" aria-pressed={scope === option.key}
              onClick={() => { setSelectedId(undefined); setCreateOpen(false); setNotice(""); onScopeChange(option.key) }}
              className={cn("inline-flex h-7 cursor-pointer items-center rounded-md px-3 text-xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50",
                scope === option.key ? "bg-secondary text-secondary-foreground shadow-2xs" : "text-muted-foreground hover:text-foreground")}
            >{option.label}</button>
          ))}
        </div>
        <div className="pointer-events-auto flex items-center gap-1.5">
          {canWrite ? (
            <>
              {onCreateObject ? <Button type="button" size="sm" variant="outline" aria-expanded={createOpen} onClick={() => setCreateOpen(!createOpen)}>+ 新建对象</Button> : null}
              {onExportTopic ? <Button type="button" size="sm" variant="outline" disabled={pending !== undefined} onClick={() => void runAction("export", () => onExportTopic(activeTopic.id))}>{pending === "export" ? "正在导出…" : "导出课题交付物"}</Button> : null}
            </>
          ) : null}
          {scope === "global" && selected && nodeMap.has(selected) && onEnterTopic ? (
            <Button type="button" size="sm" variant="outline" onClick={() => drill(selected)}>进入课题</Button>
          ) : null}
        </div>
      </div>
      {createOpen && canWrite && onCreateObject ? (
        <form className="absolute inset-x-3 top-24 z-20 flex max-w-xs flex-col gap-3 rounded-lg border bg-card p-4 text-sm shadow-sm @lg:top-14" onSubmit={(event) => {
          event.preventDefault()
          const cleanTitle = title.trim()
          if (!cleanTitle || pending) return
          const placed = nodes.filter((node) => !node.ghost)
          const rightmost = placed.reduce((right, node) => Math.max(right, node.x), 0)
          void runAction("create", () => onCreateObject(activeTopic.id, {
            kind, title: cleanTitle, position: { x: placed.length ? rightmost + 280 : 0, y: placed[0]?.y ?? 0 },
          }))
        }}>
          <label className="grid gap-1.5">对象类型<select value={kind} onChange={(event) => setKind(event.target.value as ResearchNodeKind)} className="h-8 rounded-md border bg-background px-2">
            {RESEARCH_OBJECT_KINDS.map((item) => <option key={item} value={item}>{KIND_LABELS[item]}</option>)}
          </select></label>
          <label className="grid gap-1.5">名称<Input autoFocus value={title} maxLength={160} onChange={(event) => setTitle(event.target.value)} /></label>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="sm" disabled={!title.trim() || pending !== undefined}>{pending === "create" ? "正在创建…" : "确认上画布"}</Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setCreateOpen(false)}>取消</Button>
          </div>
        </form>
      ) : null}
      {selectedEdge ? (
        <section aria-label="关联对象" className="absolute bottom-3 left-3 z-10 max-h-40 max-w-[calc(100%-10rem)] overflow-auto rounded-lg border bg-background p-3 text-xs shadow-sm">
          <p className="mb-2 font-medium">关联对象</p>
          {involved.length ? <ul className="space-y-2">{involved.map((object) => (
            <li key={object.id} className="grid gap-1">
              <span className="truncate" title={object.title}>{object.title}</span>
              <div className="flex flex-wrap gap-1">
                {(object.placements.length ? object.placements : [object]).map((placement) => (
                  <Button key={placement.topicId} type="button" size="xs" variant="outline" onClick={() => enterTopic(placement.topicId, object.id)}>
                    {topics.find((topic) => topic.id === placement.topicId)?.title ?? placement.topicId}
                  </Button>
                ))}
              </div>
            </li>
          ))}</ul> : <p className="text-muted-foreground">暂无可打开的关联对象。</p>}
        </section>
      ) : null}
      {notice ? <p role="status" className="absolute bottom-3 left-3 rounded-md border bg-background px-2 py-1 text-xs text-muted-foreground">{notice}</p> : null}
    </div>
  )
}

export { ResearchCanvasView }
