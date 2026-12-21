"""High-frequency fundamental quantitative atomic chart builders (`bar.simple`, `line.simple`, etc.)."""

from __future__ import annotations

from typing import Literal, Sequence

import matplotlib.pyplot as plt
import numpy as np
from matplotlib.axes import Axes
from matplotlib.figure import Figure

from ..layout import mm_to_inches
from ..palettes import get_colormap, get_palette


def plot_bar_simple(
    categories: Sequence[str],
    values: Sequence[Sequence[float] | np.ndarray] | Sequence[float] | np.ndarray,
    *,
    error: Literal["sd", "sem", "none"] = "sd",
    show_points: bool = True,
    ax: Axes | None = None,
    ylabel: str = "Value",
    title: str = "",
    palette: str = "okabe_ito",
    width_mm: float = 89.0,
    height_mm: float = 64.0,
    seed: int = 7,
) -> tuple[Figure, Axes]:
    """Single-series bar chart with optional SD/SEM error bars and raw dots (`bar.simple`)."""
    rng = np.random.default_rng(seed)
    if ax is None:
        fig, ax = plt.subplots(figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)), layout="constrained")
    else:
        fig = ax.figure

    is_nested = len(values) > 0 and isinstance(values[0], (list, tuple, np.ndarray))
    if is_nested:
        arrays = [np.asarray(v, dtype=float) for v in values]  # type: ignore[arg-type]
        means = [float(a.mean()) for a in arrays]
        errs = [
            float(a.std(ddof=1)) if (error == "sd" and len(a) > 1) else (float(a.std(ddof=1) / np.sqrt(len(a))) if (error == "sem" and len(a) > 1) else 0.0)
            for a in arrays
        ]
    else:
        arrays = []
        means = [float(v) for v in values]  # type: ignore[arg-type]
        errs = [0.0] * len(means)

    colors = get_palette(palette, max(len(categories), 1))
    x = np.arange(len(categories), dtype=float)
    yerr_arg = errs if any(e > 0 for e in errs) else None
    ax.bar(x, means, yerr=yerr_arg, capsize=2.5, width=0.55, color=colors, alpha=0.85, edgecolor="none")
    if show_points and arrays:
        for idx, arr in enumerate(arrays):
            ax.scatter(x[idx] + rng.uniform(-0.12, 0.12, len(arr)), arr, s=10, color="#1F2937", alpha=0.6, zorder=3)

    ax.axhline(0.0, color="#6B7280", lw=0.6)
    ax.set_xticks(x)
    ax.set_xticklabels(categories)
    ax.set_ylabel(ylabel)
    if title:
        ax.set_title(title)
    return fig, ax


def plot_line_simple(
    x: Sequence[float] | np.ndarray,
    series: Sequence[tuple[str, Sequence[float] | np.ndarray]],
    *,
    step: Literal["none", "post", "pre", "mid"] = "none",
    markers: bool = False,
    ax: Axes | None = None,
    xlabel: str = "X",
    ylabel: str = "Y",
    title: str = "",
    palette: str = "okabe_ito",
    width_mm: float = 89.0,
    height_mm: float = 64.0,
) -> tuple[Figure, Axes]:
    """Clean single/multi-series line or step chart without forced CI bands (`line.simple`)."""
    if ax is None:
        fig, ax = plt.subplots(figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)), layout="constrained")
    else:
        fig = ax.figure
    colors = get_palette(palette, max(len(series), 1))
    mk = ["o", "s", "^", "D", "v", "P"]
    x_arr = np.asarray(x, dtype=float)
    for idx, (label, y_vals) in enumerate(series):
        y_arr = np.asarray(y_vals, dtype=float)
        marker = mk[idx % len(mk)] if markers else None
        if step != "none":
            ax.step(x_arr, y_arr, where=step, color=colors[idx], marker=marker, markersize=3.0, label=label)
        else:
            ax.plot(x_arr, y_arr, color=colors[idx], marker=marker, markersize=3.0, label=label)
    ax.set_xlabel(xlabel)
    ax.set_ylabel(ylabel)
    if title:
        ax.set_title(title)
    if len(series) > 1 or (len(series) == 1 and series[0][0]):
        ax.legend(frameon=False)
    return fig, ax


