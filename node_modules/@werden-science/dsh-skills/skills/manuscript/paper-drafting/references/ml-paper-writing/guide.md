---
name: ml-paper-writing
description: 用实验台账写机器学习论文，明确基线可比性、数据划分和消融范围。
metadata:
  provenance: Werden-Science original workflow; see SOURCES-graphics.md
  license: MIT
---

# ml-paper-writing

1. 将每个主要主张映射到真实运行、划分版本、指标、聚合方法、基线和预算。单次运行不得描述为稳定提升，缺少对照就收窄主张。
2. 方法写明训练与评估的分界、调参所用划分、选择规则；结果分开记录自跑结果与引用值。用误差分析检验主张在哪类输入上不成立。
3. 逐行核对主表排序、指标好坏方向、重复次数及开销。只在同一评估程序下比较；不可比的旧结果单列。本地分配的匿名投稿模板也需先核实使用权。

## 交付

交付稿件、复核台账和未复现基线清单。附一行例式：“运行标识／划分／选择准则／评价集／来源定位／能支持的句子”。

## 参考

参考：`references/reproducibility.md`、`references/ablation.md`。

## 上游方法学

已许可的 OpenScience 方法学正文见 [upstream-method.md](references/upstream-method.md)，仅清洗私有路径、凭据、自动安装/下载与不适用工具名。
