---
name: matplotlib
description: 用 Matplotlib 按物理尺寸制作静态多面板图，诊断导出裁切与字体问题。
metadata:
  provenance: Werden-Science original workflow; see SOURCES-graphics.md
  license: MIT
---

# matplotlib

1. 读取用户指定数据，核对数值类型、单位和排序键。将毫米除以 25.4 得英寸，在建图时用 figsize 固定成品尺寸；不要靠最后裁边凑尺寸。
2. 用 fig, axes = plt.subplots(..., layout="constrained") 拿到显式坐标轴，分别设置标签与图例；只有量纲和范围可比时共享轴。为特殊点加符号而非只变颜色。
3. 向新文件导出 PDF 与 PNG。若标题被切，先调面板间距或缩短标签；若 PDF 字体替换，用现有字体并再次打开导出件，不依赖仅屏幕预览。

## 交付

交付图、脚本、输入列与排除记录。无法运行 Matplotlib 则返回未执行的脚本与预期面板清单，不宣称已生成图。

## 参考

参考：`references/layout.md`。

## 上游方法学

已许可的 OpenScience 方法学正文见 [upstream-method.md](references/upstream-method.md)，仅清洗私有路径、凭据、自动安装/下载与不适用工具名。
