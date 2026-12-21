"""Verified catalog of 48 GitHub open-source & reference Python plotting projects (audited 2026-12-07)."""

from __future__ import annotations

from dataclasses import asdict, dataclass


@dataclass(frozen=True)
class EcosystemEntry:
    id: str
    name: str
    repo: str
    url: str
    stars: int
    license: str
    license_class: str  # permissive | copyleft | non-commercial
    license_evidence: str  # license-file | github-api
    category: str
    pip_package: str
    tavotto_compatible: str  # native-matplotlib | export-pdf-svg | standalone-tool
    summary: str
    boundary: str

    def to_dict(self) -> dict[str, object]:
        return asdict(self)


OPEN_SOURCE_REPOS: tuple[EcosystemEntry, ...] = (
    EcosystemEntry("matplotlib", "Matplotlib", "matplotlib/matplotlib", "https://github.com/matplotlib/matplotlib", 23620, "PSF-based (Matplotlib License)", "permissive", "license-file", "core-foundation", "matplotlib", "native-matplotlib", "Python 科研绘图核心底座与矢量输出引擎", "可直接接入；原生兼容 Tavotto"),
    EcosystemEntry("seaborn", "Seaborn", "mwaskom/seaborn", "https://github.com/mwaskom/seaborn", 14140, "BSD-3-Clause", "permissive", "github-api", "statistical", "seaborn", "native-matplotlib", "基于 Matplotlib 的高级统计可视化库", "可直接接入；原生兼容 Tavotto"),
    EcosystemEntry("scienceplots", "SciencePlots", "garrettj403/SciencePlots", "https://github.com/garrettj403/SciencePlots", 9461, "MIT", "permissive", "github-api", "publication-themes", "SciencePlots", "native-matplotlib", "学术期刊 Matplotlib 样式表（science/ieee/nature/cjk）", "可直接接入；无 LaTeX 需加 no-latex"),
    EcosystemEntry("cnsplots", "cnsplots", "faridrashidi/cnsplots", "https://github.com/faridrashidi/cnsplots", 739, "BSD-3-Clause", "permissive", "github-api", "publication-themes", "cnsplots", "native-matplotlib", "Cell/Nature/Science 风格科研图表工具箱", "可直接接入；原生 Matplotlib"),
    EcosystemEntry("pubfig", "pubfig", "Galaxy-Dawn/pubfig", "https://github.com/Galaxy-Dawn/pubfig", 84, "MIT", "permissive", "github-api", "publication-themes", "pubfig", "native-matplotlib", "期刊栏宽感知统计图表与清晰导出包", "可直接接入；MIT"),
    EcosystemEntry("ultraplot", "UltraPlot", "Ultraplot/UltraPlot", "https://github.com/Ultraplot/UltraPlot", 348, "MIT", "permissive", "github-api", "publication-themes", "ultraplot", "native-matplotlib", "ProPlot 活跃继任者，极简多子图与共享色条排版", "可直接接入；MIT"),
    EcosystemEntry("proplot", "ProPlot", "proplot-dev/proplot", "https://github.com/proplot-dev/proplot", 1148, "MIT", "permissive", "github-api", "publication-themes", "proplot", "native-matplotlib", "经典多子图科研排版封装（新项目推荐 UltraPlot）", "旧环境参考；Matplotlib 3.9+ 建议 UltraPlot"),
    EcosystemEntry("aquarel", "Aquarel", "lgienapp/aquarel", "https://github.com/lgienapp/aquarel", 876, "MIT", "permissive", "github-api", "publication-themes", "aquarel", "native-matplotlib", "轻量 Matplotlib JSON 主题模板引擎", "可直接接入；MIT"),
    EcosystemEntry("rougier-book", "Scientific Visualization Book", "rougier/scientific-visualization-book", "https://github.com/rougier/scientific-visualization-book", 11755, "CC-BY-NC-SA-4.0 (Book)", "non-commercial", "license-file", "publication-themes", "(reference-only)", "native-matplotlib", "Nicolas Rougier 开源科研可视化教程与案例", "书稿 CC-BY-NC-SA-4.0 非商限制，仅作学习参考"),
    EcosystemEntry("vivid-illustration-skill", "Vivid Illustration Skill", "yjz211/vivid-illustration-skill", "https://github.com/yjz211/vivid-illustration-skill", 1213, "Vivid Personal Non-Commercial 1.0", "non-commercial", "license-file", "publication-themes", "(reference-only)", "standalone-tool", "科研数据图与 SVG 架构图 AI Skill（任务分流、复合图构想参考）", "个人非商业且禁衍生开发；本仓未复制其任何源码/提示词/色值，仅对通用数学统计图型做 100% 净室 MIT 实现"),
    EcosystemEntry("plotnine", "plotnine", "has2k1/plotnine", "https://github.com/has2k1/plotnine", 4787, "MIT", "permissive", "github-api", "grammar-of-graphics", "plotnine", "native-matplotlib", "Python 版 ggplot2 图形语法，底层输出 Matplotlib", "可直接接入；.draw() 返回 Figure"),
    EcosystemEntry("lets-plot", "Lets-Plot", "JetBrains/lets-plot", "https://github.com/JetBrains/lets-plot", 1777, "MIT", "permissive", "github-api", "grammar-of-graphics", "lets-plot", "export-pdf-svg", "JetBrains 跨平台图形语法绘图库", "可直接接入；导出 PDF/SVG 进 Tavotto"),
    EcosystemEntry("statannotations", "statannotations", "trevismd/statannotations", "https://github.com/trevismd/statannotations", 865, "MIT", "permissive", "license-file", "statistical", "statannotations", "native-matplotlib", "自动在 Seaborn 图表绘制显著性检验星号括号", "可直接接入；MIT"),
    EcosystemEntry("ptitprince", "PtitPrince", "pog87/PtitPrince", "https://github.com/pog87/PtitPrince", 325, "MIT", "permissive", "github-api", "statistical", "ptitprince", "native-matplotlib", "云雨图（Raincloud）参考实现", "可直接接入；werden_plot 亦内置纯 Matplotlib 版"),
    EcosystemEntry("upsetplot", "UpSetPlot", "jnothman/UpSetPlot", "https://github.com/jnothman/UpSetPlot", 384, "BSD-3-Clause", "permissive", "license-file", "statistical", "upsetplot", "native-matplotlib", "多集合交集 UpSet 矩阵图", "可直接接入；BSD-3-Clause"),
    EcosystemEntry("matplotlib-venn", "matplotlib-venn", "konstantint/matplotlib-venn", "https://github.com/konstantint/matplotlib-venn", 576, "MIT", "permissive", "github-api", "statistical", "matplotlib-venn", "native-matplotlib", "面积加权 2/3 集合韦恩图与欧拉图", "可直接接入；MIT"),
    EcosystemEntry("joypy", "joypy", "leotac/joypy", "https://github.com/leotac/joypy", 609, "MIT", "permissive", "github-api", "statistical", "joypy", "native-matplotlib", "层叠山脊密度图（Ridgeline / Joyplot）", "可直接接入；MIT"),
    EcosystemEntry("pywaffle", "PyWaffle", "gyli/PyWaffle", "https://github.com/gyli/PyWaffle", 606, "MIT", "permissive", "github-api", "statistical", "pywaffle", "native-matplotlib", "华夫饼比例方格图", "可直接接入；MIT"),
    EcosystemEntry("arviz", "ArviZ", "arviz-devs/arviz", "https://github.com/arviz-devs/arviz", 1875, "Apache-2.0", "permissive", "github-api", "statistical", "arviz", "native-matplotlib", "贝叶斯 MCMC 诊断与森林/后验图", "可直接接入；Apache-2.0"),
    EcosystemEntry("corner", "corner.py", "dfm/corner.py", "https://github.com/dfm/corner.py", 582, "BSD-2-Clause", "permissive", "github-api", "statistical", "corner", "native-matplotlib", "高维参数空间二维联合后验角落图", "可直接接入；BSD-2-Clause"),
    EcosystemEntry("mplfinance", "mplfinance", "matplotlib/mplfinance", "https://github.com/matplotlib/mplfinance", 4478, "PSF-based (Matplotlib License)", "permissive", "license-file", "statistical", "mplfinance", "native-matplotlib", "金融与高密度时间序列 OHLC 图", "可直接接入；Matplotlib License"),
    EcosystemEntry("marsilea", "Marsilea", "Marsilea-viz/marsilea", "https://github.com/Marsilea-viz/marsilea", 333, "MIT", "permissive", "github-api", "bioinformatics-omics", "marsilea", "native-matplotlib", "声明式复合热图、单细胞多组学与 OncoPrint", "可直接接入；原生 Matplotlib"),
    EcosystemEntry("pycirclize", "pyCirclize", "moshi4/pyCirclize", "https://github.com/moshi4/pyCirclize", 1136, "MIT", "permissive", "github-api", "bioinformatics-omics", "pycirclize", "native-matplotlib", "Circos 环形图、弦图、进化树与雷达图", "可直接接入；原生 Matplotlib"),
    EcosystemEntry("adjusttext", "adjustText", "Phlya/adjustText", "https://github.com/Phlya/adjustText", 1667, "MIT", "permissive", "github-api", "specialized-axes-labels", "adjustText", "native-matplotlib", "力导向自动避让重叠文本标注", "可直接接入；MIT"),
    EcosystemEntry("brokenaxes", "brokenaxes", "bendichter/brokenaxes", "https://github.com/bendichter/brokenaxes", 573, "MIT", "permissive", "github-api", "specialized-axes-labels", "brokenaxes", "native-matplotlib", "Matplotlib X/Y 断轴图扩展", "可直接接入；MIT"),
    EcosystemEntry("mpltern", "mpltern", "yuzie007/mpltern", "https://github.com/yuzie007/mpltern", 65, "MIT", "permissive", "github-api", "specialized-axes-labels", "mpltern", "native-matplotlib", "原生 Matplotlib 三元相图投影", "可直接接入；MIT"),
    EcosystemEntry("cmcrameri", "cmcrameri", "callumrollo/cmcrameri", "https://github.com/callumrollo/cmcrameri", 246, "MIT", "permissive", "license-file", "colormaps-palettes", "cmcrameri", "native-matplotlib", "Fabio Crameri 感知均匀色盲友好科学色带（batlow/vik/lipari/romaO）", "可直接接入；MIT"),
    EcosystemEntry("cmasher", "CMasher", "1313e/CMasher", "https://github.com/1313e/CMasher", 520, "BSD-3-Clause", "permissive", "license-file", "colormaps-palettes", "cmasher", "native-matplotlib", "经 viscm 校验的科学感知均匀色带库（ocean/ember/amber/torch）", "可直接接入；BSD-3-Clause"),
    EcosystemEntry("pypalettes", "PyPalettes", "y-sunflower/pypalettes", "https://github.com/y-sunflower/pypalettes", 493, "GPL-3.0", "copyleft", "license-file", "colormaps-palettes", "pypalettes", "native-matplotlib", "2500+ 配色方案集合", "GPL-3.0 强传染许可，仅作用户侧可选安装，不内嵌源码"),
    EcosystemEntry("shap", "SHAP", "shap/shap", "https://github.com/shap/shap", 25911, "MIT", "permissive", "github-api", "ml-diagnostics", "shap", "native-matplotlib", "ML 特征归因蜂群图、瀑布图与依赖图", "可直接接入；MIT"),
    EcosystemEntry("yellowbrick", "Yellowbrick", "DistrictDataLabs/yellowbrick", "https://github.com/DistrictDataLabs/yellowbrick", 4409, "Apache-2.0", "permissive", "github-api", "ml-diagnostics", "yellowbrick", "native-matplotlib", "scikit-learn 模型诊断与残差/ROC/聚类可视化", "可直接接入；Apache-2.0"),
    EcosystemEntry("altair", "Vega-Altair", "vega/altair", "https://github.com/vega/altair", 10522, "BSD-3-Clause", "permissive", "github-api", "interactive-web", "altair", "export-pdf-svg", "Vega-Lite 声明式交互统计可视化", "可直接接入；vl-convert 导出 PDF/SVG"),
    EcosystemEntry("plotly", "Plotly.py", "plotly/plotly.py", "https://github.com/plotly/plotly.py", 18967, "MIT", "permissive", "github-api", "interactive-web", "plotly", "export-pdf-svg", "交互式 2D/3D/地图/桑基图", "可直接接入；kaleido 导出静态矢量"),
    EcosystemEntry("bokeh", "Bokeh", "bokeh/bokeh", "https://github.com/bokeh/bokeh", 20499, "BSD-3-Clause", "permissive", "github-api", "interactive-web", "bokeh", "export-pdf-svg", "面向浏览器的大规模交互可视化", "可直接接入；BSD-3-Clause"),
    EcosystemEntry("holoviews", "HoloViews", "holoviz/holoviews", "https://github.com/holoviz/holoviews", 2921, "BSD-3-Clause", "permissive", "github-api", "interactive-web", "holoviews", "native-matplotlib", "数据驱动高阶可视化，支持 Matplotlib/Bokeh 后端", "可直接接入；matplotlib 后端兼容 Tavotto"),
    EcosystemEntry("hvplot", "hvPlot", "holoviz/hvplot", "https://github.com/holoviz/hvplot", 1369, "BSD-3-Clause", "permissive", "github-api", "interactive-web", "hvplot", "export-pdf-svg", "pandas/xarray/dask 统一交互绘图接口", "可直接接入；BSD-3-Clause"),
    EcosystemEntry("datashader", "Datashader", "holoviz/datashader", "https://github.com/holoviz/datashader", 3574, "BSD-3-Clause", "permissive", "github-api", "interactive-web", "datashader", "export-pdf-svg", "亿级点云与轨迹无遮挡失真光栅化渲染", "可直接接入；BSD-3-Clause"),
    EcosystemEntry("pyecharts", "pyecharts", "pyecharts/pyecharts", "https://github.com/pyecharts/pyecharts", 15788, "MIT", "permissive", "github-api", "interactive-web", "pyecharts", "export-pdf-svg", "ECharts 的 Python 绑定", "可直接接入；MIT"),
    EcosystemEntry("pyvista", "PyVista", "pyvista/pyvista", "https://github.com/pyvista/pyvista", 3896, "MIT", "permissive", "github-api", "physics-3d-engineering", "pyvista", "export-pdf-svg", "VTK 3D 网格、CFD 流场与有限元体积渲染", "可直接接入；离屏导出高 DPI 进 Tavotto"),
    EcosystemEntry("vispy", "VisPy", "vispy/vispy", "https://github.com/vispy/vispy", 3610, "BSD-3-Clause", "permissive", "license-file", "physics-3d-engineering", "vispy", "export-pdf-svg", "OpenGL GPU 加速 2D/3D 实时科学绘图", "可直接接入；BSD-3-Clause"),
    EcosystemEntry("pyqtgraph", "PyQtGraph", "pyqtgraph/pyqtgraph", "https://github.com/pyqtgraph/pyqtgraph", 4452, "MIT", "permissive", "license-file", "physics-3d-engineering", "pyqtgraph", "export-pdf-svg", "高速科学仪器波形与工程 GUI 绘图", "可直接接入；MIT"),
    EcosystemEntry("cartopy", "Cartopy", "SciTools/cartopy", "https://github.com/SciTools/cartopy", 1631, "BSD-3-Clause", "permissive", "github-api", "geospatial", "cartopy", "native-matplotlib", "气象/海洋/地学地图投影（原生 Matplotlib）", "可直接接入；BSD-3-Clause"),
    EcosystemEntry("geopandas", "GeoPandas", "geopandas/geopandas", "https://github.com/geopandas/geopandas", 5325, "BSD-3-Clause", "permissive", "github-api", "geospatial", "geopandas", "native-matplotlib", "地理矢量数据与分级设色地图", "可直接接入；原生 Matplotlib"),
    EcosystemEntry("splot", "splot (PySAL)", "pysal/splot", "https://github.com/pysal/splot", 102, "BSD-3-Clause", "permissive", "github-api", "geospatial", "splot", "native-matplotlib", "空间计量与 LISA 聚类地图", "可直接接入；BSD-3-Clause"),
    EcosystemEntry("networkx", "NetworkX", "networkx/networkx", "https://github.com/networkx/networkx", 17446, "BSD-3-Clause", "permissive", "license-file", "network-diagrams", "networkx", "native-matplotlib", "复杂网络建模与拓扑绘制", "可直接接入；BSD-3-Clause"),
    EcosystemEntry("python-igraph", "python-igraph", "igraph/python-igraph", "https://github.com/igraph/python-igraph", 1469, "GPL-2.0", "copyleft", "github-api", "network-diagrams", "igraph", "native-matplotlib", "C 内核高性能大规模图可视化", "GPL-2.0 强传染许可，仅用户侧可选外部安装"),
    EcosystemEntry("schemdraw", "Schemdraw", "cdelker/schemdraw", "https://github.com/cdelker/schemdraw", 293, "MIT", "permissive", "github-api", "network-diagrams", "schemdraw", "native-matplotlib", "矢量电路图、信号流与实验流程图", "可直接接入；MIT"),
    EcosystemEntry("diagrams", "Diagrams", "mingrammer/diagrams", "https://github.com/mingrammer/diagrams", 42843, "MIT", "permissive", "github-api", "network-diagrams", "diagrams", "export-pdf-svg", "代码即工程系统架构图（Graphviz）", "可直接接入；需 Graphviz"),
    EcosystemEntry("manim", "Manim Community", "ManimCommunity/manim", "https://github.com/ManimCommunity/manim", 43590, "MIT", "permissive", "github-api", "math-animation", "manim", "export-pdf-svg", "数学机理与几何科普动画引擎", "可直接接入；MIT"),
    EcosystemEntry("tavotto", "Tavotto", "Tavotto/Tavotto", "https://github.com/Tavotto/Tavotto", 790, "AGPL-3.0-only", "copyleft", "github-api", "figure-layout-editor", "tavotto[worker]", "standalone-tool", "Matplotlib 可视化改图、毫米多图拼版与投稿预检", "AGPL-3.0-only；以未修改的官方包作为独立进程运行，源码不进入本仓"),
)


def search_ecosystem(query: str = "", *, category: str | None = None, permissive_only: bool = False) -> list[EcosystemEntry]:
    q = query.strip().lower()
    results: list[EcosystemEntry] = []
    for item in OPEN_SOURCE_REPOS:
        if permissive_only and item.license_class != "permissive":
            continue
        if category and category != "all" and item.category != category:
            continue
        if q and not any(
            q in field.lower()
            for field in (item.id, item.name, item.repo, item.category, item.pip_package, item.summary)
        ):
            continue
        results.append(item)
    return results
