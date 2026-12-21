---
name: seaborn
description: 用 Seaborn 比较分组分布、重复测量和分面数据，并核查默认统计汇总。
metadata:
  provenance: Werden-Science original workflow; see SOURCES-graphics.md
  license: MIT
---

# seaborn

1. 整理成长表：一行一个观测，分列存组、观察单位、测量值和条件。先查各组样本量及同一对象重复次数，避免把重复读数当独立样本。
2. 单变量分布可用 ecdfplot；小样本显示原始点。时间轨迹按对象分线时用 lineplot 的 units 与 estimator=None；确认 Seaborn 版本后再选择区间参数。
3. 多分面共用类别顺序、色表和必要的轴范围。检查 KDE 带宽及边界是否造成虚假尾部；组别极小时不用平滑密度推断形态。

## 交付

输出图、分组样本量和图注，明确是原始观测还是估计值，以及区间算法。如无本地依赖，提供字段映射与作图代码，不自动取示例数据。

## 参考

参考：`references/statistics.md`。

## 上游方法学

已许可的 OpenScience 方法学正文见 [upstream-method.md](references/upstream-method.md)，仅清洗私有路径、凭据、自动安装/下载与不适用工具名。
