import { BarChart3Icon, CircleAlertIcon, TableIcon } from "lucide-react"

import { ChartCard } from "../../../ui/chart-card.tsx"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "../../../ui/empty.tsx"
import { cn } from "../../../lib/utils.ts"
import { ColumnChart, FieldRows, MetricStrip, Panel, RecordBody, RecordTitle } from "./research-surface.tsx"
import type { ResearchChartBody, ResearchDatasetBody, ResearchDetailTab } from "./research-types.ts"

function statusLabel(status: ResearchChartBody["status"]): string {
  switch (status) {
    case "ready":
      return "已渲染"
    case "failed":
      return "渲染失败"
    case "planning":
      return "尚未渲染"
    default: {
      const unreachable: never = status
      return unreachable
    }
  }
}

export function ChartDetail({ tab }: { tab: ResearchDetailTab }) {
  const body = tab.chart
  if (body === undefined) {
    return <p className="p-4 text-sm text-muted-foreground">还没有图表。</p>
  }
  const ready = body.status === "ready" && body.series !== undefined && body.series.length > 0
  return (
    <article data-slot="research-chart-detail" className="flex h-full min-h-0 flex-col">
      <RecordBody reading>
        <RecordTitle
          eyebrow="图表"
          title={tab.title}
          badge={statusLabel(body.status)}
          meta={body.caption}
        />
        {ready && body.series !== undefined ? (
          <ChartCard>
            <p className="text-sm font-medium">预览</p>
            <ColumnChart label="图表预览" series={body.series} />
          </ChartCard>
        ) : (
          <Empty className="border border-dashed bg-card">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                {body.status === "failed" ? <CircleAlertIcon /> : <BarChart3Icon />}
              </EmptyMedia>
              <EmptyTitle>{body.status === "failed" ? "渲染失败" : "尚未渲染"}</EmptyTitle>
              <EmptyDescription>{body.statusDetail}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
        <p className="text-xs text-muted-foreground">{body.statusDetail}</p>
        {ready && body.series !== undefined ? (
          <div className="overflow-x-auto rounded-lg border bg-card">
            <table className="w-full text-left text-sm">
              <thead className="border-b text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">分组</th>
                  <th className="px-3 py-2 text-right font-medium">数值</th>
                </tr>
              </thead>
              <tbody>
                {body.series.map((item) => (
                  <tr key={item.label} className="border-b last:border-0">
                    <td className="px-3 py-2">{item.label}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{item.value}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </RecordBody>
    </article>
  )
}

export function DatasetDetail({ tab }: { tab: ResearchDetailTab }) {
  const body: ResearchDatasetBody | undefined = tab.dataset
  if (body === undefined) {
    return <p className="p-4 text-sm text-muted-foreground">还没有数据集。</p>
  }
  const [header, ...rows] = body.rows
  const preview = rows.slice(0, body.previewLimit)
  return (
    <article data-slot="research-dataset-detail" className="flex h-full min-h-0 flex-col">
      <RecordBody>
        <RecordTitle
          eyebrow="数据集"
          title={tab.title}
          meta={`预览前 ${Math.min(body.previewLimit, preview.length)} 行，共 ${body.totalRows} 行。数据集按内容摘要认身份，这里不能改。`}
        />
        <MetricStrip
          items={[
            { label: "总行数", value: String(body.totalRows) },
            { label: "预览", value: String(preview.length) },
            { label: "字段", value: String(body.fields.length) },
            { label: "身份", value: "摘要" },
          ]}
        />
        {header === undefined || preview.length === 0 ? (
          <Empty className="border border-dashed bg-card">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <TableIcon />
              </EmptyMedia>
              <EmptyTitle>还没有数据</EmptyTitle>
              <EmptyDescription>预览表会在数据写入后出现。</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <div className="overflow-x-auto rounded-lg border bg-card">
            <table className="w-full min-w-80 text-left text-sm">
              <thead className="border-b bg-muted/50 text-xs text-muted-foreground">
                <tr>
                  {header.map((cell) => (
                    <th key={cell} className="px-3 py-2 font-medium">
                      {cell}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {preview.map((row, index) => (
                  <tr key={index} className={cn("border-b last:border-0", index % 2 === 1 && "bg-muted/30")}>
                    {row.map((cell, cellIndex) => (
                      <td key={cellIndex} className="px-3 py-2 tabular-nums">
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Panel title="字段">
          {body.fields.length === 0 ? (
            <p className="text-sm text-muted-foreground">还没有字段说明。</p>
          ) : (
            <FieldRows
              rows={body.fields.map((field) => ({
                label: field.name,
                value: field.note !== undefined ? `${field.type} · ${field.note}` : field.type,
              }))}
            />
          )}
        </Panel>
      </RecordBody>
    </article>
  )
}
