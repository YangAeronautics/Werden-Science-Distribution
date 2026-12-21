import type { FigureSourceDataContext, FigureSourceDataFile } from './plot-catalog.ts'

export type ColumnMapping = Partial<Record<'x' | 'y' | 'series' | 'group' | 'error' | 'size' | 'row' | 'col' | 'value', string>>

function* delimitedRows(text: string, delimiter: string) {
  let quoted = false
  let cell = ''
  let row: string[] = []
  for (let offset = 0; offset < text.length; offset++) {
    const char = text[offset]
    if (char === '"') {
      if (quoted && text[offset + 1] === '"') {
        cell += '"'
        offset++
      } else quoted = !quoted
    } else if (!quoted && char === delimiter) {
      row.push(cell)
      cell = ''
    } else if (!quoted && (char === '\n' || char === '\r')) {
      if (row.length || cell) yield [...row, cell]
      row = []
      cell = ''
    } else cell += char
  }
  if (quoted) throw new SyntaxError('CSV 引号未闭合')
  if (row.length || cell) yield [...row, cell]
}

function* jsonRecords(text: string, lines: boolean): Generator<unknown> {
  if (lines) {
    for (const line of text.split(/\r?\n/)) if (line.trim()) yield JSON.parse(line)
    return
  }
  const payload = JSON.parse(text)
  const records = payload?.rows ?? payload?.records ?? payload?.data ?? payload
  if (Array.isArray(records) && records.every(item => typeof item === 'object' && item !== null && !Array.isArray(item))) {
    yield* records
  } else if (payload && typeof payload === 'object' && !Array.isArray(payload) && Object.values(payload).every(Array.isArray)) {
    const vectors = Object.entries(payload) as [string, unknown[]][]
    const length = vectors[0]?.[1].length ?? 0
    if (vectors.some(([, values]) => values.length !== length)) throw new SyntaxError('JSON 列长度不一致')
    for (let index = 0; index < length; index++) yield Object.fromEntries(vectors.map(([key, values]) => [key, values[index]]))
  } else yield payload
}

export function profileData(bytes: Uint8Array, format: FigureSourceDataFile['format']) {
  const text = Buffer.from(bytes).toString('utf8').replace(/^\uFEFF/, '')
  const columns: string[] = []
  const numeric = new Set<number>()
  let count = 0
  let dataError = ''
  function observe(fields: unknown[]) {
    count++
    if (fields.length !== columns.length) dataError = '数据行与表头宽度不一致'
    for (const index of numeric) {
      const value = fields[index]
      if ((typeof value !== 'number' && typeof value !== 'string') || !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(String(value).trim()) || !Number.isFinite(Number(value))) numeric.delete(index)
    }
  }
  try {
    if (format === 'csv' || format === 'tsv') {
      const rows = delimitedRows(text, format === 'csv' ? ',' : '\t')
      const header = rows.next().value ?? []
      for (const name of header) {
        columns.push(name.trim())
        numeric.add(columns.length - 1)
      }
      for (const row of rows) observe(row)
    } else {
      for (const record of jsonRecords(text, format === 'jsonl')) {
        if (!record || typeof record !== 'object' || Array.isArray(record)) throw new SyntaxError('需要 JSON 对象记录')
        for (const name of Object.keys(record)) {
          if (!columns.includes(name)) {
            columns.push(name)
            if (!count) numeric.add(columns.length - 1)
          }
        }
        observe(columns.map(name => (record as Record<string, unknown>)[name]))
      }
    }
    if (!count) dataError = '没有数据行'
    if (new Set(columns).size !== columns.length) dataError = '存在重复列名'
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
    dataError = `${format} 数据格式无效`
  }
  return { columns, numericColumns: [...numeric].map(index => columns[index]!), ...(dataError ? { dataError } : {}) }
}

const specializedRoles: Record<string, string> = {
  'interval.forest': '研究、效应量、区间上下界', 'interval.dumbbell_slope': '配对标签、前值、后值',
  'polar.radar': '组、多个维度及量纲', 'polar.rose': '角度、频数', 'vector.contour_stream': '网格 x、y、向量 u、v',
  'ternary.phase': '三元组分和相别', 'flow.sankey': '源、目标、流量', 'flow.funnel': '效应量、标准误',
  'flow.waterfall': '有序步骤、贡献量', 'composite.radar_ridgeline': '多维指标、分组样本',
  'composite.violin_corr_matrix': '组别、配对多变量观测', 'composite.shap_explain': '特征、特征值、SHAP 值',
  'composite.relief_corr': '多个配对观测变量', 'composite.survival_risk': '时间、删失标记、风险集',
  'composite.roc_pr_suite': 'FPR、TPR、precision、recall', 'composite.multipanel_ab': '各子板的独立坐标和指标',
  'survival.km': '时间、删失标记、分组', 'area.stacked_stream': '时间、各层分量', 'part.nested_donut': '父类、子类、占比',
  'three_d.surface_proj': '网格 x、y、响应 z', 'signal.bode': '频率、增益、相位', 'multivar.parallel': '样本、多个归一化维度',
  'network.chord': '源、目标、权重', 'network.nodelink': '节点、边、权重', 'network.workflow_blocks': '步骤、顺序、连接关系',
}

