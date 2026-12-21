"""Matrix, omics, bioinformatics, survival, UpSet, and circular chord visualizations."""

from __future__ import annotations

from typing import Sequence

import matplotlib.pyplot as plt
import numpy as np
from matplotlib.axes import Axes
from matplotlib.figure import Figure
from matplotlib.path import Path as MplPath
from matplotlib.patches import PathPatch

from ..layout import mm_to_inches
from ..palettes import get_colormap, get_palette


def plot_annotated_heatmap(
    matrix: np.ndarray,
    row_labels: Sequence[str],
    col_labels: Sequence[str],
    *,
    ax: Axes | None = None,
    cmap: str = "werden_div_rb",
    vmin: float | None = None,
    vmax: float | None = None,
    cbar_label: str = "Value",
    fmt: str = ".2f",
    title: str = "",
    width_mm: float = 95.0,
    height_mm: float = 78.0,
) -> tuple[Figure, Axes]:
    """Annotated matrix heatmap with automatic foreground contrast text."""
    if ax is None:
        fig, ax = plt.subplots(figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)), layout="constrained")
    else:
        fig = ax.figure
    arr = np.asarray(matrix, dtype=float)
    lo = float(arr.min()) if vmin is None else vmin
    hi = float(arr.max()) if vmax is None else vmax
    im = ax.imshow(arr, cmap=get_colormap(cmap), vmin=lo, vmax=hi, aspect="auto")
    fig.colorbar(im, ax=ax, fraction=0.046, pad=0.04, label=cbar_label)
    ax.set_xticks(np.arange(len(col_labels)))
    ax.set_yticks(np.arange(len(row_labels)))
    ax.set_xticklabels(col_labels, rotation=35, ha="right")
    ax.set_yticklabels(row_labels)
    mid = 0.5 * (lo + hi)
    half = max(0.5 * (hi - lo), 1e-12)
    for i in range(arr.shape[0]):
        for j in range(arr.shape[1]):
            val = arr[i, j]
            fg = "white" if abs(val - mid) / half > 0.55 else "#111827"
            ax.text(j, i, format(val, fmt), ha="center", va="center", color=fg, fontsize=6.5)
    if title:
        ax.set_title(title)
    return fig, ax


def plot_volcano(
    log2fc: Sequence[float] | np.ndarray,
    pvalues: Sequence[float] | np.ndarray,
    *,
    labels: Sequence[str] | None = None,
    fc_thresh: float = 1.0,
    p_thresh: float = 0.05,
    top_n: int = 6,
    ax: Axes | None = None,
    title: str = "Volcano plot",
    palette: str = "werden_editorial",
    width_mm: float = 89.0,
    height_mm: float = 72.0,
) -> tuple[Figure, Axes]:
    """Differential expression / effect-size volcano plot with threshold lines."""
    if ax is None:
        fig, ax = plt.subplots(figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)), layout="constrained")
    else:
        fig = ax.figure
    colors = get_palette(palette, 2)
    fc = np.asarray(log2fc, dtype=float)
    nlp = -np.log10(np.clip(np.asarray(pvalues, dtype=float), 1e-300, 1.0))
    p_cut = -np.log10(p_thresh)

    up = (fc >= fc_thresh) & (nlp >= p_cut)
    down = (fc <= -fc_thresh) & (nlp >= p_cut)
    ns = ~(up | down)

    ax.scatter(fc[ns], nlp[ns], s=8, color="#9CA3AF", alpha=0.55, label="NS")
    ax.scatter(fc[up], nlp[up], s=12, color=colors[1], alpha=0.85, label="Up")
    ax.scatter(fc[down], nlp[down], s=12, color=colors[0], alpha=0.85, label="Down")
    ax.axvline(fc_thresh, color="#6B7280", ls="--", lw=0.75)
    ax.axvline(-fc_thresh, color="#6B7280", ls="--", lw=0.75)
    ax.axhline(p_cut, color="#6B7280", ls="--", lw=0.75)

    if labels is not None and top_n > 0:
        sig_idx = np.where(up | down)[0]
        if len(sig_idx) > 0:
            ranked = sig_idx[np.argsort(nlp[sig_idx])[-top_n:]]
            for idx in ranked:
                ax.annotate(labels[idx], (fc[idx], nlp[idx]), xytext=(4, 4), textcoords="offset points", fontsize=6.5)

    ax.set_xlabel(r"$\log_2$ Fold Change")
    ax.set_ylabel(r"$-\log_{10}(p\text{-value})$")
    if title:
        ax.set_title(title, pad=18)
    ax.legend(frameon=False, loc="lower center", bbox_to_anchor=(0.5, 1.01), ncol=3)
    return fig, ax


