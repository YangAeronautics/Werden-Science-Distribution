"""Render exact-size PNG + SVG previews for all 58 `werden_plot` templates, 32 palettes & 15 journal presets.

Outputs:
  - `<out_dir>/<template_id>.png`  (48 universal atomic charts + 10 composite figures, exact mm)
  - `<out_dir>/<template_id>.svg`  (editable vector SVG with TrueType/none fonttype)
  - `<out_dir>/palette_atlas.png`  (visual swatch poster of all 32 audited palettes)
  - `<out_dir>/manifest.json`      (full chart metadata + 4D grammar/task/domain/form + preflight + code)
  - `<out_dir>/palettes.json`      (full 32-palette metadata + honest CVD/L* metrics + simulations)
  - `<out_dir>/journals.json`      (10 journal themes + 15 journal layout templates)
"""

from __future__ import annotations

import argparse
from dataclasses import asdict
import json
from pathlib import Path

import matplotlib

matplotlib.use("Agg")

import matplotlib.pyplot as plt
import numpy as np

import werden_plot as wp


def render_all_previews(out_dir: Path, dpi: int = 140, clean_stale: bool = True, with_svg: bool = False) -> dict[str, object]:
    out_dir.mkdir(parents=True, exist_ok=True)
    expected_pngs = {f"{tid}.png" for tid in wp.TEMPLATE_CATALOG} | {"palette_atlas.png"}
    expected_svgs = {f"{tid}.svg" for tid in wp.TEMPLATE_CATALOG} if with_svg else set()
    if clean_stale:
        for existing in out_dir.glob("*.png"):
            if existing.name not in expected_pngs:
                existing.unlink()
        for existing in out_dir.glob("*.svg"):
            if existing.name not in expected_svgs:
                existing.unlink()

    wp.register_colormaps()
    manifest: list[dict[str, object]] = []

    for tpl in wp.list_templates():
        pal_spec = wp.PALETTE_SPECS.get(tpl.recommended_palette)
        theme_pal = tpl.recommended_palette if (pal_spec and pal_spec.kind.startswith("categorical")) else "werden_editorial"
        ns: dict[str, object] = {
            "np": np,
            "wp": wp,
            "WIDTH_MM": tpl.width_mm,
            "HEIGHT_MM": tpl.height_mm,
        }
        with wp.journal_context("nature", palette=theme_pal):
            exec(tpl.snippet, ns)  # noqa: S102 - trusted internal catalog snippet
            fig = ns.get("fig")
            if not isinstance(fig, plt.Figure):
                raise RuntimeError(f"Template {tpl.id} snippet did not produce `fig`")

            # Use constrained_layout only if figure doesn't already have manual subplots_adjust/GridSpec
            if not fig.get_constrained_layout() and tpl.family != "composite":
                try:
                    fig.tight_layout(pad=0.35)
                except Exception:
                    pass

            report = wp.preflight(
                fig,
                journal="nature",
                declared_width_mm=tpl.width_mm,
                declared_height_mm=tpl.height_mm,
                palette_id=tpl.recommended_palette,
            )
            formats = ("png", "svg") if with_svg else ("png",)
            written = wp.save_publication_figure(
                fig,
                out_dir / tpl.id,
                formats=formats,
                dpi=dpi,
                exact_size=True,
                facecolor="white",
            )
            plt.close(fig)

        png_path = next(p for p in written if p.suffix == ".png")
        svg_path = next((p for p in written if p.suffix == ".svg"), None)
        meta = tpl.to_dict()
        standalone = wp.emit_standalone_script(tpl.id, journal="nature", palette=tpl.recommended_palette)
        manifest.append(
            {
                "id": tpl.id,
                "name": tpl.name,
                "nameEn": tpl.name_en,
                "kind": tpl.kind,
                "family": tpl.family,
                "category": tpl.category,
                "taskGroup": tpl.task_group,
                "grammar": meta["grammar"],
                "task": meta["task"],
                "domain": meta["domain"],
                "form": meta["form"],
                "summary": tpl.summary,
                "scenarios": tpl.scenarios,
                "dataShape": tpl.data_shape,
                "caution": tpl.caution,
                "recommendedPalette": tpl.recommended_palette,
                "widthMm": tpl.width_mm,
                "heightMm": tpl.height_mm,
                "actualWidthMm": report["geometry"]["width_mm"],
                "actualHeightMm": report["geometry"]["height_mm"],
                "preflightPass": report["pass"],
                "preflightWarnings": report["warnings"],
                "aspect": round(tpl.width_mm / tpl.height_mm, 3),
                "file": png_path.name,
                "svgFile": svg_path.name if svg_path else "",
                "sizeBytes": png_path.stat().st_size,
                "snippet": tpl.snippet,
                "standaloneCode": standalone,
            }
        )

    atlas_path = wp.render_palette_atlas(out_dir / "palette_atlas.png", dpi=155)
    palettes_data = []
    for spec in wp.palette_catalog():
        audit = wp.audit_palette(spec.id)
        palettes_data.append(
            {
                **audit,
                "tone_character": spec.tone_character,
                "provenance": spec.provenance,
            }
        )

    journals_data = {
        "themes": [asdict(t) for t in wp.JOURNAL_THEMES.values()],
        "templates": [t.to_dict() for t in wp.list_journal_templates()],
    }

    (out_dir / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    (out_dir / "palettes.json").write_text(json.dumps(palettes_data, ensure_ascii=False, indent=2), encoding="utf-8")
    (out_dir / "journals.json").write_text(json.dumps(journals_data, ensure_ascii=False, indent=2), encoding="utf-8")
    return {
        "charts": manifest,
        "palettes": palettes_data,
        "journals": journals_data,
        "atlas": str(atlas_path),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Render exact-size PNG + SVG previews for all werden_plot templates")
    parser.add_argument("-o", "--out", required=True, help="Output directory")
    parser.add_argument("--dpi", type=int, default=140)
    parser.add_argument("--with-svg", action="store_true")
    args = parser.parse_args()
    res = render_all_previews(Path(args.out), dpi=args.dpi, with_svg=args.with_svg)
    charts = res["charts"]
    total_kb = sum(int(i["sizeBytes"]) for i in charts) / 1024.0
    print(f"Rendered {len(charts)} chart PNGs+SVGs ({total_kb:.1f} KB PNG) + 32-palette atlas + 15 journal presets to {args.out}")


if __name__ == "__main__":
    main()
