"""Scientific color palette registry, OKLab perceptual metrics, CVD simulation, and tone control.

Provenance & License Hygiene
----------------------------
- **Okabe-Ito** (`okabe_ito`, `okabe_ito_7`): Okabe & Ito Color Universal Design (CUD); Wong B.,
  *Nature Methods* 8:441 (2011). Public CUD specification.
- **Paul Tol** (`tol_bright`, `tol_muted`, `tol_high_contrast`, `tol_burd`): Paul Tol colour
  schemes (BSD-3 mirror `Descanonge/tol_colors` & public specification).
- **Fabio Crameri** (`batlow`, `lipari`, `crameri_vik`, `crameri_romao`): Sampled 11 equidistant
  stops from `cmcrameri` v8.0 (MIT License, © Fabio Crameri).
- **CMasher** (`cmasher_ocean`, `cmasher_ember`, `cmasher_amber`): Sampled 11 equidistant stops
  from `CMasher` (BSD-3-Clause).
- **ColorBrewer** (`brewer_blues`, `brewer_ylorrd`, `brewer_rdbu`, `brewer_brbg`): Apache-2.0.
- **IBM Carbon** (`ibm_carbon`, `ibm_seq_blue`): IBM Carbon Design System (Apache-2.0).
- **Matplotlib Perceptual** (`viridis`, `cividis`, `plasma`, `magma`, `coolwarm`, `cubehelix`):
  CC0 / BSD-compatible Matplotlib colormaps.
- **Journal Factual Conventions** (`npg`, `aaas`, `lancet`, `nejm`, `jama`, `tableau10`): Factual
  hex color constants only (zero GPL R code copied).
- **Werden Original Editorial & Vivid Series** (`werden_editorial`, `werden_coral_teal`,
  `werden_sage_ochre`, `werden_rose_slate`, `werden_ocean_mist`, `werden_plum_amber`,
  `werden_rose_seq`, `werden_slate_rose`): 100% original OKLab-calibrated hex palettes authored
  for `Werden-Science` (MIT License). Zero hex values or code copied from non-commercial skills.
"""

from __future__ import annotations

from dataclasses import dataclass
import math
from pathlib import Path
from typing import Iterable, Literal, Sequence

import matplotlib.pyplot as plt
from matplotlib.colors import LinearSegmentedColormap

PaletteKind = Literal[
    "categorical_cvd",
    "categorical_journal",
    "categorical_brand",
    "categorical_vivid",
    "sequential",
    "diverging",
    "cyclic",
]
PaletteTone = Literal["default", "restrained", "vivid"]
RGB = tuple[float, float, float]


@dataclass(frozen=True)
class PaletteSpec:
    """Metadata and audited accessibility properties of a scientific color palette."""

    id: str
    name_zh: str
    kind: PaletteKind
    colors: tuple[str, ...]
    cvd_safe: Literal["yes", "partial", "no"]
    grayscale_safe: Literal["yes", "ordered", "2nd_channel_needed"]
    tone_character: Literal["restrained", "vivid", "neutral"]
    use_for: str
    provenance: str
    license: str
    subset_of: str = ""


# ---------------------------------------------------------------------------
# Color space conversions: sRGB <-> Linear <-> OKLab + Viénot LMS CVD + CIE L*
# Adapted from in-house MIT `plot-agent/style/palettes.py` (© 2026 YangAeronautics)
# ---------------------------------------------------------------------------
def parse_color(value: str | Sequence[float]) -> RGB:
    if isinstance(value, (tuple, list)):
        comps = [float(c) for c in value[:3]]
        if any(c > 1.0 for c in comps):
            comps = [c / 255.0 for c in comps]
        return (comps[0], comps[1], comps[2])
    s = str(value).strip().lstrip("#")
    if len(s) == 3:
        s = "".join(ch * 2 for ch in s)
    if len(s) == 8:
        s = s[:6]
    if len(s) != 6:
        raise ValueError(f"Invalid hex color: {value!r}")
    return (int(s[0:2], 16) / 255.0, int(s[2:4], 16) / 255.0, int(s[4:6], 16) / 255.0)


def to_hex(rgb: Sequence[float]) -> str:
    r, g, b = (min(1.0, max(0.0, float(c))) for c in rgb[:3])
    return f"#{int(round(r * 255)):02X}{int(round(g * 255)):02X}{int(round(b * 255)):02X}"


def _srgb_to_linear(c: float) -> float:
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def _linear_to_srgb(c: float) -> float:
    c = min(1.0, max(0.0, c))
    return 12.92 * c if c <= 0.0031308 else 1.055 * (c ** (1.0 / 2.4)) - 0.055


def srgb_to_oklab(rgb: Sequence[float]) -> RGB:
    r, g, b = (_srgb_to_linear(min(1.0, max(0.0, float(c)))) for c in rgb[:3])
    l_lin = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b
    m_lin = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b
    s_lin = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b
    l_ = math.copysign(abs(l_lin) ** (1.0 / 3.0), l_lin)
    m_ = math.copysign(abs(m_lin) ** (1.0 / 3.0), m_lin)
    s_ = math.copysign(abs(s_lin) ** (1.0 / 3.0), s_lin)
    return (
        0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_,
        1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_,
        0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_,
    )


