"""Publication journal themes, journal layout templates, physical column widths, and exact-size export."""

from __future__ import annotations

from contextlib import contextmanager
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Iterator, Sequence

import matplotlib as mpl
import matplotlib.pyplot as plt
from matplotlib.figure import Figure

from .palettes import get_palette


@dataclass(frozen=True)
class JournalTheme:
    """Physical geometry and typography rules for an academic publication."""

    id: str
    label: str
    single_col_mm: float
    mid_col_mm: float
    double_col_mm: float
    max_height_mm: float
    font_family: str
    font_stack: tuple[str, ...]
    base_font_pt: float
    title_font_pt: float
    tick_font_pt: float
    min_font_pt: float
    max_font_pt: float
    panel_label_pt: float
    line_width: float
    axis_width: float
    dpi: int
    palette: str
    dark: bool = False
    grid: bool = False
    box_spines: bool = False


@dataclass(frozen=True)
class JournalLayoutTemplate:
    """Ready-to-use multi-panel or single-panel publication canvas preset."""

    id: str
    journal_id: str
    name: str
    name_en: str
    column: str
    width_mm: float
    height_mm: float
    nrows: int
    ncols: int
    panel_style: str
    summary: str
    snippet: str

    def to_dict(self) -> dict[str, object]:
        return asdict(self)


