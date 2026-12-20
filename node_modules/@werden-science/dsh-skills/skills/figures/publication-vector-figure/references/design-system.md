# Print-first design system

先定论文中的实际宽度，再排内容。模板的 660 px 是 CSS 物理版心，不是要上传的位图分辨率。1 in = 96 CSS px = 72 pt；300 DPI 只改变预览像素数，不扩大字号或修复拥挤。

## 版心和预算

以下是本工作流的预设，最终以稿件模板实际可用空间为准。宽度乘 96，不要把非整数宽强行向下取整。高度是本技能的默认排版预算。

| `--venue` | 宽度 | CSS px | 高度上限 |
|---|---:|---:|---:|
| `cvpr-double` | 6.875 in | 660 | 4.5 in |
| `cvpr-single` | 3.25 in | 312 | 4.5 in |
| `icml-double` | 6.75 in | 648 | 4.5 in |
| `neurips` | 5.5 in | 528 | 4.5 in |
| `nature-double` | 7.205 in / 183 mm | 691.68 | 4.6 in |
| `nature-single` | 3.504 in / 89 mm | 336.384 | 4.6 in |

**固定不动**：单一 `.figure-root`、`box-sizing:border-box`、纸宽 `100%`、自然高度、正文和间距下限。脚本设定 body 宽度和 `@page`，不要再加打印缩放。给每个可疑元素唯一 `id`，便于回执直接定位。

**按宽度重排**：`列宽 = (版心 − 总列间距) / 列数`。默认对照图 `(660−8)/2=326`，三联图 `(660−12)/3=216`，三联图内宽 `216−2×(8+1)=198`。更换版心时先扣除边框、内边距、间距，再改 SVG 的 `width`、`viewBox` 和坐标；不要仅缩 `width` 让字一起变小。中等宽度重算轨道和回路中心；单栏把对照改为上下两行，四节点改为 2×2 并重画回路。三联图过高就拆成独立子图，不缩字硬塞。

## 可复制令牌

```css
:root {
  --rose:#FFF9F7; --blush:#F2C9BE; --red:#881337;
  --blue:#F4F8FD; --sky:#C1D7EE; --ink:#1E3A5F;
  --mint:#F2FAF7; --leaf:#A7DFCA; --teal:#0F766E;
  --amber:#FFFBEB; --gold:#FCD34D; --rust:#B45309;
  --code:#1E293B; --paper:#FFFFFF; --line:#456D98;
  --gap:6px; --pad:8px; --radius:6px;
  --micro:9.8px; --body:10.5px; --title:11.5px; --header:13.5px;
}
* { box-sizing:border-box }
body { margin:0; color:var(--ink); font:var(--body)/15px Arial,sans-serif;
       font-variant-numeric:tabular-nums; print-color-adjust:exact }
.figure-root { display:grid; width:100%; gap:var(--gap) }
.card { min-width:0; padding:var(--pad); border:1px solid var(--sky);
        border-radius:var(--radius); background:var(--paper) }
.variable { font-style:italic }
.digits { font-style:normal; font-variant-numeric:tabular-nums slashed-zero }
```

每组三色依次是底、边、字。玫瑰色表示反例，蓝色表示流程或参照，薄荷色表示通过，琥珀色只表示限制/退出；同一图优先一主一辅。颜色必须配合实虚线、轮廓或文字，不能只靠红绿。主路径 1.5–2 px，辅助线 1 px，图标继承 `currentColor`；外板间 6–8 px，卡内 5–9 px，标题与正文间 3–4 px。

| 层级 | CSS 字号 | 实印字号 | 行高 |
|---|---:|---:|---:|
| 微标签、刻度、代码 | ≥ 9.6 px | ≥ 7.2 pt | 13–15 px |
| 正文 | 10–11 px | 7.5–8.25 pt | 15–16 px |
| 卡片标题 | 11.5–12.5 px | 8.625–9.375 pt | 16–18 px |
| 面板标题 | 13–14 px | 9.75–10.5 pt | 18–20 px |

只斜体排变量，`<i class="variable">x</i><span class="digits">01</span>`；数字、单位与运算符正体，确保 `0`/`1` 不像 `o`/`l`。避免浏览器自动缩小的上下标。SVG 中每个 `text` 也受 **7.0 pt 实印硬下限**约束。标题一行，卡片一句；超长优先把解释移到图注。

## 六个局部组件：在模板内按选择器替换

1. **Cinema filmstrip**（对照图 `.film`）：暗底留上下 7 px、左右 10 px；两侧 `::before` / `::after` 各宽 3 px，用 `repeating-linear-gradient(white 0 3px,transparent 3px 8px)` 做齿孔。把示意 SVG 换成三等列 `grid-template-columns:repeat(3,minmax(0,1fr))`，间隔 3 px，`img{display:block;width:100%;height:57px;object-fit:contain}`。原图先以相同矩形裁切，帧号与时间点来自记录。禁止拉伸或逐帧自动取景。
2. **Code diff pill**（`.code`）：深底、圆角 5 px、等宽 10–10.5 px / 17 px；用 `−` 加浅玫瑰色标删除，`+` 加浅薄荷色标新增，保留语义符号。每行独立 `div`，短卡最多 16 个等宽字符；先转义 `<`、`>`、`&`。构造对照写明来源，不暗示已经修复。
3. **局部标尺 / 十字探针**（`#contrast .split svg`）：同一坐标系 `x = left + (value−min)/(max−min) × innerWidth`；标带的两端也用此式。背景画容差带，主次刻度高 10/6 px；十字用 `M-6 0H6M0 -6V6` 平移到实测点，标出倍率和原单位。若 `max=min` 则标单点，不捏造范围。
4. **断轴面积曲线**（`#budget`）：按调用序号排序去重，逐项累加并对账。只有上限远高于观测值且省略区间无数据时才断轴，画两道斜线，标明断口两端、上限和单位；观测线与面积不得穿越断口。面积回到零基线，终点与累计总数相等；否则用连续轴。
5. **分项堆叠条 + 延迟胶囊**（`#cost`）：所有组共用零点和同一个最大总量 `M`；可用宽 196 px，首段 `round(196×prompt/M)`，次段 `round(196×total/M)−首段`，中缝 1 px。核对 `total=prompt+completion`；`M=0` 时标零不作除法。延迟标统计量、单位及样本量，均值用同组有效调用总时长除以调用数，缺失不当零。
6. **逐格核验 waffle**（`#checks`）：一格一条记录，格宽 12 px、步长 17 px，第 `i` 格左上角为 `(1+17×(i mod 列数), 1+17×floor(i/列数))`，从零编号。实心和空心分别表示通过、未决；失败另配叉号及图例。格数等于分母，旁列 `通过数 / 分母`，不能把子集重复相加；过多改写精确计数，不用一格冒充多条。

## 交付前逐条排除

- 不用荧光色、彩虹渐变、裸 emoji、外链图标、装饰性阴影或滤镜；不把整板栅格化。
- 不用绝对定位堆正文、`overflow:hidden` 隐错、负边距、整页 `transform:scale()` 或修改验收阈值求通过。箭头单独占轨道，文字放真实 DOM 或 SVG `text`，不用伪元素装文字。
- 不把未知值填成零，不把示意数当测量值，不截断柱图零点，不删异常点，不用不同分母暗示收益。
- 不复用旧回执；换数据、文案、字体、栏宽或图片都重新打印，并对照原始记录和最终 PNG。
