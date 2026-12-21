---
name: latex-posters
description: 用本地 LaTeX 排版单页学术海报并核验页面盒、字体与印刷版式。
metadata:
  provenance: Werden-Science original workflow; see SOURCES-graphics.md
  license: MIT
---

# latex-posters

1. 从印刷要求记录纸型、方向、最小字号和允许的字体。在本地已有的海报类或宏包中选择一种；缺包时给出依赖清单，不拉取外部模板。
2. 先排一页只含栏框的骨架，再以展板读序放入主结果和图注。数学符号保持矢量，表格超栏时减少列或拆表，而非整体缩到无法阅读。
3. 只编译自写或已审查的源，不启用外部命令；读取日志中的超宽盒、缺字及未解析引用。验证 PDF 仅一页、页面宽高与印刷要求一致，再局部放大检查图与注。

## 交付

交付源文件、授权图源清单及已验 PDF。无法编译时列出具体缺包或错误位置，交付可移交源稿，不声称通过印前检查。

## 参考

参考：`references/compile-check.md`。

## 上游方法学

已许可的 OpenScience 方法学正文见 [upstream-method.md](references/upstream-method.md)，仅清洗私有路径、凭据、自动安装/下载与不适用工具名。