function familyOf(template: string) {
  if (/^(line\.|eval\.)/.test(template)) return 'line'
  if (/^(bar\.|ablation\.|comp\.|composite\.(radial_grouped_bar|grouped_bar_3d))/.test(template)) return 'bar'
  if (/^(scatter\.|pareto\.|tradeoff\.|area\.pareto_front|composite\.joint_marginal)/.test(template)) return 'scatter'
  if (template.startsWith('dist.')) return 'dist'
  if (/^(heat|heatmap|matrix)\./.test(template)) return 'matrix'
  return 'special'
}

const requirements = {
  line: '数值 x、y，可选 series、error', scatter: '数值 x、y，可选 series、size',
  bar: '类别 x/group、数值 y/value，可选 series、error', dist: '类别 group、数值 value',
  matrix: '长表 row、col、数值 value，或宽表行标签和数值列', special: '专用数据结构',
}

const calibrationAxes = {
  x: /^(?:mean[_ -]?)?(?:confidence|prob(?:ability)?|pred(?:icted|iction)?(?:[_ -]?(?:prob(?:ability)?|confidence))?)$/i,
  y: /^(?:accuracy|acc|(?:empirical|obs(?:erved)?)(?:[_ -]?(?:rate|freq(?:uency)?|prob(?:ability)?|accuracy))?|fraction[_ -]?of[_ -]?positives)$/i,
  description: '预测置信度与实测准确率',
}
const evaluationAxes: Record<string, typeof calibrationAxes> = {
  'eval.roc': { x: /^(fpr|false[_ -]?positive[_ -]?rate)$/i, y: /^(tpr|true[_ -]?positive[_ -]?rate|sensitivity)$/i, description: 'FPR 与 TPR' },
  'eval.pr': { x: /^(recall|sensitivity|tpr)$/i, y: /^(precision|ppv|positive[_ -]?predictive[_ -]?value)$/i, description: 'recall 与 precision' },
  'eval.calibration': calibrationAxes,
  'line.calibration': calibrationAxes,
}

