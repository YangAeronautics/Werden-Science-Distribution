---
name: concept-illustration
description: 为非数据概念封面、科普插图或解释性信息图整理视觉简报，并核验误读与来源；定量图和论文方法框图交给 werden-plotting。
---

# 概念插图，不是数据证据

1. 确认受众与一句要传达的概念。若任何图形的相对大小、连线或布局要表达测量值或统计结果，转交 `werden-plotting` 的 `quantitative_py`；不要以生图模型仿造显微照片或实测曲线。
2. 方法图可直接搭分层 SVG 或用 Tavotto 拼装，不要求先生成位图。需要灵感时可调 `werden_figure_list({ venues: ["CVPR"], domains: ["Computer Vision"], kind: "figure", hasImage: true, allTopics: true })`；刊会名不确定时用 `venueQuery` 模糊查，`hasImage: false` 查无切图条目。只借构图，不复刻原图。若选择生图，单一隐喻/封面/复杂机理架构图按[概念插图简报](references/generate-image/guide.md)列主题、必要元素、禁止的误导细节、比例、背景、留白、署名与素材授权；可用 `werden_figure_list` 与 `werden_material_image_resolve` 检索同领域素材切图作为构图参考，调 `werden_figure_generate_concept` 生成纯白底概念底稿（慢车道先交研究者确认底稿），再按需调 `werden_figure_vectorize_svg` 拆解为 Tavotto 友好分层 SVG（可编辑 `<text>`、零内嵌位图）并移交 `werden_tavotto_open` 精修。多步科普按[信息图结构](references/infographics/guide.md)分块写读序、标题、解释与来源；排字与说明单独保留，可校订而非烘进图片。 `userConfirmed` 仅记录明确确认；`visualComparisonVerified` 为假时不得宣称对照通过。
3. 交付图前逐项核对科学关系、方向、标签、版权与隐喻边界；配替代文字，标明“概念示意，非实测”。生图或拆解服务不可用时只交 brief 与待核表，不声称已生成/检查。