def oklab_to_srgb(lab: Sequence[float]) -> RGB:
    L, a, b = (float(x) for x in lab[:3])
    l_ = L + 0.3963377774 * a + 0.2158037573 * b
    m_ = L - 0.1055613458 * a - 0.0638541728 * b
    s_ = L - 0.0894841775 * a - 1.2914855480 * b
    l_lin, m_lin, s_lin = l_**3, m_**3, s_**3
    r = 4.0767416621 * l_lin - 3.3077115913 * m_lin + 0.2309699292 * s_lin
    g = -1.2684380046 * l_lin + 2.6097574011 * m_lin - 0.3413193965 * s_lin
    bb = -0.0041960863 * l_lin - 0.7034186147 * m_lin + 1.7076147010 * s_lin
    return (_linear_to_srgb(r), _linear_to_srgb(g), _linear_to_srgb(bb))


def delta_e_ok(c1: str | Sequence[float], c2: str | Sequence[float]) -> float:
    """OKLab Euclidean distance (~0.02 JND, >=0.09 comfortably distinguishable)."""
    a = srgb_to_oklab(parse_color(c1))
    b = srgb_to_oklab(parse_color(c2))
    return math.sqrt(sum((x - y) ** 2 for x, y in zip(a, b)))


def relative_luminance(color: str | Sequence[float]) -> float:
    r, g, b = (_srgb_to_linear(c) for c in parse_color(color))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def cie_lstar(color: str | Sequence[float]) -> float:
    y = relative_luminance(color)
    return 116.0 * (y ** (1.0 / 3.0)) - 16.0 if y > 0.008856 else 903.3 * y


_LMS_FROM_RGB = (
    (17.8824, 43.5161, 4.11935),
    (3.45565, 27.1554, 3.86714),
    (0.0299566, 0.184309, 1.46709),
)
_RGB_FROM_LMS = (
    (0.0809444479, -0.130504409, 0.116721066),
    (-0.0102485335, 0.0540193266, -0.113614708),
    (-0.000365296938, -0.00412161469, 0.693511405),
)
_CVD_MATRICES = {
    "protan": ((0.0, 2.02344, -2.52581), (0.0, 1.0, 0.0), (0.0, 0.0, 1.0)),
    "deutan": ((1.0, 0.0, 0.0), (0.494207, 0.0, 1.24827), (0.0, 0.0, 1.0)),
    "tritan": ((1.0, 0.0, 0.0), (0.0, 1.0, 0.0), (-0.395913, 0.801109, 0.0)),
}


def _matmul3(m: Sequence[Sequence[float]], v: Sequence[float]) -> RGB:
    return (
        m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
        m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
        m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2],
    )


def simulate_cvd(color: str | Sequence[float], kind: str = "deutan") -> str:
    """Approximate color-vision deficiency simulation (`protan`, `deutan`, `tritan`)."""
    k = kind.lower()
    if k not in _CVD_MATRICES:
        raise ValueError(f"Unknown CVD kind {kind!r}; expected protan, deutan, or tritan.")
    lin = [_srgb_to_linear(c) for c in parse_color(color)]
    lms = _matmul3(_LMS_FROM_RGB, lin)
    lms2 = _matmul3(_CVD_MATRICES[k], lms)
    lin2 = _matmul3(_RGB_FROM_LMS, lms2)
    return to_hex([_linear_to_srgb(c) for c in lin2])


def adjust_tone(colors: Iterable[str], tone: PaletteTone = "default") -> list[str]:
    """Shift a palette between `restrained` (academic low-chroma) and `vivid` (high-impact)."""
    hexes = [to_hex(parse_color(c)) for c in colors]
    if tone == "default":
        return hexes
    chroma_mul = 0.72 if tone == "restrained" else 1.22
    light_shift = 0.02 if tone == "restrained" else -0.01
    adjusted: list[str] = []
    for hx in hexes:
        L, a, b = srgb_to_oklab(parse_color(hx))
        L_new = min(0.94, max(0.18, L + light_shift))
        adjusted.append(to_hex(oklab_to_srgb((L_new, a * chroma_mul, b * chroma_mul))))
    return adjusted


def _resample_oklab(stops: Sequence[str], n: int) -> list[str]:
    if n <= 0:
        return []
    if n == 1:
        return [stops[0]]
    labs = [srgb_to_oklab(parse_color(c)) for c in stops]
    out: list[str] = []
    for i in range(n):
        pos = i * (len(labs) - 1) / (n - 1)
        j = min(int(math.floor(pos)), len(labs) - 2)
        t = pos - j
        lab = tuple(labs[j][k] + (labs[j + 1][k] - labs[j][k]) * t for k in range(3))
        out.append(to_hex(oklab_to_srgb(lab)))
    return out


