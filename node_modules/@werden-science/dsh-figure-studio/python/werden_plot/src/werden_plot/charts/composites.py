"""High-impact clean-room composite & multi-encoding publication figures (`composite.*`).

All implementations in this module are 100% original MIT code authored for `Werden-Science`
using standard Matplotlib + NumPy primitives and audited scientific palettes.
"""

from __future__ import annotations

from typing import Sequence

import matplotlib.pyplot as plt
import numpy as np
from matplotlib.axes import Axes
from matplotlib.cm import ScalarMappable
from matplotlib.colors import Normalize
from matplotlib.figure import Figure
from matplotlib.patches import Circle, Wedge

from ..layout import mm_to_inches
from ..palettes import get_colormap, get_palette


def plot_radial_grouped_bar(
    clusters: Sequence[tuple[str, Sequence[tuple[str, Sequence[float]]]]],
    series_names: Sequence[str],
    *,
    center_title: str = "Benchmark",
    inner_radius: float = 0.34,
    normalize_per_task: bool = True,
    palette: str = "werden_rose_slate",
    title: str = "",
    width_mm: float = 122.0,
    height_mm: float = 122.0,
) -> tuple[Figure, Axes]:
    """Circular grouped radial comparison bar chart (`composite.radial_grouped_bar`).

    Ideal for comparing 2–4 models/methods across 8–16 tasks grouped into domain clusters.
    Note: When `normalize_per_task=True`, radial bar length reflects relative standing within
    each task while exact raw values are printed at bar tips.
    """
    colors = get_palette(palette, max(len(series_names), 1))
    n_series = len(series_names)
    tasks: list[tuple[str, str, np.ndarray]] = []
    for cluster_name, items in clusters:
        for task_name, vals in items:
            tasks.append((cluster_name, task_name, np.asarray(vals, dtype=float)))

    n_tasks = max(len(tasks), 1)
    n_clusters = max(len(clusters), 1)
    gap_rad = 0.08
    usable_rad = 2.0 * np.pi - n_clusters * gap_rad
    slot_rad = usable_rad / n_tasks

    fig, ax = plt.subplots(figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)))
    ax.set_aspect("equal")
    ax.axis("off")

    cursor = np.pi / 2.0
    for cluster_name, items in clusters:
        c_start = cursor
        for task_name, raw_vals in items:
            vals = np.asarray(raw_vals, dtype=float)
            if normalize_per_task and np.ptp(vals) > 1e-9:
                vmin = float(vals.min()) - 0.25 * float(np.ptp(vals))
                vmax = float(vals.max())
                lengths = 0.14 + 0.50 * (vals - vmin) / max(vmax - vmin, 1e-9)
            else:
                lengths = 0.55 * vals / max(float(vals.max()), 1e-9)

            bar_span = slot_rad * 0.78
            bar_w = bar_span / max(n_series, 1)
            t0 = cursor - slot_rad * 0.11
            for si in range(n_series):
                th_hi = np.degrees(t0 - si * bar_w)
                th_lo = np.degrees(t0 - (si + 0.88) * bar_w)
                r_end = inner_radius + float(lengths[si])
                wedge = Wedge(
                    (0.0, 0.0),
                    r_end,
                    th_lo,
                    th_hi,
                    width=float(lengths[si]),
                    facecolor=colors[si],
                    edgecolor="white",
                    linewidth=0.45,
                    alpha=0.92,
                )
                ax.add_patch(wedge)
                mid_rad = np.radians(0.5 * (th_lo + th_hi))
                rot = np.degrees(mid_rad)
                if 90 < (rot % 360) < 270:
                    rot += 180
                ax.text(
                    (r_end - 0.045) * np.cos(mid_rad),
                    (r_end - 0.045) * np.sin(mid_rad),
                    f"{vals[si]:.1f}",
                    ha="center",
                    va="center",
                    rotation=rot,
                    fontsize=5.2,
                    color="white" if si == 0 else "#1F2937",
                    fontweight="bold" if si == 0 else "normal",
                )

            task_mid = cursor - slot_rad * 0.5
            t_deg = float(np.degrees(task_mid)) % 360.0
            t_rot = t_deg - 90.0
            if t_rot > 90.0:
                t_rot -= 180.0
            if t_rot < -90.0:
                t_rot += 180.0
            ax.text(
                0.98 * np.cos(task_mid),
                0.98 * np.sin(task_mid),
                task_name,
                ha="center",
                va="center",
                rotation=t_rot,
                fontsize=6.4,
                fontweight="semibold",
                color="#1F2937",
            )
            cursor -= slot_rad

        c_end = cursor
        arc = Wedge(
            (0.0, 0.0),
            1.11,
            np.degrees(c_end + slot_rad * 0.08),
            np.degrees(c_start - slot_rad * 0.08),
            width=0.018,
            facecolor="#D1D5DB",
            edgecolor="none",
        )
        ax.add_patch(arc)
        c_mid = 0.5 * (c_start + c_end)
        ax.text(
            1.21 * np.cos(c_mid),
            1.21 * np.sin(c_mid),
            cluster_name,
            ha="center",
            va="center",
            fontsize=7.0,
            fontweight="bold",
            color="#4B5563",
        )
        cursor -= gap_rad

    ax.add_patch(Circle((0.0, 0.0), inner_radius - 0.01, facecolor="white", edgecolor="#D1D5DB", lw=0.9, zorder=5))
    ax.text(0.0, 0.0, center_title, ha="center", va="center", fontsize=9.5, fontweight="bold", color="#374151", zorder=6)

    handles = [Wedge((0, 0), 0.1, 0, 60, facecolor=colors[i], label=series_names[i]) for i in range(n_series)]
    ax.legend(handles=handles, frameon=False, loc="upper left", bbox_to_anchor=(-0.04, 1.04), fontsize=6.8)
    ax.set_xlim(-1.35, 1.35)
    ax.set_ylim(-1.32, 1.32)
    if title:
        ax.set_title(title, pad=6)
    return fig, ax


