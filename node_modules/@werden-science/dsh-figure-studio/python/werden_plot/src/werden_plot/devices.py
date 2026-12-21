"""Visual rhetorical devices & millimeter-exact SVG schematic helpers (`werden_plot.devices`).

Turns standard data plots into argumentative publication figures:
  - `focus_palette`: Highlight proposed method/condition in primary color while muting baselines in OKLab.
  - `add_direction_hint`: Attach `(↑ higher is better)` / `(↓ lower is better)` cues to axes.
  - `add_gap_callout`: Draw direct improvement / speedup arrows (`+8.4%`, `2.3x`) between curves or bars.
  - `add_regime_band`: Shade an optimal window, parity zone, or phase-transition regime.
  - `add_threshold_line`: Mark a crossover, cliff onset, or theoretical oracle reference.
  - `emit_schematic_svg`: Generate millimeter-exact, `<g>`-grouped editable vector SVG panels matching
    journal typography & `werden_plot` palettes for `pipeline` / `prior-vs-ours` / Hybrid Figure 1s.
"""

from __future__ import annotations

from html import escape
from pathlib import Path
from typing import Any, Literal, Sequence

from matplotlib.axes import Axes

from .palettes import get_palette, oklab_to_srgb, parse_color, srgb_to_oklab, to_hex
from .themes import JOURNAL_THEMES


def focus_palette(
    palette: str = "werden_editorial",
    n: int = 5,
    *,
    highlight_indices: Sequence[int] = (0,),
    muted_chroma_scale: float = 0.16,
) -> list[str]:
    """Return `n` colors where `highlight_indices` stay vivid and baselines fade to ordered OKLab slates."""
    if n <= 0:
        return []
    base = get_palette(palette, n)
    hi_set = {idx % n for idx in highlight_indices}
    muted_slots = [i for i in range(n) if i not in hi_set]
    n_muted = max(len(muted_slots), 1)

    out: list[str] = []
    muted_rank = 0
    for i, hx in enumerate(base):
        if i in hi_set:
            out.append(hx)
        else:
            L, a, b = srgb_to_oklab(parse_color(hx))
            # Spread lightness gently between 0.54 and 0.76 so multiple muted baselines stay distinguishable
            t = muted_rank / max(n_muted - 1, 1)
            L_muted = 0.55 + 0.20 * t
            out.append(to_hex(oklab_to_srgb((L_muted, a * muted_chroma_scale, b * muted_chroma_scale))))
            muted_rank += 1
    return out


def add_direction_hint(
    ax: Axes,
    *,
    y: Literal["higher", "lower"] | None = None,
    x: Literal["higher", "lower"] | None = None,
) -> None:
    """Append subtle `(↑ higher is better)` / `(↓ lower is better)` cues to axis labels."""
    if y is not None:
        cue = "↑ higher is better" if y == "higher" else "↓ lower is better"
        cur = ax.get_ylabel().strip()
        if cue not in cur:
            ax.set_ylabel(f"{cur} ({cue})" if cur else cue)
    if x is not None:
        cue = "→ higher is better" if x == "higher" else "← lower is better"
        cur = ax.get_xlabel().strip()
        if cue not in cur:
            ax.set_xlabel(f"{cur} ({cue})" if cur else cue)


def add_gap_callout(
    ax: Axes,
    x: float,
    y_from: float,
    y_to: float,
    label: str,
    *,
    color: str = "#1F2937",
    dx_frac: float = 0.025,
    fontsize: float = 6.2,
) -> None:
    """Draw a vertical double-arrow gap callout (e.g., `+8.4%` or `2.3x`) between `y_from` and `y_to`."""
    ax.annotate(
        "",
        xy=(x, y_to),
        xytext=(x, y_from),
        arrowprops={"arrowstyle": "<->", "color": color, "lw": 0.85, "shrinkA": 1.5, "shrinkB": 1.5},
        zorder=6,
    )
    x0, x1 = ax.get_xlim()
    dx = (x1 - x0) * dx_frac
    ymid = 0.5 * (float(y_from) + float(y_to))
    ha = "left" if dx >= 0 else "right"
    ax.text(x + dx, ymid, label, color=color, fontsize=fontsize, fontweight="semibold", va="center", ha=ha, zorder=6)


