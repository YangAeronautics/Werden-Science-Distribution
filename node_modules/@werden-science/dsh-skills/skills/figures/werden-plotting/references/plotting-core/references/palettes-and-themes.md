# 科研调色板图鉴（32 套）与期刊物理版式规范

> 本库所有色板均来自公有 CUD 规范、宽松开源科学色图（`cmcrameri` MIT、`CMasher` BSD-3、`ColorBrewer` Apache-2.0、`IBM Carbon` Apache-2.0、Paul Tol BSD-3）以及 `Werden-Science` 原创 OKLab 校准色板，**零 GPL 代码复制、零非商业仓库色表搬运**。可通过 `python -m werden_plot palettes --audit <id>` 实时运行 OKLab $\Delta E$、三类色盲（protan/deutan/tritan）与 CIE $L^*$ 灰度可分性审计。

---

## 1. 快速选板决策树（6 套黄金默认板）

| 场景需求 | 首选调色板 ID | 核心依据 |
|---|---|---|
| **多序列分类 · 无障碍默认（≤8 组）** | `okabe_ito` / `okabe_ito_7` | Nature Methods 推荐的公有 CUD 标准，红绿色盲安全 |
| **多序列分类 · 论文主方法 vs 基线突出** | `werden_editorial` | 蔚蓝 `#2868B7`（主方法）对赤陶 `#C85A32`（强基线），层次克制耐看 |
| **多序列分类 · 纯黑白复印也必须可分（≤4 组）** | `tol_high_contrast` | 唯一同时满足三类色盲 $\Delta E_{\text{ok}} \ge 0.15$ 且灰度 $\Delta L^* = 20.3$ 的分类板 |
| **高阶复合大图 · 柔和现代顶刊质感** | `werden_rose_slate` + `werden_slate_rose` | 岩蓝 `#7B84A8` 与灰玫 `#D17A82` 低眩光组合，大面积填充不刺眼 |
| **连续标量场 / 热图 / 等高线** | `batlow` 或 `cividis` | 亮度严格单调递增，彻底消除传统 `jet` 彩虹色带的虚假边界与色盲盲区 |
| **正负对称相关性 / 差异表达发散热图** | `crameri_vik` 或 `brewer_brbg` | 零点准确落在亮度峰值且中点柔和不刺眼，偏色与黑白打印下零点均不漂移 |

---

## 2. 完整 32 套调色板分组速查

### 2.1 色盲安全分类板（`categorical_cvd` · 5 套）
- `okabe_ito`：`#0072B2` `#D55E00` `#009E73` `#CC79A7` `#E69F00` `#56B4E9` `#F0E442` `#333333`
- `okabe_ito_7`：去纯黑 7 色版（纯黑留给文字与误差棒）
- `tol_bright`：`#4477AA` `#EE6677` `#228833` `#CCBB44` `#66CCEE` `#AA3377` `#BBBBBB`（IEEE 理工曲线首选）
- `tol_muted`：`#332288` `#88CCEE` `#44AA99` `#117733` `#999933` `#DDCC77` `#CC6677` `#882255` `#AA4499`（最多 9 组山脊/面积图）
- `tol_high_contrast`：`#004488` `#DDAA33` `#BB5566` `#000000`（黑白复印与全色盲双通过）

### 2.2 顶刊经典分类板（`categorical_journal` · 7 套）
- `npg`（Nature 风格 8 色）：`#3C5488` `#E64B35` `#00A087` `#4DBBD5` `#F39B7F` `#8491B4` `#91D1C2` `#7E6148`
- `aaas`（Science 风格 8 色）：`#3B4992` `#EE0000` `#008B45` `#631879` `#008280` `#BB0021` `#5F559B` `#A20056`
- `lancet`（Lancet 医学 8 色）：`#00468B` `#ED0000` `#42B540` `#0099B4` `#925E9F` `#FDAF91` `#AD002A` `#ADB6B6`
- `nejm`（NEJM 队列 8 色）：`#BC3C29` `#0072B5` `#E18727` `#20854E` `#7876B1` `#6F99AD` `#FFDC91` `#EE4C97`
- `jama`（JAMA 沉稳灰调 7 色）：`#374E55` `#DF8F44` `#00A1D5` `#B24745` `#79AF97` `#6A6599` `#80796B`
- `ibm_carbon`（IBM Carbon 8 色）：`#6929C4` `#1192E8` `#005D5D` `#9F1853` `#FA4D56` `#570408` `#198038` `#002D9C`
- `tableau10`（Tableau 10 色）：探索性多类别对比（色盲区分度偏弱，正式投稿务必叠加点型/标签）

