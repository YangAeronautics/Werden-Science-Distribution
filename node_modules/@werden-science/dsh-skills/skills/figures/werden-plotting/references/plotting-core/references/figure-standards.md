# 科研绘图规范与自动预检清单（`figure-standards.md`）

本规范对照 Nature *Final submission* 与主流顶刊硬性要求，对应代码中的 `wp.JOURNAL_THEMES`、`wp.JOURNAL_TEMPLATES` 与 `wp.preflight()`。

---

## 1. 期刊物理版式与排版上限

| 期刊主题 (`theme_id`) | 单栏 (mm) | 1.5 栏 (mm) | 双栏 (mm) | 最大高度 (mm) | 字体栈优先顺序 | 正文/标题上限 | 面板角标 | 线宽范围 (pt) |
|---|---|---|---|---:|---|---|---:|---|
| `nature` | 89.0 | 120.0 | 183.0 | 247.0 | Arial, Helvetica | **5.0–7.0 pt** | **8.0 pt bold** | 0.25–1.0 |
| `science` | 57.0 | 121.0 | 184.0 | 233.0 | Helvetica, Arial | 5.5–8.0 pt | 8.0 pt bold | 0.25–1.0 |
| `cell` | 85.0 | 114.0 | 174.0 | 234.0 | Arial, Helvetica | 6.0–8.5 pt | 9.0 pt bold | 0.25–1.2 |
| `ieee` | 88.9 | 135.0 | 181.8 | 235.0 | Times New Roman | 6.0–9.0 pt | 8.5 pt bold | 0.25–1.2 |
| `pnas` | 87.0 | 114.0 | 178.0 | 230.0 | Arial, Helvetica | 5.5–8.5 pt | 8.5 pt bold | 0.25–1.2 |
| `acs` | 82.5 | 127.0 | 177.8 | 235.0 | Arial, Helvetica | 5.5–8.5 pt | 8.5 pt bold | 0.25–1.2 |
| `lancet` | 85.0 | 125.0 | 175.0 | 230.0 | Arial, Helvetica | 6.0–8.5 pt | 8.5 pt bold | 0.25–1.2 |
| `neurips` | 67.5 | 105.0 | 139.7 | 210.0 | Times New Roman | 6.0–9.0 pt | 8.5 pt bold | 0.25–1.3 |
| `cngb_zh` | 80.0 | 120.0 | 165.0 | 220.0 | Microsoft YaHei, SimHei | 6.0–9.0 pt | 9.0 pt bold | 0.25–1.3 |

> **铁律**：导出必须使用 `wp.save_publication_figure(..., exact_size=True)`（即 `bbox_inches=None`），严禁 `bbox_inches="tight"` 破坏标称毫米尺寸；`pdf.fonttype=42`、`svg.fonttype="none"` 保证矢量文字不转曲。

---

## 2. 统计学报告与数据诚实底线

1. **禁止无分布信息的均值柱**：小样本实验必须叠加原始散点、误差棒（明确注明 SD / SEM / 95% CI）或改用云雨图 / 箱线图。
2. **严禁伪造或猜测统计量**：检验名（Welch's t-test、Mann–Whitney U、log-rank 等）、样本量 $n$、效应量与多重校正（BH-FDR / Holm / Bonferroni）必须由真实脚本计算得出并写入图注。
3. **禁止 3D 误导与双轴操纵**：禁止 3D 饼图/圆环；`bar.broken_axis` 须保留双侧斜线断口；`line.dual_axis` 禁止通过缩放右轴制造虚假重合；`eval.pr` 在正负样本不平衡时须配合基线流行率。
4. **色盲与灰度诚实原则**：除 `tol_high_contrast` 外，绝大多数多色分类板在蓝黄色盲（Tritan）或黑白打印下存在相近色，>4 组时务必叠加点型、线型或直接数据标注作为第二编码通道。

---

## 3. 自动预检（`wp.preflight`）门禁

```python
with wp.journal_context("nature", palette="npg"):
    fig, ax = wp.create_journal_figure("nature.single")
    # ... 绘图逻辑 ...
    report = wp.preflight(fig, journal="nature", declared_width_mm=89.0, declared_height_mm=64.0)
    assert report["pass"], report["warnings"] + report["errors"]
    wp.save_publication_figure(fig, "fig1", formats=("pdf", "svg", "png"), exact_size=True)
```
