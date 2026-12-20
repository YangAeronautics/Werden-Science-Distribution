---
name: plotly
description: 把可公开的本地数据做成离线交互图，核查悬停、图例与静态退化。
metadata:
  provenance: Werden-Science original workflow; see SOURCES-graphics.md
  license: MIT
---

# plotly

1. 先列出可披露列。离线 HTML 也会包含序列数据；先形成仅含允许字段的绘图表，再创建 trace，不把受限行放入隐藏图层。
2. 为 trace 设置易辨的名称、单位和稳定类别顺序。交互只补充细节：默认视图应能独立说明主结论。用 hovertemplate 检查实际格式与精度。
3. 已有 Plotly 时用 write_html 的 include_plotlyjs=True 和 auto_open=False 写入新文件；断网打开，检查图例开关、缩放复位、悬停以及 HTML 中嵌入的字段。

## 交付

交付本地 HTML、源表定位和简短文字摘要；不能导出静态图时给同口径表格，不以浏览器截图冒充矢量图。

## 参考

参考：`references/offline-review.md`。

## 上游方法学

已许可的 OpenScience 方法学正文见 [upstream-method.md](references/upstream-method.md)，仅清洗私有路径、凭据、自动安装/下载与不适用工具名。
