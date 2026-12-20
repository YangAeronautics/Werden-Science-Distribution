"""Scientific network topology and clean pipeline/architecture block diagrams."""

from __future__ import annotations

from typing import Sequence

import matplotlib.pyplot as plt
import numpy as np
from matplotlib.axes import Axes
from matplotlib.figure import Figure
from matplotlib.patches import FancyBboxPatch

from ..layout import mm_to_inches
from ..palettes import get_palette


def plot_network_graph(
    nodes: Sequence[str],
    edges: Sequence[tuple[int, int, float]],
    *,
    groups: Sequence[int] | None = None,
    title: str = "Scientific interaction network",
    palette: str = "npg",
    width_mm: float = 95.0,
    height_mm: float = 82.0,
) -> tuple[Figure, Axes]:
    """Circular / spring-like weighted network diagram without mandatory networkx dependency."""
    n = len(nodes)
    colors = get_palette(palette, max(len(set(groups)) if groups else n, 1))
    angles = np.linspace(0, 2.0 * np.pi, max(n, 1), endpoint=False)
    coords = np.column_stack([np.cos(angles), np.sin(angles)])
    degrees = np.zeros(n, dtype=float)
    for u, v, w in edges:
        degrees[u] += abs(w)
        degrees[v] += abs(w)

    fig, ax = plt.subplots(figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)), layout="constrained")
    max_w = max((abs(w) for _, _, w in edges), default=1.0)
    for u, v, w in edges:
        ax.plot(
            [coords[u, 0], coords[v, 0]],
            [coords[u, 1], coords[v, 1]],
            color="#9CA3AF",
            lw=0.6 + 2.2 * (abs(w) / max(max_w, 1e-12)),
            alpha=0.65,
            zorder=1,
        )

    for idx, label in enumerate(nodes):
        c = colors[groups[idx] % len(colors)] if groups is not None else colors[idx % len(colors)]
        size = 100 + 160 * (degrees[idx] / max(float(degrees.max()), 1e-12))
        x, y = float(coords[idx, 0]), float(coords[idx, 1])
        ax.scatter(x, y, s=size, color=c, edgecolors="white", linewidths=1.0, zorder=3)
        ha = "left" if x > 0.25 else ("right" if x < -0.25 else "center")
        va = "bottom" if y > 0.25 else ("top" if y < -0.25 else "center")
        ax.text(x * 1.17, y * 1.17, label, ha=ha, va=va, fontsize=6.5)

    ax.text(0.0, -1.42, r"Node size $\propto$ degree · Edge width $\propto$ weight", ha="center", va="bottom", fontsize=5.8, color="#6B7280")
    ax.set_xlim(-1.48, 1.48)
    ax.set_ylim(-1.48, 1.48)
    ax.set_aspect("equal")
    ax.axis("off")
    if title:
        ax.set_title(title)
    return fig, ax


def plot_block_diagram(
    stages: Sequence[tuple[str, str]],
    *,
    title: str = "Methodology workflow",
    palette: str = "werden_editorial",
    width_mm: float = 160.0,
    height_mm: float = 52.0,
) -> tuple[Figure, Axes]:
    """Clean horizontal research methodology / pipeline block diagram."""
    n = max(len(stages), 1)
    colors = get_palette(palette, n)
    fig, ax = plt.subplots(figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)))
    box_w = 1.0 / (n * 1.32)
    gap = box_w * 0.34
    total_w = n * box_w + (n - 1) * gap
    start_x = (1.0 - total_w) / 2.0

    for idx, (heading, subtitle) in enumerate(stages):
        x0 = start_x + idx * (box_w + gap)
        rect = FancyBboxPatch(
            (x0, 0.25),
            box_w,
            0.50,
            boxstyle="round,pad=0.02,rounding_size=0.04",
            facecolor=colors[idx],
            edgecolor="none",
            alpha=0.16,
        )
        border = FancyBboxPatch(
            (x0, 0.25),
            box_w,
            0.50,
            boxstyle="round,pad=0.02,rounding_size=0.04",
            facecolor="none",
            edgecolor=colors[idx],
            linewidth=1.2,
        )
        ax.add_patch(rect)
        ax.add_patch(border)
        ax.text(x0 + box_w / 2.0, 0.56, heading, ha="center", va="center", fontsize=8.0, fontweight="bold")
        ax.text(x0 + box_w / 2.0, 0.39, subtitle, ha="center", va="center", fontsize=6.5, color="#4B5563")
        if idx < n - 1:
            ax.annotate(
                "",
                xy=(x0 + box_w + gap - 0.015, 0.50),
                xytext=(x0 + box_w + 0.015, 0.50),
                arrowprops={"arrowstyle": "->", "color": "#4B5563", "lw": 1.1},
            )

    ax.set_xlim(0.0, 1.0)
    ax.set_ylim(0.0, 1.0)
    ax.axis("off")
    if title:
        ax.set_title(title)
    return fig, ax