# ---------------------------------------------------------------------------
# Curated 32-Palette Scientific Registry
# ---------------------------------------------------------------------------
PALETTE_SPECS: dict[str, PaletteSpec] = {
    # 1. Colorblind-safe categorical (5)
    "okabe_ito": PaletteSpec(
        id="okabe_ito",
        name_zh="Okabe–Ito 色盲通用 8 色",
        kind="categorical_cvd",
        colors=("#0072B2", "#D55E00", "#009E73", "#CC79A7", "#E69F00", "#56B4E9", "#F0E442", "#333333"),
        cvd_safe="yes",
        grayscale_safe="2nd_channel_needed",
        tone_character="neutral",
        use_for="默认多序列折线、分组柱状图、聚类散点（≤8 组）",
        provenance="Okabe & Ito CUD; Wong B., Nature Methods 8:441 (2011)",
        license="Public CUD specification",
    ),
    "okabe_ito_7": PaletteSpec(
        id="okabe_ito_7",
        name_zh="Okabe–Ito 去黑 7 色（子集）",
        kind="categorical_cvd",
        colors=("#E69F00", "#56B4E9", "#009E73", "#F0E442", "#0072B2", "#D55E00", "#CC79A7"),
        cvd_safe="yes",
        grayscale_safe="2nd_channel_needed",
        tone_character="vivid",
        use_for="纯黑留给文字与误差棒时的多序列分类着色（okabe_ito 去黑子集）",
        provenance="Okabe & Ito CUD (7 chromatic colors)",
        license="Public CUD specification",
        subset_of="okabe_ito",
    ),
    "tol_bright": PaletteSpec(
        id="tol_bright",
        name_zh="Paul Tol 明亮色盲安全 7 色",
        kind="categorical_cvd",
        colors=("#4477AA", "#EE6677", "#228833", "#CCBB44", "#66CCEE", "#AA3377", "#BBBBBB"),
        cvd_safe="yes",
        grayscale_safe="2nd_channel_needed",
        tone_character="vivid",
        use_for="IEEE / 理工科曲线对比、柱状图与分类散点（≤7 组）",
        provenance="Paul Tol bright scheme (Descanonge/tol_colors)",
        license="BSD-3-Clause",
    ),
    "tol_muted": PaletteSpec(
        id="tol_muted",
        name_zh="Paul Tol 柔和色盲友好 9 色",
        kind="categorical_cvd",
        colors=("#332288", "#88CCEE", "#44AA99", "#117733", "#999933", "#DDCC77", "#CC6677", "#882255", "#AA4499"),
        cvd_safe="yes",
        grayscale_safe="2nd_channel_needed",
        tone_character="restrained",
        use_for="山脊密度图、堆叠面积图、多达 9 组的稳重学术对比",
        provenance="Paul Tol muted scheme",
        license="BSD-3-Clause",
    ),
    "tol_high_contrast": PaletteSpec(
        id="tol_high_contrast",
        name_zh="Paul Tol 极高对比黑白打印安全板",
        kind="categorical_cvd",
        colors=("#004488", "#DDAA33", "#BB5566", "#000000"),
        cvd_safe="yes",
        grayscale_safe="yes",
        tone_character="restrained",
        use_for="≤4 组关键结论对比；唯一同时通过三类色盲与纯黑白复印检验的分类板",
        provenance="Paul Tol high-contrast scheme",
        license="BSD-3-Clause",
    ),
    # 2. Classic Journal Conventions (7)
    "npg": PaletteSpec(
        id="npg",
        name_zh="Nature (NPG) 经典学术 8 色",
        kind="categorical_journal",
        colors=("#3C5488", "#E64B35", "#00A087", "#4DBBD5", "#F39B7F", "#8491B4", "#91D1C2", "#7E6148"),
        cvd_safe="partial",
        grayscale_safe="2nd_channel_needed",
        tone_character="vivid",
        use_for="综合顶刊与生命科学实验对比、云雨图、分组柱状图",
        provenance="Nature Reviews / NPG factual hex convention",
        license="Factual color constants",
    ),
    "aaas": PaletteSpec(
        id="aaas",
        name_zh="Science (AAAS) 经典学术 8 色",
        kind="categorical_journal",
        colors=("#3B4992", "#EE0000", "#008B45", "#631879", "#008280", "#BB0021", "#5F559B", "#A20056"),
        cvd_safe="partial",
        grayscale_safe="2nd_channel_needed",
        tone_character="vivid",
        use_for="物理化学与综合科学曲线对比（建议配合不同点型/线型）",
        provenance="Science / AAAS factual hex convention",
        license="Factual color constants",
    ),
    "lancet": PaletteSpec(
        id="lancet",
        name_zh="The Lancet 临床医学 8 色",
        kind="categorical_journal",
        colors=("#00468B", "#ED0000", "#42B540", "#0099B4", "#925E9F", "#FDAF91", "#AD002A", "#ADB6B6"),
        cvd_safe="partial",
        grayscale_safe="2nd_channel_needed",
        tone_character="neutral",
        use_for="Kaplan–Meier 生存曲线、森林图、临床队列分组",
        provenance="Lancet factual hex convention",
        license="Factual color constants",
    ),
    "nejm": PaletteSpec(
        id="nejm",
        name_zh="NEJM 医学队列 8 色",
        kind="categorical_journal",
        colors=("#BC3C29", "#0072B5", "#E18727", "#20854E", "#7876B1", "#6F99AD", "#FFDC91", "#EE4C97"),
        cvd_safe="partial",
        grayscale_safe="2nd_channel_needed",
        tone_character="neutral",
        use_for="医学随机对照试验（RCT）、风险比对比与人群分层",
        provenance="NEJM factual hex convention",
        license="Factual color constants",
    ),
    "jama": PaletteSpec(
        id="jama",
        name_zh="JAMA 低饱和沉稳 7 色",
        kind="categorical_journal",
        colors=("#374E55", "#DF8F44", "#00A1D5", "#B24745", "#79AF97", "#6A6599", "#80796B"),
        cvd_safe="partial",
        grayscale_safe="2nd_channel_needed",
        tone_character="restrained",
        use_for="实证经济、临床流行病学、稳重灰调柱线图",
        provenance="JAMA factual hex convention",
        license="Factual color constants",
    ),
    "ibm_carbon": PaletteSpec(
        id="ibm_carbon",
        name_zh="IBM Carbon 数据可视化 8 色",
        kind="categorical_brand",
        colors=("#6929C4", "#1192E8", "#005D5D", "#9F1853", "#FA4D56", "#570408", "#198038", "#002D9C"),
        cvd_safe="partial",
        grayscale_safe="2nd_channel_needed",
        tone_character="vivid",
        use_for="计算机系统、AI 基准评测、高相邻对比分组条形图",
        provenance="IBM Carbon Design System (official order)",
        license="Apache-2.0",
    ),
    "tableau10": PaletteSpec(
        id="tableau10",
        name_zh="Tableau 10 通用分类板",
        kind="categorical_brand",
        colors=("#4E79A7", "#F28E2B", "#E15759", "#76B7B2", "#59A14F", "#EDC948", "#B07AA1", "#FF9DA7", "#9C755F", "#BAB0AC"),
        cvd_safe="no",
        grayscale_safe="2nd_channel_needed",
        tone_character="neutral",
        use_for="8~10 类探索性多维对比（非色盲安全，正式投稿建议搭配标签/点型）",
        provenance="Tableau 10 standard categorical colors",
        license="Factual color constants",
    ),
    # 3. Werden Original Editorial & Vivid Series (6 — 100% clean-room OKLab-designed)
    "werden_editorial": PaletteSpec(
        id="werden_editorial",
        name_zh="Werden 蔚蓝赤陶主色板 · 6 色",
        kind="categorical_vivid",
        colors=("#2868B7", "#C85A32", "#2E8B57", "#7A5195", "#D99B26", "#4A6B82"),
        cvd_safe="yes",
        grayscale_safe="2nd_channel_needed",
        tone_character="neutral",
        use_for="Werden 默认科研主色：主方法（蔚蓝）vs 基线（赤陶）对比鲜明且耐看",
        provenance="Werden-Science original OKLab-calibrated palette",
        license="MIT",
    ),
    "werden_coral_teal": PaletteSpec(
        id="werden_coral_teal",
        name_zh="青碧珊瑚鲜明对比板 · 7 色",
        kind="categorical_vivid",
        colors=("#1F7A8C", "#E06D53", "#2A9D8F", "#5C6BC0", "#E9B44C", "#8E5572", "#4F6D7A"),
        cvd_safe="partial",
        grayscale_safe="2nd_channel_needed",
        tone_character="vivid",
        use_for="高表现力汇报、环形分组柱、SHAP 组合图、方法消融突出展示",
        provenance="Werden-Science original OKLab-calibrated palette",
        license="MIT",
    ),
    "werden_sage_ochre": PaletteSpec(
        id="werden_sage_ochre",
        name_zh="松石暖赭稳重学术板 · 7 色",
        kind="categorical_vivid",
        colors=("#4A6F5D", "#C47D4E", "#486B8A", "#9E5852", "#8C8A4B", "#76608A", "#7A8288"),
        cvd_safe="partial",
        grayscale_safe="2nd_channel_needed",
        tone_character="restrained",
        use_for="人文社科、环境地理、材料科学等偏爱自然低饱和质感的论文配图",
        provenance="Werden-Science original OKLab-calibrated palette",
        license="MIT",
    ),
    "werden_rose_slate": PaletteSpec(
        id="werden_rose_slate",
        name_zh="岩蓝灰玫柔和莫兰迪板 · 7 色",
        kind="categorical_vivid",
        colors=("#7B84A8", "#D17A82", "#6C9A96", "#C89B7B", "#9A7AA0", "#8DA47E", "#A5A9B4"),
        cvd_safe="partial",
        grayscale_safe="2nd_channel_needed",
        tone_character="restrained",
        use_for="环形分组对比柱、雷达山脊融合图、小提琴+Pearson 组合图等现代顶刊配图",
        provenance="Werden-Science original OKLab-calibrated palette",
        license="MIT",
    ),
    "werden_ocean_mist": PaletteSpec(
        id="werden_ocean_mist",
        name_zh="深海雾青冷调科研板 · 7 色",
        kind="categorical_vivid",
        colors=("#1B4965", "#5FA8D3", "#3D9970", "#E07A5F", "#62B6CB", "#6C757D", "#BEE9E8"),
        cvd_safe="yes",
        grayscale_safe="2nd_channel_needed",
        tone_character="vivid",
        use_for="海洋气象、流体仿真、系统工程架构与分组面积图",
        provenance="Werden-Science original OKLab-calibrated palette",
        license="MIT",
    ),
    "werden_plum_amber": PaletteSpec(
        id="werden_plum_amber",
        name_zh="梅紫琥珀高辨识度板 · 7 色",
        kind="categorical_vivid",
        colors=("#5B3E85", "#D9822B", "#1F8A70", "#C44569", "#3867D6", "#8896AB", "#F0B429"),
        cvd_safe="yes",
        grayscale_safe="2nd_channel_needed",
        tone_character="vivid",
        use_for="AI 大模型多基准雷达图、联合边际分布图、桑基流向图",
        provenance="Werden-Science original OKLab-calibrated palette",
        license="MIT",
    ),
    # 4. Perceptually Uniform Sequential Ramps (8)
    "viridis": PaletteSpec(
        id="viridis",
        name_zh="Viridis 感知均匀标准色阶",
        kind="sequential",
        colors=("#440154", "#482475", "#414487", "#355F8D", "#2A788E", "#21918C", "#22A884", "#44BF70", "#7AD151", "#BDDF26", "#FDE725"),
        cvd_safe="yes",
        grayscale_safe="ordered",
        tone_character="vivid",
        use_for="二维物理标量场、连续热图、3D 响应曲面默认色阶",
        provenance="Smith & van der Walt (2015), Matplotlib",
        license="CC0 / Public Domain",
    ),
    "cividis": PaletteSpec(
        id="cividis",
        name_zh="Cividis 红绿色盲专用连续色阶",
        kind="sequential",
        colors=("#00224E", "#083370", "#35456C", "#4F576C", "#666970", "#7D7C78", "#948E77", "#AEA371", "#C8B866", "#E5CF52", "#FEE838"),
        cvd_safe="yes",
        grayscale_safe="ordered",
        tone_character="restrained",
        use_for="三元相图、热图与等高线最稳妥的无障碍连续色阶",
        provenance="Nuñez, Anderton & Renslow (2018)",
        license="CC0 / Public Domain",
    ),
    "batlow": PaletteSpec(
        id="batlow",
        name_zh="Crameri Batlow 科学无失真色阶",
        kind="sequential",
        colors=("#011959", "#0F3C5F", "#185562", "#31685B", "#577647", "#818232", "#B38E2F", "#E19652", "#FBA689", "#FDB8C1", "#FACCFA"),
        cvd_safe="yes",
        grayscale_safe="ordered",
        tone_character="vivid",
        use_for="Nature Communications / 地球物理推荐的『科学彩虹替代色阶』，彻底杜绝假边界",
        provenance="Fabio Crameri Scientific colour maps 8.0 (`cmcrameri`)",
        license="MIT",
    ),
    "lipari": PaletteSpec(
        id="lipari",
        name_zh="Crameri Lipari 柔和冷暖连续色阶",
        kind="sequential",
        colors=("#031326", "#103556", "#3C5478", "#615E78", "#806070", "#A46267", "#CF695E", "#E98868", "#E6AA7F", "#EACCA4", "#FDF5DA"),
        cvd_safe="yes",
        grayscale_safe="ordered",
        tone_character="restrained",
        use_for="大面积等值云图、核密度背景填充、三维曲面柔和着色",
        provenance="Fabio Crameri Scientific colour maps 8.0 (`cmcrameri`)",
        license="MIT",
    ),
    "cubehelix": PaletteSpec(
        id="cubehelix",
        name_zh="Cubehelix 黑白打印单调色阶",
        kind="sequential",
        colors=("#000000", "#1A142F", "#163D4E", "#1E6542", "#54792F", "#A1794A", "#D07E93", "#CF9DDB", "#C1CAF3", "#D3EEEF", "#FFFFFF"),
        cvd_safe="yes",
        grayscale_safe="yes",
        tone_character="neutral",
        use_for="需要黑白纸质印刷仍保持 L* 0→100 严格线性可读的强度图与天文/显微图像",
        provenance="Green (2011) cubehelix via Matplotlib",
        license="BSD-3-Clause",
    ),
    "cmasher_ocean": PaletteSpec(
        id="cmasher_ocean",
        name_zh="CMasher Ocean 深海冷调色阶",
        kind="sequential",
        colors=("#1C0041", "#25215D", "#263D75", "#255786", "#297192", "#388B9C", "#50A4A5", "#76BCAE", "#A7D0C1", "#D4E6DE", "#FFFFFF"),
        cvd_safe="yes",
        grayscale_safe="ordered",
        tone_character="vivid",
        use_for="流体速度场、海洋水文、概率密度与混淆矩阵",
        provenance="CMasher (`1313e/CMasher`)",
        license="BSD-3-Clause",
    ),
    "cmasher_ember": PaletteSpec(
        id="cmasher_ember",
        name_zh="CMasher Ember 热辐射暖调色阶",
        kind="sequential",
        colors=("#000000", "#140D1B", "#3B1835", "#641A43", "#901244", "#BA0D35", "#D6361D", "#E76107", "#F08B03", "#F4B51E", "#F1E13E"),
        cvd_safe="yes",
        grayscale_safe="ordered",
        tone_character="vivid",
        use_for="温度场、热流密度、激光能量分布（合规替代传统 hot/jet）",
        provenance="CMasher (`1313e/CMasher`)",
        license="BSD-3-Clause",
    ),
    "werden_rose_seq": PaletteSpec(
        id="werden_rose_seq",
        name_zh="Werden 岩灰暖玫三维渐变色阶",
        kind="sequential",
        colors=("#AEB4C8", "#B7B3C6", "#C3B2C1", "#CFB2BA", "#DBAFA9", "#E29D96", "#DF8780", "#D6706A", "#C85A56"),
        cvd_safe="yes",
        grayscale_safe="ordered",
        tone_character="restrained",
        use_for="三维分组渐变柱状图、SHAP 特征高低值渐变、柔和强度映射",
        provenance="Werden-Science original OKLab sequential ramp",
        license="MIT",
    ),
    # 5. Zero-Centered Diverging & Cyclic Ramps (6)
    "crameri_vik": PaletteSpec(
        id="crameri_vik",
        name_zh="Crameri Vik 旗舰蓝铜发散色阶",
        kind="diverging",
        colors=("#001261", "#023A7A", "#116496", "#5697B8", "#A7C9DA", "#ECE5E1", "#E1B8A0", "#CD8860", "#B75A26", "#862306", "#590008"),
        cvd_safe="yes",
        grayscale_safe="ordered",
        tone_character="restrained",
        use_for="相关矩阵、异常偏离场、±Z-score 发散热图（中点暖灰不刺眼）",
        provenance="Fabio Crameri Scientific colour maps 8.0 (`cmcrameri`)",
        license="MIT",
    ),
    "brewer_brbg": PaletteSpec(
        id="brewer_brbg",
        name_zh="ColorBrewer BrBG 棕青色盲安全发散板",
        kind="diverging",
        colors=("#543005", "#8B500A", "#BF812D", "#DEC17B", "#F6E8C3", "#F4F5F5", "#C7EAE5", "#7FCCC0", "#35978F", "#01655D", "#003C30"),
        cvd_safe="yes",
        grayscale_safe="ordered",
        tone_character="restrained",
        use_for="生态干湿异常、正负效应对比（三类色盲偏色后零点均稳定可辨）",
        provenance="ColorBrewer BrBG (Cynthia Brewer)",
        license="Apache-2.0",
    ),
    "brewer_rdbu": PaletteSpec(
        id="brewer_rdbu",
        name_zh="ColorBrewer RdBu 经典蓝白红发散板",
        kind="diverging",
        colors=("#053061", "#2065AB", "#4393C3", "#90C4DD", "#D1E5F0", "#F7F6F6", "#FDDBC7", "#F3A481", "#D6604D", "#B1182B", "#67001F"),
        cvd_safe="partial",
        grayscale_safe="ordered",
        tone_character="vivid",
        use_for="基因差异表达热图、正负相关系数矩阵（务必绑定 vmin=-vmax 居中零点）",
        provenance="ColorBrewer RdBu_r",
        license="Apache-2.0",
    ),
    "coolwarm": PaletteSpec(
        id="coolwarm",
        name_zh="Coolwarm 柔灰中点发散色阶",
        kind="diverging",
        colors=("#3B4CC0", "#5977E3", "#7B9FF9", "#9EBEFF", "#C0D4F5", "#DDDCDC", "#F2CBB7", "#F7AC8E", "#EE8468", "#D65244", "#B40426"),
        cvd_safe="partial",
        grayscale_safe="ordered",
        tone_character="neutral",
        use_for="CFD 压力系数偏离、三维曲面正负形变、残差场",
        provenance="Moreland (2009) via Matplotlib",
        license="BSD-3-Clause",
    ),
    "werden_slate_rose": PaletteSpec(
        id="werden_slate_rose",
        name_zh="Werden 岩蓝暖玫柔和发散色阶",
        kind="diverging",
        colors=("#6E779E", "#8B93B5", "#A9B0CA", "#C9CEDF", "#EDEBEF", "#EEDADF", "#E4BCC4", "#DA9CA7", "#CE7D8B"),
        cvd_safe="yes",
        grayscale_safe="ordered",
        tone_character="restrained",
        use_for="小提琴+Pearson 相关性组合图、立体方块相关矩阵、问卷量表优雅热图",
        provenance="Werden-Science original OKLab diverging ramp",
        license="MIT",
    ),
    "crameri_romao": PaletteSpec(
        id="crameri_romao",
        name_zh="Crameri RomaO 首尾闭合周期色阶",
        kind="cyclic",
        colors=("#733957", "#853E39", "#9C5D2B", "#B9903C", "#D3C876", "#CCE1B2", "#9BD4CD", "#64ACC9", "#4E7CB2", "#5E4F86", "#723959"),
        cvd_safe="yes",
        grayscale_safe="2nd_channel_needed",
        tone_character="vivid",
        use_for="相位角（-π~π）、极坐标方向场、24h 昼夜周期节律等首尾相接循环变量",
        provenance="Fabio Crameri Scientific colour maps 8.0 (`cmcrameri`)",
        license="MIT",
    ),
}

