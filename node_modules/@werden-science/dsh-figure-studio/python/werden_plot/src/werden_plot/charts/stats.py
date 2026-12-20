"""Universal scatter, distribution, and interval chart archetypes."""

from __future__ import annotations

from typing import Sequence

import matplotlib.pyplot as plt
import numpy as np
from matplotlib.axes import Axes
from matplotlib.figure import Figure
from matplotlib.patches import Ellipse

from ..layout import mm_to_inches
from ..palettes import get_colormap, get_palette


def plot_raincloud(
    groups: Sequence[str],
    samples: Sequence[Sequence[float] | np.ndarray],
    *,
    ax: Axes | None = None,
    ylabel: str = "Value",
    title: str = "",
    palette: str = "npg",
    width_mm: float = 105.0,
    height_mm: float = 68.0,
    seed: int = 42,
) -> tuple[Figure, Axes]:
    """Raincloud plot: half-violin density + boxplot + jittered individual observations (`dist.raincloud`)."""
    if ax is None:
        fig, ax = plt.subplots(figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)))
    else:
        fig = ax.figure
    rng = np.random.default_rng(seed)
    colors = get_palette(palette, max(len(groups), 1))
    arrays = [np.asarray(s, dtype=float) for s in samples]
    positions = np.arange(len(groups), dtype=float)

    parts = ax.violinplot(arrays, positions=positions, widths=0.55, showmeans=False, showmedians=False, showextrema=False)
    for idx, body in enumerate(parts["bodies"]):
        verts = body.get_paths()[0].vertices
        verts[:, 0] = np.maximum(verts[:, 0], positions[idx])
        body.set_facecolor(colors[idx])
        body.set_alpha(0.38)
        body.set_edgecolor(colors[idx])
        body.set_linewidth(0.8)

    ax.boxplot(
        arrays,
        positions=positions - 0.06,
        widths=0.14,
        showfliers=False,
        patch_artist=True,
        boxprops={"facecolor": "white", "linewidth": 0.85},
        medianprops={"color": "#111827", "linewidth": 1.2},
        whiskerprops={"linewidth": 0.8},
        capprops={"linewidth": 0.8},
    )
    for idx, vals in enumerate(arrays):
        jitter = rng.uniform(-0.22, -0.14, size=len(vals))
        ax.scatter(positions[idx] + jitter, vals, s=10, color=colors[idx], alpha=0.65, edgecolors="none")

    ax.set_xticks(positions)
    ax.set_xticklabels(groups)
    ax.set_ylabel(ylabel)
    if title:
        ax.set_title(title)
    return fig, ax


def plot_box_violin(
    groups: Sequence[str],
    samples: Sequence[Sequence[float] | np.ndarray],
    *,
    ax: Axes | None = None,
    ylabel: str = "Value",
    title: str = "",
    palette: str = "werden_rose_slate",
    width_mm: float = 95.0,
    height_mm: float = 68.0,
) -> tuple[Figure, Axes]:
    """Symmetric KDE violin with embedded quartile box & white median dot (`dist.box_violin`)."""
    if ax is None:
        fig, ax = plt.subplots(figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)))
    else:
        fig = ax.figure
    colors = get_palette(palette, max(len(groups), 1))
    arrays = [np.asarray(s, dtype=float) for s in samples]
    pos = np.arange(len(groups), dtype=float)

    parts = ax.violinplot(arrays, positions=pos, widths=0.68, showmeans=False, showmedians=False, showextrema=False)
    for idx, body in enumerate(parts["bodies"]):
        body.set_facecolor(colors[idx])
        body.set_edgecolor(colors[idx])
        body.set_alpha(0.32)
        body.set_linewidth(1.0)

    for idx, vals in enumerate(arrays):
        q25, med, q75 = np.percentile(vals, [25, 50, 75])
        iqr = q75 - q25
        lo = float(vals[vals >= q25 - 1.5 * iqr].min()) if len(vals) else float(q25)
        hi = float(vals[vals <= q75 + 1.5 * iqr].max()) if len(vals) else float(q75)
        ax.plot([pos[idx], pos[idx]], [lo, hi], color="#374151", lw=1.0, zorder=3)
        ax.plot([pos[idx], pos[idx]], [q25, q75], color="#1F2937", lw=4.2, solid_capstyle="butt", zorder=4)
        ax.scatter([pos[idx]], [med], s=18, color="white", edgecolors="#1F2937", linewidths=0.8, zorder=5)

    ax.set_xticks(pos)
    ax.set_xticklabels(groups)
    ax.set_ylabel(ylabel)
    if title:
        ax.set_title(title)
    return fig, ax