JOURNAL_THEMES: dict[str, JournalTheme] = {
    "nature": JournalTheme(
        id="nature",
        label="Nature",
        single_col_mm=89.0,
        mid_col_mm=120.0,
        double_col_mm=183.0,
        max_height_mm=247.0,
        font_family="sans-serif",
        font_stack=("Arial", "Helvetica", "Liberation Sans", "DejaVu Sans"),
        base_font_pt=7.0,
        title_font_pt=7.0,
        tick_font_pt=6.5,
        min_font_pt=5.0,
        max_font_pt=7.0,
        panel_label_pt=8.0,
        line_width=0.9,
        axis_width=0.6,
        dpi=600,
        palette="npg",
    ),
    "science": JournalTheme(
        id="science",
        label="Science",
        single_col_mm=57.0,
        mid_col_mm=121.0,
        double_col_mm=184.0,
        max_height_mm=233.0,
        font_family="sans-serif",
        font_stack=("Helvetica", "Arial", "Liberation Sans", "DejaVu Sans"),
        base_font_pt=7.0,
        title_font_pt=7.5,
        tick_font_pt=6.5,
        min_font_pt=5.5,
        max_font_pt=8.0,
        panel_label_pt=8.0,
        line_width=0.9,
        axis_width=0.65,
        dpi=600,
        palette="aaas",
    ),
    "cell": JournalTheme(
        id="cell",
        label="Cell",
        single_col_mm=85.0,
        mid_col_mm=114.0,
        double_col_mm=174.0,
        max_height_mm=234.0,
        font_family="sans-serif",
        font_stack=("Arial", "Helvetica", "Liberation Sans", "DejaVu Sans"),
        base_font_pt=7.5,
        title_font_pt=8.0,
        tick_font_pt=6.8,
        min_font_pt=6.0,
        max_font_pt=8.5,
        panel_label_pt=9.0,
        line_width=1.0,
        axis_width=0.7,
        dpi=600,
        palette="okabe_ito",
    ),
    "ieee": JournalTheme(
        id="ieee",
        label="IEEE Transactions",
        single_col_mm=88.9,
        mid_col_mm=135.0,
        double_col_mm=181.8,
        max_height_mm=235.0,
        font_family="serif",
        font_stack=("Times New Roman", "Liberation Serif", "STIXGeneral", "DejaVu Serif"),
        base_font_pt=8.0,
        title_font_pt=8.5,
        tick_font_pt=7.2,
        min_font_pt=6.0,
        max_font_pt=9.0,
        panel_label_pt=8.5,
        line_width=1.0,
        axis_width=0.7,
        dpi=600,
        palette="tol_bright",
        grid=True,
        box_spines=True,
    ),
    "pnas": JournalTheme(
        id="pnas",
        label="PNAS",
        single_col_mm=87.0,
        mid_col_mm=114.0,
        double_col_mm=178.0,
        max_height_mm=230.0,
        font_family="sans-serif",
        font_stack=("Arial", "Helvetica", "Liberation Sans", "DejaVu Sans"),
        base_font_pt=7.5,
        title_font_pt=8.0,
        tick_font_pt=6.8,
        min_font_pt=5.5,
        max_font_pt=8.5,
        panel_label_pt=8.5,
        line_width=1.0,
        axis_width=0.7,
        dpi=600,
        palette="npg",
    ),
    "acs": JournalTheme(
        id="acs",
        label="ACS Publications",
        single_col_mm=82.5,
        mid_col_mm=127.0,
        double_col_mm=177.8,
        max_height_mm=235.0,
        font_family="sans-serif",
        font_stack=("Arial", "Helvetica", "Liberation Sans", "DejaVu Sans"),
        base_font_pt=7.5,
        title_font_pt=8.0,
        tick_font_pt=7.0,
        min_font_pt=5.5,
        max_font_pt=8.5,
        panel_label_pt=8.5,
        line_width=1.0,
        axis_width=0.75,
        dpi=600,
        palette="okabe_ito",
        box_spines=True,
    ),
    "lancet": JournalTheme(
        id="lancet",
        label="The Lancet",
        single_col_mm=85.0,
        mid_col_mm=125.0,
        double_col_mm=175.0,
        max_height_mm=230.0,
        font_family="sans-serif",
        font_stack=("Arial", "Helvetica", "Liberation Sans", "DejaVu Sans"),
        base_font_pt=7.5,
        title_font_pt=8.0,
        tick_font_pt=7.0,
        min_font_pt=6.0,
        max_font_pt=8.5,
        panel_label_pt=8.5,
        line_width=1.0,
        axis_width=0.7,
        dpi=600,
        palette="lancet",
    ),
    "neurips": JournalTheme(
        id="neurips",
        label="NeurIPS / ICML",
        single_col_mm=67.5,
        mid_col_mm=105.0,
        double_col_mm=139.7,
        max_height_mm=210.0,
        font_family="serif",
        font_stack=("Times New Roman", "CMU Serif", "Liberation Serif", "DejaVu Serif"),
        base_font_pt=8.0,
        title_font_pt=8.5,
        tick_font_pt=7.0,
        min_font_pt=6.0,
        max_font_pt=9.0,
        panel_label_pt=8.5,
        line_width=1.1,
        axis_width=0.7,
        dpi=600,
        palette="tol_muted",
        grid=True,
    ),
    "cngb_zh": JournalTheme(
        id="cngb_zh",
        label="中文核心期刊 (GB/T)",
        single_col_mm=80.0,
        mid_col_mm=120.0,
        double_col_mm=165.0,
        max_height_mm=220.0,
        font_family="sans-serif",
        font_stack=("Microsoft YaHei", "SimHei", "Noto Sans CJK SC", "PingFang SC", "Arial", "DejaVu Sans"),
        base_font_pt=8.0,
        title_font_pt=8.5,
        tick_font_pt=7.2,
        min_font_pt=6.0,
        max_font_pt=9.0,
        panel_label_pt=9.0,
        line_width=1.1,
        axis_width=0.75,
        dpi=600,
        palette="okabe_ito",
    ),
    "dark_editorial": JournalTheme(
        id="dark_editorial",
        label="Dark Presentation / Slides",
        single_col_mm=140.0,
        mid_col_mm=180.0,
        double_col_mm=240.0,
        max_height_mm=140.0,
        font_family="sans-serif",
        font_stack=("Arial", "Helvetica", "Liberation Sans", "DejaVu Sans"),
        base_font_pt=9.5,
        title_font_pt=11.0,
        tick_font_pt=8.5,
        min_font_pt=7.0,
        max_font_pt=12.0,
        panel_label_pt=11.0,
        line_width=1.6,
        axis_width=0.9,
        dpi=300,
        palette="okabe_ito",
        dark=True,
        grid=True,
    ),
}


