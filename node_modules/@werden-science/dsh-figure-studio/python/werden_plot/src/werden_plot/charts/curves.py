"""Universal bar, line, and area chart archetypes (domain-neutral 1D/2D series primitives)."""

from __future__ import annotations

from typing import Sequence

import matplotlib.pyplot as plt
import numpy as np
from matplotlib.axes import Axes
from matplotlib.figure import Figure

from ..layout import mm_to_inches
from ..palettes import get_palette


# ---------------------------------------------------------------------------
# Line & Trend Archetypes (`line.*`)
# ---------------------------------------------------------------------------
def plot_line_ci(
    x: Sequence[float] | np.ndarray,
    series: Sequence[tuple[str, Sequence[float] | np.ndarray, Sequence[float] | np.ndarray | None]],
    *,
    ax: Axes | None = None,
    xlabel: str = "X",
    ylabel: str = "Y",
    title: str = "",
    palette: str = "werden_editorial",
    width_mm: float = 89.0,
    height_mm: float = 62.0,
) -> tuple[Figure, Axes]:
    """Universal multi-series line chart with shaded confidence / SD bands (`line.ci_band`)."""
    if ax is None:
        fig, ax = plt.subplots(figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)))
    else:
        fig = ax.figure
    colors = get_palette(palette, max(len(series), 1))
    linestyles = ["-", "--", "-.", ":"]
    x_arr = np.asarray(x, dtype=float)
    for idx, (label, y, err) in enumerate(series):
        y_arr = np.asarray(y, dtype=float)
        color = colors[idx]
        ax.plot(x_arr, y_arr, color=color, linestyle=linestyles[idx % len(linestyles)], label=label)
        if err is not None:
            e_arr = np.asarray(err, dtype=float)
            ax.fill_between(x_arr, y_arr - e_arr, y_arr + e_arr, color=color, alpha=0.18, edgecolor="none")
    ax.set_xlabel(xlabel)
    ax.set_ylabel(ylabel)
    if title:
        ax.set_title(title)
    ax.legend(frameon=False)
    return fig, ax


# Backward-compatible alias
plot_kinetics_ci = plot_line_ci


def plot_line_errorbar(
    x: Sequence[float] | np.ndarray,
    series: Sequence[tuple[str, Sequence[float] | np.ndarray, Sequence[float] | np.ndarray]],
    *,
    ax: Axes | None = None,
    xlabel: str = "Condition",
    ylabel: str = "Metric",
    title: str = "",
    palette: str = "okabe_ito",
    width_mm: float = 89.0,
    height_mm: float = 62.0,
) -> tuple[Figure, Axes]:
    """Universal multi-series point + error-bar trend chart (`line.error_band`)."""
    if ax is None:
        fig, ax = plt.subplots(figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)))
    else:
        fig = ax.figure
    colors = get_palette(palette, max(len(series), 1))
    markers = ["o", "s", "^", "D", "v", "P"]
    for idx, (label, y, err) in enumerate(series):
        ax.errorbar(
            x,
            y,
            yerr=err,
            color=colors[idx],
            marker=markers[idx % len(markers)],
            markersize=4.5,
            capsize=2.8,
            label=label,
        )
    ax.set_xlabel(xlabel)
    ax.set_ylabel(ylabel)
    if title:
        ax.set_title(title)
    ax.legend(frameon=False)
    return fig, ax


plot_error_comparison = plot_line_errorbar


