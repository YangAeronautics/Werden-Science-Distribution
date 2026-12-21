"""Polar, part-of-whole, classification, calibration, and multi-seed curve archetypes."""

from __future__ import annotations

from typing import Sequence

import matplotlib.pyplot as plt
import numpy as np
from matplotlib.axes import Axes
from matplotlib.figure import Figure

from ..layout import mm_to_inches
from ..palettes import get_colormap, get_palette


def plot_roc_pr(
    roc_curves: Sequence[tuple[str, Sequence[float], Sequence[float]]],
    pr_curves: Sequence[tuple[str, Sequence[float], Sequence[float]]],
    *,
    palette: str = "werden_editorial",
    width_mm: float = 174.0,
    height_mm: float = 72.0,
) -> tuple[Figure, tuple[Axes, Axes]]:
    """Side-by-side multi-model ROC and Precision-Recall curves with AUC/AP (`composite.roc_pr_suite`)."""
    colors = get_palette(palette, max(len(roc_curves), len(pr_curves), 1))
    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)))
    for idx, (name, fpr, tpr) in enumerate(roc_curves):
        f_arr = np.asarray(fpr, dtype=float)
        t_arr = np.asarray(tpr, dtype=float)
        auc = float(np.trapezoid(t_arr, f_arr)) if hasattr(np, "trapezoid") else float(np.trapz(t_arr, f_arr))
        ax1.plot(f_arr, t_arr, color=colors[idx], label=f"{name} (AUC={auc:.3f})")
    ax1.plot([0, 1], [0, 1], color="#9CA3AF", ls=":", lw=0.8)
    ax1.set_xlabel("False Positive Rate")
    ax1.set_ylabel("True Positive Rate")
    ax1.set_title("(a) ROC Curve")
    ax1.legend(frameon=False, loc="lower right")

    for idx, (name, rec, prec) in enumerate(pr_curves):
        r_arr = np.asarray(rec, dtype=float)
        p_arr = np.asarray(prec, dtype=float)
        ap = float(np.trapezoid(p_arr, r_arr)) if hasattr(np, "trapezoid") else float(np.trapz(p_arr, r_arr))
        ax2.plot(r_arr, p_arr, color=colors[idx], label=f"{name} (AP={ap:.3f})")
    ax2.set_xlabel("Recall")
    ax2.set_ylabel("Precision")
    ax2.set_title("(b) Precision–Recall")
    ax2.legend(frameon=False, loc="lower left")
    return fig, (ax1, ax2)


def plot_confusion_matrix(
    cm: np.ndarray,
    class_names: Sequence[str],
    *,
    ax: Axes | None = None,
    title: str = "Confusion matrix",
    cmap: str = "cmasher_ocean",
    width_mm: float = 88.0,
    height_mm: float = 76.0,
) -> tuple[Figure, Axes]:
    """Row-normalized confusion matrix annotated with percentage and raw counts (`heat.confusion`)."""
    if ax is None:
        fig, ax = plt.subplots(figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)))
    else:
        fig = ax.figure
    arr = np.asarray(cm, dtype=float)
    row_sum = np.maximum(arr.sum(axis=1, keepdims=True), 1.0)
    norm = arr / row_sum
    im = ax.imshow(norm, cmap=get_colormap("Blues" if cmap == "Blues" else cmap), vmin=0.0, vmax=1.0)
    fig.colorbar(im, ax=ax, fraction=0.046, pad=0.04, label="Recall rate")
    ax.set_xticks(np.arange(len(class_names)))
    ax.set_yticks(np.arange(len(class_names)))
    ax.set_xticklabels(class_names, rotation=25, ha="right")
    ax.set_yticklabels(class_names)
    for i in range(arr.shape[0]):
        for j in range(arr.shape[1]):
            # Blues vs dark-start sequential ramps
            fg = "white" if (cmap == "Blues" and norm[i, j] > 0.55) or (cmap != "Blues" and norm[i, j] < 0.45) else "#111827"
            ax.text(j, i, f"{norm[i, j] * 100:.1f}%\n({int(arr[i, j])})", ha="center", va="center", color=fg, fontsize=6.5)
    ax.set_xlabel("Predicted")
    ax.set_ylabel("True")
    if title:
        ax.set_title(title)
    return fig, ax