# Legacy compatibility aliases -> mapped to audited canonical colormaps
_LEGACY_CMAP_REDIRECT: dict[str, str] = {
    "werden_seq_blue": "cmasher_ocean",
    "werden_div_rb": "brewer_rdbu",
    "werden_thermal": "cmasher_ember",
}

PALETTES: dict[str, tuple[str, ...]] = {k: v.colors for k, v in PALETTE_SPECS.items()}


def _resolve_palette_key(name: str) -> str:
    clean = name.strip().replace("-", "_").lower()
    for key in PALETTE_SPECS:
        if key.lower() == clean:
            return key
    raise ValueError(f"Unknown palette '{name}'. Available: {', '.join(list_palettes())}")


def list_palettes(kind: PaletteKind | None = None) -> list[str]:
    """Return sorted IDs of built-in scientific palettes, optionally filtered by `kind`."""
    return sorted(k for k, spec in PALETTE_SPECS.items() if kind is None or spec.kind == kind)


def palette_catalog() -> list[PaletteSpec]:
    """Return structured metadata for all 32 built-in scientific palettes."""
    return list(PALETTE_SPECS.values())


def get_palette(
    name: str = "okabe_ito",
    n: int | None = None,
    *,
    tone: PaletteTone = "default",
) -> list[str]:
    """Return hex colors from a built-in palette with optional OKLab resampling & tone shift."""
    key = _resolve_palette_key(name)
    spec = PALETTE_SPECS[key]
    base = adjust_tone(spec.colors, tone=tone)
    if n is None:
        return base
    if n <= 0:
        return []
    if spec.kind in ("sequential", "diverging", "cyclic"):
        return _resample_oklab(base, n)
    if n <= len(base):
        return base[:n]
    return [base[i % len(base)] for i in range(n)]