def plot_dual_axis(
    x: Sequence[float] | np.ndarray,
    y1: Sequence[float] | np.ndarray,
    y2: Sequence[float] | np.ndarray,
    *,
    xlabel: str = "X",
    y1_label: str = "Primary",
    y2_label: str = "Secondary",
    title: str = "",
    palette: str = "werden_editorial",
    width_mm: float = 92.0,
    height_mm: float = 64.0,
) -> tuple[Figure, tuple[Axes, Axes]]:
    """Color-matched twin Y-axis trend chart (`line.dual_axis`)."""
    colors = get_palette(palette, 2)
    fig, ax1 = plt.subplots(figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)))
    ax2 = ax1.twinx()
    ax2.spines["right"].set_visible(True)
    ax2.spines["top"].set_visible(False)
    ax1.plot(x, y1, color=colors[0], marker="o", markersize=3.5, label=y1_label)
    ax2.plot(x, y2, color=colors[1], linestyle="--", marker="s", markersize=3.5, label=y2_label)
    ax1.set_xlabel(xlabel)
    ax1.set_ylabel(y1_label, color=colors[0])
    ax2.set_ylabel(y2_label, color=colors[1])
    ax1.tick_params(axis="y", colors=colors[0])
    ax2.tick_params(axis="y", colors=colors[1])
    if title:
        ax1.set_title(title)
    return fig, (ax1, ax2)


# ---------------------------------------------------------------------------
# Bar & Ranking Archetypes (`bar.*`)
# ---------------------------------------------------------------------------
def plot_bar_stacked(
    categories: Sequence[str],
    components: Sequence[tuple[str, Sequence[float] | np.ndarray]],
    *,
    normalize_percent: bool = True,
    connect_ribbons: bool = True,
    ax: Axes | None = None,
    ylabel: str | None = None,
    title: str = "",
    palette: str = "werden_sage_ochre",
    width_mm: float = 96.0,
    height_mm: float = 68.0,
) -> tuple[Figure, Axes]:
    """Stacked / 100% normalized composition bar chart with optional flow connectors (`bar.stacked_percent`)."""
    if ax is None:
        fig, ax = plt.subplots(figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)), layout="constrained")
    else:
        fig = ax.figure
    colors = get_palette(palette, max(len(components), 1))
    mat = np.vstack([np.asarray(vals, dtype=float) for _, vals in components])
    if normalize_percent:
        col_sum = np.maximum(mat.sum(axis=0, keepdims=True), 1e-12)
        mat = mat / col_sum * 100.0
    x = np.arange(len(categories), dtype=float)
    bar_w = 0.54
    bottom = np.zeros(len(categories), dtype=float)
    for idx, (label, _) in enumerate(components):
        vals = mat[idx]
        top = bottom + vals
        ax.bar(x, vals, bottom=bottom, width=bar_w, color=colors[idx], edgecolor="white", linewidth=0.5, label=label)
        for xi, v, b_v in zip(x, vals, bottom):
            if normalize_percent and v >= 10.0:
                ax.text(xi, b_v + v / 2.0, f"{v:.0f}%", ha="center", va="center", fontsize=5.6, color="white", fontweight="bold")
        if connect_ribbons and len(categories) > 1:
            for k in range(len(categories) - 1):
                ax.fill_between(
                    [x[k] + bar_w / 2.0, x[k + 1] - bar_w / 2.0],
                    [bottom[k], bottom[k + 1]],
                    [top[k], top[k + 1]],
                    color=colors[idx],
                    alpha=0.28,
                    edgecolor="none",
                )
        bottom = top
    ax.set_xticks(x)
    ax.set_xticklabels(categories)
    ax.set_ylabel(ylabel or ("Composition (%)" if normalize_percent else "Total"))
    if normalize_percent:
        ax.set_ylim(0, 104)
    if title:
        ax.set_title(title)
    ax.legend(frameon=False, bbox_to_anchor=(1.01, 1.0), loc="upper left")
    return fig, ax