def plot_scatter_plain(
    x: Sequence[float] | np.ndarray,
    y: Sequence[float] | np.ndarray,
    *,
    mode: Literal["scatter", "hexbin"] = "scatter",
    gridsize: int = 22,
    cmap: str = "cmasher_ocean",
    ax: Axes | None = None,
    xlabel: str = "X",
    ylabel: str = "Y",
    title: str = "",
    palette: str = "okabe_ito",
    width_mm: float = 89.0,
    height_mm: float = 64.0,
) -> tuple[Figure, Axes]:
    """Clean 2D scatter or hexbin density plot without forced regression fit (`scatter.plain`)."""
    if ax is None:
        fig, ax = plt.subplots(figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)), layout="constrained")
    else:
        fig = ax.figure
    x_arr = np.asarray(x, dtype=float)
    y_arr = np.asarray(y, dtype=float)
    if mode == "hexbin":
        hb = ax.hexbin(x_arr, y_arr, gridsize=gridsize, cmap=get_colormap(cmap), mincnt=1)
        fig.colorbar(hb, ax=ax, fraction=0.046, pad=0.04, label="Count")
    else:
        c = get_palette(palette, 1)[0]
        ax.scatter(x_arr, y_arr, s=14, color=c, alpha=0.72, edgecolors="none")
    ax.set_xlabel(xlabel)
    ax.set_ylabel(ylabel)
    if title:
        ax.set_title(title)
    return fig, ax


def plot_histogram_kde(
    samples: Sequence[tuple[str, Sequence[float] | np.ndarray]],
    *,
    bins: int = 20,
    show_kde: bool = True,
    show_rug: bool = True,
    ax: Axes | None = None,
    xlabel: str = "Value",
    ylabel: str = "Density",
    title: str = "",
    palette: str = "okabe_ito",
    width_mm: float = 89.0,
    height_mm: float = 64.0,
) -> tuple[Figure, Axes]:
    """Histogram with optional Gaussian KDE curve and rug ticks (`dist.histogram`)."""
    if ax is None:
        fig, ax = plt.subplots(figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)), layout="constrained")
    else:
        fig = ax.figure
    colors = get_palette(palette, max(len(samples), 1))
    all_v = np.concatenate([np.asarray(v, dtype=float) for _, v in samples])
    grid = np.linspace(float(all_v.min()), float(all_v.max()), 160)

    for idx, (label, vals) in enumerate(samples):
        arr = np.asarray(vals, dtype=float)
        c = colors[idx]
        ax.hist(arr, bins=bins, density=True, color=c, alpha=0.35, edgecolor="white", linewidth=0.5, label=f"{label} (n={len(arr)})")
        if show_kde and len(arr) >= 3:
            bw = max(1.06 * float(np.std(arr, ddof=1)) * (len(arr) ** (-0.2)), 1e-3)
            kde = np.exp(-0.5 * ((grid[:, None] - arr[None, :]) / bw) ** 2).mean(axis=1) / (bw * np.sqrt(2.0 * np.pi))
            ax.plot(grid, kde, color=c, lw=1.3)
        if show_rug:
            ax.plot(arr[:120], np.zeros_like(arr[:120]), "|", color=c, markersize=4, alpha=0.65)
    ax.set_xlabel(xlabel)
    ax.set_ylabel(ylabel)
    if title:
        ax.set_title(title)
    ax.legend(frameon=False)
    return fig, ax


def plot_boxplot(
    groups: Sequence[str],
    samples: Sequence[Sequence[float] | np.ndarray],
    *,
    notch: bool = False,
    show_points: bool = True,
    ax: Axes | None = None,
    ylabel: str = "Value",
    title: str = "",
    palette: str = "tol_muted",
    width_mm: float = 89.0,
    height_mm: float = 64.0,
    seed: int = 19,
) -> tuple[Figure, Axes]:
    """Standalone Tukey/notched boxplot with optional jittered points & sample sizes (`dist.box`)."""
    rng = np.random.default_rng(seed)
    if ax is None:
        fig, ax = plt.subplots(figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)), layout="constrained")
    else:
        fig = ax.figure
    colors = get_palette(palette, max(len(groups), 1))
    arrays = [np.asarray(s, dtype=float) for s in samples]
    pos = np.arange(1, len(groups) + 1, dtype=float)

    bp = ax.boxplot(
        arrays,
        positions=pos,
        widths=0.5,
        notch=notch,
        patch_artist=True,
        showfliers=not show_points,
        medianprops={"color": "#111827", "linewidth": 1.2},
        whiskerprops={"color": "#4B5563", "linewidth": 0.8},
        capprops={"color": "#4B5563", "linewidth": 0.8},
    )
    for idx, box in enumerate(bp["boxes"]):
        box.set_facecolor(colors[idx])
        box.set_alpha(0.55)
        box.set_edgecolor(colors[idx])

    if show_points:
        for idx, arr in enumerate(arrays):
            ax.scatter(pos[idx] + rng.uniform(-0.14, 0.14, len(arr)), arr, s=10, color=colors[idx], alpha=0.7, edgecolors="none", zorder=3)

    ax.set_xticks(pos)
    ax.set_xticklabels([f"{g}\n(n={len(a)})" for g, a in zip(groups, arrays)])
    ax.set_ylabel(ylabel)
    if title:
        ax.set_title(title)
    return fig, ax