def plot_bar_significance(
    groups: Sequence[str],
    samples: Sequence[Sequence[float] | np.ndarray],
    *,
    comparisons: Sequence[tuple[int, int, str]] = (),
    ax: Axes | None = None,
    ylabel: str = "Value",
    title: str = "",
    palette: str = "npg",
    width_mm: float = 95.0,
    height_mm: float = 68.0,
    seed: int = 7,
) -> tuple[Figure, Axes]:
    """Grouped/categorical bar + SD error + raw points + significance brackets (`bar.grouped_sig`)."""
    if ax is None:
        fig, ax = plt.subplots(figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)))
    else:
        fig = ax.figure
    rng = np.random.default_rng(seed)
    colors = get_palette(palette, max(len(groups), 1))
    arrays = [np.asarray(s, dtype=float) for s in samples]
    means = [float(a.mean()) for a in arrays]
    stds = [float(a.std(ddof=1)) if len(a) > 1 else 0.0 for a in arrays]
    x = np.arange(len(groups), dtype=float)

    ax.bar(x, means, yerr=stds, capsize=3.0, width=0.55, color=colors, alpha=0.82, edgecolor="none")
    for idx, vals in enumerate(arrays):
        ax.scatter(x[idx] + rng.uniform(-0.14, 0.14, len(vals)), vals, s=11, color="#1F2937", alpha=0.55, zorder=3)

    top = max((float(a.max()) for a in arrays), default=1.0)
    span = max(abs(top), 1.0)
    step = span * 0.11
    for level, (i1, i2, label) in enumerate(comparisons):
        y = top + step * (level + 0.6)
        h = step * 0.25
        ax.plot([i1, i1, i2, i2], [y, y + h, y + h, y], color="#1F2937", lw=0.85)
        ax.text((i1 + i2) / 2.0, y + h + step * 0.08, label, ha="center", va="bottom", fontsize=7.5)

    if comparisons:
        ax.set_ylim(top=top + step * (len(comparisons) + 1.4))
    ax.set_xticks(x)
    ax.set_xticklabels(groups)
    ax.set_ylabel(ylabel)
    if title:
        ax.set_title(title)
    return fig, ax


def plot_scatter_cluster(
    clusters: Sequence[tuple[str, np.ndarray, np.ndarray]],
    *,
    confidence_sigma: float = 2.0,
    ax: Axes | None = None,
    xlabel: str = "Dimension 1",
    ylabel: str = "Dimension 2",
    title: str = "",
    palette: str = "okabe_ito",
    width_mm: float = 92.0,
    height_mm: float = 74.0,
) -> tuple[Figure, Axes]:
    """Multi-group scatter plot with covariance confidence ellipses & centroids (`scatter.cluster_ellipse`)."""
    if ax is None:
        fig, ax = plt.subplots(figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)))
    else:
        fig = ax.figure
    colors = get_palette(palette, max(len(clusters), 1))
    markers = ["o", "s", "^", "D", "P", "v"]
    for idx, (label, xs, ys) in enumerate(clusters):
        x_arr = np.asarray(xs, dtype=float)
        y_arr = np.asarray(ys, dtype=float)
        c = colors[idx]
        ax.scatter(x_arr, y_arr, s=16, color=c, marker=markers[idx % len(markers)], alpha=0.72, edgecolors="none", label=label)
        if len(x_arr) >= 3:
            cov = np.cov(x_arr, y_arr)
            vals, vecs = np.linalg.eigh(cov)
            order = vals.argsort()[::-1]
            vals, vecs = vals[order], vecs[:, order]
            angle = float(np.degrees(np.arctan2(vecs[1, 0], vecs[0, 0])))
            w, h = 2.0 * confidence_sigma * np.sqrt(np.maximum(vals, 1e-12))
            ell = Ellipse((float(x_arr.mean()), float(y_arr.mean())), w, h, angle=angle, facecolor=c, edgecolor=c, alpha=0.14, lw=1.0)
            ax.add_patch(ell)
            ax.scatter([x_arr.mean()], [y_arr.mean()], s=46, color=c, marker="+", linewidths=1.4, zorder=4)
    ax.set_xlabel(xlabel)
    ax.set_ylabel(ylabel)
    if title:
        ax.set_title(title)
    ax.legend(frameon=False)
    return fig, ax