export function bindPlot(source: FigureSourceDataContext, template: string, mapping: ColumnMapping = {}) {
  const family = familyOf(template)
  const axes = evaluationAxes[template]
  const required = axes?.description ?? specializedRoles[template] ?? requirements[family]
  function fail(problem: string) {
    const detected = source.files.map(file => `${file.filename}: ${JSON.stringify(file.columns ?? [])}`).join('；') || '[]'
    const remedy = family === 'special' ? '请按这些角色手动编辑脚本，或选择适配的基础模板后传 columnMapping。' : '请用 columnMapping 指定实际列名或手动编辑脚本。'
    const reason = `${template}：${problem}。检测列 ${detected}；需要 ${required}。${remedy}`
    return { reason, body: `\nraise ValueError(${JSON.stringify(reason)})\n`, mapped: {} as ColumnMapping }
  }
  const [file] = source.files
  if (!file) return fail(`数据源对象 ${source.sourceObjectId} 没有数据文件`)
  if (source.files.length !== 1) return fail('请指定唯一结果表或单文件数据源')
  if (file.dataError) return fail(file.dataError)
  if (family === 'special') return fail('需在脚本中明确专用数据结构与计算方式')
  const columns = file.columns ?? []
  if (!columns.length || new Set(columns).size !== columns.length) return fail('表头缺失或重名')
  for (const [role, name] of Object.entries(mapping)) {
    if (!name || !columns.includes(name)) return fail(`找不到 ${role}=${JSON.stringify(name)}`)
  }
  const numeric = file.numericColumns ?? columns
  const categories = columns.filter(name => !numeric.includes(name))
  const find = (pattern: RegExp, pool: readonly string[] = columns) => pool.find(name => pattern.test(name.trim()))
  const groupHint = /^(group|category|condition|treatment|arm|method|label|variant|model|dataset|class|name|algorithm|setting|configuration|config|cohort|sample|type)$/i
  const metricHint = /^(y|value|score|accuracy|acc|loss|metric|mean|delta|precision|tpr|f1|auc|reward|performance|latency_ms|map|psnr|throughput)$/i
  const errorHint = /^(?:(.+)[_ -])?(std|sd|sem|stderr|ci|err|error|yerr|stdev|ci95|95ci)$/i
  const sizeHint = /^(size|bubble_size|params|parameters|count|weight|n)$/i
  const mapped: ColumnMapping = {}
  let wide: string[] = []
  if (family === 'matrix') {
    const row = mapping.row ?? find(/^(row|actual|true|truth|target|ground_truth|true_label|observed)$/i)
    const col = mapping.col ?? find(/^(col|column|pred|predicted|prediction|predicted_label|pred_label)$/i)
    const value = mapping.value ?? find(/^(value|count|freq|frequency|score|weight|n)$/i, numeric)
    if (col !== undefined || mapping.value || (categories.length === 2 && numeric.length === 1)) {
      mapped.row = row ?? categories[0] ?? columns[0]!
      mapped.col = col ?? categories.find(name => name !== mapped.row) ?? ''
      mapped.value = value ?? numeric.find(name => name !== mapped.row && name !== mapped.col) ?? ''
      if (!mapped.col || !numeric.includes(mapped.value)) return fail('长表缺少行、列或有效数值')
    } else {
      const label = row ?? categories[0] ?? find(/^(|id|label|name|class|index)$/i) ?? (!file.numericColumns && columns.length > 2 ? columns[0] : undefined)
      if (label !== undefined) mapped.row = label
      wide = columns.filter(name => name !== label)
      if (!wide.length || columns.length < 2 || !wide.every(name => numeric.includes(name))) return fail('宽表包含非数值或缺少矩阵列')
    }
  } else {
    const categorical = family === 'bar' || family === 'dist'
    const explicitSeries = mapping.series ?? (!categorical ? mapping.group : undefined)
    const yOverride = mapping.y ?? mapping.value
    const auxiliary = columns.filter(name => name !== mapping.x && name !== yOverride && name !== explicitSeries)
    const withErrors = family === 'bar' || family === 'line'
    // Reserve every uncertainty column before choosing axes. An empty prefix is generic.
    const errorsByMetric = new Map<string, string>()
    const uncertainties = new Set<string>()
    if (withErrors) {
      for (const name of auxiliary) {
        const match = errorHint.exec(name)
        if (!match) continue
        const prefix = match[1]?.toLowerCase() ?? ''
        uncertainties.add(name)
        if (!errorsByMetric.has(prefix)) errorsByMetric.set(prefix, name)
      }
    }
    const size = family === 'scatter' ? mapping.size ?? (numeric.length > 2 ? find(sizeHint, auxiliary) : undefined) : undefined
    const identifiers = /^(seed|run_id|id|index)$/i
    const candidates = numeric.filter(name => name !== explicitSeries && name !== mapping.error && !uncertainties.has(name) &&
      name !== size && !groupHint.test(name) && !/^(series|hue|color)$/i.test(name))
    const measures = candidates.filter(name => !identifiers.test(name))
    const fallbackX = measures.length === 1 ? find(identifiers, candidates) : undefined
    const xPool = measures.filter(name => name !== yOverride)
    const labels = categories.filter(name => name !== explicitSeries && name !== yOverride && name !== mapping.error && !uncertainties.has(name))
    const x = mapping.x ?? (axes ? find(axes.x, xPool) : categorical
      ? mapping.group ?? find(groupHint, labels) ?? labels[0] ?? find(groupHint, auxiliary) ?? (file.numericColumns ? undefined : auxiliary[0])
      : fallbackX ?? find(/^(x|steps?|epoch|round|time.*|iteration|iter|budget|flops.*|cost|latency.*|recall|fpr|year|distance|threshold)$/i, xPool)
        ?? xPool.find(name => !metricHint.test(name)) ?? xPool[0])
    const yPool = measures.filter(name => name !== x)
    const paired = mapping.error ? [] : yPool.filter(name => errorsByMetric.has(name.toLowerCase()))
    const preferredY = paired.length === 1 ? paired[0] : find(metricHint, yPool) ?? yPool[0]
    const y = yOverride ?? (axes ? find(axes.y, yPool) : preferredY)
    if (!x || !y || !numeric.includes(y) || (!categorical && !numeric.includes(x))) return fail('列角色不完整或数值列无效')
    const genericError = yPool.length === 1 && yPool[0] === y ? errorsByMetric.get('') : undefined
    const error = withErrors ? mapping.error ?? errorsByMetric.get(y.toLowerCase()) ?? genericError : undefined
    if (family === 'dist') {
      mapped.group = x
      mapped.value = y
    } else {
      mapped.x = x
      mapped.y = y
      const other = columns.filter(name => name !== x && name !== y && name !== size && name !== error)
      const series = explicitSeries ?? (mapping.x ? mapping.group : undefined) ?? find(/^(series|hue|color|model|method|group|arm|condition|algorithm|variant|dataset|category|seed)$/i, other) ?? other.find(name => categories.includes(name) && !errorHint.test(name))
      if (series) mapped.series = series
      if (error) mapped.error = error
      if (size) mapped.size = size
    }
    if ((error && !numeric.includes(error)) || (size && !numeric.includes(size))) return fail('误差或大小列必须是数值')
  }
  if (new Set(Object.values(mapped)).size !== Object.keys(mapped).length) return fail('列角色重复')
  if (Object.values(mapping).some(name => !Object.values(mapped).includes(name))) return fail('该模板未使用指定的列角色')
  const body = `
roles = ${JSON.stringify(mapped)}
rows = load_source_table()
if not rows:
    raise ValueError("No measurements")

def label(record, key):
    raw = record[key]
    if raw is None or not str(raw).strip():
        raise ValueError(f"Missing label in {key}")
    return str(raw).strip()

def number(record, key):
    value = float(record[key])
    if not np.isfinite(value):
        raise ValueError(f"Non-finite measurement in {key}")
    return value

fig, ax = plt.subplots(figsize=(FIG_WIDTH_IN, FIG_HEIGHT_IN))
${family === 'matrix' ? matrixBody(wide) : family === 'dist' ? distributionBody(template) : xyBody(family, template)}
`
  return { reason: '', body, mapped }
}