def register_colormaps() -> list[str]:
    """Register sequential, diverging, and cyclic `PALETTE_SPECS` as Matplotlib colormaps."""
    registered: list[str] = []
    from matplotlib import colormaps as mpl_cmaps

    for key, spec in PALETTE_SPECS.items():
        if spec.kind not in ("sequential", "diverging", "cyclic"):
            continue
        if key not in mpl_cmaps:
            mpl_cmaps.register(LinearSegmentedColormap.from_list(key, list(spec.colors)), name=key, force=False)
            registered.append(key)
    for alias, target_id in _LEGACY_CMAP_REDIRECT.items():
        if alias not in mpl_cmaps:
            mpl_cmaps.register(
                LinearSegmentedColormap.from_list(alias, list(PALETTE_SPECS[target_id].colors)),
                name=alias,
                force=False,
            )
            registered.append(alias)
    return registered


def get_colormap(name: str = "viridis"):
    """Return a Matplotlib colormap, supporting all built-in Crameri/CMasher/Werden ramps."""
    register_colormaps()
    norm = name.strip().replace("-", "_")
    if norm in _LEGACY_CMAP_REDIRECT:
        target_id = _LEGACY_CMAP_REDIRECT[norm]
        return LinearSegmentedColormap.from_list(norm, list(PALETTE_SPECS[target_id].colors))
    if norm in PALETTE_SPECS:
        return LinearSegmentedColormap.from_list(norm, list(PALETTE_SPECS[norm].colors))
    return plt.get_cmap(name)


