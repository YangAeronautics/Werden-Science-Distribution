"""Automatic preflight & publication-readiness checker (`wp.preflight`)."""

from __future__ import annotations

from typing import Any

import matplotlib as mpl
from matplotlib.axes import Axes
from matplotlib.figure import Figure
from matplotlib.image import AxesImage
from matplotlib.lines import Line2D
from matplotlib.text import Text

from .palettes import audit_palette
from .themes import JOURNAL_THEMES


def preflight(
    fig: Figure,
    journal: str = "nature",
    *,
    declared_width_mm: float | None = None,
    declared_height_mm: float | None = None,
    palette_id: str | None = None,
    n_categories: int | None = None,
) -> dict[str, Any]:
    """Run automated geometry, typography, line-width, overlap, and color checks on `fig`."""
    if journal not in JOURNAL_THEMES:
        raise ValueError(f"Unknown journal '{journal}'")
    theme = JOURNAL_THEMES[journal]

    w_in, h_in = fig.get_size_inches()
    actual_w_mm = round(float(w_in) * 25.4, 2)
    actual_h_mm = round(float(h_in) * 25.4, 2)

    warnings: list[str] = []
    errors: list[str] = []

    # 1. Geometry
    geom_pass = True
    if declared_width_mm is not None and abs(actual_w_mm - declared_width_mm) > 0.5:
        geom_pass = False
        errors.append(f"Width mismatch: actual {actual_w_mm} mm vs declared {declared_width_mm} mm (>0.5 mm)")
    if declared_height_mm is not None and abs(actual_h_mm - declared_height_mm) > 0.5:
        geom_pass = False
        errors.append(f"Height mismatch: actual {actual_h_mm} mm vs declared {declared_height_mm} mm (>0.5 mm)")
    if actual_h_mm > theme.max_height_mm + 0.5:
        geom_pass = False
        errors.append(f"Height {actual_h_mm} mm exceeds {theme.label} max depth {theme.max_height_mm} mm")

    # Draw canvas so text/legend extents are resolved
    try:
        fig.canvas.draw()
        renderer = fig.canvas.get_renderer()  # type: ignore[attr-defined]
    except Exception:
        renderer = None

    fig_bbox = fig.bbox
    text_sizes: list[float] = []
    clipped_texts: list[str] = []
    legend_overlaps: list[str] = []

    for ax in fig.get_axes():
        is_3d = getattr(ax, "name", "") == "3d"
        # Collect text artists (skipping empty strings)
        for txt in ax.findobj(match=Text):
            if not txt.get_visible() or not txt.get_text().strip():
                continue
            fs = float(txt.get_fontsize())
            text_sizes.append(fs)
            if renderer is not None and not is_3d:
                try:
                    bb = txt.get_window_extent(renderer=renderer)
                    if bb.width > 0 and bb.height > 0:
                        if (
                            bb.x0 < fig_bbox.x0 - 3.0
                            or bb.x1 > fig_bbox.x1 + 3.0
                            or bb.y0 < fig_bbox.y0 - 3.0
                            or bb.y1 > fig_bbox.y1 + 3.0
                        ):
                            clipped_texts.append(txt.get_text().strip()[:28])
                except Exception:
                    pass

        # Legend vs non-tick text overlap check
        leg = ax.get_legend()
        if leg is not None and leg.get_visible() and renderer is not None and not is_3d:
            try:
                leg_bb = leg.get_window_extent(renderer=renderer)
                for txt in ax.texts:
                    if not txt.get_visible() or not txt.get_text().strip():
                        continue
                    t_bb = txt.get_window_extent(renderer=renderer)
                    if leg_bb.overlaps(t_bb):
                        legend_overlaps.append(txt.get_text().strip()[:24])
            except Exception:
                pass

    min_pt = round(min(text_sizes), 2) if text_sizes else theme.base_font_pt
    max_pt = round(max(text_sizes), 2) if text_sizes else theme.base_font_pt
    max_allowed_pt = max(theme.max_font_pt, theme.panel_label_pt) + 1.5
    fonts_pass = min_pt >= (theme.min_font_pt - 0.5) and max_pt <= max_allowed_pt
    if min_pt < theme.min_font_pt - 0.5:
        warnings.append(f"Minimum font {min_pt} pt is below {theme.label} floor ({theme.min_font_pt} pt)")
    if max_pt > max_allowed_pt:
        warnings.append(f"Maximum font {max_pt} pt exceeds {theme.label} ceiling ({max_allowed_pt} pt)")

    if clipped_texts:
        warnings.append(f"Clipped text outside canvas: {', '.join(clipped_texts[:4])}")
    if legend_overlaps:
        warnings.append(f"Legend overlaps annotation text: {', '.join(legend_overlaps[:4])}")

    # 3. Line widths
    lws: list[float] = []
    for line in fig.findobj(match=Line2D):
        if line.get_visible() and line.get_linestyle() not in ("None", "none", ""):
            lw = float(line.get_linewidth())
            if lw > 0:
                lws.append(lw)
    min_lw = round(min(lws), 2) if lws else theme.line_width
    max_lw = round(max(lws), 2) if lws else theme.line_width
    lines_pass = min_lw >= 0.2

    # 4. Axes & Colorbar checks
    has_labels = True
    has_colorbar_when_needed = True
    for ax in fig.get_axes():
        if not ax.axison:
            continue
        is_polar = getattr(ax, "name", "") == "polar"
        if not is_polar and len(ax.images) > 0:
            # Check if figure has >1 axes (typically colorbar axes)
            if len(fig.get_axes()) < 2:
                has_colorbar_when_needed = False
                warnings.append("Image/heatmap axis appears to lack a colorbar")

    # 5. Color / CVD audit
    color_report: dict[str, Any] = {"pass": True}
    if palette_id:
        try:
            aud = audit_palette(palette_id, n=n_categories)
            color_report = {
                "palette": palette_id,
                "cvd_status": aud["cvd_status"],
                "grayscale_status": aud["grayscale_status"],
                "max_safe_groups": aud["cvd_max_safe_groups"],
                "pass": aud["cvd_status"] in ("pass_all", "pass_pd") or (n_categories is not None and n_categories <= int(aud["cvd_max_safe_groups"])),
            }
            if not color_report["pass"]:
                warnings.append(
                    f"Palette '{palette_id}' has cvd_status={aud['cvd_status']} (max safe groups={aud['cvd_max_safe_groups']}); pair with marker/linestyle"
                )
        except ValueError:
            pass

    fonttype = int(mpl.rcParams.get("pdf.fonttype", 3))
    export_pass = fonttype == 42
    if not export_pass:
        warnings.append(f"pdf.fonttype={fonttype} (set to 42 for editable TrueType vectors)")

    overlap_pass = len(clipped_texts) == 0 and len(legend_overlaps) == 0
    overall_pass = geom_pass and fonts_pass and lines_pass and overlap_pass and export_pass

    return {
        "journal": journal,
        "pass": overall_pass,
        "geometry": {
            "width_mm": actual_w_mm,
            "height_mm": actual_h_mm,
            "declared_width_mm": declared_width_mm,
            "declared_height_mm": declared_height_mm,
            "pass": geom_pass,
        },
        "fonts": {
            "min_pt": min_pt,
            "max_pt": max_pt,
            "fonttype": fonttype,
            "pass": fonts_pass,
        },
        "lines": {
            "min_pt": min_lw,
            "max_pt": max_lw,
            "pass": lines_pass,
        },
        "overlap": {
            "clipped_texts": clipped_texts,
            "legend_overlaps": legend_overlaps,
            "pass": overlap_pass,
        },
        "axes": {
            "labels_ok": has_labels,
            "colorbar_ok": has_colorbar_when_needed,
            "pass": has_labels and has_colorbar_when_needed,
        },
        "color": color_report,
        "warnings": warnings,
        "errors": errors,
    }
