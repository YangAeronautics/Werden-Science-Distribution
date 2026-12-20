import { basename } from 'node:path'
import { defineTool, ToolArgsError, type ToolRunContext } from '@deepseek-ai/dsh-tools'
import {
  JOURNAL_LAYOUT_PRESETS,
  JOURNAL_SPECS,
  OPEN_SOURCE_PLOT_REPOS,
  PLOT_PALETTES,
  PLOT_TEMPLATES,
  type JournalThemeId,
} from './plot-catalog.ts'
import {
  PLOT_RHETORICAL_ROLES,
  getFigurePlottingCatalog,
} from './plotting-catalog.ts'
import { turnProvenance } from '@werden-science/dsh-agents'
import type { FigureVectorizeEffort } from './svg-vectorizer.ts'
import {
  FIGURE_RENDER_MODES,
  FIGURE_SOURCE_KINDS,
  type FigurePanelSpec,
  type FigureRenderMode,
  type FigureSourceKind,
  type WerdenFigureStudioService,
} from './index.ts'

export function createFigureStudioTools(
  studio: WerdenFigureStudioService,
  objectProvenance?: (exec: ToolRunContext) => ReturnType<typeof turnProvenance> | undefined,
) {
  const statusTool = defineTool({
    name: 'werden_tavotto_status',
    description: '检查本机 Tavotto 科研绘图排版引擎的安装状态、版本、当前运行地址与挂载图目录。',
    parameters: {},
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          state: { type: 'string', required: true },
          installed: { type: 'boolean', required: true },
          version: { type: 'string', required: true },
          embedUrl: { type: 'string', required: true },
          figuresDir: { type: 'string', required: true },
          degraded: { type: 'boolean', required: true },
          reason: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [
        {
          type: 'text',
          text: value.installed
            ? `Tavotto ${value.version || '(未知版本)'} 当前状态：${value.state}${value.embedUrl ? `，地址：${value.embedUrl}` : ''}${value.figuresDir ? `，图目录：${value.figuresDir}` : ''}。`
            : `Tavotto 尚未就绪（降级）：${value.reason}`,
        },
      ],
      presentationMeta: (_args, value) => ({
        werdenCard: 'domain-summary',
        domain: 'figure-studio',
        title: 'Tavotto 绘图排版引擎状态',
        state: value.state,
        installed: value.installed,
        version: value.version,
        deliverable: false,
        degraded: value.degraded,
        degradedReason: value.reason,
        reason: value.reason,
      }),
    },
    async execute(_args, exec) {
      exec.signal.throwIfAborted()
      const snap = await studio.status(exec.signal)
      return {
        state: snap.state,
        installed: snap.installed,
        version: snap.version ?? '',
        embedUrl: snap.embedUrl ?? '',
        figuresDir: snap.figuresDir ?? '',
        degraded: snap.degraded,
        reason: snap.reason,
      }
    },
  })

  const openTool = defineTool({
    name: 'werden_tavotto_open',
    description:
      '启动或切换本机 Tavotto 科研绘图排版 Sidecar 到指定图表对象（objects/<objectId>/draft）或课题目录，并返回右侧栏直达交付卡片。',
    parameters: {
      objectId: { type: 'string', description: '推荐：目标 kind="figure" 图表对象 UUID；传入后直接挂载 objects/<objectId>/draft。' },
      topicId: { type: 'string', description: '可选：课题 ID 或 slug（当未传 objectId 时定位该课题最新图表对象）。' },
      nodeId: { type: 'string', description: '可选：画布图表节点 ID。' },
      openStem: { type: 'string', description: '可选：启动后聚焦的脚本/图文件名（不含后缀）。' },
      restart: { type: 'boolean', description: '是否强制重启 Tavotto 进程。' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          state: { type: 'string', required: true },
          embedUrl: { type: 'string', required: true },
          figuresDir: { type: 'string', required: true },
          objectId: { type: 'string', required: true },
          address: { type: 'string', required: true },
          degraded: { type: 'boolean', required: true },
          reason: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [
        {
          type: 'text',
          text: value.degraded
            ? `未能启动 Tavotto（降级）：${value.reason}`
            : `Tavotto 已就绪并挂载到 ${value.figuresDir}。可在右侧详情栏打开图表详情（${value.address}）直接精修与导出。`,
        },
      ],
      presentationMeta: (_args, value) => ({
        kind: value.objectId ? 'figure' : 'tavotto',
        title: value.objectId ? '科研图表精修（Tavotto）' : 'Tavotto 科研绘图排版',
        summary: value.degraded ? value.reason || 'Tavotto 启动失败' : `已挂载：${value.figuresDir}`,
        deliverable: !value.degraded,
        ...(value.degraded
          ? {}
          : {
              address: value.address,
              deliverableKind: value.objectId ? 'figure' : 'file',
              version: null,
              verifiedCount: 0,
            }),
        state: value.state,
        objectId: value.objectId,
        degraded: value.degraded,
        degradedReason: value.reason,
        reason: value.reason,
      }),
    },
    async execute({ objectId, topicId, nodeId, openStem, restart }, exec) {
      exec.signal.throwIfAborted()
      const fallbackAddress = objectId?.trim()
        ? `werden:figure/${encodeURIComponent(objectId.trim())}`
        : openStem
          ? `werden:tavotto/${encodeURIComponent(openStem)}`
          : 'werden:tavotto/workspace'
      try {
        const snap = await studio.start({
          ...(objectId ? { objectId } : {}),
          ...(topicId ? { topicId } : {}),
          ...(nodeId ? { nodeId } : {}),
          ...(openStem ? { openStem } : {}),
          ...(restart === true ? { restart: true } : {}),
          signal: exec.signal,
        })
        return {
          state: snap.state,
          embedUrl: snap.embedUrl ?? '',
          figuresDir: snap.figuresDir ?? '',
          objectId: snap.objectId ?? '',
          address: snap.address,
          degraded: snap.degraded,
          reason: snap.reason,
        }
      } catch (error) {
        if (exec.signal.aborted) throw error
        const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : ''
        if (code === 'INVALID_OBJECT_ID' || code === 'OBJECT_KIND_MISMATCH' || code === 'OBJECT_NOT_FOUND') {
          throw error
        }
        const reason = error instanceof Error ? error.message : String(error)
        return {
          state: 'degraded',
          embedUrl: '',
          figuresDir: studio.resolveFiguresDir(topicId, objectId),
          objectId: objectId?.trim() ?? '',
          address: fallbackAddress,
          degraded: true,
          reason,
        }
      }
    },
  })

  const catalogTool = defineTool({
    name: 'werden_plot_catalog',
    description:
      '检索 Werden 只读科研绘图能力库：8 套修辞角色、58 套通用原子与复合图型模板、32 套 OKLab/CVD 调色板、15 套期刊版式预设及开源绘图库。',
    parameters: {
      query: { type: 'string', description: '关键词（如 prior-vs-ours、raincloud、volcano、cfd、heatmap、nature、batlow、3d）。' },
      category: { type: 'string', description: '可选：按开源生态分类筛选。' },
      section: {
        type: 'string',
        enum: ['all', 'roles', 'templates', 'palettes', 'journals', 'repos'],
        description: '可选：仅返回指定分区的条目以减少上下文占用，默认 all。',
      },
      limit: { type: 'number', description: '可选：每个分区返回的最大条目数（1–100）。' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          rhetoricalRoleCount: { type: 'number', required: true },
          templateCount: { type: 'number', required: true },
          paletteCount: { type: 'number', required: true },
          journalLayoutCount: { type: 'number', required: true },
          repoCount: { type: 'number', required: true },
          rhetoricalRoles: { type: 'array', required: true, items: { type: 'string' } },
          templates: { type: 'array', required: true, items: { type: 'string' } },
          palettes: { type: 'array', required: true, items: { type: 'string' } },
          journalLayouts: { type: 'array', required: true, items: { type: 'string' } },
          repos: { type: 'array', required: true, items: { type: 'string' } },
          degraded: { type: 'boolean', required: true },
          reason: { type: 'string', required: true },
        },
      },
      render: (_args, value) => {
        const keyOf = (line: string, sep: string) => line.split(sep)[0]?.trim() || line
        const briefOf = (line: string, max = 64) => (line.length > max ? `${line.slice(0, max - 1)}…` : line)
        const formatTemplates = (rows: readonly string[]) => {
          if (rows.length === 0) return ''
          if (rows.length <= 8) return `模板：\n${rows.map(r => `- ${briefOf(r, 76)}`).join('\n')}`
          const groups = new Map<string, string[]>()
          for (const row of rows) {
            const id = keyOf(row, ':')
            const dot = id.indexOf('.')
            const group = dot > 0 ? id.slice(0, dot) : 'other'
            const leaf = dot > 0 ? id.slice(dot + 1) : id
            const list = groups.get(group) ?? []
            list.push(leaf)
            groups.set(group, list)
          }
          return `模板分组：${[...groups.entries()].map(([g, ids]) => `${g}(${ids.join(',')})`).join(' | ')}`
        }
        const formatIds = (label: string, rows: readonly string[], sep: string, cap: number) => {
          if (rows.length === 0) return ''
          if (rows.length <= 6) return `${label}：\n${rows.map(r => `- ${briefOf(r, 76)}`).join('\n')}`
          const shown = rows.slice(0, cap).map(r => keyOf(r, sep))
          const extra = rows.length > cap ? ` (+${rows.length - cap})` : ''
          return `${label}：${shown.join(', ')}${extra}`
        }
        return [
          {
            type: 'text',
            text: [
              `绘图库：修辞角色 ${value.rhetoricalRoleCount} | 模板 ${value.templateCount} | 调色板 ${value.paletteCount} | 期刊版式 ${value.journalLayoutCount} | 开源库 ${value.repoCount}（传 query/category/section 精筛）`,
              formatIds('修辞角色', value.rhetoricalRoles, ':', 8),
              formatTemplates(value.templates),
              formatIds('调色板', value.palettes, ':', 16),
              formatIds('期刊版式', value.journalLayouts, ':', 16),
              formatIds('开源库', value.repos, ' [', 10),
            ]
              .filter(Boolean)
              .join('\n'),
          },
        ]
      },
      presentationMeta: (_args, value) => ({
        werdenCard: 'domain-summary',
        domain: 'plotting-catalog',
        deliverable: false,
        title: 'Werden 科研绘图能力库检索结果',
        ...value,
      }),
    },
    async execute({ query, category, section, limit }, exec) {
      exec.signal.throwIfAborted()
      const q = query ?? ''
      const scope = section ?? 'all'
      const cap = typeof limit === 'number' && Number.isFinite(limit) && limit >= 1 ? Math.min(100, Math.floor(limit)) : undefined
      const clip = <T,>(items: readonly T[]) => (cap ? items.slice(0, cap) : items)
      const fullCatalog = studio.getFigurePlottingCatalog(q, category)
      const rhetoricalRoles = scope === 'all' || scope === 'roles' ? clip(fullCatalog.rhetoricalRoles) : []
      const templates = scope === 'all' || scope === 'templates' ? clip(fullCatalog.templates) : []
      const palettes = scope === 'all' || scope === 'palettes' ? clip(fullCatalog.palettes) : []
      const journalLayouts = scope === 'all' || scope === 'journals' ? clip(fullCatalog.journalLayouts) : []
      const repos = scope === 'all' || scope === 'repos' ? clip(fullCatalog.ecosystem) : []
      return {
        rhetoricalRoleCount: rhetoricalRoles.length,
        templateCount: templates.length,
        paletteCount: palettes.length,
        journalLayoutCount: journalLayouts.length,
        repoCount: repos.length,
        rhetoricalRoles: rhetoricalRoles.map(r => `${r.id}: ${r.nameZh} [${r.drawingMode}] — ${r.argues}`),
        templates: templates.map(t => `${t.id}: ${t.name} (${t.defaultWidthMm}×${t.defaultHeightMm}mm) — ${t.summary}`),
        palettes: palettes.map(p => `${p.id}: ${p.nameZh} [cvd=${p.cvdSafe}] — ${p.useFor}`),
        journalLayouts: journalLayouts.map(j => `${j.id}: ${j.name} (${j.widthMm}×${j.heightMm}mm, ${j.nrows}×${j.ncols})`),
        repos: repos.map(r => `${r.name} [${r.repo}, ★${r.stars}, ${r.license}, ${r.tavottoCompatible}] — ${r.summary}`),
        degraded: false,
        reason: '',
      }
    },
  })

  const scaffoldTool = defineTool({
    name: 'werden_plot_scaffold',
    description:
      '围绕 kind="figure" 科研对象（objects/<objectId>/draft/）按期刊预设与调色板生成可复现、含预检输出且 Tavotto 兼容的独立 Matplotlib .py 脚本；支持通过 sourceObjectId 绑定 @Dataset/@Experiment 真实相对数据路径，以及通过 inspirationMaterialId 注入论文拆解图表素材的修辞参考与 SourceAnchor。',
    parameters: {
      templateId: { type: 'string', required: true, description: `58 套图型模板 ID（例如 line.ci_band、dist.raincloud、composite.violin_corr_matrix 等）` },
      filename: { type: 'string', required: true, description: '输出的 .py 文件名（如 plot.py 或 fig1_kinetics.py）。' },
      renderMode: {
        type: 'string',
        enum: [...FIGURE_RENDER_MODES],
        description: '可选：渲染模式（默认 quantitative_py；混合合图可传 hybrid_panels）。',
      },
      journal: { type: 'string', description: `期刊预设：${Object.keys(JOURNAL_SPECS).join(', ')}，默认 nature。` },
      palette: { type: 'string', description: `可选：32 套调色板 ID（如 okabe_ito、npg、batlow、crameri_vik 等）。` },
      objectId: { type: 'string', description: '推荐：目标 kind="figure" 对象 UUID；将直接通过 ObjectStore 写入 objects/<objectId>/draft/。' },
      topicId: { type: 'string', description: '可选：归属课题 ID 或 slug；未传 objectId 时自动创建并登记新的 figure 对象。' },
      nodeId: { type: 'string', description: '可选：关联画布图表节点 ID。' },
      targetQuestionId: { type: 'string', description: '可选：目标科学问题 ID 或编号（如 "Q1"），生成后自动挂载到演进画布对应问题下。' },
      sourceObjectId: { type: 'string', description: '上游 @Dataset UUID；扫描 assets/ 与 draft/ 下的 CSV、TSV、JSON、JSONL。' },
      columnMapping: {
        type: 'object', additionalProperties: false,
        description: '指定真实列名，未指定的角色自动推断。误差为对称半宽；分布用 group/value，矩阵长表用 row/col/value。',
        properties: {
          x: { type: 'string' }, y: { type: 'string' }, series: { type: 'string' }, group: { type: 'string' },
          error: { type: 'string' }, size: { type: 'string' }, row: { type: 'string' }, col: { type: 'string' }, value: { type: 'string' },
        },
      },
      sourceDatasetId: { type: 'string', description: '可选：上游 @Dataset 对象 UUID。' },
      sourceExperimentId: { type: 'string', description: '可选：上游 @Experiment 对象 UUID；需同时指定 resultTableId。' },
      resultTableId: { type: 'string', description: '实验登记结果表 ID，仅与 sourceExperimentId 配合使用。' },
      inheritedSemanticColorCharterRef: { type: 'string', description: '可选：继承的语义色彩章程引用。' },
      singleClaim: { type: 'string', description: '可选：该图表唯一要表达的结论。' },
      inspirationMaterialId: { type: 'string', description: '可选：素材库（library/）论文图表 materialId；将分类、摘要与 SourceAnchor 写入脚本修辞参考头注。' },
      widthMm: { type: 'number', description: '可选：覆盖物理宽度（毫米）。' },
      heightMm: { type: 'number', description: '可选：覆盖物理高度（毫米）。' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          templateId: { type: 'string', required: true },
          renderMode: { type: 'string', required: true },
          journal: { type: 'string', required: true },
          palette: { type: 'string', required: true },
          objectId: { type: 'string', required: true },
          version: { type: 'number', required: true },
          draftRevision: { type: 'number', required: true },
          path: { type: 'string', required: true },
          relativePath: { type: 'string', required: true },
          address: { type: 'string', required: true },
          sourceObjectId: { type: 'string', required: true },
          sourceDataFiles: { type: 'array', required: true, items: { type: 'string' } },
          dataFileLinked: { type: 'boolean', required: true },
          autoMapped: { type: 'boolean', required: true },
          columnMapping: {
            type: 'object', required: true, additionalProperties: false,
            properties: {
              x: { type: 'string' }, y: { type: 'string' }, series: { type: 'string' }, group: { type: 'string' },
              error: { type: 'string' }, size: { type: 'string' }, row: { type: 'string' }, col: { type: 'string' }, value: { type: 'string' },
            },
          },
          dataBindingMode: { type: 'string', required: true },
          l1InputHash: { type: 'string', required: true },
          figureDocumentWritten: { type: 'boolean', required: true },
          inspirationMaterialId: { type: 'string', required: true },
          inspirationAnchorId: { type: 'string', required: true },
          degraded: { type: 'boolean', required: true },
          reason: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [
        {
          type: 'text',
          text: [
            `已按 ${value.journal} 规范（色板 ${value.palette}）生成绘图脚本 ${value.relativePath}（模板 ${value.templateId}）${value.objectId ? `，归属 figure 对象 ${value.objectId}` : ''}。`,
            value.dataFileLinked ? `已关联文件：${value.sourceDataFiles.join('、')}。` : '',
            value.autoMapped ? `脚本列映射：${JSON.stringify(value.columnMapping)}。按图族绘制实测值，不自动推定显著性、拟合或复合布局。` : '',
            value.inspirationMaterialId
              ? `已记录论文图表灵感参考 ${value.inspirationMaterialId}（SourceAnchor: ${value.inspirationAnchorId}）。`
              : '',
            value.degraded ? `警告（降级）：${value.reason}` : value.autoMapped
              ? '核对映射后运行脚本，导出 SVG、PDF、300 dpi PNG 和 preflight.json。'
              : '仅为演示模板，未绑定实测数据，不可作为实验结果。',
          ]
            .filter(Boolean)
            .join('\n'),
        },
      ],
      presentationMeta: (_args, value) => ({
        deliverable: !value.degraded,
        kind: value.objectId ? 'figure' : 'tavotto',
        ...(value.degraded
          ? {}
          : {
              address: value.address,
              deliverableKind: value.objectId ? 'figure' : 'file',
              version: value.version > 0 ? value.version : null,
              verifiedCount: 0,
              path: value.relativePath,
            }),
        objectId: value.objectId,
        templateId: value.templateId,
        journal: value.journal,
        palette: value.palette,
        draftRevision: value.draftRevision,
        sourceObjectId: value.sourceObjectId,
        sourceDataFiles: value.sourceDataFiles,
        dataFileLinked: value.dataFileLinked,
        autoMapped: value.autoMapped,
        columnMapping: value.columnMapping,
        dataBindingMode: value.dataBindingMode,
        l1InputHash: value.l1InputHash,
        figureDocumentWritten: value.figureDocumentWritten,
        inspirationMaterialId: value.inspirationMaterialId,
        inspirationAnchorId: value.inspirationAnchorId,
        title: `科研图表：${basename(value.relativePath)}`,
        summary: [
          `${value.journal} · ${value.templateId}`,
          value.degraded ? value.reason : value.autoMapped ? `已映射 ${JSON.stringify(value.columnMapping)}` : '演示模板',
          value.inspirationMaterialId ? `参考素材 ${value.inspirationMaterialId}` : '',
        ]
          .filter(Boolean)
          .join(' · '),
        degraded: value.degraded,
        degradedReason: value.reason,
        reason: value.reason,
      }),
    },
    async execute(
      {
        templateId,
        filename,
        renderMode,
        journal,
        palette,
        objectId,
        topicId,
        nodeId,
        targetQuestionId,
        sourceObjectId,
        sourceDatasetId,
        columnMapping,
        sourceExperimentId,
        resultTableId,
        inheritedSemanticColorCharterRef,
        singleClaim,
        inspirationMaterialId,
        widthMm,
        heightMm,
      },
      exec,
    ) {
      exec.signal.throwIfAborted()
      const journalKey = (journal?.trim() || 'nature') as JournalThemeId
      if (!(journalKey in JOURNAL_SPECS)) {
        throw new ToolArgsError([`不支持的期刊预设 "${journalKey}"，可选：${Object.keys(JOURNAL_SPECS).join(', ')}`])
      }
      if (palette && palette.trim() && !PLOT_PALETTES.some(p => p.id === palette.trim())) {
        throw new ToolArgsError([`不支持的调色板 "${palette}"，可通过 werden_plot_catalog 检索 32 套色板 ID`])
      }
      if (renderMode && !(FIGURE_RENDER_MODES as readonly string[]).includes(renderMode)) {
        throw new ToolArgsError([`不支持的渲染模式 "${renderMode}"`])
      }
      const provenance = objectProvenance?.(exec)
      try {
        const result = await studio.scaffoldTemplate({
          templateId,
          filename,
          ...(renderMode ? { renderMode: renderMode as FigureRenderMode } : {}),
          journal: journalKey,
          ...(palette?.trim() ? { palette: palette.trim() } : {}),
          ...(objectId?.trim() ? { objectId: objectId.trim() } : {}),
          ...(topicId?.trim() ? { topicId: topicId.trim() } : {}),
          ...(nodeId?.trim() ? { nodeId: nodeId.trim() } : {}),
          ...(targetQuestionId?.trim() ? { targetQuestionId: targetQuestionId.trim() } : {}),
          ...(sourceObjectId?.trim() ? { sourceObjectId: sourceObjectId.trim() } : {}),
          ...(sourceDatasetId?.trim() ? { sourceDatasetId: sourceDatasetId.trim() } : {}),
          ...(columnMapping ? { columnMapping } : {}),
          ...(sourceExperimentId?.trim() ? { sourceExperimentId: sourceExperimentId.trim() } : {}),
          ...(resultTableId?.trim() ? { resultTableId: resultTableId.trim() } : {}),
          ...(inheritedSemanticColorCharterRef?.trim() ? { inheritedSemanticColorCharterRef: inheritedSemanticColorCharterRef.trim() } : {}),
          ...(singleClaim?.trim() ? { singleClaim: singleClaim.trim() } : {}),
          ...(inspirationMaterialId?.trim() ? { inspirationMaterialId: inspirationMaterialId.trim() } : {}),
          ...(typeof widthMm === 'number' && widthMm > 10 && widthMm <= 500 ? { widthMm } : {}),
          ...(typeof heightMm === 'number' && heightMm > 10 && heightMm <= 500 ? { heightMm } : {}),
          ...(provenance ? { provenance } : {}),
          signal: exec.signal,
        })
        return {
          templateId: result.templateId,
          renderMode: result.renderMode,
          journal: result.journal,
          palette: result.palette,
          objectId: result.objectId ?? '',
          version: result.version,
          draftRevision: result.draftRevision,
          path: result.path,
          relativePath: result.relativePath,
          address: result.address,
          sourceObjectId: result.sourceObjectId ?? '',
          sourceDataFiles: [...result.sourceDataFiles],
          dataFileLinked: result.dataFileLinked,
          autoMapped: result.autoMapped,
          columnMapping: result.columnMapping,
          dataBindingMode: result.dataBindingMode,
          l1InputHash: result.l1InputHash ?? '',
          figureDocumentWritten: result.figureDocumentWritten,
          inspirationMaterialId: result.inspirationMaterialId ?? '',
          inspirationAnchorId: result.inspirationAnchorId ?? '',
          degraded: result.degraded,
          reason: result.reason,
        }
      } catch (error) {
        if (exec.signal.aborted) throw error
        const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : ''
        if (code === 'INVALID_FILENAME' || (error instanceof Error && error.message.startsWith('未知绘图模板'))) {
          throw new ToolArgsError([error instanceof Error ? error.message : String(error)])
        }
        throw error
      }
    },
  })

  const auditTool = defineTool({
    name: 'werden_figure_record_audit',
    description: '读取 draft/preflight.json 并将几何、最小字号、字体嵌入、色觉安全及实拍影像合规审计（imagingComplianceAudit）写回 figure.json；可选记录视觉自检。',
    parameters: {
      objectId: { type: 'string', required: true, description: '目标 kind="figure" 图表对象 UUID。' },
      noTextOverlap: { type: 'boolean', description: '视觉自检：文字与元素无重叠。' },
      honestAxisRange: { type: 'boolean', description: '视觉自检：坐标轴范围诚实、无误导。' },
      noChartjunk: { type: 'boolean', description: '视觉自检：无无关装饰。' },
      notes: { type: 'string', description: '视觉自检备注。' },
      imagingStatus: { type: 'string', enum: ['pass', 'warning', 'fail'], description: '实拍拼版合规审计期望结论（需通过磁盘原图与比例尺核验）。' },
      minDpiOk: { type: 'boolean', description: '实拍合规：满足投稿 DPI 要求（≥300 DPI）。' },
      scaleBarPresent: { type: 'boolean', description: '实拍合规：子板包含真实比例尺。' },
      noNonlinearContrast: { type: 'boolean', description: '实拍合规：未做非线性对比度篡改。' },
      rawUneditedAttached: { type: 'boolean', description: '实拍合规：已附加原始未编辑影像（会核验磁盘原图与 SHA-256）。' },
      imagingNotes: { type: 'string', description: '实拍图像合规审计备注。' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          objectId: { type: 'string', required: true },
          draftRevision: { type: 'number', required: true },
          preflightStatus: { type: 'string', required: true },
          visualCheckRecorded: { type: 'boolean', required: true },
          imagingComplianceRecorded: { type: 'boolean', required: true },
          degraded: { type: 'boolean', required: true },
          reason: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.degraded
          ? `图表审计已部分记录（降级）：${value.reason}`
          : `图表审计已写入 figure.json（预检：${value.preflightStatus}，草稿修订 ${value.draftRevision}）${value.visualCheckRecorded ? '，并记录了视觉自检' : ''}${value.imagingComplianceRecorded ? '，并写入实拍影像合规审计' : ''}。`,
      }],
      presentationMeta: (_args, value) => ({
        kind: 'figure', title: '科研图表质量审计', objectId: value.objectId,
        draftRevision: value.draftRevision, preflightStatus: value.preflightStatus,
        visualCheckRecorded: value.visualCheckRecorded,
        imagingComplianceRecorded: value.imagingComplianceRecorded,
        deliverable: !value.degraded,
        degraded: value.degraded, degradedReason: value.reason, reason: value.reason,
      }),
    },
    async execute(
      {
        objectId,
        noTextOverlap,
        honestAxisRange,
        noChartjunk,
        notes,
        imagingStatus,
        minDpiOk,
        scaleBarPresent,
        noNonlinearContrast,
        rawUneditedAttached,
        imagingNotes,
      },
      exec,
    ) {
      exec.signal.throwIfAborted()
      if (!objectId.trim()) throw new ToolArgsError(['必须提供 figure 对象的 objectId'])
      const supplied = typeof noTextOverlap === 'boolean' || typeof honestAxisRange === 'boolean' || typeof noChartjunk === 'boolean'
      if (supplied && (typeof noTextOverlap !== 'boolean' || typeof honestAxisRange !== 'boolean' || typeof noChartjunk !== 'boolean')) {
        throw new ToolArgsError(['视觉自检必须同时提供 noTextOverlap、honestAxisRange、noChartjunk 三个布尔值'])
      }
      const imagingSupplied =
        imagingStatus !== undefined ||
        typeof minDpiOk === 'boolean' ||
        typeof scaleBarPresent === 'boolean' ||
        typeof noNonlinearContrast === 'boolean' ||
        typeof rawUneditedAttached === 'boolean' ||
        Boolean(imagingNotes?.trim())
      const provenance = objectProvenance?.(exec)
      try {
        const result = await studio.recordFigureAudit(objectId, {
          ...(supplied ? { visualSelfCheck: {
            noTextOverlap: noTextOverlap as boolean,
            honestAxisRange: honestAxisRange as boolean,
            noChartjunk: noChartjunk as boolean,
            notes: notes ?? '',
          } } : {}),
          ...(imagingSupplied ? {
            imagingCompliance: {
              ...(imagingStatus === 'pass' || imagingStatus === 'warning' || imagingStatus === 'fail'
                ? { status: imagingStatus }
                : {}),
              ...(typeof minDpiOk === 'boolean' ? { minDpiOk } : {}),
              ...(typeof scaleBarPresent === 'boolean' ? { scaleBarPresent } : {}),
              ...(typeof noNonlinearContrast === 'boolean' ? { noNonlinearContrast } : {}),
              ...(typeof rawUneditedAttached === 'boolean' ? { rawUneditedAttached } : {}),
              ...(imagingNotes?.trim() ? { notes: imagingNotes.trim() } : {}),
            },
          } : {}),
          ...(provenance ? { provenance } : {}),
          signal: exec.signal,
        })
        return {
          objectId,
          draftRevision: result.draftRevision,
          preflightStatus: result.preflightStatus,
          visualCheckRecorded: result.visualCheckRecorded,
          imagingComplianceRecorded: result.imagingComplianceRecorded,
          degraded: result.degraded,
          reason: result.reason,
        }
      } catch (error) {
        if (exec.signal.aborted) throw error
        const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : ''
        if (code === 'FIGURE_DOCUMENT_MISSING' || code === 'OBJECT_KIND_MISMATCH' || code === 'INVALID_OBJECT_ID') throw error
        return {
          objectId, draftRevision: 0, preflightStatus: 'warning', visualCheckRecorded: false,
          imagingComplianceRecorded: false,
          degraded: true, reason: error instanceof Error ? error.message : String(error),
        }
      }
    },
  })

  const freezeTool = defineTool({
    name: 'werden_figure_freeze',
    description:
      '冻结指定 kind="figure" 科研对象的当前 draft/ 目录（含可复现 .py 脚本、preflight.json 与轻量 .svg）为不可变版本快照（versions/1, 2…），并返回统一科研交付卡片。',
    parameters: {
      objectId: { type: 'string', required: true, description: '目标 kind="figure" 科研对象 UUID。' },
      expectedDraftRevision: { type: 'number', required: true, description: '先用 object inspect 获取的当前 draftRevision；冻结时会由 ObjectStore 原子 CAS 校验，草稿变更后必须重新检查。' },
      note: { type: 'string', description: '可选：本次冻结版本说明（如「投稿前首版通过 Nature 预检」）。' },
      force: { type: 'boolean', description: '明确接受预检告警后冻结；不会将未通过的预检改为通过。' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          objectId: { type: 'string', required: true },
          version: { type: 'number', required: true },
          draftRevision: { type: 'number', required: true },
          versions: { type: 'array', required: true, items: { type: 'number' } },
          draftFiles: { type: 'array', required: true, items: { type: 'string' } },
          assets: { type: 'array', required: true, items: { type: 'string' } },
          preflightPass: { type: 'string', required: true },
          preflightWarnings: { type: 'array', required: true, items: { type: 'string' } },
          syncedManuscriptSlot: { type: 'object', additionalProperties: false, properties: {
            manuscriptObjectId: { type: 'string', required: true }, slotId: { type: 'string', required: true },
            status: { type: 'string', required: true }, reason: { type: 'string', required: true },
          } },
          syncWarning: { type: 'string', required: true },
          note: { type: 'string', required: true },
          address: { type: 'string', required: true },
          degraded: { type: 'boolean', required: true },
          reason: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [
        {
          type: 'text',
          text: [`已冻结图表 ${value.objectId} v${value.version}（预检：${value.preflightPass}）。`,
            ...value.preflightWarnings, value.syncWarning,
            value.syncedManuscriptSlot ? `已同步手稿 ${value.syncedManuscriptSlot.manuscriptObjectId} 的槽位 ${value.syncedManuscriptSlot.slotId}（${value.syncedManuscriptSlot.status}）。` : '',
            value.syncedManuscriptSlot?.reason ? `槽位尚未就绪：${value.syncedManuscriptSlot.reason}。` : '',
          ].filter(Boolean).join('\n'),
        },
      ],
      presentationMeta: (_args, value) => ({
        ...value,
        // The snapshot exists even when the subsequent manuscript write failed.
        deliverable: value.version > 0,
        deliverableKind: 'figure',
        kind: 'figure',
        address: value.address,
        title: `科研图表快照 v${value.version}`,
        summary: value.note
          ? `${value.note} · ${value.draftFiles.length} 个可复现文件`
          : `已冻结至 v${value.version}（${value.draftFiles.length} 个可复现文件，${value.assets.length} 个高分成品）`,
        version: value.version,
        ...(value.degraded && value.reason ? { degradedReason: value.reason } : {}),
      }),
    },
    async execute({ objectId, expectedDraftRevision, note, force }, exec) {
      exec.signal.throwIfAborted()
      if (!objectId || !objectId.trim()) {
        throw new ToolArgsError(['必须提供 figure 对象的 objectId'])
      }
      if (!Number.isSafeInteger(expectedDraftRevision) || expectedDraftRevision < 0) {
        throw new ToolArgsError(['expectedDraftRevision 必须是非负安全整数'])
      }
      const provenance = objectProvenance?.(exec)
      const frozen = await studio.freezeFigureObject(objectId, {
        expectedDraftRevision,
        force: force === true,
        ...(note?.trim() ? { note: note.trim() } : {}),
        ...(provenance ? { provenance } : {}),
        signal: exec.signal,
      })
      return {
        objectId: frozen.objectId,
        version: frozen.version,
        draftRevision: frozen.draftRevision,
        versions: [...frozen.versions],
        draftFiles: [...frozen.draftFiles],
        assets: [...frozen.assets],
        preflightPass: frozen.preflightPass === null ? 'missing' : frozen.preflightPass ? 'pass' : 'warn',
        preflightWarnings: [...frozen.preflightWarnings],
        ...(frozen.syncedManuscriptSlot ? { syncedManuscriptSlot: frozen.syncedManuscriptSlot } : {}),
        syncWarning: frozen.syncWarning,
        note: frozen.note,
        address: frozen.address,
        degraded: frozen.degraded,
        reason: frozen.reason,
      }
    },
  })

  const materialImageTool = defineTool({
    name: 'werden_material_image_resolve',
    description:
      '根据素材库图表 materialId 解析原图切图的本地安全路径与元信息，便于 read_image 审阅构图或作为参考图传入 werden_figure_generate_concept / werden_figure_vectorize_svg。',
    parameters: {
      materialId: { type: 'string', required: true, description: '共享素材库图表 ID（先用 werden_figure_list 检索获得）。' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          materialId: { type: 'string', required: true },
          anchorId: { type: 'string', required: true },
          title: { type: 'string', required: true },
          figureTaxonomy: { type: 'string', required: true },
          summaryTagZh: { type: 'string', required: true },
          caption: { type: 'string', required: true },
          paperTitle: { type: 'string', required: true },
          imageName: { type: 'string', required: true },
          imagePath: { type: 'string', required: true },
          relativePath: { type: 'string', required: true },
          mimeType: { type: 'string', required: true },
          sizeBytes: { type: 'number', required: true },
          degraded: { type: 'boolean', required: true },
          reason: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [
        {
          type: 'text',
          text: value.degraded
            ? `素材切图解析失败（${value.materialId}）：${value.reason}`
            : `已解析素材 ${value.materialId} [${value.figureTaxonomy}] 切图：${value.relativePath}（${value.sizeBytes} B，绝对路径：${value.imagePath}）。可用 read_image 审阅构图，或传给 werden_figure_generate_concept 作为风格/版式参考（仅借构图，禁挪用文字与数据）。`,
        },
      ],
      presentationMeta: (_args, value) => ({
        werdenCard: 'domain-summary',
        domain: 'figure-studio',
        deliverable: false,
        title: `素材切图参考 · ${value.title || value.materialId}`,
        summary: value.degraded ? value.reason : `${value.figureTaxonomy} · ${value.relativePath}`,
        degraded: value.degraded,
        reason: value.reason,
      }),
    },
    async execute({ materialId }, exec) {
      exec.signal.throwIfAborted()
      if (!materialId || !materialId.trim()) {
        throw new ToolArgsError(['必须提供 materialId'])
      }
      try {
        const resolved = await studio.resolveMaterialImage(materialId, exec.signal)
        return {
          materialId: resolved.materialId,
          anchorId: resolved.anchorId,
          title: resolved.title,
          figureTaxonomy: resolved.figureTaxonomy,
          summaryTagZh: resolved.summaryTagZh,
          caption: resolved.caption,
          paperTitle: resolved.paperTitle,
          imageName: resolved.imageName,
          imagePath: resolved.imagePath,
          relativePath: resolved.relativePath,
          mimeType: resolved.mimeType,
          sizeBytes: resolved.sizeBytes,
          degraded: false,
          reason: '',
        }
      } catch (error) {
        if (exec.signal.aborted) throw error
        return {
          materialId: materialId.trim(),
          anchorId: '',
          title: '',
          figureTaxonomy: '',
          summaryTagZh: '',
          caption: '',
          paperTitle: '',
          imageName: '',
          imagePath: '',
          relativePath: '',
          mimeType: '',
          sizeBytes: 0,
          degraded: true,
          reason: error instanceof Error ? error.message : String(error),
        }
      }
    },
  })

  const generateConceptTool = defineTool({
    name: 'werden_figure_generate_concept',
    description:
      '基于可选的素材库参考原图（referenceMaterialIds）调用图像生成模型，在 kind="figure" 对象 assets/ 下生成科研机理图/架构图/Figure 1 概念底稿（纯白底、矢量友好）。严禁用于捏造实测数据曲线；慢车道出图后先请研究者确认底稿，再调用 werden_figure_vectorize_svg 转为分层可编辑 SVG。',
    parameters: {
      prompt: { type: 'string', required: true, description: '清晰、结构化的画面与模块描述（含主阅读流、模块关系与准确标签）。' },
      filename: { type: 'string', description: '可选：底稿文件名（如 concept_v1.png），默认 concept_v1。' },
      userConfirmed: { type: 'boolean', description: '只在研究者明确确认此构图时记录，不作为生图或数据绘图的前置条件。' },
      singleClaim: { type: 'string', description: '可选：该图唯一要论证的核心论点（写入 figure.json）。' },
      rhetoricalRole: { type: 'string', description: '可选：修辞角色（如 pipeline / prior-vs-ours / overview-framework / concept）。' },
      lane: { type: 'string', enum: ['slow_design', 'fast_direct'], description: '慢车道（默认，出底稿后请用户确认再矢量化）或快车道（一条龙）。' },
      journal: { type: 'string', description: `目标期刊预设：${Object.keys(JOURNAL_SPECS).join(', ')}，默认 nature。` },
      palette: { type: 'string', description: '可选：调色板 ID（如 okabe_ito、npg、nature_restrained）。' },
      aspectRatio: { type: 'string', description: '可选：画幅比例（如 16:9、2:1、4:3），会写入提示词以兼容忽略 size 的中转站。' },
      widthMm: { type: 'number', description: '可选：目标物理宽度（毫米）。' },
      heightMm: { type: 'number', description: '可选：目标物理高度（毫米）。' },
      size: { type: 'string', description: '可选：请求像素分辨率（如 1536x864、1536x1024）。' },
      quality: { type: 'string', description: '可选：请求质量档位（如 high）。' },
      model: { type: 'string', description: '可选：覆盖默认生图模型（如 gpt-image-2.5-sunburst / gpt-image-2.5-flare）。' },
      referenceMaterialIds: { type: 'array', items: { type: 'string' }, description: '可选：1–N 个素材库图表 materialId，自动解析原图走 images/edits 参考构图与视觉编码。' },
      objectId: { type: 'string', description: '推荐：目标 kind="figure" 对象 UUID；不传时按 topicId 自动创建新对象。' },
      topicId: { type: 'string', description: '可选：归属课题 ID 或 slug。' },
      nodeId: { type: 'string', description: '可选：关联画布图表节点 ID。' },
      targetQuestionId: { type: 'string', description: '可选：目标科学问题 ID 或编号（如 "Q1"），生成后自动挂载到演进画布对应问题下。' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          objectId: { type: 'string', required: true },
          version: { type: 'number', required: true },
          draftRevision: { type: 'number', required: true },
          address: { type: 'string', required: true },
          assetName: { type: 'string', required: true },
          assetPath: { type: 'string', required: true },
          relativePath: { type: 'string', required: true },
          previewUrl: { type: 'string', required: true },
          model: { type: 'string', required: true },
          endpointUsed: { type: 'string', required: true },
          compiledPrompt: { type: 'string', required: true },
          revisedPrompt: { type: 'string', required: true },
          referenceMaterialIds: { type: 'array', required: true, items: { type: 'string' } },
          figureDocumentWritten: { type: 'boolean', required: true },
          awaitingUserConfirmation: { type: 'boolean', required: true },
          degraded: { type: 'boolean', required: true },
          reason: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [
        {
          type: 'text',
          text: value.degraded && !value.assetName
            ? `AI 概念生图已降级（仅返回简报）：${value.reason}`
            : [
                `已通过 ${value.model}（${value.endpointUsed}）生成科研概念底稿 ${value.relativePath}${value.objectId ? `（figure 对象 ${value.objectId}）` : ''}。`,
                value.referenceMaterialIds.length > 0
                  ? `参考素材库构图：${value.referenceMaterialIds.join('、')}。`
                  : '',
                value.awaitingUserConfirmation
                  ? '慢车道暂停点：请用 read_image 检视并向研究者展示底稿；确认构图满意后再调用 werden_figure_vectorize_svg 转成分层可编辑 SVG。'
                  : '可直接调用 werden_figure_vectorize_svg 将底稿拆解为 Tavotto 可编辑分层 SVG。',
                value.degraded && value.reason ? `注意（降级）：${value.reason}` : '',
              ]
                .filter(Boolean)
                .join('\n'),
        },
      ],
      presentationMeta: (_args, value) => ({
        kind: value.objectId ? 'figure' : 'tavotto',
        title: value.assetName ? `科研概念底稿 · ${value.assetName}` : '科研概念图简报（未配置生图服务）',
        summary: value.degraded && !value.assetName
          ? value.reason
          : `${value.model} · ${value.awaitingUserConfirmation ? '待确认后转分层 SVG' : '已落盘 assets/'}${value.referenceMaterialIds.length ? ` · 参考 ${value.referenceMaterialIds.length} 份素材` : ''}`,
        deliverable: Boolean(value.assetName),
        ...(value.assetName
          ? {
              address: value.address,
              deliverableKind: value.objectId ? 'figure' : 'file',
              version: value.version || null,
            }
          : {}),
        objectId: value.objectId,
        previewUrl: value.previewUrl,
        degraded: value.degraded,
        degradedReason: value.reason,
        reason: value.reason,
      }),
    },
    async execute(args, exec) {
      exec.signal.throwIfAborted()
      if (!args.prompt || !args.prompt.trim()) {
        throw new ToolArgsError(['必须提供 prompt'])
      }
      const journal = args.journal?.trim().toLowerCase() as JournalThemeId | undefined
      if (journal && !(journal in JOURNAL_SPECS)) {
        throw new ToolArgsError([`不支持的期刊预设：${args.journal}；可选：${Object.keys(JOURNAL_SPECS).join(', ')}`])
      }
      const provenance = objectProvenance?.(exec)
      const res = await studio.generateConceptFigure({
        prompt: args.prompt,
        ...(args.userConfirmed !== undefined ? { userConfirmed: args.userConfirmed } : {}),
        ...(args.filename ? { filename: args.filename } : {}),
        ...(args.singleClaim ? { singleClaim: args.singleClaim } : {}),
        ...(args.rhetoricalRole ? { rhetoricalRole: args.rhetoricalRole } : {}),
        ...(args.lane === 'slow_design' || args.lane === 'fast_direct' ? { lane: args.lane } : {}),
        ...(journal ? { journal } : {}),
        ...(args.palette ? { palette: args.palette } : {}),
        ...(args.aspectRatio ? { aspectRatio: args.aspectRatio } : {}),
        ...(args.widthMm !== undefined ? { widthMm: args.widthMm } : {}),
        ...(args.heightMm !== undefined ? { heightMm: args.heightMm } : {}),
        ...(args.size ? { size: args.size } : {}),
        ...(args.quality ? { quality: args.quality } : {}),
        ...(args.model ? { model: args.model } : {}),
        ...(Array.isArray(args.referenceMaterialIds) ? { referenceMaterialIds: args.referenceMaterialIds } : {}),
        ...(args.objectId ? { objectId: args.objectId } : {}),
        ...(args.topicId ? { topicId: args.topicId } : {}),
        ...(args.nodeId ? { nodeId: args.nodeId } : {}),
        ...(args.targetQuestionId ? { targetQuestionId: args.targetQuestionId } : {}),
        ...(provenance ? { provenance } : {}),
        signal: exec.signal,
      })
      return {
        objectId: res.objectId ?? '',
        version: res.version,
        draftRevision: res.draftRevision,
        address: res.address,
        assetName: res.assetName,
        assetPath: res.assetPath,
        relativePath: res.relativePath,
        previewUrl: res.previewUrl,
        model: res.model,
        endpointUsed: res.endpointUsed,
        compiledPrompt: res.compiledPrompt,
        revisedPrompt: res.revisedPrompt,
        referenceMaterialIds: [...res.referenceMaterialIds],
        figureDocumentWritten: res.figureDocumentWritten,
        awaitingUserConfirmation: res.awaitingUserConfirmation,
        degraded: res.degraded,
        reason: res.reason,
      }
    },
  })

  const vectorizeSvgTool = defineTool({
    name: 'werden_figure_vectorize_svg',
    description:
      '通过受控 Codex CLI 派发 Astra 模型将概念底稿（objects/<objectId>/assets/*.png）或素材原图拆解为 Tavotto 可编辑分层 SVG（显式毫米尺寸、语义 <g> 分组、真实可编辑 <text>、零内嵌位图），内置 Playwright 渲染并排对照脚本强制多轮视觉自查，落盘至 objects/<objectId>/draft/*.svg。',
    parameters: {
      objectId: { type: 'string', description: '推荐：目标 kind="figure" 对象 UUID；不传时按 topicId 创建新对象。' },
      topicId: { type: 'string', description: '可选：归属课题 ID 或 slug。' },
      nodeId: { type: 'string', description: '可选：关联画布图表节点 ID。' },
      targetQuestionId: { type: 'string', description: '可选：目标科学问题 ID 或编号（如 "Q1"），生成后自动挂载到演进画布对应问题下。' },
      sourceAssetName: { type: 'string', description: '可选：对象 assets/ 下待拆解的图片名（缺省自动取最新概念底稿）。' },
      sourceMaterialId: { type: 'string', description: '可选：直接指定素材库图表 materialId 的原图作为构图骨架拆解源（仅借骨架，须在 extraInstructions 中指定替换的新文字/模块）。' },
      outputFilename: { type: 'string', description: '可选：输出分层 SVG 文件名（如 fig1_arch.svg）。' },
      journal: { type: 'string', description: `目标期刊预设：${Object.keys(JOURNAL_SPECS).join(', ')}，默认 nature。` },
      widthMm: { type: 'number', description: '可选：SVG 物理宽度（毫米）。' },
      heightMm: { type: 'number', description: '可选：SVG 物理高度（毫米）。' },
      minReviewRounds: { type: 'number', description: '可选：要求 Astra 最少完成的视觉对照自查轮次（1–5，默认 2）。' },
      extraInstructions: { type: 'string', description: '可选：给 Astra 的额外精细拆解/改字/配色约束。' },
      allowEmbeddedRaster: { type: 'boolean', description: '可选：是否放行局部内嵌位图（默认 false，严格纯矢量）。' },
      model: { type: 'string', description: '可选：覆盖默认拆解模型（默认读设置，缺省 auto/gpt-6.3-astra）。' },
      reasoningEffort: {
        type: 'string',
        enum: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
        description: '可选：覆盖 Codex reasoning effort（默认读设置，缺省 high）。',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          objectId: { type: 'string', required: true },
          version: { type: 'number', required: true },
          draftRevision: { type: 'number', required: true },
          address: { type: 'string', required: true },
          svgFilename: { type: 'string', required: true },
          svgPath: { type: 'string', required: true },
          relativePath: { type: 'string', required: true },
          previewUrl: { type: 'string', required: true },
          compareAssetName: { type: 'string', required: true },
          comparePreviewUrl: { type: 'string', required: true },
          model: { type: 'string', required: true },
          reasoningEffort: { type: 'string', required: true },
          roundsReported: { type: 'number', required: true },
          visualComparisonVerified: { type: 'boolean', required: true },
          auditPass: { type: 'boolean', required: true },
          layerIds: { type: 'array', required: true, items: { type: 'string' } },
          textCount: { type: 'number', required: true },
          embeddedImageCount: { type: 'number', required: true },
          auditIssues: { type: 'array', required: true, items: { type: 'string' } },
          cliSummary: { type: 'string', required: true },
          figureDocumentWritten: { type: 'boolean', required: true },
          degraded: { type: 'boolean', required: true },
          reason: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [
        {
          type: 'text',
          text: [
            `已由 ${value.model} 生成分层 SVG：${value.relativePath}。报告自查 ${value.roundsReported} 轮，视觉对照${value.visualComparisonVerified ? '有通过记录和对照图' : '未验证'}。`,
            `静态可编辑门禁：${value.auditPass ? '通过' : '未完全通过'}（语义层 ${value.layerIds.length} 个：[${value.layerIds.join(', ')}]，可编辑 <text> ${value.textCount} 个，内嵌位图 ${value.embeddedImageCount} 个）。`,
            value.compareAssetName ? `对照图已存入 assets/${value.compareAssetName}，建议用 read_image 复核后调 werden_tavotto_open 进右侧 Tavotto 精修。` : '可调 werden_tavotto_open 进右侧 Tavotto 精修，确认定稿后用 werden_figure_freeze 冻结快照。',
            value.degraded && value.reason ? `警告（降级）：${value.reason}` : '',
          ]
            .filter(Boolean)
            .join('\n'),
        },
      ],
      presentationMeta: (_args, value) => ({
        kind: value.objectId ? 'figure' : 'tavotto',
        title: `分层可编辑 SVG · ${value.svgFilename}`,
        summary: value.auditPass
          ? `${value.model} · ${value.layerIds.length} 层 · ${value.textCount} 处可编辑文字 · 可直接进 Tavotto`
          : value.reason || '分层 SVG 已生成，但存在静态门禁提示',
        deliverable: !value.degraded,
        address: value.address,
        deliverableKind: value.objectId ? 'figure' : 'file',
        version: value.version || null,
        objectId: value.objectId,
        previewUrl: value.previewUrl,
        degraded: value.degraded,
        degradedReason: value.reason,
        reason: value.reason,
      }),
    },
    async execute(args, exec) {
      exec.signal.throwIfAborted()
      const journal = args.journal?.trim().toLowerCase() as JournalThemeId | undefined
      if (journal && !(journal in JOURNAL_SPECS)) {
        throw new ToolArgsError([`不支持的期刊预设：${args.journal}；可选：${Object.keys(JOURNAL_SPECS).join(', ')}`])
      }
      const provenance = objectProvenance?.(exec)
      const res = await studio.vectorizeFigureToSvg({
        ...(args.objectId ? { objectId: args.objectId } : {}),
        ...(args.topicId ? { topicId: args.topicId } : {}),
        ...(args.nodeId ? { nodeId: args.nodeId } : {}),
        ...(args.targetQuestionId ? { targetQuestionId: args.targetQuestionId } : {}),
        ...(args.sourceAssetName ? { sourceAssetName: args.sourceAssetName } : {}),
        ...(args.sourceMaterialId ? { sourceMaterialId: args.sourceMaterialId } : {}),
        ...(args.outputFilename ? { outputFilename: args.outputFilename } : {}),
        ...(journal ? { journal } : {}),
        ...(args.widthMm !== undefined ? { widthMm: args.widthMm } : {}),
        ...(args.heightMm !== undefined ? { heightMm: args.heightMm } : {}),
        ...(args.minReviewRounds !== undefined ? { minReviewRounds: args.minReviewRounds } : {}),
        ...(args.extraInstructions ? { extraInstructions: args.extraInstructions } : {}),
        ...(args.allowEmbeddedRaster !== undefined ? { allowEmbeddedRaster: args.allowEmbeddedRaster } : {}),
        ...(args.model ? { model: args.model } : {}),
        ...(args.reasoningEffort ? { reasoningEffort: args.reasoningEffort as FigureVectorizeEffort } : {}),
        ...(provenance ? { provenance } : {}),
        signal: exec.signal,
      })
      return {
        objectId: res.objectId ?? '',
        version: res.version,
        draftRevision: res.draftRevision,
        address: res.address,
        svgFilename: res.svgFilename,
        svgPath: res.svgPath,
        relativePath: res.relativePath,
        previewUrl: res.previewUrl,
        compareAssetName: res.compareAssetName,
        comparePreviewUrl: res.comparePreviewUrl,
        model: res.model,
        reasoningEffort: res.reasoningEffort,
        roundsReported: res.roundsReported,
        visualComparisonVerified: res.visualComparisonVerified,
        auditPass: res.audit.pass,
        layerIds: [...res.audit.layerIds],
        textCount: res.audit.textCount,
        embeddedImageCount: res.audit.embeddedImageCount,
        auditIssues: [...res.audit.issues],
        cliSummary: res.cliSummary,
        figureDocumentWritten: res.figureDocumentWritten,
        degraded: res.degraded,
        reason: res.reason,
      }
    },
  })

  const setupPanelsTool = defineTool({
    name: 'werden_figure_setup_panels',
    description:
      '配置科研图表多子板（panels[]）与渲染模式（支持 microscopy_panel 实拍图像拼版、hybrid_panels 混合合图等），校验并绑定原始图像或上游对象哈希到 figure.json。',
    parameters: {
      panels: {
        type: 'array',
        required: true,
        description: '子板配置列表（panelId、label 及可选 sourceKind、sourceObjectId、templateId、scaleBarMicrons、channelLabels、rawImagePath）。',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            panelId: { type: 'string', required: true },
            label: { type: 'string', required: true },
            sourceKind: { type: 'string', enum: [...FIGURE_SOURCE_KINDS] },
            sourceObjectId: { type: 'string' },
            templateId: { type: 'string' },
            stale: { type: 'boolean' },
            scaleBarMicrons: { type: 'number' },
            channelLabels: { type: 'array', items: { type: 'string' } },
            rawImagePath: { type: 'string' },
          },
        },
      },
      renderMode: {
        type: 'string',
        enum: [...FIGURE_RENDER_MODES],
        description: '可选：显式指定渲染模式（含 microscopy_panel / hybrid_panels / quantitative_py / schematic_svg / ai_raster_to_svg）。',
      },
      objectId: { type: 'string', description: '推荐：目标 kind="figure" 对象 UUID；不传时按 topicId 创建新对象。' },
      topicId: { type: 'string', description: '可选：归属课题 ID 或 slug。' },
      nodeId: { type: 'string', description: '可选：关联画布图表节点 ID。' },
      targetQuestionId: { type: 'string', description: '可选：目标科学问题 ID 或编号（如 "Q1"）。' },
      singleClaim: { type: 'string', description: '可选：该图表唯一核心论点。' },
      rhetoricalRole: { type: 'string', description: '可选：修辞角色（8 类之一）。' },
      lane: { type: 'string', enum: ['slow_design', 'fast_direct'], description: '可选：慢车道或快车道。' },
      journal: { type: 'string', description: `可选：期刊预设（${Object.keys(JOURNAL_SPECS).join(', ')}）。` },
      palette: { type: 'string', description: '可选：32 套调色板 ID。' },
      widthMm: { type: 'number', description: '可选：目标物理宽度（毫米）。' },
      heightMm: { type: 'number', description: '可选：目标物理高度（毫米）。' },
      previewAssetPath: { type: 'string', description: '可选：主预览图相对路径（如 assets/panel_ab.png）。' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          objectId: { type: 'string', required: true },
          version: { type: 'number', required: true },
          draftRevision: { type: 'number', required: true },
          address: { type: 'string', required: true },
          renderMode: { type: 'string', required: true },
          dataBindingMode: { type: 'string', required: true },
          panelCount: { type: 'number', required: true },
          figureDocumentWritten: { type: 'boolean', required: true },
          degraded: { type: 'boolean', required: true },
          reason: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [
        {
          type: 'text',
          text: value.degraded
            ? `子板配置已写入（${value.renderMode}，${value.panelCount} 个子板，当前降级/未绑定：${value.reason}）。`
            : `已配置科研图表子板（${value.renderMode}，共 ${value.panelCount} 个子板，绑定状态：${value.dataBindingMode}，修订 ${value.draftRevision}）。`,
        },
      ],
      presentationMeta: (_args, value) => ({
        kind: 'figure',
        title: `图表子板配置（${value.panelCount} 板）`,
        summary: `${value.renderMode} · ${value.dataBindingMode}${value.degraded && value.reason ? ` · ${value.reason}` : ''}`,
        deliverable: !value.degraded,
        address: value.address,
        deliverableKind: 'figure',
        version: value.version || null,
        objectId: value.objectId,
        degraded: value.degraded,
        degradedReason: value.reason,
        reason: value.reason,
      }),
    },
    async execute(args, exec) {
      exec.signal.throwIfAborted()
      if (!Array.isArray(args.panels) || args.panels.length === 0) {
        throw new ToolArgsError(['必须提供至少 1 个有效子板 panels'])
      }
      const journal = args.journal?.trim().toLowerCase() as JournalThemeId | undefined
      if (journal && !(journal in JOURNAL_SPECS)) {
        throw new ToolArgsError([`不支持的期刊预设：${args.journal}；可选：${Object.keys(JOURNAL_SPECS).join(', ')}`])
      }
      if (args.palette && args.palette.trim() && !PLOT_PALETTES.some(p => p.id === args.palette!.trim())) {
        throw new ToolArgsError([`不支持的调色板：${args.palette}`])
      }
      const panels: FigurePanelSpec[] = args.panels.map((raw, idx) => {
        if (!raw || typeof raw !== 'object') {
          throw new ToolArgsError([`panels[${idx}] 必须是对象`])
        }
        const rec = raw as Record<string, unknown>
        const panelId = typeof rec.panelId === 'string' ? rec.panelId.trim() : ''
        const label = typeof rec.label === 'string' ? rec.label.trim() : ''
        if (!panelId || !label) {
          throw new ToolArgsError([`panels[${idx}] 缺少非空 panelId 或 label`])
        }
        const sourceKind =
          typeof rec.sourceKind === 'string' && (FIGURE_SOURCE_KINDS as readonly string[]).includes(rec.sourceKind)
            ? (rec.sourceKind as FigureSourceKind)
            : undefined
        if (rec.sourceKind !== undefined && !sourceKind) {
          throw new ToolArgsError([`panels[${idx}].sourceKind 不受支持：${String(rec.sourceKind)}`])
        }
        return {
          panelId,
          label,
          ...(sourceKind ? { sourceKind } : {}),
          ...(typeof rec.sourceObjectId === 'string' && rec.sourceObjectId.trim()
            ? { sourceObjectId: rec.sourceObjectId.trim() }
            : {}),
          ...(typeof rec.templateId === 'string' && rec.templateId.trim()
            ? { templateId: rec.templateId.trim() }
            : {}),
          ...(typeof rec.stale === 'boolean' ? { stale: rec.stale } : {}),
          ...(typeof rec.scaleBarMicrons === 'number' && Number.isFinite(rec.scaleBarMicrons)
            ? { scaleBarMicrons: rec.scaleBarMicrons }
            : {}),
          ...(Array.isArray(rec.channelLabels)
            ? {
                channelLabels: rec.channelLabels
                  .filter((c): c is string => typeof c === 'string' && Boolean(c.trim()))
                  .map(c => c.trim()),
              }
            : {}),
          ...(typeof rec.rawImagePath === 'string' && rec.rawImagePath.trim()
            ? { rawImagePath: rec.rawImagePath.trim() }
            : {}),
        }
      })
      const provenance = objectProvenance?.(exec)
      const res = await studio.setupFigurePanels({
        panels,
        ...(args.renderMode ? { renderMode: args.renderMode as FigureRenderMode } : {}),
        ...(args.objectId?.trim() ? { objectId: args.objectId.trim() } : {}),
        ...(args.topicId?.trim() ? { topicId: args.topicId.trim() } : {}),
        ...(args.nodeId?.trim() ? { nodeId: args.nodeId.trim() } : {}),
        ...(args.targetQuestionId?.trim() ? { targetQuestionId: args.targetQuestionId.trim() } : {}),
        ...(args.singleClaim?.trim() ? { singleClaim: args.singleClaim.trim() } : {}),
        ...(args.rhetoricalRole?.trim() ? { rhetoricalRole: args.rhetoricalRole.trim() } : {}),
        ...(args.lane === 'slow_design' || args.lane === 'fast_direct' ? { lane: args.lane } : {}),
        ...(journal ? { journal } : {}),
        ...(args.palette?.trim() ? { palette: args.palette.trim() } : {}),
        ...(typeof args.widthMm === 'number' && args.widthMm > 10 && args.widthMm <= 500 ? { widthMm: args.widthMm } : {}),
        ...(typeof args.heightMm === 'number' && args.heightMm > 10 && args.heightMm <= 500 ? { heightMm: args.heightMm } : {}),
        ...(args.previewAssetPath?.trim() ? { previewAssetPath: args.previewAssetPath.trim() } : {}),
        ...(provenance ? { provenance } : {}),
        signal: exec.signal,
      })
      return {
        objectId: res.objectId ?? '',
        version: res.version,
        draftRevision: res.draftRevision,
        address: res.address,
        renderMode: res.renderMode,
        dataBindingMode: res.dataBindingMode,
        panelCount: res.panelCount,
        figureDocumentWritten: res.figureDocumentWritten,
        degraded: res.degraded,
        reason: res.reason,
      }
    },
  })

  return [
    statusTool,
    openTool,
    catalogTool,
    scaffoldTool,
    auditTool,
    freezeTool,
    materialImageTool,
    generateConceptTool,
    vectorizeSvgTool,
    setupPanelsTool,
  ] as const
}

export {
  JOURNAL_LAYOUT_PRESETS,
  OPEN_SOURCE_PLOT_REPOS,
  PLOT_PALETTES,
  PLOT_RHETORICAL_ROLES,
  PLOT_TEMPLATES,
  getFigurePlottingCatalog,
}
