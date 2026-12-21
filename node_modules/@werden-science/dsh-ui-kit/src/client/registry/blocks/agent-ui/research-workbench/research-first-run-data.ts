/**
 * Data contracts and default catalogs for the unified 4-stage Werden-Science
 * first-run onboarding modal (`block-research-first-run-flow`).
 */

export type OnboardingStageId = "showcase" | "setup" | "profile" | "topic"
export type FirstRunVisualVariant = "obsidian-glass" | "obsidian-solid" | "obsidian-framed"

export interface ShowcaseClip {
  readonly id: string
  readonly code: string
  readonly title: string
  readonly caption: string
  readonly tag: string
  /** Optional real GIF / WebM / MP4 media URL; falls back to schematic preview when omitted. */
  readonly mediaUrl?: string
  readonly posterUrl?: string
  readonly accentKind: "canvas" | "agents" | "literature" | "materials" | "ideation" | "delivery" | "ecosystem"
}

export interface ShowcaseSlide {
  readonly id: string
  readonly railLabel: string
  readonly title: string
  readonly subtitle: string
  readonly clips: readonly ShowcaseClip[]
}

export type SetupTier = "account" | "required" | "optional"
export type SetupItemStatus = "pending" | "ready" | "degraded" | "downloading" | "skipped" | "error"

export interface SetupStrategyOption {
  readonly id: string
  readonly title: string
  readonly summary: string
  readonly badge?: string
  readonly requiresKey?: boolean
  readonly keyLabel?: string
  readonly keyPlaceholder?: string
  readonly supportsBackgroundInstall?: boolean
  readonly installLabel?: string
  readonly installSizeHint?: string
}

export interface SetupItemSpec {
  readonly id: string
  readonly tier: SetupTier
  readonly railLabel: string
  readonly title: string
  readonly summary: string
  readonly mediaCaption: string
  readonly mediaCode?: string
  readonly mediaUrl?: string
  readonly posterUrl?: string
  readonly kind: "account" | "model" | "strategy" | "tool"
  readonly options?: readonly SetupStrategyOption[]
  readonly pathLabel?: string
  readonly pathPlaceholder?: string
  readonly supportsBackgroundInstall?: boolean
  readonly installLabel?: string
  readonly installSizeHint?: string
}

export function resolveOnboardingMedia(
  mediaBaseUrl: string | undefined,
  code: string | undefined,
  explicitMediaUrl?: string,
  explicitPosterUrl?: string,
): { mediaUrl?: string; posterUrl?: string } {
  const base = mediaBaseUrl ? mediaBaseUrl.replace(/\/+$/, "") : ""
  const mediaUrl = explicitMediaUrl ?? (base && code ? `${base}/${code}.gif` : undefined)
  const posterUrl = explicitPosterUrl ?? (base && code ? `${base}/${code}-poster.png` : undefined)
  return {
    ...(mediaUrl ? { mediaUrl } : {}),
    ...(posterUrl ? { posterUrl } : {}),
  }
}

export interface BackgroundSetupTask {
  readonly id: string
  readonly itemId: string
  readonly label: string
  readonly progress: number
  readonly status: "running" | "done" | "failed"
  readonly detail?: string
}

export interface FirstRunSourceRef {
  readonly id: string
  readonly label: string
  readonly ticket?: string
}

export interface FirstRunTopicDraft {
  readonly title: string
  readonly coreQuestion: string
  readonly goal: string
  readonly subject: string
  readonly folders: readonly string[]
  readonly sessions: readonly string[]
  readonly folderRefs?: readonly FirstRunSourceRef[]
  readonly sessionRefs?: readonly FirstRunSourceRef[]
}

export type InstitutionGatewayMode = "carsi" | "webvpn" | "ezproxy" | "oa"

export interface InstitutionSchoolOption {
  readonly schoolId: string
  readonly entryUrl: string
}

export interface InstitutionLoginPayload {
  readonly method: InstitutionGatewayMode
  readonly schoolId?: string
  readonly entryUrl?: string
}

export interface InstitutionActionResult {
  readonly ok: boolean
  readonly authenticated?: boolean
  readonly detail: string
  readonly fingerprint?: string
}

export interface ToolProbePayload {
  readonly path?: string
  readonly extra?: string
  readonly secret?: string
  readonly gateway?: InstitutionGatewayMode
  readonly schoolId?: string
  readonly collaborationMode?: "safe" | "readonly"
}