def plot_roc_curve(
    curves: Sequence[tuple[str, Sequence[float] | np.ndarray, Sequence[float] | np.ndarray, float]],
    *,
    ci_band: tuple[Sequence[float], Sequence[float], Sequence[float]] | None = None,
    ax: Axes | None = None,
    title: str = "ROC curve",
    palette: str = "okabe_ito",
    width_mm: float = 89.0,
    height_mm: float = 72.0,
) -> tuple[Figure, Axes]:
    """Standalone atomic ROC curve with AUC and optional 95% CI band (`eval.roc`)."""
    if ax is None:
        fig, ax = plt.subplots(figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)), layout="constrained")
    else:
        fig = ax.figure
    colors = get_palette(palette, max(len(curves), 1))
    ax.plot([0, 1], [0, 1], color="#9CA3AF", ls="--", lw=0.8, label="Random (AUC = 0.50)")
    for idx, (name, fpr, tpr, auc_val) in enumerate(curves):
        ax.plot(fpr, tpr, color=colors[idx], label=f"{name} (AUC = {auc_val:.3f})")
    if ci_band is not None:
        bx, lo, hi = ci_band
        ax.fill_between(bx, lo, hi, color=colors[0], alpha=0.16, edgecolor="none", label="95% CI")
    ax.set_xlim(0.0, 1.0)
    ax.set_ylim(0.0, 1.02)
    ax.set_xlabel("False Positive Rate (1 − Specificity)")
    ax.set_ylabel("True Positive Rate (Sensitivity)")
    if title:
        ax.set_title(title)
    ax.legend(frameon=False, loc="lower right")
    return fig, ax


def plot_pr_curve(
    curves: Sequence[tuple[str, Sequence[float] | np.ndarray, Sequence[float] | np.ndarray, float]],
    *,
    prevalence: float | None = None,
    ax: Axes | None = None,
    title: str = "Precision–Recall curve",
    palette: str = "okabe_ito",
    width_mm: float = 89.0,
    height_mm: float = 72.0,
) -> tuple[Figure, Axes]:
    """Standalone atomic Precision–Recall curve with AP and prevalence baseline (`eval.pr`)."""
    if ax is None:
        fig, ax = plt.subplots(figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)), layout="constrained")
    else:
        fig = ax.figure
    colors = get_palette(palette, max(len(curves), 1))
    for idx, (name, rec, prec, ap_val) in enumerate(curves):
        ax.plot(rec, prec, color=colors[idx], label=f"{name} (AP = {ap_val:.3f})")
    if prevalence is not None:
        ax.axhline(prevalence, color="#9CA3AF", ls="--", lw=0.8, label=f"Baseline ({prevalence:.2f})")
    ax.set_xlim(0.0, 1.0)
    ax.set_ylim(0.0, 1.04)
    ax.set_xlabel("Recall")
    ax.set_ylabel("Precision")
    if title:
        ax.set_title(title)
    ax.legend(frameon=False, loc="lower left")
    return fig, ax


def plot_km_atomic(
    times: Sequence[float] | np.ndarray,
    curves: Sequence[tuple[str, Sequence[float] | np.ndarray, Sequence[float] | None, Sequence[float] | None]],
    *,
    censor_times: Sequence[Sequence[float]] | None = None,
    pvalue_text: str = "",
    ax: Axes | None = None,
    xlabel: str = "Time (months)",
    ylabel: str = "Survival probability",
    title: str = "Kaplan–Meier survival",
    palette: str = "lancet",
    width_mm: float = 89.0,
    height_mm: float = 68.0,
) -> tuple[Figure, Axes]:
    """Standalone atomic Kaplan–Meier step survival curve with CI and censoring marks (`survival.km`)."""
    if ax is None:
        fig, ax = plt.subplots(figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)), layout="constrained")
    else:
        fig = ax.figure
    colors = get_palette(palette, max(len(curves), 1))
    t = np.asarray(times, dtype=float)
    for idx, (name, surv, ci_lo, ci_hi) in enumerate(curves):
        s = np.asarray(surv, dtype=float)
        ax.step(t, s, where="post", color=colors[idx], label=name)
        if ci_lo is not None and ci_hi is not None:
            ax.fill_between(t, ci_lo, ci_hi, step="post", color=colors[idx], alpha=0.15, edgecolor="none")
        if censor_times is not None and idx < len(censor_times):
            ct = np.asarray(censor_times[idx], dtype=float)
            cs = np.interp(ct, t, s)
            ax.scatter(ct, cs, marker="+", s=24, color=colors[idx], linewidths=0.9, zorder=4)
    ax.set_ylim(0.0, 1.04)
    ax.set_xlabel(xlabel)
    ax.set_ylabel(ylabel)
    if pvalue_text:
        ax.text(0.04, 0.08, pvalue_text, transform=ax.transAxes)
    if title:
        ax.set_title(title)
    ax.legend(frameon=False, loc="upper right")
    return fig, ax