def plot_radar_ridgeline(
    dimensions: Sequence[str],
    rings: Sequence[tuple[str, Sequence[float]]],
    *,
    palette: str = "werden_rose_slate",
    title: str = "",
    width_mm: float = 98.0,
    height_mm: float = 92.0,
) -> tuple[Figure, Axes]:
    """Polar radar + concentric smooth density ridgeline fusion (`composite.radar_ridgeline`)."""
    colors = get_palette(palette, max(len(rings), 1))
    n_dim = max(len(dimensions), 3)
    dim_angles = np.linspace(0.0, 2.0 * np.pi, n_dim, endpoint=False)
    theta_fine = np.linspace(0.0, 2.0 * np.pi, 360)

    fig, ax = plt.subplots(figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)), subplot_kw={"polar": True})
    ax.set_theta_zero_location("N")
    ax.set_theta_direction(-1)

    n_rings = max(len(rings), 1)
    sigma = 2.0 * np.pi / (n_dim * 2.35)
    for idx, (label, weights) in enumerate(rings):
        base_r = 0.25 + idx * 0.26
        w_arr = np.asarray(weights, dtype=float)
        w_norm = (w_arr - w_arr.min()) / max(float(np.ptp(w_arr)), 1e-9)
        wave = np.zeros_like(theta_fine)
        for ang, amp in zip(dim_angles, w_norm):
            delta = np.angle(np.exp(1j * (theta_fine - ang)))
            wave += (0.04 + 0.16 * float(amp)) * np.exp(-0.5 * (delta / sigma) ** 2)
        r_outer = base_r + wave
        r_inner = np.full_like(theta_fine, base_r)
        poly_th = np.concatenate([theta_fine, theta_fine[::-1]])
        poly_r = np.concatenate([r_outer, r_inner[::-1]])
        ax.fill(poly_th, poly_r, facecolor=colors[idx], edgecolor="none", alpha=0.68, zorder=10 - idx, label=label)
        ax.plot(theta_fine, r_outer, color=colors[idx], lw=1.0, zorder=11 - idx)
        ax.plot(theta_fine, r_inner, color="#E5E7EB", lw=0.6, zorder=1)

    ax.set_xticks(dim_angles)
    ax.set_xticklabels(dimensions, fontsize=7.0)
    ax.set_yticks([])
    ax.spines["polar"].set_color("#E5E7EB")
    ax.grid(axis="x", alpha=0.35, lw=0.6)
    ax.legend(frameon=False, loc="center left", bbox_to_anchor=(1.06, 0.5), fontsize=7.0)
    if title:
        ax.set_title(title, pad=14)
    return fig, ax


