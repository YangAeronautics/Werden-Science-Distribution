---
name: markdown-mermaid-writing
description: 为 Markdown 研究稿编写静态 Mermaid 图和等价文字，保证无法渲染时仍能阅读。
metadata:
  provenance: Werden-Science original workflow; see SOURCES-graphics.md
  license: MIT
---

# markdown-mermaid-writing

1. 决定要表达顺序、状态还是关系；按正文建立节点词表。给节点稳定的 ASCII 标识和短标签，在图外标注出处。
2. 用最小语法先写能读懂的一条路径，例如 `flowchart LR` 下一行 `A[原始记录] --> B[汇总表]`。分支边标明条件；图中不嵌外部资源、可执行事件或可点击动作。
3. 在目标本地阅读器验证语法与换行，并从终点逆查所有路径。提供一句等价描述，例如“每份汇总表均由原始记录汇集”；图本身不作为证据。

## 交付

交付含 mermaid 围栏的 Markdown、替代文本和来源位置。没有渲染器时保留源图与边表，标记尚未视觉检查。

## 上游方法学

已许可的 OpenScience 方法学正文见 [upstream-method.md](references/upstream-method.md)，仅清洗私有路径、凭据、自动安装/下载与不适用工具名。