function xyBody(family: 'line' | 'bar' | 'scatter', template: string) {
  const bar = family === 'bar'
  const marks = family === 'line' ? `
    ax.plot(xs, ys, marker="o", markersize=3, color=color, label=group)
    if errors is not None:
        ax.fill_between(xs, ys - errors, ys + errors, color=color, alpha=0.2)
        ax.errorbar(xs, ys, yerr=errors, fmt="none", color=color, capsize=2, linewidth=0.7)`
    : bar ? `
    width = 0.8 / len(groups)
    offsets = xs + (index - (len(groups) - 1) / 2) * width
    if len(set(xs)) != len(xs):
        raise ValueError("Repeated bar categories: supply a series column or aggregate replicates explicitly")
    ax.bar(offsets, ys, width=width, color=color, label=group, yerr=errors, capsize=2, error_kw={"elinewidth": 0.8})`
      : `
    sizes = 20
    if "size" in roles:
        sizes = np.array([number(record, roles["size"]) for record in records])
        if np.any(sizes < 0):
            raise ValueError("Negative marker size")
        sizes = 8 + 82 * sizes / max_size if max_size else 8
    ax.scatter(xs, ys, s=sizes, color=color, label=group, alpha=0.78, linewidths=0.35, edgecolors="white")`
  const pareto = template.includes('pareto') ? `
def direction(name):
    name = name.lower()
    if any(key in name for key in ("latency", "time", "cost", "flops", "loss", "error", "memory", "energy", "params")):
        return -1
    if any(key in name for key in ("acc", "score", "throughput", "precision", "recall", "f1", "psnr", "map")):
        return 1

dx, dy = direction(roles["x"]), direction(roles["y"])
if dx and dy:
    points = sorted(((number(record, roles["x"]), number(record, roles["y"])) for record in rows), key=lambda pair: (-dx * pair[0], -dy * pair[1]))
    frontier, best = [], -np.inf
    for point in points:
        if point[1] * dy > best:
            frontier.append(point)
            best = point[1] * dy
    ax.plot(*zip(*frontier), color="black", linestyle="--", marker="o", markerfacecolor="none", label="Pareto")
else:
    print("Pareto frontier omitted: specify objective directions in direction()")` : ''
  return `
by_series = {}
for record in rows:
    group = label(record, roles["series"]) if "series" in roles else roles["y"]
    by_series.setdefault(group, []).append(record)
groups = list(by_series)
${bar ? 'categories = list(dict.fromkeys(label(record, roles["x"]) for record in rows))' : ''}
${family === 'scatter' ? 'max_size = max(number(record, roles["size"]) for record in rows) if "size" in roles else None' : ''}
for index, (group, records) in enumerate(by_series.items()):
    color = PALETTE[index % len(PALETTE)]
    ${bar ? 'xs = np.array([categories.index(label(record, roles["x"])) for record in records])' : `records.sort(key=lambda record: number(record, roles["x"]))
    xs = np.array([number(record, roles["x"]) for record in records])`}
    ys = np.array([number(record, roles["y"]) for record in records])
    errors = np.array([number(record, roles["error"]) for record in records]) if "error" in roles else None
    if errors is not None and np.any(errors < 0):
        raise ValueError("Negative uncertainty")
${marks}
${pareto}
${bar ? 'ax.set_xticks(range(len(categories)), categories, rotation=25, ha="right")' : ''}
ax.set_xlabel(roles["x"])
ax.set_ylabel(roles["y"])
if "series" in roles or ${pareto ? '(dx and dy)' : 'False'}:
    ax.legend(frameon=False)
ax.set_axisbelow(True)
ax.grid(axis="y", alpha=0.2, linewidth=0.5)`
}