def add_regime_band(
    ax: Axes,
    span_lo: float,
    span_hi: float,
    label: str = "",
    *,
    orientation: Literal["vertical", "horizontal"] = "vertical",
    color: str = "#2868B7",
    alpha: float = 0.09,
    fontsize: float = 6.0,
) -> None:
    """Shade an optimal window, equivalence zone, or phase-transition regime with an inline label."""
    if orientation == "vertical":
        ax.axvspan(span_lo, span_hi, color=color, alpha=alpha, lw=0, zorder=0)
        if label:
            y0, y1 = ax.get_ylim()
            ax.text(
                0.5 * (span_lo + span_hi),
                y0 + 0.94 * (y1 - y0),
                label,
                ha="center",
                va="top",
                fontsize=fontsize,
                color=color,
                fontweight="medium",
            )
    else:
        ax.axhspan(span_lo, span_hi, color=color, alpha=alpha, lw=0, zorder=0)
        if label:
            x0, x1 = ax.get_xlim()
            ax.text(
                x0 + 0.98 * (x1 - x0),
                0.5 * (span_lo + span_hi),
                label,
                ha="right",
                va="center",
                fontsize=fontsize,
                color=color,
                fontweight="medium",
            )


def add_threshold_line(
    ax: Axes,
    value: float,
    label: str = "",
    *,
    orientation: Literal["vertical", "horizontal"] = "vertical",
    color: str = "#4B5563",
    ls: str = "--",
    lw: float = 0.8,
    fontsize: float = 6.0,
) -> None:
    """Mark a crossover threshold, failure onset, or theoretical reference line."""
    if orientation == "vertical":
        ax.axvline(value, color=color, ls=ls, lw=lw, zorder=2)
        if label:
            x0, x1 = ax.get_xlim()
            y0, y1 = ax.get_ylim()
            pad_x = 0.015 * (x1 - x0)
            ax.text(value + pad_x, y0 + 0.92 * (y1 - y0), label, ha="left", va="top", fontsize=fontsize, color=color)
    else:
        ax.axhline(value, color=color, ls=ls, lw=lw, zorder=2)
        if label:
            x0, x1 = ax.get_xlim()
            y0, y1 = ax.get_ylim()
            pad_y = 0.018 * (y1 - y0)
            ax.text(x0 + 0.02 * (x1 - x0), value + pad_y, label, ha="left", va="bottom", fontsize=fontsize, color=color)