def plot_bar_diverging(
    labels: Sequence[str],
    neg_values: Sequence[float] | np.ndarray,
    pos_values: Sequence[float] | np.ndarray,
    *,
    neg_label: str = "Decrease / Baseline",
    pos_label: str = "Increase / Gain",
    ax: Axes | None = None,
    xlabel: str = "Effect delta",
    title: str = "",
    palette: str = "werden_editorial",
    width_mm: float = 98.0,
    height_mm: float = 68.0,
) -> tuple[Figure, Axes]:
    """Zero-centered horizontal diverging / tornado sensitivity bar chart (`bar.diverging`)."""
    if ax is None:
        fig, ax = plt.subplots(figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)))
    else:
        fig = ax.figure
    colors = get_palette(palette, 2)
    neg = -np.abs(np.asarray(neg_values, dtype=float))
    pos = np.abs(np.asarray(pos_values, dtype=float))
    y = np.arange(len(labels), dtype=float)
    ax.barh(y, neg, height=0.58, color=colors[0], alpha=0.85, label=neg_label)
    ax.barh(y, pos, height=0.58, color=colors[1], alpha=0.85, label=pos_label)
    ax.axvline(0.0, color="#374151", lw=0.9)
    span = max(float(np.max(np.abs(neg))), float(np.max(pos)), 1.0)
    ax.set_xlim(-span * 1.25, span * 1.25)
    for yi, nv, pv in zip(y, neg, pos):
        ax.text(nv - span * 0.03, yi, f"{nv:.1f}", ha="right", va="center", fontsize=6.5)
        ax.text(pv + span * 0.03, yi, f"+{pv:.1f}", ha="left", va="center", fontsize=6.5)
    ax.set_yticks(y)
    ax.set_yticklabels(labels)
    ax.set_xlabel(xlabel)
    if title:
        ax.set_title(title)
    ax.legend(frameon=False, loc="lower right")
    return fig, ax


def plot_bar_lollipop(
    labels: Sequence[str],
    values: Sequence[float] | np.ndarray,
    *,
    baseline: float = 0.0,
    ax: Axes | None = None,
    xlabel: str = "Score",
    title: str = "",
    palette: str = "werden_coral_teal",
    width_mm: float = 92.0,
    height_mm: float = 68.0,
) -> tuple[Figure, Axes]:
    """High data-ink horizontal ranked lollipop chart (`bar.lollipop`)."""
    if ax is None:
        fig, ax = plt.subplots(figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)))
    else:
        fig = ax.figure
    vals = np.asarray(values, dtype=float)
    order = np.argsort(vals)
    sorted_labels = [labels[i] for i in order]
    sorted_vals = vals[order]
    colors = get_palette(palette, 2)
    y = np.arange(len(sorted_labels), dtype=float)
    point_colors = [colors[1] if i == len(sorted_vals) - 1 else colors[0] for i in range(len(sorted_vals))]
    ax.hlines(y, baseline, sorted_vals, color="#9CA3AF", linewidth=1.3, zorder=2)
    ax.scatter(sorted_vals, y, s=42, color=point_colors, zorder=3, edgecolors="white", linewidths=0.6)
    span = max(float(sorted_vals.max()) - min(baseline, float(sorted_vals.min())), 1.0)
    for yi, v in zip(y, sorted_vals):
        ax.text(v + span * 0.025, yi, f"{v:.1f}", va="center", ha="left", fontsize=6.8)
    ax.set_xlim(min(baseline, float(sorted_vals.min())) - span * 0.05, float(sorted_vals.max()) + span * 0.18)
    ax.set_yticks(y)
    ax.set_yticklabels(sorted_labels)
    ax.set_xlabel(xlabel)
    if title:
        ax.set_title(title)
    return fig, ax