def plot_calibration(
    models: Sequence[tuple[str, Sequence[float], Sequence[float]]],
    *,
    ax: Axes | None = None,
    title: str = "Reliability / Calibration curve",
    palette: str = "werden_editorial",
    width_mm: float = 89.0,
    height_mm: float = 68.0,
) -> tuple[Figure, Axes]:
    """Probability calibration reliability diagram against the ideal diagonal (`line.calibration`)."""
    if ax is None:
        fig, ax = plt.subplots(figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)))
    else:
        fig = ax.figure
    colors = get_palette(palette, max(len(models), 1))
    ax.plot([0, 1], [0, 1], color="#9CA3AF", ls="--", lw=0.9, label="Perfectly calibrated")
    for idx, (name, mean_pred, frac_pos) in enumerate(models):
        ax.plot(mean_pred, frac_pos, color=colors[idx], marker="o", markersize=4.0, label=name)
    ax.set_xlabel("Mean predicted probability")
    ax.set_ylabel("Fraction of positives")
    ax.set_xlim(0, 1)
    ax.set_ylim(0, 1)
    if title:
        ax.set_title(title)
    ax.legend(frameon=False, loc="upper left")
    return fig, ax


def plot_radar(
    metrics: Sequence[str],
    series: Sequence[tuple[str, Sequence[float]]],
    *,
    ylim: tuple[float, float] = (0.0, 1.0),
    title: str = "Multi-metric comparison",
    palette: str = "npg",
    width_mm: float = 88.0,
    height_mm: float = 82.0,
) -> tuple[Figure, Axes]:
    """Polar radar / spider chart for multi-metric profile comparisons (`polar.radar`)."""
    colors = get_palette(palette, max(len(series), 1))
    angles = np.linspace(0.0, 2.0 * np.pi, len(metrics), endpoint=False).tolist()
    angles += angles[:1]
    fig, ax = plt.subplots(
        figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)),
        subplot_kw={"polar": True},
        layout="constrained",
    )
    for idx, (name, vals) in enumerate(series):
        closed = list(vals) + [vals[0]]
        ax.plot(angles, closed, color=colors[idx], label=name)
        ax.fill(angles, closed, color=colors[idx], alpha=0.16)
    ax.set_xticks(angles[:-1])
    ax.set_xticklabels(metrics)
    ax.set_ylim(*ylim)
    if title:
        ax.set_title(title, pad=12)
    ax.legend(frameon=False, loc="upper left", bbox_to_anchor=(1.06, 1.08))
    return fig, ax


def plot_polar_rose(
    sector_labels: Sequence[str],
    values: Sequence[float] | np.ndarray,
    *,
    cmap: str = "batlow",
    title: str = "Polar Nightingale rose",
    width_mm: float = 88.0,
    height_mm: float = 84.0,
) -> tuple[Figure, Axes]:
    """Nightingale rose / angular sector histogram on polar axes (`polar.rose`)."""
    vals = np.asarray(values, dtype=float)
    n = max(len(sector_labels), 1)
    angles = np.linspace(0.0, 2.0 * np.pi, n, endpoint=False)
    width = 2.0 * np.pi / n * 0.86
    norm_v = (vals - vals.min()) / max(float(np.ptp(vals)), 1e-12)
    cm = get_colormap(cmap)
    colors = [cm(0.15 + 0.78 * float(v)) for v in norm_v]

    fig, ax = plt.subplots(
        figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)),
        subplot_kw={"polar": True},
        layout="constrained",
    )
    ax.set_theta_zero_location("N")
    ax.set_theta_direction(-1)
    ax.bar(angles, vals, width=width, bottom=float(vals.max()) * 0.12, color=colors, edgecolor="white", linewidth=0.7, alpha=0.9)
    ax.set_xticks(angles)
    ax.set_xticklabels(sector_labels, fontsize=6.5)
    # Place radial tick labels in the least dense quadrant
    min_idx = int(np.argmin(vals))
    ax.set_rlabel_position(float(np.degrees(angles[min_idx])))
    ax.tick_params(axis="y", labelsize=5.5, labelcolor="#4B5563")
    ax.grid(alpha=0.35, lw=0.5)
    if title:
        ax.set_title(title, pad=10)
    return fig, ax


