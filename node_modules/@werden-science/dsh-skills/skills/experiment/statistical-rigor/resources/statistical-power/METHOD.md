---
name: statistical-power
description: 在开跑前用最小有意义效应规划样本量；预算固定时反算可检测效应，并报告假设敏感性。
---

# 样本量不是一个常数

先固定主要比较、每组独立单位、单双侧、显著性水平与目标功效。用能改变决策的原始单位说明最小差异，再从先导资料估计噪声；缺任何一项，给条件表而非编一个样本数。效应量换算见[效应大小参考](references/effect_sizes.md)。

只需对等大独立组做初步预算时，可运行 [正态近似示例](scripts/power.py)（仅 Python 标准库）。假设共同已知标准差，不是对小样本 t 检验的精确求解。两独立等大组比较均值时，可用 statsmodels 的 `TTestIndPower().solve_power(effect_size=d, alpha=alpha, power=target, ratio=1)` 求每组数并向上取整。配对设计应用差值的标准差、按对计数；不能沿用独立组公式。缺失率为 q 时，计划数取所需可分析数除以 (1−q) 后进位。

复杂结构按正式设计模拟：指定簇、噪声和缺失机制，运行预定检验；零效应场景先查误报率，再计算目标效应下拒绝比例，报告模拟次数、种子、失败拟合数和蒙特卡洛区间。交三档效应或噪声假设下的结果表与预算差额；事后解释观察结果用估计区间，不报“观察功效”。需要精确公式或复杂设计时读取 `references/{closed_form_recipes,effect_sizes,simulation_based_power}.md`；`scripts/simulate_power.py` 只提供离线合成数据的通用模拟框架，不能把模拟命中率当实测结果。