def _pearson_pvalue_approx(r: float, n: int) -> float:
    """Two-tailed Student-t p-value approximation via normal/Cornish-Fisher without SciPy."""
    if n <= 3 or abs(r) >= 0.999999:
        return 0.0 if abs(r) >= 0.999999 else 1.0
    df = n - 2
    t_abs = abs(r) * np.sqrt(df / max(1.0 - r * r, 1e-12))
    # Wallace normal approximation to Student-t distribution
    z = np.sqrt(df * np.log1p((t_abs * t_abs) / df)) * (1.0 - 1.0 / (4.0 * df))
    # Abramowitz & Stegun erfc approximation
    p_one = 0.5 * float(np.exp(-0.5 * z * z) / (1.0 + 0.3275911 * z * 1.4))
    # Accurate rational approximation for normal tail
    k = 1.0 / (1.0 + 0.2316419 * z)
    poly = k * (0.319381530 + k * (-0.356563782 + k * (1.781477937 + k * (-1.821255978 + 1.330274429 * k))))
    p_two = 2.0 * (1.0 / np.sqrt(2.0 * np.pi)) * float(np.exp(-0.5 * z * z)) * poly
    return float(np.clip(p_two if np.isfinite(p_two) else p_one, 0.0, 1.0))


def plot_violin_corr_matrix(
    var_names: Sequence[str],
    data: np.ndarray,
    *,
    cmap: str = "werden_slate_rose",
    palette: str = "werden_rose_slate",
    title: str = "",
    width_mm: float = 176.0,
    height_mm: float = 96.0,
    seed: int = 17,
) -> tuple[Figure, tuple[Axes, np.ndarray]]:
    """Two-panel composite: `(a)` horizontal violins + `(b)` pair correlation matrix (`composite.violin_corr_matrix`)."""
    rng = np.random.default_rng(seed)
    mat = np.asarray(data, dtype=float)
    n_samples, k = mat.shape
    centered = mat - mat.mean(axis=0, keepdims=True)
    corr = np.corrcoef(mat, rowvar=False)
    colors = get_palette(palette, 2)
    div_cmap = get_colormap(cmap)

    fig = plt.figure(figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)))
    outer = fig.add_gridspec(1, 3, width_ratios=[1.15, 2.35, 0.08], wspace=0.22)

    # Panel (a): Horizontal violins + jittered points
    ax_v = fig.add_subplot(outer[0, 0])
    pos = np.arange(k, dtype=float)[::-1]
    cols_list = [centered[:, i] for i in range(k)]
    parts = ax_v.violinplot(cols_list, positions=pos, vert=False, widths=0.68, showmeans=False, showmedians=False, showextrema=False)
    for body in parts["bodies"]:
        body.set_facecolor(colors[0])
        body.set_edgecolor(colors[0])
        body.set_alpha(0.55)
        body.set_linewidth(0.7)
    for idx, vals in enumerate(cols_list):
        jit = rng.uniform(-0.14, 0.14, size=min(len(vals), 90))
        sub = vals[: len(jit)]
        ax_v.scatter(sub, pos[idx] + jit, s=3.5, color=colors[1], alpha=0.55, edgecolors="none")
    ax_v.axvline(0.0, color="#6B7280", ls=":", lw=0.8)
    ax_v.set_yticks(pos)
    ax_v.set_yticklabels(var_names, fontsize=7.2)
    ax_v.set_xlabel("Centered distribution / Residual")
    ax_v.spines["top"].set_visible(True)
    ax_v.spines["right"].set_visible(True)
    ax_v.text(-0.16, 1.03, "(a)", transform=ax_v.transAxes, fontweight="bold", fontsize=8.5)

    # Panel (b): K x K correlation pair grid
    sub_gs = outer[0, 1].subgridspec(k, k, wspace=0.05, hspace=0.05)
    grid_axes = np.empty((k, k), dtype=object)
    for i in range(k):
        for j in range(k):
            ax = fig.add_subplot(sub_gs[i, j])
            grid_axes[i, j] = ax
            for sp in ax.spines.values():
                sp.set_visible(True)
                sp.set_linewidth(0.45)
                sp.set_edgecolor("#D1D5DB")
            if i == j:
                ax.hist(mat[:, i], bins=12, color="#C2A39B", edgecolor="white", linewidth=0.3)
            elif i > j:
                ax.scatter(mat[:, j], mat[:, i], s=2.2, color=colors[1], alpha=0.42, edgecolors="none")
            else:
                r_val = float(corr[i, j])
                pv = _pearson_pvalue_approx(r_val, n_samples)
                stars = "***" if pv < 0.001 else ("**" if pv < 0.01 else ("*" if pv < 0.05 else ""))
                bg = div_cmap(0.5 + 0.5 * r_val)
                ax.set_facecolor(bg)
                ax.text(0.5, 0.56 if stars else 0.5, f"{r_val:.2f}", transform=ax.transAxes, ha="center", va="center", fontsize=6.0, color="#111827")
                if stars:
                    ax.text(0.5, 0.26, stars, transform=ax.transAxes, ha="center", va="center", fontsize=5.8, color="#111827")

            if i < k - 1:
                ax.set_xticks([])
            else:
                ax.tick_params(axis="x", labelsize=5.2, length=1.8)
                ax.set_xlabel(var_names[j], fontsize=6.8)
            if j > 0:
                ax.set_yticks([])
            else:
                ax.tick_params(axis="y", labelsize=5.2, length=1.8)
                ax.set_ylabel(var_names[i], fontsize=6.8)

    grid_axes[0, 0].text(-0.45, 1.18, "(b)", transform=grid_axes[0, 0].transAxes, fontweight="bold", fontsize=8.5)
    cax = fig.add_subplot(outer[0, 2])
    sm = ScalarMappable(norm=Normalize(-1.0, 1.0), cmap=div_cmap)
    cbar = fig.colorbar(sm, cax=cax)
    cbar.ax.tick_params(labelsize=6.5)
    cbar.set_label("Pearson r", fontsize=7.0)
    fig.subplots_adjust(left=0.08, right=0.91, top=0.90, bottom=0.11)
    if title:
        fig.suptitle(title, y=0.98, fontsize=8.5, fontweight="bold")
    return fig, (ax_v, grid_axes)