function distributionBody(template: string) {
  const raincloud = template === 'dist.raincloud'
  const violin = raincloud || template === 'dist.box_violin' || template === 'dist.ridgeline'
  const marks = template === 'dist.histogram' ? `
bins = np.histogram_bin_edges(np.concatenate(samples), bins="auto")
for index, sample in enumerate(samples):
    ax.hist(sample, bins=bins, label=groups[index], alpha=0.5, color=PALETTE[index % len(PALETTE)])
ax.set_ylabel("Count")` : template === 'dist.ecdf_qq' ? `
for index, sample in enumerate(samples):
    ax.step(np.sort(sample), np.arange(1, len(sample) + 1) / len(sample), where="post", label=groups[index], color=PALETTE[index % len(PALETTE)])
ax.set_ylabel("ECDF")` : `
positions = np.arange(len(groups))
ax.boxplot(samples, positions=positions, widths=0.17, showfliers=False, medianprops={"color": "black"})
for index, sample in enumerate(samples):
    color = PALETTE[index % len(PALETTE)]
    ${violin ? `if len(sample) > 1 and np.ptp(sample) > 0:
        body = ax.violinplot([sample], positions=[index], widths=0.7, showextrema=False)["bodies"][0]
        body.set_facecolor(color)
        body.set_alpha(0.32)${raincloud ? `
        verts = body.get_paths()[0].vertices
        verts[:, 0] = np.maximum(verts[:, 0], index)` : ''}` : ''}
    ax.scatter(index + np.linspace(-0.25, -0.12, len(sample)), sample, s=9, color=color, alpha=0.7, linewidths=0)
ax.set_xticks(positions, groups)
ax.set_xlabel(roles["group"])
ax.set_ylabel(roles["value"])`
  return `
by_group = {}
for record in rows:
    by_group.setdefault(label(record, roles["group"]), []).append(number(record, roles["value"]))
groups = list(by_group)
samples = list(by_group.values())
${marks}
${template === 'dist.histogram' || template === 'dist.ecdf_qq' ? 'ax.set_xlabel(roles["value"])\nax.legend(frameon=False)' : ''}`
}

function matrixBody(wide: string[]) {
  const load = wide.length ? `
columns = ${JSON.stringify(wide)}
groups = [label(record, roles["row"]) if "row" in roles else str(index) for index, record in enumerate(rows)]
matrix = np.array([[number(record, key) for key in columns] for record in rows])` : `
groups = list(dict.fromkeys(label(record, roles["row"]) for record in rows))
columns = list(dict.fromkeys(label(record, roles["col"]) for record in rows))
matrix = np.full((len(groups), len(columns)), np.nan)
for record in rows:
    row_index = groups.index(label(record, roles["row"]))
    col_index = columns.index(label(record, roles["col"]))
    if np.isfinite(matrix[row_index, col_index]):
        raise ValueError("Repeated matrix coordinate; aggregate explicitly")
    matrix[row_index, col_index] = number(record, roles["value"])
ax.set_xlabel(roles["col"])
ax.set_ylabel(roles["row"])`
  return `${load}
image = ax.imshow(np.ma.masked_invalid(matrix), cmap="viridis", aspect="auto", interpolation="nearest")
ax.set_xticks(range(len(columns)), columns, rotation=35, ha="right")
ax.set_yticks(range(len(groups)), groups)
fig.colorbar(image, ax=ax, fraction=0.05, pad=0.04)
if matrix.size <= 100:
    for (row_index, col_index), value in np.ndenumerate(matrix):
        if np.isfinite(value):
            ax.text(col_index, row_index, f"{value:.3g}", ha="center", va="center", color="white" if image.norm(value) < 0.5 else "black")`
}