def plot_scatter_bubble(
    x: Sequence[float] | np.ndarray,
    y: Sequence[float] | np.ndarray,
    sizes: Sequence[float] | np.ndarray,
    color_vals: Sequence[float] | np.ndarray,
    *,
    labels: Sequence[str] | None = None,
    cmap: str = "batlow",
    cbar_label: str = "Auxiliary metric",
    ax: Axes | None = None,
    xlabel: str = "X",
    ylabel: str = "Y",
    title: str = "",
    width_mm: float = 98.0,
    height_mm: float = 72.0,
) -> tuple[Figure, Axes]:
    """4D bubble scatter plot encoding X, Y, area size, and continuous color (`scatter.bubble`)."""
    if ax is None:
        fig, ax = plt.subplots(figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)))
    else:
        fig = ax.figure
    s_arr = np.asarray(sizes, dtype=float)
    s_norm = 30.0 + 260.0 * (s_arr - s_arr.min()) / max(float(np.ptp(s_arr)), 1e-12)
    sc = ax.scatter(x, y, s=s_norm, c=color_vals, cmap=get_colormap(cmap), alpha=0.82, edgecolors="#1F2937", linewidths=0.55)
    fig.colorbar(sc, ax=ax, fraction=0.046, pad=0.04, label=cbar_label)
    if labels is not None:
        for xi, yi, txt in zip(x, y, labels):
            ax.annotate(txt, (xi, yi), xytext=(4, 3), textcoords="offset points", fontsize=6.5)
    ax.set_xlabel(xlabel)
    ax.set_ylabel(ylabel)
    if title:
        ax.set_title(title)
    return fig, ax


def plot_ecdf_qq(
    sample: Sequence[float] | np.ndarray,
    *,
    label: str = "Sample",
    palette: str = "werden_editorial",
    width_mm: float = 150.0,
    height_mm: float = 65.0,
) -> tuple[Figure, tuple[Axes, Axes]]:
    """Two-panel ECDF and normal Q-Q diagnostic figure (`dist.ecdf_qq`)."""
    arr = np.sort(np.asarray(sample, dtype=float))
    n = len(arr)
    probs = (np.arange(1, n + 1) - 0.5) / max(n, 1)
    u = np.clip(probs, 1e-6, 1 - 1e-6)
    t = np.sqrt(-2.0 * np.log(np.where(u < 0.5, u, 1.0 - u)))
    c0, c1, c2 = 2.515517, 0.802853, 0.010328
    d1, d2, d3 = 1.432788, 0.189269, 0.001308
    z_mag = t - (c0 + c1 * t + c2 * t**2) / (1.0 + d1 * t + d2 * t**2 + d3 * t**3)
    z = np.where(u < 0.5, -z_mag, z_mag)

    colors = get_palette(palette, 2)
    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)))
    ax1.step(arr, np.arange(1, n + 1) / max(n, 1), where="post", color=colors[0], label=label)
    ax1.set_xlabel("Observed value")
    ax1.set_ylabel("Empirical CDF")
    ax1.set_title("(a) ECDF")
    ax1.legend(frameon=False)

    ax2.scatter(z, arr, s=14, color=colors[0], alpha=0.8, edgecolors="none")
    slope = float(np.std(arr, ddof=1)) if n > 1 else 1.0
    intercept = float(np.mean(arr))
    ax2.plot([z.min(), z.max()], [intercept + slope * z.min(), intercept + slope * z.max()], color=colors[1], ls="--")
    ax2.set_xlabel("Theoretical normal quantiles")
    ax2.set_ylabel("Observed quantiles")
    ax2.set_title("(b) Normal Q–Q")
    return fig, (ax1, ax2)