def plot_kaplan_meier(
    times: Sequence[float] | np.ndarray,
    curves: Sequence[tuple[str, Sequence[float] | np.ndarray, Sequence[int] | None]],
    *,
    pvalue_text: str = "",
    xlabel: str = "Time (months)",
    ylabel: str = "Survival probability",
    title: str = "Kaplan–Meier survival",
    palette: str = "lancet",
    width_mm: float = 95.0,
    height_mm: float = 78.0,
) -> tuple[Figure, tuple[Axes, Axes]]:
    """Step survival curve with aligned Number-at-Risk table."""
    colors = get_palette(palette, max(len(curves), 1))
    t = np.asarray(times, dtype=float)
    fig, (ax, ax_tbl) = plt.subplots(
        2,
        1,
        figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)),
        gridspec_kw={"height_ratios": [4.0, 1.3]},
        sharex=True,
    )
    for idx, (name, surv, _) in enumerate(curves):
        s = np.asarray(surv, dtype=float)
        ax.step(t, s, where="post", color=colors[idx], label=name)
    ax.set_ylim(0.0, 1.05)
    ax.set_ylabel(ylabel)
    if title:
        ax.set_title(title)
    if pvalue_text:
        ax.text(0.04, 0.1, pvalue_text, transform=ax.transAxes)
    ax.legend(frameon=False, loc="upper right")

    ax_tbl.axis("off")
    n_rows = max(len(curves), 1)
    for idx, (name, _, risk) in enumerate(curves):
        if risk is None:
            continue
        y = 0.85 - idx * (0.7 / n_rows)
        ax_tbl.text(t[0] - (t[-1] - t[0]) * 0.06, y, name, ha="right", va="center", fontsize=6.5, fontweight="bold")
        for ti, count in zip(t, risk):
            ax_tbl.text(ti, y, str(count), ha="center", va="center", fontsize=6.5)
    ax_tbl.set_xlabel(xlabel)
    return fig, (ax, ax_tbl)


