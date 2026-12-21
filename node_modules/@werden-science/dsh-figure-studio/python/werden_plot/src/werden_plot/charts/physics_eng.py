"""Field contours, ternary phase, 3D surface, Bode frequency, Sankey flow, and parallel coordinates."""

from __future__ import annotations

from typing import Sequence

import matplotlib.pyplot as plt
import numpy as np
from matplotlib.axes import Axes
from matplotlib.figure import Figure
from matplotlib.patches import PathPatch, Rectangle
from matplotlib.path import Path as MplPath

from ..layout import mm_to_inches
from ..palettes import get_colormap, get_palette


def plot_contour_streamline(
    x: np.ndarray,
    y: np.ndarray,
    u: np.ndarray,
    v: np.ndarray,
    scalar: np.ndarray | None = None,
    *,
    ax: Axes | None = None,
    cmap: str = "viridis",
    cbar_label: str = "Scalar magnitude",
    xlabel: str = "X",
    ylabel: str = "Y",
    title: str = "2D scalar contour + vector streamlines",
    width_mm: float = 110.0,
    height_mm: float = 75.0,
) -> tuple[Figure, Axes]:
    """2D scalar contourf + streamlines (`vector.contour_stream`)."""
    if ax is None:
        fig, ax = plt.subplots(figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)))
    else:
        fig = ax.figure
    field = scalar if scalar is not None else np.hypot(u, v)
    cf = ax.contourf(x, y, field, levels=24, cmap=get_colormap(cmap))
    ax.streamplot(x, y, u, v, color="white", linewidth=0.7, density=1.1, arrowsize=0.7)
    fig.colorbar(cf, ax=ax, fraction=0.046, pad=0.04, label=cbar_label)
    ax.set_xlabel(xlabel)
    ax.set_ylabel(ylabel)
    ax.set_aspect("equal")
    if title:
        ax.set_title(title)
    return fig, ax


def plot_ternary_phase(
    a: Sequence[float] | np.ndarray,
    b: Sequence[float] | np.ndarray,
    c: Sequence[float] | np.ndarray,
    values: Sequence[float] | np.ndarray,
    *,
    corner_labels: tuple[str, str, str] = ("Component A", "Component B", "Component C"),
    cbar_label: str = "Property",
    cmap: str = "cividis",
    title: str = "Ternary composition diagram",
    width_mm: float = 92.0,
    height_mm: float = 82.0,
) -> tuple[Figure, Axes]:
    """Pure-Matplotlib equilateral ternary diagram (`ternary.phase`)."""
    a_arr = np.asarray(a, dtype=float)
    b_arr = np.asarray(b, dtype=float)
    c_arr = np.asarray(c, dtype=float)
    total = np.maximum(a_arr + b_arr + c_arr, 1e-12)
    b_n = b_arr / total
    c_n = c_arr / total
    px = 0.5 * (2.0 * b_n + c_n)
    py = (np.sqrt(3.0) / 2.0) * c_n

    fig, ax = plt.subplots(
        figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)),
        layout="constrained",
    )
    h = float(np.sqrt(3.0) / 2.0)
    ax.plot([0.0, 1.0, 0.5, 0.0], [0.0, 0.0, h, 0.0], color="#1F2937", lw=1.0)
    for f in (0.2, 0.4, 0.6, 0.8):
        ax.plot([f / 2.0, 1.0 - f / 2.0], [f * h, f * h], color="#D1D5DB", lw=0.5, zorder=0)
        ax.plot([f, f / 2.0], [0.0, f * h], color="#D1D5DB", lw=0.5, zorder=0)
        ax.plot([f, 0.5 + f / 2.0], [0.0, (1.0 - f) * h], color="#D1D5DB", lw=0.5, zorder=0)
        ax.text(f, -0.02, f"{f:.1f}", ha="center", va="top", fontsize=5.5, color="#6B7280")

    sc = ax.scatter(px, py, c=values, cmap=get_colormap(cmap), s=24, edgecolors="white", linewidths=0.35, zorder=3)
    fig.colorbar(sc, ax=ax, fraction=0.042, pad=0.07, shrink=0.78, label=cbar_label)
    ax.text(-0.02, -0.045, corner_labels[0], ha="left", va="top", fontsize=6.5, fontweight="semibold")
    ax.text(1.02, -0.045, corner_labels[1], ha="right", va="top", fontsize=6.5, fontweight="semibold")
    ax.text(0.5, h + 0.025, corner_labels[2], ha="center", va="bottom", fontsize=6.5, fontweight="semibold")
    ax.set_xlim(-0.06, 1.06)
    ax.set_ylim(-0.10, h + 0.10)
    ax.set_aspect("equal")
    ax.axis("off")
    if title:
        ax.set_title(title, pad=6)
    return fig, ax