JOURNAL_TEMPLATES: dict[str, JournalLayoutTemplate] = {
    "nature.single": JournalLayoutTemplate(
        id="nature.single",
        journal_id="nature",
        name="Nature 单栏标准画布 (89 mm)",
        name_en="Nature Single-Column (89 mm)",
        column="single",
        width_mm=89.0,
        height_mm=64.0,
        nrows=1,
        ncols=1,
        panel_style="a",
        summary="严格遵循 Nature 单栏 89 mm 宽度、正文 ≤7 pt、线宽 0.25–1 pt",
        snippet="""with wp.journal_context("nature", palette="npg"):
    fig, ax = wp.create_journal_figure("nature.single")
    # 在 ax 上绘图后执行预检与精确尺寸导出
    report = wp.preflight(fig, journal="nature", declared_width_mm=89.0, declared_height_mm=64.0)
    wp.save_publication_figure(fig, "fig1_single", formats=("pdf", "svg", "png"), exact_size=True)""",
    ),
    "nature.one_half": JournalLayoutTemplate(
        id="nature.one_half",
        journal_id="nature",
        name="Nature 1.5 栏双联画布 (120 mm)",
        name_en="Nature 1.5-Column 1×2 (120 mm)",
        column="1.5",
        width_mm=120.0,
        height_mm=60.0,
        nrows=1,
        ncols=2,
        panel_style="a",
        summary="120 mm × 60 mm 左右双面板，面板角标 a, b 为 8 pt 粗体",
        snippet="""with wp.journal_context("nature", palette="npg"):
    grid = wp.create_journal_grid("nature.one_half")
    ax_a = grid.add_panel(0, 0)
    ax_b = grid.add_panel(0, 1)
    grid.label_panels(style="a", fontsize=8.0)
    wp.save_publication_figure(grid.fig, "fig_1_5col", formats=("pdf", "svg", "png"), exact_size=True)""",
    ),
    "nature.double": JournalLayoutTemplate(
        id="nature.double",
        journal_id="nature",
        name="Nature 通栏 1×3 拼版 (183 mm)",
        name_en="Nature Double-Column 1×3 (183 mm)",
        column="double",
        width_mm=183.0,
        height_mm=66.0,
        nrows=1,
        ncols=3,
        panel_style="a",
        summary="183 mm 全双栏宽度三联排，适合主文核心对比与消融组合图",
        snippet="""with wp.journal_context("nature", palette="npg"):
    grid = wp.create_journal_grid("nature.double")
    axes = [grid.add_panel(0, i) for i in range(3)]
    grid.label_panels(style="a", fontsize=8.0)
    wp.save_publication_figure(grid.fig, "fig_nature_double", formats=("pdf", "svg", "png"), exact_size=True)""",
    ),
    "nature.double_2x2": JournalLayoutTemplate(
        id="nature.double_2x2",
        journal_id="nature",
        name="Nature 通栏 2×2 组合主图 (183 × 132 mm)",
        name_en="Nature Double-Column 2×2 Composite (183 × 132 mm)",
        column="double",
        width_mm=183.0,
        height_mm=132.0,
        nrows=2,
        ncols=2,
        panel_style="a",
        summary="Nature 主文 2×2 四面板标准框架，预留 8 pt bold upright 角标位",
        snippet="""with wp.journal_context("nature", palette="npg"):
    grid = wp.create_journal_grid("nature.double_2x2")
    axes = [grid.add_panel(r, c) for r in range(2) for c in range(2)]
    grid.label_panels(style="a", fontsize=8.0)
    wp.save_publication_figure(grid.fig, "fig_nature_2x2", formats=("pdf", "svg", "png"), exact_size=True)""",
    ),
    "science.single": JournalLayoutTemplate(
        id="science.single",
        journal_id="science",
        name="Science 窄单栏画布 (57 mm)",
        name_en="Science Single-Column (57 mm)",
        column="single",
        width_mm=57.0,
        height_mm=48.0,
        nrows=1,
        ncols=1,
        panel_style="A",
        summary="Science 极窄 57 mm 单栏画布，限制字数与刻度密度以防挤占",
        snippet="""with wp.journal_context("science", palette="aaas"):
    fig, ax = wp.create_journal_figure("science.single")
    wp.save_publication_figure(fig, "fig_science_single", formats=("pdf", "svg", "png"), exact_size=True)""",
    ),
    "science.double": JournalLayoutTemplate(
        id="science.double",
        journal_id="science",
        name="Science 通栏 1×2 画布 (184 mm)",
        name_en="Science Double-Column 1×2 (184 mm)",
        column="double",
        width_mm=184.0,
        height_mm=78.0,
        nrows=1,
        ncols=2,
        panel_style="A",
        summary="Science 184 mm 双栏横排，面板标号采用大写 A, B",
        snippet="""with wp.journal_context("science", palette="aaas"):
    grid = wp.create_journal_grid("science.double")
    ax_a, ax_b = grid.add_panel(0, 0), grid.add_panel(0, 1)
    grid.label_panels(style="A", fontsize=8.0)
    wp.save_publication_figure(grid.fig, "fig_science_double", formats=("pdf", "svg", "png"), exact_size=True)""",
    ),
    "cell.double": JournalLayoutTemplate(
        id="cell.double",
        journal_id="cell",
        name="Cell 通栏 2×2 拼版 (174 × 126 mm)",
        name_en="Cell Double-Column 2×2 (174 × 126 mm)",
        column="double",
        width_mm=174.0,
        height_mm=126.0,
        nrows=2,
        ncols=2,
        panel_style="(A)",
        summary="Cell 174 mm 通栏 2×2 组合版式，采用 (A), (B), (C), (D) 角标",
        snippet="""with wp.journal_context("cell", palette="okabe_ito"):
    grid = wp.create_journal_grid("cell.double")
    axes = [grid.add_panel(r, c) for r in range(2) for c in range(2)]
    grid.label_panels(style="(A)", fontsize=9.0)
    wp.save_publication_figure(grid.fig, "fig_cell_2x2", formats=("pdf", "svg", "png"), exact_size=True)""",
    ),
    "ieee.single": JournalLayoutTemplate(
        id="ieee.single",
        journal_id="ieee",
        name="IEEE Transactions 单栏画布 (88.9 mm)",
        name_en="IEEE Single-Column (88.9 mm)",
        column="single",
        width_mm=88.9,
        height_mm=62.0,
        nrows=1,
        ncols=1,
        panel_style="(a)",
        summary="Times 衬线体 + 四面边框 + 浅网格，适合控制/信号/通信工程论文",
        snippet="""with wp.journal_context("ieee", palette="tol_bright"):
    fig, ax = wp.create_journal_figure("ieee.single")
    wp.save_publication_figure(fig, "fig_ieee_single", formats=("pdf", "svg", "png"), exact_size=True)""",
    ),
    "ieee.double": JournalLayoutTemplate(
        id="ieee.double",
        journal_id="ieee",
        name="IEEE Transactions 通栏 1×2 (181.8 mm)",
        name_en="IEEE Double-Column 1×2 (181.8 mm)",
        column="double",
        width_mm=181.8,
        height_mm=70.0,
        nrows=1,
        ncols=2,
        panel_style="(a)",
        summary="181.8 mm IEEE 双栏并排，衬线体与 (a), (b) 子图角标",
        snippet="""with wp.journal_context("ieee", palette="tol_bright"):
    grid = wp.create_journal_grid("ieee.double")
    ax_a, ax_b = grid.add_panel(0, 0), grid.add_panel(0, 1)
    grid.label_panels(style="(a)", fontsize=8.5)
    wp.save_publication_figure(grid.fig, "fig_ieee_double", formats=("pdf", "svg", "png"), exact_size=True)""",
    ),
    "pnas.double": JournalLayoutTemplate(
        id="pnas.double",
        journal_id="pnas",
        name="PNAS 通栏双图版式 (178 mm)",
        name_en="PNAS Double-Column 1×2 (178 mm)",
        column="double",
        width_mm=178.0,
        height_mm=72.0,
        nrows=1,
        ncols=2,
        panel_style="A",
        summary="PNAS 178 mm 双栏版式，兼容矢量 PDF/EPS 投稿",
        snippet="""with wp.journal_context("pnas", palette="npg"):
    grid = wp.create_journal_grid("pnas.double")
    ax_a, ax_b = grid.add_panel(0, 0), grid.add_panel(0, 1)
    grid.label_panels(style="A", fontsize=8.5)
    wp.save_publication_figure(grid.fig, "fig_pnas_double", formats=("pdf", "svg", "png"), exact_size=True)""",
    ),
    "acs.single": JournalLayoutTemplate(
        id="acs.single",
        journal_id="acs",
        name="ACS 单栏光谱/机理画布 (82.5 mm)",
        name_en="ACS Single-Column (82.5 mm)",
        column="single",
        width_mm=82.5,
        height_mm=62.0,
        nrows=1,
        ncols=1,
        panel_style="(a)",
        summary="ACS 化学与材料类期刊 3.25 in (82.5 mm) 四面框单栏画布",
        snippet="""with wp.journal_context("acs", palette="okabe_ito"):
    fig, ax = wp.create_journal_figure("acs.single")
    wp.save_publication_figure(fig, "fig_acs_single", formats=("pdf", "svg", "png"), exact_size=True)""",
    ),
    "lancet.double": JournalLayoutTemplate(
        id="lancet.double",
        journal_id="lancet",
        name="The Lancet 临床双面板 (175 mm)",
        name_en="Lancet Double-Column 1×2 (175 mm)",
        column="double",
        width_mm=175.0,
        height_mm=78.0,
        nrows=1,
        ncols=2,
        panel_style="A",
        summary="医学顶刊 175 mm 宽幅，适配 KM 生存风险表与亚组森林图组合",
        snippet="""with wp.journal_context("lancet", palette="lancet"):
    grid = wp.create_journal_grid("lancet.double")
    ax_a, ax_b = grid.add_panel(0, 0), grid.add_panel(0, 1)
    grid.label_panels(style="A", fontsize=8.5)
    wp.save_publication_figure(grid.fig, "fig_lancet_double", formats=("pdf", "svg", "png"), exact_size=True)""",
    ),
    "neurips.double": JournalLayoutTemplate(
        id="neurips.double",
        journal_id="neurips",
        name="NeurIPS / ICML 全宽 1×2 (139.7 mm)",
        name_en="NeurIPS Full-Text-Width 1×2 (139.7 mm)",
        column="double",
        width_mm=139.7,
        height_mm=58.0,
        nrows=1,
        ncols=2,
        panel_style="(a)",
        summary="5.5 in LaTeX 正文全宽双联画布，衬线体与轻网格适配机器学习顶会",
        snippet="""with wp.journal_context("neurips", palette="tol_muted"):
    grid = wp.create_journal_grid("neurips.double")
    ax_a, ax_b = grid.add_panel(0, 0), grid.add_panel(0, 1)
    grid.label_panels(style="(a)", fontsize=8.5)
    wp.save_publication_figure(grid.fig, "fig_neurips_double", formats=("pdf", "svg", "png"), exact_size=True)""",
    ),
    "cngb_zh.single": JournalLayoutTemplate(
        id="cngb_zh.single",
        journal_id="cngb_zh",
        name="中文核心单栏画布 (80 mm)",
        name_en="Chinese Core Journal Single-Column (80 mm)",
        column="single",
        width_mm=80.0,
        height_mm=58.0,
        nrows=1,
        ncols=1,
        panel_style="(a)",
        summary="GB/T 80 mm 单栏中文期刊画布，内嵌思源/微软雅黑字体栈与负号修复",
        snippet="""with wp.journal_context("cngb_zh", palette="okabe_ito"):
    fig, ax = wp.create_journal_figure("cngb_zh.single")
    wp.save_publication_figure(fig, "fig_cn_single", formats=("pdf", "svg", "png"), exact_size=True)""",
    ),
    "cngb_zh.double": JournalLayoutTemplate(
        id="cngb_zh.double",
        journal_id="cngb_zh",
        name="中文核心通栏双图 (165 mm)",
        name_en="Chinese Core Journal Double-Column 1×2 (165 mm)",
        column="double",
        width_mm=165.0,
        height_mm=68.0,
        nrows=1,
        ncols=2,
        panel_style="(a)",
        summary="165 mm 中文核心通栏并排，适配学位论文与国内一级学报",
        snippet="""with wp.journal_context("cngb_zh", palette="okabe_ito"):
    grid = wp.create_journal_grid("cngb_zh.double")
    ax_a, ax_b = grid.add_panel(0, 0), grid.add_panel(0, 1)
    grid.label_panels(style="(a)", fontsize=9.0)
    wp.save_publication_figure(grid.fig, "fig_cn_double", formats=("pdf", "svg", "png"), exact_size=True)""",
    ),
}