def plot_broken_axis(
    labels: Sequence[str],
    values: Sequence[float],
    *,
    lower_ylim: tuple[float, float],
    upper_ylim: tuple[float, float],
    ylabel: str = "Value",
    title: str = "",
    palette: str = "werden_editorial",
    width_mm: float = 89.0,
    height_mm: float = 66.0,
) -> tuple[Figure, tuple[Axes, Axes]]:
    """Pure-Matplotlib broken Y-axis bar chart (`bar.broken_axis`)."""
    fig, (ax_top, ax_bot) = plt.subplots(
        2,
        1,
        sharex=True,
        figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)),
        gridspec_kw={"height_ratios": [1.0, 2.2], "hspace": 0.08},
        layout="constrained",
    )
    colors = get_palette(palette, max(len(labels), 1))
    x = np.arange(len(labels))
    ax_top.bar(x, values, color=colors, width=0.56)
    ax_bot.bar(x, values, color=colors, width=0.56)
    ax_top.set_ylim(*upper_ylim)
    ax_bot.set_ylim(*lower_ylim)
    for xi, v in zip(x, values):
        if v >= upper_ylim[0]:
            ax_top.text(xi, v, f"{v:.0f}", ha="center", va="bottom", fontsize=6.0)
        else:
            ax_bot.text(xi, v, f"{v:.0f}", ha="center", va="bottom", fontsize=6.0)
    ax_top.spines["bottom"].set_visible(False)
    ax_top.tick_params(bottom=False)
    d = 0.015
    # Break marks on both left and right spines
    ax_top.plot((-d, +d), (-d, +d), transform=ax_top.transAxes, color="#1F2937", clip_on=False, lw=0.8)
    ax_top.plot((1 - d, 1 + d), (-d, +d), transform=ax_top.transAxes, color="#1F2937", clip_on=False, lw=0.8)
    ax_bot.plot((-d, +d), (1 - d, 1 + d), transform=ax_bot.transAxes, color="#1F2937", clip_on=False, lw=0.8)
    ax_bot.plot((1 - d, 1 + d), (1 - d, 1 + d), transform=ax_bot.transAxes, color="#1F2937", clip_on=False, lw=0.8)
    ax_bot.set_xticks(x)
    ax_bot.set_xticklabels(labels)
    fig.supylabel(ylabel, fontsize=7.0)
    if title:
        ax_top.set_title(title)
    return fig, (ax_top, ax_bot)


# ---------------------------------------------------------------------------
# Area & Frontier Archetypes (`area.*`)
# ---------------------------------------------------------------------------
def plot_area_stream(
    x: Sequence[float] | np.ndarray,
    series: Sequence[tuple[str, Sequence[float] | np.ndarray]],
    *,
    symmetric: bool = True,
    ax: Axes | None = None,
    xlabel: str = "Time",
    ylabel: str = "Volume",
    title: str = "",
    palette: str = "tol_muted",
    width_mm: float = 102.0,
    height_mm: float = 64.0,
) -> tuple[Figure, Axes]:
    """Stacked area or center-symmetric streamgraph (`area.stacked_stream`)."""
    if ax is None:
        fig, ax = plt.subplots(figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)))
    else:
        fig = ax.figure
    colors = get_palette(palette, max(len(series), 1))
    x_arr = np.asarray(x, dtype=float)
    ys = [np.asarray(vals, dtype=float) for _, vals in series]
    labels = [name for name, _ in series]
    ax.stackplot(
        x_arr,
        *ys,
        labels=labels,
        colors=colors,
        baseline="wiggle" if symmetric else "zero",
        alpha=0.84,
        edgecolor="white",
        linewidth=0.4,
    )
    ax.set_xlabel(xlabel)
    ax.set_ylabel(ylabel)
    if title:
        ax.set_title(title)
    ax.legend(frameon=False, loc="upper left", ncol=min(len(labels), 3))
    return fig, ax