def _max_safe_subset_size(sim_colors: Sequence[str], threshold: float = 0.09) -> int:
    """Greedy count of colors in `sim_colors` whose pairwise OKLab ΔE >= threshold."""
    chosen: list[str] = []
    for c in sim_colors:
        if all(delta_e_ok(c, prev) >= threshold for prev in chosen):
            chosen.append(c)
    return len(chosen)


def _grayscale_hex(color: str) -> str:
    l_val = cie_lstar(color)
    # Approximate sRGB gray from CIE L*
    y = ((l_val + 16.0) / 116.0) ** 3 if l_val > 8.0 else l_val / 903.3
    s = _linear_to_srgb(min(1.0, max(0.0, y)))
    return to_hex((s, s, s))


def audit_palette(name: str, n: int | None = None) -> dict[str, object]:
    """Compute honest OKLab, CIE L* monotonicity, and Protan/Deutan/Tritan CVD audit."""
    key = _resolve_palette_key(name)
    spec = PALETTE_SPECS[key]
    colors = get_palette(key, n)
    is_ramp = spec.kind in ("sequential", "diverging", "cyclic")

    min_de = math.inf
    min_dl = math.inf
    for i in range(len(colors)):
        for j in range(i + 1, len(colors)):
            min_de = min(min_de, delta_e_ok(colors[i], colors[j]))
            min_dl = min(min_dl, abs(cie_lstar(colors[i]) - cie_lstar(colors[j])))

    cvd_min: dict[str, float] = {}
    cvd_sims: dict[str, list[str]] = {}
    cvd_safe_groups: dict[str, int] = {}
    for cvd_kind in ("protan", "deutan", "tritan"):
        sim = [simulate_cvd(c, cvd_kind) for c in colors]
        cvd_sims[cvd_kind] = sim
        best = math.inf
        for i in range(len(sim)):
            for j in range(i + 1, len(sim)):
                best = min(best, delta_e_ok(sim[i], sim[j]))
        cvd_min[cvd_kind] = round(best, 4) if best != math.inf else 0.0
        cvd_safe_groups[cvd_kind] = _max_safe_subset_size(sim, 0.09)

    cvd_sims["grayscale"] = [_grayscale_hex(c) for c in colors]

    # Algorithmic CVD status (threshold 0.09 OKLab)
    thresh = 0.09
    p_ok = cvd_min["protan"] >= thresh
    d_ok = cvd_min["deutan"] >= thresh
    t_ok = cvd_min["tritan"] >= thresh
    if p_ok and d_ok and t_ok:
        cvd_status = "pass_all"
    elif p_ok and d_ok:
        cvd_status = "pass_pd"
    elif p_ok or d_ok or t_ok:
        cvd_status = "partial"
    else:
        cvd_status = "fail"

    worst_kind = min(cvd_min, key=lambda k: cvd_min[k]) if cvd_min else "protan"
    max_safe_groups = min(cvd_safe_groups.values()) if cvd_safe_groups else len(colors)

    # L* curve & ramp metrics
    lstar_curve = [round(cie_lstar(c), 1) for c in colors]
    adj_des = [round(delta_e_ok(colors[i], colors[i + 1]), 4) for i in range(len(colors) - 1)]
    min_adj_de = min(adj_des) if adj_des else 0.0
    endpoint_de = round(delta_e_ok(colors[0], colors[-1]), 4) if len(colors) >= 2 else 0.0

    lstar_monotonic = False
    if spec.kind == "sequential" and len(lstar_curve) >= 2:
        diffs = [lstar_curve[i + 1] - lstar_curve[i] for i in range(len(lstar_curve) - 1)]
        lstar_monotonic = all(d >= -1.0 for d in diffs) or all(d <= 1.0 for d in diffs)
        lstar_monotonic = lstar_monotonic and abs(lstar_curve[-1] - lstar_curve[0]) >= 35.0
    elif spec.kind == "diverging" and len(lstar_curve) >= 3:
        mid = len(lstar_curve) // 2
        left_span = abs(lstar_curve[mid] - lstar_curve[0])
        right_span = abs(lstar_curve[mid] - lstar_curve[-1])
        lstar_monotonic = left_span >= 25.0 and right_span >= 25.0

    if is_ramp:
        if spec.kind == "cyclic":
            grayscale_status = "no"
        elif lstar_monotonic and (min_dl >= 1.5 or spec.kind == "diverging"):
            grayscale_status = "yes"
        else:
            grayscale_status = "limited"
    else:
        grayscale_status = "yes" if (min_dl != math.inf and min_dl >= 10.0) else "limited"

    return {
        "id": spec.id,
        "name_zh": spec.name_zh,
        "kind": spec.kind,
        "subset_of": spec.subset_of,
        "colors": colors,
        "cvd_safe": "yes" if cvd_status in ("pass_all", "pass_pd") else ("partial" if cvd_status == "partial" else "no"),
        "cvd_status": cvd_status,
        "cvd_worst_kind": worst_kind,
        "cvd_max_safe_groups": max_safe_groups,
        "cvd_safe_groups_by_type": cvd_safe_groups,
        "grayscale_safe": spec.grayscale_safe,
        "grayscale_status": grayscale_status,
        "min_delta_e_ok": round(min_de, 4) if min_de != math.inf else 0.0,
        "min_gray_delta_l": round(min_dl, 2) if min_dl != math.inf else 0.0,
        "adjacent_delta_e": min_adj_de,
        "endpoint_delta_e": endpoint_de,
        "lstar_curve": lstar_curve,
        "lstar_monotonic": lstar_monotonic,
        "cvd_min_delta_e": cvd_min,
        "cvd_simulations": cvd_sims,
        "use_for": spec.use_for,
        "license": spec.license,
    }