### 2.3 Werden 原创稳重与鲜明双基调分类板（`categorical_vivid` · 6 套）
- `werden_editorial`（蔚蓝赤陶主色 · 6 色）：`#2868B7` `#C85A32` `#2E8B57` `#7A5195` `#D99B26` `#4A6B82`
- `werden_coral_teal`（青碧珊瑚鲜明板 · 7 色）：`#1F7A8C` `#E06D53` `#2A9D8F` `#5C6BC0` `#E9B44C` `#8E5572` `#4F6D7A`
- `werden_sage_ochre`（松石暖赭稳重板 · 7 色）：`#4A6F5D` `#C47D4E` `#486B8A` `#9E5852` `#8C8A4B` `#76608A` `#7A8288`
- `werden_rose_slate`（岩蓝灰玫莫兰迪板 · 7 色）：`#7B84A8` `#D17A82` `#6C9A96` `#C89B7B` `#9A7AA0` `#8DA47E` `#A5A9B4`
- `werden_ocean_mist`（深海雾青冷调板 · 7 色）：`#1B4965` `#5FA8D3` `#3D9970` `#E07A5F` `#62B6CB` `#6C757D` `#BEE9E8`
- `werden_plum_amber`（梅紫琥珀高辨识板 · 7 色）：`#5B3E85` `#D9822B` `#1F8A70` `#C44569` `#3867D6` `#8896AB` `#F0B429`

> **动态基调微调**：任意分类板均可通过 `wp.get_palette("npg", tone="restrained")`（OKLab 色度 ×0.72 降噪沉稳化）或 `tone="vivid"`（OKLab 色度 ×1.22 鲜明化）无损切换视觉张力。

### 2.4 感知均匀连续色阶（`sequential` · 8 套，已自动注册为 Matplotlib Colormap）
- `viridis`、`cividis`（红绿色盲最优）、`batlow`（科学彩虹替代首选）、`lipari`（柔和冷暖）、`cubehelix`（黑白打印 $L^*$ 0→100 严格线性）、`cmasher_ocean`（深海冷调）、`cmasher_ember`（热辐射暖调）、`werden_rose_seq`（三维渐变柱与 SHAP 高低值专属灰紫→暖玫色阶）。

### 2.5 零点对称发散与周期色阶（`diverging` · 6 套，已自动注册为 Matplotlib Colormap）
- `crameri_vik`（蓝↔暖灰↔古铜红，大面积热图首选）、`brewer_brbg`（棕↔白↔青，色盲最稳）、`brewer_rdbu`（经典蓝白红）、`coolwarm`（蓝灰红）、`werden_slate_rose`（岩蓝↔暖白↔灰玫，小提琴+Pearson 组合与浮雕热图专属）、`crameri_romao`（首尾同色闭合周期环，专用于相位角与 24h 方向场）。

---

## 3. 内置 10 套期刊物理尺寸与字号规范（`wp.use_journal_theme(id)`）

| 主题 ID | 期刊 / 场景 | 单栏宽 (mm) | 1.5 栏宽 (mm) | 双栏全宽 (mm) | 字体族 | 基准字号 / 最小字号 (pt) | 默认 DPI |
|---|---|---|---|---|---|---|---|
| `nature` | Nature 系列 | `89.0` | `120.0` | `183.0` | Sans-serif (Arial/DejaVu) | `7.5` / `5.5` | 600 |
| `science` | Science / AAAS | `57.0` | `121.0` | `184.0` | Sans-serif (Helvetica) | `7.5` / `6.0` | 600 |
| `cell` | Cell Press | `85.0` | `114.0` | `174.0` | Sans-serif (Arial) | `8.0` / `6.0` | 600 |
| `ieee` | IEEE Transactions | `88.9` | `135.0` | `181.8` | Serif (Times/DejaVu Serif) | `8.0` / `6.5` | 600 |
| `pnas` | PNAS | `87.0` | `114.0` | `178.0` | Sans-serif | `8.0` / `6.0` | 600 |
| `acs` | ACS Publications | `82.5` | `127.0` | `177.8` | Sans-serif | `8.0` / `6.0` | 600 |
| `lancet` | The Lancet | `85.0` | `125.0` | `175.0` | Sans-serif | `8.0` / `6.5` | 600 |
| `neurips` | NeurIPS / ICML | `67.5` | `105.0` | `139.7` | Serif | `8.0` / `6.5` | 600 |
| `cngb_zh` | 中文核心期刊 (GB/T) | `80.0` | `120.0` | `165.0` | 微软雅黑 / 黑体 / Noto CJK | `8.5` / `7.0` | 600 |
| `dark_editorial` | 学术深色汇报 PPT | `140.0` | `180.0` | `240.0` | Sans-serif | `9.5` / `7.5` | 300 |