def plot_shap_suite(
    feature_names: Sequence[str],
    shap_values: np.ndarray,
    feature_values: np.ndarray,
    feature_groups: Sequence[str] | None = None,
    *,
    cmap: str = "werden_slate_rose",
    palette: str = "werden_rose_slate",
    title: str = "",
    width_mm: float = 172.0,
    height_mm: float = 82.0,
    seed: int = 23,
) -> tuple[Figure, tuple[Axes, Axes]]:
    """Composite feature attribution suite: `(a)` mean |SHAP| bar + group donut, `(b)` beeswarm (`composite.shap_explain`)."""
    rng = np.random.default_rng(seed)
    sv = np.asarray(shap_values, dtype=float)
    fv = np.asarray(feature_values, dtype=float)
    mean_abs = np.abs(sv).mean(axis=0)
    order = np.argsort(mean_abs)
    names_ord = [feature_names[i] for i in order]
    mean_ord = mean_abs[order]
    groups_ord = [feature_groups[i] for i in order] if feature_groups is not None else ["Core" if i % 2 == 0 else "Aux" for i in order]

    uniq_groups = list(dict.fromkeys(groups_ord))
    grp_colors = dict(zip(uniq_groups, get_palette(palette, max(len(uniq_groups), 1))))
    bar_colors = [grp_colors[g] for g in groups_ord]

    fig = plt.figure(figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)))
    gs = fig.add_gridspec(1, 3, width_ratios=[1.05, 1.15, 0.05], wspace=0.34)
    ax_bar = fig.add_subplot(gs[0, 0])
    ax_bee = fig.add_subplot(gs[0, 1])
    cax = fig.add_subplot(gs[0, 2])

    y = np.arange(len(names_ord), dtype=float)
    ax_bar.barh(y, mean_ord, height=0.62, color=bar_colors, alpha=0.88)
    xmax = max(float(mean_ord.max()), 1e-6)
    for yi, mv in zip(y, mean_ord):
        ax_bar.text(mv + xmax * 0.02, yi, f"+{mv:.2f}", va="center", ha="left", fontsize=6.3)
    ax_bar.set_xlim(0.0, xmax * 1.26)
    ax_bar.set_yticks(y)
    ax_bar.set_yticklabels(names_ord, fontsize=7.0)
    ax_bar.set_xlabel("mean(|SHAP value|)")
    ax_bar.set_title("(a) Global importance & share", loc="left", fontsize=8.0)

    # Inset category donut inside lower-right whitespace of panel (a)
    ax_in = ax_bar.inset_axes([0.52, 0.06, 0.44, 0.44])
    grp_totals = [float(sum(mean_ord[idx] for idx, g in enumerate(groups_ord) if g == ug)) for ug in uniq_groups]
    wedges_sh, _, _ = ax_in.pie(
        grp_totals,
        colors=[grp_colors[ug] for ug in uniq_groups],
        wedgeprops={"width": 0.38, "edgecolor": "white", "linewidth": 0.8},
        autopct="%1.0f%%",
        pctdistance=0.80,
        textprops={"fontsize": 5.2, "color": "#111827"},
        startangle=90,
    )
    ax_in.text(0, 0, "Group\nShare", ha="center", va="center", fontsize=4.8, fontweight="bold")
    ax_in.legend(
        wedges_sh,
        uniq_groups,
        frameon=False,
        fontsize=5.0,
        loc="lower center",
        bbox_to_anchor=(0.5, 0.96),
        ncol=min(len(uniq_groups), 2),
    )

    # Panel (b): Beeswarm summary
    cm = get_colormap(cmap)
    ax_bee.axvline(0.0, color="#9CA3AF", lw=0.8, ls="--")
    for row_i, orig_col in enumerate(order):
        s_col = sv[:, orig_col]
        f_col = fv[:, orig_col]
        f_norm = (f_col - f_col.min()) / max(float(np.ptp(f_col)), 1e-9)
        # Density-proportional vertical jitter
        bins = np.linspace(float(s_col.min()) - 1e-6, float(s_col.max()) + 1e-6, 16)
        bin_idx = np.clip(np.digitize(s_col, bins) - 1, 0, len(bins) - 2)
        counts = np.bincount(bin_idx, minlength=len(bins))
        scale = counts[bin_idx] / max(int(counts.max()), 1)
        jitter = rng.uniform(-0.30, 0.30, size=len(s_col)) * scale
        ax_bee.scatter(s_col, row_i + jitter, c=f_norm, cmap=cm, vmin=0.0, vmax=1.0, s=7.5, alpha=0.82, edgecolors="none")

    ax_bee.set_yticks(y)
    ax_bee.set_yticklabels([])
    ax_bee.set_xlabel("SHAP contribution (impact on model output)")
    ax_bee.set_title("(b) Instance-level beeswarm", loc="left", fontsize=8.2)

    cbar = fig.colorbar(ScalarMappable(norm=Normalize(0, 1), cmap=cm), cax=cax)
    cbar.set_ticks([0.0, 1.0])
    cbar.set_ticklabels(["Low", "High"])
    cbar.set_label("Feature value", fontsize=6.5)
    fig.subplots_adjust(left=0.11, right=0.92, top=0.86, bottom=0.14)
    if title:
        fig.suptitle(title, y=0.97, fontsize=8.5, fontweight="bold")
    return fig, (ax_bar, ax_bee)