def emit_schematic_svg(
    boxes: Sequence[dict[str, Any]],
    arrows: Sequence[dict[str, Any]] = (),
    *,
    width_mm: float = 183.0,
    height_mm: float = 68.0,
    journal: str = "nature",
    palette: str = "werden_editorial",
    panel_tags: Sequence[dict[str, Any]] = (),
    out_path: str | Path | None = None,
) -> str:
    """Generate a millimeter-exact, `<g>`-grouped editable publication SVG for schematic panels.

    Coordinates in `boxes`, `arrows`, and `panel_tags` are specified directly in millimeters
    (`0..width_mm`, `0..height_mm`), using the journal's official font stack & pt-to-mm conversion
    so schematic panels match `werden_plot` Matplotlib SVG/PDF panels inside Tavotto 1:1.

    Each `box` dict supports:
      `{"id": "b1", "x": 10, "y": 14, "w": 42, "h": 24, "title": "Stage 1", "subtitle": "Tokenize", "role": "ours" | "prior" | "neutral"}`
    Each `arrow` dict supports:
      `{"x1": 52, "y1": 26, "x2": 64, "y2": 26, "label": "re-mask", "dashed": False}`
    Each `panel_tag` dict supports:
      `{"x": 4, "y": 8, "text": "a"}`
    """
    theme = JOURNAL_THEMES.get(journal, JOURNAL_THEMES["nature"])
    cols = get_palette(palette, 4)
    ours_c, prior_c, aux_c = cols[0], cols[1], cols[2]
    font_css = ", ".join(theme.font_stack)
    pt_to_mm = 0.3528
    base_mm = round(theme.base_font_pt * pt_to_mm, 3)
    sub_mm = round(max(theme.min_font_pt, theme.tick_font_pt - 0.5) * pt_to_mm, 3)
    tag_mm = round(theme.panel_label_pt * pt_to_mm, 3)
    lw_mm = round(theme.axis_width * pt_to_mm, 3)

    role_style = {
        "ours": (ours_c, f"{ours_c}1A"),
        "prior": (prior_c, f"{prior_c}17"),
        "aux": (aux_c, f"{aux_c}17"),
        "neutral": ("#64748B", "#F8FAFC"),
    }

    parts: list[str] = [
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{width_mm}mm" height="{height_mm}mm" viewBox="0 0 {width_mm} {height_mm}">',
        "  <defs>",
        '    <marker id="wp-arrow" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="4.5" markerHeight="4.5" orient="auto-start-reverse">',
        '      <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#334155" />',
        "    </marker>",
        "  </defs>",
        f'  <rect id="canvas-bg" x="0" y="0" width="{width_mm}" height="{height_mm}" fill="#FFFFFF" />',
    ]

    if panel_tags:
        parts.append('  <g id="panel-labels">')
        for idx, tag in enumerate(panel_tags):
            tx = float(tag.get("x", 3.0))
            ty = float(tag.get("y", 6.5))
            txt = escape(str(tag.get("text", chr(ord("a") + idx))))
            parts.append(
                f'    <text x="{tx}" y="{ty}" font-family="{escape(font_css)}" font-size="{tag_mm}" font-weight="700" fill="#0F172A">{txt}</text>'
            )
        parts.append("  </g>")

    parts.append('  <g id="connectors">')
    for idx, arr in enumerate(arrows):
        x1, y1 = float(arr["x1"]), float(arr["y1"])
        x2, y2 = float(arr["x2"]), float(arr["y2"])
        dash = ' stroke-dasharray="1.6 1.2"' if arr.get("dashed") else ""
        parts.append(
            f'    <line id="arrow-{idx}" x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}" stroke="#334155" stroke-width="{lw_mm}"{dash} marker-end="url(#wp-arrow)" />'
        )
        lbl = str(arr.get("label", "")).strip()
        if lbl:
            mx, my = 0.5 * (x1 + x2), 0.5 * (y1 + y2) - 1.4
            parts.append(
                f'    <text x="{mx}" y="{my}" text-anchor="middle" font-family="{escape(font_css)}" font-size="{sub_mm}" fill="#475569">{escape(lbl)}</text>'
            )
    parts.append("  </g>")

    parts.append('  <g id="nodes">')
    for idx, box in enumerate(boxes):
        bid = escape(str(box.get("id", f"node-{idx}")))
        x, y = float(box["x"]), float(box["y"])
        w, h = float(box["w"]), float(box["h"])
        role = str(box.get("role", "neutral"))
        stroke, fill = role_style.get(role, role_style["neutral"])
        title = escape(str(box.get("title", "")))
        subtitle = escape(str(box.get("subtitle", "")))
        rx = float(box.get("rx", 2.2))
        parts.append(f'    <g id="{bid}">')
        parts.append(
            f'      <rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{rx}" fill="{fill}" stroke="{stroke}" stroke-width="{round(lw_mm * 1.25, 3)}" />'
        )
        cy = y + (h * 0.43 if subtitle else h * 0.55)
        parts.append(
            f'      <text x="{x + w / 2.0}" y="{cy}" text-anchor="middle" font-family="{escape(font_css)}" font-size="{base_mm}" font-weight="600" fill="#0F172A">{title}</text>'
        )
        if subtitle:
            parts.append(
                f'      <text x="{x + w / 2.0}" y="{y + h * 0.73}" text-anchor="middle" font-family="{escape(font_css)}" font-size="{sub_mm}" fill="#475569">{subtitle}</text>'
            )
        parts.append("    </g>")
    parts.append("  </g>")
    parts.append("</svg>\n")

    svg_text = "\n".join(parts)
    if out_path is not None:
        target = Path(out_path)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(svg_text, encoding="utf-8")
    return svg_text