def plot_surface_3d(
    x: np.ndarray,
    y: np.ndarray,
    z: np.ndarray,
    *,
    cmap: str = "viridis",
    xlabel: str = "X",
    ylabel: str = "Y",
    zlabel: str = "Z",
    title: str = "3D response surface",
    width_mm: float = 105.0,
    height_mm: float = 82.0,
) -> tuple[Figure, Axes]:
    """Publication 3D surface plot with floor contour projection (`three_d.surface_proj`)."""
    fig = plt.figure(figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)))
    ax = fig.add_subplot(111, projection="3d")
    surf = ax.plot_surface(x, y, z, cmap=get_colormap(cmap), linewidth=0, antialiased=True, alpha=0.92)
    z_floor = float(np.min(z)) - 0.15 * max(float(np.ptp(z)), 1e-6)
    ax.contourf(x, y, z, zdir="z", offset=z_floor, cmap=get_colormap(cmap), alpha=0.35)
    ax.set_zlim(z_floor, float(np.max(z)))
    ax.zaxis.set_major_locator(plt.MaxNLocator(4))
    ax.xaxis.set_major_locator(plt.MaxNLocator(4))
    ax.yaxis.set_major_locator(plt.MaxNLocator(4))
    ax.tick_params(axis="z", pad=3)
    fig.colorbar(surf, ax=ax, shrink=0.55, aspect=14, pad=0.12)
    ax.set_xlabel(xlabel, labelpad=4)
    ax.set_ylabel(ylabel, labelpad=4)
    ax.set_zlabel(zlabel, labelpad=4)
    fig.subplots_adjust(left=0.03, right=0.86, top=0.90, bottom=0.06)
    if title:
        ax.set_title(title, pad=4)
    return fig, ax


def plot_bode_response(
    freq_hz: Sequence[float] | np.ndarray,
    mag_db: Sequence[float] | np.ndarray,
    phase_deg: Sequence[float] | np.ndarray,
    *,
    title: str = "Log-frequency magnitude & phase",
    palette: str = "werden_editorial",
    width_mm: float = 95.0,
    height_mm: float = 78.0,
) -> tuple[Figure, tuple[Axes, Axes]]:
    """Log-frequency magnitude (dB) and phase (deg) Bode diagram (`signal.bode`)."""
    colors = get_palette(palette, 2)
    f = np.asarray(freq_hz, dtype=float)
    fig, (ax1, ax2) = plt.subplots(
        2, 1, sharex=True, figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)), layout="constrained"
    )
    ax1.semilogx(f, mag_db, color=colors[0])
    ax1.axhline(-3.0, color="#9CA3AF", ls=":", lw=0.8)
    ax1.set_ylabel("Magnitude (dB)")
    ax1.grid(True, which="both", alpha=0.3)
    if title:
        ax1.set_title(title)

    ax2.semilogx(f, phase_deg, color=colors[1])
    ax2.set_xlabel("Frequency (Hz)")
    ax2.set_ylabel("Phase (deg)")
    ax2.grid(True, which="both", alpha=0.3)
    return fig, (ax1, ax2)