def plot_joint_marginal(
    groups: Sequence[tuple[str, np.ndarray, np.ndarray]],
    *,
    xlabel: str = "X",
    ylabel: str = "Y",
    title: str = "",
    palette: str = "werden_coral_teal",
    width_mm: float = 102.0,
    height_mm: float = 96.0,
) -> tuple[Figure, tuple[Axes, Axes, Axes]]:
    """Joint scatter + regression main panel with aligned top and right KDE marginals (`composite.joint_marginal`)."""
    colors = get_palette(palette, max(len(groups), 1))
    fig = plt.figure(figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)))
    gs = fig.add_gridspec(2, 2, width_ratios=[4.2, 1.15], height_ratios=[1.15, 4.2], wspace=0.06, hspace=0.06)
    ax_top = fig.add_subplot(gs[0, 0])
    ax_main = fig.add_subplot(gs[1, 0], sharex=ax_top)
    ax_right = fig.add_subplot(gs[1, 1], sharey=ax_main)

    all_x = np.concatenate([np.asarray(xs, dtype=float) for _, xs, _ in groups])
    all_y = np.concatenate([np.asarray(ys, dtype=float) for _, _, ys in groups])
    gx = np.linspace(float(all_x.min()) - 0.1 * max(float(np.ptp(all_x)), 1.0), float(all_x.max()) + 0.1 * max(float(np.ptp(all_x)), 1.0), 160)
    gy = np.linspace(float(all_y.min()) - 0.1 * max(float(np.ptp(all_y)), 1.0), float(all_y.max()) + 0.1 * max(float(np.ptp(all_y)), 1.0), 160)

    for idx, (label, xs, ys) in enumerate(groups):
        xa = np.asarray(xs, dtype=float)
        ya = np.asarray(ys, dtype=float)
        c = colors[idx]
        ax_main.scatter(xa, ya, s=16, color=c, alpha=0.72, edgecolors="none", label=label)
        if len(xa) >= 3:
            coef = np.polyfit(xa, ya, 1)
            xf = np.linspace(float(xa.min()), float(xa.max()), 60)
            ax_main.plot(xf, np.polyval(coef, xf), color=c, lw=1.3)

        bwx = max(1.06 * float(np.std(xa, ddof=1)) * (len(xa) ** (-0.2)), 1e-3)
        kx = np.exp(-0.5 * ((gx[:, None] - xa[None, :]) / bwx) ** 2).mean(axis=1)
        ax_top.fill_between(gx, 0, kx, color=c, alpha=0.32)
        ax_top.plot(gx, kx, color=c, lw=1.0)

        bwy = max(1.06 * float(np.std(ya, ddof=1)) * (len(ya) ** (-0.2)), 1e-3)
        ky = np.exp(-0.5 * ((gy[:, None] - ya[None, :]) / bwy) ** 2).mean(axis=1)
        ax_right.fill_betweenx(gy, 0, ky, color=c, alpha=0.32)
        ax_right.plot(ky, gy, color=c, lw=1.0)

    plt.setp(ax_top.get_xticklabels(), visible=False)
    plt.setp(ax_right.get_yticklabels(), visible=False)
    ax_top.set_yticks([])
    ax_right.set_xticks([])
    ax_top.spines["left"].set_visible(False)
    ax_right.spines["bottom"].set_visible(False)
    ax_main.set_xlabel(xlabel)
    ax_main.set_ylabel(ylabel)
    ax_main.legend(frameon=False, loc="upper left")
    fig.subplots_adjust(left=0.13, right=0.96, top=0.88, bottom=0.13)
    if title:
        ax_top.set_title(title, pad=6)
    return fig, (ax_main, ax_top, ax_right)


