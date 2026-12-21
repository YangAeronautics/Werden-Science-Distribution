"""Comprehensive rendering, exact-mm geometry, journal template, palette audit, and preflight tests."""

from __future__ import annotations

from pathlib import Path

import matplotlib

matplotlib.use("Agg")

import matplotlib.pyplot as plt
import numpy as np
import pytest

import werden_plot as wp
from werden_plot.cli import main as cli_main


def test_palettes_oklab_cvd_and_tones(tmp_path: Path) -> None:
    assert len(wp.PALETTE_SPECS) >= 32
    for kind in ("categorical_cvd", "categorical_journal", "categorical_brand", "categorical_vivid", "sequential", "diverging", "cyclic"):
        assert len(wp.list_palettes(kind)) >= 1

    # Honest CVD classification
    assert wp.audit_palette("tol_high_contrast")["cvd_status"] == "pass_all"
    ok_audit = wp.audit_palette("okabe_ito")
    assert ok_audit["cvd_status"] in ("pass_pd", "partial")
    assert ok_audit["cvd_max_safe_groups"] >= 5
    assert wp.PALETTE_SPECS["crameri_romao"].kind == "cyclic"
    assert wp.PALETTE_SPECS["ibm_carbon"].kind == "categorical_brand"

    # Tone adjustment shifts chroma without breaking hex validity
    base = wp.get_palette("werden_coral_teal", 5, tone="default")
    res = wp.get_palette("werden_coral_teal", 5, tone="restrained")
    viv = wp.get_palette("werden_coral_teal", 5, tone="vivid")
    assert len(base) == len(res) == len(viv) == 5
    assert res != viv

    # Sequential & diverging resampling in OKLab
    seq9 = wp.get_palette("batlow", 9)
    assert len(seq9) == 9

    # Audit metrics & CVD simulation
    audit = wp.audit_palette("tol_high_contrast")
    assert audit["min_delta_e_ok"] >= 0.14
    assert audit["min_gray_delta_l"] >= 15.0
    assert all(v >= 0.14 for v in audit["cvd_min_delta_e"].values())

    atlas = wp.render_palette_atlas(tmp_path / "atlas.png", dpi=90)
    assert atlas.exists() and atlas.stat().st_size > 5000


def test_journal_themes_and_layout_templates(tmp_path: Path) -> None:
    nat = wp.JOURNAL_THEMES["nature"]
    assert nat.base_font_pt <= 7.0
    assert nat.title_font_pt <= 7.0
    assert nat.panel_label_pt == 8.0
    assert nat.line_width <= 1.0
    assert nat.font_stack[0] in ("Arial", "Helvetica")

    assert len(wp.JOURNAL_TEMPLATES) >= 15
    with wp.journal_context("nature"):
        fig, ax = wp.create_journal_figure("nature.single")
        ax.plot([0, 1], [0, 1])
        ax.set_xlabel("X")
        ax.set_ylabel("Y")
        rep = wp.preflight(fig, journal="nature", declared_width_mm=89.0, declared_height_mm=64.0)
        assert rep["geometry"]["pass"] is True
        assert abs(rep["geometry"]["width_mm"] - 89.0) <= 0.5
        out = wp.save_publication_figure(fig, tmp_path / "nat_single", formats=("pdf", "svg", "png"), dpi=90, exact_size=True)
        plt.close(fig)
        assert len(out) == 3 and all(p.exists() for p in out)

        grid = wp.create_journal_grid("nature.double_2x2")
        for r in range(2):
            for c in range(2):
                p = grid.add_panel(r, c)
                p.plot([0, 1], [0, 1])
        grid.label_panels("a")
        rep_grid = wp.preflight(grid.fig, journal="nature", declared_width_mm=183.0, declared_height_mm=132.0)
        assert rep_grid["geometry"]["pass"] is True
        plt.close(grid.fig)


def test_all_58_universal_templates_exact_size_and_render(tmp_path: Path) -> None:
    templates = wp.list_templates()
    atomic = wp.list_templates(kind="atomic")
    composite = wp.list_templates(kind="composite")
    assert len(templates) == 58
    assert len(atomic) == 48
    assert len(composite) == 10

    wp.register_colormaps()
    for tpl in templates:
        assert len(tpl.scenarios.strip()) >= 12, f"Missing scenario description on {tpl.id}"
        assert "." in tpl.id, f"Expected family.variant ID, got {tpl.id}"
        d = tpl.to_dict()
        assert d["grammar"] and d["task"] and d["domain"] and d["form"]

        ns: dict[str, object] = {
            "np": np,
            "wp": wp,
            "WIDTH_MM": tpl.width_mm,
            "HEIGHT_MM": tpl.height_mm,
        }
        with wp.journal_context("nature"):
            exec(tpl.snippet, ns)  # noqa: S102
            fig = ns.get("fig")
            assert isinstance(fig, plt.Figure), f"{tpl.id} did not assign `fig`"
            rep = wp.preflight(
                fig,
                journal="nature",
                declared_width_mm=tpl.width_mm,
                declared_height_mm=tpl.height_mm,
            )
            assert rep["geometry"]["pass"] is True, f"{tpl.id} geometry mismatch: {rep['geometry']}"
            out = wp.save_publication_figure(fig, tmp_path / tpl.id, formats=("pdf", "png"), dpi=90, exact_size=True)
            plt.close(fig)
            assert all(p.exists() and p.stat().st_size > 1000 for p in out)