def plot_nested_donut(
    outer_groups: Sequence[tuple[str, Sequence[tuple[str, float]]]],
    *,
    center_label: str = "Total",
    title: str = "Hierarchical composition",
    palette: str = "werden_rose_slate",
    width_mm: float = 92.0,
    height_mm: float = 84.0,
) -> tuple[Figure, Axes]:
    """Two-level hierarchical concentric donut chart (`part.nested_donut`)."""
    base_colors = get_palette(palette, max(len(outer_groups), 1))
    inner_vals = [float(sum(v for _, v in children)) for _, children in outer_groups]
    inner_labels = [g for g, _ in outer_groups]
    outer_vals: list[float] = []
    outer_colors: list[tuple[float, float, float, float]] = []
    import matplotlib.colors as mcolors

    for idx, (_, children) in enumerate(outer_groups):
        rgb = mcolors.to_rgb(base_colors[idx])
        k = max(len(children), 1)
        for ci, (_, val) in enumerate(children):
            outer_vals.append(float(val))
            alpha = 0.92 - 0.36 * (ci / max(k - 1, 1))
            outer_colors.append((rgb[0], rgb[1], rgb[2], alpha))

    fig, ax = plt.subplots(figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)), layout="constrained")
    wedges_in, _ = ax.pie(
        inner_vals,
        radius=0.70,
        colors=base_colors,
        wedgeprops={"width": 0.26, "edgecolor": "white", "linewidth": 1.0},
        startangle=90,
    )
    outer_labels = [
        f"{sub_name} {val / max(sum(inner_vals), 1e-12) * 100:.0f}%"
        if (val / max(sum(inner_vals), 1e-12) >= 0.08)
        else ""
        for _, children in outer_groups
        for sub_name, val in children
    ]
    ax.pie(
        outer_vals,
        radius=1.0,
        labels=outer_labels,
        labeldistance=1.08,
        textprops={"fontsize": 5.5, "color": "#374151"},
        colors=outer_colors,
        wedgeprops={"width": 0.27, "edgecolor": "white", "linewidth": 0.8},
        startangle=90,
    )
    ax.text(0, 0, f"{center_label}\n{sum(inner_vals):.0f}", ha="center", va="center", fontsize=7.0, fontweight="bold")
    ax.legend(wedges_in, inner_labels, frameon=False, loc="center left", bbox_to_anchor=(1.02, 0.5))
    ax.set_aspect("equal")
    if title:
        ax.set_title(title)
    return fig, ax


def plot_training_curves(
    epochs: Sequence[float] | np.ndarray,
    runs: Sequence[tuple[str, np.ndarray]],
    *,
    ax: Axes | None = None,
    xlabel: str = "Epoch",
    ylabel: str = "Loss",
    title: str = "Multi-seed convergence (mean ± SD)",
    palette: str = "werden_editorial",
    width_mm: float = 92.0,
    height_mm: float = 64.0,
) -> tuple[Figure, Axes]:
    """Multi-replicate / multi-seed mean ± SD envelope curve (`line.multi_seed`)."""
    if ax is None:
        fig, ax = plt.subplots(figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)))
    else:
        fig = ax.figure
    colors = get_palette(palette, max(len(runs), 1))
    x = np.asarray(epochs, dtype=float)
    for idx, (name, matrix_seeds) in enumerate(runs):
        arr = np.asarray(matrix_seeds, dtype=float)
        mean = arr.mean(axis=0)
        sd = arr.std(axis=0, ddof=1) if arr.shape[0] > 1 else np.zeros_like(mean)
        ax.plot(x, mean, color=colors[idx], label=name)
        ax.fill_between(x, mean - sd, mean + sd, color=colors[idx], alpha=0.18, edgecolor="none")
    ax.set_xlabel(xlabel)
    ax.set_ylabel(ylabel)
    if title:
        ax.set_title(title)
    ax.legend(frameon=False)
    return fig, ax
