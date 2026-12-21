"""Optional third-party GitHub plotting library adapters with explicit graceful degradation."""

from __future__ import annotations

import importlib.util
from typing import Any, Sequence

import matplotlib.pyplot as plt
from matplotlib.axes import Axes
from matplotlib.text import Text

from .palettes import get_colormap
from .themes import use_journal_theme

ADAPTER_SPECS: dict[str, dict[str, str]] = {
    "scienceplots": {"module": "scienceplots", "pip": "SciencePlots", "role": "学术期刊 Matplotlib 样式表"},
    "seaborn": {"module": "seaborn", "pip": "seaborn", "role": "高级统计分布与回归可视化"},
    "cmcrameri": {"module": "cmcrameri", "pip": "cmcrameri", "role": "Fabio Crameri 感知均匀科学色带"},
    "adjustText": {"module": "adjustText", "pip": "adjustText", "role": "自动避让散点/火山图重叠文字标注"},
    "statannotations": {"module": "statannotations", "pip": "statannotations", "role": "自动统计检验显著性括号"},
    "plotnine": {"module": "plotnine", "pip": "plotnine", "role": "Python 版 ggplot2 图形语法"},
    "marsilea": {"module": "marsilea", "pip": "marsilea", "role": "复杂注释热图与单细胞多面板拼接"},
    "pycirclize": {"module": "pycirclize", "pip": "pycirclize", "role": "Circos 环形图与弦图"},
    "upsetplot": {"module": "upsetplot", "pip": "upsetplot", "role": "多集合 UpSet 交集矩阵图"},
    "mpltern": {"module": "mpltern", "pip": "mpltern", "role": "原生 Matplotlib 三元相图投影"},
    "brokenaxes": {"module": "brokenaxes", "pip": "brokenaxes", "role": "X/Y 断轴封装"},
    "pyvista": {"module": "pyvista", "pip": "pyvista", "role": "VTK 3D 科学网格与 CFD 流场渲染"},
    "cartopy": {"module": "cartopy", "pip": "cartopy", "role": "地理/气象地图投影"},
    "schemdraw": {"module": "schemdraw", "pip": "schemdraw", "role": "矢量电路原理图与实验光路图"},
    "plotly": {"module": "plotly", "pip": "plotly", "role": "交互式网页与 3D 图表"},
    "altair": {"module": "altair", "pip": "altair", "role": "Vega-Lite 声明式交互图表"},
    "shap": {"module": "shap", "pip": "shap", "role": "机器学习可解释性蜂群/瀑布图"},
}


def probe_optional_libraries() -> dict[str, dict[str, Any]]:
    """Report which optional open-source plotting libraries are installed in the active Python environment."""
    report: dict[str, dict[str, Any]] = {}
    for key, spec in ADAPTER_SPECS.items():
        found = importlib.util.find_spec(spec["module"]) is not None
        report[key] = {
            "installed": found,
            "pip": spec["pip"],
            "role": spec["role"],
            "degraded": not found,
            "reason": "" if found else f"未安装 {spec['pip']}（可运行 pip install {spec['pip']}）",
        }
    return report


def apply_optional_scienceplots(
    styles: Sequence[str] = ("science", "no-latex"),
    *,
    fallback_theme: str = "nature",
) -> dict[str, Any]:
    """Use `SciencePlots` if installed; otherwise fall back explicitly to `werden_plot` built-in journal theme."""
    if importlib.util.find_spec("scienceplots") is not None:
        import scienceplots  # noqa: F401

        plt.style.use(list(styles))
        return {"used": "scienceplots", "styles": list(styles), "degraded": False, "reason": ""}
    use_journal_theme(fallback_theme)
    return {
        "used": f"werden_plot:{fallback_theme}",
        "styles": [fallback_theme],
        "degraded": True,
        "reason": "未安装 SciencePlots，已自动降级为 werden_plot 内置期刊主题。",
    }


def get_optional_colormap(name: str = "batlow", *, fallback: str = "viridis") -> tuple[Any, dict[str, Any]]:
    """Load a `cmcrameri` perceptually uniform colormap if installed, else return an explicit fallback."""
    if importlib.util.find_spec("cmcrameri") is not None:
        from cmcrameri import cm as crameri_cm

        cmap = getattr(crameri_cm, name, None)
        if cmap is not None:
            return cmap, {"used": f"cmcrameri.{name}", "degraded": False, "reason": ""}
    return get_colormap(fallback), {
        "used": f"matplotlib:{fallback}",
        "degraded": True,
        "reason": f"未安装 cmcrameri 或色带 '{name}' 不可用，已降级为 '{fallback}'。",
    }


def auto_adjust_texts(texts: Sequence[Text], *, ax: Axes | None = None) -> dict[str, Any]:
    """Run `adjustText.adjust_text` when installed; otherwise preserve original positions cleanly."""
    if not texts:
        return {"used": "noop", "degraded": False, "reason": ""}
    if importlib.util.find_spec("adjustText") is not None:
        from adjustText import adjust_text

        adjust_text(list(texts), ax=ax)
        return {"used": "adjustText", "degraded": False, "reason": ""}
    return {
        "used": "matplotlib:static",
        "degraded": True,
        "reason": "未安装 adjustText，保留原始文本位置（可运行 pip install adjustText 启用自动避让）。",
    }