def plot_bland_altman(
    method_a: Sequence[float] | np.ndarray,
    method_b: Sequence[float] | np.ndarray,
    *,
    ax: Axes | None = None,
    xlabel: str = "Mean of two methods",
    ylabel: str = "Difference (B − A)",
    title: str = "Bland–Altman agreement",
    palette: str = "werden_editorial",
    width_mm: float = 89.0,
    height_mm: float = 64.0,
) -> tuple[Figure, Axes]:
    """Bland-Altman plot with mean bias and ±1.96 SD limits of agreement (`scatter.bland_altman`)."""
    if ax is None:
        fig, ax = plt.subplots(figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)))
    else:
        fig = ax.figure
    colors = get_palette(palette, 2)
    a = np.asarray(method_a, dtype=float)
    b = np.asarray(method_b, dtype=float)
    mean_v = 0.5 * (a + b)
    diff = b - a
    bias = float(diff.mean())
    sd = float(diff.std(ddof=1)) if len(diff) > 1 else 0.0

    ax.scatter(mean_v, diff, s=18, color=colors[0], alpha=0.78, edgecolors="none")
    ax.axhline(bias, color=colors[1], lw=1.2, label=f"Bias = {bias:+.2f}")
    ax.axhline(bias + 1.96 * sd, color="#6B7280", ls="--", lw=0.9, label=f"+1.96 SD = {bias + 1.96 * sd:+.2f}")
    ax.axhline(bias - 1.96 * sd, color="#6B7280", ls="--", lw=0.9, label=f"-1.96 SD = {bias - 1.96 * sd:+.2f}")
    ax.set_xlabel(xlabel)
    ax.set_ylabel(ylabel)
    if title:
        ax.set_title(title)
    ax.legend(frameon=False)
    return fig, ax


def plot_ridgeline(
    labels: Sequence[str],
    samples: Sequence[Sequence[float] | np.ndarray],
    *,
    xlabel: str = "Value",
    title: str = "Ridgeline distributions",
    palette: str = "tol_muted",
    overlap: float = 0.55,
    width_mm: float = 95.0,
    height_mm: float = 78.0,
) -> tuple[Figure, Axes]:
    """Stacked Gaussian-KDE ridgeline (joyplot) in pure NumPy + Matplotlib (`dist.ridgeline`)."""
    colors = get_palette(palette, max(len(labels), 1))
    arrays = [np.asarray(s, dtype=float) for s in samples]
    xmin = min(float(a.min()) for a in arrays)
    xmax = max(float(a.max()) for a in arrays)
    pad = (xmax - xmin) * 0.12 or 1.0
    grid = np.linspace(xmin - pad, xmax + pad, 200)

    fig, ax = plt.subplots(figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)), layout="constrained")
    step = 1.0 - min(max(overlap, 0.0), 0.85)
    label_x = grid[0] - (grid[-1] - grid[0]) * 0.02
    for idx, (label, vals) in enumerate(zip(labels, arrays)):
        bw = max(1.06 * float(np.std(vals, ddof=1)) * (len(vals) ** (-0.2)), 1e-3)
        diff = (grid[:, None] - vals[None, :]) / bw
        density = np.exp(-0.5 * diff**2).mean(axis=1) / (bw * np.sqrt(2.0 * np.pi))
        density = density / max(float(density.max()), 1e-12) * 0.92
        baseline = (len(labels) - 1 - idx) * step
        ax.fill_between(grid, baseline, baseline + density, color=colors[idx], alpha=0.68, zorder=idx * 2 + 1)
        ax.plot(grid, baseline + density, color="#1F2937", lw=0.7, zorder=idx * 2 + 2)
        ax.text(label_x, baseline + 0.08, f"{label} (n={len(vals)})", ha="right", va="bottom", fontsize=6.2)

    ax.set_xlim(grid[0] - (grid[-1] - grid[0]) * 0.24, grid[-1])
    ax.set_yticks([])
    ax.spines["left"].set_visible(False)
    ax.set_xlabel(xlabel)
    if title:
        ax.set_title(title)
    return fig, ax


