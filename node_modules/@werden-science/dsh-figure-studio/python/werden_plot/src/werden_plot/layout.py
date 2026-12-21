"""Millimeter-exact multi-panel figure layout helpers (100% Tavotto compatible)."""

from __future__ import annotations

from typing import Iterable, Sequence

import matplotlib.pyplot as plt
from matplotlib.axes import Axes
from matplotlib.figure import Figure
from matplotlib.patches import Rectangle

from .themes import JOURNAL_TEMPLATES, JOURNAL_THEMES


def mm_to_inches(mm: float) -> float:
    """Convert millimeters to inches for Matplotlib `figsize`."""
    return float(mm) / 25.4


def journal_figsize(
    journal: str = "nature",
    column: str = "single",
    aspect: float = 0.68,
    *,
    width_mm: float | None = None,
    height_mm: float | None = None,
) -> tuple[float, float]:
    """Compute `(width_in, height_in)` from a journal's column width rules."""
    if journal not in JOURNAL_THEMES:
        raise ValueError(f"Unknown journal '{journal}'")
    spec = JOURNAL_THEMES[journal]
    if width_mm is None:
        if column == "single":
            width_mm = spec.single_col_mm
        elif column in {"1.5", "mid"}:
            width_mm = spec.mid_col_mm
        elif column == "double":
            width_mm = spec.double_col_mm
        else:
            raise ValueError(f"Unknown column spec '{column}' (expected single | 1.5 | double)")
    if height_mm is None:
        height_mm = min(spec.max_height_mm, width_mm * aspect)
    return (mm_to_inches(width_mm), mm_to_inches(height_mm))


class FigureGrid:
    """Lightweight millimeter-aware multi-panel composer built on Matplotlib GridSpec."""

    def __init__(
        self,
        nrows: int = 1,
        ncols: int = 2,
        *,
        width_mm: float = 174.0,
        height_mm: float = 82.0,
        wspace: float = 0.30,
        hspace: float = 0.35,
        width_ratios: Sequence[float] | None = None,
        height_ratios: Sequence[float] | None = None,
    ) -> None:
        self.fig = plt.figure(
            figsize=(mm_to_inches(width_mm), mm_to_inches(height_mm)),
            layout="constrained",
        )
        self.gs = self.fig.add_gridspec(
            nrows=nrows,
            ncols=ncols,
            wspace=wspace,
            hspace=hspace,
            width_ratios=width_ratios,
            height_ratios=height_ratios,
        )
        self.axes: list[Axes] = []

    def add_panel(self, row: int | slice, col: int | slice, **subplot_kw: object) -> Axes:
        ax = self.fig.add_subplot(self.gs[row, col], **subplot_kw)
        self.axes.append(ax)
        return ax

    def label_panels(self, style: str = "(a)", dx: float = -0.14, dy: float = 1.05, fontsize: float = 8.0) -> None:
        add_panel_labels(self.axes, style=style, dx=dx, dy=dy, fontsize=fontsize)


def create_journal_figure(
    template_id: str = "nature.single",
    *,
    width_mm: float | None = None,
    height_mm: float | None = None,
    layout: str = "constrained",
) -> tuple[Figure, Axes]:
    """Create a single-panel Matplotlib Figure/Axes locked to a journal layout template."""
    if template_id not in JOURNAL_TEMPLATES:
        raise ValueError(
            f"Unknown journal template '{template_id}'. Available: {', '.join(sorted(JOURNAL_TEMPLATES))}"
        )
    tpl = JOURNAL_TEMPLATES[template_id]
    w = float(width_mm or tpl.width_mm)
    h = float(height_mm or tpl.height_mm)
    fig, ax = plt.subplots(figsize=(mm_to_inches(w), mm_to_inches(h)), layout=layout)
    return fig, ax


def create_journal_grid(
    template_id: str = "nature.double_2x2",
    *,
    width_mm: float | None = None,
    height_mm: float | None = None,
    wspace: float = 0.24,
    hspace: float = 0.28,
) -> FigureGrid:
    """Create a multi-panel FigureGrid locked to a journal layout template."""
    if template_id not in JOURNAL_TEMPLATES:
        raise ValueError(
            f"Unknown journal template '{template_id}'. Available: {', '.join(sorted(JOURNAL_TEMPLATES))}"
        )
    tpl = JOURNAL_TEMPLATES[template_id]
    return FigureGrid(
        nrows=tpl.nrows,
        ncols=tpl.ncols,
        width_mm=float(width_mm or tpl.width_mm),
        height_mm=float(height_mm or tpl.height_mm),
        wspace=wspace,
        hspace=hspace,
    )


def add_panel_labels(
    axes: Iterable[Axes],
    *,
    style: str = "(a)",
    dx: float = -0.14,
    dy: float = 1.05,
    fontsize: float = 8.0,
    fontweight: str = "bold",
) -> None:
    """Attach clean publication panel tags such as (a), (b), (c) or A, B, C."""
    letters = "abcdefghijklmnopqrstuvwxyz"
    for idx, ax in enumerate(axes):
        ch = letters[idx % len(letters)]
        if style == "A":
            tag = ch.upper()
        elif style == "a":
            tag = ch
        elif style == "(A)":
            tag = f"({ch.upper()})"
        else:
            tag = f"({ch})"
        txt = ax.text(
            dx, dy, tag,
            transform=ax.transAxes,
            fontsize=fontsize,
            fontweight=fontweight,
            va="bottom",
            ha="left",
        )
        setattr(txt, "_werden_panel_label", True)


def add_scalebar(
    ax: Axes,
    length: float,
    label: str,
    *,
    loc: str = "lower right",
    pad_frac: float = 0.06,
    height_frac: float = 0.02,
    color: str = "#111827",
) -> Rectangle:
    """Draw a clean physical scale bar in data units on an image or spatial Axes."""
    x0, x1 = ax.get_xlim()
    y0, y1 = ax.get_ylim()
    dx = abs(x1 - x0)
    dy = abs(y1 - y0)
    bar_h = dy * height_frac
    if "right" in loc:
        bx = max(x0, x1) - dx * pad_frac - length
    else:
        bx = min(x0, x1) + dx * pad_frac
    if "upper" in loc:
        by = max(y0, y1) - dy * pad_frac - bar_h
    else:
        by = min(y0, y1) + dy * pad_frac
    rect = Rectangle((bx, by), length, bar_h, facecolor=color, edgecolor="none", zorder=10)
    ax.add_patch(rect)
    ax.text(bx + length / 2.0, by + bar_h * 1.4, label, ha="center", va="bottom", color=color, fontsize=7.0, zorder=10)
    return rect


def add_inset_zoom(
    ax: Axes,
    *,
    bounds: tuple[float, float, float, float] = (0.52, 0.14, 0.42, 0.42),
    xlim: tuple[float, float] | None = None,
    ylim: tuple[float, float] | None = None,
) -> Axes:
    """Create a framed zoom-inset Axes linked with connector lines."""
    inset = ax.inset_axes(list(bounds))
    if xlim is not None:
        inset.set_xlim(*xlim)
    if ylim is not None:
        inset.set_ylim(*ylim)
    ax.indicate_inset_zoom(inset, edgecolor="#6B7280", linewidth=0.75)
    return inset