def plot_upset_matrix(
    set_names: Sequence[str],
    intersections: Sequence[tuple[Sequence[int], int]],
    *,
    title: str = "Set intersections (UpSet)",
    palette: str = "werden_editorial",
    width_mm: float = 115.0,
    height_mm: float = 82.0,
) -> tuple[Figure, tuple[Axes, Axes]]:
    """Pure-Matplotlib UpSet plot: top intersection size bars + left set-size bars + dot-link matrix."""
    colors = get_palette(palette, 2)
    ordered = sorted(intersections, key=lambda item: item[1], reverse=True)
    n_sets = len(set_names)
    set_totals = np.zeros(n_sets, dtype=float)
    for members, cnt in ordered:
        for m in members:
            if 0 <= m < n_sets:
                set_totals[m] += cnt

    fig = plt.figure(figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)), layout="constrained")
    gs = fig.add_gridspec(2, 2, width_ratios=[1.1, 3.2], height_ratios=[2.1, 1.5], wspace=0.06, hspace=0.06)
    ax_bar = fig.add_subplot(gs[0, 1])
    ax_set = fig.add_subplot(gs[1, 0])
    ax_mat = fig.add_subplot(gs[1, 1], sharex=ax_bar, sharey=ax_set)

    x = np.arange(len(ordered))
    counts = [c for _, c in ordered]
    ax_bar.bar(x, counts, color=colors[0], width=0.55)
    for xi, c in zip(x, counts):
        ax_bar.text(xi, c, str(c), ha="center", va="bottom", fontsize=6.0)
    ax_bar.set_ylabel("Intersection size")
    ax_bar.tick_params(axis="x", labelbottom=False)
    if title:
        ax_bar.set_title(f"{title} (n={sum(counts)})")

    y_pos = np.arange(n_sets)
    ax_set.barh(y_pos, set_totals, color=colors[1], height=0.55)
    ax_set.invert_xaxis()
    ax_set.set_yticks(y_pos)
    ax_set.set_yticklabels(set_names)
    ax_set.set_xlabel("Set size")
    ax_set.spines["left"].set_visible(False)
    ax_set.spines["right"].set_visible(True)

    for xi, (members, _) in enumerate(ordered):
        member_set = set(members)
        for yi in range(n_sets):
            ax_mat.scatter(xi, yi, s=32, color=colors[0] if yi in member_set else "#E5E7EB", zorder=3)
        if len(members) >= 2:
            ax_mat.plot([xi, xi], [min(members), max(members)], color=colors[0], lw=1.3, zorder=2)

    ax_mat.tick_params(axis="y", labelleft=False, length=0)
    ax_mat.set_xticks([])
    ax_mat.spines["bottom"].set_visible(False)
    ax_mat.spines["left"].set_visible(False)
    ax_mat.set_ylim(-0.6, n_sets - 0.4)
    return fig, (ax_bar, ax_mat)


def plot_circular_chord(
    nodes: Sequence[str],
    matrix: np.ndarray,
    *,
    title: str = "Circular chord flow",
    palette: str = "npg",
    width_mm: float = 95.0,
    height_mm: float = 95.0,
) -> tuple[Figure, Axes]:
    """Pure-Matplotlib circular chord diagram using quadratic Bezier ribbons."""
    n = len(nodes)
    colors = get_palette(palette, max(n, 1))
    arr = np.asarray(matrix, dtype=float)
    angles = np.linspace(0, 2.0 * np.pi, n, endpoint=False)
    fig, ax = plt.subplots(figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)), layout="constrained")

    max_w = max(float(arr.max()), 1e-12)
    for i in range(n):
        for j in range(i + 1, n):
            weight = float(arr[i, j] + arr[j, i])
            if weight <= 0:
                continue
            p0 = (np.cos(angles[i]), np.sin(angles[i]))
            p1 = (np.cos(angles[j]), np.sin(angles[j]))
            path = MplPath([p0, (0.0, 0.0), p1], [MplPath.MOVETO, MplPath.CURVE3, MplPath.CURVE3])
            lw = 0.6 + 3.8 * (weight / max_w)
            patch = PathPatch(path, facecolor="none", edgecolor=colors[i], lw=lw, alpha=0.45)
            ax.add_patch(patch)

    for idx, (name, ang) in enumerate(zip(nodes, angles)):
        x, y = float(np.cos(ang)), float(np.sin(ang))
        ax.scatter(x, y, s=90, color=colors[idx], zorder=5, edgecolors="white", linewidths=0.8)
        ha = "left" if x > 0.25 else ("right" if x < -0.25 else "center")
        va = "bottom" if y > 0.25 else ("top" if y < -0.25 else "center")
        ax.text(x * 1.15, y * 1.15, name, ha=ha, va=va, fontsize=6.5, fontweight="medium")

    ax.text(0.0, -1.42, r"Line width $\propto$ symmetric flow weight", ha="center", va="bottom", fontsize=5.8, color="#6B7280")
    ax.set_xlim(-1.48, 1.48)
    ax.set_ylim(-1.48, 1.48)
    ax.set_aspect("equal")
    ax.axis("off")
    if title:
        ax.set_title(title)
    return fig, ax