def list_journal_templates(journal_id: str | None = None) -> list[JournalLayoutTemplate]:
    """Return journal layout templates, optionally filtered by journal id."""
    items = list(JOURNAL_TEMPLATES.values())
    if journal_id:
        items = [t for t in items if t.journal_id == journal_id]
    return items


def build_rcparams(theme_id: str = "nature", *, palette: str | None = None) -> dict[str, object]:
    """Return a complete Matplotlib rcParams dictionary for a journal theme."""
    if theme_id not in JOURNAL_THEMES:
        raise ValueError(f"Unknown journal theme '{theme_id}'. Available: {', '.join(sorted(JOURNAL_THEMES))}")
    theme = JOURNAL_THEMES[theme_id]
    colors = get_palette(palette or theme.palette)
    bg = "#14161A" if theme.dark else "#FFFFFF"
    fg = "#ECEFF4" if theme.dark else "#1A1D24"
    grid_color = "#2D323B" if theme.dark else "#E5E7EB"

    rc: dict[str, object] = {
        "font.family": theme.font_family,
        f"font.{theme.font_family}": list(theme.font_stack),
        "axes.unicode_minus": False,
        "font.size": theme.base_font_pt,
        "axes.titlesize": theme.title_font_pt,
        "axes.titleweight": "semibold",
        "axes.labelsize": theme.base_font_pt,
        "xtick.labelsize": theme.tick_font_pt,
        "ytick.labelsize": theme.tick_font_pt,
        "legend.fontsize": theme.tick_font_pt,
        "legend.frameon": False,
        "figure.facecolor": bg,
        "axes.facecolor": bg,
        "savefig.facecolor": bg,
        "text.color": fg,
        "axes.labelcolor": fg,
        "axes.edgecolor": fg,
        "xtick.color": fg,
        "ytick.color": fg,
        "axes.linewidth": theme.axis_width,
        "lines.linewidth": theme.line_width,
        "xtick.direction": "in",
        "ytick.direction": "in",
        "xtick.major.width": theme.axis_width,
        "ytick.major.width": theme.axis_width,
        "xtick.minor.width": theme.axis_width * 0.75,
        "ytick.minor.width": theme.axis_width * 0.75,
        "axes.spines.top": theme.box_spines,
        "axes.spines.right": theme.box_spines,
        "axes.grid": theme.grid,
        "grid.color": grid_color,
        "grid.linewidth": 0.55,
        "grid.alpha": 0.75,
        "axes.prop_cycle": mpl.cycler(color=colors),
        "pdf.fonttype": 42,
        "ps.fonttype": 42,
        "svg.fonttype": "none",
        "figure.dpi": 150,
        "savefig.dpi": theme.dpi,
        "savefig.bbox": "standard",
    }
    return rc