def plot_sankey_flow(
    left_labels: Sequence[str],
    right_labels: Sequence[str],
    flows: Sequence[tuple[int, int, float]],
    *,
    title: str = "Sankey / Alluvial flow",
    palette: str = "npg",
    width_mm: float = 115.0,
    height_mm: float = 74.0,
) -> tuple[Figure, Axes]:
    """Two-stage Sankey / alluvial flow diagram using cubic Bezier bands (`flow.sankey`)."""
    colors = get_palette(palette, max(len(left_labels), 1))
    left_totals = np.zeros(len(left_labels), dtype=float)
    right_totals = np.zeros(len(right_labels), dtype=float)
    for li, ri, val in flows:
        left_totals[li] += val
        right_totals[ri] += val

    gap = max(float(left_totals.sum()), 1.0) * 0.06
    left_y = np.zeros(len(left_labels), dtype=float)
    cur = 0.0
    for i, tot in enumerate(left_totals):
        left_y[i] = cur
        cur += tot + gap
    right_y = np.zeros(len(right_labels), dtype=float)
    cur = 0.0
    for j, tot in enumerate(right_totals):
        right_y[j] = cur
        cur += tot + gap

    fig, ax = plt.subplots(figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)))
    left_cursor = left_y.copy()
    right_cursor = right_y.copy()
    bar_w = 0.06

    for li, ri, val in flows:
        if val <= 0:
            continue
        y0_b = left_cursor[li]
        y0_t = y0_b + val
        left_cursor[li] = y0_t
        y1_b = right_cursor[ri]
        y1_t = y1_b + val
        right_cursor[ri] = y1_t

        verts = [
            (bar_w, y0_b),
            (0.5, y0_b),
            (0.5, y1_b),
            (1.0 - bar_w, y1_b),
            (1.0 - bar_w, y1_t),
            (0.5, y1_t),
            (0.5, y0_t),
            (bar_w, y0_t),
            (bar_w, y0_b),
        ]
        codes = [
            MplPath.MOVETO,
            MplPath.CURVE4,
            MplPath.CURVE4,
            MplPath.CURVE4,
            MplPath.LINETO,
            MplPath.CURVE4,
            MplPath.CURVE4,
            MplPath.CURVE4,
            MplPath.CLOSEPOLY,
        ]
        ax.add_patch(PathPatch(MplPath(verts, codes), facecolor=colors[li], edgecolor="none", alpha=0.42))

    for i, (label, tot) in enumerate(zip(left_labels, left_totals)):
        ax.add_patch(Rectangle((0.0, left_y[i]), bar_w, tot, facecolor=colors[i], edgecolor="none"))
        ax.text(-0.02, left_y[i] + tot / 2.0, label, ha="right", va="center", fontsize=7.5)

    for j, (label, tot) in enumerate(zip(right_labels, right_totals)):
        ax.add_patch(Rectangle((1.0 - bar_w, right_y[j]), bar_w, tot, facecolor="#4B5563", edgecolor="none"))
        ax.text(1.02, right_y[j] + tot / 2.0, label, ha="left", va="center", fontsize=7.5)

    ax.set_xlim(-0.28, 1.28)
    ax.set_ylim(-gap * 0.5, max(float((left_y + left_totals).max()), float((right_y + right_totals).max())) + gap * 0.5)
    ax.axis("off")
    if title:
        ax.set_title(title)
    return fig, ax


def plot_parallel_coords(
    axis_names: Sequence[str],
    groups: Sequence[tuple[str, np.ndarray]],
    *,
    normalize_axes: bool = True,
    title: str = "Parallel coordinates",
    palette: str = "werden_plum_amber",
    width_mm: float = 115.0,
    height_mm: float = 68.0,
) -> tuple[Figure, Axes]:
    """Multi-dimensional parallel coordinates with per-axis min-max normalization & group means (`multivar.parallel`)."""
    colors = get_palette(palette, max(len(groups), 1))
    all_rows = np.vstack([np.asarray(mat, dtype=float) for _, mat in groups])
    lo = all_rows.min(axis=0)
    hi = all_rows.max(axis=0)
    span = np.maximum(hi - lo, 1e-12)

    fig, ax = plt.subplots(figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)), layout="constrained")
    x = np.arange(len(axis_names), dtype=float)
    for xi in x:
        ax.axvline(xi, color="#D1D5DB", lw=0.8, zorder=1)
        if normalize_axes:
            ax.text(xi, 1.03, f"{hi[int(xi)]:.1f}", ha="center", va="bottom", fontsize=5.8, color="#6B7280")
            ax.text(xi, -0.04, f"{lo[int(xi)]:.1f}", ha="center", va="top", fontsize=5.8, color="#6B7280")

    for idx, (label, mat) in enumerate(groups):
        arr = np.asarray(mat, dtype=float)
        scaled = (arr - lo) / span if normalize_axes else arr
        for row in scaled:
            ax.plot(x, row, color=colors[idx], alpha=0.22, lw=0.8, zorder=2)
        ax.plot(x, scaled.mean(axis=0), color=colors[idx], lw=1.8, marker="o", markersize=3.2, zorder=4, label=label)

    ax.set_xticks(x)
    ax.set_xticklabels(axis_names)
    if normalize_axes:
        ax.set_ylim(-0.14, 1.15)
        ax.set_yticks([0.0, 0.5, 1.0])
        ax.set_yticklabels(["Min", "Mid", "Max"])
    ax.spines["left"].set_visible(False)
    if title:
        ax.set_title(title, pad=18)
    ax.legend(
        frameon=False,
        loc="lower center",
        bbox_to_anchor=(0.5, 1.01),
        ncol=min(len(groups), 4),
    )
    return fig, ax
