---
name: schematics
description: 从方法原文绘制结构或流程示意图，逐一核对箭头、标签和图例。
metadata:
  provenance: Werden-Science original workflow; see SOURCES-graphics.md
  license: MIT
---

# schematics

1. 抽取节点表（原文名称、证据位置、显示短名）和边表（起点、终点、关系动词）。箭头区分先后、流动与推断；未证实关系以假设标记或从图中移除。
2. 只挑一条主阅读路径；分支有标签，回路标回到哪里。布置后从图反读为句子，与原文逐句对照；分流计数要能对账。
3. 逐项评为通过、需改或不可验：事实对应、方向正确、标签可读、层级清楚、裁切完整。任何事实或方向问题先退回修图而非润色。

## 交付

交付图、图注、边表和检查结果；无绘图服务交付带尺寸的节点布局与边表，标成未渲染。仅当 RGB PNG 四周是同一实色且左上角为背景时，用 [裁边助手](scripts/trim_margins.py) 输入原图和未占用的输出名；对照两图检查浅色细线。

## 参考

参考：`references/review-rubric.md`。

## 上游方法学

已许可的 OpenScience 方法学正文见 [upstream-method.md](references/upstream-method.md)，仅清洗私有路径、凭据、自动安装/下载与不适用工具名。