def test_legacy_aliases_ecosystem_and_cli(tmp_path: Path) -> None:
    assert len(wp.OPEN_SOURCE_REPOS) >= 48
    assert any(r.id == "vivid-illustration-skill" and r.license_class == "non-commercial" for r in wp.OPEN_SOURCE_REPOS)
    assert any(r.id == "tavotto" and r.license == "AGPL-3.0-only" for r in wp.OPEN_SOURCE_REPOS)

    legacy_out = tmp_path / "legacy_kinetics.py"
    rc1 = cli_main(["emit", "kinetics_ci", "-o", str(legacy_out), "--journal", "ieee", "--palette", "tol_bright"])
    assert rc1 == 0 and legacy_out.exists()
    assert "plot_line_ci" in legacy_out.read_text(encoding="utf-8")

    comp_out = tmp_path / "violin_corr.py"
    rc2 = cli_main(["emit", "composite.violin_corr_matrix", "-o", str(comp_out), "--journal", "nature"])
    assert rc2 == 0 and comp_out.exists()

    assert cli_main(["palettes", "--audit", "okabe_ito"]) == 0
    assert cli_main(["list", "--kind", "atomic"]) == 0
    assert cli_main(["route", "--q", "pareto 消融 阈值", "--limit", "4"]) == 0
    assert cli_main(["route", "--role", "prior-vs-ours", "--json"]) == 0

    with pytest.raises(ValueError):
        wp.use_journal_theme("unknown-journal")


def test_rhetorical_routing_visual_devices_and_schematic_svg(tmp_path: Path) -> None:
    assert len(wp.FIGURE1_ROLES) == 8
    assert len(wp.EMPIRICAL_MESSAGES) == 20
    # Every recommended template in rhetoric must exist in TEMPLATE_CATALOG
    for role in wp.FIGURE1_ROLES.values():
        for tid in role.paired_templates:
            assert tid in wp.TEMPLATE_CATALOG, f"Unknown template {tid} in role {role.id}"
    for msg in wp.EMPIRICAL_MESSAGES.values():
        for tid in msg.recommended_templates:
            assert tid in wp.TEMPLATE_CATALOG, f"Unknown template {tid} in message {msg.id}"

    routed = wp.route_argument("pareto 前沿 加速")
    assert any(m["id"] == "tradeoff.pareto" for m in routed["messages"])

    # Visual devices work cleanly inside Nature theme & pass preflight
    cols = wp.focus_palette("werden_editorial", 4, highlight_indices=(0,))
    assert len(cols) == 4 and cols[0] == wp.get_palette("werden_editorial", 4)[0]
    assert cols[1] != wp.get_palette("werden_editorial", 4)[1]

    with wp.journal_context("nature"):
        fig, ax = wp.create_journal_figure("nature.single")
        x = np.linspace(1, 10, 20)
        ax.plot(x, 0.9 - 0.12 / x, color=cols[0], label="Ours")
        ax.plot(x, 0.72 - 0.15 / x, color=cols[1], label="Baseline")
        ax.set_xlabel("Compute budget")
        ax.set_ylabel("Accuracy")
        wp.add_direction_hint(ax, y="higher", x="lower")
        wp.add_gap_callout(ax, 6.0, 0.695, 0.88, "+18.5%")
        wp.add_regime_band(ax, 4.0, 8.0, "Operating window")
        wp.add_threshold_line(ax, 3.0, "Onset")
        rep = wp.preflight(fig, journal="nature", declared_width_mm=89.0, declared_height_mm=64.0)
        assert rep["geometry"]["pass"] is True
        plt.close(fig)

    # Schematic SVG emits exact-mm grouped vector markup
    svg_out = tmp_path / "fig1_pipeline.svg"
    svg_txt = wp.emit_schematic_svg(
        boxes=[
            {"id": "prior", "x": 6, "y": 14, "w": 52, "h": 26, "title": "Standard Sampling", "subtitle": "Frozen early error", "role": "prior"},
            {"id": "ours", "x": 72, "y": 14, "w": 56, "h": 26, "title": "Proposed Re-Mask", "subtitle": "Score & revise", "role": "ours"},
        ],
        arrows=[{"x1": 58, "y1": 27, "x2": 72, "y2": 27, "label": "same NFE"}],
        panel_tags=[{"x": 3, "y": 7, "text": "a"}, {"x": 69, "y": 7, "text": "b"}],
        width_mm=136.0,
        height_mm=50.0,
        out_path=svg_out,
    )
    assert svg_out.exists()
    assert 'width="136.0mm"' in svg_txt and '<g id="nodes">' in svg_txt