def plot_pareto_front(
    cost_x: Sequence[float] | np.ndarray,
    score_y: Sequence[float] | np.ndarray,
    labels: Sequence[str] | None = None,
    *,
    minimize_x: bool = True,
    maximize_y: bool = True,
    ax: Axes | None = None,
    xlabel: str = "Objective 1 (Cost / Latency)",
    ylabel: str = "Objective 2 (Quality / Accuracy)",
    title: str = "",
    palette: str = "werden_editorial",
    width_mm: float = 92.0,
    height_mm: float = 68.0,
) -> tuple[Figure, Axes]:
    """Multi-objective scatter with non-dominated Pareto frontier & shaded feasible region (`area.pareto_front`)."""
    if ax is None:
        fig, ax = plt.subplots(figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)))
    else:
        fig = ax.figure
    colors = get_palette(palette, 3)
    x_arr = np.asarray(cost_x, dtype=float)
    y_arr = np.asarray(score_y, dtype=float)
    sx = x_arr if minimize_x else -x_arr
    sy = -y_arr if maximize_y else y_arr

    is_pareto = np.ones(len(x_arr), dtype=bool)
    for i in range(len(x_arr)):
        for j in range(len(x_arr)):
            if i != j and sx[j] <= sx[i] and sy[j] <= sy[i] and (sx[j] < sx[i] or sy[j] < sy[i]):
                is_pareto[i] = False
                break

    ax.scatter(x_arr[~is_pareto], y_arr[~is_pareto], s=22, color="#9CA3AF", alpha=0.65, label="Dominated")
    p_idx = np.where(is_pareto)[0]
    p_idx = p_idx[np.argsort(x_arr[p_idx])]
    px, py = x_arr[p_idx], y_arr[p_idx]
    ax.plot(px, py, color=colors[1], lw=1.5, ls="-", zorder=3, label="Pareto frontier")
    ax.scatter(px, py, s=38, color=colors[0], edgecolors="white", linewidths=0.7, zorder=4)
    y_ref = float(y_arr.min()) - 0.04 * max(float(np.ptp(y_arr)), 1.0) if maximize_y else float(y_arr.max())
    ax.fill_between(px, y_ref, py, color=colors[1], alpha=0.10)

    if labels is not None:
        for idx in p_idx:
            ax.annotate(labels[idx], (x_arr[idx], y_arr[idx]), xytext=(4, 4), textcoords="offset points", fontsize=6.5)

    ax.set_xlabel(xlabel)
    ax.set_ylabel(ylabel)
    if title:
        ax.set_title(title)
    ax.legend(frameon=False, loc="lower right" if maximize_y else "upper right")
    return fig, ax


def plot_scatter_regression(
    x: Sequence[float] | np.ndarray,
    y: Sequence[float] | np.ndarray,
    *,
    degree: int = 1,
    ax: Axes | None = None,
    xlabel: str = "X",
    ylabel: str = "Y",
    title: str = "",
    palette: str = "werden_editorial",
    width_mm: float = 89.0,
    height_mm: float = 64.0,
) -> tuple[Figure, Axes]:
    """Scatter plot with polynomial/linear fit, 95% CI band, and R²/n annotation (`scatter.reg_ci`)."""
    if ax is None:
        fig, ax = plt.subplots(figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)))
    else:
        fig = ax.figure
    colors = get_palette(palette, 2)
    x_arr = np.asarray(x, dtype=float)
    y_arr = np.asarray(y, dtype=float)
    coef = np.polyfit(x_arr, y_arr, degree)
    x_fit = np.linspace(float(x_arr.min()), float(x_arr.max()), 120)
    y_fit = np.polyval(coef, x_fit)
    y_pred = np.polyval(coef, x_arr)
    ss_res = float(np.sum((y_arr - y_pred) ** 2))
    ss_tot = float(np.sum((y_arr - y_arr.mean()) ** 2))
    r2 = 1.0 - ss_res / ss_tot if ss_tot > 0 else 1.0

    ax.scatter(x_arr, y_arr, s=18, color=colors[0], alpha=0.78, edgecolors="none", label="Observed")
    ax.plot(x_fit, y_fit, color=colors[1], label="Linear fit" if degree == 1 else f"Poly (deg={degree})")
    if len(x_arr) > degree + 2:
        dof = max(len(x_arr) - degree - 1, 1)
        s_err = np.sqrt(ss_res / dof)
        denom = max(float(np.sum((x_arr - x_arr.mean()) ** 2)), 1e-12)
        se = s_err * np.sqrt(1.0 / len(x_arr) + (x_fit - x_arr.mean()) ** 2 / denom)
        ax.fill_between(x_fit, y_fit - 1.96 * se, y_fit + 1.96 * se, color=colors[1], alpha=0.18, edgecolor="none")

    ax.text(0.96, 0.05, f"$n = {len(x_arr)},\\ R^2 = {r2:.2f}$", transform=ax.transAxes, ha="right", va="bottom")
    ax.set_xlabel(xlabel)
    ax.set_ylabel(ylabel)
    if title:
        ax.set_title(title)
    ax.legend(frameon=False, loc="upper left")
    return fig, ax