def plot_waterfall(
    labels: Sequence[str],
    deltas: Sequence[float],
    *,
    show_total: bool = True,
    total_label: str = "Net",
    ax: Axes | None = None,
    ylabel: str = "Contribution",
    title: str = "",
    palette: str = "werden_editorial",
    width_mm: float = 95.0,
    height_mm: float = 64.0,
) -> tuple[Figure, Axes]:
    """Step-wise positive/negative contribution waterfall chart (`flow.waterfall`)."""
    if ax is None:
        fig, ax = plt.subplots(figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)), layout="constrained")
    else:
        fig = ax.figure
    colors = get_palette(palette, 3)
    pos_c, neg_c, tot_c = colors[0], colors[1], colors[2]

    vals = [float(v) for v in deltas]
    names = list(labels) + ([total_label] if show_total else [])
    running = 0.0
    bottoms: list[float] = []
    heights: list[float] = []
    bar_colors: list[str] = []
    for v in vals:
        bottoms.append(running if v >= 0 else running + v)
        heights.append(abs(v))
        bar_colors.append(pos_c if v >= 0 else neg_c)
        running += v
    if show_total:
        bottoms.append(0.0 if running >= 0 else running)
        heights.append(abs(running))
        bar_colors.append(tot_c)

    x = np.arange(len(names), dtype=float)
    ax.bar(x, heights, bottom=bottoms, width=0.56, color=bar_colors, alpha=0.88)
    for i in range(len(vals)):
        level = bottoms[i] + (heights[i] if vals[i] >= 0 else 0.0)
        if i + 1 < len(x):
            ax.plot([x[i] + 0.28, x[i + 1] - 0.28], [level, level], color="#9CA3AF", ls=":", lw=0.7)
    ax.axhline(0.0, color="#6B7280", lw=0.7)
    ax.set_xticks(x)
    ax.set_xticklabels(names)
    ax.set_ylabel(ylabel)
    if title:
        ax.set_title(title)
    return fig, ax


def plot_funnel(
    effects: Sequence[float] | np.ndarray,
    standard_errors: Sequence[float] | np.ndarray,
    *,
    pooled_effect: float | None = None,
    ax: Axes | None = None,
    xlabel: str = "Effect size",
    ylabel: str = "Standard error",
    title: str = "Funnel plot",
    palette: str = "werden_editorial",
    width_mm: float = 89.0,
    height_mm: float = 68.0,
) -> tuple[Figure, Axes]:
    """Meta-analysis / publication-bias funnel plot with 95% pseudo-CI cone (`flow.funnel`)."""
    if ax is None:
        fig, ax = plt.subplots(figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)), layout="constrained")
    else:
        fig = ax.figure
    colors = get_palette(palette, 2)
    eff = np.asarray(effects, dtype=float)
    se = np.asarray(standard_errors, dtype=float)
    mu = float(np.mean(eff)) if pooled_effect is None else float(pooled_effect)

    max_se = max(float(se.max()), 0.05) * 1.1
    se_grid = np.linspace(0.0, max_se, 80)
    ax.fill_betweenx(se_grid, mu - 1.96 * se_grid, mu + 1.96 * se_grid, color="#E5E7EB", alpha=0.45, label="95% pseudo-CI")
    ax.plot(mu - 1.96 * se_grid, se_grid, color="#6B7280", ls="--", lw=0.75)
    ax.plot(mu + 1.96 * se_grid, se_grid, color="#6B7280", ls="--", lw=0.75)
    ax.axvline(mu, color=colors[1], lw=1.1, label=f"Pooled = {mu:.2f}")
    ax.scatter(eff, se, s=20, color=colors[0], alpha=0.85, edgecolors="white", linewidths=0.4, zorder=3)
    ax.invert_yaxis()
    ax.set_xlabel(xlabel)
    ax.set_ylabel(ylabel)
    if title:
        ax.set_title(title)
    ax.legend(frameon=False, loc="lower right")
    return fig, ax