export interface ExternalAgentBusInfo {
  readonly running: boolean
  readonly endpoint: string
  readonly tokenPreview?: string
  readonly connectedPeer?: string
}

export const DEFAULT_SHOWCASE_SLIDES: readonly ShowcaseSlide[] = [
  {
    id: "visibility",
    railLabel: "01 可见可控画布",
    title: "把科研做成可视化画布，每一步看得见、控得住",
    subtitle: "告别纯聊天跑偏与过程黑盒——左看科学问题与产物演化、随时纠偏，右看多智能体实时协作时间轴。",
    clips: [
      {
        id: "g01",
        code: "G01",
        title: "问题演化画布 + Ghost 纠偏",
        caption: "6 种语义边连成问题 DAG，AI 提议以半透明 Ghost 浮现，一键采纳或底部沉浸坞发话纠偏。",
        tag: "问题画布",
        accentKind: "canvas",
      },
      {
        id: "g02",
        code: "G02",
        title: "右侧栏多智能体协作时间轴",
        caption: "多泳道分叉汇合轨迹 + 底部实时执行条逐秒计时，支持快照锁定回放与风险节点自动停顿。",
        tag: "打破黑盒",
        accentKind: "canvas",
      },
    ],
  },
  {
    id: "multi-agent",
    railLabel: "02 多智能体架构",
    title: "只和“小准”一人对话，驱动内外协同的科研专家团队",
    subtitle: "一方面极简省心，不再在三五个会话间来回横跳；另一方面内置 14 个专业/评委分身并可接入外部顶尖专业 Agent。",
    clips: [
      {
        id: "g03",
        code: "G03",
        title: "单点总控调度内置 14 分身",
        caption: "平时只面对小准总控一人，后台并发驱动文献、构想、实验、图表、写作与独立评委自动回执。",
        tag: "单点总控",
        accentKind: "agents",
      },
      {
        id: "g04",
        code: "G04",
        title: "统一委派接入外部顶尖专业 Agent",
        caption: "通过统一委派层联动 Claude Code、Codex 与 OpenMathOS 等外部专业智能体，带审批与脱敏日志。",
        tag: "外部专才",
        accentKind: "agents",
      },
    ],
  },
  {
    id: "literature",
    railLabel: "03 文献自动化引擎",
    title: "从“人找论文、手动管库”升级为全自动文献情报网",
    subtitle: "直连权威学术源梳理引文脉络、机构账号批量下载 PDF，鲸吞全域摸底、钓鱼精准排雷，句句直跳原文。",
    clips: [
      {
        id: "g06",
        code: "G06",
        title: "鲸吞建库 & 钓鱼查撞车 + 原文锚点",
        caption: "鲸吞画 MECE 分类树，钓鱼锁具体 RQ 排查撞车与空白，点击引文锚点直跳 PDF 原文高亮。",
        tag: "双模式调研",
        accentKind: "literature",
      },
      {
        id: "g07",
        code: "G07",
        title: "机构账号自动化批量下载 PDF",
        caption: "本人登录高校 CARSI / WebVPN 网关后，由智能体批量下载全文 PDF、附件与引用并自动入库。",
        tag: "自动下全文",
        accentKind: "literature",
      },
      {
        id: "g08",
        code: "G08",
        title: "引文脉络追踪 + AI 自动管库",
        caption: "按「引用了谁 / 被谁引用」理清领域演进脉络；自动去重、补元数据、打标签替代手动 Zotero。",
        tag: "AI 管库",
        accentKind: "literature",
      },
    ],
  },
  {
    id: "materials",
    railLabel: "04 三库素材赋能",
    title: "鲸吞数百篇论文拆成三库资产，一句话搜出想要的图和表",
    subtitle: "依托本地 DigUp 引擎自然语言跨模态检索，将图形、实验与语料资产横向反哺构想、实验、制图与写作。",
    clips: [
      {
        id: "g09",
        code: "G09",
        title: "DigUp 一句话自然语言搜图 / 表 / 论文",
        caption: "无需记住原词，输入一句自然语言即可在海量素材中精准召回目标图表、实验表与正文段落。",
        tag: "跨模态检索",
        accentKind: "materials",
      },
      {
        id: "g10a",
        code: "G10a",
        title: "赋能 Idea：无按钮扫图 + OCR 术语卡",
        caption: "四维扫图与滚轮缩放阅读，点击图面 OCR 虚线术语即弹解释卡，快速吃透前沿与空白。",
        tag: "赋能构想",
        accentKind: "materials",
      },
      {
        id: "g10b",
        code: "G10b",
        title: "赋能实验：跨论文对比表与方法配方",
        caption: "行内加入 Ours 按 5/6 项防误比硬门槛算差值，点数值格看原表截图与方法超参配方。",
        tag: "赋能实验",
        accentKind: "materials",
      },
      {
        id: "g10c",
        code: "G10c",
        title: "赋能图表：顶刊图型范式反哺制图",
        caption: "按 6×22 研究用途筛选顶刊构图，直接为 Figure Studio 提供视觉编码与概念底稿参考。",
        tag: "赋能图表",
        accentKind: "materials",
      },
      {
        id: "g10d",
        code: "G10d",
        title: "赋能写作：文本语料库按章召回",
        caption: "按章节与写作意图召回顶刊原句、译文与句段溯源，复刻地道学术语气与下结论范式。",
        tag: "赋能写作",
        accentKind: "materials",
      },
    ],
  },
  {
    id: "ideation",
    railLabel: "05 构想盲审与数学",
    title: "发散、盲审、对抗会话隔离，让真正的好构想杀出来",
    subtitle: "独立盲审评委查新熔断、保送黑马、Steel-man 对抗，把关键拍板权交给研究者本人。",
    clips: [
      {
        id: "g11",
        code: "G11",
        title: "构想双轨 + 独立评委 FINER 盲审与黑马保送",
        caption: "十透镜发散或成熟构想打磨 → 独立评委查新熔断与黑马保送 → 人类签字拍板并锁验证标准。",
        tag: "盲审对抗",
        accentKind: "ideation",
      },
      {
        id: "g12",
        code: "G12",
        title: "数学多分支推演 + 独立审稿与形式化核验",
        caption: "多探索者共享白板推演、审稿人两轮淘汰，输出带公式证明卡并区分 Lean 4 核验层级。",
        tag: "数学推演",
        accentKind: "ideation",
      },
    ],
  },
  {
    id: "delivery",
    railLabel: "06 实验·制图·手稿",
    title: "真跑实验、画出版级矢量图、写句句有据的论文",
    subtitle: "本地/远程 GPU 托管运行、58 套模板与素材库引导画分层矢量图、手稿论断与上游证据实时互锁。",
    clips: [
      {
        id: "g13",
        code: "G13",
        title: "托管算力实验运行（Local / SSH GPU）",
        caption: "锁定事前方案，一键托管本地或远程 Linux GPU 运行并看实时日志、统计检验与独立审计。",
        tag: "托管实验",
        accentKind: "delivery",
      },
      {
        id: "g14",
        code: "G14",
        title: "Figure Studio 快慢双车道 + 分层 SVG + Tavotto",
        caption: "58 模板/15 顶刊版式直出统计图；参考素材生概念底稿并拆解分层 SVG 进 Tavotto 精修。",
        tag: "出版级制图",
        accentKind: "delivery",
      },
      {
        id: "g15",
        code: "G15",
        title: "手稿 Storyboard 派图 + 证据核验 + Rebuttal",
        caption: "一键派生下游图节点、实时扫描过强断言与陈旧证据，审稿意见可一键反向派补实验。",
        tag: "有据成稿",
        accentKind: "delivery",
      },
    ],
  },
  {
    id: "ecosystem",
    railLabel: "07 开源共生生态",
    title: "坚定开源路线，与各路同仁一道探索 AI 时代科研之路",
    subtitle: "原生构建于 DeepSeek Harness 插件体系，一切皆插件、自由装配垂直学科分身，期待在开源社区共建共享。",
    clips: [
      {
        id: "g17",
        code: "G17",
        title: "原生基于 DeepSeek Harness 插件体系",
        caption: "不造封闭黑盒：一键安装、左下角零污染切入/退回、24 个标准 Cordis 子模块独立启停。",
        tag: "DSH 原生",
        accentKind: "ecosystem",
      },
      {
        id: "g05",
        code: "G05",
        title: "一切皆插件 + 团队能力图自由装配",
        caption: "任意垂直学科（生物/材料/物理等）均可封装插件、接 MCP、配 Skill、定制专属分身。",
        tag: "自由装配",
        accentKind: "ecosystem",
      },
      {
        id: "g16",
        code: "G16",
        title: "开源共建 PR & 科研智能体市场",
        caption: "向社区共享或一键下载别人配好的学科分身设定与插件包，共同探索 AI 时代科研新范式。",
        tag: "开源共创",
        accentKind: "ecosystem",
      },
    ],
  },
]