def plot_grouped_bar_3d(
    row_labels: Sequence[str],
    col_labels: Sequence[str],
    heights: np.ndarray,
    *,
    cmap: str = "werden_rose_seq",
    zlabel: str = "Response",
    xlabel: str = "Factor A",
    ylabel: str = "Factor B",
    title: str = "",
    annotate_tops: bool = False,
    width_mm: float = 118.0,
    height_mm: float = 92.0,
) -> tuple[Figure, Axes]:
    """Isometric 3D grouped gradient bar chart with top value callouts (`composite.grouped_bar_3d`)."""
    arr = np.asarray(heights, dtype=float)
    nr, nc = arr.shape
    cm = get_colormap(cmap)
    norm = Normalize(vmin=float(arr.min()), vmax=float(arr.max()))

    fig = plt.figure(figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)))
    ax = fig.add_subplot(111, projection="3d")
    ax.view_init(elev=26, azim=-46)

    dx = dy = 0.56
    ri, ci = np.meshgrid(np.arange(nr), np.arange(nc), indexing="ij")
    dz_flat = arr.ravel()
    bar_colors = [cm(norm(float(v))) for v in dz_flat]
    ax.bar3d(
        ri.ravel() - dx / 2.0,
        ci.ravel() - dy / 2.0,
        np.zeros_like(dz_flat),
        dx,
        dy,
        dz_flat,
        color=bar_colors,
        edgecolor="#4B5563",
        linewidth=0.35,
        shade=True,
    )
    if annotate_tops and nr * nc <= 64:
        for i in range(nr):
            for j in range(nc):
                val = float(arr[i, j])
                ax.text(i, j, val + 0.025 * float(arr.max()), f"{val:.1f}", ha="center", va="bottom", fontsize=5.2, color="#1F2937")

    ax.set_xticks(np.arange(nr))
    ax.set_xticklabels(row_labels, fontsize=6.5)
    ax.set_yticks(np.arange(nc))
    ax.set_yticklabels(col_labels, fontsize=6.5)
    ax.set_xlabel(xlabel, labelpad=4)
    ax.set_ylabel(ylabel, labelpad=4)
    ax.set_zlabel("")
    sm = ScalarMappable(norm=norm, cmap=cm)
    fig.colorbar(sm, ax=ax, shrink=0.58, aspect=16, pad=0.14, label=zlabel)
    fig.subplots_adjust(left=0.03, right=0.86, top=0.90, bottom=0.08)
    if title:
        ax.set_title(title, pad=6)
    return fig, ax