def plot_forest(
    labels: Sequence[str],
    estimates: Sequence[float],
    ci_low: Sequence[float],
    ci_high: Sequence[float],
    *,
    null_value: float = 1.0,
    pooled_last: bool = True,
    xlabel: str = "Effect Size (95% CI)",
    title: str = "Forest plot",
    palette: str = "werden_editorial",
    width_mm: float = 132.0,
    height_mm: float = 78.0,
) -> tuple[Figure, Axes]:
    """Effect-size / regression-coefficient / meta-analysis forest plot (`interval.forest`)."""
    colors = get_palette(palette, 2)
    est = np.asarray(estimates, dtype=float)
    lo = np.asarray(ci_low, dtype=float)
    hi = np.asarray(ci_high, dtype=float)
    y = np.arange(len(labels))[::-1]

    fig, ax = plt.subplots(figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)))
    ax.axvline(null_value, color="#6B7280", ls="--", lw=0.85)
    max_x = float(hi.max())
    min_x = float(lo.min())
    span = max(max_x - min_x, 0.5)
    text_x = max_x + span * 0.12

    for idx in range(len(labels)):
        is_pooled = pooled_last and idx == len(labels) - 1
        color = colors[1] if is_pooled else colors[0]
        ax.errorbar(
            est[idx],
            y[idx],
            xerr=[[est[idx] - lo[idx]], [hi[idx] - est[idx]]],
            fmt="D" if is_pooled else "s",
            color=color,
            capsize=2.8,
            markersize=5.5 if is_pooled else 4.5,
        )
        ax.text(text_x, y[idx], f"{est[idx]:.2f} [{lo[idx]:.2f}, {hi[idx]:.2f}]", va="center", ha="left", fontsize=7.0)

    ax.set_yticks(y)
    ax.set_yticklabels(labels)
    ax.set_xlim(min_x - span * 0.15, text_x + span * 0.55)
    ax.set_xlabel(xlabel)
    if title:
        ax.set_title(title)
    return fig, ax


def plot_dumbbell_slope(
    labels: Sequence[str],
    before_vals: Sequence[float] | np.ndarray,
    after_vals: Sequence[float] | np.ndarray,
    *,
    before_label: str = "Before",
    after_label: str = "After",
    ax: Axes | None = None,
    xlabel: str = "Metric",
    title: str = "",
    palette: str = "werden_editorial",
    width_mm: float = 95.0,
    height_mm: float = 68.0,
) -> tuple[Figure, Axes]:
    """Paired horizontal dumbbell interval comparison (`interval.dumbbell_slope`)."""
    if ax is None:
        fig, ax = plt.subplots(figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)))
    else:
        fig = ax.figure
    colors = get_palette(palette, 2)
    b_arr = np.asarray(before_vals, dtype=float)
    a_arr = np.asarray(after_vals, dtype=float)
    y = np.arange(len(labels), dtype=float)

    for yi, bv, av in zip(y, b_arr, a_arr):
        ax.plot([bv, av], [yi, yi], color="#9CA3AF", lw=1.6, zorder=1)
    ax.scatter(b_arr, y, s=38, color=colors[0], zorder=3, edgecolors="white", linewidths=0.6, label=before_label)
    ax.scatter(a_arr, y, s=38, color=colors[1], zorder=3, edgecolors="white", linewidths=0.6, label=after_label)
    ax.set_yticks(y)
    ax.set_yticklabels(labels)
    ax.set_xlabel(xlabel)
    if title:
        ax.set_title(title)
    ax.legend(frameon=False, loc="lower right")
    return fig, ax