export const DEFAULT_SETUP_ITEMS: readonly SetupItemSpec[] = [
  {
    id: "account",
    tier: "account",
    railLabel: "账号登录",
    title: "登录 Werden 云账号",
    summary: "登录后即解锁云端多模型路由与透明计费；如已有 DSH 自有模型也可直接跳过。",
    mediaCaption: "",
    kind: "account",
  },
  {
    id: "model",
    tier: "required",
    railLabel: "对话模型",
    title: "选择默认科研对话模型",
    summary: "确保小准总控、画像助手与课题整理开箱可用。默认沿用 DSH 配置，也可以在此更换。",
    mediaCaption: "选定默认模型后，小准总控、画像助手与专业分身立即连通",
    mediaCode: "G03",
    kind: "model",
  },
  {
    id: "parse",
    tier: "required",
    railLabel: "文献解析",
    title: "选择默认 PDF 文献解析方式",
    summary: "MinerU 可自动切出论文图表、公式与表格支撑素材库；本机纯文本模式无需密钥，后续随时可在设置中切换。",
    mediaCaption: "精准解析可保留图表与多级表头锚点，纯文本模式仅提取正文与页码",
    mediaCode: "G06",
    kind: "strategy",
    options: [
      {
        id: "mineru-cloud",
        title: "启用 MinerU 精准解析",
        summary: "保留版面坐标、自动裁切图表与还原多级表头，完整解锁图形库与实验库。",
        badge: "推荐",
        requiresKey: true,
        keyLabel: "MinerU API Token（留空可先继续，后续在设置补填）",
        keyPlaceholder: "粘贴 MinerU Token（仅保存在本机）",
      },
      {
        id: "local-text",
        title: "先用本机纯文本解析",
        summary: "无需密钥、不依赖外部解析服务，仅提取正文文字与页码，后续随时可升级。",
        badge: "免配置",
      },
    ],
  },
  {
    id: "retrieval",
    tier: "required",
    railLabel: "本地检索",
    title: "配置 DigUp 自然语言跨模态检索",
    summary: "下载本地语义权重后，可用一句自然语言同时搜出海量论文里的目标图表与段落；下载在后台静默进行。",
    mediaCaption: "输入一句自然语言，同时召回对应论文正文段落与误差曲线图",
    mediaCode: "G09",
    kind: "strategy",
    options: [
      {
        id: "digup-multimodal",
        title: "自然语言图文跨模态检索",
        summary: "本地离线双包（约 865 MB），后台静默下载，可在设置页随时查看进度。",
        badge: "推荐",
        supportsBackgroundInstall: true,
        installLabel: "后台下载双包并继续",
        installSizeHint: "约 865 MB · 断点续传",
      },
      {
        id: "digup-text",
        title: "仅自然语言搜正文",
        summary: "仅需文本包（约 310 MB），体积更轻，同样支持后台下载。",
        supportsBackgroundInstall: true,
        installLabel: "后台下载文本包并继续",
        installSizeHint: "约 310 MB",
      },
      {
        id: "keyword-only",
        title: "暂用关键词精确检索",
        summary: "无需下载模型包，即刻可用；后续可随时在设置页补下语义包。",
        badge: "零下载",
      },
    ],
  },
  {
    id: "vision",
    tier: "optional",
    railLabel: "视觉精读",
    title: "视觉精读模型（读图与术语解读）",
    summary: "用于图形库自动解读、同篇论文跨图对话与划词补库；当前对话模型不支持看图时自动回退到此视觉模型。",
    mediaCaption: "结合图注与正文直接解答论文图表中的曲线收敛与术语细节",
    mediaCode: "G10a",
    kind: "tool",
    pathLabel: "兼容视觉服务地址（留空则沿用全局模型）",
    pathPlaceholder: "https://api.example.com/v1",
  },
  {
    id: "scansci",
    tier: "optional",
    railLabel: "机构全文下载",
    title: "ScanSci · 高校/机构账号自动下 PDF",
    summary: "通过 CARSI、WebVPN 或 EZProxy 授权获取论文全文并批量入库；机构登录仅由你在浏览器本人完成。",
    mediaCaption: "本人完成机构登录后，自动按 DOI 列表批量拉取 PDF 并入库",
    mediaCode: "G07",
    kind: "tool",
    pathLabel: "机构网关或联系邮箱（可选）",
    pathPlaceholder: "name@university.edu",
  },
  {
    id: "pdf-ocr",
    tier: "optional",
    railLabel: "裁图与 OCR",
    title: "PyMuPDF & PaddleOCR · 图表裁切与图内识字",
    summary: "按版面坐标裁出高清论文图表，并识别坐标轴、图例与表头文字用于术语下划线高亮。",
    mediaCaption: "自动按版面坐标裁切论文图表，并识别坐标轴与图例术语",
    mediaCode: "G10b",
    kind: "tool",
    pathLabel: "Python 解释器路径（留空自动探测）",
    pathPlaceholder: "python 或 D:/miniconda3/python.exe",
    supportsBackgroundInstall: true,
    installLabel: "后台校验并安装依赖",
    installSizeHint: "后台执行 · 进度同步设置页",
  },
  {
    id: "figure-studio",
    tier: "optional",
    railLabel: "绘图与 Tavotto",
    title: "Werden Plot & Tavotto · 出版级矢量制图",
    summary: "58 套模板按顶刊毫米规范出矢量图，并在右侧栏拉起 Tavotto 拖拽精修图例与版式。",
    mediaCaption: "从实验结果表按顶刊模板出矢量图，并在右侧栏微调图例与版式",
    mediaCode: "G14",
    kind: "tool",
    pathLabel: "Tavotto 可执行路径（留空可后台托管安装）",
    pathPlaceholder: "自动探测或后台托管安装",
    supportsBackgroundInstall: true,
    installLabel: "后台部署 Tavotto 并继续",
    installSizeHint: "约 180 MB · 进度同步设置页",
  },
  {
    id: "compute-ssh",
    tier: "optional",
    railLabel: "远程 GPU 算力",
    title: "SSH Compute · 远程 Linux GPU 托管跑实验",
    summary: "连接实验室 GPU 服务器（SSH + tmux 托管），让实验分身异步跑长训练并实时回传日志与指纹。",
    mediaCaption: "连接实验室远程 GPU 节点托管运行实验并实时回传日志与指标",
    mediaCode: "G13",
    kind: "tool",
    pathLabel: "默认 SSH 主机别名（~/.ssh/config 中的 Host，可选）",
    pathPlaceholder: "lab-gpu",
  },
  {
    id: "domain-tools",
    tier: "optional",
    railLabel: "专业领域工具",
    title: "专业领域工具挂载（Lean 4 与垂直学科运行时）",
    summary: "挂载确定性科学验证内核与领域运行时：符号精确计算（calc）已内置，Lean 4 / Lake 支持按需后台安装；生信、CFD 等垂直学科插件可独立启停。",
    mediaCaption: "挂载 Lean 4 形式化核验内核与垂直学科工具，受 P7 确定性证据红线约束",
    mediaCode: "G04",
    kind: "tool",
    pathLabel: "Lean 4 可执行路径（留空自动探测）",
    pathPlaceholder: "自动探测 ~/.elan/bin/lean 或 PATH",
    supportsBackgroundInstall: true,
    installLabel: "后台安装 Lean 4 (Elan)",
    installSizeHint: "按需后台安装 · 进度同步设置页",
  },
  {
    id: "external-agents",
    tier: "optional",
    railLabel: "外部 Agent 接入",
    title: "外部 Agent 协作接入（MCP 本地通信总线）",
    summary: "已有 Claude Code、Codex、OpenCode、Cursor 或 OpenMathOS？无需另配密钥，通过本地 MCP 通信总线与小准互通任务并实时投影至右侧时间轴。",
    mediaCaption: "通过本地 MCP 通信总线与外部强力 Agent 双向协作并投影至时间轴",
    mediaCode: "G05",
    kind: "tool",
  },
]