def use_journal_theme(theme_id: str = "nature", *, palette: str | None = None) -> JournalTheme:
    """Apply a publication journal theme globally to Matplotlib `rcParams`."""
    plt.rcParams.update(build_rcparams(theme_id, palette=palette))
    return JOURNAL_THEMES[theme_id]


@contextmanager
def journal_context(theme_id: str = "nature", *, palette: str | None = None) -> Iterator[JournalTheme]:
    """Context manager applying a journal theme without mutating global Matplotlib defaults."""
    rc = build_rcparams(theme_id, palette=palette)
    with plt.rc_context(rc):
        yield JOURNAL_THEMES[theme_id]


def save_publication_figure(
    fig: Figure,
    stem: str | Path,
    *,
    formats: Sequence[str] = ("pdf", "svg", "png"),
    dpi: int = 600,
    exact_size: bool = True,
    tight: bool = False,
    facecolor: str | None = None,
    transparent: bool = False,
    metadata: dict[str, str] | None = None,
) -> list[Path]:
    """Export a Matplotlib figure to publication formats with exact physical dimensions & vector fonts."""
    base = Path(stem)
    base.parent.mkdir(parents=True, exist_ok=True)
    known_img_exts = {".pdf", ".png", ".svg", ".tif", ".tiff", ".jpg", ".jpeg", ".eps"}
    stem_base = base.with_suffix("") if base.suffix.lower() in known_img_exts else base
    written: list[Path] = []
    use_tight = bool(tight and not exact_size)
    fig_facecolor = facecolor or fig.get_facecolor()
    for fmt in formats:
        ext = fmt.lstrip(".").lower()
        target = Path(f"{stem_base}.{ext}")
        kwargs: dict[str, object] = {
            "bbox_inches": "tight" if use_tight else None,
            "facecolor": fig_facecolor,
            "transparent": transparent,
        }
        if ext in {"png", "tiff", "tif", "jpg", "jpeg"}:
            kwargs["dpi"] = dpi
        if metadata and ext in {"pdf", "svg", "png"}:
            kwargs["metadata"] = metadata
        fig.savefig(target, **kwargs)
        written.append(target)
    return written