def plot_relief_corr(
    labels: Sequence[str],
    corr_matrix: np.ndarray,
    *,
    cmap: str = "werden_slate_rose",
    title: str = "",
    width_mm: float = 108.0,
    height_mm: float = 92.0,
) -> tuple[Figure, Axes]:
    """3D extruded block / relief correlation matrix (`composite.relief_corr`)."""
    corr = np.asarray(corr_matrix, dtype=float)
    n = corr.shape[0]
    cm = get_colormap(cmap)
    norm = Normalize(vmin=-1.0, vmax=1.0)

    fig = plt.figure(figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)))
    ax = fig.add_subplot(111, projection="3d")
    ax.view_init(elev=52, azim=-45)

    d = 0.82
    ri, ci = np.meshgrid(np.arange(n), np.arange(n), indexing="ij")
    r_flat = corr.ravel()
    dz_flat = 0.12 + 0.88 * np.abs(r_flat)
    bar_colors = [cm(norm(float(r))) for r in r_flat]
    ax.bar3d(
        ri.ravel() - d / 2.0,
        ci.ravel() - d / 2.0,
        np.zeros_like(dz_flat),
        d,
        d,
        dz_flat,
        color=bar_colors,
        edgecolor="#374151",
        linewidth=0.3,
        shade=True,
    )

    ax.set_xticks(np.arange(n))
    ax.set_xticklabels(labels, fontsize=6.2, rotation=25)
    ax.set_yticks(np.arange(n))
    ax.set_yticklabels(labels, fontsize=6.2)
    ax.set_zticks([0.2, 0.6, 1.0])
    ax.set_zlabel("")
    sm = ScalarMappable(norm=norm, cmap=cm)
    fig.colorbar(sm, ax=ax, shrink=0.55, aspect=16, pad=0.14, label="Correlation r (height = |r|)")
    fig.subplots_adjust(left=0.03, right=0.86, top=0.90, bottom=0.12)
    if title:
        ax.set_title(title, pad=6)
    return fig, ax