def render_palette_atlas(out_path: str | Path, *, dpi: int = 160) -> Path:
    """Render a publication-clean visual swatch poster of all 32 built-in palettes."""
    from matplotlib.patches import FancyBboxPatch

    specs = list(PALETTE_SPECS.values())
    n_rows = len(specs)
    fig_h = max(7.5, 0.31 * n_rows + 1.0)
    cjk_rc = {
        "font.family": "sans-serif",
        "font.sans-serif": ["Microsoft YaHei", "SimHei", "Noto Sans CJK SC", "PingFang SC", "DejaVu Sans"],
        "axes.unicode_minus": False,
    }
    with plt.rc_context(cjk_rc):
        fig, ax = plt.subplots(figsize=(9.8, fig_h))
        ax.set_xlim(0.0, 1.0)
        ax.set_ylim(0.0, float(n_rows) + 0.8)
        ax.axis("off")
        ax.text(
            0.01,
            float(n_rows) + 0.35,
            "Werden-Science 科研调色板图鉴（32 套实测配色 · OKLab 感知均匀 & 色盲/灰度审计）",
            fontsize=10.5,
            fontweight="bold",
            color="#111827",
        )

        kind_badge = {
            "categorical_cvd": "CVD分类",
            "categorical_journal": "期刊分类",
            "categorical_brand": "品牌分类",
            "categorical_vivid": "展示/学术",
            "sequential": "连续色阶",
            "diverging": "发散色阶",
            "cyclic": "周期色阶",
        }
        for idx, spec in enumerate(specs):
            y = float(n_rows - 1 - idx)
            ax.text(0.01, y + 0.48, spec.id, fontsize=7.5, fontfamily="DejaVu Sans Mono", fontweight="bold", va="center", color="#1F2937")
            ax.text(0.18, y + 0.48, f"[{kind_badge[spec.kind]}] {spec.name_zh}", fontsize=7.0, va="center", color="#4B5563")
            colors = _resample_oklab(spec.colors, 18) if spec.kind in ("sequential", "diverging", "cyclic") else list(spec.colors)
            sw_x0 = 0.51
            sw_total_w = 0.30
            gap = 0.002 if len(colors) <= 10 else 0.0
            w = (sw_total_w - gap * (len(colors) - 1)) / max(len(colors), 1)
            for ci, hx in enumerate(colors):
                patch = FancyBboxPatch(
                    (sw_x0 + ci * (w + gap), y + 0.16),
                    w,
                    0.64,
                    boxstyle="round,pad=0,rounding_size=0.004" if gap > 0 else "square,pad=0",
                    facecolor=hx,
                    edgecolor="none",
                )
                ax.add_patch(patch)
            aud = audit_palette(spec.id)
            if spec.kind in ("sequential", "diverging", "cyclic"):
                status_txt = "L*单调" if aud["lstar_monotonic"] else ("周期闭合" if spec.kind == "cyclic" else "灰度受限")
            else:
                st = aud["cvd_status"]
                status_txt = {"pass_all": "P/D/T OK", "pass_pd": "P/D OK T!", "partial": f"<={aud['cvd_max_safe_groups']}组", "fail": "配点线"}[str(st)]
            ax.text(0.825, y + 0.48, f"{status_txt} · {spec.license.split()[0]}", fontsize=6.8, va="center", color="#374151")

        target = Path(out_path)
        target.parent.mkdir(parents=True, exist_ok=True)
        fig.savefig(target, dpi=dpi, bbox_inches="tight", facecolor="white")
        plt.close(fig)
    return target
